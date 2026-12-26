import { ArrowDown, ArrowUp, Download, Loader2, Search, TableProperties, X } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { AggregateRow } from "../api";
import { downloadTextFile } from "../lib/project-export";

type SortKey =
  | "label"
  | "samples"
  | "rps"
  | "errorRate"
  | "minMs"
  | "avgMs"
  | "p50Ms"
  | "p90Ms"
  | "p95Ms"
  | "p99Ms"
  | "maxMs";

export interface AggregateReportViewProps {
  rows: AggregateRow[];
  loading: boolean;
  runName?: string;
  live?: boolean;
}

const fmtMs = (v: number | null) =>
  v == null ? "—" : v < 10 ? v.toFixed(1) : Math.round(v).toString();

function csvCell(val: string | number | null): string {
  const s = val == null ? "" : String(val);
  return s.includes(",") || s.includes('"') || s.includes("\n")
    ? `"${s.replaceAll('"', '""')}"`
    : s;
}

/**
 * Minimal 1px-bordered JMeter-style Aggregate Report grouped by endpoint/tag.
 */
export function AggregateReportView({ rows, loading, runName, live }: AggregateReportViewProps) {
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("samples");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q ? rows.filter((r) => r.label.toLowerCase().includes(q)) : rows;
    return [...list].sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      if (typeof av === "string" && typeof bv === "string") {
        return sortDir === "asc" ? av.localeCompare(bv) : bv.localeCompare(av);
      }
      const an = typeof av === "number" ? av : -1;
      const bn = typeof bv === "number" ? bv : -1;
      return sortDir === "asc" ? an - bn : bn - an;
    });
  }, [rows, query, sortKey, sortDir]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDir(key === "label" ? "asc" : "desc");
    }
  };

  const summaryRow = useMemo(() => {
    const overall = rows.find((r) => r.label === "All HTTP Requests");
    if (overall) return overall;
    if (rows.length === 0) return null;
    const samples = rows.reduce((s, r) => s + r.samples, 0);
    const errors = rows.reduce((s, r) => s + r.errors, 0);
    const rps = rows.reduce((s, r) => s + r.rps, 0);
    const bytesReceived = rows.reduce((s, r) => s + r.bytesReceived, 0);
    const bytesSent = rows.reduce((s, r) => s + r.bytesSent, 0);
    const maxP95 = rows.reduce<number | null>(
      (m, r) => (r.p95Ms != null && (m == null || r.p95Ms > m) ? r.p95Ms : m),
      null,
    );
    return {
      label: "All Endpoints",
      samples,
      errors,
      errorRate: samples > 0 ? errors / samples : 0,
      rps,
      minMs: null,
      avgMs: null,
      p50Ms: null,
      p90Ms: null,
      p95Ms: maxP95,
      p99Ms: null,
      maxMs: null,
      bytesReceived,
      bytesSent,
      source: "computed",
    };
  }, [rows]);

  const exportCsv = () => {
    const header = [
      "Endpoint",
      "Samples",
      "Errors",
      "Error%",
      "RPS",
      "Min(ms)",
      "Avg(ms)",
      "p50(ms)",
      "p90(ms)",
      "p95(ms)",
      "p99(ms)",
      "Max(ms)",
      "Received(B)",
      "Sent(B)",
    ];
    const lines = [
      header.join(","),
      ...filtered.map((r) =>
        [
          r.label,
          r.samples,
          r.errors,
          (r.errorRate * 100).toFixed(2),
          r.rps.toFixed(2),
          r.minMs?.toFixed(1) ?? "",
          r.avgMs?.toFixed(1) ?? "",
          r.p50Ms?.toFixed(1) ?? "",
          r.p90Ms?.toFixed(1) ?? "",
          r.p95Ms?.toFixed(1) ?? "",
          r.p99Ms?.toFixed(1) ?? "",
          r.maxMs?.toFixed(1) ?? "",
          r.bytesReceived,
          r.bytesSent,
        ]
          .map(csvCell)
          .join(","),
      ),
    ];
    const slug = (runName ?? "run").replace(/[^a-zA-Z0-9_-]/g, "_");
    downloadTextFile(`aggregate-${slug}.csv`, lines.join("\n"), "text/csv;charset=utf-8");
  };

  if (loading && rows.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center gap-8 p-24 text-caption text-secondary">
        <Loader2 className="size-14 animate-spin" /> Loading aggregate metrics…
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-8 p-24 text-center">
        <TableProperties className="size-18 text-secondary/50" />
        <span className="text-label font-medium text-primary">No aggregate rows yet</span>
        <span className="max-w-340 text-caption text-secondary">
          Run a test (or enable Errors &amp; Slow / Debug capture for untagged scripts) to see
          per-endpoint latency percentiles, throughput, and error rates.
        </span>
      </div>
    );
  }

  const columns: Array<{ key: SortKey; label: string; align?: "right"; width?: string }> = [
    { key: "label", label: "Endpoint / Tag", width: "min-w-[180px]" },
    { key: "samples", label: "Samples", align: "right" },
    { key: "rps", label: "RPS", align: "right" },
    { key: "errorRate", label: "Err %", align: "right" },
    { key: "minMs", label: "Min", align: "right" },
    { key: "avgMs", label: "Avg", align: "right" },
    { key: "p50Ms", label: "p50", align: "right" },
    { key: "p90Ms", label: "p90", align: "right" },
    { key: "p95Ms", label: "p95", align: "right" },
    { key: "p99Ms", label: "p99", align: "right" },
    { key: "maxMs", label: "Max", align: "right" },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      {/* At-a-glance KPI strip */}
      {summaryRow && (
        <div className="grid shrink-0 grid-cols-2 divide-x divide-line border-b border-line bg-subtle/20 sm:grid-cols-4">
          <div className="flex flex-col gap-1 px-10 py-6">
            <span className="text-[10px] uppercase tracking-wider text-secondary">Samples</span>
            <span className="font-mono text-[13px] font-semibold tabular-nums text-primary">
              {summaryRow.samples.toLocaleString()}
            </span>
          </div>
          <div className="flex flex-col gap-1 px-10 py-6">
            <span className="text-[10px] uppercase tracking-wider text-secondary">Throughput</span>
            <span className="font-mono text-[13px] font-semibold tabular-nums text-sky-600 dark:text-sky-400">
              {summaryRow.rps.toFixed(1)}/s
            </span>
          </div>
          <div className="flex flex-col gap-1 px-10 py-6">
            <span className="text-[10px] uppercase tracking-wider text-secondary">Error Rate</span>
            <span
              className={cn(
                "font-mono text-[13px] font-semibold tabular-nums",
                summaryRow.errorRate > 0.01
                  ? "text-rose-600 dark:text-rose-400"
                  : "text-emerald-600 dark:text-emerald-400",
              )}
            >
              {(summaryRow.errorRate * 100).toFixed(summaryRow.errorRate > 0 ? 2 : 0)}%
            </span>
          </div>
          <div className="flex flex-col gap-1 px-10 py-6">
            <span className="text-[10px] uppercase tracking-wider text-secondary">p95 Latency</span>
            <span className="font-mono text-[13px] font-semibold tabular-nums text-orange-600 dark:text-orange-400">
              {summaryRow.p95Ms != null ? `${fmtMs(summaryRow.p95Ms)} ms` : "—"}
            </span>
          </div>
        </div>
      )}

      {/* Compact toolbar */}
      <div className="flex h-32 shrink-0 items-center justify-between gap-8 border-b border-line bg-subtle/25 px-10">
        <div className="relative flex min-w-0 flex-1 items-center">
          <Search className="pointer-events-none absolute left-0 size-12 text-secondary" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter endpoints…"
            aria-label="Filter aggregate endpoints"
            className="h-24 w-full max-w-240 bg-transparent pl-18 pr-18 text-caption text-primary placeholder:text-secondary/70 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear filter"
              onClick={() => setQuery("")}
              className="absolute left-224 cursor-pointer text-secondary hover:text-primary"
            >
              <X className="size-11" />
            </button>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-6">
          {live && (
            <span className="inline-flex items-center gap-4 rounded-full border border-emerald-500/30 bg-emerald-500/12 px-6 py-1 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
              <span className="loadtest-pulse size-5 rounded-full bg-emerald-500" />
              LIVE
            </span>
          )}
          <span className="font-mono text-[10.5px] tabular-nums text-secondary">
            {filtered.length} rows (ms)
          </span>
          <Button variant="outline" size="xs" className="h-22 border-line" onClick={exportCsv}>
            <Download className="size-11" /> CSV
          </Button>
        </div>
      </div>

      {/* Minimal 1px-bordered table */}
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-left font-mono text-[11.5px] tabular-nums">
          <thead className="sticky top-0 z-10 bg-subtle/80 backdrop-blur-xs">
            <tr className="border-b border-line">
              {columns.map((col) => {
                const active = sortKey === col.key;
                return (
                  <th
                    key={col.key}
                    className={cn(
                      "h-28 border-r border-line px-8 py-0 font-sans text-[11px] font-medium text-secondary last:border-r-0",
                      col.align === "right" && "text-right",
                      col.width,
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort(col.key)}
                      className={cn(
                        "inline-flex cursor-pointer items-center gap-3 hover:text-primary",
                        col.align === "right" && "ml-auto flex-row-reverse",
                        active && "text-primary font-semibold",
                      )}
                    >
                      <span>{col.label}</span>
                      {active &&
                        (sortDir === "asc" ? (
                          <ArrowUp className="size-10" />
                        ) : (
                          <ArrowDown className="size-10" />
                        ))}
                    </button>
                  </th>
                );
              })}
              <th className="h-28 px-8 py-0 text-right font-sans text-[11px] font-medium text-secondary">
                Data
              </th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((row) => {
              const errPct = row.errorRate * 100;
              const isAll = row.label === "All HTTP Requests";
              return (
                <tr
                  key={`${row.source}-${row.label}`}
                  className={cn(
                    "h-28 border-b border-line hover:bg-subtle/30",
                    isAll && "bg-subtle/20 font-medium",
                  )}
                >
                  <td
                    className="max-w-260 truncate border-r border-line px-8 py-0 text-primary"
                    title={row.label}
                  >
                    {row.label}
                  </td>
                  <td className="border-r border-line px-8 py-0 text-right text-primary">
                    {row.samples.toLocaleString()}
                  </td>
                  <td className="border-r border-line px-8 py-0 text-right text-sky-600 dark:text-sky-400">
                    {row.rps.toFixed(1)}
                  </td>
                  <td
                    className={cn(
                      "border-r border-line px-8 py-0 text-right",
                      errPct > 1
                        ? "font-semibold text-rose-600 dark:text-rose-400"
                        : errPct > 0
                          ? "text-amber-600 dark:text-amber-400"
                          : "text-emerald-600 dark:text-emerald-400",
                    )}
                  >
                    {errPct.toFixed(errPct > 0 ? 2 : 0)}%
                  </td>
                  <td className="border-r border-line px-8 py-0 text-right text-secondary">
                    {fmtMs(row.minMs)}
                  </td>
                  <td className="border-r border-line px-8 py-0 text-right text-primary">
                    {fmtMs(row.avgMs)}
                  </td>
                  <td className="border-r border-line px-8 py-0 text-right text-emerald-600 dark:text-emerald-400">
                    {fmtMs(row.p50Ms)}
                  </td>
                  <td className="border-r border-line px-8 py-0 text-right text-amber-600 dark:text-amber-400">
                    {fmtMs(row.p90Ms)}
                  </td>
                  <td className="border-r border-line px-8 py-0 text-right font-semibold text-orange-600 dark:text-orange-400">
                    {fmtMs(row.p95Ms)}
                  </td>
                  <td className="border-r border-line px-8 py-0 text-right text-rose-600 dark:text-rose-400">
                    {fmtMs(row.p99Ms)}
                  </td>
                  <td className="border-r border-line px-8 py-0 text-right text-secondary">
                    {fmtMs(row.maxMs)}
                  </td>
                  <td className="whitespace-nowrap px-8 py-0 text-right text-[10.5px] text-secondary">
                    {formatBytes(row.bytesReceived)} / {formatBytes(row.bytesSent)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
