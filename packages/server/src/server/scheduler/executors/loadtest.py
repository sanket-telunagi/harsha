from __future__ import annotations

import time
import traceback
from collections.abc import Callable
from typing import Any

import uuid_utils

from server.auth.actor import Actor
from server.loadtest.schemas import StartRunRequest
from server.loadtest.service import LoadTestService
from server.scheduler.executors.base import ExecutionResult, JobExecutor
from server.scheduler.repository import ScheduledJobRow
from server.scheduler.sanitizer import redact_secrets


class LoadTestExecutor(JobExecutor):
    def __init__(self, loadtest_getter: Callable[[], LoadTestService | None]) -> None:
        self._loadtest_getter = loadtest_getter

    async def execute(
        self,
        job: ScheduledJobRow,
        config: dict[str, Any],
        actor: Actor | None = None,
    ) -> ExecutionResult:
        logs: list[tuple[str, str]] = []
        runner_id = config.get("runnerId") or job.target_id
        script = config.get("script", "")
        vus = int(config.get("vus", 1))
        duration_seconds = int(config.get("durationSeconds", 10))

        if not runner_id:
            return ExecutionResult(
                success=False,
                exit_code=1,
                error_message="Missing runnerId in loadtest job config.",
                logs=[("ERROR", "Missing runnerId in loadtest config.")],
            )

        if not script.strip():
            return ExecutionResult(
                success=False,
                exit_code=1,
                error_message="Missing k6 script in loadtest job config.",
                logs=[("ERROR", "Missing k6 script in loadtest config.")],
            )

        loadtest = self._loadtest_getter()
        if loadtest is None:
            return ExecutionResult(
                success=False,
                exit_code=1,
                error_message="LoadTestService is not available.",
                logs=[("ERROR", "LoadTestService is not available.")],
            )

        if actor is not None:
            effective_actor = actor
        else:
            if not job.created_by:
                return ExecutionResult(
                    success=False,
                    exit_code=1,
                    error_message="Scheduled job has no owner to run as.",
                    logs=[("ERROR", "Scheduled job has no owner.")],
                )
            from server.custom_tools.service import member_actor

            effective_actor = member_actor(
                job.created_by, job.team_id, f"scheduler:{job.id}"
            )

        logs.append(
            (
                "INFO",
                f"Starting scheduled load test on runner {runner_id} (vus={vus}, duration={duration_seconds}s)",
            )
        )
        start = time.perf_counter()
        req_id = str(uuid_utils.uuid7())

        run_req = StartRunRequest(
            runner_id=runner_id,
            script=script,
            vus=vus,
            duration_seconds=duration_seconds,
            name=f"Scheduled run: {job.name}",
        )

        try:
            run_view = await loadtest.start_run(effective_actor, run_req, req_id)
            elapsed_ms = round((time.perf_counter() - start) * 1000, 2)
            logs.append(
                (
                    "INFO",
                    f"Load test started successfully: run_id={run_view.id}, state={run_view.state}",
                )
            )

            return ExecutionResult(
                success=True,
                exit_code=0,
                summary={
                    "runId": run_view.id,
                    "runnerId": runner_id,
                    "state": run_view.state,
                    "vus": vus,
                    "durationSeconds": duration_seconds,
                    "elapsedMs": elapsed_ms,
                },
                logs=logs,
            )
        except Exception as exc:
            elapsed_ms = round((time.perf_counter() - start) * 1000, 2)
            error_stack = redact_secrets(traceback.format_exc())
            safe_msg = redact_secrets(str(exc))
            logs.append(
                ("ERROR", f"Failed to start load test after {elapsed_ms}ms: {safe_msg}")
            )
            return ExecutionResult(
                success=False,
                exit_code=1,
                summary={"elapsedMs": elapsed_ms},
                error_message=safe_msg,
                error_stack=error_stack,
                logs=logs,
            )
