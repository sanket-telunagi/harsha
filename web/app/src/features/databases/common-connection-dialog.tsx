import {
  ArrowRight,
  CheckCircle2,
  Database,
  Eye,
  EyeOff,
  Globe,
  Info,
  Loader2,
  Lock,
  Network,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  XCircle,
  Zap,
} from "lucide-react";
import * as React from "react";
import { ApiError, get, post, put } from "@/api/client";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import {
  type ConnectionEngine,
  type ConnectionTestResult,
  type CouchbaseConfig,
  connectionsApi,
  type MariadbConfig,
  type MssqlConfig,
  type MysqlConfig,
  type OracleConfig,
  type PostgresConfig,
  type RouteTargetOption,
  type WorkbookConnection,
} from "./api";
import { CouchbaseIcon } from "./couchbase-icon";
import { MariadbIcon } from "./mariadb-icon";
import { MssqlIcon } from "./mssql-icon";
import { MysqlIcon } from "./mysql-icon";
import { OracleIcon } from "./oracle-icon";
import { PostgresIcon } from "./postgres-icon";

export interface CommonConnectionDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (conn: WorkbookConnection) => void;
  connection?: WorkbookConnection | null;
  initialEngine?: ConnectionEngine;
}

interface EngineMeta {
  engine: ConnectionEngine;
  label: string;
  defaultPort: number;
  defaultDatabase: string;
  defaultUser: string;
  icon: React.ComponentType<{ className?: string }>;
  supportsSsl: boolean;
  dbLabel: string;
  description: string;
}

const ENGINES: Record<ConnectionEngine, EngineMeta> = {
  postgres: {
    engine: "postgres",
    label: "PostgreSQL",
    defaultPort: 5432,
    defaultDatabase: "postgres",
    defaultUser: "postgres",
    icon: PostgresIcon,
    supportsSsl: true,
    dbLabel: "Database Name",
    description: "Postgres dialect, schemas, PL/pgSQL autocompletion",
  },
  mysql: {
    engine: "mysql",
    label: "MySQL",
    defaultPort: 3306,
    defaultDatabase: "mysql",
    defaultUser: "root",
    icon: MysqlIcon,
    supportsSsl: true,
    dbLabel: "Database / Schema",
    description: "MySQL 8.x/5.7 relational engine & workbench",
  },
  mariadb: {
    engine: "mariadb",
    label: "MariaDB",
    defaultPort: 3306,
    defaultDatabase: "mariadb",
    defaultUser: "root",
    icon: MariadbIcon,
    supportsSsl: true,
    dbLabel: "Database / Schema",
    description: "MariaDB community and enterprise cluster support",
  },
  oracle: {
    engine: "oracle",
    label: "Oracle DB",
    defaultPort: 1521,
    defaultDatabase: "ORCL",
    defaultUser: "system",
    icon: OracleIcon,
    supportsSsl: false,
    dbLabel: "Service Name / SID",
    description: "Oracle PL/SQL, tablespaces, and corporate data warehouse",
  },
  mssql: {
    engine: "mssql",
    label: "SQL Server (MSSQL)",
    defaultPort: 1433,
    defaultDatabase: "master",
    defaultUser: "sa",
    icon: MssqlIcon,
    supportsSsl: false,
    dbLabel: "Database Name",
    description: "Microsoft SQL Server, T-SQL, tables, and views",
  },
  couchbase: {
    engine: "couchbase",
    label: "Couchbase",
    defaultPort: 8093,
    defaultDatabase: "default",
    defaultUser: "Administrator",
    icon: CouchbaseIcon,
    supportsSsl: false,
    dbLabel: "Bucket / Scope",
    description: "N1QL, JSON document buckets, analytics queries",
  },
};

type SslMode = "disable" | "prefer" | "require";

export function CommonConnectionDialog({
  isOpen,
  onOpenChange,
  onSaved,
  connection,
  initialEngine = "postgres",
}: CommonConnectionDialogProps) {
  const isEditing = Boolean(connection);

  const [activeTab, setActiveTab] = React.useState<string>("general");
  const [engine, setEngine] = React.useState<ConnectionEngine>(connection?.engine || initialEngine);

  // Form Fields
  const [name, setName] = React.useState("");
  const [host, setHost] = React.useState("localhost");
  const [port, setPort] = React.useState("5432");
  const [database, setDatabase] = React.useState("postgres");
  const [username, setUsername] = React.useState("postgres");
  const [password, setPassword] = React.useState("");
  const [showPassword, setShowPassword] = React.useState(false);
  const [sslMode, setSslMode] = React.useState<SslMode>("prefer");
  const [readonly, setReadonly] = React.useState(false);
  const [timeoutSeconds, setTimeoutSeconds] = React.useState("30");

  // Routing State
  const [routeMode, setRouteMode] = React.useState<"direct" | "tunnel">("direct");
  const [targetId, setTargetId] = React.useState<string>("");
  const [targets, setTargets] = React.useState<RouteTargetOption[]>([]);
  const [loadingTargets, setLoadingTargets] = React.useState(false);

  // Diagnostics & Testing
  const [testing, setTesting] = React.useState(false);
  const [testResult, setTestResult] = React.useState<{
    ok: boolean;
    latencyMs?: number | null;
    message?: string | null;
    timestamp?: string;
  } | null>(null);

  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // Load available route targets on mount or open
  const fetchRouteTargets = React.useCallback(async () => {
    setLoadingTargets(true);
    try {
      const res = await get<{ targets: RouteTargetOption[] }>(
        "/api/workbook/connections/route-targets",
      );
      if (Array.isArray(res?.targets)) {
        setTargets(res.targets);
      }
    } catch {
      // Non-fatal if target fetch fails
    } finally {
      setLoadingTargets(false);
    }
  }, []);

  React.useEffect(() => {
    if (isOpen) {
      void fetchRouteTargets();
    }
  }, [isOpen, fetchRouteTargets]);

  // Sync state when dialog opens or connection changes
  React.useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setTestResult(null);
    setActiveTab("general");

    if (connection) {
      const eng = connection.engine;
      setEngine(eng);
      setName(connection.name || "");

      if (eng === "postgres" && connection.postgres) {
        const p = connection.postgres;
        setHost(p.host || "localhost");
        setPort(String(p.port || 5432));
        setDatabase(p.database || "postgres");
        setUsername(p.username || "postgres");
        setSslMode(p.sslMode || "prefer");
        setReadonly(Boolean(p.readonly));
        setTimeoutSeconds(String(p.timeoutSeconds || 30));
        if (p.targetId) {
          setRouteMode("tunnel");
          setTargetId(p.targetId);
        } else {
          setRouteMode("direct");
          setTargetId("");
        }
      } else if (eng === "oracle" && connection.oracle) {
        const o = connection.oracle;
        setHost(o.host || "localhost");
        setPort(String(o.port || 1521));
        setDatabase(o.serviceName || "ORCL");
        setUsername(o.username || "system");
        setReadonly(Boolean(o.readonly));
        setTimeoutSeconds(String(o.timeoutSeconds || 30));
        if (o.targetId) {
          setRouteMode("tunnel");
          setTargetId(o.targetId);
        } else {
          setRouteMode("direct");
          setTargetId("");
        }
      } else if (eng === "mysql" && connection.mysql) {
        const m = connection.mysql;
        setHost(m.host || "localhost");
        setPort(String(m.port || 3306));
        setDatabase(m.database || "mysql");
        setUsername(m.username || "root");
        setSslMode(m.sslMode || "prefer");
        setReadonly(Boolean(m.readonly));
        setTimeoutSeconds(String(m.timeoutSeconds || 30));
        if (m.targetId) {
          setRouteMode("tunnel");
          setTargetId(m.targetId);
        } else {
          setRouteMode("direct");
          setTargetId("");
        }
      } else if (eng === "mariadb" && connection.mariadb) {
        const mb = connection.mariadb;
        setHost(mb.host || "localhost");
        setPort(String(mb.port || 3306));
        setDatabase(mb.database || "mariadb");
        setUsername(mb.username || "root");
        setSslMode(mb.sslMode || "prefer");
        setReadonly(Boolean(mb.readonly));
        setTimeoutSeconds(String(mb.timeoutSeconds || 30));
        if (mb.targetId) {
          setRouteMode("tunnel");
          setTargetId(mb.targetId);
        } else {
          setRouteMode("direct");
          setTargetId("");
        }
      } else if (eng === "mssql" && connection.mssql) {
        const ms = connection.mssql;
        setHost(ms.host || "localhost");
        setPort(String(ms.port || 1433));
        setDatabase(ms.database || "master");
        setUsername(ms.username || "sa");
        setReadonly(Boolean(ms.readonly));
        setTimeoutSeconds(String(ms.timeoutSeconds || 30));
        if (ms.targetId) {
          setRouteMode("tunnel");
          setTargetId(ms.targetId);
        } else {
          setRouteMode("direct");
          setTargetId("");
        }
      } else if (eng === "couchbase" && connection.couchbase) {
        const cb = connection.couchbase;
        const qRoute = cb.query?.routes?.[0];
        setHost(qRoute?.url ? new URL(qRoute.url).hostname : "localhost");
        setPort(qRoute?.url ? new URL(qRoute.url).port || "8093" : "8093");
        setDatabase(cb.bucket || "default");
        setUsername(cb.username || "Administrator");
        setReadonly(Boolean(cb.readonly));
        setTimeoutSeconds(String(cb.timeoutSeconds || 30));
        if (qRoute?.targetId) {
          setRouteMode("tunnel");
          setTargetId(qRoute.targetId);
        } else {
          setRouteMode("direct");
          setTargetId("");
        }
      }
      setPassword("");
    } else {
      const eng = initialEngine || "postgres";
      const meta = ENGINES[eng];
      setEngine(eng);
      setName("");
      setHost("localhost");
      setPort(String(meta.defaultPort));
      setDatabase(meta.defaultDatabase);
      setUsername(meta.defaultUser);
      setPassword("");
      setSslMode("prefer");
      setReadonly(false);
      setTimeoutSeconds("30");
      setRouteMode("direct");
      setTargetId("");
    }
  }, [isOpen, connection, initialEngine]);

  const handleEngineChange = (newEngine: ConnectionEngine) => {
    if (isEditing) return;
    setEngine(newEngine);
    const meta = ENGINES[newEngine];
    setPort(String(meta.defaultPort));
    setDatabase(meta.defaultDatabase);
    setUsername(meta.defaultUser);
  };

  const selectedTarget = React.useMemo(() => {
    if (!targetId) return null;
    return targets.find((t) => t.id === targetId) || null;
  }, [targetId, targets]);

  // When a user selects a tunnel route target, pre-fill host & port if they were defaults
  const handleTargetChange = (newTargetId: string) => {
    setTargetId(newTargetId);
    const tgt = targets.find((t) => t.id === newTargetId);
    if (tgt) {
      if (tgt.targetHost && (!host || host === "localhost" || host === "127.0.0.1")) {
        setHost(tgt.targetHost);
      }
      if (tgt.targetPort && (!port || port === String(ENGINES[engine].defaultPort))) {
        setPort(String(tgt.targetPort));
      }
    }
  };

  function buildConfigPayload(): Record<string, unknown> {
    const isTunnel = routeMode === "tunnel" && Boolean(targetId);
    const resolvedHost = isTunnel
      ? host.trim() && host.trim() !== "localhost" && host.trim() !== "127.0.0.1"
        ? host.trim()
        : selectedTarget?.targetHost || host.trim() || "localhost"
      : host.trim() || "localhost";
    const portNum =
      Number.parseInt(port, 10) || selectedTarget?.targetPort || ENGINES[engine].defaultPort;
    const timeout = Math.max(1, Number.parseInt(timeoutSeconds, 10) || 30);
    const tId = isTunnel ? targetId : null;

    if (engine === "postgres") {
      const cfg: PostgresConfig = {
        host: resolvedHost,
        port: portNum,
        database: database.trim() || "postgres",
        username: username.trim(),
        sslMode,
        readonly,
        timeoutSeconds: timeout,
        targetId: tId,
      };
      return { engine: "postgres", postgres: cfg };
    }

    if (engine === "oracle") {
      const cfg: OracleConfig = {
        host: resolvedHost,
        port: portNum,
        serviceName: database.trim() || "ORCL",
        username: username.trim(),
        readonly,
        timeoutSeconds: timeout,
        targetId: tId,
      };
      return { engine: "oracle", oracle: cfg };
    }

    if (engine === "mysql") {
      const cfg: MysqlConfig = {
        host: resolvedHost,
        port: portNum,
        database: database.trim() || "mysql",
        username: username.trim(),
        sslMode,
        readonly,
        timeoutSeconds: timeout,
        targetId: tId,
      };
      return { engine: "mysql", mysql: cfg };
    }

    if (engine === "mariadb") {
      const cfg: MariadbConfig = {
        host: resolvedHost,
        port: portNum,
        database: database.trim() || "mariadb",
        username: username.trim(),
        sslMode,
        readonly,
        timeoutSeconds: timeout,
        targetId: tId,
      };
      return { engine: "mariadb", mariadb: cfg };
    }

    if (engine === "mssql") {
      const cfg: MssqlConfig = {
        host: resolvedHost,
        port: portNum,
        database: database.trim() || "master",
        username: username.trim(),
        readonly,
        timeoutSeconds: timeout,
        targetId: tId,
      };
      return { engine: "mssql", mssql: cfg };
    }

    // couchbase
    const cfg: CouchbaseConfig = {
      username: username.trim(),
      bucket: database.trim() || null,
      scope: null,
      readonly,
      timeoutSeconds: timeout,
      routing: {
        strategy: "ordered",
        scanConsistency: "not_bounded",
        maxParallelism: null,
      },
      query: {
        tlsVerify: false,
        routes: [
          {
            kind: isTunnel ? "tunnel" : "direct",
            targetId: tId,
            url: isTunnel ? null : `http://${resolvedHost}:${portNum}`,
            label: "Primary Query Route",
          },
        ],
      },
      analytics: null,
    };
    return { engine: "couchbase", couchbase: cfg };
  }

  async function handleTest() {
    if (!username.trim()) {
      setError("Please specify a database username.");
      setActiveTab("general");
      return;
    }
    const resolvedHost = host.trim() || selectedTarget?.targetHost;
    if (!resolvedHost) {
      setError("Please specify a database host or IP address.");
      setActiveTab("general");
      return;
    }
    if (routeMode === "tunnel" && !targetId) {
      setError("Please select an SSH Tunnel route target.");
      setActiveTab("routing");
      return;
    }

    setError(null);
    setTesting(true);
    setTestResult(null);

    try {
      const basePayload = buildConfigPayload();
      const payload: Record<string, unknown> = {
        ...basePayload,
        connectionId: connection?.id,
      };
      if (password) {
        payload.password = password;
      }

      const res = await post<ConnectionTestResult>("/api/workbook/connections/test", payload);
      setTestResult({
        ok: res.ok,
        latencyMs: res.latencyMs ?? res.services?.[0]?.routes?.[0]?.latencyMs ?? null,
        message: res.message ?? res.services?.[0]?.routes?.[0]?.message ?? null,
        timestamp: new Date().toLocaleTimeString(),
      });
    } catch (err) {
      let msg = "Connection test failed.";
      if (err instanceof ApiError) {
        const fieldDetails =
          err.fields && Object.keys(err.fields).length > 0
            ? Object.entries(err.fields)
                .map(([k, v]) => `${k}: ${v}`)
                .join(", ")
            : "";
        msg = fieldDetails ? `${err.message} (${fieldDetails})` : err.message;
      } else if (err instanceof Error) {
        msg = err.message;
      }
      setTestResult({
        ok: false,
        message: msg,
        timestamp: new Date().toLocaleTimeString(),
      });
    } finally {
      setTesting(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Please give this connection a descriptive name.");
      setActiveTab("general");
      return;
    }
    if (!username.trim()) {
      setError("Please specify a database username.");
      setActiveTab("general");
      return;
    }
    const resolvedHost = host.trim() || selectedTarget?.targetHost;
    if (!resolvedHost) {
      setError("Please specify a database host or IP address.");
      setActiveTab("general");
      return;
    }
    if (routeMode === "tunnel" && !targetId) {
      setError("Please select an SSH Tunnel route target.");
      setActiveTab("routing");
      return;
    }
    if (!isEditing && !password) {
      setError("Password is required for new database connections.");
      setActiveTab("general");
      return;
    }

    setError(null);
    setSubmitting(true);

    try {
      const basePayload = buildConfigPayload();
      const payload: Record<string, unknown> = {
        name: trimmedName,
        ...basePayload,
      };
      if (password) {
        payload.password = password;
      }

      let saved: WorkbookConnection;
      if (isEditing && connection) {
        const res = await put<{ connection: WorkbookConnection }>(
          connectionsApi.item(connection.id),
          payload,
        );
        saved = res.connection;
      } else {
        const res = await post<{ connection: WorkbookConnection }>(connectionsApi.base, payload);
        saved = res.connection;
      }

      onSaved(saved);
      onOpenChange(false);
    } catch (err) {
      if (err instanceof ApiError) {
        const fieldDetails =
          err.fields && Object.keys(err.fields).length > 0
            ? Object.entries(err.fields)
                .map(([k, v]) => `${k}: ${v}`)
                .join(", ")
            : "";
        setError(fieldDetails ? `${err.message} (${fieldDetails})` : err.message);
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError("Failed to save connection.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  const currentMeta = ENGINES[engine];
  const IconComp = currentMeta.icon;

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent widthClass="max-w-720">
        <DialogHeader>
          <div className="flex items-center gap-10">
            <div className="flex size-36 shrink-0 items-center justify-center rounded-control border border-line bg-subtle/50 p-6 shadow-sm">
              <IconComp className="size-24" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-8">
                <DialogTitle>
                  {isEditing ? `Edit Connection: ${connection?.name}` : "New Database Connection"}
                </DialogTitle>
                <Badge variant={routeMode === "tunnel" ? "purple" : "secondary"}>
                  {routeMode === "tunnel" ? "SSH Routed" : "Direct Egress"}
                </Badge>
              </div>
              <DialogDescription>
                Configure credentials, dialect parameters, and encrypted SSH bastion routing.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {/* Engine Switcher (when creating new) */}
        {!isEditing && (
          <div className="mt-14 mb-8">
            <div className="text-eyebrow font-medium text-secondary mb-6">
              Select Database Engine
            </div>
            <div className="grid grid-cols-5 gap-6">
              {(Object.keys(ENGINES) as ConnectionEngine[]).map((engKey) => {
                const item = ENGINES[engKey];
                const ItemIcon = item.icon;
                const isSelected = engine === engKey;
                return (
                  <button
                    key={engKey}
                    type="button"
                    onClick={() => handleEngineChange(engKey)}
                    className={cn(
                      "flex flex-col items-center justify-center gap-6 rounded-control border p-8 text-center transition-[color,background-color,border-color,opacity,transform] cursor-pointer",
                      isSelected
                        ? "border-line-focus bg-primary/5 shadow-sm ring-1 ring-line-focus text-primary"
                        : "border-line bg-canvas hover:border-line-strong hover:bg-subtle/40 text-secondary hover:text-primary",
                    )}
                  >
                    <ItemIcon className="size-20 shrink-0" />
                    <span className="text-caption font-semibold leading-tight line-clamp-1">
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Global Error Banner */}
        {error && (
          <div className="mt-10 flex items-start gap-8 rounded-control border border-[#B42318]/30 bg-[#B42318]/10 p-10 text-body-small text-[#B42318]">
            <ShieldAlert className="size-16 shrink-0 mt-1" />
            <div className="flex-1 font-medium">{error}</div>
          </div>
        )}

        {/* Live Test Status Banner (Visible across all tabs) */}
        {testResult && (
          <div
            className={cn(
              "mt-10 flex items-center justify-between gap-10 rounded-control border p-10 text-body-small animate-in fade-in-50",
              testResult.ok
                ? "border-[#10b981]/30 bg-[#10b981]/10 text-[#047857] dark:text-[#34d399]"
                : "border-[#B42318]/30 bg-[#B42318]/10 text-[#B42318] dark:text-[#f87171]",
            )}
          >
            <div className="flex items-center gap-8 min-w-0">
              {testResult.ok ? (
                <CheckCircle2 className="size-16 shrink-0 text-[#10b981]" />
              ) : (
                <XCircle className="size-16 shrink-0 text-[#B42318]" />
              )}
              <span className="font-medium truncate">
                {testResult.message ||
                  (testResult.ok ? "Connection test succeeded." : "Connection test failed.")}
              </span>
            </div>
            <div className="flex items-center gap-8 shrink-0">
              {testResult.latencyMs != null && (
                <Badge variant="good" className="font-mono">
                  {testResult.latencyMs} ms
                </Badge>
              )}
              <button
                type="button"
                onClick={() => setTestResult(null)}
                className="text-caption opacity-60 hover:opacity-100 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-12 flex flex-col min-h-0 flex-1">
          <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
            <TabsList className="mb-14 grid w-full grid-cols-3">
              <TabsTrigger value="general" className="flex items-center gap-6 text-label">
                <Database className="size-14" />
                <span>General</span>
              </TabsTrigger>
              <TabsTrigger value="routing" className="flex items-center gap-6 text-label">
                <Network className="size-14" />
                <span>Routing</span>
                {routeMode === "tunnel" && <span className="size-6 rounded-full bg-purple-500" />}
              </TabsTrigger>
              <TabsTrigger value="diagnostics" className="flex items-center gap-6 text-label">
                <Zap className="size-14" />
                <span>Diagnostics</span>
                {testResult?.ok && <span className="size-6 rounded-full bg-[#10b981]" />}
              </TabsTrigger>
            </TabsList>

            {/* TAB 1: GENERAL */}
            <TabsContent value="general" className="space-y-12">
              <div className="flex flex-col gap-6">
                <label className="text-label text-primary font-medium" htmlFor="conn-name">
                  Connection Name <span className="text-[#B42318]">*</span>
                </label>
                <input
                  id="conn-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. prod-primary-cluster or analytics-replica"
                  className="w-full rounded-md border border-line bg-field px-10 py-6 text-body text-primary outline-none placeholder:text-placeholder focus:border-line-focus focus:ring-1 focus:ring-line-focus"
                  autoFocus
                />
                <span className="text-caption text-secondary">
                  Display name shown in workbook explorer, query editor, and tab headers.
                </span>
              </div>

              {/* Host & Port (Always Editable) */}
              <div className="grid grid-cols-3 gap-10">
                <div className="col-span-2 flex flex-col gap-6">
                  <div className="flex items-center justify-between">
                    <label className="text-label text-primary font-medium" htmlFor="conn-host">
                      Host / Server Address <span className="text-[#B42318]">*</span>
                    </label>
                    {routeMode === "tunnel" && selectedTarget?.targetHost && (
                      <button
                        type="button"
                        onClick={() => {
                          setHost(selectedTarget.targetHost || "localhost");
                          if (selectedTarget.targetPort) setPort(String(selectedTarget.targetPort));
                        }}
                        className="text-eyebrow text-purple-400 hover:underline cursor-pointer"
                      >
                        Use target ({selectedTarget.targetHost}:{selectedTarget.targetPort})
                      </button>
                    )}
                  </div>
                  <input
                    id="conn-host"
                    type="text"
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    placeholder={
                      routeMode === "tunnel" && selectedTarget?.targetHost
                        ? selectedTarget.targetHost
                        : "localhost or db.company.internal"
                    }
                    className="w-full rounded-md border border-line bg-field px-10 py-6 text-body text-primary outline-none placeholder:text-placeholder focus:border-line-focus focus:ring-1 focus:ring-line-focus"
                  />
                  {routeMode === "tunnel" ? (
                    <span className="text-caption text-purple-400 font-medium flex items-center gap-4">
                      <Lock className="size-12" /> Destination host reached through SSH Bastion
                      tunnel
                    </span>
                  ) : (
                    <span className="text-caption text-secondary">
                      IP address or FQDN of the database host.
                    </span>
                  )}
                </div>

                <div className="flex flex-col gap-6">
                  <label className="text-label text-primary font-medium" htmlFor="conn-port">
                    Port
                  </label>
                  <input
                    id="conn-port"
                    type="number"
                    value={port}
                    onChange={(e) => setPort(e.target.value)}
                    placeholder={String(currentMeta.defaultPort)}
                    className="w-full rounded-md border border-line bg-field px-10 py-6 text-body text-primary outline-none placeholder:text-placeholder focus:border-line-focus focus:ring-1 focus:ring-line-focus"
                  />
                  <span className="text-caption text-secondary">
                    Default: {currentMeta.defaultPort}
                  </span>
                </div>
              </div>

              {/* Database & Username */}
              <div className="grid grid-cols-2 gap-10">
                <div className="flex flex-col gap-6">
                  <label className="text-label text-primary font-medium" htmlFor="conn-db">
                    {currentMeta.dbLabel}
                  </label>
                  <input
                    id="conn-db"
                    type="text"
                    value={database}
                    onChange={(e) => setDatabase(e.target.value)}
                    placeholder={currentMeta.defaultDatabase}
                    className="w-full rounded-md border border-line bg-field px-10 py-6 text-body text-primary outline-none placeholder:text-placeholder focus:border-line-focus focus:ring-1 focus:ring-line-focus"
                  />
                </div>

                <div className="flex flex-col gap-6">
                  <label className="text-label text-primary font-medium" htmlFor="conn-user">
                    Username <span className="text-[#B42318]">*</span>
                  </label>
                  <input
                    id="conn-user"
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={currentMeta.defaultUser}
                    className="w-full rounded-md border border-line bg-field px-10 py-6 text-body text-primary outline-none placeholder:text-placeholder focus:border-line-focus focus:ring-1 focus:ring-line-focus"
                  />
                </div>
              </div>

              {/* Password */}
              <div className="flex flex-col gap-6">
                <label className="text-label text-primary font-medium" htmlFor="conn-pwd">
                  Password {!isEditing && <span className="text-[#B42318]">*</span>}
                </label>
                <div className="relative">
                  <input
                    id="conn-pwd"
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={
                      isEditing ? "Leave blank to keep existing password" : "Enter password"
                    }
                    className="w-full rounded-md border border-line bg-field pl-10 pr-36 py-6 text-body text-primary outline-none placeholder:text-placeholder focus:border-line-focus focus:ring-1 focus:ring-line-focus"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-8 top-1/2 -translate-y-1/2 rounded p-4 text-secondary hover:text-primary cursor-pointer"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? <EyeOff className="size-16" /> : <Eye className="size-16" />}
                  </button>
                </div>
                {isEditing && (
                  <span className="text-caption text-secondary">
                    Stored securely encrypted in database vault. Only provide to update.
                  </span>
                )}
              </div>

              {/* SSL Mode (for Postgres, MySQL, MariaDB) & Options */}
              <div className="grid grid-cols-2 gap-10 pt-4">
                {currentMeta.supportsSsl && (
                  <div className="flex flex-col gap-6">
                    <label className="text-label text-primary font-medium">SSL / TLS Mode</label>
                    <Select value={sslMode} onValueChange={(v) => setSslMode(v as SslMode)}>
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Select SSL Mode" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectItem value="prefer">
                            Prefer (Negotiate SSL if supported)
                          </SelectItem>
                          <SelectItem value="require">
                            Require (Mandatory TLS Encryption)
                          </SelectItem>
                          <SelectItem value="disable">Disable (Unencrypted TCP stream)</SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </div>
                )}

                <div className="flex flex-col gap-6">
                  <label className="text-label text-primary font-medium" htmlFor="conn-timeout">
                    Query Timeout (seconds)
                  </label>
                  <input
                    id="conn-timeout"
                    type="number"
                    min="1"
                    max="600"
                    value={timeoutSeconds}
                    onChange={(e) => setTimeoutSeconds(e.target.value)}
                    className="w-full rounded-md border border-line bg-field px-10 py-6 text-body text-primary outline-none placeholder:text-placeholder focus:border-line-focus focus:ring-1 focus:ring-line-focus"
                  />
                </div>
              </div>

              {/* Readonly Checkbox */}
              <div className="pt-4">
                <label className="flex items-center gap-8 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={readonly}
                    onChange={(e) => setReadonly(e.target.checked)}
                    className="size-16 rounded border-line text-primary focus:ring-line-focus"
                  />
                  <div className="flex flex-col">
                    <span className="text-label text-primary font-medium">
                      Read-only connection
                    </span>
                    <span className="text-caption text-secondary">
                      Prevent accidental DDL/DML mutations like DROP, ALTER, UPDATE, or DELETE
                      queries.
                    </span>
                  </div>
                </label>
              </div>
            </TabsContent>

            {/* TAB 2: ROUTING (SSH Tunnel / Direct Egress) */}
            <TabsContent value="routing" className="space-y-14">
              <div>
                <div className="text-label font-semibold text-primary mb-2">
                  Egress Routing Mode
                </div>
                <div className="text-caption text-secondary mb-10">
                  Select how network packets from the Tester API server reach this database host.
                </div>

                <div className="grid grid-cols-2 gap-10">
                  {/* Direct Egress Card */}
                  <button
                    type="button"
                    onClick={() => setRouteMode("direct")}
                    className={cn(
                      "flex flex-col items-start rounded-control border p-12 text-left transition-[color,background-color,border-color,opacity,transform] cursor-pointer",
                      routeMode === "direct"
                        ? "border-line-focus bg-primary/5 ring-1 ring-line-focus shadow-sm"
                        : "border-line bg-canvas hover:border-line-strong hover:bg-subtle/40",
                    )}
                  >
                    <div className="flex items-center justify-between w-full mb-8">
                      <div className="flex items-center gap-8">
                        <Globe className="size-18 text-primary" />
                        <span className="text-label font-semibold text-primary">Direct Egress</span>
                      </div>
                      <Badge variant={routeMode === "direct" ? "good" : "secondary"}>
                        {routeMode === "direct" ? "Active" : "Direct"}
                      </Badge>
                    </div>
                    <p className="text-caption text-secondary">
                      Connect directly over local loopback, LAN, or public internet using standard
                      DNS/IP routing.
                    </p>
                  </button>

                  {/* SSH Bastion Tunnel Route Card */}
                  <button
                    type="button"
                    onClick={() => setRouteMode("tunnel")}
                    className={cn(
                      "flex flex-col items-start rounded-control border p-12 text-left transition-[color,background-color,border-color,opacity,transform] cursor-pointer",
                      routeMode === "tunnel"
                        ? "border-line-focus bg-primary/5 ring-1 ring-line-focus shadow-sm"
                        : "border-line bg-canvas hover:border-line-strong hover:bg-subtle/40",
                    )}
                  >
                    <div className="flex items-center justify-between w-full mb-8">
                      <div className="flex items-center gap-8">
                        <ShieldCheck className="size-18 text-purple-400" />
                        <span className="text-label font-semibold text-primary">
                          SSH Bastion Tunnel
                        </span>
                      </div>
                      <Badge variant={routeMode === "tunnel" ? "purple" : "secondary"}>
                        {routeMode === "tunnel" ? "Active" : "Protected"}
                      </Badge>
                    </div>
                    <p className="text-caption text-secondary">
                      Multiplex TCP packets through an authenticated SSH bastion lease directly to
                      isolated private VPC targets.
                    </p>
                  </button>
                </div>
              </div>

              {/* SSH Bastion Tunnel Configuration */}
              {routeMode === "tunnel" && (
                <div className="rounded-control border border-line bg-field/30 p-14 space-y-12">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-label font-semibold text-primary flex items-center gap-6">
                        <Lock className="size-14 text-purple-400" />
                        SSH Tunnel Route Target
                      </div>
                      <div className="text-caption text-secondary mt-1">
                        Choose the configured bastion endpoint that routes to this database.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void fetchRouteTargets()}
                      disabled={loadingTargets}
                      className="inline-flex items-center gap-4 rounded-control border border-line px-8 py-4 text-caption text-secondary hover:text-primary hover:bg-subtle transition-colors cursor-pointer"
                      title="Refresh targets list"
                    >
                      <RefreshCw className={cn("size-12", loadingTargets && "animate-spin")} />
                      Refresh
                    </button>
                  </div>

                  {targets.length === 0 ? (
                    <div className="rounded-control border border-line/80 bg-subtle/40 p-12 text-center">
                      <Info className="size-20 mx-auto text-secondary mb-6" />
                      <div className="text-label font-semibold text-primary">
                        No Tunnel Targets Found
                      </div>
                      <div className="text-caption text-secondary max-w-400 mx-auto mt-2">
                        Configure an SSH Bastion Tunnel with database egress targets in the Tunnels
                        manager before enabling SSH routing.
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-10">
                      <div className="flex flex-col gap-6">
                        <label className="text-caption font-medium text-secondary">
                          Available Bastion Route Targets
                        </label>
                        <Select value={targetId} onValueChange={handleTargetChange}>
                          <SelectTrigger className="w-full">
                            <SelectValue placeholder="-- Select SSH Tunnel Route Target --" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              <SelectLabel>Configured Targets</SelectLabel>
                              {targets.map((tgt) => (
                                <SelectItem key={tgt.id} value={tgt.id}>
                                  <div className="flex items-center gap-8 py-2">
                                    <span className="font-semibold">{tgt.name}</span>
                                    <span className="font-mono text-secondary">
                                      ({tgt.targetHost}:{tgt.targetPort})
                                    </span>
                                    <Badge variant="outline" className="ml-auto text-[11px]">
                                      {tgt.tunnelName || "Bastion"}
                                    </Badge>
                                    <Badge
                                      variant={tgt.environment === "prod" ? "bad" : "good"}
                                      className="text-[11px]"
                                    >
                                      {tgt.environment.toUpperCase()}
                                    </Badge>
                                  </div>
                                </SelectItem>
                              ))}
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </div>

                      {/* Selected Target Specs */}
                      {selectedTarget && (
                        <div className="mt-10 rounded-control border border-line bg-canvas p-12 space-y-8">
                          <div className="flex items-center justify-between border-b border-line pb-8">
                            <div className="font-semibold text-label text-primary flex items-center gap-6">
                              <Server className="size-16 text-primary" />
                              {selectedTarget.name}
                            </div>
                            <div className="flex items-center gap-6">
                              <Badge variant="purple">
                                {selectedTarget.protocol.toUpperCase()}
                              </Badge>
                              <Badge variant="outline">{selectedTarget.environment}</Badge>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-8 text-caption">
                            <div>
                              <span className="text-secondary block">Destination Host & Port:</span>
                              <span className="font-mono text-primary font-medium">
                                {selectedTarget.targetHost}:{selectedTarget.targetPort}
                              </span>
                            </div>
                            <div>
                              <span className="text-secondary block">Bastion Tunnel:</span>
                              <span className="font-mono text-primary font-medium">
                                {selectedTarget.tunnelName || selectedTarget.tunnelId || "Dynamic"}
                              </span>
                            </div>
                          </div>

                          {Boolean(
                            (selectedTarget.protocol === "postgres" ||
                              selectedTarget.protocol === "mysql") &&
                              (!selectedTarget.availableAccess ||
                                selectedTarget.availableAccess.length === 0),
                          ) && (
                            <div className="flex items-start gap-8 rounded-control border border-amber-500/30 bg-amber-500/10 p-10 text-caption text-amber-200">
                              <ShieldAlert className="size-16 shrink-0 text-amber-400 mt-2" />
                              <div>
                                <span className="font-semibold block text-amber-300">
                                  Database Accounts Required
                                </span>
                                This {selectedTarget.protocol.toUpperCase()} target does not have
                                any database accounts configured yet. Open{" "}
                                <span className="font-semibold text-primary">
                                  Settings &rarr; Tunnels
                                </span>
                                , select your tunnel, and click{" "}
                                <span className="font-semibold text-primary">Accounts</span> on this
                                target to add a Read or Write account (or use a TCP target for
                                unmanaged routing).
                              </div>
                            </div>
                          )}

                          {/* Topology Flowchart */}
                          <div className="mt-8 rounded-control border border-line/60 bg-subtle/30 p-10">
                            <div className="text-caption font-semibold text-secondary mb-6 flex items-center gap-4">
                              <Network className="size-12" /> Connection Topology Flow
                            </div>
                            <div className="flex items-center justify-between text-[11px] font-mono text-secondary">
                              <div className="flex flex-col items-center gap-2 rounded bg-field border border-line px-8 py-4">
                                <span className="font-bold text-primary">Web Client</span>
                                <span className="text-[11px] text-secondary">Workbench</span>
                              </div>
                              <ArrowRight className="size-14 text-secondary/60 shrink-0" />
                              <div className="flex flex-col items-center gap-2 rounded bg-field border border-line px-8 py-4">
                                <span className="font-bold text-primary">Tester Server</span>
                                <span className="text-[11px] text-purple-400">
                                  Ephemeral Loopback
                                </span>
                              </div>
                              <ArrowRight className="size-14 text-purple-400 shrink-0" />
                              <div className="flex flex-col items-center gap-2 rounded bg-field border border-purple-500/40 px-8 py-4 bg-purple-500/5">
                                <span className="font-bold text-purple-300">SSH Bastion</span>
                                <span className="text-[11px] text-purple-400">
                                  Lease Forwarding
                                </span>
                              </div>
                              <ArrowRight className="size-14 text-purple-400 shrink-0" />
                              <div className="flex flex-col items-center gap-2 rounded bg-field border border-line px-8 py-4">
                                <span className="font-bold text-primary">VPC Database</span>
                                <span className="text-[11px] text-secondary font-mono">
                                  {host.trim() || selectedTarget.targetHost}
                                </span>
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </TabsContent>

            {/* TAB 3: DIAGNOSTICS & TEST */}
            <TabsContent value="diagnostics" className="space-y-12">
              <div className="rounded-control border border-line bg-field/30 p-14 space-y-12">
                <div className="flex items-start justify-between">
                  <div>
                    <div className="text-label font-semibold text-primary flex items-center gap-6">
                      <Zap className="size-16 text-primary" />
                      Live Network & Authentication Test
                    </div>
                    <div className="text-caption text-secondary mt-1">
                      Execute real-time TCP ping, TLS negotiation, and authentication handshake
                      against the database engine.
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleTest()}
                    disabled={testing}
                    className="inline-flex items-center gap-6 rounded-control bg-primary text-on-action px-12 py-6 text-label font-semibold hover:opacity-90 active:scale-98 transition-[color,background-color,border-color,opacity,transform] disabled:opacity-50 cursor-pointer"
                  >
                    {testing ? (
                      <>
                        <Loader2 className="size-14 animate-spin" />
                        Testing Connection...
                      </>
                    ) : (
                      <>
                        <Zap className="size-14" />
                        Run Connection Test
                      </>
                    )}
                  </button>
                </div>

                {/* Configuration Summary Table */}
                <div className="grid grid-cols-3 gap-8 rounded-control border border-line bg-canvas p-10 text-caption">
                  <div>
                    <span className="text-secondary block">Target Engine</span>
                    <span className="font-semibold text-primary">{currentMeta.label}</span>
                  </div>
                  <div>
                    <span className="text-secondary block">Routing Mode</span>
                    <Badge variant={routeMode === "tunnel" ? "purple" : "outline"} className="mt-2">
                      {routeMode === "tunnel" ? "SSH Bastion Tunnel" : "Direct Egress"}
                    </Badge>
                  </div>
                  <div>
                    <span className="text-secondary block">Destination</span>
                    <span className="font-mono text-primary truncate block font-medium">
                      {host.trim() || selectedTarget?.targetHost || "localhost"}:
                      {port.trim() || String(selectedTarget?.targetPort || currentMeta.defaultPort)}
                    </span>
                  </div>
                </div>

                {/* Test Results Display */}
                {testResult && (
                  <div
                    className={cn(
                      "rounded-control border p-12 space-y-8 animate-in fade-in-50",
                      testResult.ok
                        ? "border-[#10b981]/30 bg-[#10b981]/10 text-[#047857] dark:text-[#34d399]"
                        : "border-[#B42318]/30 bg-[#B42318]/10 text-[#B42318] dark:text-[#f87171]",
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-8 font-semibold text-label">
                        {testResult.ok ? (
                          <CheckCircle2 className="size-18 text-[#10b981]" />
                        ) : (
                          <XCircle className="size-18 text-[#B42318]" />
                        )}
                        <span>{testResult.ok ? "Connection Successful" : "Connection Failed"}</span>
                      </div>
                      <div className="flex items-center gap-8">
                        {testResult.latencyMs !== undefined && testResult.latencyMs !== null && (
                          <Badge variant="good" className="font-mono">
                            {testResult.latencyMs.toFixed(1)} ms
                          </Badge>
                        )}
                        {testResult.timestamp && (
                          <span className="text-caption opacity-80">{testResult.timestamp}</span>
                        )}
                      </div>
                    </div>

                    {testResult.message && (
                      <div className="font-mono text-caption whitespace-pre-wrap rounded bg-canvas/60 p-8 border border-line/40">
                        {testResult.message}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </TabsContent>
          </Tabs>

          <DialogFooter className="mt-16 flex flex-row items-center justify-between gap-10">
            {/* Direct 1-Click Test Connection Button Accessible on ALL tabs */}
            <button
              type="button"
              onClick={() => void handleTest()}
              disabled={testing || submitting}
              className="inline-flex items-center gap-6 rounded-control border border-line bg-subtle/40 px-14 py-6 text-label font-semibold text-primary hover:bg-subtle hover:border-line-strong active:scale-98 transition-[color,background-color,border-color,opacity,transform] disabled:opacity-50 cursor-pointer"
            >
              {testing ? (
                <>
                  <Loader2 className="size-14 animate-spin text-primary" />
                  <span>Testing Connection...</span>
                </>
              ) : (
                <>
                  <Zap className="size-14 text-amber-500 fill-amber-500/20" />
                  <span>Test Connection</span>
                </>
              )}
            </button>

            <div className="flex items-center gap-10">
              <button
                type="button"
                onClick={() => onOpenChange(false)}
                className="rounded-control border border-line px-14 py-6 text-label text-primary hover:bg-subtle transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || testing}
                className="inline-flex items-center gap-6 rounded-control bg-primary text-on-action px-16 py-6 text-label font-semibold hover:opacity-90 active:scale-98 transition-[color,background-color,border-color,opacity,transform] disabled:opacity-50 cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 className="size-14 animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : isEditing ? (
                  "Update Connection"
                ) : (
                  "Create Connection"
                )}
              </button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
