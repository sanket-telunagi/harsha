import base64
import json
import threading
import time
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import pytest
import uuid_utils
from litestar.testing import TestClient

from server.app import create_app
from server.database.connection import open_connection
from server.database.migrate import run_migrations
from server.paths import get_data_dir, get_db_path
from server.security.tokens import hash_token

WEB_HEADERS = {
    "origin": "http://127.0.0.1:5173",
    "x-tester-client": "web",
    "content-type": "application/json",
}
COLLECTIONS_BASE = "/api/api-client/collections"
ENVIRONMENTS_BASE = "/api/api-client/environments"
SEND_BASE = "/api/api-client/send"
HISTORY_BASE = "/api/api-client/history"


def _seed() -> dict[str, str]:
    now = int(time.time() * 1000)
    conn = open_connection(get_db_path())
    run_migrations(conn)
    sessions: dict[str, str] = {}
    people = [
        ("alice", "team-a", "member"),
        ("lead_bob", "team-a", "owner"),
        ("charlie", "team-a", "member"),
        ("outsider_dan", "team-b", "owner"),
    ]
    try:
        with conn:
            cursor = conn.cursor()
            cursor.execute(
                "INSERT OR IGNORE INTO installation (id, created_at, initialized_at) VALUES (1, ?, ?)",
                (now, now),
            )
            for name, _, _ in people:
                cursor.execute(
                    "INSERT OR IGNORE INTO users (id, email, full_name, platform_role, status, created_at, updated_at) "
                    "VALUES (?, ?, ?, 'member', 'active', ?, ?)",
                    (name, f"{name}@example.com", name.title(), now, now),
                )
            for team in ("team-a", "team-b"):
                cursor.execute(
                    "INSERT OR IGNORE INTO teams (id, name, description, status, created_by, created_at) "
                    "VALUES (?, ?, '', 'active', 'alice', ?)",
                    (team, team, now),
                )
            for name, team, role in people:
                cursor.execute(
                    "INSERT OR REPLACE INTO team_members (team_id, user_id, role, status, created_at) "
                    "VALUES (?, ?, ?, 'active', ?)",
                    (team, name, role, now),
                )
                secret = f"tst_sess_{name}_{uuid_utils.uuid7().hex}"
                cursor.execute(
                    "INSERT INTO sessions (id, token_hash, stage, user_id, team_id, mfa_failures, created_at, last_seen_at, expires_at) "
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


def test_api_client_collection_crud_and_rbac():
    sessions = _seed()
    with TestClient(app=create_app()) as client:
        # 1. Alice creates a solo collection
        _as(client, sessions, "alice")
        res = client.post(
            COLLECTIONS_BASE,
            headers=WEB_HEADERS,
            json={
                "name": "Payments API",
                "description": "Payment gateway requests",
                "team_access": "none",
                "content": {
                    "folders": [{"id": "fld_1", "name": "Charges"}],
                    "headers": [
                        {
                            "name": "X-API-Version",
                            "value": "2026-01-01",
                            "enabled": True,
                        }
                    ],
                },
            },
        )
        assert res.status_code == 201
        data = res.json()
        col_id = data["summary"]["id"]
        assert data["summary"]["name"] == "Payments API"
        assert data["summary"]["access"] == "owner"
        assert data["summary"]["can_manage"] is True
        assert len(data["content"]["folders"]) == 1

        # 2. Verify Data Privacy: Content is encrypted in SQLite blob
        db = open_connection(get_db_path())
        try:
            raw = (
                db.cursor()
                .execute(
                    "SELECT content_encrypted FROM api_client_collections WHERE id = ?",
                    (col_id,),
                )
                .fetchone()
            )
            assert raw is not None
            # The plaintext "2026-01-01" should NOT appear in unencrypted bytes
            assert b"2026-01-01" not in bytes(raw[0])
        finally:
            db.close()

        # 3. RBAC Isolation: Charlie (same team) cannot see solo collection
        _as(client, sessions, "charlie")
        list_res = client.get(COLLECTIONS_BASE, headers=WEB_HEADERS)
        assert list_res.status_code == 200
        ids = [c["id"] for c in list_res.json()]
        assert col_id not in ids

        get_res = client.get(f"{COLLECTIONS_BASE}/{col_id}", headers=WEB_HEADERS)
        assert get_res.status_code == 404

        # 4. Outsider Dan cannot see or touch it
        _as(client, sessions, "outsider_dan")
        assert (
            client.get(f"{COLLECTIONS_BASE}/{col_id}", headers=WEB_HEADERS).status_code
            == 404
        )

        # 5. Alice shares collection with team as 'read'
        _as(client, sessions, "alice")
        share_res = client.put(
            f"{COLLECTIONS_BASE}/{col_id}/sharing",
            headers=WEB_HEADERS,
            json={"team_access": "read"},
        )
        assert share_res.status_code == 200
        assert share_res.json()["team_access"] == "read"

        # 6. Charlie can now view, but CANNOT add requests or update collection
        _as(client, sessions, "charlie")
        col_detail = client.get(f"{COLLECTIONS_BASE}/{col_id}", headers=WEB_HEADERS)
        assert col_detail.status_code == 200
        assert col_detail.json()["summary"]["access"] == "read"
        assert col_detail.json()["summary"]["can_manage"] is False

        # Attempt to add request as read-only -> 403 Forbidden
        req_forbidden = client.post(
            f"{COLLECTIONS_BASE}/{col_id}/requests",
            headers=WEB_HEADERS,
            json={
                "name": "Hacked Request",
                "method": "GET",
                "url": "https://example.com",
            },
        )
        assert req_forbidden.status_code == 403

        # 7. Alice elevates team access to 'write'
        _as(client, sessions, "alice")
        client.put(
            f"{COLLECTIONS_BASE}/{col_id}/sharing",
            headers=WEB_HEADERS,
            json={"team_access": "write"},
        )

        # 8. Charlie can now create a request!
        _as(client, sessions, "charlie")
        create_req_res = client.post(
            f"{COLLECTIONS_BASE}/{col_id}/requests",
            headers=WEB_HEADERS,
            json={
                "name": "Create Charge",
                "method": "POST",
                "url": "https://api.example.com/v1/charges",
                "folder": "fld_1",
                "data": {
                    "headers": [
                        {
                            "name": "Content-Type",
                            "value": "application/json",
                            "enabled": True,
                        }
                    ],
                    "body_type": "json",
                    "body_content": '{"amount": 1000}',
                },
            },
        )
        assert create_req_res.status_code == 201
        req1_id = create_req_res.json()["summary"]["id"]

        create_req2_res = client.post(
            f"{COLLECTIONS_BASE}/{col_id}/requests",
            headers=WEB_HEADERS,
            json={
                "name": "Get Balance",
                "method": "GET",
                "url": "https://api.example.com/v1/balance",
                "folder": "fld_1",
            },
        )
        assert create_req2_res.status_code == 201
        req2_id = create_req2_res.json()["summary"]["id"]

        # Reorder requests: put req2 before req1
        reorder_res = client.put(
            f"{COLLECTIONS_BASE}/{col_id}/reorder-requests",
            headers=WEB_HEADERS,
            json={"request_ids": [req2_id, req1_id]},
        )
        assert reorder_res.status_code == 200
        reordered_requests = reorder_res.json()["requests"]
        assert [r["id"] for r in reordered_requests] == [req2_id, req1_id]
        assert reordered_requests[0]["sort_order"] == 0
        assert reordered_requests[1]["sort_order"] == 1

        # 9. Lead Bob (team owner) can manage and delete collection
        _as(client, sessions, "lead_bob")
        lead_view = client.get(f"{COLLECTIONS_BASE}/{col_id}", headers=WEB_HEADERS)
        assert lead_view.status_code == 200
        assert lead_view.json()["summary"]["can_manage"] is True

        del_res = client.delete(f"{COLLECTIONS_BASE}/{col_id}", headers=WEB_HEADERS)
        assert del_res.status_code == 200

        # Collection is now gone
        _as(client, sessions, "alice")
        assert (
            client.get(f"{COLLECTIONS_BASE}/{col_id}", headers=WEB_HEADERS).status_code
            == 404
        )


def test_api_client_environments_and_secrets():
    sessions = _seed()
    with TestClient(app=create_app()) as client:
        _as(client, sessions, "alice")

        # 1. Create environment with public and secret variables
        res = client.post(
            ENVIRONMENTS_BASE,
            headers=WEB_HEADERS,
            json={
                "name": "Production",
                "team_access": "read",
                "variables": [
                    {
                        "key": "baseUrl",
                        "value": "https://prod.example.com",
                        "secret": False,
                        "enabled": True,
                    },
                    {
                        "key": "apiSecret",
                        "value": "super-secret-key-1234",
                        "secret": True,
                        "enabled": True,
                    },
                ],
            },
        )
        assert res.status_code == 201
        env_data = res.json()
        env_id = env_data["summary"]["id"]
        assert env_data["summary"]["variable_count"] == 2

        # Alice sees her own decrypted secret
        vars_map = {v["key"]: v["value"] for v in env_data["variables"]}
        assert vars_map["baseUrl"] == "https://prod.example.com"
        assert vars_map["apiSecret"] == "super-secret-key-1234"

        # 2. Team Member Charlie reads environment: public variable visible, secret variable blanked for him
        _as(client, sessions, "charlie")
        charlie_env = client.get(
            f"{ENVIRONMENTS_BASE}/{env_id}", headers=WEB_HEADERS
        ).json()
        charlie_vars = {v["key"]: v["value"] for v in charlie_env["variables"]}
        assert charlie_vars["baseUrl"] == "https://prod.example.com"
        assert (
            charlie_vars["apiSecret"] == ""
        )  # User privacy: Charlie has not configured his own secret yet!


def test_api_client_execution_and_history():
    sessions = _seed()
    with TestClient(app=create_app()) as client:
        _as(client, sessions, "alice")

        # 1. Create Environment
        env_res = client.post(
            ENVIRONMENTS_BASE,
            headers=WEB_HEADERS,
            json={
                "name": "Dev",
                "variables": [
                    {
                        "key": "host",
                        "value": "127.0.0.1",
                        "secret": False,
                        "enabled": True,
                    },
                ],
            },
        )
        env_id = env_res.json()["summary"]["id"]

        # 2. Execute Request with variable substitution (pointing to local test health endpoint)
        send_res = client.post(
            SEND_BASE,
            headers=WEB_HEADERS,
            json={
                "method": "GET",
                "url": "http://{{host}}:8000/api/health",
                "headers": [
                    {
                        "name": "X-Client-Timestamp",
                        "value": "{{$timestamp}}",
                        "enabled": True,
                    },
                ],
                "environment_id": env_id,
                "timeout_seconds": 1.0,
            },
        )
        # Note: 127.0.0.1:8000 may not have a live server running during this isolated test, so connect error is expected and cleanly handled!
        assert send_res.status_code == 200
        exec_data = send_res.json()
        assert "status" in exec_data
        assert "duration_ms" in exec_data
        assert exec_data["duration_ms"] >= 0

        # 3. Verify execution was recorded in history
        hist_res = client.get(HISTORY_BASE, headers=WEB_HEADERS)
        assert hist_res.status_code == 200
        history_list = hist_res.json()
        assert len(history_list) >= 1
        latest = history_list[0]
        assert latest["method"] == "GET"
        assert "http://127.0.0.1:8000/api/health" in latest["url"]

        # 4. Retrieve history detail
        detail_res = client.get(f"{HISTORY_BASE}/{latest['id']}", headers=WEB_HEADERS)
        assert detail_res.status_code == 200
        detail = detail_res.json()
        # Verify headers were saved
        req_headers = {h["name"].lower(): h["value"] for h in detail["request_headers"]}
        assert req_headers["x-client-timestamp"].isdigit()

        # 5. Clear history
        clear_res = client.delete(HISTORY_BASE, headers=WEB_HEADERS)
        assert clear_res.status_code == 200
        assert len(client.get(HISTORY_BASE, headers=WEB_HEADERS).json()) == 0


class _Echo(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:
        pass

    def _route(self) -> None:
        length = int(self.headers.get("content-length") or 0)
        body = self.rfile.read(length) if length else b""
        if self.path.startswith("/binary"):
            payload, ctype = bytes(range(256)), "application/octet-stream"
            status = 200
        elif self.path.startswith("/html-502"):
            payload = b"<html><head><title>502 Bad Gateway \xa9</title></head><body><h1>502 Bad Gateway</h1></body></html>"
            ctype = "text/html; charset=iso-8859-1"
            status = 502
        else:
            payload = json.dumps(
                {
                    "method": self.command,
                    "path": self.path,
                    "headers": {k.lower(): v for k, v in self.headers.items()},
                    "body": body.decode("utf-8", "replace"),
                }
            ).encode()
            ctype = "application/json"
            status = 200
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    do_GET = _route
    do_POST = _route


@pytest.fixture
def upstream() -> Iterator[str]:
    data_dir = get_data_dir()
    data_dir.mkdir(parents=True, exist_ok=True)
    (data_dir / "tester.toml").write_text("devMode = true\n", encoding="utf-8")
    server = ThreadingHTTPServer(("127.0.0.1", 0), _Echo)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_address[1]}"
    finally:
        server.shutdown()
        server.server_close()


def test_send_applies_variables_inherited_auth_and_collection_headers(
    upstream: str,
) -> None:
    sessions = _seed()
    with TestClient(app=create_app()) as client:
        _as(client, sessions, "alice")
        env_id = client.post(
            ENVIRONMENTS_BASE,
            headers=WEB_HEADERS,
            json={
                "name": "Local",
                "variables": [
                    {"key": "base", "value": upstream},
                    {"key": "token", "value": "s3cret", "secret": True},
                ],
            },
        ).json()["summary"]["id"]
        col = client.post(
            COLLECTIONS_BASE,
            headers=WEB_HEADERS,
            json={
                "name": "Echo",
                "content": {
                    "auth": {"type": "bearer", "token": "{{token}}"},
                    "headers": [{"name": "X-Team", "value": "core"}],
                    "variables": [{"key": "who", "value": "collection"}],
                },
            },
        ).json()
        col_id = col["summary"]["id"]
        req_id = client.post(
            f"{COLLECTIONS_BASE}/{col_id}/requests",
            headers=WEB_HEADERS,
            json={"name": "Echo", "method": "POST", "url": "{{base}}/echo"},
        ).json()["summary"]["id"]

        res = client.post(
            SEND_BASE,
            headers=WEB_HEADERS,
            json={
                "method": "POST",
                "url": "{{base}}/echo?a=b%20c",
                "params": [{"key": "q", "value": "{{who}}"}],
                "auth": {"type": "inherit"},
                "body_type": "x-www-form-urlencoded",
                "body_content": json.dumps(
                    [
                        {"key": "id", "value": "{{$guid}}"},
                        {"key": "off", "value": "x", "enabled": False},
                    ]
                ),
                "environment_id": env_id,
                "collection_id": col_id,
                "request_id": req_id,
            },
        )
        assert res.status_code == 200, res.text
        out = res.json()
        assert out["status"] == 200
        assert out["error_code"] is None
        echoed = json.loads(out["body"])
        assert echoed["path"] == "/echo?a=b%20c&q=collection"
        assert echoed["headers"]["authorization"] == "Bearer s3cret"
        assert echoed["headers"]["x-team"] == "core"
        assert echoed["headers"]["content-type"] == "application/x-www-form-urlencoded"
        assert echoed["body"].startswith("id=") and "off" not in echoed["body"]
        assert "{{" not in echoed["body"]

        history = client.get(HISTORY_BASE, headers=WEB_HEADERS).json()
        assert history[0]["id"] == out["history_id"]
        assert history[0]["status"] == 200


def test_send_script_variables_override_environment_and_are_validated(
    upstream: str,
) -> None:
    sessions = _seed()
    with TestClient(app=create_app()) as client:
        _as(client, sessions, "alice")
        env_id = client.post(
            ENVIRONMENTS_BASE,
            headers=WEB_HEADERS,
            json={"name": "Local", "variables": [{"key": "who", "value": "env"}]},
        ).json()["summary"]["id"]

        res = client.post(
            SEND_BASE,
            headers=WEB_HEADERS,
            json={
                "method": "GET",
                "url": f"{upstream}/echo",
                "params": [{"key": "q", "value": "{{who}}"}],
                "environment_id": env_id,
                "variables": {"who": "script"},
            },
        )
        assert res.status_code == 200, res.text
        assert json.loads(res.json()["body"])["path"] == "/echo?q=script"

        for bad in ({"bad key": "x"}, {"big": "x" * (16 * 1024 + 1)}):
            rejected = client.post(
                SEND_BASE,
                headers=WEB_HEADERS,
                json={"method": "GET", "url": f"{upstream}/echo", "variables": bad},
            )
            assert rejected.status_code == 400, rejected.text


def test_environment_variables_are_bounded() -> None:
    sessions = _seed()
    with TestClient(app=create_app()) as client:
        _as(client, sessions, "alice")
        too_many = [{"key": f"k{i}", "value": "v"} for i in range(1001)]
        too_big = [{"key": "big", "value": "x" * (64 * 1024 + 1)}]
        for variables in (too_many, too_big):
            res = client.post(
                ENVIRONMENTS_BASE,
                headers=WEB_HEADERS,
                json={"name": "Big", "variables": variables},
            )
            assert res.status_code == 400, res.text


def test_send_reports_binary_bodies_and_transport_errors(upstream: str) -> None:
    sessions = _seed()
    with TestClient(app=create_app()) as client:
        _as(client, sessions, "alice")
        binary = client.post(
            SEND_BASE,
            headers=WEB_HEADERS,
            json={"method": "GET", "url": f"{upstream}/binary"},
        ).json()
        assert binary["is_binary"] is True
        assert binary["body"] == ""
        assert base64.b64decode(binary["body_base64"]) == bytes(range(256))

        api_key = client.post(
            SEND_BASE,
            headers=WEB_HEADERS,
            json={
                "method": "GET",
                "url": f"{upstream}/echo",
                "auth": {
                    "type": "api_key",
                    "key": "api_key",
                    "value": "k1",
                    "add_to": "query",
                },
            },
        ).json()
        assert json.loads(api_key["body"])["path"] == "/echo?api_key=k1"

        dead = client.post(
            SEND_BASE,
            headers=WEB_HEADERS,
            json={
                "method": "GET",
                "url": "http://127.0.0.1:1/nothing",
                "timeout_seconds": 2,
            },
        )
        assert dead.status_code == 200
        failed = dead.json()
        assert failed["status"] == 0
        assert failed["error_code"]
        assert failed["error_message"]

        bad = client.post(
            SEND_BASE,
            headers=WEB_HEADERS,
            json={"method": "GET", "url": "ftp://example.com"},
        )
        assert bad.status_code == 400


def test_environment_sharing_and_personal_secrets() -> None:
    sessions = _seed()
    with TestClient(app=create_app()) as client:
        _as(client, sessions, "alice")
        env_id = client.post(
            ENVIRONMENTS_BASE,
            headers=WEB_HEADERS,
            json={
                "name": "Staging",
                "variables": [
                    {"key": "host", "value": "staging.example.com"},
                    {"key": "password", "value": "alice-pw", "secret": True},
                ],
            },
        ).json()["summary"]["id"]

        _as(client, sessions, "charlie")
        assert (
            client.get(f"{ENVIRONMENTS_BASE}/{env_id}", headers=WEB_HEADERS).status_code
            == 404
        )

        _as(client, sessions, "alice")
        shared = client.put(
            f"{ENVIRONMENTS_BASE}/{env_id}/sharing",
            headers=WEB_HEADERS,
            json={"team_access": "read"},
        )
        assert shared.status_code == 200, shared.text
        assert shared.json()["team_access"] == "read"

        _as(client, sessions, "charlie")
        saved = client.put(
            f"{ENVIRONMENTS_BASE}/{env_id}/secrets",
            headers=WEB_HEADERS,
            json={
                "values": [
                    {"key": "password", "value": "charlie-pw"},
                    {"key": "host", "value": "x"},
                ]
            },
        )
        assert saved.status_code == 200, saved.text
        charlie_vars = {v["key"]: v["value"] for v in saved.json()["variables"]}
        assert charlie_vars == {"host": "staging.example.com", "password": "charlie-pw"}

        _as(client, sessions, "alice")
        alice_vars = {
            v["key"]: v["value"]
            for v in client.get(
                f"{ENVIRONMENTS_BASE}/{env_id}", headers=WEB_HEADERS
            ).json()["variables"]
        }
        assert alice_vars["password"] == "alice-pw"


def _seed_token(user_id: str, team_id: str, scopes: list[str]) -> str:
    now = int(time.time() * 1000)
    conn = open_connection(get_db_path())
    secret = f"tst_at_{uuid_utils.uuid7().hex}"
    try:
        with conn:
            cursor = conn.cursor()
            cursor.execute(
                """
                INSERT INTO access_tokens (
                    id, user_id, team_id, name, token_hash, token_prefix,
                    scopes, created_at, expires_at, revoked_at
                ) VALUES (
                    ?, ?, ?, 'Test token', ?, ?,
                    ?, ?, ?, NULL
                )
                """,
                (
                    f"tok_{uuid_utils.uuid7()}",
                    user_id,
                    team_id,
                    hash_token(secret),
                    secret[:12],
                    " ".join(scopes),
                    now,
                    now + 86_400_000,
                ),
            )
    finally:
        conn.close()
    return secret


def test_api_client_token_scopes_and_request_collection_binding() -> None:
    _seed()
    with TestClient(app=create_app()) as client:
        token_unauthorized = _seed_token("alice", "team-a", ["auth.me"])
        token_read = _seed_token("alice", "team-a", ["api.client"])
        token_read_write = _seed_token("alice", "team-a", ["api.client", "api.write"])

        # 1. Access token without api.client scope gets 403
        res = client.get(
            COLLECTIONS_BASE,
            headers={"authorization": f"Bearer {token_unauthorized}", **WEB_HEADERS},
        )
        assert res.status_code == 403
        assert res.json()["error"]["code"] == "auth.insufficient_scope"

        # 2. Access token with api.client can read collections
        res = client.get(
            COLLECTIONS_BASE,
            headers={"authorization": f"Bearer {token_read}", **WEB_HEADERS},
        )
        assert res.status_code == 200

        # 3. Access token with only api.client (read) gets 403 on write endpoints
        res = client.post(
            COLLECTIONS_BASE,
            headers={"authorization": f"Bearer {token_read}", **WEB_HEADERS},
            json={"name": "Scope Test", "team_access": "none", "content": {}},
        )
        assert res.status_code == 403
        assert res.json()["error"]["code"] == "auth.insufficient_scope"

        # 4. Access token with both api.client and api.write succeeds
        res = client.post(
            COLLECTIONS_BASE,
            headers={"authorization": f"Bearer {token_read_write}", **WEB_HEADERS},
            json={"name": "Scope Test", "team_access": "none", "content": {}},
        )
        assert res.status_code == 201
        col_id = res.json()["summary"]["id"]

        # 5. Create request under collection
        req_res = client.post(
            f"{COLLECTIONS_BASE}/{col_id}/requests",
            headers={"authorization": f"Bearer {token_read_write}", **WEB_HEADERS},
            json={
                "name": "My Request",
                "method": "GET",
                "url": "https://httpbin.org/get",
                "data": {},
            },
        )
        assert req_res.status_code == 201
        req_id = req_res.json()["summary"]["id"]

        # 6. Create another collection
        col2_res = client.post(
            COLLECTIONS_BASE,
            headers={"authorization": f"Bearer {token_read_write}", **WEB_HEADERS},
            json={"name": "Second Collection", "team_access": "none", "content": {}},
        )
        assert col2_res.status_code == 201
        col2_id = col2_res.json()["summary"]["id"]

        # 7. Execute request referencing mismatched collection raises 400
        bad_send = client.post(
            SEND_BASE,
            headers={"authorization": f"Bearer {token_read_write}", **WEB_HEADERS},
            json={
                "method": "GET",
                "url": "https://httpbin.org/get",
                "collection_id": col2_id,
                "request_id": req_id,
            },
        )
        assert bad_send.status_code == 400
        assert bad_send.json()["error"]["code"] == "api_client.invalid_request"


def test_send_resolves_sequence_variables_concurrently_without_duplicates(
    upstream: str,
) -> None:
    from concurrent.futures import ThreadPoolExecutor

    sessions = _seed()
    with TestClient(app=create_app()) as client:
        _as(client, sessions, "alice")
        seq_res = client.post(
            "/api/sequences",
            headers=WEB_HEADERS,
            json={
                "name": "OrderSeq",
                "min_value": 1,
                "max_value": 1000,
                "zero_pad": 4,
                "format_template": "ORD-{value}",
                "cache_size": 20,
            },
        )
        assert seq_res.status_code == 201, seq_res.text

        def _send_one(_: int) -> dict[str, object]:
            res = client.post(
                SEND_BASE,
                headers=WEB_HEADERS,
                json={
                    "method": "POST",
                    "url": f"{upstream}/echo",
                    "body_type": "json",
                    "body_content": '{"orderId":"{{$seq(OrderSeq)}}"}',
                },
            )
            assert res.status_code == 200, res.text
            out = res.json()
            assert out["status"] == 200, out
            return json.loads(out["body"])

        with ThreadPoolExecutor(max_workers=10) as pool:
            echoed_list = list(pool.map(_send_one, range(10)))

        order_ids = sorted(json.loads(str(item["body"]))["orderId"] for item in echoed_list)
        assert order_ids == [f"ORD-{i:04d}" for i in range(1, 11)]


def test_send_honors_unset_variables_over_environment(upstream: str) -> None:
    sessions = _seed()
    with TestClient(app=create_app()) as client:
        _as(client, sessions, "alice")
        env_id = client.post(
            ENVIRONMENTS_BASE,
            headers=WEB_HEADERS,
            json={"name": "Vars", "variables": [{"key": "orderId", "value": "stale-1"}]},
        ).json()["summary"]["id"]

        res = client.post(
            SEND_BASE,
            headers=WEB_HEADERS,
            json={
                "method": "GET",
                "url": f"{upstream}/echo?id={{{{orderId}}}}",
                "environment_id": env_id,
                "variables": {},
                "unset_variables": ["orderId"],
            },
        )
        assert res.status_code == 200, res.text
        echoed = json.loads(res.json()["body"])
        assert echoed["path"] == "/echo?id={{orderId}}"


def test_binary_metadata_form_files_and_html_502_decoding(upstream: str) -> None:
    sessions = _seed()
    with TestClient(app=create_app()) as client:
        _as(client, sessions, "alice")

        # 1. Binary upload with Postman-compatible metadata JSON
        file_bytes = b"%PDF-1.4\x00\x01binary"
        res = client.post(
            SEND_BASE,
            headers=WEB_HEADERS,
            json={
                "method": "POST",
                "url": f"{upstream}/echo",
                "body_type": "binary",
                "body_content": json.dumps(
                    {
                        "filename": "report.pdf",
                        "mime_type": "application/pdf",
                        "size": len(file_bytes),
                        "data_base64": base64.b64encode(file_bytes).decode("ascii"),
                    }
                ),
            },
        )
        assert res.status_code == 200, res.text
        echoed = json.loads(res.json()["body"])
        assert echoed["headers"]["content-type"] == "application/pdf"
        assert echoed["body"] == file_bytes.decode("utf-8", "replace")

        # 2. Fresh Postman import without attached local bytes raises clear 400
        missing_bytes = client.post(
            SEND_BASE,
            headers=WEB_HEADERS,
            json={
                "method": "POST",
                "url": f"{upstream}/echo",
                "body_type": "binary",
                "body_content": json.dumps({"filename": "missing.bin", "data_base64": ""}),
            },
        )
        assert missing_bytes.status_code == 400
        assert "missing.bin" in missing_bytes.text

        # 3. Multipart form-data with text and file fields
        avatar_bytes = b"\x89PNG\r\n\x1a\n"
        multipart_res = client.post(
            SEND_BASE,
            headers=WEB_HEADERS,
            json={
                "method": "POST",
                "url": f"{upstream}/echo",
                "body_type": "form-data",
                "body_content": json.dumps(
                    [
                        {"key": "title", "value": "avatar", "enabled": True, "type": "text"},
                        {
                            "key": "upload",
                            "value": "avatar.png",
                            "enabled": True,
                            "type": "file",
                            "src": "/tmp/avatar.png",
                            "content_type": "image/png",
                            "file_data": base64.b64encode(avatar_bytes).decode("ascii"),
                        },
                    ]
                ),
            },
        )
        assert multipart_res.status_code == 200, multipart_res.text
        mp_echo = json.loads(multipart_res.json()["body"])
        assert mp_echo["headers"]["content-type"].startswith("multipart/form-data; boundary=")
        assert 'name="title"' in mp_echo["body"]
        assert 'name="upload"; filename="avatar.png"' in mp_echo["body"]
        assert "Content-Type: image/png" in mp_echo["body"]

        # 4. 502 HTML with iso-8859-1 charset is decoded as text (not marked binary)
        html_502 = client.post(
            SEND_BASE,
            headers=WEB_HEADERS,
            json={"method": "GET", "url": f"{upstream}/html-502"},
        )
        assert html_502.status_code == 200, html_502.text
        out_502 = html_502.json()
        assert out_502["status"] == 502
        assert out_502["is_binary"] is False
        assert "502 Bad Gateway" in out_502["body"]


def test_duplicate_and_move_requests_across_collections_and_duplicate_collection() -> None:
    sessions = _seed()
    with TestClient(app=create_app()) as client:
        _as(client, sessions, "alice")
        col_a = client.post(
            COLLECTIONS_BASE,
            headers=WEB_HEADERS,
            json={
                "name": "Source Collection",
                "content": {
                    "folders": [{"id": "fld_a", "name": "Auth"}],
                    "headers": [{"name": "X-App", "value": "a", "enabled": True}],
                },
            },
        ).json()
        col_b = client.post(
            COLLECTIONS_BASE,
            headers=WEB_HEADERS,
            json={
                "name": "Target Collection",
                "content": {"folders": [{"id": "fld_b", "name": "Users"}]},
            },
        ).json()
        col_a_id = col_a["summary"]["id"]
        col_b_id = col_b["summary"]["id"]

        req = client.post(
            f"{COLLECTIONS_BASE}/{col_a_id}/requests",
            headers=WEB_HEADERS,
            json={
                "name": "Login",
                "method": "POST",
                "url": "https://api.example.com/login",
                "folder": "fld_a",
                "data": {"body_type": "json", "body_content": '{"u":"alice"}'},
            },
        ).json()
        req_id = req["summary"]["id"]

        # 1. Duplicate request into Target Collection folder fld_b
        dup_res = client.post(
            f"/api/api-client/requests/{req_id}/duplicate",
            headers=WEB_HEADERS,
            json={"target_collection_id": col_b_id, "folder": "fld_b", "name": "Login Copy"},
        )
        assert dup_res.status_code == 201, dup_res.text
        dup = dup_res.json()
        assert dup["summary"]["id"] != req_id
        assert dup["summary"]["collection_id"] == col_b_id
        assert dup["summary"]["folder"] == "fld_b"
        assert dup["summary"]["name"] == "Login Copy"
        assert dup["data"]["body_content"] == '{"u":"alice"}'

        # 2. Move original request into Target Collection folder fld_b (keeps same id)
        move_res = client.post(
            f"/api/api-client/requests/{req_id}/move",
            headers=WEB_HEADERS,
            json={"target_collection_id": col_b_id, "folder": "fld_b"},
        )
        assert move_res.status_code == 200, move_res.text
        moved = move_res.json()
        assert moved["summary"]["id"] == req_id
        assert moved["summary"]["collection_id"] == col_b_id
        assert moved["summary"]["folder"] == "fld_b"

        a_detail = client.get(f"{COLLECTIONS_BASE}/{col_a_id}", headers=WEB_HEADERS).json()
        b_detail = client.get(f"{COLLECTIONS_BASE}/{col_b_id}", headers=WEB_HEADERS).json()
        assert len(a_detail["requests"]) == 0
        assert len(b_detail["requests"]) == 2

        # 3. Duplicate entire Target Collection in a single request
        dup_col_res = client.post(
            f"{COLLECTIONS_BASE}/{col_b_id}/duplicate",
            headers=WEB_HEADERS,
            json={"name": "Cloned Target"},
        )
        assert dup_col_res.status_code == 201, dup_col_res.text
        dup_col = dup_col_res.json()
        assert dup_col["summary"]["name"] == "Cloned Target"
        assert len(dup_col["content"]["folders"]) == 1
        assert len(dup_col["requests"]) == 2


def test_collection_route_inheritance_and_override():
    from server.api_client.schemas import (
        CollectionContent,
        ExecuteRequestInput,
        RouteConfig,
    )
    from server.api_client.service import ApiClientService

    svc = ApiClientService.__new__(ApiClientService)
    col_content = CollectionContent(
        route=RouteConfig(mode="tunnel", tunnel_id="tun_col"),
    )

    # Inherit (explicit or legacy None) uses collection tunnel
    inp_inherit = ExecuteRequestInput(method="GET", url="https://example.com", route_mode="inherit")
    relay, _, _ = svc._build_relay(inp_inherit, {}, col_content)
    assert relay.tunnel_id == "tun_col"
    assert relay.tunnel_target_id is None

    inp_legacy = ExecuteRequestInput(method="GET", url="https://example.com")
    relay_legacy, _, _ = svc._build_relay(inp_legacy, {}, col_content)
    assert relay_legacy.tunnel_id == "tun_col"
    assert relay_legacy.tunnel_target_id is None

    # Explicit direct overrides collection tunnel
    inp_direct = ExecuteRequestInput(method="GET", url="https://example.com", route_mode="direct")
    relay_direct, _, _ = svc._build_relay(inp_direct, {}, col_content)
    assert relay_direct.tunnel_id is None
    assert relay_direct.tunnel_target_id is None

    # Explicit request tunnel target overrides collection tunnel
    inp_target = ExecuteRequestInput(
        method="GET",
        url="https://example.com",
        route_mode="target",
        tunnel_target_id="tgt_req",
    )
    relay_target, _, _ = svc._build_relay(inp_target, {}, col_content)
    assert relay_target.tunnel_target_id == "tgt_req"
    assert relay_target.tunnel_id is None


def test_update_request_optimistic_conflict():
    import asyncio
    from types import SimpleNamespace
    from unittest.mock import patch

    from server.api_client.schemas import RequestData, UpdateRequestInput
    from server.api_client.service import ApiClientService
    from server.errors import TesterError

    svc = ApiClientService.__new__(ApiClientService)
    existing = SimpleNamespace(
        id="req_1", collection_id="col_1", updated_at=2000, owner_user_id="u1"
    )
    actor = SimpleNamespace(
        user_id="u1",
        email="a@example.com",
        full_name="A",
        role="admin",
        team_id=None,
        team_role=None,
        auth_mode="web",
    )
    inp = UpdateRequestInput(
        name="Updated",
        method="GET",
        url="https://example.com",
        data=RequestData(),
        expected_updated_at=1000,
    )
    with (
        patch.object(svc, "_conn", return_value=SimpleNamespace(close=lambda: None)),
        patch("server.api_client.service.get_request", return_value=existing),
        patch.object(svc, "_collection_access", return_value=(None, "owner", True)),
    ):
        try:
            asyncio.run(svc.update_request(actor, "req_1", inp))
            assert False, "Expected 409 conflict"
        except TesterError as exc:
            assert exc.status_code == 409
            assert exc.code == "api_client.conflict"
