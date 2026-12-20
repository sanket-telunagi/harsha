import {
  LIMITS,
  type ScriptBodyMutation,
  type ScriptBodyType,
  type ScriptInput,
  type ScriptLog,
  type ScriptLogLevel,
  type ScriptOutput,
  type ScriptResponseInfo,
  type ScriptSendRequestInput,
  type ScriptTableWriteOp,
  type ScriptTest,
  type ScriptVisualizerOutput,
  type VariableScope,
} from "./types";

const BODY_TYPES = new Set<ScriptBodyType>([
  "none",
  "json",
  "raw",
  "x-www-form-urlencoded",
  "form-data",
  "binary",
]);
const ALLOWED_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
const MAX_SUBREQUESTS = 10;

export type SendRequestHandler = (req: ScriptSendRequestInput) => Promise<ScriptResponseInfo>;

export interface RunScriptOptions {
  timeoutMs?: number;
  sendRequest?: SendRequestHandler;
}

const SCOPES = new Set<VariableScope>(["environment", "collection", "local"]);

export const SCRIPT_TIMEOUT_MS = 5000;

const LEVELS = new Set<ScriptLogLevel>(["log", "info", "warn", "error", "debug"]);
const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function failedOutput(error: string): ScriptOutput {
  return {
    ok: false,
    error,
    logs: [],
    tests: [],
    variables: Object.create(null) as Record<string, string | null>,
    headers: Object.create(null) as Record<string, string | null>,
    query: Object.create(null) as Record<string, string | null>,
    durationMs: 0,
  };
}

function text(value: unknown, limit: number): string | null {
  return typeof value === "string" ? value.slice(0, limit) : null;
}

function changes(value: unknown, limit: number): Record<string, string | null> {
  const result: Record<string, string | null> = Object.create(null);
  if (typeof value !== "object" || value === null) return result;
  for (const [key, item] of Object.entries(value).slice(0, limit)) {
    if (key.length > 256 || DANGEROUS_KEYS.has(key)) continue;
    if (item === null) result[key] = null;
    else if (typeof item === "string") result[key] = item.slice(0, LIMITS.valueChars);
  }
  return result;
}

/** Treat worker output as untrusted: script code can post arbitrary data before it is stopped. */
export function sanitizeOutput(data: unknown): ScriptOutput {
  if (typeof data !== "object" || data === null)
    return failedOutput("The script returned no result.");
  const raw = data as Record<string, unknown>;
  const logs: ScriptLog[] = (Array.isArray(raw.logs) ? raw.logs : [])
    .slice(0, LIMITS.logs + 1)
    .flatMap((entry: unknown) => {
      if (typeof entry !== "object" || entry === null) return [];
      const { level, message } = entry as Record<string, unknown>;
      const body = text(message, LIMITS.logChars);
      if (body === null) return [];
      return [
        {
          level: LEVELS.has(level as ScriptLogLevel) ? (level as ScriptLogLevel) : "log",
          message: body,
        },
      ];
    });
  const tests: ScriptTest[] = (Array.isArray(raw.tests) ? raw.tests : [])
    .slice(0, LIMITS.tests)
    .flatMap((entry: unknown) => {
      if (typeof entry !== "object" || entry === null) return [];
      const item = entry as Record<string, unknown>;
      const name = text(item.name, LIMITS.testNameChars);
      if (name === null) return [];
      return [
        {
          name,
          passed: item.passed === true,
          skipped: item.skipped === true,
          error: text(item.error, LIMITS.logChars),
        },
      ];
    });
  const error = text(raw.error, LIMITS.logChars);
  const variables = changes(raw.variables, LIMITS.variables);
  const variableScopes: Record<string, VariableScope> = Object.create(null);
  if (typeof raw.variableScopes === "object" && raw.variableScopes !== null) {
    for (const key of Object.keys(variables)) {
      const scope = (raw.variableScopes as Record<string, unknown>)[key];
      if (SCOPES.has(scope as VariableScope)) variableScopes[key] = scope as VariableScope;
    }
  }
  const tableWrites: ScriptTableWriteOp[] = (Array.isArray(raw.tableWrites) ? raw.tableWrites : [])
    .slice(0, 50)
    .flatMap((entry: unknown) => {
      if (typeof entry !== "object" || entry === null) return [];
      const item = entry as Record<string, unknown>;
      const table = text(item.table, 128)?.trim();
      if (!table) return [];
      if (typeof item.record !== "object" || item.record === null || Array.isArray(item.record)) {
        return [];
      }
      const cleanRecord: Record<string, unknown> = Object.create(null);
      for (const [k, v] of Object.entries(item.record as Record<string, unknown>).slice(0, 100)) {
        if (k.length > 256 || DANGEROUS_KEYS.has(k)) continue;
        cleanRecord[k] = v;
      }
      const op: ScriptTableWriteOp = { table, record: cleanRecord };
      if (typeof item.upsertBy === "string" && item.upsertBy.trim()) {
        op.upsertBy = item.upsertBy.trim().slice(0, 128);
      }
      if (typeof item.createIfMissing === "boolean") {
        op.createIfMissing = item.createIfMissing;
      }
      if (typeof item.notes === "string" && item.notes.trim()) {
        op.notes = item.notes.slice(0, 500);
      }
      return [op];
    });
  let body: ScriptBodyMutation | undefined;
  if (typeof raw.body === "object" && raw.body !== null) {
    const b = raw.body as Record<string, unknown>;
    if (BODY_TYPES.has(b.body_type as ScriptBodyType)) {
      body = {
        body_type: b.body_type as ScriptBodyType,
        body_content:
          b.body_content === null
            ? null
            : typeof b.body_content === "string"
              ? b.body_content.slice(0, LIMITS.bodyChars)
              : null,
      };
    }
  }

  let visualizer: ScriptVisualizerOutput | undefined;
  if (typeof raw.visualizer === "object" && raw.visualizer !== null) {
    const v = raw.visualizer as Record<string, unknown>;
    const html = text(v.html, LIMITS.visualizerChars);
    const tpl = text(v.template, LIMITS.visualizerChars);
    if (html !== null) {
      visualizer = { template: tpl ?? "", html };
    }
  }

  const rawMethod = text(raw.method, 16)?.toUpperCase();
  const method = rawMethod && ALLOWED_METHODS.has(rawMethod) ? rawMethod : undefined;
  const url = text(raw.url, LIMITS.valueChars) ?? undefined;
  const skipRequest = raw.skipRequest === true ? true : undefined;
  const nextRequest =
    raw.nextRequest === null
      ? null
      : typeof raw.nextRequest === "string"
        ? raw.nextRequest.slice(0, 512)
        : undefined;
  const cookies =
    typeof raw.cookies === "object" && raw.cookies !== null
      ? changes(raw.cookies, LIMITS.headers)
      : undefined;

  return {
    ok: raw.ok === true && error === null && tests.every((test) => test.passed || test.skipped),
    error,
    logs,
    tests,
    variables,
    variableScopes,
    headers: changes(raw.headers, LIMITS.headers),
    query: changes(raw.query, LIMITS.headers),
    ...(method ? { method } : {}),
    ...(url !== undefined ? { url } : {}),
    ...(body ? { body } : {}),
    ...(cookies && Object.keys(cookies).length > 0 ? { cookies } : {}),
    ...(skipRequest ? { skipRequest } : {}),
    ...(nextRequest !== undefined ? { nextRequest } : {}),
    ...(visualizer ? { visualizer } : {}),
    tableWrites,
    durationMs:
      typeof raw.durationMs === "number" && Number.isFinite(raw.durationMs)
        ? Math.max(0, Math.round(raw.durationMs))
        : 0,
  };
}

function sanitizeSubRequest(raw: unknown): ScriptSendRequestInput | null {
  if (typeof raw !== "object" || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  const url = typeof obj.url === "string" ? obj.url.slice(0, LIMITS.valueChars).trim() : "";
  if (!url) return null;
  const method =
    typeof obj.method === "string" && obj.method.trim()
      ? obj.method.trim().toUpperCase().slice(0, 16)
      : "GET";
  const headers: [string, string][] = Array.isArray(obj.headers)
    ? obj.headers
        .slice(0, LIMITS.headers)
        .filter((entry): entry is [string, string] => Array.isArray(entry) && entry.length >= 2)
        .map(([k, v]) => [String(k).slice(0, 256), String(v).slice(0, LIMITS.valueChars)])
    : [];
  const body = typeof obj.body === "string" ? obj.body.slice(0, LIMITS.bodyChars) : null;
  const bodyType = typeof obj.bodyType === "string" ? obj.bodyType.slice(0, 32) : undefined;
  return { method, url, headers, body, ...(bodyType ? { bodyType } : {}) };
}

/** Run a script in a fresh, locked-down Web Worker that is terminated on completion or timeout. */
export function runScript(
  input: ScriptInput,
  timeoutOrOptions: number | RunScriptOptions = SCRIPT_TIMEOUT_MS,
  maybeOptions?: RunScriptOptions,
): Promise<ScriptOutput> {
  const opts: RunScriptOptions =
    typeof timeoutOrOptions === "number"
      ? { timeoutMs: timeoutOrOptions, ...maybeOptions }
      : timeoutOrOptions;
  const timeoutMs = opts.timeoutMs ?? SCRIPT_TIMEOUT_MS;

  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL("./script-sandbox.worker.ts", import.meta.url), {
        type: "module",
        name: "tester-script",
      });
    } catch (error) {
      resolve(
        failedOutput(
          `The script sandbox could not start. ${error instanceof Error ? error.message : ""}`.trim(),
        ),
      );
      return;
    }
    let settled = false;
    let subRequestCount = 0;
    const finish = (output: ScriptOutput) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate();
      resolve(output);
    };
    const timer = setTimeout(
      () =>
        finish(
          failedOutput(`The script ran longer than ${timeoutMs / 1000} seconds and was stopped.`),
        ),
      timeoutMs,
    );
    worker.onmessage = (event: MessageEvent<unknown>) => {
      const msg = event.data as Record<string, unknown> | null;
      if (msg && typeof msg === "object" && msg.kind === "sendRequest" && typeof msg.id === "number") {
        const id = msg.id;
        if (!opts.sendRequest) {
          worker.postMessage({
            kind: "sendRequestResult",
            id,
            error: "pm.sendRequest is disabled because no network handler was configured.",
          });
          return;
        }
        if (subRequestCount >= MAX_SUBREQUESTS) {
          worker.postMessage({
            kind: "sendRequestResult",
            id,
            error: `pm.sendRequest limit (${MAX_SUBREQUESTS} requests per script) exceeded.`,
          });
          return;
        }
        const subReq = sanitizeSubRequest(msg.request);
        if (!subReq) {
          worker.postMessage({
            kind: "sendRequestResult",
            id,
            error: "pm.sendRequest requires a valid URL.",
          });
          return;
        }
        subRequestCount++;
        void opts
          .sendRequest(subReq)
          .then((response) => {
            if (!settled) worker.postMessage({ kind: "sendRequestResult", id, response });
          })
          .catch((err: unknown) => {
            if (!settled) {
              worker.postMessage({
                kind: "sendRequestResult",
                id,
                error: err instanceof Error ? err.message : String(err),
              });
            }
          });
        return;
      }

      if (msg && typeof msg === "object" && msg.kind === "result" && "output" in msg) {
        finish(sanitizeOutput(msg.output));
        return;
      }
      finish(sanitizeOutput(event.data));
    };
    worker.onmessageerror = () =>
      finish(failedOutput("The script returned data that could not be read."));
    worker.onerror = (event: ErrorEvent) => {
      event.preventDefault();
      finish(failedOutput(event.message || "The script sandbox stopped unexpectedly."));
    };
    try {
      worker.postMessage(input);
    } catch (error) {
      finish(
        failedOutput(
          `The script input could not be sent to the sandbox. ${error instanceof Error ? error.message : ""}`.trim(),
        ),
      );
    }
  });
}
