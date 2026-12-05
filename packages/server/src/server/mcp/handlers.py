import asyncio
import logging
import time
from pathlib import Path
from typing import Annotated, Any, Literal

import apsw
import msgspec
import uuid_utils

from server.auth.repository import get_user_teams
from server.connections.schemas import (
    CancelQueryRequest,
    ConnectionQueryRequest,
    ConnectionQueryResponse,
    ConnectionTestResponse,
    ConnectionView,
    Service,
    TestConnectionRequest,
)
from server.errors import TesterError
from server.mcp.context import ToolContext
from server.tunnels.schemas import ProbeResponse
from server.workbook.engine import (
    ensure_workbook_database,
    execute_workbook_query,
    introspect_schema,
)
from server.workbook.paths import private_workbook_db_path, team_workbook_db_path
from server.workbook.repository import (
    assert_team_member,
    delete_private_database,
    get_private_database,
    insert_private_database,
    list_private_databases,
    list_private_scripts,
    list_scripts,
    upsert_private_script,
    upsert_script,
)
from server.workbook.schemas import (
    PrivateWorkbookDatabase,
    WorkbookColumnMeta,
    WorkbookQueryResponse,
    WorkbookSchemaResponse,
    WorkbookScriptItem,
    WorkbookTable,
    WorkbookTableColumn,
)

logger = logging.getLogger(__name__)

Payload = dict[str, Any] | msgspec.Struct

SQLITE_MAX_ROWS = 5000
COUCHBASE_MAX_ROWS = 10000
MAX_SCRIPT_CHARS = 65536


class Arguments(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True, kw_only=True
):
    pass


DatabaseId = Annotated[
    str,
    msgspec.Meta(min_length=1, max_length=64, description="Id from `list_databases`."),
]
ConnectionId = Annotated[
    str,
    msgspec.Meta(
        min_length=1, max_length=64, description="Id from `list_connections`."
    ),
]
ScriptId = Annotated[
    str | None,
    msgspec.Meta(description="Id of a saved script to overwrite. Omit to add one."),
]
Title = Annotated[
    str, msgspec.Meta(min_length=1, max_length=120, description="Script title.")
]
ScriptText = Annotated[
    str, msgspec.Meta(max_length=MAX_SCRIPT_CHARS, description="Script body.")
]
SqliteRows = Annotated[
    int,
    msgspec.Meta(ge=1, le=SQLITE_MAX_ROWS, description="Most rows to return."),
]
CouchbaseRows = Annotated[
    int,
    msgspec.Meta(ge=1, le=COUCHBASE_MAX_ROWS, description="Most rows to return."),
]
ServiceArg = Annotated[
    Service,
    msgspec.Meta(
        description="`query` runs SQL++ on the Query service; `analytics` uses "
        "the connection's Analytics endpoint."
    ),
]


def _now_ms() -> int:
    return int(time.time() * 1000)


def _read_only(ctx: ToolContext) -> bool:
    actor = ctx.actor
    return actor.credential == "access_token" and "database.write" not in actor.scopes


# Account


async def whoami(ctx: ToolContext, _: None) -> Payload:
    actor = ctx.actor
    return {
        "user": {
            "id": actor.user_id,
            "email": actor.email,
            "fullName": actor.full_name,
            "platformRole": actor.platform_role,
        },
        "tokenTeam": {"id": actor.team_id, "role": actor.team_role},
        "scopes": sorted(actor.scopes),
    }


async def list_teams(ctx: ToolContext, _: None) -> Payload:
    actor = ctx.actor
    teams = ctx.read(lambda conn: get_user_teams(conn, actor.user_id))
    return {
        "teams": [
            {
                "id": team["id"],
                "name": team["name"],
                "role": team["role"],
                "current": team["id"] == actor.team_id,
            }
            for team in teams
        ]
    }


async def list_access(ctx: ToolContext, _: None) -> Payload:
    return {
        "teamId": ctx.actor.team_id,
        "owned": [],
        "sharedWithMe": [],
        "note": (
            "No shared resources exist yet. Access is limited to this user "
            "and this token's team."
        ),
    }


# Tunnels


class ProbeTargetArguments(Arguments):
    target_id: Annotated[
        str,
        msgspec.Meta(
            min_length=1, max_length=64, description="Id from `list_targets`."
        ),
    ]
    access: Annotated[
        Literal["read", "write"] | None,
        msgspec.Meta(
            description="Access to probe with. Defaults to the lowest granted."
        ),
    ] = None


async def list_targets(ctx: ToolContext, _: None) -> Payload:
    return {"targets": ctx.require_tunnels().mcp_targets(ctx.actor)}


async def probe_target(ctx: ToolContext, args: ProbeTargetArguments) -> ProbeResponse:
    return await ctx.require_tunnels().probe(
        ctx.actor, args.target_id, args.access, ctx.request_id
    )


async def list_access_requests(ctx: ToolContext, _: None) -> Payload:
    return {"requests": ctx.require_tunnels().my_requests(ctx.actor)}


# SQLite


def _schema(db_path: Path) -> WorkbookSchemaResponse:
    raw = introspect_schema(db_path)
    return WorkbookSchemaResponse(
        database=str(raw["database"]),
        tables=[
            WorkbookTable(
                name=table["name"],
                kind=table["kind"],
                columns=[
                    WorkbookTableColumn(
                        name=column["name"],
                        type=column["type"],
                        not_null=column["notNull"],
                        pk=column["pk"],
                    )
                    for column in table["columns"]
                ],
            )
            for table in raw["tables"]
        ],
    )


async def _run_sqlite(
    db_path: Path, sql: str, max_rows: int, *, read_only: bool
) -> WorkbookQueryResponse:
    try:
        result = await asyncio.to_thread(
            execute_workbook_query, db_path, sql, max_rows, read_only=read_only
        )
    except PermissionError as exc:
        raise TesterError(
            "auth.forbidden",
            f"{exc} This token has database.query but not database.write.",
            403,
        ) from exc
    except ValueError as exc:
        raise TesterError("workbook.invalid_sql", str(exc), 400) from exc
    columns = None
    if result["columns"] is not None:
        columns = [
            WorkbookColumnMeta(name=column["name"], type=column.get("type"))
            for column in result["columns"]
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


def _private_database(ctx: ToolContext, database_id: str) -> Path:
    user_id = ctx.actor.user_id
    try:
        db_path = private_workbook_db_path(user_id, database_id)
    except ValueError as exc:
        raise TesterError("workbook.not_found", "Database not found.", 404) from exc
    if ctx.read(lambda conn: get_private_database(conn, user_id, database_id)) is None:
        raise TesterError("workbook.not_found", "Database not found.", 404)
    return db_path


class CreateDatabaseArguments(Arguments):
    name: Annotated[
        str, msgspec.Meta(min_length=1, max_length=64, description="Database name.")
    ]


class DatabaseArguments(Arguments):
    database_id: DatabaseId


class QueryDatabaseArguments(Arguments):
    database_id: DatabaseId
    sql: Annotated[
        str,
        msgspec.Meta(
            min_length=1,
            max_length=65536,
            description="One SQLite statement. Tokens without database.write can "
            "only run SELECT, WITH, PRAGMA, and EXPLAIN.",
        ),
    ]
    max_rows: SqliteRows = 100


class SaveDatabaseScriptArguments(Arguments):
    database_id: DatabaseId
    title: Title
    sql_text: ScriptText = ""
    script_id: ScriptId = None


async def list_databases(ctx: ToolContext, _: None) -> Payload:
    user_id = ctx.actor.user_id
    rows = ctx.read(lambda conn: list_private_databases(conn, user_id))
    dbs: list[PrivateWorkbookDatabase] = [
        PrivateWorkbookDatabase(
            id=row["id"],
            name=row["name"],
            created_at=row["created_at"],
            updated_at=row["updated_at"],
            engine="sqlite",
        )
        for row in rows
    ]
    if ctx.connections is not None:
        try:
            views = ctx.connections.list_views(ctx.actor)
            for view in views:
                cfg = getattr(view, view.engine, None)
                if cfg is None:
                    cfg = (
                        view.postgres
                        or view.mysql
                        or view.mariadb
                        or view.oracle
                        or view.mssql
                        or view.couchbase
                    )
                db_name = (
                    getattr(cfg, "database", None)
                    or getattr(cfg, "bucket", None)
                    or getattr(cfg, "service_name", None)
                    if cfg is not None
                    else None
                )
                readonly = getattr(cfg, "readonly", False) if cfg is not None else False
                dbs.append(
                    PrivateWorkbookDatabase(
                        id=view.id,
                        name=view.name,
                        created_at=view.created_at,
                        updated_at=view.updated_at,
                        engine=view.engine,
                        database=db_name,
                        readonly=readonly,
                        is_connection=True,
                    )
                )
        except Exception as exc:
            logger.warning("Failed to list connections in list_databases: %s", exc)
    return {"databases": dbs}


async def create_database(ctx: ToolContext, args: CreateDatabaseArguments) -> Payload:
    name = args.name.strip()
    if not name or any(ord(char) < 32 for char in name):
        raise TesterError(
            "workbook.invalid_request", "Database name must be 1 to 64 characters.", 400
        )
    user_id = ctx.actor.user_id
    database_id = str(uuid_utils.uuid7())
    try:
        db_path = private_workbook_db_path(user_id, database_id)
    except ValueError as exc:
        raise TesterError(
            "workbook.invalid_request", "This account can't own databases.", 400
        ) from exc
    writer = ctx.require_writer()
    try:
        saved = await writer.execute_write(
            lambda conn: insert_private_database(
                conn,
                database_id=database_id,
                owner_user_id=user_id,
                name=name,
                now_ms=_now_ms(),
            )
        )
    except ValueError as exc:
        raise TesterError("workbook.duplicate_database", str(exc), 409) from exc
    try:
        ensure_workbook_database(db_path)
    except Exception:
        await writer.execute_write(
            lambda conn: delete_private_database(conn, user_id, database_id)
        )
        raise
    return {"database": PrivateWorkbookDatabase(**saved)}


async def describe_database(
    ctx: ToolContext, args: DatabaseArguments
) -> WorkbookSchemaResponse:
    try:
        return _schema(_private_database(ctx, args.database_id))
    except TesterError as exc:
        if exc.code == "workbook.not_found" and ctx.connections is not None:
            try:
                return await ctx.connections.schema(
                    ctx.actor, args.database_id, "query", ctx.request_id
                )
            except TesterError:
                pass
        raise


async def query_database(
    ctx: ToolContext, args: QueryDatabaseArguments
) -> WorkbookQueryResponse:
    try:
        db_path = _private_database(ctx, args.database_id)
        return await _run_sqlite(
            db_path, args.sql, args.max_rows, read_only=_read_only(ctx)
        )
    except TesterError as exc:
        if exc.code == "workbook.not_found" and ctx.connections is not None:
            try:
                res = await ctx.connections.query(
                    ctx.actor,
                    args.database_id,
                    ConnectionQueryRequest(
                        statement=args.sql,
                        service="query",
                        max_rows=args.max_rows,
                    ),
                    ctx.request_id,
                )
                columns = None
                if res.columns is not None:
                    columns = [
                        WorkbookColumnMeta(name=c.name, type=c.type)
                        for c in res.columns
                    ]
                warning = None
                if res.truncated:
                    warning = (
                        f"Output capped at {args.max_rows:,} rows by tool limit. "
                        "Configure max_rows parameter to retrieve more rows."
                    )
                elif res.warnings:
                    warning = "; ".join(res.warnings)
                return WorkbookQueryResponse(
                    kind=res.kind,
                    columns=columns,
                    rows=res.rows,
                    rows_affected=res.rows_affected,
                    truncated=res.truncated,
                    duration_ms=res.duration_ms,
                    warning=warning,
                )
            except TesterError:
                pass
        raise


async def list_database_scripts(ctx: ToolContext, args: DatabaseArguments) -> Payload:
    _private_database(ctx, args.database_id)
    user_id = ctx.actor.user_id
    rows = ctx.read(lambda conn: list_private_scripts(conn, user_id, args.database_id))
    return {"scripts": [WorkbookScriptItem(**row) for row in rows]}


async def save_database_script(
    ctx: ToolContext, args: SaveDatabaseScriptArguments
) -> Payload:
    _private_database(ctx, args.database_id)
    title = args.title.strip()
    if not title:
        raise TesterError("workbook.invalid_request", "Title is required.", 400)
    user_id = ctx.actor.user_id
    saved = await ctx.require_writer().execute_write(
        lambda conn: upsert_private_script(
            conn,
            owner_user_id=user_id,
            database_id=args.database_id,
            script_id=args.script_id,
            title=title,
            sql_text=args.sql_text,
            now_ms=_now_ms(),
        )
    )
    if saved is None:
        raise TesterError("workbook.not_found", "Script not found.", 404)
    return {"script": WorkbookScriptItem(**saved)}


# Team workbook


class QueryTeamWorkbookArguments(Arguments):
    sql: Annotated[
        str,
        msgspec.Meta(
            min_length=1,
            max_length=65536,
            description="One SQLite statement for the token team's shared workbook.",
        ),
    ]
    max_rows: SqliteRows = 100


class SaveTeamScriptArguments(Arguments):
    title: Title
    sql_text: ScriptText = ""
    script_id: ScriptId = None


def _team(ctx: ToolContext) -> str:
    actor = ctx.actor
    team_id = actor.team_id
    if team_id is None:
        raise TesterError("auth.no_team", "This token is not bound to a team.", 409)

    def check(conn: apsw.Connection) -> None:
        assert_team_member(conn, actor.user_id, team_id)

    try:
        ctx.read(check)
    except PermissionError as exc:
        raise TesterError("auth.forbidden", str(exc), 403) from exc
    return team_id


async def describe_team_workbook(ctx: ToolContext, _: None) -> WorkbookSchemaResponse:
    return _schema(team_workbook_db_path(_team(ctx)))


async def query_team_workbook(
    ctx: ToolContext, args: QueryTeamWorkbookArguments
) -> WorkbookQueryResponse:
    db_path = team_workbook_db_path(_team(ctx))
    return await _run_sqlite(
        db_path, args.sql, args.max_rows, read_only=_read_only(ctx)
    )


async def list_team_scripts(ctx: ToolContext, _: None) -> Payload:
    team_id = _team(ctx)
    rows = ctx.read(lambda conn: list_scripts(conn, team_id))
    return {
        "scripts": [
            WorkbookScriptItem(
                id=row["id"],
                title=row["title"],
                sql_text=row["sqlText"],
                updated_at=row["updatedAt"],
            )
            for row in rows
        ]
    }


async def save_team_script(ctx: ToolContext, args: SaveTeamScriptArguments) -> Payload:
    team_id = _team(ctx)
    title = args.title.strip()
    if not title:
        raise TesterError("workbook.invalid_request", "Title is required.", 400)
    user_id = ctx.actor.user_id

    def write(conn: apsw.Connection) -> Any:
        assert_team_member(conn, user_id, team_id)
        return upsert_script(
            conn,
            team_id=team_id,
            owner_user_id=user_id,
            script_id=args.script_id,
            title=title,
            sql_text=args.sql_text,
            now_ms=_now_ms(),
        )

    try:
        saved = await ctx.require_writer().execute_write(write)
    except PermissionError as exc:
        raise TesterError("auth.forbidden", str(exc), 403) from exc
    return {
        "script": WorkbookScriptItem(
            id=saved["id"],
            title=saved["title"],
            sql_text=saved["sqlText"],
            updated_at=saved["updatedAt"],
        )
    }


# Couchbase connections


class ConnectionArguments(Arguments):
    connection_id: ConnectionId


class DescribeConnectionArguments(Arguments):
    connection_id: ConnectionId
    service: ServiceArg = "query"


class QueryConnectionArguments(Arguments):
    connection_id: ConnectionId
    statement: Annotated[
        str,
        msgspec.Meta(
            min_length=1,
            max_length=65536,
            description="One SQL or SQL++ statement. Runs read-only unless the connection "
            "allows writes and the token has database.write.",
        ),
    ]
    service: ServiceArg = "query"
    max_rows: CouchbaseRows = 100


class SaveConnectionScriptArguments(Arguments):
    connection_id: ConnectionId
    title: Title
    sql_text: ScriptText = ""
    script_id: ScriptId = None


def _connection_summary(view: ConnectionView) -> dict[str, Any]:
    if view.engine == "couchbase" and view.couchbase is not None:
        config = view.couchbase
        routes: dict[str, list[dict[str, Any]]] = {
            "query": [
                {"kind": route.kind, "label": route.label or None}
                for route in config.query.routes
            ]
        }
        if config.analytics is not None:
            routes["analytics"] = [
                {"kind": route.kind, "label": route.label or None}
                for route in config.analytics.routes
            ]
        return {
            "id": view.id,
            "name": view.name,
            "engine": view.engine,
            "bucket": config.bucket,
            "scope": config.scope,
            "readonly": config.readonly,
            "services": list(routes),
            "strategy": config.routing.strategy,
            "routes": routes,
            "updatedAt": view.updated_at,
        }

    cfg = getattr(view, view.engine, None)
    if cfg is None:
        cfg = (
            view.postgres
            or view.mysql
            or view.mariadb
            or view.oracle
            or view.mssql
            or view.couchbase
        )

    target_id = getattr(cfg, "target_id", None) if cfg is not None else None
    if target_id:
        routes = {"query": [{"kind": "tunnel", "label": f"target:{target_id}"}]}
    else:
        host = getattr(cfg, "host", "localhost") if cfg is not None else "localhost"
        port = getattr(cfg, "port", 0) if cfg is not None else 0
        routes = {"query": [{"kind": "direct", "label": f"{host}:{port}"}]}

    db_name = (
        getattr(cfg, "database", None)
        or getattr(cfg, "service_name", None)
        or getattr(cfg, "bucket", None)
        if cfg is not None
        else None
    )
    readonly = getattr(cfg, "readonly", False) if cfg is not None else False
    username = getattr(cfg, "username", None) if cfg is not None else None

    return {
        "id": view.id,
        "name": view.name,
        "engine": view.engine,
        "database": db_name,
        "username": username,
        "readonly": readonly,
        "services": ["query"],
        "strategy": "direct" if not target_id else "tunnel",
        "routes": routes,
        "updatedAt": view.updated_at,
    }


async def list_connections(ctx: ToolContext, _: None) -> Payload:
    views = ctx.require_connections().list_views(ctx.actor)
    return {"connections": [_connection_summary(view) for view in views]}


async def describe_connection(
    ctx: ToolContext, args: DescribeConnectionArguments
) -> WorkbookSchemaResponse:
    return await ctx.require_connections().schema(
        ctx.actor, args.connection_id, args.service, ctx.request_id
    )


async def query_connection(
    ctx: ToolContext, args: QueryConnectionArguments
) -> ConnectionQueryResponse:
    service = ctx.require_connections()
    client_context_id = str(uuid_utils.uuid7())

    async def cancel() -> None:
        await service.cancel(
            ctx.actor,
            args.connection_id,
            CancelQueryRequest(client_context_id=client_context_id),
        )

    ctx.on_cancel = cancel
    return await service.query(
        ctx.actor,
        args.connection_id,
        ConnectionQueryRequest(
            statement=args.statement,
            service=args.service,
            max_rows=args.max_rows,
            client_context_id=client_context_id,
        ),
        ctx.request_id,
    )


async def test_connection(
    ctx: ToolContext, args: ConnectionArguments
) -> ConnectionTestResponse:
    service = ctx.require_connections()
    row = service.load(ctx.actor, args.connection_id)
    req_kwargs: dict[str, Any] = {"engine": row.engine, "connection_id": row.id}
    if row.engine == "couchbase":
        req_kwargs["couchbase"] = row.config
    elif row.engine == "postgres":
        req_kwargs["postgres"] = row.config
    elif row.engine == "oracle":
        req_kwargs["oracle"] = row.config
    elif row.engine == "mysql":
        req_kwargs["mysql"] = row.config
    elif row.engine == "mariadb":
        req_kwargs["mariadb"] = row.config
    elif row.engine == "mssql":
        req_kwargs["mssql"] = row.config
    return await service.test(
        ctx.actor,
        TestConnectionRequest(**req_kwargs),
        ctx.request_id,
    )


async def list_connection_scripts(
    ctx: ToolContext, args: ConnectionArguments
) -> Payload:
    rows = ctx.require_connections().scripts(ctx.actor, args.connection_id)
    return {
        "scripts": [
            WorkbookScriptItem(
                id=row.id,
                title=row.title,
                sql_text=row.sql_text,
                updated_at=row.updated_at,
            )
            for row in rows
        ]
    }


async def save_connection_script(
    ctx: ToolContext, args: SaveConnectionScriptArguments
) -> Payload:
    saved = await ctx.require_connections().save_script(
        ctx.actor, args.connection_id, args.script_id, args.title, args.sql_text
    )
    return {
        "script": WorkbookScriptItem(
            id=saved.id,
            title=saved.title,
            sql_text=saved.sql_text,
            updated_at=saved.updated_at,
        )
    }
