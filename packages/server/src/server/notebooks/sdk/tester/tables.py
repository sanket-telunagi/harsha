"""Notion-style Tables DB namespace with full RBAC & per-user sharing."""

from __future__ import annotations

import builtins
import importlib
from typing import Any

from ._client import request
from ._types import (
    CaptureResult,
    ExportResult,
    QueryResult,
    TableColumn,
    TableInfo,
    TableRow,
    TableShare,
)


def _records_from_input(data: Any) -> builtins.list[dict[str, Any]]:
    """Normalize DataFrame (Polars/Pandas), QueryResult, or iterable of dicts to list[dict]."""
    if isinstance(data, QueryResult):
        return data.to_dicts()
    if isinstance(data, dict):
        return [data]
    if hasattr(data, "to_dicts") and callable(data.to_dicts):
        recs = data.to_dicts()
        if isinstance(recs, list):
            return [dict(r) for r in recs]
    if hasattr(data, "to_dict") and callable(data.to_dict):
        try:
            recs = data.to_dict(orient="records")
            if isinstance(recs, list):
                return [dict(r) for r in recs]
        except TypeError:
            pass
    if isinstance(data, (list, tuple)):
        return [dict(r) for r in data]
    raise TypeError(
        "Expected list[dict], dict, QueryResult, Polars DataFrame, or Pandas DataFrame."
    )


def _to_column(raw: dict[str, Any]) -> TableColumn:
    return TableColumn(
        id=str(raw["id"]),
        name=str(raw["name"]),
        type=str(raw.get("type", "text")),
        width=raw.get("width"),
        options=list(raw.get("options") or []),
        config=dict(raw.get("config") or {}),
    )


def _to_row(raw: dict[str, Any]) -> TableRow:
    return TableRow(
        id=str(raw["id"]),
        cells=dict(raw.get("cells") or {}),
        source=dict(raw.get("source") or {}),
        notes=str(raw.get("notes") or ""),
        created_at=str(raw.get("created_at") or ""),
        updated_at=str(raw.get("updated_at") or ""),
    )


def _to_share(raw: dict[str, Any]) -> TableShare:
    return TableShare(
        id=str(raw["id"]),
        table_id=str(raw["table_id"]),
        user_id=str(raw["user_id"]),
        email=str(raw["email"]),
        full_name=str(raw.get("full_name") or ""),
        permission=str(raw["permission"]),
        granted_by=str(raw["granted_by"]),
        created_at=int(raw.get("created_at") or 0),
        updated_at=int(raw.get("updated_at") or 0),
    )


def _to_table_info(raw: dict[str, Any]) -> TableInfo:
    cols = [_to_column(c) for c in (raw.get("columns") or [])]
    return TableInfo(
        id=str(raw["id"]),
        name=str(raw["name"]),
        description=str(raw.get("description") or ""),
        owner_user_id=str(raw.get("owner_user_id") or ""),
        team_id=raw.get("team_id"),
        visibility=str(raw.get("visibility") or "private"),
        team_access=str(raw.get("team_access") or "none"),
        primary_key_column=raw.get("primary_key_column"),
        schema_mode=str(raw.get("schema_mode") or "auto_evolve"),
        columns=cols,
        row_count=int(raw.get("row_count", len(raw.get("rows") or []))),
        effective_permission=str(raw.get("effective_permission") or "read"),
        can_read=bool(raw.get("can_read", True)),
        can_write=bool(raw.get("can_write", False)),
        can_manage=bool(raw.get("can_manage", False)),
        is_owner=bool(raw.get("is_owner", False)),
        share_count=int(raw.get("share_count", 0)),
        created_at=int(raw.get("created_at") or 0),
        updated_at=int(raw.get("updated_at") or 0),
        raw=raw,
    )


class TableClient:
    """High-level RBAC-enforced client for a single Harsha Notion Table."""

    def __init__(self, info: TableInfo) -> None:
        self.info = info
        self.id = info.id
        self.name = info.name
        self.visibility = info.visibility
        self.team_access = info.team_access
        self.effective_permission = info.effective_permission
        self.can_read = info.can_read
        self.can_write = info.can_write
        self.can_manage = info.can_manage

    def refresh(self, *, include_rows: bool = False) -> TableClient:
        """Reload table metadata and effective RBAC permissions from Harsha."""
        raw = request(
            "GET",
            f"/api/tables/{self.id}",
            params={"include_rows": str(include_rows).lower()},
        )
        self.info = _to_table_info(raw)
        self.name = self.info.name
        self.visibility = self.info.visibility
        self.team_access = self.info.team_access
        self.effective_permission = self.info.effective_permission
        self.can_read = self.info.can_read
        self.can_write = self.info.can_write
        self.can_manage = self.info.can_manage
        return self

    def rows(
        self,
        *,
        limit: int = 50,
        offset: int = 0,
        search: str = "",
        sort_col: str | None = None,
        sort_dir: str = "desc",
    ) -> dict[str, Any]:
        """Fetch a paginated, optionally searched/sorted page of rows."""
        params: dict[str, Any] = {
            "limit": limit,
            "offset": offset,
            "search": search,
            "sort_dir": sort_dir,
        }
        if sort_col:
            params["sort_col"] = sort_col
        data = request("GET", f"/api/tables/{self.id}/rows", params=params)
        return {
            "table_id": data["table_id"],
            "total_rows": data["total_rows"],
            "limit": data["limit"],
            "offset": data["offset"],
            "rows": [_to_row(r) for r in (data.get("rows") or [])],
        }

    def all_rows(self) -> builtins.list[TableRow]:
        """Fetch all rows of this table as typed `TableRow` objects."""
        raw = request("GET", f"/api/tables/{self.id}", params={"include_rows": "true"})
        self.info = _to_table_info(raw)
        return [_to_row(r) for r in (raw.get("rows") or [])]

    def to_dicts(self, *, include_meta: bool = False) -> builtins.list[dict[str, Any]]:
        """Return all rows keyed by human-readable column names."""
        raw = request("GET", f"/api/tables/{self.id}", params={"include_rows": "true"})
        self.info = _to_table_info(raw)
        cols = self.info.columns
        out: builtins.list[dict[str, Any]] = []
        for r in raw.get("rows") or []:
            cells = r.get("cells") or {}
            rec: dict[str, Any] = {col.name: cells.get(col.id) for col in cols}
            if include_meta:
                rec["_id"] = r.get("id")
                rec["_notes"] = r.get("notes", "")
                rec["_created_at"] = r.get("created_at")
                rec["_updated_at"] = r.get("updated_at")
            out.append(rec)
        return out

    def to_polars(self) -> Any:
        pl = importlib.import_module("polars")
        return pl.DataFrame(self.to_dicts())

    def to_pandas(self) -> Any:
        pd = importlib.import_module("pandas")
        return pd.DataFrame(self.to_dicts())

    def to_df(self) -> Any:
        """Return a Polars DataFrame if installed, else Pandas, else list[dict]."""
        try:
            return self.to_polars()
        except ImportError:
            pass
        try:
            return self.to_pandas()
        except ImportError:
            return self.to_dicts()

    def add_row(
        self,
        cells: dict[str, Any],
        *,
        source: dict[str, Any] | None = None,
        notes: str = "",
        row_id: str | None = None,
    ) -> TableRow:
        """Insert a single row into this table (accepts column IDs or column names)."""
        col_lookup = {c.name.lower(): c.id for c in self.info.columns}
        col_ids = {c.id for c in self.info.columns}
        mapped: dict[str, Any] = {}
        for k, v in cells.items():
            if k in col_ids:
                mapped[k] = v
            else:
                mapped[col_lookup.get(k.lower(), k)] = v
        payload: dict[str, Any] = {
            "cells": mapped,
            "source": source or {"kind": "notebook_sdk"},
            "notes": notes,
        }
        if row_id:
            payload["id"] = row_id
        raw = request("POST", f"/api/tables/{self.id}/rows", json=payload)
        return _to_row(raw)

    def update_row(
        self,
        row_id: str,
        cells: dict[str, Any],
        *,
        notes: str | None = None,
    ) -> TableRow:
        """Patch cell values and/or notes on an existing row."""
        payload: dict[str, Any] = {"cells": cells}
        if notes is not None:
            payload["notes"] = notes
        raw = request("PATCH", f"/api/tables/{self.id}/rows/{row_id}", json=payload)
        return _to_row(raw)

    def delete_rows(self, row_ids: builtins.list[str]) -> int:
        """Delete one or more rows by ID. Returns number of deleted rows."""
        res = request(
            "POST",
            f"/api/tables/{self.id}/rows/delete",
            json={"row_ids": list(row_ids)},
        )
        return int(res.get("deleted", 0))

    def capture(
        self,
        records: Any,
        *,
        upsert_by: str | None = None,
        auto_add_columns: bool = True,
        source: dict[str, Any] | None = None,
        notes: str = "",
    ) -> CaptureResult:
        """Append or upsert records (list[dict], DataFrame, or QueryResult) with schema evolution."""
        return tables.capture(
            self.id,
            records,
            upsert_by=upsert_by,
            create_if_missing=False,
            auto_add_columns=auto_add_columns,
            source=source,
            notes=notes,
        )

    def from_query(
        self,
        connection: Any,
        statement: str,
        *,
        upsert_by: str | None = None,
        max_rows: int = 5000,
        auto_add_columns: bool = True,
        notes: str = "",
    ) -> CaptureResult:
        """Run SQL on a `ConnectionClient` (or connection name/ID) and capture rows into this table."""
        from .connections import ConnectionClient, connections

        client = (
            connection
            if isinstance(connection, ConnectionClient)
            else connections.get(str(connection))
        )
        res = client.query(statement, max_rows=max_rows)
        return self.capture(
            res,
            upsert_by=upsert_by,
            auto_add_columns=auto_add_columns,
            source={
                "kind": "connection_query",
                "connectionId": client.id,
                "connectionName": client.name,
            },
            notes=notes,
        )

    def export(
        self,
        fmt: str = "csv",
        *,
        column_ids: builtins.list[str] | None = None,
        row_ids: builtins.list[str] | None = None,
        include_source: bool = False,
        sql_table_name: str | None = None,
    ) -> ExportResult:
        """Export rows as csv, json, ndjson, sql, or markdown."""
        return tables.export(
            self.id,
            fmt=fmt,
            column_ids=column_ids,
            row_ids=row_ids,
            include_source=include_source,
            sql_table_name=sql_table_name,
        )

    def update_meta(
        self,
        *,
        name: str | None = None,
        description: str | None = None,
        primary_key_column: str | None = None,
        schema_mode: str | None = None,
        columns: builtins.list[dict[str, Any]] | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> TableClient:
        """Update table metadata or column definitions."""
        payload: dict[str, Any] = {}
        if name is not None:
            payload["name"] = name
        if description is not None:
            payload["description"] = description
        if primary_key_column is not None:
            payload["primary_key_column"] = primary_key_column
        if schema_mode is not None:
            payload["schema_mode"] = schema_mode
        if columns is not None:
            payload["columns"] = columns
        if metadata is not None:
            payload["metadata"] = metadata
        raw = request("PATCH", f"/api/tables/{self.id}/meta", json=payload)
        self.info = _to_table_info(raw)
        self.name = self.info.name
        return self

    def set_sharing(self, visibility: str, team_access: str = "none") -> TableClient:
        """Update visibility ('private' | 'team' | 'public') and team_access ('none' | 'read' | 'write')."""
        raw = request(
            "PUT",
            f"/api/tables/{self.id}/sharing",
            json={"visibility": visibility, "team_access": team_access},
        )
        self.info = _to_table_info(raw)
        self.visibility = self.info.visibility
        self.team_access = self.info.team_access
        return self

    def list_shares(self) -> builtins.list[TableShare]:
        """List per-user direct RBAC shares on this table (requires owner or admin)."""
        data = request("GET", f"/api/tables/{self.id}/shares")
        return [_to_share(item) for item in (data or [])]

    def grant_share(
        self, user_id_or_email: str, permission: str = "read"
    ) -> builtins.list[TableShare]:
        """Grant or update a user's direct permission ('read' | 'write' | 'admin')."""
        data = request(
            "POST",
            f"/api/tables/{self.id}/shares",
            json={"user_id_or_email": user_id_or_email, "permission": permission},
        )
        return [_to_share(item) for item in (data or [])]

    def revoke_share(self, user_id: str) -> builtins.list[TableShare]:
        """Revoke a user's direct share on this table."""
        data = request("DELETE", f"/api/tables/{self.id}/shares/{user_id}")
        return [_to_share(item) for item in (data or [])]

    def to_dataset(
        self,
        name: str | None = None,
        *,
        description: str = "",
        status: str = "completed",
        dataset_id: str | None = None,
    ) -> dict[str, Any]:
        """Snapshot this Notion Table into a Harsha Dataset."""
        from .datasets import datasets

        return datasets.upsert(
            name=name or f"{self.name} Snapshot",
            records=self.to_dicts(),
            description=description or f"Exported from table '{self.name}' ({self.id})",
            source_kind="synthetic-seed",
            status=status,
            dataset_id=dataset_id,
        )

    def delete(self) -> None:
        """Permanently delete this table (requires owner or admin)."""
        tables.delete(self.id)

    def __repr__(self) -> str:
        return (
            f"TableClient(id={self.id!r}, name={self.name!r}, "
            f"visibility={self.visibility!r}, perm={self.effective_permission!r}, "
            f"rows={self.info.row_count})"
        )


class TablesNamespace:
    """Notion-style Tables DB with schema evolution, DataFrame adapters, and full RBAC."""

    def list(self, *, include_rows: bool = False) -> builtins.list[TableInfo]:
        data = request(
            "GET",
            "/api/tables",
            params={"include_rows": str(include_rows).lower()},
        )
        return [_to_table_info(item) for item in (data or [])]

    def get(self, table_ref: str, *, include_rows: bool = False) -> TableClient:
        raw = request(
            "GET",
            f"/api/tables/{table_ref}",
            params={"include_rows": str(include_rows).lower()},
        )
        return _to_table_info(raw).client()

    def create(
        self,
        name: str,
        *,
        columns: builtins.list[dict[str, Any]] | None = None,
        description: str = "",
        visibility: str = "private",
        team_access: str = "none",
        primary_key_column: str | None = None,
        schema_mode: str = "auto_evolve",
        metadata: dict[str, Any] | None = None,
    ) -> TableClient:
        """Create a new Notion Table with optional columns and RBAC visibility."""
        payload: dict[str, Any] = {
            "name": name,
            "description": description,
            "visibility": visibility,
            "team_access": team_access,
            "primary_key_column": primary_key_column,
            "schema_mode": schema_mode,
            "columns": columns or [],
            "rows": [],
            "metadata": metadata or {},
        }
        raw = request("POST", "/api/tables", json=payload)
        return _to_table_info(raw).client()

    def get_or_create(
        self,
        name: str,
        *,
        columns: builtins.list[dict[str, Any]] | None = None,
        description: str = "",
        visibility: str = "private",
        team_access: str = "none",
        primary_key_column: str | None = None,
        schema_mode: str = "auto_evolve",
    ) -> TableClient:
        """Return an existing accessible table by name/ID, or create it if missing."""
        from ._client import TesterAPIError

        try:
            return self.get(name, include_rows=False)
        except TesterAPIError as exc:
            if exc.status_code != 404:
                raise
        return self.create(
            name,
            columns=columns,
            description=description,
            visibility=visibility,
            team_access=team_access,
            primary_key_column=primary_key_column,
            schema_mode=schema_mode,
        )

    def capture(
        self,
        table: str,
        records: Any,
        *,
        upsert_by: str | None = None,
        create_if_missing: bool = True,
        auto_add_columns: bool = True,
        source: dict[str, Any] | None = None,
        notes: str = "",
    ) -> CaptureResult:
        """Atomically append or upsert records (list[dict], DataFrame, or QueryResult) into a table."""
        normalized = _records_from_input(records)
        res = request(
            "POST",
            "/api/tables/capture",
            json={
                "table": table,
                "records": normalized,
                "upsert_by": upsert_by,
                "create_if_missing": create_if_missing,
                "auto_add_columns": auto_add_columns,
                "source": source or {"kind": "notebook_sdk"},
                "notes": notes,
            },
        )
        return CaptureResult(
            table_id=str(res["table_id"]),
            table_name=str(res["table_name"]),
            inserted=int(res["inserted"]),
            updated=int(res["updated"]),
            total_rows=int(res["total_rows"]),
            added_columns=list(res.get("added_columns") or []),
            row_ids=list(res.get("row_ids") or []),
        )

    def export(
        self,
        table_ref: str,
        fmt: str = "csv",
        *,
        column_ids: builtins.list[str] | None = None,
        row_ids: builtins.list[str] | None = None,
        include_source: bool = False,
        sql_table_name: str | None = None,
    ) -> ExportResult:
        res = request(
            "POST",
            f"/api/tables/{table_ref}/export",
            json={
                "format": fmt,
                "column_ids": column_ids,
                "row_ids": row_ids,
                "include_source": include_source,
                "sql_table_name": sql_table_name,
            },
        )
        return ExportResult(
            filename=str(res["filename"]),
            mime_type=str(res["mime_type"]),
            content=str(res["content"]),
            row_count=int(res["row_count"]),
        )

    def delete(self, table_ref: str) -> None:
        info = self.get(table_ref, include_rows=False)
        request("DELETE", f"/api/tables/{info.id}")

    def shareable_users(self, query: str = "") -> builtins.list[dict[str, Any]]:
        data = request("GET", "/api/tables/share-users", params={"q": query})
        return list(data or [])


tables = TablesNamespace()
