import asyncio
import contextlib
import logging
import random
import time
from collections.abc import Awaitable, Callable
from enum import StrEnum
from typing import Any, cast

import asyncssh
import msgspec

from server.tunnels.vault import HopSecret

logger = logging.getLogger(__name__)


class TunnelState(StrEnum):
    DISABLED = "disabled"
    IDLE = "idle"
    CONNECTING = "connecting"
    READY = "ready"
    RECONNECTING = "reconnecting"
    FAILED = "failed"


class TunnelError(Exception):
    def __init__(
        self, code: str, message: str, status: int = 503, *, retryable: bool = False
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status
        self.retryable = retryable


class HopConfig(msgspec.Struct, frozen=True, kw_only=True):
    position: int
    host: str
    port: int
    username: str
    auth_method: str
    secret: HopSecret
    host_key_policy: str = "pinned"
    host_key: str | None = None


class TunnelSpec(msgspec.Struct, frozen=True, kw_only=True):
    tunnel_id: str
    enabled: bool
    keep_warm: bool
    max_connections: int
    max_channels: int
    hops: list[HopConfig]


class RuntimeSettings(msgspec.Struct, frozen=True, kw_only=True):
    keepalive_interval: float = 15.0
    keepalive_count_max: int = 3
    connect_timeout: float = 10.0
    channel_open_timeout: float = 10.0
    backoff_base: float = 1.0
    backoff_cap: float = 30.0
    channels_per_connection: int = 16


class HopTestResult(msgspec.Struct, frozen=True, kw_only=True):
    position: int
    status: str
    connection_ms: int | None = None
    fingerprint: str | None = None
    host_key: str | None = None
    message: str | None = None


class TargetProbeResult(msgspec.Struct, frozen=True, kw_only=True):
    status: str
    channel_open_ms: int | None = None
    message: str | None = None


def public_key_line(key: asyncssh.SSHKey) -> str:
    return key.export_public_key("openssh").decode("ascii").strip()


def host_key_fingerprint(host_key: str) -> str:
    try:
        return asyncssh.import_public_key(host_key).get_fingerprint("sha256")
    except (asyncssh.KeyImportError, ValueError) as exc:
        raise TunnelError(
            "tunnel.invalid_host_key", "The host key is not a valid public key.", 400
        ) from exc


def client_public_key(hop: HopConfig) -> tuple[str, str] | None:
    """The hop's public key line and SHA256 fingerprint, for key-based hops."""
    if hop.auth_method == "password" or not hop.secret.private_key:
        return None
    key = _import_private_key(hop)
    return public_key_line(key), key.get_fingerprint("sha256")


def _import_private_key(hop: HopConfig) -> asyncssh.SSHKey:
    try:
        return asyncssh.import_private_key(
            hop.secret.private_key or "", hop.secret.passphrase or None
        )
    except (asyncssh.KeyImportError, asyncssh.KeyEncryptionError, ValueError) as exc:
        raise TunnelError(
            "tunnel.credential_invalid",
            f"Hop {hop.position}: the private key or its passphrase is not valid.",
            400,
        ) from exc


def client_auth(hop: HopConfig) -> dict[str, Any]:
    if hop.auth_method == "password":
        if not hop.secret.password:
            raise TunnelError(
                "tunnel.credential_invalid",
                f"Hop {hop.position} needs a password.",
                400,
            )
        # client_keys=None disables public-key auth; an empty list would load ~/.ssh keys.
        return {
            "client_keys": None,
            "password": hop.secret.password,
            "preferred_auth": "password",
        }
    key = _import_private_key(hop)
    if hop.auth_method == "certificate":
        if not hop.secret.certificate:
            raise TunnelError(
                "tunnel.credential_invalid",
                f"Hop {hop.position} needs an OpenSSH certificate.",
                400,
            )
        try:
            certificate = asyncssh.import_certificate(hop.secret.certificate)
        except (asyncssh.KeyImportError, ValueError) as exc:
            raise TunnelError(
                "tunnel.credential_invalid",
                f"Hop {hop.position}: the certificate is not valid.",
                400,
            ) from exc
        return {"client_keys": [(key, certificate)], "preferred_auth": "publickey"}
    return {"client_keys": [key], "preferred_auth": "publickey"}


def _known_hosts(
    hop: HopConfig,
) -> tuple[list[asyncssh.SSHKey], list[asyncssh.SSHKey], list[asyncssh.SSHKey]]:
    if hop.host_key is None:
        raise TunnelError(
            "tunnel.host_key_required",
            f"Hop {hop.position} has no approved host key.",
            400,
        )
    try:
        key = asyncssh.import_public_key(hop.host_key)
    except (asyncssh.KeyImportError, ValueError) as exc:
        raise TunnelError(
            "tunnel.invalid_host_key",
            f"Hop {hop.position}: the host key is not valid.",
            400,
        ) from exc
    if hop.host_key_policy == "ca":
        return ([], [key], [])
    return ([key], [], [])


def _describe(exc: BaseException) -> str:
    text = str(exc).strip()
    return text or type(exc).__name__


async def connect_hop(
    hop: HopConfig,
    tunnel: asyncssh.SSHClientConnection | None,
    settings: RuntimeSettings,
) -> asyncssh.SSHClientConnection:
    options: dict[str, Any] = {
        "username": hop.username,
        "known_hosts": _known_hosts(hop),
        "config": [],
        "agent_path": None,
        "agent_forwarding": False,
        "agent_identities": None,
        "gss_auth": False,
        "kbdint_auth": False,
        "host_based_auth": False,
        "keepalive_interval": settings.keepalive_interval,
        "keepalive_count_max": settings.keepalive_count_max,
        "connect_timeout": settings.connect_timeout,
        "login_timeout": settings.connect_timeout,
        **client_auth(hop),
    }
    if tunnel is not None:
        options["tunnel"] = tunnel
    try:
        return await asyncssh.connect(hop.host, hop.port, **options)
    except asyncssh.PermissionDenied as exc:
        raise TunnelError(
            "tunnel.auth_failed", f"Hop {hop.position} rejected the credential.", 503
        ) from exc
    except asyncssh.HostKeyNotVerifiable as exc:
        raise TunnelError(
            "tunnel.host_key_mismatch",
            f"Hop {hop.position} presented a host key that does not match the approved key.",
            503,
        ) from exc
    except asyncssh.ChannelOpenError as exc:
        raise TunnelError(
            "tunnel.unreachable",
            f"Hop {hop.position - 1} could not reach hop {hop.position}: {exc.reason}",
            503,
            retryable=True,
        ) from exc
    except (OSError, asyncssh.Error) as exc:
        raise TunnelError(
            "tunnel.unreachable",
            f"Hop {hop.position} is unreachable: {_describe(exc)}",
            503,
            retryable=True,
        ) from exc


async def fetch_host_key(
    hop: HopConfig,
    tunnel: asyncssh.SSHClientConnection | None,
    settings: RuntimeSettings,
) -> asyncssh.SSHKey:
    """Read a hop's host key without authenticating."""
    options: dict[str, Any] = {"config": []}
    if tunnel is not None:
        options["tunnel"] = tunnel
    try:
        key = await asyncio.wait_for(
            asyncssh.get_server_host_key(hop.host, hop.port, **options),
            settings.connect_timeout,
        )
    except (OSError, asyncssh.Error) as exc:
        raise TunnelError(
            "tunnel.unreachable",
            f"Hop {hop.position} is unreachable: {_describe(exc)}",
            503,
            retryable=True,
        ) from exc
    if key is None:
        raise TunnelError(
            "tunnel.unreachable", f"Hop {hop.position} did not present a host key.", 503
        )
    return key


async def close_connections(conns: list[asyncssh.SSHClientConnection]) -> None:
    for conn in reversed(conns):
        conn.close()
    for conn in reversed(conns):
        with contextlib.suppress(Exception):
            await asyncio.wait_for(conn.wait_closed(), 2)


_TEST_STATUS = {
    "tunnel.auth_failed": "auth_failed",
    "tunnel.unreachable": "unreachable",
    "tunnel.credential_invalid": "credential_invalid",
    "tunnel.invalid_host_key": "invalid_host_key",
}


async def check_hops(
    hops: list[HopConfig],
    settings: RuntimeSettings,
    target: tuple[str, int] | None = None,
) -> tuple[list[HopTestResult], TargetProbeResult | None]:
    """Connect hop by hop. A hop without an approved key returns its key and stops."""
    results: list[HopTestResult] = []
    conns: list[asyncssh.SSHClientConnection] = []
    probe: TargetProbeResult | None = None
    try:
        for hop in hops:
            tunnel = conns[-1] if conns else None
            if hop.host_key is None:
                try:
                    key = await fetch_host_key(hop, tunnel, settings)
                except TunnelError as exc:
                    results.append(
                        HopTestResult(
                            position=hop.position,
                            status="unreachable",
                            message=exc.message,
                        )
                    )
                    break
                results.append(
                    HopTestResult(
                        position=hop.position,
                        status="host_key_unverified",
                        fingerprint=key.get_fingerprint("sha256"),
                        host_key=public_key_line(key),
                        message="Confirm this fingerprint with the bastion's administrator.",
                    )
                )
                break
            try:
                started = time.perf_counter()
                conn = await connect_hop(hop, tunnel, settings)
            except TunnelError as exc:
                if exc.code == "tunnel.host_key_mismatch":
                    presented: asyncssh.SSHKey | None = None
                    with contextlib.suppress(TunnelError):
                        presented = await fetch_host_key(hop, tunnel, settings)
                    results.append(
                        HopTestResult(
                            position=hop.position,
                            status="host_key_mismatch",
                            fingerprint=presented.get_fingerprint("sha256")
                            if presented
                            else None,
                            host_key=public_key_line(presented) if presented else None,
                            message=exc.message,
                        )
                    )
                else:
                    results.append(
                        HopTestResult(
                            position=hop.position,
                            status=_TEST_STATUS.get(exc.code, "error"),
                            message=exc.message,
                        )
                    )
                break
            conns.append(conn)
            results.append(
                HopTestResult(
                    position=hop.position,
                    status="ok",
                    connection_ms=int((time.perf_counter() - started) * 1000),
                    fingerprint=host_key_fingerprint(hop.host_key),
                    host_key=hop.host_key,
                )
            )
        tested = {result.position for result in results}
        results.extend(
            HopTestResult(position=hop.position, status="not_tested")
            for hop in hops
            if hop.position not in tested
        )
        if target is not None and len(conns) == len(hops) and conns:
            started = time.perf_counter()
            try:
                _reader, writer = await asyncio.wait_for(
                    _open_stream(conns[-1], target[0], target[1]),
                    settings.channel_open_timeout,
                )
            except asyncssh.ChannelOpenError as exc:
                probe = TargetProbeResult(status="unreachable", message=exc.reason)
            except (OSError, asyncssh.Error) as exc:
                probe = TargetProbeResult(status="unreachable", message=_describe(exc))
            else:
                probe = TargetProbeResult(
                    status="ok",
                    channel_open_ms=int((time.perf_counter() - started) * 1000),
                )
                writer.close()
    finally:
        await close_connections(conns)
    return results, probe


async def _open_stream(
    conn: asyncssh.SSHClientConnection, host: str, port: int
) -> tuple[asyncssh.SSHReader[bytes], asyncssh.SSHWriter[bytes]]:
    opened = await cast(Any, conn).open_connection(host, port, encoding=None)
    return cast(
        tuple[asyncssh.SSHReader[bytes], asyncssh.SSHWriter[bytes]], tuple(opened)
    )


class Channel:
    """One direct-tcpip channel to a target, counting bytes in both directions."""

    def __init__(
        self,
        reader: asyncssh.SSHReader[bytes],
        writer: asyncssh.SSHWriter[bytes],
        release: Callable[[], None],
    ) -> None:
        self._reader = reader
        self._writer = writer
        self._release = release
        self._on_close: list[Callable[[Channel], None]] = []
        self.bytes_in = 0
        self.bytes_out = 0
        self.closed = False

    def on_close(self, callback: Callable[["Channel"], None]) -> None:
        self._on_close.append(callback)

    async def read(self, size: int = 65536) -> bytes:
        data = await self._reader.read(size)
        self.bytes_in += len(data)
        return data

    def write(self, data: bytes) -> None:
        self._writer.write(data)
        self.bytes_out += len(data)

    async def drain(self) -> None:
        await self._writer.drain()

    def write_eof(self) -> None:
        with contextlib.suppress(Exception):
            self._writer.write_eof()

    def at_eof(self) -> bool:
        return self.closed or self._reader.at_eof()

    def close(self) -> None:
        if self.closed:
            return
        self.closed = True
        with contextlib.suppress(Exception):
            self._writer.close()
        self._release()
        for callback in self._on_close:
            callback(self)


class _Chain:
    def __init__(self, conns: list[asyncssh.SSHClientConnection]) -> None:
        self.conns = conns
        self.channels = 0

    @property
    def last(self) -> asyncssh.SSHClientConnection:
        return self.conns[-1]


class TunnelRuntime:
    def __init__(
        self,
        tunnel_id: str,
        load: Callable[[], Awaitable[TunnelSpec | None]],
        settings: RuntimeSettings,
        *,
        has_leases: Callable[[], bool],
        on_failed: Callable[[str, str], Awaitable[None]] | None = None,
    ) -> None:
        self.tunnel_id = tunnel_id
        self._load = load
        self.settings = settings
        self._has_leases = has_leases
        self._on_failed = on_failed
        self.state = TunnelState.IDLE
        self.last_error_code: str | None = None
        self.last_error_message: str | None = None
        self.connected_at: int | None = None
        self.last_activity = time.monotonic()
        self.spec: TunnelSpec | None = None
        self._chains: list[_Chain] = []
        self._task: asyncio.Task[None] | None = None
        self._closing = False
        self._changed = asyncio.Event()
        self._grow_lock = asyncio.Lock()

    @property
    def channel_count(self) -> int:
        return sum(chain.channels for chain in self._chains)

    def status(self) -> dict[str, Any]:
        return {
            "state": str(self.state),
            "last_error_code": self.last_error_code,
            "last_error_message": self.last_error_message,
            "connections": len(self._chains),
            "channels": self.channel_count,
            "connected_at": self.connected_at,
        }

    def _set_state(
        self, state: TunnelState, code: str | None = None, message: str | None = None
    ) -> None:
        self.state = state
        if state == TunnelState.READY:
            self.last_error_code = None
            self.last_error_message = None
        elif code is not None:
            self.last_error_code = code
            self.last_error_message = message
        changed, self._changed = self._changed, asyncio.Event()
        changed.set()

    def _wanted(self) -> bool:
        return bool(self.spec and self.spec.keep_warm) or self._has_leases()

    def _backoff(self, attempt: int) -> float:
        ceiling = min(
            self.settings.backoff_cap,
            self.settings.backoff_base * (2 ** max(0, attempt - 1)),
        )
        return random.uniform(0, ceiling)

    def start(self) -> None:
        if self._task is None or self._task.done():
            self._closing = False
            self._task = asyncio.create_task(self._run())

    async def _connect_chain(self, spec: TunnelSpec) -> _Chain:
        conns: list[asyncssh.SSHClientConnection] = []
        try:
            for hop in spec.hops:
                conns.append(
                    await connect_hop(hop, conns[-1] if conns else None, self.settings)
                )
        except BaseException:
            await close_connections(conns)
            raise
        return _Chain(conns)

    async def _run(self) -> None:
        attempt = 0
        while not self._closing:
            spec = await self._load()
            if spec is None or not spec.enabled:
                self.spec = spec
                self._set_state(TunnelState.DISABLED)
                return
            self.spec = spec
            if attempt == 0:
                self._set_state(TunnelState.CONNECTING)
            try:
                chain = await self._connect_chain(spec)
            except TunnelError as exc:
                if not exc.retryable:
                    self._set_state(TunnelState.FAILED, exc.code, exc.message)
                    if self._on_failed is not None:
                        with contextlib.suppress(Exception):
                            await self._on_failed(exc.code, exc.message)
                    return
                attempt += 1
                if not self._wanted():
                    self._set_state(TunnelState.IDLE, exc.code, exc.message)
                    return
                self._set_state(TunnelState.RECONNECTING, exc.code, exc.message)
                await asyncio.sleep(self._backoff(attempt))
                continue

            attempt = 0
            self._chains = [chain]
            self.connected_at = int(time.time() * 1000)
            self.last_activity = time.monotonic()
            self._set_state(TunnelState.READY)
            await chain.last.wait_closed()
            await self._drop_chains()
            if self._closing:
                return
            if not self._wanted():
                self._set_state(TunnelState.IDLE)
                return
            attempt = 1
            self._set_state(
                TunnelState.RECONNECTING,
                "tunnel.connection_lost",
                "The SSH connection was lost. Reconnecting.",
            )
            await asyncio.sleep(self._backoff(attempt))

    async def _drop_chains(self) -> None:
        chains, self._chains = self._chains, []
        self.connected_at = None
        for chain in chains:
            await close_connections(chain.conns)

    async def ensure_ready(self, wait_seconds: float | None = None) -> None:
        loop = asyncio.get_running_loop()
        deadline = loop.time() + (
            self.settings.channel_open_timeout if wait_seconds is None else wait_seconds
        )
        started = False
        while True:
            if self.state == TunnelState.READY and self._chains:
                return
            if self.state == TunnelState.FAILED:
                raise TunnelError(
                    self.last_error_code or "tunnel.failed",
                    self.last_error_message or "The tunnel needs an administrator.",
                    503,
                )
            if (
                self.state == TunnelState.DISABLED
                and started
                and (self._task is None or self._task.done())
            ):
                raise TunnelError("tunnel.disabled", "This tunnel is disabled.", 409)
            if self._task is None or self._task.done():
                self.start()
                started = True
            remaining = deadline - loop.time()
            if remaining <= 0:
                if self.state == TunnelState.RECONNECTING:
                    raise TunnelError(
                        "tunnel.reconnecting",
                        self.last_error_message or "The tunnel is reconnecting.",
                        503,
                    )
                raise TunnelError(
                    "tunnel.unavailable",
                    self.last_error_message or "The tunnel is not connected yet.",
                    503,
                )
            changed = self._changed
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(changed.wait(), remaining)

    async def _pick_chain(self) -> _Chain:
        chain = min(self._chains, key=lambda item: item.channels)
        spec = self.spec
        if (
            spec is None
            or chain.channels < self.settings.channels_per_connection
            or len(self._chains) >= spec.max_connections
        ):
            return chain
        async with self._grow_lock:
            if len(self._chains) >= spec.max_connections:
                return min(self._chains, key=lambda item: item.channels)
            try:
                extra = await self._connect_chain(spec)
            except TunnelError:
                return chain
            self._chains.append(extra)
            asyncio.create_task(self._watch_extra(extra))
            return extra

    async def _watch_extra(self, chain: _Chain) -> None:
        await chain.last.wait_closed()
        if chain in self._chains and chain is not self._chains[0]:
            self._chains.remove(chain)
        await close_connections(chain.conns)

    async def open_channel(self, host: str, port: int) -> Channel:
        await self.ensure_ready()
        spec = self.spec
        if spec is not None and self.channel_count >= spec.max_channels:
            raise TunnelError(
                "tunnel.limit", "This tunnel has reached its channel limit.", 429
            )
        chain = await self._pick_chain()
        chain.channels += 1
        released = False

        def release() -> None:
            nonlocal released
            if not released:
                released = True
                chain.channels -= 1
                self.last_activity = time.monotonic()

        try:
            reader, writer = await asyncio.wait_for(
                _open_stream(chain.last, host, port),
                self.settings.channel_open_timeout,
            )
        except asyncssh.ChannelOpenError as exc:
            release()
            raise TunnelError(
                "tunnel.target_unreachable",
                f"The last hop could not reach the target: {exc.reason}",
                502,
            ) from exc
        except (OSError, asyncssh.Error) as exc:
            release()
            raise TunnelError(
                "tunnel.unavailable",
                f"Could not open a channel: {_describe(exc)}",
                503,
            ) from exc
        self.last_activity = time.monotonic()
        return Channel(reader, writer, release)

    async def exec_command(
        self,
        command: str,
        *,
        timeout_seconds: float = 60.0,
        max_output_bytes: int = 256 * 1024,
    ) -> dict[str, Any]:
        """Run a shell command on the tunnel's final SSH hop."""
        await self.ensure_ready()
        chain = await self._pick_chain()
        chain.channels += 1
        started = time.perf_counter()
        try:
            res = await asyncio.wait_for(
                chain.last.run(command, check=False),
                timeout=max(1.0, min(timeout_seconds, 300.0)),
            )
        except TimeoutError as exc:
            raise TunnelError(
                "tunnel.exec_timeout",
                f"Remote command timed out after {timeout_seconds:.0f}s.",
                504,
            ) from exc
        except (OSError, asyncssh.Error) as exc:
            raise TunnelError(
                "tunnel.exec_failed",
                f"Could not execute remote command: {_describe(exc)}",
                502,
            ) from exc
        finally:
            chain.channels -= 1
            self.last_activity = time.monotonic()

        stdout = str(res.stdout or "")
        stderr = str(res.stderr or "")
        truncated = False
        if len(stdout.encode("utf-8", "ignore")) > max_output_bytes:
            stdout = stdout.encode("utf-8", "ignore")[:max_output_bytes].decode(
                "utf-8", "ignore"
            )
            truncated = True
        if len(stderr.encode("utf-8", "ignore")) > max_output_bytes:
            stderr = stderr.encode("utf-8", "ignore")[:max_output_bytes].decode(
                "utf-8", "ignore"
            )
            truncated = True

        return {
            "stdout": stdout,
            "stderr": stderr,
            "exitCode": int(res.exit_status or 0),
            "durationMs": int((time.perf_counter() - started) * 1000),
            "truncated": truncated,
        }

    def idle_seconds(self) -> float:
        return time.monotonic() - self.last_activity

    async def close(self, *, state: TunnelState = TunnelState.IDLE) -> None:
        self._closing = True
        task, self._task = self._task, None
        if task is not None and not task.done():
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await task
        await self._drop_chains()
        self._set_state(state)

    async def reload(self) -> None:
        await self.close()
        self.last_error_code = None
        self.last_error_message = None
        self.spec = await self._load()
        if self.spec is None or not self.spec.enabled:
            self._set_state(TunnelState.DISABLED)
            return
        if self._wanted():
            self.start()

    async def retry(self) -> None:
        if self.state in (TunnelState.FAILED, TunnelState.IDLE, TunnelState.DISABLED):
            await self.reload()
            if self._task is None:
                self.start()
