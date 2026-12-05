import asyncio
from typing import Any, cast

from server.errors import TesterError
from server.mcp.context import RUNNING_CALLS, ToolContext
from server.mcp.tools import (
    PROTOCOL_VERSION,
    SUPPORTED_VERSIONS,
    call_tool,
    can_discover,
    custom_tool_descriptors,
    visible_tools,
)

Json = dict[str, Any]

METHODS = frozenset({"initialize", "ping", "tools/list", "tools/call"})
REQUEST_CANCELLED = -32800


def jsonrpc_error(request_id: object, code: int, message: str) -> Json:
    return {
        "jsonrpc": "2.0",
        "id": request_id,
        "error": {"code": code, "message": message},
    }


async def handle_message(ctx: ToolContext, message: object) -> Json | None:
    if not isinstance(message, dict):
        return jsonrpc_error(None, -32600, "Invalid request.")
    body = cast(dict[str, object], message)
    request_id = body.get("id")
    method_value = body.get("method")
    if body.get("jsonrpc") != "2.0" or not isinstance(method_value, str):
        return jsonrpc_error(request_id, -32600, "Invalid request.")
    method = method_value

    raw_params: object = body.get("params") or {}
    if not isinstance(raw_params, dict):
        if request_id is None:
            return None
        return jsonrpc_error(request_id, -32602, "Invalid params.")
    params = cast(dict[str, Any], raw_params)

    if request_id is None and method.startswith("notifications/"):
        if method == "notifications/cancelled" and "requestId" in params:
            await RUNNING_CALLS.cancel(
                RUNNING_CALLS.key(ctx.actor, params["requestId"])
            )
        return None
    if method not in METHODS:
        return jsonrpc_error(request_id, -32601, "Method not found.")

    try:
        if method == "tools/call":
            return await _call(ctx, request_id, params)
        result = _dispatch(ctx, method, params)
    except TesterError as error:
        return jsonrpc_error(request_id, -32602, error.message)
    return {"jsonrpc": "2.0", "id": request_id, "result": result}


def _dispatch(ctx: ToolContext, method: str, params: dict[str, Any]) -> Any:
    scopes = ctx.actor.scopes
    if method == "initialize":
        if params.get("protocolVersion") not in SUPPORTED_VERSIONS:
            raise TesterError(
                "auth.invalid_request", "Unsupported MCP protocol version.", 400
            )
        if not can_discover(scopes):
            raise TesterError("auth.forbidden", "Required scope is missing.", 403)
        return {
            "protocolVersion": PROTOCOL_VERSION,
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": {"name": "tester", "version": "0.1.0"},
            "instructions": (
                "You act only as the user and team bound to this access token. "
                "Do not request another user's data. Start with list_databases, "
                "list_connections, or list_targets, then describe before you query."
            ),
        }
    if method == "ping":
        return {}
    if not can_discover(scopes):
        raise TesterError("auth.forbidden", "Required scope is missing.", 403)
    return {"tools": visible_tools(scopes) + custom_tool_descriptors(ctx)}


async def _call(ctx: ToolContext, request_id: object, params: dict[str, Any]) -> Json:
    name = params.get("name")
    if not isinstance(name, str):
        raise TesterError("auth.invalid_request", "Tool name is required.", 400)
    key = RUNNING_CALLS.key(ctx.actor, request_id)
    if request_id is not None and not RUNNING_CALLS.start(key, ctx):
        return jsonrpc_error(request_id, -32600, "This request id is already running.")
    ctx.task = asyncio.create_task(call_tool(ctx, name, params.get("arguments")))
    try:
        result = await ctx.task
    except asyncio.CancelledError:
        current = asyncio.current_task()
        if not ctx.cancelled or (current is not None and current.cancelling()):
            raise
        return jsonrpc_error(request_id, REQUEST_CANCELLED, "Request cancelled.")
    finally:
        RUNNING_CALLS.finish(key, ctx)
    if ctx.cancelled:
        return jsonrpc_error(request_id, REQUEST_CANCELLED, "Request cancelled.")
    return {"jsonrpc": "2.0", "id": request_id, "result": result}
