import {
  Download,
  FileSpreadsheet,
  ListOrdered,
  Maximize2,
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
import { Switch } from "@/components/ui/switch";
import {
  UiSdkPopover,
  UiSdkPopoverContent,
  UiSdkPopoverTrigger,
} from "@/components/ui-sdk/popover";
import {
  UiSdkSelect,
  UiSdkSelectContent,
  UiSdkSelectItem,
  UiSdkSelectTrigger,
  UiSdkSelectValue,
} from "@/components/ui-sdk/select";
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
import type { CollectionDetail, CollectionSummary } from "../api";
import { formatDuration, METHOD_COLORS } from "../model";
import {
  type CollectionExecutionMode,
  MAX_PARALLEL_CONCURRENCY,
  MAX_REQUEST_RETRIES,
  MAX_RUN_ITERATIONS,
} from "./collection-runner";
import { RequestOverridePopover, RunnerNumberInput } from "./request-override-popover";
import {
  type ResultFilter,
  RunnerConsoleFeed,
  RunnerResultsFeed,
  RunnerVariablesSummary,
} from "./runner-results";
import { formatBytes } from "./runner-storage";
import { useCollectionRunner } from "./use-collection-runner";

export interface SidebarRunnerPanelProps {
  collections: CollectionSummary[] | null;
  details: Record<string, CollectionDetail | undefined>;
  activeCollectionId: string | null;
  activeEnvironmentId: string | null;
  sessionVariables: Record<string, string>;
  environmentVariables: Record<string, string>;
  onLoadCollectionDetail: (id: string) => Promise<CollectionDetail | null>;
  onCommitVariables?: (variables: Record<string, string>) => void;
  onExpandDialog?: (collection: CollectionDetail) => void;
}

type RunnerPanelTab = "setup" | "results" | "console" | "vars";

const MODE_OPTIONS: {
  id: CollectionExecutionMode;
  label: string;
  hint: string;
  icon: typeof Zap;
}[] = [
  {
    id: "parallel-iterations",
    label: "Runs //",
    hint: "Sequential inside each iteration; multiple iterations run concurrently with isolated variables",
    icon: Zap,
  },
  {
    id: "parallel-requests",
    label: "Parallel",
    hint: "All requests run concurrently (for independent endpoints)",
    icon: Zap,
  },
  {
    id: "sequential",
    label: "Serial",
    hint: "Strict 1-by-1 sequential execution",
    icon: ListOrdered,
  },
];

const PANEL_TAB_CLASS =
  "relative inline-flex h-28 cursor-pointer items-center gap-4 px-5 text-[11px] font-medium text-secondary outline-none transition-colors hover:text-primary data-[active]:text-primary data-[active]:font-semibold whitespace-nowrap";

export function SidebarRunnerPanel({
  collections,
  details,
  activeCollectionId,
  activeEnvironmentId,
  sessionVariables,
  environmentVariables,
  onLoadCollectionDetail,
  onCommitVariables,
  onExpandDialog,
}: SidebarRunnerPanelProps) {
  const [selectedCollectionId, setSelectedCollectionId] = useState<string>(
    () => activeCollectionId ?? collections?.[0]?.id ?? "",
  );
  const [activeTab, setActiveTab] = useState<RunnerPanelTab>("setup");
  const [resultFilter, setResultFilter] = useState<ResultFilter>("all");
  const [optionsOpen, setOptionsOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (selectedCollectionId && collections?.some((c) => c.id === selectedCollectionId)) return;
    const fallback = activeCollectionId ?? collections?.[0]?.id ?? "";
    if (fallback) setSelectedCollectionId(fallback);
  }, [activeCollectionId, collections, selectedCollectionId]);

  useEffect(() => {
    if (selectedCollectionId && !details[selectedCollectionId]) {
      void onLoadCollectionDetail(selectedCollectionId);
    }
  }, [selectedCollectionId, details, onLoadCollectionDetail]);

  const activeCollection = selectedCollectionId ? (details[selectedCollectionId] ?? null) : null;

  const runner = useCollectionRunner({
    collection: activeCollection,
    activeEnvironmentId,
    sessionVariables,
    environmentVariables,
    onCommitVariables,
  });

  const collectionItems = useMemo(
    () => (collections ?? []).map((c) => ({ value: c.id, label: c.name })),
    [collections],
  );

  const overrideCount = Object.keys(runner.requestOverrides).length;
  const consoleCount = useMemo(
    () => runner.results.reduce((sum, r) => sum + (r.consoleLogs?.length ?? r.logs.length), 0),
    [runner.results],
  );
  const varsActivityCount = useMemo(
    () => runner.results.reduce((sum, r) => sum + (r.variables?.changes.length ?? 0), 0),
    [runner.results],
  );

  const handleStart = () => {
    setActiveTab("results");
    void runner.start();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const text = await file.text();
    runner.loadDataText(text, file.name);
  };

  const handleExportReport = () => {
    if (!activeCollection || runner.results.length === 0) return;
    const payload = {
      collection: activeCollection.summary.name,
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
    const a = document.createElement("a");
    a.href = url;
    a.download = `${activeCollection.summary.name.replace(/[^a-z0-9_-]+/gi, "-").toLowerCase()}-run.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  if (!collections || collections.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-8 px-14 py-24 text-center">
        <Zap className="size-18 text-secondary/40" />
        <div className="text-caption font-medium text-primary">No collections to run</div>
        <p className="text-[11px] text-secondary">
          Create or import a collection to run requests and scripts in parallel.
        </p>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-canvas">
      {/* Minimal Collection Header */}
      <div className="flex shrink-0 items-center gap-6 px-10 pt-8 pb-6">
        <div className="min-w-0 flex-1">
          <UiSdkSelect
            value={selectedCollectionId}
            items={collectionItems}
            onValueChange={setSelectedCollectionId}
          >
            <UiSdkSelectTrigger
              aria-label="Target collection"
              className="h-28 w-full bg-field text-caption"
            >
              <UiSdkSelectValue placeholder="Choose collection" />
            </UiSdkSelectTrigger>
            <UiSdkSelectContent align="end" side="bottom" className="w-240">
              {collections.map((c) => (
                <UiSdkSelectItem key={c.id} value={c.id} label={c.name}>
                  <span className="truncate">{c.name}</span>
                </UiSdkSelectItem>
              ))}
            </UiSdkSelectContent>
          </UiSdkSelect>
        </div>

        {activeCollection && onExpandDialog && (
          <UiSdkTooltip>
            <UiSdkTooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="size-28 shrink-0 text-secondary hover:text-primary"
                  aria-label="Open full runner window"
                  onClick={() => onExpandDialog(activeCollection)}
                >
                  <Maximize2 className="size-12" />
                </Button>
              }
            />
            <UiSdkTooltipContent side="left">Open expanded runner window</UiSdkTooltipContent>
          </UiSdkTooltip>
        )}
      </div>

      {/* UI SDK Tabs: Configure | Results */}
      <UiSdkTabs
        value={activeTab}
        onValueChange={(v) => v && setActiveTab(v as RunnerPanelTab)}
        className="flex min-h-0 flex-1 flex-col"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-line px-8">
          <UiSdkTabsList className="relative flex items-center gap-2 overflow-x-auto no-scrollbar">
            <UiSdkTabsTab value="setup" className={PANEL_TAB_CLASS}>
              <span>Setup</span>
              <span className="font-mono text-[11px] text-secondary">
                {runner.selectedRequests.length}
              </span>
            </UiSdkTabsTab>
            <UiSdkTabsTab value="results" className={PANEL_TAB_CLASS}>
              <span>Runs</span>
              {runner.running ? (
                <span className="size-5 rounded-full bg-emerald-500 animate-pulse" />
              ) : runner.results.length > 0 ? (
                <span
                  className={cn(
                    "font-mono text-[11px]",
                    runner.summary.failed > 0 ? "text-rose-500" : "text-emerald-500",
                  )}
                >
                  {runner.summary.passed}/{runner.results.length}
                </span>
              ) : null}
            </UiSdkTabsTab>
            <UiSdkTabsTab value="console" className={PANEL_TAB_CLASS}>
              <span>Console</span>
              {consoleCount > 0 && (
                <span className="font-mono text-[11px] text-secondary">{consoleCount}</span>
              )}
            </UiSdkTabsTab>
            <UiSdkTabsTab value="vars" className={PANEL_TAB_CLASS}>
              <span>Vars</span>
              {varsActivityCount > 0 && (
                <span className="font-mono text-[11px] text-action">{varsActivityCount}</span>
              )}
            </UiSdkTabsTab>
            <UiSdkTabsIndicator className="pointer-events-none absolute -bottom-px left-[var(--active-tab-left)] h-[2px] w-[var(--active-tab-width)] rounded-full bg-primary transition-[left,width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] data-[activation-direction=none]:transition-none motion-reduce:transition-none" />
          </UiSdkTabsList>

          {/* Advanced Global Options Popover */}
          <UiSdkPopover open={optionsOpen} onOpenChange={setOptionsOpen}>
            <UiSdkPopoverTrigger
              type="button"
              title="Rate limit, retry backoff, timeout & data file"
              aria-label="Runner execution options"
              className={cn(
                "inline-flex size-22 shrink-0 items-center justify-center rounded-control text-secondary transition-colors hover:bg-subtle hover:text-primary",
                (optionsOpen ||
                  runner.rateLimitPerSec > 0 ||
                  runner.stopOnError ||
                  runner.stopIterationOnError ||
                  runner.keepVariableValues ||
                  Boolean(runner.dataFileName)) &&
                  "text-action",
              )}
            >
              <SlidersHorizontal className="size-11" />
            </UiSdkPopoverTrigger>

            <UiSdkPopoverContent
              align="end"
              side="bottom"
              sideOffset={6}
              className="w-268 rounded-panel border border-line bg-canvas p-12 text-caption shadow-lg"
            >
              <div className="mb-10 flex items-center justify-between border-b border-line/70 pb-6 text-[11px] font-medium text-primary">
                <span>Advanced Execution Options</span>
              </div>

              <div className="space-y-10 text-[11px]">
                <div className="grid grid-cols-2 gap-8">
                  <label className="space-y-3">
                    <span className="text-[11px] text-secondary">Rate limit (req/s)</span>
                    <RunnerNumberInput
                      min={0}
                      max={1000}
                      value={runner.rateLimitPerSec}
                      fallbackValue={0}
                      disabled={runner.running}
                      onValueChange={(v) => runner.setRateLimitPerSec(v ?? 0)}
                      className="h-26 px-6 font-mono text-[11px]"
                    />
                  </label>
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
                      className="h-26 px-6 font-mono text-[11px]"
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
                      disabled={runner.running || runner.mode !== "sequential"}
                      onValueChange={(v) => runner.setIterationDelayMs(v ?? 0)}
                      className="h-26 px-6 font-mono text-[11px]"
                    />
                  </label>
                  <label className="space-y-3">
                    <span className="text-[11px] text-secondary">Script timeout (ms)</span>
                    <RunnerNumberInput
                      min={1000}
                      max={120000}
                      step={1000}
                      value={runner.scriptTimeoutMs}
                      fallbackValue={30000}
                      disabled={runner.running}
                      onValueChange={(v) => runner.setScriptTimeoutMs(v ?? 30000)}
                      className="h-26 px-6 font-mono text-[11px]"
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
                      className="h-26 px-6 font-mono text-[11px]"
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
                      className="h-26 px-6 font-mono text-[11px]"
                    />
                  </label>
                </div>

                <div className="space-y-6 border-t border-line/60 pt-8">
                  <div className="flex items-center justify-between gap-6">
                    <div>
                      <div className="text-primary">Stop iteration on failure</div>
                      <div className="text-[11px] text-secondary">
                        Skip remaining steps in failing iteration only
                      </div>
                    </div>
                    <Switch
                      checked={runner.stopIterationOnError}
                      disabled={runner.running || runner.mode === "parallel-requests"}
                      onCheckedChange={runner.setStopIterationOnError}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-6">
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
                  <div className="flex items-center justify-between gap-6">
                    <span className="text-primary">Capture response bodies</span>
                    <Switch
                      checked={runner.persistResponses}
                      disabled={runner.running}
                      onCheckedChange={runner.setPersistResponses}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-6">
                    <span className="text-primary">Persist variable edits</span>
                    <Switch
                      checked={runner.keepVariableValues}
                      disabled={runner.running}
                      onCheckedChange={runner.setKeepVariableValues}
                    />
                  </div>
                </div>

                <div className="space-y-4 border-t border-line/60 pt-8">
                  <div className="flex items-center justify-between gap-6">
                    <span className="flex items-center gap-5 font-medium text-primary">
                      <FileSpreadsheet className="size-12 text-secondary" />
                      <span>Data file (CSV / JSON)</span>
                    </span>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".csv,.json,.txt"
                      onChange={(e) => void handleFileChange(e)}
                      className="hidden"
                    />
                    {runner.dataFileName ? (
                      <button
                        type="button"
                        disabled={runner.running}
                        onClick={runner.clearData}
                        className="inline-flex cursor-pointer items-center gap-3 text-[11px] text-secondary hover:text-primary"
                      >
                        <X className="size-11" /> Clear
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={runner.running}
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex cursor-pointer items-center gap-4 rounded border border-line px-6 py-2 text-[11px] text-primary hover:bg-subtle"
                      >
                        <Upload className="size-10" /> Upload
                      </button>
                    )}
                  </div>
                  {runner.dataFileName && (
                    <div className="truncate font-mono text-[11px] text-secondary">
                      {runner.dataFileName} · {runner.iterationData.length} rows
                    </div>
                  )}
                  {runner.dataError && (
                    <div className="text-[11px] text-rose-500">{runner.dataError}</div>
                  )}
                </div>
              </div>
            </UiSdkPopoverContent>
          </UiSdkPopover>
        </div>

        {/* CONFIGURE TAB */}
        <UiSdkTabsPanel
          value="setup"
          className="flex min-h-0 flex-1 flex-col gap-10 overflow-y-auto px-10 py-10 [scrollbar-width:thin]"
        >
          {/* Minimal Mode Switcher */}
          <div className="space-y-8">
            <div className="grid grid-cols-3 gap-3 rounded-control border border-line/70 bg-subtle/30 p-2">
              {MODE_OPTIONS.map((opt) => {
                const Icon = opt.icon;
                const active = runner.mode === opt.id;
                return (
                  <UiSdkTooltip key={opt.id}>
                    <UiSdkTooltipTrigger
                      render={
                        <button
                          type="button"
                          disabled={runner.running}
                          onClick={() => runner.setMode(opt.id)}
                          className={cn(
                            "flex cursor-pointer items-center justify-center gap-4 rounded-control px-4 py-4 text-[11px] font-medium transition-colors disabled:opacity-50",
                            active
                              ? "bg-canvas text-primary ring-1 ring-line/70"
                              : "text-secondary hover:text-primary",
                          )}
                        >
                          <Icon className={cn("size-11 shrink-0", active && "text-action")} />
                          <span className="truncate">{opt.label}</span>
                        </button>
                      }
                    />
                    <UiSdkTooltipContent side="bottom">{opt.hint}</UiSdkTooltipContent>
                  </UiSdkTooltip>
                );
              })}
            </div>

            {/* Clean 2x2 Global Parameters: Runs, Workers, All Delay, All Retries */}
            <div className="grid grid-cols-2 gap-6">
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-secondary">Iterations</span>
                  <div className="flex items-center gap-2">
                    {[1, 5, 10].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        disabled={runner.running}
                        onClick={() => runner.setIterations(preset)}
                        className={cn(
                          "cursor-pointer rounded px-4 font-mono text-[11px] transition-colors",
                          runner.iterations === preset
                            ? "bg-action/12 font-semibold text-action"
                            : "text-secondary hover:text-primary",
                        )}
                      >
                        {preset}×
                      </button>
                    ))}
                  </div>
                </div>
                <RunnerNumberInput
                  min={1}
                  max={runner.maxIterations}
                  value={runner.iterations}
                  fallbackValue={1}
                  disabled={runner.running}
                  onValueChange={(v) => runner.setIterations(v ?? 1)}
                  className="h-26 px-8 font-mono text-[12px] tabular-nums"
                  aria-label="Run iterations"
                />
              </div>

              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-4">
                  <span className="text-[11px] text-secondary">Concurrency</span>
                  <button
                    type="button"
                    disabled={runner.mode === "sequential" || runner.running}
                    onClick={() => runner.setAdaptiveConcurrency(!runner.adaptiveConcurrency)}
                    title="Automatically tune concurrency in real time based on server latency and errors for fastest clean completion"
                    className={cn(
                      "cursor-pointer rounded px-4 font-mono text-[11px] transition-colors disabled:opacity-40",
                      runner.adaptiveConcurrency && runner.mode !== "sequential"
                        ? "bg-action/12 font-semibold text-action"
                        : "text-secondary hover:text-primary",
                    )}
                  >
                    {runner.adaptiveConcurrency && runner.mode !== "sequential"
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
                  disabled={runner.mode === "sequential"}
                  onValueChange={(v) => runner.setParallelConcurrency(v ?? 1)}
                  className="h-26 px-8 font-mono text-[12px] tabular-nums"
                  aria-label="Parallel concurrency"
                />
              </div>

              <label className="flex flex-col gap-3">
                <span className="text-[11px] text-secondary">All delay (ms)</span>
                <RunnerNumberInput
                  min={0}
                  max={120000}
                  step={50}
                  value={runner.delayMs}
                  fallbackValue={0}
                  disabled={runner.running}
                  onValueChange={(v) => runner.setDelayMs(v ?? 0)}
                  className="h-26 px-8 font-mono text-[12px] tabular-nums"
                  aria-label="Global delay ms"
                />
              </label>

              <label className="flex flex-col gap-3">
                <span className="text-[11px] text-secondary">All retries</span>
                <RunnerNumberInput
                  min={0}
                  max={MAX_REQUEST_RETRIES}
                  value={runner.retries}
                  fallbackValue={0}
                  disabled={runner.running}
                  onValueChange={(v) => runner.setRetries(v ?? 0)}
                  className="h-26 px-8 font-mono text-[12px] tabular-nums"
                  aria-label="Global retries"
                />
              </label>
            </div>
          </div>

          {/* Minimal Request Sequence + Per-API Retries & Delay Popover */}
          <div className="flex min-h-0 flex-1 flex-col rounded-control border border-line/70 bg-subtle/10">
            <div className="flex shrink-0 items-center justify-between border-b border-line/60 px-8 py-6">
              <div className="flex items-center gap-6 text-[11px]">
                <span className="font-medium text-primary">
                  Requests ({runner.selectedRequests.length}/{runner.requests.length})
                </span>
                {overrideCount > 0 && !runner.running && (
                  <button
                    type="button"
                    onClick={runner.clearRequestOverrides}
                    className="cursor-pointer font-mono text-[11px] text-action hover:underline"
                    title="Clear all per-request retry/delay overrides"
                  >
                    {overrideCount} custom
                  </button>
                )}
              </div>
              <button
                type="button"
                disabled={runner.running || runner.requests.length === 0}
                onClick={runner.toggleSelectAll}
                className="cursor-pointer text-[11px] font-medium text-action hover:underline disabled:opacity-40"
              >
                {runner.selectedIds.size === runner.requests.length ? "None" : "All"}
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-4 [scrollbar-width:thin]">
              {runner.requests.length === 0 ? (
                <div className="py-16 text-center text-[11px] text-secondary">
                  No requests in this collection.
                </div>
              ) : (
                runner.requests.map((req) => {
                  const checked = runner.selectedIds.has(req.id);
                  return (
                    <div
                      key={req.id}
                      className={cn(
                        "group/row flex items-center justify-between gap-4 rounded-control px-6 py-4 text-[12px] transition-colors",
                        checked ? "hover:bg-subtle/60" : "opacity-50 hover:bg-subtle/30",
                      )}
                    >
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-6">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={runner.running}
                          onChange={() => runner.toggleRequest(req.id)}
                          className="rounded border-line accent-action"
                        />
                        <span
                          className={cn(
                            "w-30 shrink-0 font-mono text-[11px] font-semibold",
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
                        onClick={() => {
                          setActiveTab("results");
                          void runner.startRequestRun(req);
                        }}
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
                        onChange={runner.setRequestOverride}
                      />
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </UiSdkTabsPanel>

        {/* RESULTS TAB */}
        <UiSdkTabsPanel
          value="results"
          className="flex min-h-0 flex-1 flex-col gap-10 overflow-y-auto px-10 py-10 [scrollbar-width:thin]"
        >
          {runner.runError && (
            <div
              role="alert"
              className="rounded-control border border-rose-500/30 bg-rose-500/10 px-8 py-6 text-[11px] text-rose-500"
            >
              {runner.runError}
            </div>
          )}

          {runner.totalScheduled > 0 ? (
            <div className="space-y-8 rounded-control border border-line/70 bg-subtle/15 p-8">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-mono font-medium text-primary tabular-nums">
                  {runner.completedCount}/{runner.totalScheduled} ({runner.progressPct}%)
                </span>
                <span className="font-mono text-secondary tabular-nums">
                  {formatDuration(runner.elapsedMs)}
                  {runner.requestsPerSec > 0 ? ` · ${runner.requestsPerSec} req/s` : ""}
                </span>
              </div>
              <div className="h-3 w-full overflow-hidden rounded-full bg-subtle">
                <div
                  className={cn(
                    "h-full transition-[width] duration-150",
                    runner.summary.failed > 0 ? "bg-rose-500" : "bg-emerald-500",
                  )}
                  style={{ width: `${runner.progressPct}%` }}
                />
              </div>
              <div className="grid grid-cols-4 gap-4 text-center">
                <div>
                  <div className="text-[11px] text-secondary">Passed</div>
                  <div className="font-mono text-caption font-semibold tabular-nums text-emerald-500">
                    {runner.summary.passed}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-secondary">Failed</div>
                  <div className="font-mono text-caption font-semibold tabular-nums text-rose-500">
                    {runner.summary.failed}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-secondary">Avg</div>
                  <div className="font-mono text-caption font-semibold tabular-nums text-primary">
                    {formatDuration(runner.summary.averageDurationMs)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-secondary">P95</div>
                  <div className="font-mono text-caption font-semibold tabular-nums text-primary">
                    {formatDuration(runner.summary.p95DurationMs)}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-6 py-24 text-center">
              <Play className="size-16 text-secondary/35" />
              <div className="text-[11px] text-secondary">
                Press Run to inspect timing, headers & responses per request.
              </div>
            </div>
          )}

          {runner.runs.length > 0 && (
            <div className="flex items-center gap-4 overflow-x-auto pb-2 [scrollbar-width:none]">
              {runner.runs.map((job) => {
                const isSelected = job.runId === runner.activeRunId;
                return (
                  <button
                    key={job.runId}
                    type="button"
                    onClick={() => runner.selectRun(job.runId)}
                    className={cn(
                      "flex shrink-0 cursor-pointer items-center gap-4 rounded-control border px-6 py-3 text-[11px] transition-colors",
                      isSelected
                        ? "border-action/60 bg-action/10 font-medium text-primary"
                        : "border-line/70 bg-canvas text-secondary hover:text-primary",
                    )}
                    title={`${job.label} — ${job.completedCount}/${job.totalScheduled}`}
                  >
                    <span
                      className={cn(
                        "size-5 shrink-0 rounded-full",
                        job.running
                          ? "animate-pulse bg-action"
                          : job.status === "stopped"
                            ? "bg-amber-500"
                            : job.status === "failed" || job.summary.failed > 0
                              ? "bg-rose-500"
                              : "bg-emerald-500",
                      )}
                    />
                    <span className="max-w-[110px] truncate">{job.label}</span>
                    <span className="font-mono text-[11px] tabular-nums opacity-80">
                      {job.completedCount}/{job.totalScheduled}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {runner.hasOlderOnServer && (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-control border border-line/70 bg-subtle/20 px-8 py-5 text-[11px] text-secondary">
              <span className="font-mono tabular-nums">
                Latest {runner.results.length} of {runner.completedCount}
                {runner.storageBytes > 0 ? ` · ${formatBytes(runner.storageBytes)} saved` : ""}
              </span>
              <div className="flex items-center gap-6">
                <button
                  type="button"
                  disabled={runner.loadingOlder}
                  onClick={() => void runner.loadOlderResults()}
                  className="cursor-pointer font-medium text-action hover:underline disabled:opacity-40"
                >
                  {runner.loadingOlder ? "Loading…" : "Load older"}
                </button>
                {runner.exportRunUrl && (
                  <a
                    href={runner.exportRunUrl}
                    download
                    className="font-medium text-action hover:underline"
                  >
                    Export all (.gz)
                  </a>
                )}
              </div>
            </div>
          )}

          <RunnerResultsFeed
            results={runner.results}
            filter={resultFilter}
            onFilterChange={setResultFilter}
            maxRunSpanMs={runner.totalRunSpanMs}
            compact
          />
        </UiSdkTabsPanel>

        {/* RUN-WIDE CONSOLE TAB */}
        <UiSdkTabsPanel
          value="console"
          className="flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto px-10 py-10 [scrollbar-width:thin]"
        >
          <RunnerConsoleFeed results={runner.results} />
        </UiSdkTabsPanel>

        {/* RUN-WIDE VARIABLES TAB */}
        <UiSdkTabsPanel
          value="vars"
          className="flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto px-10 py-10 [scrollbar-width:thin]"
        >
          <RunnerVariablesSummary results={runner.results} />
        </UiSdkTabsPanel>
      </UiSdkTabs>

      {/* Sticky Minimal Action Footer */}
      <div className="flex shrink-0 items-center gap-6 border-t border-line bg-canvas px-10 py-8">
        {runner.running ? (
          <>
            <Button
              variant="outline"
              size="xs"
              onClick={runner.togglePause}
              className="h-28 flex-1 gap-5 text-caption"
            >
              {runner.paused ? <Play className="size-12" /> : <Pause className="size-12" />}
              {runner.paused ? "Resume" : "Pause"}
            </Button>
            <Button
              variant="destructive"
              size="xs"
              onClick={runner.stop}
              className="h-28 gap-5 px-10 text-caption"
            >
              <Square className="size-11 fill-current" />
              Stop
            </Button>
            <Button
              variant="outline"
              size="xs"
              disabled={!activeCollection || runner.selectedRequests.length === 0}
              onClick={handleStart}
              title="Launch another concurrent run in parallel"
              className="h-28 gap-5 px-8 text-caption"
            >
              <Play className="size-11" />+ Run
            </Button>
          </>
        ) : (
          <Button
            size="xs"
            onClick={handleStart}
            disabled={!activeCollection || runner.selectedRequests.length === 0}
            className="h-28 flex-1 gap-5 text-caption"
          >
            <Play className="size-12" />
            Run ({Math.max(1, runner.iterations) * runner.selectedRequests.length})
          </Button>
        )}

        {runner.results.length > 0 && !runner.running && (
          <>
            <UiSdkTooltip>
              <UiSdkTooltipTrigger
                render={
                  <Button
                    variant="outline"
                    size="icon-xs"
                    onClick={handleExportReport}
                    aria-label="Export JSON report"
                    className="size-28 shrink-0"
                  >
                    <Download className="size-12" />
                  </Button>
                }
              />
              <UiSdkTooltipContent side="top">Export run report (JSON)</UiSdkTooltipContent>
            </UiSdkTooltip>

            <UiSdkTooltip>
              <UiSdkTooltipTrigger
                render={
                  <Button
                    variant="outline"
                    size="icon-xs"
                    onClick={runner.clearResults}
                    aria-label="Clear results"
                    className="size-28 shrink-0"
                  >
                    <RotateCcw className="size-12" />
                  </Button>
                }
              />
              <UiSdkTooltipContent side="top">Clear results</UiSdkTooltipContent>
            </UiSdkTooltip>
          </>
        )}
      </div>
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
    </div>
  );
}
