import {
  type CollisionDetection,
  closestCenter,
  DndContext,
  type DragEndEvent,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  arrayMove,
  horizontalListSortingStrategy,
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  type ColumnDef,
  columnResizingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  rowSelectionFeature,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import {
  ArrowDown,
  ArrowUp,
  Braces,
  Check,
  ChevronDown,
  ClipboardList,
  Code2,
  Copy,
  Database,
  Edit3,
  EyeOff,
  FileCode,
  FileSpreadsheet,
  FileText,
  Grid2x2,
  GripVertical,
  KeyRound,
  ListFilter,
  MoreHorizontal,
  Plus,
  Sparkles,
  Table2,
  Trash2,
  X,
} from "lucide-react";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  ContextMenu,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuPopup,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubPopup,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { type ControlledPagination, TablePaginationBar, usePagination } from "./table-pagination";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toast";
import {
  UiSdkMenu,
  UiSdkMenuContent,
  UiSdkMenuItem,
  UiSdkMenuSeparator,
  UiSdkMenuTrigger,
} from "@/components/ui-sdk/menu";
import {
  UiSdkPopover,
  UiSdkPopoverContent,
  UiSdkPopoverTrigger,
} from "@/components/ui-sdk/popover";
import { cn } from "@/lib/utils";
import { type CopyFormat, copyToClipboard } from "../../databases/copy-formatters";
import {
  computeCalculation,
  getCalcOptionsForColumnType,
  getCalculationLabel,
} from "../lib/calculations";
import {
  calculateAutoColumnWidth,
  getColumnWidth,
  getMinimumColumnWidth,
} from "../lib/column-layout";
import { formatTableCopy, getTableCopySelection, TABLE_COPY_FORMATS } from "../lib/copy-selection";
import type { SequenceSpec } from "../sequences-api";
import type { TableRow as ITableRow, TableCellData, TableColumn, TableSort } from "../types";
import { ColumnManagerDialog } from "./column-manager-dialog";
import { NotionCellRenderer } from "./notion-cell-renderer";
import { PropertyTypeIcon } from "./property-icons";

export interface TableGridProps {
  tableName: string;
  columns: TableColumn[];
  rows: ITableRow[];
  hiddenColumnIds: string[];
  sorts: TableSort[];
  calculations?: Record<string, string>;
  wrapCells?: boolean;
  verticalLines?: boolean;
  readOnly?: boolean;
  isDark?: boolean;
  sequences?: SequenceSpec[];
  onUpdateCell?: (rowId: string, columnId: string, value: TableCellData) => void;
  onAddRow?: () => void;
  onDuplicateRow?: (rowId: string) => void;
  onDeleteRow?: (rowId: string) => void;
  onDeleteRows?: (rowIds: string[]) => void;
  onReorderRows?: (reorderedRows: ITableRow[]) => void;
  onReorderColumns?: (reorderedColumns: TableColumn[]) => void;
  onOpenRow?: (row: ITableRow) => void;
  onAddColumn?: (column: TableColumn) => void;
  onUpdateColumn?: (column: TableColumn) => void;
  onDeleteColumn?: (columnId: string) => void;
  onHideColumn?: (columnId: string) => void;
  onSetSort?: (columnId: string, direction: "asc" | "desc") => void;
  onUpdateCalculation?: (columnId: string, calcKey: string | null) => void;
  onFillSequenceColumn?: (column: TableColumn, targetRowIds?: string[]) => void;
  pagination?: ControlledPagination;
}

const gridFeatures = tableFeatures({
  columnSizingFeature,
  columnResizingFeature,
  columnVisibilityFeature,
  rowSelectionFeature,
});

const tableCollisionDetection: CollisionDetection = (args) => {
  const draggingColumn = String(args.active.id).startsWith("column:");
  const candidates = args.droppableContainers.filter(
    (container) => String(container.id).startsWith("column:") === draggingColumn,
  );
  return closestCenter({ ...args, droppableContainers: candidates });
};

const SortableNotionRow = memo(function SortableNotionRow({
  row,
  rowIdx,
  canDrag,
  verticalLines,
  wrapCells,
  readOnly,
  isDark,
  sequences,
  columns,
  selectedColumnIds,
  isSelected,
  onToggleSelect,
  onOpenRow,
  onDuplicateRow,
  onDeleteRow,
  onUpdateCell,
  onUpdateColumn,
}: {
  row: ITableRow;
  rowIdx: number;
  canDrag: boolean;
  verticalLines: boolean;
  wrapCells: boolean;
  readOnly: boolean;
  isDark: boolean;
  sequences: SequenceSpec[];
  columns: TableColumn[];
  selectedColumnIds: ReadonlySet<string>;
  isSelected: boolean;
  onToggleSelect: (rowId: string) => void;
  onOpenRow?: (row: ITableRow) => void;
  onDuplicateRow?: (rowId: string) => void;
  onDeleteRow?: (rowId: string) => void;
  onUpdateCell?: (rowId: string, columnId: string, value: TableCellData) => void;
  onUpdateColumn?: (col: TableColumn) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: row.id,
    disabled: !canDrag,
  });

  const style: React.CSSProperties = {
    transform: CSS.Translate.toString(transform),
    transition,
    opacity: isDragging ? 0.55 : 1,
  };

  const borderClass = verticalLines
    ? "border-r border-[var(--notion-border,var(--color-line))]"
    : "border-r border-transparent";

  return (
    <tr
      ref={setNodeRef}
      style={style}
      data-state={isSelected ? "selected" : undefined}
      className={cn(
        "group/row border-b border-[var(--notion-border,var(--color-line))] transition-colors",
        isSelected
          ? "bg-[var(--notion-accent-soft,rgba(35,131,226,0.1))]"
          : "hover:bg-[var(--notion-hover,rgba(55,53,47,0.04))]",
      )}
    >
      {/* Left Drag + Checkbox Gutter */}
      <td className={`w-[54px] min-w-[54px] max-w-[54px] px-4 py-6 align-middle ${borderClass}`}>
        <div className="flex items-center justify-center gap-2">
          {canDrag ? (
            <button
              type="button"
              {...attributes}
              {...listeners}
              aria-label="Drag to reorder row"
              className="opacity-0 group-hover/row:opacity-100 text-secondary/60 hover:text-primary cursor-grab active:cursor-grabbing p-1 rounded"
            >
              <GripVertical className="size-12" />
            </button>
          ) : (
            <span className="w-12" />
          )}
          <Checkbox
            checked={isSelected}
            onCheckedChange={() => onToggleSelect(row.id)}
            aria-label={`Select row ${row.id}`}
            className="size-14 rounded-[3px] border-line-strong/40 data-[state=checked]:bg-[#2383e2] data-[state=checked]:border-[#2383e2] cursor-pointer"
          />
        </div>
      </td>

      {/* Data Cells */}
      {columns.map((col, idx) => (
        <td
          key={col.id}
          data-cell-row={rowIdx}
          data-cell-col={idx}
          style={{
            width: getColumnWidth(col),
            minWidth: getColumnWidth(col),
            maxWidth: getColumnWidth(col),
          }}
          className={cn(
            "px-10 py-6 align-middle text-[13px]",
            selectedColumnIds.has(col.id) && "bg-[#2383e2]/5",
            borderClass,
            wrapCells ? "whitespace-normal break-words" : "truncate",
          )}
        >
          <div className="flex items-center justify-between gap-6">
            <div className="flex flex-1 min-w-0 items-center gap-6">
              {idx === 0 && (
                <span className="text-[14px] leading-none select-none shrink-0">
                  {row.icon || "📄"}
                </span>
              )}
              <div className="flex-1 min-w-0">
                <NotionCellRenderer
                  column={col}
                  rowId={row.id}
                  value={row.cells[col.id]}
                  readOnly={readOnly}
                  isDark={isDark}
                  sequences={sequences}
                  onChange={(val) => onUpdateCell?.(row.id, col.id, val)}
                  onUpdateColumn={onUpdateColumn}
                />
              </div>
            </div>

            {idx === 0 && onOpenRow && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenRow(row);
                }}
                className="opacity-0 group-hover/row:opacity-100 focus:opacity-100 shrink-0 rounded border border-[var(--notion-border-strong,var(--color-line))] bg-[var(--notion-surface,var(--color-canvas))] px-6 py-2 text-[10px] font-semibold tracking-wide text-secondary hover:text-primary shadow-2xs transition-opacity cursor-pointer"
                title="Open row"
              >
                OPEN
              </button>
            )}
          </div>
        </td>
      ))}

      {/* Right Row Menu Gutter */}
      <td className="w-[38px] min-w-[38px] max-w-[38px] px-4 py-6 text-center align-middle">
        <UiSdkMenu>
          <UiSdkMenuTrigger
            aria-label="Row actions"
            className="opacity-0 group-hover/row:opacity-100 focus:opacity-100 inline-flex size-24 items-center justify-center rounded text-secondary hover:bg-subtle hover:text-primary cursor-pointer"
          >
            <MoreHorizontal className="size-13" />
          </UiSdkMenuTrigger>
          <UiSdkMenuContent align="end" className="w-[170px]">
            {onOpenRow && (
              <UiSdkMenuItem onSelect={() => onOpenRow(row)} className="text-caption py-5">
                <Edit3 className="size-13 text-secondary" />
                <span>Open row details</span>
              </UiSdkMenuItem>
            )}
            {!readOnly && onDuplicateRow && (
              <UiSdkMenuItem onSelect={() => onDuplicateRow(row.id)} className="text-caption py-5">
                <Copy className="size-13 text-secondary" />
                <span>Duplicate</span>
              </UiSdkMenuItem>
            )}
            {!readOnly && onDeleteRow && (
              <>
                <UiSdkMenuSeparator />
                <UiSdkMenuItem
                  destructive
                  onSelect={() => onDeleteRow(row.id)}
                  className="text-caption py-5"
                >
                  <Trash2 className="size-13" />
                  <span>Delete</span>
                </UiSdkMenuItem>
              </>
            )}
          </UiSdkMenuContent>
        </UiSdkMenu>
      </td>
    </tr>
  );
});

function SortableColumnHeader({
  column,
  canDrag,
  className,
  children,
}: {
  column: TableColumn;
  canDrag: boolean;
  className: string;
  children: React.ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: `column:${column.id}`,
    disabled: !canDrag,
  });
  const width = getColumnWidth(column);

  return (
    <th
      ref={setNodeRef}
      style={{
        width,
        minWidth: width,
        maxWidth: width,
        transform: CSS.Translate.toString(transform),
        transition,
        opacity: isDragging ? 0.55 : 1,
      }}
      className={className}
    >
      {canDrag && (
        <button
          type="button"
          {...attributes}
          {...listeners}
          aria-label={`Drag to reorder column ${column.name}`}
          className="absolute left-2 top-1/2 z-10 -translate-y-1/2 rounded p-1 text-secondary/60 opacity-0 transition-opacity group-hover/head:opacity-100 hover:text-primary focus-visible:opacity-100 cursor-grab active:cursor-grabbing"
        >
          <GripVertical aria-hidden="true" className="size-12" />
        </button>
      )}
      {children}
    </th>
  );
}

export function TableGrid({
  tableName,
  columns,
  rows,
  hiddenColumnIds,
  sorts,
  calculations,
  wrapCells = true,
  verticalLines = true,
  readOnly = false,
  isDark = false,
  sequences = [],
  onUpdateCell,
  onAddRow,
  onDuplicateRow,
  onDeleteRow,
  onDeleteRows,
  onReorderRows,
  onReorderColumns,
  onOpenRow,
  onAddColumn,
  onUpdateColumn,
  onDeleteColumn,
  onHideColumn,
  onSetSort,
  onUpdateCalculation,
  onFillSequenceColumn,
  pagination,
}: TableGridProps) {
  const [editingColumn, setEditingColumn] = useState<TableColumn | null>(null);
  const [rowSelection, setRowSelection] = useState<Record<string, true>>({});
  const [columnSelection, setColumnSelection] = useState<Record<string, true>>({});
  const [pendingDeleteIds, setPendingDeleteIds] = useState<string[] | null>(null);
  const [cellRange, setCellRange] = useState<{
    anchorRowIdx: number;
    anchorColIdx: number;
    focusRowIdx: number;
    focusColIdx: number;
  } | null>(null);
  const [contextRow, setContextRow] = useState<ITableRow | null>(null);
  const tableRef = useRef<HTMLTableElement | null>(null);
  const tbodyRef = useRef<HTMLTableSectionElement | null>(null);
  const selectionBoxRef = useRef<HTMLDivElement | null>(null);
  const dragAnchorRef = useRef<{ rowIdx: number; colIdx: number } | null>(null);
  const dragFocusRef = useRef<{ rowIdx: number; colIdx: number } | null>(null);
  const dragTableOriginRef = useRef<{ left: number; top: number } | null>(null);
  const dragAnchorRectRef = useRef<{ left: number; top: number; right: number; bottom: number } | null>(null);
  const startMouseRef = useRef<{ x: number; y: number } | null>(null);
  const isDraggingCellsRef = useRef(false);
  const didDragCellsRef = useRef(false);

  const visibleColumns = useMemo(
    () => columns.filter((c) => !hiddenColumnIds.includes(c.id)),
    [columns, hiddenColumnIds],
  );

  // Build TanStack Table v9 ColumnDefs
  const tanstackColumns = useMemo(() => {
    return visibleColumns.map((col) => ({
      id: col.id,
      accessorFn: (row: ITableRow) => row.cells[col.id],
      header: () => col.name,
      size: getColumnWidth(col),
      minSize: getMinimumColumnWidth(col),
      maxSize: 640,
    })) satisfies ColumnDef<typeof gridFeatures, ITableRow>[];
  }, [visibleColumns]);

  const columnVisibility = useMemo(() => {
    const vis: Record<string, boolean> = {};
    for (const c of columns) {
      vis[c.id] = !hiddenColumnIds.includes(c.id);
    }
    return vis;
  }, [columns, hiddenColumnIds]);

  const columnSizing = useMemo(() => {
    const sizes: Record<string, number> = {};
    for (const c of columns) {
      if (c.width) sizes[c.id] = c.width;
    }
    return sizes;
  }, [columns]);

  const localPagination = usePagination(rows, undefined, tableName);
  const page = pagination ? pagination.page : localPagination.page;
  const pageSize = pagination ? pagination.pageSize : localPagination.pageSize;
  const totalItems = pagination ? pagination.totalItems : localPagination.totalItems;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const startIdx = pagination ? (page - 1) * pageSize : localPagination.startIdx;
  const endIdx = pagination ? Math.min(startIdx + rows.length, totalItems) : localPagination.endIdx;
  const paginatedRows = pagination ? rows : localPagination.pageItems;
  const onPageChange = pagination ? pagination.onPageChange : localPagination.setPage;
  const onPageSizeChange = pagination ? pagination.onPageSizeChange : localPagination.setPageSize;
  const isPageLoading = Boolean(pagination?.loading);

  // TanStack Table v9 instance for state, column sizing, visibility, and row selection
  const table = useTable<typeof gridFeatures, ITableRow>({
    features: gridFeatures,
    columns: tanstackColumns,
    data: paginatedRows,
    getRowId: (row) => row.id,
    enableRowSelection: true,
    columnResizeMode: "onChange",
    state: {
      columnVisibility,
      columnSizing,
      rowSelection,
    },
    onRowSelectionChange: setRowSelection,
  });

  const rowIdSet = useMemo(() => new Set(rows.map((r) => r.id)), [rows]);
  const selectedIds = useMemo(
    () => Object.keys(rowSelection).filter((id) => rowIdSet.has(id)),
    [rowSelection, rowIdSet],
  );
  const paginatedRowIds = useMemo(() => paginatedRows.map((r) => r.id), [paginatedRows]);
  const selectedColumnIds = useMemo(
    () => visibleColumns.filter((column) => columnSelection[column.id]).map((column) => column.id),
    [visibleColumns, columnSelection],
  );
  const selectedColumnIdSet = useMemo(() => new Set(selectedColumnIds), [selectedColumnIds]);
  const normalizedRange = useMemo(() => {
    if (!cellRange || paginatedRows.length === 0 || visibleColumns.length === 0) return null;
    const maxR = paginatedRows.length - 1;
    const maxC = visibleColumns.length - 1;
    return {
      minRow: Math.max(0, Math.min(cellRange.anchorRowIdx, cellRange.focusRowIdx, maxR)),
      maxRow: Math.max(0, Math.min(Math.max(cellRange.anchorRowIdx, cellRange.focusRowIdx), maxR)),
      minCol: Math.max(0, Math.min(cellRange.anchorColIdx, cellRange.focusColIdx, maxC)),
      maxCol: Math.max(0, Math.min(Math.max(cellRange.anchorColIdx, cellRange.focusColIdx), maxC)),
    };
  }, [cellRange, paginatedRows.length, visibleColumns.length]);
  const effectiveCopyColumnCount = normalizedRange
    ? normalizedRange.maxCol - normalizedRange.minCol + 1
    : selectedColumnIds.length > 0
      ? selectedColumnIds.length
      : visibleColumns.length;
  const allSelected = rows.length > 0 && selectedIds.length === rows.length;
  const someSelected = selectedIds.length > 0 && selectedIds.length < rows.length;

  useEffect(() => {
    setCellRange(null);
  }, [tableName, page]);

  const positionOverlayFromRects = useCallback(
    (
      origin: { left: number; top: number },
      aRect: { left: number; top: number; right: number; bottom: number },
      fRect: { left: number; top: number; right: number; bottom: number },
    ) => {
      const box = selectionBoxRef.current;
      if (!box) return;
      const left = Math.min(aRect.left, fRect.left) - origin.left;
      const top = Math.min(aRect.top, fRect.top) - origin.top;
      const width = Math.max(aRect.right, fRect.right) - Math.min(aRect.left, fRect.left);
      const height = Math.max(aRect.bottom, fRect.bottom) - Math.min(aRect.top, fRect.top);
      box.style.display = "block";
      box.style.transform = `translate3d(${left}px, ${top}px, 0)`;
      box.style.width = `${width}px`;
      box.style.height = `${height}px`;
    },
    [],
  );

  useLayoutEffect(() => {
    const box = selectionBoxRef.current;
    const tableEl = tableRef.current;
    const tbody = tbodyRef.current;
    if (!box || !tableEl || !tbody || !normalizedRange) {
      if (box) box.style.display = "none";
      return;
    }
    const trA = tbody.rows[normalizedRange.minRow];
    const trF = tbody.rows[normalizedRange.maxRow];
    const tdA = trA?.cells[normalizedRange.minCol + 1];
    const tdF = trF?.cells[normalizedRange.maxCol + 1];
    if (!tdA || !tdF) {
      box.style.display = "none";
      return;
    }
    const tRect = tableEl.getBoundingClientRect();
    positionOverlayFromRects(
      { left: tRect.left, top: tRect.top },
      tdA.getBoundingClientRect(),
      tdF.getBoundingClientRect(),
    );
  }, [normalizedRange, visibleColumns, paginatedRows, wrapCells, positionOverlayFromRects]);

  useEffect(() => {
    const stopDrag = () => {
      if (!isDraggingCellsRef.current) return;
      isDraggingCellsRef.current = false;
      tbodyRef.current?.classList.remove("select-none");
      const anchor = dragAnchorRef.current;
      const focus = dragFocusRef.current;
      dragAnchorRef.current = null;
      dragFocusRef.current = null;
      dragTableOriginRef.current = null;
      dragAnchorRectRef.current = null;
      startMouseRef.current = null;

      if (didDragCellsRef.current && anchor && focus) {
        setCellRange({
          anchorRowIdx: anchor.rowIdx,
          anchorColIdx: anchor.colIdx,
          focusRowIdx: focus.rowIdx,
          focusColIdx: focus.colIdx,
        });
        window.setTimeout(() => {
          didDragCellsRef.current = false;
        }, 0);
      } else {
        setCellRange((prev) => (prev === null ? prev : null));
      }
    };
    window.addEventListener("mouseup", stopDrag);
    return () => {
      window.removeEventListener("mouseup", stopDrag);
    };
  }, []);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    }),
  );

  const canDragRows = !readOnly && sorts.length === 0 && Boolean(onReorderRows);
  const canDragColumns = !readOnly && Boolean(onReorderColumns);

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    if (typeof active.id === "string" && active.id.startsWith("column:")) {
      if (!onReorderColumns || typeof over.id !== "string" || !over.id.startsWith("column:"))
        return;
      const activeId = active.id.slice("column:".length);
      const overId = over.id.slice("column:".length);
      const oldIndex = visibleColumns.findIndex((column) => column.id === activeId);
      const newIndex = visibleColumns.findIndex((column) => column.id === overId);
      if (oldIndex !== -1 && newIndex !== -1) {
        onReorderColumns(arrayMove(visibleColumns, oldIndex, newIndex));
      }
      return;
    }
    if (!onReorderRows) return;
    const oldIndex = rows.findIndex((r) => r.id === active.id);
    const newIndex = rows.findIndex((r) => r.id === over.id);
    if (oldIndex !== -1 && newIndex !== -1) {
      onReorderRows(arrayMove(rows, oldIndex, newIndex));
    }
  };

  const handleToggleAll = () => {
    if (allSelected) {
      setRowSelection({});
    } else {
      const next: Record<string, true> = {};
      for (const r of rows) next[r.id] = true;
      setRowSelection(next);
    }
  };

  const handleToggleOne = useCallback((id: string) => {
    setRowSelection((prev) => {
      const next = { ...prev };
      if (next[id]) {
        delete next[id];
      } else {
        next[id] = true;
      }
      return next;
    });
  }, []);

  const handleToggleColumn = (id: string, checked: boolean) => {
    setColumnSelection((prev) => {
      const next = { ...prev };
      if (checked) next[id] = true;
      else delete next[id];
      return next;
    });
  };

  const handleTbodyMouseDown = useCallback((e: React.MouseEvent<HTMLTableSectionElement>) => {
    if (e.button !== 0) return;
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest('input, textarea, select, button, a, [role="checkbox"], [role="button"]')) {
      return;
    }
    const td = targetEl?.closest<HTMLTableCellElement>("td[data-cell-row][data-cell-col]");
    if (!td) return;
    const rowIdx = Number(td.dataset.cellRow);
    const colIdx = Number(td.dataset.cellCol);
    if (Number.isNaN(rowIdx) || Number.isNaN(colIdx)) return;

    if (e.shiftKey) {
      e.preventDefault();
      window.getSelection()?.removeAllRanges();
      setCellRange((prev) => ({
        anchorRowIdx: prev?.anchorRowIdx ?? rowIdx,
        anchorColIdx: prev?.anchorColIdx ?? colIdx,
        focusRowIdx: rowIdx,
        focusColIdx: colIdx,
      }));
      return;
    }
    if (selectionBoxRef.current) {
      selectionBoxRef.current.style.display = "none";
    }
    const tableEl = tableRef.current;
    if (tableEl) {
      const tRect = tableEl.getBoundingClientRect();
      const aRect = td.getBoundingClientRect();
      dragTableOriginRef.current = { left: tRect.left, top: tRect.top };
      dragAnchorRectRef.current = {
        left: aRect.left,
        top: aRect.top,
        right: aRect.right,
        bottom: aRect.bottom,
      };
    }
    startMouseRef.current = { x: e.clientX, y: e.clientY };
    dragAnchorRef.current = { rowIdx, colIdx };
    dragFocusRef.current = { rowIdx, colIdx };
    isDraggingCellsRef.current = true;
    didDragCellsRef.current = false;
  }, []);

  const handleTbodyMouseMove = useCallback(
    (e: React.MouseEvent<HTMLTableSectionElement>) => {
      if (!isDraggingCellsRef.current || !dragAnchorRef.current) return;
      const start = startMouseRef.current;
      if (!didDragCellsRef.current && start) {
        if (Math.abs(e.clientX - start.x) < 4 && Math.abs(e.clientY - start.y) < 4) {
          return;
        }
        didDragCellsRef.current = true;
        tbodyRef.current?.classList.add("select-none");
        window.getSelection()?.removeAllRanges();
        if (dragTableOriginRef.current && dragAnchorRectRef.current) {
          positionOverlayFromRects(
            dragTableOriginRef.current,
            dragAnchorRectRef.current,
            dragAnchorRectRef.current,
          );
        }
      }
      if (!didDragCellsRef.current) return;

      const td = (e.target as HTMLElement | null)?.closest<HTMLTableCellElement>(
        "td[data-cell-row][data-cell-col]",
      );
      if (!td) return;
      const rowIdx = Number(td.dataset.cellRow);
      const colIdx = Number(td.dataset.cellCol);
      if (Number.isNaN(rowIdx) || Number.isNaN(colIdx)) return;

      const prevFocus = dragFocusRef.current;
      if (prevFocus && prevFocus.rowIdx === rowIdx && prevFocus.colIdx === colIdx) return;

      dragFocusRef.current = { rowIdx, colIdx };
      if (dragTableOriginRef.current && dragAnchorRectRef.current) {
        positionOverlayFromRects(
          dragTableOriginRef.current,
          dragAnchorRectRef.current,
          td.getBoundingClientRect(),
        );
      }
    },
    [positionOverlayFromRects],
  );

  const handleCellClickCapture = useCallback((e: React.MouseEvent) => {
    if (didDragCellsRef.current) {
      e.stopPropagation();
      e.preventDefault();
      didDragCellsRef.current = false;
    }
  }, []);

  const handleTbodyContextMenu = useCallback(
    (e: React.MouseEvent<HTMLTableSectionElement>) => {
      const td = (e.target as HTMLElement | null)?.closest<HTMLTableCellElement>(
        "td[data-cell-row][data-cell-col]",
      );
      if (!td) return;
      const rowIdx = Number(td.dataset.cellRow);
      const colIdx = Number(td.dataset.cellCol);
      const row = paginatedRows[rowIdx];
      if (!row || Number.isNaN(rowIdx) || Number.isNaN(colIdx)) return;

      setContextRow(row);
      setCellRange((prev) => {
        if (prev) {
          const minR = Math.min(prev.anchorRowIdx, prev.focusRowIdx);
          const maxR = Math.max(prev.anchorRowIdx, prev.focusRowIdx);
          const minC = Math.min(prev.anchorColIdx, prev.focusColIdx);
          const maxC = Math.max(prev.anchorColIdx, prev.focusColIdx);
          if (rowIdx >= minR && rowIdx <= maxR && colIdx >= minC && colIdx <= maxC) {
            return prev;
          }
        }
        return {
          anchorRowIdx: rowIdx,
          anchorColIdx: colIdx,
          focusRowIdx: rowIdx,
          focusColIdx: colIdx,
        };
      });
    },
    [paginatedRows],
  );

  const handleCopyFormat = useCallback(
    async (format: CopyFormat) => {
      const { columns: copyColumns, rows: copyRows } = normalizedRange
        ? {
            columns: visibleColumns.slice(normalizedRange.minCol, normalizedRange.maxCol + 1),
            rows: paginatedRows.slice(normalizedRange.minRow, normalizedRange.maxRow + 1),
          }
        : getTableCopySelection(visibleColumns, rows, selectedColumnIds, selectedIds);
      if (copyColumns.length === 0 || copyRows.length === 0) return;

      const { text, html } = formatTableCopy(format, tableName, copyColumns, copyRows);
      const copied = await copyToClipboard(text, html);
      if (!copied) {
        toast.error("Could not copy the selected table data.");
        return;
      }

      const formatLabel = TABLE_COPY_FORMATS.find((item) => item.format === format)?.label ?? format;
      toast.success(
        `Copied ${copyRows.length} row${copyRows.length === 1 ? "" : "s"} and ${copyColumns.length} column${copyColumns.length === 1 ? "" : "s"} as ${formatLabel}`,
      );
    },
    [normalizedRange, paginatedRows, rows, selectedColumnIds, selectedIds, tableName, visibleColumns],
  );

  useEffect(() => {
    if (!normalizedRange) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "c") return;
      const active = document.activeElement as HTMLElement | null;
      if (active?.closest("input, textarea, select, [contenteditable='true']")) return;
      e.preventDefault();
      void handleCopyFormat("tsv");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [normalizedRange, handleCopyFormat]);

  const handleBulkDelete = () => {
    if (!onDeleteRows || selectedIds.length === 0) return;
    setPendingDeleteIds(selectedIds);
  };

  const confirmBulkDelete = () => {
    if (!onDeleteRows || !pendingDeleteIds?.length) return;
    onDeleteRows(pendingDeleteIds);
    setRowSelection({});
    setPendingDeleteIds(null);
  };

  const handleResizeStart = (e: React.PointerEvent, col: TableColumn) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startWidth = getColumnWidth(col);
    let currentWidth = startWidth;
    const minWidth = getMinimumColumnWidth(col);
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);

    const onMove = (moveEvt: PointerEvent) => {
      currentWidth = Math.max(minWidth, Math.min(640, startWidth + (moveEvt.clientX - startX)));
      onUpdateColumn?.({ ...col, width: Math.round(currentWidth) });
    };

    const onUp = (upEvt: PointerEvent) => {
      target.releasePointerCapture(upEvt.pointerId);
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", onUp);
      target.removeEventListener("pointercancel", onUp);
      onUpdateColumn?.({ ...col, width: Math.round(currentWidth) });
    };

    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", onUp);
    target.addEventListener("pointercancel", onUp);
  };

  const handleAutoFitColumn = (column: TableColumn) => {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) {
      toast.error("Could not measure the column content.");
      return;
    }
    context.font = `13px ${getComputedStyle(document.documentElement).fontFamily}`;
    const width = calculateAutoColumnWidth(column, rows, (text) => context.measureText(text).width);
    onUpdateColumn?.({ ...column, width });
  };

  const borderClass = verticalLines
    ? "border-r border-[var(--notion-border,var(--color-line))]"
    : "border-r border-transparent";

  const sequenceCols = visibleColumns.filter(
    (c) => c.type === "sequence" && c.config?.sequenceName,
  );

  return (
    <div className="flex flex-1 flex-col overflow-hidden min-h-0">
      {/* Selection Action Pill Bar */}
      {(selectedIds.length > 0 || selectedColumnIds.length > 0) && (
        <div
          role="status"
          aria-live="polite"
          className="mb-8 flex flex-wrap items-center justify-between gap-8 rounded-lg border border-[#2383e2]/30 bg-[var(--notion-surface,var(--color-field))] px-12 py-6 shadow-md animate-in fade-in-0 slide-in-from-top-1 duration-150 motion-reduce:animate-none"
        >
          <div className="flex items-center gap-8 text-caption">
            <span className="inline-flex items-center justify-center rounded bg-[#2383e2] px-6 py-1 text-[11px] font-bold text-white">
              {selectedIds.length + selectedColumnIds.length}
            </span>
            <span className="font-medium text-primary">
              {selectedIds.length > 0 &&
                `${selectedIds.length} row${selectedIds.length === 1 ? "" : "s"}`}
              {selectedIds.length > 0 && selectedColumnIds.length > 0 && " · "}
              {selectedColumnIds.length > 0 &&
                `${selectedColumnIds.length} column${selectedColumnIds.length === 1 ? "" : "s"}`}
              {" selected"}
            </span>
          </div>
          <div className="flex items-center gap-6">
            {!readOnly &&
              onFillSequenceColumn &&
              sequenceCols.map((seqCol) => (
                <Button
                  key={seqCol.id}
                  variant="outline"
                  size="xs"
                  onClick={() => onFillSequenceColumn(seqCol, selectedIds)}
                  className="gap-4 text-sky-600 dark:text-sky-300 border-sky-500/30"
                >
                  <Sparkles className="size-11" />
                  <span>Assign {seqCol.name}</span>
                </Button>
              ))}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="xs" className="gap-4">
                  <Copy className="size-12" />
                  Copy as
                  <ChevronDown className="size-11" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-240">
                {TABLE_COPY_FORMATS.map(({ format, label }) =>
                  format === "json-kv" && effectiveCopyColumnCount !== 2 ? null : (
                    <DropdownMenuItem
                      key={format}
                      onClick={() => void handleCopyFormat(format)}
                      className="gap-8 cursor-pointer"
                    >
                      <Copy className="size-13 text-secondary" />
                      <span>{label}</span>
                    </DropdownMenuItem>
                  ),
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => {
                setRowSelection({});
                setColumnSelection({});
                setCellRange(null);
              }}
            >
              Clear
            </Button>
            {!readOnly && onDeleteRows && selectedIds.length > 0 && (
              <Button variant="destructive" size="xs" onClick={handleBulkDelete} className="gap-4">
                <Trash2 className="size-12" />
                <span>Delete</span>
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Notion Table Container + Shadcn Context Menu */}
      <ContextMenu>
        <ContextMenuTrigger className="relative flex-1 overflow-auto border-y border-[var(--notion-border,var(--color-line))]">
          <DndContext
            sensors={sensors}
            collisionDetection={tableCollisionDetection}
            onDragEnd={handleDragEnd}
          >
          <div className="relative w-max min-w-full">
          <div
            ref={selectionBoxRef}
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 z-[5] hidden rounded-[2px] border-[1.5px] border-[#2383e2] bg-[#2383e2]/10"
          />
          <table
            ref={tableRef}
            className="w-max min-w-full border-collapse text-left"
            data-tanstack-rows={table.getRowModel().rows.length}
          >
            <thead className="sticky top-0 z-10 bg-[var(--notion-bg,var(--color-canvas))] border-b border-[var(--notion-border,var(--color-line))]">
              <tr>
                {/* Select All Gutter */}
                <th
                  className={`w-[54px] min-w-[54px] max-w-[54px] px-4 py-7 text-center ${borderClass}`}
                >
                  <div className="flex items-center justify-center gap-2">
                    <span className="w-12" />
                    <Checkbox
                      checked={allSelected ? true : someSelected ? "indeterminate" : false}
                      onCheckedChange={handleToggleAll}
                      aria-label="Select all rows"
                      className="size-14 rounded-[3px] border-line-strong/40 data-[state=checked]:bg-[#2383e2] data-[state=checked]:border-[#2383e2] cursor-pointer"
                    />
                  </div>
                </th>

                <SortableContext
                  items={visibleColumns.map((column) => `column:${column.id}`)}
                  strategy={horizontalListSortingStrategy}
                >
                  {visibleColumns.map((col) => {
                    const activeSort = sorts.find((s) => s.columnId === col.id);
                    return (
                      <SortableColumnHeader
                        key={col.id}
                        column={col}
                        canDrag={canDragColumns}
                        className={cn(
                          "group/head relative h-34 px-10 py-6 text-[12px] font-medium text-secondary select-none hover:bg-[var(--notion-hover,rgba(55,53,47,0.04))] transition-colors",
                          columnSelection[col.id] && "bg-[#2383e2]/10",
                          borderClass,
                        )}
                      >
                        <div
                          className={cn(
                            "flex items-center justify-between gap-4 pr-6",
                            canDragColumns && "pl-14",
                          )}
                        >
                          <Checkbox
                            checked={Boolean(columnSelection[col.id])}
                            onCheckedChange={(checked) =>
                              handleToggleColumn(col.id, checked === true)
                            }
                            aria-label={`Select column ${col.name}`}
                            title={`Select column ${col.name}`}
                            className="size-14 rounded-[3px] border-line-strong/40 data-[state=checked]:bg-[#2383e2] data-[state=checked]:border-[#2383e2] cursor-pointer"
                          />
                          <UiSdkMenu>
                            <UiSdkMenuTrigger className="flex flex-1 min-w-0 items-center gap-6 text-left outline-none cursor-pointer">
                              <PropertyTypeIcon
                                type={col.type}
                                className="size-13 shrink-0 text-secondary"
                              />
                              <span className="truncate font-medium text-secondary group-hover/head:text-primary">
                                {col.name}
                              </span>
                              {activeSort &&
                                (activeSort.direction === "asc" ? (
                                  <ArrowUp className="size-11 text-[#2383e2] shrink-0" />
                                ) : (
                                  <ArrowDown className="size-11 text-[#2383e2] shrink-0" />
                                ))}
                            </UiSdkMenuTrigger>
                            <UiSdkMenuContent align="start" className="w-[210px]">
                              {!readOnly && onUpdateColumn && (
                                <>
                                  <UiSdkMenuItem
                                    onSelect={() => handleAutoFitColumn(col)}
                                    className="text-caption py-5"
                                  >
                                    <Sparkles className="size-13 text-secondary" />
                                    <span>Auto-fit column width</span>
                                  </UiSdkMenuItem>
                                  <UiSdkMenuSeparator />
                                </>
                              )}
                              <UiSdkMenuItem
                                onSelect={() => onSetSort?.(col.id, "asc")}
                                className="text-caption py-5"
                              >
                                <ArrowUp className="size-13 text-secondary" />
                                <span>Sort ascending</span>
                              </UiSdkMenuItem>
                              <UiSdkMenuItem
                                onSelect={() => onSetSort?.(col.id, "desc")}
                                className="text-caption py-5"
                              >
                                <ArrowDown className="size-13 text-secondary" />
                                <span>Sort descending</span>
                              </UiSdkMenuItem>
                              {!readOnly && col.type === "sequence" && onFillSequenceColumn && (
                                <>
                                  <UiSdkMenuSeparator />
                                  <UiSdkMenuItem
                                    onSelect={() => onFillSequenceColumn(col)}
                                    className="text-caption py-5 text-sky-600 dark:text-sky-300"
                                  >
                                    <Sparkles className="size-13" />
                                    <span>Fill empty with Sequence</span>
                                  </UiSdkMenuItem>
                                </>
                              )}
                              {!readOnly && (
                                <>
                                  <UiSdkMenuSeparator />
                                  <UiSdkMenuItem
                                    onSelect={() => setEditingColumn(col)}
                                    className="text-caption py-5"
                                  >
                                    <Edit3 className="size-13 text-secondary" />
                                    <span>Edit property</span>
                                  </UiSdkMenuItem>
                                  <UiSdkMenuItem
                                    onSelect={() => onHideColumn?.(col.id)}
                                    className="text-caption py-5"
                                  >
                                    <EyeOff className="size-13 text-secondary" />
                                    <span>Hide in view</span>
                                  </UiSdkMenuItem>
                                  <UiSdkMenuSeparator />
                                  <UiSdkMenuItem
                                    destructive
                                    onSelect={() => onDeleteColumn?.(col.id)}
                                    className="text-caption py-5"
                                  >
                                    <Trash2 className="size-13" />
                                    <span>Delete property</span>
                                  </UiSdkMenuItem>
                                </>
                              )}
                            </UiSdkMenuContent>
                          </UiSdkMenu>
                        </div>

                        {!readOnly && onUpdateColumn && (
                          <div
                            onPointerDown={(e) => handleResizeStart(e, col)}
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              onUpdateColumn({ ...col, width: 180 });
                            }}
                            className="absolute top-0 right-0 bottom-0 w-6 cursor-col-resize hover:bg-[#2383e2]/60 transition-colors z-20"
                            title="Drag to resize, double-click to reset"
                          />
                        )}
                      </SortableColumnHeader>
                    );
                  })}
                </SortableContext>

                {/* Add Property Column Button */}
                <th className="w-[38px] min-w-[38px] max-w-[38px] px-4 py-6 text-center">
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() =>
                        setEditingColumn({ id: "", name: "", type: "text", width: 180 })
                      }
                      aria-label="Add property"
                      className="inline-flex size-24 items-center justify-center rounded text-secondary hover:bg-subtle hover:text-primary cursor-pointer"
                      title="Add property"
                    >
                      <Plus className="size-14" />
                    </button>
                  )}
                </th>
              </tr>
            </thead>

            <tbody
              ref={tbodyRef}
              onMouseDown={handleTbodyMouseDown}
              onMouseMove={handleTbodyMouseMove}
              onClickCapture={handleCellClickCapture}
              onContextMenu={handleTbodyContextMenu}
            >
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={visibleColumns.length + 2} className="h-[140px] text-center">
                    <div className="flex flex-col items-center justify-center gap-8 text-secondary">
                      <p className="text-[13px]"> No rows match the current filters.</p>
                      {!readOnly && onAddRow && (
                        <Button variant="outline" size="xs" onClick={onAddRow} className="gap-4">
                          <Plus className="size-12" />
                          <span>New row</span>
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                <SortableContext
                  items={paginatedRowIds}
                  strategy={verticalListSortingStrategy}
                >
                  {paginatedRows.map((row, rowIdx) => (
                    <SortableNotionRow
                      key={row.id}
                      row={row}
                      rowIdx={rowIdx}
                      canDrag={canDragRows}
                      verticalLines={verticalLines}
                      wrapCells={wrapCells}
                      readOnly={readOnly}
                      isDark={isDark}
                      sequences={sequences}
                      columns={visibleColumns}
                      selectedColumnIds={selectedColumnIdSet}
                      isSelected={Boolean(rowSelection[row.id])}
                      onToggleSelect={handleToggleOne}
                      onOpenRow={onOpenRow}
                      onDuplicateRow={onDuplicateRow}
                      onDeleteRow={onDeleteRow}
                      onUpdateCell={onUpdateCell}
                      onUpdateColumn={onUpdateColumn}
                    />
                  ))}
                </SortableContext>
              )}

              {/* Add a row at the end of the table */}
              {!readOnly && onAddRow && (
                <tr
                  onClick={onAddRow}
                  className="border-b border-[var(--notion-border,var(--color-line))] hover:bg-[var(--notion-hover,rgba(55,53,47,0.04))] cursor-pointer transition-colors group"
                >
                  <td className={`px-4 py-7 text-center ${borderClass}`}>
                    <Plus className="size-13 text-secondary/50 group-hover:text-primary mx-auto" />
                  </td>
                  <td
                    colSpan={visibleColumns.length + 1}
                    className="px-10 py-7 text-[13px] text-secondary/70 group-hover:text-primary select-none"
                  >
                    + New row
                  </td>
                </tr>
              )}
            </tbody>

            {/* Sticky Notion Calculate Footer */}
            <tfoot className="sticky bottom-0 z-10 bg-[var(--notion-bg,var(--color-canvas))] border-t border-[var(--notion-border,var(--color-line))]">
              <tr>
                <td
                  className={`px-4 py-6 text-center text-[11px] font-mono text-secondary/70 ${borderClass}`}
                >
                  {totalItems}
                </td>
                {visibleColumns.map((col) => {
                  const calcKey = calculations?.[col.id];
                  const kindOptions = getCalcOptionsForColumnType(col.type);
                  return (
                    <td
                      key={col.id}
                      style={{ width: col.width || 180, minWidth: col.width || 180 }}
                      className={`group/calc h-30 px-10 py-4 ${borderClass}`}
                    >
                      <UiSdkPopover>
                        <UiSdkPopoverTrigger
                          disabled={readOnly}
                          className="flex w-full items-center justify-between text-left outline-none cursor-pointer"
                        >
                          {calcKey ? (
                            <div className="flex w-full items-center justify-between gap-6 truncate">
                              <span className="text-[11px] text-secondary truncate">
                                {getCalculationLabel(calcKey, col.type)}
                              </span>
                              <span className="font-mono text-[12px] font-semibold text-primary">
                                {computeCalculation(rows, col, calcKey)}
                              </span>
                            </div>
                          ) : (
                            <div className="flex w-full items-center justify-end gap-4 text-[11px] text-secondary/60 opacity-0 group-hover/calc:opacity-100 hover:text-primary transition-opacity">
                              <span>Calculate</span>
                              <ChevronDown className="size-11" />
                            </div>
                          )}
                        </UiSdkPopoverTrigger>
                        <UiSdkPopoverContent align="start" className="w-[210px] p-6 bg-popover">
                          <div className="px-6 py-4 text-[10px] font-semibold uppercase tracking-wider text-secondary">
                            Calculate {col.name}
                          </div>
                          <button
                            type="button"
                            onClick={() => onUpdateCalculation?.(col.id, null)}
                            className="flex w-full items-center justify-between rounded-md px-8 py-5 text-caption text-primary hover:bg-subtle cursor-pointer"
                          >
                            <span>None</span>
                            {!calcKey && <Check className="size-12 text-[#2383e2]" />}
                          </button>
                          <div className="my-4 h-px bg-line/60" />
                          <div className="max-h-[220px] overflow-y-auto flex flex-col gap-1">
                            {kindOptions.map((opt) => (
                              <button
                                key={opt.key}
                                type="button"
                                onClick={() => onUpdateCalculation?.(col.id, opt.key)}
                                className="flex w-full items-center justify-between rounded-md px-8 py-5 text-caption text-primary hover:bg-subtle cursor-pointer"
                              >
                                <span>{opt.label}</span>
                                {calcKey === opt.key && (
                                  <Check className="size-12 text-[#2383e2]" />
                                )}
                              </button>
                            ))}
                          </div>
                        </UiSdkPopoverContent>
                      </UiSdkPopover>
                    </td>
                  );
                })}
                <td className="w-[38px]" />
              </tr>
            </tfoot>
            </table>
          </div>
          </DndContext>
        </ContextMenuTrigger>
        <ContextMenuPopup className="w-[225px]">
          <ContextMenuLabel>
            {normalizedRange
              ? (() => {
                  const rCount = normalizedRange.maxRow - normalizedRange.minRow + 1;
                  const cCount = normalizedRange.maxCol - normalizedRange.minCol + 1;
                  return `${rCount} row${rCount === 1 ? "" : "s"} × ${cCount} col${cCount === 1 ? "" : "s"}`;
                })()
              : "Table selection"}
          </ContextMenuLabel>
          <ContextMenuItem onClick={() => void handleCopyFormat("tsv")}>
            <Copy className="size-13 text-[#2383e2]" />
            <span>Copy</span>
            <ContextMenuShortcut>⌘C</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuSub>
            <ContextMenuSubTrigger>
              <ClipboardList className="size-13 text-sky-500" />
              <span>Copy as</span>
            </ContextMenuSubTrigger>
            <ContextMenuSubPopup>
              <ContextMenuItem onClick={() => void handleCopyFormat("tsv")}>
                <Table2 className="size-13 text-emerald-500" />
                <span>TSV (spreadsheet)</span>
              </ContextMenuItem>
              <ContextMenuItem onClick={() => void handleCopyFormat("csv")}>
                <FileSpreadsheet className="size-13 text-green-500" />
                <span>CSV</span>
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuSub>
                <ContextMenuSubTrigger>
                  <Braces className="size-13 text-amber-500" />
                  <span>JSON</span>
                </ContextMenuSubTrigger>
                <ContextMenuSubPopup>
                  <ContextMenuItem onClick={() => void handleCopyFormat("json-objects")}>
                    <Braces className="size-13 text-amber-500" />
                    <span>Array of objects</span>
                  </ContextMenuItem>
                  <ContextMenuItem onClick={() => void handleCopyFormat("json-matrix")}>
                    <Grid2x2 className="size-13 text-orange-500" />
                    <span>2D matrix</span>
                  </ContextMenuItem>
                  {effectiveCopyColumnCount === 2 && (
                    <ContextMenuItem onClick={() => void handleCopyFormat("json-kv")}>
                      <KeyRound className="size-13 text-yellow-500" />
                      <span>Key-value map</span>
                    </ContextMenuItem>
                  )}
                </ContextMenuSubPopup>
              </ContextMenuSub>
              <ContextMenuSub>
                <ContextMenuSubTrigger>
                  <Database className="size-13 text-sky-500" />
                  <span>SQL</span>
                </ContextMenuSubTrigger>
                <ContextMenuSubPopup>
                  <ContextMenuItem onClick={() => void handleCopyFormat("sql-in")}>
                    <ListFilter className="size-13 text-sky-500" />
                    <span>IN clause</span>
                  </ContextMenuItem>
                  <ContextMenuItem onClick={() => void handleCopyFormat("sql-insert")}>
                    <Database className="size-13 text-blue-500" />
                    <span>INSERT statements</span>
                  </ContextMenuItem>
                  <ContextMenuItem onClick={() => void handleCopyFormat("sql-values")}>
                    <Code2 className="size-13 text-indigo-500" />
                    <span>VALUES clause</span>
                  </ContextMenuItem>
                </ContextMenuSubPopup>
              </ContextMenuSub>
              <ContextMenuSeparator />
              <ContextMenuItem onClick={() => void handleCopyFormat("markdown")}>
                <FileText className="size-13 text-purple-500" />
                <span>Markdown table</span>
              </ContextMenuItem>
              <ContextMenuItem onClick={() => void handleCopyFormat("html")}>
                <FileCode className="size-13 text-rose-500" />
                <span>HTML table</span>
              </ContextMenuItem>
            </ContextMenuSubPopup>
          </ContextMenuSub>
          {(contextRow && onOpenRow) || normalizedRange ? <ContextMenuSeparator /> : null}
          {contextRow && onOpenRow && (
            <ContextMenuItem onClick={() => onOpenRow(contextRow)}>
              <Edit3 className="size-13 text-violet-500" />
              <span>Open row details</span>
            </ContextMenuItem>
          )}
          {normalizedRange && (
            <ContextMenuItem onClick={() => setCellRange(null)}>
              <X className="size-13 text-rose-500" />
              <span>Clear selection</span>
            </ContextMenuItem>
          )}
        </ContextMenuPopup>
      </ContextMenu>

      <TablePaginationBar
        page={page}
        pageSize={pageSize}
        totalPages={totalPages}
        totalItems={totalItems}
        startIdx={startIdx}
        endIdx={endIdx}
        loading={isPageLoading}
        onPageChange={onPageChange}
        onPageSizeChange={onPageSizeChange}
      />

      <ColumnManagerDialog
        open={Boolean(editingColumn)}
        onOpenChange={(open) => !open && setEditingColumn(null)}
        column={editingColumn?.id ? editingColumn : null}
        sequences={sequences}
        onSave={(col) => {
          if (editingColumn?.id) {
            onUpdateColumn?.(col);
          } else {
            onAddColumn?.(col);
          }
          setEditingColumn(null);
        }}
      />
      <Dialog
        open={pendingDeleteIds !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDeleteIds(null);
        }}
      >
        <DialogContent role="alertdialog" widthClass="max-w-[420px]" className="gap-12 p-20">
          <DialogHeader className="gap-8 border-0 pb-0">
            <DialogTitle>
              Delete {pendingDeleteIds?.length ?? 0} selected row
              {pendingDeleteIds?.length === 1 ? "" : "s"}?
            </DialogTitle>
            <DialogDescription>
              This will permanently delete the selected rows. This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="border-0 pt-4">
            <Button autoFocus variant="outline" size="sm" onClick={() => setPendingDeleteIds(null)}>
              Cancel
            </Button>
            <Button variant="destructive" size="sm" onClick={confirmBulkDelete}>
              Delete {pendingDeleteIds?.length ?? 0} row
              {pendingDeleteIds?.length === 1 ? "" : "s"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default TableGrid;
