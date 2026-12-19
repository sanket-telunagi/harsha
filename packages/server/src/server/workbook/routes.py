from __future__ import annotations

import time
from typing import Any

import anyio
import anyio.to_thread
import uuid_utils
from litestar import Request, delete, get, post
from litestar.connection import ASGIConnection
from litestar.handlers.base import BaseRouteHandler

from server.auth.actor import Actor
from server.auth.guards import (
    require_actor,
    require_team_context,
    require_token_scope,
    web_client_guard,
)
from server.auth.repository import (
    get_platform_settings_from_db,
    parse_platform_settings,
)
from server.database.connection import open_connection
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.paths import get_db_path
from server.workbook.engine import (
    cancel_workbook_query,
    close_workbook_connection,
    ensure_workbook_database,
    execute_workbook_query,
    introspect_schema,
    run_workbook_query_async,
)
from server.workbook.paths import (
    get_database_file_size_bytes,
    get_user_database_storage_bytes,
    private_workbook_db_path,
    remove_private_workbook_db_files,
    team_workbook_db_path,
)
from server.workbook.repository import (
    PrivateWorkbookDatabaseRow,
    WorkbookScriptRow,
    assert_team_member,
    delete_private_database,
    delete_script,
    get_private_database,
    insert_private_database,
    list_private_databases,
    list_private_scripts,
    list_scripts,
    upsert_private_script,
    upsert_script,
)
from server.workbook.schemas import (
    CreatePrivateWorkbookDatabaseRequest,
    CreatePrivateWorkbookDatabaseResponse,
    PrivateWorkbookDatabase,
    PrivateWorkbookDatabasesResponse,
    PrivateWorkbookScriptsResponse,
    SavePrivateWorkbookScriptRequest,
    SavePrivateWorkbookScriptResponse,
    SaveWorkbookScriptRequest,
    SaveWorkbookScriptResponse,
    StorageQuotaInfo,
    WorkbookColumnMeta,
    WorkbookMetaResponse,
    WorkbookQueryRequest,
    WorkbookQueryResponse,
    WorkbookSchemaResponse,
    WorkbookScriptItem,
    WorkbookScriptsResponse,
    WorkbookTable,
    WorkbookTableColumn,
)
from server.workbook.sql_guard import is_read_query

SQL_BODY_LIMIT = 320 * 1024


def _actor_team(actor: Actor) -> str:
    if actor.team_id is None:
        raise TesterError(
            "auth.no_team", "Select a team before using the workbook.", 409
        )
    return actor.team_id


def _workbook_path(actor: Actor) -> Any:
    team_id = _actor_team(actor)
    conn = open_connection(get_db_path())
    try:
        assert_team_member(conn, actor.user_id, team_id)
    except PermissionError as exc:
        raise TesterError("auth.forbidden", str(exc), 403) from exc
    finally:
        conn.close()
    return team_workbook_db_path(team_id)


def require_private_workbook_scope(
    connection: ASGIConnection[Any, Any, Any, Any], _: BaseRouteHandler
) -> None:
    actor = connection.scope["state"].get("actor")
    if (
        isinstance(actor, Actor)
        and actor.credential == "access_token"
        and "workbook.private" not in actor.scopes
    ):
        raise TesterError(
            "auth.forbidden", "The workbook.private token scope is required.", 403
        )


def _private_workbook(
    actor: Actor, database_id: str
) -> tuple[Any, PrivateWorkbookDatabaseRow]:
    try:
        db_path = private_workbook_db_path(actor.user_id, database_id)
    except ValueError as exc:
        raise TesterError("workbook.not_found", "Database not found.", 404) from exc

    conn = open_connection(get_db_path())
    try:
        database = get_private_database(conn, actor.user_id, database_id)
    finally:
        conn.close()
    if database is None:
        raise TesterError("workbook.not_found", "Database not found.", 404)
    return db_path, database


def _schema_response(db_path: Any) -> WorkbookSchemaResponse:
    raw = introspect_schema(db_path)
    tables = [
        WorkbookTable(
            name=t["name"],
            kind=t["kind"],
            columns=[
                WorkbookTableColumn(
                    name=c["name"],
                    type=c["type"],
                    not_null=c["notNull"],
                    pk=c["pk"],
                )
                for c in t["columns"]
            ],
        )
        for t in raw["tables"]
    ]
    return WorkbookSchemaResponse(database=str(raw["database"]), tables=tables)


@get(
    "/api/workbook/databases",
    guards=[require_actor, require_private_workbook_scope],
)
async def private_workbook_databases(
    request: Request[Any, Any, Any],
) -> PrivateWorkbookDatabasesResponse:
    actor: Actor = request.scope["state"]["actor"]
    conn = open_connection(get_db_path())
    try:
        rows = list_private_databases(conn, actor.user_id)
        policy = parse_platform_settings(get_platform_settings_from_db(conn))
    finally:
        conn.close()

    db_items: list[PrivateWorkbookDatabase] = []
    for row in rows:
        try:
            db_p = private_workbook_db_path(actor.user_id, row["id"])
            size_b = get_database_file_size_bytes(db_p)
        except Exception:
            size_b = None
        db_items.append(
            PrivateWorkbookDatabase(
                id=row["id"],
                name=row["name"],
                created_at=row["created_at"],
                updated_at=row["updated_at"],
                size_bytes=size_b,
                is_user_created=True,
            )
        )

    user_storage_bytes = get_user_database_storage_bytes(actor.user_id)
    quota_info = StorageQuotaInfo(
        used_bytes=user_storage_bytes,
        quota_mb=policy.max_user_database_size_mb,
        used_mb=round(user_storage_bytes / (1024 * 1024), 2),
    )

    return PrivateWorkbookDatabasesResponse(
        databases=db_items,
        storage=quota_info,
    )


@post(
    "/api/workbook/databases",
    guards=[web_client_guard, require_actor, require_private_workbook_scope],
    status_code=201,
)
async def private_workbook_database_create(
    request: Request[Any, Any, Any], data: CreatePrivateWorkbookDatabaseRequest
) -> CreatePrivateWorkbookDatabaseResponse:
    actor: Actor = request.scope["state"]["actor"]
    conn = open_connection(get_db_path())
    try:
        from server.auth.repository import (
            get_platform_settings_from_db,
            parse_platform_settings,
        )

        policy = parse_platform_settings(get_platform_settings_from_db(conn))
        if actor.platform_role != "admin" and not policy.allow_personal_workbook:
            raise TesterError(
                "auth.forbidden",
                "Personal workbook creation is disabled by platform policy.",
                403,
            )
    finally:
        conn.close()

    name = data.name.strip()
    if not name or len(name) > 64 or any(ord(char) < 32 for char in name):
        raise TesterError(
            "workbook.invalid_request", "Database name must be 1 to 64 characters.", 400
        )

    database_id = str(uuid_utils.uuid7())
    db_path = private_workbook_db_path(actor.user_id, database_id)
    conn = open_connection(get_db_path())
    try:
        policy = parse_platform_settings(get_platform_settings_from_db(conn))
    finally:
        conn.close()
    if policy.max_user_database_size_mb and policy.max_user_database_size_mb > 0:
        quota_bytes = policy.max_user_database_size_mb * 1024 * 1024
        used_bytes = get_user_database_storage_bytes(actor.user_id)
        if used_bytes >= quota_bytes:
            used_mb = used_bytes / (1024 * 1024)
            raise TesterError(
                "workbook.quota_exceeded",
                f"Personal storage limit reached ({used_mb:.1f} MB used / {policy.max_user_database_size_mb} MB limit). "
                f"Delete unused databases to free up space.",
                413,
            )

    now_ms = int(time.time() * 1000)
    writer: DatabaseWriter = request.app.state.db_writer
    try:
        saved = await writer.execute_write(
            lambda conn: insert_private_database(
                conn,
                database_id=database_id,
                owner_user_id=actor.user_id,
                name=name,
                now_ms=now_ms,
            )
        )
    except ValueError as exc:
        raise TesterError("workbook.duplicate_database", str(exc), 409) from exc
    try:
        ensure_workbook_database(db_path)
    except Exception:
        await writer.execute_write(
            lambda conn: delete_private_database(conn, actor.user_id, database_id)
        )
        raise
    return CreatePrivateWorkbookDatabaseResponse(
        database=PrivateWorkbookDatabase(**saved)
    )


@get(
    "/api/workbook/databases/{database_id:str}/schema",
    guards=[require_actor, require_private_workbook_scope],
)
async def private_workbook_schema(
    request: Request[Any, Any, Any], database_id: str
) -> WorkbookSchemaResponse:
    actor: Actor = request.scope["state"]["actor"]
    db_path, _database = _private_workbook(actor, database_id)
    return await anyio.to_thread.run_sync(_schema_response, db_path)


@delete(
    "/api/workbook/databases/{database_id:str}",
    guards=[web_client_guard, require_actor, require_private_workbook_scope],
    status_code=200,
)
async def private_workbook_database_delete(
    request: Request[Any, Any, Any], database_id: str
) -> dict[str, bool]:
    actor: Actor = request.scope["state"]["actor"]
    db_path, _database = _private_workbook(actor, database_id)

    # 1. Stop any currently active query on this database
    cancel_workbook_query(actor.user_id, database_id)

    # 2. Close and evict cached connections
    close_workbook_connection(db_path)

    # 3. Delete database record & associated scripts from DB
    writer: DatabaseWriter = request.app.state.db_writer
    removed = await writer.execute_write(
        lambda conn: delete_private_database(conn, actor.user_id, database_id)
    )
    if not removed:
        raise TesterError("workbook.not_found", "Database not found.", 404)

    # 4. Remove physical database files on disk
    remove_private_workbook_db_files(actor.user_id, database_id)
    return {"ok": True}


@post(
    "/api/workbook/databases/{database_id:str}/cancel",
    guards=[web_client_guard, require_actor, require_private_workbook_scope],
    status_code=200,
)
async def private_workbook_cancel(
    request: Request[Any, Any, Any], database_id: str
) -> dict[str, bool]:
    actor: Actor = request.scope["state"]["actor"]
    ok = cancel_workbook_query(actor.user_id, database_id)
    return {"ok": ok}


@post(
    "/api/workbook/databases/{database_id:str}/query",
    guards=[web_client_guard, require_actor, require_private_workbook_scope],
    request_max_body_size=SQL_BODY_LIMIT,
)
async def private_workbook_query(
    request: Request[Any, Any, Any], database_id: str, data: WorkbookQueryRequest
) -> WorkbookQueryResponse:
    actor: Actor = request.scope["state"]["actor"]
    db_path, _database = _private_workbook(actor, database_id)

    # Check quota for write statements
    if not is_read_query(data.sql):
        conn = open_connection(get_db_path())
        try:
            policy = parse_platform_settings(get_platform_settings_from_db(conn))
        finally:
            conn.close()
        if policy.max_user_database_size_mb and policy.max_user_database_size_mb > 0:
            quota_bytes = policy.max_user_database_size_mb * 1024 * 1024
            used_bytes = get_user_database_storage_bytes(actor.user_id)
            if used_bytes >= quota_bytes:
                used_mb = used_bytes / (1024 * 1024)
                raise TesterError(
                    "workbook.quota_exceeded",
                    f"Storage quota reached ({used_mb:.1f} MB used / {policy.max_user_database_size_mb} MB limit). "
                    f"Cannot write data until unused databases are deleted.",
                    413,
                )
    try:
        result = await run_workbook_query_async(
            actor.user_id,
            database_id,
            db_path,
            data.sql,
            data.max_rows,
            timeout_seconds=data.timeout_seconds,
            request=request,
        )
    except BaseExceptionGroup as eg:
        for sub in eg.exceptions:
            if isinstance(sub, TimeoutError):
                raise TesterError("workbook.timeout", str(sub), 408) from sub
            if isinstance(sub, ValueError):
                raise TesterError("workbook.invalid_sql", str(sub), 400) from sub
            if isinstance(sub, PermissionError):
                raise TesterError("workbook.forbidden", str(sub), 403) from sub
        if "interrupted" in str(eg).lower():
            raise TesterError(
                "workbook.interrupted", "Query was cancelled.", 499
            ) from eg
        first_err = eg.exceptions[0] if eg.exceptions else eg
        raise TesterError("workbook.invalid_sql", str(first_err), 400) from first_err
    except TimeoutError as exc:
        raise TesterError("workbook.timeout", str(exc), 408) from exc
    except ValueError as exc:
        raise TesterError("workbook.invalid_sql", str(exc), 400) from exc
    except PermissionError as exc:
        raise TesterError("workbook.forbidden", str(exc), 403) from exc
    except Exception as exc:
        if "interrupted" in str(exc).lower():
            raise TesterError(
                "workbook.interrupted", "Query was cancelled.", 499
            ) from exc
        raise
    columns = None
    if result["columns"] is not None:
        columns = [
            WorkbookColumnMeta(name=c["name"], type=c.get("type"))
            for c in result["columns"]
        ]
    return WorkbookQueryResponse(
        kind=str(result["kind"]),
        columns=columns,
        rows=result["rows"],
        rows_affected=result["rowsAffected"],
        truncated=bool(result["truncated"]),
        duration_ms=int(result["durationMs"]),
        warning=result.get("warning"),
    )


@get(
    "/api/workbook/databases/{database_id:str}/scripts",
    guards=[require_actor, require_private_workbook_scope],
)
async def private_workbook_scripts_list(
    request: Request[Any, Any, Any], database_id: str
) -> PrivateWorkbookScriptsResponse:
    actor: Actor = request.scope["state"]["actor"]
    _db_path, _database = _private_workbook(actor, database_id)
    conn = open_connection(get_db_path())
    try:
        items = list_private_scripts(conn, actor.user_id, database_id)
    finally:
        conn.close()
    return PrivateWorkbookScriptsResponse(
        scripts=[
            WorkbookScriptItem(
                id=item["id"],
                title=item["title"],
                sql_text=item["sql_text"],
                updated_at=item["updated_at"],
            )
            for item in items
        ]
    )


@post(
    "/api/workbook/databases/{database_id:str}/scripts",
    guards=[web_client_guard, require_actor, require_private_workbook_scope],
    request_max_body_size=SQL_BODY_LIMIT,
)
async def private_workbook_scripts_save(
    request: Request[Any, Any, Any],
    database_id: str,
    data: SavePrivateWorkbookScriptRequest,
) -> SavePrivateWorkbookScriptResponse:
    actor: Actor = request.scope["state"]["actor"]
    _db_path, _database = _private_workbook(actor, database_id)
    title = data.title.strip()
    if not title or len(title) > 120:
        raise TesterError("workbook.invalid_request", "Title is required.", 400)
    writer: DatabaseWriter = request.app.state.db_writer
    now_ms = int(time.time() * 1000)
    saved = await writer.execute_write(
        lambda conn: upsert_private_script(
            conn,
            owner_user_id=actor.user_id,
            database_id=database_id,
            script_id=data.id,
            title=title,
            sql_text=data.sql_text,
            now_ms=now_ms,
        )
    )
    if saved is None:
        raise TesterError("workbook.not_found", "Script not found.", 404)
    return SavePrivateWorkbookScriptResponse(script=WorkbookScriptItem(**saved))


@get(
    "/api/workbook/meta",
    guards=[require_actor, require_token_scope("workbook.team"), require_team_context],
)
async def workbook_meta(request: Request[Any, Any, Any]) -> WorkbookMetaResponse:
    actor: Actor = request.scope["state"]["actor"]
    _workbook_path(actor)
    return WorkbookMetaResponse(engine="sqlite", label="Team workbook")


@get(
    "/api/workbook/schema",
    guards=[require_actor, require_token_scope("workbook.team"), require_team_context],
)
async def workbook_schema(request: Request[Any, Any, Any]) -> WorkbookSchemaResponse:
    actor: Actor = request.scope["state"]["actor"]
    db_path = _workbook_path(actor)
    return await anyio.to_thread.run_sync(_schema_response, db_path)
    raw = introspect_schema(db_path)
    tables = [
        WorkbookTable(
            name=t["name"],
            kind=t["kind"],
            columns=[
                WorkbookTableColumn(
                    name=c["name"],
                    type=c["type"],
                    not_null=c["notNull"],
                    pk=c["pk"],
                )
                for c in t["columns"]
            ],
        )
        for t in raw["tables"]
    ]
    return WorkbookSchemaResponse(database=str(raw["database"]), tables=tables)


@post(
    "/api/workbook/query",
    guards=[
        web_client_guard,
        require_actor,
        require_token_scope("workbook.team"),
        require_team_context,
    ],
    request_max_body_size=SQL_BODY_LIMIT,
)
async def workbook_query(
    request: Request[Any, Any, Any], data: WorkbookQueryRequest
) -> WorkbookQueryResponse:
    actor: Actor = request.scope["state"]["actor"]
    if actor.credential == "access_token" and "*" not in actor.scopes:
        needed_scope = "database.query" if is_read_query(data.sql) else "database.write"
        if needed_scope not in actor.scopes:
            raise TesterError(
                "auth.forbidden",
                f"Required token scope missing: {needed_scope}.",
                403,
            )
    db_path = _workbook_path(actor)
    try:
        result = execute_workbook_query(db_path, data.sql, data.max_rows)
    except ValueError as exc:
        raise TesterError("workbook.invalid_sql", str(exc), 400) from exc

    columns = None
    if result["columns"] is not None:
        columns = [
            WorkbookColumnMeta(name=c["name"], type=c.get("type"))
            for c in result["columns"]
        ]
    return WorkbookQueryResponse(
        kind=str(result["kind"]),
        columns=columns,
        rows=result["rows"],
        rows_affected=result["rowsAffected"],
        truncated=bool(result["truncated"]),
        duration_ms=int(result["durationMs"]),
        warning=result.get("warning"),
    )


@get(
    "/api/workbook/scripts",
    guards=[require_actor, require_token_scope("workbook.team"), require_team_context],
)
async def workbook_scripts_list(
    request: Request[Any, Any, Any],
) -> WorkbookScriptsResponse:
    actor: Actor = request.scope["state"]["actor"]
    team_id = _actor_team(actor)
    conn = open_connection(get_db_path())
    try:
        assert_team_member(conn, actor.user_id, team_id)
        items = list_scripts(conn, team_id)
    except PermissionError as exc:
        raise TesterError("auth.forbidden", str(exc), 403) from exc
    finally:
        conn.close()
    scripts = [
        WorkbookScriptItem(
            id=i["id"],
            title=i["title"],
            sql_text=i["sqlText"],
            updated_at=i["updatedAt"],
        )
        for i in items
    ]
    return WorkbookScriptsResponse(scripts=scripts)


@post(
    "/api/workbook/scripts",
    guards=[
        web_client_guard,
        require_actor,
        require_token_scope("workbook.team"),
        require_team_context,
    ],
    request_max_body_size=SQL_BODY_LIMIT,
)
async def workbook_scripts_save(
    request: Request[Any, Any, Any], data: SaveWorkbookScriptRequest
) -> SaveWorkbookScriptResponse:
    actor: Actor = request.scope["state"]["actor"]
    team_id = _actor_team(actor)
    title = data.title.strip()
    if not title:
        raise TesterError("workbook.invalid_request", "Title is required.", 400)

    writer: DatabaseWriter = request.app.state.db_writer
    now_ms = int(time.time() * 1000)

    def write(conn: Any) -> WorkbookScriptRow:
        assert_team_member(conn, actor.user_id, team_id)
        return upsert_script(
            conn,
            team_id=team_id,
            owner_user_id=actor.user_id,
            script_id=data.id,
            title=title,
            sql_text=data.sql_text,
            now_ms=now_ms,
        )

    saved = await writer.execute_write(write)
    script = WorkbookScriptItem(
        id=saved["id"],
        title=saved["title"],
        sql_text=saved["sqlText"],
        updated_at=saved["updatedAt"],
    )
    return SaveWorkbookScriptResponse(script=script)


@delete(
    "/api/workbook/scripts/{script_id:str}",
    guards=[
        web_client_guard,
        require_actor,
        require_token_scope("workbook.team"),
        require_team_context,
    ],
    status_code=200,
)
async def workbook_scripts_delete(
    request: Request[Any, Any, Any], script_id: str
) -> dict[str, bool]:
    actor: Actor = request.scope["state"]["actor"]
    team_id = _actor_team(actor)
    writer: DatabaseWriter = request.app.state.db_writer

    def write(conn: Any) -> bool:
        assert_team_member(conn, actor.user_id, team_id)
        return delete_script(conn, team_id, script_id)

    removed = await writer.execute_write(write)
    if not removed:
        raise TesterError("workbook.not_found", "Script not found.", 404)
    return {"ok": True}


workbook_handlers = [
    private_workbook_databases,
    private_workbook_database_create,
    private_workbook_database_delete,
    private_workbook_schema,
    private_workbook_cancel,
    private_workbook_query,
    private_workbook_scripts_list,
    private_workbook_scripts_save,
    workbook_meta,
    workbook_schema,
    workbook_query,
    workbook_scripts_list,
    workbook_scripts_save,
    workbook_scripts_delete,
]
