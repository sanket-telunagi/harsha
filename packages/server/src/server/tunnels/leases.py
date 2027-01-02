import asyncio
import contextlib
import logging
import os
import shutil
import sys
import tempfile
import time
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

import apsw
import msgspec
import psutil
import uuid_utils

from server.auth.throttle import record_audit
from server.database.connection import borrow_read_connection
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.paths import get_db_path
from server.tunnels.access import (
    Consumer,
    Principal,
    authorize_use,
    has_consumer_scopes,
    is_manager,
    now_ms,
)
from server.tunnels.repository import (
    Access,
    get_hops,
    get_tunnel,
)
from server.tunnels.supervisor import (
    Channel,
    HopConfig,
    RuntimeSettings,
    TunnelError,
    TunnelRuntime,
    TunnelSpec,
    TunnelState,
)
from server.tunnels.vault import HopSecret, TunnelVault, hop_row_id

logger = logging.getLogger(__name__)

PeerVerifier = Callable[[int, tuple[str, int]], Awaitable[bool]]


class ManagerSettings(msgspec.Struct, frozen=True, kw_only=True):
    runtime: RuntimeSettings = RuntimeSettings()
    max_leases_per_actor: int = 8
    max_connections_per_lease: int = 4
    lease_idle_seconds: float = 900.0
    tunnel_idle_seconds: float = 600.0
    renew_interval_seconds: float = 60.0
    maintenance_interval_seconds: float = 15.0
    use_tcp_endpoints: bool = os.name == "nt"


class LeaseEndpoint(msgspec.Struct, frozen=True, kw_only=True):
    kind: str
    host: str
    port: int | None = None
    path: str | None = None


class Lease:
    def __init__(
        self,
        *,
        principal: Principal,
        target_id: str,
        tunnel_id: str,
        target_host: str,
        target_port: int,
        protocol: str,
        target_max_connections: int,
        access: Access,
        consumer: Consumer,
    ) -> None:
        self.id = str(uuid_utils.uuid7())
        self.principal = principal
        self.target_id = target_id
        self.tunnel_id = tunnel_id
        self.target_host = target_host
        self.target_port = target_port
        self.protocol = protocol
        self.target_max_connections = target_max_connections
        self.access: Access = access
        self.consumer: Consumer = consumer
        self.created_at = time.monotonic()
        self.renewed_at = time.monotonic()
        self.last_activity = time.monotonic()
        self.channels: set[Channel] = set()
        self.connections_total = 0
        self.bytes_in = 0
        self.bytes_out = 0
        self.closed = False
        self.endpoint: LeaseEndpoint | None = None
        self.server: asyncio.Server | None = None
        self.endpoint_dir: str | None = None
        self.pipes: set[asyncio.Task[None]] = set()


async def default_peer_verifier(listen_port: int, peer: tuple[str, int]) -> bool:
    """Allow only this process and its children to use a loopback lease endpoint."""

    def check() -> bool:
        me = psutil.Process()
        allowed = {me.pid, *(child.pid for child in me.children(recursive=True))}
        for conn in psutil.net_connections(kind="tcp"):
            local = conn.laddr
            remote = conn.raddr
            if not local or not remote:
                continue
            if (
                local.ip in ("127.0.0.1", "::1")
                and remote.ip in ("127.0.0.1", "::1")
                and local.port == peer[1]
                and remote.port == listen_port
            ):
                return conn.pid in allowed
        return False

    return await asyncio.to_thread(check)


def _credential_principal(
    conn: apsw.Connection, principal: Principal, now: int
) -> Principal | None:
    cursor = conn.cursor()
    if principal.credential == "session":
        row = cursor.execute(
            """
            SELECT s.stage, s.expires_at, s.revoked_at, u.status, u.platform_role
            FROM sessions s JOIN users u ON u.id = s.user_id
            WHERE s.id = ? AND s.user_id = ?
            """,
            (principal.credential_id, principal.user_id),
        ).fetchone()
        if not row or row[0] != "full" or row[2] is not None or row[1] <= now:
            return None
        if row[3] != "active":
            return None
        return msgspec.structs.replace(principal, platform_role=row[4])
    row = cursor.execute(
        """
        SELECT a.scopes, a.expires_at, a.revoked_at, u.status, u.platform_role
        FROM access_tokens a JOIN users u ON u.id = a.user_id
        WHERE a.id = ? AND a.user_id = ?
        """,
        (principal.credential_id, principal.user_id),
    ).fetchone()
    if not row or row[2] is not None or row[1] <= now or row[3] != "active":
        return None
    return msgspec.structs.replace(
        principal, platform_role=row[4], scopes=frozenset(str(row[0]).split())
    )


class TunnelManager:
    def __init__(
        self,
        writer: DatabaseWriter,
        vault: TunnelVault,
        settings: ManagerSettings | None = None,
        *,
        peer_verifier: PeerVerifier | None = None,
        db_path: Path | None = None,
    ) -> None:
        self.writer = writer
        self.vault = vault
        self.settings = settings or ManagerSettings()
        self.peer_verifier = peer_verifier or default_peer_verifier
        self._db_path = db_path
        self._runtimes: dict[str, TunnelRuntime] = {}
        self._leases: dict[str, Lease] = {}
        self._maintenance_task: asyncio.Task[None] | None = None
        self.on_sweep: Callable[[], Awaitable[None]] | None = None
        # Coalesce repeated tunnel.lease.denied audits: (user, target, reason) -> (window_start, suppressed_count)
        self._denied_audit_windows: dict[tuple[str, str, str], tuple[float, int]] = {}

    def _read_conn(self):
        return borrow_read_connection(self._db_path or get_db_path())

    async def _audit(
        self,
        action: str,
        outcome: str,
        principal: Principal | None,
        details: dict[str, Any],
        request_id: str | None = None,
    ) -> None:
        def write(conn: apsw.Connection) -> None:
            record_audit(
                conn,
                action,
                outcome,
                request_id or str(uuid_utils.uuid7()),
                actor_user_id=principal.user_id if principal else None,
                team_id=principal.team_id if principal else None,
                credential=principal.credential if principal else None,
                details=details,
            )

        try:
            await self.writer.execute_write(write)
        except Exception:
            logger.exception("Could not record tunnel audit event %s", action)

    async def start(self) -> None:
        if self._maintenance_task is None:
            self._maintenance_task = asyncio.create_task(self._maintenance())
        from server.tunnels.repository import list_keep_warm_tunnel_ids

        with self._read_conn() as conn:
            warm = list_keep_warm_tunnel_ids(conn)
        for tunnel_id in warm:
            self.runtime(tunnel_id).start()

    async def stop(self) -> None:
        task, self._maintenance_task = self._maintenance_task, None
        if task is not None:
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await task

        async def shutdown() -> None:
            for lease in list(self._leases.values()):
                await self.release(lease, "shutdown")
            for runtime in list(self._runtimes.values()):
                await runtime.close(state=TunnelState.DISABLED)

        with contextlib.suppress(TimeoutError):
            await asyncio.wait_for(shutdown(), 2.0)
        self._runtimes.clear()

    async def load_spec(self, tunnel_id: str) -> TunnelSpec | None:
        with self._read_conn() as conn:
            tunnel = get_tunnel(conn, tunnel_id)
            if tunnel is None:
                return None
            hops = get_hops(conn, tunnel_id)
        enabled = tunnel.enabled and (
            tunnel.owner_team_id is None or tunnel.owner_team_status == "active"
        )
        configs: list[HopConfig] = []
        for hop in hops:
            try:
                secret = self.vault.open(
                    hop.secret_encrypted,
                    HopSecret,
                    table="tunnel_hops",
                    row_id=hop_row_id(tunnel_id, hop.position),
                    purpose="hop_credential",
                    key_version=hop.key_version,
                )
            except ValueError:
                secret = HopSecret()
            configs.append(
                HopConfig(
                    position=hop.position,
                    host=hop.host,
                    port=hop.port,
                    username=hop.username,
                    auth_method=hop.auth_method,
                    secret=secret,
                    host_key_policy=hop.host_key_policy,
                    host_key=hop.host_key,
                )
            )
        return TunnelSpec(
            tunnel_id=tunnel_id,
            enabled=enabled and bool(configs),
            keep_warm=tunnel.keep_warm,
            max_connections=tunnel.max_connections,
            max_channels=tunnel.max_channels,
            hops=configs,
        )

    def runtime(self, tunnel_id: str) -> TunnelRuntime:
        runtime = self._runtimes.get(tunnel_id)
        if runtime is None:

            async def on_failed(code: str, message: str) -> None:
                await self._audit(
                    "tunnel.state",
                    "error",
                    None,
                    {"tunnelId": tunnel_id, "state": "failed", "code": code},
                )

            runtime = TunnelRuntime(
                tunnel_id,
                lambda: self.load_spec(tunnel_id),
                self.settings.runtime,
                has_leases=lambda: any(
                    lease.tunnel_id == tunnel_id for lease in self._leases.values()
                ),
                on_failed=on_failed,
            )
            self._runtimes[tunnel_id] = runtime
        return runtime

    def status(self, tunnel_id: str) -> dict[str, Any]:
        runtime = self._runtimes.get(tunnel_id)
        base: dict[str, Any] = (
            runtime.status()
            if runtime is not None
            else {
                "state": "idle",
                "last_error_code": None,
                "last_error_message": None,
                "connections": 0,
                "channels": 0,
                "connected_at": None,
            }
        )
        base["leases"] = sum(
            1 for lease in self._leases.values() if lease.tunnel_id == tunnel_id
        )
        return base

    def state(self, tunnel_id: str) -> str:
        runtime = self._runtimes.get(tunnel_id)
        return str(runtime.state) if runtime is not None else "idle"

    def leases_for_actor(self, user_id: str) -> int:
        return sum(
            1 for lease in self._leases.values() if lease.principal.user_id == user_id
        )

    async def acquire_tunnel(
        self,
        principal: Principal,
        tunnel_id: str,
        consumer: Consumer = "http",
        request_id: str | None = None,
    ) -> Lease:
        with self._read_conn() as conn:
            tunnel = get_tunnel(conn, tunnel_id)
            if tunnel is None:
                raise TesterError("tunnel.not_found", "Tunnel not found.", 404)
            if not tunnel.enabled:
                raise TesterError("tunnel.disabled", "This tunnel is disabled.", 409)
            if (
                tunnel.owner_team_id is not None
                and tunnel.owner_team_status != "active"
            ):
                raise TesterError(
                    "tunnel.disabled", "This tunnel's owner team is inactive.", 409
                )

            if principal.credential == "access_token" and not has_consumer_scopes(
                principal.scopes, consumer, "http", "write"
            ):
                raise TesterError(
                    "auth.forbidden",
                    f"Required token scope missing for {consumer} tunnel access.",
                    403,
                )
            allowed = is_manager(
                conn, principal.user_id, principal.platform_role, tunnel.owner_team_id
            )
            if not allowed:
                raise TesterError(
                    "tunnel.forbidden",
                    "Dynamic tunnel forwarding requires tunnel manager privileges.",
                    403,
                )

        if (
            self.leases_for_actor(principal.user_id)
            >= self.settings.max_leases_per_actor
        ):
            raise TesterError(
                "tunnel.limit", "You have too many open tunnel sessions.", 429
            )

        lease = Lease(
            principal=principal,
            target_id=f"dynamic:{tunnel.id}",
            tunnel_id=tunnel.id,
            target_host="",
            target_port=0,
            protocol="http",
            target_max_connections=max(4, tunnel.max_connections),
            access="read",
            consumer=consumer,
        )
        self._leases[lease.id] = lease
        await self._audit(
            "tunnel.lease.open",
            "success",
            principal,
            {
                "leaseId": lease.id,
                "tunnelId": tunnel.id,
                "targetId": lease.target_id,
                "consumer": consumer,
                "dynamic": True,
            },
            request_id,
        )
        return lease

    async def acquire(
        self,
        principal: Principal,
        target_id: str,
        access: Access,
        consumer: Consumer,
        request_id: str | None = None,
    ) -> Lease:
        with self._read_conn() as conn:
            try:
                target = authorize_use(conn, principal, target_id, access, consumer)
            except TesterError as exc:
                if exc.status_code in (403, 404):
                    await self._audit_lease_denied(
                        principal, target_id, access, exc.code, request_id
                    )
                raise
        if (
            self.leases_for_actor(principal.user_id)
            >= self.settings.max_leases_per_actor
        ):
            raise TesterError(
                "tunnel.limit", "You have too many open tunnel sessions.", 429
            )
        lease = Lease(
            principal=principal,
            target_id=target.id,
            tunnel_id=target.tunnel_id,
            target_host=target.target_host,
            target_port=target.target_port,
            protocol=target.protocol,
            target_max_connections=target.max_connections,
            access=access,
            consumer=consumer,
        )
        self._leases[lease.id] = lease
        await self._audit(
            "tunnel.lease.open",
            "success",
            principal,
            {
                "leaseId": lease.id,
                "targetId": target.id,
                "access": access,
                "consumer": consumer,
            },
            request_id,
        )
        return lease

    async def _audit_lease_denied(
        self,
        principal: Principal,
        target_id: str,
        access: Access,
        reason: str,
        request_id: str | None,
    ) -> None:
        key = (principal.user_id, target_id, reason)
        now = time.monotonic()
        entry = self._denied_audit_windows.get(key)
        if entry is not None and (now - entry[0]) < 60.0:
            self._denied_audit_windows[key] = (entry[0], entry[1] + 1)
            return
        suppressed = entry[1] if entry is not None else 0
        if len(self._denied_audit_windows) > 1024:
            self._denied_audit_windows.clear()
        self._denied_audit_windows[key] = (now, 0)
        details: dict[str, Any] = {
            "targetId": target_id,
            "access": access,
            "reason": reason,
        }
        if suppressed > 0:
            details["suppressedCount"] = suppressed
        await self._audit(
            "tunnel.lease.denied", "denied", principal, details, request_id
        )

    def _target_open(self, target_id: str) -> int:
        return sum(
            len(lease.channels)
            for lease in self._leases.values()
            if lease.target_id == target_id
        )

    async def connect(
        self,
        lease: Lease,
        host: str | None = None,
        port: int | None = None,
    ) -> Channel:
        if lease.closed:
            raise TesterError(
                "tunnel.lease_closed", "This tunnel session has ended.", 410
            )
        limit = self.settings.max_connections_per_lease
        if len(lease.channels) > limit:
            raise TesterError(
                "tunnel.limit", "This session has reached its connection limit.", 429
            )
        reserved = len(lease.channels) == limit
        if (
            not reserved
            and not lease.target_id.startswith("dynamic:")
            and self._target_open(lease.target_id) >= lease.target_max_connections
        ):
            raise TesterError(
                "tunnel.limit", "This target has reached its connection limit.", 429
            )
        dest_host = host or lease.target_host
        dest_port = port or lease.target_port
        try:
            channel = await self.runtime(lease.tunnel_id).open_channel(
                dest_host, dest_port
            )
        except TunnelError as exc:
            raise TesterError(exc.code, exc.message, exc.status) from exc
        if lease.closed:
            channel.close()
            raise TesterError(
                "tunnel.lease_closed", "This tunnel session has ended.", 410
            )

        def closed(item: Channel) -> None:
            lease.channels.discard(item)
            lease.bytes_in += item.bytes_in
            lease.bytes_out += item.bytes_out
            lease.last_activity = time.monotonic()

        channel.on_close(closed)
        lease.channels.add(channel)
        lease.connections_total += 1
        lease.last_activity = time.monotonic()
        return channel

    async def endpoint(self, lease: Lease) -> LeaseEndpoint:
        if lease.closed:
            raise TesterError(
                "tunnel.lease_closed", "This tunnel session has ended.", 410
            )
        if lease.endpoint is not None:
            return lease.endpoint

        if self.settings.use_tcp_endpoints:
            listen_port = 0

            async def handle_tcp(
                reader: asyncio.StreamReader, writer: asyncio.StreamWriter
            ) -> None:
                peer = writer.get_extra_info("peername")
                allowed = False
                with contextlib.suppress(Exception):
                    allowed = await self.peer_verifier(listen_port, (peer[0], peer[1]))
                if not allowed:
                    writer.close()
                    await self._audit(
                        "tunnel.lease.rejected_peer",
                        "denied",
                        lease.principal,
                        {"leaseId": lease.id, "targetId": lease.target_id},
                    )
                    return
                await self._serve(lease, reader, writer)

            server = await asyncio.start_server(handle_tcp, "127.0.0.1", 0)
            listen_port = server.sockets[0].getsockname()[1]
            lease.endpoint = LeaseEndpoint(
                kind="tcp", host="127.0.0.1", port=listen_port
            )
        else:
            if sys.platform == "win32":
                raise RuntimeError(
                    "Unix socket lease endpoints are not available on Windows."
                )
            directory = tempfile.mkdtemp(prefix="tester-lease-")
            os.chmod(directory, 0o700)
            name = (
                f".s.PGSQL.{lease.target_port}"
                if lease.protocol == "postgres"
                else "target.sock"
            )
            path = os.path.join(directory, name)

            async def handle_unix(
                reader: asyncio.StreamReader, writer: asyncio.StreamWriter
            ) -> None:
                await self._serve(lease, reader, writer)

            start_unix_server: Any = getattr(asyncio, "start_unix_server", None)
            if start_unix_server is None:
                raise RuntimeError(
                    "Unix socket lease endpoints are not available on this platform."
                )
            server = await start_unix_server(handle_unix, path)
            os.chmod(path, 0o600)
            lease.endpoint_dir = directory
            lease.endpoint = LeaseEndpoint(
                kind="unix", host=directory, port=lease.target_port, path=path
            )
        lease.server = server
        return lease.endpoint

    async def _serve(
        self, lease: Lease, reader: asyncio.StreamReader, writer: asyncio.StreamWriter
    ) -> None:
        task = asyncio.current_task()
        if task is not None:
            lease.pipes.add(task)
        try:
            try:
                channel = await self.connect(lease)
            except TesterError:
                writer.close()
                return

            async def upstream() -> None:
                while True:
                    data = await reader.read(65536)
                    if not data:
                        channel.write_eof()
                        return
                    channel.write(data)
                    await channel.drain()

            async def downstream() -> None:
                while True:
                    data = await channel.read(65536)
                    if not data:
                        with contextlib.suppress(Exception):
                            writer.write_eof()
                        return
                    writer.write(data)
                    await writer.drain()

            pipes = [asyncio.create_task(upstream()), asyncio.create_task(downstream())]
            try:
                await asyncio.wait(pipes, return_when=asyncio.FIRST_EXCEPTION)
            finally:
                for item in pipes:
                    if item.done() and not item.cancelled():
                        item.exception()
                    else:
                        item.cancel()
                channel.close()
                writer.close()
        finally:
            if task is not None:
                lease.pipes.discard(task)

    async def release(self, lease: Lease, reason: str = "consumer_closed") -> None:
        if lease.closed:
            return
        lease.closed = True
        self._leases.pop(lease.id, None)
        for channel in list(lease.channels):
            channel.close()
        if lease.server is not None:
            lease.server.close()
            with contextlib.suppress(Exception):
                await asyncio.wait_for(lease.server.wait_closed(), 1)
        for task in list(lease.pipes):
            task.cancel()
        if lease.endpoint_dir is not None:
            shutil.rmtree(lease.endpoint_dir, ignore_errors=True)
        await self._audit(
            "tunnel.lease.close",
            "success",
            lease.principal,
            {
                "leaseId": lease.id,
                "targetId": lease.target_id,
                "access": lease.access,
                "consumer": lease.consumer,
                "connections": lease.connections_total,
                "bytesIn": lease.bytes_in,
                "bytesOut": lease.bytes_out,
                "durationMs": int((time.monotonic() - lease.created_at) * 1000),
                "reason": reason,
            },
        )

    def _recheck_sync(self, lease: Lease) -> bool:
        with self._read_conn() as conn:
            principal = _credential_principal(conn, lease.principal, now_ms())
            if principal is None:
                return False
            try:
                target = authorize_use(
                    conn, principal, lease.target_id, lease.access, lease.consumer
                )
            except TesterError:
                return False
            lease.principal = principal
            lease.target_max_connections = target.max_connections
            return (target.target_host, target.target_port) == (
                lease.target_host,
                lease.target_port,
            )

    async def reauthorize(
        self,
        *,
        tunnel_id: str | None = None,
        target_id: str | None = None,
        user_id: str | None = None,
    ) -> int:
        """Re-check matching leases now. Returns how many were closed."""
        closed = 0
        for lease in list(self._leases.values()):
            if tunnel_id is not None and lease.tunnel_id != tunnel_id:
                continue
            if target_id is not None and lease.target_id != target_id:
                continue
            if user_id is not None and lease.principal.user_id != user_id:
                continue
            if self._recheck_sync(lease):
                lease.renewed_at = time.monotonic()
            else:
                await self.release(lease, "revoked")
                closed += 1
        return closed

    async def tunnel_changed(self, tunnel_id: str) -> None:
        await self.reauthorize(tunnel_id=tunnel_id)
        runtime = self._runtimes.get(tunnel_id)
        if runtime is not None:
            await runtime.reload()
        else:
            with self._read_conn() as conn:
                tunnel = get_tunnel(conn, tunnel_id)
            if tunnel is not None and tunnel.enabled and tunnel.keep_warm:
                self.runtime(tunnel_id).start()

    async def tunnel_deleted(self, tunnel_id: str) -> None:
        for lease in list(self._leases.values()):
            if lease.tunnel_id == tunnel_id:
                await self.release(lease, "deleted")
        runtime = self._runtimes.pop(tunnel_id, None)
        if runtime is not None:
            await runtime.close(state=TunnelState.DISABLED)

    async def exec_command(
        self,
        principal: Principal,
        tunnel_id: str,
        command: str,
        *,
        timeout_seconds: float = 60.0,
        request_id: str | None = None,
    ) -> dict[str, Any]:
        """Acquire a lease for `tunnel_id` and run `command` on its final SSH hop."""
        cleaned = command.strip()
        if not cleaned:
            raise TesterError("tunnel.invalid_command", "Command cannot be empty.", 400)
        lease = await self.acquire_tunnel(principal, tunnel_id, "http", request_id)
        try:
            result = await self.runtime(tunnel_id).exec_command(
                cleaned, timeout_seconds=timeout_seconds
            )
            await self._audit(
                "tunnel.exec",
                "success" if result["exitCode"] == 0 else "failure",
                principal,
                {
                    "tunnelId": tunnel_id,
                    "exitCode": result["exitCode"],
                    "durationMs": result["durationMs"],
                    "commandBytes": len(cleaned),
                },
                request_id,
            )
            return result
        finally:
            await self.release(lease, "done")

    async def retry(self, tunnel_id: str) -> None:
        await self.runtime(tunnel_id).retry()

    async def maintain_once(self) -> None:
        now = time.monotonic()
        for lease in list(self._leases.values()):
            if (
                not lease.channels
                and now - lease.last_activity > self.settings.lease_idle_seconds
            ):
                await self.release(lease, "idle")
                continue
            if now - lease.renewed_at >= self.settings.renew_interval_seconds:
                if self._recheck_sync(lease):
                    lease.renewed_at = now
                else:
                    await self.release(lease, "revoked")
        for tunnel_id, runtime in list(self._runtimes.items()):
            if runtime.state != TunnelState.READY or runtime.channel_count:
                continue
            if runtime.spec is not None and runtime.spec.keep_warm:
                continue
            if any(lease.tunnel_id == tunnel_id for lease in self._leases.values()):
                continue
            if runtime.idle_seconds() > self.settings.tunnel_idle_seconds:
                await runtime.close(state=TunnelState.IDLE)
        if self.on_sweep is not None:
            await self.on_sweep()

    async def _maintenance(self) -> None:
        while True:
            await asyncio.sleep(self.settings.maintenance_interval_seconds)
            try:
                await self.maintain_once()
            except Exception:
                logger.exception("Tunnel maintenance failed")
