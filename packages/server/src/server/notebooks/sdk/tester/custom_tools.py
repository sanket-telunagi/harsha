"""Custom Tools Gallery namespace (execution + per-tool KV storage) for the Tester SDK."""

from __future__ import annotations

import builtins
from typing import Any

from ._client import call_tool, request


class CustomToolsNamespace:
    """List, run, and interact with Harsha Gallery Custom Tools with caller RBAC."""

    def list(self, *, search: str | None = None) -> builtins.list[dict[str, Any]]:
        params = {"search": search} if search else None
        data = request("GET", "/api/custom-tools", params=params)
        return list(data) if isinstance(data, list) else []

    def get(self, tool_id: str) -> dict[str, Any]:
        return dict(request("GET", f"/api/custom-tools/{tool_id}"))

    def run(
        self, tool_id: str, action: str = "run", **parameters: Any
    ) -> dict[str, Any]:
        """Execute a Custom Tool action with caller RBAC."""
        return dict(
            request(
                "POST",
                f"/api/custom-tools/{tool_id}/execute",
                json={"action": action, "parameters": parameters},
            )
        )

    def storage_get(self, tool_id: str, key: str) -> Any:
        return call_tool("tool_storage_get", tool_id=tool_id, key=key)

    def storage_put(self, tool_id: str, key: str, value: Any) -> Any:
        return call_tool("tool_storage_put", tool_id=tool_id, key=key, value=value)

    def storage_list(self, tool_id: str) -> Any:
        return call_tool("tool_storage_list", tool_id=tool_id)

    def storage_delete(self, tool_id: str, key: str) -> Any:
        return call_tool("tool_storage_delete", tool_id=tool_id, key=key)


custom_tools = CustomToolsNamespace()
