"""MCP Streamable HTTP transport handlers (POST, GET SSE, DELETE, OPTIONS).

Compatible with MCP revisions 2024-11-05, 2025-03-26, 2025-06-18, and 2025-11-25,
as well as stateless clients that omit `Mcp-Session-Id`.
"""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator
from typing import Any
from urllib.parse import urlsplit

from litestar import Request, Response, delete, get, post
from litestar.enums import ScopeType
from litestar.middleware.base import ASGIMiddleware
from litestar.response import Stream
from litestar.types import ASGIApp, Receive, Scope, Send

from server.auth.actor import Actor
from server.auth.guards import is_origin_allowed, loopback_guard
from server.config import Settings
from server.mcp.context import ToolContext
from server.mcp.protocol import handle_payload
from server.mcp.sessions import McpSession, get_session_store
from server.mcp.spec import (
    INVALID_REQUEST,
    PARSE_ERROR,
    PROTOCOL_HEADER,
    PROTOCOL_VERSION,
    SESSION_HEADER,
    SESSION_NOT_FOUND,
    UNAUTHORIZED,
    is_valid_protocol_header,
    jsonrpc_error,
)

BODY_LIMIT = 1024 * 1024  # 1 MiB
SSE_KEEPALIVE_SECONDS = 15.0
WWW_AUTHENTICATE_HEADER = 'Bearer realm="harsha-mcp"'

CORS_ALLOW_METHODS = "GET, POST, DELETE, OPTIONS"
CORS_ALLOW_HEADERS = (
    "Authorization, Content-Type, Accept, "
    "Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID"
)
CORS_EXPOSE_HEADERS = f"{SESSION_HEADER}, {PROTOCOL_HEADER}"


def _settings_from_request(request: Request[Any, Any, Any]) -> Settings | None:
    settings = getattr(request.app.state, "settings", None)
    return settings if isinstance(settings, Settings) else None


def is_mcp_origin_allowed_values(
    origin: str | None,
    host: str | None,
    settings: Settings | None,
) -> bool:
    """Allow non-browser MCP clients (no Origin header) and validate browser Origins."""
    if not origin:
        return True
    cleaned = origin.strip()
    if not cleaned:
        return True
    if cleaned.lower() == "null":
        return False
    if settings is not None and is_origin_allowed(cleaned, settings, host=host):
        return True
    parsed_origin = urlsplit(cleaned)
    parsed_host = urlsplit(f"//{host}") if host else None
    return bool(
        parsed_origin.scheme in ("http", "https")
        and parsed_origin.hostname in ("127.0.0.1", "localhost", "::1")
        and parsed_host is not None
        and parsed_host.hostname
        in ("127.0.0.1", "localhost", "::1", "testserver.local")
    )


def is_mcp_origin_allowed(request: Request[Any, Any, Any]) -> bool:
    return is_mcp_origin_allowed_values(
        request.headers.get("origin"),
        request.headers.get("host"),
        _settings_from_request(request),
    )


def _cors_headers(request: Request[Any, Any, Any]) -> dict[str, str]:
    origin = request.headers.get("origin")
    if not origin or not is_mcp_origin_allowed(request):
        return {}
    return {
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Methods": CORS_ALLOW_METHODS,
        "Access-Control-Allow-Headers": CORS_ALLOW_HEADERS,
        "Access-Control-Expose-Headers": CORS_EXPOSE_HEADERS,
        "Vary": "Origin",
    }


def _check_access_policy(request: Request[Any, Any, Any]) -> Response[Any] | None:
    settings = _settings_from_request(request)
    if settings is not None and not settings.mcp_allow_remote:
        loopback_guard(request, None)  # type: ignore[arg-type]
    if not is_mcp_origin_allowed(request):
        return Response(
            jsonrpc_error(None, INVALID_REQUEST, "Origin is not allowed."),
            status_code=403,
            media_type="application/json",
        )
    return None


def _require_access_token_actor(
    request: Request[Any, Any, Any],
) -> Actor | Response[Any]:
    actor = request.scope["state"].get("actor")
    if not isinstance(actor, Actor) or actor.credential != "access_token":
        headers = {
            "WWW-Authenticate": WWW_AUTHENTICATE_HEADER,
            **_cors_headers(request),
        }
        return Response(
            jsonrpc_error(
                None,
                UNAUTHORIZED,
                "MCP requires a personal access token.",
            ),
            status_code=401,
            media_type="application/json",
            headers=headers,
        )
    return actor


def _validate_protocol_header(request: Request[Any, Any, Any]) -> Response[Any] | None:
    header = request.headers.get(PROTOCOL_HEADER.lower())
    if header is not None and not is_valid_protocol_header(header):
        return Response(
            jsonrpc_error(
                None,
                INVALID_REQUEST,
                f"Invalid {PROTOCOL_HEADER} header: {header!r}.",
            ),
            status_code=400,
            media_type="application/json",
            headers=_cors_headers(request),
        )
    return None


def _wants_sse_only(accept_header: str) -> bool:
    if not accept_header:
        return False
    lower = accept_header.lower()
    return (
        "text/event-stream" in lower
        and "application/json" not in lower
        and "*/*" not in lower
    )


def _accepts_any_mcp_media(accept_header: str) -> bool:
    if not accept_header:
        return True
    lower = accept_header.lower()
    return (
        "application/json" in lower
        or "text/event-stream" in lower
        or "*/*" in lower
    )


def _accepts_sse(accept_header: str) -> bool:
    if not accept_header:
        return True
    lower = accept_header.lower()
    return "text/event-stream" in lower or "*/*" in lower


def _format_sse_message(payload: Any) -> bytes:
    encoded = json.dumps(payload, separators=(",", ":"))
    return f"event: message\ndata: {encoded}\n\n".encode()


async def _handle_post(request: Request[Any, Any, Any]) -> Response[Any]:
    policy_error = _check_access_policy(request)
    if policy_error is not None:
        return policy_error

    actor_or_resp = _require_access_token_actor(request)
    if isinstance(actor_or_resp, Response):
        return actor_or_resp
    actor = actor_or_resp

    proto_error = _validate_protocol_header(request)
    if proto_error is not None:
        return proto_error

    cors = _cors_headers(request)
    accept = request.headers.get("accept", "")
    if not _accepts_any_mcp_media(accept):
        return Response(
            jsonrpc_error(
                None,
                INVALID_REQUEST,
                "Accept header must include application/json or text/event-stream.",
            ),
            status_code=406,
            media_type="application/json",
            headers=cors,
        )

    raw_body = await request.body()
    if not raw_body or not raw_body.strip():
        return Response(
            jsonrpc_error(None, PARSE_ERROR, "Parse error."),
            status_code=400,
            media_type="application/json",
            headers=cors,
        )
    try:
        payload = json.loads(raw_body)
    except (UnicodeDecodeError, json.JSONDecodeError):
        return Response(
            jsonrpc_error(None, PARSE_ERROR, "Parse error."),
            status_code=400,
            media_type="application/json",
            headers=cors,
        )

    store = get_session_store(request.app.state)
    incoming_session_id = request.headers.get(SESSION_HEADER.lower())
    session: McpSession | None = None
    is_initialize = _payload_has_initialize(payload)

    if incoming_session_id and not is_initialize:
        session = store.get(incoming_session_id, actor)
        if session is None:
            return Response(
                jsonrpc_error(
                    None,
                    SESSION_NOT_FOUND,
                    "Session not found or expired. Re-initialize to start a new session.",
                ),
                status_code=404,
                media_type="application/json",
                headers=cors,
            )

    state = request.scope["state"]
    ctx = ToolContext.from_state(request.app.state, actor, state["request_id"])
    outcome = await handle_payload(ctx, payload)

    if outcome.initialized_protocol_version is not None:
        session = store.create(actor, outcome.initialized_protocol_version)
    elif outcome.saw_initialized_notification and session is not None:
        store.mark_initialized(session.session_id, actor)

    response_headers = dict(cors)
    active_version = (
        session.protocol_version
        if session is not None
        else outcome.initialized_protocol_version or PROTOCOL_VERSION
    )
    response_headers[PROTOCOL_HEADER] = active_version
    if session is not None:
        response_headers[SESSION_HEADER] = session.session_id

    if outcome.response is None:
        return Response(b"", status_code=202, headers=response_headers)

    if _wants_sse_only(accept):
        chunk = _format_sse_message(outcome.response)

        async def _single_event() -> AsyncIterator[bytes]:
            yield chunk

        return Stream(
            _single_event(),
            status_code=200,
            media_type="text/event-stream",
            headers={
                **response_headers,
                "Cache-Control": "no-cache",
                "X-Accel-Buffering": "no",
            },
        )

    return Response(
        outcome.response,
        status_code=200,
        media_type="application/json",
        headers=response_headers,
    )


def _payload_has_initialize(payload: object) -> bool:
    if isinstance(payload, dict):
        return payload.get("method") == "initialize"
    if isinstance(payload, list):
        return any(
            isinstance(item, dict) and item.get("method") == "initialize"
            for item in payload
        )
    return False


async def _handle_get(request: Request[Any, Any, Any]) -> Response[Any]:
    policy_error = _check_access_policy(request)
    if policy_error is not None:
        return policy_error

    actor_or_resp = _require_access_token_actor(request)
    if isinstance(actor_or_resp, Response):
        return actor_or_resp
    actor = actor_or_resp

    proto_error = _validate_protocol_header(request)
    if proto_error is not None:
        return proto_error

    cors = _cors_headers(request)
    if not _accepts_sse(request.headers.get("accept", "")):
        return Response(
            jsonrpc_error(
                None,
                INVALID_REQUEST,
                "GET /mcp requires Accept: text/event-stream.",
            ),
            status_code=406,
            media_type="application/json",
            headers=cors,
        )

    store = get_session_store(request.app.state)
    incoming_session_id = request.headers.get(SESSION_HEADER.lower())
    session: McpSession | None = None
    if incoming_session_id:
        session = store.get(incoming_session_id, actor)
        if session is None:
            return Response(
                jsonrpc_error(
                    None,
                    SESSION_NOT_FOUND,
                    "Session not found or expired. Re-initialize to start a new session.",
                ),
                status_code=404,
                media_type="application/json",
                headers=cors,
            )

    headers = {
        **cors,
        PROTOCOL_HEADER: session.protocol_version if session else PROTOCOL_VERSION,
        "Cache-Control": "no-cache",
        "X-Accel-Buffering": "no",
    }
    if session is not None:
        headers[SESSION_HEADER] = session.session_id

    async def _event_stream() -> AsyncIterator[bytes]:
        yield b": connected\n\n"
        try:
            while True:
                if getattr(request.app.state, "is_shutting_down", False):
                    break
                if session is not None and session.closed:
                    break
                await asyncio.sleep(SSE_KEEPALIVE_SECONDS)
                if session is not None:
                    if session.closed:
                        break
                    session.touch()
                yield b": keepalive\n\n"
        except asyncio.CancelledError:
            return

    return Stream(
        _event_stream(),
        status_code=200,
        media_type="text/event-stream",
        headers=headers,
    )


async def _handle_delete(request: Request[Any, Any, Any]) -> Response[Any]:
    policy_error = _check_access_policy(request)
    if policy_error is not None:
        return policy_error

    actor_or_resp = _require_access_token_actor(request)
    if isinstance(actor_or_resp, Response):
        return actor_or_resp
    actor = actor_or_resp

    cors = _cors_headers(request)
    session_id = request.headers.get(SESSION_HEADER.lower())
    if not session_id:
        return Response(
            jsonrpc_error(
                None,
                INVALID_REQUEST,
                f"{SESSION_HEADER} header is required to close a session.",
            ),
            status_code=400,
            media_type="application/json",
            headers=cors,
        )

    store = get_session_store(request.app.state)
    if not store.close(session_id, actor):
        return Response(
            jsonrpc_error(None, SESSION_NOT_FOUND, "Session not found."),
            status_code=404,
            media_type="application/json",
            headers=cors,
        )
    return Response(b"", status_code=204, headers=cors)


class McpPreflightMiddleware(ASGIMiddleware):
    """Serve CORS preflight for `/mcp` before Litestar's auto-generated OPTIONS handler."""

    scopes = (ScopeType.HTTP,)

    async def handle(
        self,
        scope: Scope,
        receive: Receive,
        send: Send,
        next_app: ASGIApp,
    ) -> None:
        if scope.get("method") != "OPTIONS" or scope.get("path") not in ("/mcp", "/mcp/"):
            await next_app(scope, receive, send)
            return

        raw_headers = dict(scope.get("headers", ()))
        origin_raw = raw_headers.get(b"origin")
        host_raw = raw_headers.get(b"host")
        origin = origin_raw.decode("latin1") if origin_raw else None
        host = host_raw.decode("latin1") if host_raw else None
        app = scope.get("app")
        settings = getattr(getattr(app, "state", None), "settings", None)
        if not isinstance(settings, Settings):
            settings = None

        if not is_mcp_origin_allowed_values(origin, host, settings):
            await send({"type": "http.response.start", "status": 403, "headers": []})
            await send({"type": "http.response.body", "body": b""})
            return

        resp_headers: list[tuple[bytes, bytes]] = [
            (b"access-control-allow-methods", CORS_ALLOW_METHODS.encode("latin1")),
            (b"access-control-allow-headers", CORS_ALLOW_HEADERS.encode("latin1")),
            (b"access-control-expose-headers", CORS_EXPOSE_HEADERS.encode("latin1")),
        ]
        if origin:
            resp_headers.append((b"access-control-allow-origin", origin.encode("latin1")))
            resp_headers.append((b"vary", b"Origin"))

        await send(
            {"type": "http.response.start", "status": 204, "headers": resp_headers}
        )
        await send({"type": "http.response.body", "body": b""})


@post("/mcp", request_max_body_size=BODY_LIMIT)
async def mcp_endpoint(request: Request[Any, Any, Any]) -> Response[Any]:
    return await _handle_post(request)


@get("/mcp")
async def mcp_sse_endpoint(request: Request[Any, Any, Any]) -> Response[Any]:
    return await _handle_get(request)


@delete("/mcp", status_code=200)
async def mcp_delete_endpoint(request: Request[Any, Any, Any]) -> Response[Any]:
    return await _handle_delete(request)


mcp_handlers = [
    mcp_endpoint,
    mcp_sse_endpoint,
    mcp_delete_endpoint,
]
