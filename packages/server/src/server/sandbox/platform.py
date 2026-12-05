"""The `tools` object that custom tool scripts use to call platform tools.

`await tools.query_database(databaseId="...", sql="SELECT 1")` is the same call
as `await ctx.call_tool("query_database", payload={...})`: the same scopes,
argument validation, and audit apply.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import Any

from server.mcp.context import ToolContext


class PlatformTools:
    def __init__(self, ctx: ToolContext) -> None:
        self._ctx = ctx

    def __getattr__(self, name: str) -> Callable[..., Awaitable[dict[str, Any]]]:
        if name.startswith("_"):
            raise AttributeError(name)

        async def call(**arguments: Any) -> dict[str, Any]:
            return await self._ctx.call_tool(name, payload=arguments)

        call.__name__ = name
        return call

    async def run_tool(
        self, tool_id: str, action: str = "run", **parameters: Any
    ) -> Any:
        """Run an action of another custom tool the caller can see; returns its result.

        Needs the `tools.execute` scope. The other tool runs as the same caller,
        limited to its own declared scopes. A failed run raises.
        """
        from server.errors import TesterError

        ctx = self._ctx
        if "tools.execute" not in ctx.actor.scopes:
            raise TesterError(
                "auth.forbidden", "Required scope is missing: tools.execute.", 403
            )
        res = await ctx.require_custom_tools().execute_tool(
            ctx.actor,
            tool_id,
            ctx.request_id,
            action=action,
            parameters=parameters,
            depth=ctx.run_depth + 1,
        )
        if not res.get("success"):
            raise TesterError(
                "custom_tools.action_failed",
                f"{tool_id}.{action} failed: {res.get('error') or 'unknown error'}",
                400,
            )
        return res.get("result")

    def available(self) -> list[dict[str, Any]]:
        """Descriptors (name, description, inputSchema) of tools this run may call."""
        from server.mcp.tools import TOOLS

        return [
            tool.descriptor() for tool in TOOLS if tool.allows(self._ctx.actor.scopes)
        ]
