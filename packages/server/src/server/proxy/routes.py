from typing import Any

from litestar import Request, Response, get, post
from litestar.connection import ASGIConnection
from litestar.handlers.base import BaseRouteHandler

from server.auth.actor import Actor
from server.auth.guards import require_actor, web_client_guard
from server.errors import TesterError
from server.proxy.schemas import (
    ProxyHeader,
    ProxyPolicyResponse,
    ProxyRequest,
    ProxyResponse,
)
from server.proxy.service import MAX_REQUEST_BYTES, ProxyService

API_CLIENT_SCOPE = "api.client"
API_WRITE_SCOPE = "api.write"
PROXY_BODY_LIMIT = MAX_REQUEST_BYTES * 4 // 3 + 256 * 1024


def _token_scope(connection: ASGIConnection[Any, Any, Any, Any], scope: str) -> None:
    actor = connection.scope["state"].get("actor")
    if (
        isinstance(actor, Actor)
        and actor.credential == "access_token"
        and scope not in actor.scopes
    ):
        raise TesterError(
            "auth.forbidden", f"The {scope} token scope is required.", 403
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
WRITE_GUARDS = [web_client_guard, require_actor, require_api_client_scope]
CHANGE_GUARDS = [*WRITE_GUARDS, require_api_write_scope]


def _ctx(request: Request[Any, Any, Any]) -> tuple[Actor, ProxyService, str]:
    state = request.scope["state"]
    service = getattr(request.app.state, "proxy", None)
    if not isinstance(service, ProxyService):
        raise TesterError(
            "proxy.unavailable", "The API client proxy is not ready.", 503
        )
    return state["actor"], service, state["request_id"]


@get("/api/api-studio/policy", guards=READ_GUARDS)
async def proxy_policy(request: Request[Any, Any, Any]) -> ProxyPolicyResponse:
    _, service, _ = _ctx(request)
    return service.describe()


@post(
    "/api/api-studio/proxy",
    guards=WRITE_GUARDS,
    status_code=200,
    request_max_body_size=PROXY_BODY_LIMIT,
)
async def proxy_relay(
    request: Request[Any, Any, Any], data: ProxyRequest
) -> ProxyResponse:
    actor, service, request_id = _ctx(request)
    return await service.relay(actor, data, request_id)


_RELAY_EXCLUDED_HEADERS = frozenset(
    {
        "host",
        "authorization",
        "cookie",
        "x-api-key",
        "api-key",
        "x-auth-token",
        "x-access-token",
        "origin",
        "referer",
        "x-forwarded-for",
        "forwarded",
    }
)


@get("/api/api-studio/relay", guards=READ_GUARDS)
async def scalar_relay_get(
    request: Request[Any, Any, Any],
) -> Response[Any]:
    scalar_url = request.query_params.get("scalar_url")
    if not scalar_url:
        return Response({"ok": True, "message": "Scalar proxy relay ready"})
    actor, service, request_id = _ctx(request)
    headers = [
        ProxyHeader(name=k, value=v)
        for k, v in request.headers.items()
        if not k.lower().startswith("x-scalar-")
        and k.lower() not in _RELAY_EXCLUDED_HEADERS
    ]
    data = ProxyRequest(url=scalar_url, method="GET", headers=headers, body_base64=None)
    res = await service.relay(actor, data, request_id)
    return Response(res)


@post(
    "/api/api-studio/relay",
    guards=WRITE_GUARDS,
    status_code=200,
    request_max_body_size=PROXY_BODY_LIMIT,
)
async def scalar_relay_post(
    request: Request[Any, Any, Any],
) -> Response[Any]:
    import base64

    scalar_url = request.query_params.get("scalar_url")
    actor, service, request_id = _ctx(request)
    raw_body = await request.body()
    body_base64 = base64.b64encode(raw_body).decode("ascii") if raw_body else None
    headers = [
        ProxyHeader(name=k, value=v)
        for k, v in request.headers.items()
        if not k.lower().startswith("x-scalar-")
        and k.lower() not in _RELAY_EXCLUDED_HEADERS
    ]
    target_url = scalar_url or request.headers.get("x-target-url", "")
    if not target_url:
        return Response({"ok": True, "message": "Scalar proxy relay ready"})
    data = ProxyRequest(
        url=target_url,
        method=request.method,
        headers=headers,
        body_base64=body_base64,
    )
    res = await service.relay(actor, data, request_id)
    return Response(res)


proxy_handlers = [proxy_policy, proxy_relay, scalar_relay_get, scalar_relay_post]
