import { monaco } from "@/features/databases/monaco-setup";

const K6_TYPES = `
declare const __ENV: Record<string, string | undefined>;
declare const __VU: number;
declare const __ITER: number;
declare function open(path: string, mode?: "b"): string;

declare module "k6" {
  export interface Checkers<T> { [description: string]: (value: T) => boolean }
  export function check<T>(value: T, checkers: Checkers<T>, tags?: Record<string, string>): boolean;
  export function sleep(seconds: number): void;
  export function group<T>(name: string, fn: () => T): T;
  export function fail(message?: string): never;
  export function randomSeed(seed: number): void;
}

declare module "k6/http" {
  export interface Timings {
    blocked: number; connecting: number; tlsHandshaking: number; sending: number;
    waiting: number; receiving: number; duration: number;
  }
  export interface Response {
    status: number; body: string | null; headers: Record<string, string>;
    timings: Timings; url: string; error: string; error_code: number;
    json(selector?: string): any;
    cookies: Record<string, Array<{ name: string; value: string }>>;
  }
  export interface Params {
    headers?: Record<string, string>;
    tags?: Record<string, string>;
    timeout?: string | number;
    redirects?: number;
    responseType?: "text" | "binary" | "none";
    auth?: "basic" | "digest" | "ntlm";
  }
  type Body = string | Record<string, unknown> | ArrayBuffer | null;
  const http: {
    get(url: string, params?: Params): Response;
    post(url: string, body?: Body, params?: Params): Response;
    put(url: string, body?: Body, params?: Params): Response;
    patch(url: string, body?: Body, params?: Params): Response;
    del(url: string, body?: Body, params?: Params): Response;
    head(url: string, params?: Params): Response;
    options(url: string, body?: Body, params?: Params): Response;
    request(method: string, url: string, body?: Body, params?: Params): Response;
    batch(requests: Array<[string, string, Body?, Params?]> | Record<string, unknown>): Response[];
    url(strings: TemplateStringsArray, ...values: unknown[]): string;
  };
  export default http;
}

declare module "k6/metrics" {
  class Metric { constructor(name: string, isTime?: boolean); add(value: number | boolean, tags?: Record<string, string>): void }
  export class Counter extends Metric {}
  export class Gauge extends Metric {}
  export class Rate extends Metric {}
  export class Trend extends Metric {}
}

declare module "k6/data" {
  export class SharedArray<T = any> extends Array<T> { constructor(name: string, loader: () => T[]) }
}

declare module "k6/execution" {
  const exec: {
    scenario: { name: string; iterationInTest: number; startTime: number };
    vu: { idInTest: number; iterationInScenario: number };
    test: { abort(reason?: string): void };
  };
  export default exec;
}

declare module "k6/encoding" {
  export function b64encode(input: string | ArrayBuffer, encoding?: "std" | "url"): string;
  export function b64decode(input: string, encoding?: "std" | "url", format?: "s"): string;
}

declare module "k6/crypto" {
  export function sha256(input: string, outputEncoding: "hex" | "base64"): string;
  export function hmac(algorithm: string, secret: string, data: string, outputEncoding: "hex" | "base64"): string;
  export function randomBytes(size: number): ArrayBuffer;
}
`;

interface Snippet {
  label: string;
  detail: string;
  body: string;
}

const SNIPPETS: Snippet[] = [
  {
    label: "k6-get",
    detail: "GET request with a check",
    body: [
      'const res = http.get(`\\${BASE_URL}${1:/path}`, { tags: { name: "${2:GET /path}" } });',
      'check(res, { "status is 200": (r) => r.status === 200 });',
    ].join("\n"),
  },
  {
    label: "k6-post-json",
    detail: "POST a JSON body",
    body: [
      "const res = http.post(",
      "  `\\${BASE_URL}${1:/path}`,",
      '  JSON.stringify({ ${2:name}: "${3:value}" }),',
      '  { headers: { "Content-Type": "application/json" }, tags: { name: "${4:POST /path}" } },',
      ");",
      'check(res, { "status is 2xx": (r) => r.status >= 200 && r.status < 300 });',
    ].join("\n"),
  },
  {
    label: "k6-stages",
    detail: "Ramp up, hold and ramp down",
    body: [
      "stages: [",
      '  { duration: "${1:1m}", target: ${2:20} },',
      '  { duration: "${3:5m}", target: ${2:20} },',
      '  { duration: "${4:1m}", target: 0 },',
      "],",
    ].join("\n"),
  },
  {
    label: "k6-thresholds",
    detail: "Pass/fail SLOs",
    body: [
      "thresholds: {",
      '  http_req_failed: ["rate<${1:0.01}"],',
      '  http_req_duration: ["p(95)<${2:500}"],',
      '  checks: ["rate>${3:0.99}"],',
      "},",
    ].join("\n"),
  },
  {
    label: "k6-shared-array",
    detail: "Load a data file once and share it across VUs",
    body: [
      'import { SharedArray } from "k6/data";',
      "",
      'const ${1:users} = new SharedArray("${1:users}", () =>',
      '  open("${2:./data/users.csv}").split("\\n").slice(1).filter(Boolean).map((line) => line.split(",")),',
      ");",
    ].join("\n"),
  },
  {
    label: "k6-setup-token",
    detail: "Log in once in setup() and share the token",
    body: [
      "export function setup() {",
      "  const res = http.post(`\\${BASE_URL}${1:/auth/login}`, JSON.stringify({",
      "    username: __ENV.${2:USERNAME},",
      "    password: __ENV.${3:PASSWORD},",
      '  }), { headers: { "Content-Type": "application/json" } });',
      '  return { token: res.json("${4:token}") };',
      "}",
    ].join("\n"),
  },
  {
    label: "k6-group",
    detail: "Group related requests",
    body: ['group("${1:checkout}", () => {', "  $0", "});"].join("\n"),
  },
];

let registered = false;

export function registerK6Editor(): void {
  if (registered) return;
  registered = true;
  const defaults = monaco.typescript.javascriptDefaults;
  defaults.addExtraLib(K6_TYPES, "file:///node_modules/@types/k6/index.d.ts");
  defaults.setCompilerOptions({
    ...defaults.getCompilerOptions(),
    allowNonTsExtensions: true,
    allowJs: true,
    checkJs: false,
    target: monaco.typescript.ScriptTarget.ES2020,
    module: monaco.typescript.ModuleKind.ESNext,
    moduleResolution: monaco.typescript.ModuleResolutionKind.NodeJs,
  });
  defaults.setDiagnosticsOptions({
    noSemanticValidation: true,
    noSyntaxValidation: false,
  });

  monaco.languages.registerCompletionItemProvider("javascript", {
    provideCompletionItems(model, position) {
      const word = model.getWordUntilPosition(position);
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };
      return {
        suggestions: SNIPPETS.map((snippet) => ({
          label: snippet.label,
          kind: monaco.languages.CompletionItemKind.Snippet,
          detail: snippet.detail,
          documentation: snippet.body.replace(/\$\{\d+:([^}]*)\}/g, "$1").replace(/\$\d/g, ""),
          insertText: snippet.body,
          insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
          range,
        })),
      };
    },
  });
}

export const K6_SNIPPETS = SNIPPETS;
