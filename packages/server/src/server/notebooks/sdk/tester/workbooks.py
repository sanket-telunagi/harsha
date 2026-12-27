"""SQLite workbooks (private & team) namespace for the Tester Notebook SDK."""

from __future__ import annotations

import builtins
from typing import Any

from ._client import call_tool, request
from ._types import QueryResult


def _to_query_result(payload: dict[str, Any]) -> QueryResult:
    return QueryResult(
        kind=str(payload.get("kind", "rows")),
        columns=list(payload.get("columns") or []),
        rows=list(payload.get("rows") or []),
        rows_affected=payload.get("rowsAffected"),
        truncated=bool(payload.get("truncated", False)),
        duration_ms=int(payload.get("durationMs", 0)),
        warning=payload.get("warning"),
    )


class WorkbooksNamespace:
    """Query private and team SQLite workbooks with caller RBAC."""

    def list(self) -> builtins.list[dict[str, Any]]:
        data = request("GET", "/api/workbook/databases")
        return list(data.get("databases", []))

    def create(self, name: str) -> dict[str, Any]:
        """Create a new private SQLite workbook database."""
        return dict(call_tool("create_database", name=name))

    def describe(self, id_or_name: str) -> dict[str, Any]:
        """Describe tables, views, and columns of a private workbook."""
        target_id = self._resolve_id(id_or_name)
        return dict(call_tool("describe_database", database_id=target_id))

    def _resolve_id(self, id_or_name: str) -> str:
        key = id_or_name.strip()
        for item in self.list():
            if (
                item.get("id") == key
                or str(item.get("name", "")).lower() == key.lower()
            ):
                return str(item["id"])
        raise KeyError(f"Workbook database {id_or_name!r} not found.")

    def query(self, id_or_name: str, sql: str) -> QueryResult:
        """Execute SQL against a private workbook database."""
        target_id = self._resolve_id(id_or_name)
        payload = request(
            "POST",
            f"/api/workbook/databases/{target_id}/query",
            json={"sql": sql},
        )
        return _to_query_result(payload)

    def query_team(self, sql: str, team_id: str | None = None) -> QueryResult:
        """Execute SQL against the active team's shared SQLite workbook."""
        tid = team_id
        if not tid:
            me = request("GET", "/api/auth/me")
            team = me.get("team") or {}
            tid = team.get("id")
        if not tid:
            raise RuntimeError("No active team bound to this notebook session.")
        payload = request(
            "POST",
            f"/api/workbook/teams/{tid}/query",
            json={"sql": sql},
        )
        return _to_query_result(payload)

    def describe_team(self) -> dict[str, Any]:
        """Describe tables and columns in the active team's shared SQLite workbook."""
        return dict(call_tool("describe_team_workbook") or {})

    def list_scripts(self, id_or_name: str) -> builtins.list[dict[str, Any]]:
        """List saved SQL scripts in a private workbook."""
        target_id = self._resolve_id(id_or_name)
        res = call_tool("list_database_scripts", database_id=target_id)
        return list((res or {}).get("scripts", []))

    def save_script(
        self, id_or_name: str, name: str, content: str
    ) -> dict[str, Any]:
        """Save a SQL script in a private workbook."""
        target_id = self._resolve_id(id_or_name)
        return dict(
            call_tool(
                "save_database_script",
                database_id=target_id,
                name=name,
                content=content,
            )
            or {}
        )

    def list_team_scripts(self) -> builtins.list[dict[str, Any]]:
        """List saved SQL scripts in the active team workbook."""
        res = call_tool("list_team_scripts")
        return list((res or {}).get("scripts", []))

    def save_team_script(self, name: str, content: str) -> dict[str, Any]:
        """Save a SQL script in the active team workbook."""
        return dict(call_tool("save_team_script", name=name, content=content) or {})


workbooks = WorkbooksNamespace()
