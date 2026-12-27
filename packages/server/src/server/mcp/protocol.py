"""Spec-compliant JSON-RPC 2.0 & MCP protocol dispatcher.

Supports:
- Protocol version negotiation across 2024-11-05, 2025-03-26, 2025-06-18, 2025-11-25
  (never rejects a newer client version during `initialize`).
- Single messages and JSON-RPC 2.0 batch arrays (for 2025-03-26 clients).
- Proper notification semantics (`notifications/initialized`, `notifications/cancelled`,
  and any request omitting `id`).
- In-flight tool cancellation (`-32800 Request cancelled.`).
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from typing import Any, cast

from server.errors import TesterError
from server.mcp.context import RUNNING_CALLS, ToolContext
from server.mcp.spec import (
    FORBIDDEN,
    INVALID_PARAMS,
    INVALID_REQUEST,
    METHOD_NOT_FOUND,
    METHODS,
    REQUEST_CANCELLED,
    SERVER_INSTRUCTIONS,
    SERVER_NAME,
    UNAUTHORIZED,
    Json,
    jsonrpc_error,
    jsonrpc_result,
    negotiate_protocol_version,
)
from server.mcp.tools import (
    PROTOCOL_VERSION,
    SUPPORTED_VERSIONS,
    call_tool,
    can_discover,
    custom_tool_descriptors,
    visible_tools,
)
from server.version import get_release_identity

__all__ = [
    "METHODS",
    "PROTOCOL_VERSION",
    "REQUEST_CANCELLED",
    "SUPPORTED_VERSIONS",
    "DispatchOutcome",
    "handle_message",
    "handle_payload",
    "jsonrpc_error",
]


@dataclass(frozen=True)
class DispatchOutcome:
    """Result of handling one JSON-RPC message or batch payload."""

    response: Json | list[Json] | None
    initialized_protocol_version: str | None = None
    saw_initialized_notification: bool = False


def _error_code_for_tester_error(error: TesterError) -> int:
    if error.status_code == 401:
        return UNAUTHORIZED
    if error.status_code == 403:
        return FORBIDDEN
    return INVALID_PARAMS


async def _handle_single(ctx: ToolContext, message: object) -> DispatchOutcome:
    if not isinstance(message, dict):
        return DispatchOutcome(jsonrpc_error(None, INVALID_REQUEST, "Invalid request."))

    body = cast(dict[str, object], message)
    has_id = "id" in body
    request_id = body.get("id")
    method_value = body.get("method")
    if body.get("jsonrpc") != "2.0" or not isinstance(method_value, str) or not method_value:
        return DispatchOutcome(
            jsonrpc_error(request_id if has_id else None, INVALID_REQUEST, "Invalid request.")
        )
    method = method_value

    raw_params: object = body.get("params")
    if raw_params is None:
        params: dict[str, Any] = {}
    elif isinstance(raw_params, dict):
        params = cast(dict[str, Any], raw_params)
    else:
        if not has_id or (request_id is None and method.startswith("notifications/")):
            return DispatchOutcome(None)
        return DispatchOutcome(jsonrpc_error(request_id, INVALID_PARAMS, "Invalid params."))

    is_notification = not has_id or (
        request_id is None and method.startswith("notifications/")
    )
    if is_notification:
        if method == "notifications/cancelled" and "requestId" in params:
            await RUNNING_CALLS.cancel(
                RUNNING_CALLS.key(ctx.actor, params["requestId"])
            )
            return DispatchOutcome(None)
        if method == "notifications/initialized":
            return DispatchOutcome(None, saw_initialized_notification=True)
        return DispatchOutcome(None)

    if (
        request_id is not None
        and (not isinstance(request_id, (str, int)) or isinstance(request_id, bool))
    ):
        return DispatchOutcome(
            jsonrpc_error(None, INVALID_REQUEST, "Invalid request id.")
        )

    if method not in METHODS:
        return DispatchOutcome(
            jsonrpc_error(request_id, METHOD_NOT_FOUND, "Method not found.")
        )

    try:
        if method == "tools/call":
            return DispatchOutcome(await _call(ctx, request_id, params))
        result, negotiated = _dispatch(ctx, method, params)
    except TesterError as error:
        return DispatchOutcome(
            jsonrpc_error(request_id, _error_code_for_tester_error(error), error.message)
        )
    return DispatchOutcome(
        jsonrpc_result(request_id, result),
        initialized_protocol_version=negotiated,
    )


async def handle_message(ctx: ToolContext, message: object) -> Json | None:
    """Handle one JSON-RPC 2.0 message (used by internal admin runner and tests)."""
    outcome = await _handle_single(ctx, message)
    return outcome.response if isinstance(outcome.response, dict) else None


async def handle_payload(ctx: ToolContext, payload: object) -> DispatchOutcome:
    """Handle a single JSON-RPC 2.0 message or a batch array."""
    if isinstance(payload, list):
        if not payload:
            return DispatchOutcome(
                jsonrpc_error(None, INVALID_REQUEST, "Invalid request.")
            )
        replies: list[Json] = []
        negotiated: str | None = None
        saw_initialized = False
        for item in payload:
            outcome = await _handle_single(ctx, item)
            if outcome.initialized_protocol_version is not None:
                negotiated = outcome.initialized_protocol_version
            if outcome.saw_initialized_notification:
                saw_initialized = True
            if isinstance(outcome.response, dict):
                replies.append(outcome.response)
        return DispatchOutcome(
            replies if replies else None,
            initialized_protocol_version=negotiated,
            saw_initialized_notification=saw_initialized,
        )
    return await _handle_single(ctx, payload)


def _dispatch(
    ctx: ToolContext, method: str, params: dict[str, Any]
) -> tuple[Any, str | None]:
    scopes = ctx.actor.scopes
    if method == "initialize":
        requested = params.get("protocolVersion")
        if requested is not None and not isinstance(requested, str):
            raise TesterError(
                "auth.invalid_request",
                "MCP protocolVersion must be a string.",
                400,
            )
        if not can_discover(scopes):
            raise TesterError("auth.forbidden", "Required scope is missing.", 403)
        negotiated = negotiate_protocol_version(requested)
        ident = get_release_identity()
        return (
            {
                "protocolVersion": negotiated,
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": {"name": SERVER_NAME, "version": ident.version},
                "instructions": SERVER_INSTRUCTIONS,
            },
            negotiated,
        )
    if method == "ping":
        return {}, None
    if not can_discover(scopes):
        raise TesterError("auth.forbidden", "Required scope is missing.", 403)
    return ({"tools": visible_tools(scopes) + custom_tool_descriptors(ctx)}, None)


async def _call(ctx: ToolContext, request_id: object, params: dict[str, Any]) -> Json:
    name = params.get("name")
    if not isinstance(name, str) or not name:
        raise TesterError("auth.invalid_request", "Tool name is required.", 400)
    key = RUNNING_CALLS.key(ctx.actor, request_id)
    if request_id is not None and not RUNNING_CALLS.start(key, ctx):
        return jsonrpc_error(
            request_id, INVALID_REQUEST, "This request id is already running."
        )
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
    return jsonrpc_result(request_id, result)
