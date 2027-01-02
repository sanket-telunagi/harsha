import contextlib
import os
import threading
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Literal

import apsw

_wal_lock = threading.Lock()
_initialized_wal_keys: set[tuple[str, int]] = set()
_thread_local = threading.local()
_STAT_TTL_S = 1.0
_stat_cache: dict[str, tuple[float, int]] = {}
_MAX_POOLED_DBS_PER_THREAD = 8

# 64 MB WAL cap keeps unbounded WAL growth in check on Windows & POSIX.
DEFAULT_JOURNAL_SIZE_LIMIT_BYTES = 64 * 1024 * 1024
DEFAULT_WAL_AUTOCHECKPOINT_PAGES = 1000


def _db_file_key(db_path: Path) -> tuple[str, int]:
    resolved = os.path.abspath(str(db_path))
    now = time.monotonic()
    with _wal_lock:
        cached = _stat_cache.get(resolved)
        if cached is not None and (now - cached[0]) < _STAT_TTL_S:
            return (resolved, cached[1])
    try:
        st = os.stat(resolved)
        ino = int(getattr(st, "st_ino", 0))
    except OSError:
        ino = 0
    with _wal_lock:
        if len(_stat_cache) > 512:
            _stat_cache.clear()
        _stat_cache[resolved] = (now, ino)
    return (resolved, ino)


def _apply_connection_pragmas(
    conn: apsw.Connection,
    *,
    ensure_wal: bool,
    role: Literal["read", "write"] = "write",
) -> None:
    cursor = conn.cursor()
    cursor.execute("PRAGMA trusted_schema = OFF;")
    if hasattr(conn, "config") and hasattr(apsw, "SQLITE_DBCONFIG_DEFENSIVE"):
        conn.config(apsw.SQLITE_DBCONFIG_DEFENSIVE, 1)
    if ensure_wal:
        # Must be set before the first table is created on a brand-new database.
        page_count_row = cursor.execute("PRAGMA page_count;").fetchone()
        if page_count_row is not None and int(page_count_row[0]) == 0:
            cursor.execute("PRAGMA auto_vacuum = INCREMENTAL;")
        cursor.execute("PRAGMA journal_mode = WAL;")
    cursor.execute("PRAGMA synchronous = NORMAL;")
    cursor.execute("PRAGMA foreign_keys = ON;")
    cursor.execute("PRAGMA busy_timeout = 5000;")
    cursor.execute("PRAGMA temp_store = MEMORY;")
    cursor.execute(f"PRAGMA wal_autocheckpoint = {DEFAULT_WAL_AUTOCHECKPOINT_PAGES};")
    cursor.execute(f"PRAGMA journal_size_limit = {DEFAULT_JOURNAL_SIZE_LIMIT_BYTES};")
    if role == "read":
        # 16 MB cache + 64 MB mmap per thread-local read connection (safe on Windows).
        cursor.execute("PRAGMA cache_size = -16000;")
        cursor.execute("PRAGMA mmap_size = 67108864;")
        cursor.execute("PRAGMA query_only = ON;")
    else:
        # 64 MB cache + 128 MB mmap for the single persistent writer connection.
        cursor.execute("PRAGMA cache_size = -64000;")
        cursor.execute("PRAGMA mmap_size = 134217728;")
    cursor.execute("PRAGMA threads = 4;")


def open_connection(
    db_path: Path, *, role: Literal["read", "write"] = "write"
) -> apsw.Connection:
    key = _db_file_key(db_path)
    need_wal = False
    with _wal_lock:
        if key not in _initialized_wal_keys:
            need_wal = True
    if need_wal:
        db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = apsw.Connection(str(db_path))
    _apply_connection_pragmas(conn, ensure_wal=need_wal, role=role)
    if need_wal:
        new_key = _db_file_key(db_path)
        with _wal_lock:
            _initialized_wal_keys.add(new_key)
    return conn


def _get_thread_pool() -> dict[str, tuple[int, apsw.Connection]]:
    pool = getattr(_thread_local, "read_conns", None)
    if pool is None:
        pool = {}
        _thread_local.read_conns = pool
    return pool


@contextlib.contextmanager
def borrow_read_connection(db_path: Path) -> Iterator[apsw.Connection]:
    """Borrow a thread-local cached SQLite read-only connection (re-opens if inode changes)."""
    resolved, ino = _db_file_key(db_path)
    pool = _get_thread_pool()
    entry = pool.get(resolved)
    conn: apsw.Connection | None = None
    if entry is not None:
        cached_ino, cached_conn = entry
        if cached_ino == ino and ino != 0:
            conn = cached_conn
        else:
            with contextlib.suppress(Exception):
                cached_conn.close()
            pool.pop(resolved, None)

    if conn is None:
        if len(pool) >= _MAX_POOLED_DBS_PER_THREAD:
            oldest_key = next(iter(pool))
            _, oldest_conn = pool.pop(oldest_key)
            with contextlib.suppress(Exception):
                oldest_conn.execute("PRAGMA optimize;")
            with contextlib.suppress(Exception):
                oldest_conn.close()
        conn = open_connection(db_path, role="read")
        _, current_ino = _db_file_key(db_path)
        pool[resolved] = (current_ino, conn)

    try:
        yield conn
    except apsw.Error:
        pool.pop(resolved, None)
        with contextlib.suppress(Exception):
            conn.close()
        raise


def reset_read_connections() -> None:
    """Close thread-local cached read connections (call after DB file swap/restore/VACUUM)."""
    pool = getattr(_thread_local, "read_conns", None)
    if pool:
        for _, conn in list(pool.values()):
            with contextlib.suppress(Exception):
                conn.execute("PRAGMA optimize;")
            with contextlib.suppress(Exception):
                conn.close()
        pool.clear()
    with _wal_lock:
        _initialized_wal_keys.clear()
        _stat_cache.clear()
