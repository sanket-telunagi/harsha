import { randomUUID } from "@/lib/utils";
import YAML from "yaml";
import type {
  AuthConfig,
  AuthType,
  BodyType,
  CollectionContent,
  FolderItem,
  HeaderItem,
  HttpMethod,
  KeyValue,
  RequestData,
} from "./api";
import { HTTP_METHODS } from "./api";
import { normalizeVariables, parseEnvironmentFile } from "./environment-import";
import { emptyData, parseCurl, serializeBinaryMeta, serializeFormRows } from "./model";

/** Scripts larger than this are dropped rather than stored; the sandbox would refuse them anyway. */
const SCRIPT_CHARS = 256 * 1024;

function scriptText(value: unknown): string {
  if (Array.isArray(value)) return value.filter((line) => typeof line === "string").join("\n");
  return typeof value === "string" ? value : "";
}

function joinScripts(...parts: string[]): string | null {
  const joined = parts.filter((part) => part.trim()).join("\n\n");
  return joined && joined.length <= SCRIPT_CHARS ? joined : null;
}

/** Postman stores scripts as `event: [{ listen: "prerequest" | "test", script: { exec } }]`. */
function postmanScript(events: unknown, listen: "prerequest" | "test"): string {
  if (!Array.isArray(events)) return "";
  return events
    .filter((e) => e && e.listen === listen && e.disabled !== true)
    .map((e) => scriptText(e.script?.exec))
    .filter((code) => code.trim())
    .join("\n\n");
}

export interface ParsedImportRequest {
  name: string;
  method: HttpMethod;
  url: string;
  folder: string | null;
  data: RequestData;
}

export interface ParsedImportCollection {
  name: string;
  description: string | null;
  content: CollectionContent;
  requests: ParsedImportRequest[];
}

export interface ParsedImportEnvironment {
  name: string;
  variables: { key: string; value: string; enabled: boolean; secret?: boolean }[];
}

export interface ImportResult {
  collections: ParsedImportCollection[];
  environments?: ParsedImportEnvironment[];
}

function normalizeMethod(method: unknown): HttpMethod {
  const m = String(method || "GET").toUpperCase();
  return (HTTP_METHODS as readonly string[]).includes(m) ? (m as HttpMethod) : "GET";
}

/**
 * 1. Hoppscotch Collection JSON (v1 / v2)
 */
export function parseHoppscotch(raw: string): ImportResult {
  const data = JSON.parse(raw);
  const items = Array.isArray(data) ? data : [data];
  const collections: ParsedImportCollection[] = [];

  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const colName = item.name || "Imported Hoppscotch Collection";
    const folders: FolderItem[] = [];
    const requests: ParsedImportRequest[] = [];

    function processFolder(f: any, parentId: string | null = null) {
      const folderId = `fld_${randomUUID().slice(0, 12)}`;
      folders.push({ id: folderId, name: f.name || "Untitled Folder", parent_id: parentId });

      if (Array.isArray(f.requests)) {
        for (const req of f.requests) {
          requests.push(parseHoppscotchReq(req, folderId));
        }
      }
      if (Array.isArray(f.folders)) {
        for (const sub of f.folders) {
          processFolder(sub, folderId);
        }
      }
    }

    if (Array.isArray(item.folders)) {
      for (const f of item.folders) {
        processFolder(f, null);
      }
    }

    if (Array.isArray(item.requests)) {
      for (const req of item.requests) {
        requests.push(parseHoppscotchReq(req, null));
      }
    }

    collections.push({
      name: colName,
      description: null,
      content: {
        folders,
        auth: { type: "none" },
        headers: [],
        variables: [],
      },
      requests,
    });
  }

  return { collections };
}

function parseHoppscotchReq(req: any, folderId: string | null): ParsedImportRequest {
  const base = emptyData();
  const headers: HeaderItem[] = Array.isArray(req.headers)
    ? req.headers.map((h: any) => ({
        name: h.key || h.name || "",
        value: h.value || "",
        enabled: h.active !== false && h.enabled !== false,
      }))
    : [];

  const params: KeyValue[] = Array.isArray(req.params)
    ? req.params.map((p: any) => ({
        key: p.key || "",
        value: p.value || "",
        enabled: p.active !== false && p.enabled !== false,
        description: p.description ?? null,
      }))
    : [];

  let bodyType: BodyType = "none";
  let bodyContent: string | null = null;
  if (req.body) {
    if (typeof req.body === "string") {
      bodyType = "raw";
      bodyContent = req.body;
    } else if (req.body.contentType?.includes("json") || req.body.body) {
      bodyType = req.body.contentType?.includes("json") ? "json" : "raw";
      bodyContent =
        typeof req.body.body === "string" ? req.body.body : JSON.stringify(req.body.body);
    }
  }

  let auth: AuthConfig = { type: "none" };
  if (req.auth) {
    const t = req.auth.authType;
    if (t === "bearer" && req.auth.token) {
      auth = { type: "bearer", token: req.auth.token };
    } else if (t === "basic") {
      auth = { type: "basic", username: req.auth.username, password: req.auth.password };
    } else if (t === "api-key" || t === "apiKey") {
      auth = {
        type: "api_key",
        key: req.auth.key,
        value: req.auth.value,
        add_to: req.auth.addTo === "query" ? "query" : "header",
      };
    }
  }

  return {
    name: req.name || "Untitled Request",
    method: normalizeMethod(req.method),
    url: req.endpoint || req.url || "",
    folder: folderId,
    data: {
      ...base,
      headers,
      params,
      body_type: bodyType,
      body_content: bodyContent,
      auth,
      pre_request_script: joinScripts(scriptText(req.preRequestScript)),
      post_request_script: joinScripts(scriptText(req.testScript)),
    },
  };
}

/**
 * 2. Postman Collection v2.0 / v2.1 & Postman Environment
 */
export function parsePostman(raw: string): ImportResult {
  const json = JSON.parse(raw);

  if (
    Array.isArray(json.values) &&
    (json._postman_variable_scope === "environment" ||
      json._postman_variable_scope === "globals" ||
      json.name)
  ) {
    return { collections: [], environments: parseEnvironmentFile(raw) };
  }

  const colName = json.info?.name || "Imported Postman Collection";
  const colDesc = json.info?.description || null;
  const folders: FolderItem[] = [];
  const requests: ParsedImportRequest[] = [];

  // Collection and folder scripts run before the request's own in Postman, so they are folded in.
  function walkItems(
    items: any[],
    parentId: string | null,
    pre: string[],
    post: string[],
    folderAuth?: AuthConfig,
  ) {
    for (const item of items) {
      if (!item) continue;
      if (Array.isArray(item.item)) {
        const folderId = `fld_${randomUUID().slice(0, 12)}`;
        folders.push({ id: folderId, name: item.name || "Folder", parent_id: parentId });
        const nextFolderAuth = item.auth ? parsePostmanAuth(item.auth) : folderAuth;
        walkItems(
          item.item,
          folderId,
          [...pre, postmanScript(item.event, "prerequest")],
          [...post, postmanScript(item.event, "test")],
          nextFolderAuth,
        );
      } else if (item.request) {
        const parsed = parsePostmanRequest(item, parentId, folderAuth);
        parsed.data.pre_request_script = joinScripts(
          ...pre,
          postmanScript(item.event, "prerequest"),
        );
        parsed.data.post_request_script = joinScripts(...post, postmanScript(item.event, "test"));
        requests.push(parsed);
      }
    }
  }

  if (Array.isArray(json.item)) {
    walkItems(
      json.item,
      null,
      [postmanScript(json.event, "prerequest")],
      [postmanScript(json.event, "test")],
    );
  }

  // Parse collection-level auth, headers & variables
  const variables: KeyValue[] = Array.isArray(json.variable)
    ? json.variable.map((v: any) => ({
        key: String(v.key || v.id || ""),
        value: String(v.value ?? ""),
        enabled: !v.disabled,
        description: v.description?.content || v.description || null,
      }))
    : [];

  const collectionHeaders: HeaderItem[] = Array.isArray(json.header)
    ? json.header.map((h: any) => ({
        name: h.key || h.name || "",
        value: h.value || "",
        enabled: !h.disabled,
      }))
    : [];

  const auth = parsePostmanAuth(json.auth);

  return {
    collections: [
      {
        name: colName,
        description: typeof colDesc === "string" ? colDesc : colDesc?.content || null,
        content: {
          folders,
          auth,
          headers: collectionHeaders,
          variables,
        },
        requests,
      },
    ],
  };
}

function postmanAuthField(section: any, key: string): string {
  if (Array.isArray(section)) {
    return String(section.find((x: any) => x?.key === key)?.value ?? "");
  }
  if (section && typeof section === "object") {
    return String(section[key] ?? "");
  }
  return "";
}

function parsePostmanAuth(authObj: any): AuthConfig {
  if (!authObj || !authObj.type || authObj.type === "noauth") return { type: "none" };
  const type = authObj.type;
  if (type === "bearer") {
    const token =
      postmanAuthField(authObj.bearer, "token") ||
      (Array.isArray(authObj.bearer) ? String(authObj.bearer?.[0]?.value ?? "") : "");
    return { type: "bearer", token };
  }
  if (type === "basic") {
    const u = postmanAuthField(authObj.basic, "username");
    const p = postmanAuthField(authObj.basic, "password");
    return { type: "basic", username: u, password: p };
  }
  if (type === "apikey") {
    const k = postmanAuthField(authObj.apikey, "key");
    const v = postmanAuthField(authObj.apikey, "value");
    const where =
      postmanAuthField(authObj.apikey, "where") ||
      postmanAuthField(authObj.apikey, "in") ||
      "header";
    return { type: "api_key", key: k, value: v, add_to: where === "query" ? "query" : "header" };
  }
  return { type: "none" };
}

function buildPostmanUrl(urlObj: any): string {
  if (typeof urlObj.raw === "string" && urlObj.raw.trim()) return urlObj.raw;
  const host = Array.isArray(urlObj.host)
    ? urlObj.host.filter(Boolean).join(".")
    : typeof urlObj.host === "string"
      ? urlObj.host
      : "";
  const pathParts = Array.isArray(urlObj.path)
    ? urlObj.path.filter((p: unknown) => p !== undefined && p !== null && p !== "").join("/")
    : typeof urlObj.path === "string"
      ? urlObj.path.replace(/^\/+/, "")
      : "";
  const protocol = urlObj.protocol ? `${String(urlObj.protocol).replace(/:$/, "")}://` : host ? "https://" : "";
  const port = urlObj.port ? `:${urlObj.port}` : "";
  const path = pathParts ? `/${pathParts}` : host ? "/" : "";
  const query = Array.isArray(urlObj.query)
    ? urlObj.query
        .filter((q: any) => q && !q.disabled && q.key)
        .map((q: any) => (q.value !== undefined && q.value !== "" ? `${q.key}=${q.value}` : q.key))
        .join("&")
    : "";
  return `${protocol}${host}${port}${path}${query ? `?${query}` : ""}`;
}

function parsePostmanRequest(
  item: any,
  folderId: string | null,
  folderAuth?: AuthConfig,
): ParsedImportRequest {
  const req = item.request;
  const method = normalizeMethod(typeof req === "string" ? "GET" : req.method);

  let rawUrl = "";
  const params: KeyValue[] = [];
  if (typeof req === "string") {
    rawUrl = req;
  } else if (typeof req.url === "string") {
    rawUrl = req.url;
  } else if (req.url && typeof req.url === "object") {
    rawUrl = buildPostmanUrl(req.url);
    if (Array.isArray(req.url.query)) {
      for (const q of req.url.query) {
        params.push({
          key: q.key || "",
          value: q.value || "",
          enabled: !q.disabled,
          description: q.description?.content || q.description || null,
        });
      }
    }
  }

  const headers: HeaderItem[] = [];
  if (req.header && Array.isArray(req.header)) {
    for (const h of req.header) {
      headers.push({
        name: h.key || "",
        value: h.value || "",
        enabled: !h.disabled,
      });
    }
  }

  const headerCT =
    headers.find((h) => h.enabled && h.name.toLowerCase() === "content-type")?.value.toLowerCase() ??
    "";

  let bodyType: BodyType = "none";
  let bodyContent: string | null = null;
  if (req.body && req.body.disabled !== true) {
    const mode = req.body.mode;
    if (mode === "raw") {
      const rawText = req.body.raw || "";
      const lang = req.body.options?.raw?.language;
      bodyType =
        lang === "json" || headerCT.includes("json") || /^\s*[{[]/.test(rawText)
          ? "json"
          : "raw";
      bodyContent = rawText;
    } else if (mode === "urlencoded" && Array.isArray(req.body.urlencoded)) {
      bodyType = "x-www-form-urlencoded";
      const rows: KeyValue[] = req.body.urlencoded.map((x: any) => ({
        key: x.key || "",
        value: x.value || "",
        enabled: !x.disabled,
        description: x.description?.content || x.description || null,
      }));
      bodyContent = serializeFormRows(rows);
    } else if (mode === "formdata" && Array.isArray(req.body.formdata)) {
      bodyType = "form-data";
      const rows: KeyValue[] = req.body.formdata.map((x: any) => {
        const isFile = x.type === "file";
        const src = Array.isArray(x.src)
          ? String(x.src.find((s: unknown) => typeof s === "string" && s) ?? "")
          : typeof x.src === "string"
            ? x.src
            : "";
        const filename = src ? src.split(/[\\/]/).pop() || src : "";
        return {
          key: x.key || "",
          value: isFile ? filename : String(x.value ?? ""),
          enabled: !x.disabled,
          description: x.description?.content || x.description || null,
          ...(isFile ? { type: "file" as const, src: src || filename || null } : {}),
          ...(x.contentType ? { content_type: String(x.contentType) } : {}),
        };
      });
      bodyContent = serializeFormRows(rows);
    } else if (mode === "file") {
      bodyType = "binary";
      const fileObj = req.body.file && typeof req.body.file === "object" ? req.body.file : {};
      const src = Array.isArray(fileObj.src)
        ? String(fileObj.src.find((s: unknown) => typeof s === "string" && s) ?? "")
        : typeof fileObj.src === "string"
          ? fileObj.src
          : "";
      const filename = src ? src.split(/[\\/]/).pop() || src : "binary-file";
      const rawContent = typeof fileObj.content === "string" ? fileObj.content : "";
      const b64 = rawContent
        ? btoa(unescape(encodeURIComponent(rawContent)))
        : "";
      bodyContent = serializeBinaryMeta({
        filename,
        mime_type: headerCT || "application/octet-stream",
        size: rawContent.length,
        src: src || null,
        data_base64: b64,
      });
    } else if (mode === "graphql" && req.body.graphql) {
      bodyType = "json";
      let vars: unknown = undefined;
      if (typeof req.body.graphql.variables === "string" && req.body.graphql.variables.trim()) {
        try {
          vars = JSON.parse(req.body.graphql.variables);
        } catch {
          vars = req.body.graphql.variables;
        }
      } else if (req.body.graphql.variables && typeof req.body.graphql.variables === "object") {
        vars = req.body.graphql.variables;
      }
      bodyContent = JSON.stringify(
        {
          query: req.body.graphql.query || "",
          ...(vars !== undefined ? { variables: vars } : {}),
        },
        null,
        2,
      );
    }
  }

  // A Postman request without its own auth block inherits from its folder or collection.
  const auth: AuthConfig =
    typeof req === "object" && req.auth
      ? parsePostmanAuth(req.auth)
      : (folderAuth ?? { type: "inherit" });

  const base = emptyData();
  const behavior = item.protocolProfileBehavior;

  return {
    name: item.name || "Untitled Request",
    method,
    url: rawUrl,
    folder: folderId,
    data: {
      ...base,
      headers,
      params,
      body_type: bodyType,
      body_content: bodyContent,
      auth,
      follow_redirects:
        behavior && typeof behavior.followRedirects === "boolean"
          ? behavior.followRedirects
          : base.follow_redirects,
      tls_verify:
        behavior && typeof behavior.strictSSL === "boolean"
          ? behavior.strictSSL
          : base.tls_verify,
    },
  };
}

/**
 * 3. Insomnia v4 Export JSON
 */
export function parseInsomnia(raw: string): ImportResult {
  const json = JSON.parse(raw);
  const resources: any[] = Array.isArray(json.resources) ? json.resources : [];

  const workspaces = resources.filter((r) => r._type === "workspace");
  const requestGroups = resources.filter((r) => r._type === "request_group");
  const requestsList = resources.filter((r) => r._type === "request");
  const envList = resources.filter((r) => r._type === "environment");

  const parsedEnvs: ParsedImportEnvironment[] = envList
    .filter((env) => env.data && typeof env.data === "object")
    .map((env) => ({
      name: String(env.name || "Insomnia Environment").slice(0, 80),
      variables: normalizeVariables(
        Object.entries(env.data).map(([key, value]) => ({
          key,
          value,
          secret: env.isPrivate === true,
        })),
      ),
    }))
    .filter((env) => env.variables.length > 0);

  const collections: ParsedImportCollection[] = [];
  const primaryWorkspace = workspaces[0] || { _id: "wrk_default", name: "Insomnia Workspace" };

  const folderMap = new Map<string, string>(); // insomnia _id -> our folderId
  const folders: FolderItem[] = [];

  for (const group of requestGroups) {
    const ourId = `fld_${randomUUID().slice(0, 12)}`;
    folderMap.set(group._id, ourId);
  }

  for (const group of requestGroups) {
    const ourId = folderMap.get(group._id)!;
    const parentId =
      group.parentId && folderMap.has(group.parentId) ? folderMap.get(group.parentId)! : null;
    folders.push({
      id: ourId,
      name: group.name || "Folder",
      parent_id: parentId,
    });
  }

  // Insomnia runs folder scripts outermost first, then the request's own.
  const groupsById = new Map(requestGroups.map((g) => [g._id, g]));
  const insomniaScripts = (req: any, field: "preRequestScript" | "afterResponseScript") => {
    const chain: string[] = [scriptText(req[field])];
    const seen = new Set<string>();
    let parent = groupsById.get(req.parentId);
    while (parent && !seen.has(parent._id)) {
      seen.add(parent._id);
      chain.unshift(scriptText(parent[field]));
      parent = groupsById.get(parent.parentId);
    }
    return chain;
  };

  const parsedReqs: ParsedImportRequest[] = [];
  for (const req of requestsList) {
    const ourFolder =
      req.parentId && folderMap.has(req.parentId) ? folderMap.get(req.parentId)! : null;
    const method = normalizeMethod(req.method);

    const headers: HeaderItem[] = Array.isArray(req.headers)
      ? req.headers.map((h: any) => ({
          name: h.name || "",
          value: h.value || "",
          enabled: !h.disabled,
        }))
      : [];

    const params: KeyValue[] = Array.isArray(req.parameters)
      ? req.parameters.map((p: any) => ({
          key: p.name || "",
          value: p.value || "",
          enabled: !p.disabled,
        }))
      : [];

    let bodyType: BodyType = "none";
    let bodyContent: string | null = null;
    if (req.body) {
      if (req.body.mimeType?.includes("json")) {
        bodyType = "json";
        bodyContent = req.body.text || "";
      } else if (
        req.body.mimeType?.includes("x-www-form-urlencoded") &&
        Array.isArray(req.body.params)
      ) {
        bodyType = "x-www-form-urlencoded";
        bodyContent = serializeFormRows(
          req.body.params.map((p: any) => ({ key: p.name, value: p.value, enabled: !p.disabled })),
        );
      } else if (
        req.body.mimeType?.includes("multipart/form-data") &&
        Array.isArray(req.body.params)
      ) {
        bodyType = "form-data";
        bodyContent = serializeFormRows(
          req.body.params.map((p: any) => ({ key: p.name, value: p.value, enabled: !p.disabled })),
        );
      } else if (req.body.text) {
        bodyType = "raw";
        bodyContent = req.body.text;
      }
    }

    let auth: AuthConfig = { type: "none" };
    if (req.authentication) {
      const a = req.authentication;
      if (a.type === "bearer") {
        auth = { type: "bearer", token: a.token || "" };
      } else if (a.type === "basic") {
        auth = { type: "basic", username: a.username, password: a.password };
      } else if (a.type === "apikey") {
        auth = {
          type: "api_key",
          key: a.key,
          value: a.value,
          add_to: a.addTo === "query" ? "query" : "header",
        };
      }
    }

    parsedReqs.push({
      name: req.name || "Untitled Request",
      method,
      url: req.url || "",
      folder: ourFolder,
      data: {
        ...emptyData(),
        headers,
        params,
        body_type: bodyType,
        body_content: bodyContent,
        auth,
        pre_request_script: joinScripts(...insomniaScripts(req, "preRequestScript")),
        post_request_script: joinScripts(...insomniaScripts(req, "afterResponseScript")),
      },
    });
  }

  collections.push({
    name: primaryWorkspace.name || "Imported Insomnia Collection",
    description: primaryWorkspace.description || null,
    content: {
      folders,
      auth: { type: "none" },
      headers: [],
      variables: [],
    },
    requests: parsedReqs,
  });

  return { collections, environments: parsedEnvs };
}

/**
 * 4. OpenAPI 3.0 / 3.1 & Swagger 2.0 (JSON or YAML)
 */
export function parseOpenAPI(raw: string): ImportResult {
  let doc: any;
  try {
    doc = JSON.parse(raw);
  } catch {
    doc = YAML.parse(raw);
  }
  if (!doc || typeof doc !== "object") throw new Error("Invalid OpenAPI/Swagger specification.");

  const title = doc.info?.title || "OpenAPI Imported Collection";
  const description = doc.info?.description || null;

  // Determine base URL if present (converting OpenAPI {var} server placeholders back to {{var}})
  let baseUrl = "";
  const serverVars = new Map<string, KeyValue>();
  if (Array.isArray(doc.servers) && doc.servers[0]?.url) {
    const firstServer = doc.servers[0];
    let rawServer = String(firstServer.url).replace(/\/+$/, "");
    if (firstServer.variables && typeof firstServer.variables === "object") {
      rawServer = rawServer.replace(/\{([^}]+)\}/g, (_, varName: string) => {
        const spec = firstServer.variables[varName];
        if (spec && typeof spec === "object" && !serverVars.has(varName)) {
          serverVars.set(varName, {
            key: varName,
            value: String(spec.default ?? ""),
            enabled: true,
            description: spec.description ? String(spec.description) : null,
          });
        }
        return `{{${varName}}}`;
      });
    }
    baseUrl = rawServer;
  } else if (doc.host) {
    const scheme = doc.schemes?.[0] || "https";
    const basePath = (doc.basePath || "").replace(/\/+$/, "");
    baseUrl = `${scheme}://${doc.host}${basePath}`;
  }

  const importedVars: KeyValue[] = Array.isArray(doc["x-variables"])
    ? doc["x-variables"]
        .filter((v: any) => v && typeof v === "object" && v.key)
        .map((v: any) => ({
          key: String(v.key),
          value: String(v.value ?? ""),
          enabled: v.enabled !== false,
          description: v.description ? String(v.description) : null,
        }))
    : [];
  for (const [k, kv] of serverVars) {
    if (!importedVars.some((v) => v.key === k)) importedVars.push(kv);
  }

  const tagFolderMap = new Map<string, string>();
  const folders: FolderItem[] = [];

  const requests: ParsedImportRequest[] = [];
  const paths = doc.paths || {};

  for (const [pathStr, pathItem] of Object.entries<any>(paths)) {
    if (!pathItem || typeof pathItem !== "object") continue;

    for (const methodKey of ["get", "post", "put", "patch", "delete", "head", "options"] as const) {
      const op = pathItem[methodKey];
      if (!op || typeof op !== "object") continue;

      const tag = op.tags?.[0] || "Default";
      if (!tagFolderMap.has(tag)) {
        const folderId = `fld_${randomUUID().slice(0, 12)}`;
        tagFolderMap.set(tag, folderId);
        folders.push({ id: folderId, name: tag, parent_id: null });
      }
      const folderId = tagFolderMap.get(tag)!;

      const fullUrl = `${baseUrl}${pathStr.startsWith("/") ? "" : "/"}${pathStr}`;
      const params: KeyValue[] = [];
      const headers: HeaderItem[] = [];

      const allParams = [...(pathItem.parameters || []), ...(op.parameters || [])];
      for (const p of allParams) {
        if (!p || typeof p !== "object") continue;
        if (p.in === "query") {
          params.push({
            key: p.name || "",
            value: p.example ?? p.schema?.default ?? "",
            enabled: p.required !== false,
            description: p.description || null,
          });
        } else if (p.in === "header") {
          headers.push({
            name: p.name || "",
            value: p.example ?? p.schema?.default ?? "",
            enabled: p.required !== false,
          });
        }
      }

      // Request Body
      let bodyType: BodyType = "none";
      let bodyContent: string | null = null;
      if (op.requestBody?.content) {
        const contentTypes = Object.keys(op.requestBody.content);
        const jsonType = contentTypes.find((c) => c.includes("json"));
        if (jsonType) {
          bodyType = "json";
          const schema = op.requestBody.content[jsonType]?.schema;
          const example =
            op.requestBody.content[jsonType]?.example || op.requestBody.content[jsonType]?.examples;
          bodyContent = example
            ? JSON.stringify(example, null, 2)
            : schema
              ? JSON.stringify(generateDummyFromSchema(schema), null, 2)
              : "{}";
        }
      }

      requests.push({
        name: op.summary || op.operationId || `${methodKey.toUpperCase()} ${pathStr}`,
        method: normalizeMethod(methodKey),
        url: fullUrl,
        folder: folderId,
        data: {
          ...emptyData(),
          headers,
          params,
          body_type: bodyType,
          body_content: bodyContent,
        },
      });
    }
  }

  return {
    collections: [
      {
        name: title,
        description,
        content: {
          folders,
          auth: { type: "none" },
          headers: [],
          variables: importedVars,
        },
        requests,
      },
    ],
  };
}

function generateDummyFromSchema(schema: any): any {
  if (!schema) return {};
  if (schema.example !== undefined) return schema.example;
  if (schema.default !== undefined) return schema.default;
  if (schema.type === "object" || schema.properties) {
    const res: Record<string, any> = {};
    for (const [k, v] of Object.entries<any>(schema.properties || {})) {
      res[k] = generateDummyFromSchema(v);
    }
    return res;
  }
  if (schema.type === "array") {
    return [generateDummyFromSchema(schema.items || {})];
  }
  if (schema.type === "string") return "string";
  if (schema.type === "integer" || schema.type === "number") return 0;
  if (schema.type === "boolean") return true;
  return {};
}

/**
 * 5. HAR (HTTP Archive) Format
 */
export function parseHAR(raw: string): ImportResult {
  const json = JSON.parse(raw);
  const log = json.log || json;
  const entries: any[] = Array.isArray(log.entries) ? log.entries : [];

  const requests: ParsedImportRequest[] = [];
  for (const entry of entries) {
    const req = entry.request;
    if (!req) continue;

    const method = normalizeMethod(req.method);
    const url = req.url || "";

    const headers: HeaderItem[] = Array.isArray(req.headers)
      ? req.headers
          .filter(
            (h: any) => !h.name?.startsWith(":") && !["cookie"].includes(h.name?.toLowerCase()),
          )
          .map((h: any) => ({
            name: h.name || "",
            value: h.value || "",
            enabled: true,
          }))
      : [];

    const params: KeyValue[] = Array.isArray(req.queryString)
      ? req.queryString.map((q: any) => ({
          key: q.name || "",
          value: q.value || "",
          enabled: true,
          description: q.comment || null,
        }))
      : [];

    let bodyType: BodyType = "none";
    let bodyContent: string | null = null;
    if (req.postData) {
      const mime = req.postData.mimeType || "";
      if (mime.includes("json")) {
        bodyType = "json";
        bodyContent = req.postData.text || "";
      } else if (req.postData.params && Array.isArray(req.postData.params)) {
        bodyType = mime.includes("form-data") ? "form-data" : "x-www-form-urlencoded";
        bodyContent = serializeFormRows(
          req.postData.params.map((p: any) => ({ key: p.name, value: p.value, enabled: true })),
        );
      } else if (req.postData.text) {
        bodyType = "raw";
        bodyContent = req.postData.text;
      }
    }

    try {
      const parsedUrl = new URL(url);
      const name = `${method} ${parsedUrl.pathname}`;
      requests.push({
        name,
        method,
        url,
        folder: null,
        data: {
          ...emptyData(),
          headers,
          params,
          body_type: bodyType,
          body_content: bodyContent,
        },
      });
    } catch {
      requests.push({
        name: `${method} ${url.slice(0, 40)}`,
        method,
        url,
        folder: null,
        data: {
          ...emptyData(),
          headers,
          params,
          body_type: bodyType,
          body_content: bodyContent,
        },
      });
    }
  }

  return {
    collections: [
      {
        name: "Imported HAR Archive",
        description: `Imported ${requests.length} requests from HAR`,
        content: {
          folders: [],
          auth: { type: "none" },
          headers: [],
          variables: [],
        },
        requests,
      },
    ],
  };
}

/**
 * 6. Raw cURL Command or List of cURL commands
 */
export function parseCurlText(raw: string): ImportResult {
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const commands: string[] = [];
  let currentCmd = "";

  for (const line of lines) {
    if (line.trim().startsWith("curl ") || !currentCmd) {
      if (currentCmd) commands.push(currentCmd);
      currentCmd = line;
    } else {
      currentCmd += `\n${line}`;
    }
  }
  if (currentCmd) commands.push(currentCmd);

  const requests: ParsedImportRequest[] = [];
  for (const cmd of commands) {
    const draft = parseCurl(cmd);
    if (draft && draft.url) {
      requests.push({
        name:
          draft.name ||
          `${draft.method || "GET"} ${draft.url.replace(/^https?:\/\//, "").slice(0, 40)}`,
        method: draft.method || "GET",
        url: draft.url,
        folder: null,
        data: draft.data || emptyData(),
      });
    }
  }

  return {
    collections: [
      {
        name: "Imported cURL Collection",
        description: null,
        content: {
          folders: [],
          auth: { type: "none" },
          headers: [],
          variables: [],
        },
        requests,
      },
    ],
  };
}

export function parseTesterCollection(rawOrJson: string | Record<string, any>): ImportResult {
  const json = typeof rawOrJson === "string" ? JSON.parse(rawOrJson) : rawOrJson;
  const col = json.collection && typeof json.collection === "object" ? json.collection : {};
  const contentObj =
    json.content && typeof json.content === "object" ? json.content : ({} as Record<string, unknown>);
  const rawFolders = Array.isArray(json.folders)
    ? json.folders
    : Array.isArray(contentObj.folders)
      ? contentObj.folders
      : [];
  const folders: FolderItem[] = rawFolders
    .filter((f: any) => f && typeof f === "object" && f.name)
    .map((f: any) => ({
      id: String(f.id || `fld_${randomUUID().slice(0, 12)}`),
      name: String(f.name),
      parent_id: f.parent_id ? String(f.parent_id) : null,
    }));

  const rawRequests = Array.isArray(json.requests) ? json.requests : [];
  const base = emptyData();
  const requests: ParsedImportRequest[] = rawRequests.map((entry: any) => {
    const summary = entry.summary && typeof entry.summary === "object" ? entry.summary : entry;
    const data = entry.data && typeof entry.data === "object" ? entry.data : {};
    return {
      name: String(summary.name || "Untitled Request"),
      method: normalizeMethod(summary.method),
      url: String(summary.url || ""),
      folder: summary.folder ? String(summary.folder) : null,
      data: {
        ...base,
        ...data,
        headers: Array.isArray(data.headers) ? data.headers : [],
        params: Array.isArray(data.params) ? data.params : [],
        auth: data.auth && typeof data.auth === "object" ? data.auth : base.auth,
      },
    };
  });

  return {
    collections: [
      {
        name: String(col.name || "Imported Tester Collection"),
        description: typeof col.description === "string" ? col.description : null,
        content: {
          folders,
          auth:
            contentObj.auth && typeof contentObj.auth === "object"
              ? (contentObj.auth as AuthConfig)
              : { type: "none" },
          headers: Array.isArray(contentObj.headers) ? contentObj.headers : [],
          variables: Array.isArray(contentObj.variables) ? contentObj.variables : [],
        },
        requests,
      },
    ],
  };
}

/**
 * Universal Importer: Detects file format or accepts specific format
 */
export type ImportSourceType =
  | "tester"
  | "hoppscotch"
  | "postman"
  | "insomnia"
  | "openapi"
  | "har"
  | "curl"
  | "auto";

export function parseImportPayload(raw: string, format: ImportSourceType = "auto"): ImportResult {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error("Import payload is empty.");

  if (format === "tester") return parseTesterCollection(trimmed);
  if (format === "hoppscotch") return parseHoppscotch(trimmed);
  if (format === "postman") return parsePostman(trimmed);
  if (format === "insomnia") return parseInsomnia(trimmed);
  if (format === "openapi") return parseOpenAPI(trimmed);
  if (format === "har") return parseHAR(trimmed);
  if (format === "curl") return parseCurlText(trimmed);

  // Auto-detection
  if (trimmed.startsWith("curl ") || trimmed.startsWith("curl.exe ")) {
    return parseCurlText(trimmed);
  }

  // Try JSON
  try {
    const json = JSON.parse(trimmed);
    if (json.schema === "tester_rs/collection/v1" || (json.collection && Array.isArray(json.requests))) {
      return parseTesterCollection(json);
    }
    if (
      json.__export_format === 4 ||
      json._type === "export" ||
      (Array.isArray(json.resources) && json.resources[0]?._type)
    ) {
      return parseInsomnia(trimmed);
    }
    if (
      json.info?.schema?.includes("getpostman.com") ||
      json.info?._postman_id ||
      json._postman_variable_scope === "environment" ||
      json._postman_variable_scope === "globals" ||
      (json.info && Array.isArray(json.item))
    ) {
      return parsePostman(trimmed);
    }
    if (json.openapi || json.swagger) {
      return parseOpenAPI(trimmed);
    }
    if (json.log?.entries || json.entries) {
      return parseHAR(trimmed);
    }
    const first = Array.isArray(json) ? json[0] : json;
    if (first && Array.isArray(first.variables) && !first.folders && !first.requests) {
      return { collections: [], environments: parseEnvironmentFile(trimmed) };
    }
    if (
      json.v === 1 ||
      json.v === "1" ||
      json.folders ||
      (Array.isArray(json) && json[0]?.folders)
    ) {
      return parseHoppscotch(trimmed);
    }
  } catch {
    // If not JSON, check YAML for OpenAPI
    if (trimmed.includes("openapi:") || trimmed.includes("swagger:")) {
      return parseOpenAPI(trimmed);
    }
  }

  // Fallback try openapi then postman
  try {
    return parseOpenAPI(trimmed);
  } catch {
    return parsePostman(trimmed);
  }
}
