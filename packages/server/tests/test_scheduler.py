from __future__ import annotations

import time

import uuid_utils
from litestar.testing import TestClient

from server.app import create_app
from server.database.connection import open_connection
from server.database.migrate import run_migrations
from server.paths import get_db_path
from server.scheduler.cron import calculate_next_run, explain_cron, preview_next_runs
from server.scheduler.sanitizer import redact_secrets
from server.security.tokens import hash_token

WEB_HEADERS = {
    "origin": "http://127.0.0.1:5173",
    "x-tester-client": "web",
    "content-type": "application/json",
}

SCHEDULES_BASE = "/api/schedules"


def _seed_scheduler_test_env() -> dict[str, str]:
    now = int(time.time() * 1000)
    conn = open_connection(get_db_path())
    run_migrations(conn)

    people = [
        ("alice", "team-a", "owner"),
        ("bob", "team-a", "member"),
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
                    (name, f"{name}@test.local", name.capitalize(), now, now),
                )
            for t_id in ("team-a", "team-b"):
                cursor.execute(
                    "INSERT OR IGNORE INTO teams (id, name, description, status, created_by, created_at) "
                    "VALUES (?, ?, '', 'active', 'alice', ?)",
                    (t_id, f"Team {t_id[-1].upper()}", now),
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


def test_cron_utilities() -> None:
    now_ms = 1700000000000
    next_run = calculate_next_run("0 0 * * *", None, "UTC", after_ms=now_ms)
    assert next_run is not None
    assert next_run > now_ms

    runs = preview_next_runs("*/5 * * * *", "UTC", count=3, after_ms=now_ms)
    assert len(runs) == 3
    assert runs[0] < runs[1] < runs[2]

    explanation = explain_cron("0 0 * * *")
    assert "midnight" in explanation.lower()

    explanation_min = explain_cron("* * * * *")
    assert "every minute" in explanation_min.lower()


def test_sanitizer() -> None:
    raw = (
        "User Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.secret\n"
        '{"password": "super_secret_value", "name": "test"}\n'
        "Connect to postgres://postgres:my_db_pass@127.0.0.1:5432/main"
    )
    redacted = redact_secrets(raw)
    assert "super_secret_value" not in redacted
    assert "my_db_pass" not in redacted
    assert "eyJhbGciOiJIUzI1NiJ9" not in redacted
    assert "[REDACTED_PASSWORD]" in redacted
    assert "[REDACTED]" in redacted


def test_schedules_api_crud_lifecycle() -> None:
    sessions = _seed_scheduler_test_env()
    app = create_app()

    with TestClient(app) as client:
        client.cookies.set("tester_session", sessions["alice"])

        # 1. Validate Cron endpoint
        val_res = client.post(
            f"{SCHEDULES_BASE}/validate-cron",
            headers=WEB_HEADERS,
            json={"cronExpression": "0 12 * * 1-5", "timezone": "America/New_York"},
        )
        assert val_res.status_code == 201
        data = val_res.json()
        assert data["valid"] is True
        assert len(data["nextRuns"]) == 5

        # 2. Create schedule for Custom Tool
        payload = {
            "name": "Daily Cleanup Script",
            "description": "Performs scheduled cleanup",
            "subsystem": "custom_tool",
            "cronExpression": "0 2 * * *",
            "timezone": "UTC",
            "enabled": True,
            "catchupPolicy": "coalesce",
            "concurrencyPolicy": "forbid",
            "timeoutSeconds": 60,
            "config": {
                "code": "result = 40 + 2\nctx.call_tool = None",
                "variables": {"threshold": 100},
            },
        }
        create_res = client.post(SCHEDULES_BASE, headers=WEB_HEADERS, json=payload)
        assert create_res.status_code == 201
        job = create_res.json()
        job_id = job["id"]
        assert job["name"] == "Daily Cleanup Script"
        assert job["subsystem"] == "custom_tool"
        assert job["config"]["variables"]["threshold"] == 100
        assert job["nextRunAt"] is not None

        # 3. Get schedule
        get_res = client.get(f"{SCHEDULES_BASE}/{job_id}", headers=WEB_HEADERS)
        assert get_res.status_code == 200
        assert get_res.json()["id"] == job_id

        # 4. List schedules (filtered by team-a)
        list_res = client.get(
            f"{SCHEDULES_BASE}?subsystem=custom_tool", headers=WEB_HEADERS
        )
        assert list_res.status_code == 200
        jobs = list_res.json()
        assert any(j["id"] == job_id for j in jobs)

        # 5. Update schedule
        patch_res = client.patch(
            f"{SCHEDULES_BASE}/{job_id}",
            headers=WEB_HEADERS,
            json={"name": "Nightly System Cleanup", "timeoutSeconds": 120},
        )
        assert patch_res.status_code == 200
        assert patch_res.json()["name"] == "Nightly System Cleanup"
        assert patch_res.json()["timeoutSeconds"] == 120

        # 6. Toggle schedule
        toggle_res = client.post(
            f"{SCHEDULES_BASE}/{job_id}/toggle",
            headers=WEB_HEADERS,
            json={"enabled": False},
        )
        assert toggle_res.status_code == 201
        assert toggle_res.json()["enabled"] is False
        assert toggle_res.json()["nextRunAt"] is None

        # Re-enable
        toggle_res2 = client.post(
            f"{SCHEDULES_BASE}/{job_id}/toggle",
            headers=WEB_HEADERS,
            json={"enabled": True},
        )
        assert toggle_res2.status_code == 201
        assert toggle_res2.json()["enabled"] is True
        assert toggle_res2.json()["nextRunAt"] is not None

        # 7. Manual trigger
        trigger_res = client.post(
            f"{SCHEDULES_BASE}/{job_id}/trigger",
            headers=WEB_HEADERS,
        )
        assert trigger_res.status_code == 201
        trig_data = trigger_res.json()
        assert trig_data["runId"].startswith("run_")

        # Give background worker a brief moment to run
        time.sleep(0.5)

        # 8. List runs for this job
        runs_res = client.get(f"{SCHEDULES_BASE}/{job_id}/runs", headers=WEB_HEADERS)
        assert runs_res.status_code == 200
        runs = runs_res.json()
        assert len(runs) >= 1
        run_record = runs[0]
        assert run_record["jobId"] == job_id

        # 9. Get logs for the run
        logs_res = client.get(
            f"{SCHEDULES_BASE}/runs/{run_record['id']}/logs", headers=WEB_HEADERS
        )
        assert logs_res.status_code == 200
        logs = logs_res.json()
        assert len(logs) >= 1

        # 10. Delete schedule
        del_res = client.delete(f"{SCHEDULES_BASE}/{job_id}", headers=WEB_HEADERS)
        assert del_res.status_code == 204

        # Verify not found after delete
        get_res2 = client.get(f"{SCHEDULES_BASE}/{job_id}", headers=WEB_HEADERS)
        assert get_res2.status_code == 404


def test_schedules_isolation_and_guards() -> None:
    sessions = _seed_scheduler_test_env()
    app = create_app()

    with TestClient(app) as client:
        # Unauthenticated request fails with 401
        unauth_res = client.get(SCHEDULES_BASE)
        assert unauth_res.status_code == 401

        # Alice creates a job in team-a
        client.cookies.set("tester_session", sessions["alice"])
        create_res = client.post(
            SCHEDULES_BASE,
            headers=WEB_HEADERS,
            json={
                "name": "Alice Private Probe",
                "subsystem": "api_client",
                "cronExpression": "0 * * * *",
                "config": {"url": "https://example.com/health"},
            },
        )
        assert create_res.status_code == 201
        job_id = create_res.json()["id"]

        # Dan in team-b cannot see Alice's job
        client.cookies.set("tester_session", sessions["dan"])
        dan_get = client.get(f"{SCHEDULES_BASE}/{job_id}", headers=WEB_HEADERS)
        assert dan_get.status_code == 404

        # Bob in team-a can view Alice's job
        client.cookies.set("tester_session", sessions["bob"])
        bob_get = client.get(f"{SCHEDULES_BASE}/{job_id}", headers=WEB_HEADERS)
        assert bob_get.status_code == 200
        assert bob_get.json()["id"] == job_id
