"""Litestar HTTP routes for audited SSH exec and bounded remote file reads."""

from typing import Any

from litestar import Request, post

from server.auth.actor import Actor
from server.auth.guards import require_actor, web_client_guard
from server.errors import TesterError
from server.ssh.schemas import (
    SshExecRequest,
    SshExecResponse,
    SshReadFileRequest,
    SshReadFileResponse,
)
from server.ssh.service import SshExecService

GUARDS = [web_client_guard, require_actor]


def _ctx(request: Request[Any, Any, Any]) -> tuple[Actor, SshExecService, str]:
    state = request.scope["state"]
    service = getattr(request.app.state, "ssh_exec", None)
    if not isinstance(service, SshExecService):
        raise TesterError("ssh.unavailable", "SSH exec service is not ready.", 503)
    return state["actor"], service, state["request_id"]


@post("/api/ssh/exec", guards=GUARDS, status_code=200, request_max_body_size=256 * 1024)
async def ssh_exec(
    request: Request[Any, Any, Any], data: SshExecRequest
) -> SshExecResponse:
    actor, service, req_id = _ctx(request)
    return await service.exec_command(actor, data, req_id)


@post(
    "/api/ssh/read-file",
    guards=GUARDS,
    status_code=200,
    request_max_body_size=64 * 1024,
)
async def ssh_read_file(
    request: Request[Any, Any, Any], data: SshReadFileRequest
) -> SshReadFileResponse:
    actor, service, req_id = _ctx(request)
    return await service.read_file(actor, data, req_id)


ssh_handlers = [ssh_exec, ssh_read_file]
