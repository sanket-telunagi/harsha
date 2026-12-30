import {
  BarChart3,
  Check,
  ChevronDown,
  Code2,
  Copy,
  Database,
  Download,
  Eraser,
  FileCode2,
  FileDown,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Play,
  Plus,
  Save,
  Sparkles,
  UploadCloud,
  Zap,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { PrivateWorkbookDatabase, WorkbookConnection, WorkbookScript } from "./api";
import { CouchbaseIcon } from "./couchbase-icon";
import { ephemeralStore, useEphemeralDatabases } from "./ephemeral/ephemeral-store";
import { MariadbIcon } from "./mariadb-icon";
import { MssqlIcon } from "./mssql-icon";
import { MysqlIcon } from "./mysql-icon";
import { OracleIcon } from "./oracle-icon";
import { PostgresIcon } from "./postgres-icon";
import { RowLimitSelector } from "./row-limit-selector";
import type { SqlDialect } from "./sql-autocomplete";

export interface CellToolbarProps {
  databases: PrivateWorkbookDatabase[];
  connections?: WorkbookConnection[];
  selectedDatabaseId: string | null;
  onSelectDatabase: (id: string) => void;
  dialect?: SqlDialect;
  onSelectDialect?: (dialect: SqlDialect) => void;
  onOpenAttachDialog: () => void;
  onOpenCouchbaseDialog?: () => void;
  onOpenPostgresDialog?: () => void;
  onOpenOracleDialog?: () => void;
  onOpenMysqlDialog?: () => void;
  onOpenMariadbDialog?: () => void;
  onOpenMssqlDialog?: () => void;
  onOpenDropzone?: () => void;
  onRunQuery: () => void;
  onRunSelection?: () => void;
  onCancelQuery?: () => void;
  onFormatSql?: () => void;
  onClearSql?: () => void;
  hasSelection?: boolean;
  running: boolean;
  isMaximized: boolean;
  onToggleMaximize: () => void;
  analyticsOpen: boolean;
  onToggleAnalytics: () => void;
  onSaveScript?: () => void;
  scripts?: WorkbookScript[];
  onLoadScript?: (script: WorkbookScript) => void;
  onLoadExampleSeed?: () => void;
  onCopySql?: () => void;
  rowLimit?: number;
  onRowLimitChange?: (limit: number) => void;
}

function StopSquareIcon({ className = "size-10" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <rect x="5" y="5" width="14" height="14" rx="2" />
    </svg>
  );
}

const DIALECT_OPTIONS: { id: SqlDialect; label: string; tag: string; desc: string }[] = [
  {
    id: "duckdb",
    label: "DuckDB",
    tag: "OLAP",
    desc: "Parquet, CSV, JSON, unnest, list & date functions",
  },
  {
    id: "postgres",
    label: "PostgreSQL",
    tag: "Relational",
    desc: "JSONB, window funcs, unnest, CTE, PL/pgSQL syntax",
  },
  {
    id: "couchbase",
    label: "Couchbase",
    tag: "N1QL",
    desc: "SQL++, ARRAY_AGG, OBJECT_PAIRS, META().id",
  },
  {
    id: "oracle",
    label: "Oracle DB",
    tag: "PL/SQL",
    desc: "ALL_TABLES, dual, packages, hierarchical queries, q-quotes",
  },
  {
    id: "mysql",
    label: "MySQL",
    tag: "Relational",
    desc: "Backticks, IFNULL, GROUP_CONCAT, AUTO_INCREMENT, JSON functions",
  },
  {
    id: "mariadb",
    label: "MariaDB",
    tag: "Relational",
    desc: "Temporal tables, REGEXP, window functions, MariaDB extensions",
  },
  {
    id: "mssql",
    label: "SQL Server",
    tag: "T-SQL",
    desc: "Transact-SQL, brackets, temp tables, cross apply",
  },
  {
    id: "sqlite",
    label: "SQLite",
    tag: "Embedded",
    desc: "JSON1, unixepoch, typeof, iif, strftime",
  },
  {
    id: "all",
    label: "All Dialects",
    tag: "Unified",
    desc: "Unified catalog across all supported database engines",
  },
];

export function CellToolbar({
  databases,
  connections = [],
  selectedDatabaseId,
  onSelectDatabase,
  dialect,
  onSelectDialect,
  onOpenAttachDialog,
  onOpenCouchbaseDialog,
  onOpenPostgresDialog,
  onOpenOracleDialog,
  onOpenMysqlDialog,
  onOpenMariadbDialog,
  onOpenMssqlDialog,
  onOpenDropzone,
  onRunQuery,
  onRunSelection,
  onCancelQuery,
  onFormatSql,
  onClearSql,
  hasSelection = false,
  running,
  isMaximized,
  onToggleMaximize,
  analyticsOpen,
  onToggleAnalytics,
  onSaveScript,
  scripts = [],
  onLoadScript,
  onLoadExampleSeed,
  onCopySql,
  rowLimit,
  onRowLimitChange,
}: CellToolbarProps) {
  const [runMenuOpen, setRunMenuOpen] = useState(false);
  const [dbMenuOpen, setDbMenuOpen] = useState(false);
  const [dialectMenuOpen, setDialectMenuOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const runMenuRef = useRef<HTMLDivElement>(null);
  const dbMenuRef = useRef<HTMLDivElement>(null);
  const dialectMenuRef = useRef<HTMLDivElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);

  // Close menus on outside click
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (runMenuRef.current && !runMenuRef.current.contains(target)) {
        setRunMenuOpen(false);
      }
      if (dbMenuRef.current && !dbMenuRef.current.contains(target)) {
        setDbMenuOpen(false);
      }
      if (dialectMenuRef.current && !dialectMenuRef.current.contains(target)) {
        setDialectMenuOpen(false);
      }
      if (moreMenuRef.current && !moreMenuRef.current.contains(target)) {
        setMoreMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  const ephemeralDbs = useEphemeralDatabases();
  const activeEphemeralDb = ephemeralDbs.find((d) => d.id === selectedDatabaseId);
  const activeDatabase = databases.find((d) => d.id === selectedDatabaseId);
  const activeConnection = connections.find((c) => c.id === selectedDatabaseId);
  const activeDbName =
    activeEphemeralDb?.name ?? activeDatabase?.name ?? activeConnection?.name ?? "Select database";

  const activeDialect =
    dialect ??
    (selectedDatabaseId?.startsWith("ephemeral-duckdb")
      ? "duckdb"
      : selectedDatabaseId?.startsWith("ephemeral-sqlite")
        ? "sqlite"
        : activeConnection
          ? "couchbase"
          : "all");
  const currentDialectOption = DIALECT_OPTIONS.find((d) => d.id === activeDialect) ??
    DIALECT_OPTIONS[0] ?? {
      id: "all" as SqlDialect,
      label: "All Dialects",
      tag: "Unified",
      desc: "Unified catalog across DuckDB, SQLite & Couchbase",
    };

  const handleCopy = () => {
    onCopySql?.();
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
    setMoreMenuOpen(false);
  };

  return (
    <div className="flex h-34 shrink-0 items-center justify-between bg-canvas px-8">
      {/* LEFT: Split Run Button or Cancel Button */}
      <div className="relative flex items-center" ref={runMenuRef}>
        {running ? (
          <button
            type="button"
            onClick={onCancelQuery}
            className="flex h-24 items-center gap-5 rounded-md border border-red-500/50 bg-red-500/10 px-8 text-[11px] font-medium text-red-600 shadow-xs hover:bg-red-500/20 active:bg-red-500/30 dark:border-red-400/50 dark:bg-red-500/20 dark:text-red-400"
            title="Cancel running query (Esc)"
          >
            <StopSquareIcon className="size-10 fill-current animate-pulse text-red-500" />
            <span>Cancel</span>
          </button>
        ) : (
          <div
            className={`inline-flex items-center overflow-hidden rounded-md border transition-colors ${
              !selectedDatabaseId
                ? "border-line bg-subtle text-secondary cursor-not-allowed"
                : "border-indigo-500/40 bg-indigo-500/10 text-indigo-600 dark:border-indigo-400/40 dark:bg-indigo-500/15 dark:text-indigo-400 hover:border-indigo-500/60 hover:bg-indigo-500/20"
            }`}
          >
            {/* Main Run Click */}
            <button
              type="button"
              onClick={onRunQuery}
              disabled={!selectedDatabaseId}
              title="Run query (Ctrl+Enter)"
              className="flex h-24 items-center gap-4 px-7 transition-colors hover:bg-indigo-500/20 active:bg-indigo-500/30 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Play className="size-11 fill-current" aria-hidden="true" />
            </button>

            {/* Divider */}
            <div className="h-14 w-px bg-indigo-500/30 dark:bg-indigo-400/30" />

            {/* Dropdown Toggle */}
            <button
              type="button"
              onClick={() => setRunMenuOpen((o) => !o)}
              disabled={!selectedDatabaseId}
              title="More run options"
              aria-expanded={runMenuOpen}
              className="flex h-24 items-center px-4 transition-colors hover:bg-indigo-500/20 active:bg-indigo-500/30 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ChevronDown className="size-10" aria-hidden="true" />
            </button>
          </div>
        )}

        {rowLimit !== undefined && onRowLimitChange && (
          <RowLimitSelector value={rowLimit} onChange={onRowLimitChange} />
        )}

        {/* Run Dropdown Menu */}
        {runMenuOpen && (
          <div className="absolute left-0 top-full z-50 mt-4 min-w-[200px] rounded-control border border-line bg-canvas p-4 shadow-lg">
            <button
              type="button"
              onClick={() => {
                setRunMenuOpen(false);
                onRunQuery();
              }}
              className="flex w-full items-center justify-between rounded-control px-8 py-5 text-left text-[11px] text-primary hover:bg-subtle"
            >
              <span className="flex items-center gap-6">
                <Play className="size-11 fill-current text-indigo-500" />
                Run entire query
              </span>
              <kbd className="font-mono text-[11px] text-secondary">Ctrl+↵</kbd>
            </button>

            {onRunSelection && (
              <button
                type="button"
                onClick={() => {
                  setRunMenuOpen(false);
                  onRunSelection();
                }}
                disabled={!hasSelection}
                className="flex w-full items-center justify-between rounded-control px-8 py-5 text-left text-[11px] text-primary hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-40"
              >
                <span className="flex items-center gap-6">
                  <Play className="size-11 text-secondary" />
                  Run selected text
                </span>
                <span className="text-[11px] text-secondary">selection</span>
              </button>
            )}

            <div className="my-3 h-px bg-line" />

            {onFormatSql && (
              <button
                type="button"
                onClick={() => {
                  setRunMenuOpen(false);
                  onFormatSql();
                }}
                className="flex w-full items-center gap-6 rounded-control px-8 py-5 text-left text-[11px] text-primary hover:bg-subtle"
              >
                <Sparkles className="size-11 text-secondary" />
                Format SQL
              </button>
            )}

            {onClearSql && (
              <button
                type="button"
                onClick={() => {
                  setRunMenuOpen(false);
                  onClearSql();
                }}
                className="flex w-full items-center gap-6 rounded-control px-8 py-5 text-left text-[11px] text-error hover:bg-subtle"
              >
                <Eraser className="size-11" />
                Clear editor
              </button>
            )}
          </div>
        )}
      </div>

      {/* RIGHT: Export DB, DB Selector, Maximize, Analytics, More */}
      <div className="flex items-center gap-6">
        {/* If ephemeral DB, show direct Export button */}
        {activeEphemeralDb && (
          <button
            type="button"
            onClick={() => void ephemeralStore.downloadExport(activeEphemeralDb.id)}
            className="flex h-24 items-center gap-4 rounded-control border border-indigo-500/30 bg-indigo-500/5 px-6 text-[11px] font-medium text-indigo-500 transition-colors hover:bg-indigo-500/15"
            title="Download / Export current state of in-browser database"
          >
            <Download className="size-11" />
            <span>Export DB</span>
          </button>
        )}

        {/* SQL Dialect Selector Dropdown */}
        <div className="relative" ref={dialectMenuRef}>
          <button
            type="button"
            onClick={() => setDialectMenuOpen((o) => !o)}
            aria-expanded={dialectMenuOpen}
            className="flex h-24 items-center gap-4 rounded-control border border-line/60 bg-subtle/50 px-5 text-[11px] font-medium text-secondary transition-colors hover:border-line hover:bg-subtle hover:text-primary"
            title="Switch SQL Dialect & Built-in functions (DuckDB, SQLite, Couchbase, All)"
          >
            <Code2 className="size-11 shrink-0 text-indigo-400" aria-hidden="true" />
            <span className="font-mono text-[11px] font-semibold text-primary">
              {currentDialectOption.label}
            </span>
            <ChevronDown className="size-9 shrink-0 text-secondary" aria-hidden="true" />
          </button>

          {dialectMenuOpen && (
            <div className="absolute right-0 top-full z-50 mt-4 min-w-[250px] rounded-control border border-line bg-canvas p-4 shadow-lg">
              <div className="flex items-center justify-between px-6 py-3 text-[11px] font-semibold uppercase tracking-wide text-secondary">
                <span>SQL Engine & Built-ins</span>
                <span className="text-[11px] font-normal text-muted">Dialect Catalog</span>
              </div>
              <div className="space-y-1">
                {DIALECT_OPTIONS.map((opt) => {
                  const isCurrent = opt.id === activeDialect;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        onSelectDialect?.(opt.id);
                        setDialectMenuOpen(false);
                      }}
                      className="flex w-full items-start justify-between rounded-control px-6 py-4 text-left hover:bg-subtle transition-colors"
                    >
                      <div className="min-w-0 pr-4">
                        <div className="flex items-center gap-5">
                          <span className="font-mono text-[11px] font-semibold text-primary">
                            {opt.label}
                          </span>
                          <span className="rounded bg-indigo-500/15 px-3 py-0.5 text-[11px] font-sans font-medium text-indigo-400">
                            {opt.tag}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-secondary leading-tight line-clamp-1">
                          {opt.desc}
                        </p>
                      </div>
                      {isCurrent && <Check className="size-12 text-primary shrink-0 mt-1" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Database Selector Dropdown */}
        <div className="relative" ref={dbMenuRef}>
          <button
            type="button"
            onClick={() => setDbMenuOpen((o) => !o)}
            aria-expanded={dbMenuOpen}
            className="flex h-24 items-center gap-5 rounded-control px-6 text-[11px] text-secondary transition-colors hover:bg-subtle hover:text-primary"
            title="Switch database for this cell"
          >
            {activeEphemeralDb ? (
              <Zap className="size-12 shrink-0 text-indigo-400" aria-hidden="true" />
            ) : activeConnection?.engine === "postgres" ? (
              <PostgresIcon className="size-12 shrink-0" />
            ) : activeConnection?.engine === "oracle" ? (
              <OracleIcon className="size-12 shrink-0" />
            ) : activeConnection?.engine === "mysql" ? (
              <MysqlIcon className="size-12 shrink-0" />
            ) : activeConnection?.engine === "mariadb" ? (
              <MariadbIcon className="size-12 shrink-0" />
            ) : activeConnection ? (
              <CouchbaseIcon className="size-12 shrink-0" />
            ) : (
              <Database className="size-12 shrink-0 text-secondary" aria-hidden="true" />
            )}
            <span className="max-w-[150px] truncate font-mono text-[11px] text-primary font-medium">
              {activeDbName}
            </span>
            {activeEphemeralDb && (
              <span className="rounded bg-indigo-500/20 px-3 py-0.5 text-[11px] font-sans font-semibold text-indigo-400">
                RAM
              </span>
            )}
            {activeConnection?.engine === "postgres" && (
              <span className="rounded bg-blue-500/20 px-3 py-0.5 text-[11px] font-sans font-semibold text-blue-500">
                PGSQL
              </span>
            )}
            {activeConnection?.engine === "oracle" && (
              <span className="rounded bg-red-500/20 px-3 py-0.5 text-[11px] font-sans font-semibold text-red-500">
                PL/SQL
              </span>
            )}
            {activeConnection?.engine === "mysql" && (
              <span className="rounded bg-[#00758F]/20 px-3 py-0.5 text-[11px] font-sans font-semibold text-[#00758F] dark:text-cyan-400">
                MYSQL
              </span>
            )}
            {activeConnection?.engine === "mariadb" && (
              <span className="rounded bg-teal-500/20 px-3 py-0.5 text-[11px] font-sans font-semibold text-teal-600 dark:text-teal-400">
                MARIA
              </span>
            )}
            {(!activeConnection?.engine || activeConnection?.engine === "couchbase") &&
              activeConnection && (
                <span className="rounded bg-amber-500/20 px-3 py-0.5 text-[11px] font-sans font-semibold text-amber-500">
                  N1QL
                </span>
              )}
            <ChevronDown className="size-10 shrink-0 text-secondary" aria-hidden="true" />
          </button>

          {dbMenuOpen && (
            <div className="absolute right-0 top-full z-50 mt-4 min-w-[250px] rounded-control border border-line bg-canvas p-4 shadow-lg">
              {/* Ephemeral Databases List */}
              {ephemeralDbs.length > 0 && (
                <>
                  <div className="flex items-center gap-4 px-6 py-3 text-[11px] font-semibold uppercase tracking-wide text-indigo-400">
                    <Zap className="size-10" />
                    <span>In-Browser (RAM)</span>
                  </div>
                  <div className="max-h-36 overflow-y-auto space-y-1">
                    {ephemeralDbs.map((db) => {
                      const isCurrent = db.id === selectedDatabaseId;
                      return (
                        <button
                          key={db.id}
                          type="button"
                          onClick={() => {
                            onSelectDatabase(db.id);
                            setDbMenuOpen(false);
                          }}
                          className="flex w-full items-center justify-between rounded-control px-6 py-4 text-left text-[11px] text-primary hover:bg-subtle"
                        >
                          <span className="flex items-center gap-6 truncate font-mono">
                            <Zap className="size-11 text-indigo-400" />
                            <span className="truncate">{db.name}</span>
                            <span className="rounded bg-indigo-500/15 px-3 py-0.5 text-[11px] font-sans text-indigo-400">
                              RAM
                            </span>
                          </span>
                          {isCurrent && <Check className="size-12 text-primary shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                  <div className="my-3 h-px bg-line" />
                </>
              )}

              {/* External Database Connections List */}
              {connections.length > 0 && (
                <>
                  <div className="flex items-center gap-4 px-6 py-3 text-[11px] font-semibold uppercase tracking-wide text-secondary">
                    <Database className="size-10" />
                    <span>Database Connections</span>
                  </div>
                  <div className="max-h-44 overflow-y-auto space-y-1">
                    {connections.map((conn) => {
                      const isCurrent = conn.id === selectedDatabaseId;
                      const isPg = conn.engine === "postgres";
                      const isOra = conn.engine === "oracle";
                      const isMy = conn.engine === "mysql";
                      const isMaria = conn.engine === "mariadb";
                      return (
                        <button
                          key={conn.id}
                          type="button"
                          onClick={() => {
                            onSelectDatabase(conn.id);
                            setDbMenuOpen(false);
                          }}
                          className="flex w-full items-center justify-between rounded-control px-6 py-4 text-left text-[11px] text-primary hover:bg-subtle"
                        >
                          <span className="flex items-center gap-6 truncate font-mono">
                            {isPg ? (
                              <PostgresIcon className="size-11 shrink-0" />
                            ) : isOra ? (
                              <OracleIcon className="size-11 shrink-0" />
                            ) : isMy ? (
                              <MysqlIcon className="size-11 shrink-0" />
                            ) : isMaria ? (
                              <MariadbIcon className="size-11 shrink-0" />
                            ) : (
                              <CouchbaseIcon className="size-11 shrink-0" />
                            )}
                            <span className="truncate">{conn.name}</span>
                            <span
                              className={`rounded px-3 py-0.5 text-[11px] font-sans ${
                                isPg
                                  ? "bg-blue-500/15 text-blue-500"
                                  : isOra
                                    ? "bg-red-500/15 text-red-500"
                                    : isMy
                                      ? "bg-[#00758F]/15 text-[#00758F] dark:text-cyan-400"
                                      : isMaria
                                        ? "bg-teal-500/15 text-teal-600 dark:text-teal-400"
                                        : "bg-amber-500/15 text-amber-500"
                              }`}
                            >
                              {isPg
                                ? "PGSQL"
                                : isOra
                                  ? "PL/SQL"
                                  : isMy
                                    ? "MYSQL"
                                    : isMaria
                                      ? "MARIA"
                                      : "N1QL"}
                            </span>
                          </span>
                          {isCurrent && <Check className="size-12 text-primary shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                  <div className="my-3 h-px bg-line" />
                </>
              )}

              {/* Server Databases List */}
              <div className="px-6 py-3 text-[11px] font-medium uppercase tracking-wide text-secondary">
                Attached Databases
              </div>
              <div className="max-h-48 overflow-y-auto space-y-1">
                {databases.length === 0 ? (
                  <p className="px-6 py-3 text-[11px] text-secondary">No databases attached.</p>
                ) : (
                  databases.map((db) => {
                    const isCurrent = db.id === selectedDatabaseId;
                    return (
                      <button
                        key={db.id}
                        type="button"
                        onClick={() => {
                          onSelectDatabase(db.id);
                          setDbMenuOpen(false);
                        }}
                        className="flex w-full items-center justify-between rounded-control px-6 py-4 text-left text-[11px] text-primary hover:bg-subtle"
                      >
                        <span className="flex items-center gap-6 truncate font-mono">
                          <Database className="size-11 text-secondary" />
                          <span className="truncate">{db.name}</span>
                        </span>
                        {isCurrent && <Check className="size-12 text-primary shrink-0" />}
                      </button>
                    );
                  })
                )}
              </div>

              <div className="my-3 h-px bg-line" />

              <button
                type="button"
                onClick={() => {
                  setDbMenuOpen(false);
                  onOpenDropzone?.();
                }}
                className="flex w-full items-center gap-6 rounded-control px-6 py-4 text-left text-[11px] text-indigo-500 hover:bg-subtle"
              >
                <UploadCloud className="size-12" />
                Drop local file (In-Browser)…
              </button>

              <button
                type="button"
                onClick={() => {
                  setDbMenuOpen(false);
                  onOpenPostgresDialog?.();
                }}
                className="flex w-full items-center gap-6 rounded-control px-6 py-4 text-left text-[11px] text-blue-500 hover:bg-subtle"
              >
                <PostgresIcon className="size-12" />
                Connect PostgreSQL database…
              </button>

              <button
                type="button"
                onClick={() => {
                  setDbMenuOpen(false);
                  onOpenOracleDialog?.();
                }}
                className="flex w-full items-center gap-6 rounded-control px-6 py-4 text-left text-[11px] text-red-500 hover:bg-subtle"
              >
                <OracleIcon className="size-12" />
                Connect Oracle database…
              </button>

              <button
                type="button"
                onClick={() => {
                  setDbMenuOpen(false);
                  onOpenMysqlDialog?.();
                }}
                className="flex w-full items-center gap-6 rounded-control px-6 py-4 text-left text-[11px] text-[#00758F] hover:bg-subtle"
              >
                <MysqlIcon className="size-12" />
                Connect MySQL database…
              </button>

              <button
                type="button"
                onClick={() => {
                  setDbMenuOpen(false);
                  onOpenMariadbDialog?.();
                }}
                className="flex w-full items-center gap-6 rounded-control px-6 py-4 text-left text-[11px] text-teal-600 dark:text-teal-400 hover:bg-subtle"
              >
                <MariadbIcon className="size-12" />
                Connect MariaDB database…
              </button>

              <button
                type="button"
                onClick={() => {
                  setDbMenuOpen(false);
                  onOpenMssqlDialog?.();
                }}
                className="flex w-full items-center gap-6 rounded-control px-6 py-4 text-left text-[11px] text-[#CC292B] dark:text-[#f87171] hover:bg-subtle"
              >
                <MssqlIcon className="size-12" />
                Connect SQL Server (MSSQL)…
              </button>

              <button
                type="button"
                onClick={() => {
                  setDbMenuOpen(false);
                  onOpenCouchbaseDialog?.();
                }}
                className="flex w-full items-center gap-6 rounded-control px-6 py-4 text-left text-[11px] text-amber-500 hover:bg-subtle"
              >
                <CouchbaseIcon className="size-12" />
                Connect Couchbase cluster…
              </button>

              <button
                type="button"
                onClick={() => {
                  setDbMenuOpen(false);
                  onOpenAttachDialog();
                }}
                className="flex w-full items-center gap-6 rounded-control px-6 py-4 text-left text-[11px] text-primary hover:bg-subtle"
              >
                <Plus className="size-11 text-secondary" />
                Attach SQLite database…
              </button>
            </div>
          )}
        </div>

        {/* Maximize / Restore Editor Button */}
        <button
          type="button"
          onClick={onToggleMaximize}
          className={`inline-flex size-24 items-center justify-center rounded-control transition-colors ${
            isMaximized
              ? "bg-subtle text-primary"
              : "text-secondary hover:bg-subtle hover:text-primary"
          }`}
          title={isMaximized ? "Restore view" : "Maximize editor"}
          aria-label={isMaximized ? "Restore view" : "Maximize editor"}
        >
          {isMaximized ? (
            <Minimize2 className="size-12" aria-hidden="true" />
          ) : (
            <Maximize2 className="size-12" aria-hidden="true" />
          )}
        </button>

        {/* Toggle Query Analytics Pane */}
        <button
          type="button"
          onClick={onToggleAnalytics}
          className={`inline-flex size-24 items-center justify-center rounded-control transition-colors ${
            analyticsOpen
              ? "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400"
              : "text-secondary hover:bg-subtle hover:text-primary"
          }`}
          title={analyticsOpen ? "Close analytics pane" : "Open query analytics"}
          aria-label="Toggle query analytics"
        >
          <BarChart3 className="size-12" aria-hidden="true" />
        </button>

        {/* More Options Dropdown */}
        <div className="relative" ref={moreMenuRef}>
          <button
            type="button"
            onClick={() => setMoreMenuOpen((o) => !o)}
            aria-expanded={moreMenuOpen}
            className="inline-flex size-24 items-center justify-center rounded-control text-secondary transition-colors hover:bg-subtle hover:text-primary"
            title="More actions"
            aria-label="More actions"
          >
            <MoreHorizontal className="size-13" aria-hidden="true" />
          </button>

          {moreMenuOpen && (
            <div className="absolute right-0 top-full z-50 mt-4 min-w-[200px] rounded-control border border-line bg-canvas p-4 shadow-lg">
              {onSaveScript && (
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onSaveScript();
                  }}
                  className="flex w-full items-center gap-6 rounded-control px-8 py-5 text-left text-[11px] text-primary hover:bg-subtle"
                >
                  <Save className="size-12 text-secondary" />
                  Save query script
                </button>
              )}

              {scripts.length > 0 && onLoadScript && (
                <div className="relative group">
                  <div className="px-8 py-3 text-[11px] font-medium uppercase tracking-wide text-secondary">
                    Saved Scripts
                  </div>
                  {scripts.slice(0, 5).map((script) => (
                    <button
                      key={script.id}
                      type="button"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        onLoadScript(script);
                      }}
                      className="flex w-full items-center gap-6 rounded-control px-8 py-4 text-left text-[11px] text-primary hover:bg-subtle"
                    >
                      <FileCode2 className="size-11 text-secondary" />
                      <span className="truncate">{script.title}</span>
                    </button>
                  ))}
                  <div className="my-3 h-px bg-line" />
                </div>
              )}

              {onLoadExampleSeed && (
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onLoadExampleSeed();
                  }}
                  className="flex w-full items-center gap-6 rounded-control px-8 py-5 text-left text-[11px] text-primary hover:bg-subtle"
                >
                  <FileDown className="size-12 text-secondary" />
                  Load example seed data
                </button>
              )}

              <button
                type="button"
                onClick={handleCopy}
                className="flex w-full items-center justify-between rounded-control px-8 py-5 text-left text-[11px] text-primary hover:bg-subtle"
              >
                <span className="flex items-center gap-6">
                  {copied ? (
                    <Check className="size-12 text-emerald-500" />
                  ) : (
                    <Copy className="size-12 text-secondary" />
                  )}
                  {copied ? "Copied SQL!" : "Copy SQL"}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMoreMenuOpen(false);
                  onToggleAnalytics();
                }}
                className="flex w-full items-center gap-6 rounded-control px-8 py-5 text-left text-[11px] text-primary hover:bg-subtle"
              >
                <BarChart3 className="size-12 text-secondary" />
                {analyticsOpen ? "Hide Analytics Pane" : "Show Analytics Pane"}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
