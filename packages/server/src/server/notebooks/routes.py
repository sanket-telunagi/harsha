from __future__ import annotations

import asyncio
import contextlib
import logging
from typing import Any, cast

import httpx
import websockets
from litestar import (
    Request,
    Response,
    WebSocket,
    delete,
    get,
    patch,
    post,
    put,
    route,
    websocket,
)
from litestar.enums import HttpMethod
from litestar.params import FromPath, FromQuery
from litestar.status_codes import WS_1008_POLICY_VIOLATION

from server.auth.actor import Actor
from server.auth.guards import (
    is_origin_allowed,
    require_actor,
    require_token_scope,
    web_client_guard,
)
from server.auth.repository import (
    get_session_by_hash,
    resolve_actor_from_access_token,
    resolve_actor_from_session,
)
from server.auth.service import ALLOWED_ACCESS_TOKEN_SCOPES
from server.connections.schemas import OkResponse
from server.database.connection import open_connection
from server.errors import TesterError
from server.mcp.tools import call_tool as mcp_call_tool
from server.mcp.tools import visible_tools as mcp_visible_tools
from server.notebooks.packages import (
    CheckPackagesRequest,
    InstallPackagesRequest,
    InstallPackagesResponse,
    PackageCheckResponse,
    PackagePolicyView,
    PackagesListResponse,
    UpdatePackagePolicyRequest,
)
from server.notebooks.schemas import (
    CreateNotebookRequest,
    GrantNotebookShareRequest,
    NotebookHeadlessResponse,
    NotebookMode,
    NotebookResponse,
    NotebookSessionResponse,
    NotebookSharesResponse,
    NotebooksListResponse,
    RunNotebookHeadlessRequest,
    ShareableUsersResponse,
    StartNotebookSessionRequest,
    UpdateNotebookRequest,
    UpdateNotebookSharingRequest,
)
from server.notebooks.service import NotebookService
from server.paths import get_db_path
from server.security.tokens import hash_token

logger = logging.getLogger(__name__)

BODY_LIMIT = 4 * 1024 * 1024
PROXY_BODY_LIMIT = 16 * 1024 * 1024

READ_GUARDS = [require_actor, require_token_scope("notebooks.read")]
WRITE_GUARDS = [web_client_guard, require_actor, require_token_scope("notebooks.write")]

_HOP_BY_HOP = frozenset(
    {
        "connection",
        "keep-alive",
        "proxy-authenticate",
        "proxy-authorization",
        "te",
        "trailers",
        "transfer-encoding",
        "upgrade",
        "host",
        "cookie",
        "content-length",
    }
)


def _ctx(request: Request[Any, Any, Any]) -> tuple[Actor, NotebookService, str]:
    state = request.scope["state"]
    service = getattr(request.app.state, "notebooks", None)
    if not isinstance(service, NotebookService):
        raise TesterError(
            "notebook.unavailable", "Marimo notebook service is not ready.", 503
        )
    return state["actor"], service, state["request_id"]


def _api_url_from_request(request: Request[Any, Any, Any]) -> str:
    server_info = request.scope.get("server")
    if (
        isinstance(server_info, (tuple, list))
        and len(server_info) >= 2
        and isinstance(server_info[1], (int, str))
        and server_info[1]
    ):
        return f"http://127.0.0.1:{int(server_info[1])}"
    settings = getattr(request.app.state, "settings", None)
    port = getattr(settings, "port", 8787)
    return f"http://127.0.0.1:{port}"


def _allowed_origins_for_marimo(request: Request[Any, Any, Any]) -> tuple[str, ...]:
    origins: list[str] = []
    settings = getattr(request.app.state, "settings", None)
    host = request.headers.get("host")
    if host:
        scheme = request.url.scheme or "http"
        origins.append(f"{scheme}://{host}")
    if settings is not None:
        if getattr(settings, "origin", None):
            origins.append(str(settings.origin))
        for item in getattr(settings, "allowed_origins", ()):
            origins.append(str(item))
        req_origin = request.headers.get("origin")
        if req_origin and is_origin_allowed(req_origin, settings, host=host):
            origins.append(req_origin)
    return tuple(dict.fromkeys(origins))


def _check_proxy_origin(request: Request[Any, Any, Any]) -> None:
    auth_header = request.headers.get("authorization")
    if auth_header and auth_header.strip().lower().startswith("bearer "):
        return
    if request.method in ("POST", "PUT", "PATCH", "DELETE"):
        settings = request.app.state.settings
        origin = request.headers.get("origin")
        host = request.headers.get("host")
        if origin is not None:
            if not is_origin_allowed(origin, settings, host=host):
                raise TesterError(
                    "auth.forbidden", "Request origin is not allowed.", 403
                )
        elif request.headers.get("x-tester-client") != "web":
            raise TesterError("auth.forbidden", "Missing request origin.", 403)


def _resolve_ws_actor(socket: WebSocket[Any, Any, Any]) -> Actor | None:
    auth_header = socket.headers.get("authorization")
    if auth_header:
        scheme, _, secret = auth_header.partition(" ")
        if scheme.lower() == "bearer":
            svc = getattr(socket.app.state, "notebooks", None)
            if isinstance(svc, NotebookService) and secret.startswith("tst_nb_"):
                conn = open_connection(get_db_path())
                try:
                    return svc.resolve_kernel_token(secret, conn=conn)
                finally:
                    conn.close()
            if secret.startswith("tst_at_"):
                conn = open_connection(get_db_path())
                try:
                    return resolve_actor_from_access_token(conn, hash_token(secret))
                except Exception:
                    return None
                finally:
                    conn.close()

    settings = getattr(socket.app.state, "settings", None)
    origin = socket.headers.get("origin")
    host = socket.headers.get("host")
    if settings is None or not is_origin_allowed(origin, settings, host=host):
        return None

    cookie_raw = socket.headers.get("cookie")
    if not cookie_raw:
        return None
    cookies: dict[str, str] = {}
    for pair in cookie_raw.split(";"):
        if "=" in pair:
            k, v = pair.strip().split("=", 1)
            cookies[k] = v
    session_token = cookies.get("tester_session")
    if not session_token:
        return None
    conn = open_connection(get_db_path())
    try:
        session_data = get_session_by_hash(conn, hash_token(session_token))
        if not session_data:
            return None
        actor = resolve_actor_from_session(conn, session_data)
        return actor if isinstance(actor, Actor) else None
    except Exception:
        return None
    finally:
        conn.close()


@get("/api/notebooks", guards=READ_GUARDS)
async def notebooks_list(
    request: Request[Any, Any, Any],
    scope: FromQuery[str | None] = None,
    search: FromQuery[str | None] = None,
) -> NotebooksListResponse:
    actor, service, _ = _ctx(request)
    return NotebooksListResponse(
        notebooks=service.list_notebooks(actor, scope=scope, search=search)
    )


@post(
    "/api/notebooks",
    guards=WRITE_GUARDS,
    status_code=201,
    request_max_body_size=BODY_LIMIT,
)
async def notebooks_create(
    request: Request[Any, Any, Any], data: CreateNotebookRequest
) -> NotebookResponse:
    actor, service, request_id = _ctx(request)
    return NotebookResponse(
        notebook=await service.create_notebook(actor, data, request_id)
    )


@get("/api/notebooks/share-users", guards=READ_GUARDS)
async def notebooks_share_users(
    request: Request[Any, Any, Any],
    q: FromQuery[str] = "",
) -> ShareableUsersResponse:
    actor, service, _ = _ctx(request)
    return ShareableUsersResponse(users=service.search_shareable_users(actor, q))


# --- Secure Deduplicated Managed Packages ---


@get("/api/notebooks/packages", guards=READ_GUARDS)
async def notebooks_packages_list(
    request: Request[Any, Any, Any],
) -> PackagesListResponse:
    _, service, _ = _ctx(request)
    return service.packages.list_packages()


@post(
    "/api/notebooks/packages/check",
    guards=READ_GUARDS,
    status_code=200,
    request_max_body_size=BODY_LIMIT,
)
async def notebooks_packages_check(
    request: Request[Any, Any, Any],
    data: CheckPackagesRequest,
) -> PackageCheckResponse:
    actor, service, _ = _ctx(request)
    return service.packages.check_packages(actor, data.packages)


@post(
    "/api/notebooks/packages/install",
    guards=WRITE_GUARDS,
    status_code=200,
    request_max_body_size=BODY_LIMIT,
)
async def notebooks_packages_install(
    request: Request[Any, Any, Any],
    data: InstallPackagesRequest,
) -> InstallPackagesResponse:
    actor, service, request_id = _ctx(request)
    return await service.packages.install_packages(actor, data, request_id)


@get("/api/notebooks/packages/policy", guards=READ_GUARDS)
async def notebooks_packages_get_policy(
    request: Request[Any, Any, Any],
) -> PackagePolicyView:
    _, service, _ = _ctx(request)
    return service.packages.get_policy()


@put(
    "/api/notebooks/packages/policy",
    guards=WRITE_GUARDS,
    status_code=200,
    request_max_body_size=BODY_LIMIT,
)
async def notebooks_packages_update_policy(
    request: Request[Any, Any, Any],
    data: UpdatePackagePolicyRequest,
) -> PackagePolicyView:
    actor, service, request_id = _ctx(request)
    return await service.packages.update_policy(actor, data, request_id)


@delete(
    "/api/notebooks/packages/{package_name:str}",
    guards=WRITE_GUARDS,
    status_code=200,
)
async def notebooks_packages_uninstall(
    request: Request[Any, Any, Any],
    package_name: FromPath[str],
) -> OkResponse:
    actor, service, request_id = _ctx(request)
    await service.packages.uninstall_package(actor, package_name, request_id)
    return OkResponse()


@get("/api/notebooks/{notebook_id:str}/dependencies", guards=READ_GUARDS)
async def notebooks_dependencies(
    request: Request[Any, Any, Any],
    notebook_id: FromPath[str],
) -> PackageCheckResponse:
    actor, service, _ = _ctx(request)
    return service.check_notebook_dependencies(actor, notebook_id)


@get("/api/notebooks/{notebook_id:str}", guards=READ_GUARDS)
async def notebooks_get(
    request: Request[Any, Any, Any], notebook_id: FromPath[str]
) -> NotebookResponse:
    actor, service, _ = _ctx(request)
    return NotebookResponse(notebook=service.get_notebook(actor, notebook_id))


@patch(
    "/api/notebooks/{notebook_id:str}",
    guards=WRITE_GUARDS,
    request_max_body_size=BODY_LIMIT,
)
async def notebooks_update(
    request: Request[Any, Any, Any],
    notebook_id: FromPath[str],
    data: UpdateNotebookRequest,
) -> NotebookResponse:
    actor, service, request_id = _ctx(request)
    return NotebookResponse(
        notebook=await service.update_notebook(actor, notebook_id, data, request_id)
    )


@delete("/api/notebooks/{notebook_id:str}", guards=WRITE_GUARDS, status_code=200)
async def notebooks_delete(
    request: Request[Any, Any, Any], notebook_id: FromPath[str]
) -> OkResponse:
    actor, service, request_id = _ctx(request)
    await service.delete_notebook(actor, notebook_id, request_id)
    return OkResponse()


@get("/api/notebooks/{notebook_id:str}/export", guards=READ_GUARDS)
async def notebooks_export(
    request: Request[Any, Any, Any], notebook_id: FromPath[str]
) -> Response[bytes]:
    actor, service, _ = _ctx(request)
    filename, content = service.export_notebook_source(actor, notebook_id)
    return Response(
        content=content.encode("utf-8"),
        media_type="text/x-python; charset=utf-8",
        headers={"content-disposition": f'attachment; filename="{filename}"'},
    )


@put(
    "/api/notebooks/{notebook_id:str}/sharing",
    guards=WRITE_GUARDS,
    request_max_body_size=BODY_LIMIT,
)
async def notebooks_update_sharing(
    request: Request[Any, Any, Any],
    notebook_id: FromPath[str],
    data: UpdateNotebookSharingRequest,
) -> NotebookResponse:
    actor, service, request_id = _ctx(request)
    return NotebookResponse(
        notebook=await service.update_sharing(actor, notebook_id, data, request_id)
    )


@get("/api/notebooks/{notebook_id:str}/shares", guards=READ_GUARDS)
async def notebooks_list_shares(
    request: Request[Any, Any, Any], notebook_id: FromPath[str]
) -> NotebookSharesResponse:
    actor, service, _ = _ctx(request)
    return NotebookSharesResponse(shares=service.list_shares(actor, notebook_id))


@post(
    "/api/notebooks/{notebook_id:str}/shares",
    guards=WRITE_GUARDS,
    status_code=200,
    request_max_body_size=BODY_LIMIT,
)
async def notebooks_grant_share(
    request: Request[Any, Any, Any],
    notebook_id: FromPath[str],
    data: GrantNotebookShareRequest,
) -> NotebookSharesResponse:
    actor, service, request_id = _ctx(request)
    return NotebookSharesResponse(
        shares=await service.grant_share(actor, notebook_id, data, request_id)
    )


@delete(
    "/api/notebooks/{notebook_id:str}/shares/{user_id:str}",
    guards=WRITE_GUARDS,
    status_code=200,
)
async def notebooks_revoke_share(
    request: Request[Any, Any, Any],
    notebook_id: FromPath[str],
    user_id: FromPath[str],
) -> NotebookSharesResponse:
    actor, service, request_id = _ctx(request)
    return NotebookSharesResponse(
        shares=await service.revoke_share(actor, notebook_id, user_id, request_id)
    )


@post(
    "/api/notebooks/{notebook_id:str}/headless-run",
    guards=WRITE_GUARDS,
    status_code=200,
    request_max_body_size=BODY_LIMIT,
)
async def notebooks_headless_run(
    request: Request[Any, Any, Any],
    notebook_id: FromPath[str],
    data: RunNotebookHeadlessRequest | None = None,
) -> NotebookHeadlessResponse:
    actor, service, request_id = _ctx(request)
    params = data.params if data is not None else {}
    return await service.run_headless(
        actor,
        notebook_id,
        params=params,
        api_url=_api_url_from_request(request),
        request_id=request_id,
    )


@post(
    "/api/notebooks/{notebook_id:str}/session/start",
    guards=WRITE_GUARDS,
    status_code=200,
    request_max_body_size=BODY_LIMIT,
)
async def notebooks_session_start(
    request: Request[Any, Any, Any],
    notebook_id: FromPath[str],
    data: StartNotebookSessionRequest | None = None,
) -> NotebookSessionResponse:
    actor, service, request_id = _ctx(request)
    requested_mode = data.mode if data is not None else None
    sess = await service.start_session(
        actor,
        notebook_id,
        mode=requested_mode,
        api_url=_api_url_from_request(request),
        allow_origins=_allowed_origins_for_marimo(request),
        request_id=request_id,
    )
    return NotebookSessionResponse(session=sess)


@post(
    "/api/notebooks/{notebook_id:str}/session/stop",
    guards=WRITE_GUARDS,
    status_code=200,
)
async def notebooks_session_stop(
    request: Request[Any, Any, Any], notebook_id: FromPath[str]
) -> OkResponse:
    actor, service, request_id = _ctx(request)
    await service.stop_session(actor, notebook_id, request_id)
    return OkResponse()


@post(
    "/api/notebooks/{notebook_id:str}/session/restart",
    guards=WRITE_GUARDS,
    status_code=200,
    request_max_body_size=BODY_LIMIT,
)
async def notebooks_session_restart(
    request: Request[Any, Any, Any],
    notebook_id: FromPath[str],
    data: StartNotebookSessionRequest | None = None,
) -> NotebookSessionResponse:
    actor, service, request_id = _ctx(request)
    await service.stop_session(actor, notebook_id, request_id)
    requested_mode = data.mode if data is not None else None
    sess = await service.start_session(
        actor,
        notebook_id,
        mode=requested_mode,
        api_url=_api_url_from_request(request),
        allow_origins=_allowed_origins_for_marimo(request),
        request_id=request_id,
    )
    return NotebookSessionResponse(session=sess)


@post(
    "/api/notebooks/{notebook_id:str}/inprocess/restart",
    guards=WRITE_GUARDS,
    status_code=200,
    request_max_body_size=BODY_LIMIT,
)
async def notebooks_inprocess_restart(
    request: Request[Any, Any, Any],
    notebook_id: FromPath[str],
    data: StartNotebookSessionRequest | None = None,
) -> OkResponse:
    actor, service, _ = _ctx(request)
    requested_mode = data.mode if data is not None else None
    service.restart_inprocess(actor, notebook_id, mode=requested_mode)
    return OkResponse()


async def _proxy_http(
    request: Request[Any, Any, Any],
    notebook_id: str,
    mode: str,
    proxy_path: str,
) -> Response[bytes]:
    if mode not in ("edit", "run"):
        raise TesterError("notebook.invalid_request", "Invalid notebook mode.", 400)
    _check_proxy_origin(request)
    actor, service, request_id = _ctx(request)
    typed_mode: NotebookMode = "edit" if mode == "edit" else "run"
    try:
        sess = service.ensure_proxy_session(actor, notebook_id, typed_mode)
    except TesterError as exc:
        if exc.code != "notebook.session_not_running":
            raise
        await service.start_session(
            actor,
            notebook_id,
            mode=typed_mode,
            api_url=_api_url_from_request(request),
            allow_origins=_allowed_origins_for_marimo(request),
            request_id=request_id,
        )
        sess = service.ensure_proxy_session(actor, notebook_id, typed_mode)

    suffix = f"/{proxy_path}" if proxy_path else "/"
    target_path = f"{sess.base_url}{suffix}"
    if request.url.query:
        target_url = f"http://127.0.0.1:{sess.port}{target_path}?{request.url.query}"
    else:
        target_url = f"http://127.0.0.1:{sess.port}{target_path}"

    fwd_headers = {
        k: v
        for k, v in request.headers.items()
        if k.lower() not in _HOP_BY_HOP and k.lower() != "authorization"
    }
    fwd_headers["authorization"] = f"Bearer {sess.marimo_secret}"
    fwd_headers["host"] = f"127.0.0.1:{sess.port}"

    body = await request.body()
    async with httpx.AsyncClient(
        timeout=60.0, follow_redirects=False, trust_env=False
    ) as client:
        try:
            upstream = await client.request(
                request.method,
                target_url,
                headers=fwd_headers,
                content=body if body else None,
            )
        except httpx.ConnectError:
            await service.stop_session(actor, notebook_id, request_id)
            await service.start_session(
                actor,
                notebook_id,
                mode=typed_mode,
                api_url=_api_url_from_request(request),
                allow_origins=_allowed_origins_for_marimo(request),
                request_id=request_id,
            )
            sess = service.ensure_proxy_session(actor, notebook_id, typed_mode)
            target_path = f"{sess.base_url}{suffix}"
            target_url = (
                f"http://127.0.0.1:{sess.port}{target_path}?{request.url.query}"
                if request.url.query
                else f"http://127.0.0.1:{sess.port}{target_path}"
            )
            fwd_headers["authorization"] = f"Bearer {sess.marimo_secret}"
            fwd_headers["host"] = f"127.0.0.1:{sess.port}"
            upstream = await client.request(
                request.method,
                target_url,
                headers=fwd_headers,
                content=body if body else None,
            )

    resp_headers: dict[str, str] = {}
    for k, v in upstream.headers.items():
        kl = k.lower()
        if kl in _HOP_BY_HOP or kl in ("x-frame-options", "content-encoding"):
            continue
        resp_headers[k] = v

    return Response(
        content=upstream.content,
        status_code=upstream.status_code,
        headers=resp_headers,
    )


@route(
    "/api/notebooks/{notebook_id:str}/proxy/{mode:str}",
    http_method=[
        HttpMethod.GET,
        HttpMethod.POST,
        HttpMethod.PUT,
        HttpMethod.PATCH,
        HttpMethod.DELETE,
        HttpMethod.OPTIONS,
        HttpMethod.HEAD,
    ],
    guards=READ_GUARDS,
    request_max_body_size=PROXY_BODY_LIMIT,
)
async def notebooks_proxy_root(
    request: Request[Any, Any, Any],
    notebook_id: FromPath[str],
    mode: FromPath[str],
) -> Response[bytes]:
    raw_path_bytes = request.scope.get("raw_path")
    raw_path = (
        raw_path_bytes.decode("latin1").split("?", 1)[0]
        if isinstance(raw_path_bytes, (bytes, bytearray)) and raw_path_bytes
        else request.url.path
    )
    if request.method in ("GET", "HEAD") and not raw_path.endswith("/"):
        location = f"{raw_path}/"
        if request.url.query:
            location = f"{location}?{request.url.query}"
        return Response(content=b"", status_code=307, headers={"location": location})
    return await _proxy_http(request, notebook_id, mode, "")


@route(
    "/api/notebooks/{notebook_id:str}/proxy/{mode:str}/{proxy_path:path}",
    http_method=[
        HttpMethod.GET,
        HttpMethod.POST,
        HttpMethod.PUT,
        HttpMethod.PATCH,
        HttpMethod.DELETE,
        HttpMethod.OPTIONS,
        HttpMethod.HEAD,
    ],
    guards=READ_GUARDS,
    request_max_body_size=PROXY_BODY_LIMIT,
)
async def notebooks_proxy_path(
    request: Request[Any, Any, Any],
    notebook_id: FromPath[str],
    mode: FromPath[str],
    proxy_path: FromPath[str],
) -> Response[bytes]:
    return await _proxy_http(request, notebook_id, mode, proxy_path)


@websocket("/api/notebooks/{notebook_id:str}/proxy/{mode:str}/{proxy_path:path}")
async def notebooks_proxy_ws(
    socket: WebSocket[Any, Any, Any],
    notebook_id: FromPath[str],
    mode: FromPath[str],
    proxy_path: FromPath[str],
) -> None:
    if mode not in ("edit", "run"):
        await socket.close(code=WS_1008_POLICY_VIOLATION, reason="Invalid mode")
        return

    actor = _resolve_ws_actor(socket)
    service = getattr(socket.app.state, "notebooks", None)
    if actor is None or not isinstance(service, NotebookService):
        await socket.close(code=WS_1008_POLICY_VIOLATION, reason="Unauthorized")
        return

    typed_mode: NotebookMode = "edit" if mode == "edit" else "run"
    try:
        sess = service.ensure_proxy_session(actor, notebook_id, typed_mode)
    except TesterError:
        await socket.close(
            code=WS_1008_POLICY_VIOLATION, reason="Forbidden or not running"
        )
        return

    query = socket.url.query
    ws_url = f"ws://127.0.0.1:{sess.port}{sess.base_url}/{proxy_path}"
    if query:
        ws_url = f"{ws_url}?{query}"

    await socket.accept()
    try:
        async with websockets.connect(
            ws_url,
            additional_headers={
                "Authorization": f"Bearer {sess.marimo_secret}",
                "Origin": f"http://127.0.0.1:{sess.port}",
            },
            max_size=16 * 1024 * 1024,
        ) as upstream:

            async def client_to_upstream() -> None:
                while True:
                    raw_msg = cast(dict[str, Any], await socket.receive())
                    msg_type = raw_msg.get("type")
                    if msg_type == "websocket.disconnect":
                        break
                    sess.touch()
                    text_data = raw_msg.get("text")
                    if isinstance(text_data, str):
                        await upstream.send(text_data)
                    else:
                        bytes_data = raw_msg.get("bytes")
                        if isinstance(bytes_data, (bytes, bytearray)):
                            await upstream.send(bytes(bytes_data))

            async def upstream_to_client() -> None:
                async for payload in upstream:
                    sess.touch()
                    if isinstance(payload, bytes):
                        await socket.send_bytes(payload)
                    else:
                        await socket.send_text(payload)

            tasks = [
                asyncio.create_task(client_to_upstream()),
                asyncio.create_task(upstream_to_client()),
            ]
            done, pending = await asyncio.wait(
                tasks, return_when=asyncio.FIRST_COMPLETED
            )
            for task in pending:
                task.cancel()
                with contextlib.suppress(asyncio.CancelledError, Exception):
                    await task
            for task in done:
                with contextlib.suppress(Exception):
                    task.result()
    except Exception as exc:
        logger.debug("Marimo WS proxy ended (%s): %s", notebook_id, exc)
    finally:
        with contextlib.suppress(Exception):
            await socket.close()


def _sdk_scoped_actor(actor: Actor) -> Actor:
    """Grant web/notebook sessions the platform scopes available to scripts/tokens."""
    if actor.credential == "session":
        import msgspec

        return msgspec.structs.replace(actor, scopes=ALLOWED_ACCESS_TOKEN_SCOPES)
    return actor


@get("/api/notebooks/sdk/tools", guards=READ_GUARDS)
async def notebooks_sdk_list_tools(request: Request[Any, Any, Any]) -> dict[str, Any]:
    actor, _, _ = _ctx(request)
    scoped = _sdk_scoped_actor(actor)
    return {"tools": mcp_visible_tools(scoped.scopes)}


@post(
    "/api/notebooks/sdk/tools/{tool_name:str}",
    guards=WRITE_GUARDS,
    status_code=200,
    request_max_body_size=BODY_LIMIT,
)
async def notebooks_sdk_call_tool(
    request: Request[Any, Any, Any],
    tool_name: FromPath[str],
    data: dict[str, Any] | None = None,
) -> Any:
    actor, _, request_id = _ctx(request)
    scoped = _sdk_scoped_actor(actor)
    arguments: object = {}
    if isinstance(data, dict):
        arguments = data.get("arguments", {})
    from server.mcp.context import ToolContext

    ctx = ToolContext.from_state(request.app.state, scoped, request_id)
    result = await mcp_call_tool(ctx, tool_name, arguments)
    if result.get("isError"):
        structured = result.get("structuredContent") or {}
        err = structured.get("error") if isinstance(structured, dict) else None
        code = (
            str(err.get("code", "tool.failed"))
            if isinstance(err, dict)
            else "tool.failed"
        )
        message = (
            str(err.get("message", "Tool execution failed."))
            if isinstance(err, dict)
            else "Tool execution failed."
        )
        status = 403 if code == "auth.forbidden" else 400
        raise TesterError(code, message, status)
    return result.get("structuredContent")


notebook_handlers = [
    notebooks_list,
    notebooks_create,
    notebooks_share_users,
    notebooks_packages_list,
    notebooks_packages_check,
    notebooks_packages_install,
    notebooks_packages_get_policy,
    notebooks_packages_update_policy,
    notebooks_packages_uninstall,
    notebooks_sdk_list_tools,
    notebooks_sdk_call_tool,
    notebooks_get,
    notebooks_dependencies,
    notebooks_update,
    notebooks_delete,
    notebooks_export,
    notebooks_update_sharing,
    notebooks_list_shares,
    notebooks_grant_share,
    notebooks_revoke_share,
    notebooks_session_start,
    notebooks_session_stop,
    notebooks_session_restart,
    notebooks_inprocess_restart,
    notebooks_headless_run,
    notebooks_proxy_root,
    notebooks_proxy_path,
    notebooks_proxy_ws,
]
