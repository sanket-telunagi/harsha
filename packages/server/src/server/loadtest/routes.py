from typing import Annotated, Any

from litestar import Request, delete, get, post, put
from litestar.connection import ASGIConnection
from litestar.handlers.base import BaseRouteHandler
from litestar.params import FromPath, FromQuery, Parameter
from litestar.response import Response

from server.auth.actor import Actor
from server.auth.guards import require_actor, web_client_guard
from server.errors import TesterError
from server.loadtest.extract import ExtractConfig, OutputFormat, validate_extract_config
from server.loadtest.schemas import (
    CreateProjectRequest,
    CreateRunnerRequest,
    CreateScheduleRequest,
    EnvironmentResponse,
    ExtractConfigResponse,
    FileResponse,
    HostKeyResponse,
    NewFileInput,
    OkResponse,
    PreflightResponse,
    ProjectDetailResponse,
    ProjectResponse,
    ProjectsResponse,
    ProvisionRequest,
    ProvisionResponse,
    RevealSecretRequest,
    RevealSecretResponse,
    RunDetailResponse,
    RunExtractedResponse,
    RunnerAddressInput,
    RunnerResponse,
    RunnersResponse,
    RunResponse,
    RunsResponse,
    RunTracesResponse,
    SamplesResponse,
    SaveEnvironmentRequest,
    ScheduleResponse,
    SchedulesResponse,
    StartRunRequest,
    UpdateFileRequest,
    UpdateProjectRequest,
    UpdateRunnerRequest,
    ValidateExtractResponse,
)
from server.loadtest.service import LoadTestService

LOADTEST_READ_SCOPE = "loadtest.read"
RUNNER_BODY_LIMIT = 64 * 1024
RUN_BODY_LIMIT = 2 * 1024 * 1024
FILE_BODY_LIMIT = 6 * 1024 * 1024
PROJECT_BODY_LIMIT = 16 * 1024 * 1024
BASE = "/api/loadtest"
PROJECT = f"{BASE}/projects/{{project_id:str}}"


def require_loadtest_read(
    connection: ASGIConnection[Any, Any, Any, Any], _: BaseRouteHandler
) -> None:
    actor = connection.scope["state"].get("actor")
    if (
        isinstance(actor, Actor)
        and actor.credential == "access_token"
        and LOADTEST_READ_SCOPE not in actor.scopes
    ):
        raise TesterError(
            "auth.forbidden", "The loadtest.read token scope is required.", 403
        )


def require_browser_session(
    connection: ASGIConnection[Any, Any, Any, Any], _: BaseRouteHandler
) -> None:
    actor = connection.scope["state"].get("actor")
    if isinstance(actor, Actor) and actor.credential != "session":
        raise TesterError(
            "auth.forbidden",
            "Load tests are started and changed from Tester in a browser; tokens can only read them.",
            403,
        )


READ_GUARDS = [require_actor, require_loadtest_read]
WRITE_GUARDS = [web_client_guard, require_actor, require_browser_session]


def _ctx(request: Request[Any, Any, Any]) -> tuple[Actor, LoadTestService, str]:
    state = request.scope["state"]
    service = getattr(request.app.state, "loadtest", None)
    if not isinstance(service, LoadTestService):
        raise TesterError("loadtest.unavailable", "Load testing is not ready.", 503)
    return state["actor"], service, state["request_id"]


@get(f"{BASE}/runners", guards=READ_GUARDS)
async def runners_list(request: Request[Any, Any, Any]) -> RunnersResponse:
    actor, service, _ = _ctx(request)
    return RunnersResponse(runners=service.runners(actor))


@post(f"{BASE}/runners/check-host", guards=WRITE_GUARDS, status_code=200)
async def runners_check_host(
    request: Request[Any, Any, Any], data: RunnerAddressInput
) -> HostKeyResponse:
    actor, service, request_id = _ctx(request)
    return await service.check_host(actor, data, request_id)


@post(
    f"{BASE}/runners",
    guards=WRITE_GUARDS,
    status_code=201,
    request_max_body_size=RUNNER_BODY_LIMIT,
)
async def runners_create(
    request: Request[Any, Any, Any], data: CreateRunnerRequest
) -> RunnerResponse:
    actor, service, request_id = _ctx(request)
    return RunnerResponse(runner=await service.create(actor, data, request_id))


@get(f"{BASE}/runners/{{runner_id:str}}", guards=READ_GUARDS)
async def runners_get(
    request: Request[Any, Any, Any], runner_id: FromPath[str]
) -> RunnerResponse:
    actor, service, _ = _ctx(request)
    return RunnerResponse(runner=service.runner(actor, runner_id))


@put(
    f"{BASE}/runners/{{runner_id:str}}",
    guards=WRITE_GUARDS,
    request_max_body_size=RUNNER_BODY_LIMIT,
)
async def runners_update(
    request: Request[Any, Any, Any], runner_id: FromPath[str], data: UpdateRunnerRequest
) -> RunnerResponse:
    actor, service, request_id = _ctx(request)
    return RunnerResponse(
        runner=await service.update(actor, runner_id, data, request_id)
    )


@delete(f"{BASE}/runners/{{runner_id:str}}", guards=WRITE_GUARDS, status_code=200)
async def runners_delete(
    request: Request[Any, Any, Any], runner_id: FromPath[str]
) -> OkResponse:
    actor, service, request_id = _ctx(request)
    await service.delete(actor, runner_id, request_id)
    return OkResponse()


@post(
    f"{BASE}/runners/{{runner_id:str}}/preflight", guards=WRITE_GUARDS, status_code=200
)
async def runners_preflight(
    request: Request[Any, Any, Any], runner_id: FromPath[str]
) -> PreflightResponse:
    actor, service, request_id = _ctx(request)
    return await service.preflight(actor, runner_id, request_id)


@post(
    f"{BASE}/runners/{{runner_id:str}}/provision", guards=WRITE_GUARDS, status_code=200
)
async def runners_provision(
    request: Request[Any, Any, Any], runner_id: FromPath[str], data: ProvisionRequest
) -> ProvisionResponse:
    actor, service, request_id = _ctx(request)
    return await service.provision(actor, runner_id, data.mode, request_id)


@get(f"{BASE}/runs", guards=READ_GUARDS)
async def runs_list(
    request: Request[Any, Any, Any],
    runner_id: Annotated[str | None, Parameter(query="runnerId")] = None,
    project_id: Annotated[str | None, Parameter(query="projectId")] = None,
    limit: FromQuery[int] = 50,
) -> RunsResponse:
    actor, service, _ = _ctx(request)
    return RunsResponse(
        runs=service.runs(
            actor,
            runner_id=runner_id or None,
            project_id=project_id or None,
            limit=limit,
        )
    )


@post(
    f"{BASE}/runs",
    guards=WRITE_GUARDS,
    status_code=201,
    request_max_body_size=RUN_BODY_LIMIT,
)
async def runs_start(
    request: Request[Any, Any, Any], data: StartRunRequest
) -> RunResponse:
    actor, service, request_id = _ctx(request)
    return RunResponse(run=await service.start_run(actor, data, request_id))


@get(f"{BASE}/runs/{{run_id:str}}", guards=READ_GUARDS)
async def runs_get(
    request: Request[Any, Any, Any], run_id: FromPath[str]
) -> RunDetailResponse:
    actor, service, _ = _ctx(request)
    return service.run_detail(actor, run_id)


@get(f"{BASE}/runs/{{run_id:str}}/samples", guards=READ_GUARDS)
async def runs_samples(
    request: Request[Any, Any, Any],
    run_id: FromPath[str],
    after: FromQuery[int | None] = None,
    limit: FromQuery[int] = 1000,
) -> SamplesResponse:
    actor, service, _ = _ctx(request)
    return service.samples(actor, run_id, after=after, limit=limit)


@get(f"{BASE}/runs/{{run_id:str}}/traces", guards=READ_GUARDS)
async def runs_traces(
    request: Request[Any, Any, Any],
    run_id: FromPath[str],
) -> RunTracesResponse:
    actor, service, _ = _ctx(request)
    return service.run_traces(actor, run_id)


@post(f"{BASE}/runs/{{run_id:str}}/cancel", guards=WRITE_GUARDS, status_code=200)
async def runs_cancel(
    request: Request[Any, Any, Any], run_id: FromPath[str]
) -> RunResponse:
    actor, service, request_id = _ctx(request)
    return RunResponse(run=await service.cancel(actor, run_id, request_id))


@get(f"{BASE}/runs/{{run_id:str}}/export-json", guards=READ_GUARDS)
async def runs_export_json(
    request: Request[Any, Any, Any], run_id: FromPath[str]
) -> Response[str]:
    actor, service, _ = _ctx(request)
    json_content = service.export_json(actor, run_id)
    return Response(
        content=json_content,
        media_type="application/json; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="loadtest-run-{run_id}.json"'
        },
    )


@get(f"{BASE}/runs/{{run_id:str}}/export-csv", guards=READ_GUARDS)
async def runs_export_csv(
    request: Request[Any, Any, Any], run_id: FromPath[str]
) -> Response[str]:
    actor, service, _ = _ctx(request)
    csv_content = service.export_csv(actor, run_id)
    return Response(
        content=csv_content,
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="loadtest-run-{run_id}.csv"'
        },
    )


@get(f"{BASE}/runs/{{run_id:str}}/export-html", guards=READ_GUARDS)
async def runs_export_html(
    request: Request[Any, Any, Any], run_id: FromPath[str]
) -> Response[str]:
    actor, service, _ = _ctx(request)
    html_content = service.export_html(actor, run_id)
    return Response(
        content=html_content,
        media_type="text/html; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="loadtest-run-{run_id}.html"'
        },
    )


@get(f"{BASE}/schedules", guards=READ_GUARDS)
async def schedules_list(request: Request[Any, Any, Any]) -> SchedulesResponse:
    actor, service, _ = _ctx(request)
    return SchedulesResponse(schedules=service.schedules(actor))


@post(
    f"{BASE}/schedules",
    guards=WRITE_GUARDS,
    status_code=201,
    request_max_body_size=RUN_BODY_LIMIT,
)
async def schedules_create(
    request: Request[Any, Any, Any], data: CreateScheduleRequest
) -> ScheduleResponse:
    actor, service, request_id = _ctx(request)
    return ScheduleResponse(
        schedule=await service.create_schedule(actor, data, request_id)
    )


@delete(f"{BASE}/schedules/{{schedule_id:str}}", guards=WRITE_GUARDS, status_code=200)
async def schedules_delete(
    request: Request[Any, Any, Any], schedule_id: FromPath[str]
) -> OkResponse:
    actor, service, request_id = _ctx(request)
    await service.delete_schedule(actor, schedule_id, request_id)
    return OkResponse()


@post(
    f"{BASE}/schedules/{{schedule_id:str}}/toggle", guards=WRITE_GUARDS, status_code=200
)
async def schedules_toggle(
    request: Request[Any, Any, Any], schedule_id: FromPath[str], data: dict[str, bool]
) -> ScheduleResponse:
    actor, service, request_id = _ctx(request)
    enabled = data.get("enabled", True)
    return ScheduleResponse(
        schedule=await service.toggle_schedule(actor, schedule_id, enabled, request_id)
    )


@get(f"{BASE}/projects", guards=READ_GUARDS)
async def projects_list(request: Request[Any, Any, Any]) -> ProjectsResponse:
    actor, service, _ = _ctx(request)
    return ProjectsResponse(projects=service.projects.projects(actor))


@post(
    f"{BASE}/projects",
    guards=WRITE_GUARDS,
    status_code=201,
    request_max_body_size=PROJECT_BODY_LIMIT,
)
async def projects_create(
    request: Request[Any, Any, Any], data: CreateProjectRequest
) -> ProjectDetailResponse:
    actor, service, request_id = _ctx(request)
    return await service.projects.create_project(actor, data, request_id)


@get(PROJECT, guards=READ_GUARDS)
async def projects_get(
    request: Request[Any, Any, Any], project_id: FromPath[str]
) -> ProjectDetailResponse:
    actor, service, _ = _ctx(request)
    return service.projects.project(actor, project_id)


@put(PROJECT, guards=WRITE_GUARDS)
async def projects_update(
    request: Request[Any, Any, Any],
    project_id: FromPath[str],
    data: UpdateProjectRequest,
) -> ProjectResponse:
    actor, service, request_id = _ctx(request)
    return ProjectResponse(
        project=await service.projects.update_project(
            actor, project_id, data, request_id
        )
    )


@delete(PROJECT, guards=WRITE_GUARDS, status_code=200)
async def projects_delete(
    request: Request[Any, Any, Any], project_id: FromPath[str]
) -> OkResponse:
    actor, service, request_id = _ctx(request)
    await service.projects.delete_project(actor, project_id, request_id)
    return OkResponse()


@post(
    f"{PROJECT}/files",
    guards=WRITE_GUARDS,
    status_code=201,
    request_max_body_size=FILE_BODY_LIMIT,
)
async def files_create(
    request: Request[Any, Any, Any], project_id: FromPath[str], data: NewFileInput
) -> FileResponse:
    actor, service, request_id = _ctx(request)
    return FileResponse(
        file=await service.projects.create_file(actor, project_id, data, request_id)
    )


@get(f"{PROJECT}/files/{{file_id:str}}", guards=READ_GUARDS)
async def files_get(
    request: Request[Any, Any, Any], project_id: FromPath[str], file_id: FromPath[str]
) -> FileResponse:
    actor, service, _ = _ctx(request)
    return FileResponse(file=service.projects.file(actor, project_id, file_id))


@put(
    f"{PROJECT}/files/{{file_id:str}}",
    guards=WRITE_GUARDS,
    request_max_body_size=FILE_BODY_LIMIT,
)
async def files_update(
    request: Request[Any, Any, Any],
    project_id: FromPath[str],
    file_id: FromPath[str],
    data: UpdateFileRequest,
) -> FileResponse:
    actor, service, request_id = _ctx(request)
    return FileResponse(
        file=await service.projects.update_file(
            actor, project_id, file_id, data, request_id
        )
    )


@delete(f"{PROJECT}/files/{{file_id:str}}", guards=WRITE_GUARDS, status_code=200)
async def files_delete(
    request: Request[Any, Any, Any], project_id: FromPath[str], file_id: FromPath[str]
) -> OkResponse:
    actor, service, request_id = _ctx(request)
    await service.projects.delete_file(actor, project_id, file_id, request_id)
    return OkResponse()


@post(
    f"{PROJECT}/environments",
    guards=WRITE_GUARDS,
    status_code=201,
    request_max_body_size=RUN_BODY_LIMIT,
)
async def environments_create(
    request: Request[Any, Any, Any],
    project_id: FromPath[str],
    data: SaveEnvironmentRequest,
) -> EnvironmentResponse:
    actor, service, request_id = _ctx(request)
    return EnvironmentResponse(
        environment=await service.projects.create_environment(
            actor, project_id, data, request_id
        )
    )


@put(
    f"{PROJECT}/environments/{{environment_id:str}}",
    guards=WRITE_GUARDS,
    request_max_body_size=RUN_BODY_LIMIT,
)
async def environments_update(
    request: Request[Any, Any, Any],
    project_id: FromPath[str],
    environment_id: FromPath[str],
    data: SaveEnvironmentRequest,
) -> EnvironmentResponse:
    actor, service, request_id = _ctx(request)
    return EnvironmentResponse(
        environment=await service.projects.update_environment(
            actor, project_id, environment_id, data, request_id
        )
    )


@post(
    f"{PROJECT}/environments/{{environment_id:str}}/secrets/reveal",
    guards=WRITE_GUARDS,
    status_code=200,
)
async def environments_reveal_secret(
    request: Request[Any, Any, Any],
    project_id: FromPath[str],
    environment_id: FromPath[str],
    data: RevealSecretRequest,
) -> RevealSecretResponse:
    actor, service, request_id = _ctx(request)
    key, value = await service.projects.reveal_secret(
        actor, project_id, environment_id, data.key, request_id
    )
    return RevealSecretResponse(key=key, value=value)


@delete(
    f"{PROJECT}/environments/{{environment_id:str}}",
    guards=WRITE_GUARDS,
    status_code=200,
)
async def environments_delete(
    request: Request[Any, Any, Any],
    project_id: FromPath[str],
    environment_id: FromPath[str],
) -> OkResponse:
    actor, service, request_id = _ctx(request)
    await service.projects.delete_environment(
        actor, project_id, environment_id, request_id
    )
    return OkResponse()


@get(f"{BASE}/runs/{{run_id:str}}/extracted", guards=READ_GUARDS)
async def runs_extracted(
    request: Request[Any, Any, Any],
    run_id: FromPath[str],
    fmt: Annotated[OutputFormat | None, Parameter(query="format")] = None,
) -> RunExtractedResponse:
    actor, service, _ = _ctx(request)
    return service.run_extracted(actor, run_id, fmt=fmt)


@get(f"{BASE}/runs/{{run_id:str}}/extracted/export", guards=READ_GUARDS)
async def runs_extracted_export(
    request: Request[Any, Any, Any],
    run_id: FromPath[str],
    fmt: Annotated[OutputFormat, Parameter(query="format")] = "csv",
) -> Response[bytes]:
    actor, service, _ = _ctx(request)
    res = service.run_extracted(actor, run_id, fmt=fmt)
    content = (res.formatted or "").encode("utf-8")
    ext = res.extension or "txt"
    mime = res.mime_type or "text/plain"
    return Response(
        content=content,
        media_type=mime,
        headers={
            "Content-Disposition": f'attachment; filename="extracted-{run_id[:8]}.{ext}"'
        },
    )


@get(f"{PROJECT}/extract-config", guards=READ_GUARDS)
async def extract_config_get(
    request: Request[Any, Any, Any],
    project_id: FromPath[str],
) -> ExtractConfigResponse:
    actor, service, _ = _ctx(request)
    return ExtractConfigResponse(
        config=service.get_project_extract_config(actor, project_id)
    )


@put(f"{PROJECT}/extract-config", guards=WRITE_GUARDS)
async def extract_config_put(
    request: Request[Any, Any, Any],
    project_id: FromPath[str],
    data: ExtractConfig,
) -> ExtractConfigResponse:
    actor, service, request_id = _ctx(request)
    saved = await service.save_project_extract_config(
        actor, project_id, data, request_id
    )
    return ExtractConfigResponse(config=saved)


@post(f"{BASE}/extract/validate", guards=WRITE_GUARDS, status_code=200)
async def extract_config_validate(
    request: Request[Any, Any, Any],
    data: ExtractConfig,
) -> ValidateExtractResponse:
    _ctx(request)
    errors = validate_extract_config(data)
    return ValidateExtractResponse(valid=not errors, errors=errors, config=data)


loadtest_handlers = [
    runners_list,
    runners_check_host,
    runners_create,
    runners_get,
    runners_update,
    runners_delete,
    runners_preflight,
    runners_provision,
    runs_list,
    runs_start,
    runs_get,
    runs_samples,
    runs_traces,
    runs_extracted,
    runs_extracted_export,
    runs_cancel,
    runs_export_html,
    runs_export_json,
    runs_export_csv,
    extract_config_get,
    extract_config_put,
    extract_config_validate,
    schedules_list,
    schedules_create,
    schedules_delete,
    schedules_toggle,
    projects_list,
    projects_create,
    projects_get,
    projects_update,
    projects_delete,
    files_create,
    files_get,
    files_update,
    files_delete,
    environments_create,
    environments_update,
    environments_reveal_secret,
    environments_delete,
]
