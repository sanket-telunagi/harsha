"""Platform tool namespaces (Tunnels, Loadtest, Mail, and generic MCP Tools)."""

from __future__ import annotations

import builtins
import time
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

    def list_tunnels(self) -> builtins.list[dict[str, Any]]:
        """List SSH tunnel server origins visible to the caller."""
        data = request("GET", "/api/tunnels")
        return list((data or {}).get("tunnels", []))

    def get_tunnel(self, tunnel_id: str) -> dict[str, Any]:
        data = request("GET", f"/api/tunnels/{tunnel_id}")
        return dict((data or {}).get("tunnel", data or {}))

    def status(self, tunnel_id: str) -> dict[str, Any]:
        return dict(request("GET", f"/api/tunnels/{tunnel_id}/status") or {})

    def bastion_config(self, tunnel_id: str) -> dict[str, Any]:
        return dict(request("GET", f"/api/tunnels/{tunnel_id}/bastion-config") or {})


class LoadtestNamespace:
    """Full load-testing client: runners, runs, metrics, traces, aggregate report, projects, files, environments & schedules."""

    def list_runners(self) -> builtins.list[dict[str, Any]]:
        res = call_tool("list_loadtest_runners")
        return list((res or {}).get("runners", []))

    def list_runs(self, *, limit: int = 20) -> builtins.list[dict[str, Any]]:
        res = call_tool("list_loadtest_runs", limit=limit)
        return list((res or {}).get("runs", []))

    def get_run(self, run_id: str) -> dict[str, Any]:
        return dict(call_tool("get_loadtest_run", run_id=run_id) or {})

    def get_metrics(
        self,
        run_id: str,
        *,
        after: int | None = None,
        limit: int = 1000,
    ) -> dict[str, Any]:
        args: dict[str, Any] = {"run_id": run_id, "limit": limit}
        if after is not None:
            args["after"] = after
        return dict(call_tool("get_loadtest_metrics", **args) or {})

    def get_traces(self, run_id: str) -> dict[str, Any]:
        return dict(call_tool("get_loadtest_run_traces", run_id=run_id) or {})

    def get_extracted(
        self, run_id: str, *, format: str | None = None
    ) -> dict[str, Any]:
        return dict(
            call_tool("get_loadtest_run_extracted", run_id=run_id, format=format) or {}
        )

    def get_extract_config(self, project_id: str) -> dict[str, Any]:
        res = call_tool("get_loadtest_extract_config", project_id=project_id)
        return dict((res or {}).get("config", {}))

    def save_extract_config(
        self, project_id: str, config: dict[str, Any]
    ) -> dict[str, Any]:
        res = call_tool(
            "save_loadtest_extract_config", project_id=project_id, config=config
        )
        return dict((res or {}).get("config", {}))

    def get_aggregate_report(self, run_id: str) -> builtins.list[dict[str, Any]]:
        res = call_tool("get_loadtest_aggregate_report", run_id=run_id)
        return list((res or {}).get("aggregate", []))

    def start_run(
        self,
        *,
        runner_id: str,
        name: str,
        script: str,
        vus: int = 1,
        duration_seconds: int = 30,
        project_id: str | None = None,
        environment_id: str | None = None,
        entry_path: str | None = None,
        trace_mode: str = "off",
        slow_threshold_ms: int = 1000,
    ) -> dict[str, Any]:
        args: dict[str, Any] = {
            "runner_id": runner_id,
            "name": name,
            "script": script,
            "vus": vus,
            "duration_seconds": duration_seconds,
            "trace_mode": trace_mode,
            "slow_threshold_ms": slow_threshold_ms,
        }
        if project_id is not None:
            args["project_id"] = project_id
        if environment_id is not None:
            args["environment_id"] = environment_id
        if entry_path is not None:
            args["entry_path"] = entry_path
        res = call_tool("start_loadtest_run", **args)
        return dict((res or {}).get("run", res or {}))

    def cancel_run(self, run_id: str) -> dict[str, Any]:
        res = call_tool("cancel_loadtest_run", run_id=run_id)
        return dict((res or {}).get("run", res or {}))

    def wait_for_run(
        self,
        run_id: str,
        *,
        timeout: float = 600.0,
        poll_interval: float = 2.0,
    ) -> dict[str, Any]:
        """Poll a load-test run until it reaches a terminal state."""
        terminal = {"completed", "failed", "cancelled", "lost"}
        deadline = time.monotonic() + timeout
        last: dict[str, Any] = {}
        while True:
            last = self.get_run(run_id)
            run_obj = last.get("run", last)
            if str(run_obj.get("state", "")) in terminal:
                return last
            if time.monotonic() >= deadline:
                return last
            time.sleep(max(0.5, poll_interval))

    def list_projects(self) -> builtins.list[dict[str, Any]]:
        res = call_tool("list_loadtest_projects")
        return list((res or {}).get("projects", []))

    def get_project(self, project_id: str) -> dict[str, Any]:
        return dict(call_tool("get_loadtest_project", project_id=project_id) or {})

    def create_project(
        self,
        name: str,
        *,
        description: str = "",
        shared: bool = False,
    ) -> dict[str, Any]:
        return dict(
            call_tool(
                "create_loadtest_project",
                name=name,
                description=description,
                shared=shared,
            )
            or {}
        )

    def update_project(
        self,
        project_id: str,
        *,
        name: str,
        description: str = "",
        shared: bool = False,
    ) -> dict[str, Any]:
        return dict(
            call_tool(
                "update_loadtest_project",
                project_id=project_id,
                name=name,
                description=description,
                shared=shared,
            )
            or {}
        )

    def delete_project(self, project_id: str) -> dict[str, Any]:
        return dict(call_tool("delete_loadtest_project", project_id=project_id) or {})

    def get_file(self, project_id: str, file_id: str) -> dict[str, Any]:
        res = call_tool(
            "get_loadtest_project_file", project_id=project_id, file_id=file_id
        )
        return dict((res or {}).get("file", res or {}))

    def save_file(
        self,
        project_id: str,
        *,
        path: str,
        content: str,
        kind: str = "scenario",
        file_id: str | None = None,
    ) -> dict[str, Any]:
        args: dict[str, Any] = {
            "project_id": project_id,
            "path": path,
            "kind": kind,
            "content": content,
        }
        if file_id is not None:
            args["file_id"] = file_id
        res = call_tool("save_loadtest_project_file", **args)
        return dict((res or {}).get("file", res or {}))

    def delete_file(self, project_id: str, file_id: str) -> dict[str, Any]:
        return dict(
            call_tool(
                "delete_loadtest_project_file", project_id=project_id, file_id=file_id
            )
            or {}
        )

    def list_environments(self, project_id: str) -> builtins.list[dict[str, Any]]:
        res = call_tool("list_loadtest_environments", project_id=project_id)
        return list((res or {}).get("environments", []))

    def save_environment(
        self,
        project_id: str,
        *,
        name: str,
        variables: builtins.list[dict[str, Any]],
        environment_id: str | None = None,
    ) -> dict[str, Any]:
        args: dict[str, Any] = {
            "project_id": project_id,
            "name": name,
            "variables": variables,
        }
        if environment_id is not None:
            args["environment_id"] = environment_id
        res = call_tool("save_loadtest_environment", **args)
        return dict((res or {}).get("environment", res or {}))

    def delete_environment(
        self, project_id: str, environment_id: str
    ) -> dict[str, Any]:
        return dict(
            call_tool(
                "delete_loadtest_environment",
                project_id=project_id,
                environment_id=environment_id,
            )
            or {}
        )

    def list_schedules(self) -> builtins.list[dict[str, Any]]:
        res = call_tool("list_loadtest_schedules")
        return list((res or {}).get("schedules", []))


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
