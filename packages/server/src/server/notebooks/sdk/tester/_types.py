"""Typed data models shared across the Tester Notebook SDK."""

from __future__ import annotations

import importlib
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from .connections import ConnectionClient
    from .tables import TableClient


@dataclass(frozen=True)
class QueryResult:
    """Structured result of a database or SQLite workbook query."""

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

    def to_table(
        self,
        table: str,
        *,
        upsert_by: str | None = None,
        create_if_missing: bool = True,
        auto_add_columns: bool = True,
        source: dict[str, Any] | None = None,
        notes: str = "",
    ) -> CaptureResult:
        """Capture query rows directly into a Harsha Notion Table (interoperability)."""
        from .tables import tables

        return tables.capture(
            table,
            self.to_dicts(),
            upsert_by=upsert_by,
            create_if_missing=create_if_missing,
            auto_add_columns=auto_add_columns,
            source=source or {"kind": "query_result"},
            notes=notes,
        )

    def to_dataset(
        self,
        name: str,
        *,
        description: str = "",
        status: str = "completed",
        dataset_id: str | None = None,
    ) -> dict[str, Any]:
        """Store query rows directly as a Harsha Dataset."""
        from .datasets import datasets

        return datasets.upsert(
            name=name,
            records=self.to_dicts(),
            description=description,
            source_kind="sql-generator",
            status=status,
            dataset_id=dataset_id,
        )

    def __len__(self) -> int:
        return len(self.rows)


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
        from .connections import ConnectionClient

        return ConnectionClient(self)


@dataclass(frozen=True)
class TableColumn:
    id: str
    name: str
    type: str = "text"
    width: int | None = None
    options: list[dict[str, Any]] = field(default_factory=list)
    config: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class TableRow:
    id: str
    cells: dict[str, Any] = field(default_factory=dict)
    source: dict[str, Any] = field(default_factory=dict)
    notes: str = ""
    created_at: str = ""
    updated_at: str = ""


@dataclass(frozen=True)
class TableShare:
    id: str
    table_id: str
    user_id: str
    email: str
    full_name: str
    permission: str
    granted_by: str
    created_at: int
    updated_at: int


@dataclass(frozen=True)
class TableInfo:
    id: str
    name: str
    description: str
    owner_user_id: str
    team_id: str | None
    visibility: str
    team_access: str
    primary_key_column: str | None
    schema_mode: str
    columns: list[TableColumn]
    row_count: int
    effective_permission: str
    can_read: bool
    can_write: bool
    can_manage: bool
    is_owner: bool
    share_count: int
    created_at: int
    updated_at: int
    raw: dict[str, Any] = field(default_factory=dict, repr=False)

    def client(self) -> TableClient:
        from .tables import TableClient

        return TableClient(self)


@dataclass(frozen=True)
class CaptureResult:
    table_id: str
    table_name: str
    inserted: int
    updated: int
    total_rows: int
    added_columns: list[str] = field(default_factory=list)
    row_ids: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class ExportResult:
    filename: str
    mime_type: str
    content: str
    row_count: int


@dataclass(frozen=True)
class PackageCheckResult:
    spec: str
    name: str
    status: str
    installed_version: str | None = None
    allowed: bool = False
    reason: str | None = None


@dataclass(frozen=True)
class PackageInstallResult:
    installed: list[dict[str, Any]]
    already_satisfied: list[dict[str, Any]]
    managed_dir: str
