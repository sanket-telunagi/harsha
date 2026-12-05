import { Assertion, AssertionError, describe, expect } from "./expect";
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

export type CompiledScript = (...args: unknown[]) => Promise<unknown>;
export type Compiler = (parameters: string[], code: string) => CompiledScript;

/** `pw` is Hoppscotch's script API and `insomnia` is Insomnia's, so imported scripts run unchanged. */
const PARAMETERS = ["pm", "tester", "console", "expect", "pw", "insomnia"];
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

/** Run one script against a request (and response). Pure: sandboxing is the caller's job. */
export async function executeScript(
  input: ScriptInput,
  compile: Compiler = defaultCompiler,
  now: () => number = () => performance.now(),
): Promise<ScriptOutput> {
  const started = now();
  const logs: ScriptLog[] = [];
  const tests: ScriptTest[] = [];
  const variables = new Map<string, string>(Object.entries(input.variables));
  const variableChanges: Record<string, string | null> = Object.create(null);
  const variableScopes: Record<string, VariableScope> = Object.create(null);
  const headerChanges: Record<string, string | null> = Object.create(null);
  const queryChanges: Record<string, string | null> = Object.create(null);
  const tableWrites: ScriptTableWriteOp[] = [];
  const pending: Promise<void>[] = [];
  const preRequest = input.phase === "pre-request";
  let failures = 0;

  const finish = (error: string | null): ScriptOutput => ({
    ok: error === null && failures === 0,
    error,
    logs,
    tests,
    variables: variableChanges,
    variableScopes,
    headers: headerChanges,
    query: queryChanges,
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

  const request = {
    method: input.request.method.toUpperCase(),
    headers: requestHeaders,
    body:
      input.request.body === null
        ? null
        : { mode: "raw", raw: input.request.body, toString: () => input.request.body },
    url: {
      toString: () => input.request.url,
      getHost: () => requestUrl?.host ?? "",
      getPath: () => requestUrl?.pathname ?? "",
      query: {
        get: (name: string) => query.get(String(name)),
        has: (name: string) => query.has(String(name)),
        toObject: () => Object.fromEntries(query),
        add: (param: { key: string; value: unknown }) =>
          changeQuery(String(param.key), stringValue(param.value)),
        upsert: (param: { key: string; value: unknown }) =>
          changeQuery(String(param.key), stringValue(param.value)),
        remove: (name: string) => changeQuery(String(name), null),
      },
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
    return {
      code: source.status,
      status: source.statusText,
      headers,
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
    await compiled(pm, pm, scriptConsole, expect, pw, pm);
    await Promise.all(pending);
  } catch (error) {
    await Promise.allSettled(pending);
    return finish(errorMessage(error));
  }
  return finish(null);
}

export { Assertion };
