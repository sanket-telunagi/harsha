import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ListTree,
  Loader2,
  Search,
  Terminal,
  X,
  XCircle,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { TraceEntry, TraceMode } from "../api";
import { Cm6K6Editor } from "../k6-editor/cm6-k6-editor";

type TreeFilter = "all" | "failed" | "slow" | "ok";
type InspectorTab = "response" | "request" | "timings";

const METHOD_COLOR: Record<string, string> = {
  GET: "text-sky-600 dark:text-sky-400",
  POST: "text-emerald-600 dark:text-emerald-400",
  PUT: "text-amber-600 dark:text-amber-400",
  PATCH: "text-violet-600 dark:text-violet-400",
  DELETE: "text-rose-600 dark:text-rose-400",
};

function statusTone(status: number, failed: boolean): string {
  if (failed || status === 0 || status >= 500) {
    return "border-rose-500/30 bg-rose-500/12 text-rose-700 dark:text-rose-300";
  }
  if (status >= 400) {
    return "border-amber-500/30 bg-amber-500/12 text-amber-700 dark:text-amber-300";
  }
  if (status >= 200 && status < 300) {
    return "border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300";
  }
  return "border-line bg-subtle text-secondary";
}

function guessSyntax(body: string, headers: Record<string, string>): "json" | "xml" | "text" {
  const ct = Object.entries(headers).find(([k]) => k.toLowerCase() === "content-type")?.[1] ?? "";
  if (ct.includes("json")) return "json";
  if (ct.includes("xml") || ct.includes("html")) return "xml";
  const trimmed = body.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) return "json";
  if (trimmed.startsWith("<")) return "xml";
  return "text";
}

function prettyBody(body: string, syntax: "json" | "xml" | "text"): string {
  if (syntax !== "json") return body;
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
}

function toCurl(entry: TraceEntry): string {
  const parts = [`curl -X ${entry.method} '${entry.url.replaceAll("'", "'\\''")}'`];
  for (const [k, v] of Object.entries(entry.reqHeaders)) {
    parts.push(`  -H '${k}: ${v.replaceAll("'", "'\\''")}'`);
  }
  if (entry.reqBody) {
    parts.push(`  --data-raw '${entry.reqBody.replaceAll("'", "'\\''")}'`);
  }
  return parts.join(" \\\n");
}

export interface ResultsTreeViewProps {
  traceMode: TraceMode;
  traces: TraceEntry[];
  loading: boolean;
}

/**
 * Minimal 1px-bordered JMeter-style View Results Tree.
 * Shows captured request/response headers, formatted bodies (via read-only CM6),
 * and an inline timing waterfall (blocked, connecting, TLS, TTFB, receiving).
 */
export function ResultsTreeView({ traceMode, traces, loading }: ResultsTreeViewProps) {
  const [filter, setFilter] = useState<TreeFilter>("all");
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [tab, setTab] = useState<InspectorTab>("response");
  const [copiedCurl, setCopiedCurl] = useState(false);

  const counts = useMemo(() => {
    let failed = 0;
    let slow = 0;
    let ok = 0;
    for (const t of traces) {
      if (t.failed) failed++;
      else ok++;
      if (t.slow) slow++;
    }
    return { failed, slow, ok };
  }, [traces]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return traces.filter((t) => {
      if (filter === "failed" && !t.failed) return false;
      if (filter === "slow" && !t.slow) return false;
      if (filter === "ok" && t.failed) return false;
      if (q && !`${t.method} ${t.label} ${t.url} ${t.status}`.toLowerCase().includes(q))
        return false;
      return true;
    });
  }, [traces, filter, query]);

  const active = filtered[Math.min(selectedIdx, Math.max(0, filtered.length - 1))] ?? null;

  if (loading && traces.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center gap-8 p-24 text-caption text-secondary">
        <Loader2 className="size-14 animate-spin" /> Loading captured traces…
      </div>
    );
  }

  if (traces.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-8 p-24 text-center">
        <ListTree className="size-18 text-secondary/50" />
        <span className="text-label font-medium text-primary">
          {traceMode === "off" ? "Trace capture was off for this run" : "No traces captured"}
        </span>
        <span className="max-w-360 text-caption text-secondary">
          {traceMode === "off"
            ? "Switch Capture Mode to Errors & Slow or Debug (1 VU) before running to inspect full request & response payloads."
            : traceMode === "errors_slow"
              ? "Every request succeeded within the slow threshold — zero failed or slow iterations captured."
              : "No HTTP requests were emitted during this run."}
        </span>
      </div>
    );
  }

  const resSyntax = active ? guessSyntax(active.resBody, active.resHeaders) : "text";
  const reqSyntax = active ? guessSyntax(active.reqBody, active.reqHeaders) : "text";

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      {/* Top Filter Bar */}
      <div className="flex h-32 shrink-0 items-center gap-6 border-b border-line bg-subtle/25 px-8 text-caption">
        <div className="flex items-center gap-2" role="group" aria-label="Filter traces">
          {(
            [
              { id: "all", label: "All", count: traces.length },
              { id: "failed", label: "Failed", count: counts.failed },
              { id: "slow", label: "Slow", count: counts.slow },
              { id: "ok", label: "OK", count: counts.ok },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={filter === item.id}
              onClick={() => {
                setFilter(item.id);
                setSelectedIdx(0);
              }}
              className={cn(
                "cursor-pointer rounded-control border px-6 py-2 font-mono text-[10px] transition-colors",
                filter === item.id
                  ? item.id === "failed"
                    ? "border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300"
                    : item.id === "slow"
                      ? "border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300"
                      : "border-line bg-canvas text-primary font-semibold"
                  : "border-transparent text-secondary hover:bg-subtle hover:text-primary",
              )}
            >
              {item.label} {item.count}
            </button>
          ))}
        </div>

        <div className="relative ml-auto flex min-w-0 flex-1 max-w-200 items-center">
          <Search className="pointer-events-none absolute left-4 size-11 text-secondary" />
          <input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIdx(0);
            }}
            placeholder="Search…"
            aria-label="Search traces"
            className="h-22 w-full rounded-control border border-line bg-canvas pl-18 pr-18 text-[11px] text-primary placeholder:text-secondary/60 focus:border-line-focus focus:outline-none"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setQuery("")}
              className="absolute right-4 cursor-pointer text-secondary hover:text-primary"
            >
              <X className="size-10" />
            </button>
          )}
        </div>
      </div>

      {/* Split Results List + Inspector */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Iteration List */}
        <ul
          aria-label="Captured HTTP iterations"
          className="w-[38%] min-w-160 max-w-300 shrink-0 divide-y divide-line overflow-y-auto border-r border-line bg-subtle/10"
        >
          {filtered.map((entry, idx) => {
            const selected = active?.seq === entry.seq && active?.at === entry.at;
            return (
              <li key={`${entry.seq}-${entry.at}-${idx}`}>
                <button
                  type="button"
                  onClick={() => setSelectedIdx(idx)}
                  className={cn(
                    "flex w-full cursor-pointer flex-col gap-3 px-8 py-6 text-left transition-colors",
                    selected ? "bg-subtle text-primary" : "hover:bg-subtle/50",
                  )}
                >
                  <div className="flex items-center gap-5">
                    {entry.failed ? (
                      <XCircle className="size-11 shrink-0 text-rose-500" />
                    ) : entry.slow ? (
                      <AlertTriangle className="size-11 shrink-0 text-amber-500" />
                    ) : (
                      <CheckCircle2 className="size-11 shrink-0 text-emerald-500" />
                    )}
                    <span
                      className={cn(
                        "shrink-0 font-mono text-[10px] font-bold",
                        METHOD_COLOR[entry.method] ?? "text-secondary",
                      )}
                    >
                      {entry.method}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-primary">
                      {entry.label}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-6 font-mono text-[10px] tabular-nums text-secondary">
                    <span
                      className={cn(
                        "rounded border px-4 py-0.5 font-semibold leading-none",
                        statusTone(entry.status, entry.failed),
                      )}
                    >
                      {entry.status || "ERR"}
                    </span>
                    <span>
                      VU{entry.vu}·#{entry.iteration}
                    </span>
                    <span className="ml-auto">{Math.round(entry.timings.durationMs)}ms</span>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>

        {/* Right Detail Inspector */}
        {active && (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {/* Summary Line */}
            <div className="flex shrink-0 items-center justify-between gap-8 border-b border-line bg-canvas px-10 py-6">
              <div className="flex min-w-0 items-center gap-6 font-mono text-[11px]">
                <span className={cn("font-bold", METHOD_COLOR[active.method])}>
                  {active.method}
                </span>
                <span className="truncate text-primary" title={active.url}>
                  {active.url}
                </span>
              </div>
              <Button
                variant="outline"
                size="xs"
                className="h-22 shrink-0 border-line"
                onClick={async () => {
                  await navigator.clipboard.writeText(toCurl(active));
                  setCopiedCurl(true);
                  toast.success("Copied cURL (sensitive headers redacted)");
                  window.setTimeout(() => setCopiedCurl(false), 1200);
                }}
              >
                {copiedCurl ? (
                  <Check className="size-11 text-emerald-500" />
                ) : (
                  <Terminal className="size-11" />
                )}
                cURL
              </Button>
            </div>

            {/* Inspector Sub-tabs */}
            <div className="flex h-28 shrink-0 items-center gap-2 border-b border-line bg-subtle/20 px-8">
              {(["response", "request", "timings"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTab(t)}
                  className={cn(
                    "cursor-pointer rounded-control border px-8 py-2 text-[11px] font-medium capitalize transition-colors",
                    tab === t
                      ? "border-line bg-canvas text-primary"
                      : "border-transparent text-secondary hover:text-primary",
                  )}
                >
                  {t}
                  {t === "response" && ` (${formatBytes(active.bytesReceived)})`}
                </button>
              ))}
            </div>

            {tab === "timings" ? (
              <TimingWaterfall timings={active.timings} error={active.error} />
            ) : (
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                <HeadersTable
                  headers={tab === "response" ? active.resHeaders : active.reqHeaders}
                />
                <div className="flex shrink-0 items-center justify-between border-b border-line bg-subtle/20 px-10 py-4 text-[10.5px] text-secondary">
                  <span>Body</span>
                  {(tab === "response" ? active.resBodyTruncated : active.reqBodyTruncated) && (
                    <span className="text-amber-600 dark:text-amber-400">Truncated at 16 KB</span>
                  )}
                </div>
                <div className="relative min-h-0 flex-1 overflow-hidden">
                  <Cm6K6Editor
                    docKey={`trace-${active.seq}-${tab}`}
                    initialValue={prettyBody(
                      tab === "response" ? active.resBody : active.reqBody || "(empty body)",
                      tab === "response" ? resSyntax : reqSyntax,
                    )}
                    path={
                      tab === "response"
                        ? `response.${resSyntax === "text" ? "txt" : resSyntax}`
                        : `request.${reqSyntax === "text" ? "txt" : reqSyntax}`
                    }
                    syntax={tab === "response" ? resSyntax : reqSyntax}
                    isScenario={false}
                    readOnly
                    wordWrap
                    activeEnvironment={null}
                    projectFiles={[]}
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function HeadersTable({ headers }: { headers: Record<string, string> }) {
  const entries = Object.entries(headers);
  const copy = async (val: string) => {
    await navigator.clipboard.writeText(val);
    toast.success("Copied header value");
  };
  return (
    <div className="max-h-140 shrink-0 overflow-y-auto border-b border-line">
      <div className="border-b border-line bg-subtle/20 px-10 py-3 text-[10.5px] font-medium text-secondary">
        Headers ({entries.length})
      </div>
      {entries.length === 0 ? (
        <div className="px-10 py-6 text-[11px] text-secondary/70">No headers recorded</div>
      ) : (
        <table className="w-full border-collapse font-mono text-[11px]">
          <tbody>
            {entries.map(([k, v]) => (
              <tr key={k} className="border-b border-line last:border-b-0">
                <td className="w-[36%] border-r border-line px-10 py-3 font-medium text-secondary">
                  {k}
                </td>
                <td
                  className={cn(
                    "break-all px-10 py-3",
                    v === "[REDACTED]" ? "text-amber-600 dark:text-amber-400" : "text-primary",
                  )}
                >
                  <span className="inline-flex items-center gap-6">
                    <span>{v}</span>
                    {v !== "[REDACTED]" && (
                      <button
                        type="button"
                        aria-label={`Copy ${k}`}
                        onClick={() => void copy(v)}
                        className="cursor-pointer opacity-40 hover:opacity-100"
                      >
                        <Copy className="size-10" />
                      </button>
                    )}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function TimingWaterfall({
  timings,
  error,
}: {
  timings: TraceEntry["timings"];
  error: string | null;
}) {
  const total = Math.max(0.1, timings.durationMs);
  const phases = [
    { label: "Blocked", ms: timings.blockedMs, color: "bg-slate-400" },
    { label: "Connecting", ms: timings.connectingMs, color: "bg-sky-500" },
    { label: "TLS Handshake", ms: timings.tlsMs, color: "bg-violet-500" },
    { label: "Sending", ms: timings.sendingMs, color: "bg-amber-500" },
    { label: "Waiting (TTFB)", ms: timings.waitingMs, color: "bg-emerald-500" },
    { label: "Receiving", ms: timings.receivingMs, color: "bg-orange-500" },
  ];

  return (
    <div className="flex flex-col gap-10 p-12 text-caption">
      {error && (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-10 py-6 font-mono text-[11px] text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}
      <div className="overflow-hidden rounded-md border border-line">
        {phases.map((p) => {
          const pct = Math.min(100, (p.ms / total) * 100);
          return (
            <div
              key={p.label}
              className="grid grid-cols-[120px_1fr_64px] items-center gap-10 border-b border-line px-10 py-6 last:border-b-0"
            >
              <span className="text-[11px] text-secondary">{p.label}</span>
              <div className="h-8 overflow-hidden rounded-full bg-subtle">
                <div
                  className={cn("h-full rounded-full", p.color)}
                  style={{ width: `${Math.max(p.ms > 0 ? 2 : 0, pct)}%` }}
                />
              </div>
              <span className="text-right font-mono text-[11px] tabular-nums text-primary">
                {p.ms.toFixed(1)}ms
              </span>
            </div>
          );
        })}
        <div className="flex items-center justify-between bg-subtle/30 px-10 py-6 font-mono text-[11px] font-semibold text-primary">
          <span>Total Duration</span>
          <span>{timings.durationMs.toFixed(1)}ms</span>
        </div>
      </div>
    </div>
  );
}
