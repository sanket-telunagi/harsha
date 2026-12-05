import {
  BarChart3,
  Check,
  Clock,
  Copy,
  Database,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  Rows,
  Sparkles,
  X,
} from "lucide-react";
import { useState } from "react";
import { formatDuration, formatRowCount } from "@/lib/format";
import type { ConnectionQueryResult, WorkbookQueryResult } from "./api";
import { OverlayScrollArea } from "./overlay-scroll-area";
import { useAnalyticsWorker } from "./use-analytics-worker";

export interface AnalyticsPaneProps {
  result: WorkbookQueryResult | null;
  error?: string | null;
  running?: boolean;
  databaseName?: string | null;
  engine?: string | null;
  onClose: () => void;
}

export function AnalyticsPane({
  result,
  error,
  running,
  databaseName,
  engine,
  onClose,
}: AnalyticsPaneProps) {
  const [copiedMd, setCopiedMd] = useState(false);
  const connRes = (result ?? {}) as Partial<ConnectionQueryResult>;

  // Background Web Worker handles all column profiling and exports off the main thread
  const {
    profiling,
    isProfiling,
    isExporting,
    exportCsv,
    exportJson,
    copyMarkdown: workerCopyMarkdown,
  } = useAnalyticsWorker(result, databaseName);

  const handleCopyMarkdown = async () => {
    const success = await workerCopyMarkdown();
    if (success) {
      setCopiedMd(true);
      setTimeout(() => setCopiedMd(false), 1500);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col border-l border-line bg-canvas">
      {/* Header */}
      <div className="flex h-34 shrink-0 items-center justify-between border-b border-line px-10">
        <div className="flex items-center gap-6">
          <BarChart3 className="size-13 text-indigo-500" aria-hidden="true" />
          <span className="text-label-small font-medium text-primary">Query Analytics</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex size-20 items-center justify-center rounded-control text-secondary transition-colors hover:bg-subtle hover:text-primary"
          title="Close analytics"
          aria-label="Close analytics"
        >
          <X className="size-12" />
        </button>
      </div>

      <OverlayScrollArea className="flex-1 p-10 space-y-12">
        {running ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <Clock className="size-20 animate-spin text-indigo-500" aria-hidden="true" />
            <p className="mt-8 text-label-small font-medium text-primary">Executing query…</p>
            <p className="mt-2 text-caption text-secondary">Gathering execution profile</p>
          </div>
        ) : error ? (
          <div className="rounded-control border border-error/30 bg-error/5 p-10">
            <p className="text-label-small font-medium text-error">Query Failed</p>
            <p className="mt-4 font-mono text-[11px] text-error/90 whitespace-pre-wrap">{error}</p>
          </div>
        ) : !result ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <Sparkles className="size-20 text-secondary/40" aria-hidden="true" />
            <p className="mt-8 text-label-small font-medium text-secondary">No Query Executed</p>
            <p className="mt-2 text-caption text-secondary/80">
              Run a query in the workspace to view execution time, row metrics, column profiling,
              and exports.
            </p>
          </div>
        ) : (
          <>
            {/* Quick Metrics Grid */}
            <div>
              <p className="text-[10px] font-medium uppercase tracking-wide text-secondary mb-6">
                Execution Performance
              </p>
              <div className="grid grid-cols-2 gap-6">
                <div className="rounded-control border border-line bg-subtle/40 p-8">
                  <div className="flex items-center gap-4 text-secondary">
                    <Clock className="size-11" />
                    <span className="text-[10px] uppercase tracking-wide">Duration</span>
                  </div>
                  <p className="mt-3 font-mono text-[16px] font-semibold text-primary">
                    {formatDuration(result.durationMs)}
                  </p>
                </div>

                <div className="rounded-control border border-line bg-subtle/40 p-8">
                  <div className="flex items-center gap-4 text-secondary">
                    <Rows className="size-11" />
                    <span className="text-[10px] uppercase tracking-wide">Rows</span>
                  </div>
                  <p className="mt-3 font-mono text-[16px] font-semibold text-primary">
                    {formatRowCount(result.rows ? result.rows.length : (result.rowsAffected ?? 0))}
                    {result.truncated && (
                      <span className="text-[10px] text-amber-500 font-normal ml-2">truncated</span>
                    )}
                  </p>
                </div>

                <div className="rounded-control border border-line bg-subtle/40 p-8">
                  <div className="flex items-center gap-4 text-secondary">
                    <FileText className="size-11" />
                    <span className="text-[10px] uppercase tracking-wide">Columns</span>
                  </div>
                  <p className="mt-3 font-mono text-[16px] font-semibold text-primary">
                    {result.columns ? result.columns.length : 0}
                  </p>
                </div>

                <div className="rounded-control border border-line bg-subtle/40 p-8">
                  <div className="flex items-center gap-4 text-secondary">
                    <Database className="size-11" />
                    <span className="text-[10px] uppercase tracking-wide">Engine</span>
                  </div>
                  <p
                    className="mt-3 font-mono text-[13px] font-medium text-primary truncate"
                    title={engine ?? (connRes.service ? "Couchbase" : (databaseName ?? "SQLite"))}
                  >
                    {engine ?? (connRes.service ? "Couchbase" : "SQLite")}
                  </p>
                </div>
              </div>

              {connRes.serverElapsed && (
                <div className="mt-6 rounded-control border border-line bg-subtle/40 p-8 text-[11px]">
                  <div className="flex items-center justify-between">
                    <span className="text-secondary">Server Engine Elapsed:</span>
                    <span className="font-mono font-medium text-primary">
                      {connRes.serverElapsed}
                    </span>
                  </div>
                  {connRes.route && (
                    <div className="mt-4 flex items-center justify-between border-t border-line/60 pt-4">
                      <span className="text-secondary">Route:</span>
                      <span
                        className="font-mono text-primary truncate max-w-[150px]"
                        title={connRes.route.label}
                      >
                        {connRes.route.label} ({connRes.route.kind})
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Column Profiling */}
            <div>
              <div className="flex items-center justify-between mb-6">
                <p className="text-[10px] font-medium uppercase tracking-wide text-secondary">
                  Data Profiling {profiling ? `(${profiling.length} columns)` : ""}
                </p>
                {isProfiling && (
                  <span className="flex items-center gap-4 text-[10px] text-indigo-500 animate-pulse">
                    <Loader2 className="size-10 animate-spin" />
                    Worker computing…
                  </span>
                )}
              </div>
              {profiling && profiling.length > 0 ? (
                <div className="rounded-control border border-line overflow-hidden">
                  <div className="grid grid-cols-[minmax(0,1.2fr)_auto_auto] gap-6 border-b border-line bg-subtle/60 px-8 py-4 text-[10px] font-medium uppercase tracking-wide text-secondary">
                    <span>Column</span>
                    <span>Type</span>
                    <span className="text-right">Nulls</span>
                  </div>
                  <div className="max-h-60 overflow-y-auto divide-y divide-line/60">
                    {profiling.map((item) => (
                      <div
                        key={item.name}
                        className="grid grid-cols-[minmax(0,1.2fr)_auto_auto] items-center gap-6 px-8 py-5 text-[11px]"
                      >
                        <span className="truncate font-mono text-primary" title={item.name}>
                          {item.name}
                        </span>
                        <span className="font-mono text-[10px] text-secondary">{item.type}</span>
                        <div className="text-right">
                          <span
                            className={`font-mono text-[10px] ${
                              item.nullPct > 0 ? "text-amber-500 font-medium" : "text-secondary"
                            }`}
                          >
                            {item.nullPct}% ({item.nullCount})
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : isProfiling ? (
                <div className="rounded-control border border-line p-12 text-center">
                  <Loader2 className="size-16 animate-spin text-indigo-500 mx-auto" />
                  <p className="mt-6 text-[11px] text-secondary">
                    Analyzing column metrics in background worker…
                  </p>
                </div>
              ) : null}
            </div>

            {/* Export & Sharing */}
            <div>
              <p className="text-[10px] font-medium uppercase tracking-wide text-secondary mb-6">
                Exports & Sharing
              </p>
              <div className="flex flex-col gap-4">
                <button
                  type="button"
                  onClick={exportCsv}
                  disabled={isExporting !== null}
                  className="flex items-center justify-between rounded-control border border-line bg-canvas px-8 py-6 text-[11px] text-primary transition-colors hover:bg-subtle disabled:opacity-50"
                >
                  <span className="flex items-center gap-6">
                    <FileSpreadsheet className="size-13 text-secondary" />
                    Export as CSV
                  </span>
                  {isExporting === "csv" ? (
                    <Loader2 className="size-12 animate-spin text-indigo-500" />
                  ) : (
                    <Download className="size-12 text-secondary" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={exportJson}
                  disabled={isExporting !== null}
                  className="flex items-center justify-between rounded-control border border-line bg-canvas px-8 py-6 text-[11px] text-primary transition-colors hover:bg-subtle disabled:opacity-50"
                >
                  <span className="flex items-center gap-6">
                    <FileText className="size-13 text-secondary" />
                    Export as JSON
                  </span>
                  {isExporting === "json" ? (
                    <Loader2 className="size-12 animate-spin text-indigo-500" />
                  ) : (
                    <Download className="size-12 text-secondary" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => void handleCopyMarkdown()}
                  disabled={isExporting !== null}
                  className="flex items-center justify-between rounded-control border border-line bg-canvas px-8 py-6 text-[11px] text-primary transition-colors hover:bg-subtle disabled:opacity-50"
                >
                  <span className="flex items-center gap-6">
                    {copiedMd ? (
                      <Check className="size-13 text-emerald-500" />
                    ) : (
                      <Copy className="size-13 text-secondary" />
                    )}
                    {copiedMd ? "Copied Markdown!" : "Copy as Markdown"}
                  </span>
                  {isExporting === "markdown" && (
                    <Loader2 className="size-12 animate-spin text-indigo-500" />
                  )}
                </button>
              </div>
            </div>
          </>
        )}
      </OverlayScrollArea>
    </div>
  );
}
