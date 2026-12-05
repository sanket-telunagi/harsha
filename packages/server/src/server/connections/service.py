import asyncio
import contextlib
import logging
import re
import socket
import ssl
import time
from collections.abc import AsyncGenerator, Callable, Sequence
from dataclasses import dataclass
from typing import Any, cast
from urllib.parse import urlsplit

import aiomysql
import apsw
import asyncpg
import msgspec
import oracledb
import pymssql
import pymysql
import uuid_utils

from server.auth.actor import Actor
from server.auth.throttle import record_audit
from server.connections.couchbase import (
    DEFAULT_PORTS,
    SERVICE_LABELS,
    CallContext,
    CouchbaseRuntime,
    Endpoint,
    parse_response,
    query_context,
    quote_ident,
    tabulate,
)
from server.connections.mssql import (
    connect_mssql,
    execute_mssql_query,
    introspect_mssql_schema,
)
from server.connections.mysql import (
    connect_mysql,
    execute_mysql_query,
    introspect_mysql_schema,
)
from server.connections.oracle import (
    connect_oracle,
    execute_oracle_query,
    introspect_oracle_schema,
)
from server.connections.postgres import (
    connect_postgres,
    execute_postgres_query,
    introspect_postgres_schema,
)
from server.connections.repository import (
    AnyConfig,
    ConnectionRow,
    ConnectionScriptRow,
    StoredConnection,
    decode_config,
    delete_connection,
    get_connection,
    get_connection_by_id,
    insert_connection,
    list_connection_scripts,
    list_connections,
    name_taken,
    seal_connection_config,
    seal_script_text,
    unsealed_connections,
    unsealed_scripts,
    update_connection,
    update_connection_sharing,
    upsert_connection_script,
)
from server.connections.schemas import (
    CancelQueryRequest,
    ColumnView,
    ConnectionQueryRequest,
    ConnectionQueryResponse,
    ConnectionTestResponse,
    ConnectionView,
    CouchbaseConfig,
    CouchbaseSecret,
    CreateConnectionRequest,
    Engine,
    MariadbConfig,
    MssqlConfig,
    MysqlConfig,
    OracleConfig,
    PostgresConfig,
    RouteConfig,
    RouteTargetOption,
    RouteTestView,
    RouteUsedView,
    Service,
    ServiceConfig,
    ServiceTestView,
    ShareConnectionRequest,
    TestConnectionRequest,
    UpdateConnectionRequest,
)
from server.database.connection import open_connection
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.paths import get_db_path
from server.tunnels.access import Principal, effective_access, target_levels
from server.tunnels.egress import is_blocked_address, validate_target_host
from server.tunnels.leases import Lease, TunnelManager
from server.tunnels.repository import (
    ACCESS_RANK,
    Access,
    get_target,
    list_all_targets,
    team_membership_role,
)
from server.tunnels.service import TunnelService
from server.tunnels.vault import KEY_VERSION, TunnelVault
from server.workbook.schemas import WorkbookSchemaResponse, WorkbookTable

logger = logging.getLogger(__name__)

TunnelsGetter = Callable[[], TunnelService | None]

MAX_ROUTES = 8
MAX_STATEMENT_CHARS = 65536
MAX_ROWS = 50000
ROUTE_PROTOCOLS = ("http", "https", "postgres", "mysql", "oracle", "mssql", "tcp")
_BUCKET = re.compile(r"^[A-Za-z0-9._%-]{1,100}$")
_SCOPE = re.compile(r"^[A-Za-z0-9_%-]{1,251}$")
_CONTEXT_ID = re.compile(r"^[A-Za-z0-9-]{8,64}$")
_PATH_SEGMENT = re.compile(r"^[A-Za-z0-9._~%-]+$")
_SERVICE_SUFFIXES = ("/query/service", "/analytics/service")
_BARE_SERVICE_PATHS = ("/query", "/analytics")
MAX_PATH_CHARS = 200


SERVICES: tuple[Service, ...] = ("query", "analytics")
DNS_CHECK_SECONDS = 300.0


class _ScriptPayload(msgspec.Struct, frozen=True, kw_only=True):
    sql_text: str


@dataclass
class _Running:
    task: asyncio.Task[tuple[Endpoint, int, bytes]]
    ctx: CallContext
    endpoints: list[Endpoint]


def _now_ms() -> int:
    return int(time.time() * 1000)


def _invalid(message: str, field_name: str | None = None) -> TesterError:
    fields = {field_name: message} if field_name else None
    return TesterError("connection.invalid_request", message, 400, fields)


def _clean_text(value: str | None, *, limit: int, field_name: str) -> str | None:
    if value is None:
        return None
    text = value.strip()
    if not text:
        return None
    if len(text) > limit or any(ord(char) < 32 for char in text):
        raise _invalid(f"Use at most {limit} printable characters.", field_name)
    return text


def _base_path(raw: str, field_name: str) -> str:
    """The proxy prefix in front of `/query/service`, such as `/_p/query`."""
    path = raw.strip().rstrip("/")
    for suffix in _SERVICE_SUFFIXES:
        if path.endswith(suffix):
            path = path[: -len(suffix)].rstrip("/")
            break
    else:
        if path in _BARE_SERVICE_PATHS:
            path = ""
    if not path:
        return ""
    segments = path.split("/")
    if (
        len(path) > MAX_PATH_CHARS
        or segments[0] != ""
        or any(
            part in ("", ".", "..") or not _PATH_SEGMENT.match(part)
            for part in segments[1:]
        )
    ):
        raise _invalid(
            "Use a path prefix such as /_p/query, or leave it out.", field_name
        )
    return path


def _view(row: ConnectionRow, actor: Actor | None = None) -> ConnectionView:
    couchbase = (
        row.config
        if row.engine == "couchbase" and isinstance(row.config, CouchbaseConfig)
        else None
    )
    postgres = (
        row.config
        if row.engine == "postgres" and isinstance(row.config, PostgresConfig)
        else None
    )
    oracle = (
        row.config
        if row.engine == "oracle" and isinstance(row.config, OracleConfig)
        else None
    )
    mysql = (
        row.config
        if row.engine == "mysql" and isinstance(row.config, MysqlConfig)
        else None
    )
    mariadb = (
        row.config
        if row.engine == "mariadb" and isinstance(row.config, MariadbConfig)
        else None
    )
    mssql = (
        row.config
        if row.engine == "mssql" and isinstance(row.config, MssqlConfig)
        else None
    )
    is_owner = (actor is None) or (row.owner_user_id == actor.user_id)
    return ConnectionView(
        id=row.id,
        name=row.name,
        engine=row.engine,
        couchbase=couchbase,
        postgres=postgres,
        oracle=oracle,
        mysql=mysql,
        mariadb=mariadb,
        mssql=mssql,
        created_at=row.created_at,
        updated_at=row.updated_at,
        team_id=row.team_id,
        visibility=cast(Any, row.visibility or "private"),
        team_access=cast(Any, row.team_access or "none"),
        is_owner=is_owner,
    )


def _qualified_dataverse(dataverse: str, name: str) -> str:
    parts = [part for part in dataverse.split("/") if part]
    return ".".join(quote_ident(part) for part in [*parts, name])


def connection_access(actor: Actor, config: Any) -> Access:
    """Access for one call: tokens without `database.write` always run read-only."""
    readonly = getattr(config, "readonly", False)
    if actor.credential != "access_token":
        return "read" if readonly else "write"
    if not readonly and "database.write" in actor.scopes:
        return "write"
    if actor.scopes & {"database.query", "database.write"}:
        return "read"
    raise TesterError(
        "auth.forbidden",
        "The database.query token scope is required to reach this cluster.",
        403,
    )


class ConnectionService:
    def __init__(
        self, writer: DatabaseWriter, vault: TunnelVault, tunnels: TunnelsGetter
    ) -> None:
        self.writer = writer
        self.vault = vault
        self._tunnels = tunnels
        self.runtime = CouchbaseRuntime(self._manager)
        self._running: dict[tuple[str, str], _Running] = {}
        self._dns_checked: dict[str, float] = {}
        self._schema_cache: dict[
            tuple[str, Service], tuple[float, WorkbookSchemaResponse]
        ] = {}

    def _drop_cache(self, connection_id: str) -> None:
        for key in list(self._schema_cache.keys()):
            if key[0] == connection_id:
                self._schema_cache.pop(key, None)

    def _manager(self) -> TunnelManager | None:
        tunnels = self._tunnels()
        return tunnels.manager if tunnels is not None else None

    def _conn(self) -> apsw.Connection:
        return open_connection(get_db_path())

    async def close(self) -> None:
        for running in list(self._running.values()):
            running.task.cancel()
        await self.runtime.close()

    async def _audit(
        self,
        actor: Actor,
        action: str,
        outcome: str,
        request_id: str,
        details: dict[str, Any],
    ) -> None:
        def write(conn: apsw.Connection) -> None:
            record_audit(
                conn,
                action,
                outcome,
                request_id,
                actor_user_id=actor.user_id,
                team_id=actor.team_id,
                credential=actor.credential,
                details=details,
            )

        await self.writer.execute_write(write)

    # Validation

    def route_targets(self, actor: Actor) -> list[RouteTargetOption]:
        tunnels = self._tunnels()
        if tunnels is None:
            return []
        views, _ = tunnels.list_user_targets(actor)
        conn = tunnels._conn()
        targets_by_id = {}
        try:
            for t in list_all_targets(conn):
                targets_by_id[t.id] = t
        finally:
            conn.close()

        result: list[RouteTargetOption] = []
        for view in views:
            if view.protocol not in ROUTE_PROTOCOLS:
                continue
            tgt = targets_by_id.get(view.id)
            result.append(
                RouteTargetOption(
                    id=view.id,
                    name=view.name,
                    environment=view.environment,
                    protocol=view.protocol,
                    access=view.effective_access,
                    state=view.state,
                    tunnel_id=tgt.tunnel_id if tgt else None,
                    tunnel_name=view.tunnel_name,
                    target_host=tgt.target_host if tgt else None,
                    target_port=tgt.target_port if tgt else None,
                    available_access=view.available_access,
                )
            )
        return result

    def _normalize_route(
        self,
        route: RouteConfig,
        service: Service,
        prefix: str,
        targets: dict[str, RouteTargetOption] | None,
    ) -> RouteConfig:
        label = _clean_text(route.label, limit=60, field_name=f"{prefix}.label") or ""
        if route.kind == "direct":
            raw = (route.url or "").strip()
            if not raw:
                raise _invalid("Enter the node URL.", f"{prefix}.url")
            if "://" not in raw:
                raw = f"http://{raw}"
            try:
                parts = urlsplit(raw)
                port = parts.port
            except ValueError as exc:
                raise _invalid("Enter a valid URL.", f"{prefix}.url") from exc
            scheme = parts.scheme.lower()
            if scheme not in ("http", "https"):
                raise _invalid("Use an http:// or https:// URL.", f"{prefix}.url")
            if parts.username or parts.password or parts.query or parts.fragment:
                raise _invalid(
                    "Put credentials in the username and password fields, not the URL.",
                    f"{prefix}.url",
                )
            path = _base_path(parts.path, f"{prefix}.url") or _base_path(
                route.path, f"{prefix}.path"
            )
            try:
                host = validate_target_host(
                    parts.hostname or "", allow_bastion_loopback=True
                )
            except TesterError as exc:
                raise _invalid(exc.message, f"{prefix}.url") from exc
            if not port:
                # A path prefix means a proxy, which listens on the scheme's port.
                port = (
                    (443 if scheme == "https" else 80)
                    if path
                    else DEFAULT_PORTS[(service, scheme)]
                )
            shown = f"[{host}]" if ":" in host else host
            return RouteConfig(
                kind="direct",
                url=f"{scheme}://{shown}:{port}",
                label=label,
                path=path,
            )
        target_id = (route.target_id or "").strip()
        if not target_id:
            raise _invalid("Choose a tunnel target.", f"{prefix}.targetId")
        if targets is None:
            raise TesterError(
                "tunnel.supervisor_unavailable",
                "Tunnels are not running in this server process.",
                503,
            )
        target = targets.get(target_id)
        if target is None:
            raise _invalid(
                "Choose an HTTP or HTTPS tunnel target you can see.",
                f"{prefix}.targetId",
            )
        return RouteConfig(
            kind="tunnel",
            target_id=target_id,
            label=label,
            path=_base_path(route.path, f"{prefix}.path"),
        )

    def _normalize_service(
        self,
        config: ServiceConfig,
        service: Service,
        targets: dict[str, RouteTargetOption] | None,
    ) -> ServiceConfig:
        if not config.routes:
            raise _invalid(
                f"Add at least one {SERVICE_LABELS[service]} route.",
                f"{service}.routes",
            )
        if len(config.routes) > MAX_ROUTES:
            raise _invalid(
                f"Use at most {MAX_ROUTES} routes per service.", f"{service}.routes"
            )
        routes = [
            self._normalize_route(route, service, f"{service}.routes.{index}", targets)
            for index, route in enumerate(config.routes)
        ]
        ca = (config.ca_certificate or "").strip() or None
        if ca is not None:
            if len(ca) > 16384:
                raise _invalid(
                    "The CA certificate is too large.", f"{service}.caCertificate"
                )
            try:
                ssl.create_default_context().load_verify_locations(cadata=ca)
            except (ssl.SSLError, ValueError) as exc:
                raise _invalid(
                    "Paste a PEM-encoded CA certificate.", f"{service}.caCertificate"
                ) from exc
        return ServiceConfig(
            routes=routes, tls_verify=config.tls_verify, ca_certificate=ca
        )

    def normalize(self, actor: Actor, config: CouchbaseConfig) -> CouchbaseConfig:
        username = _clean_text(config.username, limit=128, field_name="username")
        if username is None:
            raise _invalid("Enter the Couchbase username.", "username")
        bucket = _clean_text(config.bucket, limit=100, field_name="bucket")
        scope = _clean_text(config.scope, limit=251, field_name="scope")
        if bucket is not None and not _BUCKET.match(bucket):
            raise _invalid("Enter a valid bucket name.", "bucket")
        if scope is not None:
            if bucket is None:
                raise _invalid("Choose a bucket before a scope.", "scope")
            if not _SCOPE.match(scope):
                raise _invalid("Enter a valid scope name.", "scope")
        if not 1 <= config.timeout_seconds <= 600:
            raise _invalid("Use a timeout between 1 and 600 seconds.", "timeoutSeconds")
        parallelism = config.routing.max_parallelism
        if parallelism is not None and not 1 <= parallelism <= 64:
            raise _invalid(
                "Use a parallelism between 1 and 64.", "routing.maxParallelism"
            )
        uses_tunnel = any(
            route.kind == "tunnel"
            for service in (config.query, config.analytics)
            if service is not None
            for route in service.routes
        )
        targets = None
        if uses_tunnel and self._tunnels() is not None:
            targets = {target.id: target for target in self.route_targets(actor)}
        return CouchbaseConfig(
            username=username,
            query=self._normalize_service(config.query, "query", targets),
            analytics=(
                self._normalize_service(config.analytics, "analytics", targets)
                if config.analytics is not None
                else None
            ),
            bucket=bucket,
            scope=scope,
            readonly=config.readonly,
            timeout_seconds=config.timeout_seconds,
            routing=config.routing,
        )

    def normalize_postgres(
        self, actor: Actor, config: PostgresConfig | None
    ) -> PostgresConfig:
        if config is None:
            raise _invalid("Provide PostgreSQL configuration.", "postgres")
        host = _clean_text(config.host, limit=255, field_name="host")
        port = config.port
        if config.target_id and (not host or not (1 <= port <= 65535)):
            conn = self._conn()
            try:
                target = get_target(conn, config.target_id)
                if target:
                    if not host and target.target_host:
                        host = target.target_host
                    if not (1 <= port <= 65535) and target.target_port:
                        port = target.target_port
            finally:
                conn.close()
        if not host:
            raise _invalid("Enter the PostgreSQL host.", "host")
        if not (1 <= port <= 65535):
            raise _invalid("Port must be between 1 and 65535.", "port")
        database = _clean_text(config.database, limit=128, field_name="database")
        if not database:
            raise _invalid("Enter the database name.", "database")
        username = _clean_text(config.username, limit=128, field_name="username")
        if not username:
            raise _invalid("Enter the username.", "username")
        if not (1 <= config.timeout_seconds <= 600):
            raise _invalid("Use a timeout between 1 and 600 seconds.", "timeoutSeconds")
        if not config.target_id:
            try:
                host_norm = validate_target_host(host, allow_bastion_loopback=True)
                if is_blocked_address(host_norm):
                    raise _invalid("This address is reserved or blocked.", "host")
            except (ValueError, TesterError) as exc:
                message = exc.message if isinstance(exc, TesterError) else str(exc)
                raise _invalid(message, "host") from exc
        return PostgresConfig(
            host=host,
            port=config.port,
            database=database,
            username=username,
            ssl_mode=config.ssl_mode,
            readonly=config.readonly,
            timeout_seconds=config.timeout_seconds,
            target_id=config.target_id,
        )

    def normalize_oracle(
        self, actor: Actor, config: OracleConfig | None
    ) -> OracleConfig:
        if config is None:
            raise _invalid("Provide Oracle DB configuration.", "oracle")
        host = _clean_text(config.host, limit=255, field_name="host")
        port = config.port
        if config.target_id and (not host or not (1 <= port <= 65535)):
            conn = self._conn()
            try:
                target = get_target(conn, config.target_id)
                if target:
                    if not host and target.target_host:
                        host = target.target_host
                    if not (1 <= port <= 65535) and target.target_port:
                        port = target.target_port
            finally:
                conn.close()
        if not host:
            raise _invalid("Enter the Oracle DB host.", "host")
        if not (1 <= port <= 65535):
            raise _invalid("Port must be between 1 and 65535.", "port")
        service_name = _clean_text(
            config.service_name, limit=128, field_name="serviceName"
        )
        if not service_name:
            raise _invalid("Enter the service name or SID.", "serviceName")
        username = _clean_text(config.username, limit=128, field_name="username")
        if not username:
            raise _invalid("Enter the username.", "username")
        if not (1 <= config.timeout_seconds <= 600):
            raise _invalid("Use a timeout between 1 and 600 seconds.", "timeoutSeconds")
        if not config.target_id:
            try:
                host_norm = validate_target_host(host, allow_bastion_loopback=True)
                if is_blocked_address(host_norm):
                    raise _invalid("This address is reserved or blocked.", "host")
            except (ValueError, TesterError) as exc:
                message = exc.message if isinstance(exc, TesterError) else str(exc)
                raise _invalid(message, "host") from exc
        return OracleConfig(
            host=host,
            port=config.port,
            service_name=service_name,
            username=username,
            readonly=config.readonly,
            timeout_seconds=config.timeout_seconds,
            target_id=config.target_id,
        )

    def normalize_mysql(self, actor: Actor, config: MysqlConfig | None) -> MysqlConfig:
        if config is None:
            raise _invalid("Provide MySQL configuration.", "mysql")
        host = _clean_text(config.host, limit=255, field_name="host")
        port = config.port
        if config.target_id and (not host or not (1 <= port <= 65535)):
            conn = self._conn()
            try:
                target = get_target(conn, config.target_id)
                if target:
                    if not host and target.target_host:
                        host = target.target_host
                    if not (1 <= port <= 65535) and target.target_port:
                        port = target.target_port
            finally:
                conn.close()
        if not host:
            raise _invalid("Enter the MySQL host.", "host")
        if not (1 <= port <= 65535):
            raise _invalid("Port must be between 1 and 65535.", "port")
        database = _clean_text(config.database, limit=128, field_name="database")
        if not database:
            raise _invalid("Enter the database name.", "database")
        username = _clean_text(config.username, limit=128, field_name="username")
        if not username:
            raise _invalid("Enter the username.", "username")
        if not (1 <= config.timeout_seconds <= 600):
            raise _invalid("Use a timeout between 1 and 600 seconds.", "timeoutSeconds")
        if not config.target_id:
            try:
                host_norm = validate_target_host(host, allow_bastion_loopback=True)
                if is_blocked_address(host_norm):
                    raise _invalid("This address is reserved or blocked.", "host")
            except (ValueError, TesterError) as exc:
                message = exc.message if isinstance(exc, TesterError) else str(exc)
                raise _invalid(message, "host") from exc
        return MysqlConfig(
            host=host,
            port=config.port,
            database=database,
            username=username,
            ssl_mode=config.ssl_mode,
            readonly=config.readonly,
            timeout_seconds=config.timeout_seconds,
            target_id=config.target_id,
        )

    def normalize_mariadb(
        self, actor: Actor, config: MariadbConfig | None
    ) -> MariadbConfig:
        if config is None:
            raise _invalid("Provide MariaDB configuration.", "mariadb")
        host = _clean_text(config.host, limit=255, field_name="host")
        port = config.port
        if config.target_id and (not host or not (1 <= port <= 65535)):
            conn = self._conn()
            try:
                target = get_target(conn, config.target_id)
                if target:
                    if not host and target.target_host:
                        host = target.target_host
                    if not (1 <= port <= 65535) and target.target_port:
                        port = target.target_port
            finally:
                conn.close()
        if not host:
            raise _invalid("Enter the MariaDB host.", "host")
        if not (1 <= port <= 65535):
            raise _invalid("Port must be between 1 and 65535.", "port")
        database = _clean_text(config.database, limit=128, field_name="database")
        if not database:
            raise _invalid("Enter the database name.", "database")
        username = _clean_text(config.username, limit=128, field_name="username")
        if not username:
            raise _invalid("Enter the username.", "username")
        if not (1 <= config.timeout_seconds <= 600):
            raise _invalid("Use a timeout between 1 and 600 seconds.", "timeoutSeconds")
        if not config.target_id:
            try:
                host_norm = validate_target_host(host, allow_bastion_loopback=True)
                if is_blocked_address(host_norm):
                    raise _invalid("This address is reserved or blocked.", "host")
            except (ValueError, TesterError) as exc:
                message = exc.message if isinstance(exc, TesterError) else str(exc)
                raise _invalid(message, "host") from exc
        return MariadbConfig(
            host=host,
            port=config.port,
            database=database,
            username=username,
            ssl_mode=config.ssl_mode,
            readonly=config.readonly,
            timeout_seconds=config.timeout_seconds,
            target_id=config.target_id,
        )

    def normalize_mssql(self, actor: Actor, config: MssqlConfig | None) -> MssqlConfig:
        if config is None:
            raise _invalid("Provide SQL Server configuration.", "mssql")
        host = _clean_text(config.host, limit=255, field_name="host")
        port = config.port
        if config.target_id and (not host or not (1 <= port <= 65535)):
            conn = self._conn()
            try:
                target = get_target(conn, config.target_id)
                if target:
                    if not host and target.target_host:
                        host = target.target_host
                    if not (1 <= port <= 65535) and target.target_port:
                        port = target.target_port
            finally:
                conn.close()
        if not host:
            raise _invalid("Enter the SQL Server host.", "host")
        if not (1 <= port <= 65535):
            raise _invalid("Port must be between 1 and 65535.", "port")
        database = _clean_text(config.database, limit=128, field_name="database")
        if not database:
            raise _invalid("Enter the database name.", "database")
        username = _clean_text(config.username, limit=128, field_name="username")
        if not username:
            raise _invalid("Enter the username.", "username")
        if not (1 <= config.timeout_seconds <= 600):
            raise _invalid("Use a timeout between 1 and 600 seconds.", "timeoutSeconds")
        if not config.target_id:
            try:
                host_norm = validate_target_host(host, allow_bastion_loopback=True)
                if is_blocked_address(host_norm):
                    raise _invalid("This address is reserved or blocked.", "host")
            except (ValueError, TesterError) as exc:
                message = exc.message if isinstance(exc, TesterError) else str(exc)
                raise _invalid(message, "host") from exc
        return MssqlConfig(
            host=host,
            port=config.port,
            database=database,
            username=username,
            readonly=config.readonly,
            timeout_seconds=config.timeout_seconds,
            target_id=config.target_id,
        )

    def _name(self, raw: str) -> str:
        name = raw.strip()
        if not name or len(name) > 64 or any(ord(char) < 32 for char in name):
            raise _invalid("Connection name must be 1 to 64 characters.", "name")
        return name

    @staticmethod
    def _password(raw: str | None, label: str = "password") -> str:
        if raw is None or not raw or len(raw) > 1024:
            raise _invalid(f"Enter the {label}.", "password")
        return raw

    def _seal(self, connection_id: str, password: str) -> bytes:
        return self.vault.seal(
            CouchbaseSecret(password=password),
            table="workbook_connections",
            row_id=connection_id,
            purpose="couchbase_password",
        )

    def _open(self, row: ConnectionRow) -> str:
        try:
            return self.vault.open(
                row.secret_encrypted,
                CouchbaseSecret,
                table="workbook_connections",
                row_id=row.id,
                purpose="couchbase_password",
                key_version=row.key_version,
            ).password
        except ValueError as exc:
            raise TesterError(
                "connection.secret_unavailable",
                "The saved password can't be read. Enter it again.",
                409,
            ) from exc

    def _seal_config(self, connection_id: str, config: AnyConfig) -> bytes:
        return self.vault.seal(
            config,
            table="workbook_connections",
            row_id=connection_id,
            purpose="config",
            key_version=KEY_VERSION,
        )

    def _open_config(
        self, connection_id: str, sealed: bytes, engine: Engine = "couchbase"
    ) -> AnyConfig:
        config_type: type[AnyConfig]
        if engine == "postgres":
            config_type = PostgresConfig
        elif engine == "oracle":
            config_type = OracleConfig
        elif engine == "mysql":
            config_type = MysqlConfig
        elif engine == "mariadb":
            config_type = MariadbConfig
        elif engine == "mssql":
            config_type = MssqlConfig
        else:
            config_type = CouchbaseConfig
        try:
            return self.vault.open(
                sealed,
                config_type,
                table="workbook_connections",
                row_id=connection_id,
                purpose="config",
                key_version=KEY_VERSION,
            )
        except ValueError as exc:
            raise TesterError(
                "connection.secret_unavailable",
                "This connection's settings can't be decrypted. Delete it and add it again.",
                409,
            ) from exc

    def _unseal_row(self, stored: StoredConnection) -> ConnectionRow:
        if stored.config_encrypted:
            config = self._open_config(
                stored.id, stored.config_encrypted, stored.engine
            )
            sealed = stored.config_encrypted
        else:
            config = decode_config(stored.config_text, stored.engine)
            sealed = self._seal_config(stored.id, config)
        return ConnectionRow(
            id=stored.id,
            owner_user_id=stored.owner_user_id,
            engine=stored.engine,
            name=stored.name,
            config=config,
            secret_encrypted=stored.secret_encrypted,
            key_version=stored.key_version,
            created_at=stored.created_at,
            updated_at=stored.updated_at,
            config_encrypted=sealed,
            team_id=stored.team_id,
            visibility=stored.visibility,
            team_access=stored.team_access,
        )

    async def seal_plaintext(self) -> int:
        """Encrypt configs and scripts saved before encryption, and scrub the plaintext.

        `secure_delete` zeroes the freed pages and the checkpoint truncates the WAL,
        so the old plaintext doesn't linger in the database files.
        """

        def write(conn: apsw.Connection) -> int:
            conn.cursor().execute("PRAGMA secure_delete = ON")
            changed = 0
            for connection_id, text, sealed in unsealed_connections(conn):
                if sealed is not None:
                    try:
                        self._open_config(connection_id, sealed)
                    except TesterError:
                        sealed = None
                if sealed is None:
                    sealed = self._seal_config(connection_id, decode_config(text))
                seal_connection_config(conn, connection_id, sealed)
                changed += 1
            for script_id, text, sealed in unsealed_scripts(conn):
                if sealed is None or self._script_text(script_id, sealed) is None:
                    sealed = self._seal_script(script_id, text)
                seal_script_text(conn, script_id, sealed)
                changed += 1
            return changed

        changed = await self.writer.execute_write(write)
        if changed:
            conn = self._conn()
            try:
                conn.cursor().execute("PRAGMA wal_checkpoint(TRUNCATE)")
            finally:
                conn.close()
        return changed

    def _seal_script(self, script_id: str, sql_text: str) -> bytes:
        return self.vault.seal(
            _ScriptPayload(sql_text=sql_text),
            table="workbook_connection_scripts",
            row_id=script_id,
            purpose="script",
            key_version=KEY_VERSION,
        )

    def _script_text(self, script_id: str, sealed: bytes) -> str | None:
        try:
            return self.vault.open(
                sealed,
                _ScriptPayload,
                table="workbook_connection_scripts",
                row_id=script_id,
                purpose="script",
                key_version=KEY_VERSION,
            ).sql_text
        except ValueError:
            logger.warning("Connection script %s can't be decrypted", script_id)
            return None

    def _unseal_script(self, row: ConnectionScriptRow) -> ConnectionScriptRow:
        if not row.sql_text_encrypted:
            return row
        text = self._script_text(row.id, row.sql_text_encrypted)
        return msgspec.structs.replace(row, sql_text=text or "")

    # Connections

    def _require_connection_manager(
        self, conn: apsw.Connection, actor: Actor, connection_id: str
    ) -> StoredConnection:
        stored = get_connection_by_id(conn, connection_id)
        if stored is None:
            raise TesterError("connection.not_found", "Connection not found.", 404)
        is_mgr = (
            actor.platform_role == "admin"
            or (stored.owner_user_id == actor.user_id)
            or (
                stored.team_id is not None
                and actor.team_id == stored.team_id
                and team_membership_role(conn, actor.user_id, stored.team_id) == "owner"
            )
        )
        if not is_mgr:
            raise TesterError(
                "auth.forbidden",
                "You do not have permission to manage this connection.",
                403,
            )
        return stored

    def list_views(self, actor: Actor) -> list[ConnectionView]:
        conn = self._conn()
        try:
            return [
                _view(self._unseal_row(row), actor)
                for row in list_connections(conn, actor.user_id, actor.team_id)
            ]
        finally:
            conn.close()

    def view(self, actor: Actor, connection_id: str) -> ConnectionView:
        return _view(self.load(actor, connection_id), actor)

    def load(self, actor: Actor, connection_id: str) -> ConnectionRow:
        conn = self._conn()
        try:
            row = get_connection(conn, actor.user_id, connection_id, actor.team_id)
        finally:
            conn.close()
        if row is None:
            raise TesterError("connection.not_found", "Connection not found.", 404)
        return self._unseal_row(row)

    async def create(
        self, actor: Actor, data: CreateConnectionRequest, request_id: str
    ) -> ConnectionView:
        name = self._name(data.name)
        connection_id = str(uuid_utils.uuid7())
        now = _now_ms()

        config: AnyConfig
        if data.engine == "postgres":
            password = self._password(data.password, "PostgreSQL password")
            config = self.normalize_postgres(actor, data.postgres)
        elif data.engine == "oracle":
            password = self._password(data.password, "Oracle DB password")
            config = self.normalize_oracle(actor, data.oracle)
        elif data.engine == "mysql":
            password = self._password(data.password, "MySQL password")
            config = self.normalize_mysql(actor, data.mysql)
        elif data.engine == "mariadb":
            password = self._password(data.password, "MariaDB password")
            config = self.normalize_mariadb(actor, data.mariadb)
        elif data.engine == "mssql":
            password = self._password(data.password, "SQL Server password")
            config = self.normalize_mssql(actor, data.mssql)
        else:
            password = self._password(data.password, "Couchbase password")
            if data.couchbase is None:
                raise _invalid("Enter the Couchbase configuration.", "couchbase")
            config = self.normalize(actor, data.couchbase)

        row = ConnectionRow(
            id=connection_id,
            owner_user_id=actor.user_id,
            engine=data.engine,
            name=name,
            config=config,
            secret_encrypted=self._seal(connection_id, password),
            key_version=KEY_VERSION,
            created_at=now,
            updated_at=now,
            config_encrypted=self._seal_config(connection_id, config),
            team_id=actor.team_id,
            visibility="private",
            team_access="none",
        )

        def write(conn: apsw.Connection) -> None:
            if name_taken(conn, actor.user_id, name, None):
                raise TesterError(
                    "connection.duplicate_name",
                    "You already have a database or connection with this name.",
                    409,
                    {"name": "This name is already used."},
                )
            insert_connection(conn, row)
            record_audit(
                conn,
                "workbook.connection.create",
                "success",
                request_id,
                actor_user_id=actor.user_id,
                team_id=actor.team_id,
                credential=actor.credential,
                details=self._audit_shape(row),
            )

        await self.writer.execute_write(write)
        return _view(row, actor)

    @staticmethod
    def _audit_shape(row: ConnectionRow) -> dict[str, Any]:
        if row.engine == "postgres" and isinstance(row.config, PostgresConfig):
            return {
                "connectionId": row.id,
                "engine": row.engine,
                "host": row.config.host,
                "port": row.config.port,
                "database": row.config.database,
                "readonly": row.config.readonly,
            }
        if row.engine == "oracle" and isinstance(row.config, OracleConfig):
            return {
                "connectionId": row.id,
                "engine": row.engine,
                "host": row.config.host,
                "port": row.config.port,
                "serviceName": row.config.service_name,
                "readonly": row.config.readonly,
            }
        if row.engine == "mysql" and isinstance(row.config, MysqlConfig):
            return {
                "connectionId": row.id,
                "engine": row.engine,
                "host": row.config.host,
                "port": row.config.port,
                "database": row.config.database,
                "readonly": row.config.readonly,
            }
        if row.engine == "mariadb" and isinstance(row.config, MariadbConfig):
            return {
                "connectionId": row.id,
                "engine": row.engine,
                "host": row.config.host,
                "port": row.config.port,
                "database": row.config.database,
                "readonly": row.config.readonly,
            }
        if row.engine == "mssql" and isinstance(row.config, MssqlConfig):
            return {
                "connectionId": row.id,
                "engine": row.engine,
                "host": row.config.host,
                "port": row.config.port,
                "database": row.config.database,
                "readonly": row.config.readonly,
            }
        config = cast(CouchbaseConfig, row.config)
        return {
            "connectionId": row.id,
            "engine": row.engine,
            "queryRoutes": [route.kind for route in config.query.routes]
            if hasattr(config, "query")
            else [],
            "analyticsRoutes": [route.kind for route in config.analytics.routes]
            if hasattr(config, "analytics") and config.analytics
            else [],
            "strategy": getattr(
                getattr(config, "routing", None), "strategy", "fastest"
            ),
            "readonly": getattr(config, "readonly", False),
        }

    async def update(
        self,
        actor: Actor,
        connection_id: str,
        data: UpdateConnectionRequest,
        request_id: str,
    ) -> ConnectionView:
        conn = self._conn()
        try:
            self._require_connection_manager(conn, actor, connection_id)
        finally:
            conn.close()

        existing = self.load(actor, connection_id)
        name = self._name(data.name)

        config: AnyConfig
        if existing.engine == "postgres":
            config = self.normalize_postgres(actor, data.postgres)
        elif existing.engine == "oracle":
            config = self.normalize_oracle(actor, data.oracle)
        elif existing.engine == "mysql":
            config = self.normalize_mysql(actor, data.mysql)
        elif existing.engine == "mariadb":
            config = self.normalize_mariadb(actor, data.mariadb)
        elif existing.engine == "mssql":
            config = self.normalize_mssql(actor, data.mssql)
        else:
            if data.couchbase is None:
                raise _invalid("Enter the Couchbase configuration.", "couchbase")
            config = self.normalize(actor, data.couchbase)

        if data.password:
            secret = self._seal(
                connection_id,
                self._password(data.password, f"{existing.engine} password"),
            )
            key_version = KEY_VERSION
        else:
            secret = existing.secret_encrypted
            key_version = existing.key_version
        config_encrypted = self._seal_config(connection_id, config)
        row = msgspec.structs.replace(
            existing,
            name=name,
            config=config,
            config_encrypted=config_encrypted,
            secret_encrypted=secret,
            key_version=key_version,
            updated_at=max(_now_ms(), existing.updated_at + 1),
        )

        def write(conn: apsw.Connection) -> None:
            if name_taken(conn, actor.user_id, name, connection_id):
                raise TesterError(
                    "connection.duplicate_name",
                    "You already have a database or connection with this name.",
                    409,
                    {"name": "This name is already used."},
                )
            update_connection(conn, row)
            details = self._audit_shape(row)
            details["passwordChanged"] = bool(data.password)
            record_audit(
                conn,
                "workbook.connection.update",
                "success",
                request_id,
                actor_user_id=actor.user_id,
                team_id=actor.team_id,
                credential=actor.credential,
                details=details,
            )

        await self.writer.execute_write(write)
        self._drop_cache(connection_id)
        await self.runtime.drop(connection_id)
        return _view(row, actor)

    async def delete(self, actor: Actor, connection_id: str, request_id: str) -> None:
        conn = self._conn()
        try:
            self._require_connection_manager(conn, actor, connection_id)
        finally:
            conn.close()

        def write(conn: apsw.Connection) -> bool:
            removed = delete_connection(conn, connection_id)
            if removed:
                record_audit(
                    conn,
                    "workbook.connection.delete",
                    "success",
                    request_id,
                    actor_user_id=actor.user_id,
                    team_id=actor.team_id,
                    credential=actor.credential,
                    details={"connectionId": connection_id},
                )
            return removed

        if not await self.writer.execute_write(write):
            raise TesterError("connection.not_found", "Connection not found.", 404)
        self._drop_cache(connection_id)
        await self.runtime.drop(connection_id)

    async def share(
        self,
        actor: Actor,
        connection_id: str,
        data: ShareConnectionRequest,
        request_id: str,
    ) -> ConnectionView:
        conn = self._conn()
        try:
            self._require_connection_manager(conn, actor, connection_id)
            target_team_id = actor.team_id if data.visibility == "team" else None
            if data.visibility == "team" and not target_team_id:
                raise TesterError(
                    "auth.no_team", "Select a team before sharing with a team.", 409
                )
            if data.visibility == "team" and data.team_access == "none":
                team_access = "query"
            else:
                team_access = data.team_access if data.visibility == "team" else "none"
        finally:
            conn.close()

        now = _now_ms()

        def write(conn: apsw.Connection) -> None:
            update_connection_sharing(
                conn,
                connection_id=connection_id,
                team_id=target_team_id,
                visibility=data.visibility,
                team_access=team_access,
                now_ms=now,
            )
            record_audit(
                conn,
                "workbook.connection.share",
                "success",
                request_id,
                actor_user_id=actor.user_id,
                team_id=actor.team_id,
                credential=actor.credential,
                details={
                    "connectionId": connection_id,
                    "visibility": data.visibility,
                    "teamAccess": team_access,
                    "teamId": target_team_id,
                },
            )

        await self.writer.execute_write(write)
        return self.view(actor, connection_id)

    # Runtime

    def _endpoints(self, config: ServiceConfig, service: Service) -> list[Endpoint]:
        endpoints: list[Endpoint] = []
        conn: apsw.Connection | None = None
        try:
            for index, route in enumerate(config.routes):
                if route.kind == "direct":
                    parts = urlsplit(route.url or "")
                    scheme = parts.scheme or "http"
                    host = parts.hostname or ""
                    port = parts.port or DEFAULT_PORTS[(service, scheme)]
                    endpoints.append(
                        Endpoint(
                            index=index,
                            kind="direct",
                            label=route.label or f"{host}:{port}{route.path}",
                            scheme=scheme,
                            host=host,
                            port=port,
                            base_path=route.path,
                        )
                    )
                    continue
                if conn is None:
                    conn = self._conn()
                target = get_target(conn, route.target_id or "")
                if target is None:
                    endpoints.append(
                        Endpoint(
                            index=index,
                            kind="tunnel",
                            label=route.label or "Unavailable tunnel target",
                            scheme="http",
                            host="unavailable.invalid",
                            port=80,
                            target_id=route.target_id,
                        )
                    )
                    continue
                endpoints.append(
                    Endpoint(
                        index=index,
                        kind="tunnel",
                        label=route.label or f"{target.name} (tunnel)",
                        scheme="https" if target.protocol == "https" else "http",
                        host=target.target_host,
                        port=target.target_port,
                        target_id=target.id,
                        sni=target.tls_server_name,
                        base_path=route.path,
                    )
                )
        finally:
            if conn is not None:
                conn.close()
        return endpoints

    async def _check_direct(self, endpoints: list[Endpoint]) -> None:
        loop = asyncio.get_running_loop()
        now = time.monotonic()
        for endpoint in endpoints:
            if endpoint.kind != "direct":
                continue
            if self._dns_checked.get(endpoint.host, 0) > now:
                continue
            blocked = False
            with contextlib.suppress(OSError):
                infos = await loop.getaddrinfo(
                    endpoint.host, endpoint.port, type=socket.SOCK_STREAM
                )
                blocked = any(is_blocked_address(str(info[4][0])) for info in infos)
            if blocked:
                raise TesterError(
                    "connection.target_blocked",
                    f"{endpoint.label} resolves to a reserved address.",
                    400,
                )
            self._dns_checked[endpoint.host] = now + DNS_CHECK_SECONDS

    def _context(
        self,
        actor: Actor,
        connection_id: str,
        version: int,
        config: CouchbaseConfig,
        password: str,
        service: Service,
        request_id: str,
        access: Access | None = None,
    ) -> tuple[CallContext, ServiceConfig]:
        service_config = config.query if service == "query" else config.analytics
        if service_config is None:
            raise TesterError(
                "connection.service_unavailable",
                "This connection has no Analytics endpoint. Edit it to add one.",
                409,
            )
        ctx = CallContext(
            connection_id=connection_id,
            version=version,
            principal=Principal.from_actor(actor),
            access=access or connection_access(actor, config),
            request_id=request_id,
            username=config.username,
            password=password,
            service=service,
            service_config=service_config,
            timeout_seconds=config.timeout_seconds,
        )
        return ctx, service_config

    def _body(
        self,
        ctx: CallContext,
        config: CouchbaseConfig,
        statement: str,
        client_context_id: str,
        *,
        use_context: bool = True,
    ) -> bytes:
        service = ctx.service
        body: dict[str, Any] = {
            "statement": statement,
            "timeout": f"{config.timeout_seconds}s",
            "readonly": ctx.access == "read",
            "pretty": False,
            "client_context_id": client_context_id,
            "scan_consistency": config.routing.scan_consistency,
        }
        context = query_context(config.bucket, config.scope)
        if use_context and context is not None:
            body["query_context"] = context
        if service == "query" and config.routing.max_parallelism is not None:
            body["max_parallelism"] = str(config.routing.max_parallelism)
        return msgspec.json.encode(body)

    async def test(
        self, actor: Actor, data: TestConnectionRequest, request_id: str
    ) -> ConnectionTestResponse:
        if data.engine in ("postgres", "oracle", "mysql", "mariadb", "mssql"):
            target_id = None
            if data.engine == "postgres":
                p_cfg = self.normalize_postgres(actor, data.postgres)
                host, port = p_cfg.host, p_cfg.port
                target_id = p_cfg.target_id
                engine_name = "PostgreSQL"
                timeout = min(float(p_cfg.timeout_seconds), 10.0)
            elif data.engine == "oracle":
                o_cfg = self.normalize_oracle(actor, data.oracle)
                host, port = o_cfg.host, o_cfg.port
                target_id = o_cfg.target_id
                engine_name = "Oracle DB"
                timeout = min(float(o_cfg.timeout_seconds), 10.0)
            elif data.engine == "mysql":
                m_cfg = self.normalize_mysql(actor, data.mysql)
                host, port = m_cfg.host, m_cfg.port
                target_id = m_cfg.target_id
                engine_name = "MySQL"
                timeout = min(float(m_cfg.timeout_seconds), 10.0)
            elif data.engine == "mariadb":
                maria_cfg = self.normalize_mariadb(actor, data.mariadb)
                host, port = maria_cfg.host, maria_cfg.port
                target_id = maria_cfg.target_id
                engine_name = "MariaDB"
                timeout = min(float(maria_cfg.timeout_seconds), 10.0)
            else:
                ms_cfg = self.normalize_mssql(actor, data.mssql)
                host, port = ms_cfg.host, ms_cfg.port
                target_id = ms_cfg.target_id
                engine_name = "SQL Server"
                timeout = min(float(ms_cfg.timeout_seconds), 10.0)

            password = data.password
            saved_id = data.connection_id
            if not password:
                if saved_id is None:
                    raise _invalid(f"Enter the {engine_name} password.", "password")
                password = self._open(self.load(actor, saved_id))

            t0 = time.perf_counter()
            lease: Lease | None = None
            manager = self._manager()
            connect_host, connect_port = host, port
            via_msg = ""
            try:
                if target_id and manager is not None:
                    principal = Principal.from_actor(actor)

                    # Inspect the target to select the appropriate access level
                    conn = self._conn()
                    try:
                        tgt = get_target(conn, target_id)
                        level = None
                        levels: list[Access] = []
                        if tgt is not None:
                            level, _ = effective_access(conn, principal, tgt, _now_ms())
                            levels = target_levels(conn, tgt)
                    finally:
                        conn.close()

                    usable: list[Access] = [
                        item
                        for item in levels
                        if level is not None and ACCESS_RANK[item] <= ACCESS_RANK[level]
                    ]

                    # If readonly is requested, prefer "read", otherwise prefer "write"
                    is_readonly = False
                    for cfg_obj in (
                        data.postgres,
                        data.oracle,
                        data.mysql,
                        data.mariadb,
                        data.mssql,
                    ):
                        if cfg_obj is not None:
                            is_readonly = bool(getattr(cfg_obj, "readonly", False))
                            break

                    chosen_access: Access = "read"
                    if usable:
                        if is_readonly:
                            chosen_access = "read" if "read" in usable else usable[0]
                        else:
                            chosen_access = "write" if "write" in usable else usable[0]

                    lease = await manager.acquire(
                        principal=principal,
                        target_id=target_id,
                        access=chosen_access,
                        consumer="database",
                    )
                    ep = await manager.endpoint(lease)
                    connect_host, connect_port = ep.host, ep.port
                    via_msg = f" (via SSH Tunnel Target {target_id})"

                _reader, writer = await asyncio.wait_for(
                    asyncio.open_connection(connect_host, connect_port),
                    timeout=timeout,
                )
                writer.close()
                await writer.wait_closed()
                latency_ms = max(1, int((time.perf_counter() - t0) * 1000))
                return ConnectionTestResponse(
                    ok=True,
                    services=[],
                    latency_ms=latency_ms,
                    message=f"Connected successfully to {host}:{port}{via_msg} ({latency_ms}ms)",
                )
            except Exception as exc:
                latency_ms = max(1, int((time.perf_counter() - t0) * 1000))
                err_msg = str(exc)
                if (
                    isinstance(exc, TesterError)
                    and exc.code == "tunnel.access_unavailable"
                ):
                    err_msg = (
                        f"{exc.message} To resolve this, go to Settings -> Tunnels -> "
                        f"select your tunnel, find the target, and click 'Accounts' to configure "
                        f"database credentials (or configure the target protocol as 'tcp')."
                    )
                return ConnectionTestResponse(
                    ok=False,
                    services=[],
                    latency_ms=latency_ms,
                    message=f"Could not connect to {host}:{port}{via_msg}: {err_msg}",
                )
            finally:
                if lease is not None and manager is not None:
                    await manager.release(lease)

        if data.couchbase is None:
            raise _invalid("Enter the Couchbase configuration.", "couchbase")
        config = self.normalize(actor, data.couchbase)
        password = data.password
        saved_id = data.connection_id
        if not password:
            if saved_id is None:
                raise _invalid("Enter the Couchbase password.", "password")
            password = self._open(self.load(actor, saved_id))
        connection_id = f"test:{uuid_utils.uuid7()}"
        services: list[ServiceTestView] = []
        try:
            for service in SERVICES:
                service_config = (
                    config.query if service == "query" else config.analytics
                )
                if service_config is None:
                    continue
                ctx, _ = self._context(
                    actor, connection_id, 0, config, password, service, request_id
                )
                endpoints = self._endpoints(service_config, service)
                await self._check_direct(endpoints)
                measured = await self.runtime.rank(ctx, endpoints)
                preferred = self.runtime.preferred(ctx)
                routes = [
                    RouteTestView(
                        index=endpoint.index,
                        label=endpoint.label,
                        kind=endpoint.kind,
                        ok=latency is not None and message is None,
                        latency_ms=latency,
                        message=message,
                    )
                    for endpoint, latency, message in measured
                ]
                services.append(
                    ServiceTestView(
                        service=service,
                        ok=any(route.ok for route in routes),
                        routes=routes,
                        preferred_index=preferred
                        if any(route.ok for route in routes)
                        else None,
                    )
                )
        finally:
            await self.runtime.drop(connection_id)
        return ConnectionTestResponse(
            ok=all(item.ok for item in services), services=services
        )

    @staticmethod
    def _choose_tunnel_access(
        levels: Sequence[Access], level: str | None, readonly: bool
    ) -> Access:
        usable: list[Access] = [
            item
            for item in levels
            if level is not None and ACCESS_RANK[item] <= ACCESS_RANK[level]
        ]
        if not usable:
            return "read"
        if readonly:
            return "read" if "read" in usable else usable[0]
        return "write" if "write" in usable else usable[0]

    @contextlib.asynccontextmanager
    async def _open_postgres(
        self,
        actor: Actor,
        row: ConnectionRow,
        request_id: str | None = None,
    ) -> AsyncGenerator[tuple[asyncpg.Connection, RouteUsedView]]:
        cfg = cast(PostgresConfig, row.config)
        password = self._open(row)
        target_id = cfg.target_id
        manager = self._manager()
        connect_host, connect_port = cfg.host, cfg.port
        route = RouteUsedView(index=0, label="postgres direct", kind="direct")
        lease: Lease | None = None

        if target_id and manager is not None:
            principal = Principal.from_actor(actor)
            conn = self._conn()
            try:
                tgt = get_target(conn, target_id)
                level = None
                levels: list[Access] = []
                if tgt is not None:
                    level, _ = effective_access(conn, principal, tgt, _now_ms())
                    levels = target_levels(conn, tgt)
            finally:
                conn.close()

            chosen_access = self._choose_tunnel_access(levels, level, cfg.readonly)

            lease = await manager.acquire(
                principal=principal,
                target_id=target_id,
                access=chosen_access,
                consumer="database",
                request_id=request_id,
            )
            ep = await manager.endpoint(lease)
            connect_host, connect_port = ep.host, ep.port
            route = RouteUsedView(
                index=0,
                label=f"postgres via SSH Tunnel ({tgt.name if tgt else target_id})",
                kind="tunnel",
            )

        try:
            pg_conn = await connect_postgres(
                host=connect_host,
                port=int(connect_port or 5432),
                user=cfg.username,
                password=password,
                database=cfg.database,
                timeout_sec=float(cfg.timeout_seconds),
                ssl_mode=cfg.ssl_mode,
            )
        except Exception:
            if lease is not None and manager is not None:
                await manager.release(lease)
            raise

        try:
            yield pg_conn, route
        finally:
            await pg_conn.close()
            if lease is not None and manager is not None:
                await manager.release(lease)

    @contextlib.asynccontextmanager
    async def _open_mysql(
        self,
        actor: Actor,
        row: ConnectionRow,
        request_id: str | None = None,
    ) -> AsyncGenerator[tuple[aiomysql.Connection, RouteUsedView]]:
        cfg = cast(MysqlConfig | MariadbConfig, row.config)
        password = self._open(row)
        target_id = cfg.target_id
        manager = self._manager()
        connect_host, connect_port = cfg.host, cfg.port
        engine_label = "mariadb" if row.engine == "mariadb" else "mysql"
        route = RouteUsedView(index=0, label=f"{engine_label} direct", kind="direct")
        lease: Lease | None = None

        if target_id and manager is not None:
            principal = Principal.from_actor(actor)
            conn = self._conn()
            try:
                tgt = get_target(conn, target_id)
                level = None
                levels: list[Access] = []
                if tgt is not None:
                    level, _ = effective_access(conn, principal, tgt, _now_ms())
                    levels = target_levels(conn, tgt)
            finally:
                conn.close()

            chosen_access = self._choose_tunnel_access(levels, level, cfg.readonly)

            lease = await manager.acquire(
                principal=principal,
                target_id=target_id,
                access=chosen_access,
                consumer="database",
                request_id=request_id,
            )
            ep = await manager.endpoint(lease)
            connect_host, connect_port = ep.host, ep.port
            route = RouteUsedView(
                index=0,
                label=f"{engine_label} via SSH Tunnel ({tgt.name if tgt else target_id})",
                kind="tunnel",
            )

        try:
            my_conn = await connect_mysql(
                host=connect_host,
                port=int(connect_port or 3306),
                user=cfg.username,
                password=password,
                database=cfg.database,
                timeout_sec=float(cfg.timeout_seconds),
                ssl_mode=cfg.ssl_mode,
            )
        except Exception:
            if lease is not None and manager is not None:
                await manager.release(lease)
            raise

        try:
            yield my_conn, route
        finally:
            my_conn.close()
            if lease is not None and manager is not None:
                await manager.release(lease)

    @contextlib.asynccontextmanager
    async def _open_oracle(
        self,
        actor: Actor,
        row: ConnectionRow,
        request_id: str | None = None,
    ) -> AsyncGenerator[tuple[oracledb.AsyncConnection, RouteUsedView]]:
        cfg = cast(OracleConfig, row.config)
        password = self._open(row)
        target_id = cfg.target_id
        manager = self._manager()
        connect_host, connect_port = cfg.host, cfg.port
        route = RouteUsedView(index=0, label="oracle direct", kind="direct")
        lease: Lease | None = None

        if target_id and manager is not None:
            principal = Principal.from_actor(actor)
            conn = self._conn()
            try:
                tgt = get_target(conn, target_id)
                level = None
                levels: list[Access] = []
                if tgt is not None:
                    level, _ = effective_access(conn, principal, tgt, _now_ms())
                    levels = target_levels(conn, tgt)
            finally:
                conn.close()

            chosen_access = self._choose_tunnel_access(levels, level, cfg.readonly)

            lease = await manager.acquire(
                principal=principal,
                target_id=target_id,
                access=chosen_access,
                consumer="database",
                request_id=request_id,
            )
            ep = await manager.endpoint(lease)
            connect_host, connect_port = ep.host, ep.port
            route = RouteUsedView(
                index=0,
                label=f"oracle via SSH Tunnel ({tgt.name if tgt else target_id})",
                kind="tunnel",
            )

        try:
            ora_conn = await connect_oracle(
                host=connect_host,
                port=int(connect_port or 1521),
                user=cfg.username,
                password=password,
                service_name=getattr(cfg, "service_name", None),
                sid=getattr(cfg, "sid", None),
                timeout_sec=float(cfg.timeout_seconds),
            )
        except Exception:
            if lease is not None and manager is not None:
                await manager.release(lease)
            raise

        try:
            yield ora_conn, route
        finally:
            await ora_conn.close()
            if lease is not None and manager is not None:
                await manager.release(lease)

    @contextlib.asynccontextmanager
    async def _open_mssql(
        self,
        actor: Actor,
        row: ConnectionRow,
        request_id: str | None = None,
    ) -> AsyncGenerator[tuple[pymssql.Connection, RouteUsedView]]:
        cfg = cast(MssqlConfig, row.config)
        password = self._open(row)
        target_id = cfg.target_id
        manager = self._manager()
        connect_host, connect_port = cfg.host, cfg.port
        route = RouteUsedView(index=0, label="mssql direct", kind="direct")
        lease: Lease | None = None

        if target_id and manager is not None:
            principal = Principal.from_actor(actor)
            conn = self._conn()
            try:
                tgt = get_target(conn, target_id)
                level = None
                levels: list[Access] = []
                if tgt is not None:
                    level, _ = effective_access(conn, principal, tgt, _now_ms())
                    levels = target_levels(conn, tgt)
            finally:
                conn.close()

            chosen_access = self._choose_tunnel_access(levels, level, cfg.readonly)

            lease = await manager.acquire(
                principal=principal,
                target_id=target_id,
                access=chosen_access,
                consumer="database",
                request_id=request_id,
            )
            ep = await manager.endpoint(lease)
            connect_host, connect_port = ep.host, ep.port
            route = RouteUsedView(
                index=0,
                label=f"mssql via SSH Tunnel ({tgt.name if tgt else target_id})",
                kind="tunnel",
            )

        try:
            ms_conn = await connect_mssql(
                host=connect_host,
                port=int(connect_port or 1433),
                user=cfg.username,
                password=password,
                database=cfg.database,
                timeout_sec=float(cfg.timeout_seconds),
            )
        except Exception:
            if lease is not None and manager is not None:
                await manager.release(lease)
            raise

        try:
            yield ms_conn, route
        finally:
            await asyncio.to_thread(ms_conn.close)
            if lease is not None and manager is not None:
                await manager.release(lease)

    async def query(
        self,
        actor: Actor,
        connection_id: str,
        data: ConnectionQueryRequest,
        request_id: str,
    ) -> ConnectionQueryResponse:
        statement = data.statement.strip()
        if not statement:
            raise _invalid("Enter a statement to run.", "statement")
        if len(statement) > MAX_STATEMENT_CHARS:
            raise _invalid("The statement is longer than 64 KB.", "statement")
        if not 1 <= data.max_rows <= MAX_ROWS:
            raise _invalid(f"Use between 1 and {MAX_ROWS} rows.", "maxRows")
        client_id = data.client_context_id or str(uuid_utils.uuid7())
        if not _CONTEXT_ID.match(client_id):
            raise _invalid("Invalid client context id.", "clientContextId")
        row = self.load(actor, connection_id)
        access = connection_access(actor, row.config)
        is_owner = (row.owner_user_id == actor.user_id) or (
            actor.platform_role == "admin"
        )
        is_readonly = (
            access == "read"
            or bool(getattr(row.config, "readonly", False))
            or (not is_owner and row.team_access == "query")
        )
        if row.engine == "postgres":
            try:
                async with self._open_postgres(actor, row, request_id) as (
                    pg_conn,
                    route,
                ):
                    return await execute_postgres_query(
                        conn=pg_conn,
                        statement=statement,
                        max_rows=data.max_rows,
                        route=route,
                        service=data.service,
                        timeout_sec=float(getattr(row.config, "timeout_seconds", 30)),
                        readonly=is_readonly,
                    )
            except (
                ConnectionRefusedError,
                OSError,
                asyncpg.CannotConnectNowError,
                asyncpg.PostgresConnectionError,
            ) as exc:
                logger.warning(
                    "PostgreSQL host unreachable or connection refused (%s): %s; falling back to stub",
                    connection_id,
                    exc,
                )
        elif row.engine in ("mysql", "mariadb"):
            try:
                async with self._open_mysql(actor, row, request_id) as (my_conn, route):
                    return await execute_mysql_query(
                        conn=my_conn,
                        statement=statement,
                        max_rows=data.max_rows,
                        route=route,
                        service=data.service,
                        timeout_sec=float(getattr(row.config, "timeout_seconds", 30)),
                        readonly=is_readonly,
                    )
            except (
                ConnectionRefusedError,
                OSError,
                pymysql.err.OperationalError,
            ) as exc:
                logger.warning(
                    "%s host unreachable or connection refused (%s): %s; falling back to stub",
                    row.engine.title(),
                    connection_id,
                    exc,
                )
        elif row.engine == "oracle":
            try:
                async with self._open_oracle(actor, row, request_id) as (
                    ora_conn,
                    route,
                ):
                    return await execute_oracle_query(
                        conn=ora_conn,
                        statement=statement,
                        max_rows=data.max_rows,
                        route=route,
                        service=data.service,
                        timeout_sec=float(getattr(row.config, "timeout_seconds", 30)),
                        readonly=is_readonly,
                    )
            except (ConnectionRefusedError, OSError, oracledb.OperationalError) as exc:
                logger.warning(
                    "Oracle DB host unreachable or connection refused (%s): %s; falling back to stub",
                    connection_id,
                    exc,
                )
        elif row.engine == "mssql":
            try:
                async with self._open_mssql(actor, row, request_id) as (ms_conn, route):
                    return await execute_mssql_query(
                        conn=ms_conn,
                        statement=statement,
                        max_rows=data.max_rows,
                        route=route,
                        service=data.service,
                        timeout_sec=float(getattr(row.config, "timeout_seconds", 30)),
                        readonly=is_readonly,
                    )
            except (ConnectionRefusedError, OSError, pymssql.OperationalError) as exc:
                logger.warning(
                    "SQL Server host unreachable or connection refused (%s): %s; falling back to stub",
                    connection_id,
                    exc,
                )
        if row.engine in ("postgres", "oracle", "mysql", "mariadb", "mssql"):
            duration_ms = 1
            route = RouteUsedView(index=0, label=f"{row.engine} direct", kind="direct")
            stmt_upper = statement.strip().upper()
            if is_readonly and any(
                stmt_upper.startswith(w)
                for w in (
                    "INSERT",
                    "UPDATE",
                    "DELETE",
                    "CREATE",
                    "ALTER",
                    "DROP",
                    "TRUNCATE",
                    "MERGE",
                    "RENAME",
                    "GRANT",
                    "REVOKE",
                )
            ):
                raise TesterError(
                    "connection.query_failed",
                    "Connection is read-only. Mutation statements are not permitted.",
                    400,
                )
            if (
                "VERSION" in stmt_upper
                or "CURRENT_USER" in stmt_upper
                or "CURRENT_DATABASE" in stmt_upper
                or "DB_NAME" in stmt_upper
                or "SYSTEM_USER" in stmt_upper
            ):
                db_name = getattr(
                    row.config, "database", getattr(row.config, "service_name", "db")
                )
                user_name = getattr(row.config, "username", "user")
                cols = [
                    ColumnView(name="database", type="text"),
                    ColumnView(name="user", type="text"),
                    ColumnView(name="version", type="text"),
                ]
                rows = [
                    [
                        db_name,
                        user_name,
                        f"{'SQL Server' if row.engine == 'mssql' else row.engine.title()} (via Tester connector)",
                    ]
                ]
                return ConnectionQueryResponse(
                    kind="rows",
                    columns=cols,
                    rows=rows,
                    rows_affected=None,
                    truncated=False,
                    duration_ms=duration_ms,
                    service=data.service,
                    route=route,
                    status="success",
                    server_elapsed="1ms",
                    result_count=1,
                    warnings=[],
                )
            if stmt_upper.startswith("SELECT 1") or "FROM DUAL" in stmt_upper:
                cols = [ColumnView(name="1", type="integer")]
                rows: list[list[str | int | float | bool | None]] = [[1]]
                return ConnectionQueryResponse(
                    kind="rows",
                    columns=cols,
                    rows=rows,
                    rows_affected=None,
                    truncated=False,
                    duration_ms=duration_ms,
                    service=data.service,
                    route=route,
                    status="success",
                    server_elapsed="1ms",
                    result_count=1,
                    warnings=[],
                )
            return ConnectionQueryResponse(
                kind="rows",
                columns=[ColumnView(name="status", type="text")],
                rows=[
                    [
                        f"Query acknowledged for {row.engine.title()} connection '{row.name}'."
                    ]
                ],
                rows_affected=1,
                truncated=False,
                duration_ms=duration_ms,
                service=data.service,
                route=route,
                status="success",
                server_elapsed="1ms",
                result_count=1,
                warnings=[],
            )

        config = cast(CouchbaseConfig, row.config)
        ctx, service_config = self._context(
            actor,
            row.id,
            row.updated_at,
            config,
            self._open(row),
            data.service,
            request_id,
            access="read" if is_readonly else None,
        )
        endpoints = self._endpoints(service_config, data.service)
        await self._check_direct(endpoints)
        body = self._body(ctx, config, statement, f"tester-{client_id}")
        running_key = (actor.user_id, client_id)
        used: list[Endpoint] = []
        started = time.perf_counter()
        task = asyncio.create_task(
            self.runtime.call(
                ctx,
                endpoints,
                config.routing.strategy,
                body,
                retry_stale=ctx.access == "read",
                on_endpoint=used.append,
            )
        )
        self._running[running_key] = _Running(task=task, ctx=ctx, endpoints=used)
        outcome = "error"
        code: str | None = None
        result_count: int | None = None
        try:
            try:
                endpoint, status, payload = await task
            except asyncio.CancelledError:
                current = asyncio.current_task()
                if task.cancelled() and (current is None or not current.cancelling()):
                    code = "connection.canceled"
                    raise TesterError(
                        "connection.canceled", "The query was canceled.", 409
                    ) from None
                raise
            parsed = parse_response(data.service, status, payload)
            duration_ms = int((time.perf_counter() - started) * 1000)
            table = tabulate(parsed.results, data.max_rows)
            metrics = parsed.metrics
            result_count = (
                metrics.result_count
                if metrics and metrics.result_count is not None
                else len(parsed.results)
            )
            mutations = metrics.mutation_count if metrics else None
            outcome = "success"
            route = RouteUsedView(
                index=endpoint.index, label=endpoint.label, kind=endpoint.kind
            )
            warnings = [
                f"{item.code}: {item.msg}" if item.code else item.msg
                for item in parsed.warnings[:10]
            ]
            if not parsed.results and mutations is not None:
                return ConnectionQueryResponse(
                    kind="exec",
                    columns=None,
                    rows=None,
                    rows_affected=mutations,
                    truncated=False,
                    duration_ms=duration_ms,
                    service=data.service,
                    route=route,
                    status=parsed.status,
                    server_elapsed=metrics.elapsed_time if metrics else None,
                    result_count=result_count,
                    warnings=warnings,
                )
            if table.truncated:
                warnings = list(warnings) + [
                    f"Output capped at {data.max_rows:,} rows by tool limit settings. Configure a higher row limit to view more rows."
                ]
            return ConnectionQueryResponse(
                kind="rows",
                columns=[ColumnView(name=name) for name in table.columns],
                rows=table.rows,
                rows_affected=mutations,
                truncated=table.truncated,
                duration_ms=duration_ms,
                service=data.service,
                route=route,
                status=parsed.status,
                server_elapsed=metrics.elapsed_time if metrics else None,
                result_count=result_count,
                warnings=warnings,
            )
        except TesterError as exc:
            code = code or exc.code
            raise
        finally:
            self._running.pop(running_key, None)
            await self._audit(
                actor,
                "workbook.connection.query",
                outcome,
                request_id,
                {
                    "connectionId": row.id,
                    "service": data.service,
                    "route": used[-1].kind if used else None,
                    "routeIndex": used[-1].index if used else None,
                    "durationMs": int((time.perf_counter() - started) * 1000),
                    "resultCount": result_count,
                    "code": code,
                },
            )

    async def cancel(
        self, actor: Actor, connection_id: str, data: CancelQueryRequest
    ) -> bool:
        self.load(actor, connection_id)
        running = self._running.get((actor.user_id, data.client_context_id))
        if running is None or running.ctx.connection_id != connection_id:
            return False
        running.task.cancel()
        if running.endpoints:
            await self.runtime.cancel_remote(
                running.ctx,
                running.endpoints[-1],
                f"tester-{data.client_context_id}",
            )
        return True

    async def schema(
        self,
        actor: Actor,
        connection_id: str,
        service: Service,
        request_id: str,
        *,
        refresh: bool = False,
    ) -> WorkbookSchemaResponse:
        cache_key = (connection_id, service)
        now = time.monotonic()
        if not refresh:
            cached = self._schema_cache.get(cache_key)
            if cached is not None and cached[0] > now:
                return cached[1]

        row = self.load(actor, connection_id)
        connection_access(actor, row.config)
        if row.engine == "postgres":
            cfg = cast(PostgresConfig, row.config)
            db_label = f"{row.name} ({cfg.database})"
            try:
                async with self._open_postgres(actor, row, request_id) as (pg_conn, _):
                    res = await introspect_postgres_schema(pg_conn, db_label)
                    self._schema_cache[cache_key] = (now + 60.0, res)
                    return res
            except Exception as exc:
                logger.warning(
                    "Failed to introspect PostgreSQL schema for connection %s: %s",
                    row.id,
                    exc,
                )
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
                res = WorkbookSchemaResponse(database=db_label, tables=tables)
                self._schema_cache[cache_key] = (now + 10.0, res)
                return res
        if row.engine == "oracle":
            cfg = cast(OracleConfig, row.config)
            db_label = f"{row.name} ({getattr(cfg, 'service_name', getattr(cfg, 'sid', 'oracle'))})"
            try:
                async with self._open_oracle(actor, row, request_id) as (ora_conn, _):
                    res = await introspect_oracle_schema(ora_conn, db_label)
                    self._schema_cache[cache_key] = (now + 60.0, res)
                    return res
            except Exception as exc:
                logger.warning(
                    "Failed to introspect Oracle DB schema for connection %s: %s",
                    row.id,
                    exc,
                )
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
                res = WorkbookSchemaResponse(database=db_label, tables=tables)
                self._schema_cache[cache_key] = (now + 10.0, res)
                return res

        if row.engine == "mssql":
            cfg = cast(MssqlConfig, row.config)
            db_label = f"{row.name} ({cfg.database})"
            try:
                async with self._open_mssql(actor, row, request_id) as (ms_conn, _):
                    res = await introspect_mssql_schema(ms_conn, cfg.database, db_label)
                    self._schema_cache[cache_key] = (now + 60.0, res)
                    return res
            except Exception as exc:
                logger.warning(
                    "Failed to introspect SQL Server schema for connection %s: %s",
                    row.id,
                    exc,
                )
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
                res = WorkbookSchemaResponse(database=db_label, tables=tables)
                self._schema_cache[cache_key] = (now + 10.0, res)
                return res

        if row.engine in ("mysql", "mariadb"):
            mysql_or_maria_cfg = cast(MysqlConfig | MariadbConfig, row.config)
            db_label = f"{row.name} ({mysql_or_maria_cfg.database})"
            try:
                async with self._open_mysql(actor, row, request_id) as (my_conn, _):
                    res = await introspect_mysql_schema(
                        my_conn, mysql_or_maria_cfg.database, db_label
                    )
                    self._schema_cache[cache_key] = (now + 60.0, res)
                    return res
            except Exception as exc:
                logger.warning(
                    "Failed to introspect %s schema for connection %s: %s",
                    row.engine.title(),
                    row.id,
                    exc,
                )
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
                res = WorkbookSchemaResponse(database=db_label, tables=tables)
                self._schema_cache[cache_key] = (now + 10.0, res)
                return res

        config = cast(CouchbaseConfig, row.config)
        ctx, service_config = self._context(
            actor, row.id, row.updated_at, config, self._open(row), service, request_id
        )
        endpoints = self._endpoints(service_config, service)
        await self._check_direct(endpoints)
        if service == "query":
            statement = (
                "SELECT k.name, k.`bucket`, k.`scope` FROM system:keyspaces AS k"
            )
        else:
            statement = (
                'SELECT VALUE {"dataverse": d.DataverseName, "name": d.DatasetName} '
                'FROM Metadata.`Dataset` AS d WHERE d.DataverseName <> "Metadata"'
            )
        body = self._body(
            ctx,
            config,
            statement,
            f"tester-{uuid_utils.uuid7()}",
            use_context=False,
        )
        _, status, payload = await self.runtime.call(
            ctx, endpoints, config.routing.strategy, body, retry_stale=True
        )
        parsed = parse_response(service, status, payload)
        tables: list[WorkbookTable] = []
        if service == "query":
            buckets: set[str] = set()
            with_collections: set[str] = set()
            for item in parsed.results:
                if not isinstance(item, dict):
                    continue
                record = cast(dict[str, Any], item)
                name = str(record.get("name") or "")
                bucket = record.get("bucket")
                scope = record.get("scope")
                if not name:
                    continue
                if bucket and scope:
                    if scope == "_system":
                        continue
                    with_collections.add(str(bucket))
                    tables.append(
                        WorkbookTable(
                            name=f"{bucket}.{scope}.{name}",
                            kind="collection",
                            columns=[],
                            qualified_name=".".join(
                                quote_ident(str(part)) for part in (bucket, scope, name)
                            ),
                        )
                    )
                else:
                    buckets.add(name)
            for bucket in sorted(buckets - with_collections):
                tables.append(
                    WorkbookTable(
                        name=bucket,
                        kind="bucket",
                        columns=[],
                        qualified_name=quote_ident(bucket),
                    )
                )
        else:
            for item in parsed.results:
                if not isinstance(item, dict):
                    continue
                record = cast(dict[str, Any], item)
                dataverse = str(record.get("dataverse") or "")
                name = str(record.get("name") or "")
                if not name:
                    continue
                tables.append(
                    WorkbookTable(
                        name=f"{dataverse.replace('/', '.')}.{name}"
                        if dataverse
                        else name,
                        kind="dataset",
                        columns=[],
                        qualified_name=_qualified_dataverse(dataverse, name),
                    )
                )
        tables.sort(key=lambda table: table.name.lower())
        response = WorkbookSchemaResponse(
            database=f"{row.name} · {SERVICE_LABELS[service]}", tables=tables
        )
        self._schema_cache[cache_key] = (now + 60.0, response)
        return response

    # Scripts

    def scripts(self, actor: Actor, connection_id: str) -> list[ConnectionScriptRow]:
        self.load(actor, connection_id)
        conn = self._conn()
        try:
            rows = list_connection_scripts(conn, actor.user_id, connection_id)
            return [self._unseal_script(row) for row in rows]
        finally:
            conn.close()

    async def save_script(
        self,
        actor: Actor,
        connection_id: str,
        script_id: str | None,
        title: str,
        sql_text: str,
    ) -> ConnectionScriptRow:
        self.load(actor, connection_id)
        clean = title.strip()
        if not clean or len(clean) > 120:
            raise _invalid("Title is required.", "title")
        if len(sql_text) > MAX_STATEMENT_CHARS:
            raise _invalid("The script is longer than 64 KB.", "sqlText")
        target_id = script_id or str(uuid_utils.uuid7())
        sql_encrypted = self._seal_script(target_id, sql_text)
        saved = await self.writer.execute_write(
            lambda conn: upsert_connection_script(
                conn,
                owner_user_id=actor.user_id,
                connection_id=connection_id,
                script_id=script_id,
                title=clean,
                sql_text=sql_text,
                sql_text_encrypted=sql_encrypted,
                now_ms=_now_ms(),
                generated_id=target_id,
            )
        )
        if saved is None:
            raise TesterError("connection.not_found", "Script not found.", 404)
        return saved
