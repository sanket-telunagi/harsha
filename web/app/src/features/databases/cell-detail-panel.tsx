import {
  Check,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Layers,
  ListTree,
  Search,
  Table,
  Table2,
  WrapText,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GEIST_MONO_STACK, GEIST_SANS_STACK } from "@/lib/fonts";
import type { WorkbookColumnMeta } from "./api";
import { copyToClipboard } from "./copy-formatters";
import { JsonTreeView } from "./json-tree-view";
import { OverlayScrollArea } from "./overlay-scroll-area";
import {
  type Cell,
  type ColumnKind,
  cellToText,
  HighlightedText,
  KIND_ICON,
  tryParseJson,
} from "./results-utils";

const MIN_PANEL_WIDTH = 280;
const MAX_PANEL_WIDTH = 850;

type MainTab = "cell" | "row";
type ValueView = "tree" | "table" | "raw";

export interface CellDetailPanelProps {
  columnName: string;
  kind: ColumnKind;
  rowNumber: number;
  totalRows: number;
  value: Cell;
  width: number;
  onWidthChange: (width: number) => void;
  onClose: () => void;
  columns?: WorkbookColumnMeta[];
  row?: Cell[];
  colIndex?: number;
  kinds?: ColumnKind[];
  onNavigate?: (dir: "prevRow" | "nextRow" | "prevCol" | "nextCol") => void;
  onSelectCol?: (colIndex: number) => void;
}

export function CellDetailPanel({
  columnName,
  kind,
  rowNumber,
  totalRows,
  value,
  width,
  onWidthChange,
  onClose,
  columns = [],
  row,
  colIndex = 0,
  kinds = [],
  onNavigate,
  onSelectCol,
}: CellDetailPanelProps) {
  const [mainTab, setMainTab] = useState<MainTab>("cell");
  const [view, setView] = useState<ValueView>("tree");
  const [wrapText, setWrapText] = useState(true);
  const [rowSearch, setRowSearch] = useState("");
  const [cellSearch, setCellSearch] = useState("");
  const [copied, setCopied] = useState(false);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const copiedTimer = useRef<number | undefined>(undefined);

  const { Icon, className: iconClass } = KIND_ICON[kind] ?? KIND_ICON.Any;

  const rawText = value === null ? "" : String(value);
  const parsed = typeof value === "string" ? tryParseJson(value) : undefined;
  const isJson = parsed !== undefined;

  const isArrayOfObjects = useMemo(() => {
    return (
      Array.isArray(parsed) &&
      parsed.length > 0 &&
      typeof parsed[0] === "object" &&
      parsed[0] !== null
    );
  }, [parsed]);

  const isObject = useMemo(() => {
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed);
  }, [parsed]);

  const canShowTable = isArrayOfObjects || isObject;

  // Reset copied feedback and search on cell change
  useEffect(() => {
    setCopied(false);
    setCellSearch("");
  }, [value, columnName, rowNumber]);

  useEffect(() => () => window.clearTimeout(copiedTimer.current), []);

  const copyValue = async () => {
    const textToCopy = isJson ? JSON.stringify(parsed, null, 2) : rawText;
    await copyToClipboard(textToCopy);
    setCopied(true);
    window.clearTimeout(copiedTimer.current);
    copiedTimer.current = window.setTimeout(() => setCopied(false), 1400);
  };

  // Smooth 60fps panel resizing via requestAnimationFrame
  const startResize = (event: React.MouseEvent) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = width;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    let rafId: number | null = null;
    let nextWidth = startWidth;

    const onMove = (moveEvent: MouseEvent) => {
      nextWidth = Math.min(
        MAX_PANEL_WIDTH,
        Math.max(MIN_PANEL_WIDTH, startWidth + startX - moveEvent.clientX),
      );
      if (rafId === null) {
        rafId = requestAnimationFrame(() => {
          rafId = null;
          onWidthChange(nextWidth);
        });
      }
    };

    const onUp = () => {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      onWidthChange(nextWidth);
    };

    window.addEventListener("mousemove", onMove, { passive: true });
    window.addEventListener("mouseup", onUp);
  };

  // Filter columns for the Row tab
  const filteredRowCols = useMemo(() => {
    if (!columns || !columns.length) return [];
    const q = rowSearch.trim().toLowerCase();
    return columns
      .map((col, idx) => ({
        col,
        idx,
        val: row?.[idx] ?? null,
        k: kinds[idx] ?? "Any",
      }))
      .filter(({ col, val }) => {
        if (!q) return true;
        const nameMatch = col.name.toLowerCase().includes(q);
        const valMatch = String(val ?? "")
          .toLowerCase()
          .includes(q);
        return nameMatch || valMatch;
      });
  }, [columns, row, kinds, rowSearch]);

  // Sub-table columns when cell value is array of objects
  const subTableColumns = useMemo(() => {
    if (!isArrayOfObjects || !Array.isArray(parsed)) return [];
    const keys = new Set<string>();
    for (const item of parsed) {
      if (typeof item === "object" && item !== null) {
        Object.keys(item).forEach((k) => keys.add(k));
      }
    }
    return Array.from(keys);
  }, [isArrayOfObjects, parsed]);

  // Sub-table rows filtered by search
  const filteredSubTableRows = useMemo(() => {
    const q = cellSearch.trim().toLowerCase();
    if (isArrayOfObjects && Array.isArray(parsed)) {
      if (!q) return parsed;
      return parsed.filter((item) => {
        if (!item || typeof item !== "object") return String(item).toLowerCase().includes(q);
        return Object.entries(item).some(
          ([k, v]) => k.toLowerCase().includes(q) || String(v).toLowerCase().includes(q),
        );
      });
    }

    if (isObject && parsed) {
      const entries = Object.entries(parsed as Record<string, unknown>);
      if (!q) return entries;
      return entries.filter(
        ([k, v]) => k.toLowerCase().includes(q) || String(v).toLowerCase().includes(q),
      );
    }

    return [];
  }, [isArrayOfObjects, isObject, parsed, cellSearch]);

  // Match count badge calculation
  const matchCount = useMemo(() => {
    const q = cellSearch.trim().toLowerCase();
    if (!q || !isJson) return null;
    let count = 0;
    const countMatches = (val: unknown) => {
      if (val === null || val === undefined) return;
      if (typeof val !== "object") {
        if (String(val).toLowerCase().includes(q)) count++;
        return;
      }
      if (Array.isArray(val)) {
        val.forEach(countMatches);
        return;
      }
      Object.entries(val as Record<string, unknown>).forEach(([k, v]) => {
        if (k.toLowerCase().includes(q)) count++;
        countMatches(v);
      });
    };
    countMatches(parsed);
    return count;
  }, [cellSearch, isJson, parsed]);

  const canPrevRow = rowNumber > 1;
  const canNextRow = rowNumber < totalRows;

  return (
    <aside
      aria-label={`Inspector for ${columnName}, row ${rowNumber}`}
      className="relative flex h-full shrink-0 flex-col border-l border-line bg-canvas shadow-xl"
      style={{ width, fontFamily: GEIST_SANS_STACK }}
    >
      {/* Drag Resize Handle */}
      <span
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize value panel"
        onMouseDown={startResize}
        className="group absolute inset-y-0 -left-[3px] z-20 w-[6px] cursor-col-resize hover:bg-indigo-500/30"
      >
        <span className="absolute inset-y-0 left-[2px] w-[2px] bg-transparent transition-colors group-hover:bg-indigo-500" />
      </span>

      {/* Header: Navigation, Column & Actions */}
      <header className="flex h-[42px] shrink-0 items-center justify-between border-b border-line px-10">
        {/* Left: Kind Icon + Column Name */}
        <div className="flex min-w-0 items-center gap-7">
          <span className="flex size-20 shrink-0 items-center justify-center rounded bg-subtle">
            <Icon aria-hidden className={`size-12 shrink-0 ${iconClass}`} />
          </span>
          <div className="min-w-0">
            <p className="truncate text-[12px] font-semibold text-primary" title={columnName}>
              {columnName}
            </p>
          </div>
          <span className="shrink-0 rounded bg-subtle px-5 py-1 text-[10px] font-medium uppercase tracking-wider text-secondary">
            {kind}
          </span>
        </div>

        {/* Right: Stepper, Copy, Close */}
        <div className="flex shrink-0 items-center gap-3">
          {/* Row Stepper */}
          <div className="flex items-center rounded-control border border-line bg-subtle/40 px-2 py-1">
            <button
              type="button"
              onClick={() => onNavigate?.("prevRow")}
              disabled={!canPrevRow}
              aria-label="Previous row"
              title="Previous row (↑)"
              className="inline-flex size-18 items-center justify-center rounded text-secondary hover:bg-subtle hover:text-primary disabled:cursor-not-allowed disabled:opacity-30"
            >
              <ChevronLeft className="size-13" />
            </button>
            <span className="px-5 font-mono text-[10px] tabular-nums text-secondary">
              {rowNumber} / {totalRows}
            </span>
            <button
              type="button"
              onClick={() => onNavigate?.("nextRow")}
              disabled={!canNextRow}
              aria-label="Next row"
              title="Next row (↓)"
              className="inline-flex size-18 items-center justify-center rounded text-secondary hover:bg-subtle hover:text-primary disabled:cursor-not-allowed disabled:opacity-30"
            >
              <ChevronRight className="size-13" />
            </button>
          </div>

          {/* Copy Button */}
          <button
            type="button"
            onClick={() => void copyValue()}
            disabled={value === null}
            aria-label="Copy value"
            title="Copy value"
            className="inline-flex size-24 items-center justify-center rounded-control text-secondary transition-colors hover:bg-subtle hover:text-primary disabled:cursor-not-allowed disabled:opacity-40"
          >
            {copied ? (
              <Check aria-hidden className="size-13 text-[#047857] dark:text-[#6ee7b7]" />
            ) : (
              <Copy aria-hidden className="size-13" />
            )}
          </button>

          {/* Close Button */}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close inspector"
            title="Close (Esc)"
            className="inline-flex size-24 items-center justify-center rounded-control text-secondary transition-colors hover:bg-subtle hover:text-primary"
          >
            <X aria-hidden className="size-13" />
          </button>
        </div>
      </header>

      {/* Main Tabs: Cell vs Row */}
      <div className="flex h-32 shrink-0 items-center justify-between border-b border-line bg-subtle/30 px-8">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setMainTab("cell")}
            className={`inline-flex items-center gap-5 rounded-control px-7 py-2 text-[11px] font-medium transition-colors ${
              mainTab === "cell"
                ? "bg-canvas text-primary shadow-xs"
                : "text-secondary hover:text-primary"
            }`}
          >
            <Table2 className="size-11" />
            Cell
          </button>
          <button
            type="button"
            onClick={() => setMainTab("row")}
            className={`inline-flex items-center gap-5 rounded-control px-7 py-2 text-[11px] font-medium transition-colors ${
              mainTab === "row"
                ? "bg-canvas text-primary shadow-xs"
                : "text-secondary hover:text-primary"
            }`}
          >
            <Layers className="size-11" />
            Row ({columns.length})
          </button>
        </div>

        {/* View toggles for complex cell data */}
        {mainTab === "cell" && (
          <div className="flex items-center gap-4">
            {isJson ? (
              <div className="flex items-center rounded-control border border-line bg-subtle/30 p-1">
                <button
                  type="button"
                  onClick={() => setView("tree")}
                  className={`inline-flex items-center gap-3 rounded px-5 py-1 text-[10px] transition-colors ${
                    view === "tree"
                      ? "bg-canvas font-medium text-primary shadow-xs"
                      : "text-secondary hover:text-primary"
                  }`}
                  title="Collapsible Tree View"
                >
                  <ListTree className="size-10" />
                  <span>Tree</span>
                </button>

                {canShowTable && (
                  <button
                    type="button"
                    onClick={() => setView("table")}
                    className={`inline-flex items-center gap-3 rounded px-5 py-1 text-[10px] transition-colors ${
                      view === "table"
                        ? "bg-canvas font-medium text-primary shadow-xs"
                        : "text-secondary hover:text-primary"
                    }`}
                    title="Tabular Grid View"
                  >
                    <Table className="size-10" />
                    <span>Table</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setView("raw")}
                  className={`inline-flex items-center gap-3 rounded px-5 py-1 text-[10px] transition-colors ${
                    view === "raw"
                      ? "bg-canvas font-medium text-primary shadow-xs"
                      : "text-secondary hover:text-primary"
                  }`}
                  title="Raw Formatted JSON"
                >
                  <Code2 className="size-10" />
                  <span>Raw</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setWrapText((w) => !w)}
                title={wrapText ? "Disable wrap" : "Enable wrap"}
                className={`inline-flex items-center gap-3 rounded px-5 py-1 text-[10px] transition-colors ${
                  wrapText
                    ? "bg-canvas font-medium text-primary"
                    : "text-secondary hover:text-primary"
                }`}
              >
                <WrapText className="size-11" />
                <span>Wrap</span>
              </button>
            )}

            <span className="font-mono text-[9px] tabular-nums text-secondary">
              {value !== null ? `${rawText.length.toLocaleString()} chars` : ""}
            </span>
          </div>
        )}
      </div>

      {/* Search Bar for Complex Cell Data */}
      {mainTab === "cell" && isJson && (
        <div className="flex h-32 shrink-0 items-center gap-6 border-b border-line bg-canvas px-8">
          <Search className="size-12 shrink-0 text-secondary" />
          <input
            type="text"
            value={cellSearch}
            onChange={(e) => setCellSearch(e.target.value)}
            placeholder="Search keys, values, or JSONPath…"
            className="min-w-0 flex-1 bg-transparent text-[11px] text-primary outline-none placeholder:text-secondary"
          />
          {matchCount !== null && (
            <span
              className={`rounded px-4 py-1 font-mono text-[9px] font-medium ${
                matchCount > 0
                  ? "bg-indigo-500/10 text-indigo-500 dark:bg-indigo-500/20 dark:text-indigo-400"
                  : "bg-subtle text-secondary"
              }`}
            >
              {matchCount} {matchCount === 1 ? "match" : "matches"}
            </span>
          )}
          {cellSearch && (
            <button
              type="button"
              onClick={() => setCellSearch("")}
              className="text-[10px] text-secondary hover:text-primary"
            >
              Clear
            </button>
          )}
        </div>
      )}

      {/* Body Content */}
      {mainTab === "cell" ? (
        value === null ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-6 p-16 text-center text-secondary">
            <span className="rounded-control border border-dashed border-line px-10 py-4 font-mono text-[12px] italic text-placeholder">
              NULL
            </span>
            <span className="text-[11px] text-secondary">Value is SQL NULL</span>
          </div>
        ) : isJson ? (
          view === "tree" ? (
            /* Enhanced Searchable Tree View */
            <JsonTreeView
              data={parsed}
              query={cellSearch}
              onCopyPath={(p) => {
                setCopiedPath(p);
                setTimeout(() => setCopiedPath(null), 1200);
              }}
            />
          ) : view === "table" && isArrayOfObjects ? (
            /* Searchable Sub-Table for Array of Objects */
            <OverlayScrollArea className="flex-1">
              <div className="min-w-max p-8 text-[11px]" style={{ fontFamily: GEIST_MONO_STACK }}>
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr className="border-b border-line bg-subtle/50 text-[10px] font-semibold text-secondary uppercase tracking-wider">
                      <th className="p-4 w-32 text-center text-secondary/60">#</th>
                      {subTableColumns.map((col) => (
                        <th key={col} className="p-6 font-medium text-primary">
                          <HighlightedText text={col} query={cellSearch} />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/40">
                    {(filteredSubTableRows as Array<Record<string, unknown>>).map(
                      (rowObj, rIdx) => (
                        <tr key={rIdx} className="hover:bg-subtle/40 transition-colors">
                          <td className="p-4 text-center text-secondary/50 font-mono text-[10px]">
                            {rIdx}
                          </td>
                          {subTableColumns.map((col) => {
                            const cellVal = rowObj[col];
                            const strVal =
                              cellVal === null
                                ? "null"
                                : typeof cellVal === "object"
                                  ? JSON.stringify(cellVal)
                                  : String(cellVal);
                            return (
                              <td key={col} className="p-6 text-primary break-all max-w-200">
                                <HighlightedText text={strVal} query={cellSearch} />
                              </td>
                            );
                          })}
                        </tr>
                      ),
                    )}
                  </tbody>
                </table>
              </div>
            </OverlayScrollArea>
          ) : view === "table" && isObject ? (
            /* Searchable Key-Value Table for Object */
            <OverlayScrollArea className="flex-1">
              <div className="p-8 text-[11px]" style={{ fontFamily: GEIST_MONO_STACK }}>
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr className="border-b border-line bg-subtle/50 text-[10px] font-semibold text-secondary uppercase tracking-wider">
                      <th className="p-6 w-140 font-medium text-primary">Key</th>
                      <th className="p-6 font-medium text-primary">Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/40">
                    {(filteredSubTableRows as Array<[string, unknown]>).map(([k, v]) => {
                      const strVal =
                        v === null ? "null" : typeof v === "object" ? JSON.stringify(v) : String(v);
                      return (
                        <tr key={k} className="hover:bg-subtle/40 transition-colors">
                          <td className="p-6 font-medium text-[#881391] dark:text-[#c084fc] align-top">
                            <HighlightedText text={k} query={cellSearch} />
                          </td>
                          <td className="p-6 text-primary break-all">
                            <HighlightedText text={strVal} query={cellSearch} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </OverlayScrollArea>
          ) : (
            /* Raw Formatted JSON */
            <OverlayScrollArea className="flex-1">
              <pre
                className={`p-12 text-[12px] leading-relaxed text-primary ${
                  wrapText ? "whitespace-pre-wrap break-all" : "whitespace-pre overflow-x-auto"
                }`}
                style={{ fontFamily: GEIST_MONO_STACK }}
              >
                <HighlightedText text={JSON.stringify(parsed, null, 2)} query={cellSearch} />
              </pre>
            </OverlayScrollArea>
          )
        ) : (
          /* Plain Text / Scalar Value */
          <OverlayScrollArea className="flex-1">
            <pre
              className={`p-12 text-[12px] leading-relaxed text-primary ${
                wrapText ? "whitespace-pre-wrap break-all" : "whitespace-pre overflow-x-auto"
              }`}
              style={{ fontFamily: GEIST_MONO_STACK }}
            >
              {rawText}
            </pre>
          </OverlayScrollArea>
        )
      ) : (
        /* Row View: Complete Row Record with all columns */
        <div className="flex flex-1 flex-col overflow-hidden">
          {/* Row search */}
          <div className="flex h-32 shrink-0 items-center gap-6 border-b border-line px-8">
            <Search className="size-11 shrink-0 text-secondary" />
            <input
              type="text"
              value={rowSearch}
              onChange={(e) => setRowSearch(e.target.value)}
              placeholder="Search row columns…"
              className="min-w-0 flex-1 bg-transparent text-[11px] text-primary outline-none placeholder:text-secondary"
            />
            {rowSearch && (
              <button
                type="button"
                onClick={() => setRowSearch("")}
                className="text-[10px] text-secondary hover:text-primary"
              >
                Clear
              </button>
            )}
          </div>

          {/* List of columns in this row */}
          <OverlayScrollArea className="flex-1">
            <div className="divide-y divide-line/60">
              {filteredRowCols.map(({ col, idx, val, k }) => {
                const isSelected = idx === colIndex;
                const { Icon: RowColIcon, className: rowColClass } = KIND_ICON[k] ?? KIND_ICON.Any;
                const valText = cellToText(val);

                return (
                  <button
                    key={col.name}
                    type="button"
                    onClick={() => onSelectCol?.(idx)}
                    className={`flex w-full items-start gap-8 p-8 text-left transition-colors hover:bg-subtle/80 ${
                      isSelected ? "bg-indigo-500/10 dark:bg-indigo-500/15" : ""
                    }`}
                  >
                    <span className="mt-2 flex size-16 shrink-0 items-center justify-center rounded bg-subtle">
                      <RowColIcon className={`size-10 ${rowColClass}`} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-4">
                        <span
                          className={`truncate text-[11px] font-medium ${
                            isSelected ? "text-indigo-600 dark:text-indigo-400" : "text-primary"
                          }`}
                        >
                          {col.name}
                        </span>
                        <span className="text-[9px] uppercase tracking-wider text-secondary">
                          {k}
                        </span>
                      </div>
                      <p
                        className={`mt-2 truncate font-mono text-[11px] ${
                          val === null ? "italic text-placeholder" : "text-secondary"
                        }`}
                        style={{ fontFamily: GEIST_MONO_STACK }}
                      >
                        {valText}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </OverlayScrollArea>
        </div>
      )}
    </aside>
  );
}
