import asyncio
import os
from pathlib import Path

import pytest

from server.config import load_settings
from server.database.connection import open_connection
from server.database.writer import DatabaseWriter
from server.security.keys import get_or_create_data_key


def test_writer_applies_migrations_before_start_returns(tmp_path: Path) -> None:
    db_path = tmp_path / "writer.sqlite3"

    async def exercise_writer() -> None:
        writer = DatabaseWriter(db_path)
        await writer.start()
        try:
            result = await writer.execute_write(
                lambda connection: (
                    connection.cursor()
                    .execute("SELECT count(*) FROM schema_migrations")
                    .fetchone()
                )
            )
            assert result is not None
            assert result[0] >= 1
        finally:
            await writer.stop()

    asyncio.run(exercise_writer())

    connection = open_connection(db_path)
    try:
        table = connection.cursor().execute(
            "SELECT name FROM sqlite_master WHERE name = 'users'"
        )
        assert table.fetchone() == ("users",)
    finally:
        connection.close()


def test_explicit_data_key_file_is_created_and_validated(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    key_path = tmp_path / "secrets" / "data-key"
    monkeypatch.setenv("TESTER_DATA_KEY_FILE", str(key_path))

    first = get_or_create_data_key()
    second = get_or_create_data_key()

    assert len(first) == 32
    assert first == second
    if os.name != "nt":
        assert key_path.stat().st_mode & 0o777 == 0o600

    key_path.write_bytes(b"too short")
    with pytest.raises(RuntimeError, match="exactly 32 bytes"):
        get_or_create_data_key()


def test_invalid_config_fails_loudly(tmp_path: Path) -> None:
    config_path = tmp_path / "tester.toml"
    config_path.write_text("port = 'not an integer'\n", encoding="utf-8")

    with pytest.raises(RuntimeError, match="Invalid Tester configuration"):
        load_settings(config_path)


def test_connection_enables_required_sqlite_pragmas(tmp_path: Path) -> None:
    connection = open_connection(tmp_path / "pragmas.sqlite3")
    try:
        cursor = connection.cursor()
        assert cursor.execute("PRAGMA journal_mode").fetchone() == ("wal",)
        assert cursor.execute("PRAGMA foreign_keys").fetchone() == (1,)
        assert cursor.execute("PRAGMA busy_timeout").fetchone() == (5000,)
    finally:
        connection.close()
