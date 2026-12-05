export interface WorkbookColumnMeta {
  name: string;
  type?: string | null;
}

export interface WorkbookQueryResult {
  kind: "rows" | "exec";
  columns: WorkbookColumnMeta[] | null;
  rows: Array<Array<string | number | boolean | null>> | null;
  rowsAffected: number | null;
  truncated: boolean;
  durationMs: number;
  warning?: string | null;
}

export interface WorkbookTableColumn {
  name: string;
  type: string;
  notNull: boolean;
  pk: boolean;
}

export interface WorkbookTable {
  name: string;
  kind: "table" | "view" | "bucket" | "collection" | "dataset";
  columns: WorkbookTableColumn[];
  qualifiedName?: string | null;
}

export interface WorkbookSchema {
  database: string;
  tables: WorkbookTable[];
}

export interface WorkbookScript {
  id: string;
  title: string;
  sqlText: string;
  updatedAt: number;
}

export interface WorkbookMeta {
  engine: string;
  label: string;
}

export interface StorageQuotaInfo {
  usedBytes: number;
  quotaMb?: number | null;
  usedMb: number;
}

export interface PrivateWorkbookDatabase {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  sizeBytes?: number | null;
  isUserCreated?: boolean;
  engine?: string;
  database?: string | null;
  readonly?: boolean;
  isConnection?: boolean;
}

export interface PrivateWorkbookDatabasesResponse {
  databases: PrivateWorkbookDatabase[];
  storage?: StorageQuotaInfo | null;
}

export type CouchbaseService = "query" | "analytics";
export type RouteKind = "direct" | "tunnel";
export type RoutingStrategy = "ordered" | "fastest" | "round_robin";
export type ScanConsistency = "not_bounded" | "request_plus";

export interface CouchbaseRoute {
  kind: RouteKind;
  url?: string | null;
  targetId?: string | null;
  label: string;
  /** Proxy prefix in front of the service path, such as `/_p/query`. */
  path?: string;
}

export interface CouchbaseServiceConfig {
  routes: CouchbaseRoute[];
  tlsVerify: boolean;
  caCertificate?: string | null;
}

export interface CouchbaseConfig {
  username: string;
  query: CouchbaseServiceConfig;
  analytics: CouchbaseServiceConfig | null;
  bucket: string | null;
  scope: string | null;
  readonly: boolean;
  timeoutSeconds: number;
  routing: {
    strategy: RoutingStrategy;
    scanConsistency: ScanConsistency;
    maxParallelism: number | null;
  };
}

export type ConnectionEngine = "couchbase" | "postgres" | "oracle" | "mysql" | "mariadb" | "mssql";

export interface PostgresConfig {
  host: string;
  port: number;
  database: string;
  username: string;
  sslMode: "disable" | "prefer" | "require";
  readonly: boolean;
  timeoutSeconds: number;
  targetId?: string | null;
}

export interface OracleConfig {
  host: string;
  port: number;
  serviceName: string;
  username: string;
  readonly: boolean;
  timeoutSeconds: number;
  targetId?: string | null;
}

export interface MysqlConfig {
  host: string;
  port: number;
  database: string;
  username: string;
  sslMode: "disable" | "prefer" | "require";
  readonly: boolean;
  timeoutSeconds: number;
  targetId?: string | null;
}

export interface MariadbConfig {
  host: string;
  port: number;
  database: string;
  username: string;
  sslMode: "disable" | "prefer" | "require";
  readonly: boolean;
  timeoutSeconds: number;
  targetId?: string | null;
}

export interface MssqlConfig {
  host: string;
  port: number;
  database: string;
  username: string;
  readonly: boolean;
  timeoutSeconds: number;
  targetId?: string | null;
}

export interface WorkbookConnection {
  id: string;
  name: string;
  engine: ConnectionEngine;
  couchbase?: CouchbaseConfig | null;
  postgres?: PostgresConfig | null;
  oracle?: OracleConfig | null;
  mysql?: MysqlConfig | null;
  mariadb?: MariadbConfig | null;
  mssql?: MssqlConfig | null;
  createdAt: number;
  updatedAt: number;
  teamId?: string | null;
  visibility?: "private" | "team";
  teamAccess?: "none" | "query" | "write";
  isOwner?: boolean;
}

export interface RouteTargetOption {
  id: string;
  name: string;
  environment: string;
  protocol: string;
  access: "read" | "write" | null;
  state: string;
  tunnelId?: string | null;
  tunnelName?: string | null;
  targetHost?: string | null;
  targetPort?: number | null;
  availableAccess?: string[];
}

export interface RouteTestResult {
  index: number;
  label: string;
  kind: RouteKind;
  ok: boolean;
  latencyMs: number | null;
  message: string | null;
}

export interface ConnectionTestResult {
  ok: boolean;
  services?: {
    service: CouchbaseService | string;
    ok: boolean;
    routes: RouteTestResult[];
    preferredIndex: number | null;
  }[];
  message?: string | null;
  latencyMs?: number | null;
}

export interface ConnectionQueryResult extends WorkbookQueryResult {
  service: CouchbaseService;
  route: { index: number; label: string; kind: RouteKind };
  status: string;
  serverElapsed: string | null;
  resultCount: number | null;
  warnings: string[];
}

export const connectionsApi = {
  base: "/api/workbook/connections",
  item: (id: string) => `/api/workbook/connections/${encodeURIComponent(id)}`,
  sharing: (id: string) => `/api/workbook/connections/${encodeURIComponent(id)}/sharing`,
};
