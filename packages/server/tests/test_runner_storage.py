import gzip
import json
import time
from typing import Any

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
RUNNER_BASE = "/api/api-client/runner/runs"


def _seed_user(user_id: str = "alice") -> str:
    now = int(time.time() * 1000)
    conn = open_connection(get_db_path())
    run_migrations(conn)
    token = f"tok-{user_id}-runner"
    try:
        with conn:
            c = conn.cursor()
            c.execute(
                "INSERT OR IGNORE INTO installation (id, created_at, initialized_at) VALUES (1, ?, ?)",
                (now, now),
            )
            c.execute(
                "INSERT OR IGNORE INTO users (id, email, full_name, platform_role, status, created_at, updated_at) "
                "VALUES (?, ?, ?, 'member', 'active', ?, ?)",
                (user_id, f"{user_id}@example.com", user_id.title(), now, now),
            )
            c.execute(
                "INSERT OR IGNORE INTO teams (id, name, description, status, created_by, created_at) "
                "VALUES ('team-a', 'team-a', '', 'active', ?, ?)",
                (user_id, now),
            )
            c.execute(
                "INSERT OR REPLACE INTO team_members (team_id, user_id, role, status, created_at) "
                "VALUES ('team-a', ?, 'member', 'active', ?)",
                (user_id, now),
            )
            c.execute(
                "INSERT OR REPLACE INTO sessions (id, token_hash, stage, user_id, team_id, mfa_failures, created_at, last_seen_at, expires_at) "
                "VALUES (?, ?, 'full', ?, 'team-a', 0, ?, ?, ?)",
                (f"sess-{user_id}", hash_token(token), user_id, now, now, now + 3_600_000),
            )
    finally:
        conn.close()
    return token


def test_runner_storage_gzip_chunks_idempotency_dedup_and_multi_run(tmp_path, monkeypatch):
    monkeypatch.setenv("TESTER_DATA_DIR", str(tmp_path))
    alice_tok = _seed_user("alice")
    bob_tok = _seed_user("bob")

    app = create_app()
    with TestClient(app=app) as client:
        client.cookies.set("tester_session", alice_tok)

        # Create two concurrent runs for Alice
        r1 = client.post(
            RUNNER_BASE,
            headers=WEB_HEADERS,
            json={
                "run_id": "run_col_a_1",
                "collection_id": "col-a",
                "collection_name": "Orders API",
                "label": "Orders API (1000x)",
                "mode": "parallel-iterations",
                "total_scheduled": 1000,
            },
        )
        assert r1.status_code == 201, r1.text

        r2 = client.post(
            RUNNER_BASE,
            headers=WEB_HEADERS,
            json={
                "run_id": "run_req_b_1",
                "collection_id": "col-b",
                "collection_name": "Payments API",
                "label": "Single Request Stress",
                "mode": "parallel-requests",
                "total_scheduled": 500,
            },
        )
        assert r2.status_code == 201, r2.text

        # Send a gzipped chunk with repeated error bodies (tests blob deduplication)
        repeated_body = json.dumps({"error": "rate_limited", "detail": "x" * 300})
        rows: list[dict[str, Any]] = [
            {
                "id": f"r-{i}",
                "iteration": i + 1,
                "request": {"id": "req-1", "name": "Create Order", "method": "POST"},
                "url": "https://api.example.com/orders",
                "status": 200 if i % 5 != 0 else 429,
                "statusText": "OK" if i % 5 != 0 else "Too Many Requests",
                "durationMs": 12 + (i % 10),
                "attempt": 1,
                "passedTests": 1 if i % 5 != 0 else 0,
                "totalTests": 1,
                "responseBody": "" if i % 5 != 0 else repeated_body,
                "responseSizeBytes": 0 if i % 5 != 0 else len(repeated_body),
                "error": None if i % 5 != 0 else "HTTP 429",
            }
            for i in range(50)
        ]
        gz_payload = gzip.compress(
            json.dumps(
                {
                    "chunk_seq": 0,
                    "rows": rows,
                    "summary": {
                        "completed": 50,
                        "passed": 40,
                        "failed": 10,
                        "skipped": 0,
                        "avg_ms": 16,
                        "p50_ms": 16,
                        "p95_ms": 21,
                        "p99_ms": 21,
                        "elapsed_ms": 120,
                    },
                }
            ).encode("utf-8")
        )
        c1 = client.post(
            f"{RUNNER_BASE}/run_col_a_1/chunks",
            headers={**WEB_HEADERS, "content-encoding": "gzip"},
            content=gz_payload,
        )
        assert c1.status_code == 200, c1.text
        body1 = c1.json()
        assert body1["duplicate"] is False
        assert body1["stored_rows"] == 50
        assert body1["storage_bytes"] > 0

        # Replay exact same chunk_seq=0 -> must be idempotent (no duplicate rows)
        c1_dup = client.post(
            f"{RUNNER_BASE}/run_col_a_1/chunks",
            headers={**WEB_HEADERS, "content-encoding": "gzip"},
            content=gz_payload,
        )
        assert c1_dup.status_code == 200
        assert c1_dup.json()["duplicate"] is True
        assert c1_dup.json()["stored_rows"] == 50

        # Finish run 1
        fin = client.post(
            f"{RUNNER_BASE}/run_col_a_1/finish",
            headers=WEB_HEADERS,
            json={"status": "completed"},
        )
        assert fin.status_code == 200
        assert fin.json()["status"] == "completed"

        # Query failed results only & verify deduplicated blob body is hydrated
        failed_page = client.get(
            f"{RUNNER_BASE}/run_col_a_1/results?status=failed&offset=0&limit=5",
            headers=WEB_HEADERS,
        )
        assert failed_page.status_code == 200
        fp_data = failed_page.json()
        assert len(fp_data["items"]) == 5
        assert fp_data["has_more"] is True
        assert fp_data["items"][0]["status"] == 429
        assert fp_data["items"][0]["responseBody"] == repeated_body

        # Verify blobs directory has only 1 deduplicated blob for all 10 identical 429 bodies
        blobs_dir = tmp_path / "runner_runs" / "alice" / "run_col_a_1" / "blobs"
        assert len(list(blobs_dir.glob("*.gz"))) == 1

        # Export streams valid gzipped NDJSON with all 50 rows
        exp = client.get(f"{RUNNER_BASE}/run_col_a_1/export", headers=WEB_HEADERS)
        assert exp.status_code == 200
        exported_lines = [
            ln for ln in gzip.decompress(exp.content).decode("utf-8").splitlines() if ln.strip()
        ]
        assert len(exported_lines) == 50

        # List runs shows both runs for Alice
        listed = client.get(RUNNER_BASE, headers=WEB_HEADERS)
        assert listed.status_code == 200
        run_ids = {item["run_id"] for item in listed.json()}
        assert run_ids == {"run_col_a_1", "run_req_b_1"}

        # Bob cannot see or access Alice's runs
        client.cookies.set("tester_session", bob_tok)
        assert client.get(RUNNER_BASE, headers=WEB_HEADERS).json() == []
        assert client.get(f"{RUNNER_BASE}/run_col_a_1", headers=WEB_HEADERS).status_code == 404

        # Alice deletes run 1
        client.cookies.set("tester_session", alice_tok)
        assert client.delete(f"{RUNNER_BASE}/run_col_a_1", headers=WEB_HEADERS).status_code == 200
        assert client.get(f"{RUNNER_BASE}/run_col_a_1", headers=WEB_HEADERS).status_code == 404
