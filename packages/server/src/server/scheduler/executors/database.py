from __future__ import annotations

import time
import traceback
from collections.abc import Callable
from typing import Any

import uuid_utils

from server.auth.actor import Actor
from server.connections.schemas import ConnectionQueryRequest
from server.connections.service import ConnectionService
from server.scheduler.executors.base import ExecutionResult, JobExecutor
from server.scheduler.repository import ScheduledJobRow
from server.scheduler.sanitizer import redact_secrets


class DatabaseExecutor(JobExecutor):
    def __init__(
        self, connections_getter: Callable[[], ConnectionService | None]
    ) -> None:
        self._connections_getter = connections_getter

    async def execute(
        self,
        job: ScheduledJobRow,
        config: dict[str, Any],
        actor: Actor | None = None,
    ) -> ExecutionResult:
        logs: list[tuple[str, str]] = []
        connection_id = config.get("connectionId") or job.target_id
        statement = config.get("statement", "").strip()

        if not connection_id:
            return ExecutionResult(
                success=False,
                exit_code=1,
                error_message="Missing connectionId in database job config.",
                logs=[("ERROR", "Missing connectionId in database job config.")],
            )

        if not statement:
            return ExecutionResult(
                success=False,
                exit_code=1,
                error_message="Empty SQL statement in database job config.",
                logs=[("ERROR", "Empty SQL statement in database job config.")],
            )

        connections = self._connections_getter()
        if connections is None:
            return ExecutionResult(
                success=False,
                exit_code=1,
                error_message="ConnectionService is not available.",
                logs=[("ERROR", "ConnectionService is not available.")],
            )

        logs.append(
            ("INFO", f"Executing database query on connection: {connection_id}")
        )
        logs.append(("DEBUG", f"Statement: {redact_secrets(statement[:200])}..."))

        query_req = ConnectionQueryRequest(
            statement=statement,
            max_rows=int(config.get("maxRows", 500)),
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

        start = time.perf_counter()
        req_id = str(uuid_utils.uuid7())

        try:
            res = await connections.query(
                effective_actor, connection_id, query_req, req_id
            )
            elapsed_ms = round((time.perf_counter() - start) * 1000, 2)
            row_count = len(res.rows) if res.rows is not None else 0
            logs.append(
                (
                    "INFO",
                    f"Query executed successfully in {elapsed_ms}ms, returned {row_count} rows.",
                )
            )

            return ExecutionResult(
                success=True,
                exit_code=0,
                summary={
                    "rowCount": row_count,
                    "columns": [c.name for c in (res.columns or [])],
                    "elapsedMs": elapsed_ms,
                },
                logs=logs,
            )
        except Exception as exc:
            elapsed_ms = round((time.perf_counter() - start) * 1000, 2)
            error_stack = traceback.format_exc()
            logs.append(("ERROR", f"Query failed after {elapsed_ms}ms: {exc}"))
            return ExecutionResult(
                success=False,
                exit_code=1,
                summary={"elapsedMs": elapsed_ms},
                error_message=str(exc),
                error_stack=redact_secrets(error_stack),
                logs=logs,
            )
