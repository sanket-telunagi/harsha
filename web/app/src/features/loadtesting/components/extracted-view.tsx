import { Download, ExternalLink, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import {
  fetchRunExtracted,
  getExtractedExportUrl,
  type OutputFormat,
  type RunExtractedResponse,
} from "../api";

export interface ExtractedViewProps {
  runId: string;
  live: boolean;
}

export function ExtractedView({ runId, live }: ExtractedViewProps) {
  const [data, setData] = useState<RunExtractedResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await fetchRunExtracted(runId);
      setData(res);
    } catch {
      // Ignore transient poll errors
    } finally {
      setLoading(false);
    }
  }, [runId]);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  useEffect(() => {
    if (!live) return;
    const timer = window.setInterval(() => void load(), 1500);
    return () => window.clearInterval(timer);
  }, [live, load]);

  if (loading && !data) {
    return (
      <div className="flex h-full items-center justify-center text-caption text-secondary">
        Loading extracted rows…
      </div>
    );
  }

  const stats = data?.stats;
  const rows = data?.rows ?? [];
  const columns = Array.from(
    new Set(rows.flatMap((r) => Object.keys(r).filter((k) => k !== "_extract_key"))),
  );

  const download = (fmt: OutputFormat) => {
    window.open(getExtractedExportUrl(runId, fmt), "_blank", "noopener");
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-canvas">
      {/* Compact Stats & Export Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-8 border-b border-line bg-subtle/20 px-10 py-6 text-[11px]">
        <div className="flex flex-wrap items-center gap-10 font-mono tabular-nums">
          <span className="text-secondary">
            Extracted <strong className="text-primary">{stats?.extracted ?? 0}</strong>
          </span>
          <span className="text-secondary">
            Valid{" "}
            <strong className="text-emerald-600 dark:text-emerald-400">{stats?.valid ?? 0}</strong>
          </span>
          <span className="text-secondary">
            Invalid{" "}
            <strong className={cn((stats?.invalid ?? 0) > 0 && "text-rose-500")}>
              {stats?.invalid ?? 0}
            </strong>
          </span>
          <span className="text-secondary">
            Table <strong className="text-primary">{stats?.inserted ?? 0}</strong> ins /{" "}
            <strong className="text-primary">{stats?.updated ?? 0}</strong> upd
          </span>
          {(stats?.dropped ?? 0) > 0 && (
            <span className="text-amber-600 dark:text-amber-400">
              Dropped (cap): <strong>{stats?.dropped}</strong>
            </span>
          )}
          {stats?.tableId && (
            <a
              href={`/tables?table=${encodeURIComponent(stats.tableId)}`}
              className="inline-flex items-center gap-4 text-sky-600 hover:underline dark:text-sky-400"
            >
              Open Table <ExternalLink className="size-10" />
            </a>
          )}
        </div>

        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => void load()}
            className="lt-toolbar-btn"
            title="Refresh"
          >
            <RefreshCw className="size-12" />
          </button>
          {(["csv", "json", "ndjson", "custom_template"] as OutputFormat[]).map((fmt) => (
            <button
              key={fmt}
              type="button"
              onClick={() => download(fmt)}
              className="inline-flex h-22 cursor-pointer items-center gap-4 rounded-control border border-line bg-canvas px-6 font-mono text-[10.5px] text-secondary hover:bg-subtle hover:text-primary"
            >
              <Download className="size-10" />
              {fmt === "custom_template" ? "tpl" : fmt}
            </button>
          ))}
        </div>
      </div>

      {stats?.error && (
        <div className="shrink-0 border-b border-rose-500/25 bg-rose-500/10 px-10 py-4 text-[11px] text-rose-700 dark:text-rose-300">
          Sink error: {stats.error}
        </div>
      )}

      {rows.length === 0 ? (
        <div className="flex flex-1 items-center justify-center p-20 text-center text-[12px] text-secondary">
          No extracted rows for this run. Enable rules in the <strong>Extract</strong> panel before
          running a test.
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="w-full border-collapse text-left font-mono text-[11px]">
            <thead className="sticky top-0 z-10 border-b border-line bg-canvas text-[10px] uppercase tracking-wider text-secondary">
              <tr>
                {columns.map((col) => (
                  <th
                    key={col}
                    className="whitespace-nowrap border-r border-line/50 px-8 py-5 font-medium"
                  >
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, idx) => (
                <tr
                  key={String(row._extract_key ?? idx)}
                  className={cn(
                    "border-b border-line/60 hover:bg-subtle/30",
                    row.valid === false && "bg-rose-500/5",
                  )}
                >
                  {columns.map((col) => (
                    <td
                      key={col}
                      className="max-w-260 truncate border-r border-line/40 px-8 py-4 text-primary"
                      title={row[col] === null || row[col] === undefined ? "" : String(row[col])}
                    >
                      {row[col] === null || row[col] === undefined ? (
                        <span className="text-secondary/50">—</span>
                      ) : typeof row[col] === "boolean" ? (
                        <span
                          className={
                            row[col]
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-rose-600 dark:text-rose-400"
                          }
                        >
                          {String(row[col])}
                        </span>
                      ) : (
                        String(row[col])
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
