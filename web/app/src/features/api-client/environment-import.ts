import type { EnvironmentVariable } from "./api";

export interface ParsedEnvironment {
  name: string;
  variables: EnvironmentVariable[];
}

/** Mirrors the server's environment limits so an import never produces a request it will reject. */
export const ENV_IMPORT_LIMITS = {
  environments: 50,
  variables: 1000,
  keyChars: 256,
  valueChars: 64 * 1024,
  nameChars: 80,
} as const;

const SECRET_KEY =
  /pass(word|wd)?|secret|token|api[-_.]?key|private|credential|auth|session|cookie|signature|bearer|jwt|client[-_.]?secret/i;
const DANGEROUS_KEYS = new Set(["__proto__", "prototype", "constructor"]);

export function looksSecret(key: string): boolean {
  return SECRET_KEY.test(key);
}

type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const stringify = (value: unknown): string => {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
};

function cleanName(name: unknown, fallback: string): string {
  const text = typeof name === "string" ? name.trim() : "";
  return (text || fallback).slice(0, ENV_IMPORT_LIMITS.nameChars);
}

/** Drops unusable keys, de-duplicates (last wins), clips values and caps the count. */
export function normalizeVariables(
  raw: { key: unknown; value: unknown; enabled?: unknown; secret?: unknown }[],
): EnvironmentVariable[] {
  const byKey = new Map<string, EnvironmentVariable>();
  for (const item of raw) {
    const key = typeof item.key === "string" ? item.key.trim() : "";
    if (!key || key.length > ENV_IMPORT_LIMITS.keyChars || DANGEROUS_KEYS.has(key)) continue;
    if (/[{}\s]/.test(key)) continue;
    const value = stringify(item.value).slice(0, ENV_IMPORT_LIMITS.valueChars);
    byKey.delete(key);
    byKey.set(key, {
      key,
      value,
      enabled: item.enabled !== false,
      secret: item.secret === true || looksSecret(key),
    });
    if (byKey.size >= ENV_IMPORT_LIMITS.variables) break;
  }
  return [...byKey.values()];
}

function fromPostman(json: Json): ParsedEnvironment {
  const scope =
    json._postman_variable_scope === "globals" ? "Postman globals" : "Postman environment";
  return {
    name: cleanName(json.name, scope),
    variables: normalizeVariables(
      (json.values as unknown[]).filter(isRecord).map((v) => ({
        key: v.key,
        value: v.value,
        enabled: v.enabled !== false,
        secret: v.type === "secret",
      })),
    ),
  };
}

function fromObject(name: string, data: Json, secret = false): ParsedEnvironment {
  return {
    name,
    variables: normalizeVariables(
      Object.entries(data).map(([key, value]) => ({ key, value, secret })),
    ),
  };
}

/** Insomnia v4 export: base environments plus sub-environments. */
function fromInsomnia(resources: unknown[]): ParsedEnvironment[] {
  return resources
    .filter(isRecord)
    .filter((r) => r._type === "environment" && isRecord(r.data))
    .map((r) =>
      fromObject(cleanName(r.name, "Insomnia environment"), r.data as Json, r.isPrivate === true),
    )
    .filter((env) => env.variables.length > 0);
}

/** Hoppscotch: `{ name, variables: [{ key, value, secret? }] }`, alone or in an array. */
function fromHoppscotch(item: Json): ParsedEnvironment {
  return {
    name: cleanName(item.name, "Hoppscotch environment"),
    variables: normalizeVariables(
      (item.variables as unknown[]).filter(isRecord).map((v) => ({
        key: v.key ?? v.name,
        value: v.value ?? v.initialValue ?? v.currentValue,
        enabled: v.enabled !== false && v.active !== false,
        secret: v.secret === true,
      })),
    ),
  };
}

function isPostmanEnvironment(json: Json): boolean {
  return (
    Array.isArray(json.values) &&
    (json._postman_variable_scope === "environment" ||
      json._postman_variable_scope === "globals" ||
      typeof json.name === "string")
  );
}

function fromJson(json: unknown, fallbackName: string): ParsedEnvironment[] {
  if (Array.isArray(json)) {
    return json.filter(isRecord).flatMap((item) => fromJson(item, fallbackName));
  }
  if (!isRecord(json)) throw new Error("The file does not contain an environment.");
  if (isPostmanEnvironment(json)) return [fromPostman(json)];
  if (Array.isArray(json.resources)) return fromInsomnia(json.resources);
  if (Array.isArray(json.variables)) return [fromHoppscotch(json)];
  if (json._type === "environment" && isRecord(json.data)) {
    return [fromObject(cleanName(json.name, fallbackName), json.data, json.isPrivate === true)];
  }
  if (Object.values(json).every((v) => v === null || typeof v !== "object")) {
    return [fromObject(fallbackName, json)];
  }
  throw new Error("Unrecognized environment format.");
}

/** `.env` syntax: `KEY=value`, `export KEY=value`, quotes, `#` comments. */
export function parseDotenv(text: string): { key: string; value: string }[] {
  const out: { key: string; value: string }[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*[=:]\s*(.*)$/.exec(line);
    if (!match) continue;
    const key = match[1]!;
    let value = match[2]!;
    const quote = value[0];
    if (quote === '"' || quote === "'" || quote === "`") {
      let body = value.slice(1);
      while (!body.includes(quote) && i + 1 < lines.length) body += `\n${lines[++i]}`;
      const end = body.indexOf(quote);
      value = end === -1 ? body : body.slice(0, end);
      if (quote === '"') value = value.replace(/\\n/g, "\n").replace(/\\"/g, '"');
    } else {
      value = value.replace(/\s+#.*$/, "").trim();
    }
    out.push({ key, value });
  }
  return out;
}

/** Parses any supported environment export. `fileName` names environments whose format has no name. */
export function parseEnvironmentFile(
  text: string,
  fileName = "Imported environment",
): ParsedEnvironment[] {
  const trimmed = text.trim();
  if (!trimmed) throw new Error("The file is empty.");
  const fallbackName = cleanName(
    fileName.replace(/\.(json|env|txt)$/i, ""),
    "Imported environment",
  );

  let envs: ParsedEnvironment[];
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    let json: unknown;
    try {
      json = JSON.parse(trimmed);
    } catch {
      throw new Error("The file is not valid JSON.");
    }
    envs = fromJson(json, fallbackName);
  } else {
    envs = [{ name: fallbackName, variables: normalizeVariables(parseDotenv(trimmed)) }];
  }

  envs = envs.slice(0, ENV_IMPORT_LIMITS.environments);
  if (!envs.length || envs.every((env) => env.variables.length === 0)) {
    throw new Error("No variables were found in the file.");
  }
  return envs;
}

/** Merge for "import into the current environment": incoming keys replace existing ones. */
export function mergeVariables(
  current: EnvironmentVariable[],
  incoming: EnvironmentVariable[],
): EnvironmentVariable[] {
  const byKey = new Map(current.map((v) => [v.key, v]));
  for (const v of incoming)
    byKey.set(v.key, { ...v, secret: v.secret || byKey.get(v.key)?.secret === true });
  return [...byKey.values()].slice(0, ENV_IMPORT_LIMITS.variables);
}
