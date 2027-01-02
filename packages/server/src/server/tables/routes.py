import asyncio
from typing import Annotated, Any

from litestar import Request, delete, get, patch, post, put
from litestar.handlers.base import BaseRouteHandler
from litestar.params import Parameter

from server.auth.actor import Actor
from server.auth.guards import require_actor, require_token_scope, web_client_guard
from server.tables.schemas import (
    CaptureRecordsRequest,
    CaptureRecordsResponse,
    CreateRowRequest,
    DeleteRowsRequest,
    ExportTableRequest,
    ExportTableResponse,
    GrantTableShareRequest,
    PatchColumnRequest,
    PatchViewRequest,
    ReorderColumnsRequest,
    TableColumnSpec,
    TableRowsPageResponse,
    TableRowSpec,
    TableShareableUserView,
    TableShareView,
    UpdateRowRequest,
    UpdateTableMetaRequest,
    UpdateTableSharingRequest,
    UpsertTableRequest,
    UserTableSpec,
)
from server.tables.service import TableService

READ_GUARDS = [web_client_guard, require_actor, require_token_scope("tables.read")]
WRITE_GUARDS = [web_client_guard, require_actor, require_token_scope("tables.write")]

TABLE_BODY_LIMIT = 8 * 1024 * 1024


def _svc(request: Request[Any, Any, Any]) -> TableService:
    return request.app.state.tables  # type: ignore[no-any-return]


def _actor(request: Request[Any, Any, Any]) -> Actor:
    return request.scope["state"]["actor"]  # type: ignore[no-any-return]


def _request_id(request: Request[Any, Any, Any]) -> str:
    return str(request.scope["state"].get("request_id", ""))


@get("/api/tables", guards=READ_GUARDS)
async def list_tables(
    request: Request[Any, Any, Any],
    include_rows: Annotated[bool, Parameter(query="include_rows")] = True,
) -> list[UserTableSpec]:
    return await asyncio.to_thread(
        _svc(request).list_tables, _actor(request), include_rows=include_rows
    )


@get("/api/tables/share-users", guards=READ_GUARDS)
async def search_table_share_users(
    request: Request[Any, Any, Any],
    q: Annotated[str, Parameter(query="q")] = "",
) -> list[TableShareableUserView]:
    return await asyncio.to_thread(
        _svc(request).search_shareable_users, _actor(request), query=q
    )


@get("/api/tables/{table_ref:str}", guards=READ_GUARDS)
async def get_table(
    request: Request[Any, Any, Any],
    table_ref: str,
    include_rows: Annotated[bool, Parameter(query="include_rows")] = True,
) -> UserTableSpec:
    return await asyncio.to_thread(
        _svc(request).get_table,
        _actor(request),
        table_ref,
        include_rows=include_rows,
    )


@get("/api/tables/{table_ref:str}/rows", guards=READ_GUARDS)
async def get_table_rows(
    request: Request[Any, Any, Any],
    table_ref: str,
    limit: Annotated[int, Parameter(query="limit")] = 50,
    offset: Annotated[int, Parameter(query="offset")] = 0,
    search: Annotated[str, Parameter(query="search")] = "",
    sort_col: Annotated[str | None, Parameter(query="sort_col")] = None,
    sort_dir: Annotated[str, Parameter(query="sort_dir")] = "desc",
) -> TableRowsPageResponse:
    return await asyncio.to_thread(
        _svc(request).get_table_rows,
        _actor(request),
        table_ref,
        limit=limit,
        offset=offset,
        search=search,
        sort_col=sort_col,
        sort_dir=sort_dir,
    )


@post(
    "/api/tables/{table_ref:str}/rows",
    guards=WRITE_GUARDS,
    request_max_body_size=TABLE_BODY_LIMIT,
)
async def create_table_row(
    request: Request[Any, Any, Any], table_ref: str, data: CreateRowRequest
) -> TableRowSpec:
    return await _svc(request).create_row(_actor(request), table_ref, data)


@patch(
    "/api/tables/{table_ref:str}/rows/{row_id:str}",
    guards=WRITE_GUARDS,
    request_max_body_size=TABLE_BODY_LIMIT,
)
async def update_table_row(
    request: Request[Any, Any, Any],
    table_ref: str,
    row_id: str,
    data: UpdateRowRequest,
) -> TableRowSpec:
    return await _svc(request).update_row(
        _actor(request),
        table_ref,
        row_id,
        cells=data.cells,
        notes=data.notes,
        meta=data.meta,
    )


@post(
    "/api/tables/{table_ref:str}/columns",
    guards=WRITE_GUARDS,
    request_max_body_size=TABLE_BODY_LIMIT,
)
async def add_table_column(
    request: Request[Any, Any, Any], table_ref: str, data: TableColumnSpec
) -> UserTableSpec:
    return await _svc(request).add_column(_actor(request), table_ref, data)


@patch(
    "/api/tables/{table_ref:str}/columns/{col_id:str}",
    guards=WRITE_GUARDS,
    request_max_body_size=TABLE_BODY_LIMIT,
)
async def patch_table_column(
    request: Request[Any, Any, Any],
    table_ref: str,
    col_id: str,
    data: PatchColumnRequest,
) -> TableColumnSpec:
    patch_dict = {
        k: v
        for k, v in (
            ("name", data.name),
            ("type", data.type),
            ("width", data.width),
            ("options", data.options),
            ("config", data.config),
        )
        if v is not None
    }
    return await _svc(request).patch_column(_actor(request), table_ref, col_id, patch_dict)


@put(
    "/api/tables/{table_ref:str}/columns/order",
    guards=WRITE_GUARDS,
    request_max_body_size=TABLE_BODY_LIMIT,
)
async def reorder_table_columns(
    request: Request[Any, Any, Any], table_ref: str, data: ReorderColumnsRequest
) -> list[TableColumnSpec]:
    return await _svc(request).reorder_columns(_actor(request), table_ref, data.column_ids)


@delete(
    "/api/tables/{table_ref:str}/columns/{col_id:str}",
    guards=WRITE_GUARDS,
    status_code=204,
)
async def delete_table_column(
    request: Request[Any, Any, Any], table_ref: str, col_id: str
) -> None:
    await _svc(request).delete_column(_actor(request), table_ref, col_id)


@patch(
    "/api/tables/{table_ref:str}/views/{view_id:str}",
    guards=WRITE_GUARDS,
    request_max_body_size=TABLE_BODY_LIMIT,
)
async def patch_table_view(
    request: Request[Any, Any, Any],
    table_ref: str,
    view_id: str,
    data: PatchViewRequest,
) -> dict[str, Any]:
    return await _svc(request).patch_view(_actor(request), table_ref, view_id, data.patch)


@post(
    "/api/tables/{table_ref:str}/rows/delete",
    guards=WRITE_GUARDS,
    request_max_body_size=TABLE_BODY_LIMIT,
    status_code=200,
)
async def delete_table_rows(
    request: Request[Any, Any, Any], table_ref: str, data: DeleteRowsRequest
) -> dict[str, int]:
    deleted = await _svc(request).delete_rows(_actor(request), table_ref, data)
    return {"deleted": deleted}


@patch(
    "/api/tables/{table_ref:str}/meta",
    guards=WRITE_GUARDS,
    request_max_body_size=TABLE_BODY_LIMIT,
)
async def update_table_meta(
    request: Request[Any, Any, Any], table_ref: str, data: UpdateTableMetaRequest
) -> UserTableSpec:
    return await _svc(request).update_table_meta(_actor(request), table_ref, data)


@post(
    "/api/tables",
    guards=WRITE_GUARDS,
    request_max_body_size=TABLE_BODY_LIMIT,
)
async def upsert_table(
    request: Request[Any, Any, Any], data: UpsertTableRequest
) -> UserTableSpec:
    return await _svc(request).upsert_table(_actor(request), data)


@post(
    "/api/tables/capture",
    guards=WRITE_GUARDS,
    request_max_body_size=TABLE_BODY_LIMIT,
)
async def capture_table_records(
    request: Request[Any, Any, Any], data: CaptureRecordsRequest
) -> CaptureRecordsResponse:
    return await _svc(request).capture_records(_actor(request), data)


@post(
    "/api/tables/{table_ref:str}/export",
    guards=READ_GUARDS,
    request_max_body_size=TABLE_BODY_LIMIT,
)
async def export_table_records(
    request: Request[Any, Any, Any], table_ref: str, data: ExportTableRequest
) -> ExportTableResponse:
    return await asyncio.to_thread(
        _svc(request).export_table, _actor(request), table_ref, data
    )


@put(
    "/api/tables/{table_ref:str}/sharing",
    guards=WRITE_GUARDS,
    request_max_body_size=TABLE_BODY_LIMIT,
)
async def update_table_sharing(
    request: Request[Any, Any, Any],
    table_ref: str,
    data: UpdateTableSharingRequest,
) -> UserTableSpec:
    return await _svc(request).update_sharing(
        _actor(request), table_ref, data, request_id=_request_id(request)
    )


@get("/api/tables/{table_ref:str}/shares", guards=READ_GUARDS)
async def list_table_shares(
    request: Request[Any, Any, Any], table_ref: str
) -> list[TableShareView]:
    return _svc(request).list_shares(_actor(request), table_ref)


@post(
    "/api/tables/{table_ref:str}/shares",
    guards=WRITE_GUARDS,
    status_code=200,
    request_max_body_size=TABLE_BODY_LIMIT,
)
async def grant_table_share(
    request: Request[Any, Any, Any],
    table_ref: str,
    data: GrantTableShareRequest,
) -> list[TableShareView]:
    return await _svc(request).grant_share(
        _actor(request), table_ref, data, request_id=_request_id(request)
    )


@delete(
    "/api/tables/{table_ref:str}/shares/{user_id:str}",
    guards=WRITE_GUARDS,
    status_code=200,
)
async def revoke_table_share(
    request: Request[Any, Any, Any], table_ref: str, user_id: str
) -> list[TableShareView]:
    return await _svc(request).revoke_share(
        _actor(request), table_ref, user_id, request_id=_request_id(request)
    )


@delete(
    "/api/tables/{table_id:str}",
    guards=WRITE_GUARDS,
    status_code=204,
)
async def delete_table(request: Request[Any, Any, Any], table_id: str) -> None:
    await _svc(request).delete_table(_actor(request), table_id)


table_handlers: tuple[BaseRouteHandler, ...] = (
    list_tables,
    search_table_share_users,
    get_table,
    get_table_rows,
    create_table_row,
    update_table_row,
    delete_table_rows,
    add_table_column,
    patch_table_column,
    reorder_table_columns,
    delete_table_column,
    patch_table_view,
    update_table_meta,
    update_table_sharing,
    list_table_shares,
    grant_table_share,
    revoke_table_share,
    upsert_table,
    capture_table_records,
    export_table_records,
    delete_table,
)
