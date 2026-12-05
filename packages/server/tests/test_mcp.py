import time

from litestar.testing import TestClient

from server.app import create_app
from server.auth.actor import Actor
from server.authz import ResourceGrant, can_read_resource
from server.database.connection import open_connection
from server.database.migrate import run_migrations
from server.paths import get_db_path
from server.security.tokens import hash_token


def _actor(user_id: str, team_id: str) -> Actor:
    return Actor(
        user_id=user_id,
        email=f"{user_id}@example.com",
        full_name=user_id,
        platform_role="member",
        team_id=team_id,
        team_role="member",
        credential="access_token",
        credential_id="token",
        scopes=frozenset({"auth.me"}),
    )


def test_resource_grant_ignores_other_teams_and_private_owners() -> None:
    ada = _actor("ada", "team-a")
    own = ResourceGrant("query-1", "team-a", "ada")
    shared = ResourceGrant("query-2", "team-a", "grace", frozenset({"ada"}))
    private = ResourceGrant("query-3", "team-a", "grace")
    other_team = ResourceGrant("query-4", "team-b", "ada")

    assert can_read_resource(ada, own)
    assert can_read_resource(ada, shared)
    assert not can_read_resource(ada, private)
    assert not can_read_resource(ada, other_team)


def _seed() -> str:
    now = int(time.time() * 1000)
    secret = "tst_at_ada-token-with-enough-entropy"
    conn = open_connection(get_db_path())
    run_migrations(conn)
    try:
        with conn:
            cursor = conn.cursor()
            cursor.execute(
                """
                INSERT INTO users (
                    id, email, full_name, platform_role, status, created_at, updated_at
                ) VALUES
                    ('ada', 'ada@example.com', 'Ada', 'member', 'active', ?, ?),
                    ('grace', 'grace@example.com', 'Grace', 'member', 'active', ?, ?)
                """,
                (now, now, now, now),
            )
            cursor.execute(
                """
                INSERT INTO teams (
                    id, name, description, status, created_by, created_at
                ) VALUES
                    ('team-a', 'Ada Team', '', 'active', 'ada', ?),
                    ('team-b', 'Secret Team', 'do not leak', 'active', 'grace', ?)
                """,
                (now, now),
            )
            cursor.execute(
                """
                INSERT INTO team_members (
                    team_id, user_id, role, status, created_at
                ) VALUES
                    ('team-a', 'ada', 'owner', 'active', ?),
                    ('team-b', 'grace', 'owner', 'active', ?)
                """,
                (now, now),
            )
            cursor.execute(
                """
                INSERT INTO access_tokens (
                    id, user_id, team_id, name, token_hash, token_prefix,
                    scopes, created_at, expires_at, revoked_at
                ) VALUES (
                    'token-ada', 'ada', 'team-a', 'Ada MCP', ?, ?,
                    'auth.me mcp.discover', ?, ?, NULL
                )
                """,
                (hash_token(secret), secret[:12], now, now + 60_000),
            )
        return secret
    finally:
        conn.close()


def test_mcp_answers_only_for_the_token_user() -> None:
    secret = _seed()
    headers = {"authorization": f"Bearer {secret}"}

    with TestClient(app=create_app()) as client:
        missing = client.post(
            "/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "ping"}
        )
        assert missing.status_code == 401

        initialized = client.post(
            "/mcp",
            headers=headers,
            json={
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": "2025-03-26",
                    "capabilities": {},
                    "clientInfo": {"name": "test", "version": "0"},
                },
            },
        )
        assert initialized.status_code == 200
        assert initialized.json()["result"]["serverInfo"]["name"] == "tester"

        teams = client.post(
            "/mcp",
            headers=headers,
            json={
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": {"name": "list_teams", "arguments": {}},
            },
        )
        body = teams.json()["result"]["structuredContent"]
        names = [team["name"] for team in body["teams"]]
        assert names == ["Ada Team"]
        assert "Secret Team" not in teams.text
        assert "grace@example.com" not in teams.text

        who = client.post(
            "/mcp",
            headers=headers,
            json={
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {"name": "whoami", "arguments": {"userId": "grace"}},
            },
        )
        assert who.json()["error"]["message"] == "This tool does not accept arguments."

        access = client.post(
            "/mcp",
            headers=headers,
            json={
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {"name": "list_access"},
            },
        )
        listed = access.json()["result"]["structuredContent"]
        assert listed["owned"] == []
        assert listed["sharedWithMe"] == []
        assert listed["teamId"] == "team-a"
