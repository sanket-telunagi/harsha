import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode,
  FolderOpen,
  Minimize2,
  Search,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GEIST_MONO_STACK, GEIST_SANS_STACK } from "@/lib/fonts";
import type { WorkbookColumnMeta } from "./api";
import { copyToClipboard } from "./copy-formatters";
import { JsonTreeView } from "./json-tree-view";
import { OverlayScrollArea } from "./overlay-scroll-area";
import { type Cell, HighlightedText, tryParseJson } from "./results-utils";

const COLLAPSED_ROW_HEIGHT = 28;
const OVERSCAN_COUNT = 15;

/**
 * Lazily converts a single tabular row into a structured JSON record.
 * Only called on-demand for rows currently within the virtual viewport.
 */
export function buildSingleRowJson(
  columns: WorkbookColumnMeta[],
  row: Cell[],
  visibleColumns: number[] | null,
): Record<string, unknown> {
  const indexes = visibleColumns ?? columns.map((_, i) => i);
  const record: Record<string, unknown> = {};
  for (const idx of indexes) {
    const colName = columns[idx]?.name ?? String(idx);
    const cell = row[idx] ?? null;
    const parsed = typeof cell === "string" ? tryParseJson(cell) : undefined;
    record[colName] = parsed === undefined ? cell : parsed;
  }
  return record;
}

export interface VirtualizedJsonResultViewProps {
  columns: WorkbookColumnMeta[];
  rows: Cell[][];
  visibleColumns: number[] | null;
  query?: string;
}

export function VirtualizedJsonResultView({
  columns,
  rows,
  visibleColumns,
  query = "",
}: VirtualizedJsonResultViewProps) {
  const totalRows = rows.length;
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(600);
  const [expandedRows, setExpandedRows] = useState<Set<number>>(new Set());
  const [copiedAll, setCopiedAll] = useState(false);
  const [copiedRow, setCopiedRow] = useState<number | null>(null);
  const [isExportingAll, setIsExportingAll] = useState(false);

  // ResizeObserver to track container viewport height
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setViewportHeight(entry.contentRect.height);
      }
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  const rafScrollRef = useRef<number | null>(null);
  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const nextTop = e.currentTarget.scrollTop;
    if (rafScrollRef.current === null) {
      rafScrollRef.current = requestAnimationFrame(() => {
        rafScrollRef.current = null;
        setScrollTop(nextTop);
      });
    }
  }, []);

  const rowCacheRef = useRef<Map<number, Record<string, unknown>>>(new Map());
  useEffect(() => {
    rowCacheRef.current.clear();
  }, [rows, columns, visibleColumns]);

  // Toggle individual row expansion
  const toggleRow = useCallback((rowIndex: number) => {
    setExpandedRows((prev) => {
      const next = new Set(prev);
      if (next.has(rowIndex)) {
        next.delete(rowIndex);
      } else {
        next.add(rowIndex);
      }
      return next;
    });
  }, []);

  // Collapse all
  const collapseAll = useCallback(() => {
    setExpandedRows(new Set());
  }, []);

  // Expand all in viewport
  const expandVisible = useCallback(() => {
    const startIndex = Math.max(0, Math.floor(scrollTop / COLLAPSED_ROW_HEIGHT) - OVERSCAN_COUNT);
    const endIndex = Math.min(
      totalRows,
      Math.ceil((scrollTop + viewportHeight) / COLLAPSED_ROW_HEIGHT) + OVERSCAN_COUNT,
    );
    setExpandedRows((prev) => {
      const next = new Set(prev);
      for (let i = startIndex; i < endIndex; i++) {
        next.add(i);
      }
      return next;
    });
  }, [scrollTop, viewportHeight, totalRows]);

  // Copy single row as JSON
  const copyRowJson = useCallback(
    async (rowIndex: number) => {
      const row = rows[rowIndex];
      if (!row) return;
      const record = buildSingleRowJson(columns, row, visibleColumns);
      await copyToClipboard(JSON.stringify(record, null, 2));
      setCopiedRow(rowIndex);
      setTimeout(() => setCopiedRow((curr) => (curr === rowIndex ? null : curr)), 1500);
    },
    [columns, rows, visibleColumns],
  );

  // Copy all rows as JSON (streaming in chunks so it never freezes V8 main thread)
  const copyAllJson = useCallback(async () => {
    if (isExportingAll) return;
    setIsExportingAll(true);
    try {
      const CHUNK_SIZE = 500;
      const parts: string[] = ["[\n"];
      for (let i = 0; i < totalRows; i += CHUNK_SIZE) {
        const slice = rows.slice(i, i + CHUNK_SIZE);
        const chunkJson = slice
          .map((r, sliceIdx) => {
            const isLast = i + sliceIdx === totalRows - 1;
            const obj = buildSingleRowJson(columns, r, visibleColumns);
            return "  " + JSON.stringify(obj) + (isLast ? "" : ",\n");
          })
          .join("");
        parts.push(chunkJson);
        // Yield to event loop to keep UI 60fps
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      parts.push("\n]");
      await copyToClipboard(parts.join(""));
      setCopiedAll(true);
      setTimeout(() => setCopiedAll(false), 1800);
    } catch (e) {
      console.error("Failed to copy all JSON:", e);
    } finally {
      setIsExportingAll(false);
    }
  }, [columns, rows, visibleColumns, totalRows, isExportingAll]);

  // Virtual window calculation
  const startIndex = Math.max(0, Math.floor(scrollTop / COLLAPSED_ROW_HEIGHT) - OVERSCAN_COUNT);
  const endIndex = Math.min(
    totalRows,
    Math.ceil((scrollTop + viewportHeight) / COLLAPSED_ROW_HEIGHT) + OVERSCAN_COUNT,
  );

  const visibleRowIndices = useMemo(() => {
    const list: number[] = [];
    for (let i = startIndex; i < endIndex; i++) {
      list.push(i);
    }
    return list;
  }, [startIndex, endIndex]);

  const topPadding = startIndex * COLLAPSED_ROW_HEIGHT;
  const bottomPadding = Math.max(0, (totalRows - endIndex) * COLLAPSED_ROW_HEIGHT);

  if (totalRows === 0) {
    return (
      <div className="flex flex-1 items-center justify-center p-24 text-secondary text-caption">
        No rows to display as JSON.
      </div>
    );
  }

  return (
    <div
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-canvas"
      style={{ fontFamily: GEIST_SANS_STACK }}
    >
      {/* Top Action Header Bar */}
      <div className="flex h-32 shrink-0 items-center justify-between border-b border-line bg-subtle/25 px-10 text-[11px]">
        <div className="flex items-center gap-8">
          <span className="font-mono text-secondary">
            Array[<span className="font-medium text-primary">{totalRows.toLocaleString()}</span>{" "}
            items]
          </span>
          <span className="text-secondary/40">•</span>
          <span className="text-[10px] text-secondary">
            {columns.length} keys per record • Virtualized 60 FPS
          </span>
        </div>

        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={expandVisible}
            className="inline-flex items-center gap-4 rounded px-6 py-2 text-[10px] text-secondary hover:bg-subtle hover:text-primary transition-colors"
            title="Expand rows currently in view"
          >
            <FolderOpen className="size-11" />
            <span>Expand Visible</span>
          </button>

          <button
            type="button"
            onClick={collapseAll}
            disabled={expandedRows.size === 0}
            className="inline-flex items-center gap-4 rounded px-6 py-2 text-[10px] text-secondary hover:bg-subtle hover:text-primary disabled:opacity-30 transition-colors"
            title="Collapse all rows"
          >
            <Minimize2 className="size-11" />
            <span>Collapse All ({expandedRows.size})</span>
          </button>

          <span className="h-12 w-1 bg-line/60" />

          <button
            type="button"
            onClick={() => void copyAllJson()}
            disabled={isExportingAll}
            className="inline-flex items-center gap-4 rounded border border-line bg-canvas px-8 py-2 text-[10px] font-medium text-primary shadow-xs hover:bg-subtle transition-colors disabled:opacity-50"
            title="Copy entire result set as formatted JSON"
          >
            {copiedAll ? (
              <>
                <Check className="size-11 text-emerald-500" />
                <span className="text-emerald-500">Copied {totalRows.toLocaleString()}!</span>
              </>
            ) : isExportingAll ? (
              <span>Preparing JSON…</span>
            ) : (
              <>
                <Copy className="size-11 text-secondary" />
                <span>Copy All JSON</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Virtual Scroll Area */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto overflow-x-auto p-8 leading-relaxed"
        style={{ fontFamily: GEIST_MONO_STACK }}
      >
        {/* Opening Array Bracket */}
        <div className="text-[12px] font-medium text-secondary/70">
          <span className="text-secondary">[</span>
          <span className="ml-8 text-[10px] italic text-placeholder">{/* Array of objects */}</span>
        </div>

        {/* Rock-solid Virtual Container preventing scroll jitter/blinking */}
        <div
          style={{
            height: Math.max(0, totalRows * COLLAPSED_ROW_HEIGHT),
            position: "relative",
            width: "100%",
          }}
        >
          <div
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              transform: `translate3d(0, ${topPadding}px, 0)`,
              willChange: "transform",
            }}
          >
            {/* Render Virtualized Rows */}
            {visibleRowIndices.map((rowIndex) => {
              const rowData = rows[rowIndex];
              if (!rowData) return null;
              const isExpanded = expandedRows.has(rowIndex);
              const isCopied = copiedRow === rowIndex;

              // Lazily compute single row record only when rendered
              let record = rowCacheRef.current.get(rowIndex);
              if (!record) {
                record = buildSingleRowJson(columns, rowData, visibleColumns);
                if (rowCacheRef.current.size > 2000) rowCacheRef.current.clear();
                rowCacheRef.current.set(rowIndex, record);
              }

              // Summary preview of first 3 keys for collapsed row
              const previewKeys = Object.entries(record)
                .slice(0, 3)
                .map(([k, v]) => {
                  const displayVal =
                    v === null
                      ? "null"
                      : typeof v === "object"
                        ? "{…}"
                        : typeof v === "string"
                          ? `"${v.slice(0, 16)}${v.length > 16 ? "…" : ""}"`
                          : String(v);
                  return `${k}: ${displayVal}`;
                })
                .join(", ");

              return (
                <div key={rowIndex} className="group/row text-[12px]">
                  <div className="flex items-center justify-between rounded hover:bg-subtle/50 py-1 pl-12 pr-6">
                    <button
                      type="button"
                      onClick={() => toggleRow(rowIndex)}
                      className="flex min-w-0 flex-1 items-center gap-6 text-left outline-none"
                    >
                      {isExpanded ? (
                        <ChevronDown className="size-13 shrink-0 text-secondary" />
                      ) : (
                        <ChevronRight className="size-13 shrink-0 text-secondary" />
                      )}

                      <span className="font-mono text-[11px] text-secondary/60">[{rowIndex}]:</span>

                      <span className="truncate text-secondary">
                        {isExpanded ? (
                          <span className="text-primary font-medium">{"{"}</span>
                        ) : (
                          <span className="text-secondary text-[11px]">
                            {"{ "}
                            <HighlightedText text={previewKeys} query={query} />
                            {Object.keys(record).length > 3 ? ", …" : ""}
                            {" }"}
                          </span>
                        )}
                      </span>
                    </button>

                    {/* Row Copy Button */}
                    <button
                      type="button"
                      onClick={() => void copyRowJson(rowIndex)}
                      title={`Copy row ${rowIndex} JSON`}
                      className="inline-flex size-20 items-center justify-center rounded text-secondary/60 opacity-0 group-hover/row:opacity-100 hover:bg-subtle hover:text-primary transition-opacity"
                    >
                      {isCopied ? (
                        <Check className="size-11 text-emerald-500" />
                      ) : (
                        <Copy className="size-11" />
                      )}
                    </button>
                  </div>

                  {/* Expanded JSON Tree for this individual row */}
                  {isExpanded && (
                    <div className="ml-24 border-l border-line/60 pl-8 pb-4">
                      <JsonTreeView data={record} query={query} />
                      <div className="text-[12px] text-primary font-medium pt-2">{"}"}</div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Closing Array Bracket */}
        <div className="text-[12px] font-medium text-secondary/70 pt-4">
          <span className="text-secondary">]</span>
        </div>
      </div>
    </div>
  );
}
