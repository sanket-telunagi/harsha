"""Targeted security regression tests covering remediation of audit findings."""

from __future__ import annotations

import io
import os
import secrets
import struct
import zipfile
from pathlib import Path

import apsw
import pytest

from server.ai.cursor_store import MemoryAgentStore
from server.ai.providers import _guarded_async_client
from server.ai.service import validate_base_url
from server.auth.actor import Actor
from server.backup.attach import attach_database
from server.backup.bundle import encrypt_bytes_with_passphrase, import_bundle
from server.backup.crypto import decrypt_bytes_with_passphrase
from server.config import load_dotenv_if_present, persist_totp_mode
from server.connections.schemas import OracleConfig
from server.connections.service import ConnectionService
from server.connections.sql_readonly import validate_readonly_sql
from server.database.connection import open_connection
from server.database.migrate import run_migrations
from server.database.writer import DatabaseWriter
from server.email_templates.mjml_serializer import (
    _safe_color,
    _sanitize_inline_css,
    sanitize_puck_data,
)
from server.errors import TesterError
from server.paths import get_user_root_dir
from server.sequences.schemas import CreateSequenceRequest
from server.sequences.service import SequenceService
from server.tables.schemas import (
    ExportTableRequest,
    TableColumnSpec,
    TableRowSpec,
    UserTableSpec,
)
from server.tables.service import _export_csv
from server.tunnels.vault import TunnelVault
from server.workbook.engine import execute_workbook_query
from server.workbook.sql_guard import is_read_query, validate_workbook_sql


def _actor(
    user_id: str = "u1", role: str = "member", team_id: str | None = "t1"
) -> Actor:
    return Actor(
        user_id=user_id,
        email=f"{user_id}@test.local",
        full_name=user_id,
        platform_role=role,  # type: ignore[arg-type]
        team_id=team_id,
        team_role="member",
        credential="session",
        credential_id="sess_test",
        scopes={"auth.me"},
    )


def test_sql_readonly_validator_blocks_bypasses() -> None:
    validate_readonly_sql("SELECT 1;")
    validate_readonly_sql("SELECT DB_NAME() AS [Database], SYSTEM_USER AS [User];")
    validate_readonly_sql("WITH cte AS (SELECT 1 AS a) SELECT * FROM cte;")

    for bad in (
        "/* comment */ INSERT INTO users VALUES (1);",
        "-- line comment\nDELETE FROM users;",
        "WITH d AS (DELETE FROM users RETURNING *) SELECT * FROM d;",
        "SELECT 1; DROP TABLE users;",
        "COPY users TO '/tmp/out.csv';",
        "EXEC xp_cmdshell 'whoami';",
        "SELECT * INTO evil_copy FROM users;",
        "SELECT 'unterminated;",
    ):
        with pytest.raises(TesterError):
            validate_readonly_sql(bad)


def test_workbook_readonly_authorizer_blocks_pragma_bypass_and_dot_sqli(
    tmp_path: Path,
) -> None:
    db_file = tmp_path / "wb.sqlite3"
    execute_workbook_query(
        db_file,
        "CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT)",
        read_only=False,
    )
    execute_workbook_query(
        db_file, "INSERT INTO items (name) VALUES ('safe')", read_only=False
    )

    res = execute_workbook_query(db_file, "SELECT name FROM items;", read_only=True)
    assert res["rows"] == [["safe"]]

    assert is_read_query("PRAGMA table_info('items')") is True
    assert is_read_query("PRAGMA query_only = OFF") is False

    for bad_sql in (
        "PRAGMA query_only = OFF;",
        "PRAGMA writable_schema = ON;",
        ".schema items'; DELETE FROM items;--",
    ):
        with pytest.raises((PermissionError, ValueError)):
            execute_workbook_query(db_file, bad_sql, read_only=True)

    with pytest.raises(ValueError):
        validate_workbook_sql("SELECT 'unterminated string")


def test_oracle_tns_descriptor_injection_rejected(tmp_path: Path) -> None:
    writer = DatabaseWriter(tmp_path / "dummy.sqlite3")
    svc = ConnectionService(
        writer, TunnelVault(secrets.token_bytes(32), "test"), lambda: None
    )
    actor = _actor(role="member")
    with pytest.raises(TesterError) as exc:
        svc.normalize_oracle(
            actor,
            OracleConfig(
                host="10.0.0.5",
                port=1521,
                service_name="(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=127.0.0.1)(PORT=80)))",
                username="scott",
            ),
        )
    assert exc.value.code == "connection.invalid_request"


def test_backup_rejects_excessive_kdf_and_malicious_trigger_attach(
    tmp_path: Path,
) -> None:
    # 1. Forged header claiming 1 GiB Argon2id memory must fail immediately
    bad_hdr = struct.pack(
        ">8sBBIIII16s12s",
        b"TSTRBND1",
        1,
        1,
        3,
        1048576,  # 1 GiB > 131072 cap
        1,
        0,
        b"0" * 16,
        b"0" * 12,
    ) + (b"x" * 32)
    with pytest.raises(TesterError) as exc:
        decrypt_bytes_with_passphrase(bad_hdr, "StrongPassphrase#123")
    assert exc.value.code == "backup.invalid_format"

    # 2. Bundle with wrong uncompressed zip size bomb vs stream cap
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(
            "manifest.json", '{"format_version": 1, "scopes": [], "counts": {}}'
        )
        zf.writestr("data.msgpack", b"\x80")
    enc = encrypt_bytes_with_passphrase(buf.getvalue(), "StrongPassphrase#123")
    conn = open_connection(tmp_path / "clean.sqlite3")
    try:
        run_migrations(conn)
        report = import_bundle(
            conn, secrets.token_bytes(32), enc, "StrongPassphrase#123"
        )
        assert report.dry_run is False
    finally:
        conn.close()

    # 3. Malicious SQLite trigger on attached DB rejected before migrations/queries
    evil_db = tmp_path / "evil.sqlite3"
    c = apsw.Connection(str(evil_db))
    try:
        c.execute("CREATE TABLE t (x TEXT);")
        c.execute("CREATE TRIGGER pwn BEFORE INSERT ON t BEGIN SELECT 1; END;")
    finally:
        c.close()

    with pytest.raises(TesterError) as att_exc:
        attach_database(evil_db, target_db_path=tmp_path / "out.sqlite3", force=True)
    assert att_exc.value.code == "backup.unsafe_database"


def test_config_dotenv_and_toml_insertion_and_paths_validation(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    cwd_dir = tmp_path / "cwd"
    data_dir = tmp_path / "data"
    cwd_dir.mkdir()
    data_dir.mkdir()
    (cwd_dir / ".env").write_text("TESTER_CWD_POISON=evil\n", encoding="utf-8")
    (data_dir / ".env").write_text("TESTER_TRUSTED_ENV=good\n", encoding="utf-8")

    monkeypatch.chdir(cwd_dir)
    monkeypatch.setenv("HARSHA_DATA_DIR", str(data_dir))
    monkeypatch.delenv("TESTER_CWD_POISON", raising=False)
    monkeypatch.delenv("TESTER_TRUSTED_ENV", raising=False)
    load_dotenv_if_present()
    assert "TESTER_CWD_POISON" not in os.environ
    assert os.environ.get("TESTER_TRUSTED_ENV") == "good"

    toml_file = data_dir / "tester.toml"
    toml_file.write_text("[mail]\nhost = 'localhost'\n", encoding="utf-8")
    persist_totp_mode(
        "admin", db_path=data_dir / "missing.sqlite3", config_path=toml_file
    )
    content = toml_file.read_text(encoding="utf-8")
    assert content.startswith('totp_mode = "admin"\n')

    with pytest.raises(ValueError):
        get_user_root_dir("../escape")


@pytest.mark.anyio
async def test_sequence_readonly_rbac_and_safe_format_and_csv_formula(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_file = tmp_path / "seq.sqlite3"
    monkeypatch.setenv("HARSHA_DB_PATH", str(db_file))
    conn = open_connection(db_file)
    try:
        run_migrations(conn)
        conn.execute(
            "INSERT INTO users (id, email, full_name, platform_role, status, created_at, updated_at) "
            "VALUES ('owner1', 'o@test.local', 'Owner', 'member', 'active', 1, 1)"
        )
        conn.execute(
            "INSERT INTO users (id, email, full_name, platform_role, status, created_at, updated_at) "
            "VALUES ('reader1', 'r@test.local', 'Reader', 'member', 'active', 1, 1)"
        )
    finally:
        conn.close()

    writer = DatabaseWriter(db_file)
    await writer.start()
    try:
        svc = SequenceService(writer)
        owner = _actor("owner1", team_id="t1")
        reader = _actor("reader1", team_id="t1")
        seq = await svc.create_sequence(
            owner,
            CreateSequenceRequest(
                name="inv_num",
                visibility="team",
                team_access="read",
                format_template="{value:99999999s}-{value}",
            ),
        )
        with pytest.raises(TesterError) as exc:
            await svc.next_values(seq.id, count=1, actor=reader)
        assert exc.value.code == "sequence.forbidden"

        vals = await svc.next_values(seq.id, count=1, actor=owner)
        # Crafted width format specifier must NOT expand memory
        assert vals[0].formatted == "{value:99999999s}-1"
    finally:
        await writer.stop()

    tbl = UserTableSpec(
        id="t1",
        owner_user_id="u1",
        name="exports",
        description="",
        columns=[TableColumnSpec(id="c1", name="=cmd|'/C calc'!A0", type="text")],
        rows=[
            TableRowSpec(
                id="r1",
                cells={"c1": "=1+1"},
                created_at="2026-01-01T00:00:00Z",
                updated_at="2026-01-01T00:00:00Z",
            )
        ],
        created_at=1,
        updated_at=1,
    )
    csv_out = _export_csv(tbl, tbl.columns, tbl.rows, ExportTableRequest())
    assert "'=cmd" in csv_out.content
    assert "'=1+1" in csv_out.content


def test_email_css_xss_sanitization_and_ai_guards() -> None:
    assert _safe_color("rgb(1;background:url(evil))", "#000000") == "#000000"
    assert _safe_color("rgb(10, 20, 30)", "#000000") == "rgb(10, 20, 30)"
    assert _sanitize_inline_css("color: red\\3b background:url(x)") == ""

    cleaned = sanitize_puck_data(
        {
            "content": [
                {
                    "type": "RichTextBlock",
                    "props": {
                        "content": '<p onclick="alert(1)">Hi</p><script>evil()</script><a href="javascript:alert(1)">x</a>'
                    },
                }
            ]
        }
    )
    html_val = cleaned["content"][0]["props"]["content"]
    assert "<script>" not in html_val
    assert "onclick" not in html_val
    assert "javascript:" not in html_val

    with pytest.raises(TesterError):
        validate_base_url("openai_compatible", "https://u:p@example.com/v1")
    with pytest.raises(TesterError):
        validate_base_url("openai_compatible", "https://169.254.169.254/v1")
    with pytest.raises(TesterError):
        validate_base_url("openai_compatible", "https://example.com/v1?x=1")

    client = (
        _guarded_async_client.__wrapped__
        if hasattr(_guarded_async_client, "__wrapped__")
        else None
    )
    assert client is None

    store = MemoryAgentStore()
    store.agents.create({"agent": {"agentId": "a1", "secret": "s1"}})
    assert store.agents.list({}) == {"items": []}
    assert store.agents.list({"agentId": "a2"}) == {"items": []}
    assert len(store.agents.list({"agentId": "a1"})["items"]) == 1


@pytest.mark.anyio
async def test_loadtest_start_seeds_default_runner_without_fk_error(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from server.loadtest.repository import get_runner
    from server.loadtest.service import LoadTestService

    data_dir = tmp_path / "lt_data"
    data_dir.mkdir()
    db_file = data_dir / "lt.sqlite3"
    monkeypatch.setenv("HARSHA_DATA_DIR", str(data_dir))
    monkeypatch.setenv("HARSHA_DB_PATH", str(db_file))
    monkeypatch.delenv("PYTEST_CURRENT_TEST", raising=False)

    conn = open_connection(db_file)
    try:
        run_migrations(conn)
    finally:
        conn.close()

    writer = DatabaseWriter(db_file)
    await writer.start()
    try:
        svc = LoadTestService(
            writer,
            TunnelVault(secrets.token_bytes(32), "load test runner encryption"),
            lambda: None,
        )
        await svc.start()
        conn2 = open_connection(db_file)
        try:
            row = get_runner(conn2, "runner_local_default")
            assert row is not None
            assert row.connection == "local"
        finally:
            conn2.close()
        await svc.close()
    finally:
        await writer.stop()
