from typing import Any, Literal

import msgspec

ColumnType = Literal[
    "text",
    "number",
    "checkbox",
    "date",
    "select",
    "multiSelect",
    "status",
    "sequence",
    "url",
    "email",
    "rating",
    "progress",
    "person",
    "json",
]

SchemaMode = Literal["auto_evolve", "strict"]
ExportFormat = Literal["csv", "json", "ndjson", "sql", "markdown"]
Visibility = Literal["private", "team", "public"]
TeamAccess = Literal["none", "read", "write"]
TableSharePermission = Literal["read", "write", "admin"]
TableEffectivePermission = Literal["owner", "admin", "write", "read"]


class TableColumnSpec(msgspec.Struct, kw_only=True):
    id: str
    name: str
    type: ColumnType = "text"
    width: int | None = None
    options: list[dict[str, Any]] = msgspec.field(default_factory=list)
    config: dict[str, Any] = msgspec.field(default_factory=dict)


class TableRowSpec(msgspec.Struct, kw_only=True):
    id: str
    cells: dict[str, Any] = msgspec.field(default_factory=dict)
    source: dict[str, Any] = msgspec.field(default_factory=dict)
    meta: dict[str, Any] = msgspec.field(default_factory=dict)
    notes: str = ""
    created_at: str
    updated_at: str


class TableShareView(msgspec.Struct, kw_only=True):
    id: str
    table_id: str
    user_id: str
    email: str
    full_name: str
    permission: TableSharePermission
    granted_by: str
    created_at: int
    updated_at: int


class TableShareableUserView(msgspec.Struct, kw_only=True):
    user_id: str
    email: str
    full_name: str
    in_active_team: bool = False
    team_role: str | None = None


class GrantTableShareRequest(msgspec.Struct, kw_only=True):
    user_id_or_email: str
    permission: TableSharePermission = "read"


class UpdateTableSharingRequest(msgspec.Struct, kw_only=True):
    visibility: Visibility
    team_access: TeamAccess = "none"


class UserTableSpec(msgspec.Struct, kw_only=True):
    id: str
    owner_user_id: str
    team_id: str | None = None
    visibility: Visibility = "private"
    team_access: TeamAccess = "none"
    name: str
    description: str = ""
    primary_key_column: str | None = None
    schema_mode: SchemaMode = "auto_evolve"
    columns: list[TableColumnSpec] = msgspec.field(default_factory=list)
    rows: list[TableRowSpec] = msgspec.field(default_factory=list)
    row_count: int = 0
    views: list[dict[str, Any]] = msgspec.field(default_factory=list)
    active_view_id: str = "view_default"
    metadata: dict[str, Any] = msgspec.field(default_factory=dict)
    effective_permission: TableEffectivePermission = "owner"
    can_read: bool = True
    can_write: bool = True
    can_manage: bool = True
    is_owner: bool = True
    share_count: int = 0
    created_at: int
    updated_at: int


class UpsertTableRequest(msgspec.Struct, kw_only=True):
    id: str | None = None
    name: str
    description: str = ""
    visibility: Visibility | None = None
    team_access: TeamAccess | None = None
    primary_key_column: str | None = None
    schema_mode: SchemaMode = "auto_evolve"
    columns: list[TableColumnSpec] = msgspec.field(default_factory=list)
    rows: list[TableRowSpec] = msgspec.field(default_factory=list)
    row_count: int = 0
    views: list[dict[str, Any]] = msgspec.field(default_factory=list)
    active_view_id: str = "view_default"
    metadata: dict[str, Any] = msgspec.field(default_factory=dict)


class CaptureRecordsRequest(msgspec.Struct, kw_only=True):
    table: str  # Table ID or case-insensitive Table name
    records: list[dict[str, Any]] = msgspec.field(default_factory=list)
    upsert_by: str | None = None
    create_if_missing: bool = True
    auto_add_columns: bool = True
    source: dict[str, Any] = msgspec.field(default_factory=dict)
    notes: str = ""


class CaptureRecordsResponse(msgspec.Struct, kw_only=True):
    table_id: str
    table_name: str
    inserted: int
    updated: int
    total_rows: int
    added_columns: list[str] = msgspec.field(default_factory=list)
    row_ids: list[str] = msgspec.field(default_factory=list)


class ExportTableRequest(msgspec.Struct, kw_only=True):
    format: str = "csv"
    column_ids: list[str] | None = None
    row_ids: list[str] | None = None
    include_source: bool = False
    sql_table_name: str | None = None


class ExportTableResponse(msgspec.Struct, kw_only=True):
    filename: str
    mime_type: str
    content: str
    row_count: int


class TableRowsPageResponse(msgspec.Struct, kw_only=True):
    table_id: str
    total_rows: int
    limit: int
    offset: int
    rows: list[TableRowSpec] = msgspec.field(default_factory=list)


class CreateRowRequest(msgspec.Struct, kw_only=True):
    id: str | None = None
    cells: dict[str, Any] = msgspec.field(default_factory=dict)
    source: dict[str, Any] = msgspec.field(default_factory=dict)
    meta: dict[str, Any] = msgspec.field(default_factory=dict)
    notes: str = ""
    created_at: str | None = None
    updated_at: str | None = None


class UpdateRowRequest(msgspec.Struct, kw_only=True):
    cells: dict[str, Any] = msgspec.field(default_factory=dict)
    notes: str | None = None
    meta: dict[str, Any] | None = None


class PatchColumnRequest(msgspec.Struct, kw_only=True):
    name: str | None = None
    type: ColumnType | None = None
    width: int | None = None
    options: list[dict[str, Any]] | None = None
    config: dict[str, Any] | None = None


class ReorderColumnsRequest(msgspec.Struct, kw_only=True):
    column_ids: list[str] = msgspec.field(default_factory=list)


class PatchViewRequest(msgspec.Struct, kw_only=True):
    patch: dict[str, Any] = msgspec.field(default_factory=dict)


class DeleteRowsRequest(msgspec.Struct, kw_only=True):
    row_ids: list[str] = msgspec.field(default_factory=list)


class UpdateTableMetaRequest(msgspec.Struct, kw_only=True):
    name: str | None = None
    description: str | None = None
    visibility: Visibility | None = None
    team_access: TeamAccess | None = None
    primary_key_column: str | None = None
    schema_mode: SchemaMode | None = None
    columns: list[TableColumnSpec] | None = None
    views: list[dict[str, Any]] | None = None
    active_view_id: str | None = None
    metadata: dict[str, Any] | None = None
