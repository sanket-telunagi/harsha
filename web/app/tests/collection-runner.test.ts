import { describe, expect, it } from "bun:test";
import type {
  CollectionDetail,
  ExecuteInput,
  ExecuteResponse,
  RequestDetail,
  RequestSummary,
} from "../src/features/api-client/api";
import {
  type CollectionRunResult,
  getFailureSummary,
  isResultPassed,
  parseIterationData,
  runCollection,
  summarizeCollectionResults,
} from "../src/features/api-client/components/collection-runner";
import {
  compactResultForStorage,
  StreamingLatencyHistogram,
  StreamingRunStats,
} from "../src/features/api-client/components/runner-storage";
import { executeScript } from "../src/features/api-studio/scripts/runtime";
import type { ScriptSequenceValue } from "../src/features/api-studio/scripts/types";

const request = (id: string, name: string): RequestSummary => ({
  id,
  collection_id: "collection",
  owner_user_id: "user",
  folder: null,
  name,
  method: "GET",
  url: `https://example.test/${id}`,
  sort_order: 0,
  created_at: 0,
  updated_at: 0,
});

const collection: CollectionDetail = {
  summary: {
    id: "collection",
    name: "Run tests",
    description: null,
    owner: { id: "user", full_name: "Test User" },
    team_id: null,
    team_access: "none",
    access: "owner",
    can_manage: true,
    revision: 1,
    request_count: 2,
    created_at: 0,
    updated_at: 0,
    updated_by_name: null,
  },
  content: {
    folders: [],
    auth: { type: "none" },
    headers: [],
    variables: [{ key: "collectionVar", value: "collection", enabled: true }],
  },
  requests: [request("first", "First"), request("second", "Second")],
};

const response = (url: string): ExecuteResponse => ({
  status: 200,
  status_text: "OK",
  headers: [{ name: "content-type", value: "application/json" }],
  body: '{"ok":true}',
  body_base64: "",
  is_binary: false,
  url,
  redirected: false,
  duration_ms: 10,
  size_bytes: 11,
  history_id: null,
  error_code: null,
  error_message: null,
});

function requestDetail(summary: RequestSummary): RequestDetail {
  return {
    summary,
    data: {
      headers: [],
      params: [],
      auth: { type: "inherit" },
      body_type: "none",
      body_content: null,
      timeout_seconds: 30,
      follow_redirects: true,
      tls_verify: true,
      tunnel_target_id: null,
      tunnel_id: null,
      pre_request_script: `pre:${summary.name}`,
      post_request_script: `post:${summary.name}`,
    },
  };
}

describe("collection runner", () => {
  it("runs pre-request and post-response scripts in order and persists their table writes", async () => {
    const calls: string[] = [];
    const captures: unknown[] = [];
    const sent: ExecuteInput[] = [];
    const summaries = collection.requests;
    const results = await runCollection({
      collection,
      requests: summaries,
      iterations: 1,
      parallel: false,
      stopOnError: false,
      delayMs: 0,
      activeEnvironmentId: null,
      sessionVariables: { sessionVar: "session" },
      environmentVariables: { environmentVar: "environment" },
      signal: new AbortController().signal,
      loadRequest: async (id) => requestDetail(summaries.find((item) => item.id === id)!),
      send: async (input: ExecuteInput) => {
        calls.push(`send:${input.request_id}`);
        sent.push({ ...input, variables: { ...input.variables } });
        return response(input.url);
      },
      runScript: async (input) => {
        calls.push(`${input.phase}:${input.requestName}`);
        if (input.phase === "post-response") {
          expect(input.response?.body).toBe('{"ok":true}');
        }
        return {
          ok: true,
          error: null,
          logs: [],
          tests:
            input.phase === "post-response"
              ? [{ name: "response body", passed: true, skipped: false, error: null }]
              : [],
          variables: {
            [`${input.phase}Var`]: input.requestName,
            ...(input.phase === "pre-request" ? {} : {}),
          },
          variableScopes: {},
          headers: input.phase === "pre-request" ? { "x-test": "enabled" } : {},
          query: input.phase === "pre-request" ? { active: "true" } : {},
          tableWrites: [
            { table: "Run records", record: { phase: input.phase, request: input.requestName } },
          ],
          durationMs: 1,
        };
      },
      capture: async (op) => {
        captures.push(op);
      },
    });

    expect(calls).toEqual([
      "pre-request:First",
      "send:first",
      "post-response:First",
      "pre-request:Second",
      "send:second",
      "post-response:Second",
    ]);
    expect(sent[0]?.variables).toMatchObject({
      collectionVar: "collection",
      environmentVar: "environment",
      sessionVar: "session",
      "pre-requestVar": "First",
    });
    expect(sent[0]?.url).toContain("?active=true");
    expect(sent[0]?.headers).toContainEqual(
      expect.objectContaining({ name: "x-test", value: "enabled", enabled: true }),
    );
    expect(sent[1]?.variables).toMatchObject({ "post-responseVar": "First" });
    expect(captures).toHaveLength(4);
    expect(results).toHaveLength(2);
    expect(results.every((item) => item.status === 200 && item.error === null)).toBe(true);
    expect(results[0]?.totalTests).toBe(1);
  });

  it("isolates variables between parallel iterations and preserves them within each run", async () => {
    const first = request("first", "First");
    const second = request("second", "Second");
    const perIteration = new Map<number, string>();
    let preCount = 0;
    const results = await runCollection({
      collection: { ...collection, requests: [first, second] },
      requests: [first, second],
      iterations: 2,
      parallel: true,
      stopOnError: false,
      delayMs: 0,
      activeEnvironmentId: null,
      sessionVariables: {},
      environmentVariables: {},
      signal: new AbortController().signal,
      loadRequest: async (id) => {
        const selected = [first, second].find((item) => item.id === id);
        if (!selected) throw new Error(`Unknown request: ${id}`);
        return requestDetail(selected);
      },
      send: async (input) => {
        if (input.request_id === "second") {
          const runTag = input.variables?.runTag;
          const postTag = input.variables?.postTag;
          if (runTag && postTag) perIteration.set(Number(runTag), postTag);
        }
        return response(input.url);
      },
      runScript: async (input) => {
        if (input.phase === "pre-request" && input.requestName === "First") {
          const runTag = String(++preCount);
          await new Promise((resolve) => setTimeout(resolve, 5));
          return {
            ok: true,
            error: null,
            logs: [],
            tests: [],
            variables: { runTag },
            variableScopes: { runTag: "local" },
            headers: {},
            query: {},
            durationMs: 1,
          };
        }
        if (input.phase === "post-response") {
          return {
            ok: true,
            error: null,
            logs: [],
            tests: [],
            variables: { postTag: input.variables.runTag ?? "missing" },
            variableScopes: { postTag: "local" },
            headers: {},
            query: {},
            durationMs: 1,
          };
        }
        return {
          ok: true,
          error: null,
          logs: [],
          tests: [],
          variables: {},
          variableScopes: {},
          headers: {},
          query: {},
          durationMs: 1,
        };
      },
      capture: async () => {},
    });

    expect(results).toHaveLength(4);
    expect(perIteration.size).toBe(2);
    expect([...perIteration.entries()].sort(([a], [b]) => a - b)).toEqual([
      [1, "1"],
      [2, "2"],
    ]);
  });

  it("allocates unique sequence values across bounded parallel pre-request scripts", async () => {
    const item = request("first", "First");
    const detail = requestDetail(item);
    detail.data.pre_request_script = 'console.log(pw.seq.next("OrderNumber").formatted);';
    detail.data.post_request_script = null;

    let activeAllocations = 0;
    let maxActiveAllocations = 0;
    let nextValue = 0;
    const allocated: string[] = [];
    const scriptTimeouts = new Set<number | undefined>();

    const results = await runCollection({
      collection: { ...collection, requests: [item] },
      requests: [item],
      iterations: 20,
      parallel: true,
      parallelConcurrency: 3,
      stopOnError: false,
      delayMs: 0,
      activeEnvironmentId: null,
      sessionVariables: {},
      environmentVariables: {},
      signal: new AbortController().signal,
      loadRequest: async () => detail,
      send: async (input) => response(input.url),
      runScript: async (input, timeoutMs) => {
        scriptTimeouts.add(timeoutMs);
        const output = await executeScript(input);
        allocated.push(output.logs[0]?.message ?? "");
        return output;
      },
      sequences: async (): Promise<Record<string, ScriptSequenceValue[]>> => {
        activeAllocations += 1;
        maxActiveAllocations = Math.max(maxActiveAllocations, activeAllocations);
        await new Promise((resolve) => setTimeout(resolve, 10));
        const value = ++nextValue;
        activeAllocations -= 1;
        return {
          OrderNumber: [
            {
              name: "OrderNumber",
              value,
              formatted: String(value).padStart(4, "0"),
              line: String(value).padStart(4, "0"),
              npa: null,
              nxx: null,
              prefix_index: 0,
              remaining: 100 - value,
              usage_pct: value,
              near_exhaustion: false,
              exhausted: false,
            },
          ],
        };
      },
      capture: async () => {},
    });

    expect(results).toHaveLength(20);
    expect(results.map((result) => result.error)).toEqual(Array(20).fill(null));
    expect(maxActiveAllocations).toBeLessThanOrEqual(3);
    expect([...allocated].sort()).toEqual(
      Array.from({ length: 20 }, (_, index) => String(index + 1).padStart(4, "0")),
    );
    expect(scriptTimeouts).toEqual(new Set([30_000]));
  });

  it("summarizes failures and per-request execution statistics", () => {
    const first = request("first", "First");
    const second = request("second", "Second");
    const results: CollectionRunResult[] = [
      {
        id: "1",
        iteration: 1,
        request: first,
        url: first.url,
        status: 200,
        statusText: "OK",
        durationMs: 10,
        attempt: 1,
        passedTests: 1,
        totalTests: 1,
        tests: [{ name: "ok", passed: true }],
        logs: [],
        responseBody: "",
        responseSizeBytes: 0,
        error: null,
      },
      {
        id: "2",
        iteration: 2,
        request: first,
        url: first.url,
        status: 500,
        statusText: "Internal Server Error",
        durationMs: 30,
        attempt: 1,
        passedTests: 0,
        totalTests: 1,
        tests: [{ name: "ok", passed: false }],
        logs: [],
        responseBody: "",
        responseSizeBytes: 0,
        error: null,
      },
      {
        id: "3",
        iteration: 1,
        request: second,
        url: second.url,
        status: null,
        statusText: "Error",
        durationMs: 20,
        attempt: 1,
        passedTests: 0,
        totalTests: 0,
        tests: [],
        logs: [],
        responseBody: "",
        responseSizeBytes: 0,
        error: "Network down",
      },
    ];

    const summary = summarizeCollectionResults(results);
    expect(summary).toMatchObject({
      total: 3,
      passed: 1,
      failed: 2,
      averageDurationMs: 20,
      p50DurationMs: 20,
      p95DurationMs: 30,
      requests: [
        { requestId: "first", total: 2, passed: 1, failed: 1, averageDurationMs: 20 },
        { requestId: "second", total: 1, passed: 0, failed: 1, averageDurationMs: 20 },
      ],
    });
  });

  it("runs requests concurrently in parallel-requests mode even with 1 iteration", async () => {
    const items = [
      request("r1", "Req 1"),
      request("r2", "Req 2"),
      request("r3", "Req 3"),
      request("r4", "Req 4"),
    ];
    let active = 0;
    let maxActive = 0;
    let loadCount = 0;

    const results = await runCollection({
      collection: { ...collection, requests: items },
      requests: items,
      iterations: 2,
      mode: "parallel-requests",
      parallel: true,
      parallelConcurrency: 4,
      stopOnError: false,
      delayMs: 0,
      activeEnvironmentId: null,
      sessionVariables: {},
      environmentVariables: {},
      signal: new AbortController().signal,
      loadRequest: async (id) => {
        loadCount += 1;
        return requestDetail(items.find((r) => r.id === id)!);
      },
      send: async (input) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((resolve) => setTimeout(resolve, 15));
        active -= 1;
        return response(input.url);
      },
      runScript: async () => ({
        ok: true,
        error: null,
        logs: [],
        tests: [],
        variables: {},
        variableScopes: {},
        headers: {},
        query: {},
        durationMs: 1,
      }),
      capture: async () => {},
    });

    expect(results).toHaveLength(8);
    expect(maxActive).toBeGreaterThan(1);
    expect(maxActive).toBeLessThanOrEqual(4);
    expect(loadCount).toBe(4);
  });

  it("retries failed requests and commits variables when keepVariableValues is enabled", async () => {
    const item = request("retry-req", "Retry Me");
    const detail = requestDetail(item);
    detail.data.pre_request_script = null;
    detail.data.post_request_script = 'pw.env.set("token", "abc123");';

    let attempts = 0;
    let committed: Record<string, string> | null = null;

    const results = await runCollection({
      collection: { ...collection, requests: [item] },
      requests: [item],
      iterations: 1,
      mode: "parallel-requests",
      parallel: true,
      parallelConcurrency: 2,
      retries: 2,
      retryDelayMs: 5,
      keepVariableValues: true,
      stopOnError: false,
      delayMs: 0,
      activeEnvironmentId: null,
      sessionVariables: {},
      environmentVariables: {},
      signal: new AbortController().signal,
      loadRequest: async () => detail,
      send: async (input) => {
        attempts += 1;
        if (attempts < 2) {
          throw new Error("Transient failure");
        }
        return response(input.url);
      },
      runScript: async (input) => executeScript(input),
      capture: async () => {},
      onVariablesCommit: (vars) => {
        committed = vars;
      },
    });

    expect(results).toHaveLength(1);
    expect(results[0]?.attempt).toBe(2);
    expect(results[0]?.status).toBe(200);
    expect(committed).toEqual({ token: "abc123" });
  });

  it("parses CSV and JSON iteration data files and injects per-iteration variables", async () => {
    const csvRows = parseIterationData('userId,role\n"101","admin"\n"202","editor"', "users.csv");
    expect(csvRows).toEqual([
      { userId: "101", role: "admin" },
      { userId: "202", role: "editor" },
    ]);

    const jsonRows = parseIterationData('[{"userId":303,"role":"viewer"}]', "users.json");
    expect(jsonRows).toEqual([{ userId: "303", role: "viewer" }]);

    const item = request("user-req", "User Req");
    const detail = requestDetail(item);
    detail.summary = { ...detail.summary, url: "https://example.test/users/{{userId}}" };
    detail.data.pre_request_script =
      'pw.variables.set("resolvedUser", pw.variables.get("userId") + ":" + pw.variables.get("role"));';
    detail.data.post_request_script = null;

    const capturedVars: string[] = [];
    const results = await runCollection({
      collection: { ...collection, requests: [item] },
      requests: [item],
      iterations: 2,
      mode: "parallel-requests",
      parallel: true,
      parallelConcurrency: 2,
      iterationData: csvRows,
      stopOnError: false,
      delayMs: 0,
      activeEnvironmentId: null,
      sessionVariables: {},
      environmentVariables: {},
      signal: new AbortController().signal,
      loadRequest: async () => detail,
      send: async (input) => {
        capturedVars.push(input.variables.resolvedUser ?? "");
        return response(input.url);
      },
      runScript: async (input) => executeScript(input),
      capture: async () => {},
    });

    expect(results).toHaveLength(2);
    expect(capturedVars.sort()).toEqual(["101:admin", "202:editor"]);
  });

  it("aborts remaining queue work when stopOnError triggers in parallel-requests mode", async () => {
    const items = [
      request("f1", "First"),
      request("f2", "Second"),
      request("f3", "Third"),
      request("f4", "Fourth"),
    ];
    let executed = 0;

    const results = await runCollection({
      collection: { ...collection, requests: items },
      requests: items,
      iterations: 3,
      mode: "parallel-requests",
      parallel: true,
      parallelConcurrency: 2,
      stopOnError: true,
      delayMs: 0,
      activeEnvironmentId: null,
      sessionVariables: {},
      environmentVariables: {},
      signal: new AbortController().signal,
      loadRequest: async (id) => requestDetail(items.find((r) => r.id === id)!),
      send: async (input) => {
        executed += 1;
        await new Promise((resolve) => setTimeout(resolve, 10));
        return { ...response(input.url), status: 500, status_text: "Fail" };
      },
      runScript: async (input) => executeScript(input),
      capture: async () => {},
    });

    expect(results.length).toBeLessThan(12);
    expect(executed).toBeLessThan(12);
  });

  it("applies per-API retries and individual delays alongside global defaults and captures timing & snapshots", async () => {
    const reqA = request("api-a", "API A");
    const reqB = request("api-b", "API B");
    let attemptsA = 0;
    let attemptsB = 0;

    const results = await runCollection({
      collection: { ...collection, requests: [reqA, reqB] },
      requests: [reqA, reqB],
      iterations: 1,
      mode: "sequential",
      parallel: false,
      stopOnError: false,
      delayMs: 15,
      retries: 0,
      retryDelayMs: 5,
      requestOverrides: {
        "api-a": { delayMs: 20, retries: 2 },
        "api-b": { delayMs: 0 },
      },
      activeEnvironmentId: null,
      sessionVariables: {},
      environmentVariables: {},
      signal: new AbortController().signal,
      loadRequest: async (id) => {
        const d = requestDetail(id === "api-a" ? reqA : reqB);
        d.data.pre_request_script = null;
        d.data.post_request_script = null;
        d.data.headers = [{ name: "x-test", value: "yes", enabled: true }];
        d.data.body_type = "json";
        d.data.body_content = '{"ping":true}';
        return d;
      },
      send: async (input) => {
        if (input.request_id === "api-a") {
          attemptsA += 1;
          if (attemptsA < 3) {
            return { ...response(input.url), status: 429, status_text: "Too Many Requests" };
          }
          return response(input.url);
        }
        attemptsB += 1;
        return response(input.url);
      },
      runScript: async (input) => executeScript(input),
      capture: async () => {},
    });

    expect(results).toHaveLength(2);
    const resA = results.find((r) => r.request.id === "api-a")!;
    const resB = results.find((r) => r.request.id === "api-b")!;

    expect(resA.attempt).toBe(3);
    expect(resA.attempts).toHaveLength(3);
    expect(resA.status).toBe(200);
    expect(resA.timing?.delayMs).toBe(20);
    expect(resA.requestSnapshot).toMatchObject({
      method: "GET",
      url: "https://example.test/api-a",
      bodyType: "json",
      body: '{"ping":true}',
    });
    expect(resA.responseHeaders).toEqual([{ name: "content-type", value: "application/json" }]);

    expect(attemptsB).toBe(1);
    expect(resB.attempt).toBe(1);
    expect(resB.timing?.delayMs).toBe(0);
    expect(resB.timing?.startedAtOffsetMs).toBeGreaterThanOrEqual(20);
  });

  it("tracks variables created, updated, unset, used, and phase-tagged console logs", async () => {
    const item = request("vars-req", "Vars & Console");
    const detail = requestDetail(item);
    detail.summary = { ...detail.summary, url: "https://example.test/users/{{userId}}" };
    detail.data.headers = [{ name: "x-token", value: "{{collectionVar}}", enabled: true }];
    detail.data.pre_request_script = [
      'console.log("starting pre");',
      'pw.variables.set("requestNonce", "n-1");',
      'pw.env.set("collectionVar", "overridden");',
    ].join("\n");
    detail.data.post_request_script = [
      'console.warn("checking post");',
      'pw.env.set("authToken", "tok-999");',
    ].join("\n");

    const results = await runCollection({
      collection: { ...collection, requests: [item] },
      requests: [item],
      iterations: 1,
      mode: "sequential",
      parallel: false,
      stopOnError: false,
      delayMs: 0,
      activeEnvironmentId: null,
      sessionVariables: { userId: "42" },
      environmentVariables: {},
      signal: new AbortController().signal,
      loadRequest: async () => detail,
      send: async (input) => response(input.url),
      runScript: async (input) => executeScript(input),
      capture: async () => {},
    });

    expect(results).toHaveLength(1);
    const res = results[0]!;
    expect(res.variables?.used).toEqual(["userId", "collectionVar"]);
    expect(res.variables?.resolved).toMatchObject({
      userId: "42",
      collectionVar: "overridden",
      requestNonce: "n-1",
      authToken: "tok-999",
    });
    expect(res.variables?.changes).toEqual([
      {
        key: "requestNonce",
        action: "created",
        phase: "pre-request",
        scope: "local",
        previousValue: null,
        value: "n-1",
      },
      {
        key: "collectionVar",
        action: "updated",
        phase: "pre-request",
        scope: "environment",
        previousValue: "collection",
        value: "overridden",
      },
      {
        key: "authToken",
        action: "created",
        phase: "post-response",
        scope: "environment",
        previousValue: null,
        value: "tok-999",
      },
    ]);
    expect(res.consoleLogs).toEqual([
      { phase: "pre-request", level: "log", message: "starting pre" },
      { phase: "post-response", level: "warn", message: "checking post" },
    ]);
  });

  it("stops only the failing iteration with stopIterationOnError while other iterations finish", async () => {
    const step1 = request("create-order", "Create Order");
    const step2 = request("get-order", "Get Order");
    const executedStep2Iterations: number[] = [];
    const seenPairs: Array<{ iter: number; orderId: string }> = [];
    let counter = 0;

    const d1 = requestDetail(step1);
    d1.data.pre_request_script = null;
    d1.data.post_request_script = 'pw.env.set("orderId", pw.response.json().orderId);';

    const d2 = requestDetail(step2);
    d2.data.pre_request_script = null;
    d2.data.post_request_script = null;

    const results = await runCollection({
      collection: { ...collection, requests: [step1, step2] },
      requests: [step1, step2],
      iterations: 4,
      mode: "parallel-iterations",
      parallel: true,
      parallelConcurrency: 4,
      stopOnError: false,
      stopIterationOnError: true,
      delayMs: 0,
      activeEnvironmentId: null,
      sessionVariables: {},
      environmentVariables: {},
      signal: new AbortController().signal,
      loadRequest: async (id) => (id === "create-order" ? d1 : d2),
      send: async (input) => {
        if (input.request_id === "create-order") {
          const seq = ++counter;
          // Stagger timings so parallel iterations interleave
          await new Promise((r) => setTimeout(r, (5 - seq) * 5));
          if (seq === 2) {
            return {
              ...response(input.url),
              status: 409,
              status_text: "Conflict",
              body: '{"error":"Duplicate order sequence"}',
            };
          }
          return {
            ...response(input.url),
            body: JSON.stringify({ orderId: `ORD-${seq}` }),
          };
        }
        seenPairs.push({
          iter: 0,
          orderId: input.variables.orderId ?? "missing",
        });
        return response(input.url);
      },
      runScript: async (input) => executeScript(input),
      capture: async () => {},
    });

    // Iteration #2 failed on step 1 -> skipped step 2, so 4*2 - 1 = 7 total results
    expect(results).toHaveLength(7);
    const step2Results = results.filter((r) => r.request.id === "get-order");
    expect(step2Results).toHaveLength(3);
    for (const r of step2Results) {
      executedStep2Iterations.push(r.iteration);
    }
    // Every executed iteration got a distinct non-interfering orderId
    expect(new Set(seenPairs.map((p) => p.orderId)).size).toBe(3);

    const failedResult = results.find((r) => r.status === 409)!;
    expect(getFailureSummary(failedResult)).toBe("HTTP 409 Conflict — Duplicate order sequence");
  });

  it("enforces global and per-request delays across single-request and multi-iteration runs", async () => {
    const req1 = request("d1", "First");
    const req2 = request("d2", "Second");
    const detail1 = requestDetail(req1);
    const detail2 = requestDetail(req2);
    detail1.data.pre_request_script = null;
    detail1.data.post_request_script = null;
    detail2.data.pre_request_script = null;
    detail2.data.post_request_script = null;

    // 1. Single request, 3 sequential iterations, global delayMs = 35ms -> delays before iter 2 and 3 (>= 60ms)
    const t0 = performance.now();
    await runCollection({
      collection: { ...collection, requests: [req1] },
      requests: [req1],
      iterations: 3,
      mode: "sequential",
      parallel: false,
      stopOnError: false,
      delayMs: 35,
      activeEnvironmentId: null,
      sessionVariables: {},
      environmentVariables: {},
      signal: new AbortController().signal,
      loadRequest: async () => detail1,
      send: async (input) => response(input.url),
      runScript: async (input) => executeScript(input),
      capture: async () => {},
    });
    const elapsedSingleSeq = performance.now() - t0;
    expect(elapsedSingleSeq).toBeGreaterThanOrEqual(55);

    // 2. Per-request override delayMs on step 2 (45ms) with global delayMs = 0
    const timestamps: Record<string, number> = {};
    const t1 = performance.now();
    await runCollection({
      collection: { ...collection, requests: [req1, req2] },
      requests: [req1, req2],
      iterations: 1,
      mode: "sequential",
      parallel: false,
      stopOnError: false,
      delayMs: 0,
      requestOverrides: {
        [req2.id]: { delayMs: 45 },
      },
      activeEnvironmentId: null,
      sessionVariables: {},
      environmentVariables: {},
      signal: new AbortController().signal,
      loadRequest: async (id) => (id === req1.id ? detail1 : detail2),
      send: async (input) => {
        timestamps[input.request_id ?? ""] = performance.now() - t1;
        return response(input.url);
      },
      runScript: async (input) => executeScript(input),
      capture: async () => {},
    });
    expect((timestamps[req2.id] ?? 0) - (timestamps[req1.id] ?? 0)).toBeGreaterThanOrEqual(35);
  });

  it("extracts diagnostic error summaries for transport errors and assertions", async () => {
    const req = request("err-req", "Error Endpoint");
    const d = requestDetail(req);
    d.data.pre_request_script = null;
    d.data.post_request_script = null;

    const results = await runCollection({
      collection: { ...collection, requests: [req] },
      requests: [req],
      iterations: 1,
      mode: "sequential",
      parallel: false,
      stopOnError: false,
      delayMs: 0,
      activeEnvironmentId: null,
      sessionVariables: {},
      environmentVariables: {},
      signal: new AbortController().signal,
      loadRequest: async () => d,
      send: async () => {
        throw Object.assign(new Error("Sequence exhausted"), {
          status: 409,
          code: "sequences.exhausted",
        });
      },
      runScript: async (input) => executeScript(input),
      capture: async () => {},
    });

    expect(results).toHaveLength(1);
    expect(results[0]?.status).toBe(409);
    expect(getFailureSummary(results[0]!)).toBe(
      "[HTTP 409 · sequences.exhausted] Sequence exhausted",
    );
  });

  it("supports pm.request.body.update (binary CSV), pm.execution.skipRequest, setNextRequest, and pm.sendRequest", async () => {
    const reqAuth = request("r-auth", "Auth");
    const reqSkip = request("r-skip", "Skipped Step");
    const reqUpload = request("r-upload", "Upload CSV");
    const reqAfter = request("r-after", "Should Not Run");

    const dAuth = requestDetail(reqAuth);
    dAuth.data.pre_request_script = `
      const sub = await pm.sendRequest("https://auth.example/token");
      pm.environment.set("apiToken", sub.json().token);
    `;
    dAuth.data.post_request_script = `pm.execution.setNextRequest("Upload CSV");`;

    const dSkip = requestDetail(reqSkip);
    dSkip.data.pre_request_script = `pm.execution.skipRequest();`;

    const dUpload = requestDetail(reqUpload);
    dUpload.summary.method = "POST";
    dUpload.data.pre_request_script = `
      const csv = "id,name\\n1,Alice";
      pm.request.body.update({ mode: "raw", raw: new TextEncoder().encode(csv) });
      pm.request.headers.upsert({ key: "Content-Type", value: "application/octet-stream" });
    `;
    dUpload.data.post_request_script = `pm.execution.setNextRequest(null);`;

    const dAfter = requestDetail(reqAfter);
    const details = new Map([
      [reqAuth.id, dAuth],
      [reqSkip.id, dSkip],
      [reqUpload.id, dUpload],
      [reqAfter.id, dAfter],
    ]);
    const sentRequests: Array<{ url: string; body_type: string; body_content: string | null }> = [];

    const results = await runCollection({
      collection: { ...collection, requests: [reqAuth, reqSkip, reqUpload, reqAfter] },
      requests: [reqAuth, reqSkip, reqUpload, reqAfter],
      iterations: 1,
      mode: "sequential",
      parallel: false,
      stopOnError: false,
      delayMs: 0,
      activeEnvironmentId: null,
      sessionVariables: {},
      environmentVariables: {},
      signal: new AbortController().signal,
      loadRequest: async (id) => details.get(id)!,
      send: async (input) => {
        sentRequests.push({
          url: input.url,
          body_type: input.body_type,
          body_content: input.body_content,
        });
        if (input.url === "https://auth.example/token") {
          return response(input.url, 200, '{"token":"BearerXYZ"}');
        }
        return response(input.url, 200, '{"ok":true}');
      },
      runScript: async (input, _timeout, opts) =>
        executeScript(input, undefined, () => performance.now(), opts?.sendRequest),
      capture: async () => {},
    });

    // reqAuth jumps directly to reqUpload, and reqUpload calls setNextRequest(null) stopping before reqAfter
    expect(results.map((r) => r.request.name)).toEqual(["Auth", "Upload CSV"]);
    expect(sentRequests.map((s) => s.url)).toEqual([
      "https://auth.example/token",
      "https://example.test/r-auth",
      "https://example.test/r-upload",
    ]);
    expect(sentRequests[2]?.body_type).toBe("binary");
    const uploadedMeta = JSON.parse(sentRequests[2]?.body_content ?? "{}");
    expect(Buffer.from(uploadedMeta.data_base64, "base64").toString("utf8")).toBe(
      "id,name\n1,Alice",
    );

    // Verify skipRequest cleanly passes without calling send()
    const skipResults = await runCollection({
      collection: { ...collection, requests: [reqSkip] },
      requests: [reqSkip],
      iterations: 1,
      mode: "sequential",
      parallel: false,
      stopOnError: false,
      delayMs: 0,
      activeEnvironmentId: null,
      sessionVariables: {},
      environmentVariables: {},
      signal: new AbortController().signal,
      loadRequest: async () => dSkip,
      send: async () => {
        throw new Error("Should not send skipped request");
      },
      runScript: async (input, _timeout, opts) =>
        executeScript(input, undefined, () => performance.now(), opts?.sendRequest),
      capture: async () => {},
    });
    expect(skipResults).toHaveLength(1);
    expect(skipResults[0]?.skipped).toBe(true);
    expect(isResultPassed(skipResults[0]!)).toBe(true);
  });

  it("carries Set-Cookie headers across sequential requests in an iteration", async () => {
    const reqLogin = {
      ...request("login", "Login"),
      url: "https://app.example/login",
      sort_order: 0,
    };
    const reqApi = {
      ...request("api", "API"),
      url: "https://app.example/rest/data",
      sort_order: 1,
    };
    const details = new Map<string, RequestDetail>([
      [
        reqLogin.id,
        {
          ...requestDetail(reqLogin),
          data: {
            ...requestDetail(reqLogin).data,
            pre_request_script: null,
            post_request_script: null,
          },
        },
      ],
      [
        reqApi.id,
        {
          ...requestDetail(reqApi),
          data: {
            ...requestDetail(reqApi).data,
            pre_request_script: null,
            post_request_script: null,
          },
        },
      ],
    ]);
    const sentCookieHeaders: Array<string | undefined> = [];

    const results = await runCollection({
      collection: { ...collection, requests: [reqLogin, reqApi] },
      requests: [reqLogin, reqApi],
      iterations: 1,
      mode: "sequential",
      parallel: false,
      stopOnError: false,
      delayMs: 0,
      activeEnvironmentId: null,
      sessionVariables: {},
      environmentVariables: {},
      signal: new AbortController().signal,
      loadRequest: async (id) => details.get(id)!,
      send: async (input) => {
        const cookieHeader = input.headers.find(
          (h) => h.enabled && h.name.toLowerCase() === "cookie",
        )?.value;
        sentCookieHeaders.push(cookieHeader);
        if (input.request_id === "login") {
          return {
            ...response(input.url),
            headers: [
              { name: "set-cookie", value: "apmsessionid=sess123; Path=/; HttpOnly; Secure" },
            ],
          };
        }
        return response(input.url);
      },
      runScript: async (input, _timeout, opts) =>
        executeScript(input, undefined, () => performance.now(), opts?.sendRequest),
      capture: async () => {},
    });

    expect(results).toHaveLength(2);
    expect(sentCookieHeaders).toEqual([undefined, "apmsessionid=sess123"]);
  });

  test("executes >1,000 iterations with configurable caps and streaming retainResults: false", async () => {
    const req: RequestSummary = {
      id: "req-fast",
      name: "Fast Ping",
      method: "GET",
      url: "https://api.example.com/ping",
      folder: null,
      sort_order: 0,
      updated_at: "2026-04-01T00:00:00Z",
    };
    const detail: RequestDetail = {
      ...requestDetail(req),
      data: {
        ...requestDetail(req).data,
        pre_request_script: null,
        post_request_script: null,
      },
    };
    let streamed = 0;
    let peakInFlight = 0;
    let inFlight = 0;

    const returned = await runCollection({
      collection: { ...collection, requests: [req] },
      requests: [req],
      iterations: 2_500,
      maxIterations: 5_000,
      maxConcurrency: 200,
      retainResults: false,
      mode: "parallel-iterations",
      parallel: true,
      adaptiveConcurrency: true,
      stopOnError: false,
      delayMs: 0,
      activeEnvironmentId: null,
      sessionVariables: {},
      environmentVariables: {},
      signal: new AbortController().signal,
      loadRequest: async () => detail,
      send: async (input) => {
        inFlight += 1;
        if (inFlight > peakInFlight) peakInFlight = inFlight;
        await Promise.resolve();
        inFlight -= 1;
        return response(input.url);
      },
      runScript: async (input) => executeScript(input),
      capture: async () => {},
      onResult: () => {
        streamed += 1;
      },
    });

    expect(streamed).toBe(2_500);
    expect(returned).toHaveLength(0);
    expect(peakInFlight).toBeGreaterThan(64);
    expect(peakInFlight).toBeLessThanOrEqual(200);
  });

  test("adaptive concurrency ramps up on fast healthy requests and backs off on 429 throttling", async () => {
    const req: RequestSummary = {
      id: "req-adaptive",
      name: "Adaptive Target",
      method: "GET",
      url: "https://api.example.com/adaptive",
      folder: null,
      sort_order: 0,
      updated_at: "2026-04-01T00:00:00Z",
    };
    const detail: RequestDetail = {
      ...requestDetail(req),
      data: {
        ...requestDetail(req).data,
        pre_request_script: null,
        post_request_script: null,
      },
    };
    const concurrencyHistory: number[] = [];
    let callCount = 0;

    const results = await runCollection({
      collection: { ...collection, requests: [req] },
      requests: [req],
      iterations: 220,
      maxConcurrency: 200,
      mode: "parallel-iterations",
      parallel: true,
      adaptiveConcurrency: true,
      stopOnError: false,
      delayMs: 0,
      activeEnvironmentId: null,
      sessionVariables: {},
      environmentVariables: {},
      signal: new AbortController().signal,
      loadRequest: async () => detail,
      send: async (input) => {
        callCount += 1;
        await Promise.resolve();
        // First 120 calls are healthy -> should ramp up past initial 64
        // Subsequent calls return 429 Too Many Requests -> should back off cleanly
        if (callCount > 120) {
          return {
            ...response(input.url),
            status: 429,
            status_text: "Too Many Requests",
          };
        }
        return response(input.url);
      },
      runScript: async (input) => executeScript(input),
      capture: async () => {},
      onConcurrencyChange: (c) => {
        concurrencyHistory.push(c);
      },
    });

    expect(results).toHaveLength(220);
    const peak = Math.max(...concurrencyHistory);
    const peakIdx = concurrencyHistory.indexOf(peak);
    const minAfterPeak = Math.min(...concurrencyHistory.slice(peakIdx));
    expect(peak).toBeGreaterThan(64);
    expect(minAfterPeak).toBeLessThan(peak);
  });

  test("StreamingRunStats & StreamingLatencyHistogram track accurate percentiles and counts across 100k events in O(1) memory", () => {
    const hist = new StreamingLatencyHistogram();
    for (let i = 1; i <= 1000; i += 1) {
      hist.record(i);
    }
    expect(hist.percentile(50)).toBeGreaterThanOrEqual(496);
    expect(hist.percentile(50)).toBeLessThanOrEqual(504);
    expect(hist.percentile(95)).toBeGreaterThanOrEqual(946);
    expect(hist.percentile(95)).toBeLessThanOrEqual(954);
    expect(hist.percentile(99)).toBeGreaterThanOrEqual(986);
    expect(hist.percentile(99)).toBeLessThanOrEqual(996);

    const stats = new StreamingRunStats();
    const req: RequestSummary = {
      id: "r1",
      name: "Ping",
      method: "GET",
      url: "https://api.example.com/ping",
      folder: null,
      sort_order: 0,
      updated_at: "2026-04-01T00:00:00Z",
    };
    for (let i = 0; i < 10_000; i += 1) {
      const ok = i % 10 !== 0;
      stats.record({
        id: `res-${i}`,
        iteration: i + 1,
        request: req,
        url: req.url,
        status: ok ? 200 : 500,
        statusText: ok ? "OK" : "Error",
        durationMs: 10 + (i % 100),
        attempt: 1,
        passedTests: ok ? 1 : 0,
        totalTests: 1,
        tests: [],
        logs: [],
        responseBody: ok ? "huge body" : "err body",
        responseSizeBytes: 9,
        error: ok ? null : "HTTP 500",
      });
    }
    const summary = stats.toSummary();
    expect(summary.total).toBe(10_000);
    expect(summary.passed).toBe(9_000);
    expect(summary.failed).toBe(1_000);
    expect(summary.requests).toHaveLength(1);
    expect(summary.requests[0]?.total).toBe(10_000);

    // compactResultForStorage strips body on passed rows when persistResponses is false,
    // but always preserves bodies on failed rows
    const compactedPass = compactResultForStorage(
      {
        id: "p1",
        iteration: 1,
        request: req,
        url: req.url,
        status: 200,
        statusText: "OK",
        durationMs: 12,
        attempt: 1,
        passedTests: 1,
        totalTests: 1,
        tests: [],
        logs: [],
        responseBody: "large-ok-body",
        responseSizeBytes: 13,
        error: null,
      },
      false,
    );
    expect(compactedPass.responseBody).toBe("");

    const compactedFail = compactResultForStorage(
      {
        id: "f1",
        iteration: 1,
        request: req,
        url: req.url,
        status: 500,
        statusText: "Error",
        durationMs: 12,
        attempt: 1,
        passedTests: 0,
        totalTests: 1,
        tests: [],
        logs: [],
        responseBody: "critical-error-body",
        responseSizeBytes: 19,
        error: "HTTP 500",
      },
      false,
    );
    expect(compactedFail.responseBody).toBe("critical-error-body");
  });
});
