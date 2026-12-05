from typing import Annotated, Any

from litestar import Request, delete, get, post, put
from litestar.params import FromPath, FromQuery, Parameter

from server.api_studio.history import HistoryService
from server.api_studio.schemas import (
    CreateWorkspaceRequest,
    HistoryDetail,
    HistoryResponse,
    OkResponse,
    SaveSecretsRequest,
    ShareWorkspaceRequest,
    UpdateWorkspaceRequest,
    WorkspaceResponse,
    WorkspacesResponse,
    WorkspaceSummaryResponse,
)
from server.api_studio.service import WorkspaceService
from server.auth.actor import Actor
from server.errors import TesterError
from server.proxy.routes import CHANGE_GUARDS, READ_GUARDS, WRITE_GUARDS

BODY_LIMIT = 10 * 1024 * 1024
SECRETS_BODY_LIMIT = 1024 * 1024
BASE = "/api/api-studio/workspaces"


def _ctx(request: Request[Any, Any, Any]) -> tuple[Actor, WorkspaceService, str]:
    state = request.scope["state"]
    service = getattr(request.app.state, "api_workspaces", None)
    if not isinstance(service, WorkspaceService):
        raise TesterError("api_studio.unavailable", "API Studio is not ready.", 503)
    return state["actor"], service, state["request_id"]


def _history(request: Request[Any, Any, Any]) -> tuple[Actor, HistoryService]:
    service = getattr(request.app.state, "api_history", None)
    if not isinstance(service, HistoryService):
        raise TesterError("api_studio.unavailable", "API Studio is not ready.", 503)
    return request.scope["state"]["actor"], service


@get(BASE, guards=READ_GUARDS)
async def workspaces_list(request: Request[Any, Any, Any]) -> WorkspacesResponse:
    actor, service, _ = _ctx(request)
    return WorkspacesResponse(workspaces=service.visible(actor))


@post(BASE, guards=CHANGE_GUARDS, status_code=201, request_max_body_size=BODY_LIMIT)
async def workspaces_create(
    request: Request[Any, Any, Any], data: CreateWorkspaceRequest
) -> WorkspaceResponse:
    actor, service, request_id = _ctx(request)
    return await service.create(actor, data, request_id)


@get(f"{BASE}/{{workspace_id:str}}", guards=READ_GUARDS)
async def workspaces_get(
    request: Request[Any, Any, Any], workspace_id: FromPath[str]
) -> WorkspaceResponse:
    actor, service, _ = _ctx(request)
    return service.get(actor, workspace_id)


@put(
    f"{BASE}/{{workspace_id:str}}",
    guards=CHANGE_GUARDS,
    request_max_body_size=BODY_LIMIT,
)
async def workspaces_update(
    request: Request[Any, Any, Any],
    workspace_id: FromPath[str],
    data: UpdateWorkspaceRequest,
) -> WorkspaceResponse:
    actor, service, request_id = _ctx(request)
    return await service.update(actor, workspace_id, data, request_id)


@put(
    f"{BASE}/{{workspace_id:str}}/secrets",
    guards=CHANGE_GUARDS,
    request_max_body_size=SECRETS_BODY_LIMIT,
)
async def workspaces_secrets(
    request: Request[Any, Any, Any],
    workspace_id: FromPath[str],
    data: SaveSecretsRequest,
) -> OkResponse:
    actor, service, _ = _ctx(request)
    await service.save_secrets(actor, workspace_id, data.values)
    return OkResponse()


@put(f"{BASE}/{{workspace_id:str}}/sharing", guards=CHANGE_GUARDS)
async def workspaces_share(
    request: Request[Any, Any, Any],
    workspace_id: FromPath[str],
    data: ShareWorkspaceRequest,
) -> WorkspaceSummaryResponse:
    actor, service, request_id = _ctx(request)
    return WorkspaceSummaryResponse(
        workspace=await service.share(actor, workspace_id, data.team_access, request_id)
    )


@delete(f"{BASE}/{{workspace_id:str}}", guards=CHANGE_GUARDS, status_code=200)
async def workspaces_delete(
    request: Request[Any, Any, Any], workspace_id: FromPath[str]
) -> OkResponse:
    actor, service, request_id = _ctx(request)
    await service.delete(actor, workspace_id, request_id)
    return OkResponse()


@get(f"{BASE}/{{workspace_id:str}}/history", guards=READ_GUARDS)
async def workspaces_history(
    request: Request[Any, Any, Any],
    workspace_id: FromPath[str],
    operation_key: Annotated[str | None, Parameter(query="operationKey")] = None,
    limit: FromQuery[int] = 50,
) -> HistoryResponse:
    actor, history = _history(request)
    return HistoryResponse(
        entries=history.entries(
            actor, workspace_id, operation_key=operation_key or None, limit=limit
        )
    )


@get(f"{BASE}/{{workspace_id:str}}/history/{{entry_id:str}}", guards=READ_GUARDS)
async def workspaces_history_entry(
    request: Request[Any, Any, Any],
    workspace_id: FromPath[str],
    entry_id: FromPath[str],
) -> HistoryDetail:
    actor, history = _history(request)
    return history.get(actor, workspace_id, entry_id)


@delete(f"{BASE}/{{workspace_id:str}}/history", guards=WRITE_GUARDS, status_code=200)
async def workspaces_history_clear(
    request: Request[Any, Any, Any], workspace_id: FromPath[str]
) -> OkResponse:
    actor, history = _history(request)
    await history.clear(actor, workspace_id)
    return OkResponse()


@delete(
    f"{BASE}/{{workspace_id:str}}/history/{{entry_id:str}}",
    guards=WRITE_GUARDS,
    status_code=200,
)
async def workspaces_history_delete(
    request: Request[Any, Any, Any],
    workspace_id: FromPath[str],
    entry_id: FromPath[str],
) -> OkResponse:
    actor, history = _history(request)
    return OkResponse(ok=await history.clear(actor, workspace_id, entry_id) > 0)


workspace_handlers = [
    workspaces_list,
    workspaces_create,
    workspaces_get,
    workspaces_update,
    workspaces_secrets,
    workspaces_share,
    workspaces_delete,
    workspaces_history,
    workspaces_history_entry,
    workspaces_history_clear,
    workspaces_history_delete,
]
