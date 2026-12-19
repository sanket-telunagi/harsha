import { Tabs, TabsIndicator, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  Download,
  Eraser,
  FileCode,
  FileDown,
  FileSpreadsheet,
  FileText,
  Gauge,
  Loader2,
  Play,
  RotateCcw,
  Search,
  Server,
  Square,
  Terminal,
  Users,
  WrapText,
  X,
  XCircle,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "@/components/ui/toast";
import {
  UiSdkMenu,
  UiSdkMenuContent,
  UiSdkMenuItem,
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
import { cn } from "@/lib/utils";
import { formatBytes } from "../../../lib/format";
import {
  getExportCsvUrl,
  getExportHtmlUrl,
  getExportJsonUrl,
  type RunDetailResponse,
  type RunView,
  type SampleView,
} from "../api";
import { formatSeconds, type LoadProfile } from "../k6-options";
import { errorMessage, formatElapsed, formatWhen, isLive, RunStateBadge } from "./run-status";
import { UPlotChart } from "./uplot-chart";

export type RunPanelTab = "overview" | "output" | "thresholds" | "script";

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
  samples: SampleView[];
  monitorError: string | null;
  ready: ReadyInfo;
  launching: boolean;
  launchError: string | null;
  onRun: () => void;
  onStop: (run: RunView) => Promise<void>;
  onOpenRunners: () => void;
  onOpenSchedules: () => void;
}

export function RunPanel(props: RunPanelProps) {
  const {
    tab,
    onTabChange,
    selectedRunId,
    onSelectRun,
    detail,
    samples,
    monitorError,
    launching,
    onRun,
    onStop,
  } = props;

  const [stopping, setStopping] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  const run = detail?.run ?? null;
  const live = run ? isLive(run.state) : false;
  const now = useNow(live);

  const { thresholds, checks } = useMemo(() => readSummary(detail), [detail]);
  const passedThresholds = thresholds.filter((t) => t.ok).length;
  const passedChecks = checks.filter((c) => c.fails === 0).length;
  const totalRules = thresholds.length + checks.length;
  const passedRules = passedThresholds + passedChecks;
  const hasRuleFailure = totalRules > 0 && passedRules < totalRules;

  const logLinesCount = useMemo(() => {
    const raw = [detail?.run.errorMessage, detail?.logTail].filter(Boolean).join("\n\n");
    return raw ? raw.split(/\r?\n/).length : 0;
  }, [detail?.run.errorMessage, detail?.logTail]);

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
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-canvas">
      <Tabs
        value={tab}
        onValueChange={(v) => {
          if (v) onTabChange(v as RunPanelTab);
        }}
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      >
        {/* Tab Strip matching API Client ResponseViewer */}
        <div className={cn(PANEL_TAB_BAR_CLASS, "relative z-20 overflow-visible")}>
          <TabsList
            aria-label="Execution and telemetry sections"
            className="relative flex h-full w-auto shrink-0 items-center gap-12 overflow-x-auto no-scrollbar"
          >
            <TabsTab value="overview" className={PANEL_TAB_CLASS}>
              <span>Overview</span>
              {live && <span className="loadtest-pulse size-6 rounded-full bg-emerald-500" />}
            </TabsTab>
            <TabsTab value="output" data-tab="loadtest-output" className={PANEL_TAB_CLASS}>
              <span>Output</span>
              {live ? (
                <span className="loadtest-pulse size-6 rounded-full bg-emerald-500" />
              ) : logLinesCount > 0 ? (
                <span className="inline-flex h-15 min-w-15 items-center justify-center rounded-full border border-line bg-subtle px-5 font-mono text-[10px] tabular-nums text-secondary leading-none">
                  {logLinesCount}
                </span>
              ) : null}
            </TabsTab>
            <TabsTab value="thresholds" className={PANEL_TAB_CLASS}>
              <span>Thresholds</span>
              {totalRules > 0 && (
                <span
                  className={cn(
                    "inline-flex items-center rounded border px-5 py-1 font-mono text-[10.5px] font-semibold tabular-nums leading-none",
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
                <span>Run Script</span>
              </TabsTab>
            )}
            <TabsIndicator className={TAB_INDICATOR_CLASS} />
          </TabsList>

          {run && !live && (
            <UiSdkMenu>
              <div className="inline-flex h-24 shrink-0 items-center overflow-hidden rounded-md border border-line bg-canvas shadow-2xs">
                <button
                  type="button"
                  onClick={handleExportPdf}
                  disabled={exportingPdf}
                  className="inline-flex h-24 cursor-pointer items-center gap-5 border-r border-line px-8 text-[11px] font-medium leading-none text-primary transition-colors hover:bg-subtle disabled:opacity-50"
                >
                  {exportingPdf ? (
                    <Loader2 className="size-11 animate-spin" />
                  ) : (
                    <Download className="size-11 text-secondary" />
                  )}
                  <span>Export</span>
                </button>
                <UiSdkMenuTrigger
                  aria-label="Export run formats"
                  className="flex h-24 w-22 items-center justify-center text-secondary transition-colors hover:bg-subtle hover:text-primary"
                >
                  <ChevronDown className="size-11" />
                </UiSdkMenuTrigger>
              </div>
              <UiSdkMenuContent align="end" sideOffset={6} className="w-190 text-caption font-sans">
                <UiSdkMenuItem onSelect={handleExportPdf} disabled={exportingPdf}>
                  {exportingPdf ? (
                    <Loader2 className="size-13 animate-spin text-[#ef4444]" />
                  ) : (
                    <FileDown className="size-13 text-[#ef4444]" />
                  )}
                  <span>{exportingPdf ? "Generating PDF…" : "PDF Document"}</span>
                </UiSdkMenuItem>
                <UiSdkMenuItem
                  onSelect={() =>
                    window.open(getExportHtmlUrl(run.id), "_blank", "noopener,noreferrer")
                  }
                >
                  <FileText className="size-13 text-[#38bdf8]" />
                  <span>Interactive HTML</span>
                </UiSdkMenuItem>
                <UiSdkMenuItem
                  onSelect={() =>
                    window.open(getExportJsonUrl(run.id), "_blank", "noopener,noreferrer")
                  }
                >
                  <FileCode className="size-13 text-[#a855f7]" />
                  <span>Raw JSON</span>
                </UiSdkMenuItem>
                <UiSdkMenuItem
                  onSelect={() =>
                    window.open(getExportCsvUrl(run.id), "_blank", "noopener,noreferrer")
                  }
                >
                  <FileSpreadsheet className="size-13 text-[#22c55e]" />
                  <span>Time-Series CSV</span>
                </UiSdkMenuItem>
              </UiSdkMenuContent>
            </UiSdkMenu>
          )}
        </div>

        {/* Sub-header Status & Telemetry Strip matching ResponseViewer */}
        {selectedRunId && (
          <div className="flex h-28 shrink-0 items-center gap-10 overflow-x-auto border-b border-line bg-canvas px-10 text-caption no-scrollbar">
            {run ? (
              <>
                <RunStateBadge run={run} className="!py-0.5 !px-6 font-mono text-[10.5px]" />
                <span className="inline-flex shrink-0 items-center gap-4 text-secondary">
                  <Clock className="size-11" />
                  <span className="font-mono tabular-nums text-primary">
                    {formatElapsed(elapsed)}
                  </span>
                  <span className="text-secondary/60">/</span>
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
              </>
            ) : (
              <span className="inline-flex items-center gap-6 text-secondary">
                <Loader2 className="size-12 animate-spin" />
                <span>{monitorError ?? "Connecting to run…"}</span>
              </span>
            )}

            <div className="flex-1 min-w-8" />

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

                {!live && (
                  <UiSdkTooltip delay={300}>
                    <UiSdkTooltipTrigger
                      render={
                        <button
                          type="button"
                          onClick={onRun}
                          disabled={launching}
                          aria-label="Run scenario again"
                          className="inline-flex h-22 cursor-pointer items-center gap-4 rounded-control border border-line bg-canvas px-8 text-[11px] font-medium text-primary transition-colors hover:bg-subtle disabled:opacity-50"
                        >
                          <RotateCcw className="size-11 text-secondary" />
                          <span>Re-run</span>
                        </button>
                      }
                    />
                    <UiSdkTooltipContent side="bottom">Run scenario again</UiSdkTooltipContent>
                  </UiSdkTooltip>
                )}

                <UiSdkTooltip delay={300}>
                  <UiSdkTooltipTrigger
                    render={
                      <button
                        type="button"
                        onClick={() => onSelectRun(null)}
                        aria-label="Clear run view"
                        className="flex size-22 cursor-pointer items-center justify-center rounded-control text-secondary transition-colors hover:bg-subtle hover:text-primary"
                      >
                        <Eraser className="size-12" />
                      </button>
                    }
                  />
                  <UiSdkTooltipContent side="bottom">Return to Ready view</UiSdkTooltipContent>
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
                samples={samples}
                monitorError={monitorError}
                now={now}
              />
            ) : (
              <ReadyCard {...props} />
            )}
          </TabsPanel>

          <TabsPanel
            value="output"
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          >
            <OutputView detail={detail} isSelected={Boolean(selectedRunId)} />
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
              <RunScriptSnapshot script={detail.script} runName={detail.run.name} />
            </TabsPanel>
          )}
        </div>
      </Tabs>
    </div>
  );
}

function ReadyCard({
  ready,
  launching,
  launchError,
  onRun,
  onOpenRunners,
  onOpenSchedules,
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
          title="Configure runners"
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
        <span className="flex size-32 shrink-0 items-center justify-center rounded-lg border border-line bg-subtle/60 text-primary">
          <Gauge className="size-15" />
        </span>
        <div className="flex flex-col gap-2">
          <span className="text-label-strong font-semibold text-primary">Ready to run</span>
          <span className="text-caption text-secondary">
            Runs k6 on the selected runner with your active environment variables and encrypted
            secrets. Live charts and logs stream directly here.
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

      {ready.problems.map((problem) => (
        <p
          key={problem}
          className="flex items-start gap-8 rounded-lg border border-[#f59e0b]/40 bg-[#f59e0b]/10 px-12 py-8 text-caption text-primary"
        >
          <AlertTriangle className="mt-1 size-13 shrink-0 text-[#d97706]" />
          <span>{problem}</span>
        </p>
      ))}

      {launchError && (
        <p className="rounded-lg border border-[#B42318]/30 bg-[#B42318]/10 px-12 py-8 text-caption text-[#B42318] dark:text-rose-400">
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
      </div>

      <p className="text-center text-caption text-secondary">
        Tip:{" "}
        <kbd className="rounded border border-line bg-subtle px-5 py-1 font-mono">Ctrl+Enter</kbd>{" "}
        runs the active scenario from the editor.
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
  samples,
  monitorError,
  now,
}: {
  detail: RunDetailResponse | null;
  samples: SampleView[];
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
  const latest = samples[samples.length - 1] ?? run.latest;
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
      {/* Run header & progress card (1px border) */}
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
              ? "[&>div]:bg-[#ef4444]"
              : live
                ? "[&>div]:bg-[#16a34a]"
                : "[&>div]:bg-secondary",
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
        <p className="rounded-lg border border-[#B42318]/30 bg-[#B42318]/10 px-12 py-8 text-caption text-[#B42318] dark:text-rose-400">
          {run.errorMessage}
        </p>
      )}

      {/* 4 KPI Cards with crisp 1px borders */}
      <div className="grid grid-cols-2 gap-8 xl:grid-cols-4">
        <Kpi
          icon={<Activity className="size-12" />}
          label="Throughput"
          value={latest ? `${latest.rps.toFixed(1)}/s` : "—"}
          sub={`${(latest?.requests ?? 0).toLocaleString()} requests`}
        />
        <Kpi
          icon={<Users className="size-12" />}
          label="Virtual users"
          value={String(latest?.vus ?? 0)}
          sub={`of ${run.vus} declared`}
        />
        <Kpi
          icon={<Gauge className="size-12" />}
          label="p95 latency"
          value={ms(latest?.p95Ms)}
          sub={`p50 ${ms(latest?.p50Ms)} · p99 ${ms(latest?.p99Ms)}`}
        />
        <Kpi
          icon={
            errorPct > 1 ? <XCircle className="size-12" /> : <CheckCircle2 className="size-12" />
          }
          label="Errors"
          value={`${errorPct.toFixed(2)}%`}
          sub={`${formatBytes(latest?.dataReceived)} received`}
          tone={errorPct > 1 ? "bad" : "default"}
        />
      </div>

      <ChartBlock title="Throughput & Virtual Users">
        <UPlotChart kind="traffic" samples={samples} startedAt={run.startedAt} height={135} />
      </ChartBlock>
      <ChartBlock title="Response Latency Percentiles">
        <UPlotChart kind="latency" samples={samples} startedAt={run.startedAt} height={135} />
      </ChartBlock>
      <ChartBlock title="Error Rate">
        <UPlotChart kind="errors" samples={samples} startedAt={run.startedAt} height={95} />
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
        "flex min-w-0 flex-col gap-3 rounded-lg border border-line bg-field px-12 py-10 transition-colors hover:border-line-focus/50",
        tone === "bad" && "pastel-pill-blush border-pastel-blush-border",
      )}
    >
      <span className="flex items-center gap-6 text-caption text-secondary">
        {icon}
        <span className="truncate">{label}</span>
      </span>
      <span
        className={cn(
          "font-mono text-[15px] leading-tight tabular-nums",
          tone === "bad" ? "text-pastel-blush-text font-bold" : "text-primary font-semibold",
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
                      <CheckCircle2 className="inline size-13 text-[#16a34a]" />
                    ) : (
                      <XCircle className="inline size-13 text-[#ef4444]" />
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
                        <CheckCircle2 className="inline size-13 text-[#16a34a]" />
                      ) : (
                        <XCircle className="inline size-13 text-[#ef4444]" />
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
        <span>Select or execute a run to inspect k6 thresholds and check assertions.</span>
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

function RunScriptSnapshot({ script, runName }: { script: string; runName: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      <div className="flex h-28 shrink-0 items-center justify-between border-b border-line bg-subtle/25 px-12 text-caption">
        <span className="truncate font-mono text-secondary">Snapshot · {runName}</span>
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
      <pre className="min-h-0 flex-1 overflow-auto p-12 font-mono text-[12px] leading-relaxed text-primary">
        {script}
      </pre>
    </div>
  );
}

function lineStyle(line: string): string {
  if (line.includes("✓") || line.includes("[OK]") || line.includes("passes")) {
    return "text-emerald-400 font-medium";
  }
  if (
    line.includes("✗") ||
    line.includes("FAIL") ||
    line.includes("ERRO") ||
    line.toLowerCase().includes("threshold failed")
  ) {
    return "text-rose-400 font-semibold";
  }
  if (line.includes("WARN") || line.includes("warning")) {
    return "text-amber-400";
  }
  if (
    line.startsWith("running") ||
    line.startsWith("execution:") ||
    line.startsWith("scenarios:") ||
    line.includes("k6.io")
  ) {
    return "text-sky-300 font-medium";
  }
  return "text-slate-300";
}

function OutputView({
  detail,
  isSelected,
}: {
  detail: RunDetailResponse | null;
  isSelected: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);
  const [filter, setFilter] = useState("");
  const [wrap, setWrap] = useState(true);
  const [autoScroll, setAutoScroll] = useState(true);
  const [isScrolledUp, setIsScrolledUp] = useState(false);

  const rawText = [detail?.run.errorMessage, detail?.logTail].filter(Boolean).join("\n\n");
  const live = detail ? isLive(detail.run.state) : false;

  const lines = useMemo(() => {
    if (!rawText) return [];
    return rawText.split(/\r?\n/);
  }, [rawText]);

  const filteredLines = useMemo(() => {
    if (!filter.trim()) return lines;
    const lower = filter.toLowerCase();
    return lines.filter((l) => l.toLowerCase().includes(lower));
  }, [lines, filter]);

  useEffect(() => {
    if (!autoScroll) return;
    const el = containerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [rawText, autoScroll]);

  const onScroll = () => {
    const el = containerRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distance > 35) {
      if (autoScroll) setAutoScroll(false);
      setIsScrolledUp(true);
    } else {
      setIsScrolledUp(false);
    }
  };

  const jumpToBottom = () => {
    const el = containerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
      setAutoScroll(true);
      setIsScrolledUp(false);
    }
  };

  if (!detail) {
    if (isSelected) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-8 text-caption text-secondary">
          <Loader2 className="size-16 animate-spin text-primary" />
          <span>Connecting to live run stream…</span>
        </div>
      );
    }
    return (
      <div className="flex h-full flex-col items-center justify-center gap-6 p-24 text-center text-caption text-secondary">
        <Terminal className="size-18 text-secondary/50" />
        <span>Select or start a run to view real-time k6 output.</span>
      </div>
    );
  }

  return (
    <div className="loadtest-terminal relative flex h-full min-h-0 flex-col bg-[#090d16] text-[#e2e8f0]">
      {/* Terminal Top Control Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-8 border-b border-white/10 bg-[#0d131f] px-10 py-6 text-caption">
        <div className="flex items-center gap-8">
          {live ? (
            <span className="flex items-center gap-5 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-8 py-2 text-[10px] font-semibold text-emerald-400">
              <span className="loadtest-pulse size-6 rounded-full bg-emerald-500" />
              STREAMING LIVE
            </span>
          ) : detail.run.state === "completed" ? (
            <span className="rounded-full border border-blue-500/30 bg-blue-500/15 px-8 py-2 text-[10px] font-semibold text-blue-400">
              FINISHED
            </span>
          ) : (
            <span className="rounded-full border border-rose-500/30 bg-rose-500/15 px-8 py-2 text-[10px] font-semibold text-rose-400">
              {detail.run.state.toUpperCase()}
            </span>
          )}

          <span className="text-[11px] text-slate-400">
            {lines.length} lines {filter && `(${filteredLines.length} matched)`}
          </span>
        </div>

        <div className="flex items-center gap-6">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-6 size-11 text-slate-400" />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter log..."
              className="h-22 w-120 rounded border border-white/15 bg-white/5 pl-20 pr-18 text-[11px] text-slate-200 placeholder:text-slate-500 focus:border-blue-400 focus:outline-none"
            />
            {filter && (
              <button
                type="button"
                onClick={() => setFilter("")}
                className="absolute right-4 cursor-pointer text-slate-400 hover:text-white"
              >
                <X className="size-10" />
              </button>
            )}
          </div>

          <Button
            variant="ghost"
            size="xs"
            onClick={() => setWrap((w) => !w)}
            className={cn(
              "h-22 border border-transparent px-6 text-[10px] text-slate-300 hover:bg-white/10 hover:text-white",
              wrap && "border-white/15 bg-white/10 font-medium text-white",
            )}
            title="Toggle word wrap"
          >
            <WrapText className="size-11" /> Wrap
          </Button>

          <Button
            variant="ghost"
            size="xs"
            onClick={() => {
              if (!autoScroll) jumpToBottom();
              else setAutoScroll(false);
            }}
            className={cn(
              "h-22 border border-transparent px-6 text-[10px] text-slate-300 hover:bg-white/10 hover:text-white",
              autoScroll && "border-emerald-500/30 bg-emerald-500/20 font-medium text-emerald-300",
            )}
            title="Auto-scroll on incoming output"
          >
            <ArrowDown className="size-11" /> Auto-scroll
          </Button>

          {rawText && (
            <Button
              variant="outline"
              size="xs"
              className="h-22 border-white/15 bg-white/5 px-8 text-[10px] text-slate-200 hover:bg-white/10 hover:text-white"
              onClick={async () => {
                await navigator.clipboard.writeText(rawText);
                setCopied(true);
                toast.success("Copied output to clipboard");
                window.setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? (
                <>
                  <Check className="size-11 text-emerald-400" /> Copied
                </>
              ) : (
                <>
                  <Copy className="size-11" /> Copy
                </>
              )}
            </Button>
          )}
        </div>
      </div>

      {/* Terminal Output Area */}
      <div
        ref={containerRef}
        onScroll={onScroll}
        className={cn(
          "relative flex-1 overflow-auto px-12 py-10 font-mono text-[11px] leading-relaxed",
          wrap ? "whitespace-pre-wrap break-all" : "whitespace-pre",
        )}
      >
        {filteredLines.length > 0 ? (
          filteredLines.map((line, idx) => (
            <div key={idx} className={cn("hover:bg-white/[0.04]", lineStyle(line))}>
              {line || "\u00A0"}
            </div>
          ))
        ) : (
          <div className="flex h-full items-center justify-center text-slate-500">
            {filter
              ? `No logs matching "${filter}"`
              : live
                ? "Connecting to runner and waiting for initial k6 output…"
                : "No output captured for this run."}
          </div>
        )}

        {isScrolledUp && (
          <button
            type="button"
            onClick={jumpToBottom}
            className="absolute bottom-12 right-16 flex cursor-pointer items-center gap-5 rounded-full border border-blue-400/40 bg-blue-600/90 px-10 py-4 text-[10px] font-semibold text-white shadow-lg backdrop-blur-sm transition-all hover:bg-blue-500"
          >
            <ArrowDown className="size-11" />
            Resume Auto-scroll
          </button>
        )}
      </div>
    </div>
  );
}
