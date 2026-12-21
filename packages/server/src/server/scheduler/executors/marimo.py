from __future__ import annotations

import asyncio
import os
import sys
import tempfile
import time
import traceback
from collections.abc import Callable
from pathlib import Path
from typing import TYPE_CHECKING, Any

from server.auth.actor import Actor
from server.config import internal_api_url
from server.custom_tools.service import member_actor
from server.errors import TesterError
from server.notebooks.paths import notebook_file_path, notebook_workspace_dir
from server.notebooks.supervisor import sdk_pythonpath
from server.scheduler.executors.base import ExecutionResult, JobExecutor
from server.scheduler.repository import ScheduledJobRow
from server.scheduler.sanitizer import redact_secrets

if TYPE_CHECKING:
    from server.notebooks.service import NotebookService


class MarimoExecutor(JobExecutor):
    """Executes managed Marimo notebooks headlessly with caller RBAC and zero-secret SDK."""

    def __init__(
        self,
        notebooks_getter: Callable[[], NotebookService | None] = lambda: None,
        api_url_getter: Callable[[], str] = internal_api_url,
    ) -> None:
        self._notebooks_getter = notebooks_getter
        self._api_url_getter = api_url_getter

    async def execute(
        self,
        job: ScheduledJobRow,
        config: dict[str, Any],
        actor: Actor | None = None,
    ) -> ExecutionResult:
        logs: list[tuple[str, str]] = []
        notebook_id = config.get("notebookId") or job.target_id
        notebook_path = config.get("notebookPath")
        output_path = config.get("outputPath")

        if not notebook_id and not notebook_path:
            return ExecutionResult(
                success=False,
                exit_code=1,
                error_message="Missing notebookId or notebookPath in marimo job config.",
                logs=[
                    (
                        "ERROR",
                        "Missing notebookId or notebookPath in marimo job config.",
                    )
                ],
            )

        notebooks = self._notebooks_getter()
        ephemeral_token: str | None = None
        cwd: Path | None = None
        target_file: Path

        run_as: Actor | None = actor
        if run_as is None and job.created_by:
            run_as = self._job_owner(job)

        if notebook_id:
            if notebooks is None or run_as is None:
                return ExecutionResult(
                    success=False,
                    exit_code=1,
                    error_message="Notebook service or job owner is not initialized.",
                    logs=[("ERROR", "Notebook service or job owner missing.")],
                )
            try:
                row, ephemeral_token = notebooks.verify_run_access_for_scheduler(
                    run_as, str(notebook_id)
                )
                target_file = notebook_file_path(row.id)
                cwd = notebook_workspace_dir(row.id)
                logs.append(
                    (
                        "INFO",
                        f"Executing managed Marimo notebook '{row.title}' ({row.id}) as {run_as.email}",
                    )
                )
            except TesterError as exc:
                return ExecutionResult(
                    success=False,
                    exit_code=1,
                    error_message=exc.message,
                    logs=[("ERROR", exc.message)],
                )
        else:
            if run_as is None or run_as.platform_role != "admin":
                return ExecutionResult(
                    success=False,
                    exit_code=1,
                    error_message="Only platform administrators may execute raw notebookPath jobs.",
                    logs=[
                        (
                            "ERROR",
                            "Forbidden: raw notebookPath requires platform admin.",
                        )
                    ],
                )
            target_file = Path(str(notebook_path))
            logs.append(("INFO", f"Executing Marimo notebook: {target_file}"))

        start = time.perf_counter()
        tmp_out: Path | None = None
        try:
            if output_path:
                if run_as is None or run_as.platform_role != "admin":
                    return ExecutionResult(
                        success=False,
                        exit_code=1,
                        error_message="Only platform administrators may set raw outputPath.",
                        logs=[
                            (
                                "ERROR",
                                "Forbidden: raw outputPath requires platform admin.",
                            )
                        ],
                    )
                out_file = Path(str(output_path))
            else:
                fd, tmp_name = tempfile.mkstemp(prefix="harsha-marimo-", suffix=".html")
                os.close(fd)
                tmp_out = Path(tmp_name)
                out_file = tmp_out

            cmd = [
                sys.executable,
                "-m",
                "marimo",
                "export",
                "html",
                "--no-sandbox",
                str(target_file),
                "-o",
                str(out_file),
            ]
            from server.notebooks.packages import (
                ensure_managed_site_packages_on_sys_path,
            )
            from server.security.env import scrubbed_subprocess_env

            env = scrubbed_subprocess_env()
            sdk_dir = str(sdk_pythonpath())
            managed_dir = str(ensure_managed_site_packages_on_sys_path())
            env["PYTHONPATH"] = os.pathsep.join([sdk_dir, managed_dir])
            env["TESTER_API_URL"] = self._api_url_getter().rstrip("/")
            if ephemeral_token:
                env["TESTER_TOKEN"] = ephemeral_token
            if notebook_id:
                env["TESTER_NOTEBOOK_ID"] = str(notebook_id)
            env["PYTHONIOENCODING"] = "utf-8"
            from server.paths import marimo_env_vars

            env.update(marimo_env_vars())

            proc = await asyncio.create_subprocess_exec(
                *cmd,
                cwd=str(cwd) if cwd is not None else None,
                env=env,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            stdout, stderr = await asyncio.wait_for(
                proc.communicate(), timeout=float(job.timeout_seconds)
            )
            elapsed_ms = round((time.perf_counter() - start) * 1000, 2)
            exit_code = proc.returncode or 0

            out_text = stdout.decode("utf-8", errors="replace")[:2000] if stdout else ""
            err_text = stderr.decode("utf-8", errors="replace")[:2000] if stderr else ""

            if out_text:
                logs.append(("STDOUT", redact_secrets(out_text)))
            if err_text:
                logs.append(("STDERR", redact_secrets(err_text)))

            summary: dict[str, Any] = {
                "elapsedMs": elapsed_ms,
                "notebookId": notebook_id,
                "notebookPath": str(target_file),
            }
            if output_path:
                summary["outputPath"] = str(out_file)

            if exit_code == 0:
                logs.append(
                    (
                        "INFO",
                        f"Marimo notebook run completed successfully in {elapsed_ms}ms",
                    )
                )
                return ExecutionResult(
                    success=True,
                    exit_code=0,
                    summary=summary,
                    logs=logs,
                )
            logs.append(("ERROR", f"Marimo export/run exited with code {exit_code}"))
            return ExecutionResult(
                success=False,
                exit_code=exit_code,
                summary=summary,
                error_message=f"Marimo run failed with exit code {exit_code}",
                logs=logs,
            )
        except TimeoutError:
            elapsed_ms = round((time.perf_counter() - start) * 1000, 2)
            logs.append(
                (
                    "ERROR",
                    f"Marimo notebook execution timed out after {job.timeout_seconds}s",
                )
            )
            return ExecutionResult(
                success=False,
                exit_code=124,
                summary={"elapsedMs": elapsed_ms},
                error_message=f"Timeout after {job.timeout_seconds}s",
                logs=logs,
            )
        except Exception as exc:
            elapsed_ms = round((time.perf_counter() - start) * 1000, 2)
            error_stack = redact_secrets(traceback.format_exc())
            logs.append(("ERROR", f"Marimo execution crashed: {exc}"))
            return ExecutionResult(
                success=False,
                exit_code=1,
                summary={"elapsedMs": elapsed_ms},
                error_message=str(exc),
                error_stack=error_stack,
                logs=logs,
            )
        finally:
            if ephemeral_token and notebooks is not None:
                notebooks.supervisor.revoke_ephemeral_token(ephemeral_token)
            if tmp_out is not None and tmp_out.exists():
                tmp_out.unlink(missing_ok=True)

    @staticmethod
    def _job_owner(job: ScheduledJobRow) -> Actor:
        if not job.created_by:
            raise TesterError("auth.forbidden", "The job has no owner to run as.", 403)
        return member_actor(job.created_by, job.team_id, f"scheduler:{job.id}")
