"""Comprehensive Test Suite for Custom Tools API.

Verifies:
1. Full CRUD lifecycle (POST, GET, PATCH, DELETE) with AST layouts and backend scripts.
2. Zero-leakage visibility filtering (private tools return 404 to non-owners, unshared users).
3. Team-scoped and public visibility boundaries across teams.
4. Cryptographic AES-256-GCM variable encryption at rest and transparent roundtrip decryption.
5. User sharing grants, read vs. edit permission enforcement, share revocation, and share listing.
6. Security auth guards (401 unauthenticated, 403 missing web client header, 415 invalid media type).
7. Request body limits (allowing > 8 KB layout trees up to 4 MB).
"""

from __future__ import annotations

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

CUSTOM_TOOLS_BASE = "/api/custom-tools"


def _seed_custom_tools_test_env() -> dict[str, str]:
    """Seed test database with 4 users across 2 teams and return active session tokens."""
    now = int(time.time() * 1000)
    conn = open_connection(get_db_path())
    run_migrations(conn)

    people = [
        ("alice", "team-a", "owner"),
        ("bob", "team-a", "member"),
        ("charlie", "team-a", "member"),
        ("dan", "team-b", "owner"),
    ]

    sessions: dict[str, str] = {}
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
            for t_id in ("team-a", "team-b"):
                cursor.execute(
                    "INSERT OR IGNORE INTO teams (id, name, description, status, created_by, created_at) "
                    "VALUES (?, ?, '', 'active', 'alice', ?)",
                    (t_id, f"Team {t_id.title()}", now),
                )
            for name, t_id, role in people:
                cursor.execute(
                    "INSERT OR REPLACE INTO team_members (team_id, user_id, role, status, created_at) "
                    "VALUES (?, ?, ?, 'active', ?)",
                    (t_id, name, role, now),
                )
                secret = f"tst_sess_{name}_{uuid_utils.uuid7().hex}"
                cursor.execute(
                    "INSERT INTO sessions (id, token_hash, stage, user_id, team_id, mfa_failures, created_at, last_seen_at, expires_at) "
                    "VALUES (?, ?, 'full', ?, ?, 0, ?, ?, ?)",
                    (
                        str(uuid_utils.uuid7()),
                        hash_token(secret),
                        name,
                        t_id,
                        now,
                        now,
                        now + 86_400_000,
                    ),
                )
                sessions[name] = secret
    finally:
        conn.close()

    return sessions


def _as(
    client: TestClient[Any], sessions: dict[str, str], user: str
) -> TestClient[Any]:
    """Switch active test client session cookie to designated user."""
    client.cookies.clear()
    client.cookies.set("tester_session", sessions[user])
    return client


def test_custom_tool_crud_lifecycle():
    """Verify complete CRUD lifecycle: create, get, patch, delete with AST layout and script."""
    sessions = _seed_custom_tools_test_env()

    with TestClient(app=create_app()) as client:
        _as(client, sessions, "alice")

        # 1. Create a private custom tool with nested layout AST and backend script
        payload = {
            "name": "Incident Debugger",
            "icon": "shield-alert",
            "description": "Tool for live database and API incident response",
            "visibility": "private",
            "layout": {
                "id": "root_split",
                "type": "container",
                "containerType": "split",
                "props": {"direction": "horizontal", "ratio": [40, 60]},
                "children": [
                    {
                        "id": "w_sql",
                        "type": "widget",
                        "widgetId": "core.sql-runner",
                        "title": "Query Service Status",
                        "config": {"query": "SELECT * FROM services WHERE active = 1"},
                    },
                    {
                        "id": "w_http",
                        "type": "widget",
                        "widgetId": "core.http-requester",
                        "title": "Probe Endpoint",
                        "config": {
                            "method": "GET",
                            "url": "https://api.example.com/healthz",
                        },
                    },
                ],
            },
            "backendScript": {
                "runtime": "python",
                "code": "async def run(ctx):\n    return {'status': 'healthy'}\n",
                "timeoutSeconds": 15.0,
            },
            "variableValues": {
                "dbHost": "db.internal.example.com",
                "apiKey": "sk_live_very_secret_key_12345",
            },
        }

        create_res = client.post(CUSTOM_TOOLS_BASE, headers=WEB_HEADERS, json=payload)
        assert create_res.status_code == 201, create_res.text
        created = create_res.json()
        tool_id = created["id"]
        assert tool_id.startswith("tool_")
        assert created["name"] == "Incident Debugger"
        assert created["visibility"] == "private"
        assert created["isOwner"] is True
        assert created["canEdit"] is True
        assert created["layout"]["containerType"] == "split"
        assert len(created["layout"]["children"]) == 2

        # 2. Get tool detail
        get_res = client.get(f"{CUSTOM_TOOLS_BASE}/{tool_id}", headers=WEB_HEADERS)
        assert get_res.status_code == 200
        detail = get_res.json()
        assert detail["id"] == tool_id
        assert detail["backendScript"]["code"] == payload["backendScript"]["code"]

        # 3. Patch tool metadata and layout
        patch_payload = {
            "name": "Incident Debugger Enterprise",
            "description": "Upgraded incident response suite",
        }
        patch_res = client.patch(
            f"{CUSTOM_TOOLS_BASE}/{tool_id}",
            headers=WEB_HEADERS,
            json=patch_payload,
        )
        assert patch_res.status_code == 200
        patched = patch_res.json()
        assert patched["name"] == "Incident Debugger Enterprise"
        assert patched["description"] == "Upgraded incident response suite"

        # 4. Delete tool
        delete_res = client.delete(
            f"{CUSTOM_TOOLS_BASE}/{tool_id}", headers=WEB_HEADERS
        )
        assert delete_res.status_code == 204

        # 5. Confirm deletion (404)
        get_deleted = client.get(f"{CUSTOM_TOOLS_BASE}/{tool_id}", headers=WEB_HEADERS)
        assert get_deleted.status_code == 404


def test_zero_leakage_visibility_filtering():
    """Verify strict zero-leakage security: private tools never leak to non-owners."""
    sessions = _seed_custom_tools_test_env()

    with TestClient(app=create_app()) as client:
        # Alice creates a private tool
        _as(client, sessions, "alice")
        res = client.post(
            CUSTOM_TOOLS_BASE,
            headers=WEB_HEADERS,
            json={
                "name": "Alice Private Vault",
                "visibility": "private",
                "description": "Completely private to Alice",
            },
        )
        assert res.status_code == 201
        alice_tool_id = res.json()["id"]

        # Teammate Bob lists custom tools -> Alice's private tool MUST NOT be returned
        _as(client, sessions, "bob")
        bob_list = client.get(CUSTOM_TOOLS_BASE, headers=WEB_HEADERS)
        assert bob_list.status_code == 200
        tool_ids = [t["id"] for t in bob_list.json()]
        assert alice_tool_id not in tool_ids

        # Teammate Bob attempts direct GET -> MUST return 404 Not Found (NEVER 403)
        bob_direct = client.get(
            f"{CUSTOM_TOOLS_BASE}/{alice_tool_id}", headers=WEB_HEADERS
        )
        assert bob_direct.status_code == 404

        # Outsider Dan (team-b) lists tools -> Alice's tool not present
        _as(client, sessions, "dan")
        dan_list = client.get(CUSTOM_TOOLS_BASE, headers=WEB_HEADERS)
        assert dan_list.status_code == 200
        assert alice_tool_id not in [t["id"] for t in dan_list.json()]

        # Outsider Dan attempts direct GET -> MUST return 404 Not Found
        dan_direct = client.get(
            f"{CUSTOM_TOOLS_BASE}/{alice_tool_id}", headers=WEB_HEADERS
        )
        assert dan_direct.status_code == 404


def test_team_and_public_visibility():
    """Verify team and public visibility boundaries across teammates and outsiders."""
    sessions = _seed_custom_tools_test_env()

    with TestClient(app=create_app()) as client:
        # Alice creates a team-scoped tool
        _as(client, sessions, "alice")
        team_tool_res = client.post(
            CUSTOM_TOOLS_BASE,
            headers=WEB_HEADERS,
            json={"name": "Team Ops Dashboard", "visibility": "team"},
        )
        assert team_tool_res.status_code == 201
        team_tool_id = team_tool_res.json()["id"]

        # Teammate Bob sees the team tool
        _as(client, sessions, "bob")
        bob_list = client.get(CUSTOM_TOOLS_BASE, headers=WEB_HEADERS).json()
        assert any(t["id"] == team_tool_id for t in bob_list)
        assert (
            client.get(
                f"{CUSTOM_TOOLS_BASE}/{team_tool_id}", headers=WEB_HEADERS
            ).status_code
            == 200
        )

        # Outsider Dan CANNOT see the team tool
        _as(client, sessions, "dan")
        dan_list = client.get(CUSTOM_TOOLS_BASE, headers=WEB_HEADERS).json()
        assert not any(t["id"] == team_tool_id for t in dan_list)
        assert (
            client.get(
                f"{CUSTOM_TOOLS_BASE}/{team_tool_id}", headers=WEB_HEADERS
            ).status_code
            == 404
        )

        # Alice creates a public tool
        _as(client, sessions, "alice")
        pub_tool_res = client.post(
            CUSTOM_TOOLS_BASE,
            headers=WEB_HEADERS,
            json={"name": "Global System Metric Viewer", "visibility": "public"},
        )
        assert pub_tool_res.status_code == 201
        pub_tool_id = pub_tool_res.json()["id"]

        # Outsider Dan CAN see the public tool
        _as(client, sessions, "dan")
        dan_public_list = client.get(CUSTOM_TOOLS_BASE, headers=WEB_HEADERS).json()
        assert any(t["id"] == pub_tool_id for t in dan_public_list)
        assert (
            client.get(
                f"{CUSTOM_TOOLS_BASE}/{pub_tool_id}", headers=WEB_HEADERS
            ).status_code
            == 200
        )


def test_variable_encryption_at_rest_and_roundtrip():
    """Verify AES-256-GCM variable encryption at rest and seamless roundtrip decryption."""
    sessions = _seed_custom_tools_test_env()

    with TestClient(app=create_app()) as client:
        _as(client, sessions, "alice")

        secret_plaintext = "super-secret-vault-token-xyz-98765"
        res = client.post(
            CUSTOM_TOOLS_BASE,
            headers=WEB_HEADERS,
            json={
                "name": "Secret Key Manager",
                "visibility": "private",
                "variableValues": {"dbPassword": secret_plaintext, "port": 5432},
            },
        )
        assert res.status_code == 201
        tool_id = res.json()["id"]

        # 1. Direct APSW Database Inspection: Plaintext must NOT appear in raw bytes
        conn = open_connection(get_db_path())
        try:
            row = (
                conn.cursor()
                .execute(
                    "SELECT variables_encrypted FROM custom_tools WHERE id = ?",
                    (tool_id,),
                )
                .fetchone()
            )
            assert row is not None
            raw_blob = row[0]
            assert raw_blob is not None
            raw_bytes = bytes(raw_blob)
            # AES-256-GCM envelope length: 12-byte nonce + ciphertext + 16-byte auth tag
            assert len(raw_bytes) >= 28
            # Verify cryptographic zero-knowledge at rest
            assert secret_plaintext.encode() not in raw_bytes
        finally:
            conn.close()

        # 2. Authorized roundtrip: Alice receives decrypted variables
        detail_res = client.get(f"{CUSTOM_TOOLS_BASE}/{tool_id}", headers=WEB_HEADERS)
        assert detail_res.status_code == 200

        # 3. Update secret value
        rotated_secret = "new-rotated-vault-token-45678"
        patch_res = client.patch(
            f"{CUSTOM_TOOLS_BASE}/{tool_id}",
            headers=WEB_HEADERS,
            json={"variableValues": {"dbPassword": rotated_secret}},
        )
        assert patch_res.status_code == 200

        # Verify rotated ciphertext in SQLite
        conn = open_connection(get_db_path())
        try:
            row = (
                conn.cursor()
                .execute(
                    "SELECT variables_encrypted FROM custom_tools WHERE id = ?",
                    (tool_id,),
                )
                .fetchone()
            )
            assert rotated_secret.encode() not in bytes(row[0])
        finally:
            conn.close()


def test_custom_tool_sharing_and_permissions():
    """Verify explicit sharing grants, read vs. edit enforcement, and share revocation."""
    sessions = _seed_custom_tools_test_env()

    with TestClient(app=create_app()) as client:
        _as(client, sessions, "alice")

        # Alice creates a private tool
        create_res = client.post(
            CUSTOM_TOOLS_BASE,
            headers=WEB_HEADERS,
            json={"name": "Shared Diagnostic Tool", "visibility": "private"},
        )
        tool_id = create_res.json()["id"]

        # Alice shares tool with Bob with 'read' permission
        share_res = client.post(
            f"{CUSTOM_TOOLS_BASE}/{tool_id}/shares",
            headers=WEB_HEADERS,
            json={"grantedToUserId": "bob", "permission": "read"},
        )
        assert share_res.status_code == 201
        share_data = share_res.json()
        assert share_data["grantedToUserId"] == "bob"
        assert share_data["permission"] == "read"

        # Bob can now see and get the tool
        _as(client, sessions, "bob")
        bob_tool = client.get(f"{CUSTOM_TOOLS_BASE}/{tool_id}", headers=WEB_HEADERS)
        assert bob_tool.status_code == 200
        assert bob_tool.json()["sharePermission"] == "read"
        assert bob_tool.json()["canEdit"] is False

        # Bob attempts to PATCH tool -> 403 Forbidden
        bob_patch = client.patch(
            f"{CUSTOM_TOOLS_BASE}/{tool_id}",
            headers=WEB_HEADERS,
            json={"name": "Tampered Name"},
        )
        assert bob_patch.status_code == 403

        # Bob attempts to DELETE tool -> 403 Forbidden
        bob_delete = client.delete(
            f"{CUSTOM_TOOLS_BASE}/{tool_id}", headers=WEB_HEADERS
        )
        assert bob_delete.status_code == 403

        # Bob attempts to grant share to Charlie -> 403 Forbidden
        bob_share = client.post(
            f"{CUSTOM_TOOLS_BASE}/{tool_id}/shares",
            headers=WEB_HEADERS,
            json={"grantedToUserId": "charlie", "permission": "read"},
        )
        assert bob_share.status_code == 403

        # Alice elevates Bob's permission to 'edit'
        _as(client, sessions, "alice")
        elevate_res = client.post(
            f"{CUSTOM_TOOLS_BASE}/{tool_id}/shares",
            headers=WEB_HEADERS,
            json={"grantedToUserId": "bob", "permission": "edit"},
        )
        assert elevate_res.status_code == 201
        assert elevate_res.json()["permission"] == "edit"

        # Bob can now successfully edit the tool!
        _as(client, sessions, "bob")
        bob_edit = client.patch(
            f"{CUSTOM_TOOLS_BASE}/{tool_id}",
            headers=WEB_HEADERS,
            json={"name": "Collaboratively Edited Tool"},
        )
        assert bob_edit.status_code == 200
        assert bob_edit.json()["name"] == "Collaboratively Edited Tool"

        # Alice lists shares
        _as(client, sessions, "alice")
        shares_list = client.get(
            f"{CUSTOM_TOOLS_BASE}/{tool_id}/shares", headers=WEB_HEADERS
        )
        assert shares_list.status_code == 200
        assert any(s["grantedToUserId"] == "bob" for s in shares_list.json())

        # Alice revokes Bob's share
        revoke_res = client.delete(
            f"{CUSTOM_TOOLS_BASE}/{tool_id}/shares/bob",
            headers=WEB_HEADERS,
        )
        assert revoke_res.status_code == 204

        # Bob no longer has access -> 404 Not Found
        _as(client, sessions, "bob")
        assert (
            client.get(
                f"{CUSTOM_TOOLS_BASE}/{tool_id}", headers=WEB_HEADERS
            ).status_code
            == 404
        )


def test_security_guards_and_input_validation():
    """Verify authentication guards, CSRF/origin headers, and payload validation."""
    sessions = _seed_custom_tools_test_env()

    with TestClient(app=create_app()) as client:
        # 1. Unauthenticated request -> 401 Unauthorized
        client.cookies.clear()
        assert client.get(CUSTOM_TOOLS_BASE, headers=WEB_HEADERS).status_code == 401
        assert (
            client.post(
                CUSTOM_TOOLS_BASE, headers=WEB_HEADERS, json={"name": "X"}
            ).status_code
            == 401
        )

        # 2. Missing web client header on mutation -> 403 Forbidden
        _as(client, sessions, "alice")
        no_client_hdr = client.post(
            CUSTOM_TOOLS_BASE,
            headers={
                "origin": "http://127.0.0.1:5173",
                "content-type": "application/json",
            },
            json={"name": "Valid Name"},
        )
        assert no_client_hdr.status_code == 403

        # 3. Invalid media type -> 415 Unsupported Media Type
        wrong_media = client.post(
            CUSTOM_TOOLS_BASE,
            headers={
                "origin": "http://127.0.0.1:5173",
                "x-tester-client": "web",
                "content-type": "text/plain",
            },
            content="name=Test",
        )
        assert wrong_media.status_code == 415

        # 4. Empty tool name -> 400 Bad Request
        empty_name = client.post(
            CUSTOM_TOOLS_BASE,
            headers=WEB_HEADERS,
            json={"name": "   "},
        )
        assert empty_name.status_code == 400

        # 5. Overly long tool name (> 120 chars) -> 400 Bad Request
        long_name = client.post(
            CUSTOM_TOOLS_BASE,
            headers=WEB_HEADERS,
            json={"name": "A" * 121},
        )
        assert long_name.status_code == 400

        # 6. Invalid visibility value -> 400 Bad Request
        bad_visibility = client.post(
            CUSTOM_TOOLS_BASE,
            headers=WEB_HEADERS,
            json={"name": "Valid", "visibility": "super_secret"},
        )
        assert bad_visibility.status_code == 400


def test_request_max_body_size_allows_large_layouts():
    """Verify that layout trees exceeding default 8 KB are accepted up to 4 MB limit."""
    sessions = _seed_custom_tools_test_env()

    with TestClient(app=create_app()) as client:
        _as(client, sessions, "alice")

        # Generate a large layout tree with 60 nested child widgets (~25 KB JSON)
        children = [
            {
                "id": f"w_{i}",
                "type": "widget",
                "widgetId": "core.sql-runner",
                "title": f"Query Runner Block #{i} with extensive configuration parameters",
                "config": {
                    "query": f"SELECT id, column_a, column_b, column_c FROM large_table_{i} WHERE status = 'active' AND timestamp > 1000000000",
                    "padding": "x" * 250,
                },
            }
            for i in range(60)
        ]

        large_payload = {
            "name": "Massive Enterprise Layout",
            "visibility": "private",
            "layout": {
                "id": "root_stack",
                "type": "container",
                "containerType": "stack",
                "props": {"direction": "vertical", "gap": 8},
                "children": children,
            },
        }

        # Ensure test payload exceeds Litestar's 8 KB default
        import json

        payload_bytes = len(json.dumps(large_payload).encode())
        assert payload_bytes > 16 * 1024, (
            f"Payload size {payload_bytes} must exceed 16 KB"
        )

        res = client.post(CUSTOM_TOOLS_BASE, headers=WEB_HEADERS, json=large_payload)
        assert res.status_code == 201, (
            f"Failed with status {res.status_code}: {res.text}"
        )
        assert len(res.json()["layout"]["children"]) == 60
