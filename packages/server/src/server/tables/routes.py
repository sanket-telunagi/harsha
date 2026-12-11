from typing import Any

from litestar import Request, delete, get, post
from litestar.handlers.base import BaseRouteHandler

from server.auth.actor import Actor
from server.auth.guards import require_actor, web_client_guard
from server.tables.schemas import (
    CaptureRecordsRequest,
    CaptureRecordsResponse,
    ExportTableRequest,
    ExportTableResponse,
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
async def list_tables(request: Request[Any, Any, Any]) -> list[UserTableSpec]:
    return _svc(request).list_tables(_actor(request))


@get("/api/tables/{table_ref:str}", guards=[web_client_guard, require_actor])
async def get_table(request: Request[Any, Any, Any], table_ref: str) -> UserTableSpec:
    return _svc(request).get_table(_actor(request), table_ref)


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
    upsert_table,
    capture_table_records,
    export_table_records,
    delete_table,
)
