import { useCallback, useEffect, useRef, useState } from "react";
import { fetchRunDetail, fetchSamples, type RunDetailResponse, type SampleView } from "./api";
import { isLive } from "./components/run-status";
import { downsampleSamples, postMonitorSync } from "./lib/telemetry";

const LIVE_POLL_MS = 1000;
const HIDDEN_POLL_MS = 4000;
const FETCH_BATCH = 2000;
const MAX_STORED_POINTS = 100_000;
const CHART_POINTS = 1400;

export interface RunMonitor {
  detail: RunDetailResponse | null;
  /** Full incremental samples (up to 100k). */
  samples: SampleView[];
  /** Downsampled view tuned for smooth 60 FPS uPlot rendering. */
  chartSamples: SampleView[];
  error: string | null;
  lastUpdatedAt: number | null;
  refresh: () => Promise<void>;
}

/**
 * Incremental cursor-based run monitor.
 *
 * Uses `?after=<last_at>` instead of re-fetching thousands of historical samples
 * on every tick, backs off polling when the browser tab is hidden, and exposes
 * peak-preserving downsampled points for 48h–7d soak tests.
 *
 * Designed behind a clean hook boundary so SSE/WebSocket push can replace
 * polling later without modifying UI components.
 */
export function useRunMonitor(runId: string | null, onFinished?: () => void): RunMonitor {
  const [detail, setDetail] = useState<RunDetailResponse | null>(null);
  const [samples, setSamples] = useState<SampleView[]>([]);
  const [chartSamples, setChartSamples] = useState<SampleView[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);

  const finishedRef = useRef(onFinished);
  finishedRef.current = onFinished;

  const samplesRef = useRef<SampleView[]>([]);
  const lastCursorRef = useRef<number | undefined>(undefined);

  const appendSamples = useCallback((incoming: SampleView[]) => {
    if (incoming.length === 0) return;
    const current = samplesRef.current;
    const existingLastAt = current.length > 0 ? current[current.length - 1]!.at : -Infinity;
    const fresh = incoming.filter((s) => s.at > existingLastAt);
    if (fresh.length === 0) return;

    let merged = current.length === 0 ? fresh : current.concat(fresh);
    if (merged.length > MAX_STORED_POINTS) {
      merged = merged.slice(-MAX_STORED_POINTS);
    }
    samplesRef.current = merged;
    lastCursorRef.current = merged[merged.length - 1]!.at;
    setSamples(merged);
    setChartSamples(downsampleSamples(merged, CHART_POINTS));
  }, []);

  const fetchIncrement = useCallback(
    async (id: string, signal: { cancelled: boolean }, fullReset = false) => {
      const after = fullReset ? undefined : lastCursorRef.current;
      const [nextDetail, nextSamples] = await Promise.all([
        fetchRunDetail(id),
        fetchSamples(id, after, fullReset ? 5000 : FETCH_BATCH),
      ]);
      if (signal.cancelled) return null;

      setDetail(nextDetail);
      setError(null);
      setLastUpdatedAt(Date.now());

      if (fullReset) {
        const batch = nextSamples.samples ?? [];
        samplesRef.current =
          batch.length > MAX_STORED_POINTS ? batch.slice(-MAX_STORED_POINTS) : batch;
        lastCursorRef.current =
          samplesRef.current.length > 0
            ? samplesRef.current[samplesRef.current.length - 1]!.at
            : undefined;
        setSamples(samplesRef.current);
        setChartSamples(downsampleSamples(samplesRef.current, CHART_POINTS));
      } else {
        appendSamples(nextSamples.samples ?? []);
      }

      // If a full historical run exceeds 5,000 samples on first load, catch up in background pages.
      if (fullReset && (nextSamples.samples?.length ?? 0) >= 5000) {
        let cursor = lastCursorRef.current;
        for (let page = 0; page < 20 && !signal.cancelled && cursor !== undefined; page++) {
          const extra = await fetchSamples(id, cursor, 5000);
          if (signal.cancelled) break;
          const batch = extra.samples ?? [];
          if (batch.length === 0) break;
          appendSamples(batch);
          if (batch.length < 5000) break;
          cursor = batch[batch.length - 1]!.at;
        }
      }

      return nextDetail;
    },
    [appendSamples],
  );

  useEffect(() => {
    samplesRef.current = [];
    lastCursorRef.current = undefined;
    setDetail(null);
    setSamples([]);
    setChartSamples([]);
    setError(null);
    setLastUpdatedAt(null);

    if (!runId) return;
    const signal = { cancelled: false };
    let timer: number | undefined;
    let wasLive = false;

    const tick = async (fullReset: boolean) => {
      try {
        const next = await fetchIncrement(runId, signal, fullReset);
        if (!next || signal.cancelled) return;
        const live = isLive(next.run.state);
        if (wasLive && !live) {
          finishedRef.current?.();
          postMonitorSync({ type: "run-updated", runId });
        }
        wasLive = live;
        if (live) {
          const delay = document.hidden ? HIDDEN_POLL_MS : LIVE_POLL_MS;
          timer = window.setTimeout(() => void tick(false), delay);
        }
      } catch (err) {
        if (signal.cancelled) return;
        setError(err instanceof Error && err.message ? err.message : "Couldn't load this run.");
        timer = window.setTimeout(() => void tick(false), LIVE_POLL_MS * 3);
      }
    };

    const onVisibilityChange = () => {
      if (!document.hidden && wasLive && !signal.cancelled) {
        window.clearTimeout(timer);
        void tick(false);
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    void tick(true);

    return () => {
      signal.cancelled = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [runId, fetchIncrement]);

  const refresh = useCallback(async () => {
    if (runId) {
      await fetchIncrement(runId, { cancelled: false }, false);
    }
  }, [runId, fetchIncrement]);

  return { detail, samples, chartSamples, error, lastUpdatedAt, refresh };
}
