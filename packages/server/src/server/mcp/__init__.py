"""Model Context Protocol (MCP) server subsystem.

Provides Streamable HTTP transport, JSON-RPC 2.0 protocol handlers,
session tracking, self-contained schema export, execution contexts,
and tool registries.
"""

from server.mcp.context import ToolContext
from server.mcp.protocol import handle_message, handle_payload
from server.mcp.routes import mcp_endpoint, mcp_handlers
from server.mcp.spec import PROTOCOL_VERSION, SUPPORTED_VERSIONS
from server.mcp.tools import call_tool

__all__ = [
    "PROTOCOL_VERSION",
    "SUPPORTED_VERSIONS",
    "ToolContext",
    "call_tool",
    "handle_message",
    "handle_payload",
    "mcp_endpoint",
    "mcp_handlers",
]
