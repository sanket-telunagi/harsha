# pyright: reportMissingTypeStubs=false, reportMissingImports=false, reportUnknownVariableType=false, reportUnknownMemberType=false, reportUnknownArgumentType=false, reportUnknownParameterType=false
import asyncio
import contextlib
import datetime
import json
import ssl
import time
import uuid
from decimal import Decimal
from typing import Any

import aiomysql
import pymysql
import pymysql.err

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


def format_mysql_cell(val: Any) -> str | int | float | bool | None:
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
        return f"\\x{bytes(val).hex()}"
    if isinstance(val, uuid.UUID):
        return str(val)
    if isinstance(val, (dict, list)):
        return json.dumps(val, default=str)
    return str(val)


def _build_mysql_ssl_context(ssl_mode: str) -> ssl.SSLContext | None:
    if ssl_mode in ("require", "verify-full"):
        ctx = ssl.create_default_context()
        ctx.check_hostname = True
        ctx.verify_mode = ssl.CERT_REQUIRED
        return ctx
    if ssl_mode == "verify-ca":
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_REQUIRED
        return ctx
    if ssl_mode == "prefer":
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        return ctx
    return None


async def connect_mysql(
    host: str,
    port: int,
    user: str,
    password: str,
    database: str,
    timeout_sec: float,
    ssl_mode: str = "prefer",
) -> aiomysql.Connection:
    """Connect to a MySQL or MariaDB database respecting ssl_mode."""
    timeout_val = max(1.0, float(timeout_sec))

    ssl_ctx = _build_mysql_ssl_context(ssl_mode)

    try:
        if ssl_mode in ("require", "verify-ca", "verify-full"):
            return await aiomysql.connect(
                host=host,
                port=port,
                user=user,
                password=password,
                db=database if database else None,
                connect_timeout=timeout_val,
                autocommit=True,
                ssl=ssl_ctx if ssl_ctx is not None else True,
            )
        if ssl_mode == "disable":
            return await aiomysql.connect(
                host=host,
                port=port,
                user=user,
                password=password,
                db=database if database else None,
                connect_timeout=timeout_val,
                autocommit=True,
                ssl=None,
            )
        # ssl_mode == "prefer"
        try:
            return await aiomysql.connect(
                host=host,
                port=port,
                user=user,
                password=password,
                db=database if database else None,
                connect_timeout=timeout_val,
                autocommit=True,
                ssl=ssl_ctx,
            )
        except (pymysql.err.MySQLError, OSError):
            return await aiomysql.connect(
                host=host,
                port=port,
                user=user,
                password=password,
                db=database if database else None,
                connect_timeout=timeout_val,
                autocommit=True,
                ssl=None,
            )
    except pymysql.err.OperationalError as exc:
        errno = exc.args[0] if exc.args else 0
        err_msg = exc.args[1] if len(exc.args) > 1 else str(exc)
        if errno == 1045:
            raise TesterError(
                "database.auth_failed", f"MySQL authentication failed: {err_msg}", 400
            ) from exc
        if errno == 1049:
            raise TesterError(
                "database.not_found",
                f"MySQL database '{database}' not found: {err_msg}",
                400,
            ) from exc
        if errno == 2003:
            raise ConnectionRefusedError(
                f"Can't connect to MySQL server on {host}:{port} ({err_msg})"
            ) from exc
        raise


async def introspect_mysql_schema(
    conn: aiomysql.Connection,
    database: str,
    db_label: str,
) -> WorkbookSchemaResponse:
    """Introspect tables and columns from MySQL / MariaDB information_schema."""
    schema_name = database.strip() if database else ""

    async with conn.cursor() as cur:
        if schema_name:
            await cur.execute(
                """
                SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE
                FROM information_schema.TABLES
                WHERE TABLE_SCHEMA = %s
                ORDER BY TABLE_NAME
                """,
                (schema_name,),
            )
        else:
            await cur.execute(
                """
                SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE
                FROM information_schema.TABLES
                WHERE TABLE_SCHEMA NOT IN ('information_schema', 'mysql', 'performance_schema', 'sys')
                ORDER BY TABLE_SCHEMA, TABLE_NAME
                """
            )
        raw_tables = await cur.fetchall()

        col_query = (
            """
            SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, DATA_TYPE,
                   IS_NULLABLE, COLUMN_DEFAULT, COLUMN_KEY
            FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = %s
            ORDER BY TABLE_NAME, ORDINAL_POSITION
        """
            if schema_name
            else """
            SELECT TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME, DATA_TYPE,
                   IS_NULLABLE, COLUMN_DEFAULT, COLUMN_KEY
            FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA NOT IN ('information_schema', 'mysql', 'performance_schema', 'sys')
            ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION
        """
        )
        if schema_name:
            await cur.execute(col_query, (schema_name,))
        else:
            await cur.execute(col_query)
        raw_columns = await cur.fetchall()

    columns_by_table: dict[tuple[str, str], list[WorkbookTableColumn]] = {}
    for row in raw_columns:
        s_name, t_name, c_name, c_type, is_null, c_def, c_key = row
        key = (str(s_name), str(t_name))
        if key not in columns_by_table:
            columns_by_table[key] = []
        columns_by_table[key].append(
            WorkbookTableColumn(
                name=str(c_name),
                type=str(c_type),
                nullable=(str(is_null).upper() == "YES"),
                default=str(c_def) if c_def is not None else None,
                primary_key=(str(c_key).upper() == "PRI"),
            )
        )

    tables: list[WorkbookTable] = []
    for s_name, t_name, t_type in raw_tables:
        s_str, t_str = str(s_name), str(t_name)
        kind = "view" if "VIEW" in str(t_type).upper() else "table"
        cols = columns_by_table.get((s_str, t_str), [])
        qualified = f"`{s_str}`.`{t_str}`"
        display_name = (
            t_str if (schema_name and s_str == schema_name) else f"{s_str}.{t_str}"
        )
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
                name="information_schema.tables",
                kind="table",
                columns=[],
                qualified_name="`information_schema`.`tables`",
            ),
            WorkbookTable(
                name="information_schema.columns",
                kind="table",
                columns=[],
                qualified_name="`information_schema`.`columns`",
            ),
        ]

    return WorkbookSchemaResponse(database=db_label, tables=tables)


async def execute_mysql_query(
    conn: aiomysql.Connection,
    statement: str,
    max_rows: int,
    route: RouteUsedView,
    service: Service,
    timeout_sec: float = 30.0,
    readonly: bool = False,
) -> ConnectionQueryResponse:
    t0 = time.perf_counter()
    stmt_clean = statement.strip()
    stmt_upper = stmt_clean.upper()

    is_modifying = stmt_upper.startswith(
        (
            "INSERT",
            "UPDATE",
            "DELETE",
            "CREATE",
            "ALTER",
            "DROP",
            "TRUNCATE",
            "RENAME",
            "GRANT",
            "REVOKE",
        )
    )

    if readonly:
        validate_readonly_sql(statement)
        is_modifying = False

    try:
        async with conn.cursor() as cur:
            if is_modifying:
                await asyncio.wait_for(cur.execute(statement), timeout=timeout_sec)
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
                await asyncio.wait_for(
                    cur.execute("START TRANSACTION READ ONLY"), timeout=timeout_sec
                )
            try:
                await asyncio.wait_for(cur.execute(statement), timeout=timeout_sec)
                duration_ms = max(1, int((time.perf_counter() - t0) * 1000))

                if cur.description:
                    col_names = [desc[0] for desc in cur.description]
                    columns = [
                        ColumnView(name=str(name), type="text") for name in col_names
                    ]
                    raw_rows = await cur.fetchmany(max_rows + 1)
                    truncated = len(raw_rows) > max_rows
                    records = raw_rows[:max_rows]

                    rows: list[list[str | int | float | bool | None]] = []
                    for record in records:
                        rows.append([format_mysql_cell(val) for val in record])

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
                        await asyncio.wait_for(
                            cur.execute("ROLLBACK"), timeout=min(5.0, timeout_sec)
                        )
    except pymysql.err.ProgrammingError as exc:
        raise TesterError(
            "query.syntax_error", f"MySQL syntax error: {exc}", 400
        ) from exc
    except pymysql.err.MySQLError as exc:
        raise TesterError("query.failed", f"MySQL error: {exc}", 400) from exc
    except Exception as exc:
        raise TesterError(
            "query.failed", f"MySQL execution failed: {exc}", 400
        ) from exc
