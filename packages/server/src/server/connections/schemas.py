from typing import Literal

import msgspec

Engine = Literal["couchbase", "postgres", "oracle", "mysql", "mariadb", "mssql"]
Service = Literal["query", "analytics"]
RouteKind = Literal["direct", "tunnel"]
Strategy = Literal["ordered", "fastest", "round_robin"]
ScanConsistency = Literal["not_bounded", "request_plus"]
PostgresSslMode = Literal["disable", "prefer", "require", "verify-ca", "verify-full"]
MysqlSslMode = Literal["disable", "prefer", "require", "verify-ca", "verify-full"]


class _Input(msgspec.Struct, rename="camel", forbid_unknown_fields=True, kw_only=True):
    pass


class _Output(msgspec.Struct, rename="camel", kw_only=True):
    pass


class RouteConfig(_Input):
    kind: RouteKind
    url: str | None = None
    target_id: str | None = None
    label: str = ""
    path: str = ""


class ServiceConfig(_Input):
    routes: list[RouteConfig]
    tls_verify: bool = True
    ca_certificate: str | None = None


class RoutingConfig(_Input):
    strategy: Strategy = "fastest"
    scan_consistency: ScanConsistency = "not_bounded"
    max_parallelism: int | None = None


class CouchbaseConfig(_Input):
    username: str
    query: ServiceConfig
    analytics: ServiceConfig | None = None
    bucket: str | None = None
    scope: str | None = None
    readonly: bool = True
    timeout_seconds: int = 30
    routing: RoutingConfig = msgspec.field(default_factory=RoutingConfig)


class PostgresConfig(_Input):
    host: str = "localhost"
    port: int = 5432
    database: str = "postgres"
    username: str = "postgres"
    ssl_mode: PostgresSslMode = "prefer"
    readonly: bool = False
    timeout_seconds: int = 30
    target_id: str | None = None


class OracleConfig(_Input):
    host: str = "localhost"
    port: int = 1521
    service_name: str = "ORCL"
    username: str = "system"
    readonly: bool = False
    timeout_seconds: int = 30
    target_id: str | None = None


class MysqlConfig(_Input):
    host: str = "localhost"
    port: int = 3306
    database: str = "mysql"
    username: str = "root"
    ssl_mode: MysqlSslMode = "prefer"
    readonly: bool = False
    timeout_seconds: int = 30
    target_id: str | None = None


class MariadbConfig(_Input):
    host: str = "localhost"
    port: int = 3306
    database: str = "mariadb"
    username: str = "root"
    ssl_mode: MysqlSslMode = "prefer"
    readonly: bool = False
    timeout_seconds: int = 30
    target_id: str | None = None


class MssqlConfig(_Input):
    host: str = "localhost"
    port: int = 1433
    database: str = "master"
    username: str = "sa"
    readonly: bool = False
    timeout_seconds: int = 30
    target_id: str | None = None


class ConnectionSecret(msgspec.Struct, frozen=True, kw_only=True):
    password: str


CouchbaseSecret = ConnectionSecret


class CreateConnectionRequest(_Input):
    name: str
    password: str
    engine: Engine = "couchbase"
    couchbase: CouchbaseConfig | None = None
    postgres: PostgresConfig | None = None
    oracle: OracleConfig | None = None
    mysql: MysqlConfig | None = None
    mariadb: MariadbConfig | None = None
    mssql: MssqlConfig | None = None


class UpdateConnectionRequest(_Input):
    name: str
    couchbase: CouchbaseConfig | None = None
    postgres: PostgresConfig | None = None
    oracle: OracleConfig | None = None
    mysql: MysqlConfig | None = None
    mariadb: MariadbConfig | None = None
    mssql: MssqlConfig | None = None
    password: str | None = None


class TestConnectionRequest(_Input):
    engine: Engine = "couchbase"
    couchbase: CouchbaseConfig | None = None
    postgres: PostgresConfig | None = None
    oracle: OracleConfig | None = None
    mysql: MysqlConfig | None = None
    mariadb: MariadbConfig | None = None
    mssql: MssqlConfig | None = None
    password: str | None = None
    connection_id: str | None = None


class ConnectionQueryRequest(_Input, forbid_unknown_fields=False):
    statement: str
    service: Service = "query"
    max_rows: int = 1000
    max_rows_alias: int | None = msgspec.field(name="max_rows", default=None)
    client_context_id: str | None = None

    def __post_init__(self) -> None:
        if self.max_rows_alias is not None:
            self.max_rows = self.max_rows_alias


class CancelQueryRequest(_Input):
    client_context_id: str


class ConnectionView(_Output):
    id: str
    name: str
    engine: Engine
    created_at: int
    updated_at: int
    couchbase: CouchbaseConfig | None = None
    postgres: PostgresConfig | None = None
    oracle: OracleConfig | None = None
    mysql: MysqlConfig | None = None
    mariadb: MariadbConfig | None = None
    mssql: MssqlConfig | None = None
    team_id: str | None = None
    visibility: Literal["private", "team"] = "private"
    team_access: Literal["none", "query", "write"] = "none"
    is_owner: bool = True


class ShareConnectionRequest(_Input):
    visibility: Literal["private", "team"] = "team"
    team_access: Literal["none", "query", "write"] = "query"


class ConnectionsResponse(_Output):
    connections: list[ConnectionView]


class ConnectionResponse(_Output):
    connection: ConnectionView


class RouteTestView(_Output):
    index: int
    label: str
    kind: RouteKind
    ok: bool
    latency_ms: int | None = None
    message: str | None = None


class ServiceTestView(_Output):
    service: Service
    ok: bool
    routes: list[RouteTestView]
    preferred_index: int | None = None


class ConnectionTestResponse(_Output):
    ok: bool
    services: list[ServiceTestView] = []
    message: str | None = None
    latency_ms: int | None = None


class RouteUsedView(_Output):
    index: int
    label: str
    kind: RouteKind


class ColumnView(_Output):
    name: str
    type: str | None = None


class ConnectionQueryResponse(_Output):
    kind: Literal["rows", "exec"]
    columns: list[ColumnView] | None
    rows: list[list[str | int | float | bool | None]] | None
    rows_affected: int | None
    truncated: bool
    duration_ms: int
    service: Service
    route: RouteUsedView
    status: str
    server_elapsed: str | None = None
    result_count: int | None = None
    warnings: list[str] = []


class RouteTargetOption(_Output):
    id: str
    name: str
    environment: str
    protocol: str
    access: str | None
    state: str
    tunnel_id: str | None = None
    tunnel_name: str | None = None
    target_host: str | None = None
    target_port: int | None = None
    available_access: list[str] = []


class RouteTargetsResponse(_Output):
    targets: list[RouteTargetOption]


class OkResponse(_Output):
    ok: bool = True
