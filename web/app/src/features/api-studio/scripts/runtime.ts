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

function randomUuidFallback(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function resolveDynamicVariable(name: string): string | undefined {
  switch (name) {
    case "$guid":
    case "$randomUUID":
      return randomUuidFallback();
    case "$timestamp":
      return String(Math.floor(Date.now() / 1000));
    case "$isoTimestamp":
      return new Date().toISOString();
    case "$randomInt":
      return String(Math.floor(Math.random() * 1001));
    case "$randomBoolean":
      return Math.random() < 0.5 ? "true" : "false";
    case "$randomAlphaNumeric": {
      const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
      return chars[Math.floor(Math.random() * chars.length)]!;
    }
    case "$randomFirstName": {
      const list = ["Ada", "Grace", "Alan", "Linus", "Maya", "Liam", "Noah", "Zara"];
      return list[Math.floor(Math.random() * list.length)]!;
    }
    case "$randomLastName": {
      const list = ["Lovelace", "Hopper", "Turing", "Torvalds", "Patel", "Kim", "Silva", "Chen"];
      return list[Math.floor(Math.random() * list.length)]!;
    }
    case "$randomFullName":
      return `${resolveDynamicVariable("$randomFirstName")} ${resolveDynamicVariable("$randomLastName")}`;
    case "$randomUserName":
      return `user_${Math.floor(1000 + Math.random() * 9000)}`;
    case "$randomEmail":
      return `user${Math.floor(1000 + Math.random() * 9000)}@example.com`;
    case "$randomWord": {
      const words = ["alpha", "bravo", "delta", "nova", "pulse", "orbit", "vector", "nexus"];
      return words[Math.floor(Math.random() * words.length)]!;
    }
    case "$randomHexColor":
      return `#${Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, "0")}`;
    case "$randomIP":
      return `${Math.floor(1 + Math.random() * 254)}.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}.${Math.floor(1 + Math.random() * 254)}`;
    default:
      return undefined;
  }
}

function validateJsonSchema(data: unknown, schema: unknown, path = "$"): string | null {
  if (typeof schema !== "object" || schema === null) return null;
  const s = schema as Record<string, unknown>;

  if (Array.isArray(s.allOf)) {
    for (const sub of s.allOf) {
      const err = validateJsonSchema(data, sub, path);
      if (err) return err;
    }
  }
  if (Array.isArray(s.anyOf)) {
    const ok = s.anyOf.some((sub) => validateJsonSchema(data, sub, path) === null);
    if (!ok) return `${path} did not match anyOf schema`;
  }
  if (Array.isArray(s.oneOf)) {
    const matches = s.oneOf.filter((sub) => validateJsonSchema(data, sub, path) === null).length;
    if (matches !== 1) return `${path} matched ${matches} of oneOf schemas (expected 1)`;
  }

  if (s.nullable === true && data === null) return null;

  if (s.type !== undefined) {
    const allowed = Array.isArray(s.type) ? (s.type as string[]) : [String(s.type)];
    const matchesType = allowed.some((t) => {
      if (t === "null") return data === null;
      if (t === "array") return Array.isArray(data);
      if (t === "object") return typeof data === "object" && data !== null && !Array.isArray(data);
      if (t === "integer") return typeof data === "number" && Number.isInteger(data);
      return typeof data === t;
    });
    if (!matchesType) {
      return `${path} expected type ${allowed.join("|")} but got ${data === null ? "null" : Array.isArray(data) ? "array" : typeof data}`;
    }
  }

  if ("const" in s && !Object.is(data, s.const)) {
    return `${path} expected const ${describe(s.const)} but got ${describe(data)}`;
  }
  if (Array.isArray(s.enum) && !s.enum.some((v) => Object.is(v, data))) {
    return `${path} expected one of ${describe(s.enum)} but got ${describe(data)}`;
  }

  if (typeof data === "number") {
    if (typeof s.minimum === "number" && data < s.minimum) return `${path} (${data}) < minimum ${s.minimum}`;
    if (typeof s.maximum === "number" && data > s.maximum) return `${path} (${data}) > maximum ${s.maximum}`;
  }
  if (typeof data === "string") {
    if (typeof s.minLength === "number" && data.length < s.minLength) return `${path} length ${data.length} < minLength ${s.minLength}`;
    if (typeof s.maxLength === "number" && data.length > s.maxLength) return `${path} length ${data.length} > maxLength ${s.maxLength}`;
    if (typeof s.pattern === "string" && !new RegExp(s.pattern).test(data)) return `${path} did not match pattern /${s.pattern}/`;
  }
  if (Array.isArray(data)) {
    if (typeof s.minItems === "number" && data.length < s.minItems) return `${path} length ${data.length} < minItems ${s.minItems}`;
    if (typeof s.maxItems === "number" && data.length > s.maxItems) return `${path} length ${data.length} > maxItems ${s.maxItems}`;
    if (s.items && typeof s.items === "object") {
      for (let i = 0; i < data.length; i += 1) {
        const err = validateJsonSchema(data[i], s.items, `${path}[${i}]`);
        if (err) return err;
      }
    }
  }
  if (typeof data === "object" && data !== null && !Array.isArray(data)) {
    const obj = data as Record<string, unknown>;
    if (Array.isArray(s.required)) {
      for (const reqKey of s.required) {
        const k = String(reqKey);
        if (!(k in obj)) return `${path} missing required property ${describe(k)}`;
      }
    }
    if (typeof s.properties === "object" && s.properties !== null) {
      for (const [propKey, propSchema] of Object.entries(s.properties as Record<string, unknown>)) {
        if (propKey in obj) {
          const err = validateJsonSchema(obj[propKey], propSchema, `${path}.${propKey}`);
          if (err) return err;
        }
      }
    }
  }
  return null;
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

type HeaderEntry = { key: string; value: string };

function parseHeaderSpec(header: string | { key: string; value: unknown }): {
  key: string;
  value: string;
} {
  if (typeof header === "string") {
    const colon = header.indexOf(":");
    if (colon < 0) return { key: header.trim(), value: "" };
    return { key: header.slice(0, colon).trim(), value: header.slice(colon + 1).trim() };
  }
  return { key: String(header.key), value: stringValue(header.value) };
}

class HeaderList {
  private entries: HeaderEntry[] = [];

  constructor(
    entries: [string, string][],
    private readonly onChange: ((name: string, value: string | null) => void) | null,
  ) {
    for (const [name, value] of entries) {
      this.entries.push({ key: name, value });
    }
  }

  private mutate(name: string, value: string | null): void {
    if (!this.onChange) throw new Error("Response headers are read-only.");
    const trimmed = String(name).trim();
    const lower = trimmed.toLowerCase();
    if (DANGEROUS_KEYS.has(lower) || !HEADER_NAME_RE.test(lower)) {
      throw new Error(`Invalid header name ${describe(name)}.`);
    }
    if (value !== null && HEADER_VALUE_DISALLOWED_RE.test(value)) {
      throw new Error("Header values cannot contain CR, LF, or NUL characters.");
    }
    this.entries = this.entries.filter((e) => e.key.toLowerCase() !== lower);
    if (value !== null) {
      this.entries.push({ key: trimmed, value });
    }
    this.onChange(lower, value);
  }

  get(name: string): string | undefined {
    const lower = String(name).toLowerCase();
    let result: string | undefined;
    for (const entry of this.entries) {
      if (entry.key.toLowerCase() === lower) {
        result = result === undefined ? entry.value : `${result}, ${entry.value}`;
      }
    }
    return result;
  }

  has(name: string, value?: string): boolean {
    const found = this.get(name);
    return found !== undefined && (value === undefined || found === value);
  }

  one(name: string): HeaderEntry | undefined {
    const lower = String(name).toLowerCase();
    const found = this.entries.find((e) => e.key.toLowerCase() === lower);
    return found ? { key: found.key, value: found.value } : undefined;
  }

  toObject(): Record<string, string> {
    const out: Record<string, string> = {};
    const seenLower = new Map<string, string>();
    for (const { key, value } of this.entries) {
      const lower = key.toLowerCase();
      if (DANGEROUS_KEYS.has(lower)) continue;
      const canonical = seenLower.get(lower);
      if (canonical === undefined) {
        seenLower.set(lower, key);
        out[key] = value;
      } else {
        out[canonical] = `${out[canonical]}, ${value}`;
      }
    }
    return out;
  }

  all(): HeaderEntry[] {
    return this.entries.map(({ key, value }) => ({ key, value }));
  }

  toJSON(): HeaderEntry[] {
    return this.all();
  }

  count(): number {
    return this.entries.length;
  }

  idx(index: number): HeaderEntry | undefined {
    const item = this.entries[index];
    return item ? { key: item.key, value: item.value } : undefined;
  }

  indexOf(item: string | { key: string }): number {
    const needle = (typeof item === "string" ? item : item?.key ?? "").toLowerCase();
    return this.entries.findIndex((e) => e.key.toLowerCase() === needle);
  }

  each(callback: (header: HeaderEntry, index: number) => void): void {
    this.all().forEach(callback);
  }

  map<T>(callback: (header: HeaderEntry, index: number) => T): T[] {
    return this.all().map(callback);
  }

  filter(callback: (header: HeaderEntry, index: number) => boolean): HeaderEntry[] {
    return this.all().filter(callback);
  }

  find(callback: (header: HeaderEntry, index: number) => boolean): HeaderEntry | undefined {
    return this.all().find(callback);
  }

  [Symbol.iterator](): IterableIterator<HeaderEntry> {
    return this.all()[Symbol.iterator]();
  }

  set(name: string, value: unknown): void {
    this.mutate(name, stringValue(value));
  }

  add(header: string | { key: string; value: unknown }): void {
    const { key, value } = parseHeaderSpec(header);
    this.mutate(key, value);
  }

  upsert(header: string | { key: string; value: unknown }): void {
    const { key, value } = parseHeaderSpec(header);
    this.mutate(key, value);
  }

  remove(name: string): void {
    this.mutate(name, null);
  }

  clear(): void {
    if (!this.onChange) throw new Error("Response headers are read-only.");
    for (const key of [...new Set(this.entries.map((e) => e.key.toLowerCase()))]) {
      this.onChange(key, null);
    }
    this.entries = [];
  }
}

function createHeaderList(
  entries: [string, string][],
  onChange: ((name: string, value: string | null) => void) | null,
): HeaderList & Record<string, unknown> {
  const list = new HeaderList(entries, onChange);
  return new Proxy(list as HeaderList & Record<string, unknown>, {
    get(target, prop) {
      if (typeof prop === "symbol" || prop in target) {
        const val = Reflect.get(target, prop, target);
        return typeof val === "function" ? val.bind(target) : val;
      }
      return target.get(prop);
    },
  });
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
      String(template).replace(/\{\{\s*([^{}\s]+)\s*\}\}/g, (match, name: string) => {
        if (variables.has(name)) return variables.get(name)!;
        const dynamic = resolveDynamicVariable(name);
        return dynamic !== undefined ? dynamic : match;
      }),
  });
  const environmentStore = Object.assign(makeStore("environment"), {
    name: input.environmentName ?? "",
  });
  const collectionStore = makeStore("collection");
  const localStore = makeStore("local");
  const iterationDataMap = new Map<string, string>(Object.entries(input.iterationData ?? {}));
  const iterationDataStore = {
    get: (name: string) => iterationDataMap.get(String(name)),
    has: (name: string) => iterationDataMap.has(String(name)),
    toObject: () => Object.fromEntries(iterationDataMap),
    replaceIn: (template: string) =>
      String(template).replace(/\{\{\s*([^{}\s]+)\s*\}\}/g, (match, name: string) => {
        if (iterationDataMap.has(name)) return iterationDataMap.get(name)!;
        if (variables.has(name)) return variables.get(name)!;
        const dynamic = resolveDynamicVariable(name);
        return dynamic !== undefined ? dynamic : match;
      }),
  };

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

  const requestHeaders = createHeaderList(input.request.headers, (name, value) => {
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
    addHeader: (header: string | { key: string; value: unknown }) => requestHeaders.add(header),
    removeHeader: (name: string) => requestHeaders.remove(name),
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
      getPathWithQuery: () => {
        try {
          const parsedUrl = new URL(currentUrlString);
          return `${parsedUrl.pathname}${parsedUrl.search}`;
        } catch {
          return requestUrl ? `${requestUrl.pathname}${requestUrl.search}` : "";
        }
      },
      getQueryString: () => {
        try {
          return new URL(currentUrlString).search.replace(/^\?/, "");
        } catch {
          return requestUrl ? requestUrl.search.replace(/^\?/, "") : "";
        }
      },
      getRaw: () => currentUrlString,
      get protocol() {
        try {
          return new URL(currentUrlString).protocol.replace(/:$/, "");
        } catch {
          return requestUrl?.protocol.replace(/:$/, "") ?? "";
        }
      },
      get port() {
        try {
          return new URL(currentUrlString).port;
        } catch {
          return requestUrl?.port ?? "";
        }
      },
      addQueryParams: (
        params:
          | string
          | { key: string; value: unknown }
          | Array<string | { key: string; value: unknown }>,
      ) => {
        const list = Array.isArray(params) ? params : [params];
        for (const item of list) {
          if (typeof item === "string") {
            for (const pair of item.replace(/^\?/, "").split("&")) {
              if (!pair) continue;
              const eq = pair.indexOf("=");
              const k = eq >= 0 ? decodeURIComponent(pair.slice(0, eq)) : decodeURIComponent(pair);
              const v = eq >= 0 ? decodeURIComponent(pair.slice(eq + 1)) : "";
              changeQuery(k, v);
            }
          } else if (item && typeof item === "object") {
            changeQuery(String(item.key), stringValue(item.value));
          }
        }
      },
      removeQueryParams: (params: string | string[]) => {
        const list = Array.isArray(params) ? params : [params];
        for (const name of list) changeQuery(String(name), null);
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
    const headers = createHeaderList(source.headers, null);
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
    const headerBytes = source.headers.reduce(
      (sum, [k, v]) => sum + k.length + v.length + 4,
      0,
    );
    const buildAssertions = (negated: boolean) => {
      const check = (pass: boolean, message: string) => {
        if (pass === negated) {
          throw new AssertionError(negated ? `not: ${message}` : message);
        }
      };
      const statusAssertion = (pred: (code: number) => boolean, label: string) => {
        check(pred(source.status), `expected response to be ${label} but got ${source.status}`);
      };
      return {
        have: {
          status: (expected: number | string) => {
            const pass =
              typeof expected === "number"
                ? source.status === expected
                : source.statusText === expected;
            check(
              pass,
              `expected response to have status ${describe(expected)} but got ${source.status} ${source.statusText}`.trim(),
            );
          },
          header: (name: string, value?: string) => {
            const hasHeader = headers.has(name);
            if (value === undefined) {
              check(hasHeader, `expected response to have header ${describe(name)}`);
            } else {
              check(
                hasHeader && headers.get(name) === value,
                `expected header ${describe(name)} to be ${describe(value)} but got ${describe(headers.get(name))}`,
              );
            }
          },
          body: (expected: string | RegExp) => {
            const pass =
              expected instanceof RegExp
                ? expected.test(source.body)
                : source.body.includes(expected);
            check(pass, `expected response body to match ${describe(expected)}`);
          },
          jsonBody: (path?: string, expectedValue?: unknown) => {
            let value = json();
            let found = true;
            for (const part of path ? path.split(".") : []) {
              if (typeof value !== "object" || value === null || !(part in value)) {
                found = false;
                break;
              }
              value = (value as Record<string, unknown>)[part];
            }
            if (arguments.length >= 2) {
              check(
                found && Object.is(value, expectedValue),
                `expected response JSON ${describe(path)} to equal ${describe(expectedValue)} but got ${describe(value)}`,
              );
            } else {
              check(found, `expected response JSON to have ${describe(path)}`);
            }
          },
          jsonSchema: (schema: unknown) => {
            const err = validateJsonSchema(json(), schema);
            check(err === null, err ?? "expected response JSON to match schema");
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
            let isJson = true;
            try {
              json();
            } catch {
              isJson = false;
            }
            check(isJson, "expected response to be valid JSON");
            return true;
          },
        },
      };
    };
    const to = {
      ...buildAssertions(false),
      not: buildAssertions(true),
    };
    const responseCookiesMap = parseSetCookieHeaders(source.headers);
    const responseCookiesList = () =>
      [...responseCookiesMap].map(([name, value]) => ({ name, value }));
    const responseCookies = {
      get: (name: string) => responseCookiesMap.get(String(name)),
      has: (name: string) => responseCookiesMap.has(String(name)),
      toObject: () => Object.fromEntries(responseCookiesMap),
      all: responseCookiesList,
      toJSON: responseCookiesList,
      count: () => responseCookiesMap.size,
      idx: (index: number) => responseCookiesList()[index],
      each: (cb: (cookie: { name: string; value: string }, index: number) => void) =>
        responseCookiesList().forEach(cb),
    };
    const jsonp = () => {
      const trimmed = source.body.trim();
      const match = /^[A-Za-z_$][\w$.]*\s*\(([\s\S]*)\)\s*;?$/.exec(trimmed);
      const rawJson = match ? match[1]! : trimmed;
      try {
        return JSON.parse(rawJson) as unknown;
      } catch {
        throw new Error("The response body is not valid JSONP.");
      }
    };
    const dataURI = () => {
      const mime = (headers.get("content-type") ?? "application/octet-stream")
        .split(";")[0]!
        .trim();
      const b64 = bytesToBase64(new TextEncoder().encode(source.body));
      return `data:${mime};base64,${b64}`;
    };
    return {
      code: source.status,
      status: source.statusText,
      reason: () => source.statusText,
      headers,
      cookies: responseCookies,
      responseTime: source.responseTimeMs,
      responseSize: source.sizeBytes,
      size: () => ({
        body: source.sizeBytes,
        header: headerBytes,
        total: source.sizeBytes + headerBytes,
      }),
      text: () => source.body,
      json,
      jsonp,
      dataURI,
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
  test.index = () => tests.length;

  const seqQueues = new Map(
    Object.entries(input.sequences ?? {}).map(([k, list]) => [k, [...list]]),
  );
  const seqStore = {
    next: (name: string) => {
      const key = String(name).trim();
      const queue = seqQueues.get(key);
      if (!queue || queue.length === 0) {
        const preallocError = input.sequenceErrors?.[key];
        if (preallocError) {
          throw new Error(`Sequence '${key}' could not be loaded: ${preallocError}`);
        }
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
  const cookiesList = () => [...cookieMap].map(([name, value]) => ({ name, value }));
  const cookiesApi = {
    get: (name: string) => cookieMap.get(String(name)),
    has: (name: string) => cookieMap.has(String(name)),
    toObject: () => Object.fromEntries(cookieMap),
    all: cookiesList,
    toJSON: cookiesList,
    count: () => cookieMap.size,
    idx: (index: number) => cookiesList()[index],
    each: (cb: (cookie: { name: string; value: string }, index: number) => void) =>
      cookiesList().forEach(cb),
    jar: cookieJar,
  };

  const vaultMap = new Map<string, string>(Object.entries(input.vault ?? {}));
  const vaultApi = {
    get: async (key: string) => vaultMap.get(String(key)),
    has: (key: string) => vaultMap.has(String(key)),
    set: async (key: string, value: unknown) => {
      vaultMap.set(String(key), stringValue(value));
    },
    unset: async (key: string) => {
      vaultMap.delete(String(key));
    },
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
        const subHeaders = createHeaderList(resInfo.headers, null);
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

  const pmResponse = response
    ? Object.assign(Object.create(null), response, {
        get body(): unknown {
          try {
            return response.json();
          } catch {
            return response.text();
          }
        },
      })
    : undefined;

  const pwResponse = response
    ? Object.assign(Object.create(null), response, {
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
      requestId: input.requestId ?? "",
      iteration: input.iteration ?? 0,
      iterationCount: input.iterationCount ?? 1,
    },
    environment: sharedEnv,
    env: sharedEnv,
    variables: localStore,
    collectionVariables: collectionStore,
    iterationData: iterationDataStore,
    globals: localStore,
    request,
    response: pmResponse,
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
    response: pwResponse,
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
