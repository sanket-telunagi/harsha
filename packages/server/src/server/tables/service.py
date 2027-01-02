"""Concurrent Table persistence, dynamic record capture, and pluggable exporters."""

from __future__ import annotations

import asyncio
import csv
import io
import json
import re
import time
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

import apsw
import uuid_utils

from server.auth.actor import Actor
from server.auth.throttle import record_audit
from server.authz import resolve_visibility
from server.database.connection import borrow_read_connection
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.paths import get_db_path
from server.tables.schemas import (
    CaptureRecordsRequest,
    CaptureRecordsResponse,
    ColumnType,
    CreateRowRequest,
    DeleteRowsRequest,
    ExportTableRequest,
    ExportTableResponse,
    GrantTableShareRequest,
    TableColumnSpec,
    TableEffectivePermission,
    TableRowsPageResponse,
    TableRowSpec,
    TableShareableUserView,
    TableShareView,
    UpdateTableMetaRequest,
    UpdateTableSharingRequest,
    UpsertTableRequest,
    UserTableSpec,
)

_PERM_RANK: dict[TableEffectivePermission, int] = {
    "read": 1,
    "write": 2,
    "admin": 3,
    "owner": 4,
}


def resolve_table_permission(
    actor: Actor,
    owner_user_id: str,
    visibility: str,
    team_id: str | None,
    team_access: str,
    direct_share_permission: str | None = None,
) -> TableEffectivePermission | None:
    """Resolve effective RBAC permission for a Notion Table (owner > admin > write > read > None)."""
    if actor.platform_role == "admin" or owner_user_id == actor.user_id:
        return "owner"

    best: TableEffectivePermission | None = None

    def _consider(perm: TableEffectivePermission) -> None:
        nonlocal best
        if best is None or _PERM_RANK[perm] > _PERM_RANK[best]:
            best = perm

    if direct_share_permission in ("read", "write", "admin"):
        _consider(direct_share_permission)  # type: ignore[arg-type]

    if visibility == "team" and actor.team_id is not None and team_id == actor.team_id:
        if actor.team_role == "owner":
            _consider("admin")
        if team_access == "write":
            _consider("write")
        elif team_access == "read":
            _consider("read")

    if visibility == "public":
        _consider("read")

    return best


_ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?")
_NON_IDENT_RE = re.compile(r"[^a-zA-Z0-9]+")

ExporterFn = Callable[
    [UserTableSpec, list[TableColumnSpec], list[TableRowSpec], ExportTableRequest],
    ExportTableResponse,
]


_SAFE_JSON_KEY_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def _json_set_clause(
    column_expr: str, patch: dict[str, Any]
) -> tuple[str, list[Any]]:
    """Build a parameterized SQLite json_set() expression for safe keys, or fall back."""
    expr = column_expr
    params: list[Any] = []
    for k, v in patch.items():
        if not _SAFE_JSON_KEY_RE.match(k):
            raise TesterError(
                "table.invalid_column",
                f"Invalid field key '{k}'.",
                400,
            )
        expr = f"json_set({expr}, ?, json(?))"
        params.append(f'$."{k}"')
        params.append(json.dumps(v, ensure_ascii=False))
    return expr, params


def _utc_iso() -> str:
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


def _slug_col_id(name: str, existing_ids: set[str]) -> str:
    base = "col_" + (_NON_IDENT_RE.sub("_", name.strip().lower()).strip("_") or "field")
    candidate = base
    suffix = 2
    while candidate in existing_ids:
        candidate = f"{base}_{suffix}"
        suffix += 1
    return candidate


def _safe_sql_ident(name: str) -> str:
    cleaned = (
        _NON_IDENT_RE.sub("_", name.strip().lower()).strip("_") or "exported_table"
    )
    if cleaned[0].isdigit():
        cleaned = f"t_{cleaned}"
    return cleaned


def infer_column_type(value: Any) -> ColumnType:
    """Infer a table column type from a captured sample value."""
    if isinstance(value, bool):
        return "checkbox"
    if isinstance(value, (int, float)):
        return "number"
    if isinstance(value, list):
        if value and all(isinstance(v, str) for v in value):
            return "multiSelect"
        return "json"
    if isinstance(value, dict):
        return "json"
    if isinstance(value, str):
        stripped = value.strip()
        if stripped.startswith(("http://", "https://")):
            return "url"
        if _ISO_DATE_RE.match(stripped):
            return "date"
    return "text"


def _normalize_cell_value(value: Any, col_type: ColumnType) -> Any:
    if value is None:
        return None
    if col_type == "checkbox":
        return bool(value)
    if col_type in ("number", "rating", "progress") and not isinstance(
        value, (int, float)
    ):
        try:
            return float(value) if "." in str(value) else int(value)
        except ValueError, TypeError:
            return str(value)
    if col_type == "json" and isinstance(value, str):
        try:
            return json.loads(value)
        except json.JSONDecodeError:
            return value
    return value


def _serialize_scalar(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (dict, list)):
        return json.dumps(value, ensure_ascii=False)
    return str(value)


_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def _csv_safe_text(text: str) -> str:
    stripped = text.lstrip(" ")
    if text.startswith(_FORMULA_PREFIXES) or stripped.startswith(_FORMULA_PREFIXES):
        return f"'{text}"
    return text


def _export_csv(
    table: UserTableSpec,
    cols: list[TableColumnSpec],
    rows: list[TableRowSpec],
    req: ExportTableRequest,
) -> ExportTableResponse:
    buf = io.StringIO()
    writer = csv.writer(buf)
    headers = [_csv_safe_text(c.name) for c in cols]
    if req.include_source:
        headers.extend(["_source", "_created_at", "_updated_at"])
    writer.writerow(headers)
    for r in rows:
        line: list[Any] = [
            _csv_safe_text(_serialize_scalar(r.cells.get(c.id))) for c in cols
        ]
        if req.include_source:
            line.extend(
                [
                    _csv_safe_text(json.dumps(r.source, ensure_ascii=False)),
                    r.created_at,
                    r.updated_at,
                ]
            )
        writer.writerow(line)
    slug = _safe_sql_ident(table.name)
    return ExportTableResponse(
        filename=f"{slug}.csv",
        mime_type="text/csv;charset=utf-8",
        content=buf.getvalue(),
        row_count=len(rows),
    )


def _row_to_named_dict(
    cols: list[TableColumnSpec],
    row: TableRowSpec,
    include_source: bool,
) -> dict[str, Any]:
    obj: dict[str, Any] = {c.name: row.cells.get(c.id) for c in cols}
    if include_source:
        obj["_id"] = row.id
        obj["_source"] = row.source
        obj["_created_at"] = row.created_at
        obj["_updated_at"] = row.updated_at
    return obj


def _export_json(
    table: UserTableSpec,
    cols: list[TableColumnSpec],
    rows: list[TableRowSpec],
    req: ExportTableRequest,
) -> ExportTableResponse:
    payload = [_row_to_named_dict(cols, r, req.include_source) for r in rows]
    slug = _safe_sql_ident(table.name)
    return ExportTableResponse(
        filename=f"{slug}.json",
        mime_type="application/json;charset=utf-8",
        content=json.dumps(payload, indent=2, ensure_ascii=False),
        row_count=len(rows),
    )


def _export_ndjson(
    table: UserTableSpec,
    cols: list[TableColumnSpec],
    rows: list[TableRowSpec],
    req: ExportTableRequest,
) -> ExportTableResponse:
    lines = [
        json.dumps(_row_to_named_dict(cols, r, req.include_source), ensure_ascii=False)
        for r in rows
    ]
    slug = _safe_sql_ident(table.name)
    return ExportTableResponse(
        filename=f"{slug}.ndjson",
        mime_type="application/x-ndjson;charset=utf-8",
        content="\n".join(lines),
        row_count=len(rows),
    )


def _sql_literal(val: Any) -> str:
    if val is None:
        return "NULL"
    if isinstance(val, bool):
        return "1" if val else "0"
    if isinstance(val, (int, float)):
        return str(val)
    text = _serialize_scalar(val).replace("'", "''")
    return f"'{text}'"


def _export_sql(
    table: UserTableSpec,
    cols: list[TableColumnSpec],
    rows: list[TableRowSpec],
    req: ExportTableRequest,
) -> ExportTableResponse:
    target = _safe_sql_ident(req.sql_table_name or table.name)
    col_idents = [_safe_sql_ident(c.name) for c in cols]
    col_list = ", ".join(col_idents)
    stmts: list[str] = []
    for r in rows:
        vals = ", ".join(_sql_literal(r.cells.get(c.id)) for c in cols)
        stmts.append(f"INSERT INTO {target} ({col_list}) VALUES ({vals});")
    return ExportTableResponse(
        filename=f"{target}.sql",
        mime_type="application/sql;charset=utf-8",
        content="\n".join(stmts),
        row_count=len(rows),
    )


def _export_markdown(
    table: UserTableSpec,
    cols: list[TableColumnSpec],
    rows: list[TableRowSpec],
    req: ExportTableRequest,
) -> ExportTableResponse:
    headers = [c.name.replace("|", "\\|") for c in cols]
    if req.include_source:
        headers.append("Source")
    lines = [
        "| " + " | ".join(headers) + " |",
        "| " + " | ".join("---" for _ in headers) + " |",
    ]
    for r in rows:
        cells = [
            _serialize_scalar(r.cells.get(c.id)).replace("|", "\\|").replace("\n", " ")
            for c in cols
        ]
        if req.include_source:
            cells.append(
                str(r.source.get("request_name") or r.source.get("source") or "")
            )
        lines.append("| " + " | ".join(cells) + " |")
    slug = _safe_sql_ident(table.name)
    return ExportTableResponse(
        filename=f"{slug}.md",
        mime_type="text/markdown;charset=utf-8",
        content="\n".join(lines),
        row_count=len(rows),
    )


EXPORTERS: dict[str, ExporterFn] = {
    "csv": _export_csv,
    "json": _export_json,
    "ndjson": _export_ndjson,
    "sql": _export_sql,
    "markdown": _export_markdown,
}


def register_exporter(format_name: str, exporter: ExporterFn) -> None:
    """Register a custom export format handler for `/api/tables/{id}/export`."""
    EXPORTERS[format_name.strip().lower()] = exporter


class TableService:
    """Concurrent storage, schema evolution, upsert capture, and export for Tables."""

    def __init__(self, writer: DatabaseWriter) -> None:
        self.writer = writer
        self._locks: dict[str, asyncio.Lock] = {}

    def _lock_for(self, key: str) -> asyncio.Lock:
        lock = self._locks.get(key)
        if lock is None:
            lock = asyncio.Lock()
            self._locks[key] = lock
        return lock

    @staticmethod
    def _read_conn():
        return borrow_read_connection(get_db_path())

    @staticmethod
    def _row_to_spec(
        row: dict[str, Any],
        rows: list[TableRowSpec],
        *,
        row_count: int | None = None,
        actor: Actor | None = None,
        direct_share: str | None = None,
        share_count: int = 0,
    ) -> UserTableSpec:
        raw_cols = json.loads(row["columns_json"] or "[]")
        cols = [
            TableColumnSpec(
                id=str(c["id"]),
                name=str(c["name"]),
                type=c.get("type", "text"),
                width=c.get("width"),
                options=list(c.get("options") or []),
                config=dict(c.get("config") or {}),
            )
            for c in raw_cols
        ]
        views = json.loads(row["views_json"] or "[]")
        metadata = json.loads(row["metadata_json"] or "{}")
        vis = row.get("visibility") or "private"
        t_access = row.get("team_access") or "none"
        eff_perm: TableEffectivePermission = "owner"
        is_owner = True
        if actor is not None:
            resolved = resolve_table_permission(
                actor,
                row["owner_user_id"],
                vis,
                row.get("team_id"),
                t_access,
                direct_share,
            )
            eff_perm = resolved or "read"
            is_owner = row["owner_user_id"] == actor.user_id
        return UserTableSpec(
            id=row["id"],
            owner_user_id=row["owner_user_id"],
            team_id=row.get("team_id"),
            visibility=vis,
            team_access=t_access,
            name=row["name"],
            description=row["description"],
            primary_key_column=row["primary_key_column"],
            schema_mode=row["schema_mode"] or "auto_evolve",
            columns=cols,
            rows=rows,
            row_count=len(rows) if row_count is None else row_count,
            views=views,
            active_view_id=row["active_view_id"] or "view_default",
            metadata=metadata,
            effective_permission=eff_perm,
            can_read=eff_perm in ("read", "write", "admin", "owner"),
            can_write=eff_perm in ("write", "admin", "owner"),
            can_manage=eff_perm in ("admin", "owner"),
            is_owner=is_owner,
            share_count=int(share_count),
            created_at=int(row["created_at"]),
            updated_at=int(row["updated_at"]),
        )

    @staticmethod
    def _load_table_rows(conn: apsw.Connection, table_id: str) -> list[TableRowSpec]:
        cur = conn.execute(
            "SELECT id, cells_json, source_json, meta_json, notes, created_at, updated_at "
            "FROM user_table_rows WHERE table_id = ? ORDER BY rowid ASC",
            (table_id,),
        )
        out: list[TableRowSpec] = []
        for r_id, cells_raw, source_raw, meta_raw, notes, created_at, updated_at in cur:
            out.append(
                TableRowSpec(
                    id=str(r_id),
                    cells=json.loads(cells_raw or "{}"),
                    source=json.loads(source_raw or "{}"),
                    meta=json.loads(meta_raw or "{}"),
                    notes=str(notes or ""),
                    created_at=str(created_at),
                    updated_at=str(updated_at),
                )
            )
        return out

    _TABLE_COLS: tuple[str, ...] = (
        "id",
        "owner_user_id",
        "team_id",
        "visibility",
        "team_access",
        "name",
        "description",
        "primary_key_column",
        "schema_mode",
        "columns_json",
        "views_json",
        "active_view_id",
        "metadata_json",
        "created_at",
        "updated_at",
    )
    _TABLE_SELECT = f"SELECT {', '.join(_TABLE_COLS)} FROM user_tables"

    @staticmethod
    def _direct_share_for_user(
        conn: apsw.Connection, table_id: str, user_id: str
    ) -> str | None:
        row = conn.execute(
            "SELECT permission FROM user_table_shares WHERE table_id = ? AND user_id = ?",
            (table_id, user_id),
        ).fetchone()
        return str(row[0]) if row else None

    @staticmethod
    def _share_counts(conn: apsw.Connection, table_ids: list[str]) -> dict[str, int]:
        if not table_ids:
            return {}
        placeholders = ",".join("?" for _ in table_ids)
        cur = conn.execute(
            f"SELECT table_id, COUNT(*) FROM user_table_shares "
            f"WHERE table_id IN ({placeholders}) GROUP BY table_id",
            table_ids,
        )
        return {str(tid): int(cnt) for tid, cnt in cur}

    def list_tables(
        self, actor: Actor, *, include_rows: bool = True
    ) -> list[UserTableSpec]:
        with self._read_conn() as conn:
            if actor.platform_role == "admin":
                cur = conn.execute(f"{self._TABLE_SELECT} ORDER BY updated_at DESC")
            elif actor.team_id:
                cur = conn.execute(
                    f"SELECT {', '.join(f't.{c}' for c in self._TABLE_COLS)} "
                    "FROM user_tables t "
                    "LEFT JOIN user_table_shares s ON s.table_id = t.id AND s.user_id = ? "
                    "WHERE t.owner_user_id = ? "
                    "OR s.user_id = ? "
                    "OR (t.visibility = 'team' AND t.team_id = ? AND t.team_access IN ('read', 'write')) "
                    "OR t.visibility = 'public' ORDER BY t.updated_at DESC",
                    (actor.user_id, actor.user_id, actor.user_id, actor.team_id),
                )
            else:
                cur = conn.execute(
                    f"SELECT {', '.join(f't.{c}' for c in self._TABLE_COLS)} "
                    "FROM user_tables t "
                    "LEFT JOIN user_table_shares s ON s.table_id = t.id AND s.user_id = ? "
                    "WHERE t.owner_user_id = ? OR s.user_id = ? OR t.visibility = 'public' "
                    "ORDER BY t.updated_at DESC",
                    (actor.user_id, actor.user_id, actor.user_id),
                )
            rows = [dict(zip(self._TABLE_COLS, r, strict=True)) for r in cur]
            if not rows:
                return []

            table_ids = [r["id"] for r in rows]
            placeholders = ",".join("?" for _ in table_ids)
            direct_cur = conn.execute(
                f"SELECT table_id, permission FROM user_table_shares "
                f"WHERE user_id = ? AND table_id IN ({placeholders})",
                [actor.user_id, *table_ids],
            )
            direct_shares = {str(tid): str(perm) for tid, perm in direct_cur}
            share_counts = self._share_counts(conn, table_ids)

            if not include_rows:
                counts_cur = conn.execute(
                    f"SELECT table_id, COUNT(*) FROM user_table_rows "
                    f"WHERE table_id IN ({placeholders}) GROUP BY table_id",
                    table_ids,
                )
                counts = {str(tid): int(cnt) for tid, cnt in counts_cur}
                return [
                    self._row_to_spec(
                        r,
                        [],
                        row_count=counts.get(r["id"], 0),
                        actor=actor,
                        direct_share=direct_shares.get(r["id"]),
                        share_count=share_counts.get(r["id"], 0),
                    )
                    for r in rows
                ]

            rows_by_table: dict[str, list[TableRowSpec]] = {
                tid: [] for tid in table_ids
            }
            rows_cur = conn.execute(
                f"SELECT table_id, id, cells_json, source_json, notes, created_at, updated_at "
                f"FROM user_table_rows WHERE table_id IN ({placeholders}) ORDER BY rowid ASC",
                table_ids,
            )
            for (
                tid,
                r_id,
                cells_raw,
                source_raw,
                notes,
                created_at,
                updated_at,
            ) in rows_cur:
                rows_by_table[str(tid)].append(
                    TableRowSpec(
                        id=str(r_id),
                        cells=json.loads(cells_raw or "{}"),
                        source=json.loads(source_raw or "{}"),
                        notes=str(notes or ""),
                        created_at=str(created_at),
                        updated_at=str(updated_at),
                    )
                )
            return [
                self._row_to_spec(
                    r,
                    rows_by_table[r["id"]],
                    actor=actor,
                    direct_share=direct_shares.get(r["id"]),
                    share_count=share_counts.get(r["id"], 0),
                )
                for r in rows
            ]

    def get_table(
        self, actor: Actor, table_ref: str, *, include_rows: bool = True
    ) -> UserTableSpec:
        with self._read_conn() as conn:
            cur = conn.execute(
                f"{self._TABLE_SELECT} WHERE id = ? OR LOWER(name) = LOWER(?)",
                (table_ref, table_ref),
            )
            candidates = [dict(zip(self._TABLE_COLS, r, strict=True)) for r in cur]
            accessible: list[tuple[dict[str, Any], str | None]] = []
            for r in candidates:
                direct = self._direct_share_for_user(conn, r["id"], actor.user_id)
                perm = resolve_table_permission(
                    actor,
                    r["owner_user_id"],
                    r.get("visibility") or "private",
                    r.get("team_id"),
                    r.get("team_access") or "none",
                    direct,
                )
                if perm is not None:
                    accessible.append((r, direct))
            if not accessible:
                raise TesterError(
                    "table.not_found", f"Table '{table_ref}' not found.", 404
                )
            # Prefer user's own table if multiple names match (e.g. own vs public/team)
            row, direct_share = next(
                (
                    pair
                    for pair in accessible
                    if pair[0]["owner_user_id"] == actor.user_id
                ),
                accessible[0],
            )
            share_count = self._share_counts(conn, [row["id"]]).get(row["id"], 0)
            if not include_rows:
                cnt_row = conn.execute(
                    "SELECT COUNT(*) FROM user_table_rows WHERE table_id = ?",
                    (row["id"],),
                ).fetchone()
                total = int(cnt_row[0]) if cnt_row else 0
                return self._row_to_spec(
                    row,
                    [],
                    row_count=total,
                    actor=actor,
                    direct_share=direct_share,
                    share_count=share_count,
                )
            return self._row_to_spec(
                row,
                self._load_table_rows(conn, row["id"]),
                actor=actor,
                direct_share=direct_share,
                share_count=share_count,
            )

    def get_table_rows(
        self,
        actor: Actor,
        table_ref: str,
        *,
        limit: int = 50,
        offset: int = 0,
        search: str = "",
        sort_col: str | None = None,
        sort_dir: str = "desc",
    ) -> TableRowsPageResponse:
        table = self.get_table(actor, table_ref, include_rows=False)
        eff_limit = max(1, min(int(limit), 500))
        eff_offset = max(0, int(offset))
        q = search.strip().lower()
        col_by_id = {c.id: c for c in table.columns}
        sort_column = col_by_id.get(sort_col) if sort_col else None

        with self._read_conn() as conn:
            # Fast SQL-only path: no search and default created_at DESC sort
            if not q and not sort_column:
                cnt_row = conn.execute(
                    "SELECT COUNT(*) FROM user_table_rows WHERE table_id = ?",
                    (table.id,),
                ).fetchone()
                total = int(cnt_row[0]) if cnt_row else 0
                cur = conn.execute(
                    "SELECT id, cells_json, source_json, meta_json, notes, created_at, updated_at "
                    "FROM user_table_rows WHERE table_id = ? "
                    "ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?",
                    (table.id, eff_limit, eff_offset),
                )
                page_rows = [
                    TableRowSpec(
                        id=str(r_id),
                        cells=json.loads(cells_raw or "{}"),
                        source=json.loads(source_raw or "{}"),
                        meta=json.loads(meta_raw or "{}"),
                        notes=str(notes or ""),
                        created_at=str(created_at),
                        updated_at=str(updated_at),
                    )
                    for r_id, cells_raw, source_raw, meta_raw, notes, created_at, updated_at in cur
                ]
                return TableRowsPageResponse(
                    table_id=table.id,
                    total_rows=total,
                    limit=eff_limit,
                    offset=eff_offset,
                    rows=page_rows,
                )

            # Search-only fast SQL prefilter + pagination
            if q and not sort_column:
                like_pattern = f"%{q}%"
                cnt_row = conn.execute(
                    "SELECT COUNT(*) FROM user_table_rows "
                    "WHERE table_id = ? AND (LOWER(cells_json) LIKE ? OR LOWER(notes) LIKE ?)",
                    (table.id, like_pattern, like_pattern),
                ).fetchone()
                total = int(cnt_row[0]) if cnt_row else 0
                cur = conn.execute(
                    "SELECT id, cells_json, source_json, meta_json, notes, created_at, updated_at "
                    "FROM user_table_rows "
                    "WHERE table_id = ? AND (LOWER(cells_json) LIKE ? OR LOWER(notes) LIKE ?) "
                    "ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?",
                    (table.id, like_pattern, like_pattern, eff_limit, eff_offset),
                )
                page_rows = [
                    TableRowSpec(
                        id=str(r_id),
                        cells=json.loads(cells_raw or "{}"),
                        source=json.loads(source_raw or "{}"),
                        meta=json.loads(meta_raw or "{}"),
                        notes=str(notes or ""),
                        created_at=str(created_at),
                        updated_at=str(updated_at),
                    )
                    for r_id, cells_raw, source_raw, meta_raw, notes, created_at, updated_at in cur
                ]
                return TableRowsPageResponse(
                    table_id=table.id,
                    total_rows=total,
                    limit=eff_limit,
                    offset=eff_offset,
                    rows=page_rows,
                )

            # Column sort (with optional search)
            if q:
                like_pattern = f"%{q}%"
                cur = conn.execute(
                    "SELECT id, cells_json, source_json, meta_json, notes, created_at, updated_at "
                    "FROM user_table_rows "
                    "WHERE table_id = ? AND (LOWER(cells_json) LIKE ? OR LOWER(notes) LIKE ?)",
                    (table.id, like_pattern, like_pattern),
                )
            else:
                cur = conn.execute(
                    "SELECT id, cells_json, source_json, meta_json, notes, created_at, updated_at "
                    "FROM user_table_rows WHERE table_id = ?",
                    (table.id,),
                )
            all_rows = [
                TableRowSpec(
                    id=str(r_id),
                    cells=json.loads(cells_raw or "{}"),
                    source=json.loads(source_raw or "{}"),
                    meta=json.loads(meta_raw or "{}"),
                    notes=str(notes or ""),
                    created_at=str(created_at),
                    updated_at=str(updated_at),
                )
                for r_id, cells_raw, source_raw, meta_raw, notes, created_at, updated_at in cur
            ]
            assert sort_column is not None
            col_id = sort_column.id
            col_type = sort_column.type
            reverse = sort_dir.lower() != "asc"

            non_empty: list[TableRowSpec] = []
            empty: list[TableRowSpec] = []
            for r in all_rows:
                val = r.cells.get(col_id)
                if val is None or val == "":
                    empty.append(r)
                else:
                    non_empty.append(r)

            def _sort_key(r: TableRowSpec) -> Any:
                val = r.cells.get(col_id)
                if col_type in ("number", "rating", "progress"):
                    try:
                        return (0, float(val))  # type: ignore[arg-type]
                    except TypeError, ValueError:
                        return (1, str(val).lower())
                if col_type == "checkbox":
                    return 1 if val else 0
                return str(val).lower()

            non_empty.sort(key=_sort_key, reverse=reverse)
            sorted_rows = non_empty + empty
            total = len(sorted_rows)
            return TableRowsPageResponse(
                table_id=table.id,
                total_rows=total,
                limit=eff_limit,
                offset=eff_offset,
                rows=sorted_rows[eff_offset : eff_offset + eff_limit],
            )

    async def upsert_table(
        self, actor: Actor, req: UpsertTableRequest
    ) -> UserTableSpec:
        name = req.name.strip()
        if not name:
            raise TesterError("table.invalid_name", "Table name cannot be empty.", 400)

        now_ms = int(time.time() * 1000)
        table_id = (req.id or f"tbl_{uuid_utils.uuid7()}").strip()
        vis, team_id, team_access = resolve_visibility(
            actor, req.visibility, req.team_access
        )

        def _write(conn: apsw.Connection) -> UserTableSpec:
            existing = conn.execute(
                "SELECT id, owner_user_id, team_id, visibility, team_access, created_at "
                "FROM user_tables WHERE id = ?",
                (table_id,),
            ).fetchone()
            if existing is not None:
                ex_owner, ex_team, ex_vis, ex_access = (
                    existing[1],
                    existing[2],
                    existing[3] or "private",
                    existing[4] or "none",
                )
                direct = self._direct_share_for_user(conn, table_id, actor.user_id)
                perm = resolve_table_permission(
                    actor, ex_owner, ex_vis, ex_team, ex_access, direct
                )
                if perm not in ("write", "admin", "owner"):
                    raise TesterError(
                        "table.forbidden",
                        "You do not have write access to this table.",
                        403,
                    )
                if (
                    (req.visibility is not None and vis != ex_vis)
                    or (req.team_access is not None and team_access != ex_access)
                ) and perm not in ("admin", "owner"):
                    raise TesterError(
                        "table.forbidden",
                        "Only the table owner or admin can change visibility settings.",
                        403,
                    )
                eff_vis = vis if req.visibility is not None else ex_vis
                eff_team = team_id if req.visibility is not None else ex_team
                eff_access = (
                    team_access
                    if (req.visibility is not None or req.team_access is not None)
                    else ex_access
                )
                eff_owner = ex_owner
                created_at = int(existing[5])
            else:
                eff_vis, eff_team, eff_access = vis, team_id, team_access
                eff_owner = actor.user_id
                created_at = now_ms

            cols_payload = [
                {
                    "id": c.id,
                    "name": c.name,
                    "type": c.type,
                    **({"width": c.width} if c.width is not None else {}),
                    **({"options": c.options} if c.options else {}),
                    **({"config": c.config} if c.config else {}),
                }
                for c in req.columns
            ]
            views_payload = req.views or [
                {
                    "id": req.active_view_id or "view_default",
                    "name": "All Records",
                    "filters": [],
                    "sorts": [],
                    "hiddenColumnIds": [],
                }
            ]

            conn.execute(
                """
                INSERT INTO user_tables (
                    id, owner_user_id, team_id, visibility, team_access, name, description,
                    primary_key_column, schema_mode, columns_json, views_json, active_view_id,
                    metadata_json, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    team_id = excluded.team_id,
                    visibility = excluded.visibility,
                    team_access = excluded.team_access,
                    name = excluded.name,
                    description = excluded.description,
                    primary_key_column = excluded.primary_key_column,
                    schema_mode = excluded.schema_mode,
                    columns_json = excluded.columns_json,
                    views_json = excluded.views_json,
                    active_view_id = excluded.active_view_id,
                    metadata_json = excluded.metadata_json,
                    updated_at = excluded.updated_at
                """,
                (
                    table_id,
                    eff_owner,
                    eff_team,
                    eff_vis,
                    eff_access,
                    name,
                    req.description,
                    req.primary_key_column,
                    req.schema_mode,
                    json.dumps(cols_payload, ensure_ascii=False),
                    json.dumps(views_payload, ensure_ascii=False),
                    req.active_view_id or "view_default",
                    json.dumps(req.metadata, ensure_ascii=False),
                    created_at,
                    now_ms,
                ),
            )

            # Diffed upsert: keep untouched rows in place instead of wiping the whole table.
            pk_col = req.primary_key_column
            existing_rows: dict[str, tuple[str | None, str, str, str, str]] = {}
            for e_id, e_key, e_cells, e_source, e_meta, e_notes in conn.execute(
                "SELECT id, row_key, cells_json, source_json, meta_json, notes "
                "FROM user_table_rows WHERE table_id = ?",
                (table_id,),
            ).fetchall():
                existing_rows[str(e_id)] = (
                    e_key,
                    str(e_cells or "{}"),
                    str(e_source or "{}"),
                    str(e_meta or "{}"),
                    str(e_notes or ""),
                )

            incoming_ids = {r.id for r in req.rows}
            removed_ids = [rid for rid in existing_rows if rid not in incoming_ids]
            if removed_ids:
                ph = ",".join("?" for _ in removed_ids)
                conn.execute(
                    f"DELETE FROM user_table_rows WHERE table_id = ? AND id IN ({ph})",
                    [table_id, *removed_ids],
                )

            to_insert: list[tuple[Any, ...]] = []
            to_update: list[tuple[Any, ...]] = []
            for r in req.rows:
                row_key = (
                    str(r.cells[pk_col])
                    if (
                        pk_col
                        and pk_col in r.cells
                        and r.cells[pk_col] not in (None, "")
                    )
                    else None
                )
                cells_str = json.dumps(r.cells, ensure_ascii=False)
                source_str = json.dumps(r.source, ensure_ascii=False)
                meta_str = json.dumps(r.meta, ensure_ascii=False)
                prev = existing_rows.get(r.id)
                if prev is None:
                    to_insert.append(
                        (
                            r.id,
                            table_id,
                            row_key,
                            cells_str,
                            source_str,
                            meta_str,
                            r.notes,
                            r.created_at,
                            r.updated_at,
                        )
                    )
                elif prev != (row_key, cells_str, source_str, meta_str, r.notes):
                    to_update.append(
                        (
                            row_key,
                            cells_str,
                            source_str,
                            meta_str,
                            r.notes,
                            r.updated_at,
                            table_id,
                            r.id,
                        )
                    )
            if to_insert:
                conn.executemany(
                    """
                    INSERT INTO user_table_rows (
                        id, table_id, row_key, cells_json, source_json, meta_json, notes, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    to_insert,
                )
            if to_update:
                conn.executemany(
                    """
                    UPDATE user_table_rows
                    SET row_key = ?, cells_json = ?, source_json = ?, meta_json = ?, notes = ?, updated_at = ?
                    WHERE table_id = ? AND id = ?
                    """,
                    to_update,
                )

            return self._row_to_spec(
                {
                    "id": table_id,
                    "owner_user_id": eff_owner,
                    "team_id": eff_team,
                    "visibility": eff_vis,
                    "team_access": eff_access,
                    "name": name,
                    "description": req.description,
                    "primary_key_column": req.primary_key_column,
                    "schema_mode": req.schema_mode,
                    "columns_json": json.dumps(cols_payload),
                    "views_json": json.dumps(views_payload),
                    "active_view_id": req.active_view_id or "view_default",
                    "metadata_json": json.dumps(req.metadata),
                    "created_at": created_at,
                    "updated_at": now_ms,
                },
                req.rows,
                actor=actor,
                direct_share=self._direct_share_for_user(conn, table_id, actor.user_id),
                share_count=self._share_counts(conn, [table_id]).get(table_id, 0),
            )

        async with self._lock_for(f"{table_id}"):
            return await self.writer.execute_write(_write)

    def _resolve_table_conn(
        self, conn: apsw.Connection, actor: Actor, table_ref: str
    ) -> tuple[UserTableSpec, str | None]:
        cur = conn.execute(
            f"{self._TABLE_SELECT} WHERE id = ? OR LOWER(name) = LOWER(?)",
            (table_ref, table_ref),
        )
        candidates = [dict(zip(self._TABLE_COLS, r, strict=True)) for r in cur]
        accessible: list[tuple[dict[str, Any], str | None]] = []
        for r in candidates:
            direct = self._direct_share_for_user(conn, r["id"], actor.user_id)
            perm = resolve_table_permission(
                actor,
                r["owner_user_id"],
                r.get("visibility") or "private",
                r.get("team_id"),
                r.get("team_access") or "none",
                direct,
            )
            if perm is not None:
                accessible.append((r, direct))
        if not accessible:
            raise TesterError(
                "table.not_found", f"Table '{table_ref}' not found.", 404
            )
        row, direct_share = next(
            (p for p in accessible if p[0]["owner_user_id"] == actor.user_id),
            accessible[0],
        )
        spec = self._row_to_spec(row, [], actor=actor, direct_share=direct_share)
        return spec, direct_share

    async def update_row(
        self,
        actor: Actor,
        table_ref: str,
        row_id: str,
        *,
        cells: dict[str, Any],
        notes: str | None = None,
        meta: dict[str, Any] | None = None,
    ) -> TableRowSpec:
        if not cells and notes is None and meta is None:
            raise TesterError(
                "table.empty_update",
                "Provide at least one cell, notes, or meta value to update.",
                400,
            )

        now = _utc_iso()

        def _write(conn: apsw.Connection) -> TableRowSpec:
            # Single-transaction ACL check + targeted json_set update (zero extra read conn).
            table, _ = self._resolve_table_conn(conn, actor, table_ref)
            if not table.can_write:
                raise TesterError(
                    "table.forbidden",
                    "You do not have write access to this table.",
                    403,
                )
            columns_by_key = {
                key: column
                for column in table.columns
                for key in (column.id, column.name.casefold())
            }
            normalized_cells: dict[str, Any] = {}
            for key, value in cells.items():
                column = columns_by_key.get(key) or columns_by_key.get(key.casefold())
                if column is None:
                    raise TesterError(
                        "table.unknown_column",
                        f"Column '{key}' does not exist in table '{table.name}'.",
                        400,
                    )
                normalized_cells[column.id] = _normalize_cell_value(value, column.type)

            set_parts: list[str] = ["updated_at = ?"]
            params: list[Any] = [now]

            if normalized_cells:
                expr, j_params = _json_set_clause(
                    "COALESCE(cells_json, '{}')", normalized_cells
                )
                set_parts.append(f"cells_json = {expr}")
                params.extend(j_params)
                if table.primary_key_column and table.primary_key_column in normalized_cells:
                    kv = normalized_cells[table.primary_key_column]
                    set_parts.append("row_key = ?")
                    params.append(str(kv) if kv not in (None, "") else None)

            if notes is not None:
                set_parts.append("notes = ?")
                params.append(notes)

            if meta is not None:
                m_expr, m_params = _json_set_clause(
                    "COALESCE(meta_json, '{}')", meta
                )
                set_parts.append(f"meta_json = {m_expr}")
                params.extend(m_params)

            params.extend([table.id, row_id])
            conn.execute(
                f"UPDATE user_table_rows SET {', '.join(set_parts)} "
                "WHERE table_id = ? AND id = ?",
                params,
            )
            if conn.changes() == 0:
                raise TesterError("table.row_not_found", "Table row not found.", 404)

            row = conn.execute(
                "SELECT cells_json, source_json, meta_json, notes, created_at, updated_at "
                "FROM user_table_rows WHERE table_id = ? AND id = ?",
                (table.id, row_id),
            ).fetchone()
            assert row is not None
            return TableRowSpec(
                id=row_id,
                cells=json.loads(row[0] or "{}"),
                source=json.loads(row[1] or "{}"),
                meta=json.loads(row[2] or "{}"),
                notes=str(row[3] or ""),
                created_at=str(row[4]),
                updated_at=str(row[5]),
            )

        return await self.writer.execute_write(_write)

    async def add_column(
        self, actor: Actor, table_ref: str, column: TableColumnSpec
    ) -> UserTableSpec:
        now_ms = int(time.time() * 1000)

        def _write(conn: apsw.Connection) -> str:
            table, _ = self._resolve_table_conn(conn, actor, table_ref)
            if not table.can_write:
                raise TesterError("table.forbidden", "You do not have write access to this table.", 403)
            col_dict = {
                "id": column.id,
                "name": column.name,
                "type": column.type,
                **({"width": column.width} if column.width is not None else {}),
                **({"options": column.options} if column.options else {}),
                **({"config": column.config} if column.config else {}),
            }
            conn.execute(
                "UPDATE user_tables SET columns_json = json_insert(columns_json, '$[#]', json(?)), "
                "version = version + 1, updated_at = ? WHERE id = ?",
                (json.dumps(col_dict, ensure_ascii=False), now_ms, table.id),
            )
            return table.id

        tid = await self.writer.execute_write(_write)
        return self.get_table(actor, tid, include_rows=False)

    async def patch_column(
        self, actor: Actor, table_ref: str, col_id: str, patch: dict[str, Any]
    ) -> TableColumnSpec:
        now_ms = int(time.time() * 1000)

        def _write(conn: apsw.Connection) -> TableColumnSpec:
            table, _ = self._resolve_table_conn(conn, actor, table_ref)
            if not table.can_write:
                raise TesterError("table.forbidden", "You do not have write access to this table.", 403)
            row = conn.execute(
                "SELECT columns_json FROM user_tables WHERE id = ?", (table.id,)
            ).fetchone()
            cols = json.loads((row[0] if row else None) or "[]")
            target = next((c for c in cols if c.get("id") == col_id), None)
            if target is None:
                raise TesterError("table.unknown_column", f"Column '{col_id}' not found.", 404)
            for k in ("name", "type", "width", "options", "config"):
                if k in patch and patch[k] is not None:
                    target[k] = patch[k]
            conn.execute(
                "UPDATE user_tables SET columns_json = ?, version = version + 1, updated_at = ? WHERE id = ?",
                (json.dumps(cols, ensure_ascii=False), now_ms, table.id),
            )
            return TableColumnSpec(
                id=str(target["id"]),
                name=str(target["name"]),
                type=target.get("type", "text"),
                width=target.get("width"),
                options=list(target.get("options") or []),
                config=dict(target.get("config") or {}),
            )

        return await self.writer.execute_write(_write)

    async def delete_column(
        self, actor: Actor, table_ref: str, col_id: str
    ) -> None:
        now_ms = int(time.time() * 1000)

        def _write(conn: apsw.Connection) -> None:
            table, _ = self._resolve_table_conn(conn, actor, table_ref)
            if not table.can_write:
                raise TesterError("table.forbidden", "You do not have write access to this table.", 403)
            row = conn.execute(
                "SELECT columns_json FROM user_tables WHERE id = ?", (table.id,)
            ).fetchone()
            cols = json.loads((row[0] if row else None) or "[]")
            if len(cols) <= 1:
                raise TesterError("table.last_column", "Cannot delete the last column.", 400)
            new_cols = [c for c in cols if c.get("id") != col_id]
            conn.execute(
                "UPDATE user_tables SET columns_json = ?, version = version + 1, updated_at = ? WHERE id = ?",
                (json.dumps(new_cols, ensure_ascii=False), now_ms, table.id),
            )

        await self.writer.execute_write(_write)

    async def reorder_columns(
        self, actor: Actor, table_ref: str, column_ids: list[str]
    ) -> list[TableColumnSpec]:
        now_ms = int(time.time() * 1000)

        def _write(conn: apsw.Connection) -> list[TableColumnSpec]:
            table, _ = self._resolve_table_conn(conn, actor, table_ref)
            if not table.can_write:
                raise TesterError("table.forbidden", "You do not have write access to this table.", 403)
            row = conn.execute(
                "SELECT columns_json FROM user_tables WHERE id = ?", (table.id,)
            ).fetchone()
            cols = json.loads((row[0] if row else None) or "[]")
            by_id = {c["id"]: c for c in cols}
            ordered = [by_id[cid] for cid in column_ids if cid in by_id]
            seen = {c["id"] for c in ordered}
            ordered.extend(c for c in cols if c["id"] not in seen)
            conn.execute(
                "UPDATE user_tables SET columns_json = ?, version = version + 1, updated_at = ? WHERE id = ?",
                (json.dumps(ordered, ensure_ascii=False), now_ms, table.id),
            )
            return [
                TableColumnSpec(
                    id=str(c["id"]),
                    name=str(c["name"]),
                    type=c.get("type", "text"),
                    width=c.get("width"),
                    options=list(c.get("options") or []),
                    config=dict(c.get("config") or {}),
                )
                for c in ordered
            ]

        return await self.writer.execute_write(_write)

    async def patch_view(
        self, actor: Actor, table_ref: str, view_id: str, patch: dict[str, Any]
    ) -> dict[str, Any]:
        now_ms = int(time.time() * 1000)

        def _write(conn: apsw.Connection) -> dict[str, Any]:
            table, _ = self._resolve_table_conn(conn, actor, table_ref)
            if not table.can_write:
                raise TesterError("table.forbidden", "You do not have write access to this table.", 403)
            row = conn.execute(
                "SELECT views_json FROM user_tables WHERE id = ?", (table.id,)
            ).fetchone()
            views = json.loads((row[0] if row else None) or "[]")
            target = next((v for v in views if v.get("id") == view_id), None)
            if target is None:
                raise TesterError("table.view_not_found", f"View '{view_id}' not found.", 404)
            target.update(patch)
            conn.execute(
                "UPDATE user_tables SET views_json = ?, version = version + 1, updated_at = ? WHERE id = ?",
                (json.dumps(views, ensure_ascii=False), now_ms, table.id),
            )
            return target

        return await self.writer.execute_write(_write)

    async def create_row(
        self, actor: Actor, table_ref: str, req: CreateRowRequest
    ) -> TableRowSpec:
        table = self.get_table(actor, table_ref, include_rows=False)
        if not table.can_write:
            raise TesterError(
                "table.forbidden",
                "You do not have write access to this table.",
                403,
            )

        now_iso = _utc_iso()
        now_ms = int(time.time() * 1000)
        row_id = (req.id or f"row_{uuid_utils.uuid7()}").strip()
        created_at = req.created_at or now_iso
        updated_at = req.updated_at or now_iso
        pk_col = table.primary_key_column
        row_key = (
            str(req.cells[pk_col])
            if (pk_col and pk_col in req.cells and req.cells[pk_col] not in (None, ""))
            else None
        )

        def _write(conn: apsw.Connection) -> TableRowSpec:
            conn.execute(
                """
                INSERT INTO user_table_rows (id, table_id, row_key, cells_json, source_json, notes, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    row_id,
                    table.id,
                    row_key,
                    json.dumps(req.cells, ensure_ascii=False),
                    json.dumps(req.source, ensure_ascii=False),
                    req.notes,
                    created_at,
                    updated_at,
                ),
            )
            conn.execute(
                "UPDATE user_tables SET updated_at = ? WHERE id = ?",
                (now_ms, table.id),
            )
            return TableRowSpec(
                id=row_id,
                cells=dict(req.cells),
                source=dict(req.source),
                notes=req.notes,
                created_at=created_at,
                updated_at=updated_at,
            )

        return await self.writer.execute_write(_write)

    async def delete_rows(
        self, actor: Actor, table_ref: str, req: DeleteRowsRequest
    ) -> int:
        table = self.get_table(actor, table_ref, include_rows=False)
        if not table.can_write:
            raise TesterError(
                "table.forbidden",
                "You do not have write access to this table.",
                403,
            )
        if not req.row_ids:
            return 0
        now_ms = int(time.time() * 1000)
        placeholders = ",".join("?" for _ in req.row_ids)

        def _write(conn: apsw.Connection) -> int:
            conn.execute(
                f"DELETE FROM user_table_rows WHERE table_id = ? AND id IN ({placeholders})",
                [table.id, *req.row_ids],
            )
            deleted = conn.changes()
            conn.execute(
                "UPDATE user_tables SET updated_at = ? WHERE id = ?",
                (now_ms, table.id),
            )
            return int(deleted)

        return await self.writer.execute_write(_write)

    async def update_table_meta(
        self, actor: Actor, table_ref: str, req: UpdateTableMetaRequest
    ) -> UserTableSpec:
        table = self.get_table(actor, table_ref, include_rows=False)
        if not table.can_write:
            raise TesterError(
                "table.forbidden",
                "You do not have write access to this table.",
                403,
            )
        vis, team_id, team_access = resolve_visibility(
            actor, req.visibility, req.team_access
        )
        if (
            (req.visibility is not None and vis != table.visibility)
            or (req.team_access is not None and team_access != table.team_access)
        ) and not table.can_manage:
            raise TesterError(
                "table.forbidden",
                "Only the table owner or admin can change visibility settings.",
                403,
            )

        now_ms = int(time.time() * 1000)
        eff_name = (
            req.name.strip() if req.name is not None else table.name
        ) or table.name
        eff_desc = req.description if req.description is not None else table.description
        eff_pk = (
            req.primary_key_column
            if req.primary_key_column is not None
            else table.primary_key_column
        )
        eff_schema = (
            req.schema_mode if req.schema_mode is not None else table.schema_mode
        )
        eff_cols = req.columns if req.columns is not None else table.columns
        eff_views = req.views if req.views is not None else table.views
        eff_view_id = (
            req.active_view_id
            if req.active_view_id is not None
            else table.active_view_id
        )
        eff_meta = req.metadata if req.metadata is not None else table.metadata
        eff_vis = vis if req.visibility is not None else table.visibility
        eff_team = team_id if req.visibility is not None else table.team_id
        eff_access = (
            team_access
            if (req.visibility is not None or req.team_access is not None)
            else table.team_access
        )

        cols_payload = [
            {
                "id": c.id,
                "name": c.name,
                "type": c.type,
                **({"width": c.width} if c.width is not None else {}),
                **({"options": c.options} if c.options else {}),
                **({"config": c.config} if c.config else {}),
            }
            for c in eff_cols
        ]

        def _write(conn: apsw.Connection) -> None:
            conn.execute(
                """
                UPDATE user_tables
                SET team_id = ?, visibility = ?, team_access = ?, name = ?, description = ?,
                    primary_key_column = ?, schema_mode = ?, columns_json = ?, views_json = ?,
                    active_view_id = ?, metadata_json = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    eff_team,
                    eff_vis,
                    eff_access,
                    eff_name,
                    eff_desc,
                    eff_pk,
                    eff_schema,
                    json.dumps(cols_payload, ensure_ascii=False),
                    json.dumps(eff_views, ensure_ascii=False),
                    eff_view_id,
                    json.dumps(eff_meta, ensure_ascii=False),
                    now_ms,
                    table.id,
                ),
            )

        async with self._lock_for(f"{table.id}"):
            await self.writer.execute_write(_write)
        return self.get_table(actor, table.id, include_rows=False)

    async def capture_records(
        self, actor: Actor, req: CaptureRecordsRequest
    ) -> CaptureRecordsResponse:
        """Atomically append or upsert captured records into a Table, evolving columns safely."""
        target = req.table.strip()
        if not target:
            raise TesterError(
                "table.invalid_name", "Target table name or ID is required.", 400
            )
        if not req.records:
            raise TesterError(
                "table.empty_records", "At least one record must be provided.", 400
            )

        lock_key = f"{target.lower()}"
        async with self._lock_for(lock_key):
            now_ms = int(time.time() * 1000)
            now_iso = _utc_iso()

            def _write(conn: apsw.Connection) -> CaptureRecordsResponse:
                cur = conn.execute(
                    f"{self._TABLE_SELECT} WHERE id = ? OR LOWER(name) = LOWER(?)",
                    (target, target),
                )
                candidates = [dict(zip(self._TABLE_COLS, r, strict=True)) for r in cur]
                # Prefer own table; otherwise any accessible shared/team/public table
                row = next(
                    (r for r in candidates if r["owner_user_id"] == actor.user_id), None
                )
                row_perm: TableEffectivePermission | None = (
                    "owner" if row is not None else None
                )
                if row is None:
                    for candidate in candidates:
                        direct = self._direct_share_for_user(
                            conn, candidate["id"], actor.user_id
                        )
                        perm = resolve_table_permission(
                            actor,
                            candidate["owner_user_id"],
                            candidate.get("visibility") or "private",
                            candidate.get("team_id"),
                            candidate.get("team_access") or "none",
                            direct,
                        )
                        if perm is not None:
                            row = candidate
                            row_perm = perm
                            break
                if row is not None and row_perm not in ("write", "admin", "owner"):
                    raise TesterError(
                        "table.forbidden",
                        "You do not have write permission to capture into this table.",
                        403,
                    )

                if row is None:
                    if not req.create_if_missing:
                        raise TesterError(
                            "table.not_found", f"Table '{target}' not found.", 404
                        )
                    table_id = f"tbl_{uuid_utils.uuid7()}"
                    table_name = target
                    cols: list[dict[str, Any]] = []
                    primary_key_col: str | None = None
                    schema_mode = "auto_evolve"
                    views = [
                        {
                            "id": "view_default",
                            "name": "All Records",
                            "filters": [],
                            "sorts": [],
                            "hiddenColumnIds": [],
                        }
                    ]
                    conn.execute(
                        """
                        INSERT INTO user_tables (
                            id, owner_user_id, name, description, primary_key_column, schema_mode,
                            columns_json, views_json, active_view_id, metadata_json, created_at, updated_at
                        ) VALUES (?, ?, ?, '', ?, ?, '[]', ?, 'view_default', '{}', ?, ?)
                        """,
                        (
                            table_id,
                            actor.user_id,
                            table_name,
                            req.upsert_by,
                            schema_mode,
                            json.dumps(views),
                            now_ms,
                            now_ms,
                        ),
                    )
                else:
                    table_id = row["id"]
                    table_name = row["name"]
                    cols = json.loads(row["columns_json"] or "[]")
                    primary_key_col = row["primary_key_column"]
                    schema_mode = row["schema_mode"] or "auto_evolve"

                existing_ids = {c["id"] for c in cols}
                by_id = {c["id"]: c for c in cols}
                by_name = {c["name"].strip().lower(): c for c in cols}
                added_columns: list[str] = []

                upsert_field = req.upsert_by or primary_key_col

                def _resolve_col(key: str, sample_val: Any) -> dict[str, Any] | None:
                    col = by_id.get(key) or by_name.get(key.strip().lower())
                    if col is not None:
                        return col
                    if not req.auto_add_columns or schema_mode == "strict":
                        return None
                    new_col = {
                        "id": _slug_col_id(key, existing_ids),
                        "name": key,
                        "type": infer_column_type(sample_val),
                        "width": 180,
                    }
                    existing_ids.add(new_col["id"])
                    by_id[new_col["id"]] = new_col
                    by_name[key.strip().lower()] = new_col
                    cols.append(new_col)
                    added_columns.append(key)
                    return new_col

                # Ensure columns exist for every field across batch
                for rec in req.records:
                    for key, val in rec.items():
                        _resolve_col(str(key), val)

                # Resolve upsert key column id if specified
                upsert_col_id: str | None = None
                if upsert_field:
                    resolved = by_id.get(upsert_field) or by_name.get(
                        upsert_field.strip().lower()
                    )
                    if resolved:
                        upsert_col_id = resolved["id"]

                inserted = 0
                updated = 0
                touched_row_ids: list[str] = []

                for rec in req.records:
                    cells: dict[str, Any] = {}
                    for raw_key, raw_val in rec.items():
                        col = _resolve_col(str(raw_key), raw_val)
                        if col is None:
                            continue
                        cells[col["id"]] = _normalize_cell_value(
                            raw_val, col.get("type", "text")
                        )

                    row_key: str | None = None
                    if (
                        upsert_col_id
                        and upsert_col_id in cells
                        and cells[upsert_col_id] not in (None, "")
                    ):
                        row_key = str(cells[upsert_col_id])

                    existing_row: dict[str, Any] | None = None
                    if row_key is not None:
                        existing_raw = conn.execute(
                            "SELECT id, cells_json, source_json, notes FROM user_table_rows "
                            "WHERE table_id = ? AND row_key = ?",
                            (table_id, row_key),
                        ).fetchone()
                        if existing_raw is not None:
                            existing_row = {
                                "id": existing_raw[0],
                                "cells_json": existing_raw[1],
                                "source_json": existing_raw[2],
                                "notes": existing_raw[3],
                            }

                    if existing_row is not None:
                        row_id = existing_row["id"]
                        merged_cells = json.loads(existing_row["cells_json"] or "{}")
                        merged_cells.update(cells)
                        merged_source = json.loads(existing_row["source_json"] or "{}")
                        merged_source.update(req.source)
                        merged_notes = req.notes or existing_row["notes"]
                        conn.execute(
                            """
                            UPDATE user_table_rows
                            SET cells_json = ?, source_json = ?, notes = ?, updated_at = ?
                            WHERE id = ?
                            """,
                            (
                                json.dumps(merged_cells, ensure_ascii=False),
                                json.dumps(merged_source, ensure_ascii=False),
                                merged_notes,
                                now_iso,
                                row_id,
                            ),
                        )
                        updated += 1
                    else:
                        row_id = f"row_{uuid_utils.uuid7()}"
                        conn.execute(
                            """
                            INSERT INTO user_table_rows (
                                id, table_id, row_key, cells_json, source_json, notes, created_at, updated_at
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                            """,
                            (
                                row_id,
                                table_id,
                                row_key,
                                json.dumps(cells, ensure_ascii=False),
                                json.dumps(req.source, ensure_ascii=False),
                                req.notes,
                                now_iso,
                                now_iso,
                            ),
                        )
                        inserted += 1
                    touched_row_ids.append(row_id)

                conn.execute(
                    "UPDATE user_tables SET columns_json = ?, updated_at = ? WHERE id = ?",
                    (json.dumps(cols, ensure_ascii=False), now_ms, table_id),
                )
                count_row = conn.execute(
                    "SELECT COUNT(*) FROM user_table_rows WHERE table_id = ?",
                    (table_id,),
                ).fetchone()
                total_rows = int(count_row[0]) if count_row else inserted

                return CaptureRecordsResponse(
                    table_id=table_id,
                    table_name=table_name,
                    inserted=inserted,
                    updated=updated,
                    total_rows=total_rows,
                    added_columns=added_columns,
                    row_ids=touched_row_ids,
                )

            return await self.writer.execute_write(_write)

    async def delete_table(self, actor: Actor, table_id: str) -> None:
        def _del(conn: apsw.Connection) -> None:
            row = conn.execute(
                "SELECT owner_user_id, visibility, team_id, team_access FROM user_tables WHERE id = ?",
                (table_id,),
            ).fetchone()
            if row is None:
                return
            direct = self._direct_share_for_user(conn, table_id, actor.user_id)
            perm = resolve_table_permission(
                actor,
                row[0],
                row[1] or "private",
                row[2],
                row[3] or "none",
                direct,
            )
            if perm not in ("admin", "owner"):
                raise TesterError(
                    "table.forbidden",
                    "Only the table owner or admin can delete this table.",
                    403,
                )
            conn.execute("DELETE FROM user_tables WHERE id = ?", (table_id,))

        await self.writer.execute_write(_del)

    # --- Per-User & Team RBAC Sharing ---

    def _list_shares_conn(
        self, conn: apsw.Connection, table_id: str
    ) -> list[TableShareView]:
        cur = conn.execute(
            """
            SELECT s.id, s.table_id, s.user_id, u.email, u.full_name,
                   s.permission, s.granted_by, s.created_at, s.updated_at
            FROM user_table_shares s
            JOIN users u ON u.id = s.user_id
            WHERE s.table_id = ?
            ORDER BY s.created_at ASC
            """,
            (table_id,),
        )
        return [
            TableShareView(
                id=str(r[0]),
                table_id=str(r[1]),
                user_id=str(r[2]),
                email=str(r[3]),
                full_name=str(r[4]),
                permission=r[5],  # type: ignore[arg-type]
                granted_by=str(r[6]),
                created_at=int(r[7]),
                updated_at=int(r[8]),
            )
            for r in cur
        ]

    def search_shareable_users(
        self, actor: Actor, query: str = ""
    ) -> list[TableShareableUserView]:
        from server.notebooks.repository import list_shareable_users

        with self._read_conn() as conn:
            users = list_shareable_users(conn, actor, query=query)
            return [
                TableShareableUserView(
                    user_id=u.id,
                    email=u.email,
                    full_name=u.full_name,
                    in_active_team=u.in_active_team,
                    team_role=u.team_role,
                )
                for u in users
            ]

    async def update_sharing(
        self,
        actor: Actor,
        table_ref: str,
        req: UpdateTableSharingRequest,
        request_id: str = "",
    ) -> UserTableSpec:
        table = self.get_table(actor, table_ref, include_rows=False)
        if not table.can_manage:
            raise TesterError(
                "table.forbidden",
                "Only the table owner or admin can manage sharing settings.",
                403,
            )
        vis, team_id, team_access = resolve_visibility(
            actor, req.visibility, req.team_access
        )
        now_ms = int(time.time() * 1000)

        def _write(conn: apsw.Connection) -> None:
            conn.execute(
                """
                UPDATE user_tables
                SET visibility = ?, team_id = ?, team_access = ?, updated_at = ?
                WHERE id = ?
                """,
                (vis, team_id, team_access, now_ms, table.id),
            )
            record_audit(
                conn,
                "table.share.general",
                "success",
                request_id,
                actor_user_id=actor.user_id,
                team_id=actor.team_id,
                credential=actor.credential,
                details={
                    "tableId": table.id,
                    "visibility": vis,
                    "teamAccess": team_access,
                    "teamId": team_id,
                },
            )

        async with self._lock_for(f"{table.id}"):
            await self.writer.execute_write(_write)
        return self.get_table(actor, table.id, include_rows=False)

    def list_shares(self, actor: Actor, table_ref: str) -> list[TableShareView]:
        table = self.get_table(actor, table_ref, include_rows=False)
        if not table.can_manage:
            raise TesterError(
                "table.forbidden",
                "Only the table owner or admin can view table shares.",
                403,
            )
        with self._read_conn() as conn:
            return self._list_shares_conn(conn, table.id)

    async def grant_share(
        self,
        actor: Actor,
        table_ref: str,
        req: GrantTableShareRequest,
        request_id: str = "",
    ) -> list[TableShareView]:
        table = self.get_table(actor, table_ref, include_rows=False)
        if not table.can_manage:
            raise TesterError(
                "table.forbidden",
                "Only the table owner or admin can grant table access.",
                403,
            )
        if req.permission not in ("read", "write", "admin"):
            raise TesterError(
                "table.invalid_permission",
                "Permission must be 'read', 'write', or 'admin'.",
                400,
            )

        from server.notebooks.repository import find_active_user_by_id_or_email

        with self._read_conn() as conn:
            target = find_active_user_by_id_or_email(conn, req.user_id_or_email)

        if target is None:
            raise TesterError(
                "table.user_not_found",
                "No active user found with that email or user ID.",
                404,
            )
        if target["id"] == table.owner_user_id:
            raise TesterError(
                "table.invalid_share",
                "The table owner already has full control.",
                400,
            )

        share_id = f"tsh_{uuid_utils.uuid7()}"
        now_ms = int(time.time() * 1000)

        def _write(conn: apsw.Connection) -> None:
            conn.execute(
                """
                INSERT INTO user_table_shares (
                    id, table_id, user_id, permission, granted_by, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(table_id, user_id) DO UPDATE SET
                    permission = excluded.permission,
                    granted_by = excluded.granted_by,
                    updated_at = excluded.updated_at
                """,
                (
                    share_id,
                    table.id,
                    target["id"],
                    req.permission,
                    actor.user_id,
                    now_ms,
                    now_ms,
                ),
            )
            conn.execute(
                "UPDATE user_tables SET updated_at = ? WHERE id = ?",
                (now_ms, table.id),
            )
            record_audit(
                conn,
                "table.share.grant",
                "success",
                request_id,
                actor_user_id=actor.user_id,
                team_id=actor.team_id,
                credential=actor.credential,
                details={
                    "tableId": table.id,
                    "targetUserId": target["id"],
                    "permission": req.permission,
                },
            )

        await self.writer.execute_write(_write)
        return self.list_shares(actor, table.id)

    async def revoke_share(
        self,
        actor: Actor,
        table_ref: str,
        user_id: str,
        request_id: str = "",
    ) -> list[TableShareView]:
        table = self.get_table(actor, table_ref, include_rows=False)
        if not table.can_manage:
            raise TesterError(
                "table.forbidden",
                "Only the table owner or admin can revoke table access.",
                403,
            )
        now_ms = int(time.time() * 1000)

        def _write(conn: apsw.Connection) -> bool:
            conn.execute(
                "DELETE FROM user_table_shares WHERE table_id = ? AND user_id = ?",
                (table.id, user_id),
            )
            removed = conn.changes() > 0
            if removed:
                conn.execute(
                    "UPDATE user_tables SET updated_at = ? WHERE id = ?",
                    (now_ms, table.id),
                )
                record_audit(
                    conn,
                    "table.share.revoke",
                    "success",
                    request_id,
                    actor_user_id=actor.user_id,
                    team_id=actor.team_id,
                    credential=actor.credential,
                    details={"tableId": table.id, "targetUserId": user_id},
                )
            return removed

        if not await self.writer.execute_write(_write):
            raise TesterError("table.share_not_found", "Share grant not found.", 404)
        return self.list_shares(actor, table.id)

    def export_table(
        self, actor: Actor, table_ref: str, req: ExportTableRequest
    ) -> ExportTableResponse:
        fmt = req.format.strip().lower()
        exporter = EXPORTERS.get(fmt)
        if exporter is None:
            supported = ", ".join(sorted(EXPORTERS))
            raise TesterError(
                "table.unsupported_export",
                f"Unsupported export format '{req.format}'. Supported: {supported}",
                400,
            )

        table = self.get_table(actor, table_ref)
        cols = table.columns
        if req.column_ids:
            wanted = set(req.column_ids)
            col_map = {c.id: c for c in table.columns}
            cols = [col_map[cid] for cid in req.column_ids if cid in col_map] or [
                c for c in table.columns if c.id in wanted
            ]
        rows = table.rows
        if req.row_ids:
            wanted_rows = set(req.row_ids)
            rows = [r for r in table.rows if r.id in wanted_rows]

        return exporter(table, cols, rows, req)
