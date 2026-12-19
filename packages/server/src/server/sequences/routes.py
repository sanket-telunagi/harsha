from typing import Any

from litestar import Request, delete, get, post, put
from litestar.handlers.base import BaseRouteHandler

from server.auth.actor import Actor
from server.auth.guards import require_actor, require_token_scope, web_client_guard
from server.sequences.schemas import (
    CreateSequenceRequest,
    NextSequenceBatchResponse,
    NextSequenceValue,
    SequenceSpec,
    UpdateSequenceRequest,
)
from server.sequences.service import SequenceService

READ_GUARDS = [web_client_guard, require_actor, require_token_scope("sequences.read")]
WRITE_GUARDS = [web_client_guard, require_actor, require_token_scope("sequences.write")]


def _svc(request: Request[Any, Any, Any]) -> SequenceService:
    return request.app.state.sequences  # type: ignore[no-any-return]


def _actor(request: Request[Any, Any, Any]) -> Actor:
    return request.scope["state"]["actor"]  # type: ignore[no-any-return]


@get("/api/sequences", guards=READ_GUARDS)
async def list_sequences(request: Request[Any, Any, Any]) -> list[SequenceSpec]:
    return _svc(request).list_sequences(actor=_actor(request))


@post("/api/sequences", guards=WRITE_GUARDS)
async def create_sequence(
    request: Request[Any, Any, Any], data: CreateSequenceRequest
) -> SequenceSpec:
    return await _svc(request).create_sequence(_actor(request), data)


@put("/api/sequences/{seq_id:str}", guards=WRITE_GUARDS)
async def update_sequence(
    request: Request[Any, Any, Any],
    seq_id: str,
    data: UpdateSequenceRequest,
) -> SequenceSpec:
    return await _svc(request).update_sequence(seq_id, data, actor=_actor(request))


@delete(
    "/api/sequences/{seq_id:str}",
    guards=WRITE_GUARDS,
    status_code=204,
)
async def delete_sequence(request: Request[Any, Any, Any], seq_id: str) -> None:
    await _svc(request).delete_sequence(seq_id, actor=_actor(request))


@post("/api/sequences/{seq_id:str}/reset", guards=WRITE_GUARDS)
async def reset_sequence(request: Request[Any, Any, Any], seq_id: str) -> SequenceSpec:
    return await _svc(request).reset_sequence(seq_id, actor=_actor(request))


@post("/api/sequences/{name:str}/next", guards=WRITE_GUARDS)
async def next_sequence_value(
    request: Request[Any, Any, Any],
    name: str,
    count: int = 1,
) -> NextSequenceValue | NextSequenceBatchResponse:
    items = await _svc(request).next_values(name, count=count, actor=_actor(request))
    if count == 1 and len(items) == 1:
        return items[0]
    return NextSequenceBatchResponse(items=items)


sequence_handlers: list[BaseRouteHandler] = [
    list_sequences,
    create_sequence,
    update_sequence,
    delete_sequence,
    reset_sequence,
    next_sequence_value,
]
