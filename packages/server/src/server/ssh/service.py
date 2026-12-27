"""Audited, timeout- and byte-capped SSH exec & file read service.

Routes either directly or through an existing Tester SSH server origin
(`tunnel_id` / `tunnel_target_id`), reusing `TunnelManager` and `asyncssh`.
"""

from __future__ import annotations

import asyncio
import contextlib
import shlex
import socket
import time
from collections.abc import Callable
from typing import Any

import asyncssh

from server.auth.actor import Actor
from server.auth.throttle import record_audit
from server.database.connection import open_connection
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.paths import get_db_path
from server.ssh.schemas import (
    SshExecRequest,
    SshExecResponse,
    SshReadFileRequest,
    SshReadFileResponse,
    SshTargetFields,
)
from server.tunnels.access import Principal
from server.tunnels.leases import Lease, TunnelManager
from server.tunnels.supervisor import (
    HopConfig,
    RuntimeSettings,
    _known_hosts,
    client_auth,
    connect_hop,
)
from server.tunnels.vault import HopSecret

MAX_COMMAND_CHARS = 16_384
MAX_OUTPUT_BYTES_CEILING = 1024 * 1024
MAX_TIMEOUT_SECONDS = 120.0
_SSH_SETTINGS = RuntimeSettings(keepalive_interval=15.0, keepalive_count_max=4)


def normalize_tunnel_route(
    tunnel_target_id: str | None, tunnel_id: str | None
) -> tuple[str | None, str | None]:
    """Normalize `target:<id>` / `tunnel:<id>` prefixes (matches DB & K8s convention)."""
    tt_id = (tunnel_target_id or "").strip() or None
    t_id = (tunnel_id or "").strip() or None
    if tt_id and tt_id.startswith("tunnel:"):
        t_id = tt_id.split("tunnel:", 1)[1].strip() or None
        tt_id = None
    elif tt_id and tt_id.startswith("target:"):
        tt_id = tt_id.split("target:", 1)[1].strip() or None
    if t_id and t_id.startswith("target:"):
        tt_id = t_id.split("target:", 1)[1].strip() or None
        t_id = None
    elif t_id and t_id.startswith("tunnel:"):
        t_id = t_id.split("tunnel:", 1)[1].strip() or None
    return tt_id, t_id


def redact_output(text: str, secrets: tuple[str, ...]) -> str:
    out = text
    for secret in secrets:
        if secret and len(secret) >= 3 and secret in out:
            out = out.replace(secret, "[REDACTED]")
    return out


class SshExecService:
    def __init__(
        self,
        writer: DatabaseWriter,
        tunnels: Callable[[], TunnelManager | None] = lambda: None,
    ) -> None:
        self.writer = writer
        self._tunnels = tunnels

    def _check_scope(self, actor: Actor) -> None:
        if actor.credential == "access_token" and "tunnel.use" not in actor.scopes:
            raise TesterError(
                "auth.forbidden", "The tunnel.use token scope is required.", 403
            )

    def _audit(
        self,
        actor: Actor,
        action: str,
        request_id: str,
        detail: dict[str, Any],
    ) -> None:
        conn = open_connection(get_db_path())
        try:
            record_audit(
                conn,
                actor_user_id=actor.user_id,
                action=action,
                request_id=request_id,
                detail=detail,
            )
        except Exception:
            pass
        finally:
            conn.close()

    async def _open_ssh(
        self,
        actor: Actor,
        target: SshTargetFields,
        request_id: str,
    ) -> tuple[asyncssh.SSHClientConnection, Lease | None, str]:
        host = target.host.strip()
        if not host:
            raise TesterError("ssh.invalid_host", "SSH host is required.", 400)
        port = max(1, min(int(target.port), 65535))
        username = target.username.strip()
        if not username:
            raise TesterError("ssh.invalid_user", "SSH username is required.", 400)

        tt_id, t_id = normalize_tunnel_route(target.tunnel_target_id, target.tunnel_id)
        secret = HopSecret(
            password=target.password,
            private_key=target.private_key,
            passphrase=target.passphrase,
        )
        hop = HopConfig(
            position=1,
            host=host,
            port=port,
            username=username,
            auth_method="password" if target.auth_method == "password" else "key",
            secret=secret,
            host_key_policy="pinned" if target.host_key else "tofu",
            host_key=target.host_key,
        )

        lease: Lease | None = None
        routed_via = "direct"
        if t_id or tt_id:
            manager = self._tunnels()
            if manager is None:
                raise TesterError(
                    "tunnel.unavailable",
                    "Tunnels aren't running in this server process.",
                    503,
                )
            principal = Principal.from_actor(actor)
            if t_id:
                lease = await manager.acquire_tunnel(
                    principal, t_id, "ssh", request_id
                )
                routed_via = f"tunnel:{t_id}"
                channel = await manager.connect(lease, host=host, port=port)
            else:
                assert tt_id is not None
                lease = await manager.acquire(
                    principal, tt_id, "read", "ssh", request_id
                )
                routed_via = f"target:{tt_id}"
                channel = await manager.connect(lease)

            # Bridge the async tunnel channel onto a local socketpair for asyncssh.
            left, right = socket.socketpair()
            left.setblocking(False)
            right.setblocking(False)

            async def _pump_to_sock() -> None:
                loop = asyncio.get_running_loop()
                try:
                    while True:
                        data = await channel.read(65536)
                        if not data:
                            break
                        await loop.sock_sendall(right, data)
                finally:
                    with contextlib.suppress(Exception):
                        right.close()

            async def _pump_to_chan() -> None:
                loop = asyncio.get_running_loop()
                try:
                    while True:
                        data = await loop.sock_recv(right, 65536)
                        if not data:
                            break
                        channel.write(data)
                        await channel.drain()
                finally:
                    with contextlib.suppress(Exception):
                        channel.close()

            pump1 = asyncio.create_task(_pump_to_sock())
            pump2 = asyncio.create_task(_pump_to_chan())
            try:
                conn = await asyncssh.connect(
                    host,
                    port=port,
                    sock=left,
                    username=username,
                    known_hosts=_known_hosts(hop),
                    **client_auth(hop),
                )
                # Keep pumps referenced on connection object so GC never cancels them mid-session.
                conn._harsha_pumps = pump1, pump2, channel, right
                return conn, lease, routed_via
            except BaseException:
                pump1.cancel()
                pump2.cancel()
                with contextlib.suppress(Exception):
                    left.close()
                with contextlib.suppress(Exception):
                    right.close()
                with contextlib.suppress(Exception):
                    channel.close()
                await manager.release(lease, "consumer_closed")
                raise

        conn = await connect_hop(hop, None, _SSH_SETTINGS)
        return conn, None, routed_via

    async def _close_ssh(
        self, conn: asyncssh.SSHClientConnection, lease: Lease | None
    ) -> None:
        conn.close()
        with contextlib.suppress(Exception):
            await conn.wait_closed()
        pumps = getattr(conn, "_harsha_pumps", None)
        if pumps:
            pump1, pump2, channel, right = pumps
            pump1.cancel()
            pump2.cancel()
            with contextlib.suppress(Exception):
                channel.close()
            with contextlib.suppress(Exception):
                right.close()
        if lease is not None:
            manager = self._tunnels()
            if manager is not None:
                with contextlib.suppress(Exception):
                    await manager.release(lease, "consumer_closed")

    async def exec_command(
        self, actor: Actor, req: SshExecRequest, request_id: str
    ) -> SshExecResponse:
        self._check_scope(actor)
        cmd = req.command.strip()
        if not cmd:
            raise TesterError("ssh.empty_command", "Command cannot be empty.", 400)
        if len(cmd) > MAX_COMMAND_CHARS:
            raise TesterError(
                "ssh.command_too_long",
                f"Command exceeds maximum length ({MAX_COMMAND_CHARS}).",
                400,
            )
        timeout = max(1.0, min(float(req.timeout_seconds), MAX_TIMEOUT_SECONDS))
        max_bytes = max(1024, min(int(req.max_output_bytes), MAX_OUTPUT_BYTES_CEILING))
        secrets = tuple(
            s for s in (req.target.password, req.target.passphrase) if s
        )

        started = time.monotonic()
        conn, lease, routed_via = await self._open_ssh(actor, req.target, request_id)
        try:
            result = await asyncio.wait_for(
                conn.run(cmd, input=req.stdin, check=False, encoding="utf-8"),
                timeout,
            )
            raw_out = str(result.stdout or "")
            raw_err = str(result.stderr or "")
            truncated = len(raw_out) > max_bytes or len(raw_err) > max_bytes
            stdout = redact_output(raw_out[:max_bytes], secrets)
            stderr = redact_output(raw_err[:max_bytes], secrets)
            exit_code = int(result.exit_status or 0)
        except TimeoutError as exc:
            raise TesterError(
                "ssh.timeout", f"Command timed out after {timeout:.0f}s.", 504
            ) from exc
        except (OSError, asyncssh.Error) as exc:
            raise TesterError("ssh.exec_failed", f"SSH command failed: {exc}", 502) from exc
        finally:
            await self._close_ssh(conn, lease)

        duration_ms = int((time.monotonic() - started) * 1000)
        await asyncio.to_thread(
            self._audit,
            actor,
            "ssh.exec",
            request_id,
            {
                "host": req.target.host,
                "port": req.target.port,
                "routedVia": routed_via,
                "exitCode": exit_code,
                "durationMs": duration_ms,
                "commandPreview": redact_output(cmd[:160], secrets),
            },
        )
        return SshExecResponse(
            exit_code=exit_code,
            stdout=stdout,
            stderr=stderr,
            truncated=truncated,
            duration_ms=duration_ms,
            routed_via=routed_via,
        )

    async def read_file(
        self, actor: Actor, req: SshReadFileRequest, request_id: str
    ) -> SshReadFileResponse:
        self._check_scope(actor)
        path = req.path.strip()
        if not path or "\x00" in path:
            raise TesterError("ssh.invalid_path", "A valid remote file path is required.", 400)
        max_bytes = max(256, min(int(req.max_bytes), MAX_OUTPUT_BYTES_CEILING))
        qpath = shlex.quote(path)
        cmd = (
            f"tail -c {max_bytes + 1} {qpath}"
            if req.tail
            else f"head -c {max_bytes + 1} {qpath}"
        )
        res = await self.exec_command(
            actor,
            SshExecRequest(
                target=req.target,
                command=cmd,
                timeout_seconds=req.timeout_seconds,
                max_output_bytes=max_bytes + 1,
            ),
            request_id,
        )
        if res.exit_code != 0:
            raise TesterError(
                "ssh.read_failed",
                res.stderr.strip() or f"Failed to read remote file '{path}'.",
                502,
            )
        truncated = len(res.stdout) > max_bytes
        content = res.stdout[:max_bytes]
        return SshReadFileResponse(
            path=path,
            content=content,
            bytes_read=len(content.encode("utf-8", errors="ignore")),
            truncated=truncated,
            routed_via=res.routed_via,
        )
