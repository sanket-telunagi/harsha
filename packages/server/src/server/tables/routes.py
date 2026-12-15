from typing import Annotated, Any

from litestar import Request, delete, get, patch, post
from litestar.handlers.base import BaseRouteHandler
from litestar.params import Parameter

from server.auth.actor import Actor
from server.auth.guards import require_actor, web_client_guard
from server.tables.schemas import (
    CaptureRecordsRequest,
    CaptureRecordsResponse,
    CreateRowRequest,
    DeleteRowsRequest,
    ExportTableRequest,
    ExportTableResponse,
    TableRowsPageResponse,
    TableRowSpec,
    UpdateRowRequest,
    UpdateTableMetaRequest,
    UpsertTableRequest,
    UserTableSpec,
)
from server.tables.service import TableService

TABLE_BODY_LIMIT = 8 * 1024 * 1024


def _svc(request: Request[Any, Any, Any]) -> TableService:
    return request.app.state.tables  # type: ignore[no-any-return]


def _actor(request: Request[Any, Any, Any]) -> Actor:
    return request.scope["state"]["actor"]  # type: ignore[no-any-return]


@get("/api/tables", guards=[web_client_guard, require_actor])
async def list_tables(
    request: Request[Any, Any, Any],
    include_rows: Annotated[bool, Parameter(query="include_rows")] = True,
) -> list[UserTableSpec]:
    return _svc(request).list_tables(_actor(request), include_rows=include_rows)


@get("/api/tables/{table_ref:str}", guards=[web_client_guard, require_actor])
async def get_table(
    request: Request[Any, Any, Any],
    table_ref: str,
    include_rows: Annotated[bool, Parameter(query="include_rows")] = True,
) -> UserTableSpec:
    return _svc(request).get_table(_actor(request), table_ref, include_rows=include_rows)


@get("/api/tables/{table_ref:str}/rows", guards=[web_client_guard, require_actor])
async def get_table_rows(
    request: Request[Any, Any, Any],
    table_ref: str,
    limit: Annotated[int, Parameter(query="limit")] = 50,
    offset: Annotated[int, Parameter(query="offset")] = 0,
    search: Annotated[str, Parameter(query="search")] = "",
    sort_col: Annotated[str | None, Parameter(query="sort_col")] = None,
    sort_dir: Annotated[str, Parameter(query="sort_dir")] = "desc",
) -> TableRowsPageResponse:
    return _svc(request).get_table_rows(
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
    guards=[web_client_guard, require_actor],
    request_max_body_size=TABLE_BODY_LIMIT,
)
async def create_table_row(
    request: Request[Any, Any, Any], table_ref: str, data: CreateRowRequest
) -> TableRowSpec:
    return await _svc(request).create_row(_actor(request), table_ref, data)


@patch(
    "/api/tables/{table_ref:str}/rows/{row_id:str}",
    guards=[web_client_guard, require_actor],
    request_max_body_size=TABLE_BODY_LIMIT,
)
async def update_table_row(
    request: Request[Any, Any, Any],
    table_ref: str,
    row_id: str,
    data: UpdateRowRequest,
) -> TableRowSpec:
    return await _svc(request).update_row(
        _actor(request), table_ref, row_id, cells=data.cells, notes=data.notes
    )


@post(
    "/api/tables/{table_ref:str}/rows/delete",
    guards=[web_client_guard, require_actor],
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
    guards=[web_client_guard, require_actor],
    request_max_body_size=TABLE_BODY_LIMIT,
)
async def update_table_meta(
    request: Request[Any, Any, Any], table_ref: str, data: UpdateTableMetaRequest
) -> UserTableSpec:
    return await _svc(request).update_table_meta(_actor(request), table_ref, data)


@post(
    "/api/tables",
    guards=[web_client_guard, require_actor],
    request_max_body_size=TABLE_BODY_LIMIT,
)
async def upsert_table(
    request: Request[Any, Any, Any], data: UpsertTableRequest
) -> UserTableSpec:
    return await _svc(request).upsert_table(_actor(request), data)


@post(
    "/api/tables/capture",
    guards=[web_client_guard, require_actor],
    request_max_body_size=TABLE_BODY_LIMIT,
)
async def capture_table_records(
    request: Request[Any, Any, Any], data: CaptureRecordsRequest
) -> CaptureRecordsResponse:
    return await _svc(request).capture_records(_actor(request), data)


@post(
    "/api/tables/{table_ref:str}/export",
    guards=[web_client_guard, require_actor],
    request_max_body_size=TABLE_BODY_LIMIT,
)
async def export_table_records(
    request: Request[Any, Any, Any], table_ref: str, data: ExportTableRequest
) -> ExportTableResponse:
    return _svc(request).export_table(_actor(request), table_ref, data)


@delete(
    "/api/tables/{table_id:str}",
    guards=[web_client_guard, require_actor],
    status_code=204,
)
async def delete_table(request: Request[Any, Any, Any], table_id: str) -> None:
    await _svc(request).delete_table(_actor(request), table_id)


table_handlers: tuple[BaseRouteHandler, ...] = (
    list_tables,
    get_table,
    get_table_rows,
    create_table_row,
    update_table_row,
    delete_table_rows,
    update_table_meta,
    upsert_table,
    capture_table_records,
    export_table_records,
    delete_table,
)
