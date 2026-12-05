import {
  Activity,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  Clock,
  Download,
  FileCode,
  FileDown,
  FileSpreadsheet,
  FileText,
  Gauge,
  History,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  Square,
  Trash2,
  Users,
  XCircle,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import {
  UiSdkMenu,
  UiSdkMenuContent,
  UiSdkMenuItem,
  UiSdkMenuTrigger,
} from "@/components/ui-sdk/menu";
import {
  UiSdkTabs,
  UiSdkTabsIndicator,
  UiSdkTabsList,
  UiSdkTabsTab,
} from "@/components/ui-sdk/tabs";
import { cn } from "@/lib/utils";
import { formatBytes } from "../../../lib/format";
import {
  type CreateScheduleRequest,
  getExportCsvUrl,
  getExportHtmlUrl,
  getExportJsonUrl,
  type RunDetailResponse,
  type RunView,
  type SampleView,
  type ScheduleView,
} from "../api";
import { formatSeconds, type LoadProfile } from "../k6-options";
import { errorMessage, formatElapsed, formatWhen, isLive, RunStateBadge } from "./run-status";
import { UPlotChart } from "./uplot-chart";

export type RunPanelTab = "run" | "history" | "schedules";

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
  schedules: ScheduleView[];
  schedulesLoading?: boolean;
  activeScript?: string;
  onCreateSchedule: (data: Omit<CreateScheduleRequest, "runnerId" | "script" | "vus" | "durationSeconds">) => Promise<void>;
  onToggleSchedule: (id: string, enabled: boolean) => Promise<void>;
  onDeleteSchedule: (id: string) => Promise<void>;
}

const TAB_CLASS =
  "relative inline-flex h-34 shrink-0 cursor-pointer select-none items-center gap-6 whitespace-nowrap px-4 font-sans text-label font-medium text-secondary outline-none transition-colors hover:text-primary data-[selected]:font-semibold data-[selected]:text-primary";

export function RunPanel(props: RunPanelProps) {
  const { tab, onTabChange, runs, schedules } = props;
  const liveCount = runs.filter((r) => isLive(r.state)).length;
  const enabledSchedules = schedules.filter((s) => s.enabled).length;

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-canvas">
      <div className="shrink-0 border-b border-line px-12 pt-4">
        <UiSdkTabs
          value={tab}
          onValueChange={(v) => {
            if (v) onTabChange(v as RunPanelTab);
          }}
        >
          <UiSdkTabsList className="relative flex h-34 items-center gap-14 overflow-x-auto no-scrollbar">
            <UiSdkTabsTab value="run" className={TAB_CLASS}>
              <Activity className="size-13 shrink-0" />
              <span>Execution</span>
              {liveCount > 0 && <span className="loadtest-pulse size-6 rounded-full bg-[#16a34a]" />}
            </UiSdkTabsTab>
            <UiSdkTabsTab value="history" className={TAB_CLASS}>
              <History className="size-13 shrink-0" />
              <span>History</span>
              <span className="text-caption text-secondary">{runs.length}</span>
            </UiSdkTabsTab>
            <UiSdkTabsTab value="schedules" className={TAB_CLASS}>
              <CalendarClock className="size-13 shrink-0" />
              <span>Schedules</span>
              {enabledSchedules > 0 && (
                <span className="rounded-full bg-primary/10 px-6 py-1 text-[10px] font-mono text-primary">
                  {enabledSchedules}
                </span>
              )}
            </UiSdkTabsTab>
            <UiSdkTabsIndicator className="absolute bottom-0 left-0 h-[2px] bg-action transition-all duration-150" />
          </UiSdkTabsList>
        </UiSdkTabs>
      </div>

      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden">
        {tab === "history" ? (
          <RunHistory {...props} />
        ) : tab === "schedules" ? (
          <SchedulesView {...props} />
        ) : props.selectedRunId ? (
          <RunDetail {...props} />
        ) : (
          <ReadyCard {...props} />
        )}
      </div>
    </div>
  );
}

function ReadyCard({
  ready,
  launching,
  launchError,
  onRun,
  onOpenRunners,
  onTabChange,
}: RunPanelProps) {
  const rows: Array<[string, ReactNode]> = [
    [
      "Scenario",
      ready.scenarioPath ? <code className="font-mono">{ready.scenarioPath}</code> : "—",
    ],
    [
      "Runner",
      ready.runnerName ? (
        <button
          type="button"
          onClick={onOpenRunners}
          className="text-primary underline-offset-2 hover:underline cursor-pointer"
          title="Configure runners"
        >
          {ready.runnerName}
        </button>
      ) : (
        <button
          type="button"
          onClick={onOpenRunners}
          className="text-action underline-offset-2 hover:underline cursor-pointer"
        >
          Configure runner…
        </button>
      ),
    ],
    ["Environment", ready.environmentName ?? "None"],
    ["Load", ready.profile?.summary ?? "—"],
  ];

  return (
    <div className="flex flex-col gap-16 p-16">
      <div className="flex flex-col gap-4">
        <span className="text-label-strong text-primary">Ready to run</span>
        <span className="text-caption text-secondary">
          The scenario runs on the runner with the environment&apos;s variables and secrets. Live
          metrics stream here.
        </span>
      </div>
      <dl className="flex flex-col divide-y divide-line rounded-control border border-line">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-12 px-12 py-8">
            <dt className="text-caption text-secondary shrink-0">{label}</dt>
            <dd className="min-w-0 truncate text-right text-label text-primary">{value}</dd>
          </div>
        ))}
      </dl>
      {ready.problems.map((problem) => (
        <p
          key={problem}
          className="flex gap-8 rounded-control border border-[#f59e0b]/30 bg-[#f59e0b]/10 px-10 py-8 text-caption text-primary"
        >
          <AlertTriangle className="mt-1 size-13 shrink-0 text-[#d97706]" />
          <span>{problem}</span>
        </p>
      ))}
      {launchError && (
        <p className="rounded-control border border-[#B42318]/25 bg-[#B42318]/10 px-10 py-8 text-caption text-[#B42318]">
          {launchError}
        </p>
      )}
      <div className="flex flex-col gap-8">
        <Button variant="run" onClick={onRun} disabled={launching || !ready.scenarioPath}>
          {launching ? <Loader2 className="size-14 animate-spin" /> : <Play className="size-14" />}
          {launching ? "Starting…" : "Run scenario"}
        </Button>
        {ready.scenarioPath && ready.runnerId && (
          <Button variant="outline" size="sm" onClick={() => onTabChange("schedules")}>
            <CalendarClock className="size-13" /> Schedule recurring run
          </Button>
        )}
      </div>
      <p className="text-center text-caption text-secondary">
        Tip: <kbd className="font-mono">Ctrl+Enter</kbd> runs from the editor.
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

function RunDetail({
  detail,
  samples,
  monitorError,
  onSelectRun,
  onStop,
  onRun,
  launching,
}: RunPanelProps) {
  const [stopping, setStopping] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const run = detail?.run;
  const live = run ? isLive(run.state) : false;
  const now = useNow(live);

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

  if (!run) {
    return (
      <div className="flex items-center justify-center gap-8 p-24 text-caption text-secondary">
        {monitorError ?? (
          <>
            <Loader2 className="size-14 animate-spin" /> Connecting to the run…
          </>
        )}
      </div>
    );
  }

  const latest = samples[samples.length - 1] ?? run.latest;
  const started = run.startedAt ?? run.createdAt;
  const ended = run.finishedAt ?? now;
  const elapsed = Math.max(0, ended - started);
  const total = run.durationSeconds * 1000;
  const progress = Math.min(100, (elapsed / total) * 100);
  const errorPct = latest ? latest.failedRate * 100 : 0;
  const ms = (v: number | null | undefined) =>
    v == null ? "—" : `${v.toFixed(v < 10 ? 1 : 0)} ms`;

  return (
    <div className="flex flex-col gap-14 p-14">
      <div className="flex flex-col gap-8">
        <div className="flex items-start justify-between gap-8">
          <div className="flex min-w-0 flex-col gap-4">
            <span className="truncate text-label-strong text-primary" title={run.name}>
              {run.name}
            </span>
            <span className="truncate text-caption text-secondary">
              {run.runnerName ?? "Runner"} · {run.createdByName ?? "you"} ·{" "}
              {formatWhen(run.createdAt)}
            </span>
          </div>
          <RunStateBadge run={run} />
        </div>
        <div className="flex flex-col gap-4">
          <div className="h-4 overflow-hidden rounded-full bg-subtle">
            <div
              className={cn(
                "h-full rounded-full transition-[width] duration-700",
                run.state === "failed" || run.state === "lost" || run.thresholdsFailed
                  ? "bg-[#ef4444]"
                  : live
                    ? "bg-[#16a34a]"
                    : "bg-secondary",
              )}
              style={{ width: `${live ? progress : 100}%` }}
            />
          </div>
          <div className="flex justify-between font-mono text-caption text-secondary">
            <span>{formatElapsed(elapsed)}</span>
            <span>
              {live
                ? `${formatSeconds(Math.max(0, (total - elapsed) / 1000))} left`
                : formatSeconds(run.durationSeconds)}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap gap-6">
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
            >
              <Square className="size-11" />
              {run.state === "stopping" ? "Stopping…" : "Stop"}
            </Button>
          )}
          {!live && (
            <Button variant="outline" size="xs" onClick={onRun} disabled={launching}>
              <RotateCcw className="size-11" /> Run again
            </Button>
          )}
          {!live && (
            <UiSdkMenu>
              <UiSdkMenuTrigger className="inline-flex h-24 items-center gap-4 rounded-control border border-line px-8 text-caption text-primary hover:bg-subtle">
                <Download className="size-11" /> Export{" "}
                <ChevronDown className="size-10 text-secondary" />
              </UiSdkMenuTrigger>
              <UiSdkMenuContent align="start" className="w-180">
                <UiSdkMenuItem onSelect={handleExportPdf} disabled={exportingPdf}>
                  {exportingPdf ? (
                    <Loader2 className="size-13 animate-spin text-[#ef4444]" />
                  ) : (
                    <FileDown className="size-13 text-[#ef4444]" />
                  )}
                  <span>{exportingPdf ? "Generating PDF…" : "PDF Document"}</span>
                </UiSdkMenuItem>
                <UiSdkMenuItem onSelect={() => window.open(getExportHtmlUrl(run.id), "_blank")}>
                  <FileText className="size-13 text-[#38bdf8]" />
                  <span>Interactive HTML</span>
                </UiSdkMenuItem>
                <UiSdkMenuItem onSelect={() => window.open(getExportJsonUrl(run.id), "_blank")}>
                  <FileCode className="size-13 text-[#a855f7]" />
                  <span>Raw JSON</span>
                </UiSdkMenuItem>
                <UiSdkMenuItem onSelect={() => window.open(getExportCsvUrl(run.id), "_blank")}>
                  <FileSpreadsheet className="size-13 text-[#22c55e]" />
                  <span>Time-Series CSV</span>
                </UiSdkMenuItem>
              </UiSdkMenuContent>
            </UiSdkMenu>
          )}
          <Button variant="ghost" size="xs" onClick={() => onSelectRun(null)} className="ml-auto">
            New run
          </Button>
        </div>
      </div>

      {run.errorMessage && (
        <p className="rounded-control border border-[#B42318]/25 bg-[#B42318]/10 px-10 py-8 text-caption text-[#B42318]">
          {run.errorMessage}
        </p>
      )}

      <div className="grid grid-cols-2 gap-6">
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

      <ChartBlock title="Throughput and VUs">
        <UPlotChart kind="traffic" samples={samples} startedAt={run.startedAt} height={130} />
      </ChartBlock>
      <ChartBlock title="Response time">
        <UPlotChart kind="latency" samples={samples} startedAt={run.startedAt} height={130} />
      </ChartBlock>
      <ChartBlock title="Error rate">
        <UPlotChart kind="errors" samples={samples} startedAt={run.startedAt} height={90} />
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
        "glass-card gloss-specular flex min-w-0 flex-col gap-4 rounded-xl border border-line/70 px-12 py-10 shadow-2xs transition-all hover:border-line hover:shadow-xs",
        tone === "bad" && "pastel-pill-blush border-pastel-blush-border/80",
      )}
    >
      <span className="flex items-center gap-6 text-caption text-secondary">
        {icon}
        {label}
      </span>
      <span
        className={cn(
          "font-mono text-label-strong",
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
    <section className="glass-card gloss-specular flex flex-col gap-4 rounded-xl border border-line/70 px-10 pb-8 pt-8 shadow-2xs">
      <span className="px-4 text-caption font-medium text-secondary">{title}</span>
      {children}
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
    <section className="flex flex-col gap-8">
      {thresholds.length > 0 && (
        <div className="flex flex-col gap-4">
          <span className="text-eyebrow uppercase tracking-wider text-secondary">Thresholds</span>
          {thresholds.map((t) => (
            <div
              key={`${t.metric}-${t.expression}`}
              className="flex items-center gap-8 text-caption"
            >
              {t.ok ? (
                <CheckCircle2 className="size-13 shrink-0 text-[#16a34a]" />
              ) : (
                <XCircle className="size-13 shrink-0 text-[#ef4444]" />
              )}
              <span className="truncate font-mono text-primary">{t.metric}</span>
              <span className="ml-auto shrink-0 font-mono text-secondary">{t.expression}</span>
            </div>
          ))}
        </div>
      )}
      {checks.length > 0 && (
        <div className="flex flex-col gap-4">
          <span className="text-eyebrow uppercase tracking-wider text-secondary">Checks</span>
          {checks.map((c) => {
            const total = c.passes + c.fails;
            const rate = total ? (c.passes / total) * 100 : 100;
            return (
              <div key={c.name} className="flex items-center gap-8 text-caption">
                {c.fails === 0 ? (
                  <CheckCircle2 className="size-13 shrink-0 text-[#16a34a]" />
                ) : (
                  <XCircle className="size-13 shrink-0 text-[#ef4444]" />
                )}
                <span className="truncate text-primary">{c.name}</span>
                <span className="ml-auto shrink-0 font-mono text-secondary">
                  {rate.toFixed(rate === 100 ? 0 : 2)}%
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function RunHistory({ runs, selectedRunId, onSelectRun, onTabChange }: RunPanelProps) {
  if (runs.length === 0) {
    return (
      <div className="flex flex-col items-center gap-6 p-24 text-center">
        <History className="size-18 text-secondary" />
        <span className="text-label text-primary">No runs yet</span>
        <span className="text-caption text-secondary">
          Runs of this project&apos;s scenarios show up here.
        </span>
      </div>
    );
  }
  return (
    <ul className="flex flex-col p-6">
      {runs.map((run) => {
        const duration =
          run.finishedAt && run.startedAt ? (run.finishedAt - run.startedAt) / 1000 : null;
        return (
          <li key={run.id}>
            <button
              type="button"
              onClick={() => {
                onSelectRun(run.id);
                onTabChange("run");
              }}
              className={cn(
                "flex w-full flex-col gap-4 rounded-control px-8 py-8 text-left hover:bg-subtle cursor-pointer",
                run.id === selectedRunId && "bg-subtle",
              )}
            >
              <span className="flex items-center gap-8">
                <span className="min-w-0 flex-1 truncate text-label text-primary">{run.name}</span>
                <RunStateBadge run={run} />
              </span>
              <span className="flex gap-10 font-mono text-footer text-secondary">
                <span>{formatWhen(run.createdAt)}</span>
                {duration !== null && <span>{formatSeconds(duration)}</span>}
                {run.latest && <span>{run.latest.rps.toFixed(1)}/s</span>}
                {run.latest?.p95Ms != null && <span>p95 {run.latest.p95Ms.toFixed(0)}ms</span>}
                <span className="ml-auto truncate">{run.runnerName}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

const CRON_PRESETS = [
  { label: "Every 15 min", expr: "*/15 * * * *" },
  { label: "Hourly", expr: "0 * * * *" },
  { label: "Daily (00:00)", expr: "0 0 * * *" },
  { label: "Weekdays 09:00", expr: "0 9 * * 1-5" },
];

function SchedulesView({
  ready,
  schedules,
  schedulesLoading,
  onCreateSchedule,
  onToggleSchedule,
  onDeleteSchedule,
}: RunPanelProps) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState(ready.scenarioPath ? `${ready.scenarioPath} schedule` : "");
  const [cronExpr, setCronExpr] = useState("0 * * * *");
  const [busy, setBusy] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    if (ready.scenarioPath && !creating) {
      setName(ready.scenarioPath.replace(/^scenarios\//, ""));
    }
  }, [ready.scenarioPath, creating]);

  const canCreate = Boolean(ready.scenarioPath && ready.runnerId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !cronExpr.trim()) return;
    setBusy(true);
    try {
      await onCreateSchedule({
        name: name.trim(),
        cronExpression: cronExpr.trim(),
        enabled: true,
      });
      setCreating(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-12 p-14">
      <div className="flex items-center justify-between gap-8">
        <div>
          <h3 className="text-label-strong text-primary">Scheduled Runs</h3>
          <p className="text-caption text-secondary">
            Automated recurring k6 load tests on your runners.
          </p>
        </div>
        {!creating && (
          <Button
            size="xs"
            disabled={!canCreate}
            title={
              canCreate
                ? "Schedule the open scenario on the selected runner"
                : "Open a scenario and pick a runner first"
            }
            onClick={() => setCreating(true)}
          >
            <Plus className="size-12" /> Schedule
          </Button>
        )}
      </div>

      {creating && (
        <form
          onSubmit={handleSubmit}
          className="flex flex-col gap-10 rounded-xl border border-border bg-card p-12 shadow-xs"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-foreground">
              Schedule {ready.scenarioPath}
            </span>
            <span className="font-mono text-[10px] text-muted-foreground">
              {ready.runnerName} · {ready.profile?.vus ?? 1} VUs
            </span>
          </div>

          <div className="flex flex-col gap-4">
            <Label htmlFor="schedule-name" className="text-xs">
              Name
            </Label>
            <Input
              id="schedule-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nightly smoke test"
              className="h-28 text-xs"
            />
          </div>

          <div className="flex flex-col gap-4">
            <Label htmlFor="schedule-cron" className="text-xs">
              Cron Expression (UTC)
            </Label>
            <Input
              id="schedule-cron"
              value={cronExpr}
              onChange={(e) => setCronExpr(e.target.value)}
              placeholder="0 * * * *"
              className="h-28 font-mono text-xs"
              spellCheck={false}
            />
            <div className="flex flex-wrap gap-4 pt-2">
              {CRON_PRESETS.map((preset) => (
                <button
                  key={preset.expr}
                  type="button"
                  onClick={() => setCronExpr(preset.expr)}
                  className={cn(
                    "rounded border px-6 py-2 text-[10px] transition cursor-pointer",
                    cronExpr === preset.expr
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-muted/50 text-muted-foreground hover:text-foreground",
                  )}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-6 pt-2">
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => setCreating(false)}
            >
              Cancel
            </Button>
            <Button type="submit" size="xs" disabled={busy || !name.trim() || !cronExpr.trim()}>
              {busy && <Loader2 className="size-12 animate-spin" />}
              Create schedule
            </Button>
          </div>
        </form>
      )}

      {schedulesLoading && schedules.length === 0 ? (
        <div className="flex items-center justify-center gap-6 py-24 text-caption text-secondary">
          <Loader2 className="size-14 animate-spin" /> Loading schedules…
        </div>
      ) : schedules.length === 0 ? (
        <div className="flex flex-col items-center gap-6 rounded-xl border border-dashed border-line p-24 text-center">
          <Clock className="size-18 text-secondary" />
          <span className="text-label text-primary">No scheduled runs</span>
          <span className="text-caption text-secondary">
            Open a scenario and click Schedule to automate recurring k6 tests.
          </span>
        </div>
      ) : (
        <div className="flex flex-col gap-8">
          {schedules.map((sched) => (
            <article
              key={sched.id}
              className="flex flex-col gap-6 rounded-xl border border-line bg-card p-10"
            >
              <div className="flex items-center justify-between gap-8">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-6">
                    <span className="truncate text-label font-medium text-primary">
                      {sched.name}
                    </span>
                    <span className="rounded bg-subtle px-5 py-1 font-mono text-[10px] text-secondary">
                      {sched.cronExpression ?? "one-shot"}
                    </span>
                  </div>
                  <p className="truncate font-mono text-[11px] text-secondary">
                    {sched.runnerName} · {sched.vus} VUs · {formatSeconds(sched.durationSeconds)}
                  </p>
                </div>

                <div className="flex items-center gap-6 shrink-0">
                  {sched.canManage && (
                    <>
                      <Switch
                        checked={sched.enabled}
                        disabled={togglingId === sched.id}
                        aria-label={`Toggle ${sched.name}`}
                        onCheckedChange={async (checked) => {
                          setTogglingId(sched.id);
                          try {
                            await onToggleSchedule(sched.id, checked);
                          } finally {
                            setTogglingId(null);
                          }
                        }}
                      />
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        disabled={deletingId === sched.id}
                        aria-label={`Delete ${sched.name}`}
                        onClick={async () => {
                          setDeletingId(sched.id);
                          try {
                            await onDeleteSchedule(sched.id);
                          } finally {
                            setDeletingId(null);
                          }
                        }}
                      >
                        <Trash2 className="size-13 text-destructive/80 hover:text-destructive" />
                      </Button>
                    </>
                  )}
                </div>
              </div>

              {(sched.nextRunAt || sched.lastRunAt) && (
                <div className="flex items-center justify-between border-t border-line/60 pt-4 text-[10px] text-secondary">
                  <span>
                    {sched.lastRunAt ? `Last run: ${formatWhen(sched.lastRunAt)}` : "Never run yet"}
                  </span>
                  {sched.nextRunAt && sched.enabled && (
                    <span>Next: {new Date(sched.nextRunAt).toLocaleString()}</span>
                  )}
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
