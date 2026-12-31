import { randomUUID } from "@/lib/utils";
import YAML from "yaml";
import type {
  AuthConfig,
  CollectionDetail,
  EnvironmentVariable,
  FolderItem,
  HttpMethod,
  KeyValue,
  RequestDetail,
} from "./api";
import { parseBinaryMeta, parseFormRows } from "./model";

export type CollectionExportFormat = "tester" | "postman" | "openapi" | "openapi-yaml";
export type EnvironmentExportFormat = "postman" | "tester" | "dotenv";

export interface CollectionExportOptions {
  /** Include `{{variable}}` names referenced in requests even when not declared in collection variables. */
  includeReferencedVariables?: boolean;
}

export interface ExportableEnvironment {
  id?: string;
  name: string;
  variables: EnvironmentVariable[];
}

export interface EnvironmentExportOptions {
  includeSecrets?: boolean;
}

const TEMPLATE_VAR_RE = /\{\{\s*([^{}\s$][^{}]*?)\s*\}\}/g;
const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

type ExportRequest = RequestDetail;

function postmanAuth(auth: AuthConfig) {
  switch (auth.type) {
    case "bearer":
      return {
        type: "bearer",
        bearer: [{ key: "token", value: auth.token ?? "", type: "string" }],
      };
    case "basic":
      return {
        type: "basic",
        basic: [
          { key: "username", value: auth.username ?? "", type: "string" },
          { key: "password", value: auth.password ?? "", type: "string" },
        ],
      };
    case "api_key":
      return {
        type: "apikey",
        apikey: [
          { key: "key", value: auth.key ?? "", type: "string" },
          { key: "value", value: auth.value ?? "", type: "string" },
          { key: "where", value: auth.add_to ?? "header", type: "string" },
        ],
      };
    case "none":
      return { type: "noauth" };
    default:
      return undefined;
  }
}

function splitUrlParts(rawUrl: string): { base: string; query: string; hash: string } {
  const hashAt = rawUrl.indexOf("#");
  const hash = hashAt >= 0 ? rawUrl.slice(hashAt) : "";
  const rest = hashAt >= 0 ? rawUrl.slice(0, hashAt) : rawUrl;
  const qAt = rest.indexOf("?");
  return qAt >= 0
    ? { base: rest.slice(0, qAt), query: rest.slice(qAt + 1), hash }
    : { base: rest, query: "", hash };
}

/** Splits dotted host strings without splitting dots inside `{{variable.name}}`. */
function splitHostSegments(hostStr: string): string[] {
  if (!hostStr) return [];
  const parts: string[] = [];
  let current = "";
  let depth = 0;
  for (let i = 0; i < hostStr.length; i++) {
    const ch = hostStr[i]!;
    if (ch === "{" && hostStr[i + 1] === "{") {
      depth += 1;
      current += "{{";
      i += 1;
      continue;
    }
    if (ch === "}" && hostStr[i + 1] === "}" && depth > 0) {
      depth -= 1;
      current += "}}";
      i += 1;
      continue;
    }
    if (ch === "." && depth === 0) {
      if (current) parts.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  if (current) parts.push(current);
  return parts;
}

function parseAuthorityAndPort(authority: string): { host: string[]; port?: string } {
  if (!authority) return { host: [] };
  if (/^\{\{[^}]+\}\}$/.test(authority.trim())) {
    return { host: [authority.trim()] };
  }
  const portMatch = /^(.*):(\d+|\{\{[^}]+\}\})$/.exec(authority);
  if (portMatch && !portMatch[1]!.includes("]") && !portMatch[1]!.endsWith(":")) {
    const host = splitHostSegments(portMatch[1]!);
    return { host, port: portMatch[2] };
  }
  return { host: splitHostSegments(authority) };
}

function buildPostmanUrlObject(rawUrl: string, params: KeyValue[]) {
  const merged = queryRowsFromUrlAndParams(rawUrl, params);
  const { base, hash } = splitUrlParts(rawUrl.trim());
  const enabledQuery = merged
    .filter((p) => p.enabled && p.key)
    .map((p) => (p.value !== "" ? `${p.key}=${p.value}` : p.key))
    .join("&");
  const syncedRaw = `${base}${enabledQuery ? `?${enabledQuery}` : ""}${hash}`;

  let protocol: string | undefined;
  let host: string[] = [];
  let port: string | undefined;
  let pathPart = "";

  const schemeMatch = /^([a-z][a-z0-9+.-]*|\{\{[^}]+\}\}):\/\/(.*)$/i.exec(base);
  const templatedHostMatch = /^(\{\{[^}]+\}\})(\/.*)?$/.exec(base);
  if (schemeMatch) {
    protocol = schemeMatch[1]!;
    const remainder = schemeMatch[2] ?? "";
    const slashAt = remainder.indexOf("/");
    const authority = slashAt >= 0 ? remainder.slice(0, slashAt) : remainder;
    pathPart = slashAt >= 0 ? remainder.slice(slashAt + 1) : "";
    ({ host, port } = parseAuthorityAndPort(authority));
  } else if (templatedHostMatch) {
    host = [templatedHostMatch[1]!];
    pathPart = (templatedHostMatch[2] ?? "").replace(/^\/+/, "");
  } else if (base.startsWith("/")) {
    pathPart = base.replace(/^\/+/, "");
  } else if (base) {
    const slashAt = base.indexOf("/");
    const authority = slashAt >= 0 ? base.slice(0, slashAt) : base;
    pathPart = slashAt >= 0 ? base.slice(slashAt + 1) : "";
    ({ host, port } = parseAuthorityAndPort(authority));
  }

  const path = pathPart ? pathPart.split("/").filter(Boolean) : [];
  const pathVars: { key: string; value: string }[] = [];
  const seenPathVars = new Set<string>();
  for (const seg of path) {
    const m = /^:([A-Za-z0-9_.-]+)$/.exec(seg);
    if (m && !seenPathVars.has(m[1]!)) {
      seenPathVars.add(m[1]!);
      pathVars.push({ key: m[1]!, value: "" });
    }
  }

  return {
    raw: syncedRaw,
    ...(protocol ? { protocol } : {}),
    ...(host.length ? { host } : {}),
    ...(port ? { port } : {}),
    ...(path.length ? { path } : {}),
    ...(merged.length
      ? {
          query: merged.map((param) => ({
            key: param.key,
            value: param.value,
            disabled: !param.enabled,
            ...(param.description ? { description: param.description } : {}),
          })),
        }
      : {}),
    ...(pathVars.length ? { variable: pathVars } : {}),
  };
}

function collectReferencedVarNames(
  detail: CollectionDetail,
  requests: ExportRequest[],
): KeyValue[] {
  const existing = new Map<string, KeyValue>();
  for (const v of detail.content.variables) {
    const key = v.key.trim();
    if (!key || DANGEROUS_KEYS.has(key)) continue;
    existing.set(key, { ...v, key });
  }

  const scan = (text: string | null | undefined) => {
    if (!text || !text.includes("{{")) return;
    for (const m of text.matchAll(TEMPLATE_VAR_RE)) {
      const name = m[1]?.trim() ?? "";
      if (!name || name.startsWith("$") || DANGEROUS_KEYS.has(name) || existing.has(name)) continue;
      existing.set(name, { key: name, value: "", enabled: true, description: null });
    }
  };

  for (const h of detail.content.headers) {
    scan(h.name);
    scan(h.value);
  }
  scan(detail.content.auth.token);
  scan(detail.content.auth.username);
  scan(detail.content.auth.password);
  scan(detail.content.auth.key);
  scan(detail.content.auth.value);

  for (const req of requests) {
    scan(req.summary.url);
    for (const h of req.data.headers) {
      scan(h.name);
      scan(h.value);
    }
    for (const p of req.data.params) {
      scan(p.key);
      scan(p.value);
    }
    scan(req.data.auth.token);
    scan(req.data.auth.username);
    scan(req.data.auth.password);
    scan(req.data.auth.key);
    scan(req.data.auth.value);
    if (req.data.body_type !== "binary") {
      scan(req.data.body_content);
    }
  }

  return [...existing.values()];
}

function requestBody(request: ExportRequest) {
  const { body_type, body_content } = request.data;
  if (!body_content || body_type === "none") return undefined;
  if (body_type === "binary") {
    const meta = parseBinaryMeta(body_content);
    return {
      mode: "file",
      file: {
        src: meta?.src || meta?.filename || "",
      },
    };
  }
  if (body_type === "json" || body_type === "raw") {
    return {
      mode: "raw",
      raw: body_content,
      options: { raw: { language: body_type === "json" ? "json" : "text" } },
    };
  }
  const mode = body_type === "form-data" ? "formdata" : "urlencoded";
  const property = body_type === "form-data" ? "formdata" : "urlencoded";
  return {
    mode,
    [property]: parseFormRows(body_content)
      .filter((row) => row.key || row.value || row.src)
      .map((row) =>
        row.type === "file"
          ? {
              key: row.key,
              type: "file",
              src: row.src || row.value || "",
              ...(row.content_type ? { contentType: row.content_type } : {}),
              disabled: !row.enabled,
              ...(row.description ? { description: row.description } : {}),
            }
          : {
              key: row.key,
              value: row.value,
              ...(body_type === "form-data" ? { type: "text" } : {}),
              disabled: !row.enabled,
              ...(row.description ? { description: row.description } : {}),
            },
      ),
  };
}

function queryRowsFromUrlAndParams(url: string, params: KeyValue[]): KeyValue[] {
  const { query } = splitUrlParts(url);
  const fromUrl = query
    ? query
        .split("&")
        .filter(Boolean)
        .map((part) => {
          const eq = part.indexOf("=");
          return {
            key: eq >= 0 ? part.slice(0, eq) : part,
            value: eq >= 0 ? part.slice(eq + 1) : "",
            enabled: true,
          };
        })
    : [];
  const rows: KeyValue[] = [...fromUrl];
  for (const param of params) {
    if (!param.key && !param.value) continue;
    const match = rows.find((row) => row.key === param.key && row.value === param.value);
    if (match) {
      if (!param.enabled) match.enabled = false;
      if (param.description && !match.description) match.description = param.description;
    } else {
      rows.push({ ...param });
    }
  }
  return rows;
}

function postmanRequest(request: ExportRequest, defaults: CollectionDetail["content"]["headers"]) {
  const auth = postmanAuth(request.data.auth);
  const body = requestBody(request);
  const urlObj = buildPostmanUrlObject(request.summary.url, request.data.params);
  const requestHeaders = new Map(
    defaults.filter((header) => header.name).map((header) => [header.name.toLowerCase(), header]),
  );
  for (const header of request.data.headers) {
    if (header.name) requestHeaders.set(header.name.toLowerCase(), header);
  }
  const events = [
    ...(request.data.pre_request_script
      ? [
          {
            listen: "prerequest",
            script: {
              type: "text/javascript",
              exec: request.data.pre_request_script.split("\n"),
            },
          },
        ]
      : []),
    ...(request.data.post_request_script
      ? [
          {
            listen: "test",
            script: {
              type: "text/javascript",
              exec: request.data.post_request_script.split("\n"),
            },
          },
        ]
      : []),
  ];
  const protocolBehavior: Record<string, boolean> = {};
  if (request.data.follow_redirects === false) protocolBehavior.followRedirects = false;
  if (request.data.tls_verify === false) protocolBehavior.strictSSL = false;

  return {
    name: request.summary.name,
    ...(events.length ? { event: events } : {}),
    ...(Object.keys(protocolBehavior).length ? { protocolProfileBehavior: protocolBehavior } : {}),
    request: {
      method: request.summary.method,
      header: [...requestHeaders.values()].map((header) => ({
        key: header.name,
        value: header.value,
        disabled: !header.enabled,
      })),
      ...(auth ? { auth } : {}),
      ...(body ? { body } : {}),
      url: urlObj,
    },
  };
}

function postmanItems(
  detail: CollectionDetail,
  requests: ExportRequest[],
  parentId: string | null,
): unknown[] {
  const folders = detail.content.folders.filter(
    (folder) => (folder.parent_id ?? null) === parentId,
  );
  const items: { order: number; item: unknown }[] = [];
  for (const folder of folders) {
    items.push({
      order: detail.content.folders.indexOf(folder),
      item: { name: folder.name, item: postmanItems(detail, requests, folder.id) },
    });
  }
  for (const request of requests) {
    if ((request.summary.folder ?? null) !== parentId) continue;
    items.push({
      order: request.summary.sort_order,
      item: postmanRequest(request, detail.content.headers),
    });
  }
  return items.sort((a, b) => a.order - b.order).map(({ item }) => item);
}

export function exportPostmanCollection(
  detail: CollectionDetail,
  requests: ExportRequest[],
  options: CollectionExportOptions = {},
) {
  const collectionAuth = postmanAuth(detail.content.auth);
  const variables =
    options.includeReferencedVariables !== false
      ? collectReferencedVarNames(detail, requests)
      : detail.content.variables.filter((v) => v.key);

  return {
    info: {
      _postman_id: detail.summary.id,
      name: detail.summary.name,
      ...(detail.summary.description ? { description: detail.summary.description } : {}),
      schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
    },
    ...(collectionAuth ? { auth: collectionAuth } : {}),
    ...(variables.length
      ? {
          variable: variables.map((variable) => ({
            key: variable.key,
            value: variable.value,
            disabled: !variable.enabled,
            type: "string",
            ...(variable.description ? { description: variable.description } : {}),
          })),
        }
      : {}),
    item: postmanItems(detail, requests, null),
  };
}

function openApiAuth(auth: AuthConfig, schemes: Record<string, unknown>) {
  if (auth.type === "bearer") {
    schemes.bearerAuth = { type: "http", scheme: "bearer" };
    return { bearerAuth: [] };
  }
  if (auth.type === "basic") {
    schemes.basicAuth = { type: "http", scheme: "basic" };
    return { basicAuth: [] };
  }
  if (auth.type === "api_key" && auth.key) {
    const name = auth.add_to === "query" ? "apiKeyQuery" : "apiKeyHeader";
    schemes[name] = {
      type: "apiKey",
      in: auth.add_to === "query" ? "query" : "header",
      name: auth.key,
    };
    return { [name]: [] };
  }
  return undefined;
}

function buildOpenApiServer(
  origin: string,
  varDefaults: Map<string, KeyValue>,
): { url: string; variables?: Record<string, { default: string; description?: string }> } {
  const variables: Record<string, { default: string; description?: string }> = {};
  const openApiUrl = origin.replace(TEMPLATE_VAR_RE, (_, rawName: string) => {
    const name = rawName.trim();
    const known = varDefaults.get(name);
    const defVal =
      known?.value?.trim() || (origin.startsWith("{{") ? "https://api.example.com" : "example");
    variables[name] = {
      default: defVal,
      ...(known?.description ? { description: known.description } : {}),
    };
    return `{${name}}`;
  });
  return {
    url: openApiUrl.replace(/\/+$/, "") || openApiUrl,
    ...(Object.keys(variables).length ? { variables } : {}),
  };
}

function splitOpenApiUrl(rawUrl: string): { server?: string; path: string } {
  const { base } = splitUrlParts(rawUrl.trim());
  let server: string | undefined;
  let pathRaw = "/";

  const httpOrTemplatedOrigin = /^((?:https?|ws|wss):\/\/[^/?#]+|(?:\{\{[^}]+\}\}:\/\/[^/?#]+))(.*)$/i.exec(
    base,
  );
  const leadingVarOrigin = /^(\{\{[^}]+\}\})(\/.*)?$/.exec(base);

  if (httpOrTemplatedOrigin) {
    server = httpOrTemplatedOrigin[1]!;
    pathRaw = httpOrTemplatedOrigin[2] || "/";
  } else if (leadingVarOrigin) {
    server = leadingVarOrigin[1]!;
    pathRaw = leadingVarOrigin[2] || "/";
  } else if (base.startsWith("/")) {
    pathRaw = base;
  } else if (base) {
    const slashAt = base.indexOf("/");
    if (slashAt >= 0) {
      server = `https://${base.slice(0, slashAt)}`;
      pathRaw = base.slice(slashAt);
    } else {
      server = `https://${base}`;
      pathRaw = "/";
    }
  }

  const normalizedPath = (pathRaw.startsWith("/") ? pathRaw : `/${pathRaw}`)
    .replace(/:([A-Za-z_][\w.-]*)/g, "{$1}")
    .replace(/\{\{\s*([^{}\s$][^{}]*?)\s*\}\}/g, "{$1}");

  return { server, path: normalizedPath || "/" };
}

function operationId(method: string, path: string) {
  return `${method}_${path}`.replace(/[{}]/g, "").replace(/[^A-Za-z0-9_]+/g, "_");
}

export function exportOpenApiCollection(
  detail: CollectionDetail,
  requests: ExportRequest[],
  options: CollectionExportOptions = {},
) {
  const schemes: Record<string, unknown> = {};
  const defaultSecurity = openApiAuth(detail.content.auth, schemes);
  const paths: Record<string, Record<string, unknown>> = {};
  const exportedVariables =
    options.includeReferencedVariables !== false
      ? collectReferencedVarNames(detail, requests)
      : detail.content.variables.filter((v) => v.key);
  const varMap = new Map(exportedVariables.map((v) => [v.key, v]));
  const servers = new Map<
    string,
    { url: string; variables?: Record<string, { default: string; description?: string }> }
  >();
  const folderById = new Map<string, FolderItem>(
    detail.content.folders.map((folder) => [folder.id, folder]),
  );

  for (const request of requests) {
    const { server, path } = splitOpenApiUrl(request.summary.url);
    if (server) {
      const builtServer = buildOpenApiServer(server, varMap);
      servers.set(builtServer.url, builtServer);
    }
    const method = request.summary.method.toLowerCase() as Lowercase<HttpMethod>;
    const auth =
      request.data.auth.type === "inherit" ? undefined : openApiAuth(request.data.auth, schemes);

    // Deduplicate headers by lowercase name (request overrides collection defaults)
    const headerMap = new Map<string, { name: string; value: string; enabled: boolean }>();
    for (const h of detail.content.headers) {
      if (h.enabled && h.name) headerMap.set(h.name.toLowerCase(), h);
    }
    for (const h of request.data.headers) {
      if (!h.name) continue;
      if (h.enabled) headerMap.set(h.name.toLowerCase(), h);
      else headerMap.delete(h.name.toLowerCase());
    }

    const parameters = [
      ...[...path.matchAll(/\{([^}]+)\}/g)].map(([, name]) => ({
        name,
        in: "path",
        required: true,
        schema: { type: "string" },
      })),
      ...[...headerMap.values()].map((header) => ({
        name: header.name,
        in: "header",
        required: false,
        example: header.value,
        schema: { type: "string" },
      })),
      ...queryRowsFromUrlAndParams(request.summary.url, request.data.params)
        .filter((param) => param.enabled && param.key)
        .map((param) => ({
          name: param.key,
          in: "query",
          required: false,
          ...(param.description ? { description: param.description } : {}),
          example: param.value,
          schema: { type: "string" },
        })),
    ];

    const opIdBase = operationId(method, path);
    const existingPathItem = (paths[path] ??= {});
    const isDuplicateMethod = method in existingPathItem;

    const operation: Record<string, unknown> = {
      operationId: isDuplicateMethod
        ? `${opIdBase}_${safeExportFilename(request.summary.name)}`
        : opIdBase,
      summary: request.summary.name,
      tags:
        request.summary.folder && folderById.has(request.summary.folder)
          ? [folderById.get(request.summary.folder)!.name]
          : undefined,
      ...(parameters.length ? { parameters } : {}),
      ...(auth ? { security: [auth] } : request.data.auth.type === "none" ? { security: [] } : {}),
      ...(request.data.pre_request_script || request.data.post_request_script
        ? {
            description: [
              request.data.pre_request_script &&
                `Pre-request script:\n${request.data.pre_request_script}`,
              request.data.post_request_script &&
                `Post-response script:\n${request.data.post_request_script}`,
            ]
              .filter(Boolean)
              .join("\n\n"),
          }
        : {}),
    };
    const { body_type, body_content } = request.data;
    if (body_content && body_type !== "none") {
      if (body_type === "binary") {
        const meta = parseBinaryMeta(body_content);
        operation.requestBody = {
          required: true,
          content: {
            [meta?.mime_type || "application/octet-stream"]: {
              schema: { type: "string", format: "binary" },
            },
          },
        };
      } else {
        const contentType =
          body_type === "json"
            ? "application/json"
            : body_type === "x-www-form-urlencoded"
              ? "application/x-www-form-urlencoded"
              : body_type === "form-data"
                ? "multipart/form-data"
                : "text/plain";
        const content =
          body_type === "json" || body_type === "raw"
            ? {
                [contentType]: {
                  example: body_type === "json" ? parseJsonOrText(body_content) : body_content,
                },
              }
            : {
                [contentType]: {
                  schema: {
                    type: "object",
                    properties: Object.fromEntries(
                      parseFormRows(body_content)
                        .filter((row) => row.enabled && row.key)
                        .map((row) => [
                          row.key,
                          row.type === "file"
                            ? { type: "string", format: "binary" }
                            : { type: "string", example: row.value },
                        ]),
                    ),
                  },
                },
              };
        operation.requestBody = { required: true, content };
      }
    }

    if (!isDuplicateMethod) {
      existingPathItem[method] = operation;
    } else {
      const existingOp = existingPathItem[method] as Record<string, unknown>;
      const existingExtra = Array.isArray(existingOp["x-additional-requests"])
        ? (existingOp["x-additional-requests"] as unknown[])
        : [];
      existingOp["x-additional-requests"] = [...existingExtra, operation];
    }
  }

  return {
    openapi: "3.0.3",
    info: {
      title: detail.summary.name,
      ...(detail.summary.description ? { description: detail.summary.description } : {}),
      version: "1.0.0",
    },
    ...(servers.size ? { servers: [...servers.values()] } : {}),
    ...(defaultSecurity ? { security: [defaultSecurity] } : {}),
    paths,
    components: { ...(Object.keys(schemes).length ? { securitySchemes: schemes } : {}) },
    ...(exportedVariables.length
      ? {
          "x-variables": exportedVariables.map((v) => ({
            key: v.key,
            value: v.value,
            enabled: v.enabled,
            ...(v.description ? { description: v.description } : {}),
          })),
        }
      : {}),
  };
}

export function exportOpenApiYaml(
  detail: CollectionDetail,
  requests: ExportRequest[],
  options: CollectionExportOptions = {},
): string {
  return YAML.stringify(exportOpenApiCollection(detail, requests, options));
}

export function exportTesterCollection(
  detail: CollectionDetail,
  requests: ExportRequest[],
  options: CollectionExportOptions = {},
) {
  const variables =
    options.includeReferencedVariables !== false
      ? collectReferencedVarNames(detail, requests)
      : detail.content.variables;
  return {
    schema: "tester_rs/collection/v1",
    exported_at: new Date().toISOString(),
    collection: detail.summary,
    content: {
      ...detail.content,
      variables,
    },
    folders: detail.content.folders,
    requests,
  };
}

function parseJsonOrText(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

export function safeExportFilename(name: string): string {
  return (name.trim() || "export").replace(/[^a-z0-9-_]+/gi, "_");
}

/** Triggers a browser file download for generated text/JSON exports. */
export function downloadTextFile(
  filename: string,
  content: string,
  mimeType = "application/json",
): void {
  const blob = new Blob([content], { type: mimeType });
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(href), 1000);
}

function resolveExportValue(variable: EnvironmentVariable, includeSecrets: boolean): string {
  if (!includeSecrets && variable.secret) return "";
  return variable.value;
}

/** Exports one environment in Postman v2.1 `.postman_environment.json` format. */
export function exportPostmanEnvironment(
  env: ExportableEnvironment,
  options: EnvironmentExportOptions = {},
) {
  const includeSecrets = options.includeSecrets !== false;
  return {
    id: env.id || randomUUID(),
    name: env.name,
    values: env.variables
      .filter((v) => v.key)
      .map((v) => ({
        key: v.key,
        value: resolveExportValue(v, includeSecrets),
        type: v.secret ? "secret" : "default",
        enabled: v.enabled,
      })),
    _postman_variable_scope: "environment",
    _postman_exported_at: new Date().toISOString(),
    _postman_exported_using: "Tester/1.0",
  };
}

/** Exports one environment in native Tester JSON format (round-trips through import). */
export function exportTesterEnvironment(
  env: ExportableEnvironment,
  options: EnvironmentExportOptions = {},
) {
  const includeSecrets = options.includeSecrets !== false;
  return {
    schema: "tester_rs/environment/v1",
    exported_at: new Date().toISOString(),
    ...(env.id ? { id: env.id } : {}),
    name: env.name,
    variables: env.variables
      .filter((v) => v.key)
      .map((v) => ({
        key: v.key,
        value: resolveExportValue(v, includeSecrets),
        enabled: v.enabled,
        secret: v.secret,
      })),
  };
}

function formatDotEnvValue(raw: string): string {
  if (raw === "") return "";
  if (/[\s#"'\r\n\\`]|^\s|\s$/.test(raw)) {
    const escaped = raw
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"')
      .replace(/\r/g, "\\r")
      .replace(/\n/g, "\\n");
    return `"${escaped}"`;
  }
  return raw;
}

/** Exports one environment in `.env` format (disabled variables preserved as comments). */
export function exportDotEnvEnvironment(
  env: ExportableEnvironment,
  options: EnvironmentExportOptions = {},
): string {
  const includeSecrets = options.includeSecrets !== false;
  const header = `# Environment: ${env.name}`;
  const lines = env.variables
    .filter((v) => v.key)
    .map((v) => {
      const pair = `${v.key}=${formatDotEnvValue(resolveExportValue(v, includeSecrets))}`;
      return v.enabled ? pair : `# ${pair}`;
    });
  return [header, ...lines].join("\n") + "\n";
}

export function serializeEnvironmentExport(
  env: ExportableEnvironment,
  format: EnvironmentExportFormat,
  options: EnvironmentExportOptions = {},
): { filename: string; content: string; mimeType: string; label: string } {
  const base = safeExportFilename(env.name);
  if (format === "dotenv") {
    return {
      filename: `${base}.env`,
      content: exportDotEnvEnvironment(env, options),
      mimeType: "text/plain;charset=utf-8",
      label: ".env",
    };
  }
  if (format === "postman") {
    return {
      filename: `${base}.postman_environment.json`,
      content: JSON.stringify(exportPostmanEnvironment(env, options), null, 2),
      mimeType: "application/json",
      label: "Postman",
    };
  }
  return {
    filename: `${base}.environment.json`,
    content: JSON.stringify(exportTesterEnvironment(env, options), null, 2),
    mimeType: "application/json",
    label: "Tester JSON",
  };
}

export function serializeAllEnvironmentsExport(
  envs: ExportableEnvironment[],
  format: "postman" | "tester",
  options: EnvironmentExportOptions = {},
): { filename: string; content: string; mimeType: string; label: string } {
  const payload =
    format === "postman"
      ? envs.map((env) => exportPostmanEnvironment(env, options))
      : envs.map((env) => exportTesterEnvironment(env, options));
  return {
    filename:
      format === "postman" ? "environments.postman_environment.json" : "environments.json",
    content: JSON.stringify(payload, null, 2),
    mimeType: "application/json",
    label: format === "postman" ? "Postman" : "Tester JSON",
  };
}
