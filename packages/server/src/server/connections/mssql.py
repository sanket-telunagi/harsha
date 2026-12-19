# pyright: reportMissingTypeStubs=false, reportMissingImports=false, reportUnknownVariableType=false, reportUnknownMemberType=false, reportUnknownArgumentType=false, reportUnknownParameterType=false
import asyncio
import contextlib
import datetime
import json
import time
import uuid
from decimal import Decimal
from typing import Any

import pymssql

from server.connections.schemas import (
    ColumnView,
    ConnectionQueryResponse,
    RouteUsedView,
    Service,
)
from server.connections.sql_readonly import validate_readonly_sql
from server.errors import TesterError
from server.workbook.schemas import (
    WorkbookSchemaResponse,
    WorkbookTable,
    WorkbookTableColumn,
)


def format_mssql_cell(val: Any) -> str | int | float | bool | None:
    if val is None or isinstance(val, (int, float, bool, str)):
        return val
    if isinstance(val, (datetime.date, datetime.datetime, datetime.time)):
        return val.isoformat()
    if isinstance(val, Decimal):
        try:
            return float(val)
        except Exception:
            return str(val)
    if isinstance(val, (bytes, bytearray, memoryview)):
        return f"0x{bytes(val).hex()}"
    if isinstance(val, uuid.UUID):
        return str(val)
    if isinstance(val, (dict, list)):
        return json.dumps(val, default=str)
    return str(val)


def _connect_sync(
    host: str,
    port: int,
    user: str,
    password: str,
    database: str,
    timeout: float,
) -> pymssql.Connection:
    timeout_sec = max(1, int(timeout))
    try:
        return pymssql.connect(
            server=host,
            port=str(port),
            user=user,
            password=password,
            database=database if database else "",
            timeout=timeout_sec,
            login_timeout=timeout_sec,
            autocommit=True,
        )
    except pymssql.OperationalError as exc:
        msg = str(exc)
        if "Login failed" in msg:
            raise TesterError(
                "database.auth_failed", f"SQL Server authentication failed: {msg}", 400
            ) from exc
        if "Cannot open database" in msg:
            raise TesterError(
                "database.not_found",
                f"SQL Server database '{database}' not found: {msg}",
                400,
            ) from exc
        if (
            "Adaptive Server is unavailable" in msg
            or "Connection refused" in msg
            or "DB-Lib error" in msg
        ):
            raise ConnectionRefusedError(
                f"Can't connect to SQL Server on {host}:{port} ({msg})"
            ) from exc
        raise


async def connect_mssql(
    host: str,
    port: int,
    user: str,
    password: str,
    database: str,
    timeout_sec: float,
) -> pymssql.Connection:
    return await asyncio.to_thread(
        _connect_sync, host, port, user, password, database, timeout_sec
    )


def _introspect_sync(
    conn: pymssql.Connection,
    database: str,
    db_label: str,
) -> WorkbookSchemaResponse:
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE
            FROM INFORMATION_SCHEMA.TABLES
            WHERE TABLE_SCHEMA NOT IN ('sys', 'INFORMATION_SCHEMA')
            ORDER BY TABLE_SCHEMA, TABLE_NAME
            """
        )
        raw_tables = cur.fetchall()

        cur.execute(
            """
            SELECT c.TABLE_SCHEMA, c.TABLE_NAME, c.COLUMN_NAME, c.DATA_TYPE,
                   c.IS_NULLABLE, c.COLUMN_DEFAULT,
                   CASE WHEN kcu.COLUMN_NAME IS NOT NULL THEN 1 ELSE 0 END AS IS_PRIMARY_KEY
            FROM INFORMATION_SCHEMA.COLUMNS c
            LEFT JOIN (
                SELECT tc.TABLE_SCHEMA, tc.TABLE_NAME, kcu.COLUMN_NAME
                FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
                JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE kcu
                  ON tc.CONSTRAINT_NAME = kcu.CONSTRAINT_NAME
                 AND tc.TABLE_SCHEMA = kcu.TABLE_SCHEMA
                WHERE tc.CONSTRAINT_TYPE = 'PRIMARY KEY'
            ) kcu
              ON c.TABLE_SCHEMA = kcu.TABLE_SCHEMA
             AND c.TABLE_NAME = kcu.TABLE_NAME
             AND c.COLUMN_NAME = kcu.COLUMN_NAME
            WHERE c.TABLE_SCHEMA NOT IN ('sys', 'INFORMATION_SCHEMA')
            ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION
            """
        )
        raw_columns = cur.fetchall()

    columns_by_table: dict[tuple[str, str], list[WorkbookTableColumn]] = {}
    for row in raw_columns:
        s_name, t_name, c_name, c_type, is_null, c_def, is_pk = row
        key = (str(s_name), str(t_name))
        if key not in columns_by_table:
            columns_by_table[key] = []
        columns_by_table[key].append(
            WorkbookTableColumn(
                name=str(c_name),
                type=str(c_type),
                nullable=(str(is_null).upper() == "YES"),
                default=str(c_def) if c_def is not None else None,
                primary_key=bool(is_pk),
            )
        )

    tables: list[WorkbookTable] = []
    for s_name, t_name, t_type in raw_tables:
        s_str, t_str = str(s_name), str(t_name)
        kind = "view" if "VIEW" in str(t_type).upper() else "table"
        cols = columns_by_table.get((s_str, t_str), [])
        qualified = f"[{s_str}].[{t_str}]"
        display_name = f"{s_str}.{t_str}"
        tables.append(
            WorkbookTable(
                name=display_name,
                kind=kind,
                columns=cols,
                qualified_name=qualified,
            )
        )

    if not tables:
        tables = [
            WorkbookTable(
                name="INFORMATION_SCHEMA.TABLES",
                kind="table",
                columns=[],
                qualified_name="[INFORMATION_SCHEMA].[TABLES]",
            ),
            WorkbookTable(
                name="INFORMATION_SCHEMA.COLUMNS",
                kind="table",
                columns=[],
                qualified_name="[INFORMATION_SCHEMA].[COLUMNS]",
            ),
        ]

    return WorkbookSchemaResponse(database=db_label, tables=tables)


async def introspect_mssql_schema(
    conn: pymssql.Connection,
    database: str,
    db_label: str,
) -> WorkbookSchemaResponse:
    return await asyncio.to_thread(_introspect_sync, conn, database, db_label)


def _execute_sync(
    conn: pymssql.Connection,
    statement: str,
    max_rows: int,
    route: RouteUsedView,
    service: Service,
    timeout: float = 30.0,
    readonly: bool = False,
) -> ConnectionQueryResponse:
    t0 = time.perf_counter()
    stmt_clean = statement.strip()
    stmt_upper = stmt_clean.upper()

    is_modifying = (
        stmt_upper.startswith(
            (
                "INSERT",
                "UPDATE",
                "DELETE",
                "CREATE",
                "ALTER",
                "DROP",
                "TRUNCATE",
                "GRANT",
                "REVOKE",
            )
        )
        and "OUTPUT" not in stmt_upper
    )

    if readonly:
        validate_readonly_sql(statement)
        is_modifying = False

    try:
        with conn.cursor() as cur:
            if is_modifying:
                cur.execute(statement)
                conn.commit()
                duration_ms = max(1, int((time.perf_counter() - t0) * 1000))
                rows_affected = cur.rowcount if cur.rowcount >= 0 else None
                return ConnectionQueryResponse(
                    kind="exec",
                    columns=None,
                    rows=None,
                    rows_affected=rows_affected,
                    truncated=False,
                    duration_ms=duration_ms,
                    service=service,
                    route=route,
                    status="success",
                    server_elapsed=f"{duration_ms}ms",
                    result_count=0,
                    warnings=[],
                )

            if readonly:
                cur.execute("BEGIN TRANSACTION")
            try:
                cur.execute(statement)
                duration_ms = max(1, int((time.perf_counter() - t0) * 1000))

                if cur.description:
                    col_names = [desc[0] for desc in cur.description]
                    columns = [
                        ColumnView(name=str(name), type="text") for name in col_names
                    ]
                    raw_rows = cur.fetchmany(max_rows + 1)
                    truncated = len(raw_rows) > max_rows
                    records = raw_rows[:max_rows]

                    rows: list[list[str | int | float | bool | None]] = []
                    for record in records:
                        rows.append([format_mssql_cell(val) for val in record])

                    warnings: list[str] = []
                    if truncated:
                        warnings.append(
                            f"Output capped at {max_rows:,} rows by tool limit settings. Configure a higher row limit to view more rows."
                        )

                    return ConnectionQueryResponse(
                        kind="rows",
                        columns=columns,
                        rows=rows,
                        rows_affected=len(rows),
                        truncated=truncated,
                        duration_ms=duration_ms,
                        service=service,
                        route=route,
                        status="success",
                        server_elapsed=f"{duration_ms}ms",
                        result_count=len(rows),
                        warnings=warnings,
                    )

                return ConnectionQueryResponse(
                    kind="rows",
                    columns=[],
                    rows=[],
                    rows_affected=0,
                    truncated=False,
                    duration_ms=duration_ms,
                    service=service,
                    route=route,
                    status="success",
                    server_elapsed=f"{duration_ms}ms",
                    result_count=0,
                    warnings=[],
                )
            finally:
                if readonly:
                    with contextlib.suppress(Exception):
                        cur.execute("IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION")
    except pymssql.ProgrammingError as exc:
        raise TesterError(
            "query.syntax_error", f"SQL Server syntax error: {exc}", 400
        ) from exc
    except pymssql.Error as exc:
        raise TesterError("query.failed", f"SQL Server error: {exc}", 400) from exc
    except Exception as exc:
        raise TesterError(
            "query.failed", f"SQL Server execution failed: {exc}", 400
        ) from exc


async def execute_mssql_query(
    conn: pymssql.Connection,
    statement: str,
    max_rows: int,
    route: RouteUsedView,
    service: Service,
    timeout_sec: float = 30.0,
    readonly: bool = False,
) -> ConnectionQueryResponse:
    return await asyncio.to_thread(
        _execute_sync, conn, statement, max_rows, route, service, timeout_sec, readonly
    )
