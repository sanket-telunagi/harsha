import { useCallback, useEffect, useRef, useState } from "react";
import { fetchRunDetail, fetchSamples, type RunDetailResponse, type SampleView } from "./api";
import { errorMessage, isLive } from "./components/run-status";

const POLL_MS = 750;
const MAX_POINTS = 20_000;

export interface RunMonitor {
  detail: RunDetailResponse | null;
  samples: SampleView[];
  error: string | null;
  refresh: () => Promise<void>;
}

export function useRunMonitor(runId: string | null, onFinished?: () => void): RunMonitor {
  const [detail, setDetail] = useState<RunDetailResponse | null>(null);
  const [samples, setSamples] = useState<SampleView[]>([]);
  const [error, setError] = useState<string | null>(null);
  const finished = useRef(onFinished);
  finished.current = onFinished;

  const load = useCallback(async (id: string, signal: { cancelled: boolean }) => {
    const [nextDetail, nextSamples] = await Promise.all([
      fetchRunDetail(id),
      fetchSamples(id, undefined, 5000),
    ]);
    if (signal.cancelled) return null;
    setDetail(nextDetail);
    const batch = nextSamples.samples ?? [];
    setSamples(batch.length > MAX_POINTS ? batch.slice(-MAX_POINTS) : batch);
    setError(null);
    return nextDetail;
  }, []);

  useEffect(() => {
    setDetail(null);
    setSamples([]);
    setError(null);
    if (!runId) return;
    const signal = { cancelled: false };
    let timer: number | undefined;
    let wasLive = false;

    const tick = async () => {
      try {
        const next = await load(runId, signal);
        if (!next || signal.cancelled) return;
        const live = isLive(next.run.state);
        if (wasLive && !live) finished.current?.();
        wasLive = live;
        if (live) timer = window.setTimeout(tick, POLL_MS);
      } catch (err) {
        if (signal.cancelled) return;
        setError(errorMessage(err, "Couldn't load this run."));
        timer = window.setTimeout(tick, POLL_MS * 3);
      }
    };
    void tick();
    return () => {
      signal.cancelled = true;
      window.clearTimeout(timer);
    };
  }, [runId, load]);

  const refresh = useCallback(async () => {
    if (runId) await load(runId, { cancelled: false });
  }, [runId, load]);

  return { detail, samples, error, refresh };
}
