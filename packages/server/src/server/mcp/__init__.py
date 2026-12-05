"""Model Context Protocol (MCP) server subsystem.

Provides JSON-RPC protocol handlers, execution contexts, and tool registries.
"""

from server.mcp.context import ToolContext
from server.mcp.protocol import handle_message
from server.mcp.routes import mcp_endpoint
from server.mcp.tools import call_tool

__all__ = [
    "ToolContext",
    "call_tool",
    "handle_message",
    "mcp_endpoint",
]
