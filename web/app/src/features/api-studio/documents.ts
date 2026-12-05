import { parse as parseYaml } from "yaml";
import type { Environment, OperationScripts } from "./api";

export type OpenApiObject = Record<string, unknown>;

export const HTTP_METHODS = [
  "get",
  "put",
  "post",
  "delete",
  "options",
  "head",
  "patch",
  "trace",
] as const;

export interface OperationRef {
  key: string;
  method: string;
  path: string;
  summary: string;
  operationId: string | null;
  tags: string[];
}

/** Environment name Scalar uses when nothing is selected, so scripts still have a variable store. */
export const SESSION_ENVIRONMENT = "Session";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function operationKey(method: string, path: string): string {
  return `${method.toLowerCase()} ${path}`;
}

/** Parse an OpenAPI or Swagger source (JSON or YAML). Throws an `Error` with a readable message. */
export function parseSource(source: string): OpenApiObject {
  const text = source.trim();
  if (!text) throw new Error("The document is empty.");
  let parsed: unknown;
  try {
    parsed = text.startsWith("{") ? JSON.parse(text) : parseYaml(text, { maxAliasCount: 100 });
  } catch (error) {
    const detail = error instanceof Error ? error.message.split("\n")[0] : "";
    throw new Error(`The document is not valid JSON or YAML. ${detail}`.trim());
  }
  if (!isRecord(parsed)) throw new Error("The document must be a JSON or YAML object.");
  return parsed;
}

export function specVersion(doc: OpenApiObject): string | null {
  if (typeof doc.openapi === "string") return `OpenAPI ${doc.openapi}`;
  if (typeof doc.swagger === "string") return `Swagger ${doc.swagger}`;
  return null;
}

export function documentTitle(doc: OpenApiObject, fallback: string): string {
  const info = isRecord(doc.info) ? doc.info : {};
  const title = typeof info.title === "string" ? info.title.trim() : "";
  return (title || fallback).slice(0, 120);
}

export function listOperations(doc: OpenApiObject): OperationRef[] {
  const paths = isRecord(doc.paths) ? doc.paths : {};
  const operations: OperationRef[] = [];
  for (const [path, item] of Object.entries(paths)) {
    if (!isRecord(item)) continue;
    for (const method of HTTP_METHODS) {
      const operation = item[method];
      if (!isRecord(operation)) continue;
      operations.push({
        key: operationKey(method, path),
        method,
        path,
        summary: typeof operation.summary === "string" ? operation.summary : "",
        operationId: typeof operation.operationId === "string" ? operation.operationId : null,
        tags: Array.isArray(operation.tags)
          ? operation.tags.filter((tag): tag is string => typeof tag === "string")
          : [],
      });
    }
  }
  return operations;
}

export function getOperation(
  doc: OpenApiObject,
  method: string,
  path: string,
): Record<string, unknown> | null {
  const paths = isRecord(doc.paths) ? doc.paths : {};
  const item = paths[path];
  if (!isRecord(item)) return null;
  const operation = item[method.toLowerCase()];
  return isRecord(operation) ? operation : null;
}

/** Collect Scalar's `x-pre-request` / `x-post-response` operation scripts. */
export function extractScripts(doc: OpenApiObject): Record<string, OperationScripts> {
  const scripts: Record<string, OperationScripts> = {};
  for (const ref of listOperations(doc)) {
    const operation = getOperation(doc, ref.method, ref.path);
    const preRequest =
      typeof operation?.["x-pre-request"] === "string" ? operation["x-pre-request"] : "";
    const postResponse =
      typeof operation?.["x-post-response"] === "string" ? operation["x-post-response"] : "";
    if (preRequest || postResponse) scripts[ref.key] = { preRequest, postResponse };
  }
  return scripts;
}

/** Origins of the document's absolute server URLs (OpenAPI `servers`, Swagger `host`). */
export function serverOrigins(doc: OpenApiObject): string[] {
  const urls: string[] = [];
  if (Array.isArray(doc.servers)) {
    for (const server of doc.servers) {
      if (isRecord(server) && typeof server.url === "string") urls.push(server.url);
    }
  }
  if (typeof doc.host === "string") {
    const scheme =
      Array.isArray(doc.schemes) && typeof doc.schemes[0] === "string" ? doc.schemes[0] : "https";
    urls.push(`${scheme}://${doc.host}`);
  }
  const origins = new Set<string>();
  for (const url of urls) {
    if (url.includes("{")) continue;
    try {
      const parsed = new URL(url);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") origins.add(parsed.origin);
    } catch {
      // Relative server URLs resolve against the page, which is never a useful route.
    }
  }
  return [...origins];
}

const VARIABLE_KEY = /^[A-Za-z0-9_.-]{1,128}$/;
const MAX_VARIABLES = 200;
const MAX_VALUE_CHARS = 16 * 1024;

/**
 * Apply variable changes a script made to a stored environment. Changes the server would
 * reject (bad names, oversized values, too many variables) are returned to keep in the session.
 */
export function applyScriptVariables(
  environment: Environment,
  changes: Record<string, string | null>,
): { environment: Environment; unsaved: Record<string, string | null>; changed: boolean } {
  const variables = [...environment.variables];
  const unsaved: Record<string, string | null> = {};
  let changed = false;
  for (const [key, value] of Object.entries(changes)) {
    const index = variables.findIndex((variable) => variable.key === key);
    if (value === null) {
      if (index >= 0) {
        variables.splice(index, 1);
        changed = true;
      }
      continue;
    }
    if (!VARIABLE_KEY.test(key) || value.length > MAX_VALUE_CHARS) {
      unsaved[key] = value;
      continue;
    }
    if (index >= 0) {
      const existing = variables[index];
      if (existing && existing.value !== value) {
        variables[index] = { ...existing, value };
        changed = true;
      }
    } else if (variables.length < MAX_VARIABLES) {
      variables.push({ key, value, secret: false, enabled: true });
      changed = true;
    } else {
      unsaved[key] = value;
    }
  }
  return { environment: { ...environment, variables }, unsaved, changed };
}

/** Variables Scalar substitutes for `{{name}}`, with this session's script-set values on top. */
export function resolveVariables(
  environment: Environment | null,
  overrides: Record<string, string>,
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const variable of environment?.variables ?? []) {
    if (variable.enabled) values[variable.key] = variable.value;
  }
  return { ...values, ...overrides };
}

/**
 * The document handed to Scalar: the stored source plus exactly one environment (the selected one).
 * Scalar keeps a user's environment pick across content updates, so offering a single, stable
 * choice keeps Tester's environment selector authoritative.
 */
export function scalarContent(
  doc: OpenApiObject,
  environment: Environment | null,
  overrides: Record<string, string>,
): OpenApiObject {
  const name = environment?.name.trim() || SESSION_ENVIRONMENT;
  const variables = Object.entries(resolveVariables(environment, overrides)).map(
    ([key, value]) => ({ name: key, value }),
  );
  return {
    ...doc,
    "x-scalar-environments": {
      [name]: { color: environment?.color ?? "#8a8a8a", variables },
    },
    "x-scalar-active-environment": name,
  };
}

/**
 * Save an example response into the OpenAPI document under
 * `paths[path][method].responses[statusCode].content['application/json'].examples[exampleName]`
 * Returns the modified OpenApiObject clone.
 */
export function saveExampleResponse(
  doc: OpenApiObject,
  method: string,
  path: string,
  status: number,
  exampleName: string,
  responseBody: unknown,
  contentType = "application/json",
): OpenApiObject {
  const nextDoc = JSON.parse(JSON.stringify(doc)) as OpenApiObject;
  const paths = isRecord(nextDoc.paths) ? nextDoc.paths : {};
  nextDoc.paths = paths;
  const pathItem = isRecord(paths[path]) ? (paths[path] as Record<string, unknown>) : {};
  paths[path] = pathItem;
  const m = method.toLowerCase();
  if (!isRecord(pathItem[m])) pathItem[m] = {};
  const operation = pathItem[m] as Record<string, unknown>;
  if (!isRecord(operation.responses)) operation.responses = {};
  const responses = operation.responses as Record<string, unknown>;
  const statusKey = String(status || 200);
  if (!isRecord(responses[statusKey])) {
    responses[statusKey] = {
      description: status === 200 ? "OK" : `Response ${statusKey}`,
      content: {},
    };
  }
  const responseObj = responses[statusKey] as Record<string, unknown>;
  if (!isRecord(responseObj.content)) responseObj.content = {};
  const content = responseObj.content as Record<string, unknown>;
  const ct = contentType.includes("json") ? "application/json" : contentType;
  if (!isRecord(content[ct])) {
    content[ct] = {
      schema: { type: "object" },
      examples: {},
    };
  }
  const mediaObj = content[ct] as Record<string, unknown>;
  if (!isRecord(mediaObj.examples)) mediaObj.examples = {};
  const examples = mediaObj.examples as Record<string, unknown>;
  examples[exampleName] = {
    summary: exampleName,
    value: responseBody,
  };
  return nextDoc;
}
