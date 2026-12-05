import type { Environment, OperationScripts } from "./api";
import { getOperation, isRecord, type OpenApiObject, type OperationRef } from "./documents";

export interface K6Options {
  vus: number;
  rampUp: string;
  duration: string;
  rampDown: string;
  p95Ms: number;
  maxErrorRate: number;
  thinkTimeSeconds: number;
}

export const DEFAULT_K6_OPTIONS: K6Options = {
  vus: 10,
  rampUp: "30s",
  duration: "1m",
  rampDown: "10s",
  p95Ms: 500,
  maxErrorRate: 0.01,
  thinkTimeSeconds: 1,
};

export interface K6Script {
  code: string;
  /** Variables the script reads from `-e NAME=value` with no default. */
  requiredVariables: string[];
}

const DURATION = /^\d+(ms|s|m|h)$/;

export function validateK6Options(options: K6Options): string | null {
  if (!Number.isInteger(options.vus) || options.vus < 1 || options.vus > 10000)
    return "Virtual users must be between 1 and 10,000.";
  for (const [label, value] of [
    ["Ramp-up", options.rampUp],
    ["Duration", options.duration],
    ["Ramp-down", options.rampDown],
  ] as const) {
    if (!DURATION.test(value)) return `${label} must look like 30s, 5m or 1h.`;
  }
  if (!Number.isFinite(options.p95Ms) || options.p95Ms <= 0)
    return "The p95 threshold must be a positive number of milliseconds.";
  if (
    !Number.isFinite(options.maxErrorRate) ||
    options.maxErrorRate < 0 ||
    options.maxErrorRate > 1
  )
    return "The error-rate threshold must be between 0 and 1.";
  if (
    !Number.isFinite(options.thinkTimeSeconds) ||
    options.thinkTimeSeconds < 0 ||
    options.thinkTimeSeconds > 60
  )
    return "Think time must be between 0 and 60 seconds.";
  return null;
}

const literal = (value: unknown) => JSON.stringify(value);

const TEMPLATE = /\{\{\s*([^{}\s]+)\s*\}\}/g;

function templateNames(value: string): string[] {
  return [...value.matchAll(TEMPLATE)].map((match) => match[1] ?? "");
}

function resolveRef(doc: OpenApiObject, value: unknown, depth = 0): unknown {
  if (!isRecord(value) || typeof value.$ref !== "string" || depth > 10) return value;
  const ref = value.$ref;
  if (!ref.startsWith("#/")) return {};
  let target: unknown = doc;
  for (const part of ref.slice(2).split("/")) {
    const key = part.replaceAll("~1", "/").replaceAll("~0", "~");
    target = isRecord(target) ? target[key] : undefined;
  }
  return resolveRef(doc, target, depth + 1);
}

/** Build a representative value from a schema, preferring explicit examples and defaults. */
export function sampleFromSchema(doc: OpenApiObject, schema: unknown, depth = 0): unknown {
  const resolved = resolveRef(doc, schema);
  if (!isRecord(resolved) || depth > 6) return null;
  if (resolved.example !== undefined) return resolved.example;
  if (Array.isArray(resolved.examples) && resolved.examples.length) return resolved.examples[0];
  if (resolved.default !== undefined) return resolved.default;
  if (Array.isArray(resolved.enum) && resolved.enum.length) return resolved.enum[0];
  for (const key of ["allOf", "oneOf", "anyOf"] as const) {
    const options = resolved[key];
    if (Array.isArray(options) && options.length) {
      if (key !== "allOf") return sampleFromSchema(doc, options[0], depth + 1);
      return Object.assign(
        {},
        ...options.map((option) => sampleFromSchema(doc, option, depth + 1)).filter(isRecord),
      );
    }
  }
  const type = Array.isArray(resolved.type)
    ? resolved.type.find((item) => item !== "null")
    : resolved.type;
  switch (type) {
    case "object":
    case undefined: {
      if (!isRecord(resolved.properties)) return type === "object" ? {} : null;
      const result: Record<string, unknown> = {};
      for (const [name, property] of Object.entries(resolved.properties)) {
        const value = resolveRef(doc, property);
        if (isRecord(value) && value.readOnly === true) continue;
        result[name] = sampleFromSchema(doc, value, depth + 1);
      }
      return result;
    }
    case "array":
      return [sampleFromSchema(doc, resolved.items, depth + 1)];
    case "integer":
    case "number":
      return typeof resolved.minimum === "number" ? resolved.minimum : 1;
    case "boolean":
      return true;
    case "string":
      switch (resolved.format) {
        case "date-time":
          return "2026-01-01T00:00:00Z";
        case "date":
          return "2026-01-01";
        case "email":
          return "user@example.com";
        case "uuid":
          return "00000000-0000-4000-8000-000000000000";
        case "uri":
        case "url":
          return "https://example.com";
        default:
          return "string";
      }
    default:
      return null;
  }
}

function parameterExample(doc: OpenApiObject, parameter: Record<string, unknown>): string | null {
  if (parameter.example !== undefined) return String(parameter.example);
  if (isRecord(parameter.examples)) {
    const first = resolveRef(doc, Object.values(parameter.examples)[0]);
    if (isRecord(first) && first.value !== undefined) return String(first.value);
  }
  const sample = sampleFromSchema(doc, parameter.schema);
  return sample === null || typeof sample === "object" ? null : String(sample);
}

function parameters(doc: OpenApiObject, op: OperationRef, operation: Record<string, unknown>) {
  const paths = isRecord(doc.paths) ? doc.paths : {};
  const pathItem = isRecord(paths[op.path]) ? (paths[op.path] as Record<string, unknown>) : {};
  const merged = new Map<string, Record<string, unknown>>();
  for (const source of [pathItem.parameters, operation.parameters]) {
    if (!Array.isArray(source)) continue;
    for (const raw of source) {
      const parameter = resolveRef(doc, raw);
      if (
        !isRecord(parameter) ||
        typeof parameter.name !== "string" ||
        typeof parameter.in !== "string"
      )
        continue;
      merged.set(`${parameter.in}:${parameter.name}`, parameter);
    }
  }
  return [...merged.values()];
}

function serverTemplate(doc: OpenApiObject, operation: Record<string, unknown>): string {
  const servers =
    Array.isArray(operation.servers) && operation.servers.length ? operation.servers : doc.servers;
  const first = Array.isArray(servers) ? servers.find(isRecord) : undefined;
  if (!first || typeof first.url !== "string") return "";
  let url = first.url;
  if (isRecord(first.variables)) {
    for (const [name, variable] of Object.entries(first.variables)) {
      const fallback =
        isRecord(variable) && variable.default !== undefined ? String(variable.default) : "";
      url = url.replaceAll(`{${name}}`, fallback);
    }
  }
  return /^(https?:\/\/|\{\{)/.test(url) ? url.replace(/\/+$/, "") : "";
}

interface Auth {
  headers: [string, string][];
  query: [string, string][];
  basic: boolean;
}

function authFor(doc: OpenApiObject, operation: Record<string, unknown>): Auth {
  const auth: Auth = { headers: [], query: [], basic: false };
  const requirements = Array.isArray(operation.security) ? operation.security : doc.security;
  const requirement = Array.isArray(requirements) ? requirements.find(isRecord) : undefined;
  const components = isRecord(doc.components) ? doc.components : {};
  const schemes = isRecord(components.securitySchemes) ? components.securitySchemes : {};
  for (const name of Object.keys(requirement ?? {})) {
    const scheme = resolveRef(doc, schemes[name]);
    if (!isRecord(scheme)) continue;
    if (scheme.type === "http" && String(scheme.scheme).toLowerCase() === "basic") {
      auth.basic = true;
    } else if (
      scheme.type === "http" ||
      scheme.type === "oauth2" ||
      scheme.type === "openIdConnect"
    ) {
      auth.headers.push(["Authorization", "Bearer {{AUTH_TOKEN}}"]);
    } else if (scheme.type === "apiKey" && typeof scheme.name === "string") {
      if (scheme.in === "query") auth.query.push([scheme.name, "{{API_KEY}}"]);
      else if (scheme.in === "cookie") auth.headers.push(["Cookie", `${scheme.name}={{API_KEY}}`]);
      else auth.headers.push([scheme.name, "{{API_KEY}}"]);
    }
  }
  return auth;
}

function bodyFor(
  doc: OpenApiObject,
  operation: Record<string, unknown>,
): { type: string; body: string } | null {
  const requestBody = resolveRef(doc, operation.requestBody);
  if (!isRecord(requestBody) || !isRecord(requestBody.content)) return null;
  const types = Object.keys(requestBody.content);
  const type =
    types.find((item) => item.includes("json")) ??
    types.find((item) => item === "application/x-www-form-urlencoded") ??
    types[0];
  if (!type) return null;
  const media = requestBody.content[type];
  if (!isRecord(media)) return null;
  let example: unknown = media.example;
  if (example === undefined && isRecord(media.examples)) {
    const first = resolveRef(doc, Object.values(media.examples)[0]);
    example = isRecord(first) ? first.value : undefined;
  }
  if (example === undefined) example = sampleFromSchema(doc, media.schema);
  if (type === "application/x-www-form-urlencoded" && isRecord(example)) {
    const form = Object.entries(example)
      .map(
        ([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value ?? ""))}`,
      )
      .join("&");
    return { type, body: form };
  }
  if (type.startsWith("multipart/")) return null;
  return { type, body: typeof example === "string" ? example : JSON.stringify(example ?? {}) };
}

function expectedStatus(operation: Record<string, unknown>): number | null {
  const responses = isRecord(operation.responses) ? Object.keys(operation.responses) : [];
  const success = responses.find((code) => /^2\d\d$/.test(code));
  return success ? Number(success) : null;
}

/**
 * Transpile pm.test(...) blocks from a Postman/Scalar post-response script
 * into k6 check object entries.
 */
export function transpileAssertions(
  postResponseScript: string,
): { name: string; predicate: string }[] {
  const assertions: { name: string; predicate: string }[] = [];
  if (!postResponseScript.trim()) return assertions;

  const testPattern =
    /pm\.test\(\s*(["'`])(.+?)\1\s*,\s*(?:function\s*\([^)]*\)|\(\)\s*=>)\s*\{([\s\S]*?)\}\)/g;
  let match: RegExpExecArray | null;

  while ((match = testPattern.exec(postResponseScript)) !== null) {
    const testTitle = match[2] ?? "assertion";
    const body = match[3] ?? "";

    let predicate = "r.status < 400";

    if (/pm\.response\.to\.have\.status\(\s*(\d+)\s*\)/.test(body)) {
      const code = body.match(/pm\.response\.to\.have\.status\(\s*(\d+)\s*\)/)?.[1];
      predicate = `r.status === ${code}`;
    } else if (/pm\.response\.to\.be\.(?:success|ok|2xx)/.test(body)) {
      predicate = "r.status >= 200 && r.status < 300";
    } else if (/pm\.response\.to\.be\.(?:clientError|4xx)/.test(body)) {
      predicate = "r.status >= 400 && r.status < 500";
    } else if (/pm\.response\.to\.be\.(?:serverError|5xx)/.test(body)) {
      predicate = "r.status >= 500";
    } else if (/pm\.response\.to\.have\.header\(\s*(["'`])(.+?)\1\s*\)/.test(body)) {
      const headerMatch = body.match(/pm\.response\.to\.have\.header\(\s*(["'`])(.+?)\1\s*\)/);
      const hName = headerMatch?.[2] ?? "";
      predicate = `Boolean(r.headers[${JSON.stringify(hName)}] || r.headers[${JSON.stringify(hName.toLowerCase())}])`;
    } else if (/responseTime/.test(body) && /below\(\s*(\d+)\s*\)/.test(body)) {
      const maxMs = body.match(/below\(\s*(\d+)\s*\)/)?.[1];
      predicate = `r.timings.duration < ${maxMs}`;
    } else if (/pm\.response\.json\(\)/.test(body)) {
      predicate = "(() => { try { return Boolean(r.json()); } catch (_) { return false; } })()";
    }

    assertions.push({ name: testTitle, predicate: `(r) => ${predicate}` });
  }

  return assertions;
}

export function generateK6Script(
  doc: OpenApiObject,
  operations: OperationRef[],
  environment: Environment | null,
  options: K6Options,
  scripts?: Record<string, OperationScripts>,
): K6Script {
  const referenced = new Set<string>();
  const remember = (value: string) => {
    for (const name of templateNames(value)) referenced.add(name);
    return value;
  };
  let usesBasic = false;
  const servers = new Set<string>();

  const blocks = operations.map((op) => {
    const operation = getOperation(doc, op.method, op.path) ?? {};
    const name = `${op.method.toUpperCase()} ${op.path}`;
    const server = remember(serverTemplate(doc, operation));
    servers.add(server);
    const pathValues: Record<string, string> = {};
    const query: [string, string][] = [];
    const headers: [string, string][] = [];
    for (const parameter of parameters(doc, op, operation)) {
      const parameterName = String(parameter.name);
      const example = parameterExample(doc, parameter);
      if (parameter.in === "path") {
        pathValues[parameterName] = remember(example ?? `{{${parameterName}}}`);
      } else if (parameter.in === "query" && (parameter.required === true || example !== null)) {
        query.push([parameterName, remember(example ?? `{{${parameterName}}}`)]);
      } else if (parameter.in === "header" && (parameter.required === true || example !== null)) {
        headers.push([parameterName, remember(example ?? `{{${parameterName}}}`)]);
      }
    }
    const auth = authFor(doc, operation);
    usesBasic ||= auth.basic;
    for (const header of auth.headers) headers.push([header[0], remember(header[1])]);
    for (const param of auth.query) query.push([param[0], remember(param[1])]);
    if (auth.basic) {
      referenced.add("AUTH_USERNAME");
      referenced.add("AUTH_PASSWORD");
    }
    const body = bodyFor(doc, operation);
    if (body) {
      remember(body.body);
      headers.push(["Content-Type", body.type]);
    }
    const status = expectedStatus(operation);
    const opScripts = scripts?.[op.key];
    const scriptAssertions = opScripts?.postResponse
      ? transpileAssertions(opScripts.postResponse)
      : [];

    const checks: string[] = [];
    if (scriptAssertions.length > 0) {
      for (const a of scriptAssertions) {
        checks.push(`      ${literal(a.name)}: ${a.predicate},`);
      }
    } else {
      checks.push(
        `      ${literal(status ? `status is ${status}` : "status is not an error")}: (r) => ${status ? `r.status === ${status}` : "r.status < 400"},`,
      );
    }

    const lines = [
      `  group(${literal(name)}, () => {`,
      `    const url = baseUrl(${literal(server)}) + path(${literal(op.path)}, ${literal(pathValues)}) + queryString(${literal(query)});`,
      `    const headers = fillAll(${literal(Object.fromEntries(headers))});`,
      ...(auth.basic
        ? [
            '    headers.Authorization = "Basic " + encoding.b64encode(variable("AUTH_USERNAME") + ":" + variable("AUTH_PASSWORD"));',
          ]
        : []),
      `    const res = http.request(${literal(op.method.toUpperCase())}, url, ${body ? `fill(${literal(body.body)})` : "null"}, { headers, tags: { name: ${literal(name)} } });`,
      `    check(res, {\n${checks.join("\n")}\n    });`,
      "  });",
    ];
    return lines.join("\n");
  });

  const secretNames = new Set(
    (environment?.variables ?? [])
      .filter((variable) => variable.secret)
      .map((variable) => variable.key),
  );
  const defaults: Record<string, string> = {};
  for (const variable of environment?.variables ?? []) {
    if (variable.enabled && !variable.secret && referenced.has(variable.key))
      defaults[variable.key] = variable.value;
  }
  const required = [...referenced]
    .filter((name) => defaults[name] === undefined && !name.startsWith("$"))
    .sort();
  if ([...servers].some((server) => !server) && !required.includes("BASE_URL"))
    required.unshift("BASE_URL");
  const secrets = required.filter((name) => secretNames.has(name) || /^(AUTH_|API_KEY)/.test(name));

  const runLine = `k6 run ${required.map((name) => `-e ${name}=…`).join(" ")} script.js`.replace(
    /\s+/g,
    " ",
  );

  const code = `// Generated by Tester API Studio.
// Run: ${runLine}
// Values in {{name}} placeholders come from -e flags (__ENV) first, then DEFAULTS.
${secrets.length ? `// Secrets are never written into this file; pass them with -e: ${secrets.join(", ")}\n` : ""}// Set BASE_URL to override the server from the API description.
import http from "k6/http";
import { check, group, sleep } from "k6";
${usesBasic ? 'import encoding from "k6/encoding";\n' : ""}
export const options = {
  scenarios: {
    api: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: [
        { duration: ${literal(options.rampUp)}, target: ${options.vus} },
        { duration: ${literal(options.duration)}, target: ${options.vus} },
        { duration: ${literal(options.rampDown)}, target: 0 },
      ],
    },
  },
  thresholds: {
    http_req_failed: [${literal(`rate<${options.maxErrorRate}`)}],
    http_req_duration: [${literal(`p(95)<${options.p95Ms}`)}],
  },
};

const DEFAULTS = ${JSON.stringify(defaults, null, 2)};

const DYNAMIC = {
  $guid: () => "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => ((c === "x" ? Math.random() * 16 : (Math.random() * 4) + 8) | 0).toString(16)),
  $timestamp: () => String(Math.floor(Date.now() / 1000)),
  $isoTimestamp: () => new Date().toISOString(),
  $randomInt: () => String(Math.floor(Math.random() * 1001)),
};

function variable(name) {
  if (DYNAMIC[name]) return DYNAMIC[name]();
  const value = __ENV[name] !== undefined ? __ENV[name] : DEFAULTS[name];
  if (value === undefined) throw new Error("Missing variable " + name + ". Pass it with: k6 run -e " + name + "=… script.js");
  return value;
}

function fill(template) {
  return String(template).replace(/\\{\\{\\s*([^{}\\s]+)\\s*\\}\\}/g, (_, name) => variable(name));
}

function fillAll(values) {
  const result = {};
  for (const key of Object.keys(values)) result[key] = fill(values[key]);
  return result;
}

function baseUrl(server) {
  const value = __ENV.BASE_URL || (server ? fill(server) : variable("BASE_URL"));
  return String(value).replace(/\\/+$/, "");
}

function path(template, values) {
  return template.replace(/\\{([^}]+)\\}/g, (_, name) => encodeURIComponent(fill(values[name] !== undefined ? values[name] : "{{" + name + "}}")));
}

function queryString(pairs) {
  if (pairs.length === 0) return "";
  return "?" + pairs.map(([key, value]) => encodeURIComponent(key) + "=" + encodeURIComponent(fill(value))).join("&");
}

export default function () {
${blocks.join("\n\n")}
${options.thinkTimeSeconds > 0 ? `  sleep(${options.thinkTimeSeconds});\n` : ""}}
`;
  return { code, requiredVariables: required };
}
