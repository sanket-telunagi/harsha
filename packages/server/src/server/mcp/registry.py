"""Tool definition, schema export, argument validation, auditing, and dispatch."""

from __future__ import annotations

import json
import logging
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any, cast

import apsw
import msgspec

from server.auth.throttle import record_audit
from server.errors import TesterError
from server.mcp.context import ToolContext
from server.mcp.schema import struct_input_schema

logger = logging.getLogger(__name__)

ToolResult = dict[str, Any]
Handler = Callable[[ToolContext, Any], Awaitable[Any]]

CUSTOM_TOOLS_SCOPE = frozenset({"tools.execute"})
EMPTY_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {},
    "additionalProperties": False,
}


@dataclass(frozen=True)
class Tool:
    name: str
    title: str
    description: str
    requires: tuple[frozenset[str], ...]
    handler: Handler
    arguments: type[msgspec.Struct] | None = None
    read_only: bool = True
    destructive: bool = False
    open_world: bool = False
    # Only callable from a custom tool script (`tools.<name>`), never on /mcp.
    script_only: bool = False

    def allows(self, scopes: frozenset[str]) -> bool:
        return all(group & scopes for group in self.requires)

    @property
    def scope_label(self) -> str:
        return " + ".join(" | ".join(sorted(group)) for group in self.requires)

    def input_schema(self) -> dict[str, Any]:
        if self.arguments is None:
            return dict(EMPTY_SCHEMA)
        return struct_input_schema(self.arguments)

    def descriptor(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "description": self.description,
            "inputSchema": self.input_schema(),
            "annotations": {
                "title": self.title,
                "readOnlyHint": self.read_only,
                "destructiveHint": self.destructive,
                "openWorldHint": self.open_world,
            },
        }


def can_discover(scopes: frozenset[str]) -> bool:
    return "mcp.discover" in scopes or "auth.me" in scopes


def parse_arguments(tool: Tool, arguments: object) -> Any:
    if arguments is None:
        arguments = {}
    if not isinstance(arguments, dict):
        raise TesterError(
            "auth.invalid_request", "Tool arguments must be an object.", 400
        )
    if tool.arguments is None:
        if arguments:
            raise TesterError(
                "auth.invalid_request", "This tool does not accept arguments.", 400
            )
        return None
    try:
        return msgspec.convert(arguments, tool.arguments)
    except msgspec.ValidationError as exc:
        raise TesterError(
            "auth.invalid_request", f"Invalid arguments: {exc}", 400
        ) from exc


def format_result(payload: Any) -> ToolResult:
    structured = msgspec.to_builtins(payload)
    return {
        "content": [{"type": "text", "text": json.dumps(structured)}],
        "isError": False,
        "structuredContent": structured,
    }


def format_error(
    code: str, message: str, fields: dict[str, str] | None = None
) -> ToolResult:
    error: dict[str, Any] = {"code": code, "message": message}
    if fields:
        error["fields"] = fields
    return {
        "content": [{"type": "text", "text": message}],
        "isError": True,
        "structuredContent": {"error": error},
    }


async def audit_tool_call(
    ctx: ToolContext, tool: str, outcome: str, code: str | None, started: float
) -> None:
    if ctx.writer is None:
        return
    actor = ctx.actor
    details = {
        "tool": tool,
        "code": code,
        "durationMs": int((time.perf_counter() - started) * 1000),
    }

    def write(conn: apsw.Connection) -> None:
        record_audit(
            conn,
            "mcp.tool.call",
            outcome,
            ctx.request_id,
            actor_user_id=actor.user_id,
            team_id=actor.team_id,
            credential=actor.credential,
            details=details,
        )

    await ctx.writer.execute_write(write)


def list_visible_tools(
    tools: tuple[Tool, ...], scopes: frozenset[str]
) -> list[dict[str, Any]]:
    if not can_discover(scopes):
        return []
    return [
        tool.descriptor()
        for tool in tools
        if tool.allows(scopes) and not tool.script_only
    ]


def list_custom_tool_descriptors(ctx: ToolContext) -> list[dict[str, Any]]:
    """MCP descriptors of custom tool actions this caller may run."""
    if not ctx.actor.scopes >= CUSTOM_TOOLS_SCOPE or ctx.custom_tools is None:
        return []
    return [
        {
            "name": export.name,
            "description": export.description,
            "inputSchema": export.input_schema,
            "annotations": {
                "title": f"{export.tool_name} · {export.action}",
                "readOnlyHint": export.read_only,
                "destructiveHint": export.destructive,
                "openWorldHint": True,
            },
        }
        for export in ctx.custom_tools.mcp_exports(ctx.actor)
    ]


async def _call_custom_tool(
    ctx: ToolContext, name: str, arguments: object
) -> ToolResult:
    if not ctx.actor.scopes >= CUSTOM_TOOLS_SCOPE or ctx.custom_tools is None:
        raise TesterError("auth.invalid_request", "Unknown tool.", 400)
    if arguments is None:
        arguments = {}
    if not isinstance(arguments, dict):
        raise TesterError(
            "auth.invalid_request", "Tool arguments must be an object.", 400
        )
    result = await ctx.custom_tools.call_mcp_export(
        ctx.actor, name, cast(dict[str, Any], arguments), ctx.request_id
    )
    if result is None:
        raise TesterError("auth.invalid_request", "Unknown tool.", 400)
    if not result.get("success"):
        payload = format_error(
            "custom_tools.action_failed",
            str(result.get("error") or "The action failed."),
        )
        payload["structuredContent"]["logs"] = result.get("logs", [])
        return payload
    return format_result(
        {"result": result.get("result"), "logs": result.get("logs", [])}
    )


async def execute_tool(
    tools_by_name: dict[str, Tool],
    ctx: ToolContext,
    name: str,
    arguments: object,
) -> ToolResult:
    tool = tools_by_name.get(name)
    if tool is None and name.startswith("ct_"):
        return await _call_custom_tool(ctx, name, arguments)
    if tool is None or tool.script_only:
        raise TesterError("auth.invalid_request", "Unknown tool.", 400)
    started = time.perf_counter()
    if not tool.allows(ctx.actor.scopes):
        await audit_tool_call(ctx, name, "denied", "auth.forbidden", started)
        return format_error(
            "auth.forbidden", f"Required scope is missing: {tool.scope_label}."
        )
    parsed = parse_arguments(tool, arguments)
    outcome, code = "error", None
    try:
        payload = await tool.handler(ctx, parsed)
        outcome = "success"
        return format_result(payload)
    except TesterError as exc:
        code = exc.code
        return format_error(exc.code, exc.message, exc.fields)
    except Exception:
        logger.exception("MCP tool %s failed", name)
        code = "server.internal_error"
        return format_error(code, "An internal error occurred.")
    finally:
        if ctx.cancelled:
            outcome, code = "error", "mcp.cancelled"
        await audit_tool_call(ctx, name, outcome, code, started)
