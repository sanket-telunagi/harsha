"""Litestar Web Route Controller for Custom Tools.

Exposes REST endpoints for Custom Tool CRUD and sharing permissions under /api/custom-tools:
- GET    /api/custom-tools                  List visible custom tools (zero-leakage filtering)
- POST   /api/custom-tools                  Create custom tool (encrypted variables, AST layout)
- GET    /api/custom-tools/{tool_id:str}     Get custom tool detail by ID
- PATCH  /api/custom-tools/{tool_id:str}     Update custom tool (name, layout, variables)
- DELETE /api/custom-tools/{tool_id:str}     Delete custom tool (owner only)
- GET    /api/custom-tools/{tool_id:str}/shares            List user shares for tool
- POST   /api/custom-tools/{tool_id:str}/shares            Grant/update share permission
- DELETE /api/custom-tools/{tool_id:str}/shares/{user_id:str} Revoke share permission
- POST   /api/custom-tools/{tool_id:str}/execute           Run one script action
- GET    /api/custom-tools/{tool_id:str}/export            Export as a tool.json manifest
- GET    /api/custom-tools/catalog                         List in-tree packages
- POST   /api/custom-tools/catalog/{package_id:str}/install Install a package
- POST   /api/custom-tools/import                          Create a tool from a manifest
- GET    /api/custom-tools/manifest-schema                 JSON Schema of tool.json
- GET    /api/custom-tools/mcp-exports                     Actions exposed to MCP for the caller
"""

from __future__ import annotations

from typing import Annotated, Any

import msgspec
from litestar import Controller, Request, asgi, delete, get, patch, post, put
from litestar.params import FromPath, FromQuery, Parameter

from server.auth.actor import Actor
from server.auth.guards import (
    require_actor,
    require_session_actor,
    require_token_scope,
    web_client_guard,
)
from server.custom_tools.models import (
    CreateCustomToolRequest,
    CreateShareRequest,
    CustomToolDetail,
    CustomToolSummary,
    ImportToolRequest,
    McpExport,
    PackageSummary,
    SetStorageModeRequest,
    ShareSummary,
    ToolDiffResponse,
    ToolManifest,
    ToolNotebookResponse,
    ToolRevisionDetail,
    ToolRevisionSummary,
    UpdateCustomToolRequest,
    UpdateToolNotebookRequest,
)
from server.custom_tools.packages import manifest_schema
from server.custom_tools.service import CustomToolsService
from server.errors import TesterError


class ExecuteToolRequest(msgspec.Struct):
    action: str = "run"
    parameters: dict[str, Any] = {}


# Allow up to 4 MB for complex nested UI block trees, AST nodes, and Monaco scripts
CUSTOM_TOOL_BODY_LIMIT: int = 4 * 1024 * 1024

READ_GUARDS = [require_actor, require_token_scope("tools.execute")]
WRITE_GUARDS = [web_client_guard, require_session_actor]
EXECUTE_GUARDS = [web_client_guard, require_actor, require_token_scope("tools.execute")]


def _context(request: Request[Any, Any, Any]) -> tuple[Actor, CustomToolsService, str]:
    """Extract authenticated Actor, CustomToolsService instance, and request ID."""
    state = request.scope["state"]
    actor = state.get("actor")
    if not isinstance(actor, Actor):
        raise TesterError("auth.unauthenticated", "Authentication required.", 401)

    svc = getattr(request.app.state, "custom_tools", None)
    if not isinstance(svc, CustomToolsService):
        raise TesterError(
            "custom_tools.unavailable",
            "Custom tools service is not initialized.",
            503,
        )

    req_id = state.get("request_id", "")
    return actor, svc, req_id


class CustomToolsController(Controller):
    """Litestar Controller providing REST API endpoints for Custom Tools."""

    path = "/api/custom-tools"
    guards = [require_actor, require_token_scope("tools.execute")]

    @get("/")
    async def list_tools(
        self,
        request: Request[Any, Any, Any],
        visibility: FromQuery[str | None] = None,
        search: FromQuery[str | None] = None,
        limit: FromQuery[int] = 100,
        offset: FromQuery[int] = 0,
    ) -> list[CustomToolSummary]:
        """List custom tools visible to the caller under strict zero-leakage isolation."""
        actor, svc, _ = _context(request)
        return await svc.list_tools(
            actor,
            visibility=visibility,
            search=search,
            limit=limit,
            offset=offset,
        )

    @post(
        "/",
        guards=WRITE_GUARDS,
        status_code=201,
        request_max_body_size=CUSTOM_TOOL_BODY_LIMIT,
    )
    async def create_tool(
        self,
        request: Request[Any, Any, Any],
        data: CreateCustomToolRequest,
    ) -> CustomToolDetail:
        """Create a new custom tool with layout AST and encrypted variables."""
        actor, svc, req_id = _context(request)
        return await svc.create_tool(actor, data, req_id)

    # --- Packages ---

    @get("/catalog")
    async def list_catalog(
        self, request: Request[Any, Any, Any]
    ) -> list[PackageSummary]:
        """In-tree tool packages that can be installed."""
        _, svc, _ = _context(request)
        return svc.list_catalog()

    @post("/catalog/{package_id:str}/install", guards=WRITE_GUARDS, status_code=201)
    async def install_package(
        self, request: Request[Any, Any, Any], package_id: FromPath[str]
    ) -> CustomToolDetail:
        """Install a catalog package as a new private tool."""
        actor, svc, req_id = _context(request)
        return await svc.install_package(actor, package_id, req_id)

    @post(
        "/import",
        guards=WRITE_GUARDS,
        status_code=201,
        request_max_body_size=CUSTOM_TOOL_BODY_LIMIT,
    )
    async def import_tool(
        self, request: Request[Any, Any, Any], data: ImportToolRequest
    ) -> CustomToolDetail:
        """Create a private tool from a `tool.json` manifest."""
        actor, svc, req_id = _context(request)
        return await svc.import_manifest(
            actor, data.manifest, req_id, variable_values=data.variable_values
        )

    @get("/manifest-schema")
    async def get_manifest_schema(self) -> dict[str, Any]:
        """JSON Schema of `tool.json`."""
        return manifest_schema()

    @get("/mcp-exports")
    async def list_mcp_exports(
        self, request: Request[Any, Any, Any]
    ) -> list[McpExport]:
        """Custom tool actions agents with `tools.execute` can call as this user."""
        actor, svc, _ = _context(request)
        return svc.mcp_exports(actor)

    @get("/{tool_id:str}/export")
    async def export_tool(
        self, request: Request[Any, Any, Any], tool_id: FromPath[str]
    ) -> ToolManifest:
        """The tool as a `tool.json` manifest, without stored values or shares."""
        actor, svc, _ = _context(request)
        return await svc.export_tool(actor, tool_id)

    @get("/{tool_id:str}")
    async def get_tool(
        self,
        request: Request[Any, Any, Any],
        tool_id: FromPath[str],
    ) -> CustomToolDetail:
        """Get custom tool detail with decrypted variables and layout AST."""
        actor, svc, _ = _context(request)
        return await svc.get_tool(actor, tool_id)

    @patch(
        "/{tool_id:str}",
        guards=WRITE_GUARDS,
        request_max_body_size=CUSTOM_TOOL_BODY_LIMIT,
    )
    async def update_tool(
        self,
        request: Request[Any, Any, Any],
        tool_id: FromPath[str],
        data: UpdateCustomToolRequest,
    ) -> CustomToolDetail:
        """Update tool metadata, block layout AST, or variable configurations."""
        actor, svc, req_id = _context(request)
        return await svc.update_tool(actor, tool_id, data, req_id)

    @delete(
        "/{tool_id:str}",
        guards=WRITE_GUARDS,
        status_code=204,
    )
    async def delete_tool(
        self,
        request: Request[Any, Any, Any],
        tool_id: FromPath[str],
    ) -> None:
        """Delete custom tool. Restricted to owner."""
        actor, svc, req_id = _context(request)
        await svc.delete_tool(actor, tool_id, req_id)

    # --- Tool Shares Endpoints ---

    @get("/{tool_id:str}/shares")
    async def list_shares(
        self,
        request: Request[Any, Any, Any],
        tool_id: FromPath[str],
    ) -> list[ShareSummary]:
        """List user sharing grants for a custom tool (owner only)."""
        actor, svc, _ = _context(request)
        return await svc.list_shares(actor, tool_id)

    @post(
        "/{tool_id:str}/shares",
        guards=WRITE_GUARDS,
        status_code=201,
    )
    async def grant_share(
        self,
        request: Request[Any, Any, Any],
        tool_id: FromPath[str],
        data: CreateShareRequest,
    ) -> ShareSummary:
        """Grant or update user share permissions on a custom tool (owner only)."""
        actor, svc, req_id = _context(request)
        return await svc.grant_share(actor, tool_id, data, req_id)

    @delete(
        "/{tool_id:str}/shares/{user_id:str}",
        guards=WRITE_GUARDS,
        status_code=204,
    )
    async def revoke_share(
        self,
        request: Request[Any, Any, Any],
        tool_id: FromPath[str],
        user_id: FromPath[str],
    ) -> None:
        """Revoke user share permission on a custom tool (owner only)."""
        actor, svc, req_id = _context(request)
        await svc.revoke_share(actor, tool_id, user_id, req_id)

    # --- Version Control & Diff Endpoints ---

    @get("/{tool_id:str}/revisions")
    async def list_revisions(
        self,
        request: Request[Any, Any, Any],
        tool_id: FromPath[str],
    ) -> list[ToolRevisionSummary]:
        """List saved revisions for a custom tool (newest first)."""
        actor, svc, _ = _context(request)
        return await svc.list_revisions(actor, tool_id)

    @get("/{tool_id:str}/revisions/{revision_ref:str}")
    async def get_revision(
        self,
        request: Request[Any, Any, Any],
        tool_id: FromPath[str],
        revision_ref: FromPath[str],
    ) -> ToolRevisionDetail:
        """Fetch a specific saved revision by id or version number."""
        actor, svc, _ = _context(request)
        return await svc.get_revision(actor, tool_id, revision_ref)

    @get("/{tool_id:str}/diff")
    async def diff_revisions(
        self,
        request: Request[Any, Any, Any],
        tool_id: FromPath[str],
        from_rev: Annotated[str, Parameter(query="from")],
        to_rev: Annotated[str, Parameter(query="to")],
    ) -> ToolDiffResponse:
        """Compare two saved revisions of a custom tool."""
        actor, svc, _ = _context(request)
        return await svc.diff_revisions(actor, tool_id, from_rev, to_rev)

    @post(
        "/{tool_id:str}/revisions/{revision_ref:str}/restore",
        guards=WRITE_GUARDS,
    )
    async def restore_revision(
        self,
        request: Request[Any, Any, Any],
        tool_id: FromPath[str],
        revision_ref: FromPath[str],
    ) -> CustomToolDetail:
        """Restore a tool's layout and backend script from a prior revision."""
        actor, svc, req_id = _context(request)
        return await svc.restore_revision(actor, tool_id, revision_ref, req_id)

    # --- Marimo Notebook Storage & Toggle Endpoints ---

    @get("/{tool_id:str}/notebook")
    async def get_notebook(
        self,
        request: Request[Any, Any, Any],
        tool_id: FromPath[str],
    ) -> ToolNotebookResponse:
        """Fetch tool's marimo `.py` notebook source and active storage mode."""
        actor, svc, _ = _context(request)
        return await svc.get_notebook(actor, tool_id)

    @put(
        "/{tool_id:str}/notebook",
        guards=WRITE_GUARDS,
        request_max_body_size=CUSTOM_TOOL_BODY_LIMIT,
    )
    async def save_notebook(
        self,
        request: Request[Any, Any, Any],
        tool_id: FromPath[str],
        data: UpdateToolNotebookRequest,
    ) -> ToolNotebookResponse:
        """Save tool's marimo `.py` source (disk file or SQLite based on storage_mode)."""
        actor, svc, req_id = _context(request)
        return await svc.save_notebook(
            actor, tool_id, data.source, data.commit_message, req_id
        )

    @post(
        "/{tool_id:str}/storage-mode",
        guards=WRITE_GUARDS,
    )
    async def set_storage_mode(
        self,
        request: Request[Any, Any, Any],
        tool_id: FromPath[str],
        data: SetStorageModeRequest,
    ) -> ToolNotebookResponse:
        """Toggle storage between 'notebook' (default file) and 'sqlite' (private DB)."""
        actor, svc, req_id = _context(request)
        return await svc.set_storage_mode(actor, tool_id, data.storage_mode, req_id)

    @post(
        "/{tool_id:str}/execute",
        guards=EXECUTE_GUARDS,
        request_max_body_size=CUSTOM_TOOL_BODY_LIMIT,
    )
    async def execute_tool(
        self,
        request: Request[Any, Any, Any],
        tool_id: FromPath[str],
        data: ExecuteToolRequest | None = None,
    ) -> dict[str, Any]:
        """Execute custom tool backend orchestration script with caller's Actor."""
        actor, svc, req_id = _context(request)
        action = data.action if data else "run"
        params = data.parameters if data else {}
        return await svc.execute_tool(
            actor,
            tool_id,
            req_id,
            action=action,
            parameters=params,
            state=request.app.state,
        )


def _resolve_ws_actor(scope: Any) -> Actor | None:
    headers = {
        k.lower(): v for k, v in (scope.get("headers") or ())
    }
    app = scope.get("app")
    settings = getattr(app.state, "settings", None) if app is not None else None

    auth_raw = headers.get(b"authorization")
    if auth_raw:
        scheme, _, secret = auth_raw.decode("latin1").partition(" ")
        if scheme.lower() == "bearer":
            from server.auth.repository import resolve_actor_from_access_token
            from server.database.connection import open_connection
            from server.notebooks.service import NotebookService
            from server.paths import get_db_path
            from server.security.tokens import hash_token

            if secret.startswith("tst_nb_") and app is not None:
                nb_svc = getattr(app.state, "notebooks", None)
                if isinstance(nb_svc, NotebookService):
                    conn = open_connection(get_db_path())
                    try:
                        return nb_svc.resolve_kernel_token(secret, conn=conn)
                    finally:
                        conn.close()
            if secret.startswith("tst_at_"):
                conn = open_connection(get_db_path())
                try:
                    resolved = resolve_actor_from_access_token(conn, hash_token(secret))
                    return resolved if isinstance(resolved, Actor) else None
                except Exception:
                    return None
                finally:
                    conn.close()

    origin_raw = headers.get(b"origin")
    if origin_raw and settings is not None:
        from server.auth.guards import is_origin_allowed

        origin = origin_raw.decode("latin1")
        host_raw = headers.get(b"host")
        host = host_raw.decode("latin1") if host_raw else None
        if not is_origin_allowed(origin, settings, host=host):
            return None

    cookie_raw = headers.get(b"cookie")
    if not cookie_raw:
        return None
    session_token = None
    for pair in cookie_raw.decode("latin1").split(";"):
        if "=" in pair:
            k, v = pair.strip().split("=", 1)
            if k == "tester_session":
                session_token = v
                break
    if not session_token:
        return None
    from server.auth.repository import get_session_by_hash, resolve_actor_from_session
    from server.database.connection import open_connection
    from server.paths import get_db_path
    from server.security.tokens import hash_token

    conn = open_connection(get_db_path())
    try:
        session_data = get_session_by_hash(conn, hash_token(session_token))
        if session_data is None:
            return None
        resolved = resolve_actor_from_session(conn, session_data)
        return resolved if isinstance(resolved, Actor) else None
    finally:
        conn.close()


async def _send_asgi_error(
    scope: Any, send: Any, status: int, ws_code: int, code: str, message: str
) -> None:
    if scope.get("type") == "http":
        body = msgspec.json.encode({"error": code, "message": message})
        await send(
            {
                "type": "http.response.start",
                "status": status,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(body)).encode("ascii")),
                ],
            }
        )
        await send({"type": "http.response.body", "body": body})
    elif scope.get("type") == "websocket":
        await send({"type": "websocket.close", "code": ws_code})


def _extract_raw_path(scope: Any) -> str:
    from urllib.parse import unquote

    raw_path_bytes = scope.get("raw_path")
    if isinstance(raw_path_bytes, (bytes, bytearray)) and raw_path_bytes:
        return unquote(raw_path_bytes.decode("latin1")).split("?", 1)[0]
    return str(scope.get("path") or "/")


def _server_port_from_scope(scope: Any) -> int:
    server_info = scope.get("server")
    if (
        isinstance(server_info, (tuple, list))
        and len(server_info) >= 2
        and isinstance(server_info[1], (int, str))
        and server_info[1]
    ):
        try:
            return int(server_info[1])
        except ValueError:
            pass
    from server.config import load_settings

    app = scope.get("app")
    settings = getattr(app.state, "settings", None) if app is not None else None
    if settings is not None and getattr(settings, "port", None):
        return int(settings.port)
    return load_settings().port


def _api_url_from_scope(scope: Any) -> str:
    from server.config import api_url_from_scope

    return api_url_from_scope(scope)


def _is_marimo_static_asset(tail: str) -> bool:
    return tail.startswith(
        ("/assets/", "/favicon", "/manifest.json", "/android-chrome", "/apple-touch-icon")
    )


@asgi("/api/marimo", is_mount=True, copy_scope=False)
async def marimo_tool_asgi(scope: Any, receive: Any, send: Any) -> None:
    """Serve embedded in-process Marimo ASGI apps for Notebooks and Custom Tools.

    Supported mount paths:
    - ``/api/marimo/notebooks/{notebook_id}/{edit|run}/...`` (NotebookService RBAC)
    - ``/api/marimo/tools/{tool_id}/{edit|run}/...``         (CustomToolsService RBAC)
    - ``/api/marimo/{tool_id}/...``                          (CustomToolsService RBAC, run mode)
    """
    scope_type = scope.get("type")
    if scope_type not in ("http", "websocket"):
        return

    state = scope.get("state") or {}
    actor = state.get("actor")
    if not isinstance(actor, Actor) and scope_type == "websocket":
        actor = _resolve_ws_actor(scope)
    if not isinstance(actor, Actor):
        await _send_asgi_error(
            scope,
            send,
            401,
            4401,
            "auth.unauthenticated",
            "Authentication required.",
        )
        return

    app = scope.get("app")
    # Origin check for mutating HTTP requests (CSRF protection)
    if scope_type == "http" and scope.get("method") in ("POST", "PUT", "PATCH", "DELETE"):
        headers = {k.lower(): v for k, v in (scope.get("headers") or ())}
        auth_raw = headers.get(b"authorization", b"").decode("latin1")
        if not auth_raw.strip().lower().startswith("bearer "):
            origin_raw = headers.get(b"origin")
            host_raw = headers.get(b"host")
            host = host_raw.decode("latin1") if host_raw else None
            settings = getattr(app.state, "settings", None) if app is not None else None
            if origin_raw and settings is not None:
                from server.auth.guards import is_origin_allowed

                if not is_origin_allowed(origin_raw.decode("latin1"), settings, host=host):
                    await _send_asgi_error(
                        scope,
                        send,
                        403,
                        4403,
                        "auth.forbidden",
                        "Request origin is not allowed.",
                    )
                    return

    raw_path = _extract_raw_path(scope)
    if raw_path.startswith("/api/marimo"):
        rest = raw_path[len("/api/marimo") :]
    else:
        rest = raw_path

    segments = [seg for seg in rest.split("/") if seg]
    if not segments:
        await _send_asgi_error(
            scope, send, 404, 4404, "marimo.not_found", "Marimo app not specified."
        )
        return

    port = _server_port_from_scope(scope)
    api_url = _api_url_from_scope(scope)
    mount_prefix: str
    sub_path: str
    sub_app: Any

    try:
        import asyncio

        from server.custom_tools.marimo_embed import marimo_registry

        if segments[0] == "notebooks":
            # /api/marimo/notebooks/{notebook_id}/{edit|run}/...
            if len(segments) < 3 or segments[2] not in ("edit", "run"):
                await _send_asgi_error(
                    scope,
                    send,
                    404,
                    4404,
                    "notebook.invalid_request",
                    "Expected /api/marimo/notebooks/{notebook_id}/{edit|run}/",
                )
                return
            notebook_id = segments[1]
            nb_mode: Any = "edit" if segments[2] == "edit" else "run"
            mount_prefix = f"/api/marimo/notebooks/{notebook_id}/{nb_mode}"
            tail = rest[len(f"/notebooks/{notebook_id}/{nb_mode}") :]
            cached_app = (
                marimo_registry.get_cached(
                    f"notebook:{notebook_id}", nb_mode, actor.user_id
                )
                if scope_type == "http" and _is_marimo_static_asset(tail)
                else None
            )
            if cached_app is not None:
                sub_app = cached_app
            else:
                from server.notebooks.service import NotebookService

                nb_svc = (
                    getattr(app.state, "notebooks", None) if app is not None else None
                )
                if not isinstance(nb_svc, NotebookService):
                    await _send_asgi_error(
                        scope,
                        send,
                        503,
                        1011,
                        "notebook.unavailable",
                        "Marimo notebook service is not ready.",
                    )
                    return
                sub_app = await asyncio.to_thread(
                    nb_svc.get_inprocess_asgi_app,
                    actor,
                    notebook_id,
                    nb_mode,
                    port=port,
                    api_url=api_url,
                )
        elif segments[0] == "tools" and len(segments) >= 3 and segments[2] in ("edit", "run"):
            tool_id = segments[1]
            tool_mode: Any = "edit" if segments[2] == "edit" else "run"
            mount_prefix = f"/api/marimo/tools/{tool_id}/{tool_mode}"
            tail = rest[len(f"/tools/{tool_id}/{tool_mode}") :]
            cached_app = (
                marimo_registry.get_cached(
                    f"tool:{tool_id}", tool_mode, actor.user_id
                )
                if scope_type == "http" and _is_marimo_static_asset(tail)
                else None
            )
            if cached_app is not None:
                sub_app = cached_app
            else:
                svc = (
                    getattr(app.state, "custom_tools", None)
                    if app is not None
                    else None
                )
                if not isinstance(svc, CustomToolsService):
                    await _send_asgi_error(
                        scope,
                        send,
                        503,
                        1011,
                        "custom_tools.unavailable",
                        "Custom tools service is not ready.",
                    )
                    return
                sub_app = await asyncio.to_thread(
                    svc.get_marimo_asgi_app,
                    actor,
                    tool_id,
                    mode=tool_mode,
                    port=port,
                    api_url=api_url,
                )
        else:
            tool_id = segments[0]
            mount_prefix = f"/api/marimo/{tool_id}"
            tail = rest[len(f"/{tool_id}") :]
            cached_app = (
                marimo_registry.get_cached(f"tool:{tool_id}", "run", actor.user_id)
                if scope_type == "http" and _is_marimo_static_asset(tail)
                else None
            )
            if cached_app is not None:
                sub_app = cached_app
            else:
                svc = (
                    getattr(app.state, "custom_tools", None)
                    if app is not None
                    else None
                )
                if not isinstance(svc, CustomToolsService):
                    await _send_asgi_error(
                        scope,
                        send,
                        503,
                        1011,
                        "custom_tools.unavailable",
                        "Custom tools service is not ready.",
                    )
                    return
                sub_app = await asyncio.to_thread(
                    svc.get_marimo_asgi_app,
                    actor,
                    tool_id,
                    mode="run",
                    port=port,
                    api_url=api_url,
                )
    except TesterError as exc:
        ws_code = 4403 if exc.status_code == 403 else 4404
        await _send_asgi_error(
            scope, send, exc.status_code, ws_code, exc.code, exc.message
        )
        return
    except Exception:
        import logging

        logging.getLogger(__name__).exception(
            "Failed to initialize in-process Marimo app for path %s", raw_path
        )
        await _send_asgi_error(
            scope,
            send,
            500,
            1011,
            "marimo.error",
            "Failed to initialize in-process Marimo app.",
        )
        return

    # Ensure root URL has trailing slash so relative `./assets/...` and `./ws` resolve properly
    if scope_type == "http" and scope.get("method") in ("GET", "HEAD") and tail == "":
        qs = scope.get("query_string") or b""
        loc = f"{mount_prefix}/" + (f"?{qs.decode('latin1')}" if qs else "")
        await send(
            {
                "type": "http.response.start",
                "status": 307,
                "headers": [(b"location", loc.encode("latin1"))],
            }
        )
        await send({"type": "http.response.body", "body": b""})
        return

    sub_path = tail if tail else "/"
    child_scope = {
        **scope,
        "path": sub_path,
        "raw_path": sub_path.encode("latin1"),
        "root_path": "",
    }

    async def send_filtered(message: Any) -> None:
        if message.get("type") == "http.response.start":
            filtered_headers = [
                (k, v)
                for k, v in (message.get("headers") or ())
                if k.lower() != b"x-frame-options"
            ]
            await send({**message, "headers": filtered_headers})
            return
        await send(message)

    await sub_app(child_scope, receive, send_filtered)


# Handler list export conforming to Litestar application factory conventions
custom_tools_handlers = [CustomToolsController, marimo_tool_asgi]
