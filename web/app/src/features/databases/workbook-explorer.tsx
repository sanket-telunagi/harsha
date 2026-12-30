import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Database,
  Download,
  Eye,
  FileCode2,
  FoldVertical,
  HardDrive,
  Hash,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Server,
  Table2,
  Trash2,
  UploadCloud,
  Users,
  X,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { get } from "@/api/client";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { apiErrorState } from "@/features/auth";
import { formatBytes } from "@/lib/format";
import {
  connectionsApi,
  type PrivateWorkbookDatabase,
  type StorageQuotaInfo,
  type WorkbookConnection,
  type WorkbookSchema,
  type WorkbookScript,
  type WorkbookTable,
} from "./api";
import { CouchbaseIcon } from "./couchbase-icon";
import { ephemeralStore, useEphemeralDatabases } from "./ephemeral/ephemeral-store";
import { MariadbIcon } from "./mariadb-icon";
import { MssqlIcon } from "./mssql-icon";
import { MysqlIcon } from "./mysql-icon";
import { OracleIcon } from "./oracle-icon";
import { OverlayScrollArea } from "./overlay-scroll-area";
import { PostgresIcon, PostgresqlIcon } from "./postgres-icon";
import { ShareConnectionDialog } from "./share-connection-dialog";
import { preloadDatabaseSchema, registerDatabaseSchema } from "./sql-autocomplete";
import { SqliteIcon } from "./sqlite-icon";
import { TableSummaryPanel } from "./table-summary-panel";

const INITIAL_TREE_ITEMS = 100;

interface WorkbookExplorerProps {
  databases: PrivateWorkbookDatabase[];
  connections?: WorkbookConnection[];
  selectedDatabaseId: string | null;
  onSelectDatabase: (databaseId: string) => void;
  onOpenAttachDialog: () => void;
  onOpenCouchbaseDialog?: (connection?: WorkbookConnection) => void;
  onOpenPostgresDialog?: (connection?: WorkbookConnection) => void;
  onOpenOracleDialog?: (connection?: WorkbookConnection) => void;
  onOpenMysqlDialog?: (connection?: WorkbookConnection) => void;
  onOpenMariadbDialog?: (connection?: WorkbookConnection) => void;
  onOpenMssqlDialog?: (connection?: WorkbookConnection) => void;
  onOpenDropzoneDialog?: () => void;
  schemaRevision: number;
  selectedTable: WorkbookTable | null;
  onSelectTable: (table: WorkbookTable) => void;
  onPreviewTable: (table: WorkbookTable, databaseId?: string) => void;
  onCountTable: (table: WorkbookTable, databaseId?: string) => void;
  onPickColumn: (table: WorkbookTable, columnName: string, databaseId?: string) => void;
  tabs: Array<{ id: string; title: string }>;
  activeTabId: string;
  onSelectTab: (tabId: string) => void;
  onCreateWorkbook: () => void;
  scripts: WorkbookScript[];
  onLoadScript: (script: WorkbookScript) => void;
  storageQuota?: StorageQuotaInfo | null;
  onOpenStorageManager?: () => void;
  onDeleteDatabase?: (databaseId: string) => Promise<void>;
  onDeleteConnection?: (connectionId: string) => Promise<void>;
  onConnectionChanged?: (conn: WorkbookConnection) => void;
}

export function WorkbookExplorer({
  databases,
  connections = [],
  selectedDatabaseId,
  onSelectDatabase,
  onOpenAttachDialog,
  onOpenCouchbaseDialog,
  onOpenPostgresDialog,
  onOpenOracleDialog,
  onOpenMysqlDialog,
  onOpenMariadbDialog,
  onOpenMssqlDialog,
  onOpenDropzoneDialog,
  schemaRevision,
  selectedTable,
  onSelectTable,
  onPreviewTable,
  onCountTable,
  onPickColumn,
  tabs,
  activeTabId,
  onSelectTab,
  onCreateWorkbook,
  scripts,
  onLoadScript,
  storageQuota,
  onOpenStorageManager,
  onDeleteDatabase,
  onDeleteConnection,
  onConnectionChanged,
}: WorkbookExplorerProps) {
  const [databaseToDelete, setDatabaseToDelete] = useState<PrivateWorkbookDatabase | null>(null);
  const [connectionToDelete, setConnectionToDelete] = useState<WorkbookConnection | null>(null);
  const [connectionToShare, setConnectionToShare] = useState<WorkbookConnection | null>(null);
  const [deletingDb, setDeletingDb] = useState(false);
  const [deletingConn, setDeletingConn] = useState(false);
  const [expandedDatabaseIds, setExpandedDatabaseIds] = useState<string[]>([]);
  const [expandedTableKeys, setExpandedTableKeys] = useState<string[]>([]);
  const [schemaCache, setSchemaCache] = useState<Record<string, WorkbookSchema>>({});
  const [loadingSchemas, setLoadingSchemas] = useState<Record<string, boolean>>({});
  const [schemaErrors, setSchemaErrors] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState("");
  const [databaseLimit, setDatabaseLimit] = useState(INITIAL_TREE_ITEMS);
  const [tableLimits, setTableLimits] = useState<Record<string, number>>({});
  const [workbooksOpen, setWorkbooksOpen] = useState(true);
  const [databasesOpen, setDatabasesOpen] = useState(true);
  const [ephemeralOpen, setEphemeralOpen] = useState(true);
  const [connectionsOpen, setConnectionsOpen] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const ephemeralDbs = useEphemeralDatabases();
  const schemaCacheRef = useRef<Record<string, WorkbookSchema>>({});
  const requestsInFlight = useRef(new Set<string>());
  const initialAutoExpandedRef = useRef(false);

  const loadSchema = useCallback(
    async (databaseId: string, force = false) => {
      if (
        requestsInFlight.current.has(databaseId) ||
        (!force && schemaCacheRef.current[databaseId])
      ) {
        return;
      }

      if (databaseId.startsWith("ephemeral-")) {
        const ephem = ephemeralStore.get(databaseId);
        if (ephem) {
          schemaCacheRef.current[databaseId] = ephem.schema;
          registerDatabaseSchema(databaseId, ephem.schema);
          setSchemaCache((current) => ({ ...current, [databaseId]: ephem.schema }));
        }
        return;
      }

      requestsInFlight.current.add(databaseId);
      setLoadingSchemas((current) => ({ ...current, [databaseId]: true }));
      setSchemaErrors((current) => {
        const next = { ...current };
        delete next[databaseId];
        return next;
      });

      try {
        const isCouchbase = connections.some((c) => c.id === databaseId);
        let result: WorkbookSchema | null = null;
        if (!force) {
          result = await preloadDatabaseSchema(databaseId);
        }
        if (!result) {
          const url = isCouchbase
            ? `${connectionsApi.base}/${databaseId}/schema?service=query${force ? "&refresh=true" : ""}`
            : `/api/workbook/databases/${databaseId}/schema`;
          result = await get<WorkbookSchema>(url);
        }
        if (result) {
          schemaCacheRef.current[databaseId] = result;
          registerDatabaseSchema(databaseId, result);
          setSchemaCache((current) => ({ ...current, [databaseId]: result }));
        }
      } catch (error: unknown) {
        setSchemaErrors((current) => ({
          ...current,
          [databaseId]: apiErrorState(error).formMessage ?? "Unable to load database structure.",
        }));
      } finally {
        requestsInFlight.current.delete(databaseId);
        setLoadingSchemas((current) => ({ ...current, [databaseId]: false }));
      }
    },
    [connections],
  );

  useEffect(() => {
    if (!selectedDatabaseId) return;
    if (!initialAutoExpandedRef.current || selectedDatabaseId.startsWith("ephemeral-")) {
      initialAutoExpandedRef.current = true;
      setExpandedDatabaseIds((current) =>
        current.includes(selectedDatabaseId) ? current : [...current, selectedDatabaseId],
      );
      void loadSchema(selectedDatabaseId);
    }
  }, [loadSchema, selectedDatabaseId]);

  useEffect(() => {
    if (schemaRevision === 0 || !selectedDatabaseId) return;
    if (selectedDatabaseId.startsWith("ephemeral-")) {
      const ephem = ephemeralStore.get(selectedDatabaseId);
      if (ephem && schemaCacheRef.current[selectedDatabaseId] !== ephem.schema) {
        schemaCacheRef.current[selectedDatabaseId] = ephem.schema;
        registerDatabaseSchema(selectedDatabaseId, ephem.schema);
        setSchemaCache((current) => ({ ...current, [selectedDatabaseId]: ephem.schema }));
      }
      return;
    }
    if (expandedDatabaseIds.includes(selectedDatabaseId)) {
      void loadSchema(selectedDatabaseId, true);
    }
  }, [expandedDatabaseIds, loadSchema, schemaRevision, selectedDatabaseId]);

  const searchTerm = filter.trim().toLowerCase();
  const filteredTables = useMemo(
    () => (tables: WorkbookTable[]) => {
      if (!searchTerm) return tables;
      return tables.filter(
        (table) =>
          table.name.toLowerCase().includes(searchTerm) ||
          table.columns.some((column) => column.name.toLowerCase().includes(searchTerm)),
      );
    },
    [searchTerm],
  );

  const toggleDatabase = (databaseId: string) => {
    const isExpanded = expandedDatabaseIds.includes(databaseId);
    setExpandedDatabaseIds((current) =>
      isExpanded ? current.filter((id) => id !== databaseId) : [...current, databaseId],
    );
    if (!isExpanded) {
      void loadSchema(databaseId);
    }
  };

  const handleSelectDatabase = (databaseId: string) => {
    onSelectDatabase(databaseId);
    if (!expandedDatabaseIds.includes(databaseId)) {
      setExpandedDatabaseIds((current) => [...current, databaseId]);
      void loadSchema(databaseId);
    }
  };

  const toggleTable = (databaseId: string, table: WorkbookTable) => {
    if (databaseId !== selectedDatabaseId) onSelectDatabase(databaseId);
    onSelectTable(table);
    const tableKey = `${databaseId}:${table.name}`;
    setExpandedTableKeys((current) =>
      current.includes(tableKey)
        ? current.filter((key) => key !== tableKey)
        : [...current, tableKey],
    );
  };

  const handleCollapseAll = () => {
    setExpandedDatabaseIds([]);
    setExpandedTableKeys([]);
  };

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      if (selectedDatabaseId) {
        await loadSchema(selectedDatabaseId, true);
      } else {
        await Promise.all(expandedDatabaseIds.map((id) => loadSchema(id, true)));
      }
    } finally {
      setIsRefreshing(false);
    }
  };

  const visibleTabs = tabs.filter((tab) => tab.title.toLowerCase().includes(searchTerm));
  const visibleScripts = scripts.filter((script) =>
    script.title.toLowerCase().includes(searchTerm),
  );
  const visibleDatabases = databases.filter((database) => {
    if (!searchTerm || database.name.toLowerCase().includes(searchTerm)) return true;
    const cachedSchema = schemaCache[database.id];
    return Boolean(cachedSchema && filteredTables(cachedSchema.tables).length > 0);
  });
  const visibleEphemeralDbs = ephemeralDbs.filter((database) => {
    if (!searchTerm || database.name.toLowerCase().includes(searchTerm)) return true;
    const cachedSchema = schemaCache[database.id] ?? database.schema;
    return Boolean(cachedSchema && filteredTables(cachedSchema.tables).length > 0);
  });
  const visibleConnections = connections.filter((conn) => {
    if (!searchTerm || conn.name.toLowerCase().includes(searchTerm)) return true;
    const cachedSchema = schemaCache[conn.id];
    return Boolean(cachedSchema && filteredTables(cachedSchema.tables).length > 0);
  });

  const renderTableTreeItem = (databaseId: string, isSelected: boolean, table: WorkbookTable) => {
    const tableKey = `${databaseId}:${table.name}`;
    const tableExpanded =
      expandedTableKeys.includes(tableKey) ||
      Boolean(
        searchTerm && table.columns.some((col) => col.name.toLowerCase().includes(searchTerm)),
      );
    const tableSelected = isSelected && selectedTable?.name === table.name;

    return (
      <div key={table.name} className="relative">
        <div
          className={`group/table flex h-28 items-center gap-4 rounded-control pr-6 transition-colors ${
            tableSelected
              ? "bg-indigo-500/15 text-primary font-medium"
              : "text-secondary hover:bg-subtle/70 hover:text-primary"
          }`}
        >
          <button
            type="button"
            onClick={() => toggleTable(databaseId, table)}
            aria-expanded={tableExpanded}
            aria-label={`${tableExpanded ? "Collapse" : "Expand"} ${table.name}`}
            className="inline-flex size-20 shrink-0 items-center justify-center rounded-control text-secondary/70 hover:text-primary focus-visible:outline-2 focus-visible:outline-line-focus"
          >
            {tableExpanded ? (
              <ChevronDown className="size-12 shrink-0 transition-transform" aria-hidden="true" />
            ) : (
              <ChevronRight className="size-12 shrink-0 transition-transform" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={() => toggleTable(databaseId, table)}
            aria-pressed={tableSelected}
            className="flex h-full min-w-0 flex-1 items-center gap-6 text-left"
            title={`Select and toggle ${table.name}`}
          >
            <Table2
              className={`size-13 shrink-0 ${
                tableSelected
                  ? "text-indigo-400"
                  : "text-blue-400/80 group-hover/table:text-blue-400"
              }`}
              aria-hidden="true"
            />
            <span className="truncate font-mono text-[11px]">{table.name}</span>
          </button>

          <span className="shrink-0 text-[11px] font-mono uppercase tracking-wider text-secondary/50">
            {table.kind || "table"}
          </span>

          <div className="flex shrink-0 items-center gap-2 opacity-0 transition-opacity group-hover/table:opacity-100 focus-within:opacity-100">
            <button
              type="button"
              onClick={() => onPreviewTable(table, databaseId)}
              className="inline-flex size-20 shrink-0 items-center justify-center rounded-control text-secondary/70 hover:bg-canvas hover:text-primary"
              title={`Preview rows from ${table.name}`}
              aria-label={`Preview rows from ${table.name}`}
            >
              <Eye className="size-12" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => onCountTable(table, databaseId)}
              className="inline-flex size-20 shrink-0 items-center justify-center rounded-control text-secondary/70 hover:bg-canvas hover:text-primary"
              title={`Count rows in ${table.name}`}
              aria-label={`Count rows in ${table.name}`}
            >
              <Hash className="size-12" aria-hidden="true" />
            </button>
          </div>
        </div>

        {tableExpanded ? (
          <ul className="ml-16 border-l border-line/40 py-2 pl-6">
            {table.columns.length === 0 ? (
              <li className="px-6 py-4 text-[11px] text-secondary/70">No columns in this table.</li>
            ) : (
              table.columns.map((column) => (
                <li key={column.name}>
                  <button
                    type="button"
                    onClick={() => onPickColumn(table, column.name, databaseId)}
                    className="group/col flex h-24 w-full min-w-0 items-center justify-between gap-6 rounded-control px-6 text-left transition-colors hover:bg-subtle/80"
                    title={`Click to insert column "${column.name}" (${column.type || "ANY"}) into query`}
                  >
                    <span className="flex min-w-0 items-center gap-5">
                      {column.pk ? (
                        <KeyRound className="size-11 shrink-0 text-amber-400" aria-hidden="true" />
                      ) : (
                        <span className="size-4 shrink-0 rounded-full bg-secondary/30 group-hover/col:bg-primary/50" />
                      )}
                      <span className="truncate font-mono text-[11px] text-secondary group-hover/col:text-primary">
                        {column.name}
                      </span>
                    </span>

                    <span className="flex shrink-0 items-center gap-4">
                      <span className="font-mono text-[11px] text-secondary/60 group-hover/col:text-secondary">
                        {column.type || "ANY"}
                      </span>
                      {column.pk ? (
                        <span className="rounded bg-amber-500/15 px-3 py-0.5 font-mono text-[8px] font-semibold tracking-wider text-amber-400">
                          PK
                        </span>
                      ) : null}
                      {column.notNull && !column.pk ? (
                        <span className="rounded border border-line px-3 py-0.5 font-mono text-[8px] font-medium tracking-wider text-secondary/70">
                          NN
                        </span>
                      ) : null}
                    </span>
                  </button>
                </li>
              ))
            )}
          </ul>
        ) : null}
      </div>
    );
  };

  const explorerTree = (
    <div className="flex flex-col pb-16">
      {/* 1. Workbooks Section */}
      <section aria-labelledby="workbooks-heading" className="border-b border-line">
        <div className="flex h-28 items-center justify-between px-8 py-4">
          <button
            type="button"
            onClick={() => setWorkbooksOpen((open) => !open)}
            aria-expanded={workbooksOpen}
            aria-controls="workbooks-tree"
            className="flex min-w-0 flex-1 items-center gap-6 text-left text-[11px] font-semibold uppercase tracking-wider text-secondary/80 transition-colors hover:text-primary"
          >
            <ChevronDown
              className={`size-12 shrink-0 transition-transform duration-150 ${
                workbooksOpen ? "" : "-rotate-90"
              }`}
              aria-hidden="true"
            />
            <FileCode2 className="size-13 shrink-0 text-indigo-400" aria-hidden="true" />
            <span id="workbooks-heading">Workbooks</span>
            <Badge
              variant="secondary"
              className="ml-auto px-5 py-0.5 text-[11px] font-mono tabular-nums"
            >
              {tabs.length}
            </Badge>
          </button>
          <button
            type="button"
            onClick={onCreateWorkbook}
            className="ml-4 inline-flex size-20 shrink-0 items-center justify-center rounded-control text-secondary/70 transition-colors hover:bg-subtle hover:text-primary focus-visible:outline-2 focus-visible:outline-line-focus"
            aria-label="New workbook query"
            title="Create new workbook tab"
          >
            <Plus className="size-13" aria-hidden="true" />
          </button>
        </div>

        {workbooksOpen ? (
          <div id="workbooks-tree" className="pb-6">
            {visibleTabs.length > 0 ? (
              <ul className="space-y-2 px-6" aria-label="Open workbooks">
                {visibleTabs.map((tab) => {
                  const active = tab.id === activeTabId;
                  return (
                    <li key={tab.id}>
                      <button
                        type="button"
                        onClick={() => onSelectTab(tab.id)}
                        aria-current={active ? "page" : undefined}
                        className={`flex h-28 w-full min-w-0 items-center gap-8 rounded-control px-8 text-left text-[11px] transition-colors ${
                          active
                            ? "border-l-2 border-indigo-500 bg-subtle font-medium text-primary shadow-xs"
                            : "text-secondary hover:bg-subtle/60 hover:text-primary"
                        }`}
                      >
                        <FileCode2
                          aria-hidden="true"
                          className={`size-13 shrink-0 ${
                            active ? "text-indigo-400" : "text-secondary/70"
                          }`}
                        />
                        <span className="truncate">{tab.title}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : tabs.length > 0 ? (
              <p className="px-16 py-6 text-[11px] text-secondary/60">No matching workbooks.</p>
            ) : (
              <p className="px-16 py-6 text-[11px] text-secondary/60">No open workbooks.</p>
            )}

            {visibleScripts.length > 0 ? (
              <div className="px-6 pt-6">
                <p className="px-8 pb-4 text-[11px] font-semibold uppercase tracking-wider text-secondary/60">
                  Saved Queries
                </p>
                <ul className="space-y-2" aria-label="Saved queries">
                  {visibleScripts.map((script) => (
                    <li key={script.id}>
                      <button
                        type="button"
                        onClick={() => onLoadScript(script)}
                        className="flex h-26 w-full min-w-0 items-center gap-8 rounded-control px-8 text-left text-[11px] text-secondary transition-colors hover:bg-subtle/60 hover:text-primary"
                        title={`Open query ${script.title}`}
                      >
                        <FileCode2
                          className="size-12 shrink-0 text-secondary/70"
                          aria-hidden="true"
                        />
                        <span className="truncate font-mono text-[11px]">{script.title}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      {/* 2. In-Browser Sessions (RAM / DuckDB / Ephemeral) */}
      <section aria-labelledby="ephemeral-databases-heading" className="border-b border-line">
        <div className="flex h-28 items-center justify-between px-8 py-4">
          <button
            type="button"
            onClick={() => setEphemeralOpen((open) => !open)}
            aria-expanded={ephemeralOpen}
            aria-controls="ephemeral-databases-tree"
            className="flex min-w-0 flex-1 items-center gap-6 text-left text-[11px] font-semibold uppercase tracking-wider text-secondary/80 transition-colors hover:text-primary"
          >
            <ChevronDown
              className={`size-12 shrink-0 transition-transform duration-150 ${
                ephemeralOpen ? "" : "-rotate-90"
              }`}
              aria-hidden="true"
            />
            <Zap className="size-13 shrink-0 text-indigo-400" aria-hidden="true" />
            <span id="ephemeral-databases-heading">In-Browser (RAM)</span>
            <Badge
              variant="secondary"
              className="ml-auto px-5 py-0.5 text-[11px] font-mono tabular-nums"
            >
              {ephemeralDbs.length}
            </Badge>
          </button>
          <button
            type="button"
            onClick={onOpenDropzoneDialog}
            className="ml-4 inline-flex size-20 shrink-0 items-center justify-center rounded-control text-secondary/70 transition-colors hover:bg-subtle hover:text-primary focus-visible:outline-2 focus-visible:outline-line-focus"
            aria-label="Drop local database file"
            title="Open local SQLite, DuckDB, Parquet, or CSV file"
          >
            <Plus className="size-13" aria-hidden="true" />
          </button>
        </div>

        {ephemeralOpen ? (
          <div id="ephemeral-databases-tree" className="pb-6">
            {ephemeralDbs.length === 0 ? (
              <div className="px-10 pb-4">
                <button
                  type="button"
                  onClick={onOpenDropzoneDialog}
                  className="flex w-full flex-col items-center justify-center gap-4 rounded-control border border-dashed border-line/80 bg-subtle/20 px-8 py-10 text-center transition-colors hover:border-indigo-500/50 hover:bg-subtle/50"
                >
                  <UploadCloud className="size-16 text-secondary/70" />
                  <span className="text-[11px] font-medium text-primary">
                    Drop local database file…
                  </span>
                  <span className="text-[11px] text-secondary/70">
                    SQLite, DuckDB, Parquet or CSV
                  </span>
                </button>
              </div>
            ) : (
              <div className="space-y-2 px-6">
                {visibleEphemeralDbs.map((db) => {
                  const isSelected = db.id === selectedDatabaseId;
                  const isExpanded = expandedDatabaseIds.includes(db.id);
                  const currentSchema = schemaCache[db.id] ?? db.schema;
                  const tables = filteredTables(currentSchema?.tables ?? []);

                  return (
                    <div key={db.id} className="relative">
                      <div
                        className={`group flex h-28 items-center gap-4 rounded-control px-4 transition-colors ${
                          isSelected
                            ? "bg-subtle text-primary font-medium"
                            : "text-secondary hover:bg-subtle/60 hover:text-primary"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => toggleDatabase(db.id)}
                          aria-label={`${isExpanded ? "Collapse" : "Expand"} ${db.name}`}
                          aria-expanded={isExpanded}
                          className="inline-flex size-20 shrink-0 items-center justify-center rounded-control text-secondary/70 hover:bg-canvas hover:text-primary"
                        >
                          <ChevronDown
                            className={`size-12 transition-transform duration-150 ${
                              isExpanded ? "" : "-rotate-90"
                            }`}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSelectDatabase(db.id)}
                          className="flex min-w-0 flex-1 items-center gap-6 text-left"
                          title={`${db.name} (${db.engine.toUpperCase()} in RAM - ${formatBytes(db.sizeBytes)})`}
                        >
                          {db.engine === "sqlite" ? (
                            <SqliteIcon className="size-15 shrink-0" />
                          ) : (
                            <Zap className="size-15 shrink-0 text-indigo-400" />
                          )}
                          <span className="truncate text-[11px] font-medium">{db.name}</span>
                          <span className="shrink-0 rounded bg-indigo-500/15 px-4 py-0.5 font-mono text-[8px] font-semibold text-indigo-400">
                            RAM
                          </span>
                          {db.hasWalWarning && (
                            <span title="WAL mode detected" className="shrink-0 text-amber-400">
                              <AlertTriangle className="size-11" />
                            </span>
                          )}
                        </button>

                        <div className="flex shrink-0 items-center gap-2 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void ephemeralStore.downloadExport(db.id);
                            }}
                            className="inline-flex size-20 shrink-0 items-center justify-center rounded-control text-secondary hover:bg-canvas hover:text-primary"
                            title="Download modified database file"
                            aria-label={`Export ${db.name}`}
                          >
                            <Download className="size-12" aria-hidden="true" />
                          </button>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              ephemeralStore.remove(db.id);
                            }}
                            className="inline-flex size-20 shrink-0 items-center justify-center rounded-control text-secondary hover:bg-canvas hover:text-red-500"
                            title="Close in-browser session"
                            aria-label={`Close ${db.name}`}
                          >
                            <X className="size-12" aria-hidden="true" />
                          </button>
                        </div>
                      </div>

                      {isExpanded ? (
                        <div className="ml-14 border-l border-line/40 pl-6 py-2">
                          {tables.length === 0 ? (
                            <p className="px-8 py-4 text-[11px] text-secondary/60">
                              {searchTerm ? "No matching tables." : "No tables in this file."}
                            </p>
                          ) : (
                            tables.map((table) => renderTableTreeItem(db.id, isSelected, table))
                          )}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : null}
      </section>

      {/* 3. Attached Databases Section */}
      <section aria-labelledby="attached-databases-heading" className="border-b border-line">
        <div className="flex h-28 items-center justify-between px-8 py-4">
          <button
            type="button"
            onClick={() => setDatabasesOpen((open) => !open)}
            aria-expanded={databasesOpen}
            aria-controls="attached-databases-tree"
            className="flex min-w-0 flex-1 items-center gap-6 text-left text-[11px] font-semibold uppercase tracking-wider text-secondary/80 transition-colors hover:text-primary"
          >
            <ChevronDown
              className={`size-12 shrink-0 transition-transform duration-150 ${
                databasesOpen ? "" : "-rotate-90"
              }`}
              aria-hidden="true"
            />
            <Database className="size-13 shrink-0 text-emerald-400" aria-hidden="true" />
            <span id="attached-databases-heading">Attached Databases</span>
            <Badge
              variant="secondary"
              className="ml-auto px-5 py-0.5 text-[11px] font-mono tabular-nums"
            >
              {databases.length}
            </Badge>
          </button>
          <button
            type="button"
            onClick={onOpenAttachDialog}
            className="ml-4 inline-flex size-20 shrink-0 items-center justify-center rounded-control text-secondary/70 transition-colors hover:bg-subtle hover:text-primary focus-visible:outline-2 focus-visible:outline-line-focus"
            aria-label="Attach or create database"
            title="Attach or create SQLite database"
          >
            <Plus className="size-13" aria-hidden="true" />
          </button>
        </div>

        {!databasesOpen ? null : databases.length === 0 ? (
          <div className="px-12 pb-10">
            <div className="flex flex-col items-center justify-center gap-6 rounded-control border border-dashed border-line/80 bg-subtle/20 p-12 text-center">
              <Database className="size-16 text-secondary/60" />
              <div className="flex flex-col gap-2">
                <p className="text-[11px] font-medium text-primary">No databases attached</p>
                <p className="text-[11px] text-secondary/70">
                  Attach or create a persistent SQLite dataset
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenAttachDialog}
                className="mt-2 inline-flex items-center gap-6 rounded-control border border-line bg-canvas px-10 py-5 text-[11px] font-medium text-primary shadow-xs transition-colors hover:bg-subtle"
              >
                <Plus className="size-12" aria-hidden="true" />
                Attach Database
              </button>
            </div>
          </div>
        ) : (
          <div id="attached-databases-tree">
            <div className="space-y-2 px-6 pb-6">
              {visibleDatabases.slice(0, databaseLimit).map((database) => {
                const isSelected = database.id === selectedDatabaseId;
                const isExpanded = expandedDatabaseIds.includes(database.id);
                const currentSchema = schemaCache[database.id];
                const isLoading = Boolean(loadingSchemas[database.id]);
                const error = schemaErrors[database.id];
                const tables = filteredTables(currentSchema?.tables ?? []);
                const tableLimit = tableLimits[database.id] ?? INITIAL_TREE_ITEMS;

                return (
                  <div key={database.id} className="relative">
                    <div
                      className={`group flex h-28 items-center gap-4 rounded-control px-4 transition-colors ${
                        isSelected
                          ? "bg-subtle text-primary font-medium"
                          : "text-secondary hover:bg-subtle/60 hover:text-primary"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleDatabase(database.id)}
                        aria-label={`${isExpanded ? "Collapse" : "Expand"} ${database.name}`}
                        aria-expanded={isExpanded}
                        className="inline-flex size-20 shrink-0 items-center justify-center rounded-control text-secondary/70 hover:bg-canvas hover:text-primary focus-visible:outline-2 focus-visible:outline-line-focus"
                      >
                        <ChevronDown
                          className={`size-12 transition-transform duration-150 ${
                            isExpanded ? "" : "-rotate-90"
                          }`}
                          aria-hidden="true"
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectDatabase(database.id)}
                        className="flex min-w-0 flex-1 items-center gap-6 text-left"
                        title={`Use ${database.name}${database.sizeBytes ? ` (${formatBytes(database.sizeBytes)})` : ""}`}
                      >
                        <SqliteIcon className="size-15 shrink-0" />
                        <span className="truncate text-[11px] font-medium">{database.name}</span>
                        {database.sizeBytes ? (
                          <span className="shrink-0 font-mono text-[11px] text-secondary/70">
                            {formatBytes(database.sizeBytes)}
                          </span>
                        ) : null}
                      </button>

                      <div className="flex shrink-0 items-center gap-2 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void loadSchema(database.id, true);
                          }}
                          className="inline-flex size-20 shrink-0 items-center justify-center rounded-control text-secondary/70 hover:bg-canvas hover:text-primary"
                          title="Refresh schema"
                          aria-label={`Refresh schema for ${database.name}`}
                        >
                          <RefreshCw className="size-11" aria-hidden="true" />
                        </button>
                        {database.isUserCreated !== false && onDeleteDatabase && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setDatabaseToDelete(database);
                            }}
                            className="inline-flex size-20 shrink-0 items-center justify-center rounded-control text-secondary/70 hover:bg-canvas hover:text-red-500"
                            title={`Delete database ${database.name}`}
                            aria-label={`Delete database ${database.name}`}
                          >
                            <Trash2 className="size-12" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>

                    {isExpanded ? (
                      <div className="ml-14 border-l border-line/40 pl-6 py-2">
                        {error ? (
                          <div className="px-8 py-4">
                            <p role="alert" className="text-[11px] leading-relaxed text-red-500">
                              {error}
                            </p>
                            <button
                              type="button"
                              onClick={() => void loadSchema(database.id, true)}
                              className="mt-2 text-[11px] text-secondary underline underline-offset-2 hover:text-primary"
                            >
                              Retry
                            </button>
                          </div>
                        ) : null}
                        {isLoading && !currentSchema ? (
                          <p className="px-8 py-4 text-[11px] text-secondary/60">Loading tables…</p>
                        ) : null}
                        {!isLoading && !error && currentSchema && tables.length === 0 ? (
                          <p className="px-8 py-4 text-[11px] text-secondary/60">
                            {searchTerm ? "No matching tables." : "No tables in this database."}
                          </p>
                        ) : null}
                        {!error
                          ? tables
                              .slice(0, tableLimit)
                              .map((table) => renderTableTreeItem(database.id, isSelected, table))
                          : null}
                        {tables.length > tableLimit ? (
                          <button
                            type="button"
                            onClick={() =>
                              setTableLimits((current) => ({
                                ...current,
                                [database.id]: tableLimit + INITIAL_TREE_ITEMS,
                              }))
                            }
                            className="ml-12 mt-4 rounded-control px-6 py-4 text-[11px] text-secondary hover:bg-subtle hover:text-primary"
                          >
                            Show {Math.min(INITIAL_TREE_ITEMS, tables.length - tableLimit)} more
                            tables ({tables.length - tableLimit} remaining)
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
            {visibleDatabases.length > databaseLimit ? (
              <button
                type="button"
                onClick={() => setDatabaseLimit((limit) => limit + INITIAL_TREE_ITEMS)}
                className="mx-8 mb-8 rounded-control px-6 py-4 text-[11px] text-secondary hover:bg-subtle hover:text-primary"
              >
                Show {Math.min(INITIAL_TREE_ITEMS, visibleDatabases.length - databaseLimit)} more
                databases ({visibleDatabases.length - databaseLimit} remaining)
              </button>
            ) : null}
          </div>
        )}
      </section>

      {/* 4. External Database Connections Section */}
      <section aria-labelledby="database-connections-heading">
        <div className="flex h-28 items-center justify-between px-8 py-4">
          <button
            type="button"
            onClick={() => setConnectionsOpen((open) => !open)}
            aria-expanded={connectionsOpen}
            aria-controls="database-connections-tree"
            className="flex min-w-0 flex-1 items-center gap-6 text-left text-[11px] font-semibold uppercase tracking-wider text-secondary/80 transition-colors hover:text-primary"
          >
            <ChevronDown
              className={`size-12 shrink-0 transition-transform duration-150 ${
                connectionsOpen ? "" : "-rotate-90"
              }`}
              aria-hidden="true"
            />
            <Server className="size-13 shrink-0 text-blue-400" aria-hidden="true" />
            <span id="database-connections-heading">Data Sources</span>
            <Badge
              variant="secondary"
              className="ml-auto px-5 py-0.5 text-[11px] font-mono tabular-nums"
            >
              {connections.length}
            </Badge>
          </button>

          <DropdownMenu>
            <DropdownMenuTrigger className="ml-4 inline-flex size-20 shrink-0 items-center justify-center rounded-control text-secondary/70 transition-colors hover:bg-subtle hover:text-primary focus-visible:outline-2 focus-visible:outline-line-focus">
              <Plus className="size-13" aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-180 p-4">
              <DropdownMenuLabel className="px-8 py-4 text-[11px] font-semibold uppercase tracking-wider text-secondary/70">
                Add Connection
              </DropdownMenuLabel>
              <DropdownMenuItem
                onClick={() => onOpenPostgresDialog?.()}
                className="flex items-center gap-8 px-8 py-6 text-[11px] cursor-pointer"
              >
                <PostgresqlIcon className="size-14 shrink-0" />
                <span>PostgreSQL…</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => onOpenMysqlDialog?.()}
                className="flex items-center gap-8 px-8 py-6 text-[11px] cursor-pointer"
              >
                <MysqlIcon className="size-14 shrink-0" />
                <span>MySQL…</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => onOpenMariadbDialog?.()}
                className="flex items-center gap-8 px-8 py-6 text-[11px] cursor-pointer"
              >
                <MariadbIcon className="size-14 shrink-0" />
                <span>MariaDB…</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => onOpenOracleDialog?.()}
                className="flex items-center gap-8 px-8 py-6 text-[11px] cursor-pointer"
              >
                <OracleIcon className="size-14 shrink-0" />
                <span>Oracle DB…</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => onOpenMssqlDialog?.()}
                className="flex items-center gap-8 px-8 py-6 text-[11px] cursor-pointer"
              >
                <MssqlIcon className="size-14 shrink-0" />
                <span>SQL Server…</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => onOpenCouchbaseDialog?.()}
                className="flex items-center gap-8 px-8 py-6 text-[11px] cursor-pointer"
              >
                <CouchbaseIcon className="size-14 shrink-0" />
                <span>Couchbase…</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {!connectionsOpen ? null : connections.length === 0 ? (
          <div className="px-10 pb-12 pt-4">
            <div className="flex flex-col gap-8 rounded-control border border-line/60 bg-subtle/15 p-10">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-[11px] font-medium text-primary">No remote connections</p>
                  <p className="text-[11px] text-secondary/70">
                    Connect to external database clusters
                  </p>
                </div>
              </div>

              {/* JetBrains style data source quick buttons */}
              <div className="grid grid-cols-2 gap-6">
                <button
                  type="button"
                  onClick={() => onOpenPostgresDialog?.()}
                  className="flex items-center gap-6 rounded-control border border-line/80 bg-canvas px-8 py-6 text-left transition-[color,background-color,border-color,opacity,transform] hover:border-blue-500/50 hover:bg-blue-500/10 hover:text-primary"
                >
                  <PostgresIcon className="size-14 shrink-0" />
                  <span className="truncate text-[11px] font-medium text-primary">PostgreSQL</span>
                </button>

                <button
                  type="button"
                  onClick={() => onOpenMysqlDialog?.()}
                  className="flex items-center gap-6 rounded-control border border-line/80 bg-canvas px-8 py-6 text-left transition-[color,background-color,border-color,opacity,transform] hover:border-cyan-500/50 hover:bg-cyan-500/10 hover:text-primary"
                >
                  <MysqlIcon className="size-14 shrink-0" />
                  <span className="truncate text-[11px] font-medium text-primary">MySQL</span>
                </button>

                <button
                  type="button"
                  onClick={() => onOpenMariadbDialog?.()}
                  className="flex items-center gap-6 rounded-control border border-line/80 bg-canvas px-8 py-6 text-left transition-[color,background-color,border-color,opacity,transform] hover:border-teal-500/50 hover:bg-teal-500/10 hover:text-primary"
                >
                  <MariadbIcon className="size-14 shrink-0" />
                  <span className="truncate text-[11px] font-medium text-primary">MariaDB</span>
                </button>

                <button
                  type="button"
                  onClick={() => onOpenOracleDialog?.()}
                  className="flex items-center gap-6 rounded-control border border-line/80 bg-canvas px-8 py-6 text-left transition-[color,background-color,border-color,opacity,transform] hover:border-red-500/50 hover:bg-red-500/10 hover:text-primary"
                >
                  <OracleIcon className="size-14 shrink-0" />
                  <span className="truncate text-[11px] font-medium text-primary">Oracle DB</span>
                </button>

                <button
                  type="button"
                  onClick={() => onOpenMssqlDialog?.()}
                  className="flex items-center gap-6 rounded-control border border-line/80 bg-canvas px-8 py-6 text-left transition-[color,background-color,border-color,opacity,transform] hover:border-[#CC292B]/50 hover:bg-[#CC292B]/10 hover:text-primary"
                >
                  <MssqlIcon className="size-14 shrink-0" />
                  <span className="truncate text-[11px] font-medium text-primary">SQL Server</span>
                </button>

                <button
                  type="button"
                  onClick={() => onOpenCouchbaseDialog?.()}
                  className="flex items-center gap-6 rounded-control border border-line/80 bg-canvas px-8 py-6 text-left transition-[color,background-color,border-color,opacity,transform] hover:border-amber-500/50 hover:bg-amber-500/10 hover:text-primary"
                >
                  <CouchbaseIcon className="size-14 shrink-0" />
                  <span className="truncate text-[11px] font-medium text-primary">Couchbase</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div id="database-connections-tree">
            <div className="space-y-2 px-6 pb-6">
              {visibleConnections.map((conn) => {
                const isSelected = conn.id === selectedDatabaseId;
                const isExpanded = expandedDatabaseIds.includes(conn.id);
                const currentSchema = schemaCache[conn.id];
                const isLoading = Boolean(loadingSchemas[conn.id]);
                const error = schemaErrors[conn.id];
                const tables = filteredTables(currentSchema?.tables ?? []);

                const isPg = conn.engine === "postgres";
                const isOra = conn.engine === "oracle";
                const isMy = conn.engine === "mysql";
                const isMaria = conn.engine === "mariadb";
                const isMssql = conn.engine === "mssql";
                const subtitle = isPg
                  ? (conn.postgres?.database ?? "postgres")
                  : isOra
                    ? (conn.oracle?.serviceName ?? "ORCL")
                    : isMy
                      ? (conn.mysql?.database ?? "mysql")
                      : isMaria
                        ? (conn.mariadb?.database ?? "mariadb")
                        : isMssql
                          ? (conn.mssql?.database ?? "master")
                          : (conn.couchbase?.bucket ?? "default");

                const badgeText = isPg
                  ? conn.postgres?.readonly
                    ? "RO"
                    : "PGSQL"
                  : isOra
                    ? conn.oracle?.readonly
                      ? "RO"
                      : "PL/SQL"
                    : isMy
                      ? conn.mysql?.readonly
                        ? "RO"
                        : "MYSQL"
                      : isMaria
                        ? conn.mariadb?.readonly
                          ? "RO"
                          : "MARIA"
                        : isMssql
                          ? conn.mssql?.readonly
                            ? "RO"
                            : "MSSQL"
                          : conn.couchbase?.readonly
                            ? "RO"
                            : "N1QL";

                const badgeClass = isPg
                  ? "bg-blue-500/15 text-blue-400"
                  : isOra
                    ? "bg-red-500/15 text-red-400"
                    : isMy
                      ? "bg-[#00758F]/15 text-cyan-400"
                      : isMaria
                        ? "bg-teal-500/15 text-teal-400"
                        : isMssql
                          ? "bg-red-500/15 text-red-400"
                          : "bg-amber-500/15 text-amber-400";

                return (
                  <div key={conn.id} className="relative">
                    <div
                      className={`group flex h-28 items-center gap-4 rounded-control px-4 transition-colors ${
                        isSelected
                          ? "bg-subtle text-primary font-medium"
                          : "text-secondary hover:bg-subtle/60 hover:text-primary"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleDatabase(conn.id)}
                        aria-label={`${isExpanded ? "Collapse" : "Expand"} ${conn.name}`}
                        aria-expanded={isExpanded}
                        className="inline-flex size-20 shrink-0 items-center justify-center rounded-control text-secondary/70 hover:bg-canvas hover:text-primary focus-visible:outline-2 focus-visible:outline-line-focus"
                      >
                        <ChevronDown
                          className={`size-12 transition-transform duration-150 ${
                            isExpanded ? "" : "-rotate-90"
                          }`}
                          aria-hidden="true"
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectDatabase(conn.id)}
                        className="flex min-w-0 flex-1 items-center gap-6 text-left"
                        title={`Use ${conn.name} (${subtitle})`}
                      >
                        {isPg ? (
                          <PostgresIcon className="size-15 shrink-0" />
                        ) : isOra ? (
                          <OracleIcon className="size-15 shrink-0" />
                        ) : isMy ? (
                          <MysqlIcon className="size-15 shrink-0" />
                        ) : isMaria ? (
                          <MariadbIcon className="size-15 shrink-0" />
                        ) : isMssql ? (
                          <MssqlIcon className="size-15 shrink-0" />
                        ) : (
                          <CouchbaseIcon className="size-15 shrink-0" />
                        )}
                        <span className="truncate text-[11px] font-medium">{conn.name}</span>
                        <span
                          className={`shrink-0 rounded px-3 py-0.5 font-mono text-[8px] font-semibold ${badgeClass}`}
                        >
                          {badgeText}
                        </span>
                        {conn.visibility === "team" && (
                          <span
                            className="inline-flex items-center gap-2 rounded bg-cyan-500/15 px-3 py-0.5 font-mono text-[8px] font-semibold text-cyan-400"
                            title={
                              conn.isOwner === false
                                ? "Shared by teammate (read-only)"
                                : "Shared with team"
                            }
                          >
                            <Users className="size-8" />
                            {conn.isOwner === false ? "RO" : "SHARED"}
                          </span>
                        )}
                      </button>

                      <div className="flex shrink-0 items-center gap-2 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void loadSchema(conn.id, true);
                          }}
                          className="inline-flex size-20 shrink-0 items-center justify-center rounded-control text-secondary/70 hover:bg-canvas hover:text-primary"
                          title="Refresh schema"
                          aria-label={`Refresh schema for ${conn.name}`}
                        >
                          <RefreshCw className="size-11" aria-hidden="true" />
                        </button>

                        {conn.isOwner !== false && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConnectionToShare(conn);
                            }}
                            className="inline-flex size-20 shrink-0 items-center justify-center rounded-control text-secondary/70 hover:bg-canvas hover:text-cyan-400"
                            title={`Share connection ${conn.name}`}
                            aria-label={`Share connection ${conn.name}`}
                          >
                            <Users className="size-12" aria-hidden="true" />
                          </button>
                        )}

                        {conn.isOwner !== false && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (isPg) {
                                onOpenPostgresDialog?.(conn);
                              } else if (isOra) {
                                onOpenOracleDialog?.(conn);
                              } else if (isMy) {
                                onOpenMysqlDialog?.(conn);
                              } else if (isMaria) {
                                onOpenMariadbDialog?.(conn);
                              } else if (isMssql) {
                                onOpenMssqlDialog?.(conn);
                              } else {
                                onOpenCouchbaseDialog?.(conn);
                              }
                            }}
                            className="inline-flex size-20 shrink-0 items-center justify-center rounded-control text-secondary/70 hover:bg-canvas hover:text-primary"
                            title={`Edit connection ${conn.name}`}
                            aria-label={`Edit connection ${conn.name}`}
                          >
                            <Pencil className="size-12" aria-hidden="true" />
                          </button>
                        )}

                        {conn.isOwner !== false && onDeleteConnection && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConnectionToDelete(conn);
                            }}
                            className="inline-flex size-20 shrink-0 items-center justify-center rounded-control text-secondary/70 hover:bg-canvas hover:text-red-500"
                            title={`Delete connection ${conn.name}`}
                            aria-label={`Delete connection ${conn.name}`}
                          >
                            <Trash2 className="size-12" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>

                    {isExpanded ? (
                      <div className="ml-14 border-l border-line/40 pl-6 py-2">
                        {error ? (
                          <div className="px-8 py-4">
                            <p role="alert" className="text-[11px] leading-relaxed text-red-500">
                              {error}
                            </p>
                            <button
                              type="button"
                              onClick={() => void loadSchema(conn.id, true)}
                              className="mt-2 text-[11px] text-secondary underline underline-offset-2 hover:text-primary"
                            >
                              Retry
                            </button>
                          </div>
                        ) : null}
                        {isLoading && !currentSchema ? (
                          <p className="px-8 py-4 text-[11px] text-secondary/60">
                            Loading collections…
                          </p>
                        ) : null}
                        {!isLoading && !error && currentSchema && tables.length === 0 ? (
                          <p className="px-8 py-4 text-[11px] text-secondary/60">
                            {searchTerm
                              ? "No matching collections."
                              : "No collections in this cluster."}
                          </p>
                        ) : null}
                        {!error
                          ? tables.map((table) => renderTableTreeItem(conn.id, isSelected, table))
                          : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col border-r border-line bg-canvas">
      {/* JetBrains Style Toolbar & Filter */}
      <div className="shrink-0 border-b border-line p-6">
        <div className="flex items-center gap-4">
          <div className="relative flex-1">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-8 top-1/2 size-12 -translate-y-1/2 text-secondary/60"
            />
            <input
              type="search"
              value={filter}
              onChange={(event) => {
                setFilter(event.target.value);
                setDatabaseLimit(INITIAL_TREE_ITEMS);
                setTableLimits({});
              }}
              placeholder="Filter databases, tables, columns…"
              className="h-28 w-full rounded-control border border-line bg-field pl-26 pr-22 text-[11px] text-primary outline-none placeholder:text-secondary/50 focus:border-line-focus focus:ring-1 focus:ring-line-focus"
            />
            {filter ? (
              <button
                type="button"
                onClick={() => setFilter("")}
                className="absolute right-6 top-1/2 -translate-y-1/2 text-secondary/60 hover:text-primary"
                title="Clear filter"
              >
                <X className="size-11" />
              </button>
            ) : null}
          </div>

          {/* Quick Toolbar Action Buttons */}
          <div className="flex items-center gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger
                className="inline-flex size-28 shrink-0 items-center justify-center rounded-control border border-line bg-subtle/40 text-secondary transition-colors hover:bg-subtle hover:text-primary focus-visible:outline-2 focus-visible:outline-line-focus"
                title="Add Data Source or Workbook"
              >
                <Plus className="size-14" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-190 p-4">
                <DropdownMenuLabel className="px-8 py-4 text-[11px] font-semibold uppercase tracking-wider text-secondary/70">
                  New Object
                </DropdownMenuLabel>
                <DropdownMenuItem
                  onClick={onCreateWorkbook}
                  className="flex items-center gap-8 px-8 py-6 text-[11px] cursor-pointer"
                >
                  <FileCode2 className="size-14 text-indigo-400 shrink-0" />
                  <span>New Query Tab</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={onOpenAttachDialog}
                  className="flex items-center gap-8 px-8 py-6 text-[11px] cursor-pointer"
                >
                  <SqliteIcon className="size-14 shrink-0" />
                  <span>Attach SQLite Database…</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={onOpenDropzoneDialog}
                  className="flex items-center gap-8 px-8 py-6 text-[11px] cursor-pointer"
                >
                  <Zap className="size-14 text-indigo-400 shrink-0" />
                  <span>In-Browser File (RAM)…</span>
                </DropdownMenuItem>

                <DropdownMenuSeparator className="my-4 bg-line" />
                <DropdownMenuLabel className="px-8 py-4 text-[11px] font-semibold uppercase tracking-wider text-secondary/70">
                  Data Sources
                </DropdownMenuLabel>
                <DropdownMenuItem
                  onClick={() => onOpenPostgresDialog?.()}
                  className="flex items-center gap-8 px-8 py-6 text-[11px] cursor-pointer"
                >
                  <PostgresqlIcon className="size-14 shrink-0" />
                  <span>PostgreSQL…</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => onOpenMysqlDialog?.()}
                  className="flex items-center gap-8 px-8 py-6 text-[11px] cursor-pointer"
                >
                  <MysqlIcon className="size-14 shrink-0" />
                  <span>MySQL…</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => onOpenMariadbDialog?.()}
                  className="flex items-center gap-8 px-8 py-6 text-[11px] cursor-pointer"
                >
                  <MariadbIcon className="size-14 shrink-0" />
                  <span>MariaDB…</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => onOpenMssqlDialog?.()}
                  className="flex items-center gap-8 px-8 py-6 text-[11px] cursor-pointer"
                >
                  <MssqlIcon className="size-14 shrink-0" />
                  <span>SQL Server…</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => onOpenOracleDialog?.()}
                  className="flex items-center gap-8 px-8 py-6 text-[11px] cursor-pointer"
                >
                  <OracleIcon className="size-14 shrink-0" />
                  <span>Oracle DB…</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => onOpenCouchbaseDialog?.()}
                  className="flex items-center gap-8 px-8 py-6 text-[11px] cursor-pointer"
                >
                  <CouchbaseIcon className="size-14 shrink-0" />
                  <span>Couchbase Server…</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            <button
              type="button"
              onClick={handleCollapseAll}
              className="inline-flex size-28 shrink-0 items-center justify-center rounded-control border border-line bg-subtle/40 text-secondary transition-colors hover:bg-subtle hover:text-primary focus-visible:outline-2 focus-visible:outline-line-focus"
              title="Collapse all database items"
            >
              <FoldVertical className="size-13" />
            </button>

            <button
              type="button"
              onClick={() => void handleRefresh()}
              className="inline-flex size-28 shrink-0 items-center justify-center rounded-control border border-line bg-subtle/40 text-secondary transition-colors hover:bg-subtle hover:text-primary focus-visible:outline-2 focus-visible:outline-line-focus"
              title="Refresh database structure"
            >
              <RefreshCw className={`size-13 ${isRefreshing ? "animate-spin text-primary" : ""}`} />
            </button>
          </div>
        </div>
      </div>

      {/* JetBrains Style Storage Quota Meter */}
      {storageQuota
        ? (() => {
            const quotaBytes = storageQuota.quotaMb ? storageQuota.quotaMb * 1024 * 1024 : null;
            const usedBytes = storageQuota.usedBytes ?? storageQuota.usedMb * 1024 * 1024;
            const percent = quotaBytes
              ? Math.min(100, Math.round((usedBytes / quotaBytes) * 100))
              : 0;
            const isExceeded = quotaBytes !== null && usedBytes >= quotaBytes;
            const isWarning = quotaBytes !== null && usedBytes >= quotaBytes * 0.8;
            return (
              <div
                className="group/quota flex items-center justify-between border-b border-line bg-subtle/25 px-10 py-5 text-[11px] text-secondary"
                title="Personal database storage quota"
              >
                <div className="flex min-w-0 items-center gap-6">
                  <HardDrive className="size-12 shrink-0 text-secondary/70" />
                  <span className="font-mono truncate">
                    {formatBytes(usedBytes)}
                    {quotaBytes ? ` / ${formatBytes(quotaBytes)}` : ""}
                  </span>
                  {quotaBytes ? (
                    <div className="h-4 w-40 overflow-hidden rounded-full bg-line/80">
                      <div
                        className={`h-full transition-[color,background-color,border-color,opacity,transform] duration-300 ${
                          isExceeded ? "bg-red-500" : isWarning ? "bg-amber-500" : "bg-indigo-500"
                        }`}
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                  ) : null}
                </div>
                {onOpenStorageManager && (
                  <button
                    type="button"
                    onClick={onOpenStorageManager}
                    className="shrink-0 text-[11px] font-medium text-secondary hover:text-primary hover:underline"
                  >
                    Manage
                  </button>
                )}
              </div>
            );
          })()
        : null}

      {/* Delete Database Confirmation Modal */}
      {databaseToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-16 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-lg border border-line bg-canvas p-16 shadow-2xl">
            <div className="flex items-center gap-8 text-red-500">
              <AlertTriangle className="size-16 shrink-0" />
              <h3 className="text-sm font-semibold text-primary">Delete Database</h3>
            </div>
            <p className="mt-8 text-[12px] leading-relaxed text-secondary">
              Are you sure you want to permanently delete database{" "}
              <strong className="text-primary font-mono">{databaseToDelete.name}</strong>? All
              tables, stored rows, and saved query scripts inside this database will be completely
              erased.
            </p>
            {databaseToDelete.sizeBytes ? (
              <p className="mt-6 text-[11px] text-secondary/80 font-mono">
                Storage to free up: {formatBytes(databaseToDelete.sizeBytes)}
              </p>
            ) : null}
            <div className="mt-16 flex items-center justify-end gap-8">
              <button
                type="button"
                disabled={deletingDb}
                onClick={() => setDatabaseToDelete(null)}
                className="rounded-control border border-line px-10 py-5 text-[11px] font-medium text-secondary hover:bg-subtle"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingDb}
                onClick={async () => {
                  if (!onDeleteDatabase) return;
                  setDeletingDb(true);
                  try {
                    await onDeleteDatabase(databaseToDelete.id);
                    setDatabaseToDelete(null);
                  } catch (err: unknown) {
                    console.error("Delete failed:", err);
                  } finally {
                    setDeletingDb(false);
                  }
                }}
                className="flex items-center gap-4 rounded-control border border-red-500/50 bg-red-600 px-10 py-5 text-[11px] font-medium text-white shadow-xs hover:bg-red-700 active:bg-red-800 disabled:opacity-50"
              >
                {deletingDb ? "Deleting…" : "Delete Database"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Connection Confirmation Modal */}
      {connectionToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-16 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-lg border border-line bg-canvas p-16 shadow-2xl">
            <div className="flex items-center gap-8 text-red-500">
              <AlertTriangle className="size-16 shrink-0" />
              <h3 className="text-sm font-semibold text-primary">Delete Connection</h3>
            </div>
            <p className="mt-8 text-[12px] leading-relaxed text-secondary">
              Are you sure you want to remove the connection to{" "}
              <strong className="text-primary font-mono">{connectionToDelete.name}</strong>? This
              will remove the connection profile. Remote database data will not be affected.
            </p>
            <div className="mt-16 flex items-center justify-end gap-8">
              <button
                type="button"
                disabled={deletingConn}
                onClick={() => setConnectionToDelete(null)}
                className="rounded-control border border-line px-10 py-5 text-[11px] font-medium text-secondary hover:bg-subtle"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingConn}
                onClick={async () => {
                  if (!onDeleteConnection) return;
                  setDeletingConn(true);
                  try {
                    await onDeleteConnection(connectionToDelete.id);
                    setConnectionToDelete(null);
                  } catch (err: unknown) {
                    console.error("Delete connection failed:", err);
                  } finally {
                    setDeletingConn(false);
                  }
                }}
                className="flex items-center gap-4 rounded-control border border-red-500/50 bg-red-600 px-10 py-5 text-[11px] font-medium text-white shadow-xs hover:bg-red-700 active:bg-red-800 disabled:opacity-50"
              >
                {deletingConn ? "Removing…" : "Remove Connection"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Tree Content Area with Resizable Bottom Table Details */}
      {selectedTable ? (
        <ResizablePanelGroup
          id="workbook-explorer-stack"
          orientation="vertical"
          resizeTargetMinimumSize={{ coarse: 28, fine: 14 }}
          className="min-h-0 flex-1"
        >
          <ResizablePanel id="workbook-object-tree" defaultSize="62%" minSize="30%">
            <OverlayScrollArea className="h-full">{explorerTree}</OverlayScrollArea>
          </ResizablePanel>
          <ResizableHandle withHandle />
          <ResizablePanel id="workbook-table-summary" defaultSize="38%" minSize="22%">
            <TableSummaryPanel
              table={selectedTable}
              onPreviewTable={(table) => onPreviewTable(table, selectedDatabaseId ?? undefined)}
              onCountTable={(table) => onCountTable(table, selectedDatabaseId ?? undefined)}
              onPickColumn={(table, col) =>
                onPickColumn(table, col, selectedDatabaseId ?? undefined)
              }
            />
          </ResizablePanel>
        </ResizablePanelGroup>
      ) : (
        <OverlayScrollArea className="flex-1">{explorerTree}</OverlayScrollArea>
      )}

      {connectionToShare && (
        <ShareConnectionDialog
          isOpen={Boolean(connectionToShare)}
          connection={connectionToShare}
          onOpenChange={(open) => !open && setConnectionToShare(null)}
          onSaved={(updated) => {
            onConnectionChanged?.(updated);
            setConnectionToShare(null);
          }}
        />
      )}
    </div>
  );
}
