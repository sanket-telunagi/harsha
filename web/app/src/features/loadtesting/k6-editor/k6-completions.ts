import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { snippetCompletion } from "@codemirror/autocomplete";
import type { EnvironmentView, ProjectFileView } from "../api";
import { extractScriptSymbols, relativePathSuggestions } from "../lib/script-intel";

export interface K6Snippet {
  label: string;
  detail: string;
  template: string;
}

export const K6_SNIPPETS: readonly K6Snippet[] = [
  {
    label: "k6-get",
    detail: "GET request with status check",
    template:
      'const res = http.get(`${__ENV.BASE_URL}${/path}`, { tags: { name: "${GET /path}" } });\ncheck(res, { "status is 200": (r) => r.status === 200 });',
  },
  {
    label: "k6-post-json",
    detail: "POST JSON body with check",
    template:
      'const res = http.post(\n  `${__ENV.BASE_URL}${/path}`,\n  JSON.stringify({ ${key}: "${value}" }),\n  { headers: { "Content-Type": "application/json" }, tags: { name: "${POST /path}" } },\n);\ncheck(res, { "status is 2xx": (r) => r.status >= 200 && r.status < 300 });',
  },
  {
    label: "k6-stages",
    detail: "Ramp up, steady hold, ramp down",
    template:
      'stages: [\n  { duration: "${1m}", target: ${20} },\n  { duration: "${5m}", target: ${20} },\n  { duration: "${1m}", target: 0 },\n],',
  },
  {
    label: "k6-thresholds",
    detail: "Pass/fail SLO thresholds",
    template:
      'thresholds: {\n  http_req_failed: ["rate<${0.01}"],\n  http_req_duration: ["p(95)<${500}"],\n  checks: ["rate>${0.99}"],\n},',
  },
  {
    label: "k6-shared-array",
    detail: "Load CSV/JSON once and share across VUs",
    template:
      'import { SharedArray } from "k6/data";\n\nconst ${users} = new SharedArray("${users}", () =>\n  open("${./data/users.csv}").split("\\n").slice(1).filter(Boolean).map((line) => line.split(",")),\n);',
  },
  {
    label: "k6-setup-token",
    detail: "Authenticate once in setup() and pass token",
    template:
      'export function setup() {\n  const res = http.post(`${__ENV.BASE_URL}${/auth/login}`, JSON.stringify({\n    username: __ENV.${USERNAME},\n    password: __ENV.${PASSWORD},\n  }), { headers: { "Content-Type": "application/json" } });\n  return { token: res.json("${token}") };\n}',
  },
  {
    label: "k6-group",
    detail: "Group related requests under a named transaction",
    template: 'group("${checkout}", () => {\n  ${}\n});',
  },
  {
    label: "k6-soak",
    detail: "Memory-safe long-running soak options",
    template:
      'export const options = {\n  discardResponseBodies: true,\n  stages: [\n    { duration: "${5m}", target: ${25} },\n    { duration: "${4h}", target: ${25} },\n    { duration: "${5m}", target: 0 },\n  ],\n  thresholds: {\n    http_req_failed: ["rate<0.01"],\n    http_req_duration: ["p(95)<500"],\n  },\n};',
  },
];

const K6_GLOBALS: Completion[] = [
  { label: "__ENV", type: "variable", detail: "Environment variables & secrets" },
  { label: "__VU", type: "variable", detail: "Current virtual user ID (1-based)" },
  { label: "__ITER", type: "variable", detail: "Current iteration number (0-based)" },
  { label: "open", type: "function", detail: 'open(path, "b"?) — load file in init context' },
  { label: "check", type: "function", detail: "check(val, sets, tags?) — assert without aborting" },
  { label: "sleep", type: "function", detail: "sleep(seconds) — think time pause" },
  { label: "group", type: "function", detail: "group(name, fn) — organize metrics" },
  { label: "fail", type: "function", detail: "fail(message?) — abort current iteration" },
  { label: "randomSeed", type: "function", detail: "randomSeed(seed) — deterministic RNG" },
  { label: "options", type: "property", detail: "k6 test configuration export" },
  { label: "setup", type: "function", detail: "export function setup() — runs once before VUs" },
  {
    label: "teardown",
    type: "function",
    detail: "export function teardown(data) — runs once after",
  },
  { label: "handleSummary", type: "function", detail: "Custom summary output hook" },
  { label: "discardResponseBodies", type: "property", detail: "Saves RAM during soak tests" },
  { label: "thresholds", type: "property", detail: "Pass/fail SLO expressions" },
  { label: "stages", type: "property", detail: "Ramp-up/hold/ramp-down stages" },
  { label: "scenarios", type: "property", detail: "Advanced executor configuration" },
  { label: "SharedArray", type: "class", detail: "k6/data — read-only shared array" },
  { label: "Counter", type: "class", detail: "k6/metrics — cumulative metric" },
  { label: "Gauge", type: "class", detail: "k6/metrics — last-value metric" },
  { label: "Rate", type: "class", detail: "k6/metrics — boolean percentage metric" },
  { label: "Trend", type: "class", detail: "k6/metrics — percentile/avg metric" },
];

const HTTP_METHODS: Completion[] = [
  { label: "get", type: "method", detail: "http.get(url, params?) → Response" },
  { label: "post", type: "method", detail: "http.post(url, body?, params?) → Response" },
  { label: "put", type: "method", detail: "http.put(url, body?, params?) → Response" },
  { label: "patch", type: "method", detail: "http.patch(url, body?, params?) → Response" },
  { label: "del", type: "method", detail: "http.del(url, body?, params?) → Response" },
  { label: "head", type: "method", detail: "http.head(url, params?) → Response" },
  { label: "options", type: "method", detail: "http.options(url, body?, params?) → Response" },
  { label: "request", type: "method", detail: "http.request(method, url, body?, params?)" },
  { label: "batch", type: "method", detail: "http.batch(requests) → Response[]" },
  { label: "url", type: "method", detail: "http.url`...` — tag dynamic URLs safely" },
  { label: "setResponseCallback", type: "method", detail: "http.setResponseCallback(...)" },
  { label: "expectedStatuses", type: "function", detail: "http.expectedStatuses(200, 201)" },
];

const EXEC_PROPS: Completion[] = [
  {
    label: "scenario",
    type: "property",
    detail: "exec.scenario.name / iterationInTest / startTime",
  },
  { label: "vu", type: "property", detail: "exec.vu.idInTest / iterationInScenario" },
  { label: "instance", type: "property", detail: "exec.instance.vusActive / iterationsCompleted" },
  { label: "test", type: "property", detail: "exec.test.abort(reason?)" },
];

const K6_MODULES: Completion[] = [
  { label: "k6", type: "namespace", detail: "check, sleep, group, fail, randomSeed" },
  { label: "k6/http", type: "namespace", detail: "HTTP client (get, post, batch, url)" },
  { label: "k6/metrics", type: "namespace", detail: "Counter, Gauge, Rate, Trend" },
  { label: "k6/data", type: "namespace", detail: "SharedArray" },
  { label: "k6/execution", type: "namespace", detail: "Runtime scenario/VU info & test.abort" },
  { label: "k6/encoding", type: "namespace", detail: "b64encode, b64decode" },
  { label: "k6/crypto", type: "namespace", detail: "sha256, hmac, randomBytes" },
  { label: "k6/ws", type: "namespace", detail: "WebSocket client" },
];

const SNIPPET_COMPLETIONS: Completion[] = K6_SNIPPETS.map((s) =>
  snippetCompletion(s.template, { label: s.label, detail: s.detail, type: "snippet", boost: 2 }),
);

export interface K6CompletionContextData {
  currentPath: string;
  activeEnvironment: EnvironmentView | null;
  projectFiles: ProjectFileView[];
}

export function createK6CompletionSource(getData: () => K6CompletionContextData) {
  return (context: CompletionContext): CompletionResult | null => {
    const data = getData();
    const doc = context.state.doc;

    // 1. Dynamic `__ENV.` variable completion (never exposes secret values).
    const envMatch = context.matchBefore(/__ENV\.\w*/);
    if (envMatch) {
      const vars = data.activeEnvironment?.variables ?? [];
      const from = envMatch.from + "__ENV.".length;
      return {
        from,
        options: vars.map((v) => ({
          label: v.key,
          type: "variable",
          detail: v.secret
            ? "secret (encrypted)"
            : v.value
              ? `= ${v.value.slice(0, 32)}${v.value.length > 32 ? "…" : ""}`
              : "env variable",
          boost: 5,
        })),
        validFor: /^\w*$/,
      };
    }

    // 2. `http.` method completions.
    const httpMatch = context.matchBefore(/\bhttp\.\w*/);
    if (httpMatch) {
      return {
        from: httpMatch.from + "http.".length,
        options: HTTP_METHODS,
        validFor: /^\w*$/,
      };
    }

    // 3. `exec.` runtime property completions.
    const execMatch = context.matchBefore(/\bexec\.\w*/);
    if (execMatch) {
      return {
        from: execMatch.from + "exec.".length,
        options: EXEC_PROPS,
        validFor: /^\w*$/,
      };
    }

    // 4. `open("...")` and `from "..."` project path + k6 module completions.
    const openMatch = context.matchBefore(/\bopen\(\s*["'][^"']*/);
    if (openMatch) {
      const quoteIdx = Math.max(openMatch.text.indexOf('"'), openMatch.text.indexOf("'"));
      const paths = relativePathSuggestions(data.currentPath, data.projectFiles);
      return {
        from: openMatch.from + quoteIdx + 1,
        options: paths.map((p) => ({
          label: p,
          type: "text",
          detail: p.endsWith(".csv") || p.endsWith(".json") ? "project data" : "project file",
          boost: p.endsWith(".csv") || p.endsWith(".json") ? 4 : 1,
        })),
        validFor: /^[^"']*$/,
      };
    }

    const importMatch = context.matchBefore(/\bfrom\s+["'][^"']*/);
    if (importMatch) {
      const quoteIdx = Math.max(importMatch.text.indexOf('"'), importMatch.text.indexOf("'"));
      const modFiles = data.projectFiles.filter((f) => f.kind === "module");
      const relPaths = relativePathSuggestions(data.currentPath, modFiles);
      return {
        from: importMatch.from + quoteIdx + 1,
        options: [
          ...K6_MODULES.map((m) => ({ ...m, boost: 3 })),
          ...relPaths.map((p) => ({
            label: p,
            type: "namespace",
            detail: "project module",
            boost: 4,
          })),
        ],
        validFor: /^[^"']*$/,
      };
    }

    // 5. General word completion: snippets + k6 globals + local symbols.
    const word = context.matchBefore(/[\w$-]+/);
    if (!word || (word.from === word.to && !context.explicit)) return null;

    const symbols = extractScriptSymbols(doc.toString()).map(
      (sym): Completion => ({
        label: sym.name,
        type: sym.kind === "const" ? "variable" : "function",
        detail: sym.detail,
        boost: 1,
      }),
    );

    const options = [...SNIPPET_COMPLETIONS, ...K6_GLOBALS, ...symbols];
    return {
      from: word.from,
      options,
      validFor: /^[\w$-]*$/,
    };
  };
}
