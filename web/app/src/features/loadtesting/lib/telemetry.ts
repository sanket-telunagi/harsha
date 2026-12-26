import type { SampleView } from "../api";

/**
 * Downsample time-series samples to keep uPlot at 60 FPS on long (48h–7d / 100k point) runs.
 * Preserves the first/last points and keeps the peak-error / peak-latency sample inside each bucket
 * so spikes never disappear when zoomed out.
 */
export function downsampleSamples(samples: SampleView[], maxPoints = 1200): SampleView[] {
  if (samples.length <= maxPoints || maxPoints < 4) return samples;
  const out: SampleView[] = [samples[0]!];
  const innerTarget = maxPoints - 2;
  const bucketSize = (samples.length - 2) / innerTarget;

  for (let i = 0; i < innerTarget; i++) {
    const start = 1 + Math.floor(i * bucketSize);
    const end = Math.min(samples.length - 1, 1 + Math.floor((i + 1) * bucketSize));
    if (start >= end) continue;
    let best = samples[start]!;
    let bestScore = (best.p95Ms ?? 0) + best.failedRate * 10_000;
    for (let j = start + 1; j < end; j++) {
      const candidate = samples[j]!;
      const score = (candidate.p95Ms ?? 0) + candidate.failedRate * 10_000;
      if (score > bestScore) {
        best = candidate;
        bestScore = score;
      }
    }
    out.push(best);
  }
  out.push(samples[samples.length - 1]!);
  return out;
}

export interface RunComparisonSummary {
  rps: { base: number; current: number; deltaPct: number | null };
  p50Ms: { base: number | null; current: number | null; deltaMs: number | null };
  p95Ms: { base: number | null; current: number | null; deltaMs: number | null };
  p99Ms: { base: number | null; current: number | null; deltaMs: number | null };
  errorPct: { base: number; current: number; deltaPct: number };
  requests: { base: number; current: number; delta: number };
}

function lastOf(samples: SampleView[]): SampleView | null {
  return samples.length > 0 ? samples[samples.length - 1]! : null;
}

export function compareSampleSets(
  baseSamples: SampleView[],
  currentSamples: SampleView[],
): RunComparisonSummary | null {
  const base = lastOf(baseSamples);
  const current = lastOf(currentSamples);
  if (!base || !current) return null;

  const pct = (b: number, c: number) => (b > 0 ? ((c - b) / b) * 100 : null);
  const diff = (b: number | null, c: number | null) => (b != null && c != null ? c - b : null);

  return {
    rps: { base: base.rps, current: current.rps, deltaPct: pct(base.rps, current.rps) },
    p50Ms: { base: base.p50Ms, current: current.p50Ms, deltaMs: diff(base.p50Ms, current.p50Ms) },
    p95Ms: { base: base.p95Ms, current: current.p95Ms, deltaMs: diff(base.p95Ms, current.p95Ms) },
    p99Ms: { base: base.p99Ms, current: current.p99Ms, deltaMs: diff(base.p99Ms, current.p99Ms) },
    errorPct: {
      base: base.failedRate * 100,
      current: current.failedRate * 100,
      deltaPct: (current.failedRate - base.failedRate) * 100,
    },
    requests: {
      base: base.requests,
      current: current.requests,
      delta: current.requests - base.requests,
    },
  };
}

export type MonitorSyncMessage =
  | { type: "select-run"; runId: string | null }
  | { type: "run-updated"; runId: string }
  | { type: "run-stopped"; runId: string };

const CHANNEL_NAME = "harsha-loadtest-monitor";

export function postMonitorSync(msg: MonitorSyncMessage): void {
  try {
    if (typeof BroadcastChannel === "undefined") return;
    const ch = new BroadcastChannel(CHANNEL_NAME);
    ch.postMessage(msg);
    ch.close();
  } catch {
    // BroadcastChannel unavailable
  }
}

export function subscribeMonitorSync(onMessage: (msg: MonitorSyncMessage) => void): () => void {
  if (typeof BroadcastChannel === "undefined") return () => {};
  try {
    const ch = new BroadcastChannel(CHANNEL_NAME);
    ch.onmessage = (event: MessageEvent<MonitorSyncMessage>) => {
      if (event.data && typeof event.data.type === "string") {
        onMessage(event.data);
      }
    };
    return () => ch.close();
  } catch {
    return () => {};
  }
}
