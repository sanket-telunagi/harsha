import type {
  ScriptInput,
  ScriptOutput,
  ScriptSequenceValue,
  ScriptTableWriteOp,
} from "../../api-studio/scripts/types";
import type {
  CollectionDetail,
  ExecuteInput,
  ExecuteResponse,
  RequestDetail,
  RequestSummary,
} from "../api";
import { applyQueryChanges } from "../model";

export const DEFAULT_PARALLEL_CONCURRENCY = 5;
export const MAX_PARALLEL_CONCURRENCY = 20;
export const COLLECTION_SCRIPT_TIMEOUT_MS = 30_000;

export interface CollectionRunResult {
  id: string;
  iteration: number;
  request: RequestSummary;
  url: string;
  status: number | null;
  statusText: string;
  durationMs: number;
  passedTests: number;
  totalTests: number;
  tests: ScriptOutput["tests"];
  responseBody: string;
  error: string | null;
}

export interface CollectionRequestStats {
  requestId: string;
  name: string;
  method: RequestSummary["method"];
  total: number;
  passed: number;
  failed: number;
  averageDurationMs: number;
  latestStatus: number | null;
}

export interface CollectionRunSummary {
  total: number;
  passed: number;
  failed: number;
  averageDurationMs: number;
  requests: CollectionRequestStats[];
}

interface MutableCollectionRequestStats extends CollectionRequestStats {
  sortOrder: number;
}

export interface CollectionRunOptions {
  collection: CollectionDetail;
  requests: RequestSummary[];
  iterations: number;
  parallel: boolean;
  parallelConcurrency?: number;
  stopOnError: boolean;
  delayMs: number;
  activeEnvironmentId: string | null;
  sessionVariables: Record<string, string>;
  environmentVariables: Record<string, string>;
  signal: AbortSignal;
  loadRequest: (id: string) => Promise<RequestDetail>;
  send: (input: ExecuteInput, signal: AbortSignal) => Promise<ExecuteResponse>;
  runScript: (input: ScriptInput, timeoutMs?: number) => Promise<ScriptOutput>;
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
  sequences?: (code: string) => Promise<Record<string, ScriptSequenceValue[]>>;
  onResult?: (result: CollectionRunResult) => void;
}

function isPassed(result: CollectionRunResult): boolean {
  return (
    result.error === null &&
    result.status !== null &&
    result.status < 400 &&
    result.passedTests === result.totalTests
  );
}

function applyVariableChanges(
  variables: Record<string, string>,
  changes: ScriptOutput["variables"],
) {
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) delete variables[key];
    else variables[key] = value;
  }
}

function applyHeaderChanges(
  headers: ExecuteInput["headers"],
  changes: ScriptOutput["headers"],
): ExecuteInput["headers"] {
  const updated = [...headers];
  for (const [name, value] of Object.entries(changes)) {
    const index = updated.findIndex((header) => header.name.toLowerCase() === name.toLowerCase());
    if (value === null) {
      if (index >= 0) updated.splice(index, 1);
    } else if (index >= 0) {
      updated[index] = { ...updated[index]!, value, enabled: true };
    } else {
      updated.push({ name, value, enabled: true });
    }
  }
  return updated;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function executeRequest(
  options: CollectionRunOptions,
  request: RequestSummary,
  iteration: number,
  variables: Record<string, string>,
): Promise<CollectionRunResult> {
  const started = performance.now();
  const id = `${iteration}-${request.id}-${crypto.randomUUID().slice(0, 6)}`;
  let detail: RequestDetail | null = null;
  let response: ExecuteResponse | null = null;
  let url = request.url;
  let headers: ExecuteInput["headers"] = [];
  let preScript: ScriptOutput | null = null;
  let postScript: ScriptOutput | null = null;
  let error: string | null = null;

  try {
    detail = await options.loadRequest(request.id);
    const data = detail.data;
    url = detail.summary.url;
    headers = data.headers;

    if (data.pre_request_script?.trim()) {
      preScript = await options.runScript(
        {
          phase: "pre-request",
          code: data.pre_request_script,
          requestName: detail.summary.name,
          variables,
          ...(options.sequences
            ? { sequences: await options.sequences(data.pre_request_script) }
            : {}),
          request: {
            method: detail.summary.method,
            url,
            headers: headers
              .filter((header) => header.enabled)
              .map(({ name, value }) => [name, value]),
            body: data.body_content,
          },
          response: null,
        },
        COLLECTION_SCRIPT_TIMEOUT_MS,
      );
      applyVariableChanges(variables, preScript.variables);
      if (preScript.error) {
        error = `Pre-request script failed: ${preScript.error}`;
      } else {
        url = applyQueryChanges(url, preScript.query);
        headers = applyHeaderChanges(headers, preScript.headers);
      }
    }

    if (!error && !options.signal.aborted) {
      response = await options.send(
        {
          method: detail.summary.method,
          url,
          headers,
          params: [],
          body_type: data.body_type,
          body_content: data.body_content,
          environment_id: options.activeEnvironmentId,
          variables: { ...variables },
          auth: data.auth,
          follow_redirects: data.follow_redirects,
          tls_verify: data.tls_verify,
          timeout_seconds: data.timeout_seconds,
          tunnel_target_id: data.tunnel_target_id,
          tunnel_id: data.tunnel_id,
          collection_id: options.collection.summary.id,
          request_id: detail.summary.id,
        },
        options.signal,
      );
      url = response.url || url;

      if (data.post_request_script?.trim()) {
        postScript = await options.runScript(
          {
            phase: "post-response",
            code: data.post_request_script,
            requestName: detail.summary.name,
            variables,
            ...(options.sequences
              ? { sequences: await options.sequences(data.post_request_script) }
              : {}),
            request: {
              method: detail.summary.method,
              url,
              headers: headers
                .filter((header) => header.enabled)
                .map(({ name, value }) => [name, value]),
              body: data.body_content,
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
          COLLECTION_SCRIPT_TIMEOUT_MS,
        );
        applyVariableChanges(variables, postScript.variables);
        if (postScript.error) error = `Post-response script failed: ${postScript.error}`;
      }
      if (response.status === 0) {
        error ??= response.error_message || "Request failed";
      }
    } else if (options.signal.aborted) {
      error = "Run stopped.";
    }
  } catch (caught) {
    error = errorText(caught);
  }

  const durationMs = response?.duration_ms ?? Math.round(performance.now() - started);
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
  return {
    id,
    iteration,
    request,
    url: response?.url || url,
    status: response?.status ?? null,
    statusText: response?.status_text ?? (error ? "Error" : ""),
    durationMs,
    passedTests: tests.filter((test) => test.passed || test.skipped).length,
    totalTests: tests.length,
    tests,
    responseBody: response?.body ?? "",
    error,
  };
}

export async function runCollection(options: CollectionRunOptions): Promise<CollectionRunResult[]> {
  const safeIterations = Math.max(1, Math.min(100, Math.floor(options.iterations) || 1));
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
  const results: CollectionRunResult[] = [];

  const runIteration = async (iteration: number) => {
    const variables = { ...baseVariables };
    for (let index = 0; index < options.requests.length; index++) {
      if (options.signal.aborted) break;
      const request = options.requests[index]!;
      const result = await executeRequest(options, request, iteration, variables);
      results.push(result);
      options.onResult?.(result);
      if (options.stopOnError && !isPassed(result)) {
        break;
      }
      if (
        !options.parallel &&
        options.delayMs > 0 &&
        index < options.requests.length - 1 &&
        !options.signal.aborted
      ) {
        await new Promise<void>((resolve) => setTimeout(resolve, options.delayMs));
      }
    }
  };

  if (options.parallel) {
    const requestedConcurrency = Math.floor(
      options.parallelConcurrency ?? DEFAULT_PARALLEL_CONCURRENCY,
    );
    const concurrency = Math.min(
      safeIterations,
      Math.max(
        1,
        Number.isFinite(requestedConcurrency)
          ? Math.min(MAX_PARALLEL_CONCURRENCY, requestedConcurrency)
          : DEFAULT_PARALLEL_CONCURRENCY,
      ),
    );
    let nextIteration = 1;
    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        while (!options.signal.aborted) {
          const iteration = nextIteration++;
          if (iteration > safeIterations) return;
          await runIteration(iteration);
        }
      }),
    );
  } else {
    for (let iteration = 1; iteration <= safeIterations; iteration++) {
      if (options.signal.aborted) break;
      await runIteration(iteration);
    }
  }
  return results;
}

export function summarizeCollectionResults(results: CollectionRunResult[]): CollectionRunSummary {
  const requests = new Map<string, MutableCollectionRequestStats>();
  let passed = 0;
  let totalDuration = 0;
  for (const result of results) {
    const success = isPassed(result);
    if (success) passed += 1;
    totalDuration += result.durationMs;
    const stats = requests.get(result.request.id) ?? {
      requestId: result.request.id,
      name: result.request.name,
      method: result.request.method,
      total: 0,
      passed: 0,
      failed: 0,
      averageDurationMs: 0,
      latestStatus: null,
      sortOrder: result.request.sort_order,
    };
    stats.total += 1;
    stats.passed += success ? 1 : 0;
    stats.failed += success ? 0 : 1;
    stats.averageDurationMs += result.durationMs;
    if (result.status !== null) stats.latestStatus = result.status;
    requests.set(result.request.id, stats);
  }

  const perRequest = [...requests.values()]
    .map(({ sortOrder, ...stats }) => ({
      ...stats,
      averageDurationMs: Math.round(stats.averageDurationMs / stats.total),
      sortOrder,
    }))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
    .map(({ sortOrder: _sortOrder, ...stats }) => stats);
  return {
    total: results.length,
    passed,
    failed: results.length - passed,
    averageDurationMs: results.length ? Math.round(totalDuration / results.length) : 0,
    requests: perRequest,
  };
}
