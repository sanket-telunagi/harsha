from __future__ import annotations

from typing import Any

from litestar import Request, delete, get, patch, post

from server.auth.actor import Actor
from server.auth.guards import require_session_actor, web_client_guard
from server.errors import TesterError
from server.scheduler.schemas import (
    CreateScheduledJobRequest,
    JobRunLogView,
    JobRunView,
    ScheduledJobView,
    Subsystem,
    TriggerJobResponse,
    UpdateScheduledJobRequest,
    ValidateCronRequest,
    ValidateCronResponse,
    WebhookTokenResponse,
)
from server.scheduler.service import SchedulerService

SCHEDULER_BODY_LIMIT = 4 * 1024 * 1024
WEBHOOK_BODY_LIMIT = 256 * 1024


def _service(request: Request[Any, Any, Any]) -> tuple[Actor, SchedulerService, str]:
    state = request.scope["state"]
    svc = getattr(request.app.state, "scheduler", None)
    if not isinstance(svc, SchedulerService):
        raise TesterError(
            "scheduler.unavailable", "Scheduler service is not ready.", 503
        )
    return state["actor"], svc, state["request_id"]


@get(
    "/api/schedules",
    guards=[require_session_actor],
)
async def list_schedules(
    request: Request[Any, Any, Any],
    subsystem: Subsystem | None = None,
) -> list[ScheduledJobView]:
    actor, svc, _ = _service(request)
    return await svc.list_jobs(actor, subsystem=subsystem)


@post(
    "/api/schedules",
    guards=[web_client_guard, require_session_actor],
    request_max_body_size=SCHEDULER_BODY_LIMIT,
)
async def create_schedule(
    request: Request[Any, Any, Any],
    data: CreateScheduledJobRequest,
) -> ScheduledJobView:
    actor, svc, _ = _service(request)
    return await svc.create_job(actor, data)


@get(
    "/api/schedules/{id:str}",
    guards=[require_session_actor],
)
async def get_schedule(
    request: Request[Any, Any, Any],
    id: str,
) -> ScheduledJobView:
    actor, svc, _ = _service(request)
    return await svc.get_job(actor, id)


@patch(
    "/api/schedules/{id:str}",
    guards=[web_client_guard, require_session_actor],
    request_max_body_size=SCHEDULER_BODY_LIMIT,
)
async def update_schedule(
    request: Request[Any, Any, Any],
    id: str,
    data: UpdateScheduledJobRequest,
) -> ScheduledJobView:
    actor, svc, _ = _service(request)
    return await svc.update_job(actor, id, data)


@delete(
    "/api/schedules/{id:str}",
    guards=[web_client_guard, require_session_actor],
)
async def delete_schedule(
    request: Request[Any, Any, Any],
    id: str,
) -> None:
    actor, svc, _ = _service(request)
    await svc.delete_job(actor, id)


@post(
    "/api/schedules/{id:str}/toggle",
    guards=[web_client_guard, require_session_actor],
)
async def toggle_schedule(
    request: Request[Any, Any, Any],
    id: str,
    data: dict[str, bool] | None = None,
) -> ScheduledJobView:
    actor, svc, _ = _service(request)
    enabled = True if data is None else data.get("enabled", True)
    return await svc.toggle_job(actor, id, enabled)


@post(
    "/api/schedules/{id:str}/trigger",
    guards=[web_client_guard, require_session_actor],
)
async def trigger_schedule(
    request: Request[Any, Any, Any],
    id: str,
) -> TriggerJobResponse:
    actor, svc, _ = _service(request)
    return await svc.trigger_job(actor, id)


@post(
    "/api/schedules/{id:str}/webhook/rotate",
    guards=[web_client_guard, require_session_actor],
    status_code=200,
)
async def rotate_schedule_webhook(
    request: Request[Any, Any, Any],
    id: str,
) -> WebhookTokenResponse:
    actor, svc, _ = _service(request)
    return await svc.rotate_webhook_token(actor, id)


@delete(
    "/api/schedules/{id:str}/webhook",
    guards=[web_client_guard, require_session_actor],
    status_code=204,
)
async def disable_schedule_webhook(
    request: Request[Any, Any, Any],
    id: str,
) -> None:
    actor, svc, _ = _service(request)
    await svc.disable_webhook(actor, id)


@post(
    "/api/schedules/{id:str}/webhook",
    status_code=202,
    request_max_body_size=WEBHOOK_BODY_LIMIT,
)
async def webhook_trigger_schedule(
    request: Request[Any, Any, Any],
    id: str,
) -> TriggerJobResponse:
    svc = getattr(request.app.state, "scheduler", None)
    if not isinstance(svc, SchedulerService):
        raise TesterError(
            "scheduler.unavailable", "Scheduler service is not ready.", 503
        )
    token = request.headers.get("x-webhook-token")
    return await svc.trigger_webhook(id, token)


@post(
    "/api/schedules/runs/{run_id:str}/cancel",
    guards=[web_client_guard, require_session_actor],
    status_code=200,
)
async def cancel_schedule_run(
    request: Request[Any, Any, Any],
    run_id: str,
) -> JobRunView:
    actor, svc, _ = _service(request)
    return await svc.cancel_run(actor, run_id)


@get(
    "/api/schedules/{id:str}/runs",
    guards=[require_session_actor],
)
async def list_schedule_runs(
    request: Request[Any, Any, Any],
    id: str,
    limit: int = 50,
) -> list[JobRunView]:
    actor, svc, _ = _service(request)
    return await svc.list_runs(actor, job_id=id, limit=limit)


@get(
    "/api/schedules/runs",
    guards=[require_session_actor],
)
async def list_all_runs(
    request: Request[Any, Any, Any],
    limit: int = 50,
) -> list[JobRunView]:
    actor, svc, _ = _service(request)
    return await svc.list_runs(actor, job_id=None, limit=limit)


@get(
    "/api/schedules/runs/{run_id:str}",
    guards=[require_session_actor],
)
async def get_run_detail(
    request: Request[Any, Any, Any],
    run_id: str,
) -> JobRunView:
    actor, svc, _ = _service(request)
    return await svc.get_run(actor, run_id)


@get(
    "/api/schedules/runs/{run_id:str}/logs",
    guards=[require_session_actor],
)
async def get_run_logs(
    request: Request[Any, Any, Any],
    run_id: str,
    limit: int = 1000,
) -> list[JobRunLogView]:
    actor, svc, _ = _service(request)
    return await svc.list_logs(actor, run_id, limit=limit)


@post(
    "/api/schedules/validate-cron",
    guards=[require_session_actor],
)
async def validate_cron(
    request: Request[Any, Any, Any],
    data: ValidateCronRequest,
) -> ValidateCronResponse:
    _, svc, _ = _service(request)
    return svc.validate_cron(data)


scheduler_handlers = [
    list_schedules,
    create_schedule,
    get_schedule,
    update_schedule,
    delete_schedule,
    toggle_schedule,
    trigger_schedule,
    rotate_schedule_webhook,
    disable_schedule_webhook,
    webhook_trigger_schedule,
    cancel_schedule_run,
    list_schedule_runs,
    list_all_runs,
    get_run_detail,
    get_run_logs,
    validate_cron,
]
