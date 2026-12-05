import asyncio
import ssl
from collections.abc import Iterable
from typing import Any

import anyio
import anyio.abc
import httpcore
from anyio.streams.tls import TLSAttribute, TLSStream

from server.errors import TesterError
from server.tunnels.leases import Lease, TunnelManager
from server.tunnels.supervisor import Channel


class TunnelConnectError(httpcore.ConnectError):
    def __init__(self, error: TesterError) -> None:
        super().__init__(error.message)
        self.error = error


class _ChannelByteStream(anyio.abc.ByteStream):
    def __init__(self, channel: Channel) -> None:
        self.channel = channel

    async def receive(self, max_bytes: int = 65536) -> bytes:
        data = await self.channel.read(max_bytes)
        if not data:
            raise anyio.EndOfStream
        return data

    async def send(self, item: bytes) -> None:
        if self.channel.closed:
            raise anyio.ClosedResourceError
        self.channel.write(item)
        await self.channel.drain()

    async def send_eof(self) -> None:
        self.channel.write_eof()

    async def aclose(self) -> None:
        self.channel.close()


class _TunnelStream(httpcore.AsyncNetworkStream):
    def __init__(self, stream: anyio.abc.ByteStream, channel: Channel) -> None:
        self._stream = stream
        self._channel = channel

    async def read(self, max_bytes: int, timeout: float | None = None) -> bytes:  # noqa: ASYNC109
        try:
            with anyio.fail_after(timeout):
                return await self._stream.receive(max_bytes)
        except anyio.EndOfStream:
            return b""
        except TimeoutError as exc:
            raise httpcore.ReadTimeout(str(exc)) from exc
        except (anyio.BrokenResourceError, anyio.ClosedResourceError, OSError) as exc:
            raise httpcore.ReadError(str(exc)) from exc

    async def write(self, buffer: bytes, timeout: float | None = None) -> None:  # noqa: ASYNC109
        if not buffer:
            return
        try:
            with anyio.fail_after(timeout):
                await self._stream.send(buffer)
        except TimeoutError as exc:
            raise httpcore.WriteTimeout(str(exc)) from exc
        except (anyio.BrokenResourceError, anyio.ClosedResourceError, OSError) as exc:
            raise httpcore.WriteError(str(exc)) from exc

    async def aclose(self) -> None:
        await self._stream.aclose()

    async def start_tls(
        self,
        ssl_context: ssl.SSLContext,
        server_hostname: str | None = None,
        timeout: float | None = None,  # noqa: ASYNC109
    ) -> httpcore.AsyncNetworkStream:
        try:
            with anyio.fail_after(timeout):
                wrapped = await TLSStream.wrap(
                    self._stream,
                    ssl_context=ssl_context,
                    hostname=server_hostname,
                    standard_compatible=False,
                    server_side=False,
                )
        except TimeoutError as exc:
            await self.aclose()
            raise httpcore.ConnectTimeout(str(exc)) from exc
        except (ssl.SSLError, anyio.EndOfStream, anyio.BrokenResourceError) as exc:
            await self.aclose()
            raise httpcore.ConnectError(str(exc)) from exc
        return _TunnelStream(wrapped, self._channel)

    def get_extra_info(self, info: str) -> Any:
        if info == "ssl_object":
            return self._stream.extra(TLSAttribute.ssl_object, None)
        if info == "is_readable":
            return self._channel.at_eof()
        return None


class TunnelNetworkBackend(httpcore.AsyncNetworkBackend):
    """Opens every pooled HTTP connection as a channel on one tunnel lease.

    The lease is bound to a single target, so the host and port that httpcore
    asks for are ignored; requests still carry the target's host for the Host
    header and TLS server name.
    """

    def __init__(
        self, manager: TunnelManager, lease: Lease, *, dynamic: bool = False
    ) -> None:
        self.manager = manager
        self.lease = lease
        self.dynamic = dynamic

    async def connect_tcp(
        self,
        host: str,
        port: int,
        timeout: float | None = None,  # noqa: ASYNC109
        local_address: str | None = None,
        socket_options: Iterable[Any] | None = None,
    ) -> httpcore.AsyncNetworkStream:
        try:
            with anyio.fail_after(timeout):
                dest_host = host if self.dynamic else None
                dest_port = port if self.dynamic else None
                channel = await self.manager.connect(
                    self.lease, host=dest_host, port=dest_port
                )
        except TimeoutError as exc:
            raise httpcore.ConnectTimeout(
                "Opening the tunnel channel timed out."
            ) from exc
        except TesterError as exc:
            raise TunnelConnectError(exc) from exc
        return _TunnelStream(_ChannelByteStream(channel), channel)

    async def connect_unix_socket(
        self,
        path: str,
        timeout: float | None = None,  # noqa: ASYNC109
        socket_options: Iterable[Any] | None = None,
    ) -> httpcore.AsyncNetworkStream:
        raise httpcore.ConnectError("Unix sockets are not used for tunnel routes.")

    async def sleep(self, seconds: float) -> None:
        await asyncio.sleep(seconds)
