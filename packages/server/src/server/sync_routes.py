from __future__ import annotations

import json
from collections.abc import AsyncIterator
from typing import Any

from litestar import Request, get
from litestar.handlers.base import BaseRouteHandler
from litestar.response import Stream

from server.auth.actor import Actor
from server.auth.guards import require_actor, web_client_guard
from server.sync_events import SyncEventHub


def _actor(request: Request[Any, Any, Any]) -> Actor:
    return request.scope["state"]["actor"]  # type: ignore[no-any-return]


@get("/api/sync/events", guards=[web_client_guard, require_actor])
async def sync_events(
    request: Request[Any, Any, Any], client: str | None = None
) -> Stream:
    actor = _actor(request)
    hub: SyncEventHub = request.app.state.sync_events

    async def events() -> AsyncIterator[bytes]:
        async for changes in hub.stream(actor.user_id, actor.team_id, client or ""):
            if changes is None:
                yield b": keepalive\n\n"
                continue
            payload = json.dumps({"resources": changes}, separators=(",", ":"))
            yield f"event: change\ndata: {payload}\n\n".encode()

    return Stream(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


sync_handlers: tuple[BaseRouteHandler, ...] = (sync_events,)
