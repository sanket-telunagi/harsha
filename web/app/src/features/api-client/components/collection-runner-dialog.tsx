import {
  CheckCircle2,
  Clock3,
  ListOrdered,
  Loader2,
  Play,
  RotateCcw,
  Square,
  XCircle,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { runScript } from "../../api-studio/scripts/run";
import type { ScriptSequenceValue } from "../../api-studio/scripts/types";
import { sequencesApi } from "../../tables/sequences-api";
import { tablesApi } from "../../tables/tables-api";
import { apiClient, type CollectionDetail, type RequestSummary } from "../api";
import { formatDuration, METHOD_COLORS, statusVariant } from "../model";
import {
  type CollectionRunResult,
  DEFAULT_PARALLEL_CONCURRENCY,
  MAX_PARALLEL_CONCURRENCY,
  runCollection,
  summarizeCollectionResults,
} from "./collection-runner";

export interface CollectionRunnerDialogProps {
  open: boolean;
  collection: CollectionDetail | null;
  activeEnvironmentId: string | null;
  variables: Record<string, string>;
  environmentVariables: Record<string, string>;
  onClose: () => void;
}

export function CollectionRunnerDialog({
  open,
  collection,
  activeEnvironmentId,
  variables,
  environmentVariables,
  onClose,
}: CollectionRunnerDialogProps) {
  const requests = useMemo(() => collection?.requests ?? [], [collection]);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [iterations, setIterations] = useState(1);
  const [parallel, setParallel] = useState(true);
  const [parallelConcurrency, setParallelConcurrency] = useState(DEFAULT_PARALLEL_CONCURRENCY);
  const [delayMs, setDelayMs] = useState(0);
  const [stopOnError, setStopOnError] = useState(false);

  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [results, setResults] = useState<CollectionRunResult[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [totalScheduled, setTotalScheduled] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (open && collection) {
      abortRef.current?.abort();
      abortRef.current = null;
      setSelectedIds(new Set(collection.requests.map((r) => r.id)));
      setResults([]);
      setRunError(null);
      setTotalScheduled(0);
      setRunning(false);
    }
  }, [open, collection]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );

  const selectedRequests = useMemo(
    () => requests.filter((r) => selectedIds.has(r.id)),
    [requests, selectedIds],
  );

  const toggleSelectAll = () => {
    if (selectedIds.size === requests.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(requests.map((r) => r.id)));
    }
  };

  const toggleRequest = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const preallocateSequences = async (
    code: string,
  ): Promise<Record<string, ScriptSequenceValue[]>> => {
    const counts = new Map<string, number>();
    for (const match of code.matchAll(/\.seq\.next\(\s*['"]([A-Za-z_][A-Za-z0-9_.-]*)['"]\s*\)/g)) {
      const name = match[1]!;
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    const sequences: Record<string, ScriptSequenceValue[]> = {};
    await Promise.all(
      [...counts].map(async ([name, count]) => {
        sequences[name] = (await sequencesApi.nextBatch(name, count)).items;
      }),
    );
    return sequences;
  };

  const handleRun = async () => {
    if (selectedRequests.length === 0 || !collection || abortRef.current) return;
    const safeIterations = Math.max(1, Math.min(100, Math.floor(iterations) || 1));
    const total = safeIterations * selectedRequests.length;

    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setResults([]);
    setRunError(null);
    setTotalScheduled(total);

    try {
      await runCollection({
        collection,
        requests: selectedRequests,
        iterations: safeIterations,
        parallel,
        parallelConcurrency,
        stopOnError,
        delayMs,
        activeEnvironmentId,
        sessionVariables: variables,
        environmentVariables,
        signal: controller.signal,
        loadRequest: apiClient.getRequest,
        send: apiClient.send,
        runScript: (input, timeoutMs) => runScript(input, timeoutMs),
        sequences: preallocateSequences,
        capture: async (op, source) => {
          await tablesApi.capture({
            table: op.table,
            records: [op.record],
            upsert_by: op.upsertBy ?? null,
            create_if_missing: op.createIfMissing ?? true,
            auto_add_columns: true,
            notes: op.notes ?? "",
            source: {
              source: "script",
              request_name: source.requestName,
              method: source.method,
              url: source.url,
              status: source.status,
              duration_ms: source.durationMs,
            },
          });
        },
        onResult: (item) => {
          if (abortRef.current === controller) {
            setResults((previous) => [...previous, item]);
          }
        },
      });
    } catch (error) {
      if (abortRef.current === controller) {
        setRunError(error instanceof Error ? error.message : String(error));
      }
    } finally {
      if (abortRef.current === controller) {
        setRunning(false);
        abortRef.current = null;
      }
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const summary = useMemo(() => summarizeCollectionResults(results), [results]);
  const passedCount = summary.passed;
  const failedCount = summary.failed;
  const avgDuration = summary.averageDurationMs;
  const progressPct = totalScheduled > 0 ? Math.round((results.length / totalScheduled) * 100) : 0;

  return (
    <Dialog open={open} onOpenChange={(v) => !v && !running && onClose()}>
      <DialogContent
        widthClass="max-w-[960px] w-[92vw]"
        className="max-h-[86vh] flex flex-col gap-0 p-0 overflow-hidden"
      >
        <DialogHeader className="border-b border-line px-18 py-14">
          <div className="flex items-center justify-between pr-20">
            <div>
              <DialogTitle className="text-heading font-semibold">
                Run · {collection?.summary.name ?? ""}
              </DialogTitle>
              <DialogDescription className="text-caption text-secondary mt-2">
                Requests run in order. Parallel iterations keep separate variable state and run with
                bounded concurrency.
              </DialogDescription>
            </div>
            <Badge variant="secondary" className="font-mono text-[11px]">
              {selectedRequests.length} / {requests.length} selected
            </Badge>
          </div>
        </DialogHeader>

        <div className="flex flex-1 min-h-0 flex-col md:flex-row divide-y md:divide-y-0 md:divide-x divide-line overflow-hidden">
          {/* Left: Run Configuration & Request Order */}
          <div className="flex w-full md:w-320 shrink-0 flex-col bg-subtle/20 min-h-0">
            <div className="flex flex-col gap-12 border-b border-line p-14">
              <div className="flex items-center justify-between">
                <span className="text-label font-medium text-primary">Execution Mode</span>
                <div className="flex items-center gap-8">
                  <span
                    className={cn(
                      "flex items-center gap-4 text-caption",
                      !parallel ? "font-semibold text-primary" : "text-secondary",
                    )}
                  >
                    <ListOrdered className="size-12" />
                    Sequential
                  </span>
                  <Switch
                    checked={parallel}
                    onCheckedChange={setParallel}
                    disabled={running}
                    aria-label="Toggle parallel or sequential execution"
                  />
                  <span
                    className={cn(
                      "flex items-center gap-4 text-caption",
                      parallel ? "font-semibold text-action" : "text-secondary",
                    )}
                  >
                    <Zap className="size-12" />
                    Parallel
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-10">
                <label className="flex flex-col gap-4">
                  <span className="text-caption text-secondary">Iterations</span>
                  <Input
                    type="number"
                    min={1}
                    max={100}
                    value={iterations}
                    disabled={running}
                    onChange={(e) =>
                      setIterations(
                        Math.min(100, Math.max(1, Math.floor(Number(e.target.value) || 1))),
                      )
                    }
                    className="h-28 font-mono text-caption"
                  />
                </label>
                <label className="flex flex-col gap-4">
                  <span className="text-caption text-secondary">Concurrency</span>
                  <Input
                    type="number"
                    min={1}
                    max={MAX_PARALLEL_CONCURRENCY}
                    value={parallelConcurrency}
                    disabled={running || !parallel}
                    onChange={(e) =>
                      setParallelConcurrency(
                        Math.min(
                          MAX_PARALLEL_CONCURRENCY,
                          Math.max(1, Math.floor(Number(e.target.value) || 1)),
                        ),
                      )
                    }
                    className="h-28 font-mono text-caption"
                    aria-label="Parallel iteration concurrency"
                  />
                </label>
                <label className="flex flex-col gap-4">
                  <span className="text-caption text-secondary">Delay (ms)</span>
                  <Input
                    type="number"
                    min={0}
                    max={60000}
                    value={delayMs}
                    disabled={running || parallel}
                    onChange={(e) => setDelayMs(Math.max(0, Number(e.target.value) || 0))}
                    className="h-28 font-mono text-caption"
                  />
                </label>
              </div>

              {!parallel && (
                <label className="flex items-center gap-8 text-caption text-primary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={stopOnError}
                    disabled={running}
                    onChange={(e) => setStopOnError(e.target.checked)}
                    className="rounded border-line"
                  />
                  <span>Stop run on first error or 4xx/5xx status</span>
                </label>
              )}
            </div>

            <div className="flex items-center justify-between border-b border-line px-14 py-8 bg-canvas/60">
              <button
                type="button"
                onClick={toggleSelectAll}
                disabled={running}
                className="text-caption font-medium text-action hover:underline disabled:opacity-50"
              >
                {selectedIds.size === requests.length ? "Deselect all" : "Select all"}
              </button>
              <span className="text-caption text-secondary font-mono">
                Total runs: {Math.max(1, iterations) * selectedRequests.length}
              </span>
            </div>

            <div className="flex-1 overflow-y-auto p-8 space-y-2">
              {requests.map((req) => {
                const checked = selectedIds.has(req.id);
                return (
                  <label
                    key={req.id}
                    className={cn(
                      "flex items-center gap-8 rounded-control px-8 py-6 text-caption cursor-pointer transition-colors",
                      checked ? "bg-canvas hover:bg-subtle/60" : "opacity-60 hover:bg-subtle/40",
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={running}
                      onChange={() => toggleRequest(req.id)}
                      className="rounded border-line"
                    />
                    <span
                      className={cn(
                        "w-40 shrink-0 font-mono text-[11px] font-semibold",
                        METHOD_COLORS[req.method],
                      )}
                    >
                      {req.method === "DELETE" ? "DEL" : req.method}
                    </span>
                    <span className="truncate text-primary">{req.name}</span>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Right: Live Results */}
          <div className="flex flex-1 flex-col min-h-0 bg-canvas">
            <div className="flex flex-wrap items-center justify-between gap-8 border-b border-line px-16 py-10 bg-subtle/10">
              <div className="flex items-center gap-12 text-caption">
                <span className="font-medium text-primary">
                  Progress:{" "}
                  <span className="font-mono">
                    {results.length}/{totalScheduled}
                  </span>
                </span>
                <span className="text-emerald-600 dark:text-emerald-400 font-mono">
                  Passed: {passedCount}
                </span>
                <span className="text-rose-600 dark:text-rose-400 font-mono">
                  Failed: {failedCount}
                </span>
                <span className="text-secondary font-mono">Avg: {formatDuration(avgDuration)}</span>
              </div>
              {results.length > 0 && !running && (
                <button
                  type="button"
                  onClick={() => {
                    setResults([]);
                    setTotalScheduled(0);
                  }}
                  className="flex items-center gap-4 text-caption text-secondary hover:text-primary"
                >
                  <RotateCcw className="size-11" />
                  Clear
                </button>
              )}
            </div>

            {totalScheduled > 0 && (
              <div className="h-3 w-full bg-subtle overflow-hidden">
                <div
                  className="h-full bg-action transition-all duration-200"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            )}

            <section
              aria-labelledby="collection-run-summary"
              className="border-b border-line px-12 py-10"
            >
              <h3
                id="collection-run-summary"
                className="mb-8 text-caption font-semibold text-primary"
              >
                Run summary
              </h3>
              <div className="grid grid-cols-2 gap-6 sm:grid-cols-4">
                {[
                  {
                    label: "Completed",
                    value: `${summary.total}/${totalScheduled}`,
                    tone: "text-primary",
                  },
                  {
                    label: "Passed",
                    value: String(summary.passed),
                    tone: "text-emerald-600 dark:text-emerald-400",
                  },
                  {
                    label: "Failed",
                    value: String(summary.failed),
                    tone: "text-rose-600 dark:text-rose-400",
                  },
                  {
                    label: "Average",
                    value: formatDuration(summary.averageDurationMs),
                    tone: "text-primary",
                  },
                ].map((metric) => (
                  <div
                    key={metric.label}
                    className="min-w-0 border-l border-line pl-8 first:border-0 first:pl-0"
                  >
                    <div className="text-[10px] text-secondary">{metric.label}</div>
                    <div className={cn("font-mono text-label-strong tabular-nums", metric.tone)}>
                      {metric.value}
                    </div>
                  </div>
                ))}
              </div>
              {summary.requests.length > 0 && (
                <div className="mt-10 border-t border-line/70">
                  <div className="hidden grid-cols-[minmax(0,1fr)_70px_90px_90px_90px] gap-8 py-5 text-[10px] font-medium uppercase tracking-wide text-secondary sm:grid">
                    <span>Request</span>
                    <span className="text-right">Runs</span>
                    <span className="text-right">Passed</span>
                    <span className="text-right">Failed</span>
                    <span className="text-right">Avg / latest</span>
                  </div>
                  <div className="max-h-220 overflow-y-auto">
                    {summary.requests.map((item) => (
                      <div
                        key={item.requestId}
                        className="grid grid-cols-2 gap-x-8 gap-y-2 border-t border-line/50 py-6 first:border-0 sm:grid-cols-[minmax(0,1fr)_70px_90px_90px_90px]"
                      >
                        <span className="flex min-w-0 items-center gap-6">
                          <span
                            className={cn(
                              "font-mono text-[10px] font-semibold",
                              METHOD_COLORS[item.method],
                            )}
                          >
                            {item.method}
                          </span>
                          <span className="truncate text-caption text-primary">{item.name}</span>
                        </span>
                        <span className="flex justify-between font-mono text-[11px] tabular-nums sm:justify-end">
                          <span className="text-secondary sm:hidden">Runs</span>
                          {item.total}
                        </span>
                        <span className="flex justify-between font-mono text-[11px] tabular-nums text-emerald-600 dark:text-emerald-400 sm:justify-end">
                          <span className="text-secondary sm:hidden">Passed</span>
                          {item.passed}
                        </span>
                        <span className="flex justify-between font-mono text-[11px] tabular-nums text-rose-600 dark:text-rose-400 sm:justify-end">
                          <span className="text-secondary sm:hidden">Failed</span>
                          {item.failed}
                        </span>
                        <span className="col-span-2 flex items-center justify-between gap-6 text-right font-mono text-[10px] tabular-nums text-secondary sm:col-span-1 sm:justify-end">
                          <span className="sm:hidden">Avg / latest</span>
                          <span className="flex items-center gap-6">
                            <Clock3 aria-hidden="true" className="size-10" />
                            {formatDuration(item.averageDurationMs)}
                            {item.latestStatus !== null && ` · ${item.latestStatus}`}
                          </span>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>

            <div className="flex-1 overflow-y-auto p-12 space-y-6">
              {runError && (
                <div
                  role="alert"
                  className="rounded border border-rose-500/30 bg-rose-500/10 px-10 py-8 text-caption text-rose-600 dark:text-rose-400"
                >
                  Collection run failed: {runError}
                </div>
              )}
              {results.length === 0 ? (
                <div className="flex h-full min-h-220 flex-col items-center justify-center text-center text-secondary">
                  {running ? (
                    <>
                      <Loader2 className="size-24 animate-spin text-action mb-8" />
                      <p className="text-body font-medium text-primary">
                        Running {totalScheduled} request(s) in {parallel ? "parallel" : "sequence"}
                        ...
                      </p>
                    </>
                  ) : (
                    <>
                      <Play className="size-24 text-secondary/40 mb-8" />
                      <p className="text-body font-medium text-primary">Ready to run</p>
                      <p className="text-caption text-secondary mt-2 max-w-280">
                        Click <strong>Run Collection</strong> below to execute{" "}
                        {selectedRequests.length} selected request(s) across {iterations}{" "}
                        iteration(s).
                      </p>
                    </>
                  )}
                </div>
              ) : (
                results.map((item) => {
                  const ok =
                    !item.error &&
                    item.status !== null &&
                    item.status < 400 &&
                    item.passedTests === item.totalTests;
                  const isExpanded = expandedId === item.id;
                  return (
                    <div
                      key={item.id}
                      className="rounded-md border border-line bg-canvas text-caption overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : item.id)}
                        className="flex w-full items-center justify-between gap-10 px-10 py-8 text-left hover:bg-subtle/40 transition-colors"
                      >
                        <div className="flex min-w-0 items-center gap-8">
                          {ok ? (
                            <CheckCircle2 className="size-14 shrink-0 text-emerald-500" />
                          ) : (
                            <XCircle className="size-14 shrink-0 text-rose-500" />
                          )}
                          <span className="font-mono text-[10px] text-secondary shrink-0">
                            #{item.iteration}
                          </span>
                          <span
                            className={cn(
                              "w-38 shrink-0 font-mono text-[11px] font-semibold",
                              METHOD_COLORS[item.request.method],
                            )}
                          >
                            {item.request.method === "DELETE" ? "DEL" : item.request.method}
                          </span>
                          <div className="min-w-0">
                            <div className="truncate font-medium text-primary">
                              {item.request.name}
                            </div>
                            {item.error && (
                              <div className="truncate text-[11px] text-rose-500">{item.error}</div>
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-8">
                          {item.totalTests > 0 && (
                            <span className="font-mono text-[11px] text-secondary">
                              Tests {item.passedTests}/{item.totalTests}
                            </span>
                          )}
                          {item.status !== null && item.status > 0 ? (
                            <Badge
                              variant={statusVariant(item.status)}
                              className="font-mono text-[11px]"
                            >
                              {item.status}
                            </Badge>
                          ) : (
                            <Badge variant="bad" className="font-mono text-[11px]">
                              ERR
                            </Badge>
                          )}
                          <span className="w-52 text-right font-mono text-[11px] text-secondary tabular-nums">
                            {formatDuration(item.durationMs)}
                          </span>
                        </div>
                      </button>

                      {isExpanded && (
                        <div className="border-t border-line bg-subtle/20 px-12 py-10 space-y-8 text-[11px]">
                          <div className="flex items-center gap-6">
                            <span className="text-secondary font-medium shrink-0">URL:</span>
                            <code className="font-mono text-primary break-all">{item.url}</code>
                          </div>
                          {item.tests.length > 0 && (
                            <div className="space-y-2">
                              <div className="text-secondary font-medium">Assertions:</div>
                              {item.tests.map((t, idx) => (
                                <div key={idx} className="flex items-center gap-6 font-mono">
                                  <span className={t.passed ? "text-emerald-500" : "text-rose-500"}>
                                    {t.passed ? "✓" : "✗"}
                                  </span>
                                  <span className="text-primary">{t.name}</span>
                                  {t.error && <span className="text-rose-500">({t.error})</span>}
                                </div>
                              ))}
                            </div>
                          )}
                          {item.responseBody && (
                            <div className="space-y-2">
                              <div className="text-secondary font-medium">Response Preview:</div>
                              <pre className="max-h-140 overflow-auto rounded border border-line bg-canvas p-8 font-mono text-[11px] text-primary whitespace-pre-wrap break-all">
                                {item.responseBody.slice(0, 2000)}
                                {item.responseBody.length > 2000 ? "\n… (truncated)" : ""}
                              </pre>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-8 border-t border-line bg-canvas px-18 py-12">
          <Button variant="outline" size="sm" onClick={onClose} disabled={running}>
            Close
          </Button>
          {running ? (
            <Button variant="destructive" size="sm" onClick={handleStop} className="gap-6">
              <Square className="size-12" />
              Stop Run
            </Button>
          ) : (
            <Button
              size="sm"
              onClick={() => void handleRun()}
              disabled={selectedRequests.length === 0}
              className="gap-6"
            >
              <Play className="size-12" />
              Run Collection ({Math.max(1, iterations) * selectedRequests.length})
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
