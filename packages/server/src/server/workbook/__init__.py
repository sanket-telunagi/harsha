"""Workbook subsystem providing 3-tier database workbook management:

- schemas: pure msgspec structs (PrivateWorkbookDatabase, WorkbookQueryResponse, etc.)
- repository: database metadata and persistence
- engine: execution engine and schema introspection
- routes: Litestar HTTP route controllers
"""

from server.workbook.engine import (
    close_all_workbook_connections,
    close_workbook_connection,
    execute_workbook_query,
    get_workbook_connection,
    introspect_schema,
)
from server.workbook.paths import private_workbook_db_path, team_workbook_db_path
from server.workbook.routes import workbook_handlers
from server.workbook.schemas import (
    PrivateWorkbookDatabase,
    WorkbookQueryRequest,
    WorkbookQueryResponse,
    WorkbookSchemaResponse,
    WorkbookTable,
    WorkbookTableColumn,
)
from server.workbook.sql_guard import is_read_query, validate_workbook_sql

__all__ = [
    "PrivateWorkbookDatabase",
    "WorkbookQueryRequest",
    "WorkbookQueryResponse",
    "WorkbookSchemaResponse",
    "WorkbookTable",
    "WorkbookTableColumn",
    "close_all_workbook_connections",
    "close_workbook_connection",
    "execute_workbook_query",
    "get_workbook_connection",
    "introspect_schema",
    "is_read_query",
    "private_workbook_db_path",
    "team_workbook_db_path",
    "validate_workbook_sql",
    "workbook_handlers",
]
