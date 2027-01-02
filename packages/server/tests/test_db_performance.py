"""Tests for SQLite storage compression, hygiene, threaded writer, scoped blobs, and incremental writes."""

from __future__ import annotations

import asyncio
import os
import struct
import time
from compression import zstd
from pathlib import Path

import apsw
import msgspec
import pytest

from server.database.blob_store import ScopedBlobStore, add_blob_ref, remove_blob_ref
from server.database.connection import (
    DEFAULT_JOURNAL_SIZE_LIMIT_BYTES,
    open_connection,
)
from server.database.history_store import (
    backfill_history_from_main,
    open_history_connection,
)
from server.database.maintenance import compact_database, run_maintenance_tick
from server.database.writer import DatabaseWriter
from server.tunnels.vault import _ZSTD_HEADER, _ZSTD_MAGIC, TunnelVault, unpack_payload


class _SamplePayload(msgspec.Struct, frozen=True):
    body: str
    headers: list[tuple[str, str]] = []


def test_vault_compression_roundtrip_and_legacy_compat(monkeypatch: pytest.MonkeyPatch) -> None:
    key = os.urandom(32)
    vault = TunnelVault(key, "test vault")

    # Compressible payload shrinks drastically when compress=True
    big_text = ("<html><body>" + ("Hello Harsha SQLite! " * 200) + "</body></html>") * 10
    payload = _SamplePayload(body=big_text, headers=[("content-type", "text/html")])

    raw_sealed = vault.seal(payload, table="t", row_id="r1", purpose="p", compress=False)
    z_sealed = vault.seal(payload, table="t", row_id="r1", purpose="p", compress=True)
    assert len(z_sealed) < len(raw_sealed) * 0.15  # >85% smaller

    # Both legacy raw and compressed envelopes open identically
    assert vault.open(raw_sealed, _SamplePayload, table="t", row_id="r1", purpose="p", key_version=1) == payload
    assert vault.open(z_sealed, _SamplePayload, table="t", row_id="r1", purpose="p", key_version=1) == payload

    # Incompressible random bytes stay raw (never bloat)
    incompressible = os.urandom(4096)
    inc_sealed = vault.seal_bytes(incompressible, aad=b"aad", compress=True)
    assert vault.open_bytes(inc_sealed, aad=b"aad") == incompressible
    assert len(inc_sealed) == 12 + 16 + len(incompressible)

    # Kill-switch disables compression
    monkeypatch.setenv("HARSHA_VAULT_COMPRESS", "0")
    off_sealed = vault.seal(payload, table="t", row_id="r1", purpose="p", compress=True)
    assert len(off_sealed) == len(raw_sealed)


def test_vault_decompression_bomb_and_header_guards() -> None:
    # Oversized expected_len header rejected immediately
    fake_header = _ZSTD_HEADER.pack(_ZSTD_MAGIC, 50 * 1024 * 1024) + zstd.compress(b"x")
    with pytest.raises(ValueError, match="exceeds limit"):
        unpack_payload(fake_header, max_decompressed_bytes=1024)

    # Truncated magic header rejected
    with pytest.raises(ValueError, match="truncated"):
        unpack_payload(_ZSTD_MAGIC + b"\x01\x02")

    # Mismatched uncompressed length rejected
    bad_len = _ZSTD_HEADER.pack(_ZSTD_MAGIC, 999) + zstd.compress(b"short")
    with pytest.raises(ValueError, match="mismatch"):
        unpack_payload(bad_len, max_decompressed_bytes=4096)


def test_new_db_pragmas_and_compact_database(tmp_path: Path) -> None:
    db_path = tmp_path / "fresh.sqlite3"
    conn = open_connection(db_path, role="write")
    try:
        assert int(conn.execute("PRAGMA auto_vacuum;").fetchone()[0]) == 2  # INCREMENTAL
        assert int(conn.execute("PRAGMA journal_size_limit;").fetchone()[0]) == DEFAULT_JOURNAL_SIZE_LIMIT_BYTES
        conn.execute("CREATE TABLE items (id INTEGER PRIMARY KEY, val TEXT)")
        conn.executemany("INSERT INTO items (val) VALUES (?)", [("x" * 2000,) for _ in range(200)])
    finally:
        conn.close()

    # Create a legacy auto_vacuum=0 DB and verify compact_database upgrades safely with backup
    legacy_path = tmp_path / "legacy.sqlite3"
    lconn = apsw.Connection(str(legacy_path))
    try:
        lconn.execute("PRAGMA auto_vacuum = NONE;")
        lconn.execute("CREATE TABLE items (id INTEGER PRIMARY KEY, val TEXT)")
        lconn.executemany("INSERT INTO items (val) VALUES (?)", [("y" * 2000,) for _ in range(150)])
        lconn.execute("DELETE FROM items WHERE id > 10")
    finally:
        lconn.close()

    result = compact_database(legacy_path, backup_dir=tmp_path / "backups")
    assert result["compacted"] is True
    assert Path(result["backup_path"]).is_file()
    assert result["size_after"] < result["size_before"]

    check = open_connection(legacy_path, role="read")
    try:
        assert int(check.execute("PRAGMA auto_vacuum;").fetchone()[0]) == 2
        assert int(check.execute("SELECT COUNT(*) FROM items").fetchone()[0]) == 10
    finally:
        check.close()


def test_maintenance_tick_prunes_old_audit_and_sessions(tmp_path: Path) -> None:
    db_path = tmp_path / "maint.sqlite3"
    conn = open_connection(db_path, role="write")
    try:
        now_ms = int(time.time() * 1000)
        old_ms = now_ms - (45 * 86_400_000)
        conn.execute("CREATE TABLE audit_events (id TEXT PRIMARY KEY, occurred_at INTEGER NOT NULL)")
        conn.execute("INSERT INTO audit_events VALUES ('old', ?), ('new', ?)", (old_ms, now_ms))
        conn.execute(
            "CREATE TABLE sessions (id TEXT PRIMARY KEY, expires_at INTEGER NOT NULL, revoked_at INTEGER)"
        )
        conn.execute("INSERT INTO sessions VALUES ('exp', ?, NULL), ('live', ?, NULL)", (old_ms, now_ms + 60_000))
        conn.execute("CREATE TABLE auth_attempts (id INTEGER PRIMARY KEY, attempted_at INTEGER NOT NULL)")
        conn.execute("INSERT INTO auth_attempts (attempted_at) VALUES (?), (?)", (old_ms, now_ms))

        report = run_maintenance_tick(conn, audit_retention_days=30)
        assert report.audit_events_pruned == 1
        assert report.sessions_pruned == 1
        assert report.auth_attempts_pruned == 1
        assert int(conn.execute("SELECT COUNT(*) FROM audit_events").fetchone()[0]) == 1
        assert int(conn.execute("SELECT COUNT(*) FROM sessions").fetchone()[0]) == 1
    finally:
        conn.close()


def test_threaded_writer_savepoint_isolation(tmp_path: Path) -> None:
    async def _run() -> None:
        db_path = tmp_path / "writer.sqlite3"
        writer = DatabaseWriter(db_path, migrate_fn=None)
        await writer.start()
        try:
            await writer.execute_write(
                lambda c: c.execute("CREATE TABLE kv (k INTEGER PRIMARY KEY, v TEXT NOT NULL)")
            )

            async def _write_one(i: int) -> int:
                def _fn(c: apsw.Connection) -> int:
                    if i % 5 == 0:
                        c.execute("INSERT INTO kv (k, v) VALUES (?, ?)", (i, "partial"))
                        raise RuntimeError(f"boom-{i}")
                    c.execute("INSERT INTO kv (k, v) VALUES (?, ?)", (i, f"ok-{i}"))
                    return i

                return await writer.execute_write(_fn)

            results = await asyncio.gather(*[_write_one(i) for i in range(50)], return_exceptions=True)
            errors = [r for r in results if isinstance(r, RuntimeError)]
            ok = [r for r in results if isinstance(r, int)]
            assert len(errors) == 10
            assert len(ok) == 40

            conn = open_connection(db_path, role="read")
            try:
                assert int(conn.execute("SELECT COUNT(*) FROM kv").fetchone()[0]) == 40
            finally:
                conn.close()
        finally:
            await writer.stop()

    asyncio.run(_run())


def test_scoped_blob_store_dedup_isolation_and_gc(tmp_path: Path) -> None:
    key = os.urandom(32)
    store = ScopedBlobStore(key, root_dir=tmp_path / "blobs")
    body = (b'{"hello":"world","data":"' + b"A" * 10000 + b'"}')

    # Same user deduplicates to 1 compressed file
    id1, size1 = store.put("user_a", body)
    id2, size2 = store.put("user_a", body)
    assert id1 == id2
    assert size1 == size2
    assert size1 < 512  # >95% compression
    assert store.get("user_a", id1) == body

    # Different user gets distinct HMAC-scoped ID (zero cross-user oracle)
    id_b, _ = store.put("user_b", body)
    assert id_b != id1

    # Cross-scope decryption fails authentication
    with pytest.raises(ValueError, match="authentication"):
        store.get("user_b", id1)

    # Path traversal rejected
    with pytest.raises(ValueError, match="Invalid blob ID"):
        store.get("user_a", "../../etc/passwd")

    # Refcount GC deletes only unreferenced expired blobs
    conn = open_connection(tmp_path / "refs.sqlite3", role="write")
    try:
        conn.execute(
            "CREATE TABLE blob_refs (blob_id TEXT, owner_scope TEXT, ref_type TEXT, ref_id TEXT, created_at INTEGER)"
        )
        add_blob_ref(conn, blob_id=id1, owner_scope="user_a", ref_type="req", ref_id="1")
        assert store.delete_unreferenced(conn, grace_seconds=0) == 1  # id_b deleted
        assert store.exists(id1)
        assert not store.exists(id_b)
        remove_blob_ref(conn, ref_type="req", ref_id="1")
        assert store.delete_unreferenced(conn, grace_seconds=0) == 1
        assert not store.exists(id1)
    finally:
        conn.close()


def test_history_backfill_is_idempotent(tmp_path: Path) -> None:
    main_conn = open_connection(tmp_path / "main.sqlite3", role="write")
    hist_conn = open_history_connection(tmp_path / "history.sqlite3")
    try:
        main_conn.execute(
            """
            CREATE TABLE api_client_history (
              id TEXT PRIMARY KEY, user_id TEXT, collection_id TEXT, request_id TEXT,
              method TEXT, url TEXT, status INTEGER, duration_ms INTEGER, size_bytes INTEGER,
              error_code TEXT, detail_encrypted BLOB, key_version INTEGER, created_at INTEGER
            )
            """
        )
        main_conn.execute(
            "INSERT INTO api_client_history VALUES ('h1','u1',NULL,NULL,'GET','https://x',200,10,5,NULL,X'0102',1,100)"
        )
        backfill_history_from_main(main_conn, hist_conn)
        backfill_history_from_main(main_conn, hist_conn)
        assert int(hist_conn.execute("SELECT COUNT(*) FROM api_client_history").fetchone()[0]) == 1
    finally:
        hist_conn.close()
        main_conn.close()
