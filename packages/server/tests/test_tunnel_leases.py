import asyncio
import socket
import sys
import time
from collections.abc import Awaitable, Callable

import pytest
from litestar.testing import TestClient
from seed import person, rows, sign_in, target, tunnel
from ssh_lab import SshLab

from server.app import create_app
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.paths import get_db_path
from server.security.keys import get_or_create_data_key
from server.tunnels.access import Principal
from server.tunnels.leases import (
    ManagerSettings,
    PeerVerifier,
    TunnelManager,
    default_peer_verifier,
)
from server.tunnels.supervisor import Channel, RuntimeSettings
from server.tunnels.vault import TunnelVault

FAST = RuntimeSettings(
    connect_timeout=5, channel_open_timeout=5, backoff_base=0.05, backoff_cap=0.1
)
needs_peer_lookup = pytest.mark.skipif(
    sys.platform == "darwin", reason="psutil needs root to map sockets to pids on macOS"
)

Scenario = Callable[[TunnelManager, Principal, str], Awaitable[None]]


def _seed(lab: SshLab, *, max_connections: int = 16) -> tuple[Principal, str]:
    """An admin and one HTTP target on a one-hop tunnel to an echo server."""
    echo = lab.echo()
    admin = person("lease-admin@test.local", platform_role="admin")
    with TestClient(app=create_app()) as client:
        sign_in(client, admin)
        tunnel_id = tunnel(client, lab, [echo])
        target_id = target(client, tunnel_id, echo, max_connections=max_connections)
    principal = Principal(
        user_id=admin.user_id,
        platform_role="admin",
        team_id=admin.team_id,
        credential="session",
        credential_id="lease-test",
        scopes=frozenset(),
    )
    return principal, target_id


def _run(
    principal: Principal,
    target_id: str,
    scenario: Scenario,
    settings: ManagerSettings,
    verifier: PeerVerifier | None = None,
) -> None:
    async def main() -> None:
        writer = DatabaseWriter(get_db_path())
        await writer.start()
        manager = TunnelManager(
            writer,
            TunnelVault(get_or_create_data_key()),
            settings,
            peer_verifier=verifier,
        )
        try:
            await scenario(manager, principal, target_id)
        finally:
            await manager.stop()
            await writer.stop()

    asyncio.run(main())


async def _echo(channel: Channel, data: bytes) -> bytes:
    channel.write(data)
    await channel.drain()
    return await channel.read(len(data))


def _limit(error: pytest.ExceptionInfo[TesterError]) -> str:
    assert error.value.code == "tunnel.limit"
    assert error.value.status_code == 429
    return error.value.message


def test_lease_limits_and_reserved_cancel_channel(ssh_lab: SshLab) -> None:
    principal, target_id = _seed(ssh_lab, max_connections=2)

    async def scenario(manager: TunnelManager, who: Principal, target: str) -> None:
        first = await manager.acquire(who, target, "read", "database")
        second = await manager.acquire(who, target, "read", "database")
        with pytest.raises(TesterError) as actor_limit:
            await manager.acquire(who, target, "read", "database")
        assert _limit(actor_limit) == "You have too many open tunnel sessions."

        one = await manager.connect(first)
        two = await manager.connect(first)
        with pytest.raises(TesterError) as target_limit:
            await manager.connect(second)
        assert _limit(target_limit) == "This target has reached its connection limit."

        cancel = await manager.connect(first)
        assert await _echo(cancel, b"stop") == b"stop"
        with pytest.raises(TesterError) as lease_limit:
            await manager.connect(first)
        assert _limit(lease_limit) == "This session has reached its connection limit."

        one.close()
        with pytest.raises(TesterError) as still_full:
            await manager.connect(second)
        assert _limit(still_full) == "This target has reached its connection limit."
        two.close()
        other = await manager.connect(second)
        assert await _echo(other, b"ok") == b"ok"
        assert first.connections_total == 3

        await manager.release(first)
        assert cancel.closed and not other.closed
        with pytest.raises(TesterError) as closed:
            await manager.connect(first)
        assert closed.value.code == "tunnel.lease_closed"
        assert closed.value.status_code == 410
        third = await manager.acquire(who, target, "read", "database")
        assert manager.leases_for_actor(who.user_id) == 2
        await manager.release(third)

    _run(
        principal,
        target_id,
        scenario,
        ManagerSettings(
            runtime=FAST, max_leases_per_actor=2, max_connections_per_lease=2
        ),
    )
    closes = rows(
        "SELECT details_json FROM audit_events WHERE action = 'tunnel.lease.close'"
    )
    assert any('"connections": 3' in details for (details,) in closes)


@needs_peer_lookup
def test_tcp_lease_endpoint_serves_this_process_and_its_children(
    ssh_lab: SshLab,
) -> None:
    principal, target_id = _seed(ssh_lab)

    async def scenario(manager: TunnelManager, who: Principal, target: str) -> None:
        lease = await manager.acquire(who, target, "read", "database")
        endpoint = await manager.endpoint(lease)
        assert endpoint.kind == "tcp" and endpoint.host == "127.0.0.1"
        assert endpoint.port is not None

        reader, writer = await asyncio.open_connection("127.0.0.1", endpoint.port)
        writer.write(b"from-parent")
        await writer.drain()
        assert await reader.readexactly(11) == b"from-parent"
        writer.close()

        child = await asyncio.create_subprocess_exec(
            sys.executable,
            "-c",
            "import socket, sys\n"
            f"s = socket.create_connection(('127.0.0.1', {endpoint.port}), timeout=10)\n"
            "s.sendall(b'from-child')\n"
            "data = b''\n"
            "while len(data) < 10:\n"
            "    chunk = s.recv(10 - len(data))\n"
            "    if not chunk: break\n"
            "    data += chunk\n"
            "sys.stdout.write(data.decode())\n",
            stdout=asyncio.subprocess.PIPE,
        )
        output, _ = await asyncio.wait_for(child.communicate(), 30)
        assert output == b"from-child"

        with socket.socket() as unused:
            unused.bind(("127.0.0.1", 0))
            stray = unused.getsockname()[1]
        assert await default_peer_verifier(endpoint.port, ("127.0.0.1", stray)) is False

    _run(
        principal,
        target_id,
        scenario,
        ManagerSettings(runtime=FAST, use_tcp_endpoints=True),
    )


def test_tcp_lease_endpoint_rejects_unverified_peers(ssh_lab: SshLab) -> None:
    principal, target_id = _seed(ssh_lab)
    checked: list[tuple[int, tuple[str, int]]] = []

    async def reject(listen_port: int, peer: tuple[str, int]) -> bool:
        checked.append((listen_port, peer))
        return False

    async def scenario(manager: TunnelManager, who: Principal, target: str) -> None:
        lease = await manager.acquire(who, target, "read", "database")
        endpoint = await manager.endpoint(lease)
        assert endpoint.port is not None
        reader, writer = await asyncio.open_connection("127.0.0.1", endpoint.port)
        try:
            writer.write(b"let me in")
            await writer.drain()
            answer = await asyncio.wait_for(reader.read(100), 10)
        except ConnectionResetError:
            answer = b""
        assert answer == b""
        writer.close()
        assert lease.connections_total == 0
        assert checked and checked[0][0] == endpoint.port
        for _ in range(100):
            if rows(
                "SELECT 1 FROM audit_events WHERE action = 'tunnel.lease.rejected_peer'"
            ):
                break
            await asyncio.sleep(0.02)

    _run(
        principal,
        target_id,
        scenario,
        ManagerSettings(runtime=FAST, use_tcp_endpoints=True),
        verifier=reject,
    )
    rejected = rows(
        "SELECT outcome FROM audit_events WHERE action = 'tunnel.lease.rejected_peer'"
    )
    assert rejected == [("denied",)]


def test_shutdown_closes_leases_within_two_seconds(ssh_lab: SshLab) -> None:
    principal, target_id = _seed(ssh_lab)

    async def scenario(manager: TunnelManager, who: Principal, target: str) -> None:
        leases = [
            await manager.acquire(who, target, "read", "database") for _ in range(3)
        ]
        channels = [await manager.connect(lease) for lease in leases]
        for channel in channels:
            assert await _echo(channel, b"x") == b"x"
        started = time.monotonic()
        await manager.stop()
        assert time.monotonic() - started < 2.5
        assert all(lease.closed for lease in leases)
        assert manager.leases_for_actor(who.user_id) == 0

    _run(principal, target_id, scenario, ManagerSettings(runtime=FAST))
    reasons = rows(
        "SELECT details_json FROM audit_events WHERE action = 'tunnel.lease.close'"
    )
    assert len([1 for (details,) in reasons if '"reason": "shutdown"' in details]) == 3
