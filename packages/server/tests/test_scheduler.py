from __future__ import annotations

import asyncio
import base64
import json
import time
from typing import Any

import pytest
import uuid_utils
from litestar.testing import TestClient

from server.api_client.schemas import (
    AuthConfig,
    CollectionContent,
    CreateCollectionRequest,
    CreateEnvironmentRequest,
    CreateRequestInput,
    EnvironmentVariable,
    HeaderItem,
    RequestData,
    SaveEnvironmentSecretsRequest,
    SecretValue,
)
from server.api_client.service import ApiClientService
from server.app import create_app
from server.auth.actor import Actor
from server.database.connection import open_connection
from server.database.migrate import run_migrations
from server.paths import get_db_path
from server.proxy.schemas import ProxyHeader, ProxyResponse
from server.scheduler.cron import calculate_next_run, explain_cron, preview_next_runs
from server.scheduler.executors.api_client import ApiClientExecutor
from server.scheduler.executors.base import ExecutionResult
from server.scheduler.repository import get_scheduled_job, insert_job_run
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
        "Connect to postgres://postgres:my_db_pass@127.0.0.1:5432/main\n"
        "Set-Cookie: session=super_cookie_secret; HttpOnly\n"
        "Cookie: sid=another_cookie\n"
        "X-Auth-Token: secret_auth_tok\n"
        "Proxy-Authenticate: Basic realm=internal"
    )
    redacted = redact_secrets(raw)
    assert "super_secret_value" not in redacted
    assert "my_db_pass" not in redacted
    assert "eyJhbGciOiJIUzI1NiJ9" not in redacted
    assert "super_cookie_secret" not in redacted
    assert "another_cookie" not in redacted
    assert "secret_auth_tok" not in redacted
    assert "Basic realm=internal" not in redacted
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


def _wait_for_runs(
    client: TestClient[Any], job_id: str, predicate: Any, timeout: float = 5.0
) -> list[dict[str, Any]]:
    deadline = time.monotonic() + timeout
    last: list[dict[str, Any]] = []
    while time.monotonic() < deadline:
        res = client.get(f"{SCHEDULES_BASE}/{job_id}/runs", headers=WEB_HEADERS)
        assert res.status_code == 200
        last = res.json()
        if predicate(last):
            return last
        time.sleep(0.05)
    return last


class _ScriptedExecutor:
    def __init__(self, handler: Any) -> None:
        self._handler = handler
        self.calls = 0

    async def execute(self, job: Any, config: dict[str, Any], actor: Actor | None = None) -> ExecutionResult:
        self.calls += 1
        return await self._handler(self.calls, job, config, actor)


def test_update_target_id_without_config_and_disable_clears_next_run() -> None:
    sessions = _seed_scheduler_test_env()
    app = create_app()

    with TestClient(app) as client:
        client.cookies.set("tester_session", sessions["alice"])

        create_res = client.post(
            SCHEDULES_BASE,
            headers=WEB_HEADERS,
            json={
                "name": "Target Patch Test",
                "subsystem": "api_client",
                "cronExpression": "0 * * * *",
                "config": {"url": "https://example.com/health"},
            },
        )
        assert create_res.status_code == 201
        job = create_res.json()
        job_id = job["id"]
        assert job["nextRunAt"] is not None

        # Regression: previously crashed with AttributeError: _decrypt_config
        patch_res = client.patch(
            f"{SCHEDULES_BASE}/{job_id}",
            headers=WEB_HEADERS,
            json={"targetId": "req_placeholder", "enabled": False},
        )
        assert patch_res.status_code == 200
        updated = patch_res.json()
        assert updated["targetId"] == "req_placeholder"
        assert updated["enabled"] is False
        assert updated["nextRunAt"] is None

        # Invalid policies return 400 instead of SQLite CHECK 500
        bad_res = client.patch(
            f"{SCHEDULES_BASE}/{job_id}",
            headers=WEB_HEADERS,
            json={"maxRetries": 99},
        )
        assert bad_res.status_code == 400


def test_trigger_immediate_get_and_cancel_run_and_guards() -> None:
    sessions = _seed_scheduler_test_env()
    app = create_app()

    with TestClient(app) as client:
        client.cookies.set("tester_session", sessions["alice"])

        async def _slow(_call: int, _job: Any, _cfg: dict[str, Any], _actor: Actor | None) -> ExecutionResult:
            await asyncio.sleep(30)
            return ExecutionResult(success=True)

        app.state.scheduler._executors["api_client"] = _ScriptedExecutor(_slow)

        create_res = client.post(
            SCHEDULES_BASE,
            headers=WEB_HEADERS,
            json={
                "name": "Slow Cancel Job",
                "subsystem": "api_client",
                "cronExpression": "0 0 * * *",
                "config": {"url": "https://example.com/slow"},
            },
        )
        assert create_res.status_code == 201
        job_id = create_res.json()["id"]
        original_next_run = create_res.json()["nextRunAt"]

        trig_res = client.post(f"{SCHEDULES_BASE}/{job_id}/trigger", headers=WEB_HEADERS)
        assert trig_res.status_code == 201
        run_id = trig_res.json()["runId"]

        # Immediate GET must succeed without racing background task insertion
        get_run_res = client.get(f"{SCHEDULES_BASE}/runs/{run_id}", headers=WEB_HEADERS)
        assert get_run_res.status_code == 200
        assert get_run_res.json()["id"] == run_id

        # Non-manager Bob (member) cannot cancel Alice's run
        client.cookies.set("tester_session", sessions["bob"])
        bob_cancel = client.post(f"{SCHEDULES_BASE}/runs/{run_id}/cancel", headers=WEB_HEADERS)
        assert bob_cancel.status_code == 403

        # Other team Dan cannot see or cancel
        client.cookies.set("tester_session", sessions["dan"])
        dan_cancel = client.post(f"{SCHEDULES_BASE}/runs/{run_id}/cancel", headers=WEB_HEADERS)
        assert dan_cancel.status_code == 404

        # Owner Alice cancels active run
        client.cookies.set("tester_session", sessions["alice"])
        cancel_res = client.post(f"{SCHEDULES_BASE}/runs/{run_id}/cancel", headers=WEB_HEADERS)
        assert cancel_res.status_code == 200
        cancelled = cancel_res.json()
        assert cancelled["status"] == "cancelled"
        assert cancelled["exitCode"] == 130

        # Repeat cancel on terminal run returns 409
        repeat_res = client.post(f"{SCHEDULES_BASE}/runs/{run_id}/cancel", headers=WEB_HEADERS)
        assert repeat_res.status_code == 409

        # Manual run preserved cron nextRunAt
        job_after = client.get(f"{SCHEDULES_BASE}/{job_id}", headers=WEB_HEADERS).json()
        assert job_after["lastRunStatus"] == "cancelled"
        assert job_after["nextRunAt"] == original_next_run


def test_cancel_orphaned_run_marks_cancelled() -> None:
    sessions = _seed_scheduler_test_env()
    app = create_app()

    with TestClient(app) as client:
        client.cookies.set("tester_session", sessions["alice"])
        job_id = client.post(
            SCHEDULES_BASE,
            headers=WEB_HEADERS,
            json={
                "name": "Orphan Run Job",
                "subsystem": "api_client",
                "config": {"url": "https://example.com"},
            },
        ).json()["id"]

        orphan_id = f"run_{uuid_utils.uuid7()}"
        now_ms = int(time.time() * 1000)
        conn = open_connection(get_db_path())
        try:
            with conn:
                insert_job_run(
                    conn,
                    id=orphan_id,
                    job_id=job_id,
                    team_id="team-a",
                    subsystem="api_client",
                    trigger_type="cron",
                    status="running",
                    attempt=1,
                    worker_id="dead_worker",
                    scheduled_at=now_ms,
                    started_at=now_ms,
                    now_ms=now_ms,
                )
        finally:
            conn.close()

        res = client.post(f"{SCHEDULES_BASE}/runs/{orphan_id}/cancel", headers=WEB_HEADERS)
        assert res.status_code == 200
        assert res.json()["status"] == "cancelled"


def test_retries_succeed_exhaust_and_cancel_during_delay() -> None:
    sessions = _seed_scheduler_test_env()
    app = create_app()

    with TestClient(app) as client:
        client.cookies.set("tester_session", sessions["alice"])

        # 1) Fail once, succeed on retry #2
        async def _flaky(call: int, _job: Any, _cfg: dict[str, Any], _actor: Actor | None) -> ExecutionResult:
            if call == 1:
                return ExecutionResult(success=False, exit_code=1, error_message="transient error")
            return ExecutionResult(success=True, exit_code=0, summary={"ok": True})

        flaky_exec = _ScriptedExecutor(_flaky)
        app.state.scheduler._executors["api_client"] = flaky_exec
        flaky_job_id = client.post(
            SCHEDULES_BASE,
            headers=WEB_HEADERS,
            json={
                "name": "Flaky Job",
                "subsystem": "api_client",
                "maxRetries": 2,
                "retryDelaySeconds": 1,
                "config": {"url": "https://example.com/flaky"},
            },
        ).json()["id"]

        client.post(f"{SCHEDULES_BASE}/{flaky_job_id}/trigger", headers=WEB_HEADERS)
        runs = _wait_for_runs(
            client, flaky_job_id, lambda rs: len(rs) == 2 and any(r["status"] == "success" for r in rs), timeout=5.0
        )
        assert flaky_exec.calls == 2
        by_attempt = {r["attempt"]: r for r in runs}
        assert by_attempt[1]["status"] == "failure"
        assert by_attempt[1]["triggerType"] == "manual"
        assert by_attempt[2]["status"] == "success"
        assert by_attempt[2]["triggerType"] == "retry"

        # 2) Cancel during retry sleep prevents attempt #2
        async def _always_fail(_call: int, _job: Any, _cfg: dict[str, Any], _actor: Actor | None) -> ExecutionResult:
            return ExecutionResult(success=False, exit_code=1, error_message="boom")

        fail_exec = _ScriptedExecutor(_always_fail)
        app.state.scheduler._executors["api_client"] = fail_exec
        cancel_retry_job_id = client.post(
            SCHEDULES_BASE,
            headers=WEB_HEADERS,
            json={
                "name": "Cancel Retry Job",
                "subsystem": "api_client",
                "maxRetries": 3,
                "retryDelaySeconds": 30,
                "config": {"url": "https://example.com/fail"},
            },
        ).json()["id"]

        trig_id = client.post(
            f"{SCHEDULES_BASE}/{cancel_retry_job_id}/trigger", headers=WEB_HEADERS
        ).json()["runId"]
        _wait_for_runs(
            client, cancel_retry_job_id, lambda rs: any(r["status"] == "failure" for r in rs), timeout=3.0
        )
        cancel_res = client.post(f"{SCHEDULES_BASE}/runs/{trig_id}/cancel", headers=WEB_HEADERS)
        assert cancel_res.status_code == 200
        assert fail_exec.calls == 1
        job_state = client.get(f"{SCHEDULES_BASE}/{cancel_retry_job_id}", headers=WEB_HEADERS).json()
        assert job_state["lastRunStatus"] == "cancelled"


def test_timeout_status_and_error_redaction() -> None:
    sessions = _seed_scheduler_test_env()
    app = create_app()

    with TestClient(app) as client:
        client.cookies.set("tester_session", sessions["alice"])

        async def _hang(_call: int, _job: Any, _cfg: dict[str, Any], _actor: Actor | None) -> ExecutionResult:
            await asyncio.sleep(5)
            return ExecutionResult(success=True)

        app.state.scheduler._executors["api_client"] = _ScriptedExecutor(_hang)
        job_id = client.post(
            SCHEDULES_BASE,
            headers=WEB_HEADERS,
            json={
                "name": "Timeout Job",
                "subsystem": "api_client",
                "timeoutSeconds": 1,
                "config": {"url": "https://example.com/timeout"},
            },
        ).json()["id"]

        run_id = client.post(f"{SCHEDULES_BASE}/{job_id}/trigger", headers=WEB_HEADERS).json()["runId"]
        runs = _wait_for_runs(
            client, job_id, lambda rs: any(r["id"] == run_id and r["status"] == "timeout" for r in rs), timeout=4.0
        )
        assert runs[0]["status"] == "timeout"
        assert runs[0]["exitCode"] == 124

        # Error message redaction
        async def _leak(_call: int, _job: Any, _cfg: dict[str, Any], _actor: Actor | None) -> ExecutionResult:
            return ExecutionResult(
                success=False,
                exit_code=1,
                error_message="Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.supersecret",
            )

        app.state.scheduler._executors["api_client"] = _ScriptedExecutor(_leak)
        run2_id = client.post(f"{SCHEDULES_BASE}/{job_id}/trigger", headers=WEB_HEADERS).json()["runId"]
        runs2 = _wait_for_runs(
            client, job_id, lambda rs: any(r["id"] == run2_id and r["status"] == "failure" for r in rs), timeout=3.0
        )
        target = next(r for r in runs2 if r["id"] == run2_id)
        assert "eyJhbGciOiJIUzI1NiJ9" not in (target["errorMessage"] or "")
        assert "[REDACTED" in (target["errorMessage"] or "")


def test_concurrency_policies_forbid_replace_and_allow() -> None:
    sessions = _seed_scheduler_test_env()
    app = create_app()

    with TestClient(app) as client:
        client.cookies.set("tester_session", sessions["alice"])

        async def _slow(_call: int, _job: Any, _cfg: dict[str, Any], _actor: Actor | None) -> ExecutionResult:
            await asyncio.sleep(10)
            return ExecutionResult(success=True)

        app.state.scheduler._executors["api_client"] = _ScriptedExecutor(_slow)

        # forbid -> 409 on second trigger
        forbid_id = client.post(
            SCHEDULES_BASE,
            headers=WEB_HEADERS,
            json={
                "name": "Forbid Job",
                "subsystem": "api_client",
                "concurrencyPolicy": "forbid",
                "config": {"url": "https://example.com"},
            },
        ).json()["id"]
        r1 = client.post(f"{SCHEDULES_BASE}/{forbid_id}/trigger", headers=WEB_HEADERS)
        assert r1.status_code == 201
        r2 = client.post(f"{SCHEDULES_BASE}/{forbid_id}/trigger", headers=WEB_HEADERS)
        assert r2.status_code == 409
        client.post(f"{SCHEDULES_BASE}/runs/{r1.json()['runId']}/cancel", headers=WEB_HEADERS)

        # replace -> cancels first run
        replace_id = client.post(
            SCHEDULES_BASE,
            headers=WEB_HEADERS,
            json={
                "name": "Replace Job",
                "subsystem": "api_client",
                "concurrencyPolicy": "replace",
                "config": {"url": "https://example.com"},
            },
        ).json()["id"]
        rr1 = client.post(f"{SCHEDULES_BASE}/{replace_id}/trigger", headers=WEB_HEADERS).json()["runId"]
        rr2 = client.post(f"{SCHEDULES_BASE}/{replace_id}/trigger", headers=WEB_HEADERS).json()["runId"]
        assert client.get(f"{SCHEDULES_BASE}/runs/{rr1}", headers=WEB_HEADERS).json()["status"] == "cancelled"
        client.post(f"{SCHEDULES_BASE}/runs/{rr2}/cancel", headers=WEB_HEADERS)

        # allow -> both active simultaneously
        allow_id = client.post(
            SCHEDULES_BASE,
            headers=WEB_HEADERS,
            json={
                "name": "Allow Job",
                "subsystem": "api_client",
                "concurrencyPolicy": "allow",
                "config": {"url": "https://example.com"},
            },
        ).json()["id"]
        ar1 = client.post(f"{SCHEDULES_BASE}/{allow_id}/trigger", headers=WEB_HEADERS).json()["runId"]
        ar2 = client.post(f"{SCHEDULES_BASE}/{allow_id}/trigger", headers=WEB_HEADERS).json()["runId"]
        assert ar1 != ar2
        assert client.post(f"{SCHEDULES_BASE}/runs/{ar1}/cancel", headers=WEB_HEADERS).status_code == 200
        assert client.post(f"{SCHEDULES_BASE}/runs/{ar2}/cancel", headers=WEB_HEADERS).status_code == 200


def test_webhook_rotate_trigger_guards_and_disable() -> None:
    sessions = _seed_scheduler_test_env()
    app = create_app()

    with TestClient(app) as client:
        client.cookies.set("tester_session", sessions["alice"])

        async def _ok(_call: int, _job: Any, _cfg: dict[str, Any], _actor: Actor | None) -> ExecutionResult:
            return ExecutionResult(success=True, exit_code=0, summary={"via": "webhook"})

        app.state.scheduler._executors["api_client"] = _ScriptedExecutor(_ok)

        job_id = client.post(
            SCHEDULES_BASE,
            headers=WEB_HEADERS,
            json={
                "name": "Webhook Job",
                "subsystem": "api_client",
                "config": {"url": "https://example.com/hook"},
            },
        ).json()["id"]

        # Bob (member) cannot rotate or disable webhook
        client.cookies.set("tester_session", sessions["bob"])
        assert client.post(f"{SCHEDULES_BASE}/{job_id}/webhook/rotate", headers=WEB_HEADERS).status_code == 403
        assert client.delete(f"{SCHEDULES_BASE}/{job_id}/webhook", headers=WEB_HEADERS).status_code == 403

        # Alice rotates token
        client.cookies.set("tester_session", sessions["alice"])
        rot_res = client.post(f"{SCHEDULES_BASE}/{job_id}/webhook/rotate", headers=WEB_HEADERS)
        assert rot_res.status_code == 200
        token = rot_res.json()["webhookToken"]
        assert token.startswith("tst_wh_")

        job_view = client.get(f"{SCHEDULES_BASE}/{job_id}", headers=WEB_HEADERS).json()
        assert job_view["webhookEnabled"] is True
        assert "webhookToken" not in job_view
        assert "webhookTokenHash" not in job_view

        # Unauthenticated webhook calls without/with wrong token return 401
        client.cookies.clear()
        assert client.post(f"{SCHEDULES_BASE}/{job_id}/webhook").status_code == 401
        assert (
            client.post(f"{SCHEDULES_BASE}/{job_id}/webhook", headers={"x-webhook-token": "wrong"}).status_code
            == 401
        )

        # Valid token triggers webhook run (202)
        wh_res = client.post(f"{SCHEDULES_BASE}/{job_id}/webhook", headers={"x-webhook-token": token})
        assert wh_res.status_code == 202
        wh_run_id = wh_res.json()["runId"]
        # Re-auth as Alice to verify run record and disable webhook
        client.cookies.set("tester_session", sessions["alice"])
        runs = _wait_for_runs(
            client, job_id, lambda rs: any(r["id"] == wh_run_id and r["status"] == "success" for r in rs), timeout=3.0
        )
        run = next(r for r in runs if r["id"] == wh_run_id)
        assert run["triggerType"] == "webhook"

        # Disabled job rejects webhook with 409
        client.post(f"{SCHEDULES_BASE}/{job_id}/toggle", headers=WEB_HEADERS, json={"enabled": False})
        client.cookies.clear()
        assert (
            client.post(f"{SCHEDULES_BASE}/{job_id}/webhook", headers={"x-webhook-token": token}).status_code
            == 409
        )

        # Disabling webhook revokes token (401)
        client.cookies.set("tester_session", sessions["alice"])
        assert client.delete(f"{SCHEDULES_BASE}/{job_id}/webhook", headers=WEB_HEADERS).status_code == 204
        client.cookies.clear()
        assert (
            client.post(f"{SCHEDULES_BASE}/{job_id}/webhook", headers={"x-webhook-token": token}).status_code
            == 401
        )


@pytest.mark.anyio
async def test_api_client_executor_saved_request_secrets_and_redacted_summary() -> None:
    _seed_scheduler_test_env()
    app = create_app()
    async with app.lifespan():
        api_client: ApiClientService = app.state.api_client
        proxy = app.state.proxy
        assert proxy._tunnels is not None
        assert proxy.recorder is not None

        alice = Actor(
            user_id="alice",
            email="alice@test.local",
            full_name="Alice",
            platform_role="member",
            team_id="team-a",
            team_role="owner",
            credential="session",
            credential_id="sess_alice",
            scopes=frozenset({"api.client"}),
        )

        col = await api_client.create_collection(
            alice,
            CreateCollectionRequest(
                name="Scheduled APIs",
                content=CollectionContent(
                    headers=[HeaderItem(name="X-Col", value="from-collection")],
                ),
            ),
        )
        env = await api_client.create_environment(
            alice,
            CreateEnvironmentRequest(
                name="Prod",
                variables=[
                    EnvironmentVariable(key="base_url", value="https://example.com"),
                    EnvironmentVariable(key="api_token", value="", secret=True),
                ],
            ),
        )
        await api_client.save_environment_secrets(
            alice,
            env.summary.id,
            SaveEnvironmentSecretsRequest(
                values=[SecretValue(key="api_token", value="super_secret_env_tok")]
            ),
        )
        req = await api_client.create_request(
            alice,
            col.summary.id,
            CreateRequestInput(
                name="Check Health",
                method="GET",
                url="{{base_url}}/v1/check",
                data=RequestData(
                    headers=[HeaderItem(name="X-Saved", value="yes")],
                    auth=AuthConfig(type="bearer", token="{{api_token}}"),
                    pre_request_script="console.log('browser only');",
                ),
            ),
        )

        captured: dict[str, Any] = {}

        async def _fake_relay(_actor: Actor, proxy_req: Any, _req_id: str) -> ProxyResponse:
            captured["url"] = proxy_req.url
            captured["headers"] = {h.name.lower(): h.value for h in proxy_req.headers}
            body = json.dumps(
                {
                    "ok": True,
                    "echo": "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.leaked_token",
                }
            ).encode("utf-8")
            return ProxyResponse(
                status=200,
                status_text="OK",
                url=proxy_req.url,
                redirected=False,
                duration_ms=12,
                headers=[
                    ProxyHeader(name="Content-Type", value="application/json"),
                    ProxyHeader(name="Set-Cookie", value="session=top_secret_cookie"),
                ],
                body_base64=base64.b64encode(body).decode("ascii"),
                size_bytes=len(body),
            )

        orig_relay = proxy.relay
        proxy.relay = _fake_relay  # type: ignore[method-assign]
        try:
            job_view = await app.state.scheduler.create_job(
                alice,
                __import__(
                    "server.scheduler.schemas", fromlist=["CreateScheduledJobRequest"]
                ).CreateScheduledJobRequest(
                    name="Saved Req Job",
                    subsystem="api_client",
                    config={
                        "requestId": req.summary.id,
                        "environmentId": env.summary.id,
                        "workspaceId": "ws_ignored",
                        "headers": {"X-Override": "sched"},
                    },
                ),
            )
            conn = open_connection(get_db_path())
            try:
                job_row = get_scheduled_job(conn, job_view.id)
            finally:
                conn.close()
            assert job_row is not None

            executor = ApiClientExecutor(
                api_client_getter=lambda: api_client,
                proxy_getter=lambda: proxy,
            )
            result = await executor.execute(job_row, job_view.config, None)
        finally:
            proxy.relay = orig_relay  # type: ignore[method-assign]

        assert result.success is True
        assert captured["url"] == "https://example.com/v1/check"
        assert captured["headers"]["authorization"] == "Bearer super_secret_env_tok"
        assert captured["headers"]["x-col"] == "from-collection"
        assert captured["headers"]["x-saved"] == "yes"
        assert captured["headers"]["x-override"] == "sched"

        assert result.summary["statusCode"] == 200
        assert result.summary["statusText"] == "OK"
        assert result.summary["historyId"] is not None
        assert "top_secret_cookie" not in json.dumps(result.summary["headers"])
        assert "eyJhbGciOiJIUzI1NiJ9.leaked_token" not in result.summary["bodyPreview"]
        assert any("Browser JS pre/post-request scripts" in msg for _, msg in result.logs)
        assert any("workspaceId is ignored" in msg for _, msg in result.logs)

        # History was recorded via ApiClientService
        history = await api_client.list_history(alice, limit=10)
        assert any(h.id == result.summary["historyId"] for h in history)

        # Cross-team user cannot execute Alice's saved request via ApiClientExecutor
        dan = Actor(
            user_id="dan",
            email="dan@test.local",
            full_name="Dan",
            platform_role="member",
            team_id="team-b",
            team_role="owner",
            credential="session",
            credential_id="sess_dan",
            scopes=frozenset({"api.client"}),
        )
        denied = await executor.execute(job_row, job_view.config, dan)
        assert denied.success is False
        assert "not_found" in (denied.error_message or "")
