"""Litestar HTTP route handlers for Kubernetes ConfigMap Flag Manager."""

from typing import Any

from litestar import Request, post
from litestar.connection import ASGIConnection
from litestar.handlers.base import BaseRouteHandler

from server.auth.actor import Actor
from server.auth.guards import require_actor, web_client_guard
from server.errors import TesterError
from server.k8s_flags.schemas import (
    ConfigMapDetailResponse,
    ConnectResponse,
    DisconnectRequest,
    GetConfigMapRequest,
    K8sConnectionFields,
    ListConfigMapsRequest,
    ListConfigMapsResponse,
    RolloutStatusRequest,
    RolloutStatusResponse,
    UpdateAndRestartRequest,
    UpdateAndRestartResponse,
)
from server.k8s_flags.service import K8sFlagsService

API_CLIENT_SCOPE = "api.client"
K8S_BODY_LIMIT = 2 * 1024 * 1024


def require_api_client_scope(
    connection: ASGIConnection[Any, Any, Any, Any], _: BaseRouteHandler
) -> None:
    actor = connection.scope["state"].get("actor")
    if (
        isinstance(actor, Actor)
        and actor.credential == "access_token"
        and API_CLIENT_SCOPE not in actor.scopes
    ):
        raise TesterError(
            "auth.forbidden", f"The {API_CLIENT_SCOPE} token scope is required.", 403
        )


GUARDS = [web_client_guard, require_actor, require_api_client_scope]


def _ctx(request: Request[Any, Any, Any]) -> tuple[Actor, K8sFlagsService, str]:
    state = request.scope["state"]
    service = getattr(request.app.state, "k8s_flags", None)
    if not isinstance(service, K8sFlagsService):
        raise TesterError(
            "k8s_flags.unavailable",
            "Kubernetes Flag Manager service is not initialized.",
            503,
        )
    return state["actor"], service, state["request_id"]


@post(
    "/api/k8s-flags/connect",
    guards=GUARDS,
    status_code=200,
    request_max_body_size=64 * 1024,
)
async def k8s_connect(
    request: Request[Any, Any, Any], data: K8sConnectionFields
) -> ConnectResponse:
    actor, service, req_id = _ctx(request)
    return await service.connect(actor, data, req_id)


@post(
    "/api/k8s-flags/configmaps",
    guards=GUARDS,
    status_code=200,
    request_max_body_size=64 * 1024,
)
async def k8s_list_configmaps(
    request: Request[Any, Any, Any], data: ListConfigMapsRequest
) -> ListConfigMapsResponse:
    actor, service, req_id = _ctx(request)
    return await service.list_configmaps(actor, data, req_id)


@post(
    "/api/k8s-flags/configmap",
    guards=GUARDS,
    status_code=200,
    request_max_body_size=64 * 1024,
)
async def k8s_get_configmap(
    request: Request[Any, Any, Any], data: GetConfigMapRequest
) -> ConfigMapDetailResponse:
    actor, service, req_id = _ctx(request)
    return await service.get_configmap(actor, data, req_id)


@post(
    "/api/k8s-flags/apply",
    guards=GUARDS,
    status_code=200,
    request_max_body_size=K8S_BODY_LIMIT,
)
async def k8s_update_and_restart(
    request: Request[Any, Any, Any], data: UpdateAndRestartRequest
) -> UpdateAndRestartResponse:
    actor, service, req_id = _ctx(request)
    return await service.update_and_restart(actor, data, req_id)


@post(
    "/api/k8s-flags/rollout-status",
    guards=GUARDS,
    status_code=200,
    request_max_body_size=64 * 1024,
)
async def k8s_rollout_status(
    request: Request[Any, Any, Any], data: RolloutStatusRequest
) -> RolloutStatusResponse:
    actor, service, req_id = _ctx(request)
    return await service.rollout_status(actor, data, req_id)


@post(
    "/api/k8s-flags/disconnect",
    guards=GUARDS,
    status_code=200,
    request_max_body_size=32 * 1024,
)
async def k8s_disconnect(
    request: Request[Any, Any, Any], data: DisconnectRequest
) -> dict[str, Any]:
    actor, service, _ = _ctx(request)
    return await service.disconnect(actor, data)


k8s_flags_handlers = [
    k8s_connect,
    k8s_list_configmaps,
    k8s_get_configmap,
    k8s_update_and_restart,
    k8s_rollout_status,
    k8s_disconnect,
]
