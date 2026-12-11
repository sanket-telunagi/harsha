import contextlib
from typing import Any

import apsw
from litestar import Request, delete, get, post, put
from litestar.connection import ASGIConnection
from litestar.handlers.base import BaseRouteHandler
from litestar.params import FromPath, FromQuery

from server.api_client.schemas import (
    CollectionDetail,
    CollectionSummary,
    CreateCollectionRequest,
    CreateEnvironmentRequest,
    CreateRequestInput,
    DuplicateCollectionInput,
    DuplicateRequestInput,
    EnvironmentDetail,
    EnvironmentSummary,
    ExecuteRequestInput,
    ExecuteResponseOutput,
    HistoryDetailOutput,
    HistoryEntrySummary,
    MoveRequestInput,
    ReorderRequestsInput,
    RequestDetail,
    SaveEnvironmentSecretsRequest,
    ShareResourceRequest,
    UpdateCollectionRequest,
    UpdateEnvironmentRequest,
    UpdateRequestInput,
)
from server.api_client.service import ApiClientService
from server.auth.actor import Actor
from server.auth.guards import require_actor, web_client_guard
from server.auth.throttle import record_audit
from server.errors import TesterError

API_CLIENT_SCOPE = "api.client"
API_WRITE_SCOPE = "api.write"


def _token_scope(connection: ASGIConnection[Any, Any, Any, Any], scope: str) -> None:
    actor = connection.scope["state"].get("actor")
    if (
        isinstance(actor, Actor)
        and actor.credential == "access_token"
        and scope not in actor.scopes
    ):
        raise TesterError(
            "auth.insufficient_scope",
            f"This access token needs the {scope} scope.",
            403,
            {"required_scope": scope},
        )


def require_api_client_scope(
    connection: ASGIConnection[Any, Any, Any, Any], _: BaseRouteHandler
) -> None:
    _token_scope(connection, API_CLIENT_SCOPE)


def require_api_write_scope(
    connection: ASGIConnection[Any, Any, Any, Any], _: BaseRouteHandler
) -> None:
    _token_scope(connection, API_WRITE_SCOPE)


READ_GUARDS = [require_actor, require_api_client_scope]
WRITE_GUARDS = [
    web_client_guard,
    require_actor,
    require_api_client_scope,
    require_api_write_scope,
]

# Allow up to 32 MB for large collections, OpenAPI specs, and requests
API_CLIENT_BODY_LIMIT = 32 * 1024 * 1024


def _service(request: Request[Any, Any, Any]) -> tuple[Actor, ApiClientService, str]:
    state = request.scope["state"]
    svc = getattr(request.app.state, "api_client", None)
    if not isinstance(svc, ApiClientService):
        raise TesterError(
            "api_client.unavailable", "API client service is not ready.", 503
        )
    return state["actor"], svc, state["request_id"]


async def _audit(
    svc: ApiClientService,
    actor: Actor,
    action: str,
    request_id: str,
    details: dict[str, Any] | None = None,
) -> None:
    def _write(conn: apsw.Connection) -> None:
        record_audit(
            conn,
            action=action,
            outcome="success",
            request_id=request_id,
            actor_user_id=actor.user_id,
            team_id=actor.team_id,
            credential=actor.credential,
            details=details,
        )

    with contextlib.suppress(Exception):
        await svc.writer.execute_write(_write)


# --- COLLECTIONS ---


@get("/api/api-client/collections", guards=READ_GUARDS)
async def list_collections(request: Request[Any, Any, Any]) -> list[CollectionSummary]:
    actor, svc, _ = _service(request)
    return await svc.list_collections(actor)


@post(
    "/api/api-client/collections",
    guards=WRITE_GUARDS,
    status_code=201,
    request_max_body_size=API_CLIENT_BODY_LIMIT,
)
async def create_collection(
    request: Request[Any, Any, Any], data: CreateCollectionRequest
) -> CollectionDetail:
    actor, svc, req_id = _service(request)
    res = await svc.create_collection(actor, data)
    await _audit(
        svc,
        actor,
        "api_client.collection_created",
        req_id,
        {"id": res.summary.id, "name": res.summary.name},
    )
    return res


@get("/api/api-client/collections/{collection_id:str}", guards=READ_GUARDS)
async def get_collection(
    request: Request[Any, Any, Any], collection_id: FromPath[str]
) -> CollectionDetail:
    actor, svc, _ = _service(request)
    return await svc.get_collection_detail(actor, collection_id)


@put(
    "/api/api-client/collections/{collection_id:str}",
    guards=WRITE_GUARDS,
    request_max_body_size=API_CLIENT_BODY_LIMIT,
)
async def update_collection(
    request: Request[Any, Any, Any],
    collection_id: FromPath[str],
    data: UpdateCollectionRequest,
) -> CollectionDetail:
    actor, svc, req_id = _service(request)
    res = await svc.update_collection(actor, collection_id, data)
    await _audit(
        svc,
        actor,
        "api_client.collection_updated",
        req_id,
        {"id": collection_id, "revision": res.summary.revision},
    )
    return res


@put("/api/api-client/collections/{collection_id:str}/sharing", guards=WRITE_GUARDS)
async def share_collection(
    request: Request[Any, Any, Any],
    collection_id: FromPath[str],
    data: ShareResourceRequest,
) -> CollectionSummary:
    actor, svc, req_id = _service(request)
    res = await svc.share_collection(actor, collection_id, data)
    await _audit(
        svc,
        actor,
        "api_client.collection_shared",
        req_id,
        {"id": collection_id, "team_access": data.team_access},
    )
    return res


@post(
    "/api/api-client/collections/{collection_id:str}/duplicate",
    guards=WRITE_GUARDS,
    status_code=201,
    request_max_body_size=API_CLIENT_BODY_LIMIT,
)
async def duplicate_collection_route(
    request: Request[Any, Any, Any],
    collection_id: FromPath[str],
    data: DuplicateCollectionInput | None = None,
) -> CollectionDetail:
    actor, svc, req_id = _service(request)
    res = await svc.duplicate_collection(
        actor, collection_id, data or DuplicateCollectionInput()
    )
    await _audit(
        svc,
        actor,
        "api_client.collection_duplicated",
        req_id,
        {"source_id": collection_id, "id": res.summary.id},
    )
    return res


@delete(
    "/api/api-client/collections/{collection_id:str}",
    guards=WRITE_GUARDS,
    status_code=200,
)
async def delete_collection(
    request: Request[Any, Any, Any], collection_id: FromPath[str]
) -> dict[str, bool]:
    actor, svc, req_id = _service(request)
    await svc.delete_collection(actor, collection_id)
    await _audit(
        svc, actor, "api_client.collection_deleted", req_id, {"id": collection_id}
    )
    return {"ok": True}


# --- REQUESTS ---


@post(
    "/api/api-client/collections/{collection_id:str}/requests",
    guards=WRITE_GUARDS,
    status_code=201,
    request_max_body_size=API_CLIENT_BODY_LIMIT,
)
async def create_request(
    request: Request[Any, Any, Any],
    collection_id: FromPath[str],
    data: CreateRequestInput,
) -> RequestDetail:
    actor, svc, req_id = _service(request)
    res = await svc.create_request(actor, collection_id, data)
    await _audit(
        svc,
        actor,
        "api_client.request_created",
        req_id,
        {"id": res.summary.id, "collection_id": collection_id},
    )
    return res


@get("/api/api-client/requests/{request_id:str}", guards=READ_GUARDS)
async def get_request(
    request: Request[Any, Any, Any], request_id: FromPath[str]
) -> RequestDetail:
    actor, svc, _ = _service(request)
    return await svc.get_request_detail(actor, request_id)


@put(
    "/api/api-client/requests/{request_id:str}",
    guards=WRITE_GUARDS,
    request_max_body_size=API_CLIENT_BODY_LIMIT,
)
async def update_request(
    request: Request[Any, Any, Any], request_id: FromPath[str], data: UpdateRequestInput
) -> RequestDetail:
    actor, svc, req_id = _service(request)
    res = await svc.update_request(actor, request_id, data)
    await _audit(svc, actor, "api_client.request_updated", req_id, {"id": request_id})
    return res


@delete(
    "/api/api-client/requests/{request_id:str}", guards=WRITE_GUARDS, status_code=200
)
async def delete_request(
    request: Request[Any, Any, Any], request_id: FromPath[str]
) -> dict[str, bool]:
    actor, svc, req_id = _service(request)
    await svc.delete_request(actor, request_id)
    await _audit(svc, actor, "api_client.request_deleted", req_id, {"id": request_id})
    return {"ok": True}


@post(
    "/api/api-client/requests/{request_id:str}/duplicate",
    guards=WRITE_GUARDS,
    status_code=201,
    request_max_body_size=API_CLIENT_BODY_LIMIT,
)
async def duplicate_request_route(
    request: Request[Any, Any, Any],
    request_id: FromPath[str],
    data: DuplicateRequestInput | None = None,
) -> RequestDetail:
    actor, svc, req_id = _service(request)
    res = await svc.duplicate_request(actor, request_id, data or DuplicateRequestInput())
    await _audit(
        svc,
        actor,
        "api_client.request_duplicated",
        req_id,
        {
            "source_id": request_id,
            "id": res.summary.id,
            "target_collection_id": res.summary.collection_id,
        },
    )
    return res


@post(
    "/api/api-client/requests/{request_id:str}/move",
    guards=WRITE_GUARDS,
    status_code=200,
    request_max_body_size=API_CLIENT_BODY_LIMIT,
)
async def move_request_route(
    request: Request[Any, Any, Any],
    request_id: FromPath[str],
    data: MoveRequestInput,
) -> RequestDetail:
    actor, svc, req_id = _service(request)
    res = await svc.move_request(actor, request_id, data)
    await _audit(
        svc,
        actor,
        "api_client.request_moved",
        req_id,
        {"id": request_id, "target_collection_id": res.summary.collection_id},
    )
    return res


@put(
    "/api/api-client/collections/{collection_id:str}/reorder-requests",
    guards=WRITE_GUARDS,
    request_max_body_size=API_CLIENT_BODY_LIMIT,
)
async def reorder_requests_route(
    request: Request[Any, Any, Any],
    collection_id: FromPath[str],
    data: ReorderRequestsInput,
) -> CollectionDetail:
    actor, svc, req_id = _service(request)
    res = await svc.reorder_requests(actor, collection_id, data)
    await _audit(
        svc,
        actor,
        "api_client.requests_reordered",
        req_id,
        {"collection_id": collection_id, "count": len(data.request_ids)},
    )
    return res


# --- ENVIRONMENTS ---


@get("/api/api-client/environments", guards=READ_GUARDS)
async def list_environments(
    request: Request[Any, Any, Any],
) -> list[EnvironmentSummary]:
    actor, svc, _ = _service(request)
    return await svc.list_environments(actor)


@post(
    "/api/api-client/environments",
    guards=WRITE_GUARDS,
    status_code=201,
    request_max_body_size=API_CLIENT_BODY_LIMIT,
)
async def create_environment(
    request: Request[Any, Any, Any], data: CreateEnvironmentRequest
) -> EnvironmentDetail:
    actor, svc, req_id = _service(request)
    res = await svc.create_environment(actor, data)
    await _audit(
        svc,
        actor,
        "api_client.environment_created",
        req_id,
        {"id": res.summary.id, "name": res.summary.name},
    )
    return res


@get("/api/api-client/environments/{env_id:str}", guards=READ_GUARDS)
async def get_environment(
    request: Request[Any, Any, Any], env_id: FromPath[str]
) -> EnvironmentDetail:
    actor, svc, _ = _service(request)
    return await svc.get_environment_detail(actor, env_id)


@put(
    "/api/api-client/environments/{env_id:str}",
    guards=WRITE_GUARDS,
    request_max_body_size=API_CLIENT_BODY_LIMIT,
)
async def update_environment(
    request: Request[Any, Any, Any],
    env_id: FromPath[str],
    data: UpdateEnvironmentRequest,
) -> EnvironmentDetail:
    actor, svc, req_id = _service(request)
    res = await svc.update_environment(actor, env_id, data)
    await _audit(svc, actor, "api_client.environment_updated", req_id, {"id": env_id})
    return res


@put("/api/api-client/environments/{env_id:str}/sharing", guards=WRITE_GUARDS)
async def share_environment(
    request: Request[Any, Any, Any], env_id: FromPath[str], data: ShareResourceRequest
) -> EnvironmentSummary:
    actor, svc, req_id = _service(request)
    res = await svc.share_environment(actor, env_id, data)
    await _audit(
        svc,
        actor,
        "api_client.environment_shared",
        req_id,
        {"id": env_id, "team_access": data.team_access},
    )
    return res


@put(
    "/api/api-client/environments/{env_id:str}/secrets",
    guards=WRITE_GUARDS,
    request_max_body_size=API_CLIENT_BODY_LIMIT,
)
async def save_environment_secrets(
    request: Request[Any, Any, Any],
    env_id: FromPath[str],
    data: SaveEnvironmentSecretsRequest,
) -> EnvironmentDetail:
    actor, svc, req_id = _service(request)
    res = await svc.save_environment_secrets(actor, env_id, data)
    await _audit(
        svc, actor, "api_client.environment_secrets_saved", req_id, {"id": env_id}
    )
    return res


@delete(
    "/api/api-client/environments/{env_id:str}", guards=WRITE_GUARDS, status_code=200
)
async def delete_environment(
    request: Request[Any, Any, Any], env_id: FromPath[str]
) -> dict[str, bool]:
    actor, svc, req_id = _service(request)
    await svc.delete_environment(actor, env_id)
    await _audit(svc, actor, "api_client.environment_deleted", req_id, {"id": env_id})
    return {"ok": True}


# --- EXECUTION / DISPATCH ---


@post(
    "/api/api-client/send",
    guards=WRITE_GUARDS,
    status_code=200,
    request_max_body_size=API_CLIENT_BODY_LIMIT,
)
async def execute_request(
    request: Request[Any, Any, Any], data: ExecuteRequestInput
) -> ExecuteResponseOutput:
    actor, svc, req_id = _service(request)
    return await svc.execute(actor, data, req_id)


# --- HISTORY ---


@get("/api/api-client/history", guards=READ_GUARDS)
async def list_history(
    request: Request[Any, Any, Any],
    limit: FromQuery[int] = 50,
) -> list[HistoryEntrySummary]:
    actor, svc, _ = _service(request)
    return await svc.list_history(actor, limit=limit)


@get("/api/api-client/history/{history_id:str}", guards=READ_GUARDS)
async def get_history_detail(
    request: Request[Any, Any, Any], history_id: FromPath[str]
) -> HistoryDetailOutput:
    actor, svc, _ = _service(request)
    return await svc.get_history_detail(actor, history_id)


@delete("/api/api-client/history", guards=WRITE_GUARDS, status_code=200)
async def clear_all_history(request: Request[Any, Any, Any]) -> dict[str, bool]:
    actor, svc, req_id = _service(request)
    await svc.clear_history(actor)
    await _audit(svc, actor, "api_client.history_cleared", req_id, {})
    return {"ok": True}


@delete(
    "/api/api-client/history/{history_id:str}", guards=WRITE_GUARDS, status_code=200
)
async def delete_history_entry(
    request: Request[Any, Any, Any], history_id: FromPath[str]
) -> dict[str, bool]:
    actor, svc, req_id = _service(request)
    await svc.clear_history(actor, history_id=history_id)
    await _audit(svc, actor, "api_client.history_deleted", req_id, {"id": history_id})
    return {"ok": True}


api_client_handlers = [
    list_collections,
    create_collection,
    get_collection,
    update_collection,
    share_collection,
    duplicate_collection_route,
    delete_collection,
    create_request,
    get_request,
    update_request,
    delete_request,
    duplicate_request_route,
    move_request_route,
    reorder_requests_route,
    list_environments,
    create_environment,
    get_environment,
    update_environment,
    share_environment,
    save_environment_secrets,
    delete_environment,
    execute_request,
    list_history,
    get_history_detail,
    clear_all_history,
    delete_history_entry,
]
