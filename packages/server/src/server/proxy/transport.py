import asyncio
import socket
from collections.abc import Awaitable, Callable, Iterable
from dataclasses import dataclass
from typing import Any

import anyio
import httpcore

from server.errors import TesterError
from server.tunnels.egress import AddressClass, classify_address, normalize_host

Resolver = Callable[[str, int], Awaitable[list[str]]]

_REASONS: dict[AddressClass, str] = {
    "reserved": "a reserved, metadata, or link-local address",
    "loopback": "a loopback address",
    "private": "a private network address",
    "public": "",
}


@dataclass(frozen=True)
class EgressPolicy:
    allow_private: bool
    allow_loopback: bool

    def denial(self, address: str) -> str | None:
        kind = classify_address(address)
        if kind == "public":
            return None
        if kind == "private" and self.allow_private:
            return None
        if kind == "loopback" and self.allow_loopback:
            return None
        return _REASONS[kind]


class EgressBlockedError(httpcore.ConnectError):
    def __init__(self, error: TesterError) -> None:
        super().__init__(error.message)
        self.error = error


async def resolve_host(host: str, port: int) -> list[str]:
    loop = asyncio.get_running_loop()
    infos = await loop.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    seen: list[str] = []
    for info in infos:
        address = str(info[4][0])
        if address not in seen:
            seen.append(address)
    # Prefer IPv4 over IPv6 to avoid Windows TCP SYN timeouts (Happy Eyeballs ordering)
    seen.sort(key=lambda ip: 1 if ":" in ip else 0)
    return seen


def blocked(host: str, reason: str) -> TesterError:
    return TesterError(
        "proxy.target_blocked",
        f"{host} resolves to {reason}, which the API client may not reach.",
        403,
    )


class GuardedNetworkBackend(httpcore.AsyncNetworkBackend):
    """Resolves each connection itself and dials only addresses the policy allows.

    Every resolved address must pass, so a name that mixes public and private
    records is refused. The dial goes to the vetted IP while httpcore keeps the
    original host for the Host header, SNI, and certificate checks, which closes
    the window for DNS rebinding between validation and connect.
    """

    def __init__(self, policy: EgressPolicy, resolver: Resolver = resolve_host) -> None:
        self.policy = policy
        self._resolve = resolver
        self._inner: Any = httpcore.AnyIOBackend()

    async def connect_tcp(
        self,
        host: str,
        port: int,
        timeout: float | None = None,  # noqa: ASYNC109
        local_address: str | None = None,
        socket_options: Iterable[Any] | None = None,
    ) -> httpcore.AsyncNetworkStream:
        name = normalize_host(host)
        try:
            with anyio.fail_after(timeout):
                addresses = await self._resolve(name, port)
        except TimeoutError as exc:
            raise httpcore.ConnectTimeout(f"Resolving {name} timed out.") from exc
        except OSError as exc:
            raise httpcore.ConnectError(f"{name} could not be resolved.") from exc
        if not addresses:
            raise httpcore.ConnectError(f"{name} could not be resolved.")
        for address in addresses:
            reason = self.policy.denial(address)
            if reason is not None:
                raise EgressBlockedError(blocked(name, reason))
        last: Exception | None = None
        for address in addresses:
            try:
                return await self._inner.connect_tcp(
                    address,
                    port,
                    timeout=timeout,
                    local_address=local_address,
                    socket_options=socket_options,
                )
            except (httpcore.ConnectError, httpcore.ConnectTimeout) as exc:
                last = exc
        assert last is not None
        raise last

    async def connect_unix_socket(
        self,
        path: str,
        timeout: float | None = None,  # noqa: ASYNC109
        socket_options: Iterable[Any] | None = None,
    ) -> httpcore.AsyncNetworkStream:
        raise httpcore.ConnectError("Unix sockets are not reachable through the proxy.")

    async def sleep(self, seconds: float) -> None:
        await asyncio.sleep(seconds)
