import { ApiError } from "../../api/client";
import type { SendRequestHandler } from "../api-studio/scripts/run";
import type {
  ScriptOutput,
  ScriptResponseInfo,
  ScriptSendRequestInput,
} from "../api-studio/scripts/types";
import type {
  AuthConfig,
  BodyType,
  CollectionContent,
  CollectionDetail,
  EnvironmentDetail,
  ExecuteInput,
  ExecuteResponse,
  HeaderItem,
  HistoryEntry,
  HttpMethod,
  KeyValue,
  RequestData,
  RequestDetail,
  ResponseHeader,
  RouteConfig,
} from "./api";
import { HTTP_METHODS } from "./api";
import { looksSecret } from "./environment-import";

export interface DraftTab {
  key: string;
  requestId: string | null;
  collectionId: string | null;
  folder: string | null;
  sortOrder: number;
  name: string;
  method: HttpMethod;
  url: string;
  data: RequestData;
  dirty: boolean;
  /** Server `updated_at` timestamp this draft was based on, for optimistic concurrency. */
  baseUpdatedAt?: number;
  /** Set when another tab or user saved a newer version while this tab has unsaved edits. */
  conflictUpdatedAt?: number;
}

export interface TimelineEntry {
  id: string;
  timestamp: number;
  method: HttpMethod;
  url: string;
  resolvedUrl: string;
  requestName?: string;
  routeLabel: string;
  tlsVerify: boolean;
  followRedirects: boolean;
  timeoutSeconds: number;
  requestHeaders: HeaderItem[];
  requestBody: string | null;
  requestBodyType: BodyType;
  status: number | null;
  statusText: string | null;
  durationMs: number;
  sizeBytes: number;
  redirected: boolean;
  responseHeaders: ResponseHeader[];
  responseBody: string;
  isBinary: boolean;
  error: string | null;
  errorCode: string | null;
}

export interface TabRuntime {
  sending: boolean;
  response: ExecuteResponse | null;
  error: string | null;
  preScriptResult?: ScriptOutput | null;
  postScriptResult?: ScriptOutput | null;
  timeline?: TimelineEntry[];
}

export const METHOD_COLORS: Record<HttpMethod, string> = {
  GET: "text-[#047857]",
  POST: "text-[#1d4ed8]",
  PUT: "text-[#b45309]",
  PATCH: "text-[#6d28d9]",
  DELETE: "text-[#B42318]",
  HEAD: "text-[#0369a1]",
  OPTIONS: "text-secondary",
};

export const BODY_TYPES: { value: BodyType; label: string }[] = [
  { value: "none", label: "None" },
  { value: "json", label: "JSON" },
  { value: "x-www-form-urlencoded", label: "URL encoded" },
  { value: "form-data", label: "Form data" },
  { value: "raw", label: "Raw text" },
  { value: "binary", label: "Binary file" },
];

export function emptyData(): RequestData {
  return {
    headers: [],
    params: [],
    auth: { type: "inherit" },
    body_type: "none",
    body_content: null,
    timeout_seconds: 30,
    follow_redirects: true,
    tls_verify: true,
    route_mode: "inherit",
    tunnel_target_id: null,
    tunnel_id: null,
    pre_request_script: null,
    post_request_script: null,
  };
}

let seq = 0;
export function newKey(): string {
  seq += 1;
  return `t${Date.now().toString(36)}${seq}`;
}

export function newDraft(partial: Partial<DraftTab> = {}): DraftTab {
  return {
    key: newKey(),
    requestId: null,
    collectionId: null,
    folder: null,
    sortOrder: 0,
    name: "Untitled request",
    method: "GET",
    url: "",
    data: emptyData(),
    dirty: false,
    ...partial,
  };
}

/** Saved params keep only disabled rows; enabled params live in the URL query string. */
export function draftFromDetail(detail: RequestDetail): DraftTab {
  const { summary, data } = detail;
  const merged = mergeParams(summary.url, data.params);
  return newDraft({
    requestId: summary.id,
    collectionId: summary.collection_id,
    folder: summary.folder,
    sortOrder: summary.sort_order,
    name: summary.name,
    method: summary.method,
    url: summary.url,
    data: { ...emptyData(), ...data, params: merged },
    baseUpdatedAt: summary.updated_at,
    conflictUpdatedAt: undefined,
  });
}

export function dataForSave(tab: DraftTab): RequestData {
  return { ...tab.data, params: tab.data.params.filter((p) => !p.enabled && p.key) };
}

// --- URL <-> query params, kept textual so {{variables}} and encodings survive untouched ---

function splitUrl(url: string): { base: string; query: string; hash: string } {
  const hashAt = url.indexOf("#");
  const hash = hashAt >= 0 ? url.slice(hashAt) : "";
  const rest = hashAt >= 0 ? url.slice(0, hashAt) : url;
  const q = rest.indexOf("?");
  return q >= 0
    ? { base: rest.slice(0, q), query: rest.slice(q + 1), hash }
    : { base: rest, query: "", hash };
}

export function parseQuery(url: string): KeyValue[] {
  const { query } = splitUrl(url);
  if (!query) return [];
  return query
    .split("&")
    .filter(Boolean)
    .map((pair) => {
      const eq = pair.indexOf("=");
      return eq >= 0
        ? { key: pair.slice(0, eq), value: pair.slice(eq + 1), enabled: true }
        : { key: pair, value: "", enabled: true };
    });
}

export function mergeParams(url: string, stored: KeyValue[]): KeyValue[] {
  const parsed = parseQuery(url);
  const storedMap = new Map(stored.map((s) => [s.key, s]));
  const merged: KeyValue[] = parsed.map((p) => {
    const existing = storedMap.get(p.key);
    return {
      key: p.key,
      value: p.value,
      enabled: existing ? existing.enabled : true,
      description: existing?.description ?? null,
    };
  });
  // append disabled ones that are not in parsed query
  for (const s of stored) {
    if (!s.enabled && !parsed.some((p) => p.key === s.key)) {
      merged.push(s);
    }
  }
  return merged;
}

export function urlWithParams(url: string, params: KeyValue[]): string {
  const { base, hash } = splitUrl(url);
  const query = params
    .filter((p) => p.enabled && p.key)
    .map((p) => (p.value === "" ? p.key : `${p.key}=${p.value}`))
    .join("&");
  return `${base}${query ? `?${query}` : ""}${hash}`;
}

export function rowsToBulkText(rows: KeyValue[]): string {
  return rows
    .filter((r) => r.key || r.value)
    .map((r) => {
      const prefix = r.enabled ? "" : "//";
      const desc = r.description ? ` // ${r.description}` : "";
      return `${prefix}${r.key}:${r.value}${desc}`;
    })
    .join("\n");
}

export function bulkTextToRows(text: string): KeyValue[] {
  if (!text.trim()) return [];
  const lines = text.split(/\r?\n/);
  const rows: KeyValue[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    let line = trimmed;
    let enabled = true;

    // Disabled lines prefixed with //
    if (line.startsWith("//")) {
      enabled = false;
      line = line.slice(2).trim();
    }

    // Check for inline description: "key:value // description" (require leading space to avoid matching http:// or https://)
    let description: string | null = null;
    const descIndex = line.indexOf(" //");
    if (descIndex >= 0) {
      description = line.slice(descIndex + 3).trim();
      line = line.slice(0, descIndex).trim();
    }

    const colonIndex = line.indexOf(":");
    const eqIndex = line.indexOf("=");

    if (colonIndex >= 0) {
      const key = line.slice(0, colonIndex).trim();
      const value = line.slice(colonIndex + 1).trim();
      rows.push({
        key,
        value,
        enabled,
        description,
      });
    } else if (eqIndex >= 0) {
      const key = line.slice(0, eqIndex).trim();
      const value = line.slice(eqIndex + 1).trim();
      rows.push({
        key,
        value,
        enabled,
        description,
      });
    } else {
      rows.push({
        key: line,
        value: "",
        enabled,
        description,
      });
    }
  }

  return rows;
}

// --- form bodies are a JSON list of key/value rows on the wire ---

export interface BinaryBodyMeta {
  filename: string;
  mime_type: string;
  size: number;
  src?: string | null;
  data_base64: string;
}

export function parseBinaryMeta(content: string | null | undefined): BinaryBodyMeta | null {
  if (!content) return null;
  const trimmed = content.trimStart();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as Partial<BinaryBodyMeta> & { base64?: string };
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        ("filename" in parsed || "data_base64" in parsed || "base64" in parsed || "src" in parsed)
      ) {
        const b64 = String(parsed.data_base64 ?? parsed.base64 ?? "");
        const src = parsed.src ?? null;
        const filename =
          String(parsed.filename ?? "").trim() || (src ? src.split(/[\\/]/).pop() || src : "");
        return {
          filename,
          mime_type: String(parsed.mime_type || "application/octet-stream"),
          size:
            typeof parsed.size === "number" && Number.isFinite(parsed.size)
              ? parsed.size
              : b64
                ? Math.floor((b64.length * 3) / 4)
                : 0,
          src,
          data_base64: b64,
        };
      }
    } catch {
      // fall through to raw base64
    }
  }
  return {
    filename: "",
    mime_type: "application/octet-stream",
    size: Math.floor((content.length * 3) / 4),
    src: null,
    data_base64: content,
  };
}

export function serializeBinaryMeta(meta: BinaryBodyMeta): string {
  return JSON.stringify({
    filename: meta.filename,
    mime_type: meta.mime_type || "application/octet-stream",
    size: meta.size,
    ...(meta.src ? { src: meta.src } : {}),
    data_base64: meta.data_base64,
  });
}

export function parseFormRows(content: string | null): KeyValue[] {
  if (!content) return [];
  try {
    const rows = JSON.parse(content) as unknown;
    if (Array.isArray(rows)) {
      return rows.map((r) => {
        const row = r as Partial<KeyValue>;
        const out: KeyValue = {
          key: String(row.key ?? ""),
          value: String(row.value ?? ""),
          enabled: row.enabled !== false,
        };
        if (row.description !== undefined && row.description !== null && row.description !== "") {
          out.description = row.description;
        }
        if (row.type === "file") out.type = "file";
        if (row.src !== undefined && row.src !== null) out.src = row.src;
        if (row.content_type !== undefined && row.content_type !== null) {
          out.content_type = row.content_type;
        }
        if (row.file_data !== undefined && row.file_data !== null) out.file_data = row.file_data;
        return out;
      });
    }
  } catch {
    // legacy raw form text
  }
  return content
    .split("&")
    .filter(Boolean)
    .map((pair) => {
      const [k = "", v = ""] = pair.split("=");
      return { key: k, value: v, enabled: true };
    });
}

export function serializeFormRows(rows: KeyValue[]): string {
  return JSON.stringify(
    rows.map((row) => {
      const out: Record<string, unknown> = {
        key: row.key,
        value: row.value,
        enabled: row.enabled,
      };
      if (row.description) out.description = row.description;
      if (row.type === "file") out.type = "file";
      if (row.src) out.src = row.src;
      if (row.content_type) out.content_type = row.content_type;
      if (row.file_data) out.file_data = row.file_data;
      return out;
    }),
  );
}

// --- cURL import ---

function decodeAnsiC(body: string): string {
  return body.replace(/\\([nrtbfv\\'"?]|x[0-9a-fA-F]{2}|u[0-9a-fA-F]{4})/g, (_, esc: string) => {
    switch (esc[0]) {
      case "n":
        return "\n";
      case "r":
        return "\r";
      case "t":
        return "\t";
      case "b":
        return "\b";
      case "f":
        return "\f";
      case "v":
        return "\v";
      case "x":
        return String.fromCharCode(parseInt(esc.slice(1), 16));
      case "u":
        return String.fromCharCode(parseInt(esc.slice(1), 16));
      default:
        return esc;
    }
  });
}

/** Extracts a POSIX heredoc (e.g. `<<EOF ... EOF`, `<<'EOF'`, `<<-EOF`) from a cURL snippet. */
function extractHeredoc(raw: string): { command: string; stdin: string | null } {
  const normalized = raw.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  let quote: '"' | "'" | null = null;
  let delim: string | null = null;
  let stripTabs = false;
  let heredocLineIdx = -1;
  let cmdPrefix = "";
  let cmdSuffix = "";

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li]!;
    for (let i = 0; i < line.length; i++) {
      const c = line[i]!;
      if (quote) {
        if (c === quote) quote = null;
        else if (c === "\\" && quote === '"' && i + 1 < line.length) i++;
        continue;
      }
      if (c === '"' || c === "'") {
        quote = c;
      } else if (c === "\\" && i + 1 < line.length) {
        i++;
      } else if (c === "<" && line[i + 1] === "<" && line[i + 2] !== "<") {
        const rest = line.slice(i + 2);
        const match = rest.match(/^(-?)\s*(['"]?)([A-Za-z_][A-Za-z0-9_.-]*)\2(\s|$)/);
        if (match) {
          stripTabs = match[1] === "-";
          delim = match[3]!;
          heredocLineIdx = li;
          cmdPrefix = line.slice(0, i);
          cmdSuffix = rest.slice(match[0].length - (match[4] === " " || match[4] === "\t" ? 1 : 0));
          break;
        }
      }
    }
    if (heredocLineIdx !== -1) break;
  }

  if (heredocLineIdx === -1 || delim === null) {
    return { command: normalized, stdin: null };
  }

  const bodyLines: string[] = [];
  let endLineIdx = lines.length;
  for (let li = heredocLineIdx + 1; li < lines.length; li++) {
    const line = lines[li]!;
    const trimmed = stripTabs ? line.replace(/^\t+/, "") : line;
    if (trimmed === delim) {
      endLineIdx = li + 1;
      break;
    }
    bodyLines.push(trimmed);
  }

  const rebuiltLines = [
    ...lines.slice(0, heredocLineIdx),
    (cmdPrefix + " " + cmdSuffix).trimEnd(),
    ...lines.slice(endLineIdx),
  ];

  return {
    command: rebuiltLines.join("\n"),
    stdin: bodyLines.join("\n"),
  };
}

function shellWords(input: string): string[] {
  const words: string[] = [];
  let cur = "";
  let quote: '"' | "'" | "ansi" | null = null;
  let has = false;
  const text = input.replace(/\\\r?\n/g, " ").replace(/\^\r?\n/g, " ");
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote === "ansi") {
      if (c === "'") {
        cur = decodeAnsiC(cur);
        quote = null;
      } else if (c === "\\" && i + 1 < text.length) {
        cur += c + text[++i];
      } else {
        cur += c;
      }
      continue;
    }
    if (quote) {
      if (c === quote) quote = null;
      else if (c === "\\" && quote === '"' && i + 1 < text.length) cur += text[++i];
      else cur += c;
      continue;
    }
    if (c === "$" && text[i + 1] === "'") {
      quote = "ansi";
      has = true;
      i++;
    } else if (c === '"' || c === "'") {
      quote = c;
      has = true;
    } else if (c === "\\" && i + 1 < text.length) {
      cur += text[++i];
      has = true;
    } else if (/\s/.test(c)) {
      if (has || cur) words.push(cur);
      cur = "";
      has = false;
    } else {
      cur += c;
    }
  }
  if (has || cur) words.push(cur);
  return words;
}

export function looksLikeCurl(text: string): boolean {
  return /^\s*curl(\.exe)?\s/i.test(text);
}

const VALUE_LONG_FLAGS = new Set([
  "--request",
  "--header",
  "--data",
  "--data-raw",
  "--data-binary",
  "--data-ascii",
  "--data-urlencode",
  "--json",
  "--form",
  "--user",
  "--url",
  "--user-agent",
  "--cookie",
  "--referer",
  "--output",
  "--max-time",
  "--connect-timeout",
  "--write-out",
]);

function expandLongFlagEquals(rawWords: string[]): string[] {
  const out: string[] = [];
  for (const w of rawWords) {
    if (w.startsWith("--")) {
      const eq = w.indexOf("=");
      if (eq > 2) {
        const flag = w.slice(0, eq);
        if (VALUE_LONG_FLAGS.has(flag)) {
          out.push(flag, w.slice(eq + 1));
          continue;
        }
      }
    }
    out.push(w);
  }
  return out;
}

export function parseCurl(text: string): Partial<DraftTab> | null {
  const { command, stdin } = extractHeredoc(text.trim());
  const words = expandLongFlagEquals(shellWords(command));
  if (!words.length || !/^curl(\.exe)?$/i.test(words[0]!)) return null;

  let hereString: string | null = null;
  const filteredWords: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (w === "<<<" && i + 1 < words.length) {
      hereString = words[++i]!;
    } else if (w.startsWith("<<<") && w.length > 3) {
      hereString = w.slice(3);
    } else {
      filteredWords.push(w);
    }
  }

  const effectiveStdin = stdin ?? hereString;

  let method: string | null = null;
  let url = "";
  const headers: HeaderItem[] = [];
  const data: string[] = [];
  const form: KeyValue[] = [];
  const auth: AuthConfig = { type: "inherit" };
  let tlsVerify = true;
  let follow = false;
  let urlencoded = false;
  let usedStdin = false;

  const resolveDataArg = (arg: string) => {
    if ((arg === "@-" || arg === "-") && effectiveStdin !== null) {
      usedStdin = true;
      return effectiveStdin;
    }
    return arg;
  };

  for (let i = 1; i < filteredWords.length; i++) {
    const w = filteredWords[i]!;
    const next = () => filteredWords[++i] ?? "";
    if (w === "-X" || w === "--request") method = next().toUpperCase();
    else if (w === "-H" || w === "--header") {
      const h = next();
      const colon = h.indexOf(":");
      if (colon > 0)
        headers.push({
          name: h.slice(0, colon).trim(),
          value: h.slice(colon + 1).trim(),
          enabled: true,
        });
    } else if (
      ["-d", "--data", "--data-raw", "--data-binary", "--data-ascii", "--json"].includes(w)
    ) {
      data.push(resolveDataArg(next()));
      if (w === "--json")
        headers.push({ name: "Content-Type", value: "application/json", enabled: true });
    } else if (w === "--data-urlencode") {
      data.push(resolveDataArg(next()));
      urlencoded = true;
    } else if (w === "-F" || w === "--form") {
      const f = next();
      const eq = f.indexOf("=");
      form.push({
        key: eq >= 0 ? f.slice(0, eq) : f,
        value: eq >= 0 ? f.slice(eq + 1) : "",
        enabled: true,
      });
    } else if (w === "-u" || w === "--user") {
      const [u = "", ...p] = next().split(":");
      Object.assign(auth, { type: "basic", username: u, password: p.join(":") });
    } else if (w === "-k" || w === "--insecure") tlsVerify = false;
    else if (w === "-L" || w === "--location") follow = true;
    else if (w === "--url") url = next();
    else if (w === "-A" || w === "--user-agent")
      headers.push({ name: "User-Agent", value: next(), enabled: true });
    else if (w === "-b" || w === "--cookie")
      headers.push({ name: "Cookie", value: next(), enabled: true });
    else if (w === "-e" || w === "--referer")
      headers.push({ name: "Referer", value: next(), enabled: true });
    else if (
      ["-o", "--output", "-m", "--max-time", "--connect-timeout", "-w", "--write-out"].includes(w)
    )
      next();
    else if (!w.startsWith("-") && !url) url = w;
  }
  if (!url) return null;

  if (!usedStdin && effectiveStdin !== null && data.length === 0 && form.length === 0) {
    data.push(effectiveStdin);
  }

  const base = emptyData();
  const ctype =
    headers.find((h) => h.name.toLowerCase() === "content-type")?.value.toLowerCase() ?? "";
  let bodyType: BodyType = "none";
  let bodyContent: string | null = null;
  if (form.length) {
    bodyType = "form-data";
    bodyContent = serializeFormRows(form);
  } else if (data.length) {
    const joined = data.join("&");
    if (
      urlencoded ||
      ctype.includes("x-www-form-urlencoded") ||
      (!ctype && /^[^{[\s][^=\s]*=/.test(joined))
    ) {
      bodyType = "x-www-form-urlencoded";
      bodyContent = serializeFormRows(parseFormRows(joined));
    } else {
      const trimmed = joined.trim();
      const isJson = ctype.includes("json") || trimmed.startsWith("{") || trimmed.startsWith("[");
      bodyType = isJson ? "json" : "raw";
      bodyContent = joined;
    }
  }
  const bearer = headers.find(
    (h) => h.name.toLowerCase() === "authorization" && /^bearer\s/i.test(h.value),
  );
  const keptHeaders = bearer ? headers.filter((h) => h !== bearer) : headers;
  if (bearer)
    Object.assign(auth, { type: "bearer", token: bearer.value.replace(/^bearer\s+/i, "") });

  const resolvedMethod = (method ?? (data.length || form.length ? "POST" : "GET")) as HttpMethod;
  return {
    method: HTTP_METHODS.includes(resolvedMethod) ? resolvedMethod : "GET",
    url,
    data: {
      ...base,
      headers: keptHeaders,
      params: parseQuery(url),
      auth,
      body_type: bodyType,
      body_content: bodyContent,
      tls_verify: tlsVerify,
      follow_redirects: follow || base.follow_redirects,
    },
  };
}

// --- code export ---

function sq(text: string): string {
  return `'${text.replace(/'/g, `'\\''`)}'`;
}

function pq(text: string): string {
  return `"${text.replace(/`/g, "``").replace(/"/g, '`"').replace(/\$/g, "`$")}"`;
}

function normalizeSnippetUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.includes("://") || trimmed.startsWith("{{")) return trimmed;
  return `https://${trimmed}`;
}

type VarResolver = (text: string) => string;

const identityResolver: VarResolver = (text) => text;

export interface SnippetVarSummary {
  resolvedCount: number;
  maskedSecrets: string[];
}

export interface SnippetOptions {
  collection?: CollectionDetail | null;
  includeCollection?: boolean;
  resolveVariables?: boolean;
  environment?: EnvironmentDetail | null;
  sessionVars?: Record<string, string>;
  includeProxy?: boolean;
  tunnelOptions?: Array<{ value: string; label: string; group: string }>;
  compact?: boolean;
  verbose?: boolean;
  includeTimeout?: boolean;
}

const SKIP_VAR_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function buildSnippetVarMaps(
  options?: Pick<SnippetOptions, "collection" | "environment" | "sessionVars">,
): { safeValues: Map<string, string>; secretKeys: Set<string> } {
  const safeValues = new Map<string, string>();
  const secretKeys = new Set<string>();

  for (const v of options?.collection?.content.variables ?? []) {
    const key = v.key.trim();
    if (!v.enabled || !key || SKIP_VAR_KEYS.has(key)) continue;
    if (looksSecret(key)) {
      secretKeys.add(key);
      safeValues.delete(key);
    } else if (!secretKeys.has(key)) {
      safeValues.set(key, v.value);
    }
  }

  for (const v of options?.environment?.variables ?? []) {
    const key = v.key.trim();
    if (!v.enabled || !key || SKIP_VAR_KEYS.has(key)) continue;
    if (v.secret || looksSecret(key)) {
      secretKeys.add(key);
      safeValues.delete(key);
    } else if (!secretKeys.has(key)) {
      safeValues.set(key, v.value);
    }
  }

  for (const [rawKey, value] of Object.entries(options?.sessionVars ?? {})) {
    const key = rawKey.trim();
    if (!key || SKIP_VAR_KEYS.has(key)) continue;
    if (looksSecret(key)) {
      secretKeys.add(key);
      safeValues.delete(key);
    } else if (!secretKeys.has(key)) {
      safeValues.set(key, value);
    }
  }

  return { safeValues, secretKeys };
}

function createSnippetResolver(
  options?: Pick<SnippetOptions, "collection" | "environment" | "sessionVars">,
): { resolve: VarResolver; getSummary: () => SnippetVarSummary } {
  const { safeValues, secretKeys } = buildSnippetVarMaps(options);
  const resolvedKeys = new Set<string>();
  const maskedSecrets = new Set<string>();

  const resolve: VarResolver = (text) => {
    if (!text || !text.includes("{{")) return text;
    return text.replace(VAR_RE, (full, name: string) => {
      if (secretKeys.has(name)) {
        maskedSecrets.add(name);
        return full;
      }
      if (safeValues.has(name)) {
        resolvedKeys.add(name);
        return safeValues.get(name)!;
      }
      return full;
    });
  };

  return {
    resolve,
    getSummary: () => ({
      resolvedCount: resolvedKeys.size,
      maskedSecrets: [...maskedSecrets],
    }),
  };
}

/**
 * Resolves enabled non-secret `{{name}}` placeholders (Collection → Environment → Session).
 * Secret keys (`environment.secret === true` or `looksSecret(key)`) always stay masked.
 */
export function resolveSnippetVariables(
  text: string,
  options?: Pick<SnippetOptions, "collection" | "environment" | "sessionVars">,
): { text: string; summary: SnippetVarSummary } {
  const { resolve, getSummary } = createSnippetResolver(options);
  return { text: resolve(text), summary: getSummary() };
}

function effectiveHeaders(
  tab: DraftTab,
  collection?: CollectionDetail | null,
  includeCollection = false,
  resolve: VarResolver = identityResolver,
): HeaderItem[] {
  const requestHeaders = tab.data.headers.filter((h) => h.enabled && h.name.trim());
  const ownNames = new Set(requestHeaders.map((h) => h.name.trim().toLowerCase()));
  const headers: HeaderItem[] = [];

  if (includeCollection && collection) {
    for (const h of collection.content.headers) {
      const name = h.name.trim();
      if (h.enabled && name && !ownNames.has(name.toLowerCase())) {
        headers.push({ name: resolve(name), value: resolve(h.value), enabled: true });
      }
    }
  }
  for (const h of requestHeaders) {
    headers.push({ ...h, name: resolve(h.name.trim()), value: resolve(h.value) });
  }

  let auth = tab.data.auth;
  if (auth.type === "inherit" && includeCollection && collection) {
    const inherited = collection.content.auth;
    auth = inherited && inherited.type !== "inherit" ? inherited : { type: "none" };
  }
  if (auth.type === "bearer" && auth.token)
    headers.push({ name: "Authorization", value: `Bearer ${resolve(auth.token)}`, enabled: true });
  if (auth.type === "basic") {
    const raw = `${resolve(auth.username ?? "")}:${resolve(auth.password ?? "")}`;
    headers.push({
      name: "Authorization",
      value: `Basic ${btoa(unescape(encodeURIComponent(raw)))}`,
      enabled: true,
    });
  }
  if (auth.type === "api_key" && auth.key && auth.add_to !== "query") {
    headers.push({ name: resolve(auth.key), value: resolve(auth.value ?? ""), enabled: true });
  }
  const has = (n: string) => headers.some((h) => h.name.toLowerCase() === n);
  if (tab.data.body_type === "json" && !has("content-type"))
    headers.push({ name: "Content-Type", value: "application/json", enabled: true });
  if (tab.data.body_type === "x-www-form-urlencoded" && !has("content-type")) {
    headers.push({
      name: "Content-Type",
      value: "application/x-www-form-urlencoded",
      enabled: true,
    });
  }
  return headers;
}

function effectiveUrl(
  tab: DraftTab,
  collection?: CollectionDetail | null,
  includeCollection = false,
  resolve: VarResolver = identityResolver,
): string {
  const base = normalizeSnippetUrl(resolve(tab.url));
  if (!base) return "";
  let auth = tab.data.auth;
  if (auth.type === "inherit" && includeCollection && collection) {
    const inherited = collection.content.auth;
    auth = inherited && inherited.type !== "inherit" ? inherited : { type: "none" };
  }
  if (auth.type === "api_key" && auth.add_to === "query" && auth.key) {
    return urlWithParams(base, [
      ...parseQuery(base),
      { key: resolve(auth.key), value: resolve(auth.value ?? ""), enabled: true },
    ]);
  }
  return base;
}

function textBody(tab: DraftTab, resolve: VarResolver = identityResolver): string | null {
  const { body_type, body_content } = tab.data;
  if (body_type === "json" || body_type === "raw") {
    return body_content ? resolve(body_content) : null;
  }
  if (body_type === "x-www-form-urlencoded") {
    const rows = parseFormRows(body_content).filter((r) => r.enabled && r.key);
    return rows.length
      ? rows
          .map((r) => `${encodeURIComponent(resolve(r.key))}=${encodeURIComponent(resolve(r.value))}`)
          .join("&")
      : null;
  }
  return null;
}

function buildSnippetParts(tab: DraftTab, options?: SnippetOptions) {
  const includeCollection = Boolean(options?.includeCollection && options?.collection);
  const resolverState = options?.resolveVariables ? createSnippetResolver(options) : null;
  const resolve = resolverState?.resolve ?? identityResolver;
  const url = effectiveUrl(tab, options?.collection, includeCollection, resolve);
  const headers = effectiveHeaders(tab, options?.collection, includeCollection, resolve);
  const body = textBody(tab, resolve);
  const binaryMeta =
    tab.data.body_type === "binary" ? parseBinaryMeta(tab.data.body_content) : null;
  const formRows =
    tab.data.body_type === "form-data"
      ? parseFormRows(tab.data.body_content)
          .filter((r) => r.enabled && r.key)
          .map((r) => ({
            ...r,
            key: resolve(r.key),
            value: r.type === "file" ? r.value : resolve(r.value),
          }))
      : [];
  const route = resolveEffectiveRoute(tab.data, options?.collection?.content);
  const routeLabel =
    route.mode === "direct"
      ? null
      : (options?.tunnelOptions?.find((o) => o.value === route.value)?.label ??
          (route.mode === "tunnel"
            ? `SSH Tunnel (${route.tunnel_id})`
            : `Tunnel Target (${route.tunnel_target_id})`));
  return {
    url,
    headers,
    body,
    binaryMeta,
    formRows,
    route,
    routeLabel,
    varSummary: resolverState?.getSummary() ?? { resolvedCount: 0, maskedSecrets: [] },
  };
}

/**
 * Reports how many non-secret variables would be resolved and which secret
 * variable names are kept masked for the current request snippet.
 */
export function analyzeSnippetVars(tab: DraftTab, options?: SnippetOptions): SnippetVarSummary {
  return buildSnippetParts(tab, { ...options, resolveVariables: true }).varSummary;
}

export type SnippetLang =
  | "curl"
  | "curl-ps"
  | "fetch"
  | "axios"
  | "python"
  | "httpx"
  | "go"
  | "rust"
  | "httpie";

export function toSnippet(tab: DraftTab, lang: SnippetLang, options?: SnippetOptions): string {
  const { url, headers, body, binaryMeta, formRows, route, routeLabel } = buildSnippetParts(
    tab,
    options,
  );
  const compact = Boolean(options?.compact);
  const verbose = Boolean(options?.verbose);
  const timeoutSec = Math.max(1, Math.round(tab.data.timeout_seconds || 30));
  const includeTimeout = Boolean(options?.includeTimeout);
  const includeProxy = Boolean(options?.includeProxy);
  const originSuffix = route.inherited ? " (inherited from collection)" : "";
  const routeKind = route.mode === "target" ? "Tunnel Target" : "SSH Tunnel";
  const proxyCommentPrefix =
    lang === "fetch" || lang === "axios" || lang === "go" || lang === "rust" ? "//" : "#";
  const proxyComment = includeProxy
    ? route.mode === "direct"
      ? `${proxyCommentPrefix} No proxy (Direct egress)`
      : `${proxyCommentPrefix} Proxy / ${routeKind}: ${routeLabel}${originSuffix}${
          lang === "fetch" ? " (configure via undici ProxyAgent or HTTPS_PROXY)" : ""
        }`
    : "";
  const withComment = (code: string) => (proxyComment ? `${proxyComment}\n${code}` : code);
  const useProxy = includeProxy && route.mode !== "direct";

  if (lang === "curl") {
    const quote = sq;
    const parts: string[] = [];
    const leadFlags = [
      verbose ? "-v" : "",
      tab.data.follow_redirects ? "--location" : "",
      !tab.data.tls_verify ? "--insecure" : "",
      useProxy ? `--proxy ${quote("socks5h://127.0.0.1:1080")}` : "",
      includeTimeout ? `--max-time ${timeoutSec}` : "",
    ].filter(Boolean);
    const urlToken = url ? quote(url) : "''";
    parts.push(
      `curl -X ${tab.method} ${urlToken}`,
      ...headers.map((h) => `-H ${quote(`${h.name}: ${h.value}`)}`),
    );
    if (body) parts.push(`--data-raw ${quote(body)}`);
    if (binaryMeta) {
      const fileRef = binaryMeta.src || binaryMeta.filename || "file.bin";
      parts.push(`--data-binary ${quote(`@${fileRef}`)}`);
    }
    for (const r of formRows) {
      if (r.type === "file") {
        const fileRef = r.src || r.value || "file";
        parts.push(`-F ${quote(`${r.key}=@${fileRef}`)}`);
      } else {
        parts.push(`-F ${quote(`${r.key}=${r.value}`)}`);
      }
    }
    parts.push(...leadFlags);
    return withComment(compact ? parts.join(" ") : parts.join(" \\\n  "));
  }

  if (lang === "curl-ps") {
    const parts: string[] = [`curl.exe -X ${tab.method} ${pq(url || "")}`];
    for (const h of headers) parts.push(`-H ${pq(`${h.name}: ${h.value}`)}`);
    if (body) parts.push(`--data-raw ${pq(body)}`);
    if (binaryMeta) {
      const fileRef = binaryMeta.src || binaryMeta.filename || "file.bin";
      parts.push(`--data-binary ${pq(`@${fileRef}`)}`);
    }
    for (const r of formRows) {
      if (r.type === "file") {
        const fileRef = r.src || r.value || "file";
        parts.push(`-F ${pq(`${r.key}=@${fileRef}`)}`);
      } else {
        parts.push(`-F ${pq(`${r.key}=${r.value}`)}`);
      }
    }
    if (verbose) parts.push("-v");
    if (!tab.data.tls_verify) parts.push("--insecure");
    if (tab.data.follow_redirects) parts.push("--location");
    if (useProxy) parts.push(`--proxy ${pq("socks5h://127.0.0.1:1080")}`);
    if (includeTimeout) parts.push(`--max-time ${timeoutSec}`);
    return withComment(compact ? parts.join(" ") : parts.join(" `\n  "));
  }

  if (lang === "fetch") {
    const lines = [
      `const response = await fetch(${JSON.stringify(url)}, {`,
      `  method: ${JSON.stringify(tab.method)},`,
    ];
    if (headers.length) {
      lines.push("  headers: {");
      for (const h of headers)
        lines.push(`    ${JSON.stringify(h.name)}: ${JSON.stringify(h.value)},`);
      lines.push("  },");
    }
    if (body) lines.push(`  body: ${JSON.stringify(body)},`);
    if (binaryMeta) lines.push(`  body: fileBlob, // ${binaryMeta.filename || "binary file"}`);
    if (formRows.length) lines.push("  body: form,");
    if (!tab.data.follow_redirects) lines.push('  redirect: "manual",');
    if (includeTimeout) lines.push(`  signal: AbortSignal.timeout(${timeoutSec * 1000}),`);
    lines.push("});", "const data = await response.text();");
    if (formRows.length) {
      lines.unshift(
        "const form = new FormData();",
        ...formRows.map((r) =>
          r.type === "file"
            ? `form.append(${JSON.stringify(r.key)}, fileInput.files[0], ${JSON.stringify(r.src || r.value || "file")});`
            : `form.append(${JSON.stringify(r.key)}, ${JSON.stringify(r.value)});`,
        ),
        "",
      );
    }
    return withComment(lines.join("\n"));
  }
  if (lang === "python") {
    const lines = [
      "import requests",
      "",
      "response = requests.request(",
      `    ${JSON.stringify(tab.method)},`,
      `    ${JSON.stringify(url)},`,
    ];
    if (headers.length) {
      lines.push("    headers={");
      for (const h of headers)
        lines.push(`        ${JSON.stringify(h.name)}: ${JSON.stringify(h.value)},`);
      lines.push("    },");
    }
    if (body) lines.push(`    data=${JSON.stringify(body)},`);
    if (binaryMeta) {
      const fileRef = binaryMeta.src || binaryMeta.filename || "file.bin";
      lines.push(`    data=open(${JSON.stringify(fileRef)}, "rb"),`);
    }
    if (formRows.length)
      lines.push(
        `    files={${formRows
          .map((r) =>
            r.type === "file"
              ? `${JSON.stringify(r.key)}: open(${JSON.stringify(r.src || r.value || "file")}, "rb")`
              : `${JSON.stringify(r.key)}: (None, ${JSON.stringify(r.value)})`,
          )
          .join(", ")}},`,
      );
    if (!tab.data.tls_verify) lines.push("    verify=False,");
    if (useProxy)
      lines.push(
        '    proxies={"http": "socks5h://127.0.0.1:1080", "https": "socks5h://127.0.0.1:1080"},',
      );
    lines.push(
      `    allow_redirects=${tab.data.follow_redirects ? "True" : "False"},`,
      `    timeout=${timeoutSec},`,
      ")",
      "print(response.status_code, response.text)",
    );
    return withComment(lines.join("\n"));
  }
  if (lang === "axios") {
    const lines = [
      `import axios from "axios";`,
      "",
      ...(formRows.length
        ? [
            "const data = new FormData();",
            ...formRows.map((r) =>
              r.type === "file"
                ? `data.append(${JSON.stringify(r.key)}, fileBlob, ${JSON.stringify(r.src || r.value || "file")});`
                : `data.append(${JSON.stringify(r.key)}, ${JSON.stringify(r.value)});`,
            ),
            "",
          ]
        : []),
      "const response = await axios.request({",
      `  method: ${JSON.stringify(tab.method.toLowerCase())},`,
      `  url: ${JSON.stringify(url)},`,
    ];
    if (headers.length) {
      lines.push("  headers: {");
      for (const h of headers)
        lines.push(`    ${JSON.stringify(h.name)}: ${JSON.stringify(h.value)},`);
      lines.push("  },");
    }
    if (body) lines.push(`  data: ${JSON.stringify(body)},`);
    else if (binaryMeta)
      lines.push(`  data: fileBuffer, // ${binaryMeta.filename || "binary file"}`);
    else if (formRows.length) lines.push("  data,");
    if (!tab.data.follow_redirects) lines.push("  maxRedirects: 0,");
    if (includeTimeout) lines.push(`  timeout: ${timeoutSec * 1000},`);
    lines.push("});", "console.log(response.status, response.data);");
    return withComment(lines.join("\n"));
  }
  if (lang === "httpx") {
    const lines = [
      "import httpx",
      "",
      `with httpx.Client(follow_redirects=${tab.data.follow_redirects ? "True" : "False"}, verify=${tab.data.tls_verify ? "True" : "False"}, timeout=${timeoutSec}${useProxy ? ', proxy="socks5h://127.0.0.1:1080"' : ""}) as client:`,
      "    response = client.request(",
      `        ${JSON.stringify(tab.method)},`,
      `        ${JSON.stringify(url)},`,
    ];
    if (headers.length) {
      lines.push("        headers={");
      for (const h of headers)
        lines.push(`            ${JSON.stringify(h.name)}: ${JSON.stringify(h.value)},`);
      lines.push("        },");
    }
    if (body) lines.push(`        content=${JSON.stringify(body)},`);
    if (binaryMeta) {
      const fileRef = binaryMeta.src || binaryMeta.filename || "file.bin";
      lines.push(`        content=open(${JSON.stringify(fileRef)}, "rb").read(),`);
    }
    if (formRows.length)
      lines.push(
        `        files={${formRows
          .map((r) =>
            r.type === "file"
              ? `${JSON.stringify(r.key)}: open(${JSON.stringify(r.src || r.value || "file")}, "rb")`
              : `${JSON.stringify(r.key)}: (None, ${JSON.stringify(r.value)})`,
          )
          .join(", ")}},`,
      );
    lines.push("    )", "print(response.status_code, response.text)");
    return withComment(lines.join("\n"));
  }
  if (lang === "go") {
    const hasBody = Boolean(body);
    const imports = ['"fmt"', '"io"', '"net/http"'];
    if (hasBody) imports.push('"strings"');
    if (includeTimeout) imports.push('"time"');
    const lines = [
      "package main",
      "",
      "import (",
      ...imports.map((imp) => `\t${imp}`),
      ")",
      "",
      "func main() {",
      hasBody
        ? `\tbody := strings.NewReader(${JSON.stringify(body)})`
        : "\tvar body io.Reader",
      `\treq, err := http.NewRequest(${JSON.stringify(tab.method)}, ${JSON.stringify(url)}, body)`,
      "\tif err != nil {",
      "\t\tpanic(err)",
      "\t}",
      ...headers.map(
        (h) => `\treq.Header.Set(${JSON.stringify(h.name)}, ${JSON.stringify(h.value)})`,
      ),
      includeTimeout
        ? `\tclient := &http.Client{Timeout: ${timeoutSec} * time.Second}`
        : "\tclient := &http.Client{}",
      "\tresp, err := client.Do(req)",
      "\tif err != nil {",
      "\t\tpanic(err)",
      "\t}",
      "\tdefer resp.Body.Close()",
      "\tdata, _ := io.ReadAll(resp.Body)",
      '\tfmt.Println(resp.StatusCode, string(data))',
      "}",
    ];
    return withComment(lines.join("\n"));
  }
  if (lang === "rust") {
    const lines = [
      "use reqwest::blocking::Client;",
      ...(includeTimeout ? ["use std::time::Duration;"] : []),
      "",
      "fn main() -> Result<(), Box<dyn std::error::Error>> {",
      `    let client = Client::builder()${includeTimeout ? `.timeout(Duration::from_secs(${timeoutSec}))` : ""}${!tab.data.tls_verify ? ".danger_accept_invalid_certs(true)" : ""}.build()?;`,
      `    let response = client`,
      `        .request(${JSON.stringify(tab.method)}.parse()?, ${JSON.stringify(url)})`,
      ...headers.map(
        (h) => `        .header(${JSON.stringify(h.name)}, ${JSON.stringify(h.value)})`,
      ),
      ...(body ? [`        .body(${JSON.stringify(body)})`] : []),
      "        .send()?;",
      '    println!("{} {}", response.status(), response.text()?);',
      "    Ok(())",
      "}",
    ];
    return withComment(lines.join("\n"));
  }
  const parts = [
    `http ${verbose ? "--verbose " : ""}${tab.data.tls_verify ? "" : "--verify=no "}${tab.data.follow_redirects ? "--follow " : ""}${useProxy ? "--proxy=http:http://127.0.0.1:8080 --proxy=https:http://127.0.0.1:8080 " : ""}${includeTimeout ? `--timeout=${timeoutSec} ` : ""}${tab.method} ${sq(url)}`,
  ];
  for (const h of headers) parts.push(sq(`${h.name}:${h.value}`));
  if (body) return withComment(`printf %s ${sq(body)} | ${parts.join(" ")}`);
  return withComment(compact ? parts.join(" ") : parts.join(" \\\n  "));
}

// --- display helpers ---

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDuration(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(2)} s`;
}

export function statusVariant(status: number): "good" | "info" | "warn" | "bad" {
  if (status >= 200 && status < 300) return "good";
  if (status >= 300 && status < 400) return "info";
  if (status >= 400 && status < 500) return "warn";
  return "bad";
}

export const STATUS_TEXT: Record<ReturnType<typeof statusVariant>, string> = {
  good: "text-[#047857]",
  info: "text-[#1d4ed8]",
  warn: "text-[#b45309]",
  bad: "text-[#B42318]",
};

export interface EndpointSuggestion {
  id: string;
  url: string;
  method: HttpMethod;
  source: "history" | "collection";
  status?: number | null;
  errorCode?: string | null;
  durationMs?: number;
  createdAt?: number;
  requestName?: string;
  collectionName?: string;
}

export interface EndpointSuggestions {
  recent: EndpointSuggestion[];
  saved: EndpointSuggestion[];
}

const MAX_SUGGESTIONS_PER_GROUP = 30;
const LEGACY_RECENT_URLS_PREFIX = "tester_api_client_recent_urls_";

/**
 * Builds deduplicated endpoint suggestions directly from live history and saved collections.
 * Never reads stale localStorage caches or injects placeholder URLs, so deleting history
 * removes those endpoints immediately.
 */
export function buildEndpointSuggestions(
  history: HistoryEntry[] | null,
  details: Record<string, CollectionDetail | undefined>,
): EndpointSuggestions {
  const recent: EndpointSuggestion[] = [];
  const seenUrls = new Set<string>();

  for (const entry of history ?? []) {
    const url = entry.url?.trim();
    if (!url || seenUrls.has(url)) continue;
    seenUrls.add(url);
    recent.push({
      id: `history:${entry.id}`,
      url,
      method: entry.method,
      source: "history",
      status: entry.status,
      errorCode: entry.error_code,
      durationMs: entry.duration_ms,
      createdAt: entry.created_at,
    });
    if (recent.length >= MAX_SUGGESTIONS_PER_GROUP) break;
  }

  const saved: EndpointSuggestion[] = [];
  for (const detail of Object.values(details)) {
    if (!detail) continue;
    for (const req of detail.requests) {
      const url = req.url?.trim();
      if (!url || seenUrls.has(url)) continue;
      seenUrls.add(url);
      saved.push({
        id: `collection:${req.id}`,
        url,
        method: req.method,
        source: "collection",
        requestName: req.name,
        collectionName: detail.summary.name,
      });
      if (saved.length >= MAX_SUGGESTIONS_PER_GROUP) break;
    }
    if (saved.length >= MAX_SUGGESTIONS_PER_GROUP) break;
  }

  return { recent, saved };
}

/** Purge legacy localStorage recent-URL caches that previously survived history deletion. */
export function clearLegacyRecentUrlsCache(): void {
  try {
    if (typeof localStorage === "undefined") return;
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key?.startsWith(LEGACY_RECENT_URLS_PREFIX)) keysToRemove.push(key);
    }
    for (const key of keysToRemove) localStorage.removeItem(key);
  } catch {
    // ignore storage access errors
  }
}

export function relativeTime(ms: number): string {
  const diff = Date.now() - ms;
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return new Date(ms).toLocaleDateString();
}

export function contentTypeOf(headers: { name: string; value: string }[]): string {
  return headers.find((h) => h.name.toLowerCase() === "content-type")?.value.toLowerCase() ?? "";
}

export function looksLikeHtml(body: string): boolean {
  const trimmed = body.trimStart();
  if (!trimmed.startsWith("<")) return false;
  return /^<(?:!doctype\s+html|html|head|body|title|meta|h[1-6]|div|p|span|center|pre|script|style|svg)\b/i.test(
    trimmed,
  );
}

export function looksLikeXml(body: string): boolean {
  const trimmed = body.trimStart();
  if (!trimmed.startsWith("<")) return false;
  if (trimmed.startsWith("<?xml")) return true;
  return !looksLikeHtml(trimmed) && /^<[A-Za-z_][\w:.-]*[\s>]/.test(trimmed);
}

export function isValidJsonText(body: string): boolean {
  const trimmed = body.trim();
  if (!trimmed || (trimmed[0] !== "{" && trimmed[0] !== "[")) return false;
  try {
    JSON.parse(trimmed);
    return true;
  } catch {
    return false;
  }
}

export type BodyFormat = "json" | "html" | "xml" | "javascript" | "raw" | "hex" | "base64";

export function detectDefaultFormat(
  contentType: string,
  body: string,
  isBinary: boolean,
): BodyFormat {
  if (isBinary) return "base64";
  const ct = contentType.toLowerCase();
  const trimmed = body.trimStart();

  // Inspect actual body first so HTML/XML error pages (e.g. 502 Bad Gateway) are never misparsed as JSON
  if (trimmed) {
    if (looksLikeHtml(trimmed)) return "html";
    if (trimmed.startsWith("<?xml")) return "xml";
    if (isValidJsonText(trimmed)) return "json";
  }

  if (ct.includes("html")) return "html";
  if (ct.includes("xml")) return "xml";
  if (ct.includes("javascript") || ct.includes("ecmascript")) return "javascript";
  if (ct.includes("json")) {
    if (trimmed.startsWith("<")) return looksLikeXml(trimmed) ? "xml" : "html";
    if (!trimmed || isValidJsonText(trimmed)) return "json";
    return "raw";
  }
  if (trimmed.startsWith("<")) return looksLikeXml(trimmed) ? "xml" : "html";
  return "raw";
}

export function languageFor(contentType: string, body: string): string {
  const ct = contentType.toLowerCase();
  const trimmed = body.trimStart();
  // Never force JSON when the actual payload is HTML/XML (e.g. gateway 502 error page)
  if (trimmed && !isValidJsonText(trimmed)) {
    if (looksLikeHtml(trimmed)) return "html";
    if (ct.includes("xml") || trimmed.startsWith("<?xml")) return "xml";
  }
  if (ct.includes("json")) return trimmed && trimmed.startsWith("<") ? "html" : "json";
  if (ct.includes("html")) return "html";
  if (ct.includes("xml")) return "xml";
  if (ct.includes("javascript") || ct.includes("ecmascript")) return "javascript";
  if (ct.includes("css")) return "css";
  if (ct.includes("yaml")) return "yaml";
  const head = trimmed.slice(0, 1);
  if (head === "{" || head === "[") return isValidJsonText(trimmed) ? "json" : "plaintext";
  if (head === "<") return looksLikeXml(trimmed) ? "xml" : "html";
  return "plaintext";
}

const VAR_RE = /\{\{\s*(\$?[A-Za-z0-9_.-]+)\s*\}\}/g;

/** Generated by the server at send time, so they always resolve. */
export const DYNAMIC_VARIABLES: Record<string, string> = {
  $guid: "A random UUID",
  $timestamp: "Current Unix time in seconds",
  $isoTimestamp: "Current time as ISO 8601",
  $randomInt: "Random integer from 0 to 1000",
};

export type TextToken =
  | { kind: "text"; text: string }
  | { kind: "variable"; text: string; name: string; start: number; end: number };

/** Splits text into plain runs and `{{name}}` tokens, keeping offsets for hit-testing. */
export function variableTokens(text: string): TextToken[] {
  const out: TextToken[] = [];
  let last = 0;
  for (const m of text.matchAll(VAR_RE)) {
    const start = m.index!;
    if (start > last) out.push({ kind: "text", text: text.slice(last, start) });
    out.push({ kind: "variable", text: m[0], name: m[1]!, start, end: start + m[0].length });
    last = start + m[0].length;
  }
  if (last < text.length) out.push({ kind: "text", text: text.slice(last) });
  return out;
}

/** Applies script changes (`null` unsets) to a variable list, keeping order and flags. */
export function applyVariableChanges<T extends { key: string; value: string }>(
  rows: T[],
  changes: Record<string, string | null>,
  create: (key: string, value: string) => T,
): T[] {
  const remaining = new Map(Object.entries(changes));
  const out: T[] = [];
  for (const row of rows) {
    if (!remaining.has(row.key)) {
      out.push(row);
      continue;
    }
    const value = remaining.get(row.key)!;
    remaining.delete(row.key);
    if (value !== null) out.push({ ...row, value });
  }
  for (const [key, value] of remaining) if (value !== null) out.push(create(key, value));
  return out;
}

/** Applies pre-request script query changes (`null` removes) to a URL. */
export function applyQueryChanges(url: string, changes: Record<string, string | null>): string {
  const keys = Object.keys(changes);
  if (!keys.length) return url;
  const enc = (s: string) => encodeURIComponent(s).replace(/%7B/gi, "{").replace(/%7D/gi, "}");
  const params = parseQuery(url).filter((p) => !(p.key in changes) || changes[p.key] !== null);
  for (const key of keys) {
    const value = changes[key];
    if (value === null || value === undefined) continue;
    const existing = params.find((p) => p.key === key || p.key === enc(key));
    if (existing) existing.value = enc(value);
    else params.push({ key: enc(key), value: enc(value), enabled: true });
  }
  return urlWithParams(url, params);
}

/** Applies pre-request script header mutations (`null` removes) cleanly. */
export function applyHeaderChanges(
  headers: HeaderItem[],
  changes: Record<string, string | null> | undefined,
): HeaderItem[] {
  if (!changes || Object.keys(changes).length === 0) return headers;
  const updated = [...headers];
  for (const [name, value] of Object.entries(changes)) {
    const index = updated.findIndex((h) => h.name.toLowerCase() === name.toLowerCase());
    if (value === null) {
      if (index >= 0) updated.splice(index, 1);
    } else if (index >= 0) {
      updated[index] = { ...updated[index]!, value, enabled: true };
    } else {
      updated.push({ name, value, enabled: true });
    }
  }
  return updated;
}

const DANGEROUS_COOKIE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export interface StoredCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  hostOnly: boolean;
  secure: boolean;
}

function defaultCookiePath(requestPath: string): string {
  if (!requestPath || !requestPath.startsWith("/") || requestPath === "/") return "/";
  const idx = requestPath.lastIndexOf("/");
  return idx > 0 ? requestPath.slice(0, idx) : "/";
}

function isIpLiteral(host: string): boolean {
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(":");
}

function cookieDomainMatches(host: string, domain: string, hostOnly: boolean): boolean {
  const h = host.toLowerCase();
  const d = domain.toLowerCase();
  if (h === d) return true;
  if (hostOnly || isIpLiteral(h)) return false;
  return h.endsWith(`.${d}`);
}

function cookiePathMatches(reqPath: string, cookiePath: string): boolean {
  if (reqPath === cookiePath) return true;
  if (reqPath.startsWith(cookiePath)) {
    if (cookiePath.endsWith("/")) return true;
    return reqPath[cookiePath.length] === "/";
  }
  return false;
}

/** Resolves `{{var}}` tokens and parses a URL into `{ host, path, isHttps }` for cookie matching. */
export function parseUrlForCookies(
  rawUrl: string,
  variables: Record<string, string> = {},
): { host: string; path: string; isHttps: boolean } | null {
  let resolved = rawUrl.trim();
  if (!resolved) return null;
  if (resolved.includes("{{")) {
    resolved = resolved.replace(VAR_RE, (full, name: string) =>
      Object.hasOwn(variables, name) ? variables[name]! : full,
    );
  }
  if (resolved.includes("{{")) return null;
  if (!/^[a-zA-Z][a-zA-Z\d+.-]*:\/\//.test(resolved)) {
    resolved = `https://${resolved}`;
  }
  try {
    const parsed = new URL(resolved);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return {
      host: parsed.hostname.toLowerCase(),
      path: parsed.pathname || "/",
      isHttps: parsed.protocol === "https:",
    };
  } catch {
    return null;
  }
}

/** Stores or expires `Set-Cookie` headers from a response in a domain/path-scoped cookie jar. */
export function storeResponseCookies(
  jar: StoredCookie[],
  headers: ResponseHeader[],
  requestUrl: string,
  variables: Record<string, string> = {},
): StoredCookie[] {
  const target = parseUrlForCookies(requestUrl, variables);
  if (!target) return jar;
  const setCookieHeaders = headers.filter((h) => h.name.toLowerCase() === "set-cookie");
  if (setCookieHeaders.length === 0) return jar;

  const next = [...jar];
  const nowMs = Date.now();
  for (const h of setCookieHeaders) {
    const parts = h.value.split(";").map((p) => p.trim());
    const first = parts[0] ?? "";
    const eq = first.indexOf("=");
    if (eq <= 0) continue;
    const name = first.slice(0, eq).trim();
    const value = first.slice(eq + 1).trim();
    if (!name || DANGEROUS_COOKIE_KEYS.has(name)) continue;

    let domain = target.host;
    let hostOnly = true;
    let path = defaultCookiePath(target.path);
    let secure = false;
    let expired = false;
    let hasMaxAge = false;
    let invalidDomain = false;

    for (const attr of parts.slice(1)) {
      if (!attr) continue;
      const attrEq = attr.indexOf("=");
      if (attrEq > 0) {
        const ak = attr.slice(0, attrEq).trim().toLowerCase();
        const av = attr.slice(attrEq + 1).trim();
        if (ak === "domain" && av) {
          const cand = av.replace(/^\.+/, "").toLowerCase();
          if (!cookieDomainMatches(target.host, cand, false)) {
            invalidDomain = true;
            break;
          }
          domain = cand;
          hostOnly = false;
        } else if (ak === "path" && av.startsWith("/")) {
          path = av;
        } else if (ak === "max-age") {
          const maxAge = Number.parseInt(av, 10);
          if (!Number.isNaN(maxAge)) {
            hasMaxAge = true;
            if (maxAge <= 0) expired = true;
          }
        } else if (ak === "expires" && !hasMaxAge) {
          const ts = Date.parse(av);
          if (!Number.isNaN(ts) && ts <= nowMs) expired = true;
        }
      } else if (attr.toLowerCase() === "secure") {
        secure = true;
      }
    }
    if (invalidDomain) continue;

    const existingIdx = next.findIndex(
      (c) => c.domain === domain && c.path === path && c.name === name,
    );
    if (expired) {
      if (existingIdx >= 0) next.splice(existingIdx, 1);
    } else {
      const entry: StoredCookie = { name, value, domain, path, hostOnly, secure };
      if (existingIdx >= 0) next[existingIdx] = entry;
      else next.push(entry);
    }
  }
  return next;
}

/** Applies `pm.cookies.jar()` mutations (`null` deletes) to the persistent cookie jar. */
export function applyCookieJarUpdates(
  jar: StoredCookie[],
  changes: Record<string, string | null> | undefined,
  requestUrl: string,
  variables: Record<string, string> = {},
): StoredCookie[] {
  if (!changes || Object.keys(changes).length === 0) return jar;
  const target = parseUrlForCookies(requestUrl, variables);
  if (!target) return jar;
  const next = [...jar];
  for (const [name, value] of Object.entries(changes)) {
    if (!name || DANGEROUS_COOKIE_KEYS.has(name)) continue;
    if (value === null) {
      for (let i = next.length - 1; i >= 0; i -= 1) {
        const c = next[i]!;
        if (
          c.name === name &&
          cookieDomainMatches(target.host, c.domain, c.hostOnly) &&
          cookiePathMatches(target.path, c.path)
        ) {
          next.splice(i, 1);
        }
      }
    } else {
      const existingIdx = next.findIndex(
        (c) => c.domain === target.host && c.path === "/" && c.name === name,
      );
      const entry: StoredCookie = {
        name,
        value,
        domain: target.host,
        path: "/",
        hostOnly: true,
        secure: target.isHttps,
      };
      if (existingIdx >= 0) next[existingIdx] = entry;
      else next.push(entry);
    }
  }
  return next;
}

/** Returns cookies from `jar` matching the request URL (`name -> value`), sorted by specificity. */
export function getMatchingCookies(
  jar: StoredCookie[],
  requestUrl: string,
  variables: Record<string, string> = {},
): Record<string, string> {
  const out: Record<string, string> = Object.create(null) as Record<string, string>;
  if (jar.length === 0) return out;
  const target = parseUrlForCookies(requestUrl, variables);
  if (!target) return out;
  const matches = jar
    .filter(
      (c) =>
        cookieDomainMatches(target.host, c.domain, c.hostOnly) &&
        cookiePathMatches(target.path, c.path) &&
        (!c.secure || target.isHttps),
    )
    .sort((a, b) => a.path.length - b.path.length);
  for (const c of matches) {
    if (!DANGEROUS_COOKIE_KEYS.has(c.name)) out[c.name] = c.value;
  }
  return out;
}

/** Merges jar cookies as the base, preserving explicit `Cookie` header entries on top. */
export function mergeCookieJarIntoHeaders(
  headers: HeaderItem[],
  jarCookies: Record<string, string>,
): HeaderItem[] {
  const entries = Object.entries(jarCookies);
  if (entries.length === 0) return headers;
  const updated = [...headers];
  const idx = updated.findIndex((h) => h.enabled && h.name.toLowerCase() === "cookie");
  const merged = new Map<string, string>(entries);
  if (idx >= 0) {
    for (const part of updated[idx]!.value.split(";")) {
      const eq = part.indexOf("=");
      if (eq > 0) merged.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
    }
  }
  const serialized = [...merged.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  if (!serialized) return headers;
  if (idx >= 0) updated[idx] = { ...updated[idx]!, value: serialized, enabled: true };
  else updated.push({ name: "Cookie", value: serialized, enabled: true });
  return updated;
}

/** Merges `pm.cookies` pre-request mutations into the outgoing `Cookie` header. */
export function applyCookieChangesToHeaders(
  headers: HeaderItem[],
  cookieChanges: Record<string, string | null> | undefined,
): HeaderItem[] {
  if (!cookieChanges || Object.keys(cookieChanges).length === 0) return headers;
  const updated = [...headers];
  const idx = updated.findIndex((h) => h.enabled && h.name.toLowerCase() === "cookie");
  const jar = new Map<string, string>();
  if (idx >= 0) {
    for (const part of updated[idx]!.value.split(";")) {
      const eq = part.indexOf("=");
      if (eq > 0) jar.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
    }
  }
  for (const [k, v] of Object.entries(cookieChanges)) {
    if (v === null) jar.delete(k);
    else jar.set(k, v);
  }
  const serialized = [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  if (!serialized) {
    if (idx >= 0) updated.splice(idx, 1);
  } else if (idx >= 0) {
    updated[idx] = { ...updated[idx]!, value: serialized, enabled: true };
  } else {
    updated.push({ name: "Cookie", value: serialized, enabled: true });
  }
  return updated;
}

/** Applies all pre-request script mutations (`method`, `url`, `query`, `headers`, `cookies`, `body`). */
export function applyPreScriptToExecuteInput(
  input: ExecuteInput,
  script: ScriptOutput,
): ExecuteInput {
  let method = input.method;
  if (script.method && HTTP_METHODS.includes(script.method as HttpMethod)) {
    method = script.method as HttpMethod;
  }
  const baseUrl = script.url !== undefined ? script.url : input.url;
  const url = applyQueryChanges(baseUrl, script.query ?? {});
  let headers = applyHeaderChanges(input.headers, script.headers);
  headers = applyCookieChangesToHeaders(headers, script.cookies);
  const body_type = script.body ? (script.body.body_type as BodyType) : input.body_type;
  const body_content = script.body ? script.body.body_content : input.body_content;
  return { ...input, method, url, headers, body_type, body_content };
}

/** Extracts `name=value` cookies from HTTP `Set-Cookie` response headers. */
export function extractResponseCookies(headers: ResponseHeader[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const h of headers) {
    if (h.name.toLowerCase() !== "set-cookie") continue;
    const semi = h.value.indexOf(";");
    const pair = semi >= 0 ? h.value.slice(0, semi) : h.value;
    const eq = pair.indexOf("=");
    if (eq > 0) {
      const name = pair.slice(0, eq).trim();
      const val = pair.slice(eq + 1).trim();
      if (name && name !== "__proto__" && name !== "constructor" && name !== "prototype") {
        out[name] = val;
      }
    }
  }
  return out;
}

export interface SendRequestBridgeOptions {
  getCookies?: (url: string) => Record<string, string>;
  onResponseCookies?: (url: string, headers: ResponseHeader[]) => void;
}

/** Creates a `pm.sendRequest` bridge backed by the API client transport (with active env/tunnel context). */
export function createSendRequestBridge(
  sendFn: (input: ExecuteInput, signal: AbortSignal) => Promise<ExecuteResponse>,
  signal: AbortSignal,
  defaults: Partial<ExecuteInput> = {},
  cookieHooks?: SendRequestBridgeOptions,
): SendRequestHandler {
  return async (req: ScriptSendRequestInput): Promise<ScriptResponseInfo> => {
    const method = (
      HTTP_METHODS.includes(req.method as HttpMethod) ? req.method : "GET"
    ) as HttpMethod;
    const bodyType = (
      req.bodyType &&
      ["none", "json", "raw", "x-www-form-urlencoded", "form-data", "binary"].includes(req.bodyType)
        ? req.bodyType
        : req.body !== null
          ? "raw"
          : "none"
    ) as BodyType;

    let reqHeaders = req.headers.map(([name, value]: [string, string]) => ({
      name,
      value,
      enabled: true,
    }));
    if (cookieHooks?.getCookies) {
      reqHeaders = mergeCookieJarIntoHeaders(reqHeaders, cookieHooks.getCookies(req.url));
    }

    const payload: ExecuteInput = {
      method,
      url: req.url,
      headers: reqHeaders,
      params: [],
      auth: { type: "none" },
      body_type: bodyType,
      body_content: req.body,
      timeout_seconds: defaults.timeout_seconds ?? 30,
      follow_redirects: defaults.follow_redirects ?? true,
      tls_verify: defaults.tls_verify ?? true,
      environment_id: defaults.environment_id ?? null,
      variables: defaults.variables,
      tunnel_target_id: defaults.tunnel_target_id ?? null,
      tunnel_id: defaults.tunnel_id ?? null,
      collection_id: defaults.collection_id ?? null,
      request_id: null,
    };

    try {
      const res = await sendFn(payload, signal);
      cookieHooks?.onResponseCookies?.(res.url || req.url, res.headers);
      return {
        status: res.status,
        statusText: res.status_text || "",
        headers: res.headers.map((h) => [h.name, h.value]),
        body: res.body,
        bodyTruncated: false,
        responseTimeMs: res.duration_ms,
        sizeBytes: res.size_bytes,
      };
    } catch (err) {
      if (err instanceof ApiError && err.details) {
        cookieHooks?.onResponseCookies?.(req.url, err.details.headers ?? []);
        return {
          status: err.status,
          statusText: err.details.statusText || err.code,
          headers: (err.details.headers ?? []).map((h) => [h.name, h.value] as [string, string]),
          body: err.details.body ?? err.message,
          bodyTruncated: false,
          responseTimeMs: 0,
          sizeBytes: new TextEncoder().encode(err.details.body ?? "").length,
        };
      }
      throw err;
    }
  };
}

export function unresolvedVariables(texts: string[], known: Set<string>): string[] {
  const missing = new Set<string>();
  for (const text of texts) {
    if (!text?.includes("{{")) continue;
    for (const m of text.matchAll(VAR_RE)) {
      const name = m[1]!;
      if (!name.startsWith("$") && !known.has(name)) missing.add(name);
    }
  }
  return [...missing];
}

/**
 * Pretty-prints JSON even when unquoted `{{variable}}` placeholders or trailing commas are present.
 */
export function formatJsonWithTemplates(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    const placeholders: string[] = [];
    let masked = "";
    let inString = false;
    let escaped = false;
    for (let i = 0; i < trimmed.length; i += 1) {
      const ch = trimmed[i]!;
      if (inString) {
        masked += ch;
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
        masked += ch;
        continue;
      }
      if (ch === "/" && trimmed[i + 1] === "/") {
        while (i < trimmed.length && trimmed[i] !== "\n") i += 1;
        continue;
      }
      if (ch === "{" && trimmed[i + 1] === "{") {
        const end = trimmed.indexOf("}}", i + 2);
        if (end !== -1) {
          const token = trimmed.slice(i, end + 2);
          const idx = placeholders.length;
          placeholders.push(token);
          masked += `"__TPL_VAR_${idx}__"`;
          i = end + 1;
          continue;
        }
      }
      masked += ch;
    }
    const cleaned = masked.replace(/,(\s*[}\]])/g, "$1");
    const parsed = JSON.parse(cleaned) as unknown;
    let formatted = JSON.stringify(parsed, null, 2);
    for (let idx = 0; idx < placeholders.length; idx += 1) {
      formatted = formatted.replace(`"__TPL_VAR_${idx}__"`, placeholders[idx]!);
    }
    return formatted;
  }
}

/** Pretty-prints HTML/XML markup with 2-space tag indentation. */
export function prettyFormatMarkup(markup: string): string {
  const trimmed = markup.trim();
  if (!trimmed || trimmed.length > 512 * 1024) return markup;
  const tokens = trimmed.replace(/>\s*</g, ">\n<").split("\n");
  const lines: string[] = [];
  let indent = 0;
  for (const raw of tokens) {
    const line = raw.trim();
    if (!line) continue;
    if (/^<\/[^>]+>/.test(line)) {
      indent = Math.max(0, indent - 1);
    }
    lines.push(`${"  ".repeat(indent)}${line}`);
    if (
      /^<[^!?/][^>]*>$/.test(line) &&
      !/\/>$/.test(line) &&
      !/^<(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)\b/i.test(line) &&
      !/<\/[^>]+>$/.test(line)
    ) {
      indent += 1;
    }
  }
  return lines.join("\n");
}

export type ToolbarRoutingVisibility = "active" | "always" | "hidden";

export const TOOLBAR_ROUTING_KEY = "api_client_toolbar_routing";
const TOOLBAR_ROUTING_EVENT = "api-client:toolbar-routing-change";

export function loadToolbarRoutingVisibility(): ToolbarRoutingVisibility {
  try {
    const raw = localStorage.getItem(TOOLBAR_ROUTING_KEY);
    if (raw === "active" || raw === "always" || raw === "hidden") return raw;
  } catch {
    // ignore storage failures
  }
  return "active";
}

export function saveToolbarRoutingVisibility(value: ToolbarRoutingVisibility): void {
  try {
    localStorage.setItem(TOOLBAR_ROUTING_KEY, value);
    window.dispatchEvent(new CustomEvent(TOOLBAR_ROUTING_EVENT, { detail: value }));
  } catch {
    // ignore storage failures
  }
}

export function subscribeToolbarRoutingVisibility(cb: () => void): () => void {
  const onCustom = () => cb();
  const onStorage = (e: StorageEvent) => {
    if (e.key === TOOLBAR_ROUTING_KEY) cb();
  };
  window.addEventListener(TOOLBAR_ROUTING_EVENT, onCustom);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(TOOLBAR_ROUTING_EVENT, onCustom);
    window.removeEventListener("storage", onStorage);
  };
}

export function routeConfigToValue(route?: RouteConfig | null): string {
  if (!route) return "direct";
  if (route.mode === "target" && route.tunnel_target_id) return `target:${route.tunnel_target_id}`;
  if (route.mode === "tunnel" && route.tunnel_id) return `tunnel:${route.tunnel_id}`;
  return "direct";
}

export function valueToRouteConfig(value: string): RouteConfig {
  if (value.startsWith("target:")) {
    return { mode: "target", tunnel_target_id: value.slice(7), tunnel_id: null };
  }
  if (value.startsWith("tunnel:")) {
    return { mode: "tunnel", tunnel_id: value.slice(7), tunnel_target_id: null };
  }
  return { mode: "direct", tunnel_id: null, tunnel_target_id: null };
}

export function valueToRequestRoutePatch(value: string): Partial<RequestData> {
  if (value === "inherit") {
    return { route_mode: "inherit", tunnel_id: null, tunnel_target_id: null };
  }
  if (value.startsWith("target:")) {
    return { route_mode: "target", tunnel_target_id: value.slice(7), tunnel_id: null };
  }
  if (value.startsWith("tunnel:")) {
    return { route_mode: "tunnel", tunnel_id: value.slice(7), tunnel_target_id: null };
  }
  return { route_mode: "direct", tunnel_id: null, tunnel_target_id: null };
}

export interface ResolvedRoute {
  /** Select value representing the request's own setting (`inherit`, `direct`, `tunnel:...`, `target:...`). */
  selected: string;
  /** Effective route used when sending (`direct`, `tunnel:...`, `target:...`). */
  value: string;
  mode: "direct" | "tunnel" | "target";
  tunnel_id: string | null;
  tunnel_target_id: string | null;
  inherited: boolean;
}

export function resolveEffectiveRoute(
  data: Pick<RequestData, "route_mode" | "tunnel_id" | "tunnel_target_id">,
  collectionContent?: Pick<CollectionContent, "route"> | null,
): ResolvedRoute {
  if (data.tunnel_target_id) {
    return {
      selected: `target:${data.tunnel_target_id}`,
      value: `target:${data.tunnel_target_id}`,
      mode: "target",
      tunnel_id: null,
      tunnel_target_id: data.tunnel_target_id,
      inherited: false,
    };
  }
  if (data.tunnel_id) {
    return {
      selected: `tunnel:${data.tunnel_id}`,
      value: `tunnel:${data.tunnel_id}`,
      mode: "tunnel",
      tunnel_id: data.tunnel_id,
      tunnel_target_id: null,
      inherited: false,
    };
  }
  if (data.route_mode === "direct") {
    return {
      selected: "direct",
      value: "direct",
      mode: "direct",
      tunnel_id: null,
      tunnel_target_id: null,
      inherited: false,
    };
  }
  const colRoute = collectionContent?.route;
  if (colRoute?.mode === "target" && colRoute.tunnel_target_id) {
    return {
      selected: "inherit",
      value: `target:${colRoute.tunnel_target_id}`,
      mode: "target",
      tunnel_id: null,
      tunnel_target_id: colRoute.tunnel_target_id,
      inherited: true,
    };
  }
  if (colRoute?.mode === "tunnel" && colRoute.tunnel_id) {
    return {
      selected: "inherit",
      value: `tunnel:${colRoute.tunnel_id}`,
      mode: "tunnel",
      tunnel_id: colRoute.tunnel_id,
      tunnel_target_id: null,
      inherited: true,
    };
  }
  return {
    selected: "inherit",
    value: "direct",
    mode: "direct",
    tunnel_id: null,
    tunnel_target_id: null,
    inherited: Boolean(collectionContent),
  };
}
