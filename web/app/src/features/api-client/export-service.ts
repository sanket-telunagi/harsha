import type {
  AuthConfig,
  CollectionDetail,
  FolderItem,
  HttpMethod,
  KeyValue,
  RequestDetail,
} from "./api";
import { parseFormRows } from "./model";

export type CollectionExportFormat = "tester" | "postman" | "openapi";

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

function requestBody(request: ExportRequest) {
  const { body_type, body_content } = request.data;
  if (!body_content || body_type === "none" || body_type === "binary") return undefined;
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
      .filter((row) => row.key || row.value)
      .map((row) => ({ key: row.key, value: row.value, disabled: !row.enabled })),
  };
}

function queryRows(request: ExportRequest): KeyValue[] {
  const url = request.summary.url;
  const query = url.split("#", 1)[0]?.split("?", 2)[1] ?? "";
  const fromUrl = query
    ? query
        .split("&")
        .filter(Boolean)
        .map((part) => {
          const [key, ...value] = part.split("=");
          return {
            key: key ?? "",
            value: value.join("="),
            enabled: true,
          };
        })
    : [];
  const rows = [...fromUrl];
  for (const param of request.data.params) {
    if (!rows.some((row) => row.key === param.key && row.value === param.value)) rows.push(param);
  }
  return rows;
}

function postmanRequest(request: ExportRequest, defaults: CollectionDetail["content"]["headers"]) {
  const auth = postmanAuth(request.data.auth);
  const body = requestBody(request);
  const query = queryRows(request);
  const requestHeaders = new Map(
    defaults.filter((header) => header.name).map((header) => [header.name.toLowerCase(), header]),
  );
  for (const header of request.data.headers) {
    if (header.name) requestHeaders.set(header.name.toLowerCase(), header);
  }
  return {
    name: request.summary.name,
    request: {
      method: request.summary.method,
      url: {
        raw: request.summary.url,
        query: query.map((param) => ({
          key: param.key,
          value: param.value,
          disabled: !param.enabled,
          ...(param.description ? { description: param.description } : {}),
        })),
      },
      header: [...requestHeaders.values()].map((header) => ({
        key: header.name,
        value: header.value,
        disabled: !header.enabled,
      })),
      ...(auth ? { auth } : {}),
      ...(body ? { body } : {}),
    },
    event: [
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
    ],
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

export function exportPostmanCollection(detail: CollectionDetail, requests: ExportRequest[]) {
  const collectionAuth = postmanAuth(detail.content.auth);
  return {
    info: {
      name: detail.summary.name,
      ...(detail.summary.description ? { description: detail.summary.description } : {}),
      schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
    },
    ...(collectionAuth ? { auth: collectionAuth } : {}),
    variable: detail.content.variables
      .filter((variable) => variable.key)
      .map((variable) => ({
        key: variable.key,
        value: variable.value,
        disabled: !variable.enabled,
        type: "string",
        ...(variable.description ? { description: variable.description } : {}),
      })),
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

function splitRequestUrl(url: string) {
  const match = url.match(/^(https?:\/\/[^/?#]+)([^?#]*)/i);
  return {
    server: match?.[1],
    path: (match?.[2] || (match ? "/" : url.split(/[?#]/, 1)[0] || "/")).replace(
      /:([A-Za-z_][\w]*)/g,
      "{$1}",
    ),
  };
}

function operationId(method: string, path: string) {
  return `${method}_${path}`.replace(/[{}]/g, "").replace(/[^A-Za-z0-9_]+/g, "_");
}

export function exportOpenApiCollection(detail: CollectionDetail, requests: ExportRequest[]) {
  const schemes: Record<string, unknown> = {};
  const defaultSecurity = openApiAuth(detail.content.auth, schemes);
  const paths: Record<string, Record<string, unknown>> = {};
  const servers = new Map<string, { url: string }>();
  const folderById = new Map<string, FolderItem>(
    detail.content.folders.map((folder) => [folder.id, folder]),
  );

  for (const request of requests) {
    const { server, path } = splitRequestUrl(request.summary.url);
    if (server) servers.set(server, { url: server });
    const method = request.summary.method.toLowerCase() as Lowercase<HttpMethod>;
    const auth =
      request.data.auth.type === "inherit" ? undefined : openApiAuth(request.data.auth, schemes);
    const parameters = [
      ...[...path.matchAll(/\{([^}]+)\}/g)].map(([, name]) => ({
        name,
        in: "path",
        required: true,
        schema: { type: "string" },
      })),
      ...detail.content.headers
        .filter((header) => header.enabled && header.name)
        .map((header) => ({
          name: header.name,
          in: "header",
          required: false,
          example: header.value,
          schema: { type: "string" },
        })),
      ...request.data.headers
        .filter((header) => header.enabled && header.name)
        .map((header) => ({
          name: header.name,
          in: "header",
          required: false,
          example: header.value,
          schema: { type: "string" },
        })),
      ...queryRows(request)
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
    const operation: Record<string, unknown> = {
      operationId: operationId(method, path),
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
    if (body_content && body_type !== "none" && body_type !== "binary") {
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
                      .map((row) => [row.key, { type: "string", example: row.value }]),
                  ),
                },
              },
            };
      operation.requestBody = { required: true, content };
    }
    (paths[path] ??= {})[method] = operation;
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
  };
}

function parseJsonOrText(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}
