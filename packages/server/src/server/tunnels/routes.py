from typing import Any, Literal

import msgspec
from litestar import Request, delete, get, patch, post, put
from litestar.connection import ASGIConnection
from litestar.handlers.base import BaseRouteHandler
from litestar.params import FromPath, FromQuery

from server.auth.actor import Actor
from server.auth.guards import require_actor, require_session_actor, web_client_guard
from server.errors import TesterError
from server.tunnels.schemas import (
    AccessRequestCreate,
    AccessRequestResponse,
    AccessRequestsResponse,
    BastionConfigResponse,
    ConnectionCheckRequest,
    ConnectionCheckResponse,
    CreateTunnelRequest,
    HopCredentialRequest,
    HostKeyApproveRequest,
    OkResponse,
    ProbeRequest,
    ProbeResponse,
    ReviewRequest,
    ShareRequest,
    StoredCheckRequest,
    TargetAccessResponse,
    TargetCredentialRequest,
    TargetInput,
    TargetResponse,
    TunnelResponse,
    TunnelsResponse,
    TunnelStatusView,
    UpdateTargetRequest,
    UpdateTunnelRequest,
    UserGrantRequest,
    UserTargetsResponse,
)
from server.tunnels.service import TunnelService

SECRET_BODY_LIMIT = 96 * 1024
SESSION_GUARDS = [require_actor, require_session_actor]
SESSION_WRITE_GUARDS = [web_client_guard, require_actor, require_session_actor]


def require_tunnel_scope(
    connection: ASGIConnection[Any, Any, Any, Any], _: BaseRouteHandler
) -> None:
    actor = connection.scope["state"].get("actor")
    if (
        isinstance(actor, Actor)
        and actor.credential == "access_token"
        and "tunnel.use" not in actor.scopes
    ):
        raise TesterError(
            "auth.forbidden", "The tunnel.use token scope is required.", 403
        )


def _ctx(request: Request[Any, Any, Any]) -> tuple[Actor, TunnelService, str]:
    state = request.scope["state"]
    service = getattr(request.app.state, "tunnels", None)
    if not isinstance(service, TunnelService):
        raise TesterError(
            "tunnel.supervisor_unavailable",
            "Tunnels are unavailable because another Tester process owns the tunnel supervisor.",
            503,
        )
    return state["actor"], service, state["request_id"]


def _access(value: str) -> Literal["read", "write"]:
    if value not in ("read", "write"):
        raise TesterError("tunnel.not_found", "Unknown access level.", 404)
    return "write" if value == "write" else "read"


@post(
    "/api/tunnels/check",
    guards=SESSION_WRITE_GUARDS,
    status_code=200,
    request_max_body_size=SECRET_BODY_LIMIT,
)
async def tunnels_check(
    request: Request[Any, Any, Any], data: ConnectionCheckRequest
) -> ConnectionCheckResponse:
    actor, service, _ = _ctx(request)
    return await service.check_connection(actor, data)


@get("/api/tunnels", guards=SESSION_GUARDS)
async def tunnels_list(request: Request[Any, Any, Any]) -> TunnelsResponse:
    actor, service, _ = _ctx(request)
    return service.list_tunnels(actor)


@post(
    "/api/tunnels",
    guards=SESSION_WRITE_GUARDS,
    status_code=201,
    request_max_body_size=SECRET_BODY_LIMIT,
)
async def tunnels_create(
    request: Request[Any, Any, Any], data: CreateTunnelRequest
) -> TunnelResponse:
    actor, service, request_id = _ctx(request)
    return TunnelResponse(tunnel=await service.create_tunnel(actor, data, request_id))


@get("/api/tunnels/{tunnel_id:str}", guards=SESSION_GUARDS)
async def tunnels_get(
    request: Request[Any, Any, Any], tunnel_id: FromPath[str]
) -> TunnelResponse:
    actor, service, _ = _ctx(request)
    return TunnelResponse(tunnel=service.get_tunnel_view(actor, tunnel_id))


@patch("/api/tunnels/{tunnel_id:str}", guards=SESSION_WRITE_GUARDS)
async def tunnels_update(
    request: Request[Any, Any, Any], tunnel_id: FromPath[str], data: UpdateTunnelRequest
) -> TunnelResponse:
    actor, service, request_id = _ctx(request)
    return TunnelResponse(
        tunnel=await service.update_tunnel(actor, tunnel_id, data, request_id)
    )


@delete("/api/tunnels/{tunnel_id:str}", guards=SESSION_WRITE_GUARDS, status_code=200)
async def tunnels_delete(
    request: Request[Any, Any, Any], tunnel_id: FromPath[str]
) -> OkResponse:
    actor, service, request_id = _ctx(request)
    await service.delete_tunnel(actor, tunnel_id, request_id)
    return OkResponse()


@post(
    "/api/tunnels/{tunnel_id:str}/check",
    guards=SESSION_WRITE_GUARDS,
    status_code=200,
)
async def tunnels_check_stored(
    request: Request[Any, Any, Any], tunnel_id: FromPath[str], data: StoredCheckRequest
) -> ConnectionCheckResponse:
    actor, service, _ = _ctx(request)
    return await service.check_stored(actor, tunnel_id, data)


@post(
    "/api/tunnels/{tunnel_id:str}/retry", guards=SESSION_WRITE_GUARDS, status_code=200
)
async def tunnels_retry(
    request: Request[Any, Any, Any], tunnel_id: FromPath[str]
) -> TunnelResponse:
    actor, service, _ = _ctx(request)
    return TunnelResponse(tunnel=await service.retry_tunnel(actor, tunnel_id))


@get("/api/tunnels/{tunnel_id:str}/status", guards=SESSION_GUARDS)
async def tunnels_status(
    request: Request[Any, Any, Any], tunnel_id: FromPath[str]
) -> TunnelStatusView:
    actor, service, _ = _ctx(request)
    return service.get_tunnel_view(actor, tunnel_id).status


@get("/api/tunnels/{tunnel_id:str}/bastion-config", guards=SESSION_GUARDS)
async def tunnels_bastion_config(
    request: Request[Any, Any, Any], tunnel_id: FromPath[str]
) -> BastionConfigResponse:
    actor, service, _ = _ctx(request)
    return service.bastion_config(actor, tunnel_id)


@put(
    "/api/tunnels/{tunnel_id:str}/hops/{position:int}/credential",
    guards=SESSION_WRITE_GUARDS,
    request_max_body_size=SECRET_BODY_LIMIT,
)
async def tunnels_hop_credential(
    request: Request[Any, Any, Any],
    tunnel_id: FromPath[str],
    position: FromPath[int],
    data: HopCredentialRequest,
) -> TunnelResponse:
    actor, service, request_id = _ctx(request)
    return TunnelResponse(
        tunnel=await service.replace_hop_credential(
            actor, tunnel_id, position, data, request_id
        )
    )


@post(
    "/api/tunnels/{tunnel_id:str}/hops/{position:int}/host-key",
    guards=SESSION_WRITE_GUARDS,
    status_code=200,
)
async def tunnels_hop_host_key(
    request: Request[Any, Any, Any],
    tunnel_id: FromPath[str],
    position: FromPath[int],
    data: HostKeyApproveRequest,
) -> TunnelResponse:
    actor, service, request_id = _ctx(request)
    return TunnelResponse(
        tunnel=await service.approve_host_key(
            actor, tunnel_id, position, data, request_id
        )
    )


@post(
    "/api/tunnels/{tunnel_id:str}/targets", guards=SESSION_WRITE_GUARDS, status_code=201
)
async def tunnel_targets_create(
    request: Request[Any, Any, Any], tunnel_id: FromPath[str], data: TargetInput
) -> TargetResponse:
    actor, service, request_id = _ctx(request)
    return TargetResponse(
        target=await service.create_target(actor, tunnel_id, data, request_id)
    )


@patch("/api/tunnel-targets/{target_id:str}", guards=SESSION_WRITE_GUARDS)
async def tunnel_targets_update(
    request: Request[Any, Any, Any], target_id: FromPath[str], data: UpdateTargetRequest
) -> TargetResponse:
    actor, service, request_id = _ctx(request)
    return TargetResponse(
        target=await service.update_target(actor, target_id, data, request_id)
    )


@delete(
    "/api/tunnel-targets/{target_id:str}", guards=SESSION_WRITE_GUARDS, status_code=200
)
async def tunnel_targets_delete(
    request: Request[Any, Any, Any], target_id: FromPath[str]
) -> OkResponse:
    actor, service, request_id = _ctx(request)
    await service.delete_target(actor, target_id, request_id)
    return OkResponse()


@put(
    "/api/tunnel-targets/{target_id:str}/credentials/{access:str}",
    guards=SESSION_WRITE_GUARDS,
)
async def tunnel_target_credential_put(
    request: Request[Any, Any, Any],
    target_id: FromPath[str],
    access: FromPath[str],
    data: TargetCredentialRequest,
) -> TargetResponse:
    actor, service, request_id = _ctx(request)
    return TargetResponse(
        target=await service.set_target_credential(
            actor, target_id, _access(access), data, request_id
        )
    )


@delete(
    "/api/tunnel-targets/{target_id:str}/credentials/{access:str}",
    guards=SESSION_WRITE_GUARDS,
    status_code=200,
)
async def tunnel_target_credential_delete(
    request: Request[Any, Any, Any], target_id: FromPath[str], access: FromPath[str]
) -> TargetResponse:
    actor, service, request_id = _ctx(request)
    return TargetResponse(
        target=await service.delete_target_credential(
            actor, target_id, _access(access), request_id
        )
    )


@get("/api/tunnel-targets/{target_id:str}/access", guards=SESSION_GUARDS)
async def tunnel_target_access(
    request: Request[Any, Any, Any], target_id: FromPath[str]
) -> TargetAccessResponse:
    actor, service, _ = _ctx(request)
    return service.target_access(actor, target_id)


@put(
    "/api/tunnel-targets/{target_id:str}/shares/{team_id:str}",
    guards=SESSION_WRITE_GUARDS,
)
async def tunnel_target_share_put(
    request: Request[Any, Any, Any],
    target_id: FromPath[str],
    team_id: FromPath[str],
    data: ShareRequest,
) -> TargetAccessResponse:
    actor, service, request_id = _ctx(request)
    return await service.put_share(actor, target_id, team_id, data, request_id)


@delete(
    "/api/tunnel-targets/{target_id:str}/shares/{team_id:str}",
    guards=SESSION_WRITE_GUARDS,
    status_code=200,
)
async def tunnel_target_share_delete(
    request: Request[Any, Any, Any], target_id: FromPath[str], team_id: FromPath[str]
) -> TargetAccessResponse:
    actor, service, request_id = _ctx(request)
    return await service.delete_share(actor, target_id, team_id, request_id)


@post(
    "/api/tunnel-targets/{target_id:str}/user-grants",
    guards=SESSION_WRITE_GUARDS,
    status_code=200,
)
async def tunnel_target_grant_add(
    request: Request[Any, Any, Any], target_id: FromPath[str], data: UserGrantRequest
) -> TargetAccessResponse:
    actor, service, request_id = _ctx(request)
    return await service.add_user_grant(actor, target_id, data, request_id)


@delete(
    "/api/tunnel-targets/{target_id:str}/user-grants/{user_id:str}",
    guards=SESSION_WRITE_GUARDS,
    status_code=200,
)
async def tunnel_target_grant_delete(
    request: Request[Any, Any, Any], target_id: FromPath[str], user_id: FromPath[str]
) -> TargetAccessResponse:
    actor, service, request_id = _ctx(request)
    return await service.delete_user_grant(actor, target_id, user_id, request_id)


@get("/api/targets", guards=[require_actor, require_tunnel_scope])
async def user_targets(request: Request[Any, Any, Any]) -> UserTargetsResponse:
    actor, service, _ = _ctx(request)
    targets, pending_reviews = service.list_user_targets(actor)
    return UserTargetsResponse(targets=targets, pending_reviews=pending_reviews)


@post(
    "/api/tunnel-targets/{target_id:str}/probe",
    guards=[web_client_guard, require_actor, require_tunnel_scope],
    status_code=200,
)
async def tunnel_target_probe(
    request: Request[Any, Any, Any], target_id: FromPath[str], data: ProbeRequest
) -> ProbeResponse:
    actor, service, request_id = _ctx(request)
    return await service.probe(actor, target_id, data.access, request_id)


@post(
    "/api/tunnel-targets/{target_id:str}/access-requests",
    guards=SESSION_WRITE_GUARDS,
    status_code=201,
)
async def tunnel_access_request_create(
    request: Request[Any, Any, Any], target_id: FromPath[str], data: AccessRequestCreate
) -> AccessRequestResponse:
    actor, service, request_id = _ctx(request)
    return AccessRequestResponse(
        request=await service.create_access_request(actor, target_id, data, request_id)
    )


@get("/api/tunnel-access-requests/mine", guards=SESSION_GUARDS)
async def tunnel_access_requests_mine(
    request: Request[Any, Any, Any],
) -> AccessRequestsResponse:
    actor, service, _ = _ctx(request)
    return AccessRequestsResponse(requests=service.my_requests(actor))


@delete(
    "/api/tunnel-access-requests/{access_request_id:str}",
    guards=SESSION_WRITE_GUARDS,
    status_code=200,
)
async def tunnel_access_request_cancel(
    request: Request[Any, Any, Any], access_request_id: FromPath[str]
) -> OkResponse:
    actor, service, request_id = _ctx(request)
    await service.cancel_request(actor, access_request_id, request_id)
    return OkResponse()


@get("/api/tunnel-access-requests", guards=SESSION_GUARDS)
async def tunnel_access_requests_review_list(
    request: Request[Any, Any, Any], status: FromQuery[str] = "pending"
) -> AccessRequestsResponse:
    actor, service, _ = _ctx(request)
    return AccessRequestsResponse(requests=service.reviewable_requests(actor, status))


@post(
    "/api/tunnel-access-requests/{access_request_id:str}/review",
    guards=SESSION_WRITE_GUARDS,
    status_code=200,
)
async def tunnel_access_request_review(
    request: Request[Any, Any, Any],
    access_request_id: FromPath[str],
    data: ReviewRequest,
) -> AccessRequestResponse:
    actor, service, request_id = _ctx(request)
    return AccessRequestResponse(
        request=await service.review_request(actor, access_request_id, data, request_id)
    )


class ExecTunnelCommandRequest(msgspec.Struct, rename="camel"):
    command: str
    timeout: float = 60.0


@post(
    "/api/tunnels/{tunnel_id:str}/exec",
    guards=SESSION_WRITE_GUARDS,
    status_code=200,
)
async def tunnels_exec(
    request: Request[Any, Any, Any],
    tunnel_id: FromPath[str],
    data: ExecTunnelCommandRequest,
) -> dict[str, Any]:
    actor, service, request_id = _ctx(request)
    return await service.exec_command(
        actor,
        tunnel_id,
        data.command,
        request_id,
        timeout_seconds=data.timeout,
    )


tunnel_handlers = [
    tunnels_check,
    tunnels_list,
    tunnels_create,
    tunnels_get,
    tunnels_update,
    tunnels_delete,
    tunnels_check_stored,
    tunnels_retry,
    tunnels_exec,
    tunnels_status,
    tunnels_bastion_config,
    tunnels_hop_credential,
    tunnels_hop_host_key,
    tunnel_targets_create,
    tunnel_targets_update,
    tunnel_targets_delete,
    tunnel_target_credential_put,
    tunnel_target_credential_delete,
    tunnel_target_access,
    tunnel_target_share_put,
    tunnel_target_share_delete,
    tunnel_target_grant_add,
    tunnel_target_grant_delete,
    user_targets,
    tunnel_target_probe,
    tunnel_access_request_create,
    tunnel_access_requests_mine,
    tunnel_access_request_cancel,
    tunnel_access_requests_review_list,
    tunnel_access_request_review,
]
