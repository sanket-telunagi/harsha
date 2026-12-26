import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { snippetCompletion } from "@codemirror/autocomplete";
import type { Extension } from "@codemirror/state";
import { hoverTooltip } from "@codemirror/view";
import type { EnvironmentView, ProjectFileView } from "../api";
import { extractScriptSymbols, relativePathSuggestions } from "../lib/script-intel";

export interface K6Snippet {
  label: string;
  detail: string;
  template: string;
}

interface DocEntry {
  signature?: string;
  module?: string;
  summary: string;
  example?: string;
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
    label: "k6-extract-post",
    detail: "Tagged POST request ready for Extract & Table Sink rules",
    template:
      'const res = http.post(\n  `${__ENV.BASE_URL}${/orders}`,\n  JSON.stringify({ item: "${pizza}" }),\n  {\n    headers: { "Content-Type": "application/json" },\n    tags: { name: "${POST /orders}" },\n  },\n);\ncheck(res, { "status is 2xx": (r) => r.status >= 200 && r.status < 300 });\n// Add Extract rule: source=json path=$.data.id matchLabel="POST /orders"',
  },
  {
    label: "k6-soak",
    detail: "Memory-safe long-running soak options",
    template:
      'export const options = {\n  discardResponseBodies: true,\n  stages: [\n    { duration: "${5m}", target: ${25} },\n    { duration: "${4h}", target: ${25} },\n    { duration: "${5m}", target: 0 },\n  ],\n  thresholds: {\n    http_req_failed: ["rate<0.01"],\n    http_req_duration: ["p(95)<500"],\n  },\n};',
  },
];

/** Concise VS Code–style documentation for k6 globals, methods, options & JS helpers. */
const K6_DOCS: Record<string, DocEntry> = {
  __ENV: {
    signature: "__ENV: Record<string, string>",
    module: "k6",
    summary: "Key-value map of environment variables and encrypted secrets injected at runtime.",
    example: "const url = __ENV.BASE_URL;",
  },
  __VU: {
    signature: "__VU: number",
    module: "k6",
    summary: "1-based identifier of the current virtual user inside the running test.",
  },
  __ITER: {
    signature: "__ITER: number",
    module: "k6",
    summary: "0-based iteration counter for the current virtual user.",
  },
  check: {
    signature: "check(val, sets, tags?) → boolean",
    module: "k6",
    summary:
      "Asserts one or more predicates on a value without aborting the iteration. Returns true if all checks pass.",
    example: 'check(res, { "is 200": (r) => r.status === 200 });',
  },
  sleep: {
    signature: "sleep(seconds: number) → void",
    module: "k6",
    summary: "Suspends the current VU for the specified duration in seconds (supports decimals).",
    example: "sleep(1.5);",
  },
  group: {
    signature: "group(name: string, fn: () => T) → T",
    module: "k6",
    summary:
      "Groups related requests and checks under a named transaction metric (group_duration).",
  },
  open: {
    signature: 'open(path: string, mode?: "b") → string | ArrayBuffer',
    module: "k6",
    summary:
      'Reads a file relative to the script. Must be called in init context; pass "b" for binary data.',
    example: 'const data = JSON.parse(open("./data/users.json"));',
  },
  fail: {
    signature: "fail(message?: string) → never",
    module: "k6",
    summary: "Immediately aborts the current VU iteration and logs an error message.",
  },
  randomSeed: {
    signature: "randomSeed(seed: number) → void",
    module: "k6",
    summary: "Seeds the PRNG so Math.random() produces repeatable results across runs.",
  },
  options: {
    signature: "export const options: Options",
    module: "k6",
    summary:
      "Configures VUs, duration, stages, scenarios, thresholds, and HTTP defaults for the test.",
  },
  setup: {
    signature: "export function setup() → data",
    module: "k6",
    summary:
      "Lifecycle hook executed once before VUs start. Its JSON-serializable return value is passed to default() and teardown().",
  },
  teardown: {
    signature: "export function teardown(data) → void",
    module: "k6",
    summary: "Lifecycle hook executed once after all VUs finish, receiving data from setup().",
  },
  handleSummary: {
    signature: "export function handleSummary(data) → Record<string, string>",
    module: "k6",
    summary: "Customizes end-of-test summary output written to stdout or files.",
  },
  SharedArray: {
    signature: "new SharedArray(name, fn) → readonly T[]",
    module: "k6/data",
    summary:
      "Parses large CSV/JSON fixtures once in init context and shares the read-only array across all VUs to save memory.",
  },
  Counter: {
    signature: "new Counter(name, isTime?) → Metric",
    module: "k6/metrics",
    summary: "Custom cumulative metric that sums all values passed to .add(value, tags?).",
  },
  Gauge: {
    signature: "new Gauge(name, isTime?) → Metric",
    module: "k6/metrics",
    summary: "Custom metric storing the latest, min, and max values recorded with .add().",
  },
  Rate: {
    signature: "new Rate(name, isTime?) → Metric",
    module: "k6/metrics",
    summary: "Custom metric tracking the percentage of non-zero/true values passed to .add().",
  },
  Trend: {
    signature: "new Trend(name, isTime?) → Metric",
    module: "k6/metrics",
    summary: "Custom timing/numeric metric computing avg, min, max, med, and percentiles.",
  },
  http: {
    signature: "import http from 'k6/http'",
    module: "k6/http",
    summary:
      "Built-in HTTP/1.1 & HTTP/2 client supporting GET, POST, PUT, PATCH, DELETE, and batch.",
  },
  exec: {
    signature: "import exec from 'k6/execution'",
    module: "k6/execution",
    summary: "Runtime metadata for the active scenario, VU, instance stats, and test.abort().",
  },
  encoding: {
    signature: "import encoding from 'k6/encoding'",
    module: "k6/encoding",
    summary: "Fast Base64 encoding and decoding utilities.",
  },
  crypto: {
    signature: "import crypto from 'k6/crypto'",
    module: "k6/crypto",
    summary: "Cryptographic hashing (SHA-256, SHA-512, MD5), HMAC signing, and random bytes.",
  },
  ws: {
    signature: "import ws from 'k6/ws'",
    module: "k6/ws",
    summary: "WebSocket client for bidirectional real-time load testing.",
  },
  b64encode: {
    signature: "b64encode(input, encoding?) → string",
    module: "k6/encoding",
    summary: "Encodes a string or ArrayBuffer to Base64.",
  },
  b64decode: {
    signature: "b64decode(input, encoding?, format?) → string | ArrayBuffer",
    module: "k6/encoding",
    summary: "Decodes a Base64 string back into text or binary data.",
  },
  // http.* methods
  "http.get": {
    signature: "http.get(url, params?) → Response",
    module: "k6/http",
    summary: "Issues an HTTP GET request and returns the Response object.",
    example: 'const res = http.get(url, { tags: { name: "GET /items" } });',
  },
  "http.post": {
    signature: "http.post(url, body?, params?) → Response",
    module: "k6/http",
    summary: "Issues an HTTP POST request with an optional string/object/binary body.",
    example:
      'http.post(url, JSON.stringify(payload), {\n  headers: { "Content-Type": "application/json" },\n});',
  },
  "http.put": {
    signature: "http.put(url, body?, params?) → Response",
    module: "k6/http",
    summary: "Issues an HTTP PUT request to replace a target resource.",
  },
  "http.patch": {
    signature: "http.patch(url, body?, params?) → Response",
    module: "k6/http",
    summary: "Issues an HTTP PATCH request to partially update a resource.",
  },
  "http.del": {
    signature: "http.del(url, body?, params?) → Response",
    module: "k6/http",
    summary: "Issues an HTTP DELETE request (named del because delete is a JS keyword).",
  },
  "http.head": {
    signature: "http.head(url, params?) → Response",
    module: "k6/http",
    summary: "Issues an HTTP HEAD request returning only response headers and status.",
  },
  "http.options": {
    signature: "http.options(url, body?, params?) → Response",
    module: "k6/http",
    summary: "Issues an HTTP OPTIONS request for CORS or capability discovery.",
  },
  "http.request": {
    signature: "http.request(method, url, body?, params?) → Response",
    module: "k6/http",
    summary: "Issues a request using any arbitrary HTTP method verb.",
  },
  "http.batch": {
    signature: "http.batch(requests) → Response[]",
    module: "k6/http",
    summary: "Sends multiple HTTP requests concurrently in parallel from a single VU.",
  },
  "http.url": {
    signature: "http.url`https://api.example.com/users/${id}`",
    module: "k6/http",
    summary:
      "Tagged template literal that prevents high-cardinality metric names for dynamic URLs.",
  },
  "http.setResponseCallback": {
    signature: "http.setResponseCallback(callback) → void",
    module: "k6/http",
    summary: "Overrides which HTTP status codes k6 counts as successful in http_req_failed.",
  },
  "http.expectedStatuses": {
    signature: "http.expectedStatuses(...statuses) → ResponseCallback",
    module: "k6/http",
    summary: "Builds a response callback marking specific status codes or ranges as non-errors.",
    example: "http.setResponseCallback(http.expectedStatuses({ min: 200, max: 399 }, 404));",
  },
  // Response members
  status: {
    signature: "res.status: number",
    module: "Response",
    summary: "Numeric HTTP response status code (e.g. 200, 404, 500).",
  },
  status_text: {
    signature: "res.status_text: string",
    module: "Response",
    summary: "HTTP status reason phrase (e.g. '200 OK').",
  },
  body: {
    signature: "res.body: string | ArrayBuffer | null",
    module: "Response",
    summary: "Raw response body (null when discardResponseBodies: true).",
  },
  headers: {
    signature: "res.headers: Record<string, string>",
    module: "Response",
    summary: "Map of HTTP response headers.",
  },
  cookies: {
    signature: "res.cookies: Record<string, Cookie[]>",
    module: "Response",
    summary: "Cookies returned in the Set-Cookie response headers.",
  },
  timings: {
    signature: "res.timings: ResponseTimings",
    module: "Response",
    summary:
      "Breakdown of duration, blocked, connecting, tls_handshaking, sending, waiting, and receiving (ms).",
  },
  json: {
    signature: "res.json(selector?: string) → any",
    module: "Response",
    summary: "Parses the JSON body and optionally extracts a nested field using gjson syntax.",
    example: 'const token = res.json("data.token");',
  },
  html: {
    signature: "res.html(selector?: string) → Selection",
    module: "Response",
    summary: "Parses HTML body using CSS selectors (goquery/jQuery style).",
  },
  submitForm: {
    signature: "res.submitForm(params?) → Response",
    module: "Response",
    summary: "Submits an HTML form found in the response body.",
  },
  clickLink: {
    signature: "res.clickLink(params?) → Response",
    module: "Response",
    summary: "Follows an anchor link found in the HTML response body.",
  },
  // Key k6 options
  vus: {
    signature: "vus: number",
    module: "options",
    summary: "Number of concurrent virtual users to run.",
  },
  duration: {
    signature: "duration: string",
    module: "options",
    summary: 'Total test duration (e.g. "30s", "5m", "1h").',
  },
  iterations: {
    signature: "iterations: number",
    module: "options",
    summary: "Fixed total number of script iterations shared across all VUs.",
  },
  maxDuration: {
    signature: "maxDuration: string",
    module: "options",
    summary: "Maximum wall-clock time allowed for shared/per-VU iteration executors.",
  },
  stages: {
    signature: "stages: Array<{ duration: string; target: number }>",
    module: "options",
    summary: "Ramps VU count up and down over timed phases.",
  },
  scenarios: {
    signature: "scenarios: Record<string, Scenario>",
    module: "options",
    summary: "Defines multiple independent workloads and arrival-rate executors in one script.",
  },
  thresholds: {
    signature: "thresholds: Record<string, string[]>",
    module: "options",
    summary: "Pass/fail SLO expressions evaluated against test metrics.",
    example: 'thresholds: { http_req_duration: ["p(95)<500"], http_req_failed: ["rate<0.01"] }',
  },
  discardResponseBodies: {
    signature: "discardResponseBodies: boolean",
    module: "options",
    summary: "Drops response bodies after read to dramatically reduce RAM usage in soak tests.",
  },
  gracefulStop: {
    signature: "gracefulStop: string",
    module: "options",
    summary: 'Time to wait for in-flight iterations to complete when stopping (default "30s").',
  },
  gracefulRampDown: {
    signature: "gracefulRampDown: string",
    module: "options",
    summary: "Grace period allowing VUs to finish their current iteration while ramping down.",
  },
  noConnectionReuse: {
    signature: "noConnectionReuse: boolean",
    module: "options",
    summary: "Disables HTTP keep-alive connection reuse across requests.",
  },
  batch: {
    signature: "batch: number",
    module: "options",
    summary: "Max parallel requests per VU allowed in http.batch() (default 20).",
  },
  batchPerHost: {
    signature: "batchPerHost: number",
    module: "options",
    summary: "Max parallel requests per host in http.batch() (default 6).",
  },
  httpDebug: {
    signature: 'httpDebug: "true" | "full"',
    module: "options",
    summary: 'Logs raw HTTP requests and responses ("full" also includes bodies).',
  },
  insecureSkipTLSVerify: {
    signature: "insecureSkipTLSVerify: boolean",
    module: "options",
    summary: "Skips TLS certificate verification for self-signed staging endpoints.",
  },
  summaryTrendStats: {
    signature: "summaryTrendStats: string[]",
    module: "options",
    summary:
      'Metrics columns included in summary (e.g. ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"]).',
  },
  // Core JS helpers
  console: {
    signature: "console",
    module: "global",
    summary: "Structured output logging to the live k6 run console.",
  },
  "console.log": {
    signature: "console.log(...data) → void",
    module: "console",
    summary: "Writes an informational line to the run log stream.",
  },
  JSON: {
    signature: "JSON",
    module: "global",
    summary: "Built-in JSON serialization and parsing namespace.",
  },
  "JSON.parse": {
    signature: "JSON.parse(text: string) → any",
    module: "JSON",
    summary: "Parses a JSON string into a JavaScript value.",
  },
  "JSON.stringify": {
    signature: "JSON.stringify(value, replacer?, space?) → string",
    module: "JSON",
    summary: "Serializes a JavaScript value into a JSON string.",
  },
  "Math.random": {
    signature: "Math.random() → number",
    module: "Math",
    summary: "Returns a pseudo-random floating-point number in [0, 1).",
  },
  "Date.now": {
    signature: "Date.now() → number",
    module: "Date",
    summary: "Returns the current Unix timestamp in milliseconds.",
  },
  "Object.keys": {
    signature: "Object.keys(obj) → string[]",
    module: "Object",
    summary: "Returns an array of an object's own enumerable string property names.",
  },
  "Array.isArray": {
    signature: "Array.isArray(value) → boolean",
    module: "Array",
    summary: "Returns true if value is an Array.",
  },
  "exec.test.abort": {
    signature: "exec.test.abort(reason?: string) → never",
    module: "k6/execution",
    summary: "Aborts the entire load test immediately with an optional reason string.",
  },
};

function stripSnippetPlaceholders(template: string): string {
  return template.replace(/\$\{([^}:]*)(?::([^}]*))?\}/g, (_, a, b) => b ?? a ?? "");
}

/** Build a compact, XSS-safe VS Code–style documentation card node. */
function renderDocCard(entry: DocEntry): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "lt-doc";

  if (entry.signature || entry.module) {
    const head = document.createElement("div");
    head.className = "lt-doc-head";
    if (entry.signature) {
      const sig = document.createElement("code");
      sig.className = "lt-doc-sig";
      sig.textContent = entry.signature;
      head.appendChild(sig);
    }
    if (entry.module) {
      const mod = document.createElement("span");
      mod.className = "lt-doc-mod";
      mod.textContent = entry.module;
      head.appendChild(mod);
    }
    wrap.appendChild(head);
  }

  const body = document.createElement("p");
  body.className = "lt-doc-body";
  body.textContent = entry.summary;
  wrap.appendChild(body);

  if (entry.example) {
    const pre = document.createElement("pre");
    pre.className = "lt-doc-example";
    const code = document.createElement("code");
    code.textContent = entry.example;
    pre.appendChild(code);
    wrap.appendChild(pre);
  }

  return wrap;
}

function attachInfo(item: Completion, docKey?: string): Completion {
  const entry = K6_DOCS[docKey ?? item.label];
  if (!entry) return item;
  return { ...item, info: () => renderDocCard(entry) };
}

const K6_GLOBALS: Completion[] = (
  [
    { label: "__ENV", type: "variable", detail: "env", boost: 3 },
    { label: "__VU", type: "variable", detail: "number", boost: 2 },
    { label: "__ITER", type: "variable", detail: "number", boost: 2 },
    { label: "http", type: "namespace", detail: "k6/http", boost: 3 },
    { label: "exec", type: "namespace", detail: "k6/execution", boost: 2 },
    { label: "encoding", type: "namespace", detail: "k6/encoding" },
    { label: "crypto", type: "namespace", detail: "k6/crypto" },
    { label: "ws", type: "namespace", detail: "k6/ws" },
    { label: "open", type: "function", detail: "(path, mode?)", boost: 2 },
    { label: "check", type: "function", detail: "(val, sets, tags?)", boost: 3 },
    { label: "sleep", type: "function", detail: "(seconds)", boost: 3 },
    { label: "group", type: "function", detail: "(name, fn)", boost: 2 },
    { label: "fail", type: "function", detail: "(message?)" },
    { label: "randomSeed", type: "function", detail: "(seed)" },
    { label: "options", type: "property", detail: "Options", boost: 2 },
    { label: "setup", type: "function", detail: "() → data" },
    { label: "teardown", type: "function", detail: "(data) → void" },
    { label: "handleSummary", type: "function", detail: "(data) → Summary" },
    { label: "SharedArray", type: "class", detail: "k6/data", boost: 2 },
    { label: "Counter", type: "class", detail: "k6/metrics", boost: 2 },
    { label: "Gauge", type: "class", detail: "k6/metrics", boost: 2 },
    { label: "Rate", type: "class", detail: "k6/metrics", boost: 2 },
    { label: "Trend", type: "class", detail: "k6/metrics", boost: 2 },
    { label: "b64encode", type: "function", detail: "k6/encoding" },
    { label: "b64decode", type: "function", detail: "k6/encoding" },
  ] satisfies Completion[]
).map((c) => attachInfo(c));

const K6_OPTION_KEYS: Completion[] = (
  [
    { label: "vus", type: "property", detail: "number" },
    { label: "duration", type: "property", detail: "string" },
    { label: "iterations", type: "property", detail: "number" },
    { label: "maxDuration", type: "property", detail: "string" },
    { label: "stages", type: "property", detail: "Stage[]" },
    { label: "scenarios", type: "property", detail: "Record<Scenario>" },
    { label: "thresholds", type: "property", detail: "Record<Rule[]>" },
    { label: "discardResponseBodies", type: "property", detail: "boolean" },
    { label: "gracefulStop", type: "property", detail: "string" },
    { label: "gracefulRampDown", type: "property", detail: "string" },
    { label: "noConnectionReuse", type: "property", detail: "boolean" },
    { label: "noVUConnectionReuse", type: "property", detail: "boolean" },
    { label: "userAgent", type: "property", detail: "string" },
    { label: "batch", type: "property", detail: "number" },
    { label: "batchPerHost", type: "property", detail: "number" },
    { label: "httpDebug", type: "property", detail: "string" },
    { label: "insecureSkipTLSVerify", type: "property", detail: "boolean" },
    { label: "setupTimeout", type: "property", detail: "string" },
    { label: "teardownTimeout", type: "property", detail: "string" },
    { label: "summaryTrendStats", type: "property", detail: "string[]" },
    { label: "summaryTimeUnit", type: "property", detail: "string" },
    { label: "tags", type: "property", detail: "Record<string>" },
    { label: "systemTags", type: "property", detail: "string[]" },
    { label: "hosts", type: "property", detail: "Record<string>" },
    { label: "env", type: "property", detail: "Record<string>" },
    { label: "ext", type: "property", detail: "object" },
    { label: "dns", type: "property", detail: "DNSConfig" },
    { label: "tlsVersion", type: "property", detail: "TLSConfig" },
    { label: "throw", type: "property", detail: "boolean" },
  ] satisfies Completion[]
).map((c) => attachInfo(c));

const JS_KEYWORDS: Completion[] = [
  "const",
  "let",
  "var",
  "function",
  "async",
  "await",
  "return",
  "import",
  "export",
  "default",
  "from",
  "if",
  "else",
  "for",
  "of",
  "in",
  "while",
  "switch",
  "case",
  "break",
  "continue",
  "try",
  "catch",
  "finally",
  "throw",
  "new",
  "typeof",
  "instanceof",
  "class",
  "extends",
  "super",
  "this",
  "true",
  "false",
  "null",
  "undefined",
].map((kw) => ({ label: kw, type: "keyword", detail: "keyword", boost: -1 }));

const JS_GLOBALS: Completion[] = (
  [
    { label: "console", type: "variable", detail: "global" },
    { label: "JSON", type: "namespace", detail: "global" },
    { label: "Math", type: "namespace", detail: "global" },
    { label: "Date", type: "class", detail: "global" },
    { label: "Array", type: "class", detail: "global" },
    { label: "Object", type: "class", detail: "global" },
    { label: "String", type: "class", detail: "global" },
    { label: "Number", type: "class", detail: "global" },
    { label: "Boolean", type: "class", detail: "global" },
    { label: "Promise", type: "class", detail: "global" },
    { label: "Map", type: "class", detail: "global" },
    { label: "Set", type: "class", detail: "global" },
    { label: "RegExp", type: "class", detail: "global" },
    { label: "Error", type: "class", detail: "global" },
    { label: "URL", type: "class", detail: "global" },
    { label: "URLSearchParams", type: "class", detail: "global" },
    { label: "parseInt", type: "function", detail: "(str, radix?)" },
    { label: "parseFloat", type: "function", detail: "(str)" },
    { label: "isNaN", type: "function", detail: "(value)" },
    { label: "encodeURIComponent", type: "function", detail: "(str)" },
    { label: "decodeURIComponent", type: "function", detail: "(str)" },
  ] satisfies Completion[]
).map((c) => attachInfo(c));

const HTTP_METHODS: Completion[] = (
  [
    { label: "get", type: "method", detail: "(url, params?) → Response" },
    { label: "post", type: "method", detail: "(url, body?, params?) → Response" },
    { label: "put", type: "method", detail: "(url, body?, params?) → Response" },
    { label: "patch", type: "method", detail: "(url, body?, params?) → Response" },
    { label: "del", type: "method", detail: "(url, body?, params?) → Response" },
    { label: "head", type: "method", detail: "(url, params?) → Response" },
    { label: "options", type: "method", detail: "(url, body?, params?) → Response" },
    { label: "request", type: "method", detail: "(method, url, body?, params?)" },
    { label: "batch", type: "method", detail: "(requests) → Response[]" },
    { label: "url", type: "method", detail: "`template`" },
    { label: "setResponseCallback", type: "method", detail: "(callback)" },
    { label: "expectedStatuses", type: "function", detail: "(...statuses)" },
  ] satisfies Completion[]
).map((c) => attachInfo(c, `http.${c.label}`));

const RESPONSE_MEMBERS: Completion[] = (
  [
    { label: "status", type: "property", detail: "number" },
    { label: "status_text", type: "property", detail: "string" },
    { label: "body", type: "property", detail: "string | ArrayBuffer" },
    { label: "headers", type: "property", detail: "Record<string>" },
    { label: "cookies", type: "property", detail: "Record<Cookie[]>" },
    { label: "url", type: "property", detail: "string" },
    { label: "method", type: "property", detail: "string" },
    { label: "timings", type: "property", detail: "ResponseTimings" },
    { label: "error", type: "property", detail: "string" },
    { label: "error_code", type: "property", detail: "number" },
    { label: "json", type: "method", detail: "(selector?) → any" },
    { label: "html", type: "method", detail: "(selector?) → Selection" },
    { label: "submitForm", type: "method", detail: "(params?) → Response" },
    { label: "clickLink", type: "method", detail: "(params?) → Response" },
  ] satisfies Completion[]
).map((c) => attachInfo(c));

const EXEC_PROPS: Completion[] = [
  { label: "scenario", type: "property", detail: "ScenarioInfo" },
  { label: "vu", type: "property", detail: "VUInfo" },
  { label: "instance", type: "property", detail: "InstanceInfo" },
  { label: "test", type: "property", detail: "TestInfo" },
];

const EXEC_SUB_PROPS: Record<string, Completion[]> = {
  scenario: [
    { label: "name", type: "property", detail: "string" },
    { label: "executor", type: "property", detail: "string" },
    { label: "startTime", type: "property", detail: "number" },
    { label: "progress", type: "property", detail: "number" },
    { label: "iterationInInstance", type: "property", detail: "number" },
    { label: "iterationInTest", type: "property", detail: "number" },
  ],
  vu: [
    { label: "idInInstance", type: "property", detail: "number" },
    { label: "idInTest", type: "property", detail: "number" },
    { label: "iterationInInstance", type: "property", detail: "number" },
    { label: "iterationInScenario", type: "property", detail: "number" },
    { label: "metrics", type: "property", detail: "{ tags }" },
  ],
  instance: [
    { label: "vusActive", type: "property", detail: "number" },
    { label: "vusInitialized", type: "property", detail: "number" },
    { label: "iterationsCompleted", type: "property", detail: "number" },
    { label: "iterationsInterrupted", type: "property", detail: "number" },
    { label: "currentTestRunDuration", type: "property", detail: "number" },
  ],
  test: [
    attachInfo({ label: "abort", type: "method", detail: "(reason?)" }, "exec.test.abort"),
    { label: "options", type: "property", detail: "Options" },
  ],
};

const MEMBER_MAP: Record<string, Completion[]> = {
  http: HTTP_METHODS,
  exec: EXEC_PROPS,
  res: RESPONSE_MEMBERS,
  response: RESPONSE_MEMBERS,
  resp: RESPONSE_MEMBERS,
  console: [
    attachInfo({ label: "log", type: "method", detail: "(...data)" }, "console.log"),
    { label: "warn", type: "method", detail: "(...data)" },
    { label: "error", type: "method", detail: "(...data)" },
    { label: "info", type: "method", detail: "(...data)" },
    { label: "debug", type: "method", detail: "(...data)" },
  ],
  JSON: [
    attachInfo({ label: "parse", type: "method", detail: "(text) → any" }, "JSON.parse"),
    attachInfo(
      { label: "stringify", type: "method", detail: "(value, replacer?, space?)" },
      "JSON.stringify",
    ),
  ],
  Math: [
    { label: "floor", type: "method", detail: "(x) → number" },
    { label: "ceil", type: "method", detail: "(x) → number" },
    { label: "round", type: "method", detail: "(x) → number" },
    attachInfo({ label: "random", type: "method", detail: "() → 0..1" }, "Math.random"),
    { label: "min", type: "method", detail: "(...values)" },
    { label: "max", type: "method", detail: "(...values)" },
    { label: "abs", type: "method", detail: "(x)" },
    { label: "pow", type: "method", detail: "(x, y)" },
    { label: "sqrt", type: "method", detail: "(x)" },
  ],
  Date: [
    attachInfo({ label: "now", type: "method", detail: "() → number" }, "Date.now"),
    { label: "parse", type: "method", detail: "(dateString)" },
    { label: "UTC", type: "method", detail: "(year, month, ...)" },
  ],
  Array: [
    attachInfo({ label: "isArray", type: "method", detail: "(val) → boolean" }, "Array.isArray"),
    { label: "from", type: "method", detail: "(iterable)" },
    { label: "of", type: "method", detail: "(...items)" },
  ],
  Object: [
    attachInfo({ label: "keys", type: "method", detail: "(obj) → string[]" }, "Object.keys"),
    { label: "values", type: "method", detail: "(obj) → any[]" },
    { label: "entries", type: "method", detail: "(obj) → [k, v][]" },
    { label: "assign", type: "method", detail: "(target, ...sources)" },
    { label: "fromEntries", type: "method", detail: "(entries)" },
    { label: "freeze", type: "method", detail: "(obj)" },
  ],
  encoding: [
    attachInfo({ label: "b64encode", type: "method", detail: "(input, encoding?)" }),
    attachInfo({ label: "b64decode", type: "method", detail: "(input, encoding?, format?)" }),
  ],
  crypto: [
    { label: "sha256", type: "method", detail: "(input, outputEncoding)" },
    { label: "sha512", type: "method", detail: "(input, outputEncoding)" },
    { label: "md5", type: "method", detail: "(input, outputEncoding)" },
    { label: "hmac", type: "method", detail: "(algorithm, secret, data, enc)" },
    { label: "randomBytes", type: "method", detail: "(size) → ArrayBuffer" },
  ],
};

const K6_MODULES: Completion[] = [
  { label: "k6", type: "namespace", detail: "check, sleep, group" },
  { label: "k6/http", type: "namespace", detail: "HTTP client" },
  { label: "k6/metrics", type: "namespace", detail: "Counter, Gauge, Rate, Trend" },
  { label: "k6/data", type: "namespace", detail: "SharedArray" },
  { label: "k6/execution", type: "namespace", detail: "runtime info" },
  { label: "k6/encoding", type: "namespace", detail: "base64 helpers" },
  { label: "k6/crypto", type: "namespace", detail: "hashing & hmac" },
  { label: "k6/ws", type: "namespace", detail: "WebSocket client" },
];

const SNIPPET_COMPLETIONS: Completion[] = K6_SNIPPETS.map((s) =>
  snippetCompletion(s.template, {
    label: s.label,
    detail: "snippet",
    type: "snippet",
    boost: 1,
    info: () =>
      renderDocCard({
        signature: s.label,
        module: "snippet",
        summary: s.detail,
        example: stripSnippetPlaceholders(s.template),
      }),
  }),
);

const KIND_GLYPHS: Record<string, string> = {
  function: "f",
  method: "m",
  class: "C",
  interface: "I",
  type: "T",
  variable: "v",
  constant: "K",
  property: "p",
  namespace: "M",
  keyword: "k",
  snippet: "◇",
  text: "·",
};

/** Minimal, unboxed kind glyph for compact CM6 autocomplete rows. */
export const K6_COMPLETION_OPTIONS = [
  {
    render(completion: Completion) {
      const kind = (completion.type ?? "text").split(/\s+/)[0] ?? "text";
      const el = document.createElement("span");
      el.className = `lt-ck-ico lt-ck-ico-${kind}`;
      el.setAttribute("aria-hidden", "true");
      el.textContent = KIND_GLYPHS[kind] ?? "·";
      return el;
    },
    position: 20,
  },
];

export function k6CompletionOptionClass(completion: Completion): string {
  const kind = (completion.type ?? "text").split(/\s+/)[0] ?? "text";
  return `lt-ck-opt lt-ck-opt-${kind}`;
}

/** Lightweight VS Code–style hover docs for k6 functions, methods, globals & options. */
export function createK6HoverDocs(): Extension {
  return hoverTooltip(
    (view, pos) => {
      const line = view.state.doc.lineAt(pos);
      const col = pos - line.from;
      const text = line.text;

      // Expand to dotted identifier (e.g. `http.get`, `exec.test.abort`, `console.log`).
      let start = col;
      let end = col;
      while (start > 0 && /[\w$.]/.test(text[start - 1] ?? "")) start--;
      while (end < text.length && /[\w$]/.test(text[end] ?? "")) end++;
      const dotted = text.slice(start, end);

      let wordStart = col;
      while (wordStart > 0 && /[\w$]/.test(text[wordStart - 1] ?? "")) wordStart--;
      const word = text.slice(wordStart, end);
      if (!word) return null;

      const entry = K6_DOCS[dotted] ?? K6_DOCS[word];
      if (!entry) return null;

      const from = line.from + (K6_DOCS[dotted] ? start : wordStart);
      const to = line.from + end;
      return {
        pos: from,
        end: to,
        above: true,
        create() {
          const dom = renderDocCard(entry);
          dom.classList.add("lt-doc-hover");
          return { dom };
        },
      };
    },
    { hoverTime: 320 },
  );
}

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
      return {
        from: envMatch.from + "__ENV.".length,
        options: vars.map((v) => ({
          label: v.key,
          type: "variable",
          detail: v.secret
            ? "secret"
            : v.value
              ? v.value.length > 24
                ? `${v.value.slice(0, 24)}…`
                : v.value
              : "env",
          info: v.secret
            ? () =>
                renderDocCard({
                  signature: `__ENV.${v.key}`,
                  module: "secret",
                  summary: "Encrypted environment secret injected securely at runtime.",
                })
            : v.value
              ? () =>
                  renderDocCard({
                    signature: `__ENV.${v.key}`,
                    module: "env",
                    summary: `Active environment value: ${v.value}`,
                  })
              : undefined,
          boost: 5,
        })),
        validFor: /^\w*$/,
      };
    }

    // 2. Nested `exec.<subprop>.` completions.
    const execSub = context.matchBefore(/\bexec\.(scenario|vu|instance|test)\.\w*/);
    if (execSub) {
      const parts = execSub.text.split(".");
      const key = parts[1] ?? "";
      const opts = EXEC_SUB_PROPS[key];
      if (opts) {
        return {
          from: execSub.from + execSub.text.lastIndexOf(".") + 1,
          options: opts,
          validFor: /^\w*$/,
        };
      }
    }

    // 3. Member completions (`http.`, `exec.`, `res.`, `console.`, `JSON.`, `Math.`, etc.).
    const memberMatch = context.matchBefore(/\b([A-Za-z_$][\w$]*)\.\w*/);
    if (memberMatch) {
      const dotIdx = memberMatch.text.indexOf(".");
      const objName = memberMatch.text.slice(0, dotIdx);
      const members = MEMBER_MAP[objName];
      if (members) {
        return {
          from: memberMatch.from + dotIdx + 1,
          options: members,
          validFor: /^\w*$/,
        };
      }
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
          detail: p.endsWith(".csv") || p.endsWith(".json") ? "data" : "file",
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
            detail: "module",
            boost: 4,
          })),
        ],
        validFor: /^[^"']*$/,
      };
    }

    // 5. General word completion: k6 globals + option keys + snippets + JS globals/keywords + local symbols.
    const word = context.matchBefore(/[\w$-]+/);
    if (!word || (word.from === word.to && !context.explicit)) return null;

    const seen = new Set<string>();
    const options: Completion[] = [];
    const pushAll = (items: Completion[]) => {
      for (const item of items) {
        if (!seen.has(item.label)) {
          seen.add(item.label);
          options.push(item);
        }
      }
    };

    pushAll(K6_GLOBALS);
    pushAll(K6_OPTION_KEYS);
    pushAll(SNIPPET_COMPLETIONS);
    pushAll(JS_GLOBALS);
    pushAll(JS_KEYWORDS);
    pushAll(
      extractScriptSymbols(doc.toString()).map((sym) => ({
        label: sym.name,
        type: sym.kind === "const" ? "variable" : "function",
        detail: sym.kind === "const" ? "local" : "fn",
        boost: 1,
      })),
    );

    return {
      from: word.from,
      options,
      validFor: /^[\w$-]*$/,
    };
  };
}
