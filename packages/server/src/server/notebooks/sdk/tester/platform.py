"""Platform tool namespaces (Tunnels, Loadtest, Mail, and generic MCP Tools)."""

from __future__ import annotations

import builtins
from typing import Any

from ._client import call_tool, request


class TunnelsNamespace:
    """List and probe SSH tunnel targets visible to the caller."""

    def list_targets(self) -> builtins.list[dict[str, Any]]:
        res = call_tool("list_targets")
        return list((res or {}).get("targets", []))

    def probe(self, target_id: str) -> dict[str, Any]:
        return dict(call_tool("probe_target", target_id=target_id) or {})

    def list_access_requests(self) -> builtins.list[dict[str, Any]]:
        res = call_tool("list_access_requests")
        return list((res or {}).get("requests", []))


class LoadtestNamespace:
    """Read load-test runners, runs, metrics, and projects with caller RBAC."""

    def list_runners(self) -> builtins.list[dict[str, Any]]:
        res = call_tool("list_loadtest_runners")
        return list((res or {}).get("runners", []))

    def list_runs(self, *, limit: int = 20) -> builtins.list[dict[str, Any]]:
        res = call_tool("list_loadtest_runs", limit=limit)
        return list((res or {}).get("runs", []))

    def get_run(self, run_id: str) -> dict[str, Any]:
        return dict(call_tool("get_loadtest_run", run_id=run_id) or {})

    def get_metrics(self, run_id: str) -> dict[str, Any]:
        return dict(call_tool("get_loadtest_metrics", run_id=run_id) or {})

    def list_projects(self) -> builtins.list[dict[str, Any]]:
        res = call_tool("list_loadtest_projects")
        return list((res or {}).get("projects", []))


class MailNamespace:
    """Send email to team members through Harsha's configured mail server."""

    def send(
        self,
        *,
        to: str | builtins.list[str],
        subject: str,
        body: str,
        html: str | None = None,
    ) -> dict[str, Any]:
        recipients = [to] if isinstance(to, str) else list(to)
        args: dict[str, Any] = {
            "to": recipients,
            "subject": subject,
            "body": body,
        }
        if html is not None:
            args["html"] = html
        return dict(call_tool("send_mail", **args) or {})


class ToolsNamespace:
    """Call any Harsha platform MCP tool directly with caller RBAC."""

    def list(self) -> builtins.list[dict[str, Any]]:
        data = request("GET", "/api/notebooks/sdk/tools")
        return list((data or {}).get("tools", []))

    def call(self, name: str, **arguments: Any) -> Any:
        return call_tool(name, **arguments)

    def __getattr__(self, name: str) -> Any:
        if name.startswith("_"):
            raise AttributeError(name)

        def _invoke(**arguments: Any) -> Any:
            return self.call(name, **arguments)

        _invoke.__name__ = name
        return _invoke


tunnels = TunnelsNamespace()
loadtest = LoadtestNamespace()
mail = MailNamespace()
tools = ToolsNamespace()
