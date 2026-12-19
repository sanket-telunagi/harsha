# pyright: reportMissingTypeStubs=false, reportMissingImports=false, reportUnknownVariableType=false, reportUnknownMemberType=false, reportUnknownArgumentType=false, reportUnknownParameterType=false
import datetime
import json
import ssl
import time
import uuid
from decimal import Decimal
from typing import Any

import asyncpg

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


def format_postgres_cell(val: Any) -> str | int | float | bool | None:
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


def _build_postgres_ssl_context(ssl_mode: str) -> ssl.SSLContext | None:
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


async def connect_postgres(
    host: str,
    port: int,
    user: str,
    password: str,
    database: str,
    timeout_sec: float,
    ssl_mode: str = "prefer",
) -> asyncpg.Connection:
    """Connect to a PostgreSQL database respecting the ssl_mode setting."""
    timeout_val = int(max(1.0, float(timeout_sec)))
    ssl_ctx = _build_postgres_ssl_context(ssl_mode)

    try:
        if ssl_mode in ("require", "verify-ca", "verify-full"):
            return await asyncpg.connect(
                host=host,
                port=port,
                user=user,
                password=password,
                database=database,
                timeout=timeout_val,
                ssl=ssl_ctx if ssl_ctx is not None else True,
            )
        if ssl_mode == "disable":
            return await asyncpg.connect(
                host=host,
                port=port,
                user=user,
                password=password,
                database=database,
                timeout=timeout_val,
                ssl=False,
            )
        # ssl_mode == "prefer": try SSL, fall back to plain
        try:
            return await asyncpg.connect(
                host=host,
                port=port,
                user=user,
                password=password,
                database=database,
                timeout=timeout_val,
                ssl=ssl_ctx if ssl_ctx is not None else True,
            )
        except (asyncpg.PostgresError, OSError):
            return await asyncpg.connect(
                host=host,
                port=port,
                user=user,
                password=password,
                database=database,
                timeout=timeout_val,
                ssl=False,
            )
    except (
        asyncpg.InvalidPasswordError,
        asyncpg.InvalidAuthorizationSpecificationError,
    ) as exc:
        raise TesterError(
            "database.auth_failed", f"PostgreSQL authentication failed: {exc}", 400
        ) from exc
    except asyncpg.InvalidCatalogNameError as exc:
        raise TesterError(
            "database.not_found",
            f"PostgreSQL database '{database}' not found: {exc}",
            400,
        ) from exc


async def introspect_postgres_schema(
    conn: asyncpg.Connection, db_label: str
) -> WorkbookSchemaResponse:
    tables_query = """
    SELECT table_schema, table_name, table_type
    FROM information_schema.tables
    WHERE table_schema NOT IN ('pg_catalog', 'information_schema')
    ORDER BY table_schema, table_name;
    """
    columns_query = """
    SELECT 
        c.table_schema,
        c.table_name,
        c.column_name,
        c.data_type,
        c.is_nullable,
        c.ordinal_position,
        (
            SELECT COUNT(*) > 0
            FROM information_schema.table_constraints tc
            JOIN information_schema.key_column_usage kcu
              ON tc.constraint_name = kcu.constraint_name
             AND tc.table_schema = kcu.table_schema
            WHERE tc.constraint_type = 'PRIMARY KEY'
              AND tc.table_schema = c.table_schema
              AND tc.table_name = c.table_name
              AND kcu.column_name = c.column_name
        ) AS is_pk
    FROM information_schema.columns c
    WHERE c.table_schema NOT IN ('pg_catalog', 'information_schema')
    ORDER BY c.table_schema, c.table_name, c.ordinal_position;
    """
    table_rows = await conn.fetch(tables_query)
    column_rows = await conn.fetch(columns_query)

    cols_by_table: dict[tuple[str, str], list[WorkbookTableColumn]] = {}
    for col in column_rows:
        key = (str(col["table_schema"]), str(col["table_name"]))
        cols_by_table.setdefault(key, []).append(
            WorkbookTableColumn(
                name=str(col["column_name"]),
                type=str(col["data_type"]),
                not_null=(col["is_nullable"] == "NO"),
                pk=bool(col["is_pk"]),
            )
        )

    tables: list[WorkbookTable] = []
    for tbl in table_rows:
        schema = str(tbl["table_schema"])
        tname = str(tbl["table_name"])
        ttype = str(tbl["table_type"])
        display_name = tname if schema == "public" else f"{schema}.{tname}"
        kind = "table" if ttype == "BASE TABLE" else "view"
        columns = cols_by_table.get((schema, tname), [])
        tables.append(
            WorkbookTable(
                name=display_name,
                kind=kind,
                columns=columns,
                qualified_name=f'"{schema}"."{tname}"',
            )
        )

    if not tables:
        tables = [
            WorkbookTable(
                name="information_schema.tables",
                kind="table",
                columns=[],
                qualified_name='"information_schema"."tables"',
            ),
            WorkbookTable(
                name="information_schema.columns",
                kind="table",
                columns=[],
                qualified_name='"information_schema"."columns"',
            ),
        ]

    return WorkbookSchemaResponse(database=db_label, tables=tables)


async def execute_postgres_query(
    conn: asyncpg.Connection,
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
        and "RETURNING" not in stmt_upper
    )

    if readonly:
        validate_readonly_sql(statement)
        is_modifying = False
    elif is_modifying:
        pass

    try:
        if is_modifying:
            status_str = await conn.execute(statement, timeout=timeout_sec)
            duration_ms = max(1, int((time.perf_counter() - t0) * 1000))
            rows_affected: int | None = None
            parts = str(status_str).split()
            if parts and parts[-1].isdigit():
                rows_affected = int(parts[-1])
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
            async with conn.transaction(readonly=True):
                records = await conn.fetch(statement, timeout=timeout_sec)
        else:
            records = await conn.fetch(statement, timeout=timeout_sec)
        duration_ms = max(1, int((time.perf_counter() - t0) * 1000))

        if records:
            col_names = list(records[0].keys())
            columns = [ColumnView(name=str(name), type="text") for name in col_names]
            rows: list[list[str | int | float | bool | None]] = []
            for record in records[:max_rows]:
                rows.append([format_postgres_cell(record[name]) for name in col_names])

            truncated = len(records) > max_rows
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

        # 0 rows returned
        columns: list[ColumnView] = []
        try:
            prepared = await conn.prepare(statement)
            columns = [
                ColumnView(name=str(a.name), type=str(a.type.name))
                for a in prepared.get_attributes()
            ]
        except Exception:
            pass

        return ConnectionQueryResponse(
            kind="rows",
            columns=columns,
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
    except asyncpg.PostgresSyntaxError as exc:
        raise TesterError(
            "query.syntax_error", f"PostgreSQL syntax error: {exc}", 400
        ) from exc
    except asyncpg.PostgresError as exc:
        raise TesterError("query.failed", f"PostgreSQL error: {exc}", 400) from exc
    except Exception as exc:
        raise TesterError(
            "query.failed", f"PostgreSQL execution failed: {exc}", 400
        ) from exc
