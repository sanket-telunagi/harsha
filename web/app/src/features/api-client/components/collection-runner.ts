import { randomUUID } from "@/lib/utils";
import { ApiError } from "../../../api/client";
import type { RunScriptOptions } from "../../api-studio/scripts/run";
import type {
  ScriptInput,
  ScriptLog,
  ScriptOutput,
  ScriptSequenceValue,
  ScriptTableWriteOp,
  VariableScope,
} from "../../api-studio/scripts/types";
import type {
  CollectionDetail,
  ExecuteInput,
  ExecuteResponse,
  RequestDetail,
  RequestSummary,
} from "../api";
import {
  applyCookieJarUpdates,
  applyPreScriptToExecuteInput,
  createSendRequestBridge,
  extractResponseCookies,
  getMatchingCookies,
  mergeCookieJarIntoHeaders,
  resolveEffectiveRoute,
  type StoredCookie,
  storeResponseCookies,
} from "../model";

export const MAX_PARALLEL_CONCURRENCY = 500;
export const DEFAULT_PARALLEL_CONCURRENCY = MAX_PARALLEL_CONCURRENCY;
export const MAX_RUN_ITERATIONS = 1_000_000;
export const MAX_REQUEST_RETRIES = 10;
export const COLLECTION_SCRIPT_TIMEOUT_MS = 30_000;

export type CollectionExecutionMode = "parallel-requests" | "parallel-iterations" | "sequential";

export interface RequestExecutionOverride {
  retries?: number;
  delayMs?: number;
  retryDelayMs?: number;
}

export interface RunTimingBreakdown {
  startedAtOffsetMs: number;
  preScriptMs: number;
  httpMs: number;
  postScriptMs: number;
  delayMs: number;
  totalMs: number;
}

export interface RunAttemptRecord {
  attempt: number;
  status: number | null;
  statusText: string;
  durationMs: number;
  error: string | null;
}

export interface RunRequestSnapshot {
  method: RequestSummary["method"];
  url: string;
  headers: ExecuteInput["headers"];
  bodyType: RequestDetail["data"]["body_type"];
  body: string | null;
}

export interface RunVariableEvent {
  key: string;
  action: "created" | "updated" | "unset";
  phase: "pre-request" | "post-response";
  scope: VariableScope;
  previousValue: string | null;
  value: string | null;
}

export interface RunVariablesSnapshot {
  resolved: Record<string, string>;
  used: string[];
  changes: RunVariableEvent[];
}

export interface RunConsoleEntry {
  phase: "pre-request" | "post-response";
  level: ScriptLog["level"];
  message: string;
}

export interface CollectionRunResult {
  id: string;
  iteration: number;
  request: RequestSummary;
  url: string;
  status: number | null;
  statusText: string;
  durationMs: number;
  attempt: number;
  passedTests: number;
  totalTests: number;
  tests: ScriptOutput["tests"];
  logs: ScriptLog[];
  consoleLogs?: RunConsoleEntry[];
  variables?: RunVariablesSnapshot;
  responseBody: string;
  responseSizeBytes: number;
  responseHeaders?: ExecuteResponse["headers"];
  requestSnapshot?: RunRequestSnapshot;
  timing?: RunTimingBreakdown;
  attempts?: RunAttemptRecord[];
  skipped?: boolean;
  nextRequest?: string | null;
  error: string | null;
}

export interface CollectionRequestStats {
  requestId: string;
  name: string;
  method: RequestSummary["method"];
  total: number;
  passed: number;
  failed: number;
  skipped?: number;
  averageDurationMs: number;
  minDurationMs?: number;
  maxDurationMs?: number;
  p95DurationMs: number;
  latestStatus: number | null;
}

export interface CollectionRunSummary {
  total: number;
  passed: number;
  failed: number;
  skipped?: number;
  totalAssertions: number;
  passedAssertions: number;
  totalTests?: number;
  passedTests?: number;
  totalDurationMs?: number;
  averageDurationMs: number;
  p50DurationMs: number;
  p95DurationMs: number;
  minDurationMs: number;
  maxDurationMs: number;
  requests: CollectionRequestStats[];
}

export interface CollectionRunController {
  pause: () => void;
  resume: () => void;
  isPaused: () => boolean;
  setConcurrency: (value: number) => void;
  getConcurrency: () => number;
}

interface MutableCollectionRequestStats extends CollectionRequestStats {
  sortOrder: number;
  durations: number[];
}

export interface CollectionRunOptions {
  collection: CollectionDetail;
  requests: RequestSummary[];
  iterations: number;
  /** Optional upper bound for iterations; defaults to MAX_RUN_ITERATIONS (0 or Infinity = unlimited). */
  maxIterations?: number;
  /** Optional upper bound for concurrency; defaults to MAX_PARALLEL_CONCURRENCY. */
  maxConcurrency?: number;
  /** Whether runCollection retains all results in its returned array (set false when streaming via onResult for very large runs). */
  retainResults?: boolean;
  /** Execution mode; falls back to `parallel ? "parallel-iterations" : "sequential"` when omitted. */
  mode?: CollectionExecutionMode;
  parallel: boolean;
  parallelConcurrency?: number;
  /**
   * Automatically tune concurrency at runtime (AIMD + latency-gradient) between 1 and the
   * configured ceiling to finish all requests as fast as possible without overloading the server.
   * Defaults to true when `parallelConcurrency` is omitted in parallel modes.
   */
  adaptiveConcurrency?: boolean;
  /** Global abort: stop all iterations & queued requests on first failure. */
  stopOnError: boolean;
  /** Per-iteration stop: skip remaining requests in the failing iteration only, letting other iterations continue. */
  stopIterationOnError?: boolean;
  delayMs: number;
  iterationDelayMs?: number;
  rateLimitPerSec?: number;
  retries?: number;
  retryDelayMs?: number;
  requestOverrides?: Record<string, RequestExecutionOverride>;
  scriptTimeoutMs?: number;
  persistResponses?: boolean;
  keepVariableValues?: boolean;
  iterationData?: Record<string, string>[];
  activeEnvironmentId: string | null;
  sessionVariables: Record<string, string>;
  environmentVariables: Record<string, string>;
  vaultVariables?: Record<string, string>;
  signal: AbortSignal;
  loadRequest: (id: string) => Promise<RequestDetail>;
  send: (input: ExecuteInput, signal: AbortSignal) => Promise<ExecuteResponse>;
  runScript: (
    input: ScriptInput,
    timeoutMs?: number,
    options?: RunScriptOptions,
  ) => Promise<ScriptOutput>;
  capture: (
    op: ScriptTableWriteOp,
    source: {
      requestName: string;
      method: string;
      url: string;
      status: number;
      durationMs: number;
    },
  ) => Promise<void>;
  sequences?: (
    code: string,
  ) => Promise<
    | Record<string, ScriptSequenceValue[]>
    | { sequences: Record<string, ScriptSequenceValue[]>; errors?: Record<string, string> }
  >;
  onResult?: (result: CollectionRunResult) => void;
  onVariablesCommit?: (variables: Record<string, string>) => void;
  onControllerReady?: (controller: CollectionRunController) => void;
  onPauseChange?: (paused: boolean) => void;
  onConcurrencyChange?: (concurrency: number) => void;
  confirmScriptTrust?: (collectionName: string) => Promise<boolean>;
}

export function isResultPassed(result: CollectionRunResult): boolean {
  if (result.skipped) return result.error === null;
  return (
    result.error === null &&
    result.status !== null &&
    result.status < 400 &&
    result.passedTests === result.totalTests
  );
}

function extractBodyErrorDetail(body: string): string | null {
  const trimmed = body.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const nested =
        typeof parsed.error === "object" && parsed.error !== null
          ? (parsed.error as Record<string, unknown>)
          : null;
      const msg =
        (typeof nested?.message === "string" && nested.message) ||
        (typeof parsed.message === "string" && parsed.message) ||
        (typeof parsed.detail === "string" && parsed.detail) ||
        (typeof parsed.error === "string" && parsed.error) ||
        (typeof parsed.title === "string" && parsed.title) ||
        null;
      if (msg) return msg.slice(0, 200);
    } catch {
      // fall through to HTML / plain text summary
    }
  }
  if (trimmed.startsWith("<")) {
    const titleMatch = trimmed.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const h1Match = trimmed.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    const heading = (titleMatch?.[1] || h1Match?.[1] || "")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (heading) return heading.slice(0, 200);
  }
  const firstLine = trimmed.split(/\r?\n/, 1)[0]?.trim() ?? "";
  return firstLine ? firstLine.slice(0, 160) : null;
}

/** Returns a concise diagnostic explaining why a run failed, or `null` when passed. */
export function getFailureSummary(result: CollectionRunResult): string | null {
  if (isResultPassed(result)) return null;
  if (result.error) return result.error;
  const failedTest = result.tests.find((t) => !t.passed && !t.skipped);
  if (failedTest) {
    return failedTest.error
      ? `Assertion "${failedTest.name}" failed: ${failedTest.error}`
      : `Assertion "${failedTest.name}" failed`;
  }
  if (result.status !== null && result.status >= 400) {
    const base = `HTTP ${result.status}${result.statusText ? ` ${result.statusText}` : ""}`;
    const detail = extractBodyErrorDetail(result.responseBody);
    return detail ? `${base} — ${detail}` : base;
  }
  return "Request failed";
}

function collectUsedTemplateVariables(detail: RequestDetail | null): string[] {
  if (!detail) return [];
  const used = new Set<string>();
  const scan = (text: string | null | undefined) => {
    if (!text) return;
    for (const match of text.matchAll(/\{\{\s*(\$?[A-Za-z0-9_.-]+(?:\([^)]*\))?)\s*\}\}/g)) {
      if (match[1]) used.add(match[1]);
    }
  };
  scan(detail.summary.url);
  for (const h of detail.data.headers) {
    if (h.enabled) {
      scan(h.name);
      scan(h.value);
    }
  }
  for (const p of detail.data.params) {
    if (p.enabled) {
      scan(p.key);
      scan(p.value);
    }
  }
  scan(detail.data.auth.token);
  scan(detail.data.auth.username);
  scan(detail.data.auth.password);
  scan(detail.data.auth.key);
  scan(detail.data.auth.value);
  scan(detail.data.body_content);
  return [...used];
}

function recordScriptVariableChanges(
  variables: Record<string, string>,
  output: ScriptOutput,
  phase: "pre-request" | "post-response",
  events: RunVariableEvent[],
) {
  for (const [key, value] of Object.entries(output.variables)) {
    const previousValue = Object.hasOwn(variables, key) ? variables[key]! : null;
    const scope = output.variableScopes?.[key] ?? "local";
    if (value === null) {
      events.push({
        key,
        action: "unset",
        phase,
        scope,
        previousValue,
        value: null,
      });
    } else {
      events.push({
        key,
        action: previousValue === null ? "created" : "updated",
        phase,
        scope,
        previousValue,
        value,
      });
    }
  }
}

function applyVariableChanges(
  variables: Record<string, string>,
  changes: ScriptOutput["variables"],
  unsetKeys?: Set<string>,
) {
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) {
      delete variables[key];
      unsetKeys?.add(key);
    } else {
      variables[key] = value;
      unsetKeys?.delete(key);
    }
  }
}

function resolveNextRequestIndex(
  requests: RequestSummary[],
  nextRequest: string | null | undefined,
  currentIndex: number,
): number | "stop" {
  if (nextRequest === null) return "stop";
  if (typeof nextRequest === "string") {
    const target = nextRequest.trim();
    const matchIdx = requests.findIndex(
      (r) => r.id === target || r.name === target || r.name.toLowerCase() === target.toLowerCase(),
    );
    if (matchIdx >= 0) return matchIdx;
  }
  return currentIndex + 1;
}

function errorText(error: unknown): string {
  if (typeof error === "object" && error !== null) {
    const record = error as {
      message?: unknown;
      code?: unknown;
      status?: unknown;
      fields?: unknown;
    };
    const msg =
      error instanceof Error
        ? error.message
        : typeof record.message === "string"
          ? record.message
          : String(error);
    const code = typeof record.code === "string" ? record.code : null;
    const status = typeof record.status === "number" ? record.status : null;
    const fieldDetails =
      typeof record.fields === "object" && record.fields !== null
        ? Object.entries(record.fields as Record<string, unknown>)
            .filter(([, v]) => typeof v === "string" && v.length > 0)
            .map(([k, v]) => `${k}: ${String(v)}`)
            .join(", ")
        : "";
    const prefix = status
      ? `[HTTP ${status}${code ? ` · ${code}` : ""}] `
      : code
        ? `[${code}] `
        : "";
    return `${prefix}${msg}${fieldDetails ? ` (${fieldDetails})` : ""}`;
  }
  return error instanceof Error ? error.message : String(error);
}

function extractErrorStatus(error: unknown): number | null {
  if (typeof error === "object" && error !== null && "status" in error) {
    const s = (error as { status?: unknown }).status;
    if (typeof s === "number" && Number.isFinite(s) && s > 0) return s;
  }
  return null;
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx]!;
}

/** Parses CSV or JSON array text into per-iteration variable rows. */
export function parseIterationData(
  raw: string,
  format: "auto" | "json" | "csv" | (string & {}) = "auto",
): Record<string, string>[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  const lower = format.toLowerCase();
  const detected =
    lower === "json" || lower.endsWith(".json")
      ? "json"
      : lower === "csv" || lower.endsWith(".csv")
        ? "csv"
        : trimmed.startsWith("[") || trimmed.startsWith("{")
          ? "json"
          : "csv";

  if (detected === "json") {
    const parsed: unknown = JSON.parse(trimmed);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return list
      .filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null)
      .map((item) => {
        const row: Record<string, string> = Object.create(null) as Record<string, string>;
        for (const [k, v] of Object.entries(item)) {
          if (!k || k === "__proto__" || k === "constructor" || k === "prototype") continue;
          row[k] = v === null || v === undefined ? "" : typeof v === "string" ? v : String(v);
        }
        return row;
      });
  }

  // RFC-4180-compatible CSV parser
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (trimmed[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && trimmed[i + 1] === "\n") i += 1;
      row.push(field);
      if (row.some((c) => c.trim().length > 0)) rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((c) => c.trim().length > 0)) rows.push(row);

  if (rows.length < 2) return [];
  const headers = rows[0]!.map((h) => h.trim());
  return rows.slice(1).map((values) => {
    const record: Record<string, string> = Object.create(null) as Record<string, string>;
    headers.forEach((header, idx) => {
      if (!header || header === "__proto__" || header === "constructor" || header === "prototype")
        return;
      record[header] = values[idx] ?? "";
    });
    return record;
  });
}

async function executeRequestOnce(
  options: CollectionRunOptions,
  request: RequestSummary,
  iteration: number,
  variables: Record<string, string>,
  loadDetail: (id: string) => Promise<RequestDetail>,
  attempt: number,
  runStartedAt: number,
  appliedDelayMs: number,
  iterationJar?: { jar: StoredCookie[] },
): Promise<CollectionRunResult> {
  const started = performance.now();
  const startedAtOffsetMs = Math.max(0, Math.round(started - runStartedAt));
  const id = `${iteration}-${request.id}-${attempt}-${randomUUID().slice(0, 6)}`;
  const scriptTimeout = options.scriptTimeoutMs ?? COLLECTION_SCRIPT_TIMEOUT_MS;
  const persistResponses = options.persistResponses ?? true;
  let detail: RequestDetail | null = null;
  let response: ExecuteResponse | null = null;
  let method = request.method;
  let url = request.url;
  let headers: ExecuteInput["headers"] = [];
  let bodyType: RequestDetail["data"]["body_type"] = "none";
  let bodyContent: string | null = null;
  let preScript: ScriptOutput | null = null;
  let postScript: ScriptOutput | null = null;
  let skipped = false;
  let nextRequest: string | null | undefined;
  let preScriptMs = 0;
  let httpMs = 0;
  let postScriptMs = 0;
  let error: string | null = null;
  const variableEvents: RunVariableEvent[] = [];
  const unsetKeys = new Set<string>();
  let usedVars: string[] = [];
  let caughtStatus: number | null = null;

  try {
    detail = await loadDetail(request.id);
    const data = detail.data;
    method = detail.summary.method;
    url = detail.summary.url;
    headers = data.headers.map((h) => ({ ...h }));
    bodyType = data.body_type;
    bodyContent = data.body_content;
    usedVars = collectUsedTemplateVariables(detail);

    const scriptLocation = [options.collection.summary.name, detail.summary.name].filter(Boolean);
    const jarCookies = iterationJar ? getMatchingCookies(iterationJar.jar, url, variables) : {};
    headers = mergeCookieJarIntoHeaders(headers, jarCookies);

    const effectiveRoute = resolveEffectiveRoute(data, options.collection.content);
    const sendBridge = createSendRequestBridge(
      options.send,
      options.signal,
      {
        environment_id: options.activeEnvironmentId,
        variables,
        tunnel_target_id: effectiveRoute.tunnel_target_id,
        tunnel_id: effectiveRoute.tunnel_id,
        collection_id: options.collection.summary.id,
        follow_redirects: data.follow_redirects,
        tls_verify: data.tls_verify,
        timeout_seconds: data.timeout_seconds,
      },
      iterationJar
        ? {
            getCookies: (subUrl) => getMatchingCookies(iterationJar.jar, subUrl, variables),
            onResponseCookies: (subUrl, resHeaders) => {
              iterationJar.jar = storeResponseCookies(
                iterationJar.jar,
                resHeaders,
                subUrl,
                variables,
              );
            },
          }
        : undefined,
    );

    const isSharedExternal = options.collection.summary.access !== "owner";
    let trustConfirmed = !isSharedExternal;
    if (isSharedExternal && (data.pre_request_script?.trim() || data.post_request_script?.trim())) {
      try {
        trustConfirmed =
          typeof window !== "undefined" &&
          window.sessionStorage?.getItem(
            `tester_trusted_collection_scripts_${options.collection.summary.id}`,
          ) === "true";
      } catch {
        trustConfirmed = false;
      }
      if (!trustConfirmed) {
        const confirmed = options.confirmScriptTrust
          ? await options.confirmScriptTrust(options.collection.summary.name)
          : false;
        if (confirmed) {
          trustConfirmed = true;
          try {
            window.sessionStorage?.setItem(
              `tester_trusted_collection_scripts_${options.collection.summary.id}`,
              "true",
            );
          } catch {
            // ignore storage limits
          }
        }
      }
    }

    const activeSendBridge = trustConfirmed
      ? sendBridge
      : async () => {
          throw new Error("pm.sendRequest is disabled for untrusted shared collection scripts.");
        };

    if (data.pre_request_script?.trim()) {
      const preStarted = performance.now();
      const preSeqResult = options.sequences
        ? await options.sequences(data.pre_request_script)
        : undefined;
      const preSeqFields =
        preSeqResult &&
        "sequences" in preSeqResult &&
        typeof preSeqResult.sequences === "object" &&
        !Array.isArray(preSeqResult.sequences)
          ? {
              sequences: preSeqResult.sequences,
              ...(preSeqResult.errors && Object.keys(preSeqResult.errors).length
                ? { sequenceErrors: preSeqResult.errors }
                : {}),
            }
          : preSeqResult
            ? { sequences: preSeqResult as Record<string, ScriptSequenceValue[]> }
            : {};
      preScript = await options.runScript(
        {
          phase: "pre-request",
          code: data.pre_request_script,
          requestName: detail.summary.name,
          requestId: detail.summary.id,
          iteration: Math.max(0, iteration - 1),
          iterationCount: Math.max(1, options.iterations),
          ...(options.iterationData?.[iteration - 1]
            ? { iterationData: options.iterationData[iteration - 1] }
            : {}),
          variables,
          ...(trustConfirmed && options.vaultVariables ? { vault: options.vaultVariables } : {}),
          ...(iterationJar ? { cookies: jarCookies } : {}),
          location: scriptLocation,
          ...preSeqFields,
          request: {
            method,
            url,
            headers: headers
              .filter((header) => header.enabled)
              .map(({ name, value }) => [name, value]),
            body: bodyContent,
            bodyType,
          },
          response: null,
        },
        scriptTimeout,
        { sendRequest: activeSendBridge },
      );
      preScriptMs = Math.max(0, Math.round(performance.now() - preStarted));
      recordScriptVariableChanges(variables, preScript, "pre-request", variableEvents);
      applyVariableChanges(variables, preScript.variables, unsetKeys);
      if (preScript.cookies && iterationJar) {
        iterationJar.jar = applyCookieJarUpdates(
          iterationJar.jar,
          preScript.cookies,
          preScript.url ?? url,
          variables,
        );
      }
      if (preScript.nextRequest !== undefined) {
        nextRequest = preScript.nextRequest;
      }
      if (preScript.error) {
        error = `Pre-request script failed: ${preScript.error}`;
      } else {
        const mutated = applyPreScriptToExecuteInput(
          {
            method,
            url,
            headers,
            params: [],
            body_type: bodyType,
            body_content: bodyContent,
            auth: data.auth,
            follow_redirects: data.follow_redirects,
            tls_verify: data.tls_verify,
            timeout_seconds: data.timeout_seconds,
            route_mode: data.route_mode ?? "inherit",
            tunnel_target_id: effectiveRoute.tunnel_target_id,
            tunnel_id: effectiveRoute.tunnel_id,
            environment_id: options.activeEnvironmentId,
            collection_id: options.collection.summary.id,
            request_id: detail.summary.id,
          },
          preScript,
        );
        method = mutated.method;
        url = mutated.url;
        headers = mutated.headers;
        bodyType = mutated.body_type;
        bodyContent = mutated.body_content;
        if (preScript.skipRequest) {
          skipped = true;
        }
      }
    }

    if (!error && !skipped && !options.signal.aborted) {
      const httpStarted = performance.now();
      response = await options.send(
        {
          method,
          url,
          headers,
          params: [],
          body_type: bodyType,
          body_content: bodyContent,
          environment_id: options.activeEnvironmentId,
          variables: { ...variables },
          ...(unsetKeys.size > 0 ? { unset_variables: [...unsetKeys] } : {}),
          auth: data.auth,
          follow_redirects: data.follow_redirects,
          tls_verify: data.tls_verify,
          timeout_seconds: data.timeout_seconds,
          route_mode: data.route_mode ?? "inherit",
          tunnel_target_id: effectiveRoute.tunnel_target_id,
          tunnel_id: effectiveRoute.tunnel_id,
          collection_id: options.collection.summary.id,
          request_id: detail.summary.id,
        },
        options.signal,
      );
      httpMs = response.duration_ms ?? Math.max(0, Math.round(performance.now() - httpStarted));
      url = response.url || url;

      if (iterationJar) {
        iterationJar.jar = storeResponseCookies(iterationJar.jar, response.headers, url, variables);
      }

      if (data.post_request_script?.trim()) {
        const postStarted = performance.now();
        const postSeqResult = options.sequences
          ? await options.sequences(data.post_request_script)
          : undefined;
        const postSeqFields =
          postSeqResult &&
          "sequences" in postSeqResult &&
          typeof postSeqResult.sequences === "object" &&
          !Array.isArray(postSeqResult.sequences)
            ? {
                sequences: postSeqResult.sequences,
                ...(postSeqResult.errors && Object.keys(postSeqResult.errors).length
                  ? { sequenceErrors: postSeqResult.errors }
                  : {}),
              }
            : postSeqResult
              ? { sequences: postSeqResult as Record<string, ScriptSequenceValue[]> }
              : {};
        postScript = await options.runScript(
          {
            phase: "post-response",
            code: data.post_request_script,
            requestName: detail.summary.name,
            requestId: detail.summary.id,
            iteration: Math.max(0, iteration - 1),
            iterationCount: Math.max(1, options.iterations),
            ...(options.iterationData?.[iteration - 1]
              ? { iterationData: options.iterationData[iteration - 1] }
              : {}),
            variables,
            ...(trustConfirmed && options.vaultVariables ? { vault: options.vaultVariables } : {}),
            cookies: {
              ...(iterationJar ? getMatchingCookies(iterationJar.jar, url, variables) : {}),
              ...extractResponseCookies(response.headers),
            },
            location: scriptLocation,
            ...postSeqFields,
            request: {
              method,
              url,
              headers: headers
                .filter((header) => header.enabled)
                .map(({ name, value }) => [name, value]),
              body: bodyContent,
              bodyType,
            },
            response: {
              status: response.status,
              statusText: response.status_text,
              headers: response.headers.map(({ name, value }) => [name, value]),
              body: response.body,
              bodyTruncated: false,
              responseTimeMs: response.duration_ms,
              sizeBytes: response.size_bytes,
            },
          },
          scriptTimeout,
          { sendRequest: activeSendBridge },
        );
        postScriptMs = Math.max(0, Math.round(performance.now() - postStarted));
        recordScriptVariableChanges(variables, postScript, "post-response", variableEvents);
        applyVariableChanges(variables, postScript.variables, unsetKeys);
        if (postScript.nextRequest !== undefined) {
          nextRequest = postScript.nextRequest;
        }
        if (postScript.error) error = `Post-response script failed: ${postScript.error}`;
      }
      if (response.status === 0) {
        error ??= response.error_message || "Request failed";
      }
    } else if (options.signal.aborted) {
      error = "Run stopped.";
    }
  } catch (caught) {
    caughtStatus = extractErrorStatus(caught);
    error = errorText(caught);
    if (caught instanceof ApiError && caught.details?.body && !response) {
      response = {
        status: caught.status,
        status_text: caught.details.statusText || "",
        headers: caught.details.headers ?? [],
        body: caught.details.body,
        body_base64: "",
        is_binary: false,
        url,
        redirected: false,
        duration_ms: Math.max(0, Math.round(performance.now() - started)),
        size_bytes: new TextEncoder().encode(caught.details.body).length,
        history_id: null,
        error_code: null,
        error_message: null,
      };
    }
  }

  const totalElapsedMs = Math.max(0, Math.round(performance.now() - started));
  const durationMs = response?.duration_ms ?? totalElapsedMs;
  const writes = [...(preScript?.tableWrites ?? []), ...(postScript?.tableWrites ?? [])];
  for (const op of writes) {
    try {
      await options.capture(op, {
        requestName: detail?.summary.name ?? request.name,
        method: detail?.summary.method ?? request.method,
        url: response?.url || url,
        status: response?.status ?? 0,
        durationMs,
      });
    } catch (caught) {
      error = [error, `Table "${op.table}" write failed: ${errorText(caught)}`]
        .filter(Boolean)
        .join("\n");
    }
  }

  const tests = postScript?.tests ?? [];
  const logs = [...(preScript?.logs ?? []), ...(postScript?.logs ?? [])];
  const consoleLogs: RunConsoleEntry[] = [
    ...(preScript?.logs ?? []).map((entry) => ({ phase: "pre-request" as const, ...entry })),
    ...(postScript?.logs ?? []).map((entry) => ({ phase: "post-response" as const, ...entry })),
  ];
  const resolvedUrl = response?.url || url;
  return {
    id,
    iteration,
    request,
    url: resolvedUrl,
    status: response?.status ?? caughtStatus,
    statusText: response?.status_text ?? (error ? "Error" : ""),
    durationMs,
    attempt,
    passedTests: tests.filter((test) => test.passed || test.skipped).length,
    totalTests: tests.length,
    tests,
    logs,
    consoleLogs,
    variables: {
      resolved: { ...variables },
      used: usedVars,
      changes: variableEvents,
    },
    responseBody: persistResponses ? (response?.body ?? "") : "",
    responseSizeBytes: response?.size_bytes ?? 0,
    responseHeaders: response?.headers ?? [],
    requestSnapshot: {
      method,
      url: resolvedUrl,
      headers,
      bodyType,
      body: bodyContent,
    },
    timing: {
      startedAtOffsetMs,
      preScriptMs,
      httpMs: httpMs || durationMs,
      postScriptMs,
      delayMs: appliedDelayMs,
      totalMs: Math.max(durationMs, totalElapsedMs),
    },
    ...(skipped ? { skipped: true } : {}),
    ...(nextRequest !== undefined ? { nextRequest } : {}),
    error,
  };
}

async function executeWithRetries(
  options: CollectionRunOptions,
  request: RequestSummary,
  iteration: number,
  variables: Record<string, string>,
  loadDetail: (id: string) => Promise<RequestDetail>,
  runStartedAt: number,
  appliedDelayMs: number,
  iterationJar?: { jar: StoredCookie[] },
): Promise<CollectionRunResult> {
  const override = options.requestOverrides?.[request.id];
  const rawRetries = override?.retries ?? options.retries ?? 0;
  const maxRetries = Math.max(0, Math.min(MAX_REQUEST_RETRIES, Math.floor(rawRetries)));
  const retryDelay = Math.max(0, Math.floor(override?.retryDelayMs ?? options.retryDelayMs ?? 250));

  let attempt = 1;
  let result = await executeRequestOnce(
    options,
    request,
    iteration,
    variables,
    loadDetail,
    attempt,
    runStartedAt,
    appliedDelayMs,
    iterationJar,
  );
  const attempts: RunAttemptRecord[] = [
    {
      attempt,
      status: result.status,
      statusText: result.statusText,
      durationMs: result.durationMs,
      error: result.error,
    },
  ];

  while (attempt <= maxRetries && !options.signal.aborted && !isResultPassed(result)) {
    if (retryDelay > 0) await sleepAbortable(retryDelay, options.signal);
    if (options.signal.aborted) break;
    attempt += 1;
    result = await executeRequestOnce(
      options,
      request,
      iteration,
      variables,
      loadDetail,
      attempt,
      runStartedAt,
      appliedDelayMs,
      iterationJar,
    );
    attempts.push({
      attempt,
      status: result.status,
      statusText: result.statusText,
      durationMs: result.durationMs,
      error: result.error,
    });
  }

  return {
    ...result,
    attempts,
  };
}

async function runSequentialIterationRequests(
  options: CollectionRunOptions,
  combinedOptions: CollectionRunOptions,
  iteration: number,
  variables: Record<string, string>,
  loadCachedDetail: (id: string) => Promise<RequestDetail>,
  runStartedAt: number,
  internalAbort: AbortController,
  isBailed: () => boolean,
  resolvePreDelayMs: (requestId: string, isVeryFirst: boolean) => number,
  recordResult: (result: CollectionRunResult, iterVars: Record<string, string>) => void,
  waitedFirstDelay: boolean,
): Promise<void> {
  const iterationJar: { jar: StoredCookie[] } = { jar: [] };
  const maxHops = Math.max(options.requests.length * 10, 500);
  let index = 0;
  let hops = 0;
  while (index >= 0 && index < options.requests.length && hops < maxHops) {
    if (internalAbort.signal.aborted || isBailed()) break;
    const request = options.requests[index]!;
    const isVeryFirst =
      options.requests.length === 1
        ? iteration === 1 && index === 0
        : index === 0 && (iteration === 1 || waitedFirstDelay);
    const appliedDelayMs = resolvePreDelayMs(request.id, isVeryFirst);
    if (appliedDelayMs > 0) {
      await sleepAbortable(appliedDelayMs, internalAbort.signal);
    }
    if (internalAbort.signal.aborted || isBailed()) break;
    const result = await executeWithRetries(
      combinedOptions,
      request,
      iteration,
      variables,
      loadCachedDetail,
      runStartedAt,
      appliedDelayMs,
      iterationJar,
    );
    recordResult(result, variables);
    if (isBailed() || (options.stopIterationOnError && !isResultPassed(result))) break;
    const next = resolveNextRequestIndex(options.requests, result.nextRequest, index);
    if (next === "stop") break;
    index = next;
    hops += 1;
  }
}

export async function runCollection(options: CollectionRunOptions): Promise<CollectionRunResult[]> {
  const maxIterCap =
    options.maxIterations === undefined
      ? MAX_RUN_ITERATIONS
      : options.maxIterations <= 0 || !Number.isFinite(options.maxIterations)
        ? Number.POSITIVE_INFINITY
        : Math.max(1, Math.floor(options.maxIterations));
  const safeIterations = Math.max(1, Math.min(maxIterCap, Math.floor(options.iterations) || 1));

  const maxConcurrencyCap =
    options.maxConcurrency === undefined || !Number.isFinite(options.maxConcurrency)
      ? MAX_PARALLEL_CONCURRENCY
      : Math.max(1, Math.floor(options.maxConcurrency));

  const mode: CollectionExecutionMode =
    options.mode ?? (options.parallel ? "parallel-iterations" : "sequential");

  const baseVariables = Object.assign(
    Object.create(null) as Record<string, string>,
    Object.fromEntries(
      options.collection.content.variables
        .filter((variable) => variable.enabled && variable.key)
        .map(({ key, value }) => [key, value]),
    ),
    options.environmentVariables,
    options.sessionVariables,
  );

  // Deduplicate request detail fetches across all iterations/parallel workers
  const detailCache = new Map<string, Promise<RequestDetail>>();
  const loadCachedDetail = (id: string): Promise<RequestDetail> => {
    let cached = detailCache.get(id);
    if (!cached) {
      cached = options.loadRequest(id).catch((err) => {
        detailCache.delete(id);
        throw err;
      });
      detailCache.set(id, cached);
    }
    return cached;
  };

  // Prefetch request definitions concurrently before dispatching iterations
  if (options.requests.length > 1) {
    void Promise.allSettled(options.requests.map((r) => loadCachedDetail(r.id)));
  }

  const retainResults = options.retainResults ?? true;
  const results: CollectionRunResult[] = [];
  const committedVariables: Record<string, string> = Object.create(null) as Record<string, string>;
  let bailed = false;

  const requestedConcurrency =
    options.parallelConcurrency !== undefined
      ? Math.floor(options.parallelConcurrency)
      : Math.min(DEFAULT_PARALLEL_CONCURRENCY, maxConcurrencyCap);
  const concurrencyCeiling =
    mode === "sequential"
      ? 1
      : Math.max(
          1,
          Number.isFinite(requestedConcurrency)
            ? Math.min(maxConcurrencyCap, requestedConcurrency)
            : Math.min(DEFAULT_PARALLEL_CONCURRENCY, maxConcurrencyCap),
        );

  let adaptiveEnabled =
    mode !== "sequential" &&
    (options.adaptiveConcurrency ?? options.parallelConcurrency === undefined);

  const totalWorkUnits =
    mode === "parallel-requests"
      ? safeIterations * options.requests.length
      : safeIterations;

  const computeInitialAdaptiveConcurrency = (workUnits: number, ceiling: number): number => {
    if (ceiling <= 1 || workUnits <= 1) return 1;
    if (workUnits <= 32) return Math.min(ceiling, workUnits);
    return Math.min(ceiling, Math.max(16, Math.min(64, Math.ceil(workUnits / 2))));
  };

  let targetConcurrency = adaptiveEnabled
    ? computeInitialAdaptiveConcurrency(totalWorkUnits, concurrencyCeiling)
    : concurrencyCeiling;

  // AIMD + latency-gradient adaptive concurrency tuner
  let minRttMs = Number.POSITIVE_INFINITY;
  let windowSamples = 0;
  let windowLatencySum = 0;
  let windowThrottled = 0;
  let windowNetworkErrors = 0;
  let windowStartedAt = performance.now();
  let slowStart = true;
  let cooldownWindows = 0;

  const resetAdaptiveWindow = (now: number) => {
    windowSamples = 0;
    windowLatencySum = 0;
    windowThrottled = 0;
    windowNetworkErrors = 0;
    windowStartedAt = now;
  };

  const applyTargetConcurrency = (next: number) => {
    const clamped = Math.max(1, Math.min(concurrencyCeiling, Math.floor(next) || 1));
    if (clamped === targetConcurrency) return;
    targetConcurrency = clamped;
    options.onConcurrencyChange?.(clamped);
    spawnWorkersIfNeeded?.();
  };

  const observeResultForAdaptive = (result: CollectionRunResult) => {
    if (!adaptiveEnabled || mode === "sequential" || result.skipped) return;
    const isThrottled =
      result.status === 429 ||
      result.status === 502 ||
      result.status === 503 ||
      result.status === 504;
    const isNetworkFail = result.status === null || result.status === 0;
    const rttMs = Math.max(1, result.timing?.httpMs || result.durationMs || 1);

    windowSamples += 1;
    windowLatencySum += rttMs;
    if (isThrottled) windowThrottled += 1;
    if (isNetworkFail) windowNetworkErrors += 1;
    if (!isThrottled && !isNetworkFail && rttMs < minRttMs) {
      minRttMs = rttMs;
    }

    const now = performance.now();
    const minWindowSize = Math.max(6, Math.min(48, targetConcurrency));
    const urgentBackoff = windowThrottled >= 2 || windowNetworkErrors >= 3;
    const windowReady =
      urgentBackoff ||
      windowSamples >= minWindowSize ||
      (windowSamples >= 4 && now - windowStartedAt >= 250);

    if (!windowReady) return;

    const avgRtt = windowLatencySum / windowSamples;
    const baseline = Number.isFinite(minRttMs) ? Math.max(1, minRttMs) : avgRtt;
    const rttRatio = avgRtt / baseline;
    const errorRate = (windowThrottled + windowNetworkErrors) / windowSamples;

    let next = targetConcurrency;
    if (windowThrottled > 0 || errorRate >= 0.05) {
      slowStart = false;
      cooldownWindows = 1;
      const factor = windowThrottled > 0 ? 0.55 : 0.65;
      next = Math.max(1, Math.floor(targetConcurrency * factor));
    } else if (rttRatio > 2.6 && avgRtt > 40) {
      slowStart = false;
      next = Math.max(2, Math.floor(targetConcurrency * 0.8));
    } else if (cooldownWindows > 0) {
      cooldownWindows -= 1;
    } else if (rttRatio > 1.6 && avgRtt > 25) {
      // Sweet spot: hold steady at peak throughput without building queues
      next = targetConcurrency;
    } else if (targetConcurrency < concurrencyCeiling) {
      if (slowStart) {
        next = Math.min(
          concurrencyCeiling,
          Math.max(targetConcurrency + 8, Math.round(targetConcurrency * 1.8)),
        );
      } else {
        next = Math.min(
          concurrencyCeiling,
          targetConcurrency + Math.max(2, Math.ceil(targetConcurrency * 0.15)),
        );
      }
    }

    // Gently relax baseline over time so shifted server latency doesn't pin concurrency forever
    if (Number.isFinite(minRttMs)) {
      minRttMs = minRttMs * 1.005;
    }

    resetAdaptiveWindow(now);
    applyTargetConcurrency(next);
  };

  const rateCap =
    options.rateLimitPerSec && options.rateLimitPerSec > 0
      ? Math.max(1, Math.floor(options.rateLimitPerSec))
      : undefined;

  let paused = false;
  let resumeWaiters: Array<() => void> = [];
  const waitIfPaused = async (): Promise<void> => {
    while (paused && !internalAbort.signal.aborted && !bailed) {
      await new Promise<void>((resolve) => {
        resumeWaiters.push(resolve);
      });
    }
  };
  const wakeResumeWaiters = () => {
    const waiters = resumeWaiters;
    resumeWaiters = [];
    for (const wake of waiters) wake();
  };

  // Lightweight sliding-window rate limiter (1s window, O(1) amortized)
  const dispatchTimestamps: number[] = [];
  let rateGate: Promise<void> = Promise.resolve();
  const acquireRateSlot = async (): Promise<void> => {
    if (!rateCap) return;
    let release!: () => void;
    const prev = rateGate;
    rateGate = new Promise<void>((res) => {
      release = res;
    });
    await prev;
    try {
      while (!internalAbort.signal.aborted && !bailed) {
        const now = performance.now();
        while (dispatchTimestamps.length > 0 && now - dispatchTimestamps[0]! >= 1000) {
          dispatchTimestamps.shift();
        }
        if (dispatchTimestamps.length < rateCap) {
          dispatchTimestamps.push(now);
          return;
        }
        const waitMs = Math.max(1, Math.ceil(1000 - (now - dispatchTimestamps[0]!)));
        await sleepAbortable(waitMs, internalAbort.signal);
      }
    } finally {
      release();
    }
  };

  const internalAbort = new AbortController();
  const forwardAbort = () => {
    internalAbort.abort();
    wakeResumeWaiters();
  };
  options.signal.addEventListener("abort", forwardAbort, { once: true });

  const combinedOptions: CollectionRunOptions = {
    ...options,
    signal: internalAbort.signal,
  };

  let spawnWorkersIfNeeded: (() => void) | null = null;

  const controller: CollectionRunController = {
    pause: () => {
      if (!paused) {
        paused = true;
        options.onPauseChange?.(true);
      }
    },
    resume: () => {
      if (paused) {
        paused = false;
        wakeResumeWaiters();
        options.onPauseChange?.(false);
      }
    },
    isPaused: () => paused,
    setConcurrency: (value: number) => {
      if (mode === "sequential") return;
      adaptiveEnabled = false;
      const clamped = Math.max(1, Math.min(maxConcurrencyCap, Math.floor(value) || 1));
      targetConcurrency = clamped;
      options.onConcurrencyChange?.(clamped);
      spawnWorkersIfNeeded?.();
    },
    getConcurrency: () => targetConcurrency,
  };
  options.onControllerReady?.(controller);
  options.onConcurrencyChange?.(targetConcurrency);

  const buildIterationVariables = (iteration: number): Record<string, string> => {
    const row = options.iterationData?.length
      ? options.iterationData[(iteration - 1) % options.iterationData.length]
      : undefined;
    return row ? { ...baseVariables, ...row } : { ...baseVariables };
  };

  const recordResult = (result: CollectionRunResult, iterVars: Record<string, string>) => {
    if (retainResults) results.push(result);
    if (options.keepVariableValues) {
      for (const [k, v] of Object.entries(iterVars)) {
        if (baseVariables[k] !== v) committedVariables[k] = v;
      }
    }
    options.onResult?.(result);
    observeResultForAdaptive(result);
    if (options.stopOnError && !isResultPassed(result)) {
      bailed = true;
      internalAbort.abort();
      wakeResumeWaiters();
    }
  };

  const runStartedAt = performance.now();
  const resolvePreDelayMs = (requestId: string, isVeryFirst: boolean): number => {
    const overrideDelay = options.requestOverrides?.[requestId]?.delayMs;
    if (overrideDelay !== undefined) {
      return Math.max(0, Math.floor(overrideDelay));
    }
    if (!isVeryFirst && options.delayMs > 0) {
      return Math.max(0, Math.floor(options.delayMs));
    }
    return 0;
  };

  // Serialize global request pacing in parallel-requests mode so workers don't all wake at once
  let paceGate: Promise<void> = Promise.resolve();
  const waitPacedGlobalDelay = async (delay: number): Promise<number> => {
    if (delay <= 0) return 0;
    let release!: () => void;
    const prev = paceGate;
    paceGate = new Promise<void>((res) => {
      release = res;
    });
    await prev;
    try {
      if (!internalAbort.signal.aborted && !bailed) {
        await sleepAbortable(delay, internalAbort.signal);
      }
    } finally {
      release();
    }
    return delay;
  };

  /**
   * Pull-based streaming worker pool: uses O(concurrency) memory instead of
   * allocating O(iterations * requests) closures/promises up front.
   */
  const runStreamingPool = async (
    totalTasks: number,
    runTask: (taskIndex: number) => Promise<void>,
  ): Promise<void> => {
    if (totalTasks <= 0) return;
    let nextTaskIndex = 0;
    let activeWorkers = 0;

    await new Promise<void>((resolveAll, rejectAll) => {
      let settled = false;
      const fail = (err: unknown) => {
        if (settled) return;
        settled = true;
        bailed = true;
        internalAbort.abort();
        wakeResumeWaiters();
        rejectAll(err);
      };
      const maybeFinish = () => {
        if (settled) return;
        if (activeWorkers === 0 && (nextTaskIndex >= totalTasks || internalAbort.signal.aborted || bailed)) {
          settled = true;
          resolveAll();
        }
      };

      const workerLoop = async () => {
        try {
          while (!internalAbort.signal.aborted && !bailed) {
            await waitIfPaused();
            if (internalAbort.signal.aborted || bailed) break;
            if (activeWorkers > targetConcurrency) break;
            const taskIndex = nextTaskIndex;
            if (taskIndex >= totalTasks) break;
            nextTaskIndex += 1;
            await acquireRateSlot();
            if (internalAbort.signal.aborted || bailed) break;
            await runTask(taskIndex);
          }
        } catch (err) {
          if (
            !(err instanceof DOMException && err.name === "AbortError") &&
            !(err instanceof Error && err.name === "AbortError")
          ) {
            fail(err);
          }
        } finally {
          activeWorkers -= 1;
          maybeFinish();
        }
      };

      const spawn = () => {
        if (settled || internalAbort.signal.aborted || bailed) return;
        const remaining = totalTasks - nextTaskIndex;
        const desired = Math.min(targetConcurrency, remaining + activeWorkers);
        while (activeWorkers < desired && nextTaskIndex < totalTasks) {
          activeWorkers += 1;
          void workerLoop();
        }
        maybeFinish();
      };

      spawnWorkersIfNeeded = spawn;
      spawn();
    });
    spawnWorkersIfNeeded = null;
  };

  try {
    if (mode === "parallel-requests") {
      // Every (iteration, request) executes concurrently via streaming worker pool up to targetConcurrency
      const reqCount = options.requests.length;
      const totalTasks = safeIterations * reqCount;
      await runStreamingPool(totalTasks, async (taskIdx) => {
        const iteration = Math.floor(taskIdx / reqCount) + 1;
        const reqIdx = taskIdx % reqCount;
        const request = options.requests[reqIdx]!;
        const isVeryFirst = taskIdx === 0;
        const overrideDelay = options.requestOverrides?.[request.id]?.delayMs;
        const appliedDelayMs =
          overrideDelay !== undefined
            ? Math.max(0, Math.floor(overrideDelay))
            : !isVeryFirst && options.delayMs > 0
              ? await waitPacedGlobalDelay(Math.max(0, Math.floor(options.delayMs)))
              : 0;
        if (overrideDelay !== undefined && appliedDelayMs > 0) {
          await sleepAbortable(appliedDelayMs, internalAbort.signal);
        }
        if (internalAbort.signal.aborted || bailed) return;
        const varsCopy = buildIterationVariables(iteration);
        const result = await executeWithRetries(
          combinedOptions,
          request,
          iteration,
          varsCopy,
          loadCachedDetail,
          runStartedAt,
          appliedDelayMs,
        );
        recordResult(result, varsCopy);
      });
    } else if (mode === "parallel-iterations") {
      // Multiple iterations run in parallel while requests inside each iteration run sequentially
      await runStreamingPool(safeIterations, async (taskIdx) => {
        const iteration = taskIdx + 1;
        const variables = buildIterationVariables(iteration);
        await runSequentialIterationRequests(
          options,
          combinedOptions,
          iteration,
          variables,
          loadCachedDetail,
          runStartedAt,
          internalAbort,
          () => bailed,
          resolvePreDelayMs,
          recordResult,
          false,
        );
      });
    } else {
      // Sequential execution: 1 iteration and 1 request at a time
      for (let iteration = 1; iteration <= safeIterations; iteration++) {
        await waitIfPaused();
        if (internalAbort.signal.aborted || bailed) break;
        const variables = buildIterationVariables(iteration);
        const waitedIterationDelay = iteration > 1 && (options.iterationDelayMs ?? 0) > 0;
        await runSequentialIterationRequests(
          options,
          combinedOptions,
          iteration,
          variables,
          loadCachedDetail,
          runStartedAt,
          internalAbort,
          () => bailed,
          resolvePreDelayMs,
          recordResult,
          waitedIterationDelay,
        );
        if (
          !bailed &&
          (options.iterationDelayMs ?? 0) > 0 &&
          iteration < safeIterations &&
          !internalAbort.signal.aborted
        ) {
          await sleepAbortable(options.iterationDelayMs ?? 0, internalAbort.signal);
        }
      }
    }

    if (options.keepVariableValues && Object.keys(committedVariables).length > 0) {
      options.onVariablesCommit?.(committedVariables);
    }
  } finally {
    spawnWorkersIfNeeded = null;
    options.signal.removeEventListener("abort", forwardAbort);
    wakeResumeWaiters();
  }

  return results;
}

export function summarizeCollectionResults(results: CollectionRunResult[]): CollectionRunSummary {
  const requests = new Map<string, MutableCollectionRequestStats>();
  let passed = 0;
  let totalDuration = 0;
  let totalAssertions = 0;
  let passedAssertions = 0;
  const allDurations: number[] = [];

  for (const result of results) {
    const success = isResultPassed(result);
    if (success) passed += 1;
    totalDuration += result.durationMs;
    allDurations.push(result.durationMs);
    totalAssertions += result.totalTests;
    passedAssertions += result.passedTests;

    const stats = requests.get(result.request.id) ?? {
      requestId: result.request.id,
      name: result.request.name,
      method: result.request.method,
      total: 0,
      passed: 0,
      failed: 0,
      averageDurationMs: 0,
      p95DurationMs: 0,
      latestStatus: null,
      sortOrder: result.request.sort_order,
      durations: [],
    };
    stats.total += 1;
    stats.passed += success ? 1 : 0;
    stats.failed += success ? 0 : 1;
    stats.averageDurationMs += result.durationMs;
    stats.durations.push(result.durationMs);
    if (result.status !== null) stats.latestStatus = result.status;
    requests.set(result.request.id, stats);
  }

  allDurations.sort((a, b) => a - b);

  const perRequest = [...requests.values()]
    .map(({ sortOrder, durations, ...stats }) => {
      durations.sort((a, b) => a - b);
      return {
        ...stats,
        averageDurationMs: Math.round(stats.averageDurationMs / stats.total),
        p95DurationMs: percentile(durations, 95),
        sortOrder,
      };
    })
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
    .map(({ sortOrder: _sortOrder, ...stats }) => stats);

  return {
    total: results.length,
    passed,
    failed: results.length - passed,
    totalAssertions,
    passedAssertions,
    averageDurationMs: results.length ? Math.round(totalDuration / results.length) : 0,
    p50DurationMs: percentile(allDurations, 50),
    p95DurationMs: percentile(allDurations, 95),
    minDurationMs: allDurations[0] ?? 0,
    maxDurationMs: allDurations[allDurations.length - 1] ?? 0,
    requests: perRequest,
  };
}
