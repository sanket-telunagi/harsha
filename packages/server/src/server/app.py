import html
import logging
import mimetypes
import os
import time
from pathlib import Path
from typing import Any, cast

import msgspec
import uuid_utils
from litestar import Litestar, Request, Response, get
from litestar.enums import ScopeType
from litestar.exceptions import HTTPException
from litestar.middleware.base import ASGIMiddleware
from litestar.static_files import create_static_files_router
from litestar.types import ASGIApp, Receive, Scope, Send

from server.admin import admin_handlers
from server.admin.log_store import RequestLogStore, load_log_settings
from server.ai.routes import ai_handlers
from server.ai.service import AIService
from server.ai.vault import AIKeyVault
from server.api_client.routes import api_client_handlers
from server.api_client.service import ApiClientService
from server.api_studio.history import HistoryService
from server.api_studio.routes import workspace_handlers
from server.api_studio.service import WorkspaceService
from server.auth.actor import Actor
from server.auth.repository import (
    get_session_by_hash,
    resolve_actor_from_access_token,
    resolve_actor_from_session,
    update_access_token_last_used,
    update_session_last_seen,
)
from server.auth.routes import auth_handlers
from server.auth.service import AuthService
from server.backup.routes import backup_handlers
from server.capabilities import ModuleCapabilityMiddleware, capability_handlers
from server.config import internal_api_url, load_settings
from server.connections.routes import connection_handlers
from server.connections.service import ConnectionService
from server.custom_tools.repository import CustomToolRepository
from server.custom_tools.service import CustomToolsService
from server.custom_tools.vault import CustomToolVault
from server.database.connection import borrow_read_connection, open_connection
from server.database.writer import DatabaseWriter
from server.datasets.routes import dataset_handlers
from server.datasets.service import DatasetService
from server.downloads import DownloadService, download_handlers
from server.email_templates.routes import email_template_handlers
from server.email_templates.service import EmailTemplateService
from server.errors import ApiErrorDetail, ApiErrorEnvelope, TesterError
from server.ide.routes import ide_handlers
from server.ide.service import IdeService
from server.k8s_flags import K8sFlagsService, k8s_flags_handlers
from server.kafka import KafkaService, kafka_handlers
from server.loadtest.routes import loadtest_handlers
from server.loadtest.service import LoadTestService
from server.mcp.routes import McpPreflightMiddleware, mcp_handlers
from server.mcp.sessions import McpSessionStore
from server.notebooks.routes import notebook_handlers
from server.notebooks.service import NotebookService
from server.paths import get_data_dir, get_db_path
from server.plugins.routes import plugin_handlers
from server.plugins.service import PluginService
from server.proxy.routes import proxy_handlers
from server.proxy.service import ProxyService
from server.scheduler.routes import scheduler_handlers
from server.scheduler.service import SchedulerService
from server.security.keys import get_or_create_data_key
from server.security.tokens import hash_token
from server.sequences.routes import sequence_handlers
from server.sequences.service import SequenceService
from server.ssh import SshExecService, ssh_handlers
from server.sync_events import SyncEventHub, resource_for_mutation
from server.sync_routes import sync_handlers
from server.tables.routes import table_handlers
from server.tables.service import TableService
from server.tunnels.leases import TunnelManager
from server.tunnels.lock import SupervisorLock
from server.tunnels.routes import tunnel_handlers
from server.tunnels.service import TunnelService
from server.tunnels.vault import TunnelVault
from server.version import get_release_identity
from server.web.custom_tools import custom_tools_handlers
from server.workbook.routes import workbook_handlers

logger = logging.getLogger(__name__)


class Health(msgspec.Struct, frozen=True):
    status: str
    version: str
    git_sha: str = "unknown"
    build_seq: int = 0


@get("/api/health", sync_to_thread=False)
def health() -> Health:
    ident = get_release_identity()
    return Health(
        status="ok",
        version=ident.version,
        git_sha=ident.git_sha,
        build_seq=ident.build_seq,
    )


@get("/api/ready", sync_to_thread=False)
def ready(request: Request) -> Response[dict[str, str | int]]:
    ident = get_release_identity()
    state = request.app.state
    if getattr(state, "is_shutting_down", False):
        return Response(
            content={
                "status": "not_ready",
                "version": ident.version,
                "git_sha": ident.git_sha,
                "build_seq": ident.build_seq,
                "reason": "shutting_down",
            },
            status_code=503,
        )
    if not getattr(state, "is_ready", False):
        return Response(
            content={
                "status": "not_ready",
                "version": ident.version,
                "git_sha": ident.git_sha,
                "build_seq": ident.build_seq,
                "reason": "starting",
            },
            status_code=503,
        )
    try:
        conn = open_connection(get_db_path())
        try:
            conn.execute("SELECT 1").fetchone()
        finally:
            conn.close()
    except Exception:
        return Response(
            content={
                "status": "not_ready",
                "version": ident.version,
                "git_sha": ident.git_sha,
                "build_seq": ident.build_seq,
                "reason": "database_unavailable",
            },
            status_code=503,
        )
    return Response(
        content={
            "status": "ready",
            "version": ident.version,
            "git_sha": ident.git_sha,
            "build_seq": ident.build_seq,
        },
        status_code=200,
    )


_LAST_USED_THROTTLE_MS = 5 * 60 * 1000
_token_last_used_cache: dict[str, int] = {}


class RequestLogMiddleware(ASGIMiddleware):
    scopes = (ScopeType.HTTP,)

    async def handle(
        self,
        scope: Scope,
        receive: Receive,
        send: Send,
        next_app: ASGIApp,
    ) -> None:
        path = scope.get("path", "")
        app: Litestar = scope["app"]
        log_store: RequestLogStore | None = getattr(app.state, "log_store", None)
        if log_store is None or log_store.should_skip(path):
            await next_app(scope, receive, send)
            return

        start = time.perf_counter()
        status_code = 500

        async def _send(message: Any) -> None:
            nonlocal status_code
            if message.get("type") == "http.response.start":
                status_code = int(message.get("status", 500))
            await send(message)

        try:
            await next_app(scope, receive, _send)
        finally:
            duration_ms = (time.perf_counter() - start) * 1000.0
            state = scope.get("state") or {}
            actor = state.get("actor")
            headers = dict(scope.get("headers") or [])
            ua_raw = headers.get(b"user-agent")
            client = scope.get("client")
            raw_query = (scope.get("query_string") or b"").decode("latin1")
            log_store.record(
                request_id=str(state.get("request_id", "")),
                method=str(scope.get("method", "GET")),
                path=path,
                raw_query=raw_query,
                status=status_code,
                duration_ms=duration_ms,
                user_id=actor.user_id if isinstance(actor, Actor) else None,
                team_id=actor.team_id if isinstance(actor, Actor) else None,
                credential=actor.credential if isinstance(actor, Actor) else None,
                client_ip=client[0] if client else None,
                user_agent=ua_raw.decode("latin1") if ua_raw else None,
            )


class RequestIdAndAuthMiddleware(ASGIMiddleware):
    scopes = (ScopeType.HTTP,)

    async def handle(
        self,
        scope: Scope,
        receive: Receive,
        send: Send,
        next_app: ASGIApp,
    ) -> None:
        req_id = str(uuid_utils.uuid7())
        state = scope["state"]
        state["request_id"] = req_id

        headers = dict(scope["headers"])
        auth_header_raw = headers.get(b"authorization")
        auth_header = auth_header_raw.decode("latin1") if auth_header_raw else None

        cookie_raw = headers.get(b"cookie")
        session_token: str | None = None
        if cookie_raw:
            for pair in cookie_raw.decode("latin1").split(";"):
                if "=" in pair:
                    k, v = pair.strip().split("=", 1)
                    if k == "tester_session":
                        session_token = v
                        break

        app: Litestar = scope["app"]
        # Fast path: skip SQLite entirely for unauthenticated calls (/api/health, /api/ready, static assets).
        if not auth_header and not session_token:
            state["actor"] = None
            await next_app(scope, receive, send)
            return

        session_data = None
        is_access_token = False
        with borrow_read_connection(get_db_path()) as conn:
            actor_or_pending = None
            if auth_header:
                scheme, _, secret = auth_header.partition(" ")
                secret = secret.strip()
                if scheme.lower() == "bearer" and secret.startswith("tst_at_"):
                    token_h = hash_token(secret)
                    actor_or_pending = resolve_actor_from_access_token(conn, token_h)
                    is_access_token = True
                elif scheme.lower() == "bearer" and secret.startswith("tst_nb_"):
                    nb_svc = getattr(app.state, "notebooks", None)
                    if isinstance(nb_svc, NotebookService):
                        actor_or_pending = nb_svc.resolve_kernel_token(
                            secret, conn=conn
                        )
                    if actor_or_pending is None:
                        raise TesterError(
                            "auth.invalid_credentials",
                            "Notebook session token is invalid or expired.",
                            401,
                        )
                else:
                    raise TesterError(
                        "auth.invalid_credentials", "Invalid bearer token.", 401
                    )
            elif session_token:
                token_h = hash_token(session_token)
                session_data = get_session_by_hash(conn, token_h)
                if session_data:
                    actor_or_pending = resolve_actor_from_session(conn, session_data)

            state["actor"] = actor_or_pending

        now_ms = int(time.time() * 1000)
        writer: DatabaseWriter = app.state.db_writer
        if is_access_token and isinstance(actor_or_pending, Actor):
            cred_id = actor_or_pending.credential_id
            last_w = _token_last_used_cache.get(cred_id, 0)
            if now_ms - last_w > _LAST_USED_THROTTLE_MS:
                if len(_token_last_used_cache) > 4096:
                    _token_last_used_cache.clear()
                _token_last_used_cache[cred_id] = now_ms
                await writer.execute_write(
                    lambda write_conn: update_access_token_last_used(write_conn, cred_id)
                )
        elif session_token and session_data:
            if now_ms - session_data["last_seen_at"] > _LAST_USED_THROTTLE_MS:
                await writer.execute_write(
                    lambda write_conn: update_session_last_seen(
                        write_conn,
                        session_data["id"],
                        session_data["last_seen_at"],
                    )
                )

        response_status: int | None = None

        async def capture_send(message: Any) -> None:
            nonlocal response_status
            if message["type"] == "http.response.start":
                response_status = message["status"]
            await send(message)

        await next_app(scope, receive, capture_send)
        if (
            response_status is not None
            and response_status < 400
            and scope.get("method") in {"POST", "PUT", "PATCH", "DELETE"}
            and isinstance(actor_or_pending, Actor)
        ):
            resource = resource_for_mutation(scope.get("path", ""))
            if resource:
                hub = getattr(app.state, "sync_events", None)
                if isinstance(hub, SyncEventHub):
                    client_id = headers.get(b"x-tester-sync-client", b"").decode(
                        "ascii", errors="ignore"
                    )
                    hub.publish(
                        actor_or_pending.user_id,
                        None if resource == "datasets" else actor_or_pending.team_id,
                        client_id,
                        resource,
                    )


SANDBOX_WORKER_CSP = (
    b"default-src 'none'; script-src 'self' 'unsafe-eval'; worker-src 'none'"
)


class SandboxWorkerCspMiddleware(ASGIMiddleware):
    """Lock down the API Studio script worker: no network, no nested workers.

    A dedicated worker takes its policy from its own script response, so the
    header goes on the built `script-sandbox.worker-*.js` asset.
    """

    scopes = (ScopeType.HTTP,)

    async def handle(
        self, scope: Scope, receive: Receive, send: Send, next_app: ASGIApp
    ) -> None:
        name = str(scope["path"]).rsplit("/", 1)[-1]
        if not (name.startswith("script-sandbox.worker") and name.endswith(".js")):
            await next_app(scope, receive, send)
            return

        async def send_with_csp(message: Any) -> None:
            if message["type"] == "http.response.start":
                headers = list(message.get("headers", []))
                headers.append((b"content-security-policy", SANDBOX_WORKER_CSP))
                headers.append((b"x-content-type-options", b"nosniff"))
                await send(cast(Any, {**message, "headers": headers}))
                return
            await send(message)

        await next_app(scope, receive, send_with_csp)


class StaticCacheControlMiddleware(ASGIMiddleware):
    """Ensure index.html is always revalidated while content-hashed /assets/* stay immutable."""

    scopes = (ScopeType.HTTP,)

    async def handle(
        self, scope: Scope, receive: Receive, send: Send, next_app: ASGIApp
    ) -> None:
        path = str(scope.get("path") or "")
        if _is_api_or_mcp_path(path):
            await next_app(scope, receive, send)
            return

        cache_header: bytes | None = None
        if path.startswith("/assets/"):
            cache_header = b"public, max-age=31536000, immutable"
        elif path in ("/", "/index.html") or "." not in path.rsplit("/", 1)[-1]:
            cache_header = b"no-store, no-cache, must-revalidate"

        if cache_header is None:
            await next_app(scope, receive, send)
            return

        async def send_with_cache(message: Any) -> None:
            if message["type"] == "http.response.start":
                status = int(message.get("status", 200))
                effective_header = (
                    cache_header
                    if status == 200
                    else b"no-store, no-cache, must-revalidate"
                )
                headers = [
                    (k, v)
                    for k, v in message.get("headers", [])
                    if k.lower() != b"cache-control"
                ]
                headers.append((b"cache-control", effective_header))
                await send(cast(Any, {**message, "headers": headers}))
                return
            await send(message)

        await next_app(scope, receive, send_with_cache)


def _is_api_or_mcp_path(path: str) -> bool:
    return (
        path == "/api"
        or path.startswith("/api/")
        or path == "/mcp"
        or path.startswith("/mcp/")
    )


def _render_error_html(
    status_code: int,
    code: str,
    title: str,
    message: str,
    path: str,
    request_id: str,
) -> bytes:
    escaped_title = html.escape(title)
    escaped_code = html.escape(code)
    escaped_message = html.escape(message)
    escaped_path = html.escape(path)
    escaped_req_id = html.escape(request_id)
    doc = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{escaped_title} · Harsha</title>
  <style>
    :root {{
      --bg: #09090b;
      --card-bg: #18181b;
      --border: #27272a;
      --text: #fafafa;
      --text-muted: #a1a1aa;
      --accent: #ef4444;
      --btn-bg: #27272a;
      --btn-hover: #3f3f46;
      --btn-text: #fafafa;
    }}
    * {{ box-sizing: border-box; margin: 0; padding: 0; }}
    body {{
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
    }}
    .card {{
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 12px;
      max-width: 520px;
      width: 100%;
      padding: 32px;
      box-shadow: 0 10px 25px rgba(0,0,0,0.5);
    }}
    .icon-wrap {{
      width: 48px;
      height: 48px;
      border-radius: 50%;
      background: rgba(239, 68, 68, 0.12);
      color: var(--accent);
      display: flex;
      align-items: center;
      justify-content: center;
      margin-bottom: 20px;
      font-size: 22px;
      font-weight: bold;
    }}
    .badge {{
      display: inline-block;
      padding: 4px 8px;
      border-radius: 6px;
      background: #27272a;
      color: var(--text-muted);
      font-size: 12px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      margin-bottom: 12px;
    }}
    h1 {{
      font-size: 20px;
      font-weight: 600;
      margin-bottom: 8px;
      color: var(--text);
    }}
    p {{
      font-size: 14px;
      line-height: 1.5;
      color: var(--text-muted);
      margin-bottom: 24px;
    }}
    .meta-box {{
      background: #09090b;
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 12px 14px;
      margin-bottom: 24px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 12px;
      color: var(--text-muted);
      word-break: break-all;
    }}
    .meta-box div {{ margin-bottom: 4px; }}
    .meta-box div:last-child {{ margin-bottom: 0; }}
    .meta-label {{ color: #71717a; }}
    .actions {{
      display: flex;
      gap: 12px;
      flex-wrap: wrap;
    }}
    .btn {{
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 8px 16px;
      border-radius: 8px;
      font-size: 13px;
      font-weight: 500;
      text-decoration: none;
      cursor: pointer;
      transition: all 0.15s ease;
      border: 1px solid var(--border);
      background: var(--btn-bg);
      color: var(--btn-text);
    }}
    .btn:hover {{
      background: var(--btn-hover);
    }}
    .btn-primary {{
      background: #fafafa;
      color: #09090b;
      border-color: #fafafa;
    }}
    .btn-primary:hover {{
      background: #e4e4e7;
    }}
  </style>
</head>
<body>
  <div class="card">
    <div class="icon-wrap">!</div>
    <div class="badge">{status_code} · {escaped_code}</div>
    <h1>{escaped_title}</h1>
    <p>{escaped_message}</p>
    <div class="meta-box">
      <div><span class="meta-label">Path:</span> {escaped_path}</div>
      <div><span class="meta-label">Request ID:</span> {escaped_req_id}</div>
    </div>
    <div class="actions">
      <button class="btn btn-primary" onclick="window.location.reload()">Reload page</button>
      <a class="btn" href="/">Return to home</a>
      <a class="btn" href="/sign-in">Sign in</a>
    </div>
  </div>
</body>
</html>"""
    return doc.encode("utf-8")


def tester_exception_handler(
    request: Request[Any, Any, Any], exc: Exception
) -> Response[Any]:
    req_id = getattr(request.state, "request_id", str(uuid_utils.uuid7()))
    path = request.url.path
    accept = request.headers.get("accept", "")
    is_api = _is_api_or_mcp_path(path)
    last_segment = path.rsplit("/", 1)[-1]
    has_file_ext = "." in last_segment
    is_html_request = request.method == "GET" and (
        "text/html" in accept or not has_file_ext
    )

    if isinstance(exc, BaseExceptionGroup):
        for sub in exc.exceptions:
            if isinstance(sub, (TesterError, HTTPException)):
                exc = sub
                break
        else:
            if len(exc.exceptions) == 1 and isinstance(exc.exceptions[0], Exception):
                exc = exc.exceptions[0]
            elif any(isinstance(sub, ValueError) for sub in exc.exceptions):
                val_err = next(
                    sub for sub in exc.exceptions if isinstance(sub, ValueError)
                )
                exc = TesterError("server.invalid_request", str(val_err), 400)

    if isinstance(exc, TesterError):
        if is_html_request and not is_api:
            return Response(
                content=_render_error_html(
                    status_code=exc.status_code,
                    code=exc.code,
                    title="Request Error",
                    message=exc.message,
                    path=path,
                    request_id=req_id,
                ),
                media_type="text/html",
                status_code=exc.status_code,
            )
        envelope = ApiErrorEnvelope(
            error=ApiErrorDetail(
                code=exc.code,
                message=exc.message,
                request_id=req_id,
                fields=exc.fields,
            )
        )
        headers: dict[str, str] | None = None
        if exc.status_code == 401 and path in ("/mcp", "/mcp/"):
            headers = {"WWW-Authenticate": 'Bearer realm="harsha-mcp"'}
        return Response(envelope, status_code=exc.status_code, headers=headers)

    if isinstance(exc, HTTPException):
        if exc.status_code == 404 and request.method == "GET" and not is_api:
            static_dir = _resolve_static_dir()
            if static_dir is not None:
                if has_file_ext:
                    rel = path.lstrip("/")
                    try:
                        root_resolved = static_dir.resolve()
                        candidate = (root_resolved / rel).resolve()
                        if candidate.is_relative_to(root_resolved) and candidate.is_file():
                            mime, _ = mimetypes.guess_type(candidate.name)
                            if candidate.suffix.lower() in (".js", ".mjs"):
                                mime = "text/javascript"
                            elif candidate.suffix.lower() == ".css":
                                mime = "text/css"
                            elif candidate.suffix.lower() == ".wasm":
                                mime = "application/wasm"
                            return Response(
                                content=candidate.read_bytes(),
                                media_type=mime or "application/octet-stream",
                                status_code=200,
                                headers=(
                                    {"Cache-Control": "public, max-age=31536000, immutable"}
                                    if path.startswith("/assets/")
                                    else {"Cache-Control": "no-cache"}
                                ),
                            )
                    except (OSError, ValueError):
                        pass
                if has_file_ext and path.startswith("/assets/"):
                    logger.warning(
                        "Static asset missing: %s (resolved static_dir=%s)",
                        path,
                        static_dir,
                    )
                if "text/html" in accept or not has_file_ext:
                    index_file = static_dir / "index.html"
                    if index_file.is_file():
                        return Response(
                            content=index_file.read_bytes(),
                            media_type="text/html",
                            status_code=200,
                            headers={
                                "Cache-Control": "no-store, no-cache, must-revalidate",
                                "Pragma": "no-cache",
                            },
                        )
            settings = getattr(request.app.state, "settings", None)
            if (
                settings
                and getattr(settings, "dev_mode", False)
                and getattr(settings, "origin", None)
            ):
                return Response(
                    content=None,
                    status_code=307,
                    headers={"location": f"{settings.origin.rstrip('/')}{path}"},
                )

        message = (
            "Request body is too large."
            if exc.status_code == 413
            else str(exc.detail or "Request could not be processed.")
        )
        title = "Request Error"
        if exc.status_code == 404:
            code = "server.not_found"
            title = "Page Not Found"
        elif exc.status_code == 405:
            code = "server.method_not_allowed"
            title = "Method Not Allowed"
        elif exc.status_code == 413:
            code = "server.payload_too_large"
            title = "Payload Too Large"
        elif exc.status_code == 415:
            code = "server.unsupported_media_type"
            title = "Unsupported Media Type"
        elif 400 <= exc.status_code < 500:
            code = "server.invalid_request"
            title = "Invalid Request"
        else:
            code = "server.request_error"
            title = "Server Error"

        if is_html_request and not is_api:
            return Response(
                content=_render_error_html(
                    status_code=exc.status_code,
                    code=code,
                    title=title,
                    message=message,
                    path=path,
                    request_id=req_id,
                ),
                media_type="text/html",
                status_code=exc.status_code,
            )

        envelope = ApiErrorEnvelope(
            error=ApiErrorDetail(
                code=code,
                message=message,
                request_id=req_id,
            )
        )
        return Response(envelope, status_code=exc.status_code)

    logger.exception("Unhandled server exception: %s", exc)
    if is_html_request and not is_api:
        return Response(
            content=_render_error_html(
                status_code=500,
                code="server.internal_error",
                title="Application Error",
                message="An unexpected server error occurred.",
                path=path,
                request_id=req_id,
            ),
            media_type="text/html",
            status_code=500,
        )

    envelope = ApiErrorEnvelope(
        error=ApiErrorDetail(
            code="server.internal_error",
            message="An internal error occurred.",
            request_id=req_id,
        )
    )
    return Response(envelope, status_code=500)


async def on_startup(app: Litestar) -> None:
    settings = load_settings()
    writer = DatabaseWriter(get_db_path())
    await writer.start()
    app.state.settings = settings
    app.state.db_writer = writer
    app.state.auth_service = AuthService(writer, settings)

    data_key = get_or_create_data_key()
    connections = ConnectionService(
        writer,
        TunnelVault(data_key, "workbook connection secret encryption"),
        lambda: _tunnel_service(app),
        settings,
    )
    app.state.connections = connections
    sealed = await connections.seal_plaintext()
    if sealed:
        logger.info(
            "Encrypted %d connection configs and scripts saved in plaintext", sealed
        )
    workspaces = WorkspaceService(
        writer, TunnelVault(data_key, "api studio workspace encryption")
    )
    history = HistoryService(
        writer, TunnelVault(data_key, "api studio history encryption"), workspaces
    )
    app.state.api_workspaces = workspaces
    app.state.api_history = history
    app.state.proxy = ProxyService(
        writer,
        settings,
        tunnels=lambda: _tunnel_manager(app),
        recorder=history.record,
    )
    app.state.k8s_flags = K8sFlagsService(
        writer,
        settings,
        tunnels=lambda: _tunnel_manager(app),
    )
    app.state.ssh_exec = SshExecService(
        writer,
        tunnels=lambda: _tunnel_manager(app),
    )
    app.state.kafka = KafkaService(
        writer,
        tunnels=lambda: _tunnel_manager(app),
    )
    app.state.downloads = DownloadService(
        tunnels=lambda: _tunnel_manager(app),
    )
    sequences = SequenceService(writer)
    app.state.sequences = sequences
    tables = TableService(writer)
    app.state.tables = tables
    app.state.email_templates = EmailTemplateService(writer, tables, settings)
    api_client = ApiClientService(
        writer,
        TunnelVault(data_key, "api client vault encryption"),
        proxy_service=app.state.proxy,
        sequence_service=sequences,
    )
    app.state.api_client = api_client

    lock = SupervisorLock(get_data_dir() / "tunnels.lock")
    if lock.acquire():
        vault = TunnelVault(data_key)
        manager = TunnelManager(writer, vault)
        app.state.tunnel_lock = lock
        app.state.tunnel_manager = manager
        app.state.tunnels = TunnelService(writer, settings, manager, vault)
        await manager.start()
    else:
        logger.error(
            "Another Tester process holds the tunnel supervisor lock; tunnels are disabled "
            "in this process. Run the server with a single worker."
        )

    loadtest = LoadTestService(
        writer,
        TunnelVault(data_key, "load test runner encryption"),
        lambda: _tunnel_manager(app),
        tables=lambda: getattr(app.state, "tables", None),
    )
    app.state.loadtest = loadtest
    if isinstance(getattr(app.state, "tunnel_lock", None), SupervisorLock):
        await loadtest.start()

    app.state.datasets = DatasetService(writer)

    custom_tool_vault = CustomToolVault(data_key)
    custom_tool_repo = CustomToolRepository(writer, vault=custom_tool_vault)
    custom_tools = CustomToolsService(writer, custom_tool_repo, custom_tool_vault)
    custom_tools.app_state = app.state
    app.state.custom_tools = custom_tools
    app.state.ai = AIService(writer, AIKeyVault(data_key), app.state, get_data_dir())

    notebooks = NotebookService(writer)
    app.state.notebooks = notebooks
    notebooks.start()

    api_base_url = internal_api_url(settings)
    plugins = PluginService(settings, api_url=api_base_url)
    app.state.plugins = plugins
    await plugins.start()

    ide = IdeService(writer, plugins, settings)
    app.state.ide = ide

    scheduler = SchedulerService(
        writer,
        TunnelVault(data_key, "scheduler configuration encryption"),
        connections_getter=lambda: getattr(app.state, "connections", None),
        custom_tools_getter=lambda: getattr(app.state, "custom_tools", None),
        tunnels_getter=lambda: _tunnel_service(app),
        loadtest_getter=lambda: getattr(app.state, "loadtest", None),
        notebooks_getter=lambda: getattr(app.state, "notebooks", None),
        api_client_getter=lambda: getattr(app.state, "api_client", None),
        proxy_getter=lambda: getattr(app.state, "proxy", None),
        api_url_getter=lambda: api_base_url,
    )
    app.state.scheduler = scheduler
    app.state.started_at_ms = int(time.time() * 1000)
    log_store = RequestLogStore()
    try:
        with borrow_read_connection(get_db_path()) as lconn:
            log_store.update_settings(load_log_settings(lconn))
    except Exception:
        pass
    app.state.log_store = log_store
    await log_store.start()
    app.state.is_shutting_down = False
    app.state.is_ready = True
    await scheduler.start()

    if not os.environ.get("PYTEST_CURRENT_TEST"):
        import threading

        from server.custom_tools.marimo_embed import warmup_marimo_imports
        from server.database.maintenance import DatabaseMaintenanceLoop

        db_maint = DatabaseMaintenanceLoop(writer)
        app.state.db_maintenance = db_maint
        await db_maint.start()

        threading.Thread(
            target=warmup_marimo_imports,
            name="marimo-warmup",
            daemon=True,
        ).start()


def _tunnel_service(app: Litestar) -> TunnelService | None:
    service = getattr(app.state, "tunnels", None)
    return service if isinstance(service, TunnelService) else None


def _tunnel_manager(app: Litestar) -> TunnelManager | None:
    manager = getattr(app.state, "tunnel_manager", None)
    return manager if isinstance(manager, TunnelManager) else None


async def on_shutdown(app: Litestar) -> None:
    app.state.is_shutting_down = True
    app.state.is_ready = False
    scheduler = getattr(app.state, "scheduler", None)
    if isinstance(scheduler, SchedulerService):
        await scheduler.close()
    notebooks = getattr(app.state, "notebooks", None)
    if isinstance(notebooks, NotebookService):
        await notebooks.close()
    from server.custom_tools.marimo_embed import marimo_registry

    marimo_registry.shutdown_all()
    plugins = getattr(app.state, "plugins", None)
    if isinstance(plugins, PluginService):
        await plugins.close()
    loadtest = getattr(app.state, "loadtest", None)
    if isinstance(loadtest, LoadTestService):
        await loadtest.close()
    connections = getattr(app.state, "connections", None)
    if isinstance(connections, ConnectionService):
        await connections.close()
    proxy = getattr(app.state, "proxy", None)
    if isinstance(proxy, ProxyService):
        await proxy.close()
    k8s_flags = getattr(app.state, "k8s_flags", None)
    if isinstance(k8s_flags, K8sFlagsService):
        await k8s_flags.close()
    downloads = getattr(app.state, "downloads", None)
    if isinstance(downloads, DownloadService):
        await downloads.close()
    api_client = getattr(app.state, "api_client", None)
    if isinstance(api_client, ApiClientService):
        await api_client.close()
    custom_tools = getattr(app.state, "custom_tools", None)
    if isinstance(custom_tools, CustomToolsService):
        await custom_tools.close()
    ai = getattr(app.state, "ai", None)
    if isinstance(ai, AIService):
        await ai.close()
    manager = getattr(app.state, "tunnel_manager", None)
    if isinstance(manager, TunnelManager):
        await manager.stop()
    lock = getattr(app.state, "tunnel_lock", None)
    if isinstance(lock, SupervisorLock):
        lock.release()
    db_maint = getattr(app.state, "db_maintenance", None)
    if db_maint is not None:
        await db_maint.stop()
    writer = getattr(app.state, "db_writer", None)
    if isinstance(writer, DatabaseWriter):
        await writer.stop()
    log_store = getattr(app.state, "log_store", None)
    if isinstance(log_store, RequestLogStore):
        await log_store.stop()
    mcp_sessions = getattr(app.state, "mcp_sessions", None)
    if isinstance(mcp_sessions, McpSessionStore):
        mcp_sessions.clear()


def _resolve_static_dir() -> Path | None:
    override = os.environ.get("TESTER_STATIC_DIR")
    if override:
        path = Path(override)
        if path.is_dir() and (path / "index.html").is_file():
            return path
    from server.paths import get_bundle_dir

    bundle_dist = get_bundle_dir() / "web" / "app" / "dist"
    if bundle_dist.is_dir() and (bundle_dist / "index.html").is_file():
        return bundle_dist
    repo_root = Path(__file__).resolve().parents[4]
    repo_dist = repo_root / "web" / "app" / "dist"
    if repo_dist.is_dir() and (repo_dist / "index.html").is_file():
        return repo_dist
    cwd_dist = Path.cwd() / "web" / "app" / "dist"
    if cwd_dist.is_dir() and (cwd_dist / "index.html").is_file():
        return cwd_dist
    data_dist = get_data_dir() / "dist"
    if data_dist.is_dir() and (data_dist / "index.html").is_file():
        return data_dist
    return None


def create_app() -> Litestar:
    handlers: list[Any] = [
        health,
        ready,
        *mcp_handlers,
        *auth_handlers,
        *admin_handlers,
        *backup_handlers,
        *capability_handlers,
        *workbook_handlers,
        *connection_handlers,
        *tunnel_handlers,
        *proxy_handlers,
        *k8s_flags_handlers,
        *ssh_handlers,
        *kafka_handlers,
        *download_handlers,
        *workspace_handlers,
        *loadtest_handlers,
        *api_client_handlers,
        *custom_tools_handlers,
        *scheduler_handlers,
        *notebook_handlers,
        *plugin_handlers,
        *ide_handlers,
        *ai_handlers,
        *sequence_handlers,
        *table_handlers,
        *email_template_handlers,
        *dataset_handlers,
        *sync_handlers,
    ]
    static_dir = _resolve_static_dir()
    if static_dir is not None:
        handlers.append(
            create_static_files_router(
                path="/",
                directories=[static_dir],
                html_mode=True,
            )
        )

    app = Litestar(
        route_handlers=handlers,
        middleware=[
            McpPreflightMiddleware(),
            SandboxWorkerCspMiddleware(),
            StaticCacheControlMiddleware(),
            RequestIdAndAuthMiddleware(),
            RequestLogMiddleware(),
            ModuleCapabilityMiddleware(),
        ],
        exception_handlers={
            TesterError: tester_exception_handler,
            Exception: tester_exception_handler,
        },
        on_startup=[on_startup],
        on_shutdown=[on_shutdown],
        request_max_body_size=8 * 1024,
    )
    app.state.sync_events = SyncEventHub()
    app.state.mcp_sessions = McpSessionStore()
    return app


app = create_app()
