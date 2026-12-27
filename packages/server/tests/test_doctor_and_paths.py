from __future__ import annotations

from pathlib import Path

import pytest

from server import cli, paths
from server.database.connection import open_connection
from server.database.migrate import inspect_migrations


def test_doctor_is_read_only_by_default(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    data_dir = tmp_path / "fresh_data"
    key_file = tmp_path / "fresh.key"
    monkeypatch.setenv("TESTER_DATA_DIR", str(data_dir))
    monkeypatch.setenv("TESTER_DATA_KEY_FILE", str(key_file))
    monkeypatch.delenv("HARSHA_DATA_DIR", raising=False)
    monkeypatch.delenv("HARSHA_DB_PATH", raising=False)
    monkeypatch.delenv("TESTER_DB_PATH", raising=False)

    rc = cli.doctor()
    out = capsys.readouterr().out
    assert rc == 0
    assert not data_dir.exists()
    assert not (data_dir / "tester.sqlite3").exists()
    assert not key_file.exists()
    assert "Not initialized yet" in out
    assert "Not created yet" in out


def test_doctor_init_creates_and_subsequent_read_only_reports_health(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    data_dir = tmp_path / "init_data"
    key_file = tmp_path / "init.key"
    monkeypatch.setenv("TESTER_DATA_DIR", str(data_dir))
    monkeypatch.setenv("TESTER_DATA_KEY_FILE", str(key_file))
    monkeypatch.delenv("HARSHA_DATA_DIR", raising=False)
    monkeypatch.delenv("HARSHA_DB_PATH", raising=False)
    monkeypatch.delenv("TESTER_DB_PATH", raising=False)

    assert cli.doctor(init=True) == 0
    assert (data_dir / "tester.sqlite3").is_file()
    assert key_file.is_file()

    capsys.readouterr()
    assert cli.doctor() == 0
    out = capsys.readouterr().out
    assert "Readable" in out
    assert "integrity=ok" in out
    assert "Loaded from" in out


def test_inspect_migrations_does_not_create_schema_table(tmp_path: Path) -> None:
    db_path = tmp_path / "empty.sqlite3"
    conn = open_connection(db_path)
    try:
        applied, pending = inspect_migrations(conn)
        assert applied == []
        assert len(pending) > 0
        row = conn.cursor().execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='schema_migrations'"
        ).fetchone()
        assert row is None
    finally:
        conn.close()


def test_get_data_dir_detects_portable_and_defaults_to_tester(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("HARSHA_DATA_DIR", raising=False)
    monkeypatch.delenv("TESTER_DATA_DIR", raising=False)

    # 1. Portable runtime layout (<release>/app/runtime + <release>/data)
    release = tmp_path / "release"
    portable_app = release / "app"
    portable_data = release / "data"
    portable_data.mkdir(parents=True)
    monkeypatch.setattr(paths, "_portable_app_dir", lambda: portable_app)
    monkeypatch.setattr(paths.sys, "frozen", False, raising=False)
    assert paths.get_data_dir() == portable_data

    # 2. Non-portable: defaults to Tester even if neither Tester nor Harsha exists yet
    monkeypatch.setattr(paths, "_portable_app_dir", lambda: None)
    tester_dir = tmp_path / "os_data" / "Tester"
    harsha_dir = tmp_path / "os_data" / "Harsha"
    monkeypatch.setattr(
        paths.platformdirs,
        "user_data_dir",
        lambda name, appauthor=False: str(tester_dir if name == "Tester" else harsha_dir),
    )
    assert paths.get_data_dir() == tester_dir

    # 3. Existing legacy Harsha dir is preserved when Tester doesn't exist yet
    harsha_dir.mkdir(parents=True)
    assert paths.get_data_dir() == harsha_dir
