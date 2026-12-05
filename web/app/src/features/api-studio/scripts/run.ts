import {
  LIMITS,
  type ScriptInput,
  type ScriptLog,
  type ScriptLogLevel,
  type ScriptOutput,
  type ScriptTableWriteOp,
  type ScriptTest,
  type VariableScope,
} from "./types";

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
  return {
    ok: raw.ok === true && error === null && tests.every((test) => test.passed || test.skipped),
    error,
    logs,
    tests,
    variables,
    variableScopes,
    headers: changes(raw.headers, LIMITS.headers),
    query: changes(raw.query, LIMITS.headers),
    tableWrites,
    durationMs:
      typeof raw.durationMs === "number" && Number.isFinite(raw.durationMs)
        ? Math.max(0, Math.round(raw.durationMs))
        : 0,
  };
}

/** Run a script in a fresh, locked-down Web Worker that is terminated on completion or timeout. */
export function runScript(
  input: ScriptInput,
  timeoutMs = SCRIPT_TIMEOUT_MS,
): Promise<ScriptOutput> {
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
    worker.onmessage = (event: MessageEvent<unknown>) => finish(sanitizeOutput(event.data));
    worker.onmessageerror = () =>
      finish(failedOutput("The script returned data that could not be read."));
    worker.onerror = (event: ErrorEvent) => {
      event.preventDefault();
      finish(failedOutput(event.message || "The script sandbox stopped unexpectedly."));
    };
    worker.postMessage(input);
  });
}
