"""Model Context Protocol (MCP) constants, JSON-RPC 2.0 helpers, and version negotiation."""

from __future__ import annotations

import re
from typing import Any

Json = dict[str, Any]

# Ordered newest-first so negotiation always picks the latest mutually supported revision.
SUPPORTED_VERSIONS_ORDERED: tuple[str, ...] = (
    "2025-11-25",
    "2025-06-18",
    "2025-03-26",
    "2024-11-05",
)
PROTOCOL_VERSION: str = SUPPORTED_VERSIONS_ORDERED[0]
SUPPORTED_VERSIONS: frozenset[str] = frozenset(SUPPORTED_VERSIONS_ORDERED)

SERVER_NAME = "tester"

SESSION_HEADER = "Mcp-Session-Id"
PROTOCOL_HEADER = "MCP-Protocol-Version"

# Standard JSON-RPC 2.0 and MCP error codes.
PARSE_ERROR = -32700
INVALID_REQUEST = -32600
METHOD_NOT_FOUND = -32601
INVALID_PARAMS = -32602
INTERNAL_ERROR = -32603
REQUEST_CANCELLED = -32800
UNAUTHORIZED = -32001
FORBIDDEN = -32003
SESSION_NOT_FOUND = -32004

METHODS = frozenset({"initialize", "ping", "tools/list", "tools/call"})

_DATE_VERSION_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

SERVER_INSTRUCTIONS = (
    "You act only as the user and team bound to this access token. "
    "Do not request another user's data. Start with list_databases, "
    "list_connections, or list_targets, then describe before you query."
)


def negotiate_protocol_version(requested: str | None) -> str:
    """Return the requested version when supported, otherwise the latest supported version.

    Per the MCP specification, servers must respond with a supported version during
    `initialize` instead of rejecting clients that advertise a newer revision.
    """
    if requested and requested in SUPPORTED_VERSIONS:
        return requested
    return PROTOCOL_VERSION


def is_valid_protocol_header(value: str) -> bool:
    """Accept supported revisions and well-formed YYYY-MM-DD protocol headers."""
    cleaned = value.strip()
    if not cleaned:
        return False
    return cleaned in SUPPORTED_VERSIONS or bool(_DATE_VERSION_RE.match(cleaned))


def jsonrpc_result(request_id: object, result: Any) -> Json:
    return {
        "jsonrpc": "2.0",
        "id": request_id,
        "result": result,
    }


def jsonrpc_error(
    request_id: object,
    code: int,
    message: str,
    *,
    data: Any = None,
) -> Json:
    error: Json = {"code": code, "message": message}
    if data is not None:
        error["data"] = data
    return {
        "jsonrpc": "2.0",
        "id": request_id,
        "error": error,
    }
