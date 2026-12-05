from __future__ import annotations

import time
import traceback
from typing import Any

import httpcore

from server.auth.actor import Actor
from server.scheduler.executors.base import ExecutionResult, JobExecutor
from server.scheduler.repository import ScheduledJobRow
from server.scheduler.sanitizer import redact_secrets


class ApiClientExecutor(JobExecutor):
    async def execute(
        self,
        job: ScheduledJobRow,
        config: dict[str, Any],
        actor: Actor | None = None,
    ) -> ExecutionResult:
        method = config.get("method", "GET").upper()
        url = config.get("url", "")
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

        headers: list[tuple[bytes, bytes]] = []
        for k, v in headers_dict.items():
            headers.append((k.encode("latin1"), str(v).encode("latin1")))

        body_bytes = body_text.encode("utf-8") if body_text else None
        start = time.perf_counter()

        try:
            async with httpcore.AsyncConnectionPool() as http:
                response = await http.request(
                    method=method.encode("ascii"),
                    url=url,
                    headers=headers,
                    content=body_bytes,
                )
                status_code = response.status
                body = await response.aread()
                elapsed_ms = round((time.perf_counter() - start) * 1000, 2)

                preview = body.decode("utf-8", errors="replace")[:500]
                logs.append(
                    ("INFO", f"Response status: {status_code} ({elapsed_ms}ms)")
                )
                logs.append(
                    ("DEBUG", f"Response body preview: {redact_secrets(preview)}")
                )

                passed = True
                error_msg = None
                if expected_status is not None and status_code != expected_status:
                    passed = False
                    error_msg = (
                        f"Expected HTTP {expected_status}, received {status_code}"
                    )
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
                        "contentLength": len(body),
                    },
                    error_message=error_msg,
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
