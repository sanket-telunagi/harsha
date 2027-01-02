import {
  Plus as IconPlus,
} from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { reorderVisibleColumns } from "../lib/column-layout";
import { processTableRows } from "../lib/query-rows";
import { removeTableRows } from "../lib/table-row-operations";
import { fromServerRow, tablesApi } from "../tables-api";
import type {
  TableCellData,
  TableColumn,
  TableFilter,
  TableRow,
  TableSort,
  TableView,
  UserTable,
  ViewLayoutType,
} from "../types";
import { ColumnManagerDialog } from "./column-manager-dialog";
import { CreateTableDialog } from "./create-table-dialog";
import { ExportTableDialog } from "./export-table-dialog";
import { RowDetailDialog } from "./row-detail-dialog";
import { TableGrid } from "./table-grid";
import { getViewportPageSize } from "./table-pagination";
import { TableToolbar } from "./table-toolbar";

const NotionBlockEditor = lazy(() =>
  import("./notion-block-editor").then((module) => ({ default: module.NotionBlockEditor })),
);
const NotionBoardView = lazy(() =>
  import("./notion-board-view").then((module) => ({ default: module.NotionBoardView })),
);
const NotionCalendarView = lazy(() =>
  import("./notion-calendar-view").then((module) => ({ default: module.NotionCalendarView })),
);
const NotionGalleryView = lazy(() =>
  import("./notion-gallery-view").then((module) => ({ default: module.NotionGalleryView })),
);
const NotionListView = lazy(() =>
  import("./notion-list-view").then((module) => ({ default: module.NotionListView })),
);

export interface TableWorkspaceProps {
  tables: UserTable[];
  activeTableId: string;
  onUpdateTable: (table: UserTable) => void;
  onDeleteTable: (id: string) => void;
  onDuplicateTable: (id: string) => void;
  onCreateTable: (table: UserTable) => void;
  headerLeft?: ReactNode;
  headerRight?: ReactNode;
  isLoadingRows?: boolean;
  isServerBacked?: boolean;
  serverSyncVersion?: number;
  onRequestFullTable?: (tableId: string) => void;
}

export function TableWorkspace({
  tables,
  activeTableId,
  onUpdateTable,
  onDeleteTable,
  onDuplicateTable,
  onCreateTable,
  headerLeft,
  headerRight,
  isLoadingRows = false,
  isServerBacked = false,
  serverSyncVersion = 0,
  onRequestFullTable,
}: TableWorkspaceProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [columnDialogOpen, setColumnDialogOpen] = useState(false);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(() => getViewportPageSize());
  const [serverRows, setServerRows] = useState<TableRow[]>([]);
  const [serverTotalRows, setServerTotalRows] = useState(0);
  const [fetchingPage, setFetchingPage] = useState(false);
  const [initialPageLoaded, setInitialPageLoaded] = useState(false);
  const [pageRefreshNonce, setPageRefreshNonce] = useState(0);
  const pageCacheRef = useRef(new Map<string, { rows: TableRow[]; totalRows: number }>());
  const lastSyncVersionRef = useRef(serverSyncVersion);
  const forceRefreshRef = useRef(false);
  const prevQueryKeyRef = useRef<string | null>(null);

  const currentTable = tables.find((t) => t.id === activeTableId) ?? tables[0];

  // Active view
  const activeView = useMemo<TableView>(() => {
    if (!currentTable) {
      return {
        id: "view_default",
        name: "All Records",
        filters: [],
        sorts: [],
        hiddenColumnIds: [],
      };
    }
    const found = currentTable.views?.find((v) => v.id === currentTable.activeViewId);
    return (
      found ??
      currentTable.views?.[0] ?? {
        id: "view_default",
        name: "All Records",
        filters: [],
        sorts: [],
        hiddenColumnIds: [],
      }
    );
  }, [currentTable]);

  const [currentFilters, setCurrentFilters] = useState<TableFilter[]>(activeView.filters);
  const [currentSorts, setCurrentSorts] = useState<TableSort[]>(activeView.sorts);
  const [currentHiddenCols, setCurrentHiddenCols] = useState<string[]>(activeView.hiddenColumnIds);
  const [currentCalculations, setCurrentCalculations] = useState<Record<string, string>>(
    activeView.calculations || {},
  );
  const [wrapCells, setWrapCells] = useState<boolean>(activeView.wrapCells ?? true);
  const [verticalLines, setVerticalLines] = useState<boolean>(activeView.verticalLines ?? true);

  useEffect(() => {
    setCurrentFilters(activeView.filters ?? []);
    setCurrentSorts(activeView.sorts ?? []);
    setCurrentHiddenCols(activeView.hiddenColumnIds ?? []);
    setCurrentCalculations(activeView.calculations ?? {});
    setWrapCells(activeView.wrapCells ?? true);
    setVerticalLines(activeView.verticalLines ?? true);
  }, [currentTable?.id, activeView.id]);

  const activeLayout = activeView.type ?? "table";
  const useServerPagination = Boolean(
    isServerBacked &&
      currentTable &&
      activeLayout !== "board" &&
      activeLayout !== "calendar" &&
      activeLayout !== "page" &&
      currentFilters.length === 0,
  );

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(searchQuery), 180);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const sortKey = useMemo(
    () => currentSorts.map((s) => `${s.columnId}:${s.direction}`).join(","),
    [currentSorts],
  );
  const primarySort = currentSorts[0];

  useEffect(() => {
    setPage(1);
    prevQueryKeyRef.current = `${debouncedSearch}|${sortKey}`;
    const firstKey = currentTable
      ? `${currentTable.id}|1|${pageSize}|${debouncedSearch}|${primarySort?.columnId ?? ""}|${primarySort?.direction ?? "desc"}`
      : "";
    const cached = firstKey ? pageCacheRef.current.get(firstKey) : undefined;
    if (cached) {
      setServerRows(cached.rows);
      setServerTotalRows(cached.totalRows);
      setInitialPageLoaded(true);
    } else {
      setServerRows([]);
      setServerTotalRows(currentTable?.rowCount ?? currentTable?.rows.length ?? 0);
      setInitialPageLoaded(false);
    }
  }, [currentTable?.id]);

  useEffect(() => {
    const qKey = `${debouncedSearch}|${sortKey}`;
    if (prevQueryKeyRef.current === null) {
      prevQueryKeyRef.current = qKey;
      return;
    }
    if (prevQueryKeyRef.current !== qKey) {
      prevQueryKeyRef.current = qKey;
      setPage(1);
    }
  }, [debouncedSearch, sortKey]);

  useEffect(() => {
    if (
      isServerBacked &&
      currentTable &&
      !useServerPagination &&
      currentTable.rowsLoaded === false
    ) {
      onRequestFullTable?.(currentTable.id);
    }
  }, [isServerBacked, currentTable, useServerPagination, onRequestFullTable]);

  useEffect(() => {
    if (lastSyncVersionRef.current !== serverSyncVersion) {
      lastSyncVersionRef.current = serverSyncVersion;
      pageCacheRef.current.clear();
      forceRefreshRef.current = true;
    }
  }, [serverSyncVersion]);

  useEffect(() => {
    if (!useServerPagination || !currentTable) return;
    const cacheKey = `${currentTable.id}|${page}|${pageSize}|${debouncedSearch}|${primarySort?.columnId ?? ""}|${primarySort?.direction ?? "desc"}`;
    if (!forceRefreshRef.current) {
      const cached = pageCacheRef.current.get(cacheKey);
      if (cached) {
        setServerRows(cached.rows);
        setServerTotalRows(cached.totalRows);
        setInitialPageLoaded(true);
        setFetchingPage(false);
        return;
      }
    }
    forceRefreshRef.current = false;

    let cancelled = false;
    setFetchingPage(true);
    void tablesApi
      .getRows(currentTable.id, {
        limit: pageSize,
        offset: (page - 1) * pageSize,
        search: debouncedSearch,
        sortCol: primarySort?.columnId,
        sortDir: primarySort?.direction ?? "desc",
      })
      .then((res) => {
        if (cancelled) return;
        const mapped = res.rows.map((r) => fromServerRow(r));
        pageCacheRef.current.set(cacheKey, { rows: mapped, totalRows: res.total_rows });
        setServerRows(mapped);
        setServerTotalRows(res.total_rows);
        setInitialPageLoaded(true);
      })
      .catch((error) => {
        if (!cancelled) {
          console.error("Failed to load table rows page", error);
        }
      })
      .finally(() => {
        if (!cancelled) setFetchingPage(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    useServerPagination,
    currentTable?.id,
    page,
    pageSize,
    debouncedSearch,
    primarySort?.columnId,
    primarySort?.direction,
    serverSyncVersion,
    pageRefreshNonce,
  ]);

  // Filter & Sort calculation (client mode only; server mode returns pre-filtered/sorted page)
  const processedRows = useMemo(() => {
    if (!currentTable || useServerPagination) return [];
    return processTableRows(
      currentTable.rows,
      currentTable.columns,
      searchQuery,
      currentFilters,
      currentSorts,
    );
  }, [currentTable, useServerPagination, searchQuery, currentFilters, currentSorts]);

  const displayRows = useServerPagination ? serverRows : processedRows;
  const serverPaginationProp = useMemo(
    () =>
      useServerPagination
        ? {
            page,
            pageSize,
            totalItems: serverTotalRows,
            loading: fetchingPage,
            onPageChange: setPage,
            onPageSizeChange: (nextSize: number) => {
              setPageSize(nextSize);
              setPage(1);
            },
          }
        : undefined,
    [useServerPagination, page, pageSize, serverTotalRows, fetchingPage],
  );

  const selectedRow =
    selectedRowId && currentTable
      ? (displayRows.find((row) => row.id === selectedRowId) ??
        currentTable.rows.find((row) => row.id === selectedRowId) ??
        null)
      : null;

  // Sync state when active view or table changes
  const handleSelectView = (viewId: string) => {
    if (!currentTable) return;
    const v = currentTable.views?.find((view) => view.id === viewId);
    if (v) {
      setCurrentFilters(v.filters || []);
      setCurrentSorts(v.sorts || []);
      setCurrentHiddenCols(v.hiddenColumnIds || []);
      setCurrentCalculations(v.calculations || {});
      setWrapCells(v.wrapCells ?? true);
      setVerticalLines(v.verticalLines ?? true);
      onUpdateTable({ ...currentTable, activeViewId: viewId });
    }
  };

  const handleSaveCurrentView = (name: string, layout?: ViewLayoutType) => {
    if (!currentTable) return;
    const newView: TableView = {
      id: `view_${Date.now()}`,
      name,
      type: layout ?? "table",
      filters: [...currentFilters],
      sorts: [...currentSorts],
      hiddenColumnIds: [...currentHiddenCols],
      calculations: { ...currentCalculations },
      wrapCells,
      verticalLines,
    };
    onUpdateTable({
      ...currentTable,
      views: [...(currentTable.views || []), newView],
      activeViewId: newView.id,
    });
  };

  const handleCreateView = (name: string, layout: ViewLayoutType) => {
    handleSaveCurrentView(name, layout);
  };

  const handleDeleteView = (viewId: string) => {
    if (!currentTable) return;
    const updatedViews = (currentTable.views || []).filter((v) => v.id !== viewId);
    const nextViewId = updatedViews[0]?.id ?? "view_default";
    onUpdateTable({
      ...currentTable,
      views: updatedViews,
      activeViewId: nextViewId,
      updatedAt: new Date().toISOString(),
    });
    handleSelectView(nextViewId);
  };

  const handleUpdateView = (patch: Partial<TableView>) => {
    if (!currentTable) return;
    const updatedViews = (currentTable.views || []).map((v) =>
      v.id === activeView.id ? { ...v, ...patch } : v,
    );
    if (isServerBacked) {
      void tablesApi.patchView(currentTable.id, activeView.id, patch).catch(() => {
        onUpdateTable({
          ...currentTable,
          views: updatedViews,
          updatedAt: new Date().toISOString(),
        });
      });
      return;
    }
    onUpdateTable({
      ...currentTable,
      views: updatedViews,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleToggleWrapCells = () => {
    if (!currentTable) return;
    const nextVal = !wrapCells;
    setWrapCells(nextVal);
    handleUpdateView({ wrapCells: nextVal });
  };

  const handleToggleVerticalLines = () => {
    if (!currentTable) return;
    const nextVal = !verticalLines;
    setVerticalLines(nextVal);
    handleUpdateView({ verticalLines: nextVal });
  };

  const handleUpdateRowIcon = (rowId: string, icon: string | undefined) => {
    if (!currentTable) return;
    const nowIso = new Date().toISOString();
    if (useServerPagination) {
      setServerRows((prev) =>
        prev.map((r) => (r.id === rowId ? { ...r, icon, updatedAt: nowIso } : r)),
      );
      void tablesApi
        .updateRow(currentTable.id, rowId, { meta: { icon: icon ?? null } })
        .catch((err) => {
          toast.error(`Could not save icon. ${err instanceof Error ? err.message : ""}`);
        });
      return;
    }
    const updatedRows = currentTable.rows.map((r) =>
      r.id === rowId ? { ...r, icon, updatedAt: nowIso } : r,
    );
    onUpdateTable({ ...currentTable, rows: updatedRows, updatedAt: nowIso });
  };

  const handleUpdateCalculation = (columnId: string, calcKey: string | null) => {
    if (!currentTable) return;
    const nextCalcs = { ...currentCalculations };
    if (!calcKey) {
      delete nextCalcs[columnId];
    } else {
      nextCalcs[columnId] = calcKey;
    }
    setCurrentCalculations(nextCalcs);

    const updatedViews = (currentTable.views || []).map((v) =>
      v.id === activeView.id ? { ...v, calculations: nextCalcs } : v,
    );
    onUpdateTable({
      ...currentTable,
      views: updatedViews,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleUpdateRowNotes = (rowId: string, notes: string) => {
    if (!currentTable) return;
    const nowIso = new Date().toISOString();
    if (useServerPagination) {
      setServerRows((prev) =>
        prev.map((r) => (r.id === rowId ? { ...r, notes, updatedAt: nowIso } : r)),
      );
      void tablesApi.updateRow(currentTable.id, rowId, { notes }).catch((err) => {
        toast.error(`Could not save "${currentTable.name}". ${err instanceof Error ? err.message : ""}`);
      });
      return;
    }
    const updatedRows = currentTable.rows.map((r) => {
      if (r.id !== rowId) return r;
      return {
        ...r,
        notes,
        updatedAt: nowIso,
      };
    });
    onUpdateTable({
      ...currentTable,
      rows: updatedRows,
      updatedAt: nowIso,
    });
  };

  const handleUpdateRowBlocks = (rowId: string, blocks: unknown[], markdown: string) => {
    if (!currentTable) return;
    const nowIso = new Date().toISOString();
    if (useServerPagination) {
      setServerRows((prev) =>
        prev.map((row) =>
          row.id === rowId ? { ...row, blocks, notes: markdown, updatedAt: nowIso } : row,
        ),
      );
      void tablesApi
        .updateRow(currentTable.id, rowId, { notes: markdown, meta: { blocks } })
        .catch((err) => {
          toast.error(`Could not save "${currentTable.name}". ${err instanceof Error ? err.message : ""}`);
        });
      return;
    }
    const updatedRows = currentTable.rows.map((row) =>
      row.id === rowId
        ? {
            ...row,
            blocks,
            notes: markdown,
            updatedAt: nowIso,
          }
        : row,
    );
    onUpdateTable({
      ...currentTable,
      rows: updatedRows,
      updatedAt: nowIso,
    });
  };

  const handleUpdateRowCover = (rowId: string, cover: string | undefined) => {
    if (!currentTable) return;
    const nowIso = new Date().toISOString();
    if (useServerPagination) {
      setServerRows((prev) =>
        prev.map((row) => (row.id === rowId ? { ...row, cover, updatedAt: nowIso } : row)),
      );
      void tablesApi
        .updateRow(currentTable.id, rowId, { meta: { cover: cover ?? null } })
        .catch((err) => {
          toast.error(`Could not save cover. ${err instanceof Error ? err.message : ""}`);
        });
      return;
    }
    const updatedRows = currentTable.rows.map((row) =>
      row.id === rowId
        ? {
            ...row,
            cover,
            updatedAt: nowIso,
          }
        : row,
    );
    onUpdateTable({
      ...currentTable,
      rows: updatedRows,
      updatedAt: nowIso,
    });
  };

  // Row and Cell manipulations
  const handleUpdateCell = useCallback(
    (rowId: string, columnId: string, value: TableCellData) => {
      if (!currentTable) return;
      const nowIso = new Date().toISOString();
      if (useServerPagination) {
        const updateRowInList = (list: TableRow[]) =>
          list.map((r) =>
            r.id === rowId
              ? { ...r, cells: { ...r.cells, [columnId]: value }, updatedAt: nowIso }
              : r,
          );
        setServerRows(updateRowInList);
        const prefix = `${currentTable.id}|`;
        for (const [key, entry] of pageCacheRef.current.entries()) {
          if (key.startsWith(prefix)) {
            pageCacheRef.current.set(key, { ...entry, rows: updateRowInList(entry.rows) });
          }
        }
        void tablesApi
          .updateRow(currentTable.id, rowId, { cells: { [columnId]: value } })
          .catch((err) => {
            toast.error(
              `Could not save "${currentTable.name}". ${err instanceof Error ? err.message : ""}`,
            );
          });
        return;
      }
      const updatedRows = currentTable.rows.map((r) => {
        if (r.id !== rowId) return r;
        return {
          ...r,
          cells: {
            ...r.cells,
            [columnId]: value,
          },
          updatedAt: nowIso,
        };
      });
      onUpdateTable({
        ...currentTable,
        rows: updatedRows,
        updatedAt: nowIso,
      });
    },
    [currentTable, onUpdateTable, useServerPagination],
  );

  const handleAddRow = (initialCells: Record<string, TableCellData> = {}) => {
    if (!currentTable) return;
    const newRowId = `row_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const cells: Record<string, TableCellData> = {};
    for (const c of currentTable.columns) {
      if (c.type === "checkbox") cells[c.id] = false;
      else if (c.type === "number") cells[c.id] = 0;
      else if (c.type === "multiSelect") cells[c.id] = [];
      else cells[c.id] = "";
    }
    if (
      initialCells &&
      typeof initialCells === "object" &&
      !("nativeEvent" in initialCells)
    ) {
      for (const c of currentTable.columns) {
        if (Object.prototype.hasOwnProperty.call(initialCells, c.id)) {
          cells[c.id] = initialCells[c.id];
        }
      }
    }

    const nowIso = new Date().toISOString();
    const newRow: TableRow = {
      id: newRowId,
      cells,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    if (useServerPagination) {
      const prefix = `${currentTable.id}|`;
      for (const key of pageCacheRef.current.keys()) {
        if (key.startsWith(prefix)) pageCacheRef.current.delete(key);
      }
      setPage(1);
      setServerRows((prev) => [newRow, ...prev].slice(0, pageSize));
      setServerTotalRows((t) => t + 1);
      void tablesApi.createRow(currentTable.id, newRow).catch((err) => {
        toast.error(
          `Could not save "${currentTable.name}". ${err instanceof Error ? err.message : ""}`,
        );
        forceRefreshRef.current = true;
        setPageRefreshNonce((n) => n + 1);
      });
      return;
    }

    onUpdateTable({
      ...currentTable,
      rows: [...currentTable.rows, newRow],
      updatedAt: nowIso,
    });
  };

  const handleDuplicateRow = useCallback(
    (rowId: string) => {
      if (!currentTable) return;
      const target =
        (useServerPagination ? serverRows : currentTable.rows).find((r) => r.id === rowId);
      if (!target) return;

      const nowIso = new Date().toISOString();
      const cloned: TableRow = {
        id: `row_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        cells: { ...target.cells },
        notes: target.notes,
        blocks: target.blocks ? [...target.blocks] : undefined,
        icon: target.icon,
        cover: target.cover,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      if (useServerPagination) {
        const prefix = `${currentTable.id}|`;
        for (const key of pageCacheRef.current.keys()) {
          if (key.startsWith(prefix)) pageCacheRef.current.delete(key);
        }
        setPage(1);
        setServerRows((prev) => [cloned, ...prev].slice(0, pageSize));
        setServerTotalRows((t) => t + 1);
        void tablesApi.createRow(currentTable.id, cloned).catch((err) => {
          toast.error(
            `Could not save "${currentTable.name}". ${err instanceof Error ? err.message : ""}`,
          );
          forceRefreshRef.current = true;
          setPageRefreshNonce((n) => n + 1);
        });
        return;
      }

      onUpdateTable({
        ...currentTable,
        rows: [...currentTable.rows, cloned],
        updatedAt: nowIso,
      });
    },
    [currentTable, onUpdateTable, pageSize, serverRows, useServerPagination],
  );

  const handleDeleteRow = useCallback(
    (rowId: string) => {
      if (!currentTable) return;
      if (useServerPagination) {
        const prefix = `${currentTable.id}|`;
        for (const key of pageCacheRef.current.keys()) {
          if (key.startsWith(prefix)) pageCacheRef.current.delete(key);
        }
        const remainingCount = serverRows.filter((r) => r.id !== rowId).length;
        const nextTotal = Math.max(0, serverTotalRows - 1);
        setServerRows((prev) => prev.filter((r) => r.id !== rowId));
        setServerTotalRows(nextTotal);
        void tablesApi
          .deleteRows(currentTable.id, [rowId])
          .then(() => {
            if (remainingCount === 0 && nextTotal > 0) {
              forceRefreshRef.current = true;
              if (page > 1) setPage((p) => p - 1);
              else setPageRefreshNonce((n) => n + 1);
            }
          })
          .catch((err) => {
            toast.error(
              `Could not delete row from "${currentTable.name}". ${
                err instanceof Error ? err.message : ""
              }`,
            );
            forceRefreshRef.current = true;
            setPageRefreshNonce((n) => n + 1);
          });
        return;
      }
      onUpdateTable({
        ...currentTable,
        rows: currentTable.rows.filter((r) => r.id !== rowId),
        updatedAt: new Date().toISOString(),
      });
    },
    [currentTable, onUpdateTable, page, serverRows, serverTotalRows, useServerPagination],
  );

  const handleDeleteRows = useCallback(
    (rowIds: string[]) => {
      if (!currentTable || rowIds.length === 0) return;
      if (useServerPagination) {
        const prefix = `${currentTable.id}|`;
        for (const key of pageCacheRef.current.keys()) {
          if (key.startsWith(prefix)) pageCacheRef.current.delete(key);
        }
        const idSet = new Set(rowIds);
        const remainingCount = serverRows.filter((r) => !idSet.has(r.id)).length;
        const nextTotal = Math.max(0, serverTotalRows - rowIds.length);
        setServerRows((prev) => prev.filter((r) => !idSet.has(r.id)));
        setServerTotalRows(nextTotal);
        void tablesApi
          .deleteRows(currentTable.id, rowIds)
          .then(() => {
            if (remainingCount === 0 && nextTotal > 0) {
              forceRefreshRef.current = true;
              if (page > 1) setPage((p) => p - 1);
              else setPageRefreshNonce((n) => n + 1);
            }
          })
          .catch((err) => {
            toast.error(
              `Could not delete rows from "${currentTable.name}". ${
                err instanceof Error ? err.message : ""
              }`,
            );
            forceRefreshRef.current = true;
            setPageRefreshNonce((n) => n + 1);
          });
        return;
      }
      onUpdateTable({
        ...currentTable,
        rows: removeTableRows(currentTable.rows, rowIds),
        updatedAt: new Date().toISOString(),
      });
    },
    [currentTable, onUpdateTable, page, serverRows, serverTotalRows, useServerPagination],
  );

  // Column management
  const handleAddColumn = (newCol: TableColumn) => {
    if (!currentTable) return;
    onUpdateTable({
      ...currentTable,
      columns: [...currentTable.columns, newCol],
      updatedAt: new Date().toISOString(),
    });
  };

  const handleUpdateColumn = (updatedCol: TableColumn) => {
    if (!currentTable) return;
    const exists = currentTable.columns.some((c) => c.id === updatedCol.id);
    const columns = exists
      ? currentTable.columns.map((c) => (c.id === updatedCol.id ? updatedCol : c))
      : [...currentTable.columns, { ...updatedCol, id: updatedCol.id || `col_${Date.now()}` }];

    onUpdateTable({
      ...currentTable,
      columns,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleDeleteColumn = (columnId: string) => {
    if (!currentTable || currentTable.columns.length <= 1) return;
    onUpdateTable({
      ...currentTable,
      columns: currentTable.columns.filter((c) => c.id !== columnId),
      updatedAt: new Date().toISOString(),
    });
  };

  const handleHideColumn = (columnId: string) => {
    if (currentHiddenCols.includes(columnId)) return;
    setCurrentHiddenCols([...currentHiddenCols, columnId]);
  };

  if (!currentTable) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <p className="text-sm text-muted-foreground">Select or create a table to begin.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden bg-background">
      {/* Main Table Toolbar */}
      <TableToolbar
        table={currentTable}
        activeView={activeView}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        filters={currentFilters}
        onFiltersChange={setCurrentFilters}
        sorts={currentSorts}
        onSortsChange={setCurrentSorts}
        hiddenColumnIds={currentHiddenCols}
        onHiddenColumnsChange={setCurrentHiddenCols}
        wrapCells={wrapCells}
        onToggleWrapCells={handleToggleWrapCells}
        verticalLines={verticalLines}
        onToggleVerticalLines={handleToggleVerticalLines}
        onUpdateView={handleUpdateView}
        onAddRow={() => handleAddRow()}
        onAddColumn={() => setColumnDialogOpen(true)}
        onOpenExport={() => setExportDialogOpen(true)}
        onDuplicateTable={() => onDuplicateTable(currentTable.id)}
        onDeleteTable={() => onDeleteTable(currentTable.id)}
        onSelectView={handleSelectView}
        onCreateView={handleCreateView}
        onDeleteView={handleDeleteView}
        headerLeft={headerLeft}
        headerRight={headerRight}
      />

      <Suspense fallback={<div className="flex-1 animate-pulse bg-subtle/30" />}>
        {(isLoadingRows && currentTable.rows.length === 0) ||
        (useServerPagination && !initialPageLoaded && fetchingPage && serverRows.length === 0) ? (
          <div className="flex flex-1 flex-col gap-6 p-16">
            <div className="h-32 w-full animate-pulse rounded-md bg-subtle/60" />
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="h-30 w-full animate-pulse rounded-md bg-subtle/35" />
            ))}
          </div>
        ) : activeLayout === "board" ? (
          <NotionBoardView
            columns={currentTable.columns}
            rows={processedRows}
            hiddenColumnIds={currentHiddenCols}
            groupByColumnId={activeView.groupByColumnId}
            onOpenRow={(row) => setSelectedRowId(row.id)}
            onAddRowWithCells={handleAddRow}
            onUpdateCell={handleUpdateCell}
            onUpdateColumn={handleUpdateColumn}
          />
        ) : activeLayout === "gallery" ? (
          <NotionGalleryView
            columns={currentTable.columns}
            rows={displayRows}
            hiddenColumnIds={currentHiddenCols}
            cardSize={activeView.cardSize}
            pagination={serverPaginationProp}
            onOpenRow={(row) => setSelectedRowId(row.id)}
            onAddRow={() => handleAddRow()}
            onUpdateCell={handleUpdateCell}
            onUpdateColumn={handleUpdateColumn}
          />
        ) : activeLayout === "list" ? (
          <NotionListView
            columns={currentTable.columns}
            rows={displayRows}
            hiddenColumnIds={currentHiddenCols}
            pagination={serverPaginationProp}
            onOpenRow={(row) => setSelectedRowId(row.id)}
            onAddRow={() => handleAddRow()}
            onUpdateCell={handleUpdateCell}
            onUpdateColumn={handleUpdateColumn}
          />
        ) : activeLayout === "calendar" ? (
          <NotionCalendarView
            columns={currentTable.columns}
            rows={processedRows}
            dateColumnId={activeView.dateColumnId}
            onOpenRow={(row) => setSelectedRowId(row.id)}
            onAddRowWithCells={handleAddRow}
          />
        ) : activeLayout === "page" ? (
          <div className="flex-1 overflow-y-auto px-16 py-12">
            <NotionBlockEditor
              docKey={`table:${currentTable.id}`}
              initialBlocks={currentTable.blocks}
              editable={!currentTable.locked}
              className="mx-auto max-w-[820px]"
              onChangeBlocks={(blocks) =>
                onUpdateTable({
                  ...currentTable,
                  blocks,
                  updatedAt: new Date().toISOString(),
                })
              }
            />
          </div>
        ) : (
          <TableGrid
            key={currentTable.id}
            tableName={currentTable.name}
            columns={currentTable.columns}
            rows={displayRows}
            hiddenColumnIds={currentHiddenCols}
            sorts={currentSorts}
            calculations={currentCalculations}
            wrapCells={wrapCells}
            verticalLines={verticalLines}
            pagination={serverPaginationProp}
            onUpdateCell={handleUpdateCell}
            onAddRow={() => handleAddRow()}
            onDuplicateRow={handleDuplicateRow}
            onDeleteRow={handleDeleteRow}
            onDeleteRows={handleDeleteRows}
            onOpenRow={(row) => setSelectedRowId(row.id)}
            onAddColumn={handleAddColumn}
            onUpdateColumn={handleUpdateColumn}
            onReorderColumns={(orderedVisibleColumns) =>
              onUpdateTable({
                ...currentTable,
                columns: reorderVisibleColumns(
                  currentTable.columns,
                  currentTable.columns
                    .filter((column) => !currentHiddenCols.includes(column.id))
                    .map((column) => column.id),
                  orderedVisibleColumns.map((column) => column.id),
                ),
                updatedAt: new Date().toISOString(),
              })
            }
            onDeleteColumn={handleDeleteColumn}
            onHideColumn={handleHideColumn}
            onSetSort={(columnId, direction) => setCurrentSorts([{ columnId, direction }])}
            onUpdateCalculation={handleUpdateCalculation}
          />
        )}
      </Suspense>

      {/* Dialog for Creating New Table */}
      <CreateTableDialog
        open={createDialogOpen}
        onOpenChange={setCreateDialogOpen}
        onCreate={onCreateTable}
      />

      {/* Dialog for Adding New Column */}
      <ColumnManagerDialog
        open={columnDialogOpen}
        onOpenChange={setColumnDialogOpen}
        onSave={handleAddColumn}
      />

      {/* Multi-format Export Dialog */}
      <ExportTableDialog
        open={exportDialogOpen}
        onOpenChange={setExportDialogOpen}
        table={currentTable}
        filteredRows={displayRows}
      />

      <RowDetailDialog
        open={Boolean(selectedRow)}
        onOpenChange={(open) => {
          if (!open) setSelectedRowId(null);
        }}
        row={selectedRow}
        columns={currentTable.columns}
        tableName={currentTable.name}
        onUpdateCell={handleUpdateCell}
        onUpdateNotes={handleUpdateRowNotes}
        onUpdateRowBlocks={handleUpdateRowBlocks}
        onUpdateRowIcon={handleUpdateRowIcon}
        onUpdateRowCover={handleUpdateRowCover}
        onUpdateColumn={handleUpdateColumn}
        onAddColumn={handleAddColumn}
        onDuplicateRow={handleDuplicateRow}
        onDeleteRow={handleDeleteRow}
      />
    </div>
  );
}
export default TableWorkspace;
