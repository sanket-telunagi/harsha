import {
  Check as IconCheck,
  ChevronDown as IconChevronDown,
  Database as IconDatabase,
  Hash as IconHash,
  Lock as IconLock,
  Plus as IconPlus,
  RefreshCw as IconRefresh,
  Table as IconTable,
} from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useServerChanges } from "@/api/live-sync";
import { Button } from "@/components/ui/button";
import { CardGridSkeleton, TableSkeleton } from "@/components/ui/skeleton";
import {
  UiSdkMenu,
  UiSdkMenuContent,
  UiSdkMenuItem,
  UiSdkMenuSeparator,
  UiSdkMenuTrigger,
} from "@/components/ui-sdk/menu";
import { toast } from "@/components/ui/toast";
import { getSessionResetGeneration, registerSessionResetHandler } from "@/features/auth";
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
  const [loadingTableId, setLoadingTableId] = useState<string | null>(null);
  const [serverTableIds, setServerTableIds] = useState<Set<string>>(() => new Set());
  const [serverSyncVersion, setServerSyncVersion] = useState(0);
  const resetGenRef = useRef(getSessionResetGeneration());
  const saveTimers = useRef(new Map<string, number>());
  const pendingSaves = useRef(new Map<string, UserTable>());
  const tableSaveQueue = useRef(new TableSaveQueue());
  const serverTableRefs = useRef(new Set<string>());
  const serverVersionsRef = useRef(new Map<string, string>());
  const inflightTableLoads = useRef(new Map<string, Promise<void>>());
  const localDatasetCache = useRef(new Map<string, GeneratedDataset>());
  const serverDatasetIds = useRef(new Set<string>());
  const datasetLoadStarted = useRef(false);

  const persistTable = useCallback((table: UserTable) => {
    if (table.rowsLoaded === false) {
      return Promise.resolve();
    }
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

  const fetchTableFull = useCallback(async (tableId: string) => {
    if (!tableId) return;
    const existing = inflightTableLoads.current.get(tableId);
    if (existing) return existing;

    const promise = (async () => {
      setLoadingTableId(tableId);
      try {
        const fullSpec = await tablesApi.get(tableId);
        const mapped = pendingSaves.current.get(fullSpec.id) ?? fromServerTable(fullSpec, { rowsLoaded: true });
        setTables((prev) =>
          prev.map((t) => (t.id === mapped.id ? mapped : t)),
        );
      } catch (error) {
        console.error(`Failed to load rows for table "${tableId}"`, error);
      } finally {
        inflightTableLoads.current.delete(tableId);
        setLoadingTableId((curr) => (curr === tableId ? null : curr));
      }
    })();

    inflightTableLoads.current.set(tableId, promise);
    return promise;
  }, []);

  const syncFromServer = useCallback(async (showToast = false) => {
    setSyncing(true);
    try {
      const serverList = await tablesApi.list({ includeRows: false });
      const currentServerRefs = new Set(
        serverList.flatMap((table) => [table.id, table.name.toLowerCase()]),
      );
      const nextServerIds = new Set(serverList.map((table) => table.id));
      const previousServerRefs = serverTableRefs.current;

      setTables((prev) => {
        const prevById = new Map(prev.map((t) => [t.id, t]));
        const mapped = serverList.map((item) => {
          const pending = pendingSaves.current.get(item.id);
          if (pending) return pending;
          const prevTable = prevById.get(item.id);
          const itemUpdatedIso = new Date(item.updated_at).toISOString();
          const canReuseLoadedRows =
            prevTable?.rowsLoaded &&
            prevTable.updatedAt === itemUpdatedIso &&
            (item.row_count === undefined || prevTable.rows.length === item.row_count);
          if (canReuseLoadedRows) {
            return prevTable;
          }
          const shell = fromServerTable(item, { rowsLoaded: (item.row_count ?? 0) === 0 });
          if (prevTable?.rowsLoaded && prevTable.rows.length > 0 && shell.rows.length === 0) {
            return { ...shell, rows: prevTable.rows, rowsLoaded: false };
          }
          return shell;
        });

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
      const nextVersions = new Map(
        serverList.map((t) => [t.id, `${t.updated_at}:${t.row_count ?? 0}`]),
      );
      const hadPreviousSync = serverVersionsRef.current.size > 0;
      const anyTableChanged =
        hadPreviousSync &&
        (nextVersions.size !== serverVersionsRef.current.size ||
          serverList.some(
            (t) => serverVersionsRef.current.get(t.id) !== nextVersions.get(t.id),
          ));
      serverVersionsRef.current = nextVersions;
      serverTableRefs.current = currentServerRefs;
      setServerTableIds(nextServerIds);
      if (showToast || anyTableChanged) {
        setServerSyncVersion((v) => v + 1);
      }

      if (showToast) {
        toast.success(`Synced ${serverList.length} server table(s)`);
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
    return registerSessionResetHandler(() => {
      resetGenRef.current = getSessionResetGeneration();
      for (const timer of saveTimers.current.values()) window.clearTimeout(timer);
      saveTimers.current.clear();
      pendingSaves.current.clear();
      inflightTableLoads.current.clear();
      localDatasetCache.current.clear();
      serverDatasetIds.current.clear();
      serverTableRefs.current.clear();
      serverVersionsRef.current.clear();
      datasetLoadStarted.current = false;
      setTables([]);
      setDatasets([]);
      setActiveDataset(null);
      setActiveId("");
      setServerTableIds(new Set());
    });
  }, []);

  useEffect(() => {
    const scheduledGen = resetGenRef.current;
    const timer = window.setTimeout(() => {
      if (getSessionResetGeneration() !== scheduledGen) return;
      // Only cache local-only (unsynced) tables in localStorage; server tables live in SQLite.
      const localOnly = tables.filter((t) => !serverTableIds.has(t.id));
      saveStoredTables(localOnly);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [tables, serverTableIds]);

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
    const prevTable = tables.find((t) => t.id === updated.id);
    const metaOnly =
      serverTableRefs.current.has(updated.id) &&
      (updated.rowsLoaded === false || updated.rows === prevTable?.rows);
    setTables((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    if (metaOnly && prevTable) {
      const colsChanged = updated.columns !== prevTable.columns;
      const viewsChanged = updated.views !== prevTable.views;
      const otherChanged =
        updated.name !== prevTable.name ||
        updated.description !== prevTable.description ||
        updated.primaryKeyColumn !== prevTable.primaryKeyColumn ||
        updated.schemaMode !== prevTable.schemaMode ||
        updated.activeViewId !== prevTable.activeViewId ||
        updated.icon !== prevTable.icon ||
        updated.cover !== prevTable.cover ||
        updated.isFavorite !== prevTable.isFavorite ||
        updated.locked !== prevTable.locked ||
        updated.blocks !== prevTable.blocks;

      if (colsChanged && !viewsChanged && !otherChanged) {
        if (updated.columns.length === prevTable.columns.length + 1) {
          const prevIds = new Set(prevTable.columns.map((c) => c.id));
          const added = updated.columns.find((c) => !prevIds.has(c.id));
          if (added) {
            void tablesApi.addColumn(updated.id, added).catch((error) => {
              console.error("Failed to add table column", error);
            });
            return;
          }
        } else if (updated.columns.length === prevTable.columns.length - 1) {
          const nextIds = new Set(updated.columns.map((c) => c.id));
          const removed = prevTable.columns.find((c) => !nextIds.has(c.id));
          if (removed) {
            void tablesApi.deleteColumn(updated.id, removed.id).catch((error) => {
              console.error("Failed to delete table column", error);
            });
            return;
          }
        } else if (updated.columns.length === prevTable.columns.length) {
          const diffs = updated.columns.filter((c, i) => {
            const p = prevTable.columns[i];
            return !p || c.id !== p.id || c !== p;
          });
          if (diffs.length === 1 && updated.columns.every((c, i) => c.id === prevTable.columns[i]?.id)) {
            const col = diffs[0]!;
            void tablesApi.patchColumn(updated.id, col.id, col).catch((error) => {
              console.error("Failed to patch table column", error);
            });
            return;
          }
          if (
            updated.columns.every((c) => prevTable.columns.some((p) => p.id === c.id))
          ) {
            void tablesApi
              .reorderColumns(
                updated.id,
                updated.columns.map((c) => c.id),
              )
              .catch((error) => {
                console.error("Failed to reorder table columns", error);
              });
            return;
          }
        }
      }

      if (viewsChanged && !colsChanged && !otherChanged) {
        if (updated.views.length === prevTable.views.length) {
          const changedViews = updated.views.filter((v, i) => v !== prevTable.views[i]);
          if (changedViews.length === 1) {
            const nextV = changedViews[0]!;
            void tablesApi.patchView(updated.id, nextV.id, nextV).catch((error) => {
              console.error("Failed to patch table view", error);
            });
            return;
          }
        }
      }

      void tablesApi.updateMeta(updated.id, updated).catch((error) => {
        console.error("Failed to save table metadata", error);
      });
      return;
    }
    if (metaOnly) {
      void tablesApi.updateMeta(updated.id, updated).catch((error) => {
        console.error("Failed to save table metadata", error);
      });
      return;
    }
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

  const navigationLeft = (
    <div className="flex min-w-0 shrink-0 items-center gap-6 text-caption text-secondary">
      <UiSdkMenu>
        <UiSdkMenuTrigger
          title={currentTable?.description || "Private Database"}
          className="flex h-26 max-w-[190px] items-center gap-5 rounded-md px-7 font-medium text-primary hover:bg-subtle outline-none transition-colors border border-transparent hover:border-line cursor-pointer"
        >
          <IconLock className="size-12 shrink-0 text-secondary/75" />
          <span className="truncate text-[12px] font-semibold">
            {currentTable ? currentTable.name : "No Table"}
          </span>
          <IconChevronDown className="size-12 text-secondary opacity-70 shrink-0" />
        </UiSdkMenuTrigger>
        <UiSdkMenuContent align="start" className="w-[240px] p-4">
          <div className="px-8 py-4 text-caption font-medium text-secondary">
            Tables
          </div>
          {tables.map((t) => (
            <UiSdkMenuItem
              key={t.id}
              onSelect={() => {
                handleSelectTable(t.id);
                setActiveTab("tables");
                setActiveDataset(null);
              }}
              className="flex items-center justify-between gap-8 py-5 cursor-pointer"
            >
              <span className="truncate text-caption font-medium text-primary">{t.name}</span>
              {t.id === currentTable?.id && (
                <IconCheck className="size-13 text-[#2383e2] shrink-0" />
              )}
            </UiSdkMenuItem>
          ))}
          {tables.length === 0 && (
            <div className="px-8 py-6 text-caption text-secondary text-center">No tables yet</div>
          )}
          <UiSdkMenuSeparator />
          <UiSdkMenuItem
            onSelect={() => setCreateDialogOpen(true)}
            className="gap-6 py-5 cursor-pointer text-caption text-primary"
          >
            <IconPlus className="size-13" />
            <span>Create Table...</span>
          </UiSdkMenuItem>
        </UiSdkMenuContent>
      </UiSdkMenu>

      <div className="flex shrink-0 items-center gap-2 rounded-lg border border-line/60 bg-subtle/80 p-2">
        <button
          type="button"
          onClick={() => {
            setActiveTab("tables");
            setActiveDataset(null);
          }}
          className={`flex items-center gap-4 rounded-md px-6 py-1.5 text-[12px] transition-[color,background-color,border-color,opacity,transform] cursor-pointer ${
            activeTab === "tables"
              ? "bg-canvas text-primary font-semibold border border-line/60"
              : "text-secondary hover:text-primary"
          }`}
        >
          <IconTable className="size-12 shrink-0" />
          <span>Tables</span>
          <span className="rounded-full pastel-pill-cyan px-4 py-0 text-[11px] font-semibold">
            {tables.length}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("sequences")}
          className={`flex items-center gap-4 rounded-md px-6 py-1.5 text-[12px] transition-[color,background-color,border-color,opacity,transform] cursor-pointer ${
            activeTab === "sequences"
              ? "bg-canvas text-primary font-semibold border border-line/60"
              : "text-secondary hover:text-primary"
          }`}
        >
          <IconHash className="size-12 shrink-0" />
          <span>Sequences</span>
        </button>
        <button
          type="button"
          onClick={openDatasets}
          className={`flex items-center gap-4 rounded-md px-6 py-1.5 text-[12px] transition-[color,background-color,border-color,opacity,transform] cursor-pointer ${
            activeTab === "datasets"
              ? "bg-canvas text-primary font-semibold border border-line/60"
              : "text-secondary hover:text-primary"
          }`}
        >
          <IconDatabase className="size-12 shrink-0" />
          <span>Datasets</span>
          <span className="rounded-full pastel-pill-lavender px-4 py-0 text-[11px] font-semibold">
            {datasetsLoaded ? datasets.length : "—"}
          </span>
        </button>
      </div>
    </div>
  );

  const syncAction = (
    <button
      type="button"
      onClick={handleManualSync}
      disabled={syncing}
      className="inline-flex size-26 items-center justify-center rounded-md text-secondary hover:bg-[var(--notion-hover)] hover:text-primary transition-colors cursor-pointer shrink-0"
      title="Sync captured tables from server"
      aria-label="Sync tables"
    >
      <IconRefresh className={`size-13 ${syncing ? "animate-spin" : ""}`} />
    </button>
  );

  const showUnifiedTableToolbar = activeTab === "tables" && Boolean(currentTable);

  return (
    <AppLayout flush wide>
      <div className="flex h-[calc(100dvh-40px)] flex-col bg-canvas text-primary font-sans antialiased overflow-hidden">
        {!showUnifiedTableToolbar && (
          <header className="flex h-40 shrink-0 items-center justify-between border-b border-line bg-canvas px-12 select-none">
            {navigationLeft}
            <div className="ml-8 flex shrink-0 items-center">{syncAction}</div>
          </header>
        )}

        {/* Content Body */}
        <div className="flex-1 flex flex-col overflow-hidden min-h-0">
          {activeTab === "sequences" ? (
            <Suspense fallback={<div className="p-16"><TableSkeleton rows={6} cols={4} /></div>}>
              <SequencesPanel />
            </Suspense>
          ) : activeTab === "datasets" ? (
            activeDataset ? (
              <Suspense fallback={<div className="p-16"><TableSkeleton rows={8} cols={5} /></div>}>
                <DatasetViewer
                  dataset={activeDataset}
                  onBack={() => setActiveDataset(null)}
                  onSnapshotToTable={(tableName) => handleSnapshotDataset(activeDataset, tableName)}
                />
              </Suspense>
            ) : (
              <Suspense fallback={<div className="p-16"><CardGridSkeleton count={6} /></div>}>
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
              isServerBacked={serverTableIds.has(currentTable.id)}
              serverSyncVersion={serverSyncVersion}
              isLoadingRows={loadingTableId === currentTable.id && currentTable.rowsLoaded === false}
              onRequestFullTable={(id) => void fetchTableFull(id)}
              onUpdateTable={handleUpdateTable}
              onDeleteTable={handleDeleteTable}
              onDuplicateTable={handleDuplicateTable}
              onCreateTable={handleCreateTable}
              headerLeft={navigationLeft}
              headerRight={syncAction}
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
