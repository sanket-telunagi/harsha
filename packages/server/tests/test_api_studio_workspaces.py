import time
from typing import Any

import uuid_utils
from litestar.testing import TestClient

from server.app import create_app
from server.database.connection import open_connection
from server.database.migrate import run_migrations
from server.paths import get_db_path
from server.security.tokens import hash_token

WEB_HEADERS = {
    "origin": "http://127.0.0.1:5173",
    "x-tester-client": "web",
    "content-type": "application/json",
}
BASE = "/api/api-studio/workspaces"
SPEC = '{"openapi":"3.1.0","info":{"title":"Demo","version":"1"},"paths":{}}'


def _seed() -> dict[str, str]:
    """Team A: owner + member + teammate. Team B: outsider. Returns session secrets."""
    now = int(time.time() * 1000)
    conn = open_connection(get_db_path())
    run_migrations(conn)
    sessions: dict[str, str] = {}
    people = [
        ("owner", "team-a", "member"),
        ("lead", "team-a", "owner"),
        ("mate", "team-a", "member"),
        ("outsider", "team-b", "owner"),
    ]
    try:
        with conn:
            cursor = conn.cursor()
            cursor.execute(
                "INSERT OR IGNORE INTO installation (id, created_at, initialized_at) "
                "VALUES (1, ?, ?)",
                (now, now),
            )
            for name, _, _ in people:
                cursor.execute(
                    "INSERT INTO users (id, email, full_name, platform_role, status, "
                    "created_at, updated_at) VALUES (?, ?, ?, 'member', 'active', ?, ?)",
                    (name, f"{name}@example.com", name.title(), now, now),
                )
            for team in ("team-a", "team-b"):
                cursor.execute(
                    "INSERT INTO teams (id, name, description, status, created_by, created_at) "
                    "VALUES (?, ?, '', 'active', 'owner', ?)",
                    (team, team, now),
                )
            for name, team, role in people:
                cursor.execute(
                    "INSERT INTO team_members (team_id, user_id, role, status, created_at) "
                    "VALUES (?, ?, ?, 'active', ?)",
                    (team, name, role, now),
                )
                secret = f"tst_sess_{name}_{uuid_utils.uuid7().hex}"
                cursor.execute(
                    "INSERT INTO sessions (id, token_hash, stage, user_id, team_id, "
                    "mfa_failures, created_at, last_seen_at, expires_at) "
                    "VALUES (?, ?, 'full', ?, ?, 0, ?, ?, ?)",
                    (
                        str(uuid_utils.uuid7()),
                        hash_token(secret),
                        name,
                        team,
                        now,
                        now,
                        now + 86_400_000,
                    ),
                )
                sessions[name] = secret
    finally:
        conn.close()
    return sessions


def _as(client: TestClient[Any], sessions: dict[str, str], who: str) -> TestClient[Any]:
    client.cookies.clear()
    client.cookies.set("tester_session", sessions[who])
    return client


def _content(secret_value: str = "") -> dict[str, Any]:
    return {
        "documents": [
            {
                "id": "doc-1",
                "title": "Demo API",
                "source": SPEC,
                "scripts": {
                    "get /pets": {"preRequest": "tester.variables.set('a', '1')"}
                },
            }
        ],
        "environments": [
            {
                "id": "env-1",
                "name": "Staging",
                "variables": [
                    {"key": "baseUrl", "value": "https://staging.example.com"},
                    {"key": "apiKey", "value": secret_value, "secret": True},
                ],
            }
        ],
    }


def _create(
    client: TestClient[Any], content: dict[str, Any] | None = None
) -> dict[str, Any]:
    res = client.post(
        BASE,
        json={"name": "Payments", "content": content or _content()},
        headers=WEB_HEADERS,
    )
    assert res.status_code == 201, res.text
    return res.json()


def _variables(body: dict[str, Any]) -> dict[str, str]:
    return {
        v["key"]: v["value"] for v in body["content"]["environments"][0]["variables"]
    }


def test_personal_workspace_is_private_to_owner() -> None:
    sessions = _seed()
    with TestClient(create_app()) as client:
        created = _create(_as(client, sessions, "owner"))
        wid = created["workspace"]["id"]
        assert created["workspace"]["access"] == "owner"
        assert created["workspace"]["teamAccess"] == "none"
        assert [w["id"] for w in client.get(BASE).json()["workspaces"]] == [wid]

        _as(client, sessions, "mate")
        assert client.get(BASE).json()["workspaces"] == []
        assert client.get(f"{BASE}/{wid}").status_code == 404

        _as(client, sessions, "lead")
        assert client.get(f"{BASE}/{wid}").status_code == 404


def test_read_sharing_lets_teammates_view_but_not_edit() -> None:
    sessions = _seed()
    with TestClient(create_app()) as client:
        wid = _create(_as(client, sessions, "owner"))["workspace"]["id"]
        shared = client.put(
            f"{BASE}/{wid}/sharing", json={"teamAccess": "read"}, headers=WEB_HEADERS
        )
        assert shared.status_code == 200, shared.text
        assert shared.json()["workspace"]["teamId"] == "team-a"

        _as(client, sessions, "mate")
        listed = client.get(BASE).json()["workspaces"]
        assert [(w["id"], w["access"], w["canManage"]) for w in listed] == [
            (wid, "read", False)
        ]
        body = client.get(f"{BASE}/{wid}").json()
        edit = client.put(
            f"{BASE}/{wid}",
            json={
                "name": "Hijack",
                "content": body["content"],
                "revision": body["workspace"]["revision"],
            },
            headers=WEB_HEADERS,
        )
        reshare = client.put(
            f"{BASE}/{wid}/sharing", json={"teamAccess": "write"}, headers=WEB_HEADERS
        )
        removed = client.delete(f"{BASE}/{wid}", headers=WEB_HEADERS)
        assert edit.status_code == 403
        assert reshare.status_code == 403
        assert removed.status_code == 403

        _as(client, sessions, "outsider")
        assert client.get(BASE).json()["workspaces"] == []
        assert client.get(f"{BASE}/{wid}").status_code == 404


def test_write_sharing_and_revision_conflicts() -> None:
    sessions = _seed()
    with TestClient(create_app()) as client:
        wid = _create(_as(client, sessions, "owner"))["workspace"]["id"]
        client.put(
            f"{BASE}/{wid}/sharing", json={"teamAccess": "write"}, headers=WEB_HEADERS
        )

        _as(client, sessions, "mate")
        body = client.get(f"{BASE}/{wid}").json()
        saved = client.put(
            f"{BASE}/{wid}",
            json={"name": "Payments v2", "content": body["content"], "revision": 1},
            headers=WEB_HEADERS,
        )
        assert saved.status_code == 200, saved.text
        assert saved.json()["workspace"]["revision"] == 2
        assert saved.json()["workspace"]["updatedByName"] == "Mate"

        _as(client, sessions, "owner")
        stale = client.put(
            f"{BASE}/{wid}",
            json={"name": "Stale", "content": body["content"], "revision": 1},
            headers=WEB_HEADERS,
        )
        assert stale.status_code == 409
        assert stale.json()["error"]["code"] == "api_studio.conflict"
        assert client.get(f"{BASE}/{wid}").json()["workspace"]["name"] == "Payments v2"


def test_team_owner_can_manage_shared_workspaces() -> None:
    sessions = _seed()
    with TestClient(create_app()) as client:
        wid = _create(_as(client, sessions, "owner"))["workspace"]["id"]
        client.put(
            f"{BASE}/{wid}/sharing", json={"teamAccess": "read"}, headers=WEB_HEADERS
        )

        _as(client, sessions, "lead")
        summary = client.get(f"{BASE}/{wid}").json()["workspace"]
        assert (summary["access"], summary["canManage"]) == ("write", True)
        assert client.delete(f"{BASE}/{wid}", headers=WEB_HEADERS).status_code == 200

        _as(client, sessions, "owner")
        assert client.get(f"{BASE}/{wid}").status_code == 404


def test_secret_values_are_per_user_and_encrypted() -> None:
    sessions = _seed()
    with TestClient(create_app()) as client:
        created = _create(_as(client, sessions, "owner"), _content("OWNER_PLACEHOLDER"))
        wid = created["workspace"]["id"]
        assert _variables(created)["apiKey"] == "OWNER_PLACEHOLDER"
        client.put(
            f"{BASE}/{wid}/sharing", json={"teamAccess": "read"}, headers=WEB_HEADERS
        )

        _as(client, sessions, "mate")
        seen = client.get(f"{BASE}/{wid}").json()
        assert _variables(seen) == {
            "baseUrl": "https://staging.example.com",
            "apiKey": "",
        }
        own = client.put(
            f"{BASE}/{wid}/secrets",
            json={
                "values": [
                    {
                        "environmentId": "env-1",
                        "key": "apiKey",
                        "value": "MATE_PLACEHOLDER",
                    }
                ]
            },
            headers=WEB_HEADERS,
        )
        assert own.status_code == 200, own.text
        not_secret = client.put(
            f"{BASE}/{wid}/secrets",
            json={
                "values": [{"environmentId": "env-1", "key": "baseUrl", "value": "x"}]
            },
            headers=WEB_HEADERS,
        )
        assert not_secret.status_code == 400
        assert (
            _variables(client.get(f"{BASE}/{wid}").json())["apiKey"]
            == "MATE_PLACEHOLDER"
        )

        _as(client, sessions, "owner")
        assert (
            _variables(client.get(f"{BASE}/{wid}").json())["apiKey"]
            == "OWNER_PLACEHOLDER"
        )

    conn = open_connection(get_db_path())
    try:
        blobs = [
            bytes(row[0])
            for row in conn.cursor().execute(
                "SELECT content_encrypted FROM api_workspaces "
                "UNION ALL SELECT secrets_encrypted FROM api_workspace_secrets"
            )
        ]
    finally:
        conn.close()
    assert len(blobs) == 3
    for blob in blobs:
        assert b"PLACEHOLDER" not in blob
        assert b"staging.example.com" not in blob


def test_saving_an_empty_secret_clears_only_the_callers_value() -> None:
    sessions = _seed()
    with TestClient(create_app()) as client:
        created = _create(_as(client, sessions, "owner"), _content("OWNER_PLACEHOLDER"))
        wid = created["workspace"]["id"]
        client.put(
            f"{BASE}/{wid}/sharing", json={"teamAccess": "write"}, headers=WEB_HEADERS
        )

        _as(client, sessions, "mate")
        client.put(
            f"{BASE}/{wid}/secrets",
            json={
                "values": [
                    {
                        "environmentId": "env-1",
                        "key": "apiKey",
                        "value": "MATE_PLACEHOLDER",
                    }
                ]
            },
            headers=WEB_HEADERS,
        )

        _as(client, sessions, "owner")
        kept = client.put(
            f"{BASE}/{wid}",
            json={
                "name": "Payments",
                "content": _content("OWNER_PLACEHOLDER"),
                "revision": 1,
            },
            headers=WEB_HEADERS,
        )
        assert kept.status_code == 200, kept.text
        assert _variables(kept.json())["apiKey"] == "OWNER_PLACEHOLDER"
        cleared = client.put(
            f"{BASE}/{wid}",
            json={"name": "Payments", "content": _content(""), "revision": 2},
            headers=WEB_HEADERS,
        )
        assert cleared.status_code == 200, cleared.text
        assert _variables(cleared.json())["apiKey"] == ""
        assert _variables(client.get(f"{BASE}/{wid}").json())["apiKey"] == ""

        _as(client, sessions, "mate")
        assert (
            _variables(client.get(f"{BASE}/{wid}").json())["apiKey"]
            == "MATE_PLACEHOLDER"
        )


def test_validation_rejects_bad_content() -> None:
    sessions = _seed()
    with TestClient(create_app()) as client:
        _as(client, sessions, "owner")
        duplicate_env = _content()
        duplicate_env["environments"].append(dict(duplicate_env["environments"][0]))
        bad_key = _content()
        bad_key["environments"][0]["variables"][0]["key"] = "base url"
        bad_id = _content()
        bad_id["documents"][0]["id"] = "../etc"
        unknown = _content()
        unknown["documents"][0]["surprise"] = True
        results = [
            client.post(BASE, json={"name": "x", "content": c}, headers=WEB_HEADERS)
            for c in (duplicate_env, bad_key, bad_id, unknown)
        ]
        blank = client.post(BASE, json={"name": "  "}, headers=WEB_HEADERS)
    assert [r.status_code for r in results] == [400, 400, 400, 400]
    assert blank.status_code == 400


def test_bearer_tokens_need_the_api_client_scope() -> None:
    sessions = _seed()
    secret = "tst_at_workspace-token-with-entropy"
    now = int(time.time() * 1000)
    with TestClient(create_app()) as client:
        conn = open_connection(get_db_path())
        try:
            with conn:
                conn.cursor().execute(
                    "INSERT INTO access_tokens (id, user_id, team_id, name, token_hash, "
                    "token_prefix, scopes, created_at, expires_at, revoked_at) VALUES "
                    "('tok', 'owner', 'team-a', 'Test', ?, ?, 'auth.me', ?, ?, NULL)",
                    (hash_token(secret), secret[:12], now, now + 60_000),
                )
        finally:
            conn.close()
        assert sessions
        res = client.get(BASE, headers={"authorization": f"Bearer {secret}"})
    assert res.status_code == 403
