from __future__ import annotations

import base64
import time
import traceback
from typing import Any

import uuid_utils

from server.auth.actor import Actor
from server.config import load_settings
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.paths import get_db_path
from server.proxy.schemas import ProxyHeader, ProxyRequest
from server.proxy.service import ProxyService
from server.scheduler.executors.base import ExecutionResult, JobExecutor
from server.scheduler.repository import ScheduledJobRow
from server.scheduler.sanitizer import redact_secrets


class ApiClientExecutor(JobExecutor):
    def __init__(self, writer: DatabaseWriter | None = None) -> None:
        self._writer = writer

    async def execute(
        self,
        job: ScheduledJobRow,
        config: dict[str, Any],
        actor: Actor | None = None,
    ) -> ExecutionResult:
        method = str(config.get("method", "GET")).upper()
        url = str(config.get("url", ""))
        headers_dict = config.get("headers", {})
        body_text = config.get("body")
        expected_status = config.get("expectedStatus")

        logs: list[tuple[str, str]] = []
        logs.append(("INFO", f"Executing API request: {method} {redact_secrets(url)}"))

        if not url:
            return ExecutionResult(
                success=False,
                exit_code=1,
                error_message="Missing target URL in API client config.",
                logs=logs,
            )

        effective_actor = actor or Actor(
            user_id=job.created_by or "scheduler",
            email="scheduler@system.local",
            full_name="Scheduler",
            platform_role="member",
            team_id=job.team_id,
            team_role="member",
            credential="session",
            credential_id=f"scheduler:{job.id}",
            scopes=frozenset({"api.client"}),
        )
        headers = [
            ProxyHeader(name=str(k), value=str(v))
            for k, v in (headers_dict.items() if isinstance(headers_dict, dict) else [])
        ]
        body_b64 = (
            base64.b64encode(str(body_text).encode("utf-8")).decode("ascii")
            if body_text
            else None
        )
        proxy = ProxyService(
            self._writer or DatabaseWriter(get_db_path()), load_settings()
        )
        start = time.perf_counter()

        try:
            proxy_req = ProxyRequest(
                url=url,
                method=method,  # type: ignore[arg-type]
                headers=headers,
                body_base64=body_b64,
            )
            res = await proxy.relay(effective_actor, proxy_req, str(uuid_utils.uuid7()))
            status_code = res.status
            body_raw = base64.b64decode(res.body_base64) if res.body_base64 else b""
            elapsed_ms = round((time.perf_counter() - start) * 1000, 2)

            preview = body_raw.decode("utf-8", errors="replace")[:500]
            logs.append(("INFO", f"Response status: {status_code} ({elapsed_ms}ms)"))
            logs.append(("DEBUG", f"Response body preview: {redact_secrets(preview)}"))

            passed = True
            error_msg = None
            if expected_status is not None and status_code != expected_status:
                passed = False
                error_msg = f"Expected HTTP {expected_status}, received {status_code}"
                logs.append(("ERROR", error_msg))
            elif status_code >= 400:
                passed = False
                error_msg = f"HTTP error status: {status_code}"
                logs.append(("ERROR", error_msg))

            return ExecutionResult(
                success=passed,
                exit_code=0 if passed else 1,
                summary={
                    "statusCode": status_code,
                    "elapsedMs": elapsed_ms,
                    "contentLength": len(body_raw),
                },
                error_message=error_msg,
                logs=logs,
            )
        except TesterError as exc:
            elapsed_ms = round((time.perf_counter() - start) * 1000, 2)
            logs.append(("ERROR", f"{exc.code}: {exc.message}"))
            return ExecutionResult(
                success=False,
                exit_code=1,
                summary={"elapsedMs": elapsed_ms},
                error_message=f"{exc.code}: {exc.message}",
                logs=logs,
            )
        except Exception as exc:
            elapsed_ms = round((time.perf_counter() - start) * 1000, 2)
            error_stack = traceback.format_exc()
            logs.append(("ERROR", f"Request failed after {elapsed_ms}ms: {exc}"))
            return ExecutionResult(
                success=False,
                exit_code=1,
                summary={"elapsedMs": elapsed_ms},
                error_message=str(exc),
                error_stack=redact_secrets(error_stack),
                logs=logs,
            )
        finally:
            await proxy.close()
