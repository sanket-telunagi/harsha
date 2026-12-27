from __future__ import annotations

import time
import traceback
from collections.abc import Callable
from typing import Any

import uuid_utils

from server.auth.actor import Actor
from server.scheduler.executors.base import ExecutionResult, JobExecutor
from server.scheduler.repository import ScheduledJobRow
from server.scheduler.sanitizer import redact_secrets
from server.tunnels.service import TunnelService


class TunnelExecutor(JobExecutor):
    def __init__(self, tunnels_getter: Callable[[], TunnelService | None]) -> None:
        self._tunnels_getter = tunnels_getter

    async def execute(
        self,
        job: ScheduledJobRow,
        config: dict[str, Any],
        actor: Actor | None = None,
    ) -> ExecutionResult:
        logs: list[tuple[str, str]] = []
        action = config.get("action", "probe").lower()
        target_id = config.get("targetId") or job.target_id

        tunnels = self._tunnels_getter()
        if tunnels is None:
            return ExecutionResult(
                success=False,
                exit_code=1,
                error_message="TunnelService is not available.",
                logs=[("ERROR", "TunnelService is not available.")],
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

        req_id = str(uuid_utils.uuid7())
        start = time.perf_counter()

        try:
            if action == "sweep":
                if effective_actor.platform_role != "admin":
                    return ExecutionResult(
                        success=False,
                        exit_code=1,
                        error_message="Only platform admins can run tunnel sweeps.",
                        logs=[("ERROR", "Forbidden: admin role required for sweep.")],
                    )
                logs.append(
                    (
                        "INFO",
                        "Executing scheduled tunnel sweep / keep-warm maintenance.",
                    )
                )
                await tunnels.sweep()
                elapsed_ms = round((time.perf_counter() - start) * 1000, 2)
                logs.append(("INFO", f"Tunnel sweep completed in {elapsed_ms}ms"))
                return ExecutionResult(
                    success=True,
                    exit_code=0,
                    summary={"action": "sweep", "elapsedMs": elapsed_ms},
                    logs=logs,
                )
            else:
                if not target_id:
                    return ExecutionResult(
                        success=False,
                        exit_code=1,
                        error_message="Missing targetId for tunnel probe action.",
                        logs=[("ERROR", "Missing targetId for tunnel probe.")],
                    )

                logs.append(("INFO", f"Probing tunnel target: {target_id}"))
                res = await tunnels.probe(effective_actor, target_id, None, req_id)
                elapsed_ms = round((time.perf_counter() - start) * 1000, 2)

                if res.ok:
                    logs.append(
                        (
                            "INFO",
                            f"Tunnel probe OK: channel open in {res.channel_open_ms}ms, state: {res.state}",
                        )
                    )
                    return ExecutionResult(
                        success=True,
                        exit_code=0,
                        summary={
                            "targetId": target_id,
                            "channelOpenMs": res.channel_open_ms,
                            "state": res.state,
                            "elapsedMs": elapsed_ms,
                        },
                        logs=logs,
                    )
                else:
                    logs.append(
                        (
                            "ERROR",
                            f"Tunnel probe failed: {res.message} (state: {res.state})",
                        )
                    )
                    return ExecutionResult(
                        success=False,
                        exit_code=1,
                        summary={
                            "targetId": target_id,
                            "state": res.state,
                            "elapsedMs": elapsed_ms,
                        },
                        error_message=res.message,
                        logs=logs,
                    )
        except Exception as exc:
            elapsed_ms = round((time.perf_counter() - start) * 1000, 2)
            error_stack = redact_secrets(traceback.format_exc())
            safe_msg = redact_secrets(str(exc))
            logs.append(
                ("ERROR", f"Tunnel action failed after {elapsed_ms}ms: {safe_msg}")
            )
            return ExecutionResult(
                success=False,
                exit_code=1,
                summary={"elapsedMs": elapsed_ms},
                error_message=safe_msg,
                error_stack=error_stack,
                logs=logs,
            )
