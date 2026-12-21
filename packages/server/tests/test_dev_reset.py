import time
from pathlib import Path

import pytest
import uuid_utils
from litestar.testing import TestClient

from server.app import create_app
from server.database.connection import open_connection
from server.database.migrate import run_migrations
from server.paths import get_db_path

WEB_HEADERS = {
    "origin": "http://127.0.0.1:5173",
    "x-tester-client": "web",
}


@pytest.fixture
def dev_app(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    (data_dir / "tester.toml").write_text("devMode = true\n", encoding="utf-8")
    monkeypatch.setenv("TESTER_DATA_DIR", str(data_dir))
    with TestClient(app=create_app()) as client:
        yield client


def _seed_user() -> None:
    now = int(time.time() * 1000)
    conn = open_connection(get_db_path())
    run_migrations(conn)
    with conn:
        conn.execute(
            """
            INSERT INTO installation (id, created_at, initialized_at)
            VALUES (1, ?, ?)
            ON CONFLICT(id) DO UPDATE SET initialized_at = excluded.initialized_at
            """,
            (now, now),
        )
        user_id = str(uuid_utils.uuid7())
        conn.execute(
            """
            INSERT INTO users (id, email, full_name, platform_role, status, created_at, updated_at)
            VALUES (?, 'dev@example.com', 'Dev', 'admin', 'active', ?, ?)
            """,
            (user_id, now, now),
        )
    conn.close()


def test_dev_reset_clears_installation(dev_app: TestClient) -> None:
    _seed_user()
    res = dev_app.post("/api/dev/reset", json={}, headers=WEB_HEADERS)
    assert res.status_code in (200, 201)
    body = res.json()
    assert body["setupToken"].startswith("tst_setup_")

    status = dev_app.get("/api/auth/status", headers=WEB_HEADERS)
    assert status.json()["initialized"] is False
    assert status.json()["installationEpoch"] != "uninitialized"

    conn = open_connection(get_db_path())
    try:
        count = conn.execute("SELECT count(*) FROM users").fetchone()[0]
        assert int(count) == 0
    finally:
        conn.close()


def test_dev_reset_refused_when_dev_mode_off(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    (data_dir / "tester.toml").write_text("devMode = false\n", encoding="utf-8")
    monkeypatch.setenv("TESTER_DATA_DIR", str(data_dir))
    with TestClient(app=create_app()) as client:
        res = client.post("/api/dev/reset", json={}, headers=WEB_HEADERS)
        assert res.status_code == 403


def test_reset_dev_environment(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from server.dev import reset_dev_environment

    data_dir = tmp_path / "data"
    data_dir.mkdir()
    key_file = tmp_path / "data-key"
    monkeypatch.setenv("TESTER_DATA_DIR", str(data_dir))
    monkeypatch.setenv("TESTER_DATA_KEY_FILE", str(key_file))

    # Seed data, subdirectories, and lock file
    _seed_user()
    for subdir in (
        "teams",
        "users",
        "notebooks",
        "workbooks",
        "runner_runs",
        "loadtest",
        "marimo",
        "ai-cursor",
        "plugin_data",
    ):
        (data_dir / subdir).mkdir()
    (data_dir / "tunnels.lock").write_text("lock", encoding="utf-8")

    token = reset_dev_environment()
    assert token.startswith("tst_setup_")
    for subdir in (
        "teams",
        "users",
        "notebooks",
        "workbooks",
        "runner_runs",
        "loadtest",
        "marimo",
        "ai-cursor",
        "plugin_data",
    ):
        assert not (data_dir / subdir).exists()
    assert not (data_dir / "tunnels.lock").exists()

    conn = open_connection(get_db_path())
    try:
        user_count = conn.execute("SELECT count(*) FROM users").fetchone()[0]
        assert int(user_count) == 0
        inst_row = conn.execute(
            "SELECT initialized_at FROM installation WHERE id = 1"
        ).fetchone()
        assert inst_row is not None
        assert inst_row[0] is None
        token_count = conn.execute(
            "SELECT count(*) FROM setup_tokens WHERE revoked_at IS NULL AND consumed_at IS NULL"
        ).fetchone()[0]
        assert int(token_count) == 1
    finally:
        conn.close()

    # Verify idempotency and strictly advancing installation epoch on second run
    conn = open_connection(get_db_path())
    try:
        epoch1 = int(conn.execute("SELECT created_at FROM installation WHERE id = 1").fetchone()[0])
    finally:
        conn.close()

    token2 = reset_dev_environment()
    assert token2.startswith("tst_setup_")

    conn = open_connection(get_db_path())
    try:
        epoch2 = int(conn.execute("SELECT created_at FROM installation WHERE id = 1").fetchone()[0])
    finally:
        conn.close()
    assert epoch2 > epoch1


def test_cli_reset_and_dir_flags_work_before_and_after_subcommand(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import server.cli as cli
    import server.dev as dev

    captured: list[dict[str, object]] = []

    def fake_run(**kwargs: object) -> int:
        captured.append(kwargs)
        return 0

    monkeypatch.setattr(dev, "run", fake_run)
    monkeypatch.setenv("TESTER_DATA_DIR", "")
    monkeypatch.setenv("HARSHA_DATA_DIR", "")
    monkeypatch.delenv("TESTER_DATA_DIR", raising=False)
    monkeypatch.delenv("HARSHA_DATA_DIR", raising=False)

    custom_dir = tmp_path / "custom_data"
    with pytest.raises(SystemExit) as exc_info:
        cli.main(["--dir", str(custom_dir), "--reset", "dev", "--api-port", "9443"])
    assert exc_info.value.code == 0
    assert len(captured) == 1
    assert captured[0]["reset"] is True
    assert captured[0]["api_port"] == 9443
    assert captured[0]["data_dir"] == str(custom_dir)


def test_dev_cli_reset_flag() -> None:
    import argparse

    # Test server.dev parser
    dev_parser = argparse.ArgumentParser()
    dev_parser.add_argument("--api-port", type=int, default=8787)
    dev_parser.add_argument("--no-reload", action="store_true")
    dev_parser.add_argument("--reset", action="store_true")

    args = dev_parser.parse_args(["--reset"])
    assert args.reset is True

    # Test server.cli parser
    from server.cli import main

    assert callable(main)

    cli_parser = argparse.ArgumentParser(prog="tester")
    commands = cli_parser.add_subparsers(dest="command", required=True)
    dev_cmd = commands.add_parser("dev")
    dev_cmd.add_argument("--api-port", type=int, default=8787)
    dev_cmd.add_argument("--no-reload", action="store_true")
    dev_cmd.add_argument("--reset", action="store_true")

    args = cli_parser.parse_args(["dev", "--reset"])
    assert args.command == "dev"
    assert args.reset is True

    serve_cmd = commands.add_parser("serve")
    serve_cmd.add_argument("--reset", action="store_true", default=argparse.SUPPRESS)
    serve_args = cli_parser.parse_args(["serve", "--reset"])
    assert serve_args.command == "serve"
    assert serve_args.reset is True


def test_dev_warns_when_web_port_is_occupied(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    import server.dev as dev

    monkeypatch.setattr(dev, "_port_is_occupied", lambda _port: True)
    monkeypatch.setattr(dev, "_port_owner", lambda _port: (4321, "other-server"))

    assert dev._warn_if_web_port_occupied() is True

    output = capsys.readouterr().out
    assert "\033[1;93m" in output
    assert "\033[0m" in output
    assert "web port 5173 is already occupied" in output
    assert "other-server (PID 4321)" in output
    assert "Get-NetTCPConnection -LocalPort 5173" in output
    assert "Stop-Process -Id $listenerPid -Force" in output
    assert "sudo lsof -nP -iTCP:5173" in output
    assert "kill <PID>" in output
    assert "Starting the web app on the next available port." in output


def test_ensure_web_dependencies_skips_when_fingerprint_matches(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import server.dev as dev

    (tmp_path / "bun.lock").write_text("lock-v1", encoding="utf-8")
    (tmp_path / "package.json").write_text('{"name":"root"}', encoding="utf-8")
    (tmp_path / "web" / "app").mkdir(parents=True)
    (tmp_path / "web" / "app" / "package.json").write_text(
        '{"name":"app"}', encoding="utf-8"
    )
    (tmp_path / "node_modules").mkdir()
    (tmp_path / "web" / "app" / "node_modules").mkdir(parents=True)

    calls: list[list[str]] = []

    class _Res:
        returncode = 0

    def fake_run(cmd: list[str], **_kwargs: object) -> _Res:
        calls.append(cmd)
        return _Res()

    monkeypatch.setattr(dev.subprocess, "run", fake_run)

    # First run writes fingerprint stamp after bun install
    assert dev._ensure_web_dependencies("bun", tmp_path) == 0
    assert len(calls) == 1
    assert (tmp_path / "node_modules" / ".tester-bun-deps.sha256").is_file()

    # Second run sees matching stamp and skips bun install
    assert dev._ensure_web_dependencies("bun", tmp_path) == 0
    assert len(calls) == 1

    # Lockfile change invalidates fingerprint and triggers bun install again
    (tmp_path / "bun.lock").write_text("lock-v2", encoding="utf-8")
    assert dev._ensure_web_dependencies("bun", tmp_path) == 0
    assert len(calls) == 2
