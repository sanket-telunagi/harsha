import { ArrowDownRight, ArrowUpRight, GitCompare, Loader2, Minus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import {
  UiSdkSelect,
  UiSdkSelectContent,
  UiSdkSelectItem,
  UiSdkSelectTrigger,
  UiSdkSelectValue,
} from "@/components/ui-sdk/select";
import { cn } from "@/lib/utils";
import { fetchSamples, type RunView, type SampleView } from "../api";
import { compareSampleSets } from "../lib/telemetry";
import { formatWhen, RunStateBadge } from "./run-status";

export interface RunCompareViewProps {
  runs: RunView[];
  currentRun: RunView | null;
  currentSamples: SampleView[];
  baselineRunId: string | null;
  onSelectBaseline: (id: string | null) => void;
}

export function RunCompareView({
  runs,
  currentRun,
  currentSamples,
  baselineRunId,
  onSelectBaseline,
}: RunCompareViewProps) {
  const [baseSamples, setBaseSamples] = useState<SampleView[]>([]);
  const [loading, setLoading] = useState(false);

  const candidates = useMemo(
    () => runs.filter((r) => r.id !== currentRun?.id && r.state !== "starting"),
    [runs, currentRun?.id],
  );

  const items = useMemo(
    () =>
      candidates.map((r) => ({
        value: r.id,
        label: `${r.name} · ${formatWhen(r.createdAt)}`,
      })),
    [candidates],
  );

  useEffect(() => {
    if (!baselineRunId) {
      setBaseSamples([]);
      return;
    }
    let cancel = false;
    setLoading(true);
    fetchSamples(baselineRunId, undefined, 5000)
      .then((res) => {
        if (!cancel) setBaseSamples(res.samples ?? []);
      })
      .catch(() => {
        if (!cancel) setBaseSamples([]);
      })
      .finally(() => {
        if (!cancel) setLoading(false);
      });
    return () => {
      cancel = true;
    };
  }, [baselineRunId]);

  const baselineRun = candidates.find((r) => r.id === baselineRunId) ?? null;
  const comparison = useMemo(
    () => compareSampleSets(baseSamples, currentSamples),
    [baseSamples, currentSamples],
  );

  if (!currentRun) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-6 p-24 text-center text-caption text-secondary">
        <GitCompare className="size-18 text-secondary/50" />
        <span>Select a run first to compare it against a baseline.</span>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-12 p-12">
      <div className="flex flex-wrap items-center justify-between gap-8 rounded-lg border border-line bg-field p-12">
        <div className="flex min-w-0 flex-col gap-2">
          <span className="text-caption font-semibold text-primary">Baseline comparison</span>
          <span className="text-footer text-secondary">
            Compare throughput, latency percentiles, and error rate against any earlier run.
          </span>
        </div>

        <UiSdkSelect
          value={baselineRunId ?? undefined}
          items={items}
          onValueChange={(v) => onSelectBaseline(v || null)}
        >
          <UiSdkSelectTrigger className="h-30 w-240 text-caption" aria-label="Baseline run">
            <UiSdkSelectValue placeholder="Choose baseline run…" />
          </UiSdkSelectTrigger>
          <UiSdkSelectContent align="end" className="w-280">
            {candidates.length === 0 ? (
              <div className="px-10 py-6 text-caption text-secondary">No other runs yet.</div>
            ) : (
              candidates.map((r) => (
                <UiSdkSelectItem key={r.id} value={r.id} className="text-caption">
                  <div className="flex min-w-0 items-center justify-between gap-8">
                    <span className="truncate font-medium">{r.name}</span>
                    <span className="shrink-0 font-mono text-[10px] text-secondary">
                      {formatWhen(r.createdAt)}
                    </span>
                  </div>
                </UiSdkSelectItem>
              ))
            )}
          </UiSdkSelectContent>
        </UiSdkSelect>
      </div>

      {baselineRun && (
        <div className="flex flex-wrap items-center gap-8 text-caption text-secondary">
          <Badge variant="secondary" className="font-mono text-[10px]">
            Baseline
          </Badge>
          <span className="font-medium text-primary">{baselineRun.name}</span>
          <RunStateBadge run={baselineRun} />
          <span className="text-secondary/60">vs</span>
          <Badge variant="info" className="font-mono text-[10px]">
            Current
          </Badge>
          <span className="font-medium text-primary">{currentRun.name}</span>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-8 py-24 text-caption text-secondary">
          <Loader2 className="size-14 animate-spin" /> Loading baseline samples…
        </div>
      ) : comparison ? (
        <div className="grid grid-cols-1 gap-8 sm:grid-cols-2 xl:grid-cols-3">
          <DeltaCard
            label="Throughput (RPS)"
            baseline={`${comparison.rps.base.toFixed(1)}/s`}
            current={`${comparison.rps.current.toFixed(1)}/s`}
            deltaText={
              comparison.rps.deltaPct != null
                ? `${comparison.rps.deltaPct >= 0 ? "+" : ""}${comparison.rps.deltaPct.toFixed(1)}%`
                : "—"
            }
            goodWhenHigher
            deltaNumeric={comparison.rps.deltaPct ?? 0}
          />
          <DeltaCard
            label="p50 Latency"
            baseline={fmtMs(comparison.p50Ms.base)}
            current={fmtMs(comparison.p50Ms.current)}
            deltaText={fmtDeltaMs(comparison.p50Ms.deltaMs)}
            goodWhenHigher={false}
            deltaNumeric={comparison.p50Ms.deltaMs ?? 0}
          />
          <DeltaCard
            label="p95 Latency"
            baseline={fmtMs(comparison.p95Ms.base)}
            current={fmtMs(comparison.p95Ms.current)}
            deltaText={fmtDeltaMs(comparison.p95Ms.deltaMs)}
            goodWhenHigher={false}
            deltaNumeric={comparison.p95Ms.deltaMs ?? 0}
          />
          <DeltaCard
            label="p99 Latency"
            baseline={fmtMs(comparison.p99Ms.base)}
            current={fmtMs(comparison.p99Ms.current)}
            deltaText={fmtDeltaMs(comparison.p99Ms.deltaMs)}
            goodWhenHigher={false}
            deltaNumeric={comparison.p99Ms.deltaMs ?? 0}
          />
          <DeltaCard
            label="Error Rate"
            baseline={`${comparison.errorPct.base.toFixed(2)}%`}
            current={`${comparison.errorPct.current.toFixed(2)}%`}
            deltaText={`${comparison.errorPct.deltaPct >= 0 ? "+" : ""}${comparison.errorPct.deltaPct.toFixed(2)} pp`}
            goodWhenHigher={false}
            deltaNumeric={comparison.errorPct.deltaPct}
          />
          <DeltaCard
            label="Total Requests"
            baseline={comparison.requests.base.toLocaleString()}
            current={comparison.requests.current.toLocaleString()}
            deltaText={`${comparison.requests.delta >= 0 ? "+" : ""}${comparison.requests.delta.toLocaleString()}`}
            goodWhenHigher
            deltaNumeric={comparison.requests.delta}
          />
        </div>
      ) : (
        baselineRunId && (
          <div className="rounded-lg border border-line bg-field p-16 text-center text-caption text-secondary">
            Not enough samples recorded for one of the selected runs.
          </div>
        )
      )}
    </div>
  );
}

function fmtMs(v: number | null): string {
  if (v == null) return "—";
  return `${v.toFixed(v < 10 ? 1 : 0)} ms`;
}

function fmtDeltaMs(v: number | null): string {
  if (v == null) return "—";
  return `${v >= 0 ? "+" : ""}${v.toFixed(Math.abs(v) < 10 ? 1 : 0)} ms`;
}

function DeltaCard({
  label,
  baseline,
  current,
  deltaText,
  goodWhenHigher,
  deltaNumeric,
}: {
  label: string;
  baseline: string;
  current: string;
  deltaText: string;
  goodWhenHigher: boolean;
  deltaNumeric: number;
}) {
  const isNeutral = Math.abs(deltaNumeric) < 0.01;
  const isImproved = !isNeutral && (goodWhenHigher ? deltaNumeric > 0 : deltaNumeric < 0);

  return (
    <div className="flex flex-col gap-6 rounded-lg border border-line bg-field p-12">
      <div className="flex items-center justify-between gap-6">
        <span className="text-caption text-secondary">{label}</span>
        <span
          className={cn(
            "inline-flex items-center gap-2 rounded border px-5 py-1 font-mono text-[10px] font-semibold tabular-nums",
            isNeutral
              ? "border-line bg-subtle text-secondary"
              : isImproved
                ? "border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                : "border-rose-500/30 bg-rose-500/12 text-rose-700 dark:text-rose-300",
          )}
        >
          {isNeutral ? (
            <Minus className="size-10" />
          ) : deltaNumeric > 0 ? (
            <ArrowUpRight className="size-10" />
          ) : (
            <ArrowDownRight className="size-10" />
          )}
          {deltaText}
        </span>
      </div>
      <div className="flex items-baseline justify-between gap-8 font-mono tabular-nums">
        <span className="text-[15px] font-semibold text-primary">{current}</span>
        <span className="text-[11px] text-secondary">from {baseline}</span>
      </div>
    </div>
  );
}
