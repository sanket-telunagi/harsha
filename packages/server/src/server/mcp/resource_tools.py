from typing import Annotated, Any, Literal

import msgspec

from server.datasets.schemas import DatasetSourceKind, DatasetSpec, DatasetStatus
from server.mcp.context import ToolContext
from server.mcp.handlers import Arguments, Payload
from server.sequences.schemas import (
    CreateSequenceRequest,
    PrefixPoolEntry,
    UpdateSequenceRequest,
)
from server.tables.schemas import (
    ColumnType,
    ExportTableRequest,
    GrantTableShareRequest,
    SchemaMode,
    TableColumnSpec,
    TableRowSpec,
    TableSharePermission,
    TeamAccess,
    UpdateTableSharingRequest,
    UpsertTableRequest,
    Visibility,
)

TableRef = Annotated[
    str,
    msgspec.Meta(
        min_length=1,
        max_length=128,
        description="Table id or name from `list_tables`.",
    ),
]
SequenceId = Annotated[
    str,
    msgspec.Meta(
        min_length=1,
        max_length=64,
        description="Sequence id from `list_sequences`.",
    ),
]
DatasetId = Annotated[
    str,
    msgspec.Meta(
        min_length=1,
        max_length=128,
        description="Dataset id from `list_datasets`.",
    ),
]


# Tables


async def list_tables(ctx: ToolContext, _: None) -> Payload:
    tables = ctx.require_tables().list_tables(ctx.actor)
    return {
        "tables": [
            {
                "id": table.id,
                "name": table.name,
                "description": table.description,
                "ownerUserId": table.owner_user_id,
                "visibility": table.visibility,
                "teamAccess": table.team_access,
                "columns": [
                    {"id": column.id, "name": column.name, "type": column.type}
                    for column in table.columns
                ],
                "rowCount": len(table.rows),
                "updatedAt": table.updated_at,
            }
            for table in tables
        ]
    }


class TableRefArguments(Arguments):
    table_ref: TableRef


class TableArguments(TableRefArguments):
    max_rows: Annotated[int, msgspec.Meta(ge=1, le=1000)] = 500


async def get_table(ctx: ToolContext, args: TableArguments) -> Payload:
    table = ctx.require_tables().get_table(ctx.actor, args.table_ref)
    result = msgspec.to_builtins(table)
    rows = result["rows"]
    result["rows"] = rows[: args.max_rows]
    return {"table": result, "truncated": len(rows) > args.max_rows}


class TableColumnArguments(Arguments):
    id: Annotated[str, msgspec.Meta(min_length=1, max_length=128)]
    name: Annotated[str, msgspec.Meta(min_length=1, max_length=120)]
    type: ColumnType = "text"
    width: int | None = None
    options: list[dict[str, Any]] = []
    config: dict[str, Any] = {}


class TableRowArguments(Arguments):
    id: Annotated[str, msgspec.Meta(min_length=1, max_length=128)]
    created_at: str
    updated_at: str
    cells: dict[str, Any] = {}
    source: dict[str, Any] = {}
    notes: str = ""


class UpsertTableArguments(Arguments):
    name: Annotated[str, msgspec.Meta(min_length=1, max_length=120)]
    table_id: Annotated[str, msgspec.Meta(max_length=64)] | None = None
    description: Annotated[str, msgspec.Meta(max_length=2000)] = ""
    visibility: Visibility | None = None
    team_access: TeamAccess | None = None
    primary_key_column: str | None = None
    schema_mode: SchemaMode = "auto_evolve"
    columns: Annotated[list[TableColumnArguments], msgspec.Meta(max_length=200)] = []
    rows: Annotated[list[TableRowArguments], msgspec.Meta(max_length=5000)] = []
    views: Annotated[list[dict[str, Any]], msgspec.Meta(max_length=100)] = []
    active_view_id: str = "view_default"
    metadata: dict[str, Any] = {}


async def upsert_table(ctx: ToolContext, args: UpsertTableArguments) -> Payload:
    table = await ctx.require_tables().upsert_table(
        ctx.actor,
        UpsertTableRequest(
            id=args.table_id,
            name=args.name,
            description=args.description,
            visibility=args.visibility,
            team_access=args.team_access,
            primary_key_column=args.primary_key_column,
            schema_mode=args.schema_mode,
            columns=[
                TableColumnSpec(
                    id=column.id,
                    name=column.name,
                    type=column.type,
                    width=column.width,
                    options=column.options,
                    config=column.config,
                )
                for column in args.columns
            ],
            rows=[
                TableRowSpec(
                    id=row.id,
                    cells=row.cells,
                    source=row.source,
                    notes=row.notes,
                    created_at=row.created_at,
                    updated_at=row.updated_at,
                )
                for row in args.rows
            ],
            views=args.views,
            active_view_id=args.active_view_id,
            metadata=args.metadata,
        ),
    )
    return {"table": msgspec.to_builtins(table)}


class UpdateTableRowArguments(Arguments):
    table_ref: TableRef
    row_id: Annotated[str, msgspec.Meta(min_length=1, max_length=128)]
    cells: Annotated[dict[str, Any], msgspec.Meta(max_length=200)] = {}
    notes: str | None = None


async def update_table_row(ctx: ToolContext, args: UpdateTableRowArguments) -> Payload:
    row = await ctx.require_tables().update_row(
        ctx.actor,
        args.table_ref,
        args.row_id,
        cells=args.cells,
        notes=args.notes,
    )
    return {"row": msgspec.to_builtins(row)}


class CaptureTableRecordsArguments(Arguments):
    table: Annotated[str, msgspec.Meta(min_length=1, max_length=128)]
    records: Annotated[
        list[dict[str, Any]], msgspec.Meta(min_length=1, max_length=1000)
    ]
    upsert_by: str | None = None
    create_if_missing: bool = True
    auto_add_columns: bool = True
    source: dict[str, Any] = {}
    notes: str = ""


async def capture_table_records(
    ctx: ToolContext, args: CaptureTableRecordsArguments
) -> Payload:
    from server.tables.schemas import CaptureRecordsRequest

    result = await ctx.require_tables().capture_records(
        ctx.actor,
        CaptureRecordsRequest(
            table=args.table,
            records=args.records,
            upsert_by=args.upsert_by,
            create_if_missing=args.create_if_missing,
            auto_add_columns=args.auto_add_columns,
            source=args.source,
            notes=args.notes,
        ),
    )
    return msgspec.to_builtins(result)


class ExportTableArguments(Arguments):
    table_ref: TableRef
    format: Literal["csv", "json", "ndjson", "sql", "markdown"] = "json"
    column_ids: list[str] | None = None
    row_ids: list[str] | None = None
    include_source: bool = False
    sql_table_name: Annotated[str, msgspec.Meta(max_length=128)] | None = None
    max_rows: Annotated[int, msgspec.Meta(ge=1, le=1000)] = 500


async def export_table(ctx: ToolContext, args: ExportTableArguments) -> Payload:
    service = ctx.require_tables()
    table = service.get_table(ctx.actor, args.table_ref)
    requested_ids = set(args.row_ids) if args.row_ids is not None else None
    eligible = [
        row for row in table.rows if requested_ids is None or row.id in requested_ids
    ]
    row_ids = [row.id for row in eligible[: args.max_rows]]
    result = service.export_table(
        ctx.actor,
        table.id,
        ExportTableRequest(
            format=args.format,
            column_ids=args.column_ids,
            row_ids=row_ids,
            include_source=args.include_source,
            sql_table_name=args.sql_table_name,
        ),
    )
    return {
        **msgspec.to_builtins(result),
        "truncated": len(eligible) > len(row_ids),
    }


async def delete_table(ctx: ToolContext, args: TableRefArguments) -> Payload:
    table = ctx.require_tables().get_table(ctx.actor, args.table_ref)
    await ctx.require_tables().delete_table(ctx.actor, table.id)
    return {"ok": True, "tableId": table.id}


class UpdateTableSharingArguments(Arguments):
    table_ref: TableRef
    visibility: Visibility
    team_access: TeamAccess = "none"


async def update_table_sharing(
    ctx: ToolContext, args: UpdateTableSharingArguments
) -> Payload:
    table = await ctx.require_tables().update_sharing(
        ctx.actor,
        args.table_ref,
        UpdateTableSharingRequest(
            visibility=args.visibility, team_access=args.team_access
        ),
        request_id=ctx.request_id,
    )
    return {"table": msgspec.to_builtins(table)}


async def list_table_shares(ctx: ToolContext, args: TableRefArguments) -> Payload:
    shares = ctx.require_tables().list_shares(ctx.actor, args.table_ref)
    return {"shares": [msgspec.to_builtins(s) for s in shares]}


class GrantTableShareArguments(Arguments):
    table_ref: TableRef
    user_id_or_email: Annotated[str, msgspec.Meta(min_length=1, max_length=256)]
    permission: TableSharePermission = "read"


async def grant_table_share(
    ctx: ToolContext, args: GrantTableShareArguments
) -> Payload:
    shares = await ctx.require_tables().grant_share(
        ctx.actor,
        args.table_ref,
        GrantTableShareRequest(
            user_id_or_email=args.user_id_or_email,
            permission=args.permission,
        ),
        request_id=ctx.request_id,
    )
    return {"shares": [msgspec.to_builtins(s) for s in shares]}


class RevokeTableShareArguments(Arguments):
    table_ref: TableRef
    user_id: Annotated[str, msgspec.Meta(min_length=1, max_length=128)]


async def revoke_table_share(
    ctx: ToolContext, args: RevokeTableShareArguments
) -> Payload:
    shares = await ctx.require_tables().revoke_share(
        ctx.actor,
        args.table_ref,
        args.user_id,
        request_id=ctx.request_id,
    )
    return {"shares": [msgspec.to_builtins(s) for s in shares]}


# Sequences


async def list_sequences(ctx: ToolContext, _: None) -> Payload:
    return {
        "sequences": [
            msgspec.to_builtins(item)
            for item in ctx.require_sequences().list_sequences(actor=ctx.actor)
        ]
    }


class CreateSequenceArguments(Arguments):
    name: Annotated[str, msgspec.Meta(min_length=1, max_length=120)]
    description: Annotated[str, msgspec.Meta(max_length=1000)] = ""
    visibility: Literal["private", "team", "public"] | None = None
    team_access: Literal["none", "read", "write"] | None = None
    min_value: int = 1
    max_value: int = 9_223_372_036_854_775_807
    increment_by: int = 1
    cache_size: Annotated[int, msgspec.Meta(ge=1, le=100_000)] = 100
    zero_pad: Annotated[int, msgspec.Meta(ge=0, le=32)] = 0
    format_template: Annotated[str, msgspec.Meta(max_length=200)] = "{value}"
    cycle: bool = False
    alert_threshold_pct: Annotated[int, msgspec.Meta(ge=1, le=100)] = 80
    prefix_pool: Annotated[list[PrefixPoolEntry], msgspec.Meta(max_length=1000)] = []
    pool_connection_id: str | None = None
    pool_query: Annotated[str, msgspec.Meta(max_length=10_000)] | None = None


async def create_sequence(ctx: ToolContext, args: CreateSequenceArguments) -> Payload:
    sequence = await ctx.require_sequences().create_sequence(
        ctx.actor,
        CreateSequenceRequest(
            name=args.name,
            description=args.description,
            visibility=args.visibility,
            team_access=args.team_access,
            min_value=args.min_value,
            max_value=args.max_value,
            increment_by=args.increment_by,
            cache_size=args.cache_size,
            zero_pad=args.zero_pad,
            format_template=args.format_template,
            cycle=args.cycle,
            alert_threshold_pct=args.alert_threshold_pct,
            prefix_pool=args.prefix_pool,
            pool_connection_id=args.pool_connection_id,
            pool_query=args.pool_query,
        ),
    )
    return {"sequence": msgspec.to_builtins(sequence)}


class UpdateSequenceArguments(Arguments):
    sequence_id: SequenceId
    name: Annotated[str, msgspec.Meta(min_length=1, max_length=120)] | None = None
    description: Annotated[str, msgspec.Meta(max_length=1000)] | None = None
    visibility: Literal["private", "team", "public"] | None = None
    team_access: Literal["none", "read", "write"] | None = None
    min_value: int | None = None
    max_value: int | None = None
    increment_by: int | None = None
    cache_size: Annotated[int, msgspec.Meta(ge=1, le=100_000)] | None = None
    zero_pad: Annotated[int, msgspec.Meta(ge=0, le=32)] | None = None
    format_template: Annotated[str, msgspec.Meta(max_length=200)] | None = None
    cycle: bool | None = None
    alert_threshold_pct: Annotated[int, msgspec.Meta(ge=1, le=100)] | None = None
    prefix_pool: (
        Annotated[list[PrefixPoolEntry], msgspec.Meta(max_length=1000)] | None
    ) = None
    pool_connection_id: str | None = None
    pool_query: Annotated[str, msgspec.Meta(max_length=10_000)] | None = None


async def update_sequence(ctx: ToolContext, args: UpdateSequenceArguments) -> Payload:
    sequence = await ctx.require_sequences().update_sequence(
        args.sequence_id,
        UpdateSequenceRequest(
            name=args.name,
            description=args.description,
            visibility=args.visibility,
            team_access=args.team_access,
            min_value=args.min_value,
            max_value=args.max_value,
            increment_by=args.increment_by,
            cache_size=args.cache_size,
            zero_pad=args.zero_pad,
            format_template=args.format_template,
            cycle=args.cycle,
            alert_threshold_pct=args.alert_threshold_pct,
            prefix_pool=args.prefix_pool,
            pool_connection_id=args.pool_connection_id,
            pool_query=args.pool_query,
        ),
        actor=ctx.actor,
    )
    return {"sequence": msgspec.to_builtins(sequence)}


class SequenceIdArguments(Arguments):
    sequence_id: SequenceId


async def delete_sequence(ctx: ToolContext, args: SequenceIdArguments) -> Payload:
    await ctx.require_sequences().delete_sequence(args.sequence_id, actor=ctx.actor)
    return {"ok": True, "sequenceId": args.sequence_id}


async def reset_sequence(ctx: ToolContext, args: SequenceIdArguments) -> Payload:
    sequence = await ctx.require_sequences().reset_sequence(
        args.sequence_id, actor=ctx.actor
    )
    return {"sequence": msgspec.to_builtins(sequence)}


class NextSequenceArguments(Arguments):
    name: Annotated[str, msgspec.Meta(min_length=1, max_length=120)]
    count: Annotated[int, msgspec.Meta(ge=1, le=1000)] = 1


async def next_sequence(ctx: ToolContext, args: NextSequenceArguments) -> Payload:
    items = await ctx.require_sequences().next_values(
        args.name, count=args.count, actor=ctx.actor
    )
    return {"items": [msgspec.to_builtins(item) for item in items]}


# Generated datasets


async def list_datasets(ctx: ToolContext, _: None) -> Payload:
    return {
        "datasets": [
            msgspec.to_builtins(item)
            for item in ctx.require_datasets().list_datasets(ctx.actor)
        ]
    }


class DatasetArguments(Arguments):
    dataset_id: DatasetId
    max_rows: Annotated[int, msgspec.Meta(ge=1, le=1000)] = 500


async def get_dataset(ctx: ToolContext, args: DatasetArguments) -> Payload:
    dataset = ctx.require_datasets().get_dataset(ctx.actor, args.dataset_id)
    result = msgspec.to_builtins(dataset)
    rows = result["rows"]
    result["rows"] = rows[: args.max_rows]
    return {"dataset": result, "truncated": len(rows) > args.max_rows}


class UpsertDatasetArguments(Arguments):
    id: Annotated[str, msgspec.Meta(min_length=1, max_length=128)]
    name: Annotated[str, msgspec.Meta(min_length=1, max_length=200)]
    source_kind: DatasetSourceKind
    source_run_id: str
    produced_at: str
    produced_by: str
    description: Annotated[str, msgspec.Meta(max_length=2000)] = ""
    source_link: str | None = None
    status: DatasetStatus = "completed"
    environment: str = ""
    row_count: Annotated[int, msgspec.Meta(ge=0)] = 0
    size_bytes: Annotated[int, msgspec.Meta(ge=0)] = 0
    is_snapshot: bool = False
    columns: Annotated[list[dict[str, Any]], msgspec.Meta(max_length=1000)] = []
    rows: Annotated[list[dict[str, Any]], msgspec.Meta(max_length=100_000)] = []


async def upsert_dataset(ctx: ToolContext, args: UpsertDatasetArguments) -> Payload:
    summary = await ctx.require_datasets().upsert_dataset(
        ctx.actor,
        DatasetSpec(
            id=args.id,
            name=args.name,
            description=args.description,
            source_kind=args.source_kind,
            source_run_id=args.source_run_id,
            source_link=args.source_link,
            status=args.status,
            produced_at=args.produced_at,
            produced_by=args.produced_by,
            environment=args.environment,
            row_count=args.row_count,
            column_count=len(args.columns),
            size_bytes=args.size_bytes,
            is_snapshot=args.is_snapshot,
            columns=args.columns,
            rows=args.rows,
        ),
    )
    return {"dataset": msgspec.to_builtins(summary)}


async def delete_dataset(ctx: ToolContext, args: DatasetArguments) -> Payload:
    await ctx.require_datasets().delete_dataset(ctx.actor, args.dataset_id)
    return {"ok": True, "datasetId": args.dataset_id}
