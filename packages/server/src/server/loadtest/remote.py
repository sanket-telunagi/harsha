"""SSH sessions to load-test runners, direct or through a tunnel target."""

import asyncio
import contextlib
import socket
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any, Literal, cast

import asyncssh

from server.errors import TesterError
from server.loadtest import k6
from server.tunnels.access import Principal
from server.tunnels.leases import Lease, TunnelManager
from server.tunnels.supervisor import (
    HopConfig,
    RuntimeSettings,
    TunnelError,
    client_auth,
    connect_hop,
    fetch_host_key,
    public_key_line,
)
from server.tunnels.vault import HopSecret

MAX_OUTPUT_BYTES = 2 * 1024 * 1024
SSH_SETTINGS = RuntimeSettings(keepalive_interval=15.0, keepalive_count_max=4)


class RunnerAddress:
    __slots__ = (
        "auth_method",
        "connection",
        "host",
        "host_key",
        "port",
        "secret",
        "target_id",
        "username",
    )

    def __init__(
        self,
        *,
        connection: Literal["direct", "tunnel"],
        host: str | None,
        port: int | None,
        target_id: str | None,
        username: str,
        auth_method: str,
        secret: HopSecret,
        host_key: str | None,
    ) -> None:
        self.connection = connection
        self.host = host
        self.port = port
        self.target_id = target_id
        self.username = username
        self.auth_method = auth_method
        self.secret = secret
        self.host_key = host_key

    def hop(self, host: str, port: int) -> HopConfig:
        return HopConfig(
            position=1,
            host=host,
            port=port,
            username=self.username,
            auth_method="password" if self.auth_method == "password" else "key",
            secret=self.secret,
            host_key_policy="pinned",
            host_key=self.host_key,
        )


def _error(exc: TunnelError) -> TesterError:
    message = exc.message.replace("Hop 1", "The runner").replace("hop 1", "the runner")
    return TesterError(exc.code.replace("tunnel.", "loadtest."), message, exc.status)


class Remote:
    def __init__(
        self, conn: asyncssh.SSHClientConnection, closer: Callable[[], Awaitable[None]]
    ) -> None:
        self.conn = conn
        self._closer = closer

    async def close(self) -> None:
        self.conn.close()
        with contextlib.suppress(Exception):
            await self.conn.wait_closed()
        await self._closer()

    @property
    def closed(self) -> bool:
        return self.conn.is_closed()

    async def run(
        self, command: str, *, stdin: str | None = None, limit: float = 60.0
    ) -> tuple[int, str, str]:
        try:
            result = await asyncio.wait_for(
                self.conn.run(command, input=stdin, check=False, encoding="utf-8"),
                limit,
            )
        except TimeoutError as exc:
            raise TesterError(
                "loadtest.remote_timeout", "The runner did not answer in time.", 504
            ) from exc
        except (OSError, asyncssh.Error) as exc:
            raise TesterError(
                "loadtest.remote_failed", f"The runner command failed: {exc}", 502
            ) from exc
        stdout = str(result.stdout or "")[:MAX_OUTPUT_BYTES]
        stderr = str(result.stderr or "")[:MAX_OUTPUT_BYTES]
        return int(result.exit_status or 0), stdout, stderr

    async def put(self, remote_path: str, data: bytes, mode: int = 0o600) -> None:
        try:
            async with self.conn.start_sftp_client() as sftp:
                async with sftp.open(remote_path, "wb") as handle:
                    await handle.write(data)
                await sftp.chmod(remote_path, mode)
        except (OSError, asyncssh.Error) as exc:
            raise TesterError(
                "loadtest.upload_failed",
                f"Could not write {remote_path} on the runner: {exc}",
                502,
            ) from exc

    async def put_file(self, local: Path, remote_path: str, mode: int = 0o755) -> None:
        try:
            async with self.conn.start_sftp_client() as sftp:
                await sftp.put(str(local), remote_path)
                await sftp.chmod(remote_path, mode)
        except (OSError, asyncssh.Error) as exc:
            raise TesterError(
                "loadtest.upload_failed",
                f"Could not upload k6 to the runner: {exc}",
                502,
            ) from exc

    async def http_get(self, port: int, path: str, limit: float = 5.0) -> bytes:
        """GET from a loopback port on the runner, over a direct-tcpip channel if allowed."""
        try:
            reader, writer = await asyncio.wait_for(
                cast(Any, self.conn).open_connection("127.0.0.1", port, encoding=None),
                limit,
            )
        except asyncssh.ChannelOpenError:
            code, out, _ = await self.run(k6.fetch_command(port, path), limit=limit + 2)
            if code != 0:
                raise TesterError(
                    "loadtest.metrics_unavailable", "k6 is not answering yet.", 503
                ) from None
            return out.encode()
        except (TimeoutError, OSError, asyncssh.Error) as exc:
            raise TesterError(
                "loadtest.metrics_unavailable", "k6 is not answering yet.", 503
            ) from exc
        try:
            writer.write(k6.http_get(port, path))
            raw = await asyncio.wait_for(reader.read(MAX_OUTPUT_BYTES), limit)
        except (TimeoutError, OSError, asyncssh.Error) as exc:
            raise TesterError(
                "loadtest.metrics_unavailable", "k6 is not answering yet.", 503
            ) from exc
        finally:
            writer.close()
        status, body = k6.http_body(raw)
        if status != 200:
            raise TesterError(
                "loadtest.metrics_unavailable", "k6 is not answering yet.", 503
            )
        return body


async def _through_tunnel(
    manager: TunnelManager, principal: Principal, target_id: str, request_id: str | None
) -> tuple[socket.socket, Lease]:
    lease = await manager.acquire(principal, target_id, "write", "loadtest", request_id)
    if lease.protocol != "tcp":
        await manager.release(lease, "consumer_closed")
        raise TesterError(
            "loadtest.invalid_target",
            "Runners reached through a tunnel need a tcp target on the runner's SSH port.",
            400,
        )
    try:
        endpoint = await manager.endpoint(lease)
        if endpoint.kind == "tcp":
            sock = socket.create_connection(
                (endpoint.host, endpoint.port or 0), timeout=10
            )
        else:
            sock = socket.socket(cast(Any, socket).AF_UNIX, socket.SOCK_STREAM)
            sock.settimeout(10)
            sock.connect(endpoint.path or "")
        sock.setblocking(False)
    except BaseException:
        await manager.release(lease, "consumer_closed")
        raise
    return sock, lease


async def open_remote(
    address: RunnerAddress,
    *,
    manager: TunnelManager | None,
    principal: Principal,
    request_id: str | None = None,
) -> Remote:
    if address.connection == "direct":
        assert address.host is not None and address.port is not None
        try:
            conn = await connect_hop(
                address.hop(address.host, address.port), None, SSH_SETTINGS
            )
        except TunnelError as exc:
            raise _error(exc) from exc

        async def nothing() -> None:
            return None

        return Remote(conn, nothing)

    if manager is None:
        raise TesterError(
            "tunnel.unavailable", "Tunnels aren't running in this server process.", 503
        )
    sock, lease = await _through_tunnel(
        manager, principal, address.target_id or "", request_id
    )
    hop = address.hop(lease.target_host, lease.target_port)
    try:
        conn = await asyncssh.connect(
            sock=sock,
            username=hop.username,
            known_hosts=([asyncssh.import_public_key(hop.host_key or "")], [], []),
            config=[],
            agent_path=None,
            agent_forwarding=False,
            gss_auth=False,
            kbdint_auth=False,
            host_based_auth=False,
            keepalive_interval=SSH_SETTINGS.keepalive_interval,
            keepalive_count_max=SSH_SETTINGS.keepalive_count_max,
            login_timeout=SSH_SETTINGS.connect_timeout,
            **_auth(hop),
        )
    except asyncssh.PermissionDenied as exc:
        await manager.release(lease, "consumer_closed")
        raise TesterError(
            "loadtest.auth_failed", "The runner rejected the credential.", 502
        ) from exc
    except asyncssh.HostKeyNotVerifiable as exc:
        await manager.release(lease, "consumer_closed")
        raise TesterError(
            "loadtest.host_key_mismatch",
            "The runner presented a host key that does not match the approved key.",
            502,
        ) from exc
    except (OSError, asyncssh.Error, ValueError) as exc:
        await manager.release(lease, "consumer_closed")
        raise TesterError(
            "loadtest.unreachable", f"Could not reach the runner: {exc}", 502
        ) from exc

    async def release() -> None:
        await manager.release(lease, "consumer_closed")

    return Remote(conn, release)


def _auth(hop: HopConfig) -> dict[str, Any]:
    try:
        return client_auth(hop)
    except TunnelError as exc:
        raise _error(exc) from exc


async def read_host_key(
    address: RunnerAddress,
    *,
    manager: TunnelManager | None,
    principal: Principal,
    request_id: str | None = None,
) -> tuple[str, str]:
    """The runner's host key line and fingerprint, for the manager to approve."""
    if address.connection == "direct":
        assert address.host is not None and address.port is not None
        try:
            key = await fetch_host_key(
                address.hop(address.host, address.port), None, SSH_SETTINGS
            )
        except TunnelError as exc:
            raise _error(exc) from exc
        return public_key_line(key), key.get_fingerprint("sha256")
    if manager is None:
        raise TesterError(
            "tunnel.unavailable", "Tunnels aren't running in this server process.", 503
        )
    sock, lease = await _through_tunnel(
        manager, principal, address.target_id or "", request_id
    )
    try:
        key = await asyncio.wait_for(
            asyncssh.get_server_host_key(sock=sock, config=[]),
            SSH_SETTINGS.connect_timeout,
        )
    except (TimeoutError, OSError, asyncssh.Error) as exc:
        raise TesterError(
            "loadtest.unreachable", f"Could not reach the runner: {exc}", 502
        ) from exc
    finally:
        await manager.release(lease, "consumer_closed")
    if key is None:
        raise TesterError(
            "loadtest.unreachable", "The runner did not present a host key.", 502
        )
    return public_key_line(key), key.get_fingerprint("sha256")
