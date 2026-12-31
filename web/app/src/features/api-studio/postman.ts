import { randomUUID } from "@/lib/utils";
import type { Environment, EnvironmentVariable, OperationScripts } from "./api";
import { isRecord, type OpenApiObject, operationKey } from "./documents";

export interface PostmanConversion {
  document: OpenApiObject;
  scripts: Record<string, OperationScripts>;
  environment: Environment | null;
  warnings: string[];
}

type Json = Record<string, unknown>;

const METHODS = new Set(["get", "put", "post", "delete", "options", "head", "patch", "trace"]);
const SECRET_NAME = /(secret|password|passwd|token|api[-_]?key|private|credential)/i;

export function isPostmanCollection(value: unknown): boolean {
  if (!isRecord(value) || !isRecord(value.info) || !Array.isArray(value.item)) return false;
  const schema = typeof value.info.schema === "string" ? value.info.schema : "";
  return schema.includes("schema.getpostman.com") || typeof value.info._postman_id === "string";
}

export function isPostmanEnvironment(value: unknown): boolean {
  return (
    isRecord(value) &&
    Array.isArray(value.values) &&
    (value._postman_variable_scope === "environment" || typeof value.name === "string")
  );
}

function text(value: unknown): string {
  if (typeof value === "string") return value;
  if (isRecord(value) && typeof value.content === "string") return value.content;
  return "";
}

function list(value: unknown): Json[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function newId(): string {
  return randomUUID().replaceAll("-", "").slice(0, 16);
}

function variables(entries: Json[]): EnvironmentVariable[] {
  const result: EnvironmentVariable[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const key = typeof entry.key === "string" ? entry.key.trim() : "";
    if (!/^[A-Za-z0-9_.-]{1,128}$/.test(key) || seen.has(key)) continue;
    seen.add(key);
    const raw = entry.value ?? entry.currentValue ?? "";
    result.push({
      key,
      value: typeof raw === "string" ? raw : JSON.stringify(raw),
      secret: entry.type === "secret" || SECRET_NAME.test(key),
      enabled: entry.enabled !== false && entry.disabled !== true,
    });
  }
  return result;
}

export function convertPostmanEnvironment(value: Json): Environment {
  return {
    id: newId(),
    name: (typeof value.name === "string" && value.name.trim()) || "Imported environment",
    color: null,
    variables: variables(list(value.values)),
  };
}

function scriptOf(events: unknown, listen: "prerequest" | "test"): string {
  return list(events)
    .filter((event) => event.listen === listen && event.disabled !== true)
    .map((event) => {
      const exec = isRecord(event.script) ? event.script.exec : undefined;
      return Array.isArray(exec)
        ? exec.filter((line) => typeof line === "string").join("\n")
        : text(exec);
    })
    .filter((code) => code.trim())
    .join("\n\n");
}

interface Scope {
  tags: string[];
  auth: Json | null;
  preRequest: string[];
  postResponse: string[];
}

interface ParsedUrl {
  server: string;
  path: string;
  pathParams: { name: string; example: string; description: string }[];
  query: { name: string; example: string; description: string }[];
}

/** Split a Postman URL into server and path, turning `:id` and `{{var}}` segments into path params. */
export function parseUrl(url: unknown): ParsedUrl {
  const record = isRecord(url) ? url : {};
  const raw = typeof url === "string" ? url : typeof record.raw === "string" ? record.raw : "";
  const withoutHash = raw.split("#")[0] ?? "";
  const [beforeQuery = "", queryString = ""] = withoutHash.split(/\?(.*)/s);

  let server = "";
  let rest = beforeQuery;
  const templated = /^(\{\{[^}]+\}\})(.*)$/.exec(beforeQuery);
  const absolute = /^([a-z][a-z0-9+.-]*:\/\/[^/]+)(.*)$/i.exec(beforeQuery);
  if (templated) {
    server = templated[1] ?? "";
    rest = templated[2] ?? "";
  } else if (absolute) {
    server = absolute[1] ?? "";
    rest = absolute[2] ?? "";
  } else if (!beforeQuery.startsWith("/")) {
    const slash = beforeQuery.indexOf("/");
    server = slash === -1 ? beforeQuery : beforeQuery.slice(0, slash);
    rest = slash === -1 ? "" : beforeQuery.slice(slash);
  }

  const declared = new Map(
    list(record.variable).map((entry) => [
      String(entry.key ?? ""),
      {
        example: typeof entry.value === "string" ? entry.value : "",
        description: text(entry.description),
      },
    ]),
  );
  const pathParams: ParsedUrl["pathParams"] = [];
  const segments = rest
    .split("/")
    .filter(Boolean)
    .map((segment) => {
      const colon = /^:([A-Za-z0-9_.-]+)$/.exec(segment);
      const variable = /^\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}$/.exec(segment);
      const name = colon?.[1] ?? variable?.[1];
      if (!name) return segment.replace(/[{}]/g, "");
      if (!pathParams.some((param) => param.name === name)) {
        const info = declared.get(name);
        pathParams.push({
          name,
          example: colon ? (info?.example ?? "") : `{{${name}}}`,
          description: info?.description ?? "",
        });
      }
      return `{${name}}`;
    });
  const path = `/${segments.join("/")}`;

  const queryEntries = Array.isArray(record.query)
    ? list(record.query)
        .filter((entry) => entry.disabled !== true && typeof entry.key === "string" && entry.key)
        .map((entry) => ({
          name: String(entry.key),
          example: typeof entry.value === "string" ? entry.value : "",
          description: text(entry.description),
        }))
    : [...new URLSearchParams(queryString)].map(([name, example]) => ({
        name,
        example,
        description: "",
      }));

  return { server: server.replace(/\/+$/, ""), path, pathParams, query: queryEntries };
}

function contentTypeFor(language: unknown, headers: Json[]): string {
  const header = headers.find((entry) => String(entry.key ?? "").toLowerCase() === "content-type");
  if (header && typeof header.value === "string" && header.value)
    return (header.value.split(";")[0] ?? "").trim();
  switch (language) {
    case "json":
      return "application/json";
    case "xml":
      return "application/xml";
    case "html":
      return "text/html";
    case "javascript":
      return "application/javascript";
    default:
      return "text/plain";
  }
}

function formSchema(entries: Json[], multipart: boolean): Json {
  const properties: Json = {};
  for (const entry of entries) {
    if (entry.disabled === true || typeof entry.key !== "string" || !entry.key) continue;
    properties[entry.key] =
      multipart && entry.type === "file"
        ? { type: "string", format: "binary" }
        : { type: "string", example: typeof entry.value === "string" ? entry.value : "" };
  }
  return { type: "object", properties };
}

function requestBody(body: unknown, headers: Json[]): Json | null {
  if (!isRecord(body) || body.disabled === true) return null;
  switch (body.mode) {
    case "raw": {
      const raw = typeof body.raw === "string" ? body.raw : "";
      if (!raw) return null;
      const options = isRecord(body.options) && isRecord(body.options.raw) ? body.options.raw : {};
      const type = contentTypeFor(options.language, headers);
      let example: unknown = raw;
      if (type.includes("json")) {
        try {
          example = JSON.parse(raw);
        } catch {
          example = raw;
        }
      }
      return { content: { [type]: { example } } };
    }
    case "urlencoded":
      return {
        content: {
          "application/x-www-form-urlencoded": { schema: formSchema(list(body.urlencoded), false) },
        },
      };
    case "formdata":
      return {
        content: { "multipart/form-data": { schema: formSchema(list(body.formdata), true) } },
      };
    case "graphql": {
      const graphql = isRecord(body.graphql) ? body.graphql : {};
      let variablesValue: unknown = {};
      try {
        variablesValue =
          typeof graphql.variables === "string" && graphql.variables
            ? JSON.parse(graphql.variables)
            : {};
      } catch {
        variablesValue = graphql.variables;
      }
      return {
        content: {
          "application/json": {
            example: { query: graphql.query ?? "", variables: variablesValue },
          },
        },
      };
    }
    case "file":
      return {
        content: { "application/octet-stream": { schema: { type: "string", format: "binary" } } },
      };
    default:
      return null;
  }
}

function authValue(auth: Json, key: string): string {
  const entries = auth[String(auth.type)];
  if (Array.isArray(entries)) {
    const match = list(entries).find((entry) => entry.key === key);
    return typeof match?.value === "string" ? match.value : "";
  }
  if (isRecord(entries) && typeof entries[key] === "string") return entries[key] as string;
  return "";
}

/** Map a Postman auth block to an OpenAPI security scheme. Returns `null` for "no auth". */
function securityScheme(auth: Json): { name: string; scheme: Json } | null {
  switch (auth.type) {
    case "bearer":
      return { name: "bearerAuth", scheme: { type: "http", scheme: "bearer" } };
    case "basic":
      return { name: "basicAuth", scheme: { type: "http", scheme: "basic" } };
    case "apikey": {
      const name = authValue(auth, "key") || "X-API-Key";
      const location = authValue(auth, "in") === "query" ? "query" : "header";
      return {
        name: `apiKey_${location}_${name}`.replace(/[^A-Za-z0-9_.-]/g, "_"),
        scheme: { type: "apiKey", name, in: location },
      };
    }
    case "oauth2": {
      const tokenUrl = authValue(auth, "accessTokenUrl");
      const authorizationUrl = authValue(auth, "authUrl");
      const scopes = Object.fromEntries(
        authValue(auth, "scope")
          .split(/\s+/)
          .filter(Boolean)
          .map((scope) => [scope, ""]),
      );
      const grant = authValue(auth, "grant_type");
      const flows: Json =
        grant === "client_credentials" && tokenUrl
          ? { clientCredentials: { tokenUrl, scopes } }
          : grant === "password_credentials" && tokenUrl
            ? { password: { tokenUrl, scopes } }
            : authorizationUrl && tokenUrl
              ? { authorizationCode: { authorizationUrl, tokenUrl, scopes } }
              : {};
      if (Object.keys(flows).length === 0) {
        return { name: "bearerAuth", scheme: { type: "http", scheme: "bearer" } };
      }
      return { name: "oauth2", scheme: { type: "oauth2", flows } };
    }
    default:
      return null;
  }
}

export function convertPostmanCollection(collection: Json): PostmanConversion {
  const info = isRecord(collection.info) ? collection.info : {};
  const warnings: string[] = [];
  const paths: Json = {};
  const servers: string[] = [];
  const schemes: Json = {};
  const tags: { name: string; description?: string }[] = [];
  const scripts: Record<string, OperationScripts> = {};
  let skipped = 0;

  const addRequest = (item: Json, scope: Scope) => {
    const request: Json =
      typeof item.request === "string"
        ? { url: item.request, method: "GET" }
        : isRecord(item.request)
          ? item.request
          : {};
    const method = String(request.method ?? "GET").toLowerCase();
    const name = typeof item.name === "string" ? item.name : "";
    if (!METHODS.has(method)) {
      warnings.push(
        `Skipped "${name}": HTTP method ${method.toUpperCase()} isn't supported by OpenAPI.`,
      );
      return;
    }
    const url = parseUrl(request.url);
    if (url.server && !servers.includes(url.server)) servers.push(url.server);

    const pathItem = (isRecord(paths[url.path]) ? paths[url.path] : {}) as Json;
    if (pathItem[method]) {
      skipped += 1;
      warnings.push(
        `Skipped "${name}": ${method.toUpperCase()} ${url.path} already exists in the collection.`,
      );
      return;
    }

    const headers = list(request.header).filter((header) => header.disabled !== true);
    const parameters: Json[] = [
      ...url.pathParams.map((param) => ({
        name: param.name,
        in: "path",
        required: true,
        ...(param.description ? { description: param.description } : {}),
        schema: { type: "string" },
        ...(param.example ? { example: param.example } : {}),
      })),
      ...url.query.map((param) => ({
        name: param.name,
        in: "query",
        ...(param.description ? { description: param.description } : {}),
        schema: { type: "string" },
        example: param.example,
      })),
      ...headers
        .filter(
          (header) =>
            typeof header.key === "string" &&
            header.key &&
            !/^(content-type|authorization)$/i.test(header.key),
        )
        .map((header) => ({
          name: String(header.key),
          in: "header",
          ...(text(header.description) ? { description: text(header.description) } : {}),
          schema: { type: "string" },
          example: typeof header.value === "string" ? header.value : "",
        })),
    ];

    const operation: Json = {
      summary: name || `${method.toUpperCase()} ${url.path}`,
      ...(text(request.description) ? { description: text(request.description) } : {}),
      ...(scope.tags.length ? { tags: [scope.tags.join(" / ")] } : {}),
      ...(parameters.length ? { parameters } : {}),
    };
    const body = requestBody(request.body, list(request.header));
    if (body) operation.requestBody = body;
    if (url.server && servers.length > 0 && url.server !== servers[0]) {
      operation.servers = [{ url: url.server }];
    }

    const auth = isRecord(request.auth) ? request.auth : scope.auth;
    if (auth) {
      const mapped = securityScheme(auth);
      if (mapped) {
        schemes[mapped.name] = mapped.scheme;
        operation.security = [{ [mapped.name]: [] }];
      } else if (auth.type === "noauth") {
        operation.security = [];
      }
    }

    const responses: Json = {};
    for (const example of list(item.response)) {
      const code = typeof example.code === "number" ? String(example.code) : "200";
      if (responses[code]) continue;
      const exampleHeaders = list(example.header);
      const type = contentTypeFor(undefined, exampleHeaders);
      const raw = typeof example.body === "string" ? example.body : "";
      let parsed: unknown = raw;
      if (type.includes("json")) {
        try {
          parsed = JSON.parse(raw);
        } catch {
          parsed = raw;
        }
      }
      responses[code] = {
        description: (typeof example.name === "string" && example.name) || "Example response",
        ...(raw ? { content: { [type]: { example: parsed } } } : {}),
      };
    }
    operation.responses = Object.keys(responses).length
      ? responses
      : { default: { description: "Response" } };

    pathItem[method] = operation;
    paths[url.path] = pathItem;

    const preRequest = [...scope.preRequest, scriptOf(item.event, "prerequest")]
      .filter(Boolean)
      .join("\n\n");
    const postResponse = [...scope.postResponse, scriptOf(item.event, "test")]
      .filter(Boolean)
      .join("\n\n");
    if (preRequest || postResponse)
      scripts[operationKey(method, url.path)] = { preRequest, postResponse };
  };

  const walk = (items: unknown, scope: Scope) => {
    for (const item of list(items)) {
      if (Array.isArray(item.item)) {
        const folder = typeof item.name === "string" && item.name ? item.name : "Folder";
        const tagName = [...scope.tags, folder].join(" / ");
        if (!tags.some((tag) => tag.name === tagName)) {
          tags.push({
            name: tagName,
            ...(text(item.description) ? { description: text(item.description) } : {}),
          });
        }
        walk(item.item, {
          tags: [...scope.tags, folder],
          auth: isRecord(item.auth) ? item.auth : scope.auth,
          preRequest: [...scope.preRequest, scriptOf(item.event, "prerequest")].filter(Boolean),
          postResponse: [...scope.postResponse, scriptOf(item.event, "test")].filter(Boolean),
        });
      } else {
        addRequest(item, scope);
      }
    }
  };

  walk(collection.item, {
    tags: [],
    auth: isRecord(collection.auth) ? collection.auth : null,
    preRequest: [scriptOf(collection.event, "prerequest")].filter(Boolean),
    postResponse: [scriptOf(collection.event, "test")].filter(Boolean),
  });

  if (skipped > 0) {
    warnings.push(
      "OpenAPI allows one operation per method and path, so duplicate requests were dropped.",
    );
  }

  const collectionVariables = variables(list(collection.variable));
  const title = (typeof info.name === "string" && info.name.trim()) || "Postman collection";
  const document: OpenApiObject = {
    openapi: "3.1.0",
    info: {
      title,
      version: typeof info.version === "string" ? info.version : "1.0.0",
      ...(text(info.description) ? { description: text(info.description) } : {}),
    },
    ...(servers.length ? { servers: servers.map((url) => ({ url })) } : {}),
    ...(tags.length ? { tags } : {}),
    paths,
    ...(Object.keys(schemes).length ? { components: { securitySchemes: schemes } } : {}),
  };

  return {
    document,
    scripts,
    environment: collectionVariables.length
      ? {
          id: newId(),
          name: `${title} variables`.slice(0, 80),
          color: null,
          variables: collectionVariables,
        }
      : null,
    warnings,
  };
}
