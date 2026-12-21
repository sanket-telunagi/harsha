from __future__ import annotations

import asyncio
import contextlib
import html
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
    post,
    put,
    route,
    websocket,
)
from litestar.enums import HttpMethod
from litestar.params import FromPath, FromQuery
from litestar.status_codes import WS_1008_POLICY_VIOLATION

from server.auth.actor import Actor
from server.auth.guards import require_session_actor, web_client_guard
from server.errors import TesterError
from server.ide.models import (
    IdeCreateProjectRequest,
    IdeDeleteFileRequest,
    IdeDeployResult,
    IdeFileEntry,
    IdePreviewStatus,
    IdeProjectDetail,
    IdeProjectSummary,
    IdeRenameFileRequest,
    IdeTaskRequest,
    IdeTaskResult,
    IdeWriteFileRequest,
)
from server.ide.service import IdeService
from server.plugins.models import PluginMarimoMode
from server.plugins.paths import resolve_plugin_asset
from server.plugins.routes import (
    _HOP_BY_HOP,
    _api_url_from_request,
    _check_proxy_origin,
    _guess_media_type,
    _resolve_ws_actor,
)

logger = logging.getLogger(__name__)

IDE_BODY_LIMIT = 8 * 1024 * 1024
IDE_PROXY_BODY_LIMIT = 16 * 1024 * 1024


def _ctx(request: Request[Any, Any, Any]) -> tuple[Actor, IdeService, str]:
    state = request.scope["state"]
    actor = state.get("actor")
    if not isinstance(actor, Actor):
        raise TesterError("auth.unauthenticated", "Authentication required.", 401)
    svc = getattr(request.app.state, "ide", None)
    if not isinstance(svc, IdeService):
        raise TesterError("ide.unavailable", "IDE service is not initialized.", 503)
    return actor, svc, state.get("request_id", "")


def _service_only(request: Request[Any, Any, Any]) -> IdeService:
    svc = getattr(request.app.state, "ide", None)
    if not isinstance(svc, IdeService):
        raise TesterError("ide.unavailable", "IDE service is not initialized.", 503)
    return svc


def _serve_preview_file(file_path: Any, *, iframe_csp: bool) -> Response[bytes]:
    if not file_path.is_file():
        raise TesterError(
            "ide.asset_not_found",
            f"Preview asset not found: {html.escape(str(file_path.name))}",
            404,
        )
    media_type = _guess_media_type(file_path)
    headers = {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
    }
    ext = file_path.suffix.lower()
    if iframe_csp and ext in {".html", ".htm"}:
        headers["Content-Security-Policy"] = (
            "default-src 'self' data: blob:; "
            "script-src 'self' 'unsafe-inline'; "
            "style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data: blob:; "
            "font-src 'self' data:; "
            "connect-src 'none'"
        )
    elif ext in {".html", ".htm", ".svg"}:
        headers["Content-Security-Policy"] = (
            "sandbox; default-src 'none'; style-src 'unsafe-inline'"
        )
    return Response(
        content=file_path.read_bytes(),
        status_code=200,
        media_type=media_type,
        headers=headers,
    )


@get("/api/ide/projects", guards=[require_session_actor])
async def ide_list_projects(
    request: Request[Any, Any, Any],
    bootstrap: FromQuery[bool] = True,
) -> list[IdeProjectSummary]:
    actor, svc, _ = _ctx(request)
    return await svc.list_projects(actor, bootstrap=bootstrap)


@post(
    "/api/ide/projects",
    guards=[web_client_guard, require_session_actor],
    status_code=201,
    request_max_body_size=IDE_BODY_LIMIT,
)
async def ide_create_project(
    request: Request[Any, Any, Any],
    data: IdeCreateProjectRequest,
) -> IdeProjectDetail:
    actor, svc, _ = _ctx(request)
    return await svc.create_project(actor, data)


@get("/api/ide/projects/{project_id:str}", guards=[require_session_actor])
async def ide_get_project(
    request: Request[Any, Any, Any], project_id: FromPath[str]
) -> IdeProjectDetail:
    actor, svc, _ = _ctx(request)
    return await svc.get_project_detail(actor, project_id)


@delete(
    "/api/ide/projects/{project_id:str}",
    guards=[web_client_guard, require_session_actor],
    status_code=200,
)
async def ide_delete_project(
    request: Request[Any, Any, Any], project_id: FromPath[str]
) -> dict[str, bool]:
    actor, svc, _ = _ctx(request)
    await svc.delete_project(actor, project_id)
    return {"ok": True}


@get("/api/ide/projects/{project_id:str}/file", guards=[require_session_actor])
async def ide_read_file(
    request: Request[Any, Any, Any],
    project_id: FromPath[str],
    path: FromQuery[str],
) -> IdeFileEntry:
    actor, svc, _ = _ctx(request)
    return await svc.read_file(actor, project_id, path)


@put(
    "/api/ide/projects/{project_id:str}/files",
    guards=[web_client_guard, require_session_actor],
    status_code=200,
    request_max_body_size=IDE_BODY_LIMIT,
)
async def ide_write_file(
    request: Request[Any, Any, Any],
    project_id: FromPath[str],
    data: IdeWriteFileRequest,
) -> IdeFileEntry:
    actor, svc, _ = _ctx(request)
    return await svc.write_file(actor, project_id, data.path, data.content)


@post(
    "/api/ide/projects/{project_id:str}/files/delete",
    guards=[web_client_guard, require_session_actor],
    status_code=200,
)
async def ide_delete_file(
    request: Request[Any, Any, Any],
    project_id: FromPath[str],
    data: IdeDeleteFileRequest,
) -> dict[str, bool]:
    actor, svc, _ = _ctx(request)
    await svc.delete_file(actor, project_id, data.path)
    return {"ok": True}


@post(
    "/api/ide/projects/{project_id:str}/files/rename",
    guards=[web_client_guard, require_session_actor],
    status_code=200,
)
async def ide_rename_file(
    request: Request[Any, Any, Any],
    project_id: FromPath[str],
    data: IdeRenameFileRequest,
) -> IdeFileEntry:
    actor, svc, _ = _ctx(request)
    return await svc.rename_file(actor, project_id, data.old_path, data.new_path)


@post(
    "/api/ide/projects/{project_id:str}/tasks",
    guards=[web_client_guard, require_session_actor],
    status_code=200,
    request_max_body_size=IDE_BODY_LIMIT,
)
async def ide_run_task(
    request: Request[Any, Any, Any],
    project_id: FromPath[str],
    data: IdeTaskRequest,
) -> IdeTaskResult:
    actor, svc, _ = _ctx(request)
    return await svc.run_task(actor, project_id, data)


@post(
    "/api/ide/projects/{project_id:str}/deploy",
    guards=[web_client_guard, require_session_actor],
    status_code=200,
)
async def ide_deploy_project(
    request: Request[Any, Any, Any], project_id: FromPath[str]
) -> IdeDeployResult:
    actor, svc, _ = _ctx(request)
    return await svc.deploy_as_plugin(actor, project_id)


@post(
    "/api/ide/projects/{project_id:str}/preview/start",
    guards=[web_client_guard, require_session_actor],
    status_code=200,
)
async def ide_preview_start(
    request: Request[Any, Any, Any],
    project_id: FromPath[str],
    marimo_mode: FromQuery[PluginMarimoMode | None] = None,
    rebuild_ui: FromQuery[bool] = True,
) -> IdePreviewStatus:
    actor, svc, _ = _ctx(request)
    return await svc.start_preview(
        actor,
        project_id,
        api_url=_api_url_from_request(request),
        marimo_mode=marimo_mode,
        rebuild_ui=rebuild_ui,
    )


@post(
    "/api/ide/projects/{project_id:str}/preview/stop",
    guards=[web_client_guard, require_session_actor],
    status_code=200,
)
async def ide_preview_stop(
    request: Request[Any, Any, Any], project_id: FromPath[str]
) -> IdePreviewStatus:
    actor, svc, _ = _ctx(request)
    return await svc.stop_preview(actor, project_id)


@get("/api/ide/projects/{project_id:str}/preview/ui/{asset_path:path}")
async def ide_preview_ui_asset(
    request: Request[Any, Any, Any],
    project_id: FromPath[str],
    asset_path: FromPath[str],
    ptok: FromQuery[str | None] = None,
) -> Response[bytes]:
    svc = _service_only(request)
    actor = request.scope["state"].get("actor")
    clean_asset = asset_path.lstrip("/")
    if isinstance(actor, Actor):
        file_path, is_iframe = await svc.resolve_preview_asset(
            actor, project_id, clean_asset
        )
        return _serve_preview_file(file_path, iframe_csp=is_iframe)
    if ptok:
        root = svc.verify_preview_token(ptok, project_id)
        if root is None:
            raise TesterError("auth.unauthenticated", "Invalid preview token.", 401)
        return _serve_preview_file(
            resolve_plugin_asset(root, clean_asset), iframe_csp=True
        )
    raise TesterError("auth.unauthenticated", "Authentication required.", 401)


@get("/api/ide/projects/{project_id:str}/preview/ui-t/{ptok:str}/{asset_path:path}")
async def ide_preview_ui_tokenized_asset(
    request: Request[Any, Any, Any],
    project_id: FromPath[str],
    ptok: FromPath[str],
    asset_path: FromPath[str],
) -> Response[bytes]:
    svc = _service_only(request)
    root = svc.verify_preview_token(ptok, project_id)
    if root is None:
        raise TesterError("auth.unauthenticated", "Invalid preview token.", 401)
    file_path = resolve_plugin_asset(root, asset_path.lstrip("/"))
    return _serve_preview_file(file_path, iframe_csp=True)


async def _proxy_preview_http(
    request: Request[Any, Any, Any],
    project_id: str,
    proxy_path: str,
    *,
    marimo: bool = False,
) -> Response[bytes]:
    actor, svc, request_id = _ctx(request)
    _check_proxy_origin(request)
    record, worker = await svc.ensure_preview_worker(
        actor, project_id, api_url=_api_url_from_request(request)
    )
    suffix = f"/{proxy_path.lstrip('/')}" if proxy_path else "/"
    target_path = f"{worker.base_path}{suffix}" if marimo else suffix
    target_url = (
        f"http://127.0.0.1:{worker.port}{target_path}?{request.url.query}"
        if request.url.query
        else f"http://127.0.0.1:{worker.port}{target_path}"
    )

    fwd_headers: dict[str, str] = {}
    for k, v in request.headers.items():
        kl = k.lower()
        if kl in _HOP_BY_HOP or kl == "authorization" or kl.startswith("x-harsha-"):
            continue
        fwd_headers[k] = v

    fwd_headers["host"] = f"127.0.0.1:{worker.port}"
    if marimo:
        fwd_headers["authorization"] = f"Bearer {worker.worker_secret}"
    else:
        fwd_headers["x-harsha-worker-secret"] = worker.worker_secret
        fwd_headers["x-harsha-plugin-id"] = record.manifest.id
        fwd_headers["x-harsha-user-id"] = actor.user_id
        fwd_headers["x-harsha-user-email"] = actor.email
        fwd_headers["x-harsha-team-id"] = actor.team_id or ""
        fwd_headers["x-harsha-team-role"] = actor.team_role or ""
        fwd_headers["x-harsha-platform-role"] = actor.platform_role
        fwd_headers["x-harsha-scopes"] = ",".join(sorted(actor.scopes))
        fwd_headers["x-harsha-request-id"] = request_id

    body = await request.body()
    timeout_s = max(1.0, record.manifest.backend.request_timeout_ms / 1000.0)
    async with httpx.AsyncClient(
        timeout=timeout_s, follow_redirects=False, trust_env=False
    ) as client:
        try:
            upstream = await client.request(
                request.method,
                target_url,
                headers=fwd_headers,
                content=body if body else None,
            )
        except httpx.HTTPError as exc:
            raise TesterError(
                "ide.preview_upstream_error",
                f"Preview worker request failed: {exc}",
                502,
            ) from exc

    worker.touch()
    resp_headers = {
        k: v
        for k, v in upstream.headers.items()
        if k.lower() not in _HOP_BY_HOP
        and k.lower() not in ("x-frame-options", "content-encoding")
    }
    return Response(
        content=upstream.content,
        status_code=upstream.status_code,
        headers=resp_headers,
    )


@route(
    "/api/ide/projects/{project_id:str}/preview/api",
    http_method=[
        HttpMethod.GET,
        HttpMethod.POST,
        HttpMethod.PUT,
        HttpMethod.PATCH,
        HttpMethod.DELETE,
        HttpMethod.OPTIONS,
        HttpMethod.HEAD,
    ],
    guards=[require_session_actor],
    request_max_body_size=IDE_PROXY_BODY_LIMIT,
)
async def ide_preview_api_root(
    request: Request[Any, Any, Any], project_id: FromPath[str]
) -> Response[bytes]:
    return await _proxy_preview_http(request, project_id, "")


@route(
    "/api/ide/projects/{project_id:str}/preview/api/{proxy_path:path}",
    http_method=[
        HttpMethod.GET,
        HttpMethod.POST,
        HttpMethod.PUT,
        HttpMethod.PATCH,
        HttpMethod.DELETE,
        HttpMethod.OPTIONS,
        HttpMethod.HEAD,
    ],
    guards=[require_session_actor],
    request_max_body_size=IDE_PROXY_BODY_LIMIT,
)
async def ide_preview_api_path(
    request: Request[Any, Any, Any],
    project_id: FromPath[str],
    proxy_path: FromPath[str],
) -> Response[bytes]:
    return await _proxy_preview_http(request, project_id, proxy_path)


@route(
    "/api/ide/projects/{project_id:str}/preview/marimo",
    http_method=[
        HttpMethod.GET,
        HttpMethod.POST,
        HttpMethod.PUT,
        HttpMethod.PATCH,
        HttpMethod.DELETE,
        HttpMethod.OPTIONS,
        HttpMethod.HEAD,
    ],
    guards=[require_session_actor],
    request_max_body_size=IDE_PROXY_BODY_LIMIT,
)
async def ide_preview_marimo_root(
    request: Request[Any, Any, Any], project_id: FromPath[str]
) -> Response[bytes]:
    return await _proxy_preview_http(request, project_id, "", marimo=True)


@route(
    "/api/ide/projects/{project_id:str}/preview/marimo/{proxy_path:path}",
    http_method=[
        HttpMethod.GET,
        HttpMethod.POST,
        HttpMethod.PUT,
        HttpMethod.PATCH,
        HttpMethod.DELETE,
        HttpMethod.OPTIONS,
        HttpMethod.HEAD,
    ],
    guards=[require_session_actor],
    request_max_body_size=IDE_PROXY_BODY_LIMIT,
)
async def ide_preview_marimo_path(
    request: Request[Any, Any, Any],
    project_id: FromPath[str],
    proxy_path: FromPath[str],
) -> Response[bytes]:
    return await _proxy_preview_http(request, project_id, proxy_path, marimo=True)


@websocket("/api/ide/projects/{project_id:str}/preview/marimo/{proxy_path:path}")
async def ide_preview_marimo_ws(
    socket: WebSocket[Any, Any, Any],
    project_id: FromPath[str],
    proxy_path: FromPath[str],
) -> None:
    actor = _resolve_ws_actor(socket)
    svc = getattr(socket.app.state, "ide", None)
    if actor is None or not isinstance(svc, IdeService):
        await socket.close(code=WS_1008_POLICY_VIOLATION, reason="Unauthorized")
        return
    try:
        api_url = _api_url_from_request(cast(Request[Any, Any, Any], socket))
        _, worker = await svc.ensure_preview_worker(
            actor, project_id, api_url=api_url
        )
    except TesterError:
        await socket.close(code=WS_1008_POLICY_VIOLATION, reason="Unavailable")
        return

    query = socket.url.query
    clean_ws = proxy_path.lstrip("/")
    ws_url = f"ws://127.0.0.1:{worker.port}{worker.base_path}/{clean_ws}"
    if query:
        ws_url = f"{ws_url}?{query}"

    await socket.accept()
    try:
        async with websockets.connect(
            ws_url,
            additional_headers={
                "Authorization": f"Bearer {worker.worker_secret}",
                "Origin": f"http://127.0.0.1:{worker.port}",
            },
            max_size=IDE_PROXY_BODY_LIMIT,
        ) as upstream:

            async def client_to_upstream() -> None:
                while True:
                    raw_msg = cast(dict[str, Any], await socket.receive())
                    if raw_msg.get("type") == "websocket.disconnect":
                        break
                    worker.touch()
                    text_data = raw_msg.get("text")
                    if isinstance(text_data, str):
                        await upstream.send(text_data)
                    else:
                        bytes_data = raw_msg.get("bytes")
                        if isinstance(bytes_data, (bytes, bytearray)):
                            await upstream.send(bytes(bytes_data))

            async def upstream_to_client() -> None:
                async for payload in upstream:
                    worker.touch()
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
        logger.debug("IDE Marimo WS proxy ended (%s): %s", project_id, exc)
    finally:
        with contextlib.suppress(Exception):
            await socket.close()


ide_handlers = [
    ide_list_projects,
    ide_create_project,
    ide_get_project,
    ide_delete_project,
    ide_read_file,
    ide_write_file,
    ide_delete_file,
    ide_rename_file,
    ide_run_task,
    ide_deploy_project,
    ide_preview_start,
    ide_preview_stop,
    ide_preview_ui_asset,
    ide_preview_ui_tokenized_asset,
    ide_preview_api_root,
    ide_preview_api_path,
    ide_preview_marimo_root,
    ide_preview_marimo_path,
    ide_preview_marimo_ws,
]
