export type ScriptPhase = "pre-request" | "post-response";

export interface ScriptRequestInfo {
  method: string;
  url: string;
  headers: [string, string][];
  body: string | null;
}

export interface ScriptResponseInfo {
  status: number;
  statusText: string;
  headers: [string, string][];
  body: string;
  bodyTruncated: boolean;
  responseTimeMs: number;
  sizeBytes: number;
}

export interface ScriptSequenceValue {
  name: string;
  value: number;
  formatted: string;
  line: string;
  npa: string | null;
  nxx: string | null;
  prefix_index: number;
  remaining: number;
  usage_pct: number;
  near_exhaustion: boolean;
  exhausted: boolean;
  warning?: string | null;
}

export interface ScriptInput {
  phase: ScriptPhase;
  code: string;
  requestName: string;
  variables: Record<string, string>;
  sequences?: Record<string, ScriptSequenceValue[]>;
  request: ScriptRequestInfo;
  response: ScriptResponseInfo | null;
}

export type ScriptLogLevel = "log" | "info" | "warn" | "error" | "debug";

export interface ScriptLog {
  level: ScriptLogLevel;
  message: string;
}

export interface ScriptTest {
  name: string;
  passed: boolean;
  skipped: boolean;
  error: string | null;
}

/** Where a script asked a variable change to live: `pm.environment`, `pm.collectionVariables`, or `pm.variables`/`pm.globals`. */
export type VariableScope = "environment" | "collection" | "local";

export interface ScriptTableWriteOp {
  table: string;
  record: Record<string, unknown>;
  upsertBy?: string;
  createIfMissing?: boolean;
  notes?: string;
}

export interface ScriptOutput {
  ok: boolean;
  error: string | null;
  logs: ScriptLog[];
  tests: ScriptTest[];
  /** Variable changes; `null` unsets. */
  variables: Record<string, string | null>;
  /** Scope of each key in `variables`; missing keys are `local`. */
  variableScopes?: Record<string, VariableScope>;
  /** Header changes keyed by lower-case name; `null` removes. Pre-request only. */
  headers: Record<string, string | null>;
  /** Query parameter changes; `null` removes. Pre-request only. */
  query: Record<string, string | null>;
  /** Captured records queued via `pm.tables.save` / `pw.tables.upsert`. */
  tableWrites?: ScriptTableWriteOp[];
  durationMs: number;
}

export const LIMITS = {
  logs: 200,
  logChars: 4000,
  tests: 200,
  testNameChars: 300,
  variables: 200,
  valueChars: 16 * 1024,
  headers: 100,
  responseBodyBytes: 2 * 1024 * 1024,
} as const;
