import time

from litestar.testing import TestClient

from server.app import create_app
from server.database.connection import open_connection
from server.database.migrate import run_migrations
from server.paths import get_db_path
from server.security.tokens import generate_session_token, hash_token


def _seed_admin_and_member() -> tuple[str, str]:
    now = int(time.time() * 1000)
    admin_session = generate_session_token()
    member_session = generate_session_token()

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
                    ('admin_user', 'admin@example.com', 'Admin User', 'admin', 'active', ?, ?),
                    ('member_user', 'member@example.com', 'Member User', 'member', 'active', ?, ?)
                """,
                (now, now, now, now),
            )
            cursor.execute(
                """
                INSERT INTO teams (
                    id, name, description, status, created_by, created_at
                ) VALUES
                    ('admin_team', 'Admin Workspace', '', 'active', 'admin_user', ?)
                """,
                (now,),
            )
            cursor.execute(
                """
                INSERT INTO team_members (
                    team_id, user_id, role, status, created_at
                ) VALUES
                    ('admin_team', 'admin_user', 'owner', 'active', ?)
                """,
                (now,),
            )
            exp = now + 86400_000
            cursor.execute(
                """
                INSERT INTO sessions (
                    id, user_id, team_id, token_hash, stage, created_at, last_seen_at, expires_at
                ) VALUES
                    ('sess_admin', 'admin_user', 'admin_team', ?, 'full', ?, ?, ?),
                    ('sess_member', 'member_user', NULL, ?, 'full', ?, ?, ?)
                """,
                (
                    hash_token(admin_session),
                    now,
                    now,
                    exp,
                    hash_token(member_session),
                    now,
                    now,
                    exp,
                ),
            )
        return admin_session, member_session
    finally:
        conn.close()


def test_admin_mcp_endpoints() -> None:
    admin_token, member_token = _seed_admin_and_member()

    admin_headers = {
        "cookie": f"tester_session={admin_token}",
        "x-tester-client": "web",
        "origin": "http://127.0.0.1:5173",
    }
    member_headers = {
        "cookie": f"tester_session={member_token}",
        "x-tester-client": "web",
        "origin": "http://127.0.0.1:5173",
    }

    with TestClient(app=create_app()) as client:
        # Unauthenticated request fails with 401
        res = client.get("/api/admin/mcp/tools")
        assert res.status_code == 401

        # Member (non-platform-admin) fails with 403
        res = client.get("/api/admin/mcp/tools", headers=member_headers)
        assert res.status_code == 403

        # Platform Admin can list MCP tools
        res = client.get("/api/admin/mcp/tools", headers=admin_headers)
        assert res.status_code == 200
        data = res.json()
        assert data["protocolVersion"] == "2025-11-25"
        assert "2025-03-26" in data["supportedVersions"]
        tool_names = [t["name"] for t in data["tools"]]
        assert "whoami" in tool_names
        assert "list_teams" in tool_names
        assert "list_access" in tool_names

        # Run whoami tool via Admin MCP runner
        run_res = client.post(
            "/api/admin/mcp/run",
            headers=admin_headers,
            json={"tool": "whoami", "arguments": {}},
        )
        assert run_res.status_code == 200
        run_data = run_res.json()
        assert run_data["isError"] is False
        assert run_data["structuredContent"]["user"]["id"] == "admin_user"
        assert run_data["structuredContent"]["user"]["platformRole"] == "admin"
        assert run_data["structuredContent"]["tokenTeam"]["id"] == "admin_team"
        assert run_data["durationMs"] >= 0
        assert run_data["rpcResponse"]["jsonrpc"] == "2.0"

        # Run list_teams tool
        teams_res = client.post(
            "/api/admin/mcp/run",
            headers=admin_headers,
            json={"tool": "list_teams"},
        )
        assert teams_res.status_code == 200
        teams_data = teams_res.json()
        assert teams_data["isError"] is False
        assert any(
            t["name"] == "Admin Workspace"
            for t in teams_data["structuredContent"]["teams"]
        )

        # Run raw JSON-RPC ping
        ping_res = client.post(
            "/api/admin/mcp/run",
            headers=admin_headers,
            json={"message": {"jsonrpc": "2.0", "id": 42, "method": "ping"}},
        )
        assert ping_res.status_code == 200
        ping_data = ping_res.json()
        assert ping_data["isError"] is False
        assert ping_data["rpcResponse"]["id"] == 42
        assert ping_data["rpcResponse"]["result"] == {}

        # Invalid arguments handled gracefully without crash
        err_res = client.post(
            "/api/admin/mcp/run",
            headers=admin_headers,
            json={"tool": "whoami", "arguments": {"invalid": True}},
        )
        assert err_res.status_code == 200
        err_data = err_res.json()
        assert err_data["isError"] is True
        assert (
            "does not accept arguments" in err_data["rpcResponse"]["error"]["message"]
        )
