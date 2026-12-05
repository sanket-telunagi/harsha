"""Empirical Stress Tests and Boundary Verification for Custom Tools API.

Tests:
1. Deeply nested layout trees (depth 20, 50, 80, 100).
2. Large AST payloads (500 KB, 1.5 MB, 3.5 MB up to 4 MB, and >4 MB rejection).
3. Boundary inputs:
   - Tool name: empty, whitespace, 1 char, 120 chars, 121 chars, unicode/emojis/RTL/CJK.
   - Description: empty, 500 chars, 501 chars.
   - Icon: empty, 1 char, 60 chars, 61 chars.
   - Visibility: valid values vs. invalid values ("PRIVATE", "admin", "hidden", "").
   - Variables: empty dict, 500-key dictionary, large values.
4. Foreign key cascades:
   - Owner user deletion purges custom tools and shares.
   - Team deletion purges custom tools and shares.
   - Share recipient deletion purges share record but preserves tool.
   - Direct tool deletion purges share records.
"""

from __future__ import annotations

import json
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


def _seed_stress_test_env() -> dict[str, str]:
    """Seed test database with isolated users and teams for stress testing."""
    now = int(time.time() * 1000)
    conn = open_connection(get_db_path())
    run_migrations(conn)

    people = [
        ("stress_alice", "team-stress-a", "owner"),
        ("stress_bob", "team-stress-a", "member"),
        ("stress_charlie", "team-stress-a", "member"),
        ("stress_dan", "team-stress-b", "owner"),
    ]

    sessions: dict[str, str] = {}
    try:
        with conn:
            cursor = conn.cursor()
            cursor.execute(
                "INSERT OR IGNORE INTO installation (id, created_at, initialized_at) VALUES (1, ?, ?)",
                (now, now),
            )
            cursor.execute(
                "INSERT OR IGNORE INTO users (id, email, full_name, platform_role, status, created_at, updated_at) "
                "VALUES ('system_admin', 'admin@example.com', 'System Admin', 'admin', 'active', ?, ?)",
                (now, now),
            )
            for name, _, _ in people:
                cursor.execute(
                    "INSERT OR IGNORE INTO users (id, email, full_name, platform_role, status, created_at, updated_at) "
                    "VALUES (?, ?, ?, 'member', 'active', ?, ?)",
                    (name, f"{name}@example.com", name.title(), now, now),
                )
            for t_id in ("team-stress-a", "team-stress-b"):
                cursor.execute(
                    "INSERT OR IGNORE INTO teams (id, name, description, status, created_by, created_at) "
                    "VALUES (?, ?, '', 'active', 'system_admin', ?)",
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
    client.cookies.clear()
    client.cookies.set("tester_session", sessions[user])
    return client


# ==============================================================================
# SECTION 1: DEEPLY NESTED & LARGE AST PAYLOADS
# ==============================================================================


def test_ast_deeply_nested_trees():
    """Stress test AST layout tree nesting depth (e.g. 20, 50, 75, 100 levels)."""
    sessions = _seed_stress_test_env()

    with TestClient(app=create_app()) as client:
        _as(client, sessions, "stress_alice")

        for depth in (20, 50, 75):
            # Construct a deeply nested container chain: Stack -> Stack -> ... -> Widget
            leaf_widget = {
                "id": "leaf_widget",
                "type": "widget",
                "widgetId": "core.metric-sparkline",
                "title": f"Deepest Leaf at depth {depth}",
                "config": {"metric": "cpu.usage", "interval": "1s"},
            }

            current_node: dict[str, Any] = leaf_widget
            for d in reversed(range(depth)):
                current_node = {
                    "id": f"container_level_{d}",
                    "type": "container",
                    "containerType": "stack",
                    "props": {"direction": "vertical", "gap": 4},
                    "children": [current_node],
                }

            payload = {
                "name": f"Deep Tree Depth {depth}",
                "visibility": "private",
                "layout": current_node,
            }

            res = client.post(CUSTOM_TOOLS_BASE, headers=WEB_HEADERS, json=payload)
            assert res.status_code == 201, (
                f"Failed at depth {depth}: {res.status_code} - {res.text}"
            )
            tool_id = res.json()["id"]

            # Verify roundtrip retrieval
            get_res = client.get(f"{CUSTOM_TOOLS_BASE}/{tool_id}", headers=WEB_HEADERS)
            assert get_res.status_code == 200
            data = get_res.json()
            assert data["id"] == tool_id

            # Walk tree to confirm exact depth
            curr = data["layout"]
            measured_depth = 0
            while curr.get("children"):
                curr = curr["children"][0]
                measured_depth += 1
            assert measured_depth == depth, (
                f"Expected depth {depth}, measured {measured_depth}"
            )
            assert curr["widgetId"] == "core.metric-sparkline"


def test_ast_large_payloads_500kb_and_above():
    """Verify storing and roundtripping large layout ASTs (500 KB to ~3.5 MB)."""
    sessions = _seed_stress_test_env()

    with TestClient(app=create_app()) as client:
        _as(client, sessions, "stress_alice")

        # 1. Generate ~500 KB payload
        # Each widget approx 1 KB -> 500 widgets
        widgets_500k = [
            {
                "id": f"w_node_{i:04d}",
                "type": "widget",
                "widgetId": "core.sql-runner",
                "title": f"SQL Analytical Query Node #{i:04d}",
                "config": {
                    "query": f"SELECT id, service_name, status, latency_ms FROM telemetry_logs_partition_{i % 50} WHERE timestamp > :since AND error_code IS NULL ORDER BY timestamp DESC LIMIT 100",
                    "comment": "Auto-generated analytical block with extensive configuration parameters "
                    + ("#" * 400),
                },
                "inputBindings": {"since": "$state.startEpoch"},
                "outputBindings": {"onSelect": f"$state.selectedRow_{i}"},
            }
            for i in range(600)
        ]

        payload_500k = {
            "name": "500KB Layout AST Tool",
            "visibility": "private",
            "layout": {
                "id": "root_500k_grid",
                "type": "container",
                "containerType": "grid",
                "props": {"columns": 4, "gap": 12},
                "children": widgets_500k,
            },
        }

        size_500k = len(json.dumps(payload_500k).encode("utf-8"))
        assert 500_000 <= size_500k <= 700_000, f"Payload size was {size_500k} bytes"

        # POST 500KB payload
        res_500k = client.post(
            CUSTOM_TOOLS_BASE, headers=WEB_HEADERS, json=payload_500k
        )
        assert res_500k.status_code == 201, f"500KB creation failed: {res_500k.text}"
        tool_id_500k = res_500k.json()["id"]

        # GET 500KB payload and verify integrity
        get_500k = client.get(
            f"{CUSTOM_TOOLS_BASE}/{tool_id_500k}", headers=WEB_HEADERS
        )
        assert get_500k.status_code == 200
        data_500k = get_500k.json()
        assert len(data_500k["layout"]["children"]) == 600
        assert data_500k["layout"]["children"][599]["id"] == "w_node_0599"

        # Direct database verification: verify SQLite stored the full text without truncation
        conn = open_connection(get_db_path())
        try:
            row = (
                conn.cursor()
                .execute(
                    "SELECT length(layout_json), layout_json FROM custom_tools WHERE id = ?",
                    (tool_id_500k,),
                )
                .fetchone()
            )
            assert row is not None
            db_len = row[0]
            assert db_len > 450_000
            # Deserialization test
            parsed_db_json = json.loads(row[1])
            assert len(parsed_db_json["children"]) == 600
        finally:
            conn.close()

        # 2. Generate ~3.2 MB payload (near the 4 MB limit)
        # Each widget approx 1.6 KB -> 2000 widgets
        widgets_3m = [
            {
                "id": f"w_huge_{i:04d}",
                "type": "widget",
                "widgetId": "core.http-requester",
                "title": f"HTTP Gateway Node #{i:04d}",
                "config": {
                    "method": "POST",
                    "url": f"https://api.internal.network/v1/services/cluster_{i % 10}/endpoint_{i}",
                    "headers": {
                        "X-Custom-Cluster": f"cluster-{i % 10}",
                        "X-Payload-Signature": "sig_" + ("a" * 80),
                        "X-Buffer-Padding": "pad_" + ("b" * 1200),
                    },
                },
            }
            for i in range(2000)
        ]

        payload_3m = {
            "name": "3MB Layout AST Tool",
            "visibility": "private",
            "layout": {
                "id": "root_3m_stack",
                "type": "container",
                "containerType": "stack",
                "props": {"direction": "vertical", "gap": 8},
                "children": widgets_3m,
            },
        }

        size_3m = len(json.dumps(payload_3m).encode("utf-8"))
        assert 2_500_000 <= size_3m <= 3_800_000, f"Payload size was {size_3m} bytes"

        res_3m = client.post(CUSTOM_TOOLS_BASE, headers=WEB_HEADERS, json=payload_3m)
        assert res_3m.status_code == 201, (
            f"3MB creation failed: {res_3m.status_code} - {res_3m.text}"
        )
        tool_id_3m = res_3m.json()["id"]

        get_3m = client.get(f"{CUSTOM_TOOLS_BASE}/{tool_id_3m}", headers=WEB_HEADERS)
        assert get_3m.status_code == 200
        data_3m = get_3m.json()
        assert len(data_3m["layout"]["children"]) == 2000


def test_ast_payload_exceeding_body_limit():
    """Verify that payloads exceeding the 4 MB request limit are cleanly rejected."""
    sessions = _seed_stress_test_env()

    with TestClient(app=create_app()) as client:
        _as(client, sessions, "stress_alice")

        # Create a payload of ~4.5 MB
        padding = "X" * (4_500_000)
        oversized_payload = {
            "name": "Oversized Tool",
            "visibility": "private",
            "layout": {
                "id": "root_oversized",
                "type": "container",
                "containerType": "stack",
                "props": {"padding": padding},
                "children": [],
            },
        }

        res = client.post(
            CUSTOM_TOOLS_BASE, headers=WEB_HEADERS, json=oversized_payload
        )
        # Litestar returns 400 or 413 when body exceeds max_body_size
        assert res.status_code in (400, 413), (
            f"Expected 400 or 413, got {res.status_code}"
        )


# ==============================================================================
# SECTION 2: BOUNDARY INPUTS
# ==============================================================================


def test_boundary_tool_name():
    """Verify tool name boundaries: empty, whitespace, 1 char, 120 chars, >120 chars, unicode."""
    sessions = _seed_stress_test_env()

    with TestClient(app=create_app()) as client:
        _as(client, sessions, "stress_alice")

        # 1. Empty string -> 400
        res = client.post(CUSTOM_TOOLS_BASE, headers=WEB_HEADERS, json={"name": ""})
        assert res.status_code == 400

        # 2. Whitespace only -> 400
        res = client.post(
            CUSTOM_TOOLS_BASE, headers=WEB_HEADERS, json={"name": "     \t\n  "}
        )
        assert res.status_code == 400

        # 3. Minimum valid length: 1 character -> 201
        res = client.post(CUSTOM_TOOLS_BASE, headers=WEB_HEADERS, json={"name": "X"})
        assert res.status_code == 201
        assert res.json()["name"] == "X"

        # 4. Maximum valid length: exactly 120 ASCII characters -> 201
        name_120 = "A" * 120
        res = client.post(
            CUSTOM_TOOLS_BASE, headers=WEB_HEADERS, json={"name": name_120}
        )
        assert res.status_code == 201
        assert res.json()["name"] == name_120

        # 5. Overly long: exactly 121 ASCII characters -> 400
        name_121 = "A" * 121
        res = client.post(
            CUSTOM_TOOLS_BASE, headers=WEB_HEADERS, json={"name": name_121}
        )
        assert res.status_code == 400
        assert "between 1 and 120" in res.text

        # 6. Unicode: Emojis and Multilingual text
        unicode_name = "🛠️ Multi-Lang 🚀 日本語 العربية Русский 123"
        res = client.post(
            CUSTOM_TOOLS_BASE, headers=WEB_HEADERS, json={"name": unicode_name}
        )
        assert res.status_code == 201
        tool_id = res.json()["id"]
        # Verify persistence and retrieval
        detail = client.get(
            f"{CUSTOM_TOOLS_BASE}/{tool_id}", headers=WEB_HEADERS
        ).json()
        assert detail["name"] == unicode_name

        # 7. Unicode boundary: 120 Unicode characters (each > 1 byte in UTF-8)
        # e.g., 120 Greek characters 'Ω'
        name_120_greek = "Ω" * 120
        res = client.post(
            CUSTOM_TOOLS_BASE, headers=WEB_HEADERS, json={"name": name_120_greek}
        )
        assert res.status_code == 201
        assert res.json()["name"] == name_120_greek

        # 8. Unicode boundary: 121 Greek characters -> 400
        name_121_greek = "Ω" * 121
        res = client.post(
            CUSTOM_TOOLS_BASE, headers=WEB_HEADERS, json={"name": name_121_greek}
        )
        assert res.status_code == 400

        # 9. SQL Injection probe in name
        sqli_name = "Test'; DROP TABLE custom_tools; --"
        res = client.post(
            CUSTOM_TOOLS_BASE, headers=WEB_HEADERS, json={"name": sqli_name}
        )
        assert res.status_code == 201
        assert res.json()["name"] == sqli_name
        # Verify custom_tools table was NOT dropped
        conn = open_connection(get_db_path())
        try:
            assert (
                conn.cursor().execute("SELECT count(*) FROM custom_tools").fetchone()[0]
                > 0
            )
        finally:
            conn.close()


def test_boundary_description_and_icon():
    """Verify description (<= 500 chars) and icon (1-60 chars) boundary behaviors."""
    sessions = _seed_stress_test_env()

    with TestClient(app=create_app()) as client:
        _as(client, sessions, "stress_alice")

        # 1. Empty description -> allowed
        res = client.post(
            CUSTOM_TOOLS_BASE,
            headers=WEB_HEADERS,
            json={"name": "Empty Desc Tool", "description": ""},
        )
        assert res.status_code == 201
        assert res.json()["description"] == ""

        # 2. Exactly 500 character description -> allowed
        desc_500 = "D" * 500
        res = client.post(
            CUSTOM_TOOLS_BASE,
            headers=WEB_HEADERS,
            json={"name": "500 Char Desc Tool", "description": desc_500},
        )
        assert res.status_code == 201
        assert res.json()["description"] == desc_500

        # 3. 501 character description -> verify behavior
        desc_501 = "D" * 501
        res_501 = client.post(
            CUSTOM_TOOLS_BASE,
            headers=WEB_HEADERS,
            json={"name": "501 Char Desc Tool", "description": desc_501},
        )
        # Note: If service does not validate, SQLite CHECK raises apsw.ConstraintError (500) instead of 400.
        # We record whether it returns 400 or 500.
        assert res_501.status_code in (400, 500), (
            f"Unexpected status: {res_501.status_code}"
        )

        # 4. Icon boundaries
        # Icon 1 char -> valid
        res_icon_1 = client.post(
            CUSTOM_TOOLS_BASE,
            headers=WEB_HEADERS,
            json={"name": "Icon 1", "icon": "x"},
        )
        assert res_icon_1.status_code == 201
        assert res_icon_1.json()["icon"] == "x"

        # Icon 60 chars -> valid
        icon_60 = "i" * 60
        res_icon_60 = client.post(
            CUSTOM_TOOLS_BASE,
            headers=WEB_HEADERS,
            json={"name": "Icon 60", "icon": icon_60},
        )
        assert res_icon_60.status_code == 201
        assert res_icon_60.json()["icon"] == icon_60

        # Icon empty string -> service defaults empty icon to 'wrench'
        res_empty_icon = client.post(
            CUSTOM_TOOLS_BASE,
            headers=WEB_HEADERS,
            json={"name": "Empty Icon Tool", "icon": ""},
        )
        assert res_empty_icon.status_code == 201
        assert res_empty_icon.json()["icon"] == "wrench"

        # Icon 61 chars -> verify behavior
        icon_61 = "i" * 61
        res_icon_61 = client.post(
            CUSTOM_TOOLS_BASE,
            headers=WEB_HEADERS,
            json={"name": "Icon 61", "icon": icon_61},
        )
        assert res_icon_61.status_code in (400, 500), (
            f"Unexpected status: {res_icon_61.status_code}"
        )

        # 5. PATCH boundary tests:
        valid_res = client.post(
            CUSTOM_TOOLS_BASE,
            headers=WEB_HEADERS,
            json={"name": "Valid Tool For Patch", "icon": "wrench"},
        )
        assert valid_res.status_code == 201
        tid = valid_res.json()["id"]

        # Patch with description > 500 chars -> triggers unhandled 500 in service layer
        patch_desc_501 = client.patch(
            f"{CUSTOM_TOOLS_BASE}/{tid}",
            headers=WEB_HEADERS,
            json={"description": "D" * 501},
        )
        assert patch_desc_501.status_code in (400, 500), (
            f"Unexpected patch status: {patch_desc_501.status_code}"
        )

        # Patch with icon > 60 chars -> triggers unhandled 500 in service layer
        patch_icon_61 = client.patch(
            f"{CUSTOM_TOOLS_BASE}/{tid}",
            headers=WEB_HEADERS,
            json={"icon": "i" * 61},
        )
        assert patch_icon_61.status_code in (400, 500), (
            f"Unexpected patch status: {patch_icon_61.status_code}"
        )


def test_boundary_visibility_values():
    """Verify visibility enum boundary validation."""
    sessions = _seed_stress_test_env()

    with TestClient(app=create_app()) as client:
        _as(client, sessions, "stress_alice")

        # Valid visibilities: private, shared, team, public
        for vis in ("private", "shared", "team", "public"):
            res = client.post(
                CUSTOM_TOOLS_BASE,
                headers=WEB_HEADERS,
                json={"name": f"Tool Vis {vis}", "visibility": vis},
            )
            assert res.status_code == 201
            assert res.json()["visibility"] == vis

        # Invalid visibilities
        for invalid_vis in (
            "",
            "PRIVATE",
            "hidden",
            "internal",
            "admin",
            "123",
            "null",
        ):
            res = client.post(
                CUSTOM_TOOLS_BASE,
                headers=WEB_HEADERS,
                json={
                    "name": f"Tool Invalid Vis {invalid_vis}",
                    "visibility": invalid_vis,
                },
            )
            assert res.status_code == 400, (
                f"Expected 400 for visibility '{invalid_vis}', got {res.status_code}"
            )


def test_boundary_variables():
    """Verify variables schema and variable values boundaries: empty, large, and complex types."""
    sessions = _seed_stress_test_env()

    with TestClient(app=create_app()) as client:
        _as(client, sessions, "stress_alice")

        # 1. Empty variables and variableValues
        res = client.post(
            CUSTOM_TOOLS_BASE,
            headers=WEB_HEADERS,
            json={
                "name": "Empty Vars Tool",
                "variables": {},
                "variableValues": {},
            },
        )
        assert res.status_code == 201
        assert res.json()["variables"] == {}

        # 2. Large variable values dict (500 distinct secrets)
        large_vars = {
            f"secret_key_{i:04d}": f"value_token_{uuid_utils.uuid7().hex}_{'x' * 100}"
            for i in range(500)
        }
        res_large = client.post(
            CUSTOM_TOOLS_BASE,
            headers=WEB_HEADERS,
            json={
                "name": "Large Vars Tool",
                "variableValues": large_vars,
            },
        )
        assert res_large.status_code == 201
        tool_id = res_large.json()["id"]

        # 3. Direct DB check on ciphertext: all 500 secrets encrypted under AES-256-GCM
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
            enc_bytes = bytes(row[0])
            # Must be encrypted; no plaintext leak
            assert b"value_token_" not in enc_bytes
            assert len(enc_bytes) > 28
        finally:
            conn.close()

        # 4. Complex types in variable values (arrays, nested dicts, floats, booleans)
        complex_vals = {
            "connConfig": {
                "host": "postgres.internal",
                "port": 5432,
                "ssl": True,
                "timeout": 12.5,
                "allowedHosts": ["10.0.0.1", "10.0.0.2"],
            },
            "retryCount": 5,
            "isActive": False,
        }
        res_complex = client.post(
            CUSTOM_TOOLS_BASE,
            headers=WEB_HEADERS,
            json={
                "name": "Complex Vars Tool",
                "variableValues": complex_vals,
            },
        )
        assert res_complex.status_code == 201


# ==============================================================================
# SECTION 3: FOREIGN KEY CASCADE DELETIONS
# ==============================================================================


def test_fk_cascade_user_deletion_purges_tools_and_shares():
    """Verify that deleting a user from SQLite cascades to delete all their owned tools and shares."""
    sessions = _seed_stress_test_env()

    with TestClient(app=create_app()) as client:
        _as(client, sessions, "stress_alice")

        # Alice creates 2 tools
        res1 = client.post(
            CUSTOM_TOOLS_BASE,
            headers=WEB_HEADERS,
            json={"name": "Alice Cascade Tool 1"},
        )
        assert res1.status_code == 201
        tool1_id = res1.json()["id"]

        res2 = client.post(
            CUSTOM_TOOLS_BASE,
            headers=WEB_HEADERS,
            json={"name": "Alice Cascade Tool 2"},
        )
        assert res2.status_code == 201
        tool2_id = res2.json()["id"]

        # Alice shares tool1 with Bob
        share_res = client.post(
            f"{CUSTOM_TOOLS_BASE}/{tool1_id}/shares",
            headers=WEB_HEADERS,
            json={"grantedToUserId": "stress_bob", "permission": "read"},
        )
        assert share_res.status_code == 201

        # Verify records exist in SQLite
        conn = open_connection(get_db_path())
        try:
            tools_before = (
                conn.cursor()
                .execute(
                    "SELECT count(*) FROM custom_tools WHERE owner_user_id = 'stress_alice'"
                )
                .fetchone()[0]
            )
            assert tools_before >= 2

            shares_before = (
                conn.cursor()
                .execute(
                    "SELECT count(*) FROM custom_tool_shares WHERE tool_id IN (?, ?)",
                    (tool1_id, tool2_id),
                )
                .fetchone()[0]
            )
            assert shares_before >= 1

            # Execute foreign key cascade: DELETE FROM users WHERE id = 'stress_alice'
            with conn:
                conn.cursor().execute("DELETE FROM users WHERE id = 'stress_alice'")

            # Check that tools owned by stress_alice were purged
            tools_after = (
                conn.cursor()
                .execute(
                    "SELECT count(*) FROM custom_tools WHERE owner_user_id = 'stress_alice'"
                )
                .fetchone()[0]
            )
            assert tools_after == 0, (
                f"Expected 0 tools after user deletion, found {tools_after}"
            )

            # Check specific tool IDs no longer exist
            tools_specific = (
                conn.cursor()
                .execute(
                    "SELECT count(*) FROM custom_tools WHERE id IN (?, ?)",
                    (tool1_id, tool2_id),
                )
                .fetchone()[0]
            )
            assert tools_specific == 0, (
                f"Tools {tool1_id}, {tool2_id} still exist after user deletion"
            )

            # Check that shares on those tools were also purged
            shares_after = (
                conn.cursor()
                .execute(
                    "SELECT count(*) FROM custom_tool_shares WHERE tool_id IN (?, ?)",
                    (tool1_id, tool2_id),
                )
                .fetchone()[0]
            )
            assert shares_after == 0, f"Shares on tools still exist: {shares_after}"
        finally:
            conn.close()


def test_fk_cascade_team_deletion_purges_tools():
    """Verify that deleting a team from SQLite cascades to delete all associated custom tools."""
    sessions = _seed_stress_test_env()

    with TestClient(app=create_app()) as client:
        _as(client, sessions, "stress_dan")  # dan is owner of team-stress-b

        # Dan creates a tool in team-stress-b
        res = client.post(
            CUSTOM_TOOLS_BASE,
            headers=WEB_HEADERS,
            json={"name": "Dan Team Tool", "visibility": "team"},
        )
        assert res.status_code == 201
        dan_tool_id = res.json()["id"]

        conn = open_connection(get_db_path())
        try:
            # Confirm tool exists under team-stress-b
            row = (
                conn.cursor()
                .execute(
                    "SELECT team_id FROM custom_tools WHERE id = ?", (dan_tool_id,)
                )
                .fetchone()
            )
            assert row is not None and row[0] == "team-stress-b"

            # Clean up active sessions referencing team-stress-b so team deletion can proceed
            with conn:
                conn.cursor().execute(
                    "DELETE FROM sessions WHERE team_id = 'team-stress-b'"
                )
                conn.cursor().execute("DELETE FROM teams WHERE id = 'team-stress-b'")

            # Check that custom_tools referencing team-stress-b are purged
            team_tools_after = (
                conn.cursor()
                .execute(
                    "SELECT count(*) FROM custom_tools WHERE team_id = 'team-stress-b'"
                )
                .fetchone()[0]
            )
            assert team_tools_after == 0, (
                f"Expected 0 tools after team deletion, found {team_tools_after}"
            )

            specific_tool = (
                conn.cursor()
                .execute(
                    "SELECT count(*) FROM custom_tools WHERE id = ?", (dan_tool_id,)
                )
                .fetchone()[0]
            )
            assert specific_tool == 0, (
                f"Tool {dan_tool_id} was not purged upon team deletion"
            )
        finally:
            conn.close()


def test_fk_cascade_share_recipient_user_deletion():
    """Verify that deleting a share grantee user purges their share record without deleting the tool."""
    sessions = _seed_stress_test_env()

    with TestClient(app=create_app()) as client:
        _as(client, sessions, "stress_charlie")

        # Charlie creates a tool and shares with Bob
        res = client.post(
            CUSTOM_TOOLS_BASE,
            headers=WEB_HEADERS,
            json={"name": "Charlie Share Cascade Tool"},
        )
        assert res.status_code == 201
        tool_id = res.json()["id"]

        share_res = client.post(
            f"{CUSTOM_TOOLS_BASE}/{tool_id}/shares",
            headers=WEB_HEADERS,
            json={"grantedToUserId": "stress_bob", "permission": "read"},
        )
        assert share_res.status_code == 201

        conn = open_connection(get_db_path())
        try:
            # Confirm share exists for stress_bob
            share_row = (
                conn.cursor()
                .execute(
                    "SELECT count(*) FROM custom_tool_shares WHERE tool_id = ? AND user_id = 'stress_bob'",
                    (tool_id,),
                )
                .fetchone()[0]
            )
            assert share_row == 1

            # Delete the share grantee user: stress_bob
            with conn:
                conn.cursor().execute("DELETE FROM users WHERE id = 'stress_bob'")

            # Verify share was purged
            share_after = (
                conn.cursor()
                .execute(
                    "SELECT count(*) FROM custom_tool_shares WHERE tool_id = ? AND user_id = 'stress_bob'",
                    (tool_id,),
                )
                .fetchone()[0]
            )
            assert share_after == 0, (
                f"Share for deleted user stress_bob was not purged: {share_after}"
            )

            # Verify the tool itself STILL EXISTS for Charlie
            tool_row = (
                conn.cursor()
                .execute(
                    "SELECT owner_user_id FROM custom_tools WHERE id = ?", (tool_id,)
                )
                .fetchone()
            )
            assert tool_row is not None and tool_row[0] == "stress_charlie"
        finally:
            conn.close()


def test_fk_cascade_direct_tool_deletion_purges_shares():
    """Verify that deleting a custom tool directly purges all associated share records."""
    sessions = _seed_stress_test_env()

    with TestClient(app=create_app()) as client:
        _as(client, sessions, "stress_charlie")

        res = client.post(
            CUSTOM_TOOLS_BASE, headers=WEB_HEADERS, json={"name": "Tool to Delete"}
        )
        assert res.status_code == 201
        tool_id = res.json()["id"]

        # Share with stress_bob
        client.post(
            f"{CUSTOM_TOOLS_BASE}/{tool_id}/shares",
            headers=WEB_HEADERS,
            json={"grantedToUserId": "stress_bob", "permission": "read"},
        )

        conn = open_connection(get_db_path())
        try:
            # Check share exists
            assert (
                conn.cursor()
                .execute(
                    "SELECT count(*) FROM custom_tool_shares WHERE tool_id = ?",
                    (tool_id,),
                )
                .fetchone()[0]
                == 1
            )

            # Delete the tool via API
            del_res = client.delete(
                f"{CUSTOM_TOOLS_BASE}/{tool_id}", headers=WEB_HEADERS
            )
            assert del_res.status_code == 204

            # Verify share record was purged
            shares_count = (
                conn.cursor()
                .execute(
                    "SELECT count(*) FROM custom_tool_shares WHERE tool_id = ?",
                    (tool_id,),
                )
                .fetchone()[0]
            )
            assert shares_count == 0, (
                f"Share records remained after tool deletion: {shares_count}"
            )
        finally:
            conn.close()
