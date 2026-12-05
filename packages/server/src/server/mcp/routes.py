from typing import Any

from litestar import Request, Response, post

from server.auth.actor import Actor
from server.auth.guards import loopback_guard
from server.errors import TesterError
from server.mcp.context import ToolContext
from server.mcp.protocol import handle_message

BODY_LIMIT = 96 * 1024


@post("/mcp", guards=[loopback_guard], request_max_body_size=BODY_LIMIT)
async def mcp_endpoint(request: Request[Any, Any, Any]) -> Response[Any]:
    state = request.scope["state"]
    actor = state.get("actor")
    if not isinstance(actor, Actor) or actor.credential != "access_token":
        raise TesterError(
            "auth.unauthenticated",
            "MCP requires a personal access token.",
            401,
        )

    message = await request.json()
    ctx = ToolContext.from_state(request.app.state, actor, state["request_id"])
    result = await handle_message(ctx, message)
    if result is None:
        return Response(None, status_code=202)
    return Response(result, status_code=200)
