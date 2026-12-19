"""HTTP routes for the in-app assistant dock. Every conversation is private to its user."""

from __future__ import annotations

import json
from collections.abc import AsyncIterator
from typing import Any

import msgspec
from litestar import Request, delete, get, patch, post, put
from litestar.params import FromPath
from litestar.response import Stream

from server.ai.providers import PROVIDERS
from server.ai.service import AIService
from server.auth.actor import Actor
from server.auth.guards import require_session_actor, web_client_guard
from server.errors import TesterError

READ_GUARDS = [require_session_actor]
WRITE_GUARDS = [web_client_guard, require_session_actor]
BODY_LIMIT = 256 * 1024


class SaveCredentialBody(msgspec.Struct, rename="camel"):
    api_key: str
    base_url: str | None = None


class PreferenceBody(msgspec.Struct, rename="camel"):
    provider: str
    model: str = "auto"


class RenameBody(msgspec.Struct, rename="camel"):
    title: str


class ApprovalBody(msgspec.Struct, rename="camel"):
    approve: bool
    remember: bool = False


class ChatBody(msgspec.Struct, rename="camel"):
    prompt: str
    conversation_id: str | None = None
    provider: str | None = None
    model: str | None = None
    route: str | None = None
    page_title: str | None = None
    selection: str | None = None


def _actor(request: Request[Any, Any, Any]) -> Actor:
    actor = request.scope["state"].get("actor")
    if not isinstance(actor, Actor):
        raise TesterError("auth.unauthenticated", "Authentication required.", 401)
    return actor


def _service(request: Request[Any, Any, Any]) -> AIService:
    service = getattr(request.app.state, "ai", None)
    if not isinstance(service, AIService):
        raise TesterError("ai.unavailable", "Assistant is not ready.", 503)
    return service


def _provider(provider: str) -> str:
    if provider not in PROVIDERS:
        raise TesterError("ai.provider", "Unsupported provider.", 400)
    return provider


@get("/api/ai/providers", guards=READ_GUARDS)
async def ai_providers(request: Request[Any, Any, Any]) -> dict[str, Any]:
    return await _service(request).overview(_actor(request).user_id)


@put(
    "/api/ai/providers/{provider:str}",
    guards=WRITE_GUARDS,
    request_max_body_size=BODY_LIMIT,
)
async def ai_save_credential(
    request: Request[Any, Any, Any], provider: FromPath[str], data: SaveCredentialBody
) -> dict[str, Any]:
    return await _service(request).save_credential(
        _actor(request).user_id,
        provider=_provider(provider),
        api_key=data.api_key,
        base_url=data.base_url,
    )


@delete("/api/ai/providers/{provider:str}", guards=WRITE_GUARDS, status_code=200)
async def ai_delete_credential(
    request: Request[Any, Any, Any], provider: FromPath[str]
) -> dict[str, Any]:
    return await _service(request).delete_credential(
        _actor(request).user_id, _provider(provider)
    )


@get("/api/ai/providers/{provider:str}/models", guards=READ_GUARDS)
async def ai_models(
    request: Request[Any, Any, Any], provider: FromPath[str]
) -> dict[str, Any]:
    return await _service(request).models(_actor(request).user_id, _provider(provider))


@put("/api/ai/preference", guards=WRITE_GUARDS, request_max_body_size=BODY_LIMIT)
async def ai_set_preference(
    request: Request[Any, Any, Any], data: PreferenceBody
) -> dict[str, Any]:
    return await _service(request).set_preference(
        _actor(request).user_id, _provider(data.provider), data.model
    )


@get("/api/ai/conversations", guards=READ_GUARDS)
async def ai_conversations(request: Request[Any, Any, Any]) -> dict[str, Any]:
    items = await _service(request).conversations(_actor(request).user_id)
    return {"conversations": items}


@get("/api/ai/conversations/{conversation_id:str}", guards=READ_GUARDS)
async def ai_conversation(
    request: Request[Any, Any, Any], conversation_id: FromPath[str]
) -> dict[str, Any]:
    return await _service(request).conversation(
        _actor(request).user_id, conversation_id
    )


@patch(
    "/api/ai/conversations/{conversation_id:str}",
    guards=WRITE_GUARDS,
    request_max_body_size=BODY_LIMIT,
)
async def ai_rename_conversation(
    request: Request[Any, Any, Any], conversation_id: FromPath[str], data: RenameBody
) -> dict[str, Any]:
    await _service(request).rename(_actor(request).user_id, conversation_id, data.title)
    return {"ok": True}


@delete(
    "/api/ai/conversations/{conversation_id:str}", guards=WRITE_GUARDS, status_code=200
)
async def ai_delete_conversation(
    request: Request[Any, Any, Any], conversation_id: FromPath[str]
) -> dict[str, Any]:
    await _service(request).delete_conversation(
        _actor(request).user_id, conversation_id
    )
    return {"ok": True}


@post(
    "/api/ai/approvals/{approval_id:str}",
    guards=WRITE_GUARDS,
    request_max_body_size=BODY_LIMIT,
    status_code=200,
)
async def ai_answer_approval(
    request: Request[Any, Any, Any], approval_id: FromPath[str], data: ApprovalBody
) -> dict[str, Any]:
    _service(request).answer_approval(
        _actor(request).user_id, approval_id, data.approve, data.remember
    )
    return {"ok": True}


@post("/api/ai/chat", guards=WRITE_GUARDS, request_max_body_size=BODY_LIMIT)
async def ai_chat(request: Request[Any, Any, Any], data: ChatBody) -> Stream:
    service = _service(request)
    actor = _actor(request)
    if data.provider is not None:
        _provider(data.provider)

    async def events() -> AsyncIterator[bytes]:
        try:
            async for event in service.chat(
                actor,
                prompt=data.prompt,
                conversation_id=data.conversation_id,
                provider=data.provider,
                model=data.model,
                route=data.route,
                page_title=data.page_title,
                selection=data.selection,
            ):
                payload = json.dumps(event, separators=(",", ":"), default=str)
                yield f"data: {payload}\n\n".encode()
        except TesterError as exc:
            payload = json.dumps(
                {"type": "error", "message": exc.message, "code": exc.code}
            )
            yield f"data: {payload}\n\n".encode()
            yield b'data: {"type":"done"}\n\n'

    return Stream(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


ai_handlers = [
    ai_providers,
    ai_save_credential,
    ai_delete_credential,
    ai_models,
    ai_set_preference,
    ai_conversations,
    ai_conversation,
    ai_rename_conversation,
    ai_delete_conversation,
    ai_answer_approval,
    ai_chat,
]
