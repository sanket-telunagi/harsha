import msgspec


class WorkbookMetaResponse(msgspec.Struct, rename="camel"):
    engine: str
    label: str


class WorkbookColumnMeta(msgspec.Struct, rename="camel"):
    name: str
    type: str | None = None


class WorkbookQueryRequest(msgspec.Struct, rename="camel", forbid_unknown_fields=False):
    sql: str
    max_rows: int | None = None
    max_rows_alias: int | None = msgspec.field(name="max_rows", default=None)
    database_id: str | None = None
    timeout_seconds: float | None = None

    def __post_init__(self) -> None:
        if self.max_rows_alias is not None and self.max_rows is None:
            self.max_rows = self.max_rows_alias


class WorkbookQueryResponse(msgspec.Struct, rename="camel"):
    kind: str
    columns: list[WorkbookColumnMeta] | None
    rows: list[list[str | int | float | bool | None]] | None
    rows_affected: int | None
    truncated: bool
    duration_ms: int
    warning: str | None = None


class WorkbookTableColumn(msgspec.Struct, rename="camel"):
    name: str
    type: str = "text"
    not_null: bool = False
    pk: bool = False
    nullable: bool | None = None
    default: str | None = None
    primary_key: bool | None = None

    def __post_init__(self) -> None:
        if self.primary_key is not None:
            self.pk = bool(self.primary_key)
        if self.nullable is not None:
            self.not_null = not self.nullable


class WorkbookTable(msgspec.Struct, rename="camel"):
    name: str
    kind: str
    columns: list[WorkbookTableColumn]
    qualified_name: str | None = None


class WorkbookSchemaResponse(msgspec.Struct, rename="camel"):
    database: str
    tables: list[WorkbookTable]


class WorkbookScriptItem(msgspec.Struct, rename="camel"):
    id: str
    title: str
    sql_text: str
    updated_at: int


class WorkbookScriptsResponse(msgspec.Struct, rename="camel"):
    scripts: list[WorkbookScriptItem]


class SaveWorkbookScriptRequest(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True, kw_only=True
):
    id: str | None = None
    title: str
    sql_text: str = ""


class SaveWorkbookScriptResponse(msgspec.Struct, rename="camel"):
    script: WorkbookScriptItem


class PrivateWorkbookDatabase(msgspec.Struct, rename="camel"):
    id: str
    name: str
    created_at: int
    updated_at: int
    size_bytes: int | None = None
    is_user_created: bool = True
    engine: str = "sqlite"
    database: str | None = None
    readonly: bool = False
    is_connection: bool = False


class StorageQuotaInfo(msgspec.Struct, rename="camel"):
    used_bytes: int
    quota_mb: int | None = None
    used_mb: float = 0.0


class PrivateWorkbookDatabasesResponse(msgspec.Struct, rename="camel"):
    databases: list[PrivateWorkbookDatabase]
    storage: StorageQuotaInfo | None = None


class CreatePrivateWorkbookDatabaseRequest(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True, kw_only=True
):
    name: str


class CreatePrivateWorkbookDatabaseResponse(msgspec.Struct, rename="camel"):
    database: PrivateWorkbookDatabase


class PrivateWorkbookScriptsResponse(msgspec.Struct, rename="camel"):
    scripts: list[WorkbookScriptItem]


class SavePrivateWorkbookScriptRequest(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True, kw_only=True
):
    id: str | None = None
    title: str
    sql_text: str = ""


class SavePrivateWorkbookScriptResponse(msgspec.Struct, rename="camel"):
    script: WorkbookScriptItem
