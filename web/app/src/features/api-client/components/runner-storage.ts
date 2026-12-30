import {
  type CollectionRequestStats,
  type CollectionRunResult,
  type CollectionRunSummary,
  isResultPassed,
} from "./collection-runner";

const RUNNER_API_BASE = "/api/api-client/runner/runs";
const IDB_NAME = "harsha_runner_wal_v1";
const IDB_STORE = "pending_chunks";

const WEB_HEADERS: Record<string, string> = {
  "content-type": "application/json",
  "x-tester-client": "web",
};

export interface ServerRunMeta {
  run_id: string;
  collection_id: string;
  collection_name: string;
  label: string;
  mode: string;
  status: "running" | "completed" | "stopped" | "failed";
  total_scheduled: number;
  completed: number;
  passed: number;
  failed: number;
  skipped: number;
  avg_ms: number;
  p50_ms: number;
  p95_ms: number;
  p99_ms: number;
  elapsed_ms: number;
  last_chunk_seq: number;
  stored_rows: number;
  storage_bytes: number;
  started_at: number;
  finished_at: number | null;
}

export interface ServerRunResultsPage {
  run_id: string;
  offset: number;
  limit: number;
  total_stored: number;
  has_more: boolean;
  items: CollectionRunResult[];
}

/**
 * Fixed-memory (~2 KB) log-linear latency histogram (HDR-style) for O(1) streaming
 * P50 / P95 / P99 estimation across 1,000,000+ requests without array sorting.
 *
 * Resolution:
 * - [0..255 ms]: exact 1 ms buckets (256 buckets)
 * - [256..1023 ms]: 4 ms buckets (192 buckets)
 * - [1024..4095 ms]: 16 ms buckets (192 buckets)
 * - [4096..16383 ms]: 64 ms buckets (192 buckets)
 * - [16384..65535 ms]: 256 ms buckets (192 buckets)
 * - [65536..262143 ms]: 1024 ms buckets (192 buckets)
 * - >= 262144 ms: overflow bucket (1 bucket)
 */
export class StreamingLatencyHistogram {
  private readonly counts = new Uint32Array(1217);
  private total = 0;

  private static bucketFor(ms: number): number {
    const v = ms <= 0 ? 0 : Math.floor(ms);
    if (v < 256) return v;
    if (v < 1024) return 256 + ((v - 256) >> 2);
    if (v < 4096) return 448 + ((v - 1024) >> 4);
    if (v < 16384) return 640 + ((v - 4096) >> 6);
    if (v < 65536) return 832 + ((v - 16384) >> 8);
    if (v < 262144) return 1024 + ((v - 65536) >> 10);
    return 1216;
  }

  private static valueFor(idx: number): number {
    if (idx < 256) return idx;
    if (idx < 448) return 256 + ((idx - 256) << 2) + 2;
    if (idx < 640) return 1024 + ((idx - 448) << 4) + 8;
    if (idx < 832) return 4096 + ((idx - 640) << 6) + 32;
    if (idx < 1024) return 16384 + ((idx - 832) << 8) + 128;
    if (idx < 1216) return 65536 + ((idx - 1024) << 10) + 512;
    return 262144;
  }

  record(ms: number): void {
    if (!Number.isFinite(ms)) return;
    const idx = StreamingLatencyHistogram.bucketFor(ms);
    this.counts[idx] = (this.counts[idx] ?? 0) + 1;
    this.total += 1;
  }

  percentile(p: number): number {
    if (this.total === 0) return 0;
    const target = Math.max(1, Math.ceil((Math.min(100, Math.max(0, p)) / 100) * this.total));
    let seen = 0;
    for (let i = 0; i < this.counts.length; i += 1) {
      seen += this.counts[i] ?? 0;
      if (seen >= target) return StreamingLatencyHistogram.valueFor(i);
    }
    return StreamingLatencyHistogram.valueFor(this.counts.length - 1);
  }

  reset(): void {
    this.counts.fill(0);
    this.total = 0;
  }
}

interface EndpointAccumulator {
  requestId: string;
  name: string;
  method: CollectionRequestStats["method"];
  sortOrder: number;
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  durationSum: number;
  executedCount: number;
  minDurationMs: number;
  maxDurationMs: number;
  latestStatus: number | null;
  histogram: StreamingLatencyHistogram;
}

/**
 * O(1)-per-request streaming aggregator across arbitrarily large runs (1M+ requests).
 * Keeps RAM constant (~2 KB per endpoint) while producing exact counts and HDR percentiles.
 */
export class StreamingRunStats {
  total = 0;
  passed = 0;
  failed = 0;
  skipped = 0;
  passedTests = 0;
  totalTests = 0;
  totalDurationMs = 0;
  executedCount = 0;
  minDurationMs = Number.POSITIVE_INFINITY;
  maxDurationMs = 0;
  maxSpanMs = 0;
  readonly histogram = new StreamingLatencyHistogram();
  private readonly endpoints = new Map<string, EndpointAccumulator>();
  private nextOrder = 0;

  record(item: CollectionRunResult): void {
    this.total += 1;
    const ok = isResultPassed(item);
    if (item.skipped) {
      this.skipped += 1;
    } else if (ok) {
      this.passed += 1;
    } else {
      this.failed += 1;
    }

    this.passedTests += item.passedTests;
    this.totalTests += item.totalTests;

    let ep = this.endpoints.get(item.request.id);
    if (!ep) {
      ep = {
        requestId: item.request.id,
        name: item.request.name,
        method: item.request.method,
        sortOrder: this.nextOrder++,
        total: 0,
        passed: 0,
        failed: 0,
        skipped: 0,
        durationSum: 0,
        executedCount: 0,
        minDurationMs: Number.POSITIVE_INFINITY,
        maxDurationMs: 0,
        latestStatus: null,
        histogram: new StreamingLatencyHistogram(),
      };
      this.endpoints.set(item.request.id, ep);
    }

    ep.total += 1;
    if (item.status !== null) ep.latestStatus = item.status;
    if (item.skipped) {
      ep.skipped += 1;
    } else {
      if (ok) ep.passed += 1;
      else ep.failed += 1;

      const d = Math.max(0, Math.round(item.durationMs));
      this.executedCount += 1;
      this.totalDurationMs += d;
      if (d < this.minDurationMs) this.minDurationMs = d;
      if (d > this.maxDurationMs) this.maxDurationMs = d;
      this.histogram.record(d);

      ep.executedCount += 1;
      ep.durationSum += d;
      if (d < ep.minDurationMs) ep.minDurationMs = d;
      if (d > ep.maxDurationMs) ep.maxDurationMs = d;
      ep.histogram.record(d);

      if (item.timing) {
        const end = item.timing.startedAtOffsetMs + item.timing.totalMs;
        if (end > this.maxSpanMs) this.maxSpanMs = end;
      }
    }
  }

  toSummary(): CollectionRunSummary & { p99DurationMs: number } {
    const requests: CollectionRequestStats[] = Array.from(this.endpoints.values())
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((ep) => ({
        requestId: ep.requestId,
        name: ep.name,
        method: ep.method,
        total: ep.total,
        passed: ep.passed,
        failed: ep.failed,
        skipped: ep.skipped,
        averageDurationMs: ep.executedCount > 0 ? Math.round(ep.durationSum / ep.executedCount) : 0,
        minDurationMs: Number.isFinite(ep.minDurationMs) ? ep.minDurationMs : 0,
        maxDurationMs: ep.maxDurationMs,
        p95DurationMs: ep.histogram.percentile(95),
        latestStatus: ep.latestStatus,
      }));

    return {
      total: this.total,
      passed: this.passed,
      failed: this.failed,
      skipped: this.skipped,
      totalAssertions: this.totalTests,
      passedAssertions: this.passedTests,
      passedTests: this.passedTests,
      totalTests: this.totalTests,
      totalDurationMs: this.totalDurationMs,
      averageDurationMs:
        this.executedCount > 0 ? Math.round(this.totalDurationMs / this.executedCount) : 0,
      minDurationMs: Number.isFinite(this.minDurationMs) ? this.minDurationMs : 0,
      maxDurationMs: this.maxDurationMs,
      p50DurationMs: this.histogram.percentile(50),
      p95DurationMs: this.histogram.percentile(95),
      p99DurationMs: this.histogram.percentile(99),
      requests,
    };
  }

  toServerSummary(elapsedMs: number): Record<string, number> {
    return {
      completed: this.total,
      passed: this.passed,
      failed: this.failed,
      skipped: this.skipped,
      avg_ms: this.executedCount > 0 ? Math.round(this.totalDurationMs / this.executedCount) : 0,
      p50_ms: this.histogram.percentile(50),
      p95_ms: this.histogram.percentile(95),
      p99_ms: this.histogram.percentile(99),
      elapsed_ms: Math.max(0, Math.round(elapsedMs)),
    };
  }
}

// --- IndexedDB Crash-Safe Write-Ahead Log (WAL) ---

interface PendingSpoolRecord {
  key: string; // `${runId}:${chunkSeq}`
  runId: string;
  chunkSeq: number;
  rows: CollectionRunResult[];
  summary: Record<string, number>;
  createdAt: number;
}

function hasIndexedDb(): boolean {
  return typeof indexedDB !== "undefined";
}

function openWalDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: "key" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPut(record: PendingSpoolRecord): Promise<void> {
  const db = await openWalDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

async function idbDelete(key: string): Promise<void> {
  const db = await openWalDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).delete(key);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

async function idbGetAll(): Promise<PendingSpoolRecord[]> {
  const db = await openWalDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => {
        db.close();
        resolve((req.result as PendingSpoolRecord[]) ?? []);
      };
      req.onerror = () => {
        db.close();
        resolve([]);
      };
    } catch {
      db.close();
      resolve([]);
    }
  });
}

async function gzipEncodeJson(payload: unknown): Promise<{ body: BodyInit; gzipped: boolean }> {
  const json = JSON.stringify(payload);
  if (typeof CompressionStream === "undefined") {
    return { body: json, gzipped: false };
  }
  try {
    const stream = new Blob([json]).stream().pipeThrough(new CompressionStream("gzip"));
    const buf = await new Response(stream).arrayBuffer();
    return { body: buf, gzipped: true };
  } catch {
    return { body: json, gzipped: false };
  }
}

/**
 * Strip heavy fields on passed rows when persistResponses is disabled,
 * while always preserving full responseBody/headers on failures for debugging.
 */
export function compactResultForStorage(
  item: CollectionRunResult,
  persistResponses: boolean,
): CollectionRunResult {
  const keepFull = persistResponses || !isResultPassed(item);
  if (keepFull) return item;
  return {
    ...item,
    responseBody: "",
    responseHeaders: undefined,
    requestSnapshot: undefined,
  };
}

// --- Server Storage API ---

export async function createServerRun(input: {
  runId: string;
  collectionId: string;
  collectionName: string;
  label: string;
  mode: string;
  totalScheduled: number;
}): Promise<ServerRunMeta | null> {
  try {
    const res = await fetch(RUNNER_API_BASE, {
      method: "POST",
      credentials: "include",
      headers: WEB_HEADERS,
      body: JSON.stringify({
        run_id: input.runId,
        collection_id: input.collectionId,
        collection_name: input.collectionName,
        label: input.label,
        mode: input.mode,
        total_scheduled: input.totalScheduled,
      }),
    });
    if (!res.ok) return null;
    return (await res.json()) as ServerRunMeta;
  } catch {
    return null;
  }
}

async function uploadChunkToServer(record: PendingSpoolRecord): Promise<{
  ok: boolean;
  storageBytes?: number;
}> {
  try {
    const { body, gzipped } = await gzipEncodeJson({
      chunk_seq: record.chunkSeq,
      rows: record.rows,
      summary: record.summary,
    });
    const headers: Record<string, string> = { ...WEB_HEADERS };
    if (gzipped) headers["content-encoding"] = "gzip";
    const res = await fetch(`${RUNNER_API_BASE}/${encodeURIComponent(record.runId)}/chunks`, {
      method: "POST",
      credentials: "include",
      headers,
      body,
    });
    if (!res.ok) return { ok: false };
    const data = (await res.json()) as { storage_bytes?: number };
    return { ok: true, storageBytes: data.storage_bytes };
  } catch {
    return { ok: false };
  }
}

export async function finishServerRun(
  runId: string,
  status: "completed" | "stopped" | "failed",
  summary: Record<string, number>,
): Promise<ServerRunMeta | null> {
  try {
    const res = await fetch(`${RUNNER_API_BASE}/${encodeURIComponent(runId)}/finish`, {
      method: "POST",
      credentials: "include",
      headers: WEB_HEADERS,
      body: JSON.stringify({ status, summary }),
    });
    if (!res.ok) return null;
    return (await res.json()) as ServerRunMeta;
  } catch {
    return null;
  }
}

export async function listServerRuns(limit = 50): Promise<ServerRunMeta[]> {
  try {
    const res = await fetch(`${RUNNER_API_BASE}?limit=${limit}`, {
      credentials: "include",
      headers: { "x-tester-client": "web" },
    });
    if (!res.ok) return [];
    return (await res.json()) as ServerRunMeta[];
  } catch {
    return [];
  }
}

export async function queryServerRunResults(
  runId: string,
  params: { offset?: number; limit?: number; status?: "all" | "passed" | "failed" | "skipped" },
): Promise<ServerRunResultsPage | null> {
  try {
    const qs = new URLSearchParams();
    if (params.offset !== undefined) qs.set("offset", String(params.offset));
    if (params.limit !== undefined) qs.set("limit", String(params.limit));
    if (params.status) qs.set("status", params.status);
    const res = await fetch(
      `${RUNNER_API_BASE}/${encodeURIComponent(runId)}/results?${qs.toString()}`,
      {
        credentials: "include",
        headers: { "x-tester-client": "web" },
      },
    );
    if (!res.ok) return null;
    return (await res.json()) as ServerRunResultsPage;
  } catch {
    return null;
  }
}

export function getServerRunExportUrl(runId: string): string {
  return `${RUNNER_API_BASE}/${encodeURIComponent(runId)}/export`;
}

export async function deleteServerRun(runId: string): Promise<void> {
  try {
    await fetch(`${RUNNER_API_BASE}/${encodeURIComponent(runId)}`, {
      method: "DELETE",
      credentials: "include",
      headers: { "x-tester-client": "web" },
    });
  } catch {
    // best-effort cleanup
  }
}

/**
 * Drain any un-acknowledged chunks left in IndexedDB after a reload or transient offline period.
 */
export async function drainPendingSpoolChunks(): Promise<number> {
  const pending = await idbGetAll();
  if (pending.length === 0) return 0;
  pending.sort((a, b) => a.chunkSeq - b.chunkSeq);
  let drained = 0;
  for (const rec of pending) {
    const res = await uploadChunkToServer(rec);
    if (res.ok) {
      await idbDelete(rec.key);
      drained += 1;
    }
  }
  return drained;
}

/**
 * Per-run crash-safe spooler:
 * 1. Batches up to `chunkSize` (default 500) rows or flushes every `flushIntervalMs` (1500ms).
 * 2. Writes each batch to IndexedDB WAL first.
 * 3. Compresses with gzip and uploads to server with monotonic `chunkSeq`.
 * 4. Deletes from IndexedDB ONLY after server `200 OK` ack.
 */
export class RunnerChunkSpooler {
  private buffer: CollectionRunResult[] = [];
  private nextSeq = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private chain: Promise<void> = Promise.resolve();
  private closed = false;

  constructor(
    readonly runId: string,
    private readonly persistResponses: boolean,
    private readonly getSummary: () => Record<string, number>,
    private readonly onStorageBytes?: (bytes: number) => void,
    private readonly chunkSize = 500,
    private readonly flushIntervalMs = 1500,
  ) {}

  enqueue(item: CollectionRunResult): void {
    if (this.closed) return;
    this.buffer.push(compactResultForStorage(item, this.persistResponses));
    if (this.buffer.length >= this.chunkSize) {
      this.scheduleFlush(true);
    } else if (this.timer === null) {
      this.timer = setTimeout(() => {
        this.timer = null;
        this.scheduleFlush(false);
      }, this.flushIntervalMs);
    }
  }

  private scheduleFlush(immediate: boolean): void {
    if (immediate && this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.buffer.length === 0) return;
    const rows = this.buffer;
    this.buffer = [];
    const chunkSeq = this.nextSeq++;
    const record: PendingSpoolRecord = {
      key: `${this.runId}:${chunkSeq}`,
      runId: this.runId,
      chunkSeq,
      rows,
      summary: this.getSummary(),
      createdAt: Date.now(),
    };

    this.chain = this.chain.then(async () => {
      await idbPut(record);
      const res = await uploadChunkToServer(record);
      if (res.ok) {
        await idbDelete(record.key);
        if (typeof res.storageBytes === "number") {
          this.onStorageBytes?.(res.storageBytes);
        }
      }
    });
  }

  async flushAndClose(): Promise<void> {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.scheduleFlush(true);
    this.closed = true;
    await this.chain;
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
