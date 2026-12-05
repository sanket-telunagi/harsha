import asyncio
import base64
import json
import os
from typing import Any

from ssh_lab import SshLab

USERNAME = os.getenv("TEST_COUCHBASE_USERNAME", "<couchbase_username>")
PASSWORD = os.getenv("TEST_COUCHBASE_PASSWORD", "<couchbase_password>")


class FakeCouchbase:
    """A keep-alive HTTP server that answers like the Query and Analytics services."""

    def __init__(
        self, lab: SshLab, *, delay: float = 0.0, password: str = PASSWORD
    ) -> None:
        self.lab = lab
        self.delay = delay
        self.password = password
        self.port = 0
        self.connections = 0
        self.requests: list[dict[str, Any]] = []
        self.deletes: list[str] = []
        self._server: asyncio.Server | None = None
        lab.run(self._start())

    async def _start(self) -> None:
        self._server = await asyncio.start_server(self._handle, "127.0.0.1", 0)
        self.port = self._server.sockets[0].getsockname()[1]
        self.lab.track(self._server)

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.port}"

    async def _handle(
        self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter
    ) -> None:
        self.connections += 1
        try:
            while True:
                head = await reader.readuntil(b"\r\n\r\n")
                lines = head.decode("latin1").split("\r\n")
                method, target, _ = lines[0].split(" ", 2)
                headers = {
                    key.strip().lower(): value.strip()
                    for key, _, value in (
                        line.partition(":") for line in lines[1:] if line
                    )
                }
                length = int(headers.get("content-length", "0"))
                body = await reader.readexactly(length) if length else b""
                status, payload = await self._respond(method, target, headers, body)
                data = json.dumps(payload).encode()
                writer.write(
                    f"HTTP/1.1 {status} OK\r\nContent-Type: application/json\r\n"
                    f"Content-Length: {len(data)}\r\n\r\n".encode()
                    + data
                )
                await writer.drain()
        except (asyncio.IncompleteReadError, ConnectionError):
            pass
        finally:
            writer.close()

    async def _respond(
        self, method: str, target: str, headers: dict[str, str], body: bytes
    ) -> tuple[int, dict[str, Any]]:
        expected = base64.b64encode(f"{USERNAME}:{self.password}".encode()).decode()
        if headers.get("authorization") != f"Basic {expected}":
            return 401, {
                "status": "fatal",
                "errors": [{"code": 10000, "msg": "Authentication Failure"}],
            }
        if method == "DELETE" and target.startswith("/analytics/admin/active_requests"):
            self.deletes.append(target)
            return 200, {}
        request: dict[str, Any] = json.loads(body or b"{}")
        request["path"] = target
        self.requests.append(request)
        statement: str = request.get("statement", "")
        if statement.startswith("SELECT 1 AS ok"):
            if self.delay:
                await asyncio.sleep(self.delay)
            return 200, {"status": "success", "results": [{"ok": 1}]}
        if "system:active_requests" in statement:
            self.deletes.append(str(request.get("$id")))
            return 200, {
                "status": "success",
                "results": [],
                "metrics": {"mutationCount": 1},
            }
        if self.delay:
            await asyncio.sleep(self.delay)
        if "SLEEP" in statement:
            await asyncio.sleep(10)
        if "system:keyspaces" in statement:
            return 200, {
                "status": "success",
                "results": [
                    {"name": "travel-sample"},
                    {
                        "name": "airline",
                        "bucket": "travel-sample",
                        "scope": "inventory",
                    },
                    {"name": "_query", "bucket": "travel-sample", "scope": "_system"},
                    {"name": "beer-sample"},
                ],
            }
        if "Metadata.`Dataset`" in statement:
            return 200, {
                "status": "success",
                "results": [
                    {"dataverse": "travel-sample/inventory", "name": "airline"}
                ],
            }
        upper = statement.upper()
        if upper.startswith(("INSERT", "UPDATE", "DELETE", "UPSERT")):
            if request.get("readonly"):
                return 500, {
                    "status": "fatal",
                    "errors": [
                        {"code": 1000, "msg": "The server or request is read-only"}
                    ],
                }
            return 200, {
                "status": "success",
                "results": [],
                "metrics": {"elapsedTime": "1.2ms", "mutationCount": 2},
            }
        if upper.startswith("BAD"):
            return 400, {
                "status": "fatal",
                "errors": [{"code": 3000, "msg": "syntax error - line 1"}],
            }
        rows = [
            {"airline": {"id": i, "name": f"Air {i}", "geo": {"lat": i, "lon": -i}}}
            for i in range(5)
        ]
        return 200, {
            "status": "success",
            "results": rows,
            "warnings": [{"code": 5000, "msg": "Index scan was used"}],
            "metrics": {"elapsedTime": "3.4ms", "resultCount": len(rows)},
        }
