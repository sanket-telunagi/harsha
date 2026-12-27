"""Database connections namespace for the Tester Notebook SDK."""

from __future__ import annotations

import builtins
from typing import Any

from ._client import call_tool, request
from ._types import CaptureResult, ConnectionInfo, QueryResult


class ConnectionClient:
    """Safe RPC client for one Harsha database connection (direct or SSH-tunneled)."""

    def __init__(self, info: ConnectionInfo) -> None:
        self.info = info
        self.id = info.id
        self.name = info.name
        self.engine = info.engine
        self.visibility = info.visibility
        self.team_access = info.team_access
        self.is_owner = info.is_owner
        self.readonly = info.readonly
        self.database = info.database

    def schema(
        self, *, service: str = "query", refresh: bool = False
    ) -> dict[str, Any]:
        """Inspect tables, views, collections, and columns for this connection."""
        return dict(
            request(
                "GET",
                f"/api/workbook/connections/{self.id}/schema",
                params={"service": service, "refresh": str(refresh).lower()},
            )
        )

    def test(self) -> dict[str, Any]:
        """Test connectivity to this database connection."""
        return dict(call_tool("test_connection", connection_id=self.id))

    def list_scripts(self) -> builtins.list[dict[str, Any]]:
        """List saved SQL/N1QL scripts for this connection."""
        res = call_tool("list_connection_scripts", connection_id=self.id)
        return list((res or {}).get("scripts", []))

    def save_script(
        self,
        name: str,
        content: str,
        *,
        script_id: str | None = None,
    ) -> dict[str, Any]:
        """Save or update a SQL/N1QL script on this connection."""
        args: dict[str, Any] = {
            "connection_id": self.id,
            "name": name,
            "content": content,
        }
        if script_id is not None:
            args["script_id"] = script_id
        return dict(call_tool("save_connection_script", **args) or {})

    def cancel(self) -> dict[str, Any]:
        """Cancel an in-flight query on this connection."""
        return dict(
            request("POST", f"/api/workbook/connections/{self.id}/cancel") or {}
        )

    def delete(self) -> None:
        """Delete this connection (owner/admin only)."""
        request("DELETE", f"/api/workbook/connections/{self.id}")

    def query(
        self,
        statement: str,
        *,
        max_rows: int = 5000,
        service: str = "query",
        timeout: float = 60.0,
    ) -> QueryResult:
        """Execute a SQL/N1QL statement and return a typed `QueryResult`."""
        payload = request(
            "POST",
            f"/api/workbook/connections/{self.id}/query",
            json={
                "statement": statement,
                "maxRows": max_rows,
                "service": service,
            },
            timeout=timeout,
        )
        return QueryResult(
            kind=str(payload.get("kind", "rows")),
            columns=list(payload.get("columns") or []),
            rows=list(payload.get("rows") or []),
            rows_affected=payload.get("rowsAffected"),
            truncated=bool(payload.get("truncated", False)),
            duration_ms=int(payload.get("durationMs", 0)),
            warning=payload.get("warning"),
        )

    def sql(
        self,
        statement: str,
        *,
        max_rows: int = 5000,
        service: str = "query",
        timeout: float = 60.0,
    ) -> Any:
        """Execute a statement and return a DataFrame (Polars/Pandas) or list[dict]."""
        return self.query(
            statement, max_rows=max_rows, service=service, timeout=timeout
        ).df()

    def query_to_table(
        self,
        statement: str,
        table: str,
        *,
        upsert_by: str | None = None,
        max_rows: int = 5000,
        create_if_missing: bool = True,
        auto_add_columns: bool = True,
        notes: str = "",
    ) -> CaptureResult:
        """Execute a query and capture the resulting rows directly into a Notion Table."""
        res = self.query(statement, max_rows=max_rows)
        return res.to_table(
            table,
            upsert_by=upsert_by,
            create_if_missing=create_if_missing,
            auto_add_columns=auto_add_columns,
            source={
                "kind": "connection_query",
                "connectionId": self.id,
                "connectionName": self.name,
            },
            notes=notes,
        )

    def __repr__(self) -> str:
        mode = "read-only" if self.readonly else "read/write"
        return (
            f"ConnectionClient(name={self.name!r}, engine={self.engine!r}, "
            f"visibility={self.visibility!r}, mode={mode!r})"
        )


def _to_connection_info(raw: dict[str, Any]) -> ConnectionInfo:
    engine = str(raw.get("engine", ""))
    cfg = raw.get(engine) or {}
    cfg_readonly = bool(cfg.get("readonly", False)) if isinstance(cfg, dict) else False
    is_owner = bool(raw.get("isOwner", True))
    team_access = str(raw.get("teamAccess", "none"))
    effective_readonly = cfg_readonly or (not is_owner and team_access == "query")
    db_name = None
    if isinstance(cfg, dict):
        db_name = cfg.get("database") or cfg.get("serviceName") or cfg.get("bucket")
    return ConnectionInfo(
        id=str(raw["id"]),
        name=str(raw["name"]),
        engine=engine,
        visibility=str(raw.get("visibility", "private")),
        team_access=team_access,
        is_owner=is_owner,
        readonly=effective_readonly,
        database=str(db_name) if db_name else None,
    )


class ConnectionsNamespace:
    """List, resolve, and query shared and private database connections."""

    def list(self) -> builtins.list[ConnectionInfo]:
        data = request("GET", "/api/workbook/connections")
        return [_to_connection_info(c) for c in data.get("connections", [])]

    def list_route_targets(self) -> builtins.list[dict[str, Any]]:
        """List SSH server origins (`tunnel:<id>`) and targets (`target:<id>`) usable for DB, Kafka, K8s & SSH routing."""
        data = request("GET", "/api/workbook/connections/route-targets")
        return list((data or {}).get("targets", data or []))

    def get(self, id_or_name: str) -> ConnectionClient:
        key = id_or_name.strip()
        if not key:
            raise ValueError("Connection name or ID is required.")
        items = self.list()
        for item in items:
            if item.id == key:
                return item.client()
        lower = key.lower()
        matches = [item for item in items if item.name.lower() == lower]
        if len(matches) == 1:
            return matches[0].client()
        if len(matches) > 1:
            raise ValueError(
                f"Multiple connections match {id_or_name!r}; pass the connection ID instead."
            )
        raise KeyError(
            f"Connection {id_or_name!r} not found or not shared with your account."
        )


connections = ConnectionsNamespace()
