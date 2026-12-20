"""API Client & API Studio namespaces for the Tester Notebook SDK."""

from __future__ import annotations

import builtins
from typing import Any

from ._client import call_tool


class ApiClientNamespace:
    """Interact with Harsha API Client collections, environments, and HTTP requests."""

    def list_collections(self) -> builtins.list[dict[str, Any]]:
        res = call_tool("list_api_client_collections")
        return list((res or {}).get("collections", []))

    def get_collection(self, collection_id: str) -> dict[str, Any]:
        return dict(
            call_tool("get_api_client_collection", collection_id=collection_id) or {}
        )

    def list_environments(self) -> builtins.list[dict[str, Any]]:
        res = call_tool("list_api_client_environments")
        return list((res or {}).get("environments", []))

    def get_environment(self, environment_id: str) -> dict[str, Any]:
        return dict(
            call_tool("get_api_client_environment", environment_id=environment_id) or {}
        )

    def send(
        self,
        *,
        method: str = "GET",
        url: str | None = None,
        request_id: str | None = None,
        environment_id: str | None = None,
        headers: dict[str, str] | None = None,
        query: dict[str, str] | None = None,
        body: Any = None,
        timeout_ms: int | None = None,
    ) -> dict[str, Any]:
        """Send an HTTP request through Harsha's API Client (supports saved requests & environments)."""
        args: dict[str, Any] = {"method": method}
        if url is not None:
            args["url"] = url
        if request_id is not None:
            args["request_id"] = request_id
        if environment_id is not None:
            args["environment_id"] = environment_id
        if headers is not None:
            args["headers"] = headers
        if query is not None:
            args["query"] = query
        if body is not None:
            args["body"] = body
        if timeout_ms is not None:
            args["timeout_ms"] = timeout_ms
        return dict(call_tool("send_api_client_request", **args) or {})

    def list_history(self, *, limit: int = 50) -> builtins.list[dict[str, Any]]:
        res = call_tool("list_api_client_history", limit=limit)
        return list((res or {}).get("entries", []))


class ApiStudioNamespace:
    """Interact with Harsha API Studio workspaces and OpenAPI operations."""

    def list_workspaces(self) -> builtins.list[dict[str, Any]]:
        res = call_tool("list_api_workspaces")
        return list((res or {}).get("workspaces", []))

    def get_workspace(self, workspace_id: str) -> dict[str, Any]:
        return dict(call_tool("get_api_workspace", workspace_id=workspace_id) or {})

    def list_operations(self, workspace_id: str) -> builtins.list[dict[str, Any]]:
        res = call_tool("list_api_operations", workspace_id=workspace_id)
        return list((res or {}).get("operations", []))

    def send(
        self,
        workspace_id: str,
        *,
        method: str = "GET",
        path: str = "/",
        headers: dict[str, str] | None = None,
        query: dict[str, str] | None = None,
        body: Any = None,
    ) -> dict[str, Any]:
        args: dict[str, Any] = {
            "workspace_id": workspace_id,
            "method": method,
            "path": path,
        }
        if headers is not None:
            args["headers"] = headers
        if query is not None:
            args["query"] = query
        if body is not None:
            args["body"] = body
        return dict(call_tool("send_api_request", **args) or {})


api_client = ApiClientNamespace()
api_studio = ApiStudioNamespace()
