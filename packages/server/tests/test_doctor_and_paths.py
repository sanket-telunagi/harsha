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


def test_get_data_dir_and_doctor_read_install_manifest(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    import json

    monkeypatch.delenv("HARSHA_DATA_DIR", raising=False)
    monkeypatch.delenv("TESTER_DATA_DIR", raising=False)
    monkeypatch.delenv("TESTER_DATA_KEY_FILE", raising=False)
    monkeypatch.delenv("HARSHA_DB_PATH", raising=False)
    monkeypatch.delenv("TESTER_DB_PATH", raising=False)

    install_root = tmp_path / "CustomInstall"
    install_root.mkdir(parents=True)
    release_app = install_root / "releases" / "v2" / "app"
    custom_data = tmp_path / "CustomData"
    custom_data.mkdir(parents=True)
    custom_key = custom_data / "data-key"
    custom_key.write_bytes(b"k" * 32)
    (install_root / "install-manifest.json").write_text(
        json.dumps(
            {
                "mode": "service",
                "data_dir": str(custom_data),
                "key_file": str(custom_key),
            }
        ),
        encoding="utf-8",
    )

    monkeypatch.setattr(paths, "_portable_app_dir", lambda: release_app)
    monkeypatch.setattr(paths.sys, "frozen", False, raising=False)

    assert paths.get_data_dir() == custom_data
    assert cli.doctor() == 0
    out = capsys.readouterr().out
    assert str(custom_data) in out
    assert f"Loaded from {custom_key}" in out
    assert "global OS keyring" not in out


def test_setup_cmd_uses_install_manifest_and_token_redeems_in_same_db(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    import asyncio
    import json
    import re

    from server.auth.service import AuthService
    from server.config import Settings
    from server.database.writer import DatabaseWriter

    for key in (
        "HARSHA_DATA_DIR",
        "TESTER_DATA_DIR",
        "HARSHA_DATA_KEY_FILE",
        "TESTER_DATA_KEY_FILE",
        "HARSHA_DB_PATH",
        "TESTER_DB_PATH",
        "HARSHA_CONFIG_FILE",
        "TESTER_CONFIG_FILE",
    ):
        monkeypatch.delenv(key, raising=False)

    install_root = tmp_path / "InstalledApp"
    install_root.mkdir(parents=True)
    release_app = install_root / "app"
    custom_data = tmp_path / "CustomData"
    custom_data.mkdir(parents=True)
    custom_key = custom_data / "data-key"
    custom_key.write_bytes(b"k" * 32)
    (custom_data / "tester.toml").write_text(
        'host = "0.0.0.0"\n'
        "port = 9191\n"
        'origin = "http://localhost:9191"\n'
        'allowed_origins = ["http://localhost:9191", "http://127.0.0.1:9191"]\n',
        encoding="utf-8",
    )
    (install_root / "install-manifest.json").write_text(
        json.dumps(
            {
                "mode": "service",
                "install_dir": str(install_root),
                "data_dir": str(custom_data),
                "key_file": str(custom_key),
                "port": 9191,
            }
        ),
        encoding="utf-8",
    )

    monkeypatch.setattr(paths, "_portable_app_dir", lambda: release_app)
    monkeypatch.setattr(paths.sys, "frozen", False, raising=False)

    assert cli.doctor() == 0
    doc_out = capsys.readouterr().out
    assert str(custom_data / "tester.toml") in doc_out
    assert "http://localhost:9191" in doc_out
    assert str(install_root / "install-manifest.json") in doc_out

    assert cli.setup_cmd() == 0
    setup_out = capsys.readouterr().out
    assert str(custom_data / "tester.sqlite3") in setup_out
    assert "http://127.0.0.1:9191/setup" in setup_out
    match = re.search(r"(tst_setup_[A-Za-z0-9_\-]+)", setup_out)
    assert match is not None
    raw_token = match.group(1)

    async def _redeem() -> str:
        writer = DatabaseWriter(custom_data / "tester.sqlite3")
        await writer.start()
        try:
            svc = AuthService(writer, Settings(port=9191))
            step, _session_token = await svc.redeem_setup_token(
                raw_token, "127.0.0.1", "req-test"
            )
            return step
        finally:
            await writer.stop()

    assert asyncio.run(_redeem()) == "administrator"


def test_manifest_and_toml_tolerate_powershell_utf8_bom(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    import json

    from server.config import load_settings
    from server.install import read_install_manifest as install_read_manifest
    from server.uninstall import _load_install_manifest

    for key in (
        "HARSHA_DATA_DIR",
        "TESTER_DATA_DIR",
        "HARSHA_DATA_KEY_FILE",
        "TESTER_DATA_KEY_FILE",
        "HARSHA_DB_PATH",
        "TESTER_DB_PATH",
        "HARSHA_CONFIG_FILE",
        "TESTER_CONFIG_FILE",
    ):
        monkeypatch.delenv(key, raising=False)

    install_root = tmp_path / "BomInstall"
    install_root.mkdir(parents=True)
    release_app = install_root / "app"
    custom_data = tmp_path / "BomData"
    custom_data.mkdir(parents=True)
    custom_key = custom_data / "data-key"
    custom_key.write_bytes(b"b" * 32)
    toml_path = custom_data / "tester.toml"
    toml_path.write_bytes(
        b"\xef\xbb\xbf"
        + b'host = "0.0.0.0"\nport = 9292\norigin = "http://localhost:9292"\n'
    )
    (install_root / "install-manifest.json").write_bytes(
        b"\xef\xbb\xbf"
        + json.dumps(
            {
                "mode": "service",
                "install_dir": str(install_root),
                "data_dir": str(custom_data),
                "key_file": str(custom_key),
                "port": 9292,
            }
        ).encode("utf-8")
    )

    monkeypatch.setattr(paths, "_portable_app_dir", lambda: release_app)
    monkeypatch.setattr(paths.sys, "frozen", False, raising=False)

    assert paths.get_data_dir() == custom_data
    assert install_read_manifest(install_root)["data_dir"] == str(custom_data)  # type: ignore[index]
    assert _load_install_manifest(install_root)["data_dir"] == str(custom_data)  # type: ignore[index]
    assert load_settings(toml_path).port == 9292

    assert cli.setup_cmd() == 0
    out = capsys.readouterr().out
    assert str(install_root) in out
    assert str(custom_data) in out
    assert str(custom_data / "tester.sqlite3") in out
    assert "http://127.0.0.1:9292/setup" in out
