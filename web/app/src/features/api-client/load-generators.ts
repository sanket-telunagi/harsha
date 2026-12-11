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

function transpileScriptToK6(script: string | null | undefined): string {
  if (!script?.trim()) return "";
  return script
    .trim()
    .replace(
      /(?:pm|pw)\.(?:environment|env|variables|collectionVariables|globals)\.set\(/g,
      "setVar(vars, ",
    )
    .replace(
      /(?:pm|pw)\.(?:environment|env|variables|collectionVariables|globals)\.get\(\s*(['"`][^'"`]+['"`])\s*\)/g,
      "vars[$1]",
    )
    .replace(
      /(?:pm|pw)\.(?:environment|env|variables|collectionVariables|globals)\.unset\(\s*(['"`][^'"`]+['"`])\s*\)/g,
      "delete vars[$1]",
    )
    .replace(
      /await\s+new\s+Promise\(\s*(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*setTimeout\(\s*[A-Za-z_$][\w$]*\s*,\s*([^)]+)\)\s*\)/g,
      "sleep(($1) / 1000)",
    )
    .replace(/await\s+(?:pm|pw)\.sendRequest\(([^)]+)\)/g, "http.get(fill($1, vars))")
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

export function generateK6Script(title: string, requests: RequestDetail[]): string {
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
      const postJs = transpileScriptToK6(req.data.post_request_script);
      const preBlock = preJs ? `    ${preJs.split("\n").join("\n    ")}\n` : "";
      const postBlock = postJs ? `\n    ${postJs.split("\n").join("\n    ")}` : "";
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
  return str.replace(/\\{\\{([^}]+)\\}\\}/g, (_, k) => (vars[k.trim()] !== undefined ? String(vars[k.trim()]) : "{{" + k + "}}"));
}

export default function () {
  const vars = {};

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

/** Postman/Hoppscotch `{{name}}` → LoadRunner `{name}` parameter syntax. */
export function toLoadRunnerParams(text: string): string {
  return text.replace(/\{\{\s*([^}]+?)\s*\}\}/g, "{$1}");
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
 * Best-effort transpile of pm/pw scripts into VuGen C.
 * Unsupported APIs are preserved as commented guidance for manual correlation.
 */
export function transpileScriptToLoadRunner(
  script: string | null | undefined,
  phase: "pre" | "post",
): string {
  if (!script?.trim()) return "";
  let out = script.trim();

  out = out
    .replace(
      /(?:pm|pw|tester|insomnia)\.(?:environment|env|variables|collectionVariables|globals)\.set\(\s*(['"`])([^'"`]+)\1\s*,\s*(['"`])([\s\S]*?)\3\s*\)\s*;?/g,
      (_m, _q1, key: string, _q2, value: string) =>
        `lr_save_string("${escapeCString(value)}", "${escapeCString(key)}");`,
    )
    .replace(
      /(?:pm|pw|tester|insomnia)\.(?:environment|env|variables|collectionVariables|globals)\.set\(\s*(['"`])([^'"`]+)\1\s*,\s*([^)]+)\)\s*;?/g,
      (_m, _q, key: string, expr: string) =>
        `/* TODO: convert expression to C string then: lr_save_string(<value>, "${escapeCString(key)}"); expr=${expr.trim()} */`,
    )
    .replace(
      /(?:pm|pw|tester|insomnia)\.(?:environment|env|variables|collectionVariables|globals)\.get\(\s*(['"`])([^'"`]+)\1\s*\)/g,
      (_m, _q, key: string) => `lr_eval_string("{${escapeCString(key)}}")`,
    )
    .replace(
      /(?:pm|pw|tester|insomnia)\.(?:environment|env|variables|collectionVariables|globals)\.unset\(\s*(['"`])([^'"`]+)\1\s*\)\s*;?/g,
      (_m, _q, key: string) => `lr_save_string("", "${escapeCString(key)}"); /* unset ${escapeCString(key)} */`,
    )
    .replace(
      /await\s+new\s+Promise\(\s*(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*setTimeout\(\s*[A-Za-z_$][\w$]*\s*,\s*([^)]+)\)\s*\)/g,
      (_m, ms: string) => `lr_think_time((${ms.trim()}) / 1000.0);`,
    )
    .replace(
      /(?:pm|pw)\.test\(\s*(['"`])([^'"`]+)\1\s*,\s*\(\)\s*=>\s*\{[\s\S]*?(?:pm|pw)\.expect\((?:pm|pw)\.response\.(?:code|status)\)\.(?:to\.equal|toBe|to\.eql)\((\d+)\)[\s\S]*?\}\s*\)\s*;?/g,
      (_m, _q, name: string, code: string) =>
        `if (web_get_int_property(HTTP_INFO_RETURN_CODE) != ${code}) {\n    lr_error_message("Assertion failed: ${escapeCString(name)} (expected ${code}, got %d)", web_get_int_property(HTTP_INFO_RETURN_CODE));\n    lr_exit(LR_EXIT_VUSER, LR_FAIL);\n}`,
    )
    .replace(
      /(?:pm|pw)\.test\(\s*(['"`])([^'"`]+)\1\s*,\s*\(\)\s*=>\s*\{[\s\S]*?(?:pm|pw)\.expect\((?:pm|pw)\.response\.(?:code|status)\)\.toBeLevel2xx\(\)[\s\S]*?\}\s*\)\s*;?/g,
      (_m, _q, name: string) =>
        `{\n    int __status = web_get_int_property(HTTP_INFO_RETURN_CODE);\n    if (__status < 200 || __status >= 300) {\n        lr_error_message("Assertion failed: ${escapeCString(name)} (expected 2xx, got %d)", __status);\n        lr_exit(LR_EXIT_VUSER, LR_FAIL);\n    }\n}`,
    )
    .replace(/(?:pm|pw)\.response\.json\(\)/g, "/* TODO: use web_reg_save_param_json before the request */")
    .replace(/(?:pm|pw)\.response\.body/g, "/* TODO: use web_reg_save_param / web_get_html_body */")
    .replace(/(?:pm|pw)\.response\.(?:code|status)/g, "web_get_int_property(HTTP_INFO_RETURN_CODE)")
    .replace(
      /await\s+(?:pm|pw)\.sendRequest\(([^)]+)\)/g,
      (_m, arg: string) =>
        `/* TODO: sub-request — add web_custom_request for ${escapeCString(arg.trim().slice(0, 80))} */`,
    )
    .replace(
      /(?:pm|pw)\.execution\.(?:setNextRequest|skipRequest)\([^)]*\);?/g,
      (m) => `/* LoadRunner has no collection branching; was: ${escapeCString(m)} */`,
    )
    .replace(/(?:pm|pw)\.setNextRequest\([^)]*\);?/g, (m) => `/* LoadRunner: ${escapeCString(m)} */`)
    .replace(
      /(?:pm|pw)\.visualizer\.set\([\s\S]*?\);?/g,
      "/* visualizer.set omitted in LoadRunner */",
    );

  const indented = out
    .split("\n")
    .map((line) => (line.trim() ? `    ${line}` : ""))
    .join("\n");
  return `    /* --- ${phase}-request script (auto-converted; review TODOs) --- */\n${indented}`;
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
  notes: string[];
} {
  const notes: string[] = [];
  if (req.data.body_type === "none" || !req.data.body_content) {
    return { attr: "", notes };
  }
  if (req.data.body_type === "binary") {
    const meta = parseBinaryMeta(req.data.body_content);
    const fname = (meta?.src || meta?.filename || "file.bin").split(/[\\/]/).pop() || "file.bin";
    notes.push(
      `Binary body: place ${fname} next to the script and switch Body= to BodyBinary= / FilePath= as needed.`,
    );
    return {
      attr: `        "BodyBinary=<file:${escapeCString(fname)}>",\n`,
      notes,
    };
  }
  if (req.data.body_type === "form-data") {
    notes.push(
      "multipart/form-data: prefer web_submit_data with ITEMDATA for file fields; Body below is a JSON map of field values.",
    );
  }
  const minified = toLoadRunnerParams(minifyBody(req.data.body_type, req.data.body_content));
  return {
    attr: `        "Body=${escapeCString(minified)}",\n`,
    notes,
  };
}

export function generateLoadRunnerScript(title: string, requests: RequestDetail[]): string {
  const allVars = collectTemplateVarNames(
    ...requests.flatMap((req) => {
      const { url, headers } = resolveRequestWithAuth(req);
      return [
        url,
        ...Object.values(headers),
        req.data.body_content,
        req.data.pre_request_script,
        req.data.post_request_script,
      ];
    }),
  );

  const seedParams =
    allVars.length === 0
      ? "    /* No {{variables}} detected — add lr_save_string / parameter files as needed. */"
      : [
          "    /* Seed parameters from API Client {{variables}}. Override via VuGen Parameter List / .dat files. */",
          ...allVars.map(
            (name) =>
              `    lr_save_string("CHANGE_ME", "${escapeCString(name)}"); /* was {{${name}}} */`,
          ),
        ].join("\n");

  const blocks = requests
    .map((req, idx) => {
      const { url: rawUrl, headers: resolvedHeaders } = resolveRequestWithAuth(req);
      const url = toLoadRunnerParams(rawUrl);
      const headers = Object.fromEntries(
        Object.entries(resolvedHeaders).map(([k, v]) => [k, toLoadRunnerParams(v)]),
      );
      const timeoutMs = Math.max(1000, Math.round((req.data.timeout_seconds || 30) * 1000));
      const retries = isIdempotentMethod(req.summary.method) ? 3 : 0;
      const contentType = contentTypeOf(req, headers);
      const { attr: bodyLine, notes: bodyNotes } = loadRunnerBodyAttribute(req);
      const follow = req.data.follow_redirects !== false;
      const txn = escapeCString(req.summary.name.replace(/[^\w\-./ ]+/g, "_").slice(0, 80));
      const pre = transpileScriptToLoadRunner(req.data.pre_request_script, "pre");
      const post = transpileScriptToLoadRunner(req.data.post_request_script, "post");

      const headerLines = Object.entries(headers)
        .map(
          ([name, value]) =>
            `    web_add_header("${escapeCString(name)}", "${escapeCString(value)}");`,
        )
        .join("\n");

      const noteLines = [
        !req.data.tls_verify
          ? "    /* tls_verify=false in API Client — configure VuGen SSL / ignore cert errors in runtime settings if required. */"
          : "",
        ...bodyNotes.map((n) => `    /* ${n} */`),
      ]
        .filter(Boolean)
        .join("\n");

      const encTypeLine = contentType
        ? `        "EncType=${escapeCString(contentType)}",\n`
        : "";
      const redirectLine = follow
        ? `        "Snapshot=t${idx + 1}.inf",\n`
        : `        "Snapshot=t${idx + 1}.inf",\n        /* follow_redirects=false — disable Auto Redirection in runtime settings for this step if needed */\n`;

      return `    /* ======================================================================
     * ${idx + 1}. ${req.summary.name}
     * ${req.summary.method} ${rawUrl}
     * timeout=${req.data.timeout_seconds || 30}s · retries=${retries} (5xx/network only) · redirects=${follow}
     * ====================================================================== */
    lr_start_transaction("${txn}");

    web_set_timeouts("${timeoutMs}", "${timeoutMs}", "${timeoutMs}");
    web_set_max_retries("${retries}");${
      retries === 0
        ? " /* non-idempotent method — no automatic retries */"
        : " /* retries HTTP 500–599 + network API errors; not timeouts */"
    }
${noteLines ? noteLines + "\n" : ""}${pre ? pre + "\n\n" : ""}${headerLines ? headerLines + "\n" : ""}    web_custom_request("${escapeCString(req.summary.name)}",
        "URL=${escapeCString(url)}",
        "Method=${req.summary.method}",
        "TargetFrame=",
        "Resource=0",
        "RecContentType=${escapeCString(contentType || "application/json")}",
${encTypeLine}        "Mode=HTTP",
${redirectLine}${bodyLine}        LAST);

    {
        int __http_status = web_get_int_property(HTTP_INFO_RETURN_CODE);
        if (__http_status >= 400) {
            lr_error_message("${escapeCString(req.summary.name)} failed with HTTP %d", __http_status);
            lr_end_transaction("${txn}", LR_FAIL);
            lr_exit(LR_EXIT_VUSER, LR_FAIL);
        }
    }
${post ? "\n" + post + "\n" : ""}
    lr_end_transaction("${txn}", LR_PASS);
    lr_think_time(1);`;
    })
    .join("\n\n");

  return `/*
 * LoadRunner VuGen Web - HTTP/HTML Script
 * Collection: ${title}
 *
 * Conversion notes
 * ----------------
 * - API Client {{variable}} placeholders become LoadRunner {variable} parameters.
 * - Seed values are emitted below via lr_save_string; replace CHANGE_ME or bind .dat files.
 * - Pre/post-request pm/pw scripts are best-effort converted (set/get/unset, status asserts,
 *   think-time). Complex JS (JSON path extracts, pm.sendRequest, setNextRequest) is left as TODO.
 * - Retries use web_set_max_retries (idempotent methods=3, mutating methods=0).
 * - Per-request timeout_seconds maps to web_set_timeouts (connect/receive/step).
 *
 * Import: create an empty Web - HTTP/HTML script in VuGen and replace Action.c with this file.
 */
#include "web_api.h"

vuser_init()
{
    /* Runtime tip: enable UTF-8, keep cookies, and set proxy in Runtime Settings as needed. */
    web_set_sockets_option("SSL_VERSION", "AUTO");
    return 0;
}

Action()
{
${seedParams}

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
): LoadScriptArtifact {
  const slug =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "load-test";
  if (target === "k6") {
    return {
      filename: `${slug}.k6.js`,
      content: generateK6Script(title, requests),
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
    content: generateLoadRunnerScript(title, requests),
    language: "c",
  };
}

export function generateLoadScriptBundle(
  title: string,
  requests: RequestDetail[],
): LoadScriptBundle {
  const slug =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "load-test";
  return {
    k6: generateLoadScript("k6", title, requests),
    payloads: {
      filename: `${slug}.payloads.json`,
      content: generatePayloadTemplates(title, requests),
      language: "json",
    },
    jmeter: generateLoadScript("jmeter", title, requests),
    loadrunner: generateLoadScript("loadrunner", title, requests),
  };
}

export function collectionTitleForLoad(collection: CollectionDetail): string {
  return collection.summary.name;
}
