import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  Copy,
  Filter,
  FilterX,
  GripVertical,
  RotateCcw,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { GEIST_MONO_STACK } from "@/lib/fonts";
import type { WorkbookColumnMeta } from "./api";
import { CellDetailPanel } from "./cell-detail-panel";
import {
  type ColumnFilter,
  ColumnHeaderMenu,
  type ColumnSort,
  compareCells,
  isNumericKind,
  matchesFilter,
} from "./column-header-menu";
import {
  type CopyFormat,
  copyToClipboard,
  formatAsCsv,
  formatAsHtmlTable,
  formatAsJsonKeyValue,
  formatAsJsonMatrix,
  formatAsJsonObjects,
  formatAsMarkdownTable,
  formatAsSqlInClause,
  formatAsSqlInsert,
  formatAsSqlValues,
  formatAsTsv,
  inferTableNameFromQuery,
} from "./copy-formatters";
import { OverlayScrollArea } from "./overlay-scroll-area";
import {
  type Cell,
  type ColumnKind,
  cellToText,
  HighlightedText,
  KIND_ICON,
  resolveKind,
} from "./results-utils";
import { type ContextMenuPosition, TableContextMenu } from "./table-context-menu";

const ROW_INDEX_WIDTH = 52;
const DEFAULT_COL_WIDTH = 160;
const MIN_COL_WIDTH = 72;
const MAX_DISPLAY_CHARS = 200;
const ROW_HEIGHT = 30;
const OVERSCAN = 16;

export type Selection =
  | {
      kind: "range";
      startRow: number;
      endRow: number;
      startPos: number;
      endPos: number;
      anchor: { row: number; pos: number };
    }
  | {
      kind: "rows";
      items: number[];
      anchor: number;
    }
  | {
      kind: "columns";
      items: number[];
      anchor: number;
    }
  | null;

function cellClass(cell: Cell, kind: ColumnKind): string {
  if (cell === null) return "italic text-placeholder";
  switch (kind) {
    case "Integer":
    case "Double":
      return "tabular-nums text-[#2563eb] dark:text-[#60a5fa]";
    case "Boolean":
      return "text-[#7c3aed] dark:text-[#a78bfa]";
    case "Json":
      return "text-[#b45309] dark:text-[#fbbf24]";
    case "Date":
    case "Timestamp":
      return "tabular-nums text-[#a16207] dark:text-[#fcd34d]";
    default:
      return "text-primary";
  }
}

function displayCell(cell: Cell): string {
  const text = cellToText(cell);
  return text.length <= MAX_DISPLAY_CHARS ? text : `${text.slice(0, MAX_DISPLAY_CHARS - 1)}…`;
}

function moveItem(order: number[], fromPos: number, toPos: number): number[] {
  if (fromPos === toPos) return order;
  const next = [...order];
  const [moved] = next.splice(fromPos, 1);
  if (moved === undefined) return order;
  next.splice(toPos, 0, moved);
  return next;
}

function range(a: number, b: number): number[] {
  const [lo, hi] = a <= b ? [a, b] : [b, a];
  return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
}

function toggle(items: number[], value: number): number[] {
  return items.includes(value) ? items.filter((item) => item !== value) : [...items, value];
}

function tsvField(cell: Cell): string {
  return cell === null ? "" : String(cell).replace(/[\t\r\n]+/g, " ");
}

/** Remount with a `key` derived from the column list to reset order and widths. */
export function ResultsDataTable({
  columns,
  rows,
  visibleColumns,
  query,
  executedQuery,
}: {
  columns: WorkbookColumnMeta[];
  rows: Cell[][];
  /** Original column indexes to show; null shows every column. */
  visibleColumns: number[] | null;
  query: string;
  executedQuery?: string;
}) {
  const [order, setOrder] = useState<number[]>(() => columns.map((_, i) => i));
  const [widths, setWidths] = useState<Record<number, number>>({});
  const [dragFromPos, setDragFromPos] = useState<number | null>(null);
  const [dropPos, setDropPos] = useState<number | null>(null);
  const [panelWidth, setPanelWidth] = useState(340);
  const [sort, setSort] = useState<ColumnSort | null>(null);
  const [columnFilters, setColumnFilters] = useState<Record<number, ColumnFilter>>({});
  const [activeHeaderMenu, setActiveHeaderMenu] = useState<{
    colIndex: number;
    x: number;
    y: number;
  } | null>(null);
  const [contextMenuColIndex, setContextMenuColIndex] = useState<number | null>(null);

  // Ultra-fast kind detection: sample up to 30 rows instead of mapping all rows
  const kinds = useMemo(() => {
    return columns.map((col, i) => {
      if (col.type) return resolveKind(col.type, []);
      const sample: Cell[] = [];
      const limit = Math.min(rows.length, 30);
      for (let r = 0; r < limit; r++) {
        const val = rows[r]?.[i] ?? null;
        if (val !== null) sample.push(val);
      }
      return resolveKind(col.type, sample);
    });
  }, [columns, rows]);

  // Compute filtered rows
  const filteredRows = useMemo(() => {
    const filterList = Object.values(columnFilters).filter((f) => {
      if (
        f.operator === "is_null" ||
        f.operator === "not_null" ||
        f.operator === "is_true" ||
        f.operator === "is_false"
      ) {
        return true;
      }
      return f.value.trim().length > 0;
    });

    if (filterList.length === 0) return rows;

    return rows.filter((row) =>
      filterList.every((filter) => {
        const cell = row[filter.colIndex] ?? null;
        const kind = kinds[filter.colIndex] ?? "Any";
        return matchesFilter(cell, filter, kind);
      }),
    );
  }, [rows, columnFilters, kinds]);

  // Compute sorted rows
  const displayedRows = useMemo(() => {
    if (!sort) return filteredRows;

    const { colIndex, direction } = sort;
    const kind = kinds[colIndex] ?? "Any";

    const shallow = [...filteredRows];
    shallow.sort((a, b) => {
      const cellA = a[colIndex] ?? null;
      const cellB = b[colIndex] ?? null;
      return compareCells(cellA, cellB, kind, direction);
    });
    return shallow;
  }, [filteredRows, sort, kinds]);

  const [selectionState, setSelectionState] = useState<{ rows: Cell[][]; value: Selection }>({
    rows: displayedRows,
    value: null,
  });
  const [copiedLabel, setCopiedLabel] = useState<string | null>(null);
  const resizingRef = useRef(false);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const copiedTimer = useRef<number | undefined>(undefined);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(600);

  // Track viewport scroll and size for high-fps virtual windowing
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    setViewportHeight(el.clientHeight || 600);

    let rafId: number | null = null;
    const onScroll = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        if (el) setScrollTop(el.scrollTop);
      });
    };

    el.addEventListener("scroll", onScroll, { passive: true });
    const ro = new ResizeObserver(() => {
      if (el) setViewportHeight(el.clientHeight || 600);
    });
    ro.observe(el);

    return () => {
      el.removeEventListener("scroll", onScroll);
      ro.disconnect();
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, []);

  // Selections refer to positions in `displayedRows`, so they reset whenever displayed rows change.
  const selection = selectionState.rows === displayedRows ? selectionState.value : null;
  const setSelection = (value: Selection) => setSelectionState({ rows: displayedRows, value });

  const toggleSort = (colIndex: number) => {
    if (!sort || sort.colIndex !== colIndex) {
      setSort({ colIndex, direction: "asc" });
    } else if (sort.direction === "asc") {
      setSort({ colIndex, direction: "desc" });
    } else {
      setSort(null);
    }
  };

  const setColumnFilter = (filter: ColumnFilter | null) => {
    if (!filter) {
      if (activeHeaderMenu) {
        setColumnFilters((prev) => {
          const next = { ...prev };
          delete next[activeHeaderMenu.colIndex];
          return next;
        });
      }
    } else {
      setColumnFilters((prev) => ({
        ...prev,
        [filter.colIndex]: filter,
      }));
    }
  };

  const removeColumnFilter = (colIndex: number) => {
    setColumnFilters((prev) => {
      const next = { ...prev };
      delete next[colIndex];
      return next;
    });
  };

  const clearAllFiltersAndSort = () => {
    setColumnFilters({});
    setSort(null);
  };

  const activeFilterList = useMemo(() => {
    return Object.values(columnFilters).filter((f) => {
      if (
        f.operator === "is_null" ||
        f.operator === "not_null" ||
        f.operator === "is_true" ||
        f.operator === "is_false"
      ) {
        return true;
      }
      return f.value.trim().length > 0;
    });
  }, [columnFilters]);

  useEffect(() => () => window.clearTimeout(copiedTimer.current), []);

  const displayOrder = useMemo(() => {
    if (!visibleColumns) return order;
    const visible = new Set(visibleColumns);
    return order.filter((colIndex) => visible.has(colIndex));
  }, [order, visibleColumns]);

  const selectedRows = useMemo(
    () => new Set(selection?.kind === "rows" ? selection.items : []),
    [selection],
  );
  const selectedCols = useMemo(
    () => new Set(selection?.kind === "columns" ? selection.items : []),
    [selection],
  );

  const rangeBounds = useMemo(() => {
    if (selection?.kind !== "range") return null;
    return {
      minRow: Math.min(selection.startRow, selection.endRow),
      maxRow: Math.max(selection.startRow, selection.endRow),
      minPos: Math.min(selection.startPos, selection.endPos),
      maxPos: Math.max(selection.startPos, selection.endPos),
    };
  }, [selection]);

  const selectedCell = useMemo(() => {
    if (!rangeBounds) return null;
    if (rangeBounds.minRow === rangeBounds.maxRow && rangeBounds.minPos === rangeBounds.maxPos) {
      const col = displayOrder[rangeBounds.minPos];
      if (col !== undefined) return { row: rangeBounds.minRow, col };
    }
    return null;
  }, [rangeBounds, displayOrder]);

  const [isDraggingRange, setIsDraggingRange] = useState(false);
  const dragAnchorRef = useRef<{ row: number; pos: number } | null>(null);
  const [contextMenuPos, setContextMenuPos] = useState<ContextMenuPosition | null>(null);

  useEffect(() => {
    const onWindowMouseUp = () => {
      setIsDraggingRange(false);
      dragAnchorRef.current = null;
    };
    window.addEventListener("mouseup", onWindowMouseUp);
    return () => window.removeEventListener("mouseup", onWindowMouseUp);
  }, []);

  const onCellMouseDown = (rowIdx: number, pos: number, event: React.MouseEvent) => {
    if (event.button === 2) return; // Right-click handled by onContextMenu
    viewportRef.current?.focus();

    if (event.shiftKey && selection?.kind === "range") {
      const anchor = selection.anchor;
      setSelection({
        kind: "range",
        startRow: anchor.row,
        endRow: rowIdx,
        startPos: anchor.pos,
        endPos: pos,
        anchor,
      });
      return;
    }

    setIsDraggingRange(true);
    dragAnchorRef.current = { row: rowIdx, pos };
    setSelection({
      kind: "range",
      startRow: rowIdx,
      endRow: rowIdx,
      startPos: pos,
      endPos: pos,
      anchor: { row: rowIdx, pos },
    });
  };

  const rafSelectionRef = useRef<number | null>(null);
  const onCellMouseEnter = (rowIdx: number, pos: number) => {
    if (!isDraggingRange || !dragAnchorRef.current) return;
    const anchor = dragAnchorRef.current;
    if (selection?.kind === "range" && selection.endRow === rowIdx && selection.endPos === pos) {
      return;
    }
    if (rafSelectionRef.current !== null) {
      cancelAnimationFrame(rafSelectionRef.current);
    }
    rafSelectionRef.current = requestAnimationFrame(() => {
      rafSelectionRef.current = null;
      setSelection({
        kind: "range",
        startRow: anchor.row,
        endRow: rowIdx,
        startPos: anchor.pos,
        endPos: pos,
        anchor,
      });
    });
  };

  const onCellContextMenu = (rowIdx: number, pos: number, event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();

    const isInRange =
      rangeBounds !== null &&
      rowIdx >= rangeBounds.minRow &&
      rowIdx <= rangeBounds.maxRow &&
      pos >= rangeBounds.minPos &&
      pos <= rangeBounds.maxPos;

    const isRowInRows = selection?.kind === "rows" && selection.items.includes(rowIdx);
    const colIndex = displayOrder[pos];
    const isColInCols =
      colIndex !== undefined && selection?.kind === "columns" && selection.items.includes(colIndex);

    if (!isInRange && !isRowInRows && !isColInCols) {
      setSelection({
        kind: "range",
        startRow: rowIdx,
        endRow: rowIdx,
        startPos: pos,
        endPos: pos,
        anchor: { row: rowIdx, pos },
      });
    }

    setContextMenuColIndex(colIndex ?? null);
    setContextMenuPos({ x: event.clientX, y: event.clientY });
  };

  const selectionSummary = useMemo(() => {
    if (!selection) return "No selection";
    if (selection.kind === "range" && rangeBounds) {
      const rowCount = rangeBounds.maxRow - rangeBounds.minRow + 1;
      const colCount = rangeBounds.maxPos - rangeBounds.minPos + 1;
      if (rowCount === 1 && colCount === 1) {
        const col = columns[displayOrder[rangeBounds.minPos] ?? 0];
        return `Cell (${rangeBounds.minRow + 1}, ${col?.name ?? ""})`;
      }
      return `${rowCount} row${rowCount === 1 ? "" : "s"} × ${colCount} col${colCount === 1 ? "" : "s"} (${rowCount * colCount} cells)`;
    }
    if (selection.kind === "rows") {
      return `${selection.items.length} row${selection.items.length === 1 ? "" : "s"} (all columns)`;
    }
    if (selection.kind === "columns") {
      return `${selection.items.length} column${selection.items.length === 1 ? "" : "s"} (all rows)`;
    }
    return "";
  }, [selection, rangeBounds, displayOrder, columns]);

  const widthFor = (colIndex: number) => widths[colIndex] ?? DEFAULT_COL_WIDTH;
  const tableWidth = ROW_INDEX_WIDTH + displayOrder.reduce((sum, i) => sum + widthFor(i), 0);

  const flashCopied = (label: string) => {
    setCopiedLabel(label);
    window.clearTimeout(copiedTimer.current);
    copiedTimer.current = window.setTimeout(() => setCopiedLabel(null), 1400);
  };

  const getSelectedDataSlice = useCallback(() => {
    if (!selection) return null;

    if (selection.kind === "range" && rangeBounds) {
      const selectedColIndices: number[] = [];
      for (let p = rangeBounds.minPos; p <= rangeBounds.maxPos; p++) {
        const c = displayOrder[p];
        if (c !== undefined) selectedColIndices.push(c);
      }

      const targetColumns = selectedColIndices.map((i) => columns[i] ?? { name: `col_${i}` });
      const targetKinds = selectedColIndices.map((i) => kinds[i] ?? "Any");

      const matrix: Cell[][] = [];
      for (let r = rangeBounds.minRow; r <= rangeBounds.maxRow; r++) {
        const rowData = displayedRows[r];
        if (rowData) {
          matrix.push(selectedColIndices.map((c) => rowData[c] ?? null));
        }
      }

      return { targetColumns, targetKinds, matrix };
    }

    if (selection.kind === "rows") {
      const targetColumns = displayOrder.map((i) => columns[i] ?? { name: `col_${i}` });
      const targetKinds = displayOrder.map((i) => kinds[i] ?? "Any");
      const sortedRows = [...selection.items].sort((a, b) => a - b);
      const matrix: Cell[][] = sortedRows.map((r) =>
        displayOrder.map((c) => displayedRows[r]?.[c] ?? null),
      );
      return { targetColumns, targetKinds, matrix };
    }

    if (selection.kind === "columns") {
      const targetColIndices = displayOrder.filter((i) => selection.items.includes(i));
      const targetColumns = targetColIndices.map((i) => columns[i] ?? { name: `col_${i}` });
      const targetKinds = targetColIndices.map((i) => kinds[i] ?? "Any");
      const matrix: Cell[][] = displayedRows.map((row) =>
        targetColIndices.map((c) => row[c] ?? null),
      );
      return { targetColumns, targetKinds, matrix };
    }

    return null;
  }, [selection, rangeBounds, displayOrder, columns, kinds, displayedRows]);

  const executeCopy = useCallback(
    async (format: CopyFormat = "tsv") => {
      const data = getSelectedDataSlice();
      if (!data || data.matrix.length === 0 || data.targetColumns.length === 0) return;

      const { targetColumns, targetKinds, matrix } = data;
      const inferredTable = inferTableNameFromQuery(executedQuery || query);

      let text = "";
      let html: string | undefined;
      let label = "";

      switch (format) {
        case "tsv":
          text = formatAsTsv(targetColumns, matrix, matrix.length > 1 || targetColumns.length > 1);
          html = formatAsHtmlTable(targetColumns, matrix);
          label = `Copied ${matrix.length} row${matrix.length === 1 ? "" : "s"} as TSV`;
          break;
        case "csv":
          text = formatAsCsv(targetColumns, matrix, matrix.length > 1 || targetColumns.length > 1);
          label = `Copied ${matrix.length} row${matrix.length === 1 ? "" : "s"} as CSV`;
          break;
        case "json-objects":
          text = formatAsJsonObjects(targetColumns, matrix);
          label = `Copied ${matrix.length} object${matrix.length === 1 ? "" : "s"} as JSON`;
          break;
        case "json-matrix":
          text = formatAsJsonMatrix(matrix);
          label = `Copied ${matrix.length}×${targetColumns.length} matrix as JSON`;
          break;
        case "json-kv":
          text = formatAsJsonKeyValue(matrix);
          label = `Copied key-value map as JSON`;
          break;
        case "sql-in":
          text = formatAsSqlInClause(targetColumns, matrix, targetKinds);
          label = `Copied SQL IN clause`;
          break;
        case "sql-insert":
          text = formatAsSqlInsert(inferredTable, targetColumns, matrix, targetKinds);
          label = `Copied SQL INSERT into "${inferredTable}"`;
          break;
        case "sql-values":
          text = formatAsSqlValues(matrix, targetKinds);
          label = `Copied SQL VALUES (${matrix.length} rows)`;
          break;
        case "markdown":
          text = formatAsMarkdownTable(targetColumns, matrix, targetKinds);
          label = `Copied Markdown table`;
          break;
        case "html":
          text = formatAsHtmlTable(targetColumns, matrix);
          html = text;
          label = `Copied HTML table`;
          break;
      }

      await copyToClipboard(text, html);
      flashCopied(label);
    },
    [getSelectedDataSlice, executedQuery, query],
  );

  const selectionStats = useMemo(() => {
    if (isDraggingRange) {
      if (rangeBounds) {
        const rowCount = rangeBounds.maxRow - rangeBounds.minRow + 1;
        const colCount = rangeBounds.maxPos - rangeBounds.minPos + 1;
        return {
          totalCells: rowCount * colCount,
          count: rowCount * colCount,
          numericCount: 0,
          sum: null,
          avg: null,
          min: null,
          max: null,
        };
      }
      return null;
    }
    const data = getSelectedDataSlice();
    if (!data || data.matrix.length === 0) return null;
    const { matrix, targetColumns } = data;
    let count = 0;
    let numericCount = 0;
    let sum = 0;
    let min = Infinity;
    let max = -Infinity;

    for (const row of matrix) {
      for (const cell of row) {
        if (cell !== null && cell !== undefined && cell !== "") {
          count++;
          if (typeof cell === "number") {
            numericCount++;
            sum += cell;
            if (cell < min) min = cell;
            if (cell > max) max = cell;
          } else if (typeof cell === "string" && /^-?\d+(\.\d+)?$/.test(cell.trim())) {
            const num = Number(cell);
            if (!isNaN(num)) {
              numericCount++;
              sum += num;
              if (num < min) min = num;
              if (num > max) max = num;
            }
          }
        }
      }
    }

    return {
      totalCells: matrix.length * (targetColumns.length || 1),
      count,
      numericCount,
      sum: numericCount > 0 ? sum : null,
      avg: numericCount > 0 ? sum / numericCount : null,
      min: numericCount > 0 ? min : null,
      max: numericCount > 0 ? max : null,
    };
  }, [getSelectedDataSlice, isDraggingRange, rangeBounds]);

  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "c") {
        const textSelection = window.getSelection();
        if (textSelection && !textSelection.isCollapsed) return;
        const target = e.target as HTMLElement | null;
        if (
          target &&
          (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
        ) {
          return;
        }
        if (!selection) return;
        e.preventDefault();
        void executeCopy("tsv");
      }
    };
    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown);
  }, [selection, executeCopy]);

  const scrollCellIntoView = (row: number, col: number) => {
    const el = viewportRef.current;
    if (!el) return;
    const targetTop = row * ROW_HEIGHT;
    if (targetTop < el.scrollTop) {
      el.scrollTop = targetTop;
    } else if (targetTop + ROW_HEIGHT > el.scrollTop + el.clientHeight - 44) {
      el.scrollTop = targetTop + ROW_HEIGHT - el.clientHeight + 44;
    }
    requestAnimationFrame(() => {
      el.querySelector(`[data-cell="${row}:${col}"]`)?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
      });
    });
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      setSelection(null);
      setContextMenuPos(null);
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "c") {
      const textSelection = window.getSelection();
      if (textSelection && !textSelection.isCollapsed) return;
      if (!selection) return;
      event.preventDefault();
      void executeCopy("tsv");
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a") {
      if (displayedRows.length === 0 || displayOrder.length === 0) return;
      event.preventDefault();
      setSelection({
        kind: "range",
        startRow: 0,
        endRow: displayedRows.length - 1,
        startPos: 0,
        endPos: displayOrder.length - 1,
        anchor: { row: 0, pos: 0 },
      });
      return;
    }

    if (selection?.kind === "range") {
      const isShift = event.shiftKey;
      let nextRow = selection.endRow;
      let nextPos = selection.endPos;

      if (event.key === "ArrowDown" || (event.key === "Enter" && !isShift)) {
        nextRow = Math.min(displayedRows.length - 1, nextRow + 1);
      } else if (event.key === "ArrowUp" || (event.key === "Enter" && isShift)) {
        nextRow = Math.max(0, nextRow - 1);
      } else if (event.key === "ArrowRight" || (event.key === "Tab" && !isShift)) {
        nextPos = Math.min(displayOrder.length - 1, nextPos + 1);
      } else if (event.key === "ArrowLeft" || (event.key === "Tab" && isShift)) {
        nextPos = Math.max(0, nextPos - 1);
      } else {
        return;
      }

      event.preventDefault();

      if (isShift && event.key.startsWith("Arrow")) {
        setSelection({
          ...selection,
          endRow: nextRow,
          endPos: nextPos,
        });
      } else {
        setSelection({
          kind: "range",
          startRow: nextRow,
          endRow: nextRow,
          startPos: nextPos,
          endPos: nextPos,
          anchor: { row: nextRow, pos: nextPos },
        });
      }

      const nextCol = displayOrder[nextPos];
      if (nextCol !== undefined) {
        scrollCellIntoView(nextRow, nextCol);
      }
      return;
    }
  };

  const handleNavigate = (dir: "prevRow" | "nextRow" | "prevCol" | "nextCol") => {
    if (!selectedCell) return;
    let nextRow = selectedCell.row;
    const curPos = displayOrder.indexOf(selectedCell.col);
    let nextPos = curPos;

    if (dir === "prevRow") nextRow = Math.max(0, nextRow - 1);
    else if (dir === "nextRow") nextRow = Math.min(displayedRows.length - 1, nextRow + 1);
    else if (dir === "prevCol") nextPos = Math.max(0, nextPos - 1);
    else if (dir === "nextCol") nextPos = Math.min(displayOrder.length - 1, nextPos + 1);

    const nextCol = displayOrder[nextPos];
    if (nextCol === undefined) return;
    setSelection({
      kind: "range",
      startRow: nextRow,
      endRow: nextRow,
      startPos: nextPos,
      endPos: nextPos,
      anchor: { row: nextRow, pos: nextPos },
    });
    scrollCellIntoView(nextRow, nextCol);
  };

  const handleSelectCol = (newColIndex: number) => {
    if (!selectedCell) return;
    const newPos = displayOrder.indexOf(newColIndex);
    if (newPos === -1) return;
    setSelection({
      kind: "range",
      startRow: selectedCell.row,
      endRow: selectedCell.row,
      startPos: newPos,
      endPos: newPos,
      anchor: { row: selectedCell.row, pos: newPos },
    });
    scrollCellIntoView(selectedCell.row, newColIndex);
  };

  const onRowHeaderClick = (rowIdx: number, event: React.MouseEvent) => {
    viewportRef.current?.focus();
    if (event.shiftKey && selection?.kind === "rows") {
      setSelection({
        kind: "rows",
        items: range(selection.anchor, rowIdx),
        anchor: selection.anchor,
      });
    } else if ((event.metaKey || event.ctrlKey) && selection?.kind === "rows") {
      setSelection({ kind: "rows", items: toggle(selection.items, rowIdx), anchor: rowIdx });
    } else {
      setSelection({ kind: "rows", items: [rowIdx], anchor: rowIdx });
    }
  };

  const onColumnHeaderClick = (colIndex: number, pos: number, event: React.MouseEvent) => {
    viewportRef.current?.focus();
    if (event.shiftKey && selection?.kind === "columns") {
      const items = range(selection.anchor, pos)
        .map((p) => displayOrder[p])
        .filter((item): item is number => item !== undefined);
      setSelection({ kind: "columns", items, anchor: selection.anchor });
    } else if ((event.metaKey || event.ctrlKey) && selection?.kind === "columns") {
      setSelection({ kind: "columns", items: toggle(selection.items, colIndex), anchor: pos });
    } else if (
      selection?.kind === "columns" &&
      selection.items.length === 1 &&
      selection.items[0] === colIndex
    ) {
      setSelection(null);
    } else {
      setSelection({ kind: "columns", items: [colIndex], anchor: pos });
    }
  };

  const onCornerClick = () => {
    if (displayedRows.length === 0 || displayOrder.length === 0) return;
    const isAllSelected =
      selection?.kind === "range" &&
      rangeBounds?.minRow === 0 &&
      rangeBounds?.maxRow === displayedRows.length - 1 &&
      rangeBounds?.minPos === 0 &&
      rangeBounds?.maxPos === displayOrder.length - 1;

    if (isAllSelected) {
      setSelection(null);
    } else {
      setSelection({
        kind: "range",
        startRow: 0,
        endRow: displayedRows.length - 1,
        startPos: 0,
        endPos: displayOrder.length - 1,
        anchor: { row: 0, pos: 0 },
      });
    }
  };

  const startResize = (colIndex: number, event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    resizingRef.current = true;
    const startX = event.clientX;
    const startWidth = widthFor(colIndex);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    let rafId: number | null = null;
    let nextWidth = startWidth;

    const onMove = (moveEvent: MouseEvent) => {
      nextWidth = Math.max(MIN_COL_WIDTH, startWidth + moveEvent.clientX - startX);
      if (rafId === null) {
        rafId = requestAnimationFrame(() => {
          rafId = null;
          setWidths((prev) => {
            if (prev[colIndex] === nextWidth) return prev;
            return { ...prev, [colIndex]: nextWidth };
          });
        });
      }
    };
    const onUp = () => {
      resizingRef.current = false;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      setWidths((prev) => ({ ...prev, [colIndex]: nextWidth }));
    };
    window.addEventListener("mousemove", onMove, { passive: true });
    window.addEventListener("mouseup", onUp);
  };

  const resetDrag = () => {
    setDragFromPos(null);
    setDropPos(null);
  };

  const allRowsSelected =
    selection?.kind === "rows" && selection.items.length === displayedRows.length;

  const startIdx = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const visibleCount = Math.ceil(viewportHeight / ROW_HEIGHT);
  const endIdx = Math.min(displayedRows.length, startIdx + visibleCount + 2 * OVERSCAN);

  const topSpacerHeight = startIdx * ROW_HEIGHT;
  const bottomSpacerHeight = Math.max(0, (displayedRows.length - endIdx) * ROW_HEIGHT);
  const visibleSlice = displayedRows.slice(startIdx, endIdx);

  return (
    <div className="relative flex h-full min-h-0 w-full min-w-0 flex-1 overflow-hidden">
      <div className="relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {/* Active filters & sorting summary toolbar */}
        {(activeFilterList.length > 0 || sort) && (
          <div className="flex shrink-0 items-center justify-between border-b border-line bg-subtle/70 px-10 py-4 text-[11px] backdrop-blur-xs select-none">
            <div className="flex flex-wrap items-center gap-6 min-w-0">
              <span className="flex items-center gap-4 font-semibold text-primary shrink-0">
                <Filter className="size-12 text-action" />
                <span>Filters:</span>
              </span>

              {sort && (
                <span className="inline-flex items-center gap-4 rounded-control border border-line bg-canvas px-6 py-1.5 text-[11px] font-medium text-primary shadow-2xs">
                  {sort.direction === "asc" ? (
                    <ArrowUp className="size-11 text-action stroke-[2.5]" />
                  ) : (
                    <ArrowDown className="size-11 text-action stroke-[2.5]" />
                  )}
                  <span>
                    {columns[sort.colIndex]?.name}{" "}
                    <span className="text-[10px] text-secondary">
                      ({sort.direction.toUpperCase()})
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setSort(null)}
                    title="Remove sort"
                    className="text-secondary hover:text-primary transition-colors ml-2 p-1"
                  >
                    <X className="size-10" />
                  </button>
                </span>
              )}

              {activeFilterList.map((f) => {
                const colName = columns[f.colIndex]?.name ?? `col_${f.colIndex}`;
                let cond = `"${f.value}"`;
                if (f.operator === "is_null") cond = "is NULL";
                else if (f.operator === "not_null") cond = "is NOT NULL";
                else if (f.operator === "is_true") cond = "is true";
                else if (f.operator === "is_false") cond = "is false";
                else if (f.operator === "equals") cond = `= "${f.value}"`;
                else if (f.operator === "not_equals") cond = `≠ "${f.value}"`;
                else if (f.operator === "gt") cond = `> ${f.value}`;
                else if (f.operator === "gte") cond = `≥ ${f.value}`;
                else if (f.operator === "lt") cond = `< ${f.value}`;
                else if (f.operator === "lte") cond = `≤ ${f.value}`;
                else if (f.operator === "starts_with") cond = `starts with "${f.value}"`;
                else if (f.operator === "ends_with") cond = `ends with "${f.value}"`;
                else if (f.operator === "not_contains") cond = `excludes "${f.value}"`;

                return (
                  <span
                    key={f.colIndex}
                    className="inline-flex items-center gap-4 rounded-control border border-line bg-canvas px-6 py-1.5 text-[11px] font-medium text-primary shadow-2xs"
                  >
                    <span className="text-secondary">{colName}:</span>
                    <span className="font-semibold text-action">{cond}</span>
                    <button
                      type="button"
                      onClick={() => removeColumnFilter(f.colIndex)}
                      title="Remove filter"
                      className="text-secondary hover:text-primary transition-colors ml-2 p-1"
                    >
                      <X className="size-10" />
                    </button>
                  </span>
                );
              })}
            </div>

            <div className="flex items-center gap-8 shrink-0 text-secondary tabular-nums pl-6">
              <span>
                Showing{" "}
                <strong className="text-primary font-semibold">{displayedRows.length}</strong> of{" "}
                <strong>{rows.length}</strong> rows
              </span>
              <button
                type="button"
                onClick={clearAllFiltersAndSort}
                className="rounded-control bg-subtle px-6 py-2 text-[11px] font-medium text-action hover:bg-line/40 transition-colors cursor-pointer"
              >
                Clear all
              </button>
            </div>
          </div>
        )}
        <OverlayScrollArea
          className="flex-1 min-h-0 min-w-0"
          nativeScrollbars
          viewportRef={viewportRef}
          viewportClassName="outline-none"
          viewportProps={{
            tabIndex: 0,
            role: "grid",
            "aria-label": "Query results",
            "aria-rowcount": displayedRows.length,
            onKeyDown,
          }}
        >
          <div className="min-w-full" style={{ width: tableWidth }}>
            <table
              className="border-separate border-spacing-0 text-left"
              style={{ tableLayout: "fixed", width: "100%" }}
            >
              <colgroup>
                <col style={{ width: ROW_INDEX_WIDTH }} />
                {displayOrder.map((colIndex) => (
                  <col key={colIndex} style={{ width: widthFor(colIndex) }} />
                ))}
                <col />
              </colgroup>
              <thead>
                <tr>
                  <th
                    scope="col"
                    onClick={onCornerClick}
                    title={allRowsSelected ? "Clear selection" : "Select all rows"}
                    className={`sticky left-0 top-0 z-30 h-[44px] cursor-pointer border-b border-r border-line p-0 text-center align-middle text-[10px] font-medium uppercase tracking-wide text-secondary ${
                      allRowsSelected
                        ? "bg-[#e8eeff] text-indigo-700 dark:bg-[#1f2338] dark:text-indigo-300 font-semibold"
                        : "bg-subtle hover:text-primary"
                    }`}
                  >
                    #
                  </th>
                  {displayOrder.map((colIndex, pos) => {
                    const col = columns[colIndex] ?? { name: String(colIndex) };
                    const kind = kinds[colIndex] ?? "Any";
                    const { Icon, className: iconClass } = KIND_ICON[kind];
                    const isColInRange =
                      rangeBounds !== null &&
                      pos >= rangeBounds.minPos &&
                      pos <= rangeBounds.maxPos;
                    const isSelected = selectedCols.has(colIndex) || isColInRange;
                    const isCellColumn = selectedCell?.col === colIndex;
                    const isDropTarget =
                      dropPos === pos && dragFromPos !== null && dragFromPos !== pos;
                    const dropEdge =
                      isDropTarget && dragFromPos !== null
                        ? dragFromPos < pos
                          ? "shadow-[inset_-2px_0_0_var(--color-primary)]"
                          : "shadow-[inset_2px_0_0_var(--color-primary)]"
                        : "";

                    const isSorted = sort?.colIndex === colIndex;
                    const isSortedAsc = isSorted && sort.direction === "asc";
                    const isSortedDesc = isSorted && sort.direction === "desc";
                    const currentFilter = columnFilters[colIndex];
                    const hasFilter = Boolean(
                      currentFilter &&
                        (currentFilter.operator === "is_null" ||
                          currentFilter.operator === "not_null" ||
                          currentFilter.operator === "is_true" ||
                          currentFilter.operator === "is_false" ||
                          currentFilter.value.trim().length > 0),
                    );

                    return (
                      <th
                        key={colIndex}
                        scope="col"
                        draggable
                        aria-selected={isSelected}
                        aria-sort={isSorted ? (isSortedAsc ? "ascending" : "descending") : "none"}
                        title={`${col.name} · ${kind}`}
                        onClick={(event) => onColumnHeaderClick(colIndex, pos, event)}
                        onContextMenu={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          if (!selectedCols.has(colIndex) && !isColInRange) {
                            setSelection({ kind: "columns", items: [colIndex], anchor: pos });
                          }
                          setContextMenuColIndex(colIndex);
                          setContextMenuPos({ x: event.clientX, y: event.clientY });
                        }}
                        onDragStart={(event) => {
                          if (resizingRef.current) {
                            event.preventDefault();
                            return;
                          }
                          event.dataTransfer.effectAllowed = "move";
                          event.dataTransfer.setData("text/plain", col.name);
                          setDragFromPos(pos);
                        }}
                        onDragOver={(event) => {
                          if (dragFromPos === null) return;
                          event.preventDefault();
                          event.dataTransfer.dropEffect = "move";
                          if (dropPos !== pos) setDropPos(pos);
                        }}
                        onDrop={(event) => {
                          event.preventDefault();
                          if (dragFromPos !== null) {
                            const from = displayOrder[dragFromPos];
                            const to = displayOrder[pos];
                            if (from !== undefined && to !== undefined) {
                              setOrder((prev) =>
                                moveItem(prev, prev.indexOf(from), prev.indexOf(to)),
                              );
                            }
                          }
                          resetDrag();
                        }}
                        onDragEnd={resetDrag}
                        className={`group/th sticky top-0 z-20 h-[44px] cursor-pointer select-none overflow-visible border-b border-r border-line px-10 align-middle font-normal ${
                          isSelected
                            ? "bg-[#e8eeff] text-indigo-700 dark:bg-[#1f2338] dark:text-indigo-300 font-semibold shadow-xs"
                            : "bg-canvas hover:bg-subtle"
                        } ${dropEdge} ${dragFromPos === pos ? "opacity-50" : ""}`}
                      >
                        <div className="flex min-w-0 items-center gap-6">
                          <Icon aria-hidden className={`size-14 shrink-0 ${iconClass}`} />
                          <div className="min-w-0 flex-1">
                            <div
                              className={`truncate text-label-small leading-tight ${
                                isSelected || isCellColumn ? "text-primary" : "text-primary/90"
                              }`}
                            >
                              <HighlightedText text={col.name} query={query} />
                            </div>
                            <div className="mt-2 truncate text-[10px] leading-tight text-secondary">
                              {kind}
                            </div>
                          </div>

                          {/* Reactive sort / filter indicator & column menu button */}
                          <div className="flex items-center gap-2 shrink-0">
                            {/* Sort indicator button (reactive) */}
                            {isSorted ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleSort(colIndex);
                                }}
                                title={`Sorted ${sort.direction}. Click to change.`}
                                className="flex size-18 items-center justify-center rounded-control bg-primary text-canvas shadow-2xs transition-transform hover:scale-110 cursor-pointer"
                              >
                                {isSortedAsc ? (
                                  <ArrowUp className="size-11 stroke-[2.5]" />
                                ) : (
                                  <ArrowDown className="size-11 stroke-[2.5]" />
                                )}
                              </button>
                            ) : null}

                            {/* Filter indicator button (reactive) */}
                            {hasFilter ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const rect = e.currentTarget.getBoundingClientRect();
                                  setActiveHeaderMenu({
                                    colIndex,
                                    x: rect.left,
                                    y: rect.bottom + 4,
                                  });
                                }}
                                title="Filter active. Click to view/edit."
                                className="flex size-18 items-center justify-center rounded-control bg-action text-on-action shadow-2xs transition-transform hover:scale-110 cursor-pointer"
                              >
                                <Filter className="size-10 stroke-[2.5]" />
                              </button>
                            ) : null}

                            {/* Header dropdown menu trigger button */}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                const rect = e.currentTarget.getBoundingClientRect();
                                setActiveHeaderMenu({
                                  colIndex,
                                  x: rect.left,
                                  y: rect.bottom + 4,
                                });
                              }}
                              title={`Sort & filter options for ${col.name}`}
                              className={`flex size-20 items-center justify-center rounded-control text-secondary transition-all hover:bg-line/50 hover:text-primary cursor-pointer ${
                                isSorted || hasFilter
                                  ? "opacity-100"
                                  : "opacity-0 group-hover/th:opacity-100"
                              }`}
                            >
                              <ChevronDown className="size-12" />
                            </button>
                          </div>

                          <GripVertical
                            aria-hidden
                            className="size-12 shrink-0 cursor-grab text-secondary opacity-0 transition-opacity group-hover/th:opacity-100"
                          />
                        </div>
                        <span
                          role="separator"
                          aria-orientation="vertical"
                          aria-label={`Resize ${col.name}`}
                          onMouseDown={(event) => startResize(colIndex, event)}
                          onClick={(event) => event.stopPropagation()}
                          onDoubleClick={(event) => {
                            event.stopPropagation();
                            setWidths((prev) => {
                              const next = { ...prev };
                              delete next[colIndex];
                              return next;
                            });
                          }}
                          className="absolute inset-y-0 right-0 z-10 w-[6px] cursor-col-resize hover:bg-primary/15"
                        />
                      </th>
                    );
                  })}
                  <th
                    aria-hidden
                    className="sticky top-0 z-20 h-[44px] border-b border-line bg-canvas p-0"
                  />
                </tr>
              </thead>
              <tbody style={{ fontFamily: GEIST_MONO_STACK }}>
                {topSpacerHeight > 0 ? (
                  <tr style={{ height: topSpacerHeight }} aria-hidden="true">
                    <td
                      colSpan={displayOrder.length + 2}
                      className="p-0 border-0 pointer-events-none"
                    />
                  </tr>
                ) : null}
                {visibleSlice.map((row, offset) => {
                  const rowIdx = startIdx + offset;
                  const isRowSelected = selectedRows.has(rowIdx);
                  const isRowInRange =
                    rangeBounds !== null &&
                    rowIdx >= rangeBounds.minRow &&
                    rowIdx <= rangeBounds.maxRow;
                  const isHighlightedRow = isRowSelected || isRowInRange;
                  const isCellRow = selectedCell?.row === rowIdx;

                  return (
                    <tr key={rowIdx} className="group" aria-selected={isHighlightedRow}>
                      <th
                        scope="row"
                        onClick={(event) => onRowHeaderClick(rowIdx, event)}
                        onContextMenu={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          if (!isRowSelected && !isRowInRange) {
                            setSelection({ kind: "rows", items: [rowIdx], anchor: rowIdx });
                          }
                          setContextMenuPos({ x: event.clientX, y: event.clientY });
                        }}
                        className={`sticky left-0 z-10 h-[30px] cursor-pointer select-none border-b border-r border-line p-0 text-center align-middle text-[11px] font-normal tabular-nums ${
                          isHighlightedRow
                            ? "bg-[#e8eeff] text-indigo-700 dark:bg-[#1f2338] dark:text-indigo-300 font-semibold shadow-xs"
                            : `bg-subtle hover:text-primary ${isCellRow ? "text-primary" : "text-secondary"}`
                        }`}
                      >
                        {rowIdx + 1}
                      </th>
                      {displayOrder.map((colIndex, pos) => {
                        const cell = row[colIndex] ?? null;
                        const kind = kinds[colIndex] ?? "Any";

                        const inRange =
                          rangeBounds !== null &&
                          rowIdx >= rangeBounds.minRow &&
                          rowIdx <= rangeBounds.maxRow &&
                          pos >= rangeBounds.minPos &&
                          pos <= rangeBounds.maxPos;

                        const isColSelected = selectedCols.has(colIndex);
                        const isCellSelected = inRange || isRowSelected || isColSelected;
                        const isSingleCell =
                          rangeBounds !== null &&
                          rangeBounds.minRow === rangeBounds.maxRow &&
                          rangeBounds.minPos === rangeBounds.maxPos &&
                          inRange;

                        // Calculate perimeter border outline for 2D cell selection
                        let shadowStyle: string | undefined;
                        if (inRange) {
                          if (isSingleCell) {
                            shadowStyle = "inset 0 0 0 1.5px #6366f1";
                          } else {
                            const isTop = rowIdx === rangeBounds.minRow;
                            const isBottom = rowIdx === rangeBounds.maxRow;
                            const isLeft = pos === rangeBounds.minPos;
                            const isRight = pos === rangeBounds.maxPos;
                            const parts: string[] = [];
                            if (isTop) parts.push("inset 0 1.5px 0 0 #6366f1");
                            if (isBottom) parts.push("inset 0 -1.5px 0 0 #6366f1");
                            if (isLeft) parts.push("inset 1.5px 0 0 0 #6366f1");
                            if (isRight) parts.push("inset -1.5px 0 0 0 #6366f1");
                            if (parts.length > 0) shadowStyle = parts.join(", ");
                          }
                        }

                        const tint = inRange
                          ? "bg-indigo-500/10 dark:bg-indigo-500/20"
                          : isRowSelected || isColSelected
                            ? "wb-selected"
                            : "group-hover:bg-subtle";

                        return (
                          <td
                            key={colIndex}
                            data-cell={`${rowIdx}:${colIndex}`}
                            aria-selected={isCellSelected}
                            onMouseDown={(e) => onCellMouseDown(rowIdx, pos, e)}
                            onMouseEnter={() => onCellMouseEnter(rowIdx, pos)}
                            onContextMenu={(e) => onCellContextMenu(rowIdx, pos, e)}
                            style={shadowStyle ? { boxShadow: shadowStyle } : undefined}
                            className={`h-[30px] scroll-ml-[52px] scroll-mt-[44px] cursor-pointer select-none overflow-hidden whitespace-nowrap border-b border-r border-line/60 px-10 align-middle text-[12px] leading-none ${tint} ${
                              isNumericKind(kind) ? "text-right" : ""
                            }`}
                          >
                            <span className={`block truncate ${cellClass(cell, kind)}`}>
                              <HighlightedText text={displayCell(cell)} query={query} />
                            </span>
                          </td>
                        );
                      })}
                      <td
                        aria-hidden
                        className={`h-[30px] border-b border-line/60 p-0 ${
                          isHighlightedRow ? "wb-selected" : "group-hover:bg-subtle"
                        }`}
                      />
                    </tr>
                  );
                })}
                {bottomSpacerHeight > 0 ? (
                  <tr style={{ height: bottomSpacerHeight }} aria-hidden="true">
                    <td
                      colSpan={displayOrder.length + 2}
                      className="p-0 border-0 pointer-events-none"
                    />
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </OverlayScrollArea>
        {copiedLabel ? (
          <div
            role="status"
            className="pointer-events-none absolute bottom-12 left-1/2 z-50 -translate-x-1/2 rounded-control bg-primary px-10 py-5 text-caption text-canvas"
          >
            {copiedLabel}
          </div>
        ) : null}

        {/* Floating selection bar */}
        {selection && !selectedCell ? (
          <div className="absolute bottom-12 right-16 z-30 flex items-center gap-8 rounded-control border border-line bg-canvas/95 px-10 py-5 text-caption shadow-xl backdrop-blur-md animate-in fade-in zoom-in-95 duration-100 select-none">
            <div className="flex items-center gap-6 font-medium text-primary">
              <span className="inline-block size-6 rounded-full bg-indigo-500" />
              <span>{selectionSummary}</span>
            </div>

            {selectionStats && selectionStats.numericCount > 0 ? (
              <div className="flex items-center gap-8 border-l border-line pl-8 text-secondary tabular-nums text-[11px]">
                {selectionStats.sum !== null && (
                  <span>
                    Sum:{" "}
                    <strong className="font-semibold text-primary">
                      {selectionStats.sum.toLocaleString(undefined, { maximumFractionDigits: 4 })}
                    </strong>
                  </span>
                )}
                {selectionStats.avg !== null && (
                  <span>
                    Avg:{" "}
                    <strong className="font-semibold text-primary">
                      {selectionStats.avg.toLocaleString(undefined, { maximumFractionDigits: 4 })}
                    </strong>
                  </span>
                )}
                {selectionStats.min !== null && selectionStats.max !== null && (
                  <span>
                    Min:{" "}
                    <strong className="font-semibold text-primary">{selectionStats.min}</strong>{" "}
                    Max:{" "}
                    <strong className="font-semibold text-primary">{selectionStats.max}</strong>
                  </span>
                )}
              </div>
            ) : null}

            <div className="flex items-center gap-4 border-l border-line pl-8">
              <button
                type="button"
                onClick={() => void executeCopy("tsv")}
                title="Copy as TSV (Ctrl+C)"
                className="flex items-center gap-4 rounded-control bg-subtle px-8 py-3 text-[11px] font-medium text-primary hover:bg-line/40 transition-colors"
              >
                <Copy className="size-12 text-secondary" />
                <span>Copy</span>
              </button>

              <button
                type="button"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  setContextMenuPos({ x: rect.left, y: rect.bottom + 4 });
                }}
                title="More copy formats (SQL, JSON, CSV, Markdown, HTML)"
                className="flex items-center gap-2 rounded-control bg-subtle px-6 py-3 text-[11px] font-medium text-primary hover:bg-line/40 transition-colors"
              >
                <span>Formats</span>
                <ChevronDown className="size-10 text-secondary" />
              </button>

              <button
                type="button"
                onClick={() => setSelection(null)}
                title="Clear selection (Esc)"
                className="rounded-control p-3 text-secondary hover:bg-subtle hover:text-primary transition-colors ml-2"
              >
                <X className="size-12" />
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {selectedCell && columns[selectedCell.col] ? (
        <CellDetailPanel
          key="cell-inspector-panel"
          columnName={columns[selectedCell.col]?.name ?? ""}
          kind={kinds[selectedCell.col] ?? "Any"}
          rowNumber={selectedCell.row + 1}
          totalRows={displayedRows.length}
          value={displayedRows[selectedCell.row]?.[selectedCell.col] ?? null}
          width={panelWidth}
          onWidthChange={setPanelWidth}
          onClose={() => setSelection(null)}
          columns={columns}
          row={displayedRows[selectedCell.row]}
          colIndex={selectedCell.col}
          kinds={kinds}
          onNavigate={handleNavigate}
          onSelectCol={handleSelectCol}
        />
      ) : null}

      <TableContextMenu
        position={contextMenuPos}
        onClose={() => {
          setContextMenuPos(null);
          setContextMenuColIndex(null);
        }}
        selectionSummary={selectionSummary}
        hasSingleCell={Boolean(selectedCell)}
        canKeyValue={
          (selection?.kind === "range" && rangeBounds
            ? rangeBounds.maxPos - rangeBounds.minPos + 1 === 2
            : false) ||
          (selection?.kind === "columns" && selection.items.length === 2)
        }
        onCopyFormat={(format) => void executeCopy(format)}
        onInspectCell={() => {
          if (rangeBounds) {
            setSelection({
              kind: "range",
              startRow: rangeBounds.minRow,
              endRow: rangeBounds.minRow,
              startPos: rangeBounds.minPos,
              endPos: rangeBounds.minPos,
              anchor: { row: rangeBounds.minRow, pos: rangeBounds.minPos },
            });
          }
        }}
        onClearSelection={() => setSelection(null)}
        currentColName={
          contextMenuColIndex !== null ? columns[contextMenuColIndex]?.name : undefined
        }
        onSortAsc={
          contextMenuColIndex !== null
            ? () => setSort({ colIndex: contextMenuColIndex, direction: "asc" })
            : undefined
        }
        onSortDesc={
          contextMenuColIndex !== null
            ? () => setSort({ colIndex: contextMenuColIndex, direction: "desc" })
            : undefined
        }
        onClearSort={contextMenuColIndex !== null ? () => setSort(null) : undefined}
        isSortedAsc={
          contextMenuColIndex !== null &&
          sort?.colIndex === contextMenuColIndex &&
          sort.direction === "asc"
        }
        isSortedDesc={
          contextMenuColIndex !== null &&
          sort?.colIndex === contextMenuColIndex &&
          sort.direction === "desc"
        }
        onFilterColumn={
          contextMenuColIndex !== null
            ? () => {
                setActiveHeaderMenu({
                  colIndex: contextMenuColIndex,
                  x: contextMenuPos?.x ?? 200,
                  y: (contextMenuPos?.y ?? 200) + 10,
                });
              }
            : undefined
        }
      />

      {activeHeaderMenu && columns[activeHeaderMenu.colIndex] && (
        <ColumnHeaderMenu
          column={columns[activeHeaderMenu.colIndex]!}
          colIndex={activeHeaderMenu.colIndex}
          kind={kinds[activeHeaderMenu.colIndex] ?? "Any"}
          position={{ x: activeHeaderMenu.x, y: activeHeaderMenu.y }}
          sort={sort}
          filter={columnFilters[activeHeaderMenu.colIndex]}
          onSortChange={(newSort) => setSort(newSort)}
          onFilterChange={(newFilter) => setColumnFilter(newFilter)}
          onClose={() => setActiveHeaderMenu(null)}
          onCopyColumnName={() => {
            const name = columns[activeHeaderMenu.colIndex]?.name ?? "";
            void copyToClipboard(name);
            flashCopied(`Copied column "${name}"`);
          }}
          onCopyDistinctValues={() => {
            const idx = activeHeaderMenu.colIndex;
            const distinct = new Set<string>();
            for (const r of displayedRows) {
              const c = r[idx];
              if (c !== null && c !== undefined) distinct.add(String(c));
            }
            void copyToClipboard(Array.from(distinct).join("\n"));
            flashCopied(`Copied ${distinct.size} distinct values`);
          }}
          onResetColumnWidth={() => {
            const idx = activeHeaderMenu.colIndex;
            setWidths((prev) => {
              const next = { ...prev };
              delete next[idx];
              return next;
            });
          }}
          matchedCount={displayedRows.length}
          totalCount={rows.length}
        />
      )}
    </div>
  );
}
