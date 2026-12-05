import { AlertTriangle, BarChart3, Braces, Search, Table2, X } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { FormMessage } from "ui";
import { GEIST_SANS_STACK } from "@/lib/fonts";
import { formatDuration, formatRowCount, isDuplicateServerTime } from "@/lib/format";
import type { ConnectionQueryResult, WorkbookColumnMeta, WorkbookQueryResult } from "./api";
import { OverlayScrollArea } from "./overlay-scroll-area";
import { ResultsDataTable } from "./results-data-table";
import { type Cell, cellToText } from "./results-utils";
import { RowLimitSelector } from "./row-limit-selector";
import { VirtualizedJsonResultView } from "./virtualized-json-view";

type ResultView = "table" | "json" | "chart";

type FilteredResult = {
  rows: Cell[][];
  /** Original column indexes to show; null shows every column. */
  visibleColumns: number[] | null;
};

/**
 * A term that matches column names narrows the view to those columns; otherwise it keeps
 * the rows where any cell contains the term.
 */
function filterResult(
  columns: WorkbookColumnMeta[],
  rows: Cell[][],
  filter: string,
): FilteredResult {
  const q = filter.trim().toLowerCase();
  if (!q) return { rows, visibleColumns: null };
  const matchedColumns = columns
    .map((col, index) => (col.name.toLowerCase().includes(q) ? index : -1))
    .filter((index) => index >= 0);
  if (matchedColumns.length > 0) return { rows, visibleColumns: matchedColumns };
  return {
    rows: rows.filter((row) => row.some((cell) => cellToText(cell).toLowerCase().includes(q))),
    visibleColumns: null,
  };
}

function ResultToolbar({
  view,
  onViewChange,
  rowCount,
  durationMs,
  serverElapsed,
  routeLabel,
  truncated,
  warning,
  filter,
  onFilterChange,
  rowLimit,
  onRowLimitChange,
}: {
  view: ResultView;
  onViewChange: (view: ResultView) => void;
  rowCount: number | null;
  durationMs: number | null;
  serverElapsed?: string | null;
  routeLabel?: string | null;
  truncated?: boolean;
  warning?: string | null;
  filter: string;
  onFilterChange: (value: string) => void;
  rowLimit?: number;
  onRowLimitChange?: (limit: number) => void;
}) {
  const iconTabClass = (active: boolean, disabled?: boolean) =>
    `inline-flex size-30 items-center justify-center rounded-control transition-colors ${
      disabled
        ? "cursor-not-allowed text-secondary opacity-40"
        : active
          ? "bg-subtle text-primary"
          : "text-secondary hover:bg-subtle/60 hover:text-primary"
    }`;
  const formattedRowCount =
    rowCount === null ? null : `${formatRowCount(rowCount)} ${rowCount === 1 ? "row" : "rows"}`;

  return (
    <div
      className="grid h-36 shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-8 border-b border-line px-10"
      style={{ fontFamily: GEIST_SANS_STACK }}
    >
      <label
        className="flex min-w-0 max-w-[200px] cursor-text items-center gap-6 text-secondary"
        style={{ fontFamily: GEIST_SANS_STACK }}
      >
        <Search aria-hidden className="size-14 shrink-0" />
        <span className="sr-only">Filter table and JSON results</span>
        <input
          type="search"
          value={filter}
          onChange={(event) => onFilterChange(event.target.value)}
          placeholder="Filter"
          aria-label="Filter results"
          className="min-w-0 flex-1 border-0 bg-transparent p-0 text-label-small text-primary outline-none placeholder:text-secondary"
          style={{ fontFamily: GEIST_SANS_STACK }}
        />
      </label>

      <div
        className="flex items-center justify-center gap-4"
        role="tablist"
        aria-label="Result view"
      >
        <button
          type="button"
          role="tab"
          aria-selected={view === "table"}
          aria-label="Table view"
          title="Table"
          className={iconTabClass(view === "table")}
          onClick={() => onViewChange("table")}
        >
          <Table2 aria-hidden className="size-16" />
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === "json"}
          aria-label="JSON view"
          title="JSON"
          className={iconTabClass(view === "json")}
          onClick={() => onViewChange("json")}
        >
          <Braces aria-hidden className="size-16" />
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === "chart"}
          aria-label="Chart view"
          title="Chart (coming soon)"
          disabled
          className={iconTabClass(view === "chart", true)}
        >
          <BarChart3 aria-hidden className="size-16" />
        </button>
      </div>

      <div
        className="flex items-center justify-end gap-8 text-caption tabular-nums text-secondary"
        style={{ fontFamily: GEIST_SANS_STACK }}
      >
        {truncated && (
          <span
            className="inline-flex items-center gap-4 rounded bg-amber-500/15 px-6 py-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300"
            title="Query output was capped by tool limit settings. Configure a higher row limit to view more rows."
          >
            <AlertTriangle
              aria-hidden
              className="size-11 shrink-0 text-amber-600 dark:text-amber-400"
            />
            Capped
          </span>
        )}
        {warning && !truncated && (
          <span
            className="inline-flex items-center gap-4 rounded bg-[#f59e0b]/15 px-6 py-1 text-[11px] font-medium text-[#b45309] dark:text-[#fbbf24]"
            title={warning}
          >
            <AlertTriangle aria-hidden className="size-12 shrink-0" />
            Large dataset
          </span>
        )}
        {rowLimit !== undefined && onRowLimitChange && (
          <RowLimitSelector value={rowLimit} onChange={onRowLimitChange} />
        )}
        {rowCount !== null && durationMs !== null ? (
          <span className="flex items-center gap-4">
            <span>
              {formattedRowCount}
              {truncated ? " (capped)" : ""} | {formatDuration(durationMs)}
            </span>
            {!isDuplicateServerTime(durationMs, serverElapsed) && serverElapsed && (
              <span
                className="text-[10px] text-muted-foreground/80 font-mono"
                title={`Database server execution time: ${serverElapsed}${routeLabel ? ` via ${routeLabel}` : ""}`}
              >
                (server: {serverElapsed})
              </span>
            )}
          </span>
        ) : rowCount !== null ? (
          <span>
            {formattedRowCount}
            {truncated ? " (capped)" : ""}
          </span>
        ) : durationMs !== null ? (
          <span className="flex items-center gap-4">
            <span>{formatDuration(durationMs)}</span>
            {!isDuplicateServerTime(durationMs, serverElapsed) && serverElapsed && (
              <span
                className="text-[10px] text-muted-foreground/80 font-mono"
                title={`Database server execution time: ${serverElapsed}${routeLabel ? ` via ${routeLabel}` : ""}`}
              >
                (server: {serverElapsed})
              </span>
            )}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function DetailsLine({ details }: { details?: ReactNode }) {
  if (!details) return null;
  return (
    <div className="shrink-0 truncate border-b border-line px-10 py-4 text-caption text-secondary">
      {details}
    </div>
  );
}

function StopSquareIcon({ className = "size-10" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <rect x="5" y="5" width="14" height="14" rx="2" />
    </svg>
  );
}

export function WorkbookResultsPanel({
  result,
  error,
  running,
  details,
  runningLabel = "Running query…",
  executedQuery,
  onCancel,
  rowLimit,
  onRowLimitChange,
  onRerunQuery,
}: {
  result: WorkbookQueryResult | null;
  error: string | null;
  running: boolean;
  details?: ReactNode;
  runningLabel?: string;
  executedQuery?: string;
  onCancel?: () => void;
  rowLimit?: number;
  onRowLimitChange?: (limit: number) => void;
  onRerunQuery?: (newLimit?: number) => void;
}) {
  const [view, setView] = useState<ResultView>("table");
  const [filter, setFilter] = useState("");
  const [dismissedCapped, setDismissedCapped] = useState(false);

  useEffect(() => {
    setDismissedCapped(false);
  }, [result]);

  const columns = result?.kind === "rows" ? (result.columns ?? []) : [];
  const rows = result?.kind === "rows" ? (result.rows ?? []) : [];

  const filtered = useMemo(() => filterResult(columns, rows, filter), [columns, rows, filter]);

  if (running) {
    return (
      <div
        className="flex h-full min-h-0 flex-col overflow-hidden bg-canvas"
        style={{ fontFamily: GEIST_SANS_STACK }}
      >
        <div className="flex h-36 shrink-0 items-center justify-between border-b border-line px-10">
          <div className="flex items-center gap-8">
            <span className="size-13 animate-spin rounded-full border-2 border-indigo-500 border-t-transparent" />
            <span className="text-[11px] font-medium text-primary">{runningLabel}</span>
          </div>
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="flex items-center gap-4 rounded-[4px] border border-red-500/40 bg-red-500/10 px-8 py-2 text-[11px] font-medium text-red-600 hover:bg-red-500/20 active:bg-red-500/30 dark:border-red-400/40 dark:bg-red-500/15 dark:text-red-400"
              title="Cancel execution (Esc)"
            >
              <StopSquareIcon className="size-10 fill-current" />
              <span>Cancel Query</span>
            </button>
          )}
        </div>
        <div className="flex-1 overflow-hidden p-8">
          <div className="space-y-3">
            <div className="flex items-center gap-8 border-b border-line pb-6">
              <div className="h-20 w-36 rounded bg-subtle animate-pulse" />
              <div className="h-20 w-120 rounded bg-subtle animate-pulse" />
              <div className="h-20 w-140 rounded bg-subtle animate-pulse" />
              <div className="h-20 w-100 rounded bg-subtle animate-pulse" />
              <div className="h-20 w-160 rounded bg-subtle animate-pulse" />
            </div>
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="flex items-center gap-8 py-3 opacity-70">
                <div className="h-16 w-36 rounded bg-subtle/70 animate-pulse" />
                <div className="h-16 w-120 rounded bg-subtle/60 animate-pulse" />
                <div className="h-16 w-140 rounded bg-subtle/80 animate-pulse" />
                <div className="h-16 w-100 rounded bg-subtle/50 animate-pulse" />
                <div className="h-16 w-160 rounded bg-subtle/70 animate-pulse" />
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <OverlayScrollArea className="h-full bg-canvas">
        <div className="p-12" style={{ fontFamily: GEIST_SANS_STACK }}>
          <FormMessage>{error}</FormMessage>
        </div>
      </OverlayScrollArea>
    );
  }

  if (!result) {
    return null;
  }

  const connRes = result as Partial<ConnectionQueryResult>;

  if (result.kind === "exec") {
    const rowsAffected = result.rowsAffected ?? 0;
    return (
      <div
        className="flex h-full min-h-0 flex-col bg-canvas"
        style={{ fontFamily: GEIST_SANS_STACK }}
      >
        <ResultToolbar
          view="table"
          onViewChange={() => {}}
          rowCount={rowsAffected}
          durationMs={result.durationMs}
          serverElapsed={connRes.serverElapsed}
          routeLabel={connRes.route?.label}
          filter={filter}
          onFilterChange={setFilter}
        />
        <DetailsLine details={details} />
        <div className="p-12 text-label text-primary">
          Statement completed — {formatRowCount(rowsAffected)} {rowsAffected === 1 ? "row" : "rows"}{" "}
          affected.
        </div>
      </div>
    );
  }

  return (
    <div
      className="flex h-full min-h-0 flex-col overflow-hidden bg-canvas"
      style={{ fontFamily: GEIST_SANS_STACK }}
    >
      <ResultToolbar
        view={view}
        onViewChange={setView}
        rowCount={filtered.rows.length}
        durationMs={result.durationMs}
        serverElapsed={connRes.serverElapsed}
        routeLabel={connRes.route?.label}
        truncated={result.truncated}
        warning={
          result.warning ||
          (filtered.rows.length >= 5000
            ? `Large dataset: ${filtered.rows.length.toLocaleString()} rows`
            : null)
        }
        filter={filter}
        onFilterChange={setFilter}
        rowLimit={rowLimit}
        onRowLimitChange={onRowLimitChange}
      />

      {/* Prominent alert banner if output was capped by tool limit */}
      {result.truncated && !dismissedCapped && (
        <div className="flex shrink-0 items-center justify-between border-b border-amber-500/30 bg-amber-500/10 px-12 py-7 text-[12px] text-amber-900 dark:text-amber-200 select-none animate-in fade-in duration-150">
          <div className="flex items-center gap-8 min-w-0">
            <AlertTriangle className="size-16 shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="min-w-0">
              <span className="font-semibold">Query output capped by tool limit: </span>
              <span className="text-secondary/90">
                This query produced more than{" "}
                <strong className="text-primary font-semibold">
                  {rowLimit?.toLocaleString() ?? "the configured"}
                </strong>{" "}
                rows. Showing first{" "}
                <strong className="text-primary font-semibold">
                  {result.rows?.length?.toLocaleString() ?? 0}
                </strong>{" "}
                rows.
              </span>
            </div>
          </div>
          <div className="flex items-center gap-6 shrink-0 ml-8">
            {onRerunQuery && (
              <button
                type="button"
                onClick={() => {
                  const cur = rowLimit ?? 1000;
                  const nextLimit = cur >= 50000 ? 50000 : cur >= 10000 ? 50000 : cur * 5;
                  onRowLimitChange?.(nextLimit);
                  onRerunQuery(nextLimit);
                }}
                className="flex items-center gap-4 rounded-control border border-amber-500/40 bg-canvas px-8 py-2 text-[11px] font-medium text-amber-800 hover:bg-amber-500/15 dark:text-amber-200 transition-colors cursor-pointer shadow-2xs"
              >
                <span>
                  Increase to{" "}
                  {((rowLimit ?? 1000) >= 50000
                    ? 50000
                    : (rowLimit ?? 1000) >= 10000
                      ? 50000
                      : (rowLimit ?? 1000) * 5
                  ).toLocaleString()}{" "}
                  & Re-run
                </span>
              </button>
            )}
            {rowLimit !== undefined && onRowLimitChange && (
              <RowLimitSelector
                value={rowLimit}
                onChange={(lim) => {
                  onRowLimitChange(lim);
                  onRerunQuery?.(lim);
                }}
              />
            )}
            <button
              type="button"
              onClick={() => setDismissedCapped(true)}
              className="rounded-control p-2 text-amber-700 hover:bg-amber-500/20 dark:text-amber-300 transition-colors ml-2 cursor-pointer"
              title="Dismiss notification"
            >
              <X className="size-13" />
            </button>
          </div>
        </div>
      )}

      <DetailsLine details={details} />
      {filter.trim() && filtered.rows.length === 0 ? (
        <div className="flex flex-1 items-center justify-center p-12 text-caption text-secondary">
          Nothing matches “{filter.trim()}”.
        </div>
      ) : view === "json" ? (
        <VirtualizedJsonResultView
          columns={columns}
          rows={filtered.rows}
          visibleColumns={filtered.visibleColumns}
          query={filter}
        />
      ) : view === "chart" ? (
        <div className="flex flex-1 items-center justify-center text-caption text-secondary">
          Charts are not available yet.
        </div>
      ) : (
        <div className="flex min-h-0 w-full min-w-0 flex-1 overflow-hidden transition-opacity duration-150 ease-out">
          <ResultsDataTable
            key={columns.map((col) => col.name).join("\u0000")}
            columns={columns}
            rows={filtered.rows}
            visibleColumns={filtered.visibleColumns}
            query={filter}
            executedQuery={executedQuery}
          />
        </div>
      )}
    </div>
  );
}
