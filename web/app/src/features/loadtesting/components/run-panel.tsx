import {
  UiSdkTabs as Tabs,
  UiSdkTabsIndicator as TabsIndicator,
  UiSdkTabsList as TabsList,
  UiSdkTabsPanel as TabsPanel,
  UiSdkTabsTab as TabsTab,
} from "@/components/ui-sdk/tabs";
import {
  Activity,
  AlertTriangle,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  Download,
  Eraser,
  ExternalLink,
  FileCode,
  FileDown,
  FileJson,
  FileSpreadsheet,
  FileText,
  Gauge,
  GitCompareArrows,
  History,
  Loader2,
  Maximize2,
  Minimize2,
  PanelBottom,
  PanelLeft,
  PanelRight,
  Play,
  RotateCcw,
  Server,
  Square,
  Users,
  X,
  XCircle,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import { toast } from "@/components/ui/toast";
import {
  UiSdkMenu,
  UiSdkMenuContent,
  UiSdkMenuItem,
  UiSdkMenuSeparator,
  UiSdkMenuTrigger,
} from "@/components/ui-sdk/menu";
import {
  UiSdkTooltip,
  UiSdkTooltipContent,
  UiSdkTooltipTrigger,
} from "@/components/ui-sdk/tooltip";
import {
  PANEL_TAB_BAR_CLASS,
  PANEL_TAB_CLASS,
  TAB_INDICATOR_CLASS,
} from "@/features/api-client/components/panel-chrome";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  fetchRunTraces,
  getExportCsvUrl,
  getExportHtmlUrl,
  getExportJsonUrl,
  type RunDetailResponse,
  type RunTracesResponse,
  type RunView,
  type SampleView,
  type TraceMode,
} from "../api";
import { formatSeconds, type LoadProfile } from "../k6-options";
import type { MonitorDock } from "../layout-state";
import { AggregateReportView } from "./aggregate-report-view";
import { ExtractedView } from "./extracted-view";
import { ResultsTreeView } from "./results-tree-view";
import { RunCompareView } from "./run-compare-view";
import { errorMessage, formatElapsed, formatWhen, isLive, RunStateBadge } from "./run-status";
import { UPlotChart } from "./uplot-chart";
import { VirtualLogView } from "./virtual-log-view";

export type RunPanelTab =
  | "overview"
  | "aggregate"
  | "traces"
  | "extracted"
  | "output"
  | "compare"
  | "thresholds"
  | "script";

export interface ReadyInfo {
  scenarioPath: string | null;
  runnerId: string | null;
  runnerName: string | null;
  environmentName: string | null;
  profile: LoadProfile | null;
  problems: string[];
}

export interface RunPanelProps {
  tab: RunPanelTab;
  onTabChange: (tab: RunPanelTab) => void;
  runs: RunView[];
  selectedRunId: string | null;
  onSelectRun: (id: string | null) => void;
  detail: RunDetailResponse | null;
  /** Peak-preserving downsampled samples for 60 FPS charts. */
  chartSamples: SampleView[];
  /** Full samples for PDF export / comparison deltas. */
  samples: SampleView[];
  monitorError: string | null;
  ready: ReadyInfo;
  traceMode: TraceMode;
  onTraceModeChange: (mode: TraceMode) => void;
  slowThresholdMs: number;
  onSlowThresholdChange: (ms: number) => void;
  launching: boolean;
  launchError: string | null;
  dock: MonitorDock;
  maximized: boolean;
  onDockChange: (dock: MonitorDock) => void;
  onToggleMaximize: () => void;
  onPopOut: (runId: string) => void;
  onRun: () => void;
  onReplaySnapshot: (detail: RunDetailResponse) => void;
  onDiffSnapshot: () => void;
  onExportBundle?: () => void;
  onStop: (run: RunView) => Promise<void>;
  onOpenRunners: () => void;
  onOpenSchedules: () => void;
  onOpenHistory?: () => void;
}

export function RunPanel(props: RunPanelProps) {
  const {
    tab,
    onTabChange,
    runs,
    selectedRunId,
    onSelectRun,
    detail,
    chartSamples,
    samples,
    monitorError,
    launching,
    dock,
    maximized,
    onDockChange,
    onToggleMaximize,
    onPopOut,
    onRun,
    onReplaySnapshot,
    onDiffSnapshot,
    onExportBundle,
    onStop,
  } = props;

  const [stopping, setStopping] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [baselineRunId, setBaselineRunId] = useState<string | null>(null);
  const [traceData, setTraceData] = useState<RunTracesResponse | null>(null);
  const [traceLoading, setTraceLoading] = useState(false);

  const run = detail?.run ?? null;
  const live = run ? isLive(run.state) : false;
  const now = useNow(live);

  // Lazy-fetch traces & aggregate rows only when needed (and poll gently while live).
  useEffect(() => {
    setTraceData(null);
    setBaselineRunId(null);
  }, [selectedRunId]);

  useEffect(() => {
    if (!selectedRunId || (tab !== "aggregate" && tab !== "traces")) return;
    let cancel = false;
    let timer: number | undefined;

    const load = async (initial: boolean) => {
      if (initial) setTraceLoading(true);
      try {
        const res = await fetchRunTraces(selectedRunId);
        if (!cancel) setTraceData(res);
      } catch {
        // leave prior data intact
      } finally {
        if (!cancel && initial) setTraceLoading(false);
      }
      if (!cancel && live) {
        timer = window.setTimeout(() => void load(false), document.hidden ? 2500 : 750);
      }
    };
    void load(true);
    return () => {
      cancel = true;
      window.clearTimeout(timer);
    };
  }, [selectedRunId, tab, live, detail?.run.state]);

  const { thresholds, checks } = useMemo(() => readSummary(detail), [detail]);
  const passedThresholds = thresholds.filter((t) => t.ok).length;
  const passedChecks = checks.filter((c) => c.fails === 0).length;
  const totalRules = thresholds.length + checks.length;
  const passedRules = passedThresholds + passedChecks;
  const hasRuleFailure = totalRules > 0 && passedRules < totalRules;

  const started = run ? (run.startedAt ?? run.createdAt) : 0;
  const ended = run ? (run.finishedAt ?? now) : 0;
  const elapsed = run ? Math.max(0, ended - started) : 0;

  const handleExportPdf = async () => {
    if (!detail) return;
    setExportingPdf(true);
    try {
      const { pdf } = await import("@react-pdf/renderer");
      const { PdfReportDocument } = await import("../pdf-report-document");
      const doc = <PdfReportDocument detail={detail} samples={samples} />;
      const blob = await pdf(doc).toBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `loadtest-report-${(run?.name ?? "run").replace(/[^a-zA-Z0-9_-]/g, "_")}-${run?.id}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success("PDF report downloaded");
    } catch (err) {
      toast.error("PDF export failed", errorMessage(err, "Failed to generate PDF report."));
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div className="lt-contain-pane flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-canvas">
      <Tabs
        value={tab}
        onValueChange={(v) => {
          if (v) onTabChange(v as RunPanelTab);
        }}
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      >
        {/* Tab Strip + Cursor-style Dock / Pop-out Toolbar */}
        <div className={cn(PANEL_TAB_BAR_CLASS, "relative z-20 gap-8 overflow-visible")}>
          <TabsList
            aria-label="Monitor and telemetry tabs"
            className="relative flex h-full min-w-0 shrink items-center gap-10 overflow-x-auto no-scrollbar"
          >
            <TabsTab value="overview" className={PANEL_TAB_CLASS}>
              <span>Overview</span>
              {live && <span className="loadtest-pulse size-6 rounded-full bg-emerald-500" />}
            </TabsTab>
            <TabsTab value="aggregate" className={PANEL_TAB_CLASS}>
              <span>Aggregate</span>
            </TabsTab>
            <TabsTab value="traces" className={PANEL_TAB_CLASS}>
              <span>Results Tree</span>
              {traceData && traceData.traces.length > 0 && (
                <span className="inline-flex h-15 min-w-15 items-center justify-center rounded-full border border-line bg-subtle px-5 font-mono text-[11px] leading-none tabular-nums text-secondary">
                  {traceData.traces.length}
                </span>
              )}
            </TabsTab>
            <TabsTab value="extracted" className={PANEL_TAB_CLASS}>
              <span>Extracted</span>
            </TabsTab>
            <TabsTab value="output" className={PANEL_TAB_CLASS}>
              <span>Output</span>
            </TabsTab>
            <TabsTab value="compare" className={PANEL_TAB_CLASS}>
              <span>Compare</span>
            </TabsTab>
            <TabsTab value="thresholds" className={PANEL_TAB_CLASS}>
              <span>Checks</span>
              {totalRules > 0 && (
                <span
                  className={cn(
                    "inline-flex items-center rounded border px-5 py-1 font-mono text-[11px] font-semibold tabular-nums leading-none",
                    hasRuleFailure
                      ? "border-rose-500/30 bg-rose-500/15 text-rose-600 dark:text-rose-400"
                      : "border-emerald-500/30 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
                  )}
                >
                  {passedRules}/{totalRules}
                </span>
              )}
            </TabsTab>
            {detail?.script && (
              <TabsTab value="script" className={PANEL_TAB_CLASS}>
                <span>Snapshot</span>
              </TabsTab>
            )}
            <TabsIndicator className={TAB_INDICATOR_CLASS} />
          </TabsList>

          {/* Accessible dock & pop-out toolbar */}
          <div
            role="toolbar"
            aria-label="Monitor panel controls"
            className="ml-auto flex shrink-0 items-center gap-2"
          >
            {props.onOpenHistory && (
              <UiSdkTooltip delay={320}>
                <UiSdkTooltipTrigger
                  render={
                    <button
                      type="button"
                      aria-label="Open run history"
                      onClick={props.onOpenHistory}
                      className="lt-toolbar-btn"
                    >
                      <History className="size-12" />
                    </button>
                  }
                />
                <UiSdkTooltipContent side="bottom">
                  Run history &amp; active runs
                </UiSdkTooltipContent>
              </UiSdkTooltip>
            )}
            {run && (
              <UiSdkTooltip delay={320}>
                <UiSdkTooltipTrigger
                  render={
                    <button
                      type="button"
                      aria-label="Pop out monitor to new tab"
                      onClick={() => onPopOut(run.id)}
                      className="lt-toolbar-btn"
                    >
                      <ExternalLink className="size-12" />
                    </button>
                  }
                />
                <UiSdkTooltipContent side="bottom">Open monitor in new tab</UiSdkTooltipContent>
              </UiSdkTooltip>
            )}

            <div
              role="group"
              aria-label="Dock position"
              className="hidden items-center gap-1 sm:flex"
            >
              <button
                type="button"
                aria-label="Dock monitor left"
                aria-pressed={dock === "left"}
                title="Dock left"
                onClick={() => onDockChange("left")}
                className="lt-toolbar-btn"
              >
                <PanelLeft className="size-12" />
              </button>
              <button
                type="button"
                aria-label="Dock monitor bottom"
                aria-pressed={dock === "bottom"}
                title="Dock bottom"
                onClick={() => onDockChange("bottom")}
                className="lt-toolbar-btn"
              >
                <PanelBottom className="size-12" />
              </button>
              <button
                type="button"
                aria-label="Dock monitor right"
                aria-pressed={dock === "right"}
                title="Dock right"
                onClick={() => onDockChange("right")}
                className="lt-toolbar-btn"
              >
                <PanelRight className="size-12" />
              </button>
            </div>

            <button
              type="button"
              aria-label={maximized ? "Restore monitor size" : "Maximize monitor"}
              aria-pressed={maximized}
              title={maximized ? "Restore" : "Maximize"}
              onClick={onToggleMaximize}
              className="lt-toolbar-btn"
            >
              {maximized ? <Minimize2 className="size-12" /> : <Maximize2 className="size-12" />}
            </button>

            <button
              type="button"
              aria-label="Hide monitor panel"
              title="Hide monitor panel"
              onClick={() => onDockChange("hidden")}
              className="lt-toolbar-btn"
            >
              <X className="size-12" />
            </button>
          </div>
        </div>

        {/* Sub-header Status, Replay & Export Bar */}
        {selectedRunId && (
          <div className="flex h-28 shrink-0 items-center gap-8 overflow-x-auto border-b border-line bg-canvas px-10 text-caption no-scrollbar">
            {run ? (
              <>
                <RunStateBadge run={run} className="!px-6 !py-0.5 font-mono text-[11px]" />
                <span className="inline-flex shrink-0 items-center gap-4 text-secondary">
                  <Clock className="size-11" />
                  <span className="font-mono tabular-nums text-primary">
                    {formatElapsed(elapsed)}
                  </span>
                  <span className="text-secondary/50">/</span>
                  <span className="font-mono tabular-nums">
                    {formatSeconds(run.durationSeconds)}
                  </span>
                </span>
                <span className="hidden shrink-0 items-center gap-4 text-secondary sm:inline-flex">
                  <Users className="size-11" />
                  <span className="font-mono tabular-nums">{run.vus} VUs</span>
                </span>
                {run.runnerName && (
                  <span className="hidden min-w-0 items-center gap-4 text-secondary md:inline-flex">
                    <Server className="size-11 shrink-0" />
                    <span className="truncate">{run.runnerName}</span>
                  </span>
                )}
                <span className="hidden font-mono text-[11px] text-secondary/80 xl:inline">
                  {samples.length.toLocaleString()} pts
                </span>
              </>
            ) : (
              <span className="inline-flex items-center gap-6 text-secondary">
                <Loader2 className="size-12 animate-spin" />
                <span>{monitorError ?? "Connecting to run…"}</span>
              </span>
            )}

            <div className="min-w-8 flex-1" />

            {run && (
              <div className="flex shrink-0 items-center gap-4">
                {live && run.canCancel && (
                  <Button
                    variant="destructive"
                    size="xs"
                    disabled={stopping || run.state === "stopping"}
                    onClick={async () => {
                      setStopping(true);
                      try {
                        await onStop(run);
                      } finally {
                        setStopping(false);
                      }
                    }}
                    className="h-22 px-8"
                  >
                    <Square className="size-10 fill-current" />
                    {run.state === "stopping" ? "Stopping…" : "Stop"}
                  </Button>
                )}

                {!live && detail?.script && (
                  <UiSdkTooltip delay={300}>
                    <UiSdkTooltipTrigger
                      render={
                        <button
                          type="button"
                          onClick={() => onReplaySnapshot(detail)}
                          disabled={launching}
                          aria-label="Replay exact snapshot"
                          className="inline-flex h-22 cursor-pointer items-center gap-4 rounded-control border border-line bg-canvas px-7 text-[11px] font-medium text-primary hover:bg-subtle disabled:opacity-50"
                        >
                          <RotateCcw className="size-11 text-secondary" />
                          <span>Replay</span>
                        </button>
                      }
                    />
                    <UiSdkTooltipContent side="bottom">
                      Re-run exact snapshot script &amp; load profile
                    </UiSdkTooltipContent>
                  </UiSdkTooltip>
                )}

                {!live && (
                  <UiSdkMenu>
                    <UiSdkMenuTrigger className="inline-flex h-22 cursor-pointer items-center gap-4 rounded-control border border-line bg-canvas px-7 text-[11px] font-medium text-primary hover:bg-subtle">
                      <Download className="size-11 text-secondary" />
                      <span>Export</span>
                      <ChevronDown className="size-10 text-secondary" />
                    </UiSdkMenuTrigger>
                    <UiSdkMenuContent align="end" sideOffset={6} className="w-210 text-caption">
                      <UiSdkMenuItem onSelect={handleExportPdf} disabled={exportingPdf}>
                        {exportingPdf ? (
                          <Loader2 className="size-13 animate-spin text-rose-500" />
                        ) : (
                          <FileDown className="size-13 text-rose-500" />
                        )}
                        <span>{exportingPdf ? "Generating PDF…" : "PDF Report"}</span>
                      </UiSdkMenuItem>
                      <UiSdkMenuItem
                        onSelect={() =>
                          window.open(getExportHtmlUrl(run.id), "_blank", "noopener,noreferrer")
                        }
                      >
                        <FileText className="size-13 text-sky-500" />
                        <span>Interactive HTML</span>
                      </UiSdkMenuItem>
                      <UiSdkMenuItem
                        onSelect={() =>
                          window.open(getExportJsonUrl(run.id), "_blank", "noopener,noreferrer")
                        }
                      >
                        <FileCode className="size-13 text-violet-500" />
                        <span>Raw JSON</span>
                      </UiSdkMenuItem>
                      <UiSdkMenuItem
                        onSelect={() =>
                          window.open(getExportCsvUrl(run.id), "_blank", "noopener,noreferrer")
                        }
                      >
                        <FileSpreadsheet className="size-13 text-emerald-500" />
                        <span>Time-Series CSV</span>
                      </UiSdkMenuItem>
                      {onExportBundle && (
                        <>
                          <UiSdkMenuSeparator />
                          <UiSdkMenuItem onSelect={onExportBundle}>
                            <FileJson className="size-13 text-amber-500" />
                            <span>Project Bundle (redacted)</span>
                          </UiSdkMenuItem>
                        </>
                      )}
                    </UiSdkMenuContent>
                  </UiSdkMenu>
                )}

                <UiSdkTooltip delay={300}>
                  <UiSdkTooltipTrigger
                    render={
                      <button
                        type="button"
                        onClick={() => onSelectRun(null)}
                        aria-label="Return to ready view"
                        className="lt-toolbar-btn"
                      >
                        <Eraser className="size-12" />
                      </button>
                    }
                  />
                  <UiSdkTooltipContent side="bottom">Clear run view</UiSdkTooltipContent>
                </UiSdkTooltip>
              </div>
            )}
          </div>
        )}

        <div data-slot="stack">
          <TabsPanel
            value="overview"
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overflow-x-hidden"
          >
            {selectedRunId ? (
              <RunOverview
                detail={detail}
                chartSamples={chartSamples}
                monitorError={monitorError}
                now={now}
              />
            ) : (
              <ReadyCard {...props} />
            )}
          </TabsPanel>

          <TabsPanel
            value="aggregate"
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          >
            <AggregateReportView
              rows={traceData?.aggregate ?? []}
              loading={traceLoading}
              runName={run?.name}
              live={live}
            />
          </TabsPanel>

          <TabsPanel
            value="traces"
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          >
            <ResultsTreeView
              traceMode={traceData?.traceMode ?? "off"}
              traces={traceData?.traces ?? []}
              loading={traceLoading}
            />
          </TabsPanel>

          <TabsPanel
            value="extracted"
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          >
            {selectedRunId ? (
              <ExtractedView runId={selectedRunId} live={live} />
            ) : (
              <div className="flex h-full items-center justify-center text-caption text-secondary">
                Select a run to inspect extracted rows.
              </div>
            )}
          </TabsPanel>

          <TabsPanel
            value="output"
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          >
            <VirtualLogView detail={detail} isSelected={Boolean(selectedRunId)} />
          </TabsPanel>

          <TabsPanel
            value="compare"
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overflow-x-hidden"
          >
            <RunCompareView
              runs={runs}
              currentRun={run}
              currentSamples={samples}
              baselineRunId={baselineRunId}
              onSelectBaseline={setBaselineRunId}
            />
          </TabsPanel>

          <TabsPanel
            value="thresholds"
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overflow-x-hidden"
          >
            <ThresholdsTabView detail={detail} />
          </TabsPanel>

          {detail?.script && (
            <TabsPanel
              value="script"
              className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
            >
              <RunScriptSnapshot
                script={detail.script}
                runName={detail.run.name}
                onDiff={onDiffSnapshot}
                onReplay={() => onReplaySnapshot(detail)}
              />
            </TabsPanel>
          )}
        </div>
      </Tabs>
    </div>
  );
}

function ReadyCard({
  ready,
  traceMode,
  onTraceModeChange,
  slowThresholdMs,
  onSlowThresholdChange,
  launching,
  launchError,
  onRun,
  onOpenRunners,
  onOpenSchedules,
  onExportBundle,
}: RunPanelProps) {
  const rows: Array<[string, ReactNode]> = [
    [
      "Scenario",
      ready.scenarioPath ? (
        <code className="font-mono text-caption text-primary">{ready.scenarioPath}</code>
      ) : (
        <span className="text-secondary">No scenario open</span>
      ),
    ],
    [
      "Runner",
      ready.runnerName ? (
        <button
          type="button"
          onClick={onOpenRunners}
          className="cursor-pointer font-medium text-primary underline-offset-2 hover:underline"
        >
          {ready.runnerName}
        </button>
      ) : (
        <button
          type="button"
          onClick={onOpenRunners}
          className="cursor-pointer font-medium text-action underline-offset-2 hover:underline"
        >
          Configure runner…
        </button>
      ),
    ],
    ["Environment", ready.environmentName ?? "None"],
    ["Load profile", ready.profile?.summary ?? "—"],
  ];

  return (
    <div className="mx-auto flex w-full max-w-520 flex-col gap-14 p-16">
      <div className="flex items-start gap-10">
        <span className="flex size-32 shrink-0 items-center justify-center rounded-lg border border-line bg-subtle/60 text-sky-600 dark:text-sky-400">
          <Gauge className="size-15" />
        </span>
        <div className="flex flex-col gap-2">
          <span className="text-label-strong font-semibold text-primary">Ready to run</span>
          <span className="text-caption text-secondary">
            Runs k6 with your active environment variables &amp; encrypted secrets. Pop out to a new
            tab anytime for full-screen long-test monitoring.
          </span>
        </div>
      </div>

      <dl className="flex flex-col divide-y divide-line overflow-hidden rounded-lg border border-line bg-field">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-12 px-12 py-8">
            <dt className="shrink-0 text-caption text-secondary">{label}</dt>
            <dd className="min-w-0 truncate text-right text-caption font-medium text-primary">
              {value}
            </dd>
          </div>
        ))}
      </dl>

      {/* Capture Mode selector for View Results Tree & Aggregate Report */}
      <div className="flex flex-col gap-8 rounded-lg border border-line bg-field p-12">
        <div className="flex items-center justify-between gap-8">
          <span className="text-caption font-medium text-primary">Results Tree Capture</span>
          <span className="font-mono text-[11px] text-secondary">max 200 · 16 KB/body</span>
        </div>
        <div
          role="group"
          aria-label="Trace capture mode"
          className="grid grid-cols-3 gap-4 rounded-md border border-line bg-subtle/40 p-2"
        >
          {(
            [
              { id: "off", label: "Off", hint: "Max speed" },
              { id: "errors_slow", label: "Errors & Slow", hint: "Recommended" },
              { id: "debug", label: "Debug 1 VU", hint: "1 iteration" },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              aria-pressed={traceMode === opt.id}
              onClick={() => onTraceModeChange(opt.id)}
              className={cn(
                "flex cursor-pointer flex-col items-center rounded px-6 py-5 text-center transition-colors",
                traceMode === opt.id
                  ? "border border-line bg-canvas text-primary"
                  : "border border-transparent text-secondary hover:text-primary",
              )}
            >
              <span className="text-[11px] font-medium leading-tight">{opt.label}</span>
              <span className="text-[11px] opacity-70">{opt.hint}</span>
            </button>
          ))}
        </div>
        {traceMode === "errors_slow" && (
          <label className="flex items-center justify-between gap-8 text-caption text-secondary">
            <span>Slow request threshold (ms)</span>
            <input
              type="number"
              min={50}
              max={60000}
              step={50}
              value={slowThresholdMs}
              onChange={(e) => onSlowThresholdChange(Math.max(50, Number(e.target.value) || 1000))}
              className="h-24 w-80 rounded border border-line bg-canvas px-6 text-right font-mono text-[11px] text-primary focus:border-line-focus focus:outline-none"
            />
          </label>
        )}
      </div>

      {ready.problems.map((problem) => (
        <p
          key={problem}
          className="flex items-start gap-8 rounded-lg border border-amber-500/35 bg-amber-500/10 px-12 py-8 text-caption text-primary"
        >
          <AlertTriangle className="mt-1 size-13 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>{problem}</span>
        </p>
      ))}

      {launchError && (
        <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-12 py-8 text-caption text-rose-700 dark:text-rose-400">
          {launchError}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-8">
        <Button
          variant="run"
          size="sm"
          onClick={onRun}
          disabled={launching || !ready.scenarioPath}
          className="flex-1"
        >
          {launching ? <Loader2 className="size-13 animate-spin" /> : <Play className="size-13" />}
          {launching ? "Starting…" : "Run scenario"}
        </Button>
        {ready.scenarioPath && ready.runnerId && (
          <Button variant="outline" size="sm" onClick={onOpenSchedules} className="border-line">
            <CalendarClock className="size-13" /> Schedule
          </Button>
        )}
        {onExportBundle && (
          <Button variant="outline" size="sm" onClick={onExportBundle} className="border-line">
            <FileJson className="size-13" /> Export
          </Button>
        )}
      </div>

      <p className="text-center text-caption text-secondary">
        <kbd className="rounded border border-line bg-subtle px-5 py-1 font-mono">Ctrl+Enter</kbd>{" "}
        Run · <kbd className="rounded border border-line bg-subtle px-5 py-1 font-mono">Ctrl+P</kbd>{" "}
        Quick Open ·{" "}
        <kbd className="rounded border border-line bg-subtle px-5 py-1 font-mono">Ctrl+\</kbd> Split
      </p>
    </div>
  );
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

function RunOverview({
  detail,
  chartSamples,
  monitorError,
  now,
}: {
  detail: RunDetailResponse | null;
  chartSamples: SampleView[];
  monitorError: string | null;
  now: number;
}) {
  const run = detail?.run;
  if (!run) {
    return (
      <div className="flex flex-1 items-center justify-center gap-8 p-24 text-caption text-secondary">
        {monitorError ?? (
          <>
            <Loader2 className="size-14 animate-spin" /> Connecting to the run…
          </>
        )}
      </div>
    );
  }

  const live = isLive(run.state);
  const latest = chartSamples[chartSamples.length - 1] ?? run.latest;
  const started = run.startedAt ?? run.createdAt;
  const ended = run.finishedAt ?? now;
  const elapsed = Math.max(0, ended - started);
  const total = run.durationSeconds * 1000;
  const progress = Math.min(100, (elapsed / Math.max(1, total)) * 100);
  const errorPct = latest ? latest.failedRate * 100 : 0;
  const ms = (v: number | null | undefined) =>
    v == null ? "—" : `${v.toFixed(v < 10 ? 1 : 0)} ms`;

  return (
    <div className="flex flex-col gap-12 p-12">
      <div className="flex flex-col gap-8 rounded-lg border border-line bg-field p-12">
        <div className="flex items-start justify-between gap-8">
          <div className="flex min-w-0 flex-col gap-2">
            <span
              className="truncate text-label-strong font-semibold text-primary"
              title={run.name}
            >
              {run.name}
            </span>
            <span className="truncate text-caption text-secondary">
              {run.runnerName ?? "Runner"} · {run.createdByName ?? "you"} ·{" "}
              {formatWhen(run.createdAt)}
            </span>
          </div>
          <RunStateBadge run={run} />
        </div>

        <Progress
          value={live ? progress : 100}
          className={cn(
            "h-5 border border-line/60 bg-subtle",
            run.state === "failed" || run.state === "lost" || run.thresholdsFailed
              ? "[&>div]:bg-rose-500"
              : live
                ? "[&>div]:bg-emerald-500"
                : "[&>div]:bg-sky-500",
          )}
        />

        <div className="flex justify-between font-mono text-caption text-secondary">
          <span>{formatElapsed(elapsed)} elapsed</span>
          <span>
            {live
              ? `${formatSeconds(Math.max(0, (total - elapsed) / 1000))} remaining`
              : `${formatSeconds(run.durationSeconds)} target`}
          </span>
        </div>
      </div>

      {run.errorMessage && (
        <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-12 py-8 text-caption text-rose-700 dark:text-rose-400">
          {run.errorMessage}
        </p>
      )}

      <div className="grid grid-cols-2 gap-8 xl:grid-cols-4">
        <Kpi
          icon={<Activity className="size-12 text-sky-500" />}
          label="Throughput"
          value={latest ? `${latest.rps.toFixed(1)}/s` : "—"}
          sub={`${(latest?.requests ?? 0).toLocaleString()} requests`}
        />
        <Kpi
          icon={<Users className="size-12 text-violet-500" />}
          label="Virtual users"
          value={String(latest?.vus ?? 0)}
          sub={`of ${run.vus} declared`}
        />
        <Kpi
          icon={<Gauge className="size-12 text-amber-500" />}
          label="p95 latency"
          value={ms(latest?.p95Ms)}
          sub={`p50 ${ms(latest?.p50Ms)} · p99 ${ms(latest?.p99Ms)}`}
        />
        <Kpi
          icon={
            errorPct > 1 ? (
              <XCircle className="size-12 text-rose-500" />
            ) : (
              <CheckCircle2 className="size-12 text-emerald-500" />
            )
          }
          label="Errors"
          value={`${errorPct.toFixed(2)}%`}
          sub={`${formatBytes(latest?.dataReceived)} received`}
          tone={errorPct > 1 ? "bad" : "default"}
        />
      </div>

      <ChartBlock title="Throughput & Virtual Users">
        <UPlotChart kind="traffic" samples={chartSamples} startedAt={run.startedAt} height={140} />
      </ChartBlock>
      <ChartBlock title="Response Latency Percentiles">
        <UPlotChart kind="latency" samples={chartSamples} startedAt={run.startedAt} height={140} />
      </ChartBlock>
      <ChartBlock title="Error Rate">
        <UPlotChart kind="errors" samples={chartSamples} startedAt={run.startedAt} height={95} />
      </ChartBlock>

      <SummaryChecks detail={detail} />
    </div>
  );
}

function Kpi({
  icon,
  label,
  value,
  sub,
  tone = "default",
}: {
  icon: ReactNode;
  label: string;
  value: string;
  sub: string;
  tone?: "default" | "bad";
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-3 rounded-lg border border-line bg-field px-12 py-10",
        tone === "bad" && "border-rose-500/35 bg-rose-500/6",
      )}
    >
      <span className="flex items-center gap-6 text-caption text-secondary">
        {icon}
        <span className="truncate">{label}</span>
      </span>
      <span
        className={cn(
          "font-mono text-[15px] leading-tight tabular-nums",
          tone === "bad"
            ? "font-bold text-rose-600 dark:text-rose-400"
            : "font-semibold text-primary",
        )}
      >
        {value}
      </span>
      <span className="truncate text-footer text-secondary">{sub}</span>
    </div>
  );
}

function ChartBlock({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-field">
      <div className="flex items-center justify-between border-b border-line bg-subtle/25 px-10 py-6">
        <span className="text-caption font-semibold text-primary">{title}</span>
      </div>
      <div className="pb-6">{children}</div>
    </section>
  );
}

interface ThresholdRow {
  metric: string;
  expression: string;
  ok: boolean;
}

interface CheckRow {
  name: string;
  passes: number;
  fails: number;
}

function readSummary(detail: RunDetailResponse | null): {
  thresholds: ThresholdRow[];
  checks: CheckRow[];
} {
  const summary = detail?.summary as
    | {
        metrics?: Record<string, { thresholds?: Record<string, boolean> }>;
        root_group?: {
          checks?: Record<string, { name?: string; passes?: number; fails?: number }>;
        };
      }
    | null
    | undefined;
  if (!summary) return { thresholds: [], checks: [] };
  const thresholds: ThresholdRow[] = [];
  for (const [metric, data] of Object.entries(summary.metrics ?? {})) {
    for (const [expression, crossed] of Object.entries(data.thresholds ?? {})) {
      thresholds.push({ metric, expression, ok: !crossed });
    }
  }
  const checks = Object.values(summary.root_group?.checks ?? {}).map((c) => ({
    name: c.name ?? "check",
    passes: c.passes ?? 0,
    fails: c.fails ?? 0,
  }));
  return { thresholds, checks };
}

function SummaryChecks({ detail }: { detail: RunDetailResponse | null }) {
  const { thresholds, checks } = useMemo(() => readSummary(detail), [detail]);
  if (!thresholds.length && !checks.length) return null;

  return (
    <div className="flex flex-col gap-10">
      {thresholds.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-line bg-field">
          <div className="border-b border-line bg-subtle/30 px-10 py-6 text-eyebrow uppercase tracking-wider text-secondary">
            Thresholds ({thresholds.filter((t) => t.ok).length}/{thresholds.length})
          </div>
          <Table className="table-fixed border-collapse">
            <TableBody>
              {thresholds.map((t) => (
                <TableRow key={`${t.metric}-${t.expression}`} className="h-28 border-b border-line">
                  <TableCell className="w-28 border-r border-line px-8 py-0 text-center">
                    {t.ok ? (
                      <CheckCircle2 className="inline size-13 text-emerald-500" />
                    ) : (
                      <XCircle className="inline size-13 text-rose-500" />
                    )}
                  </TableCell>
                  <TableCell className="truncate border-r border-line px-10 py-4 font-mono text-caption text-primary">
                    {t.metric}
                  </TableCell>
                  <TableCell className="px-10 py-4 text-right font-mono text-caption text-secondary">
                    {t.expression}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {checks.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-line bg-field">
          <div className="border-b border-line bg-subtle/30 px-10 py-6 text-eyebrow uppercase tracking-wider text-secondary">
            Checks ({checks.filter((c) => c.fails === 0).length}/{checks.length})
          </div>
          <Table className="table-fixed border-collapse">
            <TableBody>
              {checks.map((c) => {
                const total = c.passes + c.fails;
                const rate = total ? (c.passes / total) * 100 : 100;
                return (
                  <TableRow key={c.name} className="h-28 border-b border-line">
                    <TableCell className="w-28 border-r border-line px-8 py-0 text-center">
                      {c.fails === 0 ? (
                        <CheckCircle2 className="inline size-13 text-emerald-500" />
                      ) : (
                        <XCircle className="inline size-13 text-rose-500" />
                      )}
                    </TableCell>
                    <TableCell className="truncate border-r border-line px-10 py-4 text-caption text-primary">
                      {c.name}
                    </TableCell>
                    <TableCell className="w-80 px-10 py-4 text-right font-mono text-caption text-secondary">
                      {rate.toFixed(rate === 100 ? 0 : 2)}%
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

function ThresholdsTabView({ detail }: { detail: RunDetailResponse | null }) {
  const { thresholds, checks } = useMemo(() => readSummary(detail), [detail]);
  if (!detail) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-6 p-24 text-center text-caption text-secondary">
        <CheckCircle2 className="size-18 text-secondary/50" />
        <span>Select or execute a run to inspect thresholds and check assertions.</span>
      </div>
    );
  }
  if (!thresholds.length && !checks.length) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-6 p-24 text-center text-caption text-secondary">
        <CheckCircle2 className="size-18 text-secondary/50" />
        <span>No thresholds or check assertions recorded for this run yet.</span>
      </div>
    );
  }
  return (
    <div className="p-12">
      <SummaryChecks detail={detail} />
    </div>
  );
}

function RunScriptSnapshot({
  script,
  runName,
  onDiff,
  onReplay,
}: {
  script: string;
  runName: string;
  onDiff: () => void;
  onReplay: () => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      <div className="flex h-28 shrink-0 items-center justify-between gap-8 border-b border-line bg-subtle/25 px-12 text-caption">
        <span className="truncate font-mono text-secondary">Snapshot · {runName}</span>
        <div className="flex shrink-0 items-center gap-4">
          <Button variant="outline" size="xs" className="h-22 border-line" onClick={onDiff}>
            <GitCompareArrows className="size-11" /> Diff vs editor
          </Button>
          <Button variant="outline" size="xs" className="h-22 border-line" onClick={onReplay}>
            <RotateCcw className="size-11" /> Replay
          </Button>
          <Button
            variant="outline"
            size="xs"
            className="h-22 border-line"
            onClick={async () => {
              await navigator.clipboard.writeText(script);
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1200);
            }}
          >
            {copied ? <Check className="size-11 text-emerald-500" /> : <Copy className="size-11" />}
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
      </div>
      <pre className="min-h-0 flex-1 overflow-auto p-12 font-mono text-[12px] leading-relaxed text-primary">
        {script}
      </pre>
    </div>
  );
}
