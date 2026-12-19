# pyright: reportMissingTypeStubs=false, reportMissingImports=false, reportUnknownVariableType=false, reportUnknownMemberType=false, reportUnknownArgumentType=false, reportUnknownParameterType=false
import contextlib
import datetime
import inspect
import json
import logging
import time
import uuid
from decimal import Decimal
from typing import Any

import oracledb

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

logger = logging.getLogger(__name__)


async def format_oracle_cell(val: Any) -> str | int | float | bool | None:
    if val is None or isinstance(val, (int, float, bool, str)):
        return val
    if hasattr(val, "read"):
        try:
            read_fn = val.read
            content = (
                await read_fn() if inspect.iscoroutinefunction(read_fn) else read_fn()
            )
            if isinstance(content, bytes):
                return f"\\x{content.hex()}"
            return str(content)
        except Exception:
            return str(val)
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


async def connect_oracle(
    host: str,
    port: int,
    user: str,
    password: str,
    service_name: str | None,
    sid: str | None,
    timeout_sec: float,
) -> oracledb.AsyncConnection:
    timeout_val = max(1.0, float(timeout_sec))
    try:
        return await oracledb.connect_async(
            user=user,
            password=password,
            host=host,
            port=port,
            service_name=service_name if service_name else None,
            sid=sid if sid else None,
            tcp_connect_timeout=timeout_val,
            ssl_server_dn_match=True,
        )
    except oracledb.DatabaseError as exc:
        err = exc.args[0] if exc.args else None
        msg = str(getattr(err, "message", exc))
        code = getattr(err, "code", 0)
        if code == 1017:  # ORA-01017: invalid username/password
            raise TesterError(
                "database.auth_failed", f"Oracle DB authentication failed: {msg}", 400
            ) from exc
        if (
            code in (12541, 12514, 12170, 12543)
            or "DPY-6005" in msg
            or "cannot connect" in msg.lower()
            or "connection refused" in msg.lower()
        ):
            raise ConnectionRefusedError(
                f"Can't connect to Oracle DB on {host}:{port} ({msg})"
            ) from exc
        raise


async def introspect_oracle_schema(
    conn: oracledb.AsyncConnection,
    db_label: str,
) -> WorkbookSchemaResponse:
    """Introspect tables and columns from Oracle user_tables and all_tab_columns."""
    async with conn.cursor() as cur:
        await cur.execute(
            """
            SELECT TABLE_NAME, 'table' AS KIND
            FROM USER_TABLES
            UNION ALL
            SELECT VIEW_NAME AS TABLE_NAME, 'view' AS KIND
            FROM USER_VIEWS
            ORDER BY TABLE_NAME
            """
        )
        raw_tables = await cur.fetchall()

        await cur.execute(
            """
            SELECT c.TABLE_NAME, c.COLUMN_NAME, c.DATA_TYPE, c.NULLABLE, c.DATA_DEFAULT,
                   CASE WHEN pk.COLUMN_NAME IS NOT NULL THEN 1 ELSE 0 END AS IS_PK
            FROM USER_TAB_COLS c
            LEFT JOIN (
                SELECT cc.TABLE_NAME, cc.COLUMN_NAME
                FROM USER_CONSTRAINTS con
                JOIN USER_CONS_COLUMNS cc ON con.CONSTRAINT_NAME = cc.CONSTRAINT_NAME
                WHERE con.CONSTRAINT_TYPE = 'P'
            ) pk ON c.TABLE_NAME = pk.TABLE_NAME AND c.COLUMN_NAME = pk.COLUMN_NAME
            WHERE c.HIDDEN_COLUMN = 'NO'
            ORDER BY c.TABLE_NAME, c.COLUMN_ID
            """
        )
        raw_columns = await cur.fetchall()

    columns_by_table: dict[str, list[WorkbookTableColumn]] = {}
    for row in raw_columns:
        t_name, c_name, c_type, is_null, c_def, is_pk = row
        t_str = str(t_name)
        if t_str not in columns_by_table:
            columns_by_table[t_str] = []
        columns_by_table[t_str].append(
            WorkbookTableColumn(
                name=str(c_name),
                type=str(c_type),
                nullable=(str(is_null).upper() == "Y"),
                default=str(c_def).strip() if c_def is not None else None,
                primary_key=bool(is_pk),
            )
        )

    tables: list[WorkbookTable] = []
    for t_name, kind in raw_tables:
        t_str = str(t_name)
        cols = columns_by_table.get(t_str, [])
        tables.append(
            WorkbookTable(
                name=t_str,
                kind="view" if "view" in str(kind).lower() else "table",
                columns=cols,
                qualified_name=f'"{t_str}"',
            )
        )

    if not tables:
        tables = [
            WorkbookTable(
                name="ALL_TABLES",
                kind="table",
                columns=[],
                qualified_name='"ALL_TABLES"',
            ),
            WorkbookTable(
                name="ALL_TAB_COLUMNS",
                kind="table",
                columns=[],
                qualified_name='"ALL_TAB_COLUMNS"',
            ),
        ]

    return WorkbookSchemaResponse(database=db_label, tables=tables)


async def execute_oracle_query(
    conn: oracledb.AsyncConnection,
    statement: str,
    max_rows: int,
    route: RouteUsedView,
    service: Service,
    timeout_sec: float = 30.0,
    readonly: bool = False,
) -> ConnectionQueryResponse:
    t0 = time.perf_counter()
    stmt_clean = statement.strip().rstrip(";")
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
                "MERGE",
                "GRANT",
                "REVOKE",
            )
        )
        and "RETURNING" not in stmt_upper
    )

    if readonly:
        validate_readonly_sql(statement)
        is_modifying = False

    try:
        async with conn.cursor() as cur:
            if is_modifying:
                await cur.execute(stmt_clean)
                await conn.commit()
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
                await conn.rollback()
                await cur.execute("SET TRANSACTION READ ONLY")
            try:
                await cur.execute(stmt_clean)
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
                        formatted_row: list[str | int | float | bool | None] = []
                        for val in record:
                            formatted_row.append(await format_oracle_cell(val))
                        rows.append(formatted_row)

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
                        await conn.rollback()
    except oracledb.DatabaseError as exc:
        raise TesterError("query.failed", f"Oracle DB error: {exc}", 400) from exc
    except Exception as exc:
        raise TesterError(
            "query.failed", f"Oracle DB execution failed: {exc}", 400
        ) from exc
