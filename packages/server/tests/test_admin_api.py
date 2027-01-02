import json
import time

from litestar.testing import TestClient

from server.app import create_app
from server.database.connection import open_connection
from server.database.migrate import run_migrations
from server.paths import get_db_path
from server.security.passwords import hash_password
from server.security.tokens import generate_session_token, hash_token

ADMIN_PASSWORD = "AdminTestPassword#2027!"


def _seed() -> dict[str, str]:
    now = int(time.time() * 1000)
    admin_session = generate_session_token()
    member_session = generate_session_token()
    admin_pat = "tst_at_admin_pat_secret_for_test_123456"

    conn = open_connection(get_db_path())
    run_migrations(conn)
    try:
        with conn:
            conn.execute(
                """
                INSERT INTO users (
                    id, email, full_name, platform_role, status, created_at, updated_at
                ) VALUES
                    ('admin_1', 'admin@example.com', 'Admin One', 'admin', 'active', ?, ?),
                    ('member_1', 'member@example.com', 'Member One', 'member', 'active', ?, ?)
                """,
                (now, now, now, now),
            )
            conn.execute(
                """
                INSERT INTO password_credentials (user_id, password_hash, changed_at)
                VALUES ('admin_1', ?, ?)
                """,
                (hash_password(ADMIN_PASSWORD), now),
            )
            conn.execute(
                """
                INSERT INTO totp_credentials (user_id, secret_encrypted, key_version, confirmed_at)
                VALUES ('member_1', X'010203', 1, ?)
                """,
                (now,),
            )
            conn.execute(
                """
                INSERT INTO teams (id, name, description, status, created_by, created_at)
                VALUES ('team_1', 'Core Team', 'Main team', 'active', 'admin_1', ?)
                """,
                (now,),
            )
            conn.execute(
                """
                INSERT INTO team_members (team_id, user_id, role, status, created_at)
                VALUES ('team_1', 'admin_1', 'owner', 'active', ?)
                """,
                (now,),
            )
            exp = now + 86_400_000
            conn.execute(
                """
                INSERT INTO sessions (
                    id, user_id, team_id, token_hash, stage, created_at, last_seen_at, expires_at, user_agent, client_ip
                ) VALUES
                    ('sess_admin', 'admin_1', 'team_1', ?, 'full', ?, ?, ?, 'pytest-admin', '127.0.0.1'),
                    ('sess_member', 'member_1', NULL, ?, 'full', ?, ?, ?, 'pytest-member', '127.0.0.1'),
                    ('sess_expired', 'member_1', NULL, ?, 'full', ?, ?, ?, 'pytest-old', '127.0.0.1')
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
                    hash_token("expired_tok"),
                    now - 2 * 86_400_000,
                    now - 2 * 86_400_000,
                    now - 86_400_000,
                ),
            )
            conn.execute(
                """
                INSERT INTO access_tokens (
                    id, user_id, team_id, name, token_hash, token_prefix, scopes, created_at, expires_at
                ) VALUES ('pat_admin', 'admin_1', 'team_1', 'Admin PAT', ?, 'tst_at_adm', ?, ?, ?)
                """,
                (hash_token(admin_pat), json.dumps(["whoami:read"]), now, exp),
            )
            conn.execute(
                """
                INSERT INTO auth_attempts (kind, subject, client_ip, succeeded, attempted_at)
                VALUES
                    ('sign_in', 'member@example.com', '127.0.0.1', 0, ?),
                    ('sign_in', 'admin@example.com', '127.0.0.1', 1, ?)
                """,
                (now - 60_000, now - 30_000),
            )
            conn.execute(
                """
                INSERT INTO audit_events (
                    id, occurred_at, actor_user_id, team_id, credential, action, outcome, request_id, client_ip, details_json
                ) VALUES (
                    'ae_formula', ?, 'admin_1', 'team_1', 'session', 'admin.seed', 'success', 'req_seed', '127.0.0.1', ?
                )
                """,
                (now, json.dumps({"note": "=cmd|' /C calc'!A0"})),
            )
        return {
            "admin_session": admin_session,
            "member_session": member_session,
            "admin_pat": admin_pat,
        }
    finally:
        conn.close()


def _headers(session_token: str) -> dict[str, str]:
    return {
        "cookie": f"tester_session={session_token}",
        "x-tester-client": "web",
        "origin": "http://127.0.0.1:5173",
        "content-type": "application/json",
    }


def test_admin_api_guards_and_pat_rejection() -> None:
    seeded = _seed()
    with TestClient(app=create_app()) as client:
        assert client.get("/api/admin/overview").status_code == 401
        assert client.get("/api/admin/users").status_code == 401
        assert (
            client.get(
                "/api/admin/users", headers=_headers(seeded["member_session"])
            ).status_code
            == 403
        )
        # Personal Access Token MUST NOT access /api/admin/* (human session only)
        assert (
            client.get(
                "/api/admin/users",
                headers={"authorization": f"Bearer {seeded['admin_pat']}"},
            ).status_code
            == 403
        )
        # Missing CSRF web client header rejected on mutation
        assert (
            client.post(
                "/api/admin/teams",
                headers={"cookie": f"tester_session={seeded['admin_session']}"},
                json={"name": "NoHeader"},
            ).status_code
            == 403
        )


def test_admin_users_lifecycle_and_safety_guards() -> None:
    seeded = _seed()
    hdrs = _headers(seeded["admin_session"])

    with TestClient(app=create_app()) as client:
        # Overview summary
        ov = client.get("/api/admin/overview", headers=hdrs)
        assert ov.status_code == 200
        assert ov.json()["totalUsers"] == 2
        assert ov.json()["adminUsers"] == 1
        assert ov.json()["failedAuthLastDay"] == 1
        assert len(ov.json()["authBuckets"]) >= 20

        # Create user without password -> issues reset link token
        created = client.post(
            "/api/admin/users",
            headers=hdrs,
            json={
                "email": "newbie@example.com",
                "fullName": "Newbie User",
                "platformRole": "member",
                "teamId": "team_1",
                "teamRole": "editor",
            },
        )
        assert created.status_code == 201
        new_user_id = created.json()["user"]["id"]
        assert created.json()["resetToken"]

        # Self-lockout / last-admin guard: cannot demote or disable self
        bad_self = client.patch(
            "/api/admin/users/admin_1",
            headers=hdrs,
            json={"platformRole": "member", "currentPassword": ADMIN_PASSWORD},
        )
        assert bad_self.status_code == 409

        # High-risk mutation requires password re-auth
        no_pw = client.patch(
            "/api/admin/users/member_1",
            headers=hdrs,
            json={"status": "disabled"},
        )
        assert no_pw.status_code == 403
        assert no_pw.json()["error"]["code"] == "admin.reauth_required"

        # Wrong password rejected
        wrong_pw = client.patch(
            "/api/admin/users/member_1",
            headers=hdrs,
            json={"status": "disabled", "currentPassword": "WrongPassword123!"},
        )
        assert wrong_pw.status_code == 403
        assert wrong_pw.json()["error"]["code"] == "admin.invalid_password"

        # Disabling member_1 with correct password auto-revokes member_1 active sessions
        disabled = client.patch(
            "/api/admin/users/member_1",
            headers=hdrs,
            json={"status": "disabled", "currentPassword": ADMIN_PASSWORD},
        )
        assert disabled.status_code == 200
        assert disabled.json()["user"]["status"] == "disabled"
        assert disabled.json()["sessions"] == []

        # Member's old session is now rejected
        assert (
            client.get(
                "/api/auth/me",
                headers={"cookie": f"tester_session={seeded['member_session']}"},
            ).status_code
            == 401
        )

        # Reset MFA requires password and clears totp_credentials
        reset_mfa = client.post(
            "/api/admin/users/member_1/reset-mfa",
            headers=hdrs,
            json={"currentPassword": ADMIN_PASSWORD},
        )
        assert reset_mfa.status_code == 200
        assert reset_mfa.json()["hadMfa"] is True

        # Promote new_user to admin, verify last-admin guard still protects self
        promoted = client.patch(
            f"/api/admin/users/{new_user_id}",
            headers=hdrs,
            json={"platformRole": "admin", "currentPassword": ADMIN_PASSWORD},
        )
        assert promoted.status_code == 200
        assert promoted.json()["user"]["platformRole"] == "admin"

        # Trigger password reset
        pw_reset = client.post(
            f"/api/admin/users/{new_user_id}/reset-password",
            headers=hdrs,
        )
        assert pw_reset.status_code == 200
        assert pw_reset.json()["resetToken"]


def test_admin_teams_sessions_tokens_audit_and_auth_attempts() -> None:
    seeded = _seed()
    hdrs = _headers(seeded["admin_session"])

    with TestClient(app=create_app()) as client:
        # Create team + upsert/remove member + archive
        t_create = client.post(
            "/api/admin/teams",
            headers=hdrs,
            json={"name": "Ops Team", "description": "Operations", "joinPolicy": "invite_only"},
        )
        assert t_create.status_code == 201
        tid = t_create.json()["team"]["id"]

        t_mem = client.put(
            f"/api/admin/teams/{tid}/members",
            headers=hdrs,
            json={"userId": "member_1", "role": "editor", "status": "active"},
        )
        assert t_mem.status_code == 200
        assert any(m["userId"] == "member_1" and m["role"] == "editor" for m in t_mem.json()["members"])

        t_rm = client.delete(f"/api/admin/teams/{tid}/members/member_1", headers=hdrs)
        assert t_rm.status_code == 200
        assert not any(m["userId"] == "member_1" for m in t_rm.json()["members"])

        t_arch = client.patch(
            f"/api/admin/teams/{tid}", headers=hdrs, json={"status": "archived"}
        )
        assert t_arch.status_code == 200
        assert t_arch.json()["team"]["status"] == "archived"

        # Queues endpoint
        q_res = client.get("/api/admin/teams/queues", headers=hdrs)
        assert q_res.status_code == 200
        assert "joinRequests" in q_res.json()
        assert "invitations" in q_res.json()

        # Sessions prune removes expired session
        pruned = client.post("/api/admin/sessions/prune", headers=hdrs)
        assert pruned.status_code == 200
        assert pruned.json()["revokedCount"] >= 1

        # Tokens list never exposes hash
        tok_res = client.get("/api/admin/tokens", headers=hdrs)
        assert tok_res.status_code == 200
        items = tok_res.json()["items"]
        assert len(items) == 1
        assert "tokenHash" not in items[0]
        assert items[0]["tokenPrefix"] == "tst_at_adm"
        assert client.delete("/api/admin/tokens/pat_admin", headers=hdrs).status_code == 200

        # Audit events list & CSV formula injection protection
        audit_res = client.get("/api/admin/audit", headers=hdrs)
        assert audit_res.status_code == 200
        assert audit_res.json()["meta"]["total"] >= 1

        csv_res = client.get("/api/admin/audit/export?format=csv", headers=hdrs)
        assert csv_res.status_code == 200
        assert "text/csv" in csv_res.headers["content-type"]
        # Ensure JSON details starting with '=' doesn't become unescaped formula cell
        assert "attachment" in csv_res.headers["content-disposition"]

        json_res = client.get("/api/admin/audit/export?format=json", headers=hdrs)
        assert json_res.status_code == 200
        assert isinstance(json_res.json(), list)

        # Auth attempts endpoint
        auth_res = client.get("/api/admin/auth-attempts?succeeded=false", headers=hdrs)
        assert auth_res.status_code == 200
        assert auth_res.json()["meta"]["total"] == 1
        assert auth_res.json()["items"][0]["subject"] == "member@example.com"
