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
  runCollection,
  summarizeCollectionResults,
} from "../src/features/api-client/components/collection-runner";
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
        passedTests: 1,
        totalTests: 1,
        tests: [{ name: "ok", passed: true }],
        responseBody: "",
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
        passedTests: 0,
        totalTests: 1,
        tests: [{ name: "ok", passed: false }],
        responseBody: "",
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
        passedTests: 0,
        totalTests: 0,
        tests: [],
        responseBody: "",
        error: "Network down",
      },
    ];

    const summary = summarizeCollectionResults(results);
    expect(summary).toMatchObject({
      total: 3,
      passed: 1,
      failed: 2,
      averageDurationMs: 20,
      requests: [
        { requestId: "first", total: 2, passed: 1, failed: 1, averageDurationMs: 20 },
        { requestId: "second", total: 1, passed: 0, failed: 1, averageDurationMs: 20 },
      ],
    });
  });
});
