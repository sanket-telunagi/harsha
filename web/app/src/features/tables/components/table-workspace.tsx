import { IconPlus } from "@tabler/icons-react";
import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { reorderVisibleColumns } from "../lib/column-layout";
import { processTableRows } from "../lib/query-rows";
import { removeTableRows } from "../lib/table-row-operations";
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
}: TableWorkspaceProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [columnDialogOpen, setColumnDialogOpen] = useState(false);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);

  const currentTable = tables.find((t) => t.id === activeTableId) ?? tables[0];
  const selectedRow =
    selectedRowId && currentTable
      ? (currentTable.rows.find((row) => row.id === selectedRowId) ?? null)
      : null;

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
    const updatedViews = (currentTable.views || []).map((v) =>
      v.id === activeView.id ? { ...v, wrapCells: nextVal } : v,
    );
    onUpdateTable({ ...currentTable, views: updatedViews, updatedAt: new Date().toISOString() });
  };

  const handleToggleVerticalLines = () => {
    if (!currentTable) return;
    const nextVal = !verticalLines;
    setVerticalLines(nextVal);
    const updatedViews = (currentTable.views || []).map((v) =>
      v.id === activeView.id ? { ...v, verticalLines: nextVal } : v,
    );
    onUpdateTable({ ...currentTable, views: updatedViews, updatedAt: new Date().toISOString() });
  };

  const handleUpdateRowIcon = (rowId: string, icon: string | undefined) => {
    if (!currentTable) return;
    const updatedRows = currentTable.rows.map((r) =>
      r.id === rowId ? { ...r, icon, updatedAt: new Date().toISOString() } : r,
    );
    onUpdateTable({ ...currentTable, rows: updatedRows, updatedAt: new Date().toISOString() });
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
    const updatedRows = currentTable.rows.map((r) => {
      if (r.id !== rowId) return r;
      return {
        ...r,
        notes,
        updatedAt: new Date().toISOString(),
      };
    });
    onUpdateTable({
      ...currentTable,
      rows: updatedRows,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleUpdateRowBlocks = (rowId: string, blocks: unknown[], markdown: string) => {
    if (!currentTable) return;
    const updatedRows = currentTable.rows.map((row) =>
      row.id === rowId
        ? {
            ...row,
            blocks,
            notes: markdown,
            updatedAt: new Date().toISOString(),
          }
        : row,
    );
    onUpdateTable({
      ...currentTable,
      rows: updatedRows,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleUpdateRowCover = (rowId: string, cover: string | undefined) => {
    if (!currentTable) return;
    const updatedRows = currentTable.rows.map((row) =>
      row.id === rowId
        ? {
            ...row,
            cover,
            updatedAt: new Date().toISOString(),
          }
        : row,
    );
    onUpdateTable({
      ...currentTable,
      rows: updatedRows,
      updatedAt: new Date().toISOString(),
    });
  };

  // Row and Cell manipulations
  const handleUpdateCell = (rowId: string, columnId: string, value: TableCellData) => {
    if (!currentTable) return;
    const updatedRows = currentTable.rows.map((r) => {
      if (r.id !== rowId) return r;
      return {
        ...r,
        cells: {
          ...r.cells,
          [columnId]: value,
        },
        updatedAt: new Date().toISOString(),
      };
    });
    onUpdateTable({
      ...currentTable,
      rows: updatedRows,
      updatedAt: new Date().toISOString(),
    });
  };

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

    const newRow: TableRow = {
      id: newRowId,
      cells,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    onUpdateTable({
      ...currentTable,
      rows: [...currentTable.rows, newRow],
      updatedAt: new Date().toISOString(),
    });
  };

  const handleDuplicateRow = (rowId: string) => {
    if (!currentTable) return;
    const target = currentTable.rows.find((r) => r.id === rowId);
    if (!target) return;

    const cloned: TableRow = {
      id: `row_${Date.now()}`,
      cells: { ...target.cells },
      notes: target.notes,
      blocks: target.blocks ? [...target.blocks] : undefined,
      icon: target.icon,
      cover: target.cover,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    onUpdateTable({
      ...currentTable,
      rows: [...currentTable.rows, cloned],
      updatedAt: new Date().toISOString(),
    });
  };

  const handleDeleteRow = (rowId: string) => {
    if (!currentTable) return;
    onUpdateTable({
      ...currentTable,
      rows: currentTable.rows.filter((r) => r.id !== rowId),
      updatedAt: new Date().toISOString(),
    });
  };

  const handleDeleteRows = (rowIds: string[]) => {
    if (!currentTable || rowIds.length === 0) return;
    onUpdateTable({
      ...currentTable,
      rows: removeTableRows(currentTable.rows, rowIds),
      updatedAt: new Date().toISOString(),
    });
  };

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

  // Filter & Sort calculation
  const processedRows = useMemo(() => {
    if (!currentTable) return [];
    return processTableRows(
      currentTable.rows,
      currentTable.columns,
      searchQuery,
      currentFilters,
      currentSorts,
    );
  }, [currentTable, searchQuery, currentFilters, currentSorts]);
  const activeLayout = activeView.type ?? "table";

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
        {activeLayout === "board" ? (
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
            rows={processedRows}
            hiddenColumnIds={currentHiddenCols}
            cardSize={activeView.cardSize}
            onOpenRow={(row) => setSelectedRowId(row.id)}
            onAddRow={() => handleAddRow()}
            onUpdateCell={handleUpdateCell}
            onUpdateColumn={handleUpdateColumn}
          />
        ) : activeLayout === "list" ? (
          <NotionListView
            columns={currentTable.columns}
            rows={processedRows}
            hiddenColumnIds={currentHiddenCols}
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
            rows={processedRows}
            hiddenColumnIds={currentHiddenCols}
            sorts={currentSorts}
            calculations={currentCalculations}
            wrapCells={wrapCells}
            verticalLines={verticalLines}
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
        filteredRows={processedRows}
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
