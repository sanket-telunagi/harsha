import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { registerSessionResetHandler } from "@/features/auth/status";
import { runScript } from "../../api-studio/scripts/run";
import { preallocateSequencesForCode } from "../../tables/sequences-api";
import { tablesApi } from "../../tables/tables-api";
import { apiClient, type CollectionDetail, type RequestSummary } from "../api";
import {
  COLLECTION_SCRIPT_TIMEOUT_MS,
  type CollectionExecutionMode,
  type CollectionRunController,
  type CollectionRunResult,
  type CollectionRunSummary,
  DEFAULT_PARALLEL_CONCURRENCY,
  MAX_PARALLEL_CONCURRENCY,
  MAX_REQUEST_RETRIES,
  MAX_RUN_ITERATIONS,
  parseIterationData,
  type RequestExecutionOverride,
  runCollection,
} from "./collection-runner";
import {
  createServerRun,
  deleteServerRun,
  drainPendingSpoolChunks,
  finishServerRun,
  getServerRunExportUrl,
  queryServerRunResults,
  RunnerChunkSpooler,
  StreamingRunStats,
} from "./runner-storage";

const MAX_UI_RESULT_ROWS = 200;
const UI_FLUSH_INTERVAL_MS = 250;

export interface RunnerJobSnapshot {
  runId: string;
  collectionId: string;
  collectionName: string;
  label: string;
  mode: CollectionExecutionMode;
  running: boolean;
  paused: boolean;
  status: "running" | "completed" | "stopped" | "failed";
  runError: string | null;
  totalScheduled: number;
  completedCount: number;
  elapsedMs: number;
  liveConcurrency: number;
  adaptiveConcurrency: boolean;
  storageBytes: number;
  results: CollectionRunResult[];
  summary: CollectionRunSummary & { p99DurationMs: number };
  maxSpanMs: number;
  startedAt: number;
  /** Offset into server-persisted results when user loads older pages. */
  olderLoadedCount: number;
}

interface InternalRunJob {
  snapshot: RunnerJobSnapshot;
  abortController: AbortController;
  controller: CollectionRunController | null;
  stats: StreamingRunStats;
  spooler: RunnerChunkSpooler;
  pendingTail: CollectionRunResult[];
  startedPerfMs: number;
  flushTimer: ReturnType<typeof setTimeout> | null;
}

const EMPTY_SUMMARY: CollectionRunSummary & { p99DurationMs: number } = {
  total: 0,
  passed: 0,
  failed: 0,
  skipped: 0,
  totalAssertions: 0,
  passedAssertions: 0,
  passedTests: 0,
  totalTests: 0,
  totalDurationMs: 0,
  averageDurationMs: 0,
  minDurationMs: 0,
  maxDurationMs: 0,
  p50DurationMs: 0,
  p95DurationMs: 0,
  p99DurationMs: 0,
  requests: [],
};

// --- Module-level Multi-Run Store (survives collection switches & supports parallel runs) ---

const jobsMap = new Map<string, InternalRunJob>();
const storeListeners = new Set<() => void>();
let drainedOnStartup = false;

function emitStoreChange() {
  for (const listener of storeListeners) listener();
}

registerSessionResetHandler(() => {
  for (const job of jobsMap.values()) {
    if (job.flushTimer !== null) {
      clearTimeout(job.flushTimer);
      job.flushTimer = null;
    }
    job.abortController.abort();
  }
  jobsMap.clear();
  drainedOnStartup = false;
  emitStoreChange();
});

function getOrderedSnapshots(): RunnerJobSnapshot[] {
  return Array.from(jobsMap.values())
    .map((j) => j.snapshot)
    .sort((a, b) => b.startedAt - a.startedAt);
}

function flushJobToSnapshot(job: InternalRunJob) {
  if (job.flushTimer !== null) {
    clearTimeout(job.flushTimer);
    job.flushTimer = null;
  }
  const batch = job.pendingTail;
  job.pendingTail = [];

  let nextResults = job.snapshot.results;
  if (batch.length > 0) {
    const combined = nextResults.length + batch.length;
    if (combined <= MAX_UI_RESULT_ROWS) {
      nextResults = [...nextResults, ...batch];
    } else if (batch.length >= MAX_UI_RESULT_ROWS) {
      nextResults = batch.slice(-MAX_UI_RESULT_ROWS);
    } else {
      nextResults = [...nextResults.slice(-(MAX_UI_RESULT_ROWS - batch.length)), ...batch];
    }
  }

  job.snapshot = {
    ...job.snapshot,
    completedCount: job.stats.total,
    elapsedMs: Math.max(0, Math.round(performance.now() - job.startedPerfMs)),
    results: nextResults,
    summary: job.stats.toSummary(),
    maxSpanMs: job.stats.maxSpanMs,
  };
  emitStoreChange();
}

function makeRunId(prefix: string): string {
  const safe = prefix.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 12) || "run";
  const rand = Math.random().toString(36).slice(2, 8);
  return `${safe}_${Date.now().toString(36)}_${rand}`;
}

export interface UseCollectionRunnerOptions {
  collection: CollectionDetail | null;
  activeEnvironmentId: string | null;
  sessionVariables: Record<string, string>;
  environmentVariables: Record<string, string>;
  onCommitVariables?: (variables: Record<string, string>) => void;
  resetOnCollectionChange?: boolean;
  confirmScriptTrust?: (collectionName: string) => Promise<boolean>;
}

export function useCollectionRunner({
  collection,
  activeEnvironmentId,
  sessionVariables,
  environmentVariables,
  onCommitVariables,
  resetOnCollectionChange = true,
  confirmScriptTrust,
}: UseCollectionRunnerOptions) {
  const requests = collection?.requests ?? [];

  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set(requests.map((r) => r.id)),
  );
  const [mode, setMode] = useState<CollectionExecutionMode>("parallel-iterations");
  const [iterations, setIterations] = useState(1);
  const [maxIterations, setMaxIterations] = useState(MAX_RUN_ITERATIONS);
  const [maxConcurrency, setMaxConcurrency] = useState(MAX_PARALLEL_CONCURRENCY);
  const [adaptiveConcurrency, setAdaptiveConcurrency] = useState(true);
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
  const [keepVariableValues, setKeepVariableValues] = useState(true);
  const [iterationData, setIterationData] = useState<Record<string, string>[]>([]);
  const [dataFileName, setDataFileName] = useState<string | null>(null);
  const [dataError, setDataError] = useState<string | null>(null);

  const [runs, setRuns] = useState<RunnerJobSnapshot[]>(() => getOrderedSnapshots());
  const [activeRunId, setActiveRunId] = useState<string | null>(() => {
    const all = getOrderedSnapshots();
    const forCol = collection ? all.find((r) => r.collectionId === collection.summary.id) : null;
    return forCol?.runId ?? all[0]?.runId ?? null;
  });
  const [loadingOlder, setLoadingOlder] = useState(false);

  // Subscribe to multi-run store & drain any leftover IndexedDB WAL chunks once on startup
  useEffect(() => {
    const onChange = () => {
      setRuns(getOrderedSnapshots());
    };
    storeListeners.add(onChange);
    if (!drainedOnStartup) {
      drainedOnStartup = true;
      void drainPendingSpoolChunks();
    }
    return () => {
      storeListeners.delete(onChange);
    };
  }, []);

  const [pendingTrustPrompt, setPendingTrustPrompt] = useState<{
    collectionName: string;
    resolve: (ok: boolean) => void;
  } | null>(null);

  const defaultConfirmScriptTrust = useCallback(
    (collectionName: string) =>
      confirmScriptTrust
        ? confirmScriptTrust(collectionName)
        : new Promise<boolean>((resolve) => {
            setPendingTrustPrompt({ collectionName, resolve });
          }),
    [confirmScriptTrust],
  );

  const resolveTrustPrompt = useCallback((accepted: boolean) => {
    setPendingTrustPrompt((prev) => {
      prev?.resolve(accepted);
      return null;
    });
  }, []);

  const resetSelectionForCollection = useCallback((target: CollectionDetail) => {
    lastCollectionIdRef.current = target.summary.id;
    setSelectedIds(new Set(target.requests.map((r) => r.id)));
    setRequestOverrides({});
    const matchingRun = getOrderedSnapshots().find((r) => r.collectionId === target.summary.id);
    if (matchingRun) {
      setActiveRunId(matchingRun.runId);
    }
  }, []);

  // When switching collections, update selected requests WITHOUT aborting any active runs!
  const lastCollectionIdRef = useRef<string | null>(collection?.summary.id ?? null);
  useEffect(() => {
    if (!resetOnCollectionChange) return;
    const nextId = collection?.summary.id ?? null;
    if (nextId !== lastCollectionIdRef.current) {
      lastCollectionIdRef.current = nextId;
      setSelectedIds(new Set(collection?.requests.map((r) => r.id) ?? []));
      setRequestOverrides({});
      const matchingRun = nextId
        ? getOrderedSnapshots().find((r) => r.collectionId === nextId)
        : null;
      if (matchingRun) {
        setActiveRunId(matchingRun.runId);
      }
      return;
    }
    if (collection) {
      setSelectedIds((prev) => {
        const valid = new Set(collection.requests.map((r) => r.id));
        const kept = new Set([...prev].filter((id) => valid.has(id)));
        return kept.size === 0 && prev.size === 0 ? valid : kept;
      });
    }
  }, [collection, resetOnCollectionChange]);

  const selectedRequests = useMemo<RequestSummary[]>(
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

  const activeRun = useMemo<RunnerJobSnapshot | null>(() => {
    if (activeRunId) {
      const exact = runs.find((r) => r.runId === activeRunId);
      if (exact) return exact;
    }
    if (collection) {
      const forCol = runs.find((r) => r.collectionId === collection.summary.id);
      if (forCol) return forCol;
    }
    return runs[0] ?? null;
  }, [runs, activeRunId, collection]);

  const updateConcurrency = useCallback(
    (value: number) => {
      const cap = Math.max(1, Math.floor(maxConcurrency) || MAX_PARALLEL_CONCURRENCY);
      const clamped = Math.min(cap, Math.max(1, Math.floor(value) || 1));
      setAdaptiveConcurrency(false);
      setParallelConcurrency(clamped);
      if (activeRun) {
        const job = jobsMap.get(activeRun.runId);
        if (job?.controller) {
          job.controller.setConcurrency(clamped);
          job.snapshot = {
            ...job.snapshot,
            adaptiveConcurrency: false,
            liveConcurrency: clamped,
          };
          emitStoreChange();
        }
      }
    },
    [maxConcurrency, activeRun],
  );

  const loadDataText = useCallback(
    (raw: string, fileName?: string) => {
      try {
        const rows = parseIterationData(raw, fileName ?? "auto");
        if (rows.length === 0) {
          setDataError("Data file has no rows (needs JSON array or CSV with header + rows).");
          return;
        }
        setIterationData(rows);
        setDataFileName(fileName ?? "Inline data");
        setDataError(null);
        const cap = Math.max(1, Math.floor(maxIterations) || MAX_RUN_ITERATIONS);
        setIterations(Math.min(cap, rows.length));
      } catch (err) {
        setDataError(err instanceof Error ? err.message : "Could not parse data file.");
      }
    },
    [maxIterations],
  );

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

  const launchRun = useCallback(
    async (targetRequests: RequestSummary[], customLabel?: string) => {
      if (targetRequests.length === 0 || !collection) return;
      const iterCap = Math.max(1, Math.floor(maxIterations) || MAX_RUN_ITERATIONS);
      const concCap = Math.max(1, Math.floor(maxConcurrency) || MAX_PARALLEL_CONCURRENCY);
      const safeIterations = Math.max(1, Math.min(iterCap, Math.floor(iterations) || 1));
      const total = safeIterations * targetRequests.length;
      const runId = makeRunId(collection.summary.id);
      const label =
        customLabel ??
        (targetRequests.length === 1
          ? `${targetRequests[0]!.method} ${targetRequests[0]!.name}`
          : collection.summary.name);

      const abortController = new AbortController();
      const stats = new StreamingRunStats();
      const startedPerfMs = performance.now();
      const startedAt = Date.now();

      const spooler = new RunnerChunkSpooler(
        runId,
        persistResponses,
        () => stats.toServerSummary(performance.now() - startedPerfMs),
        (bytes) => {
          const j = jobsMap.get(runId);
          if (j) {
            j.snapshot = { ...j.snapshot, storageBytes: bytes };
            emitStoreChange();
          }
        },
      );

      const job: InternalRunJob = {
        snapshot: {
          runId,
          collectionId: collection.summary.id,
          collectionName: collection.summary.name,
          label,
          mode,
          running: true,
          paused: false,
          status: "running",
          runError: null,
          totalScheduled: total,
          completedCount: 0,
          elapsedMs: 0,
          liveConcurrency: adaptiveConcurrency ? concCap : Math.min(concCap, parallelConcurrency),
          adaptiveConcurrency,
          storageBytes: 0,
          results: [],
          summary: EMPTY_SUMMARY,
          maxSpanMs: 0,
          startedAt,
          olderLoadedCount: 0,
        },
        abortController,
        controller: null,
        stats,
        spooler,
        pendingTail: [],
        startedPerfMs,
        flushTimer: null,
      };

      jobsMap.set(runId, job);
      setActiveRunId(runId);
      emitStoreChange();

      // Register run metadata on server (non-blocking; spooler WAL handles offline recovery)
      void createServerRun({
        runId,
        collectionId: collection.summary.id,
        collectionName: collection.summary.name,
        label,
        mode,
        totalScheduled: total,
      });

      let finalStatus: "completed" | "stopped" | "failed" = "completed";
      try {
        await runCollection({
          collection,
          requests: targetRequests,
          iterations: safeIterations,
          maxIterations: iterCap,
          maxConcurrency: concCap,
          retainResults: false,
          mode,
          parallel: mode !== "sequential",
          parallelConcurrency: adaptiveConcurrency
            ? concCap
            : Math.min(concCap, parallelConcurrency),
          adaptiveConcurrency,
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
          confirmScriptTrust: defaultConfirmScriptTrust,
          signal: abortController.signal,
          loadRequest: apiClient.getRequest,
          send: apiClient.send,
          runScript: (input, timeoutMs, options) => runScript(input, timeoutMs, options),
          sequences: preallocateSequencesForCode,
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
            job.controller = ctrl;
          },
          onPauseChange: (isPaused) => {
            job.snapshot = { ...job.snapshot, paused: isPaused };
            emitStoreChange();
          },
          onConcurrencyChange: (nextConc) => {
            job.snapshot = { ...job.snapshot, liveConcurrency: nextConc };
            emitStoreChange();
          },
          onVariablesCommit: (vars) => {
            onCommitVariables?.(vars);
          },
          onResult: (item) => {
            stats.record(item);
            spooler.enqueue(item);
            job.pendingTail.push(item);
            // Keep pendingTail bounded even if hundreds of requests finish within one 250ms tick
            if (job.pendingTail.length > MAX_UI_RESULT_ROWS * 2) {
              job.pendingTail = job.pendingTail.slice(-MAX_UI_RESULT_ROWS);
            }
            if (job.flushTimer === null) {
              job.flushTimer = setTimeout(() => flushJobToSnapshot(job), UI_FLUSH_INTERVAL_MS);
            }
          },
        });
        if (abortController.signal.aborted) finalStatus = "stopped";
      } catch (error) {
        finalStatus = "failed";
        job.snapshot = {
          ...job.snapshot,
          runError: error instanceof Error ? error.message : String(error),
        };
      } finally {
        flushJobToSnapshot(job);
        const elapsed = Math.max(0, Math.round(performance.now() - startedPerfMs));
        job.snapshot = {
          ...job.snapshot,
          running: false,
          paused: false,
          status: finalStatus,
          elapsedMs: elapsed,
        };
        job.controller = null;
        emitStoreChange();
        await spooler.flushAndClose();
        const meta = await finishServerRun(runId, finalStatus, stats.toServerSummary(elapsed));
        if (meta && jobsMap.has(runId)) {
          job.snapshot = { ...job.snapshot, storageBytes: meta.storage_bytes };
          emitStoreChange();
        }
      }
    },
    [
      collection,
      iterations,
      maxIterations,
      maxConcurrency,
      adaptiveConcurrency,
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
      defaultConfirmScriptTrust,
      onCommitVariables,
    ],
  );

  const start = useCallback(() => launchRun(selectedRequests), [launchRun, selectedRequests]);

  const startRequestRun = useCallback(
    (request: RequestSummary) => launchRun([request], `${request.method} ${request.name}`),
    [launchRun],
  );

  const stopRun = useCallback((runId: string) => {
    jobsMap.get(runId)?.abortController.abort();
  }, []);

  const stop = useCallback(() => {
    if (activeRun) stopRun(activeRun.runId);
  }, [activeRun, stopRun]);

  const togglePauseRun = useCallback((runId: string) => {
    const ctrl = jobsMap.get(runId)?.controller;
    if (!ctrl) return;
    if (ctrl.isPaused()) ctrl.resume();
    else ctrl.pause();
  }, []);

  const togglePause = useCallback(() => {
    if (activeRun) togglePauseRun(activeRun.runId);
  }, [activeRun, togglePauseRun]);

  const removeRun = useCallback(
    (runId: string) => {
      const job = jobsMap.get(runId);
      if (job?.snapshot.running) {
        job.abortController.abort();
      }
      if (job?.flushTimer) clearTimeout(job.flushTimer);
      jobsMap.delete(runId);
      void deleteServerRun(runId);
      if (activeRunId === runId) {
        setActiveRunId(getOrderedSnapshots()[0]?.runId ?? null);
      }
      emitStoreChange();
    },
    [activeRunId],
  );

  const clearResults = useCallback(() => {
    if (!activeRun || activeRun.running) return;
    removeRun(activeRun.runId);
  }, [activeRun, removeRun]);

  const loadOlderResults = useCallback(async () => {
    if (!activeRun || loadingOlder) return;
    const job = jobsMap.get(activeRun.runId);
    if (!job) return;
    setLoadingOlder(true);
    try {
      const page = await queryServerRunResults(activeRun.runId, {
        offset: activeRun.olderLoadedCount,
        limit: 200,
        status: "all",
      });
      if (page && page.items.length > 0) {
        const existingIds = new Set(job.snapshot.results.map((r) => r.id));
        const fresh = page.items.filter((r) => !existingIds.has(r.id));
        job.snapshot = {
          ...job.snapshot,
          results: [...fresh, ...job.snapshot.results],
          olderLoadedCount: activeRun.olderLoadedCount + page.items.length,
        };
        emitStoreChange();
      }
    } finally {
      setLoadingOlder(false);
    }
  }, [activeRun, loadingOlder]);

  const running = activeRun?.running ?? false;
  const paused = activeRun?.paused ?? false;
  const runError = activeRun?.runError ?? null;
  const results = activeRun?.results ?? [];
  const completedCount = activeRun?.completedCount ?? 0;
  const totalScheduled = activeRun?.totalScheduled ?? 0;
  const elapsedMs = activeRun?.elapsedMs ?? 0;
  const liveConcurrency = activeRun?.liveConcurrency ?? parallelConcurrency;
  const storageBytes = activeRun?.storageBytes ?? 0;
  const summary = activeRun?.summary ?? EMPTY_SUMMARY;
  const totalRunSpanMs = Math.max(elapsedMs, activeRun?.maxSpanMs ?? 0, 1);
  const progressPct = totalScheduled > 0 ? Math.round((completedCount / totalScheduled) * 100) : 0;
  const requestsPerSec =
    elapsedMs > 0 && completedCount > 0
      ? Number(((completedCount / elapsedMs) * 1000).toFixed(1))
      : 0;
  const activeRunsCount = useMemo(() => runs.filter((r) => r.running).length, [runs]);
  const hasOlderOnServer = completedCount > results.length;
  const exportRunUrl = activeRun ? getServerRunExportUrl(activeRun.runId) : null;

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
    maxIterations,
    setMaxIterations,
    maxConcurrency,
    setMaxConcurrency,
    adaptiveConcurrency,
    setAdaptiveConcurrency,
    parallelConcurrency,
    setParallelConcurrency: updateConcurrency,
    liveConcurrency,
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
    // Active run view
    runs,
    activeRunId: activeRun?.runId ?? null,
    activeRunsCount,
    selectRun: setActiveRunId,
    running,
    paused,
    runError,
    results,
    completedCount,
    totalScheduled,
    elapsedMs,
    totalRunSpanMs,
    requestsPerSec,
    storageBytes,
    hasOlderOnServer,
    loadingOlder,
    loadOlderResults,
    exportRunUrl,
    summary,
    progressPct,
    start,
    startRequestRun,
    stop,
    stopRun,
    togglePause,
    togglePauseRun,
    removeRun,
    clearResults,
    resetSelectionForCollection,
    pendingTrustPrompt,
    resolveTrustPrompt,
  };
}
