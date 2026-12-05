import asyncio
import threading
from collections.abc import Coroutine
from typing import Any

import asyncssh


def key_line(key: asyncssh.SSHKey) -> str:
    return key.export_public_key("openssh").decode("ascii").strip()


def private_key_text(key: asyncssh.SSHKey) -> str:
    return key.export_private_key("openssh").decode("ascii")


class Bastion:
    def __init__(
        self,
        *,
        username: str,
        password: str | None,
        authorized_keys: list[asyncssh.SSHKey],
        permit_open: set[tuple[str, int]] | None,
    ) -> None:
        self.username = username
        self.password = password
        self.authorized = {key_line(key) for key in authorized_keys}
        self.permit_open = permit_open
        self.host_key = asyncssh.generate_private_key("ssh-ed25519")
        self.host_key_line = key_line(self.host_key)
        self.fingerprint = self.host_key.get_fingerprint("sha256")
        self.port = 0
        self.connections = 0
        self.forwards: list[tuple[str, int]] = []
        self.server: asyncssh.SSHAcceptor | None = None


class _BastionServer(asyncssh.SSHServer):
    def __init__(self, bastion: Bastion) -> None:
        self.bastion = bastion

    def connection_made(self, conn: asyncssh.SSHServerConnection) -> None:
        self.bastion.connections += 1

    def begin_auth(self, username: str) -> bool:
        return True

    def password_auth_supported(self) -> bool:
        return self.bastion.password is not None

    def validate_password(self, username: str, password: str) -> bool:
        return username == self.bastion.username and password == self.bastion.password

    def public_key_auth_supported(self) -> bool:
        return bool(self.bastion.authorized)

    def validate_public_key(self, username: str, key: asyncssh.SSHKey) -> bool:
        return (
            username == self.bastion.username
            and key_line(key) in self.bastion.authorized
        )

    def connection_requested(
        self, dest_host: str, dest_port: int, orig_host: str, orig_port: int
    ) -> bool:
        self.bastion.forwards.append((dest_host, dest_port))
        permit = self.bastion.permit_open
        return permit is None or (dest_host, dest_port) in permit

    def session_requested(self) -> bool:
        return False


class SshLab:
    """SSH bastions and an echo target on a private event loop thread."""

    def __init__(self) -> None:
        self.loop = asyncio.new_event_loop()
        self.thread = threading.Thread(target=self.loop.run_forever, daemon=True)
        self.thread.start()
        self._closers: list[Any] = []

    def run[T](self, coro: Coroutine[Any, Any, T]) -> T:
        return asyncio.run_coroutine_threadsafe(coro, self.loop).result(20)

    def track(self, server: Any) -> None:
        self._closers.append(server)

    def echo(self) -> int:
        async def start() -> int:
            async def handle(
                reader: asyncio.StreamReader, writer: asyncio.StreamWriter
            ) -> None:
                try:
                    while data := await reader.read(65536):
                        writer.write(data)
                        await writer.drain()
                finally:
                    writer.close()

            server = await asyncio.start_server(handle, "127.0.0.1", 0)
            self._closers.append(server)
            return server.sockets[0].getsockname()[1]

        return self.run(start())

    def bastion(
        self,
        *,
        username: str = "tunnel",
        password: str | None = None,
        authorized_keys: list[asyncssh.SSHKey] | None = None,
        permit_open: set[tuple[str, int]] | None = None,
    ) -> Bastion:
        bastion = Bastion(
            username=username,
            password=password,
            authorized_keys=authorized_keys or [],
            permit_open=permit_open,
        )

        async def start() -> None:
            server = await asyncssh.create_server(
                lambda: _BastionServer(bastion),
                "127.0.0.1",
                0,
                server_host_keys=[bastion.host_key],
            )
            bastion.server = server
            bastion.port = server.sockets[0].getsockname()[1]
            self._closers.append(server)

        self.run(start())
        return bastion

    def close(self) -> None:
        async def stop() -> None:
            for server in self._closers:
                server.close()
            current = asyncio.current_task()
            pending = [task for task in asyncio.all_tasks() if task is not current]
            for task in pending:
                task.cancel()
            await asyncio.gather(*pending, return_exceptions=True)

        self.run(stop())
        self.loop.call_soon_threadsafe(self.loop.stop)
        self.thread.join(5)
