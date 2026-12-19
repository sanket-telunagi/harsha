"""Tester Notebook SDK for Marimo notebooks.

Provides zero-secret access to Harsha's shared and private database connections,
multi-hop SSH tunnels, and SQLite workbooks using the caller's ephemeral
scoped session token (`TESTER_TOKEN`) and local API URL (`TESTER_API_URL`).
"""

from __future__ import annotations

import builtins
import importlib
import os
import time
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlsplit

import httpx


def _marimo_cli_arg(name: str) -> str:
    """Read per-session config injected via Marimo `cli_args` for in-process kernels."""
    try:
        import marimo as mo

        val = mo.cli_args().get(name)
        if isinstance(val, str):
            return val.strip()
        if isinstance(val, list) and val and isinstance(val[0], str):
            return val[0].strip()
    except Exception:
        pass
    return ""


def _base_url() -> str:
    url = (
        _marimo_cli_arg("__tester_api_url__")
        or os.environ.get("TESTER_API_URL", "http://127.0.0.1:8787")
    ).rstrip("/")
    return url


def _headers() -> dict[str, str]:
    token = _marimo_cli_arg("__tester_token__") or os.environ.get(
        "TESTER_TOKEN", ""
    ).strip()
    headers = {"accept": "application/json"}
    if token:
        headers["authorization"] = f"Bearer {token}"
    return headers


def _is_loopback_url(url: str) -> bool:
    host = (urlsplit(url).hostname or "").lower()
    return host in ("127.0.0.1", "localhost", "::1")


def _request(
    method: str,
    path: str,
    *,
    json: Any = None,
    params: dict[str, Any] | None = None,
    timeout: float = 60.0,
) -> Any:
    base = _base_url()
    url = f"{base}{path}"
    trust_env = not _is_loopback_url(base)
    last_exc: httpx.ConnectError | None = None
    with httpx.Client(timeout=timeout, trust_env=trust_env) as client:
        for attempt in range(4):
            try:
                resp = client.request(
                    method, url, json=json, params=params, headers=_headers()
                )
                break
            except httpx.ConnectError as exc:
                last_exc = exc
                if attempt < 3:
                    time.sleep(0.3 * (attempt + 1))
        else:
            raise RuntimeError(
                f"Cannot connect to Harsha API at {url}: {last_exc}"
            ) from last_exc
    if resp.status_code >= 400:
        detail = resp.text
        try:
            payload = resp.json()
            if isinstance(payload, dict) and isinstance(payload.get("error"), dict):
                err = payload["error"]
                detail = f"{err.get('code', 'error')}: {err.get('message', detail)}"
        except Exception:
            pass
        raise RuntimeError(f"Harsha API {resp.status_code} ({path}): {detail}")
    return resp.json()


@dataclass(frozen=True)
class QueryResult:
    kind: str
    columns: list[dict[str, Any]]
    rows: list[list[Any]]
    rows_affected: int | None
    truncated: bool
    duration_ms: int
    warning: str | None = None

    @property
    def column_names(self) -> list[str]:
        return [str(col.get("name", f"col_{i}")) for i, col in enumerate(self.columns)]

    def to_dicts(self) -> list[dict[str, Any]]:
        names = self.column_names
        return [dict(zip(names, row, strict=False)) for row in self.rows]

    def polars(self) -> Any:
        pl = importlib.import_module("polars")

        return pl.DataFrame(self.to_dicts())

    def pandas(self) -> Any:
        pd = importlib.import_module("pandas")

        return pd.DataFrame(self.rows, columns=self.column_names)

    def df(self) -> Any:
        """Return a Polars DataFrame if installed, else Pandas, else list[dict]."""
        try:
            return self.polars()
        except ImportError:
            pass
        try:
            return self.pandas()
        except ImportError:
            return self.to_dicts()


@dataclass(frozen=True)
class ConnectionInfo:
    id: str
    name: str
    engine: str
    visibility: str
    team_access: str
    is_owner: bool
    readonly: bool
    database: str | None = None

    def client(self) -> ConnectionClient:
        return ConnectionClient(self)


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
        return _request(
            "GET",
            f"/api/workbook/connections/{self.id}/schema",
            params={"service": service, "refresh": str(refresh).lower()},
        )

    def query(
        self,
        statement: str,
        *,
        max_rows: int = 5000,
        service: str = "query",
        timeout: float = 60.0,
    ) -> QueryResult:
        payload = _request(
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
        """Execute a statement and return a DataFrame (or list of dicts)."""
        return self.query(
            statement, max_rows=max_rows, service=service, timeout=timeout
        ).df()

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


class _ConnectionsNamespace:
    def list(self) -> builtins.list[ConnectionInfo]:
        data = _request("GET", "/api/workbook/connections")
        return [_to_connection_info(c) for c in data.get("connections", [])]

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


class _WorkbooksNamespace:
    def list(self) -> builtins.list[dict[str, Any]]:
        data = _request("GET", "/api/workbook/databases")
        return list(data.get("databases", []))

    def query(self, id_or_name: str, sql: str) -> QueryResult:
        key = id_or_name.strip()
        items = self.list()
        target_id = None
        for item in items:
            if (
                item.get("id") == key
                or str(item.get("name", "")).lower() == key.lower()
            ):
                target_id = str(item["id"])
                break
        if target_id is None:
            raise KeyError(f"Workbook database {id_or_name!r} not found.")
        payload = _request(
            "POST",
            f"/api/workbook/databases/{target_id}/query",
            json={"sql": sql},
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

    def query_team(self, sql: str, team_id: str | None = None) -> QueryResult:
        tid = team_id
        if not tid:
            me = whoami()
            team = me.get("team") or {}
            tid = team.get("id")
        if not tid:
            raise RuntimeError("No active team bound to this notebook session.")
        payload = _request(
            "POST",
            f"/api/workbook/teams/{tid}/query",
            json={"sql": sql},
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


def whoami() -> dict[str, Any]:
    """Return the authenticated caller identity and active team for this notebook."""
    return _request("GET", "/api/auth/me")


class _ToolsNamespace:
    """Call Harsha platform tools (API proxy, tunnels, mail, etc.) with caller RBAC."""

    def list(self) -> builtins.list[dict[str, Any]]:
        data = _request("GET", "/api/notebooks/sdk/tools")
        return list(data.get("tools", []))

    def call(self, name: str, **arguments: Any) -> Any:
        return _request(
            "POST",
            f"/api/notebooks/sdk/tools/{name}",
            json={"arguments": arguments},
        )

    def __getattr__(self, name: str) -> Any:
        if name.startswith("_"):
            raise AttributeError(name)

        def _invoke(**arguments: Any) -> Any:
            return self.call(name, **arguments)

        _invoke.__name__ = name
        return _invoke


class _CustomToolsNamespace:
    """List and run Harsha Gallery custom tools with caller RBAC."""

    def list(self, *, search: str | None = None) -> builtins.list[dict[str, Any]]:
        params = {"search": search} if search else None
        data = _request("GET", "/api/custom-tools", params=params)
        return list(data) if isinstance(data, list) else []

    def get(self, tool_id: str) -> dict[str, Any]:
        return dict(_request("GET", f"/api/custom-tools/{tool_id}"))

    def run(
        self, tool_id: str, action: str = "run", **parameters: Any
    ) -> dict[str, Any]:
        return dict(
            _request(
                "POST",
                f"/api/custom-tools/{tool_id}/execute",
                json={"action": action, "parameters": parameters},
            )
        )


connections = _ConnectionsNamespace()
workbooks = _WorkbooksNamespace()
tools = _ToolsNamespace()
custom_tools = _CustomToolsNamespace()

__all__ = [
    "ConnectionClient",
    "ConnectionInfo",
    "QueryResult",
    "connections",
    "custom_tools",
    "tools",
    "whoami",
    "workbooks",
]
