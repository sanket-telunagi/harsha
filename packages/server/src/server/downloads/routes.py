"""Litestar HTTP routes & coalesced SSE stream for high-speed remote downloads."""

from collections.abc import AsyncIterator
from typing import Any

from litestar import Request, delete, get, post
from litestar.params import FromPath
from litestar.response import Stream

from server.auth.actor import Actor
from server.auth.guards import require_actor, web_client_guard
from server.downloads.schemas import (
    CreateDownloadRequest,
    DownloadJobResponse,
    DownloadJobsResponse,
    RemoteBrowseRequest,
    RemoteBrowseResponse,
)
from server.downloads.service import DownloadService, default_download_dir
from server.errors import TesterError

READ_GUARDS = [require_actor]
WRITE_GUARDS = [web_client_guard, require_actor]


def _ctx(request: Request[Any, Any, Any]) -> tuple[Actor, DownloadService, str]:
    state = request.scope["state"]
    service = getattr(request.app.state, "downloads", None)
    if not isinstance(service, DownloadService):
        raise TesterError("downloads.unavailable", "Downloads service is not ready.", 503)
    return state["actor"], service, state["request_id"]


@post("/api/downloads/browse", guards=WRITE_GUARDS, status_code=200)
async def downloads_browse(
    request: Request[Any, Any, Any], data: RemoteBrowseRequest
) -> RemoteBrowseResponse:
    actor, service, req_id = _ctx(request)
    return await service.browse(actor, data.source, data.path, req_id)


@get("/api/downloads/jobs", guards=READ_GUARDS)
async def downloads_list(request: Request[Any, Any, Any]) -> DownloadJobsResponse:
    actor, service, _ = _ctx(request)
    return DownloadJobsResponse(
        jobs=service.list_jobs(actor),
        default_dir=str(default_download_dir()),
    )


@post("/api/downloads/jobs", guards=WRITE_GUARDS, status_code=201)
async def downloads_create(
    request: Request[Any, Any, Any], data: CreateDownloadRequest
) -> DownloadJobResponse:
    actor, service, req_id = _ctx(request)
    return DownloadJobResponse(job=await service.create_job(actor, data, req_id))


@post("/api/downloads/jobs/{job_id:str}/pause", guards=WRITE_GUARDS, status_code=200)
async def downloads_pause(
    request: Request[Any, Any, Any], job_id: FromPath[str]
) -> DownloadJobResponse:
    actor, service, _ = _ctx(request)
    return DownloadJobResponse(job=service.pause(actor, job_id))


@post("/api/downloads/jobs/{job_id:str}/resume", guards=WRITE_GUARDS, status_code=200)
async def downloads_resume(
    request: Request[Any, Any, Any], job_id: FromPath[str]
) -> DownloadJobResponse:
    actor, service, req_id = _ctx(request)
    return DownloadJobResponse(job=service.resume(actor, job_id, req_id))


@post("/api/downloads/jobs/{job_id:str}/cancel", guards=WRITE_GUARDS, status_code=200)
async def downloads_cancel(
    request: Request[Any, Any, Any], job_id: FromPath[str]
) -> DownloadJobResponse:
    actor, service, _ = _ctx(request)
    return DownloadJobResponse(job=service.cancel(actor, job_id))


@delete("/api/downloads/jobs/{job_id:str}", guards=WRITE_GUARDS, status_code=200)
async def downloads_delete(
    request: Request[Any, Any, Any], job_id: FromPath[str]
) -> dict[str, bool]:
    actor, service, _ = _ctx(request)
    service.delete(actor, job_id)
    return {"ok": True}


@get("/api/downloads/events", guards=READ_GUARDS)
async def downloads_events(request: Request[Any, Any, Any]) -> Stream:
    actor, service, _ = _ctx(request)
    return Stream(
        service.subscribe(actor),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


@get("/api/downloads/jobs/{job_id:str}/stream", guards=READ_GUARDS)
async def downloads_stream(
    request: Request[Any, Any, Any], job_id: FromPath[str]
) -> Stream:
    actor, service, _ = _ctx(request)
    path = service.get_stream_path(actor, job_id)

    async def _iter_file() -> AsyncIterator[bytes]:
        with path.open("rb") as fh:
            while True:
                chunk = fh.read(256 * 1024)
                if not chunk:
                    break
                yield chunk

    return Stream(
        _iter_file(),
        media_type="application/octet-stream",
        headers={
            "Content-Disposition": f'attachment; filename="{path.name}"',
            "Content-Length": str(path.stat().st_size),
        },
    )


download_handlers = [
    downloads_browse,
    downloads_list,
    downloads_create,
    downloads_pause,
    downloads_resume,
    downloads_cancel,
    downloads_delete,
    downloads_events,
    downloads_stream,
]
