import {
  ChevronDown,
  ChevronRight,
  Clock3,
  Download,
  FileSpreadsheet,
  ListOrdered,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Upload,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import {
  UiSdkTabs,
  UiSdkTabsIndicator,
  UiSdkTabsList,
  UiSdkTabsPanel,
  UiSdkTabsTab,
} from "@/components/ui-sdk/tabs";
import {
  UiSdkTooltip,
  UiSdkTooltipContent,
  UiSdkTooltipTrigger,
} from "@/components/ui-sdk/tooltip";
import { cn } from "@/lib/utils";
import type { CollectionDetail } from "../api";
import { formatDuration, METHOD_COLORS } from "../model";
import {
  type CollectionExecutionMode,
  type CollectionRunResult,
  MAX_PARALLEL_CONCURRENCY,
  MAX_REQUEST_RETRIES,
  MAX_RUN_ITERATIONS,
} from "./collection-runner";
import { RequestOverridePopover, RunnerNumberInput } from "./request-override-popover";
import {
  type ResultFilter,
  RunnerConsoleFeed,
  RunnerResultInspector,
  RunnerResultsFeed,
  RunnerVariablesSummary,
} from "./runner-results";
import { formatBytes } from "./runner-storage";
import { useCollectionRunner } from "./use-collection-runner";

export interface CollectionRunnerDialogProps {
  open: boolean;
  collection: CollectionDetail | null;
  activeEnvironmentId: string | null;
  variables: Record<string, string>;
  environmentVariables: Record<string, string>;
  onCommitVariables?: (variables: Record<string, string>) => void;
  onClose: () => void;
}

const DIALOG_MODES: {
  id: CollectionExecutionMode;
  label: string;
  description: string;
  icon: typeof Zap;
}[] = [
  {
    id: "parallel-iterations",
    label: "Runs //",
    description:
      "Requests run sequentially per iteration with isolated variables; iterations run concurrently.",
    icon: Zap,
  },
  {
    id: "parallel-requests",
    label: "Parallel",
    description: "Run all requests & scripts concurrently up to worker limit.",
    icon: Zap,
  },
  {
    id: "sequential",
    label: "Serial",
    description: "Strict 1-by-1 execution sharing live script state.",
    icon: ListOrdered,
  },
];

export function CollectionRunnerDialog({
  open,
  collection,
  activeEnvironmentId,
  variables,
  environmentVariables,
  onCommitVariables,
  onClose,
}: CollectionRunnerDialogProps) {
  const [resultFilter, setResultFilter] = useState<ResultFilter>("all");
  const [centerTab, setCenterTab] = useState<"runs" | "console" | "variables">("runs");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [selectedResult, setSelectedResult] = useState<CollectionRunResult | null>(null);
  const [dialogContainer, setDialogContainer] = useState<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const runner = useCollectionRunner({
    collection,
    activeEnvironmentId,
    sessionVariables: variables,
    environmentVariables,
    onCommitVariables,
    resetOnCollectionChange: false,
  });

  const { resetSelectionForCollection } = runner;

  useEffect(() => {
    if (!open || !collection) return;
    resetSelectionForCollection(collection);
    setResultFilter("all");
    setCenterTab("runs");
    setSelectedResult(null);
  }, [open, collection, resetSelectionForCollection]);

  const consoleCount = useMemo(
    () => runner.results.reduce((sum, r) => sum + (r.consoleLogs?.length ?? r.logs.length), 0),
    [runner.results],
  );
  const varChangesCount = useMemo(
    () => runner.results.reduce((sum, r) => sum + (r.variables?.changes.length ?? 0), 0),
    [runner.results],
  );

  const handleClose = () => {
    onClose();
  };

  const handleDataFile = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    runner.loadDataText(text, file.name);
  };

  const handleStart = () => {
    setSelectedResult(null);
    void runner.start();
  };

  const exportReport = () => {
    if (!collection || runner.results.length === 0) return;
    const payload = {
      collection: collection.summary.name,
      executedAt: new Date().toISOString(),
      mode: runner.mode,
      iterations: runner.iterations,
      concurrency: runner.parallelConcurrency,
      elapsedMs: runner.elapsedMs,
      requestsPerSec: runner.requestsPerSec,
      summary: runner.summary,
      results: runner.results,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${collection.summary.name.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "collection"}-run.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const isParallel = runner.mode !== "sequential";
  const overrideCount = Object.keys(runner.requestOverrides).length;

  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? handleClose() : undefined)}>
      <DialogContent
        widthClass={selectedResult ? "max-w-[1280px]" : "max-w-[1080px]"}
        className="flex h-[min(88vh,820px)] max-h-[90vh] flex-col gap-0 overflow-hidden p-0"
      >
        <DialogHeader className="shrink-0 border-b border-line bg-canvas px-16 py-12">
          <div className="flex items-center justify-between gap-12 pr-28">
            <div className="min-w-0">
              <DialogTitle className="flex items-center gap-8 text-[14px] font-semibold">
                <Zap className="size-14 shrink-0 text-action" />
                <span className="truncate">
                  {collection ? collection.summary.name : "Collection Runner"}
                </span>
                <span className="shrink-0 font-normal text-secondary">· Runner</span>
              </DialogTitle>
              <DialogDescription className="sr-only">
                Execute collection requests in parallel with retries, delays, and inspection.
              </DialogDescription>
            </div>
            <div className="flex shrink-0 items-center gap-8">
              {runner.activeRunsCount > 1 && (
                <div className="rounded-full border border-action/30 bg-action/10 px-10 py-3 font-mono text-[11px] font-medium text-action tabular-nums">
                  {runner.activeRunsCount} active
                </div>
              )}
              {runner.running && (
                <div className="flex items-center gap-6 rounded-full border border-line bg-subtle/40 px-10 py-3 font-mono text-[11px] text-secondary tabular-nums">
                  <span className="size-6 rounded-full bg-emerald-500 animate-pulse" />
                  {runner.paused ? "Paused" : `${runner.requestsPerSec} req/s`} · {runner.progressPct}
                  %
                </div>
              )}
            </div>
          </div>
        </DialogHeader>

        <div
          ref={setDialogContainer}
          className={cn(
            "grid min-h-0 min-w-0 flex-1 grid-cols-1 divide-y divide-line overflow-hidden md:divide-x md:divide-y-0",
            selectedResult
              ? "md:grid-cols-[280px_minmax(0,1fr)_380px]"
              : "md:grid-cols-[310px_minmax(0,1fr)]",
          )}
        >
          {/* Left Configuration Rail */}
          <div className="flex min-h-0 min-w-0 flex-col gap-10 overflow-y-auto overflow-x-hidden bg-canvas/50 p-12 [scrollbar-width:thin]">
            {/* Execution Mode */}
            <div className="grid grid-cols-3 gap-3 rounded-control border border-line/70 bg-subtle/30 p-2">
              {DIALOG_MODES.map((m) => {
                const Icon = m.icon;
                const active = runner.mode === m.id;
                return (
                  <UiSdkTooltip key={m.id}>
                    <UiSdkTooltipTrigger
                      render={
                        <button
                          type="button"
                          disabled={runner.running}
                          onClick={() => runner.setMode(m.id)}
                          className={cn(
                            "flex cursor-pointer items-center justify-center gap-5 rounded-control px-6 py-5 text-[11px] font-medium transition-[color,background-color,border-color,opacity,transform] disabled:opacity-50",
                            active
                              ? "bg-canvas text-primary ring-1 ring-line/70"
                              : "text-secondary hover:text-primary",
                          )}
                        >
                          <Icon className={cn("size-11 shrink-0", active && "text-action")} />
                          <span>{m.label}</span>
                        </button>
                      }
                    />
                    <UiSdkTooltipContent side="bottom">{m.description}</UiSdkTooltipContent>
                  </UiSdkTooltip>
                );
              })}
            </div>

            {/* Clean Global Parameters */}
            <div className="space-y-8 rounded-control border border-line/80 bg-canvas p-10">
              <div className="grid grid-cols-2 gap-8">
                <label className="space-y-3">
                  <span className="text-[11px] text-secondary">Iterations</span>
                  <RunnerNumberInput
                    min={1}
                    max={runner.maxIterations}
                    value={runner.iterations}
                    fallbackValue={1}
                    disabled={runner.running}
                    onValueChange={(v) => runner.setIterations(v ?? 1)}
                    className="h-26 font-mono text-caption tabular-nums"
                  />
                </label>

                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-[11px] text-secondary">Concurrency</span>
                    <button
                      type="button"
                      disabled={!isParallel || runner.running}
                      onClick={() => runner.setAdaptiveConcurrency(!runner.adaptiveConcurrency)}
                      title="Automatically tune concurrency in real time based on server latency and errors for fastest clean completion"
                      className={cn(
                        "cursor-pointer rounded px-4 font-mono text-[11px] transition-colors disabled:opacity-40",
                        runner.adaptiveConcurrency && isParallel
                          ? "bg-action/12 font-semibold text-action"
                          : "text-secondary hover:text-primary",
                      )}
                    >
                      {runner.adaptiveConcurrency && isParallel
                        ? runner.running
                          ? `Auto · ${runner.liveConcurrency}`
                          : "Auto"
                        : "Manual"}
                    </button>
                  </div>
                  <RunnerNumberInput
                    min={1}
                    max={runner.maxConcurrency}
                    value={
                      runner.adaptiveConcurrency
                        ? runner.running
                          ? runner.liveConcurrency
                          : runner.maxConcurrency
                        : runner.parallelConcurrency
                    }
                    fallbackValue={1}
                    disabled={!isParallel}
                    onValueChange={(v) => runner.setParallelConcurrency(v ?? 1)}
                    className="h-26 font-mono text-caption tabular-nums"
                  />
                </div>
              </div>

              <div className="flex items-center gap-3">
                {[1, 5, 10, 25, 50].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    disabled={runner.running}
                    onClick={() => runner.setIterations(preset)}
                    className={cn(
                      "flex-1 cursor-pointer rounded-control border py-2 font-mono text-[11px] transition-colors disabled:opacity-50",
                      runner.iterations === preset
                        ? "border-action/50 bg-action/10 font-semibold text-action"
                        : "border-line/80 bg-canvas text-secondary hover:text-primary",
                    )}
                  >
                    {preset}×
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-8">
                <label className="space-y-3">
                  <span className="text-[11px] text-secondary">All delay (ms)</span>
                  <RunnerNumberInput
                    min={0}
                    max={120000}
                    step={50}
                    value={runner.delayMs}
                    fallbackValue={0}
                    disabled={runner.running}
                    onValueChange={(v) => runner.setDelayMs(v ?? 0)}
                    className="h-26 font-mono text-caption tabular-nums"
                  />
                </label>

                <label className="space-y-3">
                  <span className="text-[11px] text-secondary">All retries</span>
                  <RunnerNumberInput
                    min={0}
                    max={MAX_REQUEST_RETRIES}
                    value={runner.retries}
                    fallbackValue={0}
                    disabled={runner.running}
                    onValueChange={(v) => runner.setRetries(v ?? 0)}
                    className="h-26 font-mono text-caption tabular-nums"
                  />
                </label>
              </div>

              {/* Compact Collapsible Advanced Options */}
              <div className="border-t border-line/60 pt-6">
                <button
                  type="button"
                  onClick={() => setAdvancedOpen((v) => !v)}
                  className="flex w-full cursor-pointer items-center justify-between text-[11px] font-medium text-secondary hover:text-primary"
                >
                  <span className="flex items-center gap-5">
                    <SlidersHorizontal className="size-11" />
                    <span>Timing, data & script options</span>
                  </span>
                  {advancedOpen ? (
                    <ChevronDown className="size-12" />
                  ) : (
                    <ChevronRight className="size-12" />
                  )}
                </button>

                {advancedOpen && (
                  <div className="mt-8 space-y-8 text-[11px]">
                    <div className="grid grid-cols-2 gap-6">
                      <label className="space-y-3">
                        <span className="text-[11px] text-secondary">Retry wait (ms)</span>
                        <RunnerNumberInput
                          min={0}
                          max={60000}
                          step={50}
                          value={runner.retryDelayMs}
                          fallbackValue={0}
                          disabled={runner.running}
                          onValueChange={(v) => runner.setRetryDelayMs(v ?? 0)}
                          className="h-24 font-mono text-[11px]"
                        />
                      </label>
                      <label className="space-y-3">
                        <span className="text-[11px] text-secondary">Rate limit (req/s)</span>
                        <RunnerNumberInput
                          min={0}
                          max={100000}
                          value={runner.rateLimitPerSec}
                          fallbackValue={0}
                          disabled={runner.running}
                          onValueChange={(v) => runner.setRateLimitPerSec(v ?? 0)}
                          className="h-24 font-mono text-[11px]"
                        />
                      </label>
                      <label className="space-y-3">
                        <span className="text-[11px] text-secondary">Run delay (ms)</span>
                        <RunnerNumberInput
                          min={0}
                          max={60000}
                          step={50}
                          value={runner.iterationDelayMs}
                          fallbackValue={0}
                          disabled={runner.running || isParallel}
                          onValueChange={(v) => runner.setIterationDelayMs(v ?? 0)}
                          className="h-24 font-mono text-[11px]"
                        />
                      </label>
                      <label className="space-y-3">
                        <span className="text-[11px] text-secondary">Script timeout (ms)</span>
                        <RunnerNumberInput
                          min={500}
                          max={120000}
                          step={500}
                          value={runner.scriptTimeoutMs}
                          fallbackValue={30000}
                          disabled={runner.running}
                          onValueChange={(v) => runner.setScriptTimeoutMs(v ?? 30000)}
                          className="h-24 font-mono text-[11px]"
                        />
                      </label>
                      <label className="space-y-3">
                        <span className="text-[11px] text-secondary">Max iterations</span>
                        <RunnerNumberInput
                          min={1}
                          max={10_000_000}
                          step={1000}
                          value={runner.maxIterations}
                          fallbackValue={MAX_RUN_ITERATIONS}
                          disabled={runner.running}
                          onValueChange={(v) => runner.setMaxIterations(v ?? MAX_RUN_ITERATIONS)}
                          className="h-24 font-mono text-[11px]"
                        />
                      </label>
                      <label className="space-y-3">
                        <span className="text-[11px] text-secondary">Max concurrency</span>
                        <RunnerNumberInput
                          min={1}
                          max={5000}
                          step={50}
                          value={runner.maxConcurrency}
                          fallbackValue={MAX_PARALLEL_CONCURRENCY}
                          disabled={runner.running}
                          onValueChange={(v) => runner.setMaxConcurrency(v ?? MAX_PARALLEL_CONCURRENCY)}
                          className="h-24 font-mono text-[11px]"
                        />
                      </label>
                    </div>

                    <div className="space-y-6 border-t border-line/60 pt-6">
                      <div className="flex items-center justify-between gap-8">
                        <div>
                          <div className="text-primary">Stop iteration on failure</div>
                          <div className="text-[11px] text-secondary">
                            Skip remaining steps in the failing iteration only
                          </div>
                        </div>
                        <Switch
                          checked={runner.stopIterationOnError}
                          disabled={runner.running || runner.mode === "parallel-requests"}
                          onCheckedChange={runner.setStopIterationOnError}
                        />
                      </div>
                      <div className="flex items-center justify-between gap-8">
                        <div>
                          <div className="text-primary">Stop all runs on failure</div>
                          <div className="text-[11px] text-secondary">
                            Global: abort entire runner across all iterations
                          </div>
                        </div>
                        <Switch
                          checked={runner.stopOnError}
                          disabled={runner.running}
                          onCheckedChange={runner.setStopOnError}
                        />
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-primary">Capture response bodies</span>
                        <Switch
                          checked={runner.persistResponses}
                          disabled={runner.running}
                          onCheckedChange={runner.setPersistResponses}
                        />
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-primary">Keep variable edits</span>
                        <Switch
                          checked={runner.keepVariableValues}
                          disabled={runner.running}
                          onCheckedChange={runner.setKeepVariableValues}
                        />
                      </div>
                    </div>

                    <div className="border-t border-line/60 pt-6">
                      <div className="flex items-center justify-between gap-6">
                        <span className="flex items-center gap-5 text-secondary">
                          <FileSpreadsheet className="size-12" />
                          Iteration Data (CSV / JSON)
                        </span>
                        {runner.dataFileName ? (
                          <button
                            type="button"
                            disabled={runner.running}
                            onClick={runner.clearData}
                            className="inline-flex cursor-pointer items-center gap-3 text-secondary hover:text-primary"
                          >
                            <X className="size-11" /> Clear
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={runner.running}
                            onClick={() => fileInputRef.current?.click()}
                            className="inline-flex cursor-pointer items-center gap-4 text-action hover:underline"
                          >
                            <Upload className="size-11" /> Upload
                          </button>
                        )}
                      </div>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".csv,.json,application/json,text/csv"
                        className="hidden"
                        onChange={(e) => {
                          void handleDataFile(e.target.files?.[0]);
                          e.target.value = "";
                        }}
                      />
                      {runner.dataFileName && (
                        <div className="mt-4 truncate font-mono text-[11px] text-primary">
                          {runner.dataFileName} ({runner.iterationData.length} rows)
                        </div>
                      )}
                      {runner.dataError && (
                        <div className="mt-4 text-rose-500">{runner.dataError}</div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Minimal Request Checklist + Per-API Retries & Delay Popover */}
            <div className="flex min-h-0 flex-1 flex-col rounded-control border border-line/80 bg-canvas">
              <div className="flex items-center justify-between border-b border-line/70 px-10 py-6 text-[11px]">
                <div className="flex items-center gap-6">
                  <span className="font-medium text-primary">
                    Requests ({runner.selectedIds.size}/{runner.requests.length})
                  </span>
                  {overrideCount > 0 && !runner.running && (
                    <button
                      type="button"
                      onClick={runner.clearRequestOverrides}
                      className="cursor-pointer font-mono text-[11px] text-action hover:underline"
                    >
                      {overrideCount} custom
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  disabled={runner.running || runner.requests.length === 0}
                  onClick={runner.toggleSelectAll}
                  className="cursor-pointer font-medium text-action hover:underline disabled:opacity-40"
                >
                  {runner.selectedIds.size === runner.requests.length ? "None" : "All"}
                </button>
              </div>

              <div className="min-h-80 flex-1 space-y-1 overflow-y-auto p-4 [scrollbar-width:thin]">
                {runner.requests.map((req) => {
                  const checked = runner.selectedIds.has(req.id);
                  return (
                    <div
                      key={req.id}
                      className={cn(
                        "group/row flex items-center justify-between gap-6 rounded-control px-6 py-4 text-caption transition-colors",
                        checked ? "hover:bg-subtle/50" : "opacity-55 hover:bg-subtle/30",
                      )}
                    >
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-6">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={runner.running}
                          onChange={() => runner.toggleRequest(req.id)}
                          className="size-13 accent-action"
                        />
                        <span
                          className={cn(
                            "w-32 shrink-0 font-mono text-[11px] font-semibold",
                            METHOD_COLORS[req.method],
                          )}
                        >
                          {req.method === "DELETE"
                            ? "DEL"
                            : req.method === "OPTIONS"
                              ? "OPT"
                              : req.method}
                        </span>
                        <span className="truncate text-primary">{req.name}</span>
                      </label>

                      <button
                        type="button"
                        onClick={() => void runner.startRequestRun(req)}
                        title={`Run "${req.name}" as an independent run`}
                        className="cursor-pointer rounded p-2 text-secondary opacity-0 transition-opacity hover:bg-action/10 hover:text-action group-hover/row:opacity-100"
                      >
                        <Play className="size-10" />
                      </button>

                      <RequestOverridePopover
                        request={req}
                        override={runner.requestOverrides[req.id]}
                        globalRetries={runner.retries}
                        globalDelayMs={runner.delayMs}
                        globalRetryDelayMs={runner.retryDelayMs}
                        disabled={runner.running}
                        popoverContainer={dialogContainer}
                        onChange={runner.setRequestOverride}
                      />
                    </div>
                  );
                })}
                {runner.requests.length === 0 && (
                  <p className="py-16 text-center text-[11px] text-secondary">
                    No requests in this collection.
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Center Execution & Results Stream */}
          <div className="flex min-h-0 min-w-0 flex-col overflow-hidden bg-canvas">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-10 border-b border-line px-14 py-8">
              <div className="flex flex-wrap items-center gap-12 text-caption">
                <div>
                  <span className="text-secondary">Scheduled </span>
                  <span className="font-mono font-semibold text-primary tabular-nums">
                    {runner.selectedRequests.length * runner.iterations}
                  </span>
                </div>
                <div className="flex items-center gap-4 text-emerald-500">
                  <span>Pass</span>
                  <span className="font-mono font-semibold tabular-nums">
                    {runner.summary.passed}
                  </span>
                </div>
                <div className="flex items-center gap-4 text-rose-500">
                  <span>Fail</span>
                  <span className="font-mono font-semibold tabular-nums">
                    {runner.summary.failed}
                  </span>
                </div>
                <div className="flex items-center gap-4 text-secondary">
                  <Clock3 className="size-12" />
                  <span className="font-mono text-[11px] tabular-nums">
                    Avg {formatDuration(runner.summary.averageDurationMs)} · P95{" "}
                    {formatDuration(runner.summary.p95DurationMs)}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-6">
                {runner.results.length > 0 && (
                  <>
                    <Button variant="outline" size="xs" onClick={exportReport}>
                      <Download /> Export JSON
                    </Button>
                    {!runner.running && (
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => {
                          setSelectedResult(null);
                          runner.clearResults();
                        }}
                      >
                        <RotateCcw /> Clear
                      </Button>
                    )}
                  </>
                )}

                {runner.running ? (
                  <>
                    <Button variant="outline" size="xs" onClick={runner.togglePause}>
                      {runner.paused ? <Play /> : <Pause />}
                      {runner.paused ? "Resume" : "Pause"}
                    </Button>
                    <Button variant="destructive" size="xs" onClick={runner.stop}>
                      <Square /> Stop
                    </Button>
                    <Button
                      variant="outline"
                      size="xs"
                      disabled={runner.selectedRequests.length === 0}
                      onClick={handleStart}
                      title="Launch another concurrent run in parallel"
                    >
                      <Play /> + Run
                    </Button>
                  </>
                ) : (
                  <Button
                    size="xs"
                    onClick={handleStart}
                    disabled={runner.selectedRequests.length === 0}
                  >
                    <Play />
                    Run ({runner.selectedRequests.length * runner.iterations})
                  </Button>
                )}
              </div>
            </div>

            {runner.runs.length > 0 && (
              <div className="flex shrink-0 items-center gap-6 overflow-x-auto border-b border-line/70 bg-subtle/15 px-14 py-5 [scrollbar-width:thin]">
                <span className="shrink-0 text-[11px] font-medium text-secondary">
                  Runs ({runner.runs.length})
                </span>
                {runner.runs.map((job) => {
                  const isSelected = job.runId === runner.activeRunId;
                  return (
                    <button
                      key={job.runId}
                      type="button"
                      onClick={() => {
                        setSelectedResult(null);
                        runner.selectRun(job.runId);
                      }}
                      className={cn(
                        "flex shrink-0 cursor-pointer items-center gap-5 rounded-control border px-8 py-3 text-[11px] transition-colors",
                        isSelected
                          ? "border-action/60 bg-action/10 font-medium text-primary"
                          : "border-line/70 bg-canvas text-secondary hover:text-primary",
                      )}
                    >
                      <span
                        className={cn(
                          "size-6 shrink-0 rounded-full",
                          job.running
                            ? "animate-pulse bg-action"
                            : job.status === "stopped"
                              ? "bg-amber-500"
                              : job.status === "failed" || job.summary.failed > 0
                                ? "bg-rose-500"
                                : "bg-emerald-500",
                        )}
                      />
                      <span className="max-w-[160px] truncate">{job.label}</span>
                      <span className="font-mono text-[11px] tabular-nums opacity-80">
                        {job.completedCount}/{job.totalScheduled}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {runner.hasOlderOnServer && (
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-8 border-b border-line/70 bg-subtle/20 px-14 py-5 text-[11px] text-secondary">
                <span className="font-mono tabular-nums">
                  Showing latest {runner.results.length} of {runner.completedCount} requests · All
                  persisted on server
                  {runner.storageBytes > 0 ? ` (${formatBytes(runner.storageBytes)})` : ""}
                </span>
                <div className="flex items-center gap-8">
                  <button
                    type="button"
                    disabled={runner.loadingOlder}
                    onClick={() => void runner.loadOlderResults()}
                    className="cursor-pointer font-medium text-action hover:underline disabled:opacity-40"
                  >
                    {runner.loadingOlder ? "Loading…" : "Load older 200"}
                  </button>
                  {runner.exportRunUrl && (
                    <a
                      href={runner.exportRunUrl}
                      download
                      className="font-medium text-action hover:underline"
                    >
                      Export all (.ndjson.gz)
                    </a>
                  )}
                </div>
              </div>
            )}

            {(runner.running || runner.totalScheduled > 0) && (
              <div className="shrink-0 border-b border-line px-14 py-6">
                <div className="mb-4 flex items-center justify-between text-[11px] text-secondary">
                  <span>
                    {runner.running
                      ? runner.paused
                        ? "Execution paused"
                        : isParallel
                          ? runner.adaptiveConcurrency
                            ? `Auto-tuning (${runner.liveConcurrency} workers)…`
                            : `Running up to ${runner.parallelConcurrency} workers…`
                          : "Running sequentially…"
                      : `Finished in ${formatDuration(runner.elapsedMs)}`}
                  </span>
                  <span className="font-mono tabular-nums">
                    {runner.completedCount}/{runner.totalScheduled} ({runner.progressPct}%)
                  </span>
                </div>
                <div className="h-3 w-full overflow-hidden rounded-full bg-subtle">
                  <div
                    className={cn(
                      "h-full transition-[color,background-color,border-color,opacity,transform] duration-150 ease-out",
                      runner.summary.failed > 0 ? "bg-rose-500" : "bg-emerald-500",
                    )}
                    style={{ width: `${runner.progressPct}%` }}
                  />
                </div>
              </div>
            )}

            {runner.runError && (
              <div className="mx-14 mt-10 rounded-control border border-rose-500/30 bg-rose-500/10 px-10 py-8 text-caption text-rose-500">
                {runner.runError}
              </div>
            )}

            <UiSdkTabs
              value={centerTab}
              onValueChange={(v) => v && setCenterTab(v as "runs" | "console" | "variables")}
              className="flex min-h-0 flex-1 flex-col"
            >
              <div className="shrink-0 border-b border-line px-14">
                <UiSdkTabsList className="relative flex items-center gap-8">
                  <UiSdkTabsTab
                    value="runs"
                    className="relative inline-flex h-30 cursor-pointer items-center gap-5 px-4 text-[11px] font-medium text-secondary outline-none transition-colors hover:text-primary data-[active]:text-primary data-[active]:font-semibold"
                  >
                    <span>Runs</span>
                    {runner.completedCount > 0 && (
                      <span className="font-mono text-[11px] text-secondary">
                        {runner.completedCount}
                      </span>
                    )}
                  </UiSdkTabsTab>
                  <UiSdkTabsTab
                    value="console"
                    className="relative inline-flex h-30 cursor-pointer items-center gap-5 px-4 text-[11px] font-medium text-secondary outline-none transition-colors hover:text-primary data-[active]:text-primary data-[active]:font-semibold"
                  >
                    <span>Console</span>
                    {consoleCount > 0 && (
                      <span className="font-mono text-[11px] text-secondary">{consoleCount}</span>
                    )}
                  </UiSdkTabsTab>
                  <UiSdkTabsTab
                    value="variables"
                    className="relative inline-flex h-30 cursor-pointer items-center gap-5 px-4 text-[11px] font-medium text-secondary outline-none transition-colors hover:text-primary data-[active]:text-primary data-[active]:font-semibold"
                  >
                    <span>Variables</span>
                    {varChangesCount > 0 && (
                      <span className="font-mono text-[11px] text-action">{varChangesCount}</span>
                    )}
                  </UiSdkTabsTab>
                  <UiSdkTabsIndicator className="pointer-events-none absolute -bottom-px left-[var(--active-tab-left)] h-[2px] w-[var(--active-tab-width)] rounded-full bg-primary transition-[left,width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] data-[activation-direction=none]:transition-none motion-reduce:transition-none" />
                </UiSdkTabsList>
              </div>

              <UiSdkTabsPanel
                value="runs"
                className="min-h-0 flex-1 overflow-y-auto p-12 [scrollbar-width:thin]"
              >
                {runner.summary.requests.length > 0 && (
                  <div className="mb-12 overflow-x-auto rounded-control border border-line/80 bg-canvas [scrollbar-width:thin]">
                    <div className="min-w-[460px]">
                    <div className="grid grid-cols-[1fr_54px_54px_54px_70px_70px] gap-6 border-b border-line/70 bg-subtle/30 px-10 py-5 text-[11px] font-medium text-secondary">
                      <span>Endpoint</span>
                      <span className="text-right">Runs</span>
                      <span className="text-right">Pass</span>
                      <span className="text-right">Fail</span>
                      <span className="text-right">Avg</span>
                      <span className="text-right">P95</span>
                    </div>
                    <div className="divide-y divide-line/50">
                      {runner.summary.requests.map((stat) => (
                        <div
                          key={stat.requestId}
                          className="grid grid-cols-[1fr_54px_54px_54px_70px_70px] items-center gap-6 px-10 py-5 text-[11px]"
                        >
                          <div className="flex min-w-0 items-center gap-6">
                            <span
                              className={cn(
                                "w-30 shrink-0 font-mono text-[11px] font-semibold",
                                METHOD_COLORS[stat.method],
                              )}
                            >
                              {stat.method === "DELETE"
                                ? "DEL"
                                : stat.method === "OPTIONS"
                                  ? "OPT"
                                  : stat.method}
                            </span>
                            <span className="truncate font-medium text-primary">{stat.name}</span>
                          </div>
                          <span className="text-right font-mono tabular-nums text-secondary">
                            {stat.total}
                          </span>
                          <span className="text-right font-mono tabular-nums text-emerald-500">
                            {stat.passed}
                          </span>
                          <span
                            className={cn(
                              "text-right font-mono tabular-nums",
                              stat.failed > 0 ? "text-rose-500" : "text-secondary",
                            )}
                          >
                            {stat.failed}
                          </span>
                          <span className="text-right font-mono tabular-nums text-secondary">
                            {formatDuration(stat.averageDurationMs)}
                          </span>
                          <span className="text-right font-mono tabular-nums text-secondary">
                            {formatDuration(stat.p95DurationMs)}
                          </span>
                        </div>
                      ))}
                    </div>
                    </div>
                  </div>
                )}

                {runner.results.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-6 py-36 text-center">
                    <Play className="size-18 text-secondary/35" />
                    <p className="text-[11px] text-secondary">
                      Run requests to inspect request/response payloads, timing, console logs, and
                      variables.
                    </p>
                  </div>
                ) : (
                  <RunnerResultsFeed
                    results={runner.results}
                    filter={resultFilter}
                    onFilterChange={setResultFilter}
                    selectedResultId={selectedResult?.id ?? null}
                    maxRunSpanMs={runner.totalRunSpanMs}
                    onSelectResult={(item) =>
                      setSelectedResult((prev) => (prev?.id === item.id ? null : item))
                    }
                  />
                )}
              </UiSdkTabsPanel>

              <UiSdkTabsPanel
                value="console"
                className="min-h-0 flex-1 overflow-y-auto p-12 [scrollbar-width:thin]"
              >
                <RunnerConsoleFeed results={runner.results} />
              </UiSdkTabsPanel>

              <UiSdkTabsPanel
                value="variables"
                className="min-h-0 flex-1 overflow-y-auto p-12 [scrollbar-width:thin]"
              >
                <RunnerVariablesSummary results={runner.results} />
              </UiSdkTabsPanel>
            </UiSdkTabs>
          </div>

          {/* Right Split Inspector Pane (Postman-style) */}
          {selectedResult && (
            <div className="flex min-h-0 min-w-0 flex-col overflow-hidden bg-canvas">
              <div className="flex shrink-0 items-center justify-between gap-8 border-b border-line px-10 py-8">
                <div className="min-w-0">
                  <div className="flex items-center gap-6 text-caption font-medium text-primary">
                    <span className="font-mono text-[11px] text-secondary">
                      #{selectedResult.iteration}
                    </span>
                    <span
                      className={cn(
                        "font-mono text-[11px] font-semibold",
                        METHOD_COLORS[selectedResult.request.method],
                      )}
                    >
                      {selectedResult.request.method}
                    </span>
                    <span className="truncate">{selectedResult.request.name}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedResult(null)}
                  aria-label="Close inspector"
                  className="cursor-pointer rounded p-3 text-secondary hover:bg-subtle hover:text-primary"
                >
                  <X className="size-12" />
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-width:thin]">
                <RunnerResultInspector item={selectedResult} />
              </div>
            </div>
          )}
        </div>
      </DialogContent>
      <ConfirmDialog
        open={Boolean(runner.pendingTrustPrompt)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) runner.resolveTrustPrompt(false);
        }}
        title="Trust shared collection scripts?"
        description={`Collection "${runner.pendingTrustPrompt?.collectionName ?? ""}" is shared by another user and contains scripts. Grant this run access to vault secrets and pm.sendRequest?`}
        confirmLabel="Trust & Run"
        onConfirm={() => runner.resolveTrustPrompt(true)}
      />
    </Dialog>
  );
}
