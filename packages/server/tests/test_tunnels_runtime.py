import asyncio
import os

import asyncssh
import pytest
from ssh_lab import Bastion, SshLab, private_key_text

from server.errors import TesterError
from server.tunnels.egress import validate_target_host
from server.tunnels.supervisor import (
    HopConfig,
    RuntimeSettings,
    TunnelError,
    TunnelRuntime,
    TunnelSpec,
    TunnelState,
    check_hops,
)
from server.tunnels.vault import HopSecret, TunnelVault

FAST = RuntimeSettings(
    connect_timeout=5,
    channel_open_timeout=5,
    backoff_base=0.05,
    backoff_cap=0.1,
)


def _password_hop(
    bastion: Bastion,
    position: int,
    *,
    password: str = "pw",
    host_key: str | None = None,
) -> HopConfig:
    return HopConfig(
        position=position,
        host="127.0.0.1",
        port=bastion.port,
        username=bastion.username,
        auth_method="password",
        secret=HopSecret(password=password),
        host_key=host_key,
    )


def _key_hop(
    bastion: Bastion,
    position: int,
    key: asyncssh.SSHKey,
    *,
    host_key: str | None = None,
) -> HopConfig:
    return HopConfig(
        position=position,
        host="127.0.0.1",
        port=bastion.port,
        username=bastion.username,
        auth_method="key",
        secret=HopSecret(private_key=private_key_text(key)),
        host_key=host_key,
    )


def _two_hops(lab: SshLab) -> tuple[Bastion, Bastion, asyncssh.SSHKey, int]:
    echo_port = lab.echo()
    client_key = asyncssh.generate_private_key("ssh-ed25519")
    inner = lab.bastion(
        authorized_keys=[client_key], permit_open={("127.0.0.1", echo_port)}
    )
    outer = lab.bastion(password="pw", permit_open={("127.0.0.1", inner.port)})
    return outer, inner, client_key, echo_port


def test_vault_binds_ciphertext_to_its_row() -> None:
    vault = TunnelVault(os.urandom(32))
    blob = vault.seal(
        HopSecret(password="s3cret"),
        table="tunnel_hops",
        row_id="t1:1",
        purpose="hop_credential",
    )
    opened = vault.open(
        blob,
        HopSecret,
        table="tunnel_hops",
        row_id="t1:1",
        purpose="hop_credential",
        key_version=1,
    )
    assert opened.password == "s3cret"
    assert b"s3cret" not in blob
    with pytest.raises(ValueError):
        vault.open(
            blob,
            HopSecret,
            table="tunnel_hops",
            row_id="t1:2",
            purpose="hop_credential",
            key_version=1,
        )


@pytest.mark.parametrize(
    "host",
    [
        "169.254.169.254",
        "metadata.google.internal",
        "0.0.0.0",
        "[fe80::1]",
        "224.0.0.1",
    ],
)
def test_egress_blocks_metadata_and_link_local(host: str) -> None:
    with pytest.raises(TesterError) as error:
        validate_target_host(host, allow_bastion_loopback=True)
    assert error.value.code == "tunnel.target_blocked"


def test_egress_loopback_needs_flag() -> None:
    with pytest.raises(TesterError):
        validate_target_host("127.0.0.1", allow_bastion_loopback=False)
    with pytest.raises(TesterError):
        validate_target_host("LOCALHOST", allow_bastion_loopback=False)
    assert validate_target_host("127.0.0.1", allow_bastion_loopback=True) == "127.0.0.1"
    assert (
        validate_target_host("db.internal.", allow_bastion_loopback=False)
        == "db.internal"
    )
    assert (
        validate_target_host("::ffff:10.0.0.5", allow_bastion_loopback=False)
        == "10.0.0.5"
    )


def test_check_hops_approves_keys_one_hop_at_a_time(ssh_lab: SshLab) -> None:
    outer, inner, client_key, echo_port = _two_hops(ssh_lab)

    async def scenario() -> None:
        results, probe = await check_hops(
            [_password_hop(outer, 1), _key_hop(inner, 2, client_key)], FAST
        )
        assert [r.status for r in results] == ["host_key_unverified", "not_tested"]
        assert results[0].fingerprint == outer.fingerprint
        assert results[0].host_key == outer.host_key_line
        assert probe is None
        assert outer.connections == 1

        results, _ = await check_hops(
            [
                _password_hop(outer, 1, host_key=outer.host_key_line),
                _key_hop(inner, 2, client_key),
            ],
            FAST,
        )
        assert [r.status for r in results] == ["ok", "host_key_unverified"]
        assert results[1].fingerprint == inner.fingerprint

        results, probe = await check_hops(
            [
                _password_hop(outer, 1, host_key=outer.host_key_line),
                _key_hop(inner, 2, client_key, host_key=inner.host_key_line),
            ],
            FAST,
            ("127.0.0.1", echo_port),
        )
        assert [r.status for r in results] == ["ok", "ok"]
        assert all(
            r.connection_ms is not None and r.connection_ms >= 0 for r in results
        )
        assert probe is not None and probe.status == "ok"
        assert ("127.0.0.1", inner.port) in outer.forwards
        assert ("127.0.0.1", echo_port) in inner.forwards

    asyncio.run(scenario())


def test_check_hops_reports_mismatch_auth_and_refused_forward(ssh_lab: SshLab) -> None:
    outer, inner, client_key, echo_port = _two_hops(ssh_lab)
    impostor = asyncssh.generate_private_key("ssh-ed25519")
    impostor_line = impostor.export_public_key("openssh").decode().strip()

    async def scenario() -> None:
        results, _ = await check_hops(
            [_password_hop(outer, 1, host_key=impostor_line)], FAST
        )
        assert results[0].status == "host_key_mismatch"
        assert results[0].host_key == outer.host_key_line

        results, _ = await check_hops(
            [_password_hop(outer, 1, password="wrong", host_key=outer.host_key_line)],
            FAST,
        )
        assert results[0].status == "auth_failed"

        hops = [
            _password_hop(outer, 1, host_key=outer.host_key_line),
            _key_hop(inner, 2, client_key, host_key=inner.host_key_line),
        ]
        _, probe = await check_hops(hops, FAST, ("127.0.0.1", echo_port + 1))
        assert probe is not None and probe.status == "unreachable"

    asyncio.run(scenario())


def test_runtime_carries_bytes_through_two_hops(ssh_lab: SshLab) -> None:
    outer, inner, client_key, echo_port = _two_hops(ssh_lab)
    spec = TunnelSpec(
        tunnel_id="t1",
        enabled=True,
        keep_warm=False,
        max_connections=1,
        max_channels=2,
        hops=[
            _password_hop(outer, 1, host_key=outer.host_key_line),
            _key_hop(inner, 2, client_key, host_key=inner.host_key_line),
        ],
    )

    async def load() -> TunnelSpec:
        return spec

    async def scenario() -> None:
        runtime = TunnelRuntime("t1", load, FAST, has_leases=lambda: True)
        try:
            first = await runtime.open_channel("127.0.0.1", echo_port)
            second = await runtime.open_channel("127.0.0.1", echo_port)
            assert runtime.state == TunnelState.READY
            assert runtime.status()["connections"] == 1
            assert runtime.status()["channels"] == 2
            with pytest.raises(TunnelError) as limit:
                await runtime.open_channel("127.0.0.1", echo_port)
            assert limit.value.code == "tunnel.limit"

            first.write(b"ping")
            await first.drain()
            assert await first.read(4) == b"ping"
            second.write(b"pong")
            await second.drain()
            assert await second.read(4) == b"pong"
            assert first.bytes_in == 4 and first.bytes_out == 4

            first.close()
            second.close()
            assert runtime.status()["channels"] == 0
        finally:
            await runtime.close()

    asyncio.run(scenario())


def test_runtime_does_not_retry_rejected_credentials(ssh_lab: SshLab) -> None:
    outer = ssh_lab.bastion(password="pw")
    failures: list[str] = []
    spec = TunnelSpec(
        tunnel_id="t2",
        enabled=True,
        keep_warm=True,
        max_connections=1,
        max_channels=4,
        hops=[_password_hop(outer, 1, password="nope", host_key=outer.host_key_line)],
    )

    async def load() -> TunnelSpec:
        return spec

    async def on_failed(code: str, message: str) -> None:
        failures.append(code)

    async def scenario() -> None:
        runtime = TunnelRuntime(
            "t2", load, FAST, has_leases=lambda: True, on_failed=on_failed
        )
        try:
            with pytest.raises(TunnelError) as error:
                await runtime.ensure_ready(3)
            assert error.value.code == "tunnel.auth_failed"
            await asyncio.sleep(0.4)
            assert runtime.state == TunnelState.FAILED
            assert outer.connections == 1
            assert failures == ["tunnel.auth_failed"]
        finally:
            await runtime.close()

    asyncio.run(scenario())


def test_runtime_reconnects_after_connection_loss(ssh_lab: SshLab) -> None:
    echo_port = ssh_lab.echo()
    outer = ssh_lab.bastion(password="pw")
    spec = TunnelSpec(
        tunnel_id="t3",
        enabled=True,
        keep_warm=True,
        max_connections=1,
        max_channels=4,
        hops=[_password_hop(outer, 1, host_key=outer.host_key_line)],
    )

    async def load() -> TunnelSpec:
        return spec

    async def scenario() -> None:
        runtime = TunnelRuntime("t3", load, FAST, has_leases=lambda: False)
        try:
            await runtime.ensure_ready(5)
            assert outer.connections == 1
            chain_conn = runtime._chains[0].last  # pyright: ignore[reportPrivateUsage]
            chain_conn.abort()
            for _ in range(50):
                await asyncio.sleep(0.05)
                if outer.connections >= 2 and runtime.state == TunnelState.READY:
                    break
            assert outer.connections >= 2
            assert runtime.state == TunnelState.READY
            channel = await runtime.open_channel("127.0.0.1", echo_port)
            channel.write(b"x")
            await channel.drain()
            assert await channel.read(1) == b"x"
            channel.close()
        finally:
            await runtime.close()

    asyncio.run(scenario())
