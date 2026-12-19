"""Online SQLite snapshot and database attach / migration helpers."""

from __future__ import annotations

import contextlib
import os
import shutil
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path

import apsw

from server.backup.rekey import (
    RekeySummary,
    rekey_database,
    set_active_data_key,
    verify_data_key,
)
from server.database.connection import open_connection
from server.database.migrate import run_migrations
from server.errors import TesterError
from server.paths import get_db_path
from server.security.keys import get_or_create_data_key


@dataclass(frozen=True)
class AttachResult:
    target_db_path: Path
    backup_path: Path | None
    rekeyed: bool
    rekey_summary: RekeySummary | None
    migrations_applied: int


def _restrict_permissions(path: Path) -> None:
    if os.name != "nt":
        with contextlib.suppress(OSError):
            os.chmod(path, 0o600)


def _harden_sqlite_conn(conn: apsw.Connection) -> None:
    conn.execute("PRAGMA trusted_schema = OFF;")
    if hasattr(conn, "config") and hasattr(apsw, "SQLITE_DBCONFIG_DEFENSIVE"):
        with contextlib.suppress(apsw.Error):
            conn.config(apsw.SQLITE_DBCONFIG_DEFENSIVE, 1)


_BUILTIN_MIGRATION_TRIGGERS: dict[str, str] = {
    "chk_team_members_role_insert": (
        "CREATE TRIGGER chk_team_members_role_insert BEFORE INSERT ON team_members "
        "BEGIN SELECT CASE WHEN NEW.role NOT IN ('owner', 'editor', 'member') "
        "THEN RAISE(ABORT, 'invalid team role: must be owner, editor, or member') END; END"
    ),
    "chk_team_members_role_update": (
        "CREATE TRIGGER chk_team_members_role_update BEFORE UPDATE OF role ON team_members "
        "BEGIN SELECT CASE WHEN NEW.role NOT IN ('owner', 'editor', 'member') "
        "THEN RAISE(ABORT, 'invalid team role: must be owner, editor, or member') END; END"
    ),
}


def _normalize_sql_ws(sql: str) -> str:
    return " ".join(sql.split()).strip().rstrip(";").upper()


def _validate_untrusted_sqlite(conn: apsw.Connection) -> None:
    _harden_sqlite_conn(conn)
    try:
        integrity_rows = conn.execute("PRAGMA integrity_check;").fetchall()
    except apsw.Error as exc:
        raise TesterError(
            "backup.corrupt_database",
            f"Source database integrity check failed: {exc}",
            400,
        ) from exc
    if integrity_rows != [("ok",)]:
        raise TesterError(
            "backup.corrupt_database",
            "Source database failed SQLite integrity_check.",
            400,
        )
    objects = conn.execute(
        "SELECT type, name, COALESCE(sql, '') FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'"
    ).fetchall()
    for obj_type_raw, obj_name_raw, obj_sql_raw in objects:
        obj_type = str(obj_type_raw).lower()
        obj_name = str(obj_name_raw)
        obj_sql = str(obj_sql_raw).upper()
        if obj_type == "trigger":
            expected = _BUILTIN_MIGRATION_TRIGGERS.get(obj_name)
            actual = _normalize_sql_ws(str(obj_sql_raw)).replace(
                "CREATE TRIGGER IF NOT EXISTS ", "CREATE TRIGGER ", 1
            )
            if expected is None or actual != _normalize_sql_ws(expected):
                raise TesterError(
                    "backup.unsafe_database",
                    f"Attached database contains disallowed SQLite trigger '{obj_name}'.",
                    400,
                )
            continue
        if obj_type == "view":
            raise TesterError(
                "backup.unsafe_database",
                f"Attached database contains disallowed SQLite view '{obj_name}'.",
                400,
            )
        if obj_type == "table" and "VIRTUAL TABLE" in obj_sql:
            raise TesterError(
                "backup.unsafe_database",
                f"Attached database contains disallowed virtual table '{obj_name}'.",
                400,
            )
        if obj_name == "schema_migrations" and obj_type != "table":
            raise TesterError(
                "backup.unsafe_database",
                "Attached database has an invalid schema_migrations object.",
                400,
            )


def snapshot_database(source_db_path: Path, dest_path: Path) -> Path:
    """Create a WAL-consistent SQLite backup of `source_db_path` at `dest_path`."""
    if not source_db_path.is_file():
        raise TesterError(
            "backup.not_found", f"Database file not found: {source_db_path}", 404
        )
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(
        prefix=".tester-snap-", suffix=".sqlite3", dir=str(dest_path.parent)
    )
    os.close(fd)
    tmp_path = Path(tmp_name)
    try:
        src = apsw.Connection(str(source_db_path), flags=apsw.SQLITE_OPEN_READONLY)
        try:
            _harden_sqlite_conn(src)
            src.execute("PRAGMA busy_timeout = 5000;")
            dst = apsw.Connection(str(tmp_path))
            try:
                _harden_sqlite_conn(dst)
                with dst.backup("main", src, "main") as backup:
                    while not backup.done:
                        backup.step(256)
            finally:
                dst.close()
        finally:
            src.close()
        _restrict_permissions(tmp_path)
        os.replace(tmp_path, dest_path)
        _restrict_permissions(dest_path)
        return dest_path
    finally:
        for p in (tmp_path, Path(f"{tmp_path}-wal"), Path(f"{tmp_path}-shm")):
            if p.exists():
                with contextlib.suppress(OSError):
                    p.unlink()


def _is_initialized_db(db_path: Path) -> bool:
    if not db_path.is_file():
        return False
    try:
        conn = apsw.Connection(str(db_path), flags=apsw.SQLITE_OPEN_READONLY)
        try:
            _harden_sqlite_conn(conn)
            row = conn.execute(
                "SELECT initialized_at FROM installation WHERE id = 1"
            ).fetchone()
            return bool(row and row[0] is not None)
        finally:
            conn.close()
    except apsw.Error:
        return False


def attach_database(
    source_db_path: Path,
    *,
    target_db_path: Path | None = None,
    source_key: bytes | None = None,
    rekey: bool = True,
    force: bool = False,
) -> AttachResult:
    """Attach an existing Tester SQLite database cleanly into the active instance.

    Verifies SQLite integrity and vault decryption, runs any pending migrations on a
    staged snapshot, optionally re-keys all encrypted rows into the target key, and
    atomically replaces `target_db_path` (creating a safety backup if needed).
    """
    source = source_db_path.resolve()
    target = (target_db_path or get_db_path()).resolve()
    if not source.is_file():
        raise TesterError(
            "backup.not_found", f"Source database file not found: {source}", 404
        )
    if source == target:
        raise TesterError(
            "backup.invalid_request",
            "Source and target database paths are the same file.",
            400,
        )

    if _is_initialized_db(target) and not force:
        raise TesterError(
            "backup.target_exists",
            f"Target database {target} is already initialized. Pass force=True (--force) to replace it (a backup will be saved).",
            409,
        )

    target.parent.mkdir(parents=True, exist_ok=True)
    fd, stage_name = tempfile.mkstemp(
        prefix=".tester-attach-", suffix=".sqlite3", dir=str(target.parent)
    )
    os.close(fd)
    stage_path = Path(stage_name)
    backup_path: Path | None = None

    try:
        snapshot_database(source, stage_path)
        stage_conn = open_connection(stage_path)
        try:
            _validate_untrusted_sqlite(stage_conn)
            has_mig = (
                stage_conn.execute(
                    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='schema_migrations'"
                ).fetchone()
                is not None
            )
            if has_mig:
                ver_before_row = stage_conn.execute(
                    "SELECT COALESCE(MAX(version), 0) FROM schema_migrations"
                ).fetchone()
                ver_before = int(ver_before_row[0]) if ver_before_row else 0
            else:
                ver_before = 0
            run_migrations(stage_conn)
            ver_after_row = stage_conn.execute(
                "SELECT COALESCE(MAX(version), 0) FROM schema_migrations"
            ).fetchone()
            ver_after = int(ver_after_row[0]) if ver_after_row else 0
            effective_source_key = (
                source_key if source_key is not None else get_or_create_data_key()
            )
            check = verify_data_key(stage_conn, effective_source_key)
            if not check.ok:
                raise TesterError(
                    "backup.key_mismatch",
                    f"Provided data key could not decrypt {check.failed_rows} encrypted rows in {source.name}. Supply the matching source key file/passphrase.",
                    400,
                )

            rekey_summary: RekeySummary | None = None
            if rekey:
                target_key = get_or_create_data_key()
                rekey_summary = rekey_database(
                    stage_conn, effective_source_key, target_key
                )
            with contextlib.suppress(apsw.Error):
                stage_conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        finally:
            stage_conn.close()

        for side in (Path(f"{stage_path}-wal"), Path(f"{stage_path}-shm")):
            if side.exists():
                with contextlib.suppress(OSError):
                    side.unlink()

        if target.is_file():
            backup_path = target.with_name(f"{target.name}.{int(time.time())}.bak")
            snapshot_database(target, backup_path)

        for side in (Path(f"{target}-wal"), Path(f"{target}-shm")):
            if side.exists():
                try:
                    side.unlink()
                except OSError as exc:
                    raise TesterError(
                        "backup.target_locked",
                        f"Could not remove SQLite sidecar '{side.name}' before replacing target database: {exc}",
                        409,
                    ) from exc

        shutil.move(str(stage_path), str(target))
        _restrict_permissions(target)
        if not rekey:
            try:
                set_active_data_key(effective_source_key)
            except Exception:
                if backup_path is not None and backup_path.is_file():
                    with contextlib.suppress(Exception):
                        snapshot_database(backup_path, target)
                raise
        return AttachResult(
            target_db_path=target,
            backup_path=backup_path,
            rekeyed=rekey,
            rekey_summary=rekey_summary,
            migrations_applied=max(0, ver_after - ver_before),
        )
    finally:
        for p in (stage_path, Path(f"{stage_path}-wal"), Path(f"{stage_path}-shm")):
            if p.exists():
                with contextlib.suppress(OSError):
                    p.unlink()
