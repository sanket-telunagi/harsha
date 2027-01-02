"""SQLite maintenance, incremental vacuum, audit retention, and safe backup-gated compaction."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import os
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import apsw

from server.database.connection import open_connection, reset_read_connections
from server.paths import get_data_dir

logger = logging.getLogger(__name__)

DEFAULT_MAINTENANCE_INTERVAL_SECONDS = 15 * 60
DEFAULT_AUDIT_RETENTION_DAYS = 30
DEFAULT_AUTH_ATTEMPTS_RETENTION_DAYS = 7
_PRUNE_BATCH_SIZE = 5000
_INCREMENTAL_VACUUM_PAGES = 200
_COMPACT_FREELIST_RATIO = 0.25


def _audit_retention_days() -> int:
    raw = os.environ.get("HARSHA_AUDIT_RETENTION_DAYS") or os.environ.get(
        "TESTER_AUDIT_RETENTION_DAYS"
    )
    if raw:
        try:
            return max(1, min(3650, int(raw)))
        except ValueError:
            pass
    return DEFAULT_AUDIT_RETENTION_DAYS


@dataclass(frozen=True)
class MaintenanceReport:
    audit_events_pruned: int = 0
    sessions_pruned: int = 0
    auth_attempts_pruned: int = 0
    incremental_vacuum_pages: int = 0
    checkpoint_busy: int = 0
    checkpoint_log: int = 0
    checkpoint_checkpointed: int = 0


def _table_exists(conn: apsw.Connection, table: str) -> bool:
    row = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
        (table,),
    ).fetchone()
    return row is not None


def run_maintenance_tick(
    conn: apsw.Connection,
    *,
    audit_retention_days: int | None = None,
    auth_attempts_retention_days: int = DEFAULT_AUTH_ATTEMPTS_RETENTION_DAYS,
    incremental_vacuum_pages: int = _INCREMENTAL_VACUUM_PAGES,
) -> MaintenanceReport:
    """Run one bounded, lock-friendly maintenance pass on the primary DB connection."""
    now_ms = int(time.time() * 1000)
    retention_days = (
        audit_retention_days
        if audit_retention_days is not None
        else _audit_retention_days()
    )
    audit_cutoff = now_ms - (max(1, retention_days) * 86_400_000)
    auth_cutoff = now_ms - (max(1, auth_attempts_retention_days) * 86_400_000)

    audit_pruned = 0
    sessions_pruned = 0
    auth_pruned = 0
    vac_pages = 0

    with conn:
        if _table_exists(conn, "audit_events"):
            conn.execute(
                """
                DELETE FROM audit_events
                WHERE rowid IN (
                    SELECT rowid FROM audit_events
                    WHERE occurred_at < ?
                    LIMIT ?
                )
                """,
                (audit_cutoff, _PRUNE_BATCH_SIZE),
            )
            audit_pruned = conn.changes()

        if _table_exists(conn, "sessions"):
            conn.execute(
                """
                DELETE FROM sessions
                WHERE rowid IN (
                    SELECT rowid FROM sessions
                    WHERE (expires_at < ? OR (revoked_at IS NOT NULL AND revoked_at < ?))
                    LIMIT ?
                )
                """,
                (now_ms, auth_cutoff, _PRUNE_BATCH_SIZE),
            )
            sessions_pruned = conn.changes()

        if _table_exists(conn, "auth_attempts"):
            conn.execute(
                """
                DELETE FROM auth_attempts
                WHERE rowid IN (
                    SELECT rowid FROM auth_attempts
                    WHERE attempted_at < ?
                    LIMIT ?
                )
                """,
                (auth_cutoff, _PRUNE_BATCH_SIZE),
            )
            auth_pruned = conn.changes()

    # Reclaim freed pages without full VACUUM when auto_vacuum = INCREMENTAL (2).
    with contextlib.suppress(apsw.Error):
        av_row = conn.execute("PRAGMA auto_vacuum;").fetchone()
        free_row = conn.execute("PRAGMA freelist_count;").fetchone()
        auto_vacuum = int(av_row[0]) if av_row else 0
        freelist = int(free_row[0]) if free_row else 0
        if auto_vacuum == 2 and freelist > incremental_vacuum_pages:
            conn.execute(f"PRAGMA incremental_vacuum({int(incremental_vacuum_pages)});")
            after_row = conn.execute("PRAGMA freelist_count;").fetchone()
            after_free = int(after_row[0]) if after_row else 0
            vac_pages = max(0, freelist - after_free)

    cp_busy = 0
    cp_log = 0
    cp_done = 0
    with contextlib.suppress(apsw.Error):
        cp_row = conn.execute("PRAGMA wal_checkpoint(PASSIVE);").fetchone()
        if cp_row is not None:
            cp_busy, cp_log, cp_done = int(cp_row[0]), int(cp_row[1]), int(cp_row[2])

    with contextlib.suppress(apsw.Error):
        conn.execute("PRAGMA optimize;")

    return MaintenanceReport(
        audit_events_pruned=audit_pruned,
        sessions_pruned=sessions_pruned,
        auth_attempts_pruned=auth_pruned,
        incremental_vacuum_pages=vac_pages,
        checkpoint_busy=cp_busy,
        checkpoint_log=cp_log,
        checkpoint_checkpointed=cp_done,
    )


def backup_and_verify(db_path: Path, backup_dir: Path | None = None) -> Path:
    """Create an online SQLite backup and verify it with PRAGMA quick_check."""
    target_dir = backup_dir or (get_data_dir() / "backups")
    target_dir.mkdir(parents=True, exist_ok=True)
    ts = time.strftime("%Y%m%d-%H%M%S", time.gmtime())
    backup_path = target_dir / f"{db_path.stem}-pre-compact-{ts}.sqlite3"

    src = open_connection(db_path, role="read")
    dst = apsw.Connection(str(backup_path))
    try:
        with dst.backup("main", src, "main") as b:
            while not b.done:
                b.step(100)
        chk = dst.execute("PRAGMA quick_check;").fetchone()
        if chk is None or str(chk[0]).lower() != "ok":
            raise RuntimeError(
                f"Backup integrity check failed for {backup_path}: {chk}"
            )
    except Exception:
        with contextlib.suppress(OSError):
            backup_path.unlink(missing_ok=True)
        raise
    finally:
        dst.close()
        src.close()
    return backup_path


def compact_database(
    db_path: Path,
    *,
    force: bool = False,
    backup_dir: Path | None = None,
) -> dict[str, Any]:
    """Backup-gated conversion to auto_vacuum=INCREMENTAL and VACUUM when warranted."""
    size_before = _db_total_bytes(db_path)
    conn = open_connection(db_path, role="write")
    try:
        av_row = conn.execute("PRAGMA auto_vacuum;").fetchone()
        pc_row = conn.execute("PRAGMA page_count;").fetchone()
        fl_row = conn.execute("PRAGMA freelist_count;").fetchone()
        auto_vacuum = int(av_row[0]) if av_row else 0
        page_count = max(1, int(pc_row[0]) if pc_row else 1)
        freelist = int(fl_row[0]) if fl_row else 0
        ratio = freelist / page_count

        if not force and auto_vacuum == 2 and ratio < _COMPACT_FREELIST_RATIO:
            return {
                "compacted": False,
                "reason": "already_compact",
                "auto_vacuum": auto_vacuum,
                "freelist_ratio": round(ratio, 4),
                "size_before": size_before,
                "size_after": size_before,
                "backup_path": None,
            }

        backup_path = backup_and_verify(db_path, backup_dir=backup_dir)
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE);")
        if auto_vacuum != 2:
            conn.execute("PRAGMA auto_vacuum = INCREMENTAL;")
        conn.execute("VACUUM;")
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE);")
        conn.execute("PRAGMA optimize;")
        chk = conn.execute("PRAGMA quick_check;").fetchone()
        if chk is None or str(chk[0]).lower() != "ok":
            raise RuntimeError(f"Post-VACUUM quick_check failed: {chk}")
    finally:
        conn.close()

    reset_read_connections()
    size_after = _db_total_bytes(db_path)
    return {
        "compacted": True,
        "reason": "forced" if force else "upgraded_or_fragmented",
        "auto_vacuum": 2,
        "freelist_ratio_before": round(ratio, 4),
        "size_before": size_before,
        "size_after": size_after,
        "backup_path": str(backup_path),
    }


def _db_total_bytes(db_path: Path) -> int:
    total = 0
    for suffix in ("", "-wal", "-shm"):
        p = Path(f"{db_path}{suffix}")
        if p.is_file():
            with contextlib.suppress(OSError):
                total += p.stat().st_size
    return total


class DatabaseMaintenanceLoop:
    """Periodic background maintenance executed safely through DatabaseWriter."""

    def __init__(
        self,
        writer: Any,
        *,
        interval_seconds: float = DEFAULT_MAINTENANCE_INTERVAL_SECONDS,
    ) -> None:
        self._writer = writer
        self._interval = max(60.0, float(interval_seconds))
        self._stop_event = asyncio.Event()
        self._task: asyncio.Task[None] | None = None

    async def start(self) -> None:
        if self._task is not None:
            return
        self._stop_event.clear()
        self._task = asyncio.create_task(self._run(), name="db-maintenance")

    async def _run(self) -> None:
        while not self._stop_event.is_set():
            try:
                await asyncio.wait_for(self._stop_event.wait(), timeout=self._interval)
                break
            except TimeoutError:
                pass
            try:
                report = await self._writer.execute_write(run_maintenance_tick)
                if (
                    report.audit_events_pruned
                    or report.sessions_pruned
                    or report.incremental_vacuum_pages
                ):
                    logger.info(
                        "DB maintenance: pruned audits=%d sessions=%d auth=%d, reclaimed_pages=%d, wal=%d/%d",
                        report.audit_events_pruned,
                        report.sessions_pruned,
                        report.auth_attempts_pruned,
                        report.incremental_vacuum_pages,
                        report.checkpoint_checkpointed,
                        report.checkpoint_log,
                    )
            except Exception:
                logger.exception("Periodic database maintenance failed")

    async def stop(self) -> None:
        self._stop_event.set()
        if self._task is not None:
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await self._task
            self._task = None
