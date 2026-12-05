import time
from dataclasses import dataclass
from typing import Any

import uuid_utils
from litestar.testing import TestClient
from ssh_lab import SshLab

from server.database.connection import open_connection
from server.database.migrate import run_migrations
from server.paths import get_db_path
from server.security.tokens import hash_token

WEB_HEADERS = {
    "origin": "http://127.0.0.1:5173",
    "x-tester-client": "web",
    "content-type": "application/json",
}

ALL_SCOPES = (
    "auth.me mcp.discover tunnel.use workbook.private workbook.team "
    "database.query database.write http.request api.client api.write loadtest.read "
    "tools.execute notebooks.read notebooks.write tables.read tables.write "
    "sequences.read sequences.write datasets.read datasets.write mail.send"
)


@dataclass(frozen=True)
class Person:
    user_id: str
    email: str
    session: str
    team_id: str | None


def now_ms() -> int:
    return int(time.time() * 1000)


def execute(sql: str, params: tuple[Any, ...] = ()) -> None:
    conn = open_connection(get_db_path())
    run_migrations(conn)
    try:
        with conn:
            conn.cursor().execute(sql, params)
    finally:
        conn.close()


def rows(sql: str, params: tuple[Any, ...] = ()) -> list[tuple[Any, ...]]:
    conn = open_connection(get_db_path())
    try:
        return [tuple(row) for row in conn.cursor().execute(sql, params)]
    finally:
        conn.close()


def team(name: str, created_by: str) -> str:
    team_id = str(uuid_utils.uuid7())
    execute(
        "INSERT INTO teams (id, name, description, status, join_policy, "
        "allowed_domains, created_by, created_at) "
        "VALUES (?, ?, '', 'active', 'request', '', ?, ?)",
        (team_id, name, created_by, now_ms()),
    )
    return team_id


def member(team_id: str, user_id: str, role: str = "member") -> None:
    execute(
        "INSERT INTO team_members (team_id, user_id, role, status, created_at) "
        "VALUES (?, ?, ?, 'active', ?)",
        (team_id, user_id, role, now_ms()),
    )


def person(
    email: str, *, platform_role: str = "member", with_team: bool = True
) -> Person:
    """An active user with a full session, owning a team of their own by default."""
    user_id = str(uuid_utils.uuid7())
    now = now_ms()
    execute(
        "INSERT OR IGNORE INTO installation (id, created_at, initialized_at) "
        "VALUES (1, ?, ?)",
        (now, now),
    )
    execute(
        "INSERT INTO users (id, email, full_name, platform_role, status, created_at, "
        "updated_at) VALUES (?, ?, ?, ?, 'active', ?, ?)",
        (user_id, email, email.split("@")[0].title(), platform_role, now, now),
    )
    team_id = None
    if with_team:
        team_id = team(f"{email.split('@')[0].title()} team", user_id)
        member(team_id, user_id, "owner")
    session = "tst_sess_" + str(uuid_utils.uuid7()).replace("-", "")
    execute(
        "INSERT INTO sessions (id, token_hash, stage, user_id, team_id, mfa_failures, "
        "created_at, last_seen_at, expires_at) VALUES (?, ?, 'full', ?, ?, 0, ?, ?, ?)",
        (
            str(uuid_utils.uuid7()),
            hash_token(session),
            user_id,
            team_id,
            now,
            now,
            now + 86_400_000,
        ),
    )
    return Person(user_id, email, session, team_id)


def token(owner: Person, scopes: str, *, team_id: str | None = None) -> str:
    secret = "tst_at_" + str(uuid_utils.uuid7()).replace("-", "")
    now = now_ms()
    execute(
        "INSERT INTO access_tokens (id, user_id, team_id, name, token_hash, "
        "token_prefix, scopes, created_at, expires_at) "
        "VALUES (?, ?, ?, 'mcp', ?, ?, ?, ?, ?)",
        (
            str(uuid_utils.uuid7()),
            owner.user_id,
            team_id or owner.team_id,
            hash_token(secret),
            secret[:12],
            scopes,
            now,
            now + 86_400_000,
        ),
    )
    return secret


def sign_in(client: TestClient[Any], who: Person) -> None:
    client.cookies.clear()
    client.cookies["tester_session"] = who.session


def tunnel(
    client: TestClient[Any],
    lab: SshLab,
    ports: list[int],
    *,
    hop_password: str = "pw",
) -> str:
    """A one-hop platform tunnel that may reach `127.0.0.1` on `ports`."""
    bastion = lab.bastion(
        password=hop_password, permit_open={("127.0.0.1", port) for port in ports}
    )
    hops: list[dict[str, Any]] = [
        {
            "host": "127.0.0.1",
            "port": bastion.port,
            "username": "tunnel",
            "authMethod": "password",
            "password": hop_password,
        }
    ]
    check = client.post("/api/tunnels/check", json={"hops": hops}, headers=WEB_HEADERS)
    assert check.status_code == 200, check.text
    hops[0]["hostKey"] = check.json()["hops"][0]["hostKey"]
    created = client.post(
        "/api/tunnels",
        json={"name": "Jump", "hops": hops, "acknowledgeSharedIdentity": True},
        headers=WEB_HEADERS,
    )
    assert created.status_code == 201, created.text
    return created.json()["tunnel"]["id"]


def target(
    client: TestClient[Any],
    tunnel_id: str,
    port: int,
    *,
    name: str = "Cluster",
    protocol: str = "http",
    max_connections: int = 16,
) -> str:
    created = client.post(
        f"/api/tunnels/{tunnel_id}/targets",
        json={
            "name": name,
            "protocol": protocol,
            "targetHost": "127.0.0.1",
            "targetPort": port,
            "requestPolicy": "everyone",
            "allowBastionLoopback": True,
            "maxConnections": max_connections,
        },
        headers=WEB_HEADERS,
    )
    assert created.status_code == 201, created.text
    return created.json()["target"]["id"]


def http_tunnel_target(
    client: TestClient[Any], lab: SshLab, port: int, *, max_connections: int = 16
) -> str:
    """A one-hop platform tunnel and HTTP target, created by the signed-in admin."""
    tunnel_id = tunnel(client, lab, [port])
    return target(client, tunnel_id, port, max_connections=max_connections)


class Mcp:
    """A JSON-RPC client for `POST /mcp` with one bearer token."""

    def __init__(self, client: TestClient[Any], secret: str) -> None:
        self.client = client
        self.headers = {"authorization": f"Bearer {secret}"}
        self._next = 0

    def rpc(
        self, method: str, params: dict[str, Any] | None = None, *, rpc_id: Any = None
    ) -> dict[str, Any]:
        if rpc_id is None:
            self._next += 1
            rpc_id = self._next
        message: dict[str, Any] = {"jsonrpc": "2.0", "id": rpc_id, "method": method}
        if params is not None:
            message["params"] = params
        response = self.client.post("/mcp", json=message, headers=self.headers)
        assert response.status_code == 200, response.text
        return response.json()

    def notify(self, method: str, params: dict[str, Any]) -> int:
        response = self.client.post(
            "/mcp",
            json={"jsonrpc": "2.0", "method": method, "params": params},
            headers=self.headers,
        )
        return response.status_code

    def tools(self) -> list[dict[str, Any]]:
        return self.rpc("tools/list")["result"]["tools"]

    def call(
        self, name: str, arguments: dict[str, Any] | None = None, *, rpc_id: Any = None
    ) -> dict[str, Any]:
        """The tool result, or the JSON-RPC error object."""
        reply = self.rpc(
            "tools/call", {"name": name, "arguments": arguments or {}}, rpc_id=rpc_id
        )
        return reply.get("result") or {"rpcError": reply["error"]}

    def ok(self, name: str, arguments: dict[str, Any] | None = None) -> Any:
        result = self.call(name, arguments)
        assert result.get("isError") is False, result
        return result["structuredContent"]

    def fails(
        self, name: str, arguments: dict[str, Any] | None = None
    ) -> dict[str, Any]:
        result = self.call(name, arguments)
        assert result.get("isError") is True, result
        return result["structuredContent"]["error"]
