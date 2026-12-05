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

from typing import Any

import msgspec
from litestar import Controller, Request, delete, get, patch, post
from litestar.params import FromPath, FromQuery

from server.auth.actor import Actor
from server.auth.guards import require_actor, web_client_guard
from server.custom_tools.models import (
    CreateCustomToolRequest,
    CreateShareRequest,
    CustomToolDetail,
    CustomToolSummary,
    ImportToolRequest,
    McpExport,
    PackageSummary,
    ShareSummary,
    ToolManifest,
    UpdateCustomToolRequest,
)
from server.custom_tools.packages import manifest_schema
from server.custom_tools.service import CustomToolsService
from server.errors import TesterError


class ExecuteToolRequest(msgspec.Struct):
    action: str = "run"
    parameters: dict[str, Any] = {}


# Allow up to 4 MB for complex nested UI block trees, AST nodes, and Monaco scripts
CUSTOM_TOOL_BODY_LIMIT: int = 4 * 1024 * 1024

READ_GUARDS = [require_actor]
WRITE_GUARDS = [web_client_guard, require_actor]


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
    guards = [require_actor]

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

    @post(
        "/{tool_id:str}/execute",
        guards=WRITE_GUARDS,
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


# Handler list export conforming to Litestar application factory conventions
custom_tools_handlers = [CustomToolsController]
