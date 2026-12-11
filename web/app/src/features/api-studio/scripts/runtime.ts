import {
  ScriptBuffer,
  bytesToBase64,
  renderVisualizerTemplate,
  resolveBuiltinModule,
} from "./builtins";
import { Assertion, AssertionError, describe, expect } from "./expect";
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

export type CompiledScript = (...args: unknown[]) => Promise<unknown>;
export type Compiler = (parameters: string[], code: string) => CompiledScript;
export type ScriptSendRequestBridge = (req: ScriptSendRequestInput) => Promise<ScriptResponseInfo>;

/** `pw` is Hoppscotch's script API and `insomnia` is Insomnia's, so imported scripts run unchanged. */
const PARAMETERS = ["pm", "tester", "console", "expect", "pw", "insomnia", "require", "Buffer"];
const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const HEADER_NAME_RE = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,128}$/;
const HEADER_VALUE_DISALLOWED_RE = /[\r\n\0]/;

const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as new (
  ...args: string[]
) => CompiledScript;

export const defaultCompiler: Compiler = (parameters, code) =>
  new AsyncFunction(...parameters, `"use strict";\n${code}`);

/** Matches the `import` keyword outside property access; dynamic `import()` reaches the network. */
const IMPORT_KEYWORD = /(^|[^.\w$])import(?![\w$])/;

export function forbiddenSyntax(code: string): string | null {
  if (IMPORT_KEYWORD.test(code))
    return "Scripts can't use import. Network and module access are disabled.";
  return null;
}

function clip(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function formatArg(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) return value.stack ?? `${value.name}: ${value.message}`;
  if (typeof value === "object" && value !== null) {
    const seen = new WeakSet<object>();
    try {
      return JSON.stringify(
        value,
        (_key, item: unknown) => {
          if (typeof item === "object" && item !== null) {
            if (seen.has(item)) return "[Circular]";
            seen.add(item);
          }
          if (typeof item === "bigint") return `${item}n`;
          return item;
        },
        2,
      );
    } catch {
      return Object.prototype.toString.call(value);
    }
  }
  return String(value);
}

function stringValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined) return "";
  if (typeof value === "object" && value !== null) return JSON.stringify(value);
  return String(value);
}

function errorMessage(error: unknown): string {
  if (error instanceof AssertionError) return error.message;
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return String(error);
}

/** Hoppscotch's Jest-style `pw.expect`, mapped onto the same assertion errors as `pm.expect`. */
function jestExpect(actual: unknown) {
  const build = (negated: boolean) => {
    const check = (pass: boolean, message: string) => {
      if (pass === negated) throw new AssertionError(negated ? `not: ${message}` : message);
    };
    const level = (low: number) => {
      const code = Number(actual);
      check(code >= low && code < low + 100, `expected ${describe(actual)} to be ${low / 100}xx`);
    };
    return {
      toBe: (expected: unknown) =>
        check(
          Object.is(actual, expected),
          `expected ${describe(actual)} to be ${describe(expected)}`,
        ),
      toBeType: (type: string) =>
        check(typeof actual === type, `expected ${describe(actual)} to be of type ${type}`),
      toHaveLength: (length: number) =>
        check(
          (actual as { length?: unknown } | null)?.length === length,
          `expected ${describe(actual)} to have length ${length}`,
        ),
      toInclude: (item: unknown) =>
        check(
          (typeof actual === "string" && typeof item === "string" && actual.includes(item)) ||
            (Array.isArray(actual) && actual.includes(item)),
          `expected ${describe(actual)} to include ${describe(item)}`,
        ),
      toBeLevel2xx: () => level(200),
      toBeLevel3xx: () => level(300),
      toBeLevel4xx: () => level(400),
      toBeLevel5xx: () => level(500),
      get not() {
        return build(!negated);
      },
    };
  };
  return build(false);
}

class HeaderList {
  private readonly values = new Map<string, string>();

  constructor(
    entries: [string, string][],
    private readonly onChange: ((name: string, value: string | null) => void) | null,
  ) {
    for (const [name, value] of entries) {
      const key = name.toLowerCase();
      const existing = this.values.get(key);
      this.values.set(key, existing === undefined ? value : `${existing}, ${value}`);
    }
  }

  private mutate(name: string, value: string | null): void {
    if (!this.onChange) throw new Error("Response headers are read-only.");
    const key = String(name).trim().toLowerCase();
    if (DANGEROUS_KEYS.has(key) || !HEADER_NAME_RE.test(key)) {
      throw new Error(`Invalid header name ${describe(name)}.`);
    }
    if (value !== null && HEADER_VALUE_DISALLOWED_RE.test(value)) {
      throw new Error("Header values cannot contain CR, LF, or NUL characters.");
    }
    if (value === null) this.values.delete(key);
    else this.values.set(key, value);
    this.onChange(key, value);
  }

  get(name: string): string | undefined {
    return this.values.get(String(name).toLowerCase());
  }

  has(name: string, value?: string): boolean {
    const found = this.get(name);
    return found !== undefined && (value === undefined || found === value);
  }

  toObject(): Record<string, string> {
    return Object.fromEntries(this.values);
  }

  all(): { key: string; value: string }[] {
    return [...this.values].map(([key, value]) => ({ key, value }));
  }

  set(name: string, value: unknown): void {
    this.mutate(name, stringValue(value));
  }

  add(header: { key: string; value: unknown }): void {
    this.mutate(header.key, stringValue(header.value));
  }

  upsert(header: { key: string; value: unknown }): void {
    this.mutate(header.key, stringValue(header.value));
  }

  remove(name: string): void {
    this.mutate(name, null);
  }
}

/** Convert a raw/TypedArray/ArrayBuffer/object input into a Uint8Array when binary, or string otherwise. */
function coerceBytes(val: unknown): Uint8Array | null {
  if (val instanceof Uint8Array) return val;
  if (val instanceof ArrayBuffer) return new Uint8Array(val);
  if (ArrayBuffer.isView(val)) return new Uint8Array(val.buffer, val.byteOffset, val.byteLength);
  return null;
}

function parseSetCookieHeaders(headers: [string, string][]): Map<string, string> {
  const cookies = new Map<string, string>();
  for (const [k, v] of headers) {
    if (k.toLowerCase() !== "set-cookie") continue;
    const semi = v.indexOf(";");
    const pair = semi >= 0 ? v.slice(0, semi) : v;
    const eq = pair.indexOf("=");
    if (eq > 0) {
      const name = pair.slice(0, eq).trim();
      const val = pair.slice(eq + 1).trim();
      if (name && !DANGEROUS_KEYS.has(name)) cookies.set(name, val);
    }
  }
  return cookies;
}

function parseCookieHeader(headerVal: string | undefined): Map<string, string> {
  const cookies = new Map<string, string>();
  if (!headerVal) return cookies;
  for (const part of headerVal.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (name && !DANGEROUS_KEYS.has(name)) cookies.set(name, val);
  }
  return cookies;
}

function normalizeSubRequest(
  req: unknown,
  resolveVars: (v: string) => string,
): ScriptSendRequestInput {
  if (typeof req === "string") {
    return { method: "GET", url: resolveVars(req), headers: [], body: null };
  }
  if (typeof req !== "object" || req === null) {
    throw new Error("pm.sendRequest expects a URL string or request object.");
  }
  const obj = req as Record<string, unknown>;
  const rawUrl =
    typeof obj.url === "string"
      ? obj.url
      : typeof obj.url === "object" && obj.url !== null && "raw" in obj.url
        ? String((obj.url as Record<string, unknown>).raw ?? "")
        : "";
  const url = resolveVars(rawUrl).trim();
  if (!url) throw new Error("pm.sendRequest requires a non-empty url.");
  const method =
    typeof obj.method === "string" && obj.method.trim()
      ? obj.method.trim().toUpperCase()
      : "GET";

  const headers: [string, string][] = [];
  const rawHeaders = obj.header ?? obj.headers;
  if (Array.isArray(rawHeaders)) {
    for (const h of rawHeaders) {
      if (Array.isArray(h) && h.length >= 2) {
        headers.push([String(h[0]), resolveVars(String(h[1]))]);
      } else if (typeof h === "object" && h !== null && "key" in h) {
        const entry = h as { key: unknown; value?: unknown; disabled?: unknown };
        if (!entry.disabled) headers.push([String(entry.key), resolveVars(String(entry.value ?? ""))]);
      }
    }
  } else if (typeof rawHeaders === "object" && rawHeaders !== null) {
    for (const [k, v] of Object.entries(rawHeaders)) {
      if (!DANGEROUS_KEYS.has(k)) headers.push([k, resolveVars(String(v ?? ""))]);
    }
  }

  let body: string | null = null;
  let bodyType: string | undefined;
  const rawBody = obj.body;
  if (typeof rawBody === "string") {
    body = resolveVars(rawBody);
    bodyType = "raw";
  } else if (typeof rawBody === "object" && rawBody !== null) {
    const b = rawBody as Record<string, unknown>;
    const mode = typeof b.mode === "string" ? b.mode : "raw";
    if (mode === "raw") {
      const bin = coerceBytes(b.raw);
      if (bin) {
        bodyType = "binary";
        body = JSON.stringify({
          file_name: "payload.bin",
          mime_type: "application/octet-stream",
          size_bytes: bin.length,
          data_base64: bytesToBase64(bin),
        });
      } else {
        body = b.raw === undefined ? null : resolveVars(typeof b.raw === "string" ? b.raw : JSON.stringify(b.raw));
        bodyType = "raw";
      }
    } else if (mode === "urlencoded" && Array.isArray(b.urlencoded)) {
      bodyType = "x-www-form-urlencoded";
      body = JSON.stringify(
        b.urlencoded.map((r: Record<string, unknown>, idx: number) => ({
          id: `sr-${idx}`,
          key: String(r.key ?? ""),
          value: resolveVars(String(r.value ?? "")),
          enabled: r.disabled !== true && r.enabled !== false,
        })),
      );
    } else if (mode === "formdata" && Array.isArray(b.formdata)) {
      bodyType = "form-data";
      body = JSON.stringify(
        b.formdata.map((r: Record<string, unknown>, idx: number) => ({
          id: `sr-${idx}`,
          key: String(r.key ?? ""),
          value: resolveVars(String(r.value ?? "")),
          enabled: r.disabled !== true && r.enabled !== false,
          field_type: "text",
        })),
      );
    } else {
      body = JSON.stringify(rawBody);
      bodyType = "json";
    }
  }
  return { method, url, headers, body, ...(bodyType ? { bodyType } : {}) };
}

/** Run one script against a request (and response). Pure: sandboxing is the caller's job. */
export async function executeScript(
  input: ScriptInput,
  compile: Compiler = defaultCompiler,
  now: () => number = () => performance.now(),
  sendRequestBridge?: ScriptSendRequestBridge,
): Promise<ScriptOutput> {
  const started = now();
  const logs: ScriptLog[] = [];
  const tests: ScriptTest[] = [];
  const variables = new Map<string, string>(Object.entries(input.variables));
  const variableChanges: Record<string, string | null> = Object.create(null);
  const variableScopes: Record<string, VariableScope> = Object.create(null);
  const headerChanges: Record<string, string | null> = Object.create(null);
  const queryChanges: Record<string, string | null> = Object.create(null);
  const cookieChanges: Record<string, string | null> = Object.create(null);
  const tableWrites: ScriptTableWriteOp[] = [];
  const pending: Promise<void>[] = [];
  const preRequest = input.phase === "pre-request";
  let failures = 0;
  let methodMutation: string | undefined;
  let urlMutation: string | undefined;
  let bodyMutation: ScriptBodyMutation | undefined;
  let skipRequestFlag = false;
  let nextRequestMutation: string | null | undefined;
  let visualizerOutput: ScriptVisualizerOutput | undefined;

  const finish = (error: string | null): ScriptOutput => ({
    ok: error === null && failures === 0,
    error,
    logs,
    tests,
    variables: variableChanges,
    variableScopes,
    headers: headerChanges,
    query: queryChanges,
    ...(methodMutation ? { method: methodMutation } : {}),
    ...(urlMutation !== undefined ? { url: urlMutation } : {}),
    ...(bodyMutation ? { body: bodyMutation } : {}),
    ...(Object.keys(cookieChanges).length > 0 ? { cookies: cookieChanges } : {}),
    ...(skipRequestFlag ? { skipRequest: true } : {}),
    ...(nextRequestMutation !== undefined ? { nextRequest: nextRequestMutation } : {}),
    ...(visualizerOutput ? { visualizer: visualizerOutput } : {}),
    tableWrites,
    durationMs: Math.round(now() - started),
  });

  const log = (level: ScriptLogLevel, args: unknown[]) => {
    if (logs.length >= LIMITS.logs) return;
    logs.push({ level, message: clip(args.map(formatArg).join(" "), LIMITS.logChars) });
    if (logs.length === LIMITS.logs)
      logs.push({ level: "warn", message: "Further log output was dropped." });
  };
  const scriptConsole = {
    log: (...args: unknown[]) => log("log", args),
    info: (...args: unknown[]) => log("info", args),
    warn: (...args: unknown[]) => log("warn", args),
    error: (...args: unknown[]) => log("error", args),
    debug: (...args: unknown[]) => log("debug", args),
  };

  const record = (key: string, value: string | null, scope: VariableScope) => {
    variableChanges[key] = value;
    variableScopes[key] = scope;
  };
  const makeStore = (scope: VariableScope) => ({
    get: (name: string) => variables.get(String(name)),
    has: (name: string) => variables.has(String(name)),
    set: (name: string, value: unknown) => {
      const key = String(name);
      if (DANGEROUS_KEYS.has(key) || !/^[A-Za-z0-9_.-]{1,128}$/.test(key))
        throw new Error(`Invalid variable name ${describe(key)}.`);
      const text = stringValue(value);
      if (text.length > LIMITS.valueChars) throw new Error(`Variable ${key} is larger than 16 KB.`);
      if (!(key in variableChanges) && Object.keys(variableChanges).length >= LIMITS.variables) {
        throw new Error("Scripts can change at most 200 variables per run.");
      }
      variables.set(key, text);
      record(key, text, scope);
    },
    unset: (name: string) => {
      const key = String(name);
      if (DANGEROUS_KEYS.has(key)) return;
      variables.delete(key);
      record(key, null, scope);
    },
    clear: () => {
      for (const key of variables.keys()) record(key, null, scope);
      variables.clear();
    },
    toObject: () => Object.fromEntries(variables),
    replaceIn: (template: string) =>
      String(template).replace(
        /\{\{\s*([^{}\s]+)\s*\}\}/g,
        (match, name: string) => variables.get(name) ?? match,
      ),
  });
  const environmentStore = makeStore("environment");
  const collectionStore = makeStore("collection");
  const localStore = makeStore("local");

  const requestUrl = (() => {
    try {
      return new URL(input.request.url);
    } catch {
      return null;
    }
  })();
  let currentUrlString = input.request.url;
  let currentMethod = input.request.method.toUpperCase();
  const query = new Map<string, string>(requestUrl ? [...requestUrl.searchParams] : []);
  const changeQuery = (name: string, value: string | null) => {
    if (!preRequest) throw new Error("The request can only be changed in a pre-request script.");
    const key = String(name);
    if (DANGEROUS_KEYS.has(key)) throw new Error(`Invalid query parameter name ${describe(key)}.`);
    if (value === null) query.delete(key);
    else query.set(key, value);
    queryChanges[key] = value;
  };

  const requestHeaders = new HeaderList(input.request.headers, (name, value) => {
    if (!preRequest) throw new Error("The request can only be changed in a pre-request script.");
    if (!(name in headerChanges) && Object.keys(headerChanges).length >= LIMITS.headers) {
      throw new Error("Scripts can change at most 100 headers per run.");
    }
    headerChanges[name] = value;
  });

  const bodyModeFromType = (bt: string | undefined): string => {
    if (bt === "x-www-form-urlencoded") return "urlencoded";
    if (bt === "form-data") return "formdata";
    if (bt === "binary") return "file";
    if (bt === "none") return "none";
    return "raw";
  };

  let currentBodyMode =
    input.request.body === null && !input.request.bodyType
      ? "none"
      : bodyModeFromType(input.request.bodyType);
  let currentBodyRaw: string | Uint8Array | null = input.request.body;

  const updateBody = (spec: unknown) => {
    if (!preRequest) throw new Error("The request body can only be changed in a pre-request script.");
    if (spec === null || spec === undefined) {
      currentBodyMode = "none";
      currentBodyRaw = null;
      bodyMutation = { body_type: "none", body_content: null };
      return;
    }
    if (typeof spec === "string") {
      const nextType: ScriptBodyType = input.request.bodyType === "json" ? "json" : "raw";
      currentBodyMode = "raw";
      currentBodyRaw = spec;
      bodyMutation = { body_type: nextType, body_content: spec };
      return;
    }
    const bytesDirect = coerceBytes(spec);
    if (bytesDirect) {
      const b64 = bytesToBase64(bytesDirect);
      const mime = requestHeaders.get("content-type") ?? "application/octet-stream";
      currentBodyMode = "raw";
      currentBodyRaw = bytesDirect;
      bodyMutation = {
        body_type: "binary",
        body_content: JSON.stringify({
          file_name: "payload.bin",
          mime_type: mime,
          size_bytes: bytesDirect.length,
          data_base64: b64,
        }),
      };
      return;
    }
    if (typeof spec !== "object") {
      throw new Error("pm.request.body.update expects a body spec object or string.");
    }
    const obj = spec as Record<string, unknown>;
    const mode = typeof obj.mode === "string" ? obj.mode.toLowerCase() : "raw";
    if (mode === "none") {
      currentBodyMode = "none";
      currentBodyRaw = null;
      bodyMutation = { body_type: "none", body_content: null };
      return;
    }
    if (mode === "raw") {
      const rawVal = obj.raw ?? "";
      const bin = coerceBytes(rawVal);
      if (bin) {
        const mime = requestHeaders.get("content-type") ?? "application/octet-stream";
        currentBodyMode = "raw";
        currentBodyRaw = bin;
        bodyMutation = {
          body_type: "binary",
          body_content: JSON.stringify({
            file_name: "payload.bin",
            mime_type: mime,
            size_bytes: bin.length,
            data_base64: bytesToBase64(bin),
          }),
        };
        return;
      }
      const textBody = typeof rawVal === "string" ? rawVal : JSON.stringify(rawVal);
      const ct = (requestHeaders.get("content-type") ?? "").toLowerCase();
      const bodyType: ScriptBodyType =
        input.request.bodyType === "json" || ct.includes("application/json") ? "json" : "raw";
      currentBodyMode = "raw";
      currentBodyRaw = textBody;
      bodyMutation = { body_type: bodyType, body_content: textBody };
      return;
    }
    if (mode === "urlencoded") {
      const items = Array.isArray(obj.urlencoded) ? obj.urlencoded : [];
      const rows = items.map((entry: unknown, idx: number) => {
        const row = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
        return {
          id: `pm-url-${idx}`,
          key: String(row.key ?? ""),
          value: stringValue(row.value ?? ""),
          enabled: row.disabled !== true && row.enabled !== false,
        };
      });
      const jsonStr = JSON.stringify(rows);
      currentBodyMode = "urlencoded";
      currentBodyRaw = jsonStr;
      bodyMutation = { body_type: "x-www-form-urlencoded", body_content: jsonStr };
      return;
    }
    if (mode === "formdata") {
      const items = Array.isArray(obj.formdata) ? obj.formdata : [];
      const rows = items.map((entry: unknown, idx: number) => {
        const row = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
        const isFile = row.type === "file" || row.field_type === "file";
        if (isFile) {
          const bin = coerceBytes(row.content ?? row.value);
          const contentBytes = bin ?? new TextEncoder().encode(String(row.content ?? row.value ?? ""));
          return {
            id: `pm-fd-${idx}`,
            key: String(row.key ?? ""),
            value: String(row.src ?? row.file_name ?? "file.bin"),
            enabled: row.disabled !== true && row.enabled !== false,
            field_type: "file",
            file_name: String(row.file_name ?? row.src ?? "file.bin"),
            mime_type: String(row.mime_type ?? "application/octet-stream"),
            size_bytes: contentBytes.length,
            data_base64: typeof row.data_base64 === "string" ? row.data_base64 : bytesToBase64(contentBytes),
          };
        }
        return {
          id: `pm-fd-${idx}`,
          key: String(row.key ?? ""),
          value: stringValue(row.value ?? ""),
          enabled: row.disabled !== true && row.enabled !== false,
          field_type: "text",
        };
      });
      const jsonStr = JSON.stringify(rows);
      currentBodyMode = "formdata";
      currentBodyRaw = jsonStr;
      bodyMutation = { body_type: "form-data", body_content: jsonStr };
      return;
    }
    if (mode === "file") {
      const f = (obj.file && typeof obj.file === "object" ? obj.file : obj) as Record<string, unknown>;
      const bin = coerceBytes(f.content ?? f.raw);
      const dataBytes = bin ?? new TextEncoder().encode(String(f.content ?? ""));
      const meta = {
        file_name: String(f.name ?? f.file_name ?? f.src ?? "payload.bin"),
        mime_type: String(f.mimeType ?? f.mime_type ?? requestHeaders.get("content-type") ?? "application/octet-stream"),
        size_bytes: dataBytes.length,
        data_base64: typeof f.data_base64 === "string" ? f.data_base64 : bytesToBase64(dataBytes),
      };
      const jsonStr = JSON.stringify(meta);
      currentBodyMode = "file";
      currentBodyRaw = dataBytes;
      bodyMutation = { body_type: "binary", body_content: jsonStr };
      return;
    }
    throw new Error(`Unsupported request body mode '${mode}'.`);
  };

  const queryHelper = {
    get: (name: string) => query.get(String(name)),
    has: (name: string) => query.has(String(name)),
    toObject: () => Object.fromEntries(query),
    add: (param: { key: string; value: unknown }) =>
      changeQuery(String(param.key), stringValue(param.value)),
    upsert: (param: { key: string; value: unknown }) =>
      changeQuery(String(param.key), stringValue(param.value)),
    remove: (name: string) => changeQuery(String(name), null),
  };

  const requestBody = {
    get mode() {
      return currentBodyMode;
    },
    get raw() {
      return currentBodyRaw;
    },
    set raw(val: string | Uint8Array | null) {
      updateBody(val === null ? { mode: "none" } : { mode: "raw", raw: val });
    },
    toString: () =>
      currentBodyRaw === null
        ? ""
        : currentBodyRaw instanceof Uint8Array
          ? new TextDecoder("utf-8", { fatal: false }).decode(currentBodyRaw)
          : String(currentBodyRaw),
    update: updateBody,
  };

  const request = {
    get method() {
      return currentMethod;
    },
    set method(value: unknown) {
      if (!preRequest) throw new Error("The request method can only be changed in a pre-request script.");
      const next = stringValue(value).trim().toUpperCase();
      if (!next) throw new Error("HTTP method cannot be empty.");
      currentMethod = next;
      methodMutation = next;
    },
    headers: requestHeaders,
    params: queryHelper,
    body: requestBody,
    url: {
      toString: () => currentUrlString,
      getHost: () => {
        try {
          return new URL(currentUrlString).host;
        } catch {
          return requestUrl?.host ?? "";
        }
      },
      getPath: () => {
        try {
          return new URL(currentUrlString).pathname;
        } catch {
          return requestUrl?.pathname ?? "";
        }
      },
      update: (next: string | { raw?: string }) => {
        if (!preRequest) throw new Error("The request URL can only be changed in a pre-request script.");
        const nextUrl = typeof next === "string" ? next : stringValue(next?.raw ?? "");
        currentUrlString = nextUrl;
        urlMutation = nextUrl;
      },
      query: queryHelper,
    },
  };

  const response = (() => {
    const source = input.response;
    if (!source) return undefined;
    const headers = new HeaderList(source.headers, null);
    let parsed: { value: unknown } | null = null;
    const json = () => {
      if (parsed) return parsed.value;
      if (source.bodyTruncated)
        throw new Error("The response body is too large to parse in a script.");
      try {
        parsed = { value: JSON.parse(source.body) as unknown };
      } catch {
        throw new Error("The response body is not valid JSON.");
      }
      return parsed.value;
    };
    const statusAssertion = (check: (code: number) => boolean, label: string) => {
      if (!check(source.status))
        throw new AssertionError(`expected response to be ${label} but got ${source.status}`);
    };
    const to = {
      have: {
        status: (expected: number | string) => {
          const pass =
            typeof expected === "number"
              ? source.status === expected
              : source.statusText === expected;
          if (!pass)
            throw new AssertionError(
              `expected response to have status ${describe(expected)} but got ${source.status} ${source.statusText}`.trim(),
            );
        },
        header: (name: string, value?: string) => {
          if (!headers.has(name))
            throw new AssertionError(`expected response to have header ${describe(name)}`);
          if (value !== undefined && headers.get(name) !== value) {
            throw new AssertionError(
              `expected header ${describe(name)} to be ${describe(value)} but got ${describe(headers.get(name))}`,
            );
          }
        },
        body: (expected: string) => {
          if (!source.body.includes(expected))
            throw new AssertionError(`expected response body to include ${describe(expected)}`);
        },
        jsonBody: (path?: string) => {
          let value = json();
          for (const part of path ? path.split(".") : []) {
            if (typeof value !== "object" || value === null || !(part in value)) {
              throw new AssertionError(`expected response JSON to have ${describe(path)}`);
            }
            value = (value as Record<string, unknown>)[part];
          }
        },
      },
      be: {
        get ok() {
          statusAssertion((code) => code >= 200 && code < 300, "ok (2xx)");
          return true;
        },
        get success() {
          statusAssertion((code) => code >= 200 && code < 300, "successful (2xx)");
          return true;
        },
        get redirection() {
          statusAssertion((code) => code >= 300 && code < 400, "a redirect (3xx)");
          return true;
        },
        get clientError() {
          statusAssertion((code) => code >= 400 && code < 500, "a client error (4xx)");
          return true;
        },
        get serverError() {
          statusAssertion((code) => code >= 500, "a server error (5xx)");
          return true;
        },
        get error() {
          statusAssertion((code) => code >= 400, "an error (4xx or 5xx)");
          return true;
        },
        get json() {
          json();
          return true;
        },
      },
    };
    const responseCookiesMap = parseSetCookieHeaders(source.headers);
    const responseCookies = {
      get: (name: string) => responseCookiesMap.get(String(name)),
      has: (name: string) => responseCookiesMap.has(String(name)),
      toObject: () => Object.fromEntries(responseCookiesMap),
      all: () => [...responseCookiesMap].map(([name, value]) => ({ name, value })),
    };
    return {
      code: source.status,
      status: source.statusText,
      headers,
      cookies: responseCookies,
      responseTime: source.responseTimeMs,
      responseSize: source.sizeBytes,
      text: () => source.body,
      json,
      to,
    };
  })();

  const runTest = async (result: ScriptTest, fn: () => unknown) => {
    try {
      await fn();
    } catch (error) {
      failures += 1;
      result.passed = false;
      result.error = clip(errorMessage(error), LIMITS.logChars);
    }
  };
  const test = (name: string, fn: () => unknown) => {
    if (typeof fn !== "function") throw new Error("pm.test needs a name and a function.");
    const result: ScriptTest = {
      name: clip(String(name), LIMITS.testNameChars),
      passed: true,
      skipped: false,
      error: null,
    };
    if (tests.length < LIMITS.tests) tests.push(result);
    pending.push(runTest(result, fn));
  };
  test.skip = (name: string) => {
    if (tests.length < LIMITS.tests) {
      tests.push({
        name: clip(String(name), LIMITS.testNameChars),
        passed: true,
        skipped: true,
        error: null,
      });
    }
  };

  const seqQueues = new Map(
    Object.entries(input.sequences ?? {}).map(([k, list]) => [k, [...list]]),
  );
  const seqStore = {
    next: (name: string) => {
      const key = String(name).trim();
      const queue = seqQueues.get(key);
      if (!queue || queue.length === 0) {
        throw new Error(
          `Sequence '${key}' was not pre-allocated. Use pw.seq.next("${key}") or {{$seq('${key}')}}.`,
        );
      }
      return queue.shift()!;
    },
  };

  const queueTableWrite = (
    tableName: string,
    record: unknown,
    options?: { upsertBy?: string; createIfMissing?: boolean; notes?: string },
  ) => {
    const cleanTable = String(tableName ?? "").trim();
    if (!cleanTable) throw new Error("Table name cannot be empty.");
    if (typeof record !== "object" || record === null || Array.isArray(record)) {
      throw new Error("Table record must be a plain key-value object.");
    }
    if (tableWrites.length >= 50) {
      throw new Error("Maximum of 50 table writes per script execution exceeded.");
    }
    const cleanRecord: Record<string, unknown> = Object.create(null);
    for (const [k, v] of Object.entries(record as Record<string, unknown>)) {
      if (DANGEROUS_KEYS.has(k) || !k.trim()) continue;
      cleanRecord[k] = v;
    }
    tableWrites.push({
      table: cleanTable,
      record: cleanRecord,
      upsertBy: options?.upsertBy ? String(options.upsertBy).trim() : undefined,
      createIfMissing: options?.createIfMissing ?? true,
      notes: options?.notes ? clip(String(options.notes), 500) : undefined,
    });
  };

  const tableStore = {
    save: (
      tableName: string,
      record: Record<string, unknown>,
      options?: { upsertBy?: string; createIfMissing?: boolean; notes?: string },
    ) => queueTableWrite(tableName, record, options),
    upsert: (
      tableName: string,
      record: Record<string, unknown>,
      upsertBy?: string,
      options?: { createIfMissing?: boolean; notes?: string },
    ) =>
      queueTableWrite(tableName, record, {
        ...options,
        upsertBy: upsertBy ?? "order_id",
      }),
  };

  const sharedEnv = {
    ...environmentStore,
    getResolve: (name: string) => environmentStore.replaceIn(environmentStore.get(name) ?? ""),
    resolve: environmentStore.replaceIn,
  };

  const cookieMap = new Map<string, string>([
    ...parseCookieHeader(requestHeaders.get("cookie")),
    ...Object.entries(input.cookies ?? {}),
  ]);
  const mutateCookie = (name: string, value: string | null) => {
    if (!preRequest) throw new Error("Request cookies can only be changed in a pre-request script.");
    const key = String(name).trim();
    if (!key || DANGEROUS_KEYS.has(key)) throw new Error(`Invalid cookie name ${describe(name)}.`);
    if (value === null) cookieMap.delete(key);
    else cookieMap.set(key, value);
    cookieChanges[key] = value;
  };
  const cookieJar = () => ({
    get: (
      urlOrName: string,
      maybeName?: string | ((err: Error | null, value?: string) => void),
      maybeCb?: (err: Error | null, value?: string) => void,
    ) => {
      const cb = typeof maybeName === "function" ? maybeName : maybeCb;
      const cookieName = typeof maybeName === "string" ? maybeName : urlOrName;
      const val = cookieMap.get(String(cookieName));
      cb?.(null, val);
      return val;
    },
    set: (
      urlOrName: string,
      nameOrVal: unknown,
      maybeValOrCb?: unknown,
      maybeCb?: (err: Error | null) => void,
    ) => {
      let name: string;
      let val: unknown;
      let cb: ((err: Error | null) => void) | undefined;
      if (typeof maybeValOrCb === "function") {
        name = String(urlOrName);
        val = nameOrVal;
        cb = maybeValOrCb as (err: Error | null) => void;
      } else if (maybeValOrCb !== undefined) {
        name = String(nameOrVal);
        val = maybeValOrCb;
        cb = maybeCb;
      } else {
        name = String(urlOrName);
        val = nameOrVal;
      }
      mutateCookie(name, stringValue(val));
      cb?.(null);
    },
    unset: (
      urlOrName: string,
      maybeName?: string | ((err: Error | null) => void),
      maybeCb?: (err: Error | null) => void,
    ) => {
      const cb = typeof maybeName === "function" ? maybeName : maybeCb;
      const name = typeof maybeName === "string" ? maybeName : urlOrName;
      mutateCookie(String(name), null);
      cb?.(null);
    },
    clear: (
      _urlOrCb?: string | ((err: Error | null) => void),
      maybeCb?: (err: Error | null) => void,
    ) => {
      const cb = typeof _urlOrCb === "function" ? _urlOrCb : maybeCb;
      for (const k of [...cookieMap.keys()]) mutateCookie(k, null);
      cb?.(null);
    },
    toObject: () => Object.fromEntries(cookieMap),
  });
  const cookiesApi = {
    get: (name: string) => cookieMap.get(String(name)),
    has: (name: string) => cookieMap.has(String(name)),
    toObject: () => Object.fromEntries(cookieMap),
    all: () => [...cookieMap].map(([name, value]) => ({ name, value })),
    jar: cookieJar,
  };

  const vaultMap = new Map<string, string>(Object.entries(input.vault ?? {}));
  const vaultApi = {
    get: async (key: string) => vaultMap.get(String(key)),
    has: (key: string) => vaultMap.has(String(key)),
  };

  const visualizerApi = {
    set: (template: string, data?: unknown) => {
      const tpl = stringValue(template);
      const html = renderVisualizerTemplate(tpl, data);
      visualizerOutput = { template: tpl, html };
    },
    clear: () => {
      visualizerOutput = undefined;
    },
  };

  const rawLocation = input.location && input.location.length > 0 ? [...input.location] : [input.requestName];
  const executionLocation = Object.assign([...rawLocation], {
    get current() {
      return rawLocation[rawLocation.length - 1] ?? input.requestName;
    },
  });
  const executionApi = {
    location: executionLocation,
    skipRequest: () => {
      if (!preRequest) {
        throw new Error("pm.execution.skipRequest() can only be called in a pre-request script.");
      }
      skipRequestFlag = true;
    },
    setNextRequest: (target: string | null) => {
      nextRequestMutation = target === null ? null : String(target);
    },
  };

  const sendRequestFn = (
    req: unknown,
    callback?: (err: Error | null, res?: unknown) => void,
  ): Promise<unknown> => {
    const task = (async () => {
      if (!sendRequestBridge) {
        const err = new Error("pm.sendRequest is unavailable without a network relay handler.");
        if (callback) {
          callback(err);
          return undefined;
        }
        throw err;
      }
      let normalized: ScriptSendRequestInput;
      try {
        normalized = normalizeSubRequest(req, environmentStore.replaceIn);
      } catch (err) {
        const e = err instanceof Error ? err : new Error(String(err));
        if (callback) {
          callback(e);
          return undefined;
        }
        throw e;
      }
      try {
        const resInfo = await sendRequestBridge(normalized);
        const subHeaders = new HeaderList(resInfo.headers, null);
        const subCookiesMap = parseSetCookieHeaders(resInfo.headers);
        const wrapped = {
          code: resInfo.status,
          status: resInfo.statusText,
          headers: subHeaders,
          cookies: {
            get: (name: string) => subCookiesMap.get(String(name)),
            has: (name: string) => subCookiesMap.has(String(name)),
            toObject: () => Object.fromEntries(subCookiesMap),
          },
          responseTime: resInfo.responseTimeMs,
          responseSize: resInfo.sizeBytes,
          text: () => resInfo.body,
          json: () => JSON.parse(resInfo.body) as unknown,
        };
        if (callback) {
          await callback(null, wrapped);
        }
        return wrapped;
      } catch (err) {
        const e = err instanceof Error ? err : new Error(String(err));
        if (callback) {
          await callback(e);
          return undefined;
        }
        throw e;
      }
    })();
    pending.push(task.then(() => undefined, () => undefined));
    return task;
  };

  const sharedResponse = response
    ? Object.assign(response, {
        status: response.code,
        get body(): unknown {
          try {
            return response.json();
          } catch {
            return response.text();
          }
        },
      })
    : undefined;

  const pm = {
    info: {
      eventName: preRequest ? "prerequest" : "test",
      requestName: input.requestName,
    },
    environment: sharedEnv,
    env: sharedEnv,
    variables: localStore,
    collectionVariables: collectionStore,
    globals: localStore,
    request,
    response: sharedResponse,
    cookies: cookiesApi,
    execution: executionApi,
    vault: vaultApi,
    visualizer: visualizerApi,
    sendRequest: sendRequestFn,
    setNextRequest: executionApi.setNextRequest,
    seq: seqStore,
    tables: tableStore,
    test,
    expect,
  };

  // Alias pw to pm's shared stores so every capability works identically on both
  const pw = {
    ...pm,
    expect: jestExpect,
  };

  const forbidden = forbiddenSyntax(input.code);
  if (forbidden) return finish(forbidden);

  let compiled: CompiledScript;
  try {
    compiled = compile(PARAMETERS, input.code);
  } catch (error) {
    return finish(`The script has a syntax error. ${errorMessage(error)}`);
  }

  try {
    await compiled(pm, pm, scriptConsole, expect, pw, pm, resolveBuiltinModule, ScriptBuffer);
    await Promise.all(pending);
  } catch (error) {
    await Promise.allSettled(pending);
    return finish(errorMessage(error));
  }
  return finish(null);
}

export { Assertion };
