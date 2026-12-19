from __future__ import annotations

import asyncio
import contextlib
import html
import logging
import mimetypes
from pathlib import Path
from typing import Any, cast

import httpx
import websockets
from litestar import Request, Response, WebSocket, get, post, route, websocket
from litestar.enums import HttpMethod
from litestar.params import FromPath, FromQuery
from litestar.status_codes import WS_1008_POLICY_VIOLATION

from server.auth.actor import Actor
from server.auth.guards import (
    is_origin_allowed,
    require_actor,
    require_platform_admin,
    require_session_actor,
    web_client_guard,
)
from server.auth.repository import (
    get_session_by_hash,
    resolve_actor_from_access_token,
    resolve_actor_from_session,
)
from server.config import Settings
from server.database.connection import open_connection
from server.errors import TesterError
from server.paths import get_db_path
from server.plugins.models import (
    PluginDetail,
    PluginDirectoriesInfo,
    PluginMarimoMode,
    PluginSummary,
    plugin_manifest_schema,
)
from server.plugins.paths import resolve_plugin_asset
from server.plugins.registry import PluginRecord
from server.plugins.service import PluginService
from server.security.tokens import hash_token

logger = logging.getLogger(__name__)

PLUGIN_PROXY_BODY_LIMIT = 16 * 1024 * 1024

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

_REACT_EXPORTS = (
    "Activity",
    "Children",
    "Component",
    "Fragment",
    "Profiler",
    "PureComponent",
    "StrictMode",
    "Suspense",
    "ViewTransition",
    "__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE",
    "__COMPILER_RUNTIME",
    "act",
    "addTransitionType",
    "cache",
    "cacheSignal",
    "captureOwnerStack",
    "cloneElement",
    "createContext",
    "createElement",
    "createRef",
    "forwardRef",
    "isValidElement",
    "lazy",
    "memo",
    "startTransition",
    "unstable_useCacheRefresh",
    "use",
    "useActionState",
    "useCallback",
    "useContext",
    "useDebugValue",
    "useDeferredValue",
    "useEffect",
    "useEffectEvent",
    "useId",
    "useImperativeHandle",
    "useInsertionEffect",
    "useLayoutEffect",
    "useMemo",
    "useOptimistic",
    "useReducer",
    "useRef",
    "useState",
    "useSyncExternalStore",
    "useTransition",
    "version",
)

_REACT_DOM_EXPORTS = (
    "__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE",
    "createPortal",
    "flushSync",
    "preconnect",
    "prefetchDNS",
    "preinit",
    "preinitModule",
    "preload",
    "preloadModule",
    "requestFormReset",
    "unstable_batchedUpdates",
    "useFormState",
    "useFormStatus",
    "version",
)

_SDK_EXPORTS = (
    "HarshaPluginContext",
    "PluginBadge",
    "PluginButton",
    "PluginCard",
    "PluginHeader",
    "createPluginApi",
    "useHarshaPlugin",
)


def _render_shim(module_key: str, exports: tuple[str, ...]) -> str:
    lines = [
        "const _ext = globalThis.__HARSHA_PLUGIN_EXTERNALS__;",
        f"const _mod = _ext && _ext[{module_key!r}];",
        f'if (!_mod) throw new Error("Harsha plugin externals missing for {module_key}");',
        "export default _mod;",
    ]
    for sym in exports:
        lines.append(f"export const {sym} = _mod[{sym!r}];")
    return "\n".join(lines) + "\n"


_SDK_MODULES: dict[str, str] = {
    "react.js": _render_shim("react", _REACT_EXPORTS),
    "react-dom.js": _render_shim("react-dom", _REACT_DOM_EXPORTS),
    "react-jsx-runtime.js": _render_shim(
        "react/jsx-runtime", ("Fragment", "jsx", "jsxs")
    ),
    "react-jsx-dev-runtime.js": _render_shim(
        "react/jsx-dev-runtime", ("Fragment", "jsxDEV")
    ),
    "harsha-plugin-sdk.js": _render_shim("@harsha/plugin-sdk", _SDK_EXPORTS),
}


def _ctx(request: Request[Any, Any, Any]) -> tuple[Actor, PluginService, str]:
    state = request.scope["state"]
    actor = state.get("actor")
    if not isinstance(actor, Actor):
        raise TesterError("auth.unauthenticated", "Authentication required.", 401)
    service = getattr(request.app.state, "plugins", None)
    if not isinstance(service, PluginService):
        raise TesterError(
            "plugins.unavailable", "Plugin service is not initialized.", 503
        )
    return actor, service, state.get("request_id", "")


def _service_only(request: Request[Any, Any, Any]) -> PluginService:
    service = getattr(request.app.state, "plugins", None)
    if not isinstance(service, PluginService):
        raise TesterError(
            "plugins.unavailable", "Plugin service is not initialized.", 503
        )
    return service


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


def _check_proxy_origin(request: Request[Any, Any, Any]) -> None:
    auth_header = request.headers.get("authorization")
    if auth_header and auth_header.strip().lower().startswith("bearer "):
        return
    if request.method in ("POST", "PUT", "PATCH", "DELETE"):
        settings: Settings = request.app.state.settings
        origin = request.headers.get("origin")
        if origin is not None and not is_origin_allowed(origin, settings):
            raise TesterError("auth.forbidden", "Request origin is not allowed.", 403)
        if origin is None and request.headers.get("x-tester-client") != "web":
            raise TesterError("auth.forbidden", "Missing request origin.", 403)


def _guess_media_type(path: Path) -> str:
    ext = path.suffix.lower()
    overrides = {
        ".js": "application/javascript; charset=utf-8",
        ".mjs": "application/javascript; charset=utf-8",
        ".cjs": "application/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".html": "text/html; charset=utf-8",
        ".htm": "text/html; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".map": "application/json; charset=utf-8",
        ".svg": "image/svg+xml",
        ".wasm": "application/wasm",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".webp": "image/webp",
        ".woff2": "font/woff2",
    }
    if ext in overrides:
        return overrides[ext]
    guessed, _ = mimetypes.guess_type(str(path))
    return guessed or "application/octet-stream"


def _serve_plugin_file(
    record: PluginRecord, asset_path: str, *, iframe_csp: bool = False
) -> Response[bytes]:
    file_path = resolve_plugin_asset(record.root_dir, asset_path)
    if not file_path.is_file():
        raise TesterError(
            "plugins.asset_not_found",
            f"Plugin asset not found: {html.escape(asset_path)}",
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


def _resolve_ws_actor(socket: WebSocket[Any, Any, Any]) -> Actor | None:
    auth_header = socket.headers.get("authorization")
    if auth_header:
        scheme, _, secret = auth_header.partition(" ")
        if scheme.lower() == "bearer" and secret.startswith("tst_at_"):
            conn = open_connection(get_db_path())
            try:
                return resolve_actor_from_access_token(conn, hash_token(secret))
            except Exception:
                return None
            finally:
                conn.close()

    settings = getattr(socket.app.state, "settings", None)
    origin = socket.headers.get("origin")
    if settings is None or not is_origin_allowed(origin, settings):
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


@get("/api/plugins/_sdk/{module_name:str}")
async def plugin_sdk_shim(module_name: FromPath[str]) -> Response[bytes]:
    content = _SDK_MODULES.get(module_name)
    if content is None:
        raise TesterError("plugins.sdk_not_found", "Unknown SDK shim module.", 404)
    return Response(
        content=content.encode("utf-8"),
        status_code=200,
        media_type="application/javascript; charset=utf-8",
        headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"},
    )


@get("/api/plugins", guards=[require_actor])
async def list_plugins(request: Request[Any, Any, Any]) -> list[PluginSummary]:
    actor, service, _ = _ctx(request)
    return service.list_visible(actor)


@get("/api/plugins/directories", guards=[require_actor])
async def get_plugin_directories(
    request: Request[Any, Any, Any],
) -> PluginDirectoriesInfo:
    _, service, _ = _ctx(request)
    return service.directories_info()


@get("/api/plugins/manifest-schema", guards=[require_actor])
async def get_plugin_manifest_schema() -> dict[str, Any]:
    return plugin_manifest_schema()


@post(
    "/api/plugins/reload",
    guards=[web_client_guard, require_session_actor, require_platform_admin],
    status_code=200,
)
async def reload_plugins(request: Request[Any, Any, Any]) -> list[PluginSummary]:
    actor, service, _ = _ctx(request)
    await service.reload(refresh_settings=True)
    return service.list_visible(actor)


@get("/api/plugins/{plugin_id:str}", guards=[require_actor])
async def get_plugin(
    request: Request[Any, Any, Any], plugin_id: FromPath[str]
) -> PluginDetail:
    actor, service, _ = _ctx(request)
    return service.get_detail(actor, plugin_id)


def _require_plugin_manager(
    actor: Actor, service: PluginService, plugin_id: str
) -> None:
    record = service.get_record(actor, plugin_id)
    if record.scope == "user" and record.owner_user_id == actor.user_id:
        return
    if actor.platform_role != "admin":
        raise TesterError(
            "auth.forbidden",
            "Platform administrator access is required to manage global plugins.",
            403,
        )


@post(
    "/api/plugins/{plugin_id:str}/start",
    guards=[web_client_guard, require_session_actor],
    status_code=200,
)
async def start_plugin(
    request: Request[Any, Any, Any],
    plugin_id: FromPath[str],
    marimo_mode: FromQuery[PluginMarimoMode | None] = None,
) -> PluginDetail:
    actor, service, _ = _ctx(request)
    _require_plugin_manager(actor, service, plugin_id)
    record = service.get_record(actor, plugin_id)
    if record.manifest.backend.runtime != "none" or record.manifest.ui.mode == "marimo":
        await service.ensure_worker(
            actor,
            plugin_id,
            api_url=_api_url_from_request(request),
            marimo_mode=marimo_mode,
        )
    return service.get_detail(actor, plugin_id)


@post(
    "/api/plugins/{plugin_id:str}/restart",
    guards=[web_client_guard, require_session_actor],
    status_code=200,
)
async def restart_plugin(
    request: Request[Any, Any, Any],
    plugin_id: FromPath[str],
    marimo_mode: FromQuery[PluginMarimoMode | None] = None,
) -> PluginDetail:
    actor, service, _ = _ctx(request)
    _require_plugin_manager(actor, service, plugin_id)
    return await service.restart_plugin(
        actor,
        plugin_id,
        api_url=_api_url_from_request(request),
        marimo_mode=marimo_mode,
    )


@post(
    "/api/plugins/{plugin_id:str}/stop",
    guards=[web_client_guard, require_session_actor],
    status_code=200,
)
async def stop_plugin(
    request: Request[Any, Any, Any], plugin_id: FromPath[str]
) -> PluginDetail:
    actor, service, _ = _ctx(request)
    _require_plugin_manager(actor, service, plugin_id)
    return await service.stop_plugin(actor, plugin_id)


@get("/api/plugins/{plugin_id:str}/ui")
async def get_plugin_ui_root(
    request: Request[Any, Any, Any],
    plugin_id: FromPath[str],
    ptok: FromQuery[str | None] = None,
) -> Response[bytes]:
    service = _service_only(request)
    actor = request.scope["state"].get("actor")
    if isinstance(actor, Actor):
        record = service.get_record(actor, plugin_id)
    elif ptok:
        record = service.verify_ui_asset_token(ptok, plugin_id)
        if record is None:
            raise TesterError("auth.unauthenticated", "Invalid UI asset token.", 401)
    else:
        raise TesterError("auth.unauthenticated", "Authentication required.", 401)

    target = (
        record.manifest.ui.html
        if record.manifest.ui.mode == "iframe"
        else record.manifest.ui.entry
    )
    return _serve_plugin_file(
        record, target, iframe_csp=(record.manifest.ui.mode == "iframe")
    )


@get("/api/plugins/{plugin_id:str}/ui/{asset_path:path}")
async def get_plugin_ui_asset(
    request: Request[Any, Any, Any],
    plugin_id: FromPath[str],
    asset_path: FromPath[str],
    ptok: FromQuery[str | None] = None,
) -> Response[bytes]:
    service = _service_only(request)
    actor = request.scope["state"].get("actor")
    if isinstance(actor, Actor):
        record = service.get_record(actor, plugin_id)
    elif ptok:
        record = service.verify_ui_asset_token(ptok, plugin_id)
        if record is None:
            raise TesterError("auth.unauthenticated", "Invalid UI asset token.", 401)
    else:
        raise TesterError("auth.unauthenticated", "Authentication required.", 401)

    return _serve_plugin_file(
        record,
        asset_path.lstrip("/"),
        iframe_csp=(record.manifest.ui.mode == "iframe"),
    )


@get("/api/plugins/{plugin_id:str}/ui-t/{ptok:str}/{asset_path:path}")
async def get_plugin_ui_tokenized_asset(
    request: Request[Any, Any, Any],
    plugin_id: FromPath[str],
    ptok: FromPath[str],
    asset_path: FromPath[str],
) -> Response[bytes]:
    """Serve UI assets for opaque-origin sandboxed iframes without SameSite cookie issues."""
    service = _service_only(request)
    record = service.verify_ui_asset_token(ptok, plugin_id)
    if record is None:
        raise TesterError("auth.unauthenticated", "Invalid or expired UI token.", 401)
    return _serve_plugin_file(
        record,
        asset_path.lstrip("/"),
        iframe_csp=(record.manifest.ui.mode == "iframe"),
    )


async def _proxy_plugin_http(
    request: Request[Any, Any, Any], plugin_id: str, proxy_path: str
) -> Response[bytes]:
    actor, service, request_id = _ctx(request)
    _check_proxy_origin(request)

    record, worker = await service.ensure_worker(
        actor, plugin_id, api_url=_api_url_from_request(request)
    )
    suffix = f"/{proxy_path.lstrip('/')}" if proxy_path else "/"
    target_url = (
        f"{worker.base_url}{suffix}?{request.url.query}"
        if request.url.query
        else f"{worker.base_url}{suffix}"
    )

    fwd_headers: dict[str, str] = {}
    for k, v in request.headers.items():
        kl = k.lower()
        if kl in _HOP_BY_HOP or kl == "authorization" or kl.startswith("x-harsha-"):
            continue
        fwd_headers[k] = v

    fwd_headers["host"] = f"127.0.0.1:{worker.port}"
    fwd_headers["x-harsha-worker-secret"] = worker.worker_secret
    fwd_headers["x-harsha-plugin-id"] = plugin_id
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
        except httpx.ConnectError:
            await service.restart_plugin(
                actor, plugin_id, api_url=_api_url_from_request(request)
            )
            _, worker = await service.ensure_worker(
                actor, plugin_id, api_url=_api_url_from_request(request)
            )
            target_url = (
                f"{worker.base_url}{suffix}?{request.url.query}"
                if request.url.query
                else f"{worker.base_url}{suffix}"
            )
            fwd_headers["host"] = f"127.0.0.1:{worker.port}"
            fwd_headers["x-harsha-worker-secret"] = worker.worker_secret
            upstream = await client.request(
                request.method,
                target_url,
                headers=fwd_headers,
                content=body if body else None,
            )
        except httpx.HTTPError as exc:
            raise TesterError(
                "plugins.upstream_error",
                f"Plugin '{plugin_id}' backend request failed: {exc}",
                502,
            ) from exc

    worker.touch()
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
    "/api/plugins/{plugin_id:str}/api",
    http_method=[
        HttpMethod.GET,
        HttpMethod.POST,
        HttpMethod.PUT,
        HttpMethod.PATCH,
        HttpMethod.DELETE,
        HttpMethod.OPTIONS,
        HttpMethod.HEAD,
    ],
    guards=[require_actor],
    request_max_body_size=PLUGIN_PROXY_BODY_LIMIT,
)
async def plugin_proxy_root(
    request: Request[Any, Any, Any], plugin_id: FromPath[str]
) -> Response[bytes]:
    return await _proxy_plugin_http(request, plugin_id, "")


@route(
    "/api/plugins/{plugin_id:str}/api/{proxy_path:path}",
    http_method=[
        HttpMethod.GET,
        HttpMethod.POST,
        HttpMethod.PUT,
        HttpMethod.PATCH,
        HttpMethod.DELETE,
        HttpMethod.OPTIONS,
        HttpMethod.HEAD,
    ],
    guards=[require_actor],
    request_max_body_size=PLUGIN_PROXY_BODY_LIMIT,
)
async def plugin_proxy_path(
    request: Request[Any, Any, Any],
    plugin_id: FromPath[str],
    proxy_path: FromPath[str],
) -> Response[bytes]:
    return await _proxy_plugin_http(request, plugin_id, proxy_path)


@websocket("/api/plugins/{plugin_id:str}/ws/{proxy_path:path}")
async def plugin_proxy_ws(
    socket: WebSocket[Any, Any, Any],
    plugin_id: FromPath[str],
    proxy_path: FromPath[str],
) -> None:
    actor = _resolve_ws_actor(socket)
    service = getattr(socket.app.state, "plugins", None)
    if actor is None or not isinstance(service, PluginService):
        await socket.close(code=WS_1008_POLICY_VIOLATION, reason="Unauthorized")
        return

    try:
        _, worker = await service.ensure_worker(actor, plugin_id)
    except TesterError:
        await socket.close(
            code=WS_1008_POLICY_VIOLATION, reason="Forbidden or unavailable"
        )
        return

    query = socket.url.query
    clean_ws_path = proxy_path.lstrip("/")
    ws_url = f"ws://127.0.0.1:{worker.port}/{clean_ws_path}"
    if query:
        ws_url = f"{ws_url}?{query}"

    await socket.accept()
    try:
        async with websockets.connect(
            ws_url,
            additional_headers={
                "X-Harsha-Worker-Secret": worker.worker_secret,
                "X-Harsha-Plugin-Id": plugin_id,
                "X-Harsha-User-Id": actor.user_id,
                "X-Harsha-User-Email": actor.email,
                "X-Harsha-Team-Id": actor.team_id or "",
                "X-Harsha-Team-Role": actor.team_role or "",
                "X-Harsha-Platform-Role": actor.platform_role,
                "X-Harsha-Scopes": ",".join(sorted(actor.scopes)),
            },
            max_size=PLUGIN_PROXY_BODY_LIMIT,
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
        logger.debug("Plugin WS proxy ended (%s): %s", plugin_id, exc)
    finally:
        with contextlib.suppress(Exception):
            await socket.close()


async def _proxy_plugin_marimo_http(
    request: Request[Any, Any, Any], plugin_id: str, proxy_path: str
) -> Response[bytes]:
    actor, service, _ = _ctx(request)
    _check_proxy_origin(request)
    record = service.get_record(actor, plugin_id)
    if (
        record.manifest.ui.mode != "marimo"
        and record.manifest.backend.runtime != "marimo"
    ):
        raise TesterError(
            "plugins.not_marimo", f"Plugin '{plugin_id}' is not a Marimo plugin.", 400
        )

    _, worker = await service.ensure_worker(
        actor, plugin_id, api_url=_api_url_from_request(request)
    )
    suffix = f"/{proxy_path.lstrip('/')}" if proxy_path else "/"
    target_path = f"{worker.base_path}{suffix}"
    target_url = (
        f"http://127.0.0.1:{worker.port}{target_path}?{request.url.query}"
        if request.url.query
        else f"http://127.0.0.1:{worker.port}{target_path}"
    )

    fwd_headers = {
        k: v
        for k, v in request.headers.items()
        if k.lower() not in _HOP_BY_HOP and k.lower() != "authorization"
    }
    fwd_headers["authorization"] = f"Bearer {worker.worker_secret}"
    fwd_headers["host"] = f"127.0.0.1:{worker.port}"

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
            await service.restart_plugin(
                actor, plugin_id, api_url=_api_url_from_request(request)
            )
            _, worker = await service.ensure_worker(
                actor, plugin_id, api_url=_api_url_from_request(request)
            )
            target_url = (
                f"http://127.0.0.1:{worker.port}{worker.base_path}{suffix}?{request.url.query}"
                if request.url.query
                else f"http://127.0.0.1:{worker.port}{worker.base_path}{suffix}"
            )
            fwd_headers["authorization"] = f"Bearer {worker.worker_secret}"
            fwd_headers["host"] = f"127.0.0.1:{worker.port}"
            upstream = await client.request(
                request.method,
                target_url,
                headers=fwd_headers,
                content=body if body else None,
            )
        except httpx.HTTPError as exc:
            raise TesterError(
                "plugins.upstream_error",
                f"Marimo plugin '{plugin_id}' request failed: {exc}",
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
    "/api/plugins/{plugin_id:str}/marimo",
    http_method=[
        HttpMethod.GET,
        HttpMethod.POST,
        HttpMethod.PUT,
        HttpMethod.PATCH,
        HttpMethod.DELETE,
        HttpMethod.OPTIONS,
        HttpMethod.HEAD,
    ],
    guards=[require_actor],
    request_max_body_size=PLUGIN_PROXY_BODY_LIMIT,
)
async def plugin_marimo_root(
    request: Request[Any, Any, Any], plugin_id: FromPath[str]
) -> Response[bytes]:
    return await _proxy_plugin_marimo_http(request, plugin_id, "")


@route(
    "/api/plugins/{plugin_id:str}/marimo/{proxy_path:path}",
    http_method=[
        HttpMethod.GET,
        HttpMethod.POST,
        HttpMethod.PUT,
        HttpMethod.PATCH,
        HttpMethod.DELETE,
        HttpMethod.OPTIONS,
        HttpMethod.HEAD,
    ],
    guards=[require_actor],
    request_max_body_size=PLUGIN_PROXY_BODY_LIMIT,
)
async def plugin_marimo_path(
    request: Request[Any, Any, Any],
    plugin_id: FromPath[str],
    proxy_path: FromPath[str],
) -> Response[bytes]:
    return await _proxy_plugin_marimo_http(request, plugin_id, proxy_path)


@websocket("/api/plugins/{plugin_id:str}/marimo/{proxy_path:path}")
async def plugin_marimo_ws(
    socket: WebSocket[Any, Any, Any],
    plugin_id: FromPath[str],
    proxy_path: FromPath[str],
) -> None:
    actor = _resolve_ws_actor(socket)
    service = getattr(socket.app.state, "plugins", None)
    if actor is None or not isinstance(service, PluginService):
        await socket.close(code=WS_1008_POLICY_VIOLATION, reason="Unauthorized")
        return

    try:
        record, worker = await service.ensure_worker(actor, plugin_id)
    except TesterError:
        await socket.close(
            code=WS_1008_POLICY_VIOLATION, reason="Forbidden or unavailable"
        )
        return

    if (
        record.manifest.ui.mode != "marimo"
        and record.manifest.backend.runtime != "marimo"
    ):
        await socket.close(code=WS_1008_POLICY_VIOLATION, reason="Not a Marimo plugin")
        return

    query = socket.url.query
    clean_ws_path = proxy_path.lstrip("/")
    ws_url = f"ws://127.0.0.1:{worker.port}{worker.base_path}/{clean_ws_path}"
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
            max_size=PLUGIN_PROXY_BODY_LIMIT,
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
        logger.debug("Plugin Marimo WS proxy ended (%s): %s", plugin_id, exc)
    finally:
        with contextlib.suppress(Exception):
            await socket.close()


plugin_handlers = [
    plugin_sdk_shim,
    list_plugins,
    get_plugin_directories,
    get_plugin_manifest_schema,
    reload_plugins,
    get_plugin,
    start_plugin,
    restart_plugin,
    stop_plugin,
    get_plugin_ui_root,
    get_plugin_ui_asset,
    get_plugin_ui_tokenized_asset,
    plugin_proxy_root,
    plugin_proxy_path,
    plugin_proxy_ws,
    plugin_marimo_root,
    plugin_marimo_path,
    plugin_marimo_ws,
]
