import time

import uuid_utils
from litestar.testing import TestClient

from server.app import create_app
from server.database.connection import open_connection
from server.paths import get_db_path
from server.security.tokens import hash_token

WEB_HEADERS = {
    "origin": "http://127.0.0.1:5173",
    "x-tester-client": "web",
}


def _confirm_signup(client: TestClient, signup_json: dict[str, object]) -> None:
    import pyotp

    code = pyotp.TOTP(str(signup_json["setupKey"]).replace(" ", "")).now()
    verify_res = client.post(
        "/api/auth/verify", json={"code": code}, headers=WEB_HEADERS
    )
    assert verify_res.status_code in (200, 201)


def _seed_team_and_owner(
    owner_email: str,
    team_name: str,
    join_policy: str = "request",
    allowed_domains: str = "",
) -> tuple[str, str, str]:
    now = int(time.time() * 1000)
    user_id = str(uuid_utils.uuid7())
    team_id = str(uuid_utils.uuid7())
    session_token = "tst_sess_" + "a" * 32
    session_h = hash_token(session_token)

    conn = open_connection(get_db_path())
    from server.database.migrate import run_migrations

    run_migrations(conn)
    try:
        with conn:
            cursor = conn.cursor()
            cursor.execute(
                """
                INSERT INTO installation (id, created_at, initialized_at)
                VALUES (1, ?, ?)
                ON CONFLICT(id) DO UPDATE SET initialized_at = excluded.initialized_at
                """,
                (now, now),
            )
            cursor.execute(
                """
                INSERT OR REPLACE INTO users (id, email, full_name, platform_role, status, created_at, updated_at)
                VALUES (?, ?, 'Owner Person', 'member', 'active', ?, ?)
                """,
                (user_id, owner_email, now, now),
            )
            cursor.execute(
                """
                INSERT OR REPLACE INTO teams (id, name, description, status, join_policy, allowed_domains, created_by, created_at)
                VALUES (?, ?, 'Core development team', 'active', ?, ?, ?, ?)
                """,
                (team_id, team_name, join_policy, allowed_domains, user_id, now),
            )
            cursor.execute(
                """
                INSERT OR REPLACE INTO team_members (team_id, user_id, role, status, created_at)
                VALUES (?, ?, 'owner', 'active', ?)
                """,
                (team_id, user_id, now),
            )
            cursor.execute(
                """
                INSERT OR REPLACE INTO sessions (id, token_hash, stage, user_id, team_id, mfa_failures, created_at, last_seen_at, expires_at)
                VALUES (?, ?, 'full', ?, ?, 0, ?, ?, ?)
                """,
                (
                    str(uuid_utils.uuid7()),
                    session_h,
                    user_id,
                    team_id,
                    now,
                    now,
                    now + 86400000,
                ),
            )
        return (user_id, team_id, session_token)
    finally:
        conn.close()


def test_self_service_sign_up_and_join_request_flow() -> None:
    _owner_id, team_id, owner_token = _seed_team_and_owner(
        "teamowner@example.com", "Alpha Team"
    )

    with TestClient(app=create_app()) as client:
        # 1. Sign up new user
        signup_payload = {
            "fullName": "Alice Newcomer",
            "email": "alice@example.com",
            "password": "Password123456!",
            "passwordConfirmation": "Password123456!",
        }
        signup_res = client.post(
            "/api/auth/sign-up", json=signup_payload, headers=WEB_HEADERS
        )
        assert signup_res.status_code == 201
        data = signup_res.json()
        assert "qrSvg" in data
        assert "setupKey" in data
        assert len(data["recoveryCodes"]) == 10
        assert "tester_session" in client.cookies

        _confirm_signup(client, data)

        # 2. As new user, query available teams
        avail_res = client.get("/api/teams/available")
        assert avail_res.status_code == 200
        avail_teams = avail_res.json()["teams"]
        assert any(t["id"] == team_id for t in avail_teams)

        # 3. Request to join Alpha Team
        join_res = client.post(
            f"/api/teams/{team_id}/join-requests",
            json={"message": "Hi, I am Alice joining the backend pod."},
            headers=WEB_HEADERS,
        )
        assert join_res.status_code == 201
        req_id = join_res.json()["request"]["id"]
        assert join_res.json()["request"]["status"] == "pending"

        # 4. Check user's own requests
        my_reqs_res = client.get("/api/teams/join-requests/mine")
        assert my_reqs_res.status_code == 200
        assert any(r["id"] == req_id for r in my_reqs_res.json()["requests"])

        # 5. Switch to owner session and inspect team join requests
        client.cookies["tester_session"] = owner_token
        owner_list_res = client.get(f"/api/teams/{team_id}/join-requests")
        assert owner_list_res.status_code == 200
        team_reqs = owner_list_res.json()["requests"]
        assert any(r["id"] == req_id for r in team_reqs)

        # 6. Team owner approves the request
        review_res = client.post(
            f"/api/teams/join-requests/{req_id}/review",
            json={"action": "approve", "role": "member"},
            headers=WEB_HEADERS,
        )
        assert review_res.status_code in (200, 201)
        assert review_res.json()["request"]["status"] == "approved"

        # Verify that Alice is now a member of Alpha Team in database
        conn = open_connection(get_db_path())
        try:
            cursor = conn.cursor()
            cursor.execute(
                "SELECT role, status FROM team_members WHERE team_id = ? AND user_id = (SELECT id FROM users WHERE email = 'alice@example.com')",
                (team_id,),
            )
            row = cursor.fetchone()
            assert row is not None
            assert row[0] == "member"
            assert row[1] == "active"
        finally:
            conn.close()


def test_team_search_and_policies() -> None:
    # 1. Seed teams with different policies
    _seed_team_and_owner("owner_open@example.com", "Open Team", join_policy="open")
    _, _req_team_id, _ = _seed_team_and_owner(
        "owner_req@example.com", "Request Team", join_policy="request"
    )
    _seed_team_and_owner(
        "owner_secret@example.com", "Secret Team", join_policy="invite_only"
    )
    _, domain_team_id, _ = _seed_team_and_owner(
        "owner_corp@acme.com",
        "Acme Team",
        join_policy="open",
        allowed_domains="acme.com",
    )

    with TestClient(app=create_app()) as client:
        # Sign up user with non-acme domain: bob@example.com
        signup_res = client.post(
            "/api/auth/sign-up",
            json={
                "fullName": "Bob Tester",
                "email": "bob@example.com",
                "password": "Password123456!",
                "passwordConfirmation": "Password123456!",
            },
            headers=WEB_HEADERS,
        )
        assert signup_res.status_code == 201
        _confirm_signup(client, signup_res.json())

        # Query available teams - invite_only must NOT appear
        res = client.get("/api/teams/available")
        assert res.status_code == 200
        teams = res.json()["teams"]
        names = [t["name"] for t in teams]
        assert "Open Team" in names
        assert "Request Team" in names
        assert "Acme Team" in names
        assert "Secret Team" not in names

        # Search query filter test
        res_search = client.get("/api/teams/available?search=Open")
        assert res_search.status_code == 200
        search_names = [t["name"] for t in res_search.json()["teams"]]
        assert "Open Team" in search_names
        assert "Request Team" not in search_names

        # Direct join on 'open' team
        open_team = next(t for t in teams if t["name"] == "Open Team")
        assert open_team["canDirectJoin"] is True
        join_res = client.post(
            f"/api/teams/{open_team['id']}/join", json={}, headers=WEB_HEADERS
        )
        assert join_res.status_code in (200, 201)
        assert join_res.json()["team"]["role"] == "member"

        # Domain restricted team check: bob@example.com cannot join Acme Team
        acme_team = next(t for t in teams if t["name"] == "Acme Team")
        assert acme_team["canDirectJoin"] is False
        blocked_join = client.post(
            f"/api/teams/{domain_team_id}/join", json={}, headers=WEB_HEADERS
        )
        assert blocked_join.status_code == 403
        assert blocked_join.json()["error"]["code"] == "teams.domain_restricted"

        blocked_req = client.post(
            f"/api/teams/{domain_team_id}/join-requests",
            json={"message": "Please let me in"},
            headers=WEB_HEADERS,
        )
        assert blocked_req.status_code == 403
        assert blocked_req.json()["error"]["code"] == "teams.domain_restricted"


def _seed_platform_admin(admin_email: str) -> tuple[str, str]:
    now = int(time.time() * 1000)
    user_id = str(uuid_utils.uuid7())
    session_token = "tst_sess_" + "b" * 32
    session_h = hash_token(session_token)

    conn = open_connection(get_db_path())
    from server.database.migrate import run_migrations

    run_migrations(conn)
    try:
        with conn:
            cursor = conn.cursor()
            cursor.execute(
                """
                INSERT INTO installation (id, created_at, initialized_at)
                VALUES (1, ?, ?)
                ON CONFLICT(id) DO UPDATE SET initialized_at = excluded.initialized_at
                """,
                (now, now),
            )
            cursor.execute(
                """
                INSERT OR REPLACE INTO users (id, email, full_name, platform_role, status, created_at, updated_at)
                VALUES (?, ?, 'Admin Person', 'admin', 'active', ?, ?)
                """,
                (user_id, admin_email, now, now),
            )
            cursor.execute(
                """
                INSERT OR REPLACE INTO sessions (id, token_hash, stage, user_id, team_id, mfa_failures, created_at, last_seen_at, expires_at)
                VALUES (?, ?, 'full', ?, NULL, 0, ?, ?, ?)
                """,
                (
                    str(uuid_utils.uuid7()),
                    session_h,
                    user_id,
                    now,
                    now,
                    now + 86400000,
                ),
            )
        return (user_id, session_token)
    finally:
        conn.close()


def _seed_installation() -> None:
    now = int(time.time() * 1000)
    conn = open_connection(get_db_path())
    from server.database.migrate import run_migrations

    run_migrations(conn)
    try:
        with conn:
            cursor = conn.cursor()
            cursor.execute(
                """
                INSERT INTO installation (id, created_at, initialized_at)
                VALUES (1, ?, ?)
                ON CONFLICT(id) DO UPDATE SET initialized_at = excluded.initialized_at
                """,
                (now, now),
            )
    finally:
        conn.close()


def test_teamless_user_auth_status_and_defaults() -> None:
    _seed_installation()
    with TestClient(app=create_app()) as client:
        signup_res = client.post(
            "/api/auth/sign-up",
            json={
                "fullName": "Solo User",
                "email": "solo@example.com",
                "password": "Password123456!",
                "passwordConfirmation": "Password123456!",
            },
            headers=WEB_HEADERS,
        )
        assert signup_res.status_code == 201
        _confirm_signup(client, signup_res.json())

        # Check status of new teamless user
        status_res = client.get("/api/auth/status")
        assert status_res.status_code == 200
        data = status_res.json()

        assert data["stage"] == "full"
        assert data["team"] is None
        # Must land on account (profile) by default
        assert data["next"] == "account"
        # Policies reported
        assert data["allowPersonalWorkbook"] is True
        assert data["allowCreateTeam"] is False
        assert data["defaultLandingPage"] == "account"

        # By default allowCreateTeam is False, so non-admin team creation should fail
        create_team_res = client.post(
            "/api/teams",
            json={"name": "Forbidden Team", "description": "Should fail"},
            headers=WEB_HEADERS,
        )
        assert create_team_res.status_code == 403
        assert create_team_res.json()["error"]["code"] == "auth.forbidden"

        # Personal workbook should succeed because allowPersonalWorkbook is True
        wb_res = client.post(
            "/api/workbook/databases",
            json={"name": "Solo Scratchpad"},
            headers=WEB_HEADERS,
        )
        assert wb_res.status_code == 201
        db_id = wb_res.json()["database"]["id"]
        assert db_id


def test_admin_settings_api_and_policy_toggles() -> None:
    _admin_id, admin_token = _seed_platform_admin("superadmin@example.com")

    with TestClient(app=create_app()) as member_client:
        signup_res = member_client.post(
            "/api/auth/sign-up",
            json={
                "fullName": "Test Member",
                "email": "member@example.com",
                "password": "Password123456!",
                "passwordConfirmation": "Password123456!",
            },
            headers=WEB_HEADERS,
        )
        assert signup_res.status_code == 201
        _confirm_signup(member_client, signup_res.json())

        # 1. Non-admin cannot access admin settings
        forbidden_get = member_client.get("/api/admin/settings")
        assert forbidden_get.status_code == 403
        assert forbidden_get.json()["error"]["code"] == "auth.forbidden"

        forbidden_put = member_client.put(
            "/api/admin/settings",
            json={"allowCreateTeam": True},
            headers=WEB_HEADERS,
        )
        assert forbidden_put.status_code == 403
        assert forbidden_put.json()["error"]["code"] == "auth.forbidden"

        # 2. Admin can view and update settings
        with TestClient(app=create_app()) as admin_client:
            admin_client.cookies["tester_session"] = admin_token
            settings_get = admin_client.get("/api/admin/settings")
            assert settings_get.status_code == 200
            assert settings_get.json()["settings"]["allowPersonalWorkbook"] is True

            # Update settings: enable self-service team creation, disable personal workbook, set landing to teams
            update_res = admin_client.put(
                "/api/admin/settings",
                json={
                    "allowPersonalWorkbook": False,
                    "allowCreateTeam": True,
                    "defaultLandingPage": "teams",
                },
                headers=WEB_HEADERS,
            )
            assert update_res.status_code == 200
            updated = update_res.json()["settings"]
            assert updated["allowPersonalWorkbook"] is False
            assert updated["allowCreateTeam"] is True
            assert updated["defaultLandingPage"] == "teams"

        # 3. Verify member now has allowCreateTeam=True and allowPersonalWorkbook=False
        status_after = member_client.get("/api/auth/status")
        assert status_after.status_code == 200
        data = status_after.json()
        assert data["allowCreateTeam"] is True
        assert data["allowPersonalWorkbook"] is False
        assert data["defaultLandingPage"] == "teams"
        assert data["next"] == "teams"

        # Member can now create a team
        team_created = member_client.post(
            "/api/teams",
            json={"name": "Member New Team", "description": "Allowed now"},
            headers=WEB_HEADERS,
        )
        assert team_created.status_code == 201
        assert team_created.json()["team"]["name"] == "Member New Team"

        # Member attempting to create personal workbook is blocked with 403
        wb_blocked = member_client.post(
            "/api/workbook/databases",
            json={"name": "Blocked Sandbox"},
            headers=WEB_HEADERS,
        )
        assert wb_blocked.status_code == 403
        assert wb_blocked.json()["error"]["code"] == "auth.forbidden"
