from __future__ import annotations

import base64
import time
import traceback
from collections.abc import Callable
from typing import TYPE_CHECKING, Any

import uuid_utils

from server.api_client.schemas import (
    BodyType,
    ExecuteRequestInput,
    HeaderItem,
    HttpMethod,
    KeyValue,
    RouteMode,
)
from server.auth.actor import Actor
from server.custom_tools.service import member_actor
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.proxy.schemas import ProxyHeader, ProxyRequest
from server.scheduler.executors.base import ExecutionResult, JobExecutor
from server.scheduler.repository import ScheduledJobRow
from server.scheduler.sanitizer import redact_secrets

if TYPE_CHECKING:
    from server.api_client.service import ApiClientService
    from server.proxy.service import ProxyService

_REDACTED_RESPONSE_HEADERS = frozenset(
    {
        "authorization",
        "proxy-authorization",
        "proxy-authenticate",
        "set-cookie",
        "cookie",
        "x-api-key",
        "api-key",
        "x-auth-token",
        "x-access-token",
    }
)
_BODY_REDACT_SCAN_LIMIT = 64 * 1024
_BODY_PREVIEW_LIMIT = 16 * 1024


def _redact_headers(pairs: list[tuple[str, str]]) -> list[dict[str, str]]:
    out: list[dict[str, str]] = []
    for name, value in pairs:
        safe_val = (
            "[REDACTED]"
            if name.lower() in _REDACTED_RESPONSE_HEADERS
            else redact_secrets(value)
        )
        out.append({"name": name, "value": safe_val})
    return out


def _safe_body_preview(text: str) -> tuple[str, bool]:
    if not text:
        return "", False
    # Redact across a wider prefix before slicing so secrets crossing the preview edge are masked.
    scanned = redact_secrets(text[:_BODY_REDACT_SCAN_LIMIT])
    truncated = len(text) > _BODY_PREVIEW_LIMIT or len(scanned) > _BODY_PREVIEW_LIMIT
    return scanned[:_BODY_PREVIEW_LIMIT], truncated


def _merge_headers(
    base: list[HeaderItem], overrides: dict[str, Any]
) -> list[HeaderItem]:
    if not overrides:
        return list(base)
    override_keys = {str(k).lower() for k in overrides}
    merged = [h for h in base if h.name.lower() not in override_keys]
    merged.extend(
        HeaderItem(name=str(k), value=str(v), enabled=True)
        for k, v in overrides.items()
    )
    return merged


def _merge_params(base: list[KeyValue], overrides: dict[str, Any]) -> list[KeyValue]:
    if not overrides:
        return list(base)
    override_keys = {str(k) for k in overrides}
    merged = [p for p in base if p.key not in override_keys]
    merged.extend(
        KeyValue(key=str(k), value=str(v), enabled=True)
        for k, v in overrides.items()
    )
    return merged


class ApiClientExecutor(JobExecutor):
    def __init__(
        self,
        writer: DatabaseWriter | None = None,
        *,
        api_client_getter: Callable[[], ApiClientService | None] = lambda: None,
        proxy_getter: Callable[[], ProxyService | None] = lambda: None,
    ) -> None:
        self._writer = writer
        self._api_client_getter = api_client_getter
        self._proxy_getter = proxy_getter

    async def execute(
        self,
        job: ScheduledJobRow,
        config: dict[str, Any],
        actor: Actor | None = None,
    ) -> ExecutionResult:
        logs: list[tuple[str, str]] = []
        request_id = (
            config.get("requestId")
            or config.get("request_id")
            or job.target_id
        )
        collection_id = config.get("collectionId") or config.get("collection_id")
        environment_id = config.get("environmentId") or config.get("environment_id")
        workspace_id = config.get("workspaceId") or config.get("workspace_id")
        if workspace_id:
            logs.append(
                (
                    "WARN",
                    "workspaceId is ignored for API Client jobs; use requestId/collectionId/environmentId.",
                )
            )

        expected_raw = (
            config.get("expectedStatus")
            if "expectedStatus" in config
            else config.get("expected_status")
        )
        expected_status: int | None = None
        if expected_raw is not None and expected_raw != "":
            try:
                expected_status = int(expected_raw)
            except (TypeError, ValueError):
                return ExecutionResult(
                    success=False,
                    exit_code=1,
                    error_message=f"Invalid expectedStatus value: {expected_raw}",
                    logs=[("ERROR", f"Invalid expectedStatus: {expected_raw}")],
                )

        overrides_headers = (
            config.get("headers") if isinstance(config.get("headers"), dict) else {}
        )
        overrides_params = (
            config.get("params") if isinstance(config.get("params"), dict) else {}
        )
        override_method = config.get("method")
        override_url = config.get("url")
        override_body = config.get("body")
        override_timeout = (
            config.get("timeoutSeconds")
            if "timeoutSeconds" in config
            else config.get("timeout_seconds")
        )
        override_follow = (
            config.get("followRedirects")
            if "followRedirects" in config
            else config.get("follow_redirects")
        )
        override_tls = (
            config.get("tlsVerify")
            if "tlsVerify" in config
            else config.get("tls_verify")
        )
        override_route_mode = (
            config.get("routeMode")
            if "routeMode" in config
            else config.get("route_mode")
        )
        override_tunnel_target_id = (
            config.get("tunnelTargetId")
            if "tunnelTargetId" in config
            else config.get("tunnel_target_id")
        )
        override_tunnel_id = (
            config.get("tunnelId")
            if "tunnelId" in config
            else config.get("tunnel_id")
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
            try:
                effective_actor = member_actor(
                    job.created_by, job.team_id, f"scheduler:{job.id}"
                )
            except TesterError as exc:
                return ExecutionResult(
                    success=False,
                    exit_code=1,
                    error_message=exc.message,
                    logs=[("ERROR", exc.message)],
                )

        api_client = self._api_client_getter()
        proxy = self._proxy_getter()
        start = time.perf_counter()

        try:
            if api_client is not None:
                return await self._execute_via_api_client(
                    api_client=api_client,
                    actor=effective_actor,
                    request_id=str(request_id) if request_id else None,
                    collection_id=str(collection_id) if collection_id else None,
                    environment_id=str(environment_id) if environment_id else None,
                    override_method=str(override_method).upper()
                    if override_method
                    else None,
                    override_url=str(override_url) if override_url else None,
                    override_headers=overrides_headers,
                    override_params=overrides_params,
                    override_body=str(override_body)
                    if override_body is not None
                    else None,
                    override_timeout=float(override_timeout)
                    if override_timeout is not None
                    else None,
                    override_follow=bool(override_follow)
                    if override_follow is not None
                    else None,
                    override_tls=bool(override_tls)
                    if override_tls is not None
                    else None,
                    override_route_mode=override_route_mode,
                    override_tunnel_target_id=str(override_tunnel_target_id)
                    if override_tunnel_target_id
                    else None,
                    override_tunnel_id=str(override_tunnel_id)
                    if override_tunnel_id
                    else None,
                    expected_status=expected_status,
                    logs=logs,
                    start=start,
                )

            if proxy is not None:
                return await self._execute_via_proxy(
                    proxy=proxy,
                    actor=effective_actor,
                    method=str(override_method or "GET").upper(),
                    url=str(override_url or ""),
                    headers_dict=overrides_headers,
                    body_text=str(override_body) if override_body is not None else None,
                    timeout_seconds=float(override_timeout)
                    if override_timeout is not None
                    else 30.0,
                    follow_redirects=bool(override_follow)
                    if override_follow is not None
                    else True,
                    tls_verify=bool(override_tls) if override_tls is not None else True,
                    tunnel_target_id=str(override_tunnel_target_id)
                    if override_tunnel_target_id
                    else None,
                    tunnel_id=str(override_tunnel_id) if override_tunnel_id else None,
                    expected_status=expected_status,
                    logs=logs,
                    start=start,
                )

            return ExecutionResult(
                success=False,
                exit_code=1,
                error_message="API client and proxy services are not available.",
                logs=[
                    *logs,
                    ("ERROR", "API client and proxy services are not available."),
                ],
            )
        except TesterError as exc:
            elapsed_ms = round((time.perf_counter() - start) * 1000, 2)
            safe_msg = redact_secrets(f"{exc.code}: {exc.message}")
            logs.append(("ERROR", safe_msg))
            return ExecutionResult(
                success=False,
                exit_code=1,
                summary={"elapsedMs": elapsed_ms},
                error_message=safe_msg,
                logs=logs,
            )
        except Exception as exc:
            elapsed_ms = round((time.perf_counter() - start) * 1000, 2)
            safe_msg = redact_secrets(str(exc))
            error_stack = redact_secrets(traceback.format_exc())
            logs.append(("ERROR", f"Request failed after {elapsed_ms}ms: {safe_msg}"))
            return ExecutionResult(
                success=False,
                exit_code=1,
                summary={"elapsedMs": elapsed_ms},
                error_message=safe_msg,
                error_stack=error_stack,
                logs=logs,
            )

    async def _execute_via_api_client(
        self,
        *,
        api_client: ApiClientService,
        actor: Actor,
        request_id: str | None,
        collection_id: str | None,
        environment_id: str | None,
        override_method: str | None,
        override_url: str | None,
        override_headers: dict[str, Any],
        override_params: dict[str, Any],
        override_body: str | None,
        override_timeout: float | None,
        override_follow: bool | None,
        override_tls: bool | None,
        override_route_mode: RouteMode | None,
        override_tunnel_target_id: str | None,
        override_tunnel_id: str | None,
        expected_status: int | None,
        logs: list[tuple[str, str]],
        start: float,
    ) -> ExecutionResult:
        if request_id:
            detail = await api_client.get_request_detail(actor, request_id)
            saved_data = detail.data
            if (saved_data.pre_request_script and saved_data.pre_request_script.strip()) or (
                saved_data.post_request_script
                and saved_data.post_request_script.strip()
            ):
                logs.append(
                    (
                        "WARN",
                        "Browser JS pre/post-request scripts are skipped in headless scheduled runs.",
                    )
                )

            method: HttpMethod = (override_method or detail.summary.method)  # type: ignore[assignment]
            url = override_url if override_url is not None else detail.summary.url
            headers = _merge_headers(saved_data.headers, override_headers)
            params = _merge_params(saved_data.params, override_params)
            body_content = (
                override_body if override_body is not None else saved_data.body_content
            )
            body_type: BodyType = saved_data.body_type
            if override_body is not None and body_type == "none":
                body_type = "json"
            exec_input = ExecuteRequestInput(
                method=method,
                url=url,
                headers=headers,
                params=params,
                auth=saved_data.auth,
                body_type=body_type,
                body_content=body_content,
                timeout_seconds=override_timeout
                if override_timeout is not None
                else saved_data.timeout_seconds,
                follow_redirects=override_follow
                if override_follow is not None
                else saved_data.follow_redirects,
                tls_verify=override_tls
                if override_tls is not None
                else saved_data.tls_verify,
                route_mode=override_route_mode
                if override_route_mode is not None
                else saved_data.route_mode,
                tunnel_target_id=override_tunnel_target_id
                or saved_data.tunnel_target_id,
                tunnel_id=override_tunnel_id or saved_data.tunnel_id,
                environment_id=environment_id,
                collection_id=collection_id or detail.summary.collection_id,
                request_id=detail.summary.id,
            )
            logs.append(
                (
                    "INFO",
                    f"Executing saved API request {detail.summary.id}: {method} {redact_secrets(url)}",
                )
            )
        else:
            url = override_url or ""
            method = (override_method or "GET")  # type: ignore[assignment]
            logs.append(
                ("INFO", f"Executing API request: {method} {redact_secrets(url)}")
            )
            if not url:
                return ExecutionResult(
                    success=False,
                    exit_code=1,
                    error_message="Missing target URL or requestId in API client config.",
                    logs=logs,
                )
            body_type = "json" if override_body else "none"
            exec_input = ExecuteRequestInput(
                method=method,
                url=url,
                headers=_merge_headers([], override_headers),
                params=_merge_params([], override_params),
                body_type=body_type,
                body_content=override_body,
                timeout_seconds=override_timeout
                if override_timeout is not None
                else 30.0,
                follow_redirects=override_follow
                if override_follow is not None
                else True,
                tls_verify=override_tls if override_tls is not None else True,
                route_mode=override_route_mode,
                tunnel_target_id=override_tunnel_target_id,
                tunnel_id=override_tunnel_id,
                environment_id=environment_id,
                collection_id=collection_id,
            )

        exec_res = await api_client.execute(actor, exec_input, str(uuid_utils.uuid7()))
        elapsed_ms = round((time.perf_counter() - start) * 1000, 2)

        if exec_res.status == 0:
            err_text = redact_secrets(
                f"{exec_res.error_code or 'proxy.error'}: {exec_res.error_message or 'No HTTP response received.'}"
            )
            logs.append(("ERROR", err_text))
            return ExecutionResult(
                success=False,
                exit_code=1,
                summary={
                    "statusCode": 0,
                    "url": redact_secrets(exec_res.url),
                    "elapsedMs": elapsed_ms,
                    "historyId": exec_res.history_id,
                },
                error_message=err_text,
                logs=logs,
            )

        redacted_headers = _redact_headers(
            [(h.name, h.value) for h in exec_res.headers]
        )
        body_preview, body_truncated = (
            ("", False)
            if exec_res.is_binary
            else _safe_body_preview(exec_res.body)
        )
        logs.append(
            ("INFO", f"Response status: {exec_res.status} ({elapsed_ms}ms)")
        )
        if not exec_res.is_binary and body_preview:
            logs.append(("DEBUG", f"Response body preview: {body_preview[:500]}"))

        passed = True
        error_msg = None
        if expected_status is not None and exec_res.status != expected_status:
            passed = False
            error_msg = f"Expected HTTP {expected_status}, received {exec_res.status}"
            logs.append(("ERROR", error_msg))
        elif exec_res.status >= 400:
            passed = False
            error_msg = f"HTTP error status: {exec_res.status}"
            logs.append(("ERROR", error_msg))

        return ExecutionResult(
            success=passed,
            exit_code=0 if passed else 1,
            summary={
                "statusCode": exec_res.status,
                "statusText": exec_res.status_text,
                "url": redact_secrets(exec_res.url),
                "redirected": exec_res.redirected,
                "elapsedMs": elapsed_ms,
                "contentLength": exec_res.size_bytes,
                "headers": redacted_headers,
                "isBinary": exec_res.is_binary,
                "bodyPreview": body_preview,
                "bodyTruncated": body_truncated,
                "historyId": exec_res.history_id,
            },
            error_message=error_msg,
            logs=logs,
        )

    async def _execute_via_proxy(
        self,
        *,
        proxy: ProxyService,
        actor: Actor,
        method: str,
        url: str,
        headers_dict: dict[str, Any],
        body_text: str | None,
        timeout_seconds: float,
        follow_redirects: bool,
        tls_verify: bool,
        tunnel_target_id: str | None,
        tunnel_id: str | None,
        expected_status: int | None,
        logs: list[tuple[str, str]],
        start: float,
    ) -> ExecutionResult:
        logs.append(("INFO", f"Executing API request: {method} {redact_secrets(url)}"))
        if not url:
            return ExecutionResult(
                success=False,
                exit_code=1,
                error_message="Missing target URL in API client config.",
                logs=logs,
            )

        headers = [
            ProxyHeader(name=str(k), value=str(v))
            for k, v in headers_dict.items()
        ]
        body_b64 = (
            base64.b64encode(body_text.encode("utf-8")).decode("ascii")
            if body_text
            else None
        )
        proxy_req = ProxyRequest(
            url=url,
            method=method,  # type: ignore[arg-type]
            headers=headers,
            body_base64=body_b64,
            timeout_seconds=timeout_seconds,
            follow_redirects=follow_redirects,
            tls_verify=tls_verify,
            tunnel_target_id=tunnel_target_id,
            tunnel_id=tunnel_id,
        )
        res = await proxy.relay(actor, proxy_req, str(uuid_utils.uuid7()))
        body_raw = base64.b64decode(res.body_base64) if res.body_base64 else b""
        elapsed_ms = round((time.perf_counter() - start) * 1000, 2)
        body_text_out = body_raw.decode("utf-8", errors="replace")
        body_preview, body_truncated = _safe_body_preview(body_text_out)
        redacted_headers = _redact_headers([(h.name, h.value) for h in res.headers])

        logs.append(("INFO", f"Response status: {res.status} ({elapsed_ms}ms)"))
        if body_preview:
            logs.append(("DEBUG", f"Response body preview: {body_preview[:500]}"))

        passed = True
        error_msg = None
        if expected_status is not None and res.status != expected_status:
            passed = False
            error_msg = f"Expected HTTP {expected_status}, received {res.status}"
            logs.append(("ERROR", error_msg))
        elif res.status >= 400:
            passed = False
            error_msg = f"HTTP error status: {res.status}"
            logs.append(("ERROR", error_msg))

        return ExecutionResult(
            success=passed,
            exit_code=0 if passed else 1,
            summary={
                "statusCode": res.status,
                "statusText": res.status_text,
                "url": redact_secrets(res.url),
                "redirected": res.redirected,
                "elapsedMs": elapsed_ms,
                "contentLength": len(body_raw),
                "headers": redacted_headers,
                "isBinary": False,
                "bodyPreview": body_preview,
                "bodyTruncated": body_truncated,
            },
            error_message=error_msg,
            logs=logs,
        )
