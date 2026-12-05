import {
  IconCheck,
  IconChevronDown,
  IconDatabase,
  IconHash,
  IconLock,
  IconPlus,
  IconRefresh,
  IconTable,
} from "@tabler/icons-react";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useServerChanges } from "@/api/live-sync";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toast";
import { AppLayout } from "../../shell/app-layout";
import { CreateTableDialog } from "./components/create-table-dialog";
import { TableWorkspace } from "./components/table-workspace";
import { datasetsApi } from "./datasets-api";
import { TableSaveQueue } from "./lib/table-save-queue";
import {
  getActiveTableId,
  getStoredDatasets,
  getStoredTables,
  saveStoredTables,
  setActiveTableId,
  snapshotDatasetToTable,
} from "./storage";
import { fromServerTable, tablesApi } from "./tables-api";
import type { GeneratedDataset, GeneratedDatasetSummary, UserTable } from "./types";

const DatasetCatalog = lazy(() =>
  import("./components/dataset-catalog").then((module) => ({ default: module.DatasetCatalog })),
);
const DatasetViewer = lazy(() =>
  import("./components/dataset-viewer").then((module) => ({ default: module.DatasetViewer })),
);
const SequencesPanel = lazy(() =>
  import("./components/sequences-panel").then((module) => ({ default: module.SequencesPanel })),
);

function summarizeDataset(dataset: GeneratedDataset): GeneratedDatasetSummary {
  const { columns, rows, ...summary } = dataset;
  return { ...summary, columnCount: columns.length };
}

function mergeDatasetSummaries(
  remote: GeneratedDatasetSummary[],
  local: GeneratedDataset[],
): GeneratedDatasetSummary[] {
  const datasets = new Map(local.map((dataset) => [dataset.id, summarizeDataset(dataset)]));
  for (const dataset of remote) datasets.set(dataset.id, dataset);
  return [...datasets.values()].sort((left, right) =>
    right.producedAt.localeCompare(left.producedAt),
  );
}

export function TablesScreen() {
  const [activeTab, setActiveTab] = useState<"tables" | "datasets" | "sequences">("tables");
  const [tables, setTables] = useState<UserTable[]>(getStoredTables);
  const [datasets, setDatasets] = useState<GeneratedDatasetSummary[]>([]);
  const [datasetsLoaded, setDatasetsLoaded] = useState(false);
  const [datasetsLoading, setDatasetsLoading] = useState(false);
  const [activeTableId, setActiveId] = useState<string>(() => getActiveTableId(tables));
  const [activeDataset, setActiveDataset] = useState<GeneratedDataset | null>(null);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const saveTimers = useRef(new Map<string, number>());
  const pendingSaves = useRef(new Map<string, UserTable>());
  const tableSaveQueue = useRef(new TableSaveQueue());
  const serverTableRefs = useRef(new Set<string>());
  const localDatasetCache = useRef(new Map<string, GeneratedDataset>());
  const serverDatasetIds = useRef(new Set<string>());
  const datasetLoadStarted = useRef(false);

  const persistTable = useCallback((table: UserTable) => {
    return tableSaveQueue.current.enqueue(table.id, async () => {
      try {
        await tablesApi.upsert(table);
      } catch (error) {
        const reason = error instanceof Error ? ` ${error.message}` : "";
        toast.error(`Could not save "${table.name}" to the server.${reason}`);
        console.error("Failed to sync table to server", error);
      }
    });
  }, []);

  const syncFromServer = useCallback(async (showToast = false) => {
    setSyncing(true);
    try {
      const serverList = await tablesApi.list();
      const mapped = serverList.map(
        (item) => pendingSaves.current.get(item.id) ?? fromServerTable(item),
      );
      const currentServerRefs = new Set(
        mapped.flatMap((table) => [table.id, table.name.toLowerCase()]),
      );
      const previousServerRefs = serverTableRefs.current;
      setTables((prev) => {
        const byId = new Map(mapped.map((t) => [t.id, t]));
        const byName = new Map(mapped.map((t) => [t.name.toLowerCase(), t]));
        const localOnly = prev.filter(
          (t) =>
            !byId.has(t.id) &&
            !byName.has(t.name.toLowerCase()) &&
            !previousServerRefs.has(t.id) &&
            !previousServerRefs.has(t.name.toLowerCase()),
        );
        return [...mapped, ...localOnly];
      });
      serverTableRefs.current = currentServerRefs;
      if (showToast) {
        toast.success(`Synced ${mapped.length} server table(s)`);
      }
    } catch (error) {
      console.error("Failed to sync tables from server", error);
      if (showToast) {
        toast.error("Failed to sync tables from server");
      }
    } finally {
      setSyncing(false);
    }
  }, []);

  useEffect(() => {
    void syncFromServer(false);
  }, [syncFromServer]);

  useEffect(() => {
    const timer = window.setTimeout(() => saveStoredTables(tables), 250);
    return () => window.clearTimeout(timer);
  }, [tables]);

  useEffect(
    () => () => {
      for (const timer of saveTimers.current.values()) window.clearTimeout(timer);
      for (const table of pendingSaves.current.values()) {
        void persistTable(table);
      }
    },
    [persistTable],
  );

  const queueTableSave = useCallback(
    (table: UserTable) => {
      pendingSaves.current.set(table.id, table);
      const previous = saveTimers.current.get(table.id);
      if (previous !== undefined) window.clearTimeout(previous);
      const timer = window.setTimeout(() => {
        saveTimers.current.delete(table.id);
        void persistTable(table).finally(() => {
          if (pendingSaves.current.get(table.id) === table) {
            pendingSaves.current.delete(table.id);
          }
        });
      }, 300);
      saveTimers.current.set(table.id, timer);
    },
    [persistTable],
  );

  useServerChanges(["tables"], () => {
    if (activeTab === "tables") void syncFromServer(false);
  });

  const loadDatasetCatalog = useCallback(async (migrateLocal: boolean, notifyError: boolean) => {
    const local = migrateLocal ? getStoredDatasets() : [...localDatasetCache.current.values()];
    for (const dataset of local) localDatasetCache.current.set(dataset.id, dataset);
    setDatasets((current) => mergeDatasetSummaries(current, local));
    setDatasetsLoaded(true);
    setDatasetsLoading(true);
    try {
      let remote = await datasetsApi.list();
      serverDatasetIds.current = new Set(remote.map((dataset) => dataset.id));
      if (migrateLocal) {
        const remoteIds = new Set(remote.map((dataset) => dataset.id));
        for (const dataset of local) {
          if (!remoteIds.has(dataset.id)) {
            await datasetsApi.upsert(dataset);
            remoteIds.add(dataset.id);
            serverDatasetIds.current.add(dataset.id);
          }
          localDatasetCache.current.delete(dataset.id);
        }
        remote = await datasetsApi.list();
        serverDatasetIds.current = new Set(remote.map((dataset) => dataset.id));
      }
      setDatasets(mergeDatasetSummaries(remote, local));
    } catch (error) {
      console.error("Failed to sync generated datasets", error);
      if (notifyError) {
        toast.error(
          "Could not sync generated datasets with the server. Local copies are preserved.",
        );
      }
    } finally {
      setDatasetsLoading(false);
    }
  }, []);

  useServerChanges(["datasets"], () => {
    if (activeTab === "datasets" && !activeDataset) {
      void loadDatasetCatalog(false, false);
    }
  });

  const currentTable = tables.find((t) => t.id === activeTableId) ?? tables[0];

  const handleSelectTable = (id: string) => {
    setActiveId(id);
    setActiveTableId(id);
  };

  const openDatasets = () => {
    setActiveTab("datasets");
    if (datasetLoadStarted.current) return;
    datasetLoadStarted.current = true;
    void loadDatasetCatalog(true, true);
  };

  const handleSelectDataset = async (dataset: GeneratedDatasetSummary) => {
    try {
      const local = localDatasetCache.current.get(dataset.id);
      const full =
        serverDatasetIds.current.has(dataset.id) || !local
          ? await datasetsApi.get(dataset.id)
          : local;
      localDatasetCache.current.set(full.id, full);
      setActiveDataset(full);
    } catch (error) {
      console.error("Failed to load generated dataset", error);
      toast.error(`Could not load "${dataset.name}".`);
    }
  };

  const handleUpdateTable = (updated: UserTable) => {
    setTables((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    queueTableSave(updated);
  };

  const handleDeleteTable = (id: string) => {
    const timer = saveTimers.current.get(id);
    if (timer !== undefined) window.clearTimeout(timer);
    saveTimers.current.delete(id);
    pendingSaves.current.delete(id);
    setTables((prev) => {
      const filtered = prev.filter((t) => t.id !== id);
      if (filtered.length > 0) {
        handleSelectTable(filtered[0]!.id);
      }
      return filtered;
    });
    void tablesApi.delete(id).catch((error: unknown) => {
      toast.error("Could not delete the table from the server.");
      console.error("Failed to delete table from server", error);
    });
  };

  const handleDuplicateTable = (id: string) => {
    const source = tables.find((t) => t.id === id);
    if (!source) return;
    const now = new Date().toISOString();
    const cloned: UserTable = {
      ...source,
      id: `tbl_${Date.now()}`,
      name: `${source.name} (Copy)`,
      createdAt: now,
      updatedAt: now,
      rows: source.rows.map((r, idx) => ({
        ...r,
        id: `row_${Date.now()}_${idx}`,
      })),
    };
    setTables((prev) => [...prev, cloned]);
    handleSelectTable(cloned.id);
    queueTableSave(cloned);
  };

  const handleCreateTable = (newTable: UserTable) => {
    setTables((prev) => [...prev, newTable]);
    handleSelectTable(newTable.id);
    queueTableSave(newTable);
  };

  const handleSnapshotDataset = async (
    dataset: GeneratedDataset | GeneratedDatasetSummary,
    newTableName: string,
  ) => {
    try {
      const full =
        "rows" in dataset && "columns" in dataset
          ? dataset
          : serverDatasetIds.current.has(dataset.id) || !localDatasetCache.current.has(dataset.id)
            ? await datasetsApi.get(dataset.id)
            : localDatasetCache.current.get(dataset.id)!;
      localDatasetCache.current.set(full.id, full);
      const table = snapshotDatasetToTable(full, newTableName);
      setTables((prev) => [...prev, table]);
      handleSelectTable(table.id);
      setActiveTab("tables");
      setActiveDataset(null);
      queueTableSave(table);
    } catch (error) {
      console.error("Failed to create a table snapshot from dataset", error);
      toast.error(`Could not clone "${dataset.name}" to a table.`);
    }
  };

  const handleManualSync = () => {
    void syncFromServer(true);
    if (activeTab === "datasets") {
      datasetLoadStarted.current = true;
      void loadDatasetCatalog(true, true);
    }
  };

  return (
    <AppLayout flush wide>
      <div className="flex h-[calc(100dvh-40px)] flex-col bg-canvas text-primary font-sans antialiased overflow-hidden">
        {/* Top Header / Breadcrumb navigation bar */}
        <header className="flex h-40 shrink-0 items-center justify-between border-b border-line bg-canvas px-16 select-none">
          <div className="flex min-w-0 items-center gap-6 text-caption text-secondary">
            <DropdownMenu>
              <DropdownMenuTrigger className="flex items-center gap-4 rounded-control px-6 py-2 font-medium text-primary hover:bg-subtle outline-none transition-colors border border-transparent hover:border-line cursor-pointer">
                <span className="font-mono text-caption">
                  {currentTable ? currentTable.name.toLowerCase().replace(/\s+/g, "-") : "no-table"}
                </span>
                <IconChevronDown className="size-12 text-secondary opacity-70 shrink-0" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-260 p-4">
                <div className="px-8 py-4 text-eyebrow font-semibold text-secondary uppercase tracking-wider">
                  Tables
                </div>
                {tables.map((t) => (
                  <DropdownMenuItem
                    key={t.id}
                    onClick={() => handleSelectTable(t.id)}
                    className="flex items-center justify-between gap-8 py-4 cursor-pointer"
                  >
                    <span className="truncate text-caption font-medium text-primary">{t.name}</span>
                    {t.id === currentTable?.id && (
                      <IconCheck className="size-13 text-primary shrink-0" />
                    )}
                  </DropdownMenuItem>
                ))}
                {tables.length === 0 && (
                  <div className="px-8 py-6 text-caption text-secondary text-center">
                    No tables yet
                  </div>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => setCreateDialogOpen(true)}
                  className="gap-6 cursor-pointer text-caption text-primary"
                >
                  <IconPlus className="size-13" />
                  <span>Create Table...</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            <span className="mx-2 h-16 w-px shrink-0 bg-line/80" />

            <div className="flex min-w-0 items-center gap-2 overflow-x-auto rounded-xl border border-line/60 bg-subtle/80 p-2">
              <button
                type="button"
                onClick={() => {
                  setActiveTab("tables");
                  setActiveDataset(null);
                }}
                className={`flex items-center gap-5 rounded-lg px-8 py-2 text-caption transition-all cursor-pointer ${
                  activeTab === "tables"
                    ? "bg-canvas text-primary font-semibold shadow-xs border border-line/60"
                    : "text-secondary hover:text-primary"
                }`}
              >
                <IconTable className="size-13 shrink-0" />
                <span>Tables</span>
                <span className="rounded-full pastel-pill-cyan px-5 py-0.5 text-eyebrow font-semibold shadow-2xs">
                  {tables.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("sequences")}
                className={`flex items-center gap-5 rounded-lg px-8 py-2 text-caption transition-all cursor-pointer ${
                  activeTab === "sequences"
                    ? "bg-canvas text-primary font-semibold shadow-xs border border-line/60"
                    : "text-secondary hover:text-primary"
                }`}
              >
                <IconHash className="size-13 shrink-0" />
                <span>Sequences</span>
              </button>
              <button
                type="button"
                onClick={openDatasets}
                className={`flex items-center gap-5 rounded-lg px-8 py-2 text-caption transition-all cursor-pointer ${
                  activeTab === "datasets"
                    ? "bg-canvas text-primary font-semibold shadow-xs border border-line/60"
                    : "text-secondary hover:text-primary"
                }`}
              >
                <IconDatabase className="size-13 shrink-0" />
                <span>Datasets</span>
                <span className="rounded-full pastel-pill-lavender px-5 py-0.5 text-eyebrow font-semibold shadow-2xs">
                  {datasetsLoaded ? datasets.length : "—"}
                </span>
              </button>
            </div>
          </div>

          <div className="ml-8 flex shrink-0 items-center">
            <button
              type="button"
              onClick={handleManualSync}
              disabled={syncing}
              className="inline-flex h-26 items-center gap-4 rounded-control border border-line bg-canvas px-8 text-caption text-secondary hover:bg-subtle hover:text-primary transition-colors cursor-pointer"
              title="Refresh captured tables from server"
            >
              <IconRefresh className={`size-12 ${syncing ? "animate-spin" : ""}`} />
              <span>Sync</span>
            </button>
          </div>
        </header>

        {/* Title & Metadata Section matching reference */}
        {activeTab === "tables" && currentTable && (
          <div className="px-16 pt-12 pb-8 shrink-0">
            {/* Category / Badge: Private Database */}
            <div className="flex items-center gap-4 text-eyebrow font-medium text-secondary mb-2">
              <IconLock className="size-12 text-secondary" />
              <span>Private Database</span>
            </div>

            {/* Big Title */}
            <h1 className="text-brand font-bold tracking-tight text-primary">
              {currentTable.name}
            </h1>

            {/* Subtitle / Description */}
            {currentTable.description && (
              <p className="mt-2 text-caption text-secondary max-w-3xl truncate">
                {currentTable.description}
              </p>
            )}
          </div>
        )}

        {/* Content Body */}
        <div className="flex-1 flex flex-col overflow-hidden min-h-0">
          {activeTab === "sequences" ? (
            <Suspense fallback={<div className="flex-1 animate-pulse bg-subtle/30" />}>
              <SequencesPanel />
            </Suspense>
          ) : activeTab === "datasets" ? (
            activeDataset ? (
              <Suspense fallback={<div className="flex-1 animate-pulse bg-subtle/30" />}>
                <DatasetViewer
                  dataset={activeDataset}
                  onBack={() => setActiveDataset(null)}
                  onSnapshotToTable={(tableName) => handleSnapshotDataset(activeDataset, tableName)}
                />
              </Suspense>
            ) : (
              <Suspense fallback={<div className="flex-1 animate-pulse bg-subtle/30" />}>
                <DatasetCatalog
                  datasets={datasets}
                  loading={datasetsLoading}
                  onSelectDataset={(dataset) => void handleSelectDataset(dataset)}
                  onSnapshotDataset={handleSnapshotDataset}
                />
              </Suspense>
            )
          ) : currentTable ? (
            <TableWorkspace
              tables={tables}
              activeTableId={currentTable.id}
              onUpdateTable={handleUpdateTable}
              onDeleteTable={handleDeleteTable}
              onDuplicateTable={handleDuplicateTable}
              onCreateTable={handleCreateTable}
            />
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-12 text-secondary p-24 text-center">
              <div className="flex size-48 items-center justify-center rounded-control bg-subtle text-secondary">
                <IconTable className="size-24" />
              </div>
              <div className="max-w-320">
                <h3 className="text-label-strong font-semibold text-primary">
                  No table created yet
                </h3>
                <p className="mt-2 text-caption text-secondary">
                  Create your first table to start organizing records, tracking statuses, and making
                  custom tags.
                </p>
              </div>
              <Button onClick={() => setCreateDialogOpen(true)} size="sm">
                <IconPlus className="size-13" data-icon="inline-start" /> Create Table
              </Button>
            </div>
          )}
        </div>

        {/* Dialogs */}
        <CreateTableDialog
          open={createDialogOpen}
          onOpenChange={setCreateDialogOpen}
          onCreate={handleCreateTable}
        />
      </div>
    </AppLayout>
  );
}
export default TablesScreen;
