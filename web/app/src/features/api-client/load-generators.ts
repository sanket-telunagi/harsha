import type { CollectionDetail, RequestDetail } from "./api";
import { parseBinaryMeta, parseFormRows } from "./model";

export type LoadScriptTarget = "k6" | "jmeter" | "loadrunner";
export type LoadScriptTab = "k6" | "payloads" | "jmeter" | "loadrunner";

export interface LoadScriptArtifact {
  filename: string;
  content: string;
  language: string;
}

export interface LoadScriptBundle {
  k6: LoadScriptArtifact;
  payloads: LoadScriptArtifact;
  jmeter: LoadScriptArtifact;
  loadrunner: LoadScriptArtifact;
}

function safeCComment(str: string): string {
  return str.replace(/\*\//g, "* /");
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function escapeCString(str: string): string {
  return str
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r/g, "")
    .replace(/\n/g, "\\n");
}

/**
 * Minifies JSON even when unquoted `{{variable}}` placeholders are present.
 * Falls back to a quote-aware whitespace stripper if `JSON.parse` throws.
 */
export function minifyJsonTemplate(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    return JSON.stringify(JSON.parse(trimmed));
  } catch {
    let out = "";
    let inString = false;
    let escaped = false;
    for (let i = 0; i < trimmed.length; i += 1) {
      const ch = trimmed[i]!;
      if (inString) {
        out += ch;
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
        out += ch;
        continue;
      }
      if (ch === "/" && trimmed[i + 1] === "/") {
        while (i < trimmed.length && trimmed[i] !== "\n") i += 1;
        continue;
      }
      if (/\s/.test(ch)) continue;
      out += ch;
    }
    return out;
  }
}

function encodeKeepTemplates(value: string): string {
  return encodeURIComponent(value).replace(/%7B%7B/gi, "{{").replace(/%7D%7D/gi, "}}");
}

export function minifyBody(bodyType: string, content: string | null | undefined): string {
  if (!content || bodyType === "none") return "";
  const trimmed = content.trim();
  if (!trimmed) return "";

  if (bodyType === "json" || (bodyType === "raw" && (trimmed.startsWith("{") || trimmed.startsWith("[")))) {
    return minifyJsonTemplate(trimmed);
  }
  if (bodyType === "x-www-form-urlencoded") {
    const rows = parseFormRows(content).filter((r) => r.enabled && r.key);
    if (!rows.length) return "";
    return rows.map((r) => `${encodeKeepTemplates(r.key)}=${encodeKeepTemplates(r.value)}`).join("&");
  }
  if (bodyType === "form-data") {
    const rows = parseFormRows(content).filter((r) => r.enabled && r.key);
    return JSON.stringify(
      Object.fromEntries(
        rows.map((r) => [r.key, r.type === "file" ? `@${r.src || r.value || "file"}` : r.value]),
      ),
    );
  }
  if (bodyType === "binary") {
    const meta = parseBinaryMeta(content);
    return meta?.filename || meta?.src || "[binary]";
  }
  if (trimmed.startsWith("<")) {
    return trimmed.replace(/>\s+</g, "><").replace(/\r?\n\s*/g, " ");
  }
  return trimmed.replace(/\r?\n+/g, "\n");
}

function extractJsonCorrelations(
  script: string | null | undefined,
): Array<{ paramName: string; jsonPath: string }> {
  if (!script?.trim()) return [];
  const results: Array<{ paramName: string; jsonPath: string }> = [];
  const seen = new Set<string>();
  const aliases = new Set<string>();

  for (const m of script.matchAll(
    /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:pm|pw)\.response\.(?:json\(\)|body)\s*;?/g,
  )) {
    aliases.add(m[1]!);
  }
  const localVars = new Map<string, string>();
  for (const m of script.matchAll(
    /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+|(?:pm|pw)\.response\.(?:json\(\)|body)(?:\.[A-Za-z_$][\w$]*)+)\s*;?/g,
  )) {
    const varName = m[1]!;
    const expr = m[2]!;
    const direct = /^(?:pm|pw)\.response\.(?:json\(\)|body)\.(.+)$/.exec(expr);
    if (direct) {
      localVars.set(varName, `$.${direct[1]}`);
    } else {
      const dot = expr.indexOf(".");
      if (dot > 0 && aliases.has(expr.slice(0, dot))) {
        localVars.set(varName, `$.${expr.slice(dot + 1)}`);
      }
    }
  }

  for (const m of script.matchAll(
    /(?:pm|pw|tester|insomnia)\.(?:environment|env|variables|collectionVariables|globals)\.set\(\s*(['"`])([^'"`]+)\1\s*,\s*([^)]+)\)/g,
  )) {
    const paramName = m[2]!.trim();
    const expr = m[3]!.trim();
    if (!paramName || seen.has(paramName)) continue;
    let jsonPath: string | null = null;
    const direct = /^(?:pm|pw)\.response\.(?:json\(\)|body)\.([A-Za-z0-9_$.[\]]+)$/.exec(expr);
    if (direct) {
      jsonPath = `$.${direct[1]}`;
    } else if (localVars.has(expr)) {
      jsonPath = localVars.get(expr)!;
    } else {
      const dot = expr.indexOf(".");
      if (dot > 0 && aliases.has(expr.slice(0, dot))) {
        const tail = expr.slice(dot + 1);
        if (/^[A-Za-z0-9_$.[\]]+$/.test(tail)) jsonPath = `$.${tail}`;
      }
    }
    if (jsonPath) {
      seen.add(paramName);
      results.push({ paramName, jsonPath });
    }
  }
  return results;
}

interface PollingSpec {
  isPolling: boolean;
  isInlineSubRequest: boolean;
  subRequestUrl: string | null;
  maxAttempts: number;
  delayMs: number;
  targetField: string;
  targetValue: string;
}

function detectPollingPattern(req: RequestDetail): PollingSpec {
  const post = req.data.post_request_script ?? "";
  const none: PollingSpec = {
    isPolling: false,
    isInlineSubRequest: false,
    subRequestUrl: null,
    maxAttempts: 1,
    delayMs: 1000,
    targetField: "status",
    targetValue: "COMPLETED",
  };
  if (!post.trim()) return none;

  const hasSetNextSelf =
    /(?:pm|pw)\.(?:execution\.)?setNextRequest\(\s*(['"`])([^'"`]+)\1\s*\)/.test(post);
  const subReqMatch = /await\s+(?:pm|pw)\.sendRequest\(\s*([`'"])([\s\S]*?)\1\s*\)/.exec(post);
  const hasLoop = /\b(?:for|while)\s*\(/.test(post) && Boolean(subReqMatch);
  if (!hasSetNextSelf && !hasLoop) return none;

  const maxMatch =
    /(?:maxAttempts|retries|maxRetries)\s*=\s*(\d+)/.exec(post) ??
    /for\s*\([^;]*;\s*\w+\s*<=?\s*(\d+)\s*;/.exec(post) ??
    /(?:attempt|retries|retry|count)\s*<=?\s*(\d+)/.exec(post);
  const delayMatch = /setTimeout\([^,]+,\s*(\d+)\s*\)/.exec(post);
  const targetMatch =
    /\.([A-Za-z_$][\w$]*)\s*(?:===|!==)\s*(['"`])([^'"`]+)\2/.exec(post) ??
    /(?:pm|pw)\.expect\([^)]*\.([A-Za-z_$][\w$]*)\)\.(?:to\.equal|toBe)\(\s*(['"`])([^'"`]+)\2\s*\)/.exec(
      post,
    ) ??
    /(?:pm|pw)\.expect\(\s*finalStatus\s*\)\.(?:to\.equal|toBe)\(\s*(['"`])([^'"`]+)\1\s*\)/.exec(
      post,
    );

  const subRequestUrl = subReqMatch
    ? subReqMatch[2]!.replace(/\$\{([^}]+)\}/g, (_m, expr: string) => {
        const clean = expr.trim();
        return `{{${clean}}}`;
      })
    : null;

  return {
    isPolling: true,
    isInlineSubRequest: Boolean(hasLoop && subRequestUrl),
    subRequestUrl,
    maxAttempts: Math.max(1, Math.min(50, Number(maxMatch?.[1] ?? 10) || 10)),
    delayMs: Math.max(200, Number(delayMatch?.[1] ?? 1000) || 1000),
    targetField: targetMatch && targetMatch.length === 4 ? targetMatch[1]! : "status",
    targetValue:
      targetMatch && targetMatch.length === 4
        ? targetMatch[3]!
        : targetMatch && targetMatch.length === 3
          ? targetMatch[2]!
          : "COMPLETED",
  };
}

function transpileScriptToK6(script: string | null | undefined): string {
  if (!script?.trim()) return "";
  return script
    .trim()
    .replace(
      /(?:pm|pw|tester|insomnia)\.(?:environment|env|variables|collectionVariables|globals)\.set\(/g,
      "setVar(vars, ",
    )
    .replace(
      /(?:pm|pw|tester|insomnia)\.(?:environment|env|variables|collectionVariables|globals)\.get\(\s*(['"`][^'"`]+['"`])\s*\)/g,
      "vars[$1]",
    )
    .replace(
      /(?:pm|pw|tester|insomnia)\.(?:environment|env|variables|collectionVariables|globals)\.unset\(\s*(['"`][^'"`]+['"`])\s*\)/g,
      "delete vars[$1]",
    )
    .replace(
      /(?:pm|pw)\.request\.headers\.(?:upsert|add)\(\s*\{\s*key:\s*(['"`][^'"`]+['"`])\s*,\s*value:\s*([^}]+)\}\s*\)\s*;?/g,
      "// pre-request header $1 resolved before send",
    )
    .replace(
      /await\s+new\s+Promise\(\s*(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*setTimeout\(\s*[A-Za-z_$][\w$]*\s*,\s*([^)]+)\)\s*\)/g,
      "sleep(($1) / 1000)",
    )
    .replace(
      /await\s+(?:pm|pw)\.sendRequest\(([^)]+)\)/g,
      "(() => { const sub = http.get(resolveVars($1, vars)); return { code: sub.status, json: () => sub.json(), text: () => sub.body }; })()",
    )
    .replace(/(?:pm|pw)\.execution\.(?:setNextRequest|skipRequest)\([^)]*\);?/g, "/* k6: $& */")
    .replace(/(?:pm|pw)\.setNextRequest\([^)]*\);?/g, "/* k6: $& */")
    .replace(
      /(?:pm|pw)\.test\(\s*(['"`][^'"`]+['"`])\s*,\s*\(\)\s*=>\s*\{\s*(?:pm|pw)\.expect\(([^)]+)\)\.(?:to\.equal|toBe)\(([^)]+)\);\s*\}\s*\)/g,
      "check(res, { [$1]: () => ($2) === ($3) })",
    )
    .replace(/(?:pm|pw)\.response\.json\(\)/g, "res.json()")
    .replace(/(?:pm|pw)\.response\.text\(\)/g, "res.body")
    .replace(/(?:pm|pw)\.response\.body/g, "res.json()")
    .replace(/(?:pm|pw)\.response\.(?:code|status)/g, "res.status");
}

function parseUrlParts(rawUrl: string): {
  protocol: string;
  host: string;
  port: string;
  path: string;
} {
  try {
    const u = new URL(rawUrl.startsWith("http") ? rawUrl : `https://${rawUrl}`);
    return {
      protocol: u.protocol.replace(":", ""),
      host: u.hostname,
      port: u.port,
      path: `${u.pathname}${u.search}`,
    };
  } catch {
    return { protocol: "https", host: "example.com", port: "", path: rawUrl || "/" };
  }
}

function resolveRequestWithAuth(req: RequestDetail): {
  url: string;
  headers: Record<string, string>;
} {
  const headers: Record<string, string> = Object.fromEntries(
    req.data.headers.filter((h) => h.enabled && h.name).map((h) => [h.name, h.value]),
  );
  let url = req.summary.url;
  const auth = req.data.auth;
  if (auth.type === "bearer" && auth.token) {
    headers["Authorization"] = `Bearer ${auth.token}`;
  } else if (auth.type === "basic" && (auth.username || auth.password)) {
    const encoded = btoa(`${auth.username ?? ""}:${auth.password ?? ""}`);
    headers["Authorization"] = `Basic ${encoded}`;
  } else if (auth.type === "api_key" && auth.key) {
    if (auth.add_to === "query") {
      const sep = url.includes("?") ? "&" : "?";
      url = `${url}${sep}${encodeURIComponent(auth.key)}=${encodeURIComponent(auth.value ?? "")}`;
    } else {
      headers[auth.key] = auth.value ?? "";
    }
  }
  return { url, headers };
}

function payloadKeyFor(req: RequestDetail, idx: number): string {
  const base = req.summary.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
  return `${idx + 1}_${base || "request"}`;
}

function k6PayloadTemplateEntry(req: RequestDetail): {
  kind: "none" | "raw" | "urlencoded" | "formdata" | "binary";
  expr: string;
  templateValue: unknown;
} {
  const { body_type, body_content } = req.data;
  if (body_type === "none" || !body_content) {
    return { kind: "none", expr: "null", templateValue: null };
  }
  if (body_type === "binary") {
    const meta = parseBinaryMeta(body_content);
    const filename = meta?.src || meta?.filename || "file.bin";
    return {
      kind: "binary",
      expr: JSON.stringify({ file: filename, mimeType: meta?.mime_type || "application/octet-stream" }),
      templateValue: { type: "binary", file: filename, mimeType: meta?.mime_type || "application/octet-stream" },
    };
  }
  if (body_type === "form-data") {
    const rows = parseFormRows(body_content).filter((r) => r.enabled && r.key);
    const obj: Record<string, string> = {};
    const exprParts: string[] = [];
    for (const r of rows) {
      if (r.type === "file") {
        const fname = (r.src || r.value || "file").split(/[\\/]/).pop() || "file";
        obj[r.key] = `@${fname}`;
        exprParts.push(
          `${JSON.stringify(r.key)}: http.file(open(${JSON.stringify(`./${fname}`)}, "b"), ${JSON.stringify(fname)})`,
        );
      } else {
        obj[r.key] = r.value;
        exprParts.push(`${JSON.stringify(r.key)}: resolveVars(${JSON.stringify(r.value)}, vars)`);
      }
    }
    return {
      kind: "formdata",
      expr: `{ ${exprParts.join(", ")} }`,
      templateValue: obj,
    };
  }
  if (body_type === "x-www-form-urlencoded") {
    const minified = minifyBody(body_type, body_content);
    const rows = parseFormRows(body_content).filter((r) => r.enabled && r.key);
    return {
      kind: "urlencoded",
      expr: JSON.stringify(minified),
      templateValue: Object.fromEntries(rows.map((r) => [r.key, r.value])),
    };
  }
  const minified = minifyBody(body_type, body_content);
  let parsedTemplate: unknown = minified;
  if (body_type === "json") {
    try {
      parsedTemplate = JSON.parse(minified);
    } catch {
      parsedTemplate = minified;
    }
  }
  return {
    kind: "raw",
    expr: JSON.stringify(minified),
    templateValue: parsedTemplate,
  };
}

export function generatePayloadTemplates(title: string, requests: RequestDetail[]): string {
  const templates = Object.fromEntries(
    requests.map((req, idx) => {
      const { url, headers } = resolveRequestWithAuth(req);
      const entry = k6PayloadTemplateEntry(req);
      return [
        payloadKeyFor(req, idx),
        {
          name: req.summary.name,
          method: req.summary.method,
          url,
          headers,
          bodyType: req.data.body_type,
          payload: entry.templateValue,
        },
      ];
    }),
  );
  return JSON.stringify({ collection: title, requests: templates }, null, 2);
}

export function generateK6Script(
  title: string,
  requests: RequestDetail[],
  seedVariables: Record<string, string> = {},
): string {
  const payloadDefs: string[] = [];
  let hasBinaryFiles = false;

  const blocks = requests
    .map((req, idx) => {
      const { url, headers } = resolveRequestWithAuth(req);
      const pKey = payloadKeyFor(req, idx);
      const pInfo = k6PayloadTemplateEntry(req);

      let bodyArg = "null";
      if (pInfo.kind === "raw" || pInfo.kind === "urlencoded") {
        payloadDefs.push(`  ${JSON.stringify(pKey)}: ${pInfo.expr},`);
        bodyArg = `resolveVars(PAYLOADS[${JSON.stringify(pKey)}], vars)`;
      } else if (pInfo.kind === "formdata") {
        // Delete explicit Content-Type so k6 generates multipart boundary automatically
        for (const hKey of Object.keys(headers)) {
          if (hKey.toLowerCase() === "content-type") delete headers[hKey];
        }
        bodyArg = pInfo.expr;
      } else if (pInfo.kind === "binary") {
        hasBinaryFiles = true;
        const meta = parseBinaryMeta(req.data.body_content);
        const fname = (meta?.src || meta?.filename || "file.bin").split(/[\\/]/).pop() || "file.bin";
        bodyArg = `BINARY_FILES[${JSON.stringify(pKey)}]`;
        payloadDefs.push(`  // binary payload for ${req.summary.name}: ./${fname}`);
      }

      const paramsArg = JSON.stringify({ headers }, null, 2).replace(
        /"([^"]*\{\{[^"]+\}\}[^"]*)"/g,
        (m) => `resolveVars(${m}, vars)`,
      );
      const preJs = transpileScriptToK6(req.data.pre_request_script);
      const polling = detectPollingPattern(req);
      const correlations = extractJsonCorrelations(req.data.post_request_script);
      const postJs = transpileScriptToK6(req.data.post_request_script);
      const preBlock = preJs ? `    ${preJs.split("\n").join("\n    ")}\n` : "";

      if (polling.isPolling && !polling.isInlineSubRequest) {
        const delaySec = Math.max(0.2, Math.round(polling.delayMs) / 1000);
        return `  // ${idx + 1}. ${req.summary.name} (polling retry loop up to ${polling.maxAttempts} attempts)
  {
${preBlock}    let res = null;
    let pollDone = false;
    for (let attempt = 1; attempt <= ${polling.maxAttempts}; attempt++) {
      res = http.request(${JSON.stringify(req.summary.method)}, resolveVars(${JSON.stringify(url)}, vars), ${bodyArg}, ${paramsArg});
      const body = (() => { try { return res.json(); } catch { return null; } })();
      if (res.status < 400 && body && body[${JSON.stringify(polling.targetField)}] === ${JSON.stringify(polling.targetValue)}) {
        pollDone = true;
        break;
      }
      if (attempt < ${polling.maxAttempts}) sleep(${delaySec});
    }
    check(res, { "${req.summary.name} completed (${polling.targetValue})": () => pollDone });
  }`;
      }

      const corrLines = correlations
        .map(
          (c) =>
            `    try { setVar(vars, ${JSON.stringify(c.paramName)}, res.json(${JSON.stringify(c.jsonPath.replace(/^\$\./, ""))})); } catch {}`,
        )
        .join("\n");
      const postBlock =
        corrLines || postJs
          ? `\n${corrLines ? corrLines + "\n" : ""}${postJs ? "    " + postJs.split("\n").join("\n    ") : ""}`
          : "";
      return `  // ${idx + 1}. ${req.summary.name}
  {
${preBlock}    const res = http.request(${JSON.stringify(req.summary.method)}, resolveVars(${JSON.stringify(url)}, vars), ${bodyArg}, ${paramsArg});
    check(res, { "${req.summary.name} status < 400": (r) => r.status < 400 });${postBlock}
  }`;
    })
    .join("\n\n");

  const binaryEntries = requests
    .map((req, idx) => {
      if (req.data.body_type !== "binary" || !req.data.body_content) return null;
      const meta = parseBinaryMeta(req.data.body_content);
      const fname = (meta?.src || meta?.filename || "file.bin").split(/[\\/]/).pop() || "file.bin";
      return `  ${JSON.stringify(payloadKeyFor(req, idx))}: open(${JSON.stringify(`./${fname}`)}, "b"),`;
    })
    .filter(Boolean);

  const referencedVars = collectTemplateVarNames(
    ...requests.flatMap((req) => {
      const { url, headers } = resolveRequestWithAuth(req);
      return [url, ...Object.values(headers), req.data.body_content];
    }),
  );
  const varsSeed: Record<string, string> = {};
  for (const name of referencedVars) {
    if (seedVariables[name] !== undefined) varsSeed[name] = seedVariables[name]!;
  }
  for (const [k, v] of Object.entries(seedVariables)) {
    if (!(k in varsSeed)) varsSeed[k] = v;
  }

  const payloadsSection = payloadDefs.length
    ? `\n// Minified payload templates\nconst PAYLOADS = {\n${payloadDefs.join("\n")}\n};\n`
    : "";
  const binarySection =
    hasBinaryFiles && binaryEntries.length
      ? `\n// Binary payloads loaded at init stage\nconst BINARY_FILES = {\n${binaryEntries.join("\n")}\n};\n`
      : "";

  return `// k6 Load Test Script — ${title}
import http from "k6/http";
import { check, sleep } from "k6";

export const options = {
  vus: 10,
  duration: "30s",
};
${payloadsSection}${binarySection}
function setVar(vars, k, v) {
  vars[k] = v;
}

function resolveVars(str, vars) {
  if (!str) return str;
  return String(str).replace(/\\{\\{\\s*([^}]+?)\\s*\\}\\}/g, (_, rawKey) => {
    const k = rawKey.trim();
    if (k === "$guid" || k === "$randomUUID") return typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : "00000000-0000-4000-8000-000000000000";
    if (k === "$timestamp") return String(Date.now());
    if (k === "$isoTimestamp") return new Date().toISOString();
    if (k === "$randomInt") return String(Math.floor(Math.random() * 10000));
    return vars[k] !== undefined ? String(vars[k]) : "{{" + k + "}}";
  });
}

export default function () {
  const vars = ${JSON.stringify(varsSeed, null, 2).replace(/\n/g, "\n  ")};

${blocks}
  sleep(1);
}
`;
}

export function generateJMeterScript(title: string, requests: RequestDetail[]): string {
  const samplers = requests
    .map((req) => {
      const { url, headers } = resolveRequestWithAuth(req);
      const { protocol, host, port, path } = parseUrlParts(url);
      const headerXml = Object.entries(headers)
        .map(
          ([name, value]) => `            <elementProp name="" elementType="Header">
              <stringProp name="Header.name">${escapeXml(name)}</stringProp>
              <stringProp name="Header.value">${escapeXml(value)}</stringProp>
            </elementProp>`,
        )
        .join("\n");

      const bodyXml =
        req.data.body_type !== "none" && req.data.body_content
          ? `          <boolProp name="HTTPSampler.postBodyRaw">true</boolProp>
          <elementProp name="HTTPsampler.Arguments" elementType="Arguments">
            <collectionProp name="Arguments.arguments">
              <elementProp name="" elementType="HTTPArgument">
                <boolProp name="HTTPArgument.always_encode">false</boolProp>
                <stringProp name="Argument.value">${escapeXml(minifyBody(req.data.body_type, req.data.body_content))}</stringProp>
                <stringProp name="Argument.metadata">=</stringProp>
              </elementProp>
            </collectionProp>
          </elementProp>`
          : "";

      return `        <HTTPSamplerProxy guiclass="HttpTestSampleGui" testclass="HTTPSamplerProxy" testname="${escapeXml(req.summary.name)}" enabled="true">
          <stringProp name="HTTPSampler.domain">${escapeXml(host)}</stringProp>
          <stringProp name="HTTPSampler.port">${escapeXml(port)}</stringProp>
          <stringProp name="HTTPSampler.protocol">${escapeXml(protocol)}</stringProp>
          <stringProp name="HTTPSampler.path">${escapeXml(path)}</stringProp>
          <stringProp name="HTTPSampler.method">${escapeXml(req.summary.method)}</stringProp>
          <boolProp name="HTTPSampler.follow_redirects">true</boolProp>
${bodyXml}
        </HTTPSamplerProxy>
        <hashTree>
          <HeaderManager guiclass="HeaderPanel" testclass="HeaderManager" testname="HTTP Header Manager" enabled="true">
            <collectionProp name="HeaderManager.headers">
${headerXml}
            </collectionProp>
          </HeaderManager>
          <hashTree/>
        </hashTree>`;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<jmeterTestPlan version="1.2" properties="5.0" jmeter="5.6.3">
  <hashTree>
    <TestPlan guiclass="TestPlanGui" testclass="TestPlan" testname="${escapeXml(title)}" enabled="true">
      <boolProp name="TestPlan.functional_mode">false</boolProp>
      <boolProp name="TestPlan.serialize_threadgroups">false</boolProp>
    </TestPlan>
    <hashTree>
      <ThreadGroup guiclass="ThreadGroupGui" testclass="ThreadGroup" testname="Thread Group" enabled="true">
        <stringProp name="ThreadGroup.num_threads">10</stringProp>
        <stringProp name="ThreadGroup.ramp_time">5</stringProp>
        <boolProp name="ThreadGroup.scheduler">false</boolProp>
        <elementProp name="ThreadGroup.main_controller" elementType="LoopController" guiclass="LoopControlPanel" testclass="LoopController" enabled="true">
          <stringProp name="LoopController.loops">1</stringProp>
        </elementProp>
      </ThreadGroup>
      <hashTree>
${samplers}
      </hashTree>
    </hashTree>
  </hashTree>
</jmeterTestPlan>
`;
}

/** Postman/Hoppscotch `{{name}}` (and `$dynamic`) -> LoadRunner `{name}` parameter syntax. */
export function toLoadRunnerParams(text: string): string {
  return text.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, rawName: string) => {
    const name = rawName.trim();
    if (name === "$guid" || name === "$randomUUID") return "{lr_guid}";
    if (name === "$timestamp") return "{lr_timestamp}";
    if (name === "$isoTimestamp") return "{lr_iso_timestamp}";
    if (name === "$randomInt") return "{lr_random_int}";
    return `{${name}}`;
  });
}

function collectDynamicLrBuiltins(...parts: Array<string | null | undefined>): Set<string> {
  const found = new Set<string>();
  for (const part of parts) {
    if (!part) continue;
    for (const match of part.matchAll(/\{\{\s*(\$[^}]+?)\s*\}\}/g)) {
      found.add(match[1]!.trim());
    }
  }
  return found;
}

function collectTemplateVarNames(...parts: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const part of parts) {
    if (!part) continue;
    for (const match of part.matchAll(/\{\{\s*([^}]+?)\s*\}\}/g)) {
      const name = match[1]!.trim();
      if (!name || name.startsWith("$") || seen.has(name)) continue;
      seen.add(name);
      names.push(name);
    }
  }
  return names;
}

function isIdempotentMethod(method: string): boolean {
  return ["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase());
}

/**
 * Translates pre/post-request JS scripts into valid, compilable VuGen C statements
 * plus clear comments explaining correlated extractions and any unsupported dynamic JS.
 */
export function transpileScriptToLoadRunner(
  script: string | null | undefined,
  phase: "pre" | "post",
): string {
  if (!script?.trim()) return "";
  const statements: string[] = [];
  const rawLines = script.trim().split(/\r?\n/);

  for (const rawLine of rawLines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("//")) {
      statements.push(`/* ${safeCComment(line.replace(/^\/\/\s*/, ""))} */`);
      continue;
    }

    // String variable assignment: pm.environment.set("k", "v")
    const strSet = /^(?:pm|pw|tester|insomnia)\.(?:environment|env|variables|collectionVariables|globals)\.set\(\s*(['"`])([^'"`]+)\1\s*,\s*(['"`])([\s\S]*?)\3\s*\)\s*;?$/.exec(
      line,
    );
    if (strSet) {
      const val = toLoadRunnerParams(strSet[4]!);
      statements.push(
        `lr_save_string("${escapeCString(val)}", "${escapeCString(strSet[2]!)}"); /* from ${phase}-request script */`,
      );
      continue;
    }

    // Dynamic variable copy: pm.*.set("k", pm.*.get("src"))
    const getCopySet = /^(?:pm|pw|tester|insomnia)\.(?:environment|env|variables|collectionVariables|globals)\.set\(\s*(['"`])([^'"`]+)\1\s*,\s*(?:pm|pw|tester|insomnia)\.(?:environment|env|variables|collectionVariables|globals)\.get\(\s*(['"`])([^'"`]+)\3\s*\)\s*\)\s*;?$/.exec(
      line,
    );
    if (getCopySet) {
      statements.push(
        `lr_save_string(lr_eval_string("{${escapeCString(getCopySet[4]!)}}"), "${escapeCString(getCopySet[2]!)}");`,
      );
      continue;
    }

    // Variable unset
    const unsetMatch = /^(?:pm|pw|tester|insomnia)\.(?:environment|env|variables|collectionVariables|globals)\.unset\(\s*(['"`])([^'"`]+)\1\s*\)\s*;?$/.exec(
      line,
    );
    if (unsetMatch) {
      statements.push(
        `lr_save_string("", "${escapeCString(unsetMatch[2]!)}"); /* unset parameter */`,
      );
      continue;
    }

    // Header mutations: pm.request.headers.upsert({ key: "X", value: "Y" })
    const hdrObjMatch = /^(?:pm|pw)\.request\.headers\.(?:upsert|add)\(\s*\{\s*key:\s*(['"`])([^'"`]+)\1\s*,\s*value:\s*(['"`])([^'"`]*)\3\s*\}\s*\)\s*;?$/.exec(
      line,
    );
    if (hdrObjMatch) {
      const hVal = toLoadRunnerParams(hdrObjMatch[4]!);
      statements.push(
        `web_add_header("${escapeCString(hdrObjMatch[2]!)}", "${escapeCString(hVal)}");`,
      );
      continue;
    }
    const hdrSetMatch = /^(?:pm|pw)\.request\.headers\.set\(\s*(['"`])([^'"`]+)\1\s*,\s*(['"`])([^'"`]*)\3\s*\)\s*;?$/.exec(
      line,
    );
    if (hdrSetMatch) {
      const hVal = toLoadRunnerParams(hdrSetMatch[4]!);
      statements.push(
        `web_add_header("${escapeCString(hdrSetMatch[2]!)}", "${escapeCString(hVal)}");`,
      );
      continue;
    }

    // Async sleep/delay: await new Promise((r) => setTimeout(r, 800))
    const sleepMatch = /setTimeout\(\s*[A-Za-z_$][\w$]*\s*,\s*(\d+)\s*\)/.exec(line);
    if (sleepMatch) {
      const secs = Math.max(1, Math.round(Number(sleepMatch[1]) / 1000));
      statements.push(`lr_think_time(${secs}); /* converted from ${sleepMatch[1]}ms delay */`);
      continue;
    }

    // Single-line status expectation: pm.expect(pm.response.code).to.equal(200)
    const statusMatch = /(?:pm|pw)\.expect\((?:pm|pw)\.response\.(?:code|status)\)\.(?:to\.equal|toBe|to\.eql)\((\d+)\)/.exec(
      line,
    );
    if (statusMatch) {
      statements.push(
        `if (web_get_int_property(HTTP_INFO_RETURN_CODE) != ${statusMatch[1]}) { lr_error_message("Expected HTTP ${statusMatch[1]}, got %d", web_get_int_property(HTTP_INFO_RETURN_CODE)); lr_exit(LR_EXIT_VUSER, LR_FAIL); }`,
      );
      continue;
    }
    if (/(?:pm|pw)\.expect\((?:pm|pw)\.response\.(?:code|status)\)\.toBeLevel2xx\(\)/.test(line)) {
      statements.push(
        `{ int __s = web_get_int_property(HTTP_INFO_RETURN_CODE); if (__s < 200 || __s >= 300) { lr_error_message("Expected HTTP 2xx, got %d", __s); lr_exit(LR_EXIT_VUSER, LR_FAIL); } }`,
      );
      continue;
    }

    // Preserve any remaining custom JS safely inside C comments so the .c file always compiles
    statements.push(`/* [${phase}-request JS] ${safeCComment(line)} */`);
  }

  if (statements.length === 0) return "";
  const header = `    /* --- ${phase}-request script (converted to VuGen C; correlated/dynamic lines commented cleanly) --- */`;
  return `${header}\n${statements.map((s) => `    ${s}`).join("\n")}`;
}

function contentTypeOf(req: RequestDetail, headers: Record<string, string>): string {
  for (const [name, value] of Object.entries(headers)) {
    if (name.toLowerCase() === "content-type" && value.trim()) return value.trim();
  }
  switch (req.data.body_type) {
    case "json":
      return "application/json";
    case "x-www-form-urlencoded":
      return "application/x-www-form-urlencoded";
    case "form-data":
      return "multipart/form-data";
    case "binary":
      return "application/octet-stream";
    default:
      return "";
  }
}

function loadRunnerBodyAttribute(req: RequestDetail): {
  attr: string;
  useSubmitDataForm: boolean;
  notes: string[];
} {
  const notes: string[] = [];
  if (req.data.body_type === "none" || !req.data.body_content) {
    return { attr: "", useSubmitDataForm: false, notes };
  }
  if (req.data.body_type === "binary") {
    const meta = parseBinaryMeta(req.data.body_content);
    const rawPath = meta?.src || meta?.filename || req.data.body_content.trim() || "file.bin";
    const fname = rawPath.split(/[\\/]/).pop() || "file.bin";
    notes.push(
      `Binary upload: place "./${fname}" in the VuGen script folder (or Extra Files). Uses BodyFilePath.`,
    );
    return {
      attr: `        "BodyFilePath=./${escapeCString(fname)}",\n`,
      useSubmitDataForm: false,
      notes,
    };
  }
  if (req.data.body_type === "form-data") {
    notes.push("Multipart/form-data rendered with VuGen ITEMDATA entries (web_submit_data).");
    return { attr: "", useSubmitDataForm: true, notes };
  }
  const minified = toLoadRunnerParams(minifyBody(req.data.body_type, req.data.body_content));
  return {
    attr: `        "Body=${escapeCString(minified)}",\n`,
    useSubmitDataForm: false,
    notes,
  };
}

function buildLoadRunnerRequestCall(
  req: RequestDetail,
  idx: number,
  url: string,
  headers: Record<string, string>,
  contentType: string,
  indent = "    ",
): { callCode: string; notes: string[] } {
  const { attr: bodyLine, useSubmitDataForm, notes } = loadRunnerBodyAttribute(req);
  const follow = req.data.follow_redirects !== false;
  const headerLines = Object.entries(headers)
    .map(([name, value]) => `${indent}web_add_header("${escapeCString(name)}", "${escapeCString(value)}");`)
    .join("\n");

  const redirectNote = !follow
    ? `${indent}web_set_option("MaxRedirectionDepth", "0", LAST); /* API Client follow_redirects=false */\n`
    : "";
  const redirectRestore = !follow
    ? `\n${indent}web_set_option("MaxRedirectionDepth", "10", LAST);`
    : "";

  if (useSubmitDataForm && req.data.body_content) {
    const rows = parseFormRows(req.data.body_content).filter((r) => r.enabled && r.key);
    const itemLines = rows
      .map((r) =>
        r.type === "file"
          ? `${indent}    "Name=${escapeCString(r.key)}", "Value=./${escapeCString((r.src || r.value || "file.bin").split(/[\\/]/).pop() || "file.bin")}", "File=Yes", ENDITEM,`
          : `${indent}    "Name=${escapeCString(r.key)}", "Value=${escapeCString(toLoadRunnerParams(r.value))}", ENDITEM,`,
      )
      .join("\n");
    const callCode = `${redirectNote}${headerLines ? headerLines + "\n" : ""}${indent}web_submit_data("${escapeCString(req.summary.name)}",
${indent}    "Action=${escapeCString(url)}",
${indent}    "Method=${req.summary.method}",
${indent}    "EncType=multipart/form-data",
${indent}    "RecContentType=${escapeCString(contentType || "application/json")}",
${indent}    "Mode=HTTP",
${indent}    "Snapshot=t${idx + 1}.inf",
${indent}    ITEMDATA,
${itemLines || `${indent}    /* empty form-data */`}
${indent}    LAST);${redirectRestore}`;
    return { callCode, notes };
  }

  const encTypeLine = contentType ? `${indent}    "EncType=${escapeCString(contentType)}",\n` : "";
  const callCode = `${redirectNote}${headerLines ? headerLines + "\n" : ""}${indent}web_custom_request("${escapeCString(req.summary.name)}",
${indent}    "URL=${escapeCString(url)}",
${indent}    "Method=${req.summary.method}",
${indent}    "TargetFrame=",
${indent}    "Resource=0",
${indent}    "RecContentType=${escapeCString(contentType || "application/json")}",
${encTypeLine}${indent}    "Mode=HTTP",
${indent}    "Snapshot=t${idx + 1}.inf",
${bodyLine ? bodyLine.replace(/^ {8}/gm, `${indent}    `) : ""}${indent}    LAST);${redirectRestore}`;
  return { callCode, notes };
}

export function generateLoadRunnerScript(
  title: string,
  requests: RequestDetail[],
  seedVariables: Record<string, string> = {},
): string {
  const allParts = requests.flatMap((req) => {
    const { url, headers } = resolveRequestWithAuth(req);
    return [
      url,
      ...Object.values(headers),
      req.data.body_content,
      req.data.pre_request_script,
      req.data.post_request_script,
    ];
  });
  const allVars = collectTemplateVarNames(...allParts);
  const dynamicBuiltins = collectDynamicLrBuiltins(...allParts);

  const seedLines: string[] = [];
  if (allVars.length === 0 && dynamicBuiltins.size === 0) {
    seedLines.push(
      "    /* No {{variables}} detected — add lr_save_string / VuGen parameter files if needed. */",
    );
  } else {
    seedLines.push(
      "    /* Parameter initialization (mapped from API Client {{variables}} / Collection & Environment defaults) */",
    );
    for (const name of allVars) {
      const seed = seedVariables[name];
      if (seed !== undefined && seed !== "") {
        seedLines.push(
          `    lr_save_string("${escapeCString(seed)}", "${escapeCString(name)}"); /* {{${name}}} */`,
        );
      } else {
        seedLines.push(
          `    lr_save_string("CHANGE_ME", "${escapeCString(name)}"); /* TODO: bind {{${name}}} via VuGen Parameter List or .dat file */`,
        );
      }
    }
    if (dynamicBuiltins.has("$timestamp")) {
      seedLines.push(`    web_save_timestamp_param("lr_timestamp", LAST); /* {{$timestamp}} */`);
    }
    if (dynamicBuiltins.has("$isoTimestamp")) {
      seedLines.push(
        `    lr_save_datetime("%Y-%m-%dT%H:%M:%SZ", TIME_NOW, "lr_iso_timestamp"); /* {{$isoTimestamp}} */`,
      );
    }
    if (dynamicBuiltins.has("$guid") || dynamicBuiltins.has("$randomUUID")) {
      seedLines.push(
        `    lr_save_string("00000000-0000-4000-8000-000000000000", "lr_guid"); /* TODO: replace with lr_guid_gen() for {{$guid}} */`,
      );
    }
    if (dynamicBuiltins.has("$randomInt")) {
      seedLines.push(
        `    { char __rnd[16]; sprintf(__rnd, "%d", rand() % 10000); lr_save_string(__rnd, "lr_random_int"); } /* {{$randomInt}} */`,
      );
    }
  }

  const blocks = requests
    .map((req, idx) => {
      const { url: rawUrl, headers: resolvedHeaders } = resolveRequestWithAuth(req);
      const url = toLoadRunnerParams(rawUrl);
      const headers = Object.fromEntries(
        Object.entries(resolvedHeaders).map(([k, v]) => [k, toLoadRunnerParams(v)]),
      );
      const timeoutSec = Math.max(1, Math.round(req.data.timeout_seconds || 30));
      const timeoutMs = timeoutSec * 1000;
      const polling = detectPollingPattern(req);
      const retries = polling.isPolling ? polling.maxAttempts : isIdempotentMethod(req.summary.method) ? 3 : 0;
      const contentType = contentTypeOf(req, headers);
      const txn = escapeCString(req.summary.name.replace(/[^\w\-./ ]+/g, "_").slice(0, 80));
      const pre = transpileScriptToLoadRunner(req.data.pre_request_script, "pre");
      const post = transpileScriptToLoadRunner(req.data.post_request_script, "post");
      const correlations = extractJsonCorrelations(req.data.post_request_script);

      const correlationRegs = (indent: string) =>
        correlations
          .map(
            (c) =>
              `${indent}web_reg_save_param_json("ParamName=${escapeCString(c.paramName)}", "QueryString=${escapeCString(c.jsonPath)}", "NotFound=WARNING", LAST);`,
          )
          .join("\n");

      const { callCode, notes: bodyNotes } = buildLoadRunnerRequestCall(
        req,
        idx,
        url,
        headers,
        contentType,
        polling.isPolling && !polling.isInlineSubRequest ? "            " : "    ",
      );

      const noteLines = [
        !req.data.tls_verify
          ? "    /* tls_verify=false in API Client — enable WinInet/ignore SSL errors in VuGen Runtime Settings if self-signed. */"
          : "",
        ...bodyNotes.map((n) => `    /* ${safeCComment(n)} */`),
      ]
        .filter(Boolean)
        .join("\n");

      const banner = `    /* ======================================================================
     * ${idx + 1}. ${safeCComment(req.summary.name)}
     * ${req.summary.method} ${safeCComment(rawUrl)}
     * timeout=${timeoutSec}s | retries=${retries}${polling.isPolling ? " (polling loop)" : " (5xx/network)"} | redirects=${req.data.follow_redirects !== false}
     * ====================================================================== */`;

      if (polling.isPolling && !polling.isInlineSubRequest) {
        const delaySec = Math.max(1, Math.round(polling.delayMs / 1000));
        const innerCorrs = correlationRegs("            ");
        return `${banner}
    lr_start_transaction("${txn}");

    web_set_timeouts("${timeoutMs}", "${timeoutMs}", "${timeoutMs}");
    web_set_max_retries("${isIdempotentMethod(req.summary.method) ? 2 : 0}");
${noteLines ? noteLines + "\n" : ""}${pre ? pre + "\n\n" : ""}    {
        int __attempt = 0;
        int __max_attempts = ${polling.maxAttempts};
        int __completed = 0;
        int __http_status = 0;

        for (__attempt = 1; __attempt <= __max_attempts; __attempt++) {
            /* Register correlation before each attempt so VuGen captures the latest status */
            web_reg_save_param_json("ParamName=__poll_status", "QueryString=$.${escapeCString(polling.targetField)}", "NotFound=WARNING", LAST);
${innerCorrs ? innerCorrs + "\n" : ""}${callCode}

            __http_status = web_get_int_property(HTTP_INFO_RETURN_CODE);
            if (__http_status >= 200 && __http_status < 400 &&
                strcmp(lr_eval_string("{__poll_status}"), "${escapeCString(polling.targetValue)}") == 0) {
                __completed = 1;
                lr_log_message("${txn}: reached ${escapeCString(polling.targetValue)} on attempt %d", __attempt);
                break;
            }
            if (__attempt < __max_attempts) {
                lr_think_time(${delaySec}); /* wait before next poll attempt */
            }
        }
        if (!__completed) {
            lr_error_message("${txn}: timed out after %d attempts (HTTP=%d, last=${escapeCString(polling.targetField)}='%s')", __max_attempts, __http_status, lr_eval_string("{__poll_status}"));
            lr_end_transaction("${txn}", LR_FAIL);
            lr_exit(LR_EXIT_VUSER, LR_FAIL);
        }
    }
${post ? "\n" + post + "\n" : ""}
    lr_end_transaction("${txn}", LR_PASS);
    lr_think_time(1);`;
      }

      const preCorr = correlationRegs("    ");
      const inlineFollowUp =
        polling.isInlineSubRequest && polling.subRequestUrl
          ? (() => {
              const subUrl = toLoadRunnerParams(polling.subRequestUrl);
              const subDelaySec = Math.max(1, Math.round(polling.delayMs / 1000));
              return `
    /* Follow-up status polling loop (converted from inline pm.sendRequest loop) */
    {
        int __attempt = 0;
        int __max_attempts = ${polling.maxAttempts};
        int __completed = 0;
        int __poll_http = 0;

        for (__attempt = 1; __attempt <= __max_attempts; __attempt++) {
            lr_think_time(${subDelaySec});
            web_reg_save_param_json("ParamName=__poll_status", "QueryString=$.status", "NotFound=WARNING", LAST);
            web_custom_request("${txn}_Poll_Status",
                "URL=${escapeCString(subUrl)}",
                "Method=GET",
                "TargetFrame=",
                "Resource=0",
                "RecContentType=application/json",
                "Mode=HTTP",
                LAST);
            __poll_http = web_get_int_property(HTTP_INFO_RETURN_CODE);
            if (__poll_http >= 200 && __poll_http < 400 &&
                strcmp(lr_eval_string("{__poll_status}"), "${escapeCString(polling.targetValue)}") == 0) {
                __completed = 1;
                break;
            }
        }
        if (!__completed) {
            lr_error_message("${txn} poll did not reach ${escapeCString(polling.targetValue)} after %d attempts (last='%s')", __max_attempts, lr_eval_string("{__poll_status}"));
            lr_end_transaction("${txn}", LR_FAIL);
            lr_exit(LR_EXIT_VUSER, LR_FAIL);
        }
    }`;
            })()
          : "";

      return `${banner}
    lr_start_transaction("${txn}");

    web_set_timeouts("${timeoutMs}", "${timeoutMs}", "${timeoutMs}");
    web_set_max_retries("${retries}");${
      retries === 0
        ? " /* non-idempotent method — no automatic transport retries */"
        : " /* retries HTTP 500-599 + network errors */"
    }
${noteLines ? noteLines + "\n" : ""}${pre ? pre + "\n\n" : ""}${preCorr ? preCorr + "\n" : ""}${callCode}

    {
        int __http_status = web_get_int_property(HTTP_INFO_RETURN_CODE);
        if (__http_status >= 400 || __http_status == 0) {
            lr_error_message("${escapeCString(req.summary.name)} failed with HTTP %d", __http_status);
            lr_end_transaction("${txn}", LR_FAIL);
            lr_exit(LR_EXIT_VUSER, LR_FAIL);
        }
    }
${inlineFollowUp}${post ? "\n" + post + "\n" : ""}
    lr_end_transaction("${txn}", LR_PASS);
    lr_think_time(1);`;
    })
    .join("\n\n");

  return `/*
 * LoadRunner VuGen Web - HTTP/HTML Script
 * Collection: ${safeCComment(title)}
 *
 * Conversion notes & best practices
 * -----------------------------------
 * - API Client {{variable}} placeholders -> LoadRunner {variable} parameters.
 * - Dynamic built-ins ({{$timestamp}}, {{$isoTimestamp}}, {{$guid}}, {{$randomInt}}) seeded via VuGen APIs.
 * - JSON extractions in post-request scripts auto-register web_reg_save_param_json() BEFORE the request.
 * - Polling loops (setNextRequest / pm.sendRequest) compile into C retry loops with lr_think_time().
 * - Every request is wrapped in lr_start_transaction / lr_end_transaction with HTTP status validation.
 *
 * Import: Create a Web - HTTP/HTML script in VuGen and paste into Action.c (or split vuser_init/Action).
 */
#include "lrun.h"
#include "web_api.h"

vuser_init()
{
    /* Enable TLS negotiation and expand correlation buffer beyond 256B default for JSON responses */
    web_set_sockets_option("SSL_VERSION", "AUTO");
    web_set_max_html_param_len("65536");
    return 0;
}

Action()
{
${seedLines.join("\n")}

${blocks}

    return 0;
}

vuser_end()
{
    return 0;
}
`;
}

export function generateLoadScript(
  target: LoadScriptTarget,
  title: string,
  requests: RequestDetail[],
  variables: Record<string, string> = {},
): LoadScriptArtifact {
  const slug =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "load-test";
  if (target === "k6") {
    return {
      filename: `${slug}.k6.js`,
      content: generateK6Script(title, requests, variables),
      language: "javascript",
    };
  }
  if (target === "jmeter") {
    return {
      filename: `${slug}.jmx`,
      content: generateJMeterScript(title, requests),
      language: "xml",
    };
  }
  return {
    filename: `${slug}.c`,
    content: generateLoadRunnerScript(title, requests, variables),
    language: "c",
  };
}

export function generateLoadScriptBundle(
  title: string,
  requests: RequestDetail[],
  variables: Record<string, string> = {},
): LoadScriptBundle {
  const slug =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "load-test";
  return {
    k6: generateLoadScript("k6", title, requests, variables),
    payloads: {
      filename: `${slug}.payloads.json`,
      content: generatePayloadTemplates(title, requests),
      language: "json",
    },
    jmeter: generateLoadScript("jmeter", title, requests, variables),
    loadrunner: generateLoadScript("loadrunner", title, requests, variables),
  };
}

export function collectionTitleForLoad(collection: CollectionDetail): string {
  return collection.summary.name;
}
