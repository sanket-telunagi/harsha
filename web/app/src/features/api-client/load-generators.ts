import type { CollectionDetail, RequestDetail } from "./api";

export type LoadScriptTarget = "k6" | "jmeter" | "loadrunner";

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

function minifyBody(bodyType: string, content: string | null | undefined): string {
  if (!content) return "";
  const trimmed = content.trim();
  if (bodyType === "json" || trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      return JSON.stringify(JSON.parse(trimmed));
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

function transpileScriptToK6(script: string | null | undefined): string {
  if (!script?.trim()) return "";
  return script
    .trim()
    .replace(/(?:pm|pw)\.(?:environment|env|variables|collectionVariables|globals)\.set\(/g, "setVar(vars, ")
    .replace(/(?:pm|pw)\.(?:environment|env|variables|collectionVariables|globals)\.get\(\s*(['"`][^'"`]+['"`])\s*\)/g, "vars[$1]")
    .replace(/(?:pm|pw)\.response\.json\(\)/g, "res.json()")
    .replace(/(?:pm|pw)\.response\.text\(\)/g, "res.body")
    .replace(/(?:pm|pw)\.response\.body/g, "res.json()")
    .replace(/(?:pm|pw)\.response\.(?:code|status)/g, "res.status");
}

function parseUrlParts(rawUrl: string): { protocol: string; host: string; port: string; path: string } {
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

export function generateK6Script(title: string, requests: RequestDetail[]): string {
  const blocks = requests
    .map((req, idx) => {
      const { url, headers } = resolveRequestWithAuth(req);
      const hasBody = req.data.body_type !== "none" && req.data.body_content;
      const minified = hasBody ? minifyBody(req.data.body_type, req.data.body_content) : "";
      const bodyArg = hasBody ? `resolveVars(${JSON.stringify(minified)}, vars)` : "null";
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

  return `// k6 Load Test Script — ${title}
import http from "k6/http";
import { check, sleep } from "k6";

export const options = {
  vus: 10,
  duration: "30s",
};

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

export function generateLoadRunnerScript(title: string, requests: RequestDetail[]): string {
  const blocks = requests
    .map((req, idx) => {
      const { url, headers: resolvedHeaders } = resolveRequestWithAuth(req);
      const headers = Object.entries(resolvedHeaders)
        .map(([name, value]) => `    web_add_header("${escapeCString(name)}", "${escapeCString(value)}");`)
        .join("\n");
      const hasBody = req.data.body_type !== "none" && req.data.body_content;
      const bodyLine = hasBody
        ? `        "Body=${escapeCString(minifyBody(req.data.body_type, req.data.body_content))}",\n`
        : "";
      return `    /* ${idx + 1}. ${req.summary.name} */
${headers ? headers + "\n" : ""}    web_custom_request("${escapeCString(req.summary.name)}",
        "URL=${escapeCString(url)}",
        "Method=${req.summary.method}",
        "Resource=0",
        "RecContentType=application/json",
        "Mode=HTTP",
${bodyLine}        LAST);`;
    })
    .join("\n\n");

  return `/* LoadRunner VuGen Script — ${title} */
#include "web_api.h"

Action()
{
${blocks}

    return 0;
}
`;
}

export function generateLoadScript(
  target: LoadScriptTarget,
  title: string,
  requests: RequestDetail[],
): { filename: string; content: string; language: string } {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "load-test";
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

export function collectionTitleForLoad(collection: CollectionDetail): string {
  return collection.summary.name;
}
