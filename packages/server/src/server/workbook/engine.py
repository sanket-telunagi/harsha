from __future__ import annotations

import re
import threading
import time
from contextlib import suppress
from pathlib import Path
from typing import Any

import anyio
import anyio.to_thread
import apsw

from server.database.connection import open_connection
from server.workbook.sql_guard import (
    READONLY_PRAGMAS,
    is_read_query,
    validate_workbook_sql,
)

DEFAULT_MAX_ROWS: int | None = None
WARN_ROW_THRESHOLD = 5000
SCHEMA_TYPE_SAMPLE_ROWS = 200

_BLOCKED_SQL_FUNCTIONS = frozenset(
    {
        "load_extension",
        "fts3_tokenizer",
        "readfile",
        "writefile",
        "edit",
        "zeroblob",
        "randomblob",
    }
)
_DOT_ARG_RE = re.compile(r"^[A-Za-z0-9_.*?%$ -]{1,128}$")


def _readonly_authorizer(
    action: int,
    arg1: str | None,
    arg2: str | None,
    _dbname: str | None,
    _source: str | None,
) -> int:
    if action in (apsw.SQLITE_SELECT, apsw.SQLITE_READ):
        return apsw.SQLITE_OK
    if action == apsw.SQLITE_FUNCTION:
        if arg2 and arg2.lower() in _BLOCKED_SQL_FUNCTIONS:
            return apsw.SQLITE_DENY
        return apsw.SQLITE_OK
    if action == apsw.SQLITE_PRAGMA:
        if arg1 and arg1.lower() in READONLY_PRAGMAS and arg2 is None:
            return apsw.SQLITE_OK
        return apsw.SQLITE_DENY
    return apsw.SQLITE_DENY


def _clean_dot_arg(raw: str, strip_chars: str) -> str:
    cleaned = raw.strip(strip_chars)
    if not _DOT_ARG_RE.fullmatch(cleaned):
        raise ValueError("Invalid argument in SQLite dot-command.")
    return cleaned


def ensure_workbook_database(db_path: Path) -> None:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    if not db_path.exists():
        conn = open_connection(db_path)
        try:
            conn.cursor().execute(
                """
                CREATE TABLE IF NOT EXISTS _workbook_meta (
                  key TEXT PRIMARY KEY,
                  value TEXT NOT NULL
                )
                """
            )
        finally:
            conn.close()
    with suppress(OSError):
        db_path.chmod(0o600)


def _json_cell(value: Any) -> str | int | float | bool | None:
    if value is None:
        return None
    if isinstance(value, (int, float, bool, str)):
        return value
    if isinstance(value, (bytes, bytearray)):
        return f"<blob {len(value)} bytes>"
    if isinstance(value, memoryview):
        return f"<blob {len(value.tobytes())} bytes>"
    return str(value)


_connection_pool: dict[str, apsw.Connection] = {}
_pool_lock = threading.Lock()

_active_queries: dict[tuple[str, str], apsw.Connection] = {}
_active_queries_lock = threading.Lock()


def cancel_workbook_query(user_id: str, database_id: str) -> bool:
    key = (user_id, database_id)
    with _active_queries_lock:
        conn = _active_queries.get(key)
    if conn is not None:
        try:
            conn.interrupt()
            return True
        except Exception:
            pass
    return False


def close_workbook_connection(db_path: Path) -> None:
    import gc

    key = str(db_path.resolve())
    with _pool_lock:
        conn = _connection_pool.pop(key, None)
    if conn is not None:
        with suppress(Exception):
            conn.close()
    gc.collect()


def close_all_workbook_connections() -> None:
    import gc

    with _pool_lock:
        connections = list(_connection_pool.values())
        _connection_pool.clear()
    for conn in connections:
        with suppress(Exception):
            conn.close()
    gc.collect()


def get_workbook_connection(db_path: Path) -> apsw.Connection:
    key = str(db_path.resolve())
    with _pool_lock:
        conn = _connection_pool.get(key)
        if conn is None:
            conn = open_connection(db_path)
            _connection_pool[key] = conn
        return conn


def execute_workbook_query(
    db_path: Path,
    sql: str,
    max_rows: int | None = DEFAULT_MAX_ROWS,
    *,
    read_only: bool = False,
    warn_threshold: int = WARN_ROW_THRESHOLD,
) -> dict[str, Any]:
    """Run workbook SQL. With `read_only`, any statement that changes data raises PermissionError."""
    ensure_workbook_database(db_path)
    statements = validate_workbook_sql(sql)
    if read_only and not all(is_read_query(statement) for statement in statements):
        raise PermissionError("Only read-only statements are allowed.")
    limit = max_rows if (max_rows is not None and max_rows > 0) else None

    if not read_only:
        return _run_statements(
            get_workbook_connection(db_path),
            statements,
            limit,
            warn_threshold=warn_threshold,
        )
    conn = open_connection(db_path)
    try:
        conn.cursor().execute("PRAGMA query_only = ON")
        conn.setauthorizer(_readonly_authorizer)
        return _run_statements(conn, statements, limit, warn_threshold=warn_threshold)
    except (apsw.ReadOnlyError, apsw.AuthError) as exc:
        raise PermissionError("Only read-only statements are allowed.") from exc
    finally:
        conn.close()


def _translate_sqlite_statement(statement: str) -> str:
    trimmed = statement.strip()
    if not trimmed.startswith("."):
        return statement

    parts = trimmed.split(maxsplit=1)
    cmd = parts[0].lower()
    arg = parts[1].strip() if len(parts) > 1 else ""

    if cmd in (".table", ".tables"):
        if arg:
            clean_arg = _clean_dot_arg(arg, "'\"")
            return f"SELECT name AS \"table_name\" FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' AND name LIKE '{clean_arg}' ORDER BY 1;"
        return "SELECT name AS \"table_name\" FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY 1;"

    if cmd == ".schema":
        if arg:
            clean_arg = _clean_dot_arg(arg, "`\"'[]")
            return f"SELECT sql AS \"schema\" FROM sqlite_master WHERE tbl_name = '{clean_arg}' AND sql IS NOT NULL ORDER BY type DESC, name;"
        return 'SELECT sql AS "schema" FROM sqlite_master WHERE sql IS NOT NULL ORDER BY type DESC, name;'

    if cmd == ".databases":
        return "PRAGMA database_list;"

    if cmd in (".indexes", ".indices"):
        if arg:
            clean_arg = _clean_dot_arg(arg, "`\"'[]")
            return f"SELECT name AS \"index_name\" FROM sqlite_master WHERE type='index' AND tbl_name = '{clean_arg}' ORDER BY 1;"
        return "SELECT name AS \"index_name\" FROM sqlite_master WHERE type='index' ORDER BY 1;"

    raise ValueError(
        f"Unknown SQLite dot-command '{cmd}'. Supported commands: .tables, .schema, .databases, .indexes."
    )


def _run_statements(
    conn: apsw.Connection,
    statements: list[str],
    max_rows: int | None = None,
    *,
    warn_threshold: int = WARN_ROW_THRESHOLD,
) -> dict[str, Any]:
    started = time.perf_counter()
    try:
        cursor = conn.cursor()
        last_result: dict[str, Any] | None = None
        total_rows_affected = 0

        for raw_statement in statements:
            statement = _translate_sqlite_statement(raw_statement)
            if is_read_query(statement):
                rows_iter = cursor.execute(statement)
                description = rows_iter.getdescription() or []
                out_rows: list[list[str | int | float | bool | None]] = []
                truncated = False
                if max_rows is not None and max_rows > 0:
                    for idx, row in enumerate(rows_iter):
                        if idx >= max_rows:
                            truncated = True
                            break
                        out_rows.append([_json_cell(cell) for cell in row])
                else:
                    for row in rows_iter:
                        out_rows.append([_json_cell(cell) for cell in row])
                duration_ms = max(0, int((time.perf_counter() - started) * 1000))
                warning = None
                if truncated:
                    warning = (
                        f"Output capped at {max_rows:,} rows by tool limit settings. "
                        "Configure a higher row limit to view more rows."
                    )
                elif len(out_rows) >= warn_threshold:
                    warning = (
                        f"Large dataset: {len(out_rows):,} rows loaded. "
                        "High row counts may impact browser memory."
                    )
                last_result = {
                    "kind": "rows",
                    "columns": [
                        {"name": name, "type": decltype or None}
                        for name, decltype in description
                    ],
                    "rows": out_rows,
                    "rowsAffected": None,
                    "truncated": truncated,
                    "durationMs": duration_ms,
                    "warning": warning,
                }
            else:
                cursor.execute(statement)
                changes = conn.changes()
                if changes == 0:
                    m = re.match(
                        r"^\s*CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([`\"\[]?[\w\-]+[`\"\]]?)\s+AS\b",
                        statement,
                        re.IGNORECASE,
                    )
                    if m:
                        tbl = m.group(1).strip('`"[]')
                        try:
                            row_cnt = cursor.execute(
                                f'SELECT count(*) FROM "{tbl}"'
                            ).fetchone()
                            if row_cnt and row_cnt[0] is not None:
                                changes = int(row_cnt[0])
                        except Exception:
                            pass
                total_rows_affected += changes
                duration_ms = max(0, int((time.perf_counter() - started) * 1000))
                last_result = {
                    "kind": "exec",
                    "columns": None,
                    "rows": None,
                    "rowsAffected": total_rows_affected,
                    "truncated": False,
                    "durationMs": duration_ms,
                    "warning": None,
                }

        if last_result is None:
            raise ValueError("No executable SQL statements found.")

        return last_result
    except apsw.SQLError as exc:
        raise ValueError(str(exc)) from exc


def _infer_storage_type(storage_types: set[str]) -> str:
    if storage_types == {"integer"}:
        return "INTEGER"
    if storage_types and storage_types <= {"integer", "real"}:
        return "REAL" if "real" in storage_types else "INTEGER"
    if storage_types == {"text"}:
        return "TEXT"
    if storage_types == {"blob"}:
        return "BLOB"
    return "ANY"


def introspect_schema(db_path: Path) -> dict[str, Any]:
    ensure_workbook_database(db_path)
    conn = get_workbook_connection(db_path)
    cursor = conn.cursor()
    tables: list[dict[str, Any]] = []
    table_rows = list(
        cursor.execute(
            """
            SELECT name, type FROM sqlite_master
            WHERE type IN ('table', 'view')
              AND name NOT LIKE 'sqlite_%'
              AND name NOT LIKE '_workbook_%'
            ORDER BY name COLLATE NOCASE
            """
        )
    )
    for name, kind in table_rows:
        columns: list[dict[str, Any]] = []
        quoted = '"' + str(name).replace('"', '""') + '"'
        column_rows = list(cursor.execute(f"PRAGMA table_info({quoted})"))
        untyped_columns = [
            (index, str(row[1])) for index, row in enumerate(column_rows) if not row[2]
        ]
        inferred_types: dict[int, str] = {}
        if untyped_columns:
            quoted_columns = [
                '"' + column_name.replace('"', '""') + '"'
                for _, column_name in untyped_columns
            ]
            type_query = ", ".join(
                f"typeof({column_name})" for column_name in quoted_columns
            )
            observed_types = [set[str]() for _ in untyped_columns]
            for row in cursor.execute(
                f"SELECT {type_query} FROM {quoted} LIMIT {SCHEMA_TYPE_SAMPLE_ROWS}"
            ):
                for index, value in enumerate(row):
                    if isinstance(value, str) and value != "null":
                        observed_types[index].add(value)
            inferred_types = {
                column_index: _infer_storage_type(storage_types)
                for (column_index, _), storage_types in zip(
                    untyped_columns, observed_types, strict=True
                )
            }

        for index, (cid, col_name, col_type, notnull, _default, pk) in enumerate(
            column_rows
        ):
            _ = cid
            columns.append(
                {
                    "name": col_name,
                    "type": col_type or inferred_types.get(index, "ANY"),
                    "notNull": bool(notnull),
                    "pk": bool(pk),
                }
            )
        tables.append(
            {
                "name": name,
                "kind": "view" if kind == "view" else "table",
                "columns": columns,
            }
        )
    return {"database": db_path.name, "tables": tables}


async def run_workbook_query_async(
    user_id: str,
    database_id: str,
    db_path: Path,
    sql: str,
    max_rows: int | None = DEFAULT_MAX_ROWS,
    *,
    timeout_seconds: float | None = 60.0,
    read_only: bool = False,
    warn_threshold: int = WARN_ROW_THRESHOLD,
    request: Any | None = None,
) -> dict[str, Any]:
    """Runs workbook SQL asynchronously in a worker thread with cancellation and disconnect monitoring."""
    ensure_workbook_database(db_path)
    statements = validate_workbook_sql(sql)
    if read_only and not all(is_read_query(statement) for statement in statements):
        raise PermissionError("Only read-only statements are allowed.")
    limit = max_rows if (max_rows is not None and max_rows > 0) else None

    conn = open_connection(db_path)
    key = (user_id, database_id)
    with _active_queries_lock:
        _active_queries[key] = conn

    timed_out = threading.Event()
    timer: threading.Timer | None = None

    if timeout_seconds and timeout_seconds > 0:

        def on_timeout() -> None:
            timed_out.set()
            with suppress(Exception):
                conn.interrupt()

        timer = threading.Timer(timeout_seconds, on_timeout)
        timer.daemon = True
        timer.start()

    async def monitor_disconnect() -> None:
        if request is None:
            return
        while True:
            await anyio.sleep(0.5)
            try:
                if await request.is_disconnected():
                    conn.interrupt()
                    break
            except Exception:
                break

    try:
        if read_only:
            conn.cursor().execute("PRAGMA query_only = ON")
            conn.setauthorizer(_readonly_authorizer)

        async with anyio.create_task_group() as tg:
            tg.start_soon(monitor_disconnect)
            result = await anyio.to_thread.run_sync(
                _run_statements, conn, statements, limit
            )
            tg.cancel_scope.cancel()
            return result
    except BaseExceptionGroup as eg:
        if timed_out.is_set():
            raise TimeoutError(
                f"Query timed out after {int(timeout_seconds or 0)} seconds."
            ) from eg
        for sub in eg.exceptions:
            if isinstance(sub, apsw.InterruptError):
                if timed_out.is_set():
                    raise TimeoutError(
                        f"Query timed out after {int(timeout_seconds or 0)} seconds."
                    ) from sub
                raise sub from eg
            if isinstance(sub, (apsw.ReadOnlyError, apsw.AuthError)):
                raise PermissionError("Only read-only statements are allowed.") from sub
            if isinstance(sub, (TimeoutError, ValueError, PermissionError)):
                raise sub from eg
        if len(eg.exceptions) == 1:
            if isinstance(eg.exceptions[0], (apsw.ReadOnlyError, apsw.AuthError)):
                raise PermissionError(
                    "Only read-only statements are allowed."
                ) from eg.exceptions[0]
            raise eg.exceptions[0] from eg
        raise
    except apsw.InterruptError as exc:
        if timed_out.is_set():
            raise TimeoutError(
                f"Query timed out after {int(timeout_seconds or 0)} seconds."
            ) from exc
        raise
    finally:
        if timer is not None:
            timer.cancel()
        with _active_queries_lock:
            _active_queries.pop(key, None)
        with suppress(Exception):
            conn.cursor().execute("PRAGMA wal_checkpoint(PASSIVE);")
        conn.close()
    raise RuntimeError("Unreachable")
