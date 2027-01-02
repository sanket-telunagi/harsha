import secrets
import time

from litestar.testing import TestClient

from server.admin.log_store import get_logs_db_path, sanitize_query_string
from server.admin.mail_settings import resolve_mail_settings
from server.app import create_app
from server.backup.rekey import rekey_database, verify_data_key
from server.config import Settings
from server.database.connection import open_connection
from server.database.migrate import run_migrations
from server.paths import get_db_path
from server.security.keys import get_or_create_data_key
from server.security.passwords import hash_password
from server.security.tokens import generate_session_token, hash_token

ADMIN_PW = "Phase2AdminPassword#2027!"


def _seed() -> str:
    now = int(time.time() * 1000)
    token = generate_session_token()
    conn = open_connection(get_db_path())
    run_migrations(conn)
    try:
        with conn:
            conn.execute(
                """
                INSERT INTO users (id, email, full_name, platform_role, status, created_at, updated_at)
                VALUES ('adm_p2', 'admin2@example.com', 'Admin Two', 'admin', 'active', ?, ?)
                """,
                (now, now),
            )
            conn.execute(
                "INSERT INTO password_credentials (user_id, password_hash, changed_at) VALUES ('adm_p2', ?, ?)",
                (hash_password(ADMIN_PW), now),
            )
            conn.execute(
                """
                INSERT INTO sessions (id, user_id, token_hash, stage, created_at, last_seen_at, expires_at)
                VALUES ('s_p2', 'adm_p2', ?, 'full', ?, ?, ?)
                """,
                (hash_token(token), now, now, now + 86_400_000),
            )
        return token
    finally:
        conn.close()


def _hdrs(token: str) -> dict[str, str]:
    return {
        "cookie": f"tester_session={token}",
        "x-tester-client": "web",
        "origin": "http://127.0.0.1:5173",
        "content-type": "application/json",
    }


def test_smtp_option_b_vault_rekey_and_redaction() -> None:
    token = _seed()
    hdrs = _hdrs(token)

    with TestClient(app=create_app()) as client:
        # Initially unconfigured
        r0 = client.get("/api/admin/mail", headers=hdrs)
        assert r0.status_code == 200
        assert r0.json()["source"] == "DEFAULT"
        assert r0.json()["passwordConfigured"] is False

        # Save encrypted SMTP override
        r1 = client.put(
            "/api/admin/mail",
            headers=hdrs,
            json={
                "enabled": True,
                "host": "smtp.example.org",
                "port": 587,
                "username": "mailer",
                "password": "SuperSecretSmtpPassword!",
                "sender": "noreply@example.org",
                "tls": True,
            },
        )
        assert r1.status_code == 200
        assert r1.json()["source"] == "DB"
        assert r1.json()["passwordConfigured"] is True
        assert "SuperSecretSmtpPassword" not in r1.text

        # Updating host without password preserves existing encrypted secret
        r2 = client.put(
            "/api/admin/mail",
            headers=hdrs,
            json={
                "enabled": True,
                "host": "smtp2.example.org",
                "port": 587,
                "username": "mailer",
                "sender": "noreply@example.org",
                "tls": True,
            },
        )
        assert r2.status_code == 200
        assert r2.json()["host"] == "smtp2.example.org"
        assert r2.json()["passwordConfigured"] is True

        # Verify decryption + rekey_database integration!
        conn = open_connection(get_db_path())
        try:
            old_key = get_or_create_data_key()
            resolved, src = resolve_mail_settings(conn, Settings(), old_key)
            assert src == "DB"
            assert resolved is not None
            assert resolved.password == "SuperSecretSmtpPassword!"
            assert verify_data_key(conn, old_key).ok

            new_key = secrets.token_bytes(32)
            summary = rekey_database(conn, old_key, new_key)
            assert summary.reencrypted_rows >= 1
            assert verify_data_key(conn, new_key).ok

            resolved2, _ = resolve_mail_settings(conn, Settings(), new_key)
            assert resolved2 is not None
            assert resolved2.password == "SuperSecretSmtpPassword!"

            # Restore old key so remaining checks stay consistent
            rekey_database(conn, new_key, old_key)
        finally:
            conn.close()

        # Clear override falls back to DEFAULT
        r_del = client.delete("/api/admin/mail/override", headers=hdrs)
        assert r_del.status_code == 200
        assert r_del.json()["source"] == "DEFAULT"

        # Test email fails cleanly when unconfigured
        r_test = client.post(
            "/api/admin/mail/test", headers=hdrs, json={"toEmail": "ops@example.com"}
        )
        assert r_test.status_code == 200
        assert r_test.json()["ok"] is False


def test_request_logs_isolation_stats_settings_and_truncate() -> None:
    token = _seed()
    hdrs = _hdrs(token)

    assert "REDACTED" in sanitize_query_string("page=2&token=abc123&password=pw")
    assert "page=2" in sanitize_query_string("page=2&token=abc123")

    with TestClient(app=create_app()) as client:
        # Generate traffic (including a secret query param)
        client.get("/api/admin/overview?token=should_redact&foo=bar", headers=hdrs)
        client.get("/api/health")  # skipped

        logs = client.get("/api/admin/logs", headers=hdrs)
        assert logs.status_code == 200
        items = logs.json()["items"]
        assert any(r["path"] == "/api/admin/overview" for r in items)
        assert not any(r["path"] == "/api/health" for r in items)
        assert "should_redact" not in logs.text
        assert get_logs_db_path().is_file()

        stats = client.get("/api/admin/logs/stats", headers=hdrs)
        assert stats.status_code == 200
        assert len(stats.json()["buckets"]) >= 20

        # Update log settings
        s_upd = client.put(
            "/api/admin/logs/settings",
            headers=hdrs,
            json={"maxDays": 7, "minLevel": "warn", "logIp": False, "logAuthId": True},
        )
        assert s_upd.status_code == 200
        assert s_upd.json()["maxDays"] == 7
        assert s_upd.json()["logIp"] is False

        # Truncate requires admin password
        assert (
            client.post(
                "/api/admin/logs/truncate", headers=hdrs, json={"currentPassword": "wrong"}
            ).status_code
            == 403
        )
        trunc = client.post(
            "/api/admin/logs/truncate", headers=hdrs, json={"currentPassword": ADMIN_PW}
        )
        assert trunc.status_code == 200


def test_system_advisors_config_scheduler_snapshots_updates_and_resources() -> None:
    token = _seed()
    hdrs = _hdrs(token)

    with TestClient(app=create_app()) as client:
        st = client.get("/api/admin/system/status", headers=hdrs)
        assert st.status_code == 200
        assert st.json()["databaseBytes"] > 0
        assert len(st.json()["storageSegments"]) == 4

        adv = client.get("/api/admin/system/advisors", headers=hdrs)
        assert adv.status_code == 200
        assert any(i["id"] == "backup_unscheduled" for i in adv.json()["items"])

        cfg = client.get("/api/admin/system/config", headers=hdrs)
        assert cfg.status_code == 200
        assert any(i["key"] == "mail.password" and i["isSecret"] for i in cfg.json()["items"])

        # Scheduler & maintenance
        sj = client.get("/api/admin/scheduler/jobs", headers=hdrs)
        assert sj.status_code == 200
        assert len(sj.json()["maintenance"]) == 4

        sr = client.get("/api/admin/scheduler/runs", headers=hdrs)
        assert sr.status_code == 200
        assert "buckets" in sr.json()

        m_run = client.post(
            "/api/admin/scheduler/maintenance/prune_expired_sessions/run", headers=hdrs
        )
        assert m_run.status_code == 200

        # Snapshots CRUD + path traversal check
        snap = client.post("/api/admin/backup/snapshots", headers=hdrs)
        assert snap.status_code == 201
        fname = snap.json()["filename"]

        s_list = client.get("/api/admin/backup/snapshots", headers=hdrs)
        assert s_list.status_code == 200
        assert any(i["filename"] == fname for i in s_list.json()["items"])

        dl = client.get(f"/api/admin/backup/snapshots/{fname}/download", headers=hdrs)
        assert dl.status_code == 200
        assert len(dl.content) > 0

        assert (
            client.get(
                "/api/admin/backup/snapshots/../../etc/passwd/download", headers=hdrs
            ).status_code
            in (400, 404)
        )
        assert (
            client.delete(f"/api/admin/backup/snapshots/{fname}", headers=hdrs).status_code
            == 200
        )

        # Phase 3: updates, doctor & resources
        upd = client.get("/api/admin/updates", headers=hdrs)
        assert upd.status_code == 200
        doc = client.post("/api/admin/updates/doctor", headers=hdrs)
        assert doc.status_code == 200
        assert "checks" in doc.json()

        res = client.get("/api/admin/resources", headers=hdrs)
        assert res.status_code == 200
        assert len(res.json()["quotas"]) == 1
