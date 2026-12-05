from typing import Any

from litestar import Request, delete, get, post, put
from litestar.params import FromPath, FromQuery

from server.auth.actor import Actor
from server.auth.guards import require_actor, web_client_guard
from server.connections.schemas import (
    CancelQueryRequest,
    ConnectionQueryRequest,
    ConnectionQueryResponse,
    ConnectionResponse,
    ConnectionsResponse,
    ConnectionTestResponse,
    CreateConnectionRequest,
    OkResponse,
    RouteTargetsResponse,
    ShareConnectionRequest,
    TestConnectionRequest,
    UpdateConnectionRequest,
)
from server.connections.service import ConnectionService
from server.errors import TesterError
from server.workbook.routes import require_private_workbook_scope
from server.workbook.schemas import (
    PrivateWorkbookScriptsResponse,
    SavePrivateWorkbookScriptRequest,
    SavePrivateWorkbookScriptResponse,
    WorkbookSchemaResponse,
    WorkbookScriptItem,
)

BODY_LIMIT = 96 * 1024
READ_GUARDS = [require_actor, require_private_workbook_scope]
WRITE_GUARDS = [web_client_guard, require_actor, require_private_workbook_scope]


def _ctx(request: Request[Any, Any, Any]) -> tuple[Actor, ConnectionService, str]:
    state = request.scope["state"]
    service = getattr(request.app.state, "connections", None)
    if not isinstance(service, ConnectionService):
        raise TesterError(
            "connection.unavailable", "Database connections are not ready.", 503
        )
    return state["actor"], service, state["request_id"]


@get("/api/workbook/connections", guards=READ_GUARDS)
async def connections_list(request: Request[Any, Any, Any]) -> ConnectionsResponse:
    actor, service, _ = _ctx(request)
    return ConnectionsResponse(connections=service.list_views(actor))


@get("/api/workbook/connections/route-targets", guards=READ_GUARDS)
async def connections_route_targets(
    request: Request[Any, Any, Any],
) -> RouteTargetsResponse:
    actor, service, _ = _ctx(request)
    return RouteTargetsResponse(targets=service.route_targets(actor))


@post(
    "/api/workbook/connections",
    guards=WRITE_GUARDS,
    status_code=201,
    request_max_body_size=BODY_LIMIT,
)
async def connections_create(
    request: Request[Any, Any, Any], data: CreateConnectionRequest
) -> ConnectionResponse:
    actor, service, request_id = _ctx(request)
    return ConnectionResponse(connection=await service.create(actor, data, request_id))


@post(
    "/api/workbook/connections/test",
    guards=WRITE_GUARDS,
    status_code=200,
    request_max_body_size=BODY_LIMIT,
)
async def connections_test(
    request: Request[Any, Any, Any], data: TestConnectionRequest
) -> ConnectionTestResponse:
    actor, service, request_id = _ctx(request)
    return await service.test(actor, data, request_id)


@get("/api/workbook/connections/{connection_id:str}", guards=READ_GUARDS)
async def connections_get(
    request: Request[Any, Any, Any], connection_id: FromPath[str]
) -> ConnectionResponse:
    actor, service, _ = _ctx(request)
    return ConnectionResponse(connection=service.view(actor, connection_id))


@put(
    "/api/workbook/connections/{connection_id:str}",
    guards=WRITE_GUARDS,
    request_max_body_size=BODY_LIMIT,
)
async def connections_update(
    request: Request[Any, Any, Any],
    connection_id: FromPath[str],
    data: UpdateConnectionRequest,
) -> ConnectionResponse:
    actor, service, request_id = _ctx(request)
    return ConnectionResponse(
        connection=await service.update(actor, connection_id, data, request_id)
    )


@delete(
    "/api/workbook/connections/{connection_id:str}",
    guards=WRITE_GUARDS,
    status_code=200,
)
async def connections_delete(
    request: Request[Any, Any, Any], connection_id: FromPath[str]
) -> OkResponse:
    actor, service, request_id = _ctx(request)
    await service.delete(actor, connection_id, request_id)
    return OkResponse()


@put(
    "/api/workbook/connections/{connection_id:str}/sharing",
    guards=WRITE_GUARDS,
    request_max_body_size=BODY_LIMIT,
)
async def connections_share(
    request: Request[Any, Any, Any],
    connection_id: FromPath[str],
    data: ShareConnectionRequest,
) -> ConnectionResponse:
    actor, service, request_id = _ctx(request)
    return ConnectionResponse(
        connection=await service.share(actor, connection_id, data, request_id)
    )


@get("/api/workbook/connections/{connection_id:str}/schema", guards=READ_GUARDS)
async def connections_schema(
    request: Request[Any, Any, Any],
    connection_id: FromPath[str],
    service: FromQuery[str] = "query",
    refresh: FromQuery[bool] = False,
) -> WorkbookSchemaResponse:
    actor, connections, request_id = _ctx(request)
    if service not in ("query", "analytics"):
        raise TesterError(
            "connection.invalid_request", "Unknown service.", 400, {"service": service}
        )
    return await connections.schema(
        actor,
        connection_id,
        "analytics" if service == "analytics" else "query",
        request_id,
        refresh=refresh,
    )


@post(
    "/api/workbook/connections/{connection_id:str}/query",
    guards=WRITE_GUARDS,
    status_code=200,
    request_max_body_size=BODY_LIMIT,
)
async def connections_query(
    request: Request[Any, Any, Any],
    connection_id: FromPath[str],
    data: ConnectionQueryRequest,
) -> ConnectionQueryResponse:
    actor, service, request_id = _ctx(request)
    return await service.query(actor, connection_id, data, request_id)


@post(
    "/api/workbook/connections/{connection_id:str}/cancel",
    guards=WRITE_GUARDS,
    status_code=200,
)
async def connections_cancel(
    request: Request[Any, Any, Any],
    connection_id: FromPath[str],
    data: CancelQueryRequest,
) -> OkResponse:
    actor, service, _ = _ctx(request)
    return OkResponse(ok=await service.cancel(actor, connection_id, data))


@get("/api/workbook/connections/{connection_id:str}/scripts", guards=READ_GUARDS)
async def connections_scripts(
    request: Request[Any, Any, Any], connection_id: FromPath[str]
) -> PrivateWorkbookScriptsResponse:
    actor, service, _ = _ctx(request)
    return PrivateWorkbookScriptsResponse(
        scripts=[
            WorkbookScriptItem(
                id=item.id,
                title=item.title,
                sql_text=item.sql_text,
                updated_at=item.updated_at,
            )
            for item in service.scripts(actor, connection_id)
        ]
    )


@post(
    "/api/workbook/connections/{connection_id:str}/scripts",
    guards=WRITE_GUARDS,
    status_code=200,
    request_max_body_size=BODY_LIMIT,
)
async def connections_scripts_save(
    request: Request[Any, Any, Any],
    connection_id: FromPath[str],
    data: SavePrivateWorkbookScriptRequest,
) -> SavePrivateWorkbookScriptResponse:
    actor, service, _ = _ctx(request)
    saved = await service.save_script(
        actor, connection_id, data.id, data.title, data.sql_text
    )
    return SavePrivateWorkbookScriptResponse(
        script=WorkbookScriptItem(
            id=saved.id,
            title=saved.title,
            sql_text=saved.sql_text,
            updated_at=saved.updated_at,
        )
    )


connection_handlers = [
    connections_list,
    connections_route_targets,
    connections_create,
    connections_test,
    connections_get,
    connections_update,
    connections_delete,
    connections_share,
    connections_schema,
    connections_query,
    connections_cancel,
    connections_scripts,
    connections_scripts_save,
]
