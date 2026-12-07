import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { runScript } from "../../api-studio/scripts/run";
import type { ScriptSequenceValue } from "../../api-studio/scripts/types";
import { sequencesApi } from "../../tables/sequences-api";
import { tablesApi } from "../../tables/tables-api";
import { apiClient, type CollectionDetail } from "../api";
import {
  COLLECTION_SCRIPT_TIMEOUT_MS,
  type CollectionExecutionMode,
  type CollectionRunController,
  type CollectionRunResult,
  DEFAULT_PARALLEL_CONCURRENCY,
  MAX_PARALLEL_CONCURRENCY,
  MAX_REQUEST_RETRIES,
  MAX_RUN_ITERATIONS,
  parseIterationData,
  type RequestExecutionOverride,
  runCollection,
  summarizeCollectionResults,
} from "./collection-runner";

export interface UseCollectionRunnerArgs {
  collection: CollectionDetail | null;
  activeEnvironmentId: string | null;
  sessionVariables: Record<string, string>;
  environmentVariables: Record<string, string>;
  onCommitVariables?: (variables: Record<string, string>) => void;
  resetOnCollectionChange?: boolean;
}

async function preallocateSequences(code: string): Promise<Record<string, ScriptSequenceValue[]>> {
  const counts = new Map<string, number>();
  for (const match of code.matchAll(/\.seq\.next\(\s*(['"`])([A-Za-z_][A-Za-z0-9_.-]*)\1\s*\)/g)) {
    const name = match[2]!;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const sequences: Record<string, ScriptSequenceValue[]> = {};
  await Promise.all(
    [...counts].map(async ([name, count]) => {
      sequences[name] = (await sequencesApi.nextBatch(name, count)).items;
    }),
  );
  return sequences;
}

export function useCollectionRunner({
  collection,
  activeEnvironmentId,
  sessionVariables,
  environmentVariables,
  onCommitVariables,
  resetOnCollectionChange = true,
}: UseCollectionRunnerArgs) {
  const requests = useMemo(() => collection?.requests ?? [], [collection]);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set(collection?.requests.map((r) => r.id) ?? []),
  );
  const [mode, setMode] = useState<CollectionExecutionMode>("parallel-iterations");
  const [iterations, setIterations] = useState(1);
  const [parallelConcurrency, setParallelConcurrency] = useState(DEFAULT_PARALLEL_CONCURRENCY);
  const [delayMs, setDelayMs] = useState(0);
  const [iterationDelayMs, setIterationDelayMs] = useState(0);
  const [rateLimitPerSec, setRateLimitPerSec] = useState(0);
  const [retries, setRetries] = useState(0);
  const [retryDelayMs, setRetryDelayMs] = useState(250);
  const [requestOverrides, setRequestOverrides] = useState<
    Record<string, RequestExecutionOverride>
  >({});
  const [scriptTimeoutMs, setScriptTimeoutMs] = useState(COLLECTION_SCRIPT_TIMEOUT_MS);
  const [stopOnError, setStopOnError] = useState(false);
  const [stopIterationOnError, setStopIterationOnError] = useState(false);
  const [persistResponses, setPersistResponses] = useState(true);
  const [keepVariableValues, setKeepVariableValues] = useState(false);

  const [iterationData, setIterationData] = useState<Record<string, string>[]>([]);
  const [dataFileName, setDataFileName] = useState<string | null>(null);
  const [dataError, setDataError] = useState<string | null>(null);

  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [results, setResults] = useState<CollectionRunResult[]>([]);
  const [totalScheduled, setTotalScheduled] = useState(0);
  const [elapsedMs, setElapsedMs] = useState(0);

  const abortRef = useRef<AbortController | null>(null);
  const controllerRef = useRef<CollectionRunController | null>(null);
  const pendingResultsRef = useRef<CollectionRunResult[]>([]);
  const flushRafRef = useRef<number | null>(null);
  const startedAtRef = useRef<number>(0);

  const flushPendingResults = useCallback(() => {
    flushRafRef.current = null;
    if (pendingResultsRef.current.length === 0) return;
    const batch = pendingResultsRef.current;
    pendingResultsRef.current = [];
    setResults((prev) => [...prev, ...batch]);
    setElapsedMs(Math.round(performance.now() - startedAtRef.current));
  }, []);

  const resetSelectionForCollection = useCallback((col: CollectionDetail | null) => {
    abortRef.current?.abort();
    abortRef.current = null;
    controllerRef.current = null;
    pendingResultsRef.current = [];
    if (flushRafRef.current !== null) {
      cancelAnimationFrame(flushRafRef.current);
      flushRafRef.current = null;
    }
    setSelectedIds(new Set(col?.requests.map((r) => r.id) ?? []));
    setRequestOverrides({});
    setResults([]);
    setRunError(null);
    setTotalScheduled(0);
    setElapsedMs(0);
    setRunning(false);
    setPaused(false);
  }, []);

  const collectionId = collection?.summary.id ?? null;
  const prevCollectionIdRef = useRef<string | null>(collectionId);

  useEffect(() => {
    if (!resetOnCollectionChange) return;
    if (prevCollectionIdRef.current !== collectionId) {
      prevCollectionIdRef.current = collectionId;
      resetSelectionForCollection(collection);
    } else if (collection && selectedIds.size === 0 && collection.requests.length > 0 && !running) {
      setSelectedIds(new Set(collection.requests.map((r) => r.id)));
    }
  }, [
    collectionId,
    collection,
    resetOnCollectionChange,
    resetSelectionForCollection,
    selectedIds.size,
    running,
  ]);

  useEffect(() => {
    if (!running || paused) return;
    const id = window.setInterval(() => {
      setElapsedMs(Math.round(performance.now() - startedAtRef.current));
    }, 150);
    return () => window.clearInterval(id);
  }, [running, paused]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      if (flushRafRef.current !== null) cancelAnimationFrame(flushRafRef.current);
    },
    [],
  );

  const selectedRequests = useMemo(
    () => requests.filter((r) => selectedIds.has(r.id)),
    [requests, selectedIds],
  );

  const toggleSelectAll = useCallback(() => {
    setSelectedIds((prev) =>
      prev.size === requests.length ? new Set() : new Set(requests.map((r) => r.id)),
    );
  }, [requests]);

  const toggleRequest = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const updateConcurrency = useCallback((value: number) => {
    const clamped = Math.min(MAX_PARALLEL_CONCURRENCY, Math.max(1, Math.floor(value) || 1));
    setParallelConcurrency(clamped);
    controllerRef.current?.setConcurrency(clamped);
  }, []);

  const loadDataText = useCallback((raw: string, fileName?: string) => {
    try {
      const rows = parseIterationData(raw, fileName ?? "auto");
      if (rows.length === 0) {
        setDataError("Data file has no rows (needs JSON array or CSV with header + rows).");
        return;
      }
      setIterationData(rows);
      setDataFileName(fileName ?? "Inline data");
      setDataError(null);
      setIterations(Math.min(MAX_RUN_ITERATIONS, rows.length));
    } catch (err) {
      setDataError(err instanceof Error ? err.message : "Could not parse data file.");
    }
  }, []);

  const setRequestOverride = useCallback(
    (requestId: string, patch: RequestExecutionOverride | null) => {
      setRequestOverrides((prev) => {
        if (!patch) {
          if (!(requestId in prev)) return prev;
          const next = { ...prev };
          delete next[requestId];
          return next;
        }
        const merged: RequestExecutionOverride = {
          ...(prev[requestId] ?? {}),
          ...patch,
        };
        if (merged.retries !== undefined) {
          merged.retries = Math.max(0, Math.min(MAX_REQUEST_RETRIES, Math.floor(merged.retries)));
        }
        if (merged.delayMs !== undefined) {
          merged.delayMs = Math.max(0, Math.floor(merged.delayMs));
        }
        if (merged.retryDelayMs !== undefined) {
          merged.retryDelayMs = Math.max(0, Math.floor(merged.retryDelayMs));
        }
        if (
          merged.retries === undefined &&
          merged.delayMs === undefined &&
          merged.retryDelayMs === undefined
        ) {
          const next = { ...prev };
          delete next[requestId];
          return next;
        }
        return { ...prev, [requestId]: merged };
      });
    },
    [],
  );

  const clearRequestOverrides = useCallback(() => {
    setRequestOverrides({});
  }, []);

  const clearData = useCallback(() => {
    setIterationData([]);
    setDataFileName(null);
    setDataError(null);
  }, []);

  const start = useCallback(async () => {
    if (selectedRequests.length === 0 || !collection || abortRef.current) return;
    const safeIterations = Math.max(1, Math.min(MAX_RUN_ITERATIONS, Math.floor(iterations) || 1));
    const total = safeIterations * selectedRequests.length;

    const abortController = new AbortController();
    abortRef.current = abortController;
    pendingResultsRef.current = [];
    startedAtRef.current = performance.now();
    setRunning(true);
    setPaused(false);
    setResults([]);
    setRunError(null);
    setTotalScheduled(total);
    setElapsedMs(0);

    try {
      await runCollection({
        collection,
        requests: selectedRequests,
        iterations: safeIterations,
        mode,
        parallel: mode !== "sequential",
        parallelConcurrency,
        stopOnError,
        stopIterationOnError,
        delayMs,
        iterationDelayMs,
        rateLimitPerSec: rateLimitPerSec > 0 ? rateLimitPerSec : undefined,
        retries,
        retryDelayMs,
        requestOverrides,
        scriptTimeoutMs,
        persistResponses,
        keepVariableValues,
        iterationData: iterationData.length > 0 ? iterationData : undefined,
        activeEnvironmentId,
        sessionVariables,
        environmentVariables,
        signal: abortController.signal,
        loadRequest: apiClient.getRequest,
        send: apiClient.send,
        runScript: (input, timeoutMs) => runScript(input, timeoutMs),
        sequences: preallocateSequences,
        capture: async (op, source) => {
          await tablesApi.capture({
            table: op.table,
            records: [op.record],
            upsert_by: op.upsertBy ?? null,
            create_if_missing: op.createIfMissing ?? true,
            auto_add_columns: true,
            notes: op.notes ?? "",
            source: {
              source: "script",
              request_name: source.requestName,
              method: source.method,
              url: source.url,
              status: source.status,
              duration_ms: source.durationMs,
            },
          });
        },
        onControllerReady: (ctrl) => {
          if (abortRef.current === abortController) controllerRef.current = ctrl;
        },
        onPauseChange: (isPaused) => {
          if (abortRef.current === abortController) setPaused(isPaused);
        },
        onVariablesCommit: (vars) => {
          onCommitVariables?.(vars);
        },
        onResult: (item) => {
          if (abortRef.current !== abortController) return;
          pendingResultsRef.current.push(item);
          if (flushRafRef.current === null) {
            flushRafRef.current = requestAnimationFrame(flushPendingResults);
          }
        },
      });
      flushPendingResults();
      setElapsedMs(Math.round(performance.now() - startedAtRef.current));
    } catch (error) {
      if (abortRef.current === abortController) {
        setRunError(error instanceof Error ? error.message : String(error));
      }
    } finally {
      if (abortRef.current === abortController) {
        flushPendingResults();
        setRunning(false);
        setPaused(false);
        abortRef.current = null;
        controllerRef.current = null;
      }
    }
  }, [
    selectedRequests,
    collection,
    iterations,
    mode,
    parallelConcurrency,
    stopOnError,
    stopIterationOnError,
    delayMs,
    iterationDelayMs,
    rateLimitPerSec,
    retries,
    retryDelayMs,
    requestOverrides,
    scriptTimeoutMs,
    persistResponses,
    keepVariableValues,
    iterationData,
    activeEnvironmentId,
    sessionVariables,
    environmentVariables,
    onCommitVariables,
    flushPendingResults,
  ]);

  const stop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const togglePause = useCallback(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    if (ctrl.isPaused()) ctrl.resume();
    else ctrl.pause();
  }, []);

  const clearResults = useCallback(() => {
    if (running) return;
    pendingResultsRef.current = [];
    setResults([]);
    setTotalScheduled(0);
    setRunError(null);
    setElapsedMs(0);
  }, [running]);

  const summary = useMemo(() => summarizeCollectionResults(results), [results]);
  const totalRunSpanMs = useMemo(() => {
    let maxSpan = elapsedMs;
    for (const r of results) {
      if (r.timing) {
        const end = r.timing.startedAtOffsetMs + r.timing.totalMs;
        if (end > maxSpan) maxSpan = end;
      }
    }
    return Math.max(maxSpan, 1);
  }, [results, elapsedMs]);
  const progressPct = totalScheduled > 0 ? Math.round((results.length / totalScheduled) * 100) : 0;
  const requestsPerSec =
    elapsedMs > 0 && results.length > 0
      ? Number(((results.length / elapsedMs) * 1000).toFixed(1))
      : 0;

  return {
    requests,
    selectedIds,
    selectedRequests,
    setSelectedIds,
    toggleSelectAll,
    toggleRequest,
    mode,
    setMode,
    iterations,
    setIterations,
    parallelConcurrency,
    setParallelConcurrency: updateConcurrency,
    delayMs,
    setDelayMs,
    iterationDelayMs,
    setIterationDelayMs,
    rateLimitPerSec,
    setRateLimitPerSec,
    retries,
    setRetries,
    retryDelayMs,
    setRetryDelayMs,
    requestOverrides,
    setRequestOverride,
    clearRequestOverrides,
    scriptTimeoutMs,
    setScriptTimeoutMs,
    stopOnError,
    setStopOnError,
    stopIterationOnError,
    setStopIterationOnError,
    persistResponses,
    setPersistResponses,
    keepVariableValues,
    setKeepVariableValues,
    iterationData,
    dataFileName,
    dataError,
    loadDataText,
    clearData,
    running,
    paused,
    runError,
    results,
    totalScheduled,
    elapsedMs,
    totalRunSpanMs,
    requestsPerSec,
    summary,
    progressPct,
    start,
    stop,
    togglePause,
    clearResults,
    resetSelectionForCollection,
  };
}
