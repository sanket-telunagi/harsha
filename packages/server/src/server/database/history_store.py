"""Isolated SQLite store for ephemeral request/execution history (`history.sqlite3`).

Modeled after `server.admin.log_store` (`logs.sqlite3`) so large/churning history
data never bloats `tester.sqlite3`. Includes idempotent backfill from legacy tables.
"""

from __future__ import annotations

import logging
from pathlib import Path

import apsw

from server.database.connection import open_connection
from server.paths import get_data_dir

logger = logging.getLogger(__name__)


def get_history_db_path() -> Path:
    return get_data_dir() / "history.sqlite3"


def init_history_schema(conn: apsw.Connection) -> None:
    cursor = conn.cursor()
    cursor.execute(
        """
        CREATE TABLE IF NOT EXISTS api_client_history (
          id                TEXT PRIMARY KEY NOT NULL,
          user_id           TEXT NOT NULL,
          collection_id     TEXT,
          request_id        TEXT,
          method            TEXT NOT NULL,
          url               TEXT NOT NULL,
          status            INTEGER,
          duration_ms       INTEGER NOT NULL,
          size_bytes        INTEGER NOT NULL DEFAULT 0,
          error_code        TEXT,
          detail_encrypted  BLOB NOT NULL,
          body_blob_id      TEXT,
          key_version       INTEGER NOT NULL,
          created_at        INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_hist_client_user
          ON api_client_history (user_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS api_request_history (
          id                TEXT PRIMARY KEY NOT NULL,
          user_id           TEXT NOT NULL,
          workspace_id      TEXT NOT NULL,
          operation_key     TEXT,
          method            TEXT NOT NULL,
          status            INTEGER,
          error_code        TEXT,
          duration_ms       INTEGER NOT NULL,
          size_bytes        INTEGER NOT NULL DEFAULT 0,
          tunnel_target_id  TEXT,
          summary_encrypted BLOB NOT NULL,
          detail_encrypted  BLOB NOT NULL,
          key_version       INTEGER NOT NULL,
          created_at        INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_hist_studio_user_ws
          ON api_request_history (user_id, workspace_id, created_at DESC);
        """
    )


def open_history_connection(db_path: Path | None = None) -> apsw.Connection:
    path = db_path if db_path is not None else get_history_db_path()
    conn = open_connection(path, role="write")
    init_history_schema(conn)
    return conn


def backfill_history_from_main(
    main_conn: apsw.Connection,
    history_conn: apsw.Connection,
    *,
    batch_size: int = 100,
) -> dict[str, int]:
    """Idempotently copy legacy history rows from `tester.sqlite3` into `history.sqlite3`."""
    copied = {"api_client_history": 0, "api_request_history": 0}
    main_tables = {
        str(r[0])
        for r in main_conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table'"
        ).fetchall()
    }

    if "api_client_history" in main_tables:
        offset = 0
        while True:
            rows = main_conn.execute(
                """
                SELECT id, user_id, collection_id, request_id, method, url, status,
                       duration_ms, size_bytes, error_code, detail_encrypted, key_version, created_at
                FROM api_client_history
                ORDER BY created_at ASC, id ASC
                LIMIT ? OFFSET ?
                """,
                (batch_size, offset),
            ).fetchall()
            if not rows:
                break
            with history_conn:
                history_conn.executemany(
                    """
                    INSERT OR IGNORE INTO api_client_history (
                      id, user_id, collection_id, request_id, method, url, status,
                      duration_ms, size_bytes, error_code, detail_encrypted, key_version, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    rows,
                )
            copied["api_client_history"] += len(rows)
            offset += len(rows)

    if "api_request_history" in main_tables:
        offset = 0
        while True:
            rows = main_conn.execute(
                """
                SELECT id, user_id, workspace_id, operation_key, method, status, error_code,
                       duration_ms, size_bytes, tunnel_target_id, summary_encrypted,
                       detail_encrypted, key_version, created_at
                FROM api_request_history
                ORDER BY created_at ASC, id ASC
                LIMIT ? OFFSET ?
                """,
                (batch_size, offset),
            ).fetchall()
            if not rows:
                break
            with history_conn:
                history_conn.executemany(
                    """
                    INSERT OR IGNORE INTO api_request_history (
                      id, user_id, workspace_id, operation_key, method, status, error_code,
                      duration_ms, size_bytes, tunnel_target_id, summary_encrypted,
                      detail_encrypted, key_version, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    rows,
                )
            copied["api_request_history"] += len(rows)
            offset += len(rows)

    return copied
