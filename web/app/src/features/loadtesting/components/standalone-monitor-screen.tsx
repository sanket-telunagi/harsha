import { Link, useParams } from "@tanstack/react-router";
import {
  Activity,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Download,
  Gauge,
  Loader2,
  Server,
  Square,
  Users,
  XCircle,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { toast } from "@/components/ui/toast";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  cancelRun,
  fetchRunTraces,
  getExportCsvUrl,
  getExportHtmlUrl,
  getExportJsonUrl,
  type RunTracesResponse,
} from "../api";
import { formatSeconds } from "../k6-options";
import { subscribeMonitorSync } from "../lib/telemetry";
import { useRunMonitor } from "../use-run-monitor";
import "../loadtesting.css";
import { AggregateReportView } from "./aggregate-report-view";
import { ResultsTreeView } from "./results-tree-view";
import { errorMessage, formatElapsed, formatWhen, isLive, RunStateBadge } from "./run-status";
import { UPlotChart } from "./uplot-chart";
import { VirtualLogView } from "./virtual-log-view";

/**
 * Dedicated zero-editor pop-out monitor tab (`/load-testing/runs/$runId`).
 * Designed for long-running soak tests on a second monitor: loads zero editor
 * code, streams incrementally via `?after=`, syncs with the main workbench via
 * BroadcastChannel, and gives full-width high-contrast uPlot telemetry.
 */
export function StandaloneMonitorScreen() {
  const { runId } = useParams({ strict: false }) as { runId: string };
  const monitor = useRunMonitor(runId);
  const [stopping, setStopping] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [view, setView] = useState<"charts" | "aggregate" | "traces" | "output">("aggregate");
  const [traceData, setTraceData] = useState<RunTracesResponse | null>(null);
  const [traceLoading, setTraceLoading] = useState(false);

  const run = monitor.detail?.run ?? null;
  const live = run ? isLive(run.state) : false;

  useEffect(() => {
    if (!runId || (view !== "aggregate" && view !== "traces")) return;
    let cancel = false;
    let timer: number | undefined;
    const load = async (initial: boolean) => {
      if (initial) setTraceLoading(true);
      try {
        const res = await fetchRunTraces(runId);
        if (!cancel) setTraceData(res);
      } catch {
        // ignore transient error
      } finally {
        if (!cancel && initial) setTraceLoading(false);
      }
      if (!cancel && live)
        timer = window.setTimeout(() => void load(false), document.hidden ? 2500 : 750);
    };
    void load(true);
    return () => {
      cancel = true;
      window.clearTimeout(timer);
    };
  }, [runId, view, live]);

  // Tick elapsed timer while running.
  useEffect(() => {
    if (!live) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [live]);

  // Update browser tab title for effortless background monitoring.
  useEffect(() => {
    if (!run) return;
    const latest = monitor.samples[monitor.samples.length - 1] ?? run.latest;
    const prefix = live ? "● " : run.state === "completed" && !run.thresholdsFailed ? "✓ " : "✕ ";
    const rps = latest ? ` · ${latest.rps.toFixed(1)} req/s` : "";
    document.title = `${prefix}${run.name}${rps} — Load Monitor`;
    return () => {
      document.title = "Harsha — Load Testing";
    };
  }, [run, live, monitor.samples]);

  // React to updates emitted from the main workbench tab.
  useEffect(() => {
    return subscribeMonitorSync((msg) => {
      if (msg.runId === runId && (msg.type === "run-stopped" || msg.type === "run-updated")) {
        void monitor.refresh();
      }
    });
  }, [runId, monitor]);

  const latest = monitor.samples[monitor.samples.length - 1] ?? run?.latest ?? null;
  const started = run ? (run.startedAt ?? run.createdAt) : 0;
  const ended = run ? (run.finishedAt ?? now) : 0;
  const elapsed = run ? Math.max(0, ended - started) : 0;
  const total = run ? run.durationSeconds * 1000 : 1;
  const progress = Math.min(100, (elapsed / Math.max(1, total)) * 100);
  const errorPct = latest ? latest.failedRate * 100 : 0;
  const ms = (v: number | null | undefined) =>
    v == null ? "—" : `${v.toFixed(v < 10 ? 1 : 0)} ms`;

  return (
    <div className="loadtesting flex h-screen min-h-0 flex-col overflow-hidden bg-canvas text-primary">
      {/* Header Bar */}
      <header className="flex h-48 shrink-0 items-center justify-between gap-12 border-b border-line bg-field px-16">
        <div className="flex min-w-0 items-center gap-10">
          <Link
            to="/load-testing"
            className="inline-flex h-28 items-center gap-6 rounded-md border border-line bg-canvas px-10 text-caption font-medium text-secondary transition-colors hover:bg-subtle hover:text-primary"
          >
            <ArrowLeft className="size-13" />
            <span>Workbench</span>
          </Link>

          <div className="min-w-0">
            <div className="flex items-center gap-8">
              <h1 className="truncate text-[14px] font-semibold text-primary">
                {run?.name ?? "Connecting to run…"}
              </h1>
              {run && <RunStateBadge run={run} />}
            </div>
            {run && (
              <div className="flex items-center gap-10 font-mono text-[11px] text-secondary">
                <span className="inline-flex items-center gap-4">
                  <Clock className="size-11" />
                  {formatElapsed(elapsed)} / {formatSeconds(run.durationSeconds)}
                </span>
                <span className="inline-flex items-center gap-4">
                  <Users className="size-11" />
                  {run.vus} VUs
                </span>
                {run.runnerName && (
                  <span className="hidden items-center gap-4 sm:inline-flex">
                    <Server className="size-11" />
                    {run.runnerName}
                  </span>
                )}
                <span>{formatWhen(run.createdAt)}</span>
                <Badge variant="secondary" className="font-mono text-[10px]">
                  {monitor.samples.length.toLocaleString()} pts
                </Badge>
              </div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-6">
          <div
            className="flex items-center rounded-md border border-line bg-canvas p-2"
            role="group"
            aria-label="Monitor view"
          >
            {(
              [
                { id: "charts", label: "Graphs" },
                { id: "aggregate", label: "Aggregate" },
                { id: "traces", label: "Results Tree" },
                { id: "output", label: "Output" },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={view === item.id}
                onClick={() => setView(item.id)}
                className={cn(
                  "cursor-pointer rounded px-10 py-4 text-caption font-medium transition-colors",
                  view === item.id ? "bg-subtle text-primary" : "text-secondary hover:text-primary",
                )}
              >
                {item.label}
              </button>
            ))}
          </div>

          {run && !live && (
            <div className="hidden items-center gap-4 md:flex">
              <Button
                variant="outline"
                size="xs"
                className="h-28 border-line"
                onClick={() =>
                  window.open(getExportHtmlUrl(run.id), "_blank", "noopener,noreferrer")
                }
              >
                <Download className="size-12" /> HTML
              </Button>
              <Button
                variant="outline"
                size="xs"
                className="h-28 border-line"
                onClick={() =>
                  window.open(getExportCsvUrl(run.id), "_blank", "noopener,noreferrer")
                }
              >
                CSV
              </Button>
              <Button
                variant="outline"
                size="xs"
                className="h-28 border-line"
                onClick={() =>
                  window.open(getExportJsonUrl(run.id), "_blank", "noopener,noreferrer")
                }
              >
                JSON
              </Button>
            </div>
          )}

          {run && live && run.canCancel && (
            <Button
              variant="destructive"
              size="sm"
              disabled={stopping || run.state === "stopping"}
              onClick={async () => {
                setStopping(true);
                try {
                  await cancelRun(run.id);
                  toast.success("Stop signal sent");
                } catch (err) {
                  toast.error("Failed to stop run", errorMessage(err, "Couldn't stop run."));
                } finally {
                  setStopping(false);
                }
              }}
            >
              <Square className="size-12 fill-current" />
              {run.state === "stopping" ? "Stopping…" : "Stop Run"}
            </Button>
          )}
        </div>
      </header>

      {run && (
        <Progress
          value={live ? progress : 100}
          className={cn(
            "h-3 rounded-none bg-subtle",
            run.state === "failed" || run.state === "lost" || run.thresholdsFailed
              ? "[&>div]:bg-rose-500"
              : live
                ? "[&>div]:bg-emerald-500"
                : "[&>div]:bg-sky-500",
          )}
        />
      )}

      {!run ? (
        <div className="flex flex-1 items-center justify-center gap-8 text-caption text-secondary">
          {monitor.error ? (
            <span className="text-destructive">{monitor.error}</span>
          ) : (
            <>
              <Loader2 className="size-16 animate-spin" /> Loading run monitor…
            </>
          )}
        </div>
      ) : view === "aggregate" ? (
        <div className="min-h-0 flex-1 overflow-hidden">
          <AggregateReportView
            rows={traceData?.aggregate ?? []}
            loading={traceLoading}
            runName={run.name}
            live={live}
          />
        </div>
      ) : view === "traces" ? (
        <div className="min-h-0 flex-1 overflow-hidden">
          <ResultsTreeView
            traceMode={traceData?.traceMode ?? "off"}
            traces={traceData?.traces ?? []}
            loading={traceLoading}
          />
        </div>
      ) : view === "output" ? (
        <div className="min-h-0 flex-1 overflow-hidden">
          <VirtualLogView detail={monitor.detail} isSelected />
        </div>
      ) : (
        <main className="min-h-0 flex-1 overflow-y-auto p-16">
          <div className="mx-auto flex max-w-[1600px] flex-col gap-14">
            {/* KPI Row */}
            <div className="grid grid-cols-2 gap-10 lg:grid-cols-4">
              <BigKpi
                icon={<Activity className="size-14 text-sky-500" />}
                label="Throughput"
                value={latest ? `${latest.rps.toFixed(1)} req/s` : "—"}
                sub={`${(latest?.requests ?? 0).toLocaleString()} total requests`}
              />
              <BigKpi
                icon={<Users className="size-14 text-violet-500" />}
                label="Virtual Users"
                value={String(latest?.vus ?? 0)}
                sub={`of ${run.vus} declared`}
              />
              <BigKpi
                icon={<Gauge className="size-14 text-amber-500" />}
                label="p95 Latency"
                value={ms(latest?.p95Ms)}
                sub={`p50 ${ms(latest?.p50Ms)} · p90 ${ms(latest?.p90Ms)} · p99 ${ms(latest?.p99Ms)}`}
              />
              <BigKpi
                icon={
                  errorPct > 1 ? (
                    <XCircle className="size-14 text-rose-500" />
                  ) : (
                    <CheckCircle2 className="size-14 text-emerald-500" />
                  )
                }
                label="Error Rate"
                value={`${errorPct.toFixed(2)}%`}
                sub={`${formatBytes(latest?.dataReceived)} received · ${formatBytes(latest?.dataSent)} sent`}
                bad={errorPct > 1}
              />
            </div>

            {/* Full-width high-density charts */}
            <div className="grid grid-cols-1 gap-14 xl:grid-cols-2">
              <section className="overflow-hidden rounded-xl border border-line bg-field">
                <div className="border-b border-line bg-subtle/25 px-14 py-8 text-[12px] font-semibold">
                  Throughput &amp; Virtual Users
                </div>
                <UPlotChart
                  kind="traffic"
                  samples={monitor.chartSamples}
                  startedAt={run.startedAt}
                  height={240}
                />
              </section>

              <section className="overflow-hidden rounded-xl border border-line bg-field">
                <div className="border-b border-line bg-subtle/25 px-14 py-8 text-[12px] font-semibold">
                  Response Latency Percentiles
                </div>
                <UPlotChart
                  kind="latency"
                  samples={monitor.chartSamples}
                  startedAt={run.startedAt}
                  height={240}
                />
              </section>
            </div>

            <section className="overflow-hidden rounded-xl border border-line bg-field">
              <div className="border-b border-line bg-subtle/25 px-14 py-8 text-[12px] font-semibold">
                Error Rate Timeline
              </div>
              <UPlotChart
                kind="errors"
                samples={monitor.chartSamples}
                startedAt={run.startedAt}
                height={170}
              />
            </section>
          </div>
        </main>
      )}
    </div>
  );
}

function BigKpi({
  icon,
  label,
  value,
  sub,
  bad = false,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  sub: string;
  bad?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex flex-col gap-5 rounded-xl border border-line bg-field px-14 py-12",
        bad && "border-rose-500/35 bg-rose-500/6",
      )}
    >
      <div className="flex items-center gap-6 text-caption text-secondary">
        {icon}
        <span>{label}</span>
      </div>
      <div
        className={cn(
          "font-mono text-[20px] font-semibold tabular-nums",
          bad ? "text-rose-600 dark:text-rose-400" : "text-primary",
        )}
      >
        {value}
      </div>
      <div className="truncate font-mono text-[11px] text-secondary">{sub}</div>
    </div>
  );
}
