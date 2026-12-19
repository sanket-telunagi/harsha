from typing import Any

from litestar import Request, delete, get, post
from litestar.handlers.base import BaseRouteHandler

from server.auth.actor import Actor
from server.auth.guards import (
    require_session_actor,
    require_token_scope,
    web_client_guard,
)
from server.email_templates.schemas import (
    EmailTemplateSpec,
    RenderEmailRequest,
    RenderEmailResponse,
    SendEmailTemplateRequest,
    SendEmailTemplateResponse,
    UpsertEmailTemplateRequest,
)
from server.email_templates.service import EmailTemplateService

EMAIL_BODY_LIMIT = 4 * 1024 * 1024


def _svc(request: Request[Any, Any, Any]) -> EmailTemplateService:
    return request.app.state.email_templates  # type: ignore[no-any-return]


def _actor(request: Request[Any, Any, Any]) -> Actor:
    return request.scope["state"]["actor"]  # type: ignore[no-any-return]


@get("/api/email-templates", guards=[web_client_guard, require_session_actor])
async def list_email_templates(request: Request[Any, Any, Any]) -> list[EmailTemplateSpec]:
    return _svc(request).list_templates(_actor(request))


@get("/api/email-templates/{template_id:str}", guards=[web_client_guard, require_session_actor])
async def get_email_template(
    request: Request[Any, Any, Any], template_id: str
) -> EmailTemplateSpec:
    return _svc(request).get_template(_actor(request), template_id)


@post(
    "/api/email-templates",
    guards=[web_client_guard, require_session_actor],
    request_max_body_size=EMAIL_BODY_LIMIT,
)
async def upsert_email_template(
    request: Request[Any, Any, Any], data: UpsertEmailTemplateRequest
) -> EmailTemplateSpec:
    return await _svc(request).upsert_template(_actor(request), data)


@delete(
    "/api/email-templates/{template_id:str}",
    guards=[web_client_guard, require_session_actor],
    status_code=204,
)
async def delete_email_template(
    request: Request[Any, Any, Any], template_id: str
) -> None:
    await _svc(request).delete_template(_actor(request), template_id)


@post(
    "/api/email-templates/render",
    guards=[web_client_guard, require_session_actor],
    request_max_body_size=EMAIL_BODY_LIMIT,
)
async def render_email_template(
    request: Request[Any, Any, Any], data: RenderEmailRequest
) -> RenderEmailResponse:
    return _svc(request).render_email(_actor(request), data)


@post(
    "/api/email-templates/send",
    guards=[web_client_guard, require_token_scope("mail.send")],
    request_max_body_size=EMAIL_BODY_LIMIT,
)
async def send_email_template(
    request: Request[Any, Any, Any], data: SendEmailTemplateRequest
) -> SendEmailTemplateResponse:
    return _svc(request).send_email(_actor(request), data)


email_template_handlers: tuple[BaseRouteHandler, ...] = (
    list_email_templates,
    get_email_template,
    upsert_email_template,
    delete_email_template,
    render_email_template,
    send_email_template,
)
