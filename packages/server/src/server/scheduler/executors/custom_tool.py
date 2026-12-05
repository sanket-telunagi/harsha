from __future__ import annotations

import time
import traceback
from collections.abc import Callable
from typing import Any

import uuid_utils

from server.auth.actor import Actor
from server.custom_tools.service import CustomToolsService, member_actor
from server.errors import TesterError
from server.mcp.context import ToolContext
from server.sandbox.runner import execute_script
from server.scheduler.executors.base import ExecutionResult, JobExecutor
from server.scheduler.repository import ScheduledJobRow
from server.scheduler.sanitizer import redact_secrets


class CustomToolExecutor(JobExecutor):
    """Runs a custom tool action, or inline script code, on a schedule.

    Config: `toolId` (or the job target), `action` (default `run`), and
    `parameters`. `variables` is accepted as an older name for `parameters`.
    A manual trigger runs as the person who triggered it; a cron run runs as the
    job's creator, who must still be an active member of the job's team.
    """

    def __init__(
        self, custom_tools_getter: Callable[[], CustomToolsService | None]
    ) -> None:
        self._custom_tools_getter = custom_tools_getter

    async def execute(
        self,
        job: ScheduledJobRow,
        config: dict[str, Any],
        actor: Actor | None = None,
    ) -> ExecutionResult:
        logs: list[tuple[str, str]] = []
        tool_id = config.get("toolId") or job.target_id
        code = str(config.get("code") or "")
        action = str(config.get("action") or "run")
        parameters = config.get("parameters") or config.get("variables") or {}

        if not code and not tool_id:
            return ExecutionResult(
                success=False,
                exit_code=1,
                error_message="No script code or toolId provided for custom tool execution.",
                logs=[("ERROR", "No script code or toolId provided.")],
            )

        try:
            run_as = actor or self._job_owner(job)
        except TesterError as exc:
            return ExecutionResult(
                success=False,
                exit_code=1,
                error_message=exc.message,
                logs=[("ERROR", exc.message)],
            )

        custom_tools = self._custom_tools_getter()
        req_id = str(uuid_utils.uuid7())
        start = time.perf_counter()
        try:
            if tool_id and not code:
                if custom_tools is None:
                    raise TesterError(
                        "custom_tools.unavailable",
                        "Custom tools service is not initialized.",
                        503,
                    )
                logs.append(
                    ("INFO", f"Running action '{action}' of custom tool {tool_id}")
                )
                outcome = await custom_tools.execute_tool(
                    run_as, tool_id, req_id, action=action, parameters=parameters
                )
            else:
                logs.append(
                    ("INFO", f"Executing inline Python script ({len(code)} bytes)")
                )
                state = custom_tools.app_state if custom_tools is not None else None
                ctx = (
                    ToolContext.from_state(state, run_as, req_id)
                    if state is not None
                    else ToolContext(actor=run_as, request_id=req_id)
                )
                outcome = (
                    await execute_script(
                        code=code,
                        ctx=ctx,
                        timeout_seconds=float(job.timeout_seconds),
                        variables=parameters,
                        action=action,
                    )
                ).to_dict()
        except TesterError as exc:
            logs.append(("ERROR", exc.message))
            return ExecutionResult(
                success=False,
                exit_code=1,
                summary={"elapsedMs": round((time.perf_counter() - start) * 1000, 2)},
                error_message=f"{exc.code}: {exc.message}",
                logs=logs,
            )
        except Exception as exc:
            elapsed_ms = round((time.perf_counter() - start) * 1000, 2)
            logs.append(("ERROR", f"Execution crashed after {elapsed_ms}ms: {exc}"))
            return ExecutionResult(
                success=False,
                exit_code=1,
                summary={"elapsedMs": elapsed_ms},
                error_message=str(exc),
                error_stack=redact_secrets(traceback.format_exc()),
                logs=logs,
            )

        elapsed_ms = round((time.perf_counter() - start) * 1000, 2)
        logs.extend(("STDOUT", line) for line in outcome.get("logs") or [])
        summary: dict[str, Any] = {
            "action": action,
            "executionTimeMs": outcome.get("execution_time_ms"),
            "elapsedMs": elapsed_ms,
        }
        if outcome.get("success"):
            if outcome.get("result") is not None:
                summary["resultPreview"] = str(outcome["result"])[:200]
            logs.append(("INFO", f"Script finished successfully in {elapsed_ms}ms"))
            return ExecutionResult(
                success=True, exit_code=0, summary=summary, logs=logs
            )
        error = str(outcome.get("error") or "Script failed.")
        logs.append(("ERROR", f"Script execution failed: {error}"))
        return ExecutionResult(
            success=False, exit_code=1, summary=summary, error_message=error, logs=logs
        )

    @staticmethod
    def _job_owner(job: ScheduledJobRow) -> Actor:
        if not job.created_by:
            raise TesterError("auth.forbidden", "The job has no owner to run as.", 403)
        return member_actor(job.created_by, job.team_id, f"scheduler:{job.id}")
