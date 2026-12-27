import re
import time
from pathlib import Path

import apsw

_FK_OFF_RE = re.compile(r"PRAGMA\s+foreign_keys\s*=\s*(OFF|0)\b", re.IGNORECASE)


def _discover_migrations() -> list[tuple[int, Path]]:
    migrations_dir = Path(__file__).parent / "migrations"
    if not migrations_dir.is_dir():
        from server.paths import get_bundle_dir

        migrations_dir = get_bundle_dir() / "server" / "database" / "migrations"
    found: list[tuple[int, Path]] = []
    for m_file in sorted(migrations_dir.glob("*.sql")):
        try:
            version = int(m_file.name.split("_")[0])
        except ValueError:
            continue
        found.append((version, m_file))
    return found


def inspect_migrations(conn: apsw.Connection) -> tuple[list[str], list[str]]:
    """Read-only report returning `(applied_names, pending_names)` without modifying the DB."""
    cursor = conn.cursor()
    table_exists = cursor.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'"
    ).fetchone()
    applied_versions: set[int] = set()
    if table_exists:
        for (ver,) in cursor.execute("SELECT version FROM schema_migrations").fetchall():
            applied_versions.add(int(ver))

    applied: list[str] = []
    pending: list[str] = []
    for version, m_file in _discover_migrations():
        if version in applied_versions:
            applied.append(m_file.name)
        else:
            pending.append(m_file.name)
    return applied, pending


def run_migrations(conn: apsw.Connection) -> None:
    cursor = conn.cursor()
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS schema_migrations (
            version INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            applied_at INTEGER NOT NULL
        );
    """)

    for version, m_file in _discover_migrations():
        filename = m_file.name

        cursor.execute(
            "SELECT version FROM schema_migrations WHERE version = ?", (version,)
        )
        row = cursor.fetchone()
        if row:
            continue

        sql = m_file.read_text(encoding="utf-8")
        # SQLite ignores PRAGMA foreign_keys = OFF inside a transaction.
        # Toggle it outside the transaction for table-rebuild migrations and verify integrity.
        needs_fk_off = _FK_OFF_RE.search(sql) is not None and not conn.in_transaction
        if needs_fk_off:
            cursor.execute("PRAGMA foreign_keys = OFF;")
        try:
            with conn:
                cursor.execute(sql)
                if needs_fk_off:
                    fk_errors = list(cursor.execute("PRAGMA foreign_key_check;"))
                    if fk_errors:
                        raise RuntimeError(
                            f"Migration {filename} violated foreign key constraints: {fk_errors[:5]}"
                        )
                now = int(time.time() * 1000)
                cursor.execute(
                    "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
                    (version, filename, now),
                )
        finally:
            if needs_fk_off:
                cursor.execute("PRAGMA foreign_keys = ON;")
