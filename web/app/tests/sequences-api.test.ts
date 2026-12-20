import { afterEach, describe, expect, it } from "bun:test";
import { executeScript } from "../src/features/api-studio/scripts/runtime";
import {
  extractSequenceCallCounts,
  preallocateSequencesForCode,
  sequencesApi,
} from "../src/features/tables/sequences-api";

const value = {
  name: "OrderNumber",
  value: 1,
  formatted: "0001",
  line: "0001",
  npa: null,
  nxx: null,
  prefix_index: 0,
  remaining: 99,
  usage_pct: 1,
  near_exhaustion: false,
  exhausted: false,
};

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("sequences API", () => {
  it("normalizes the server's scalar response for a one-item batch", async () => {
    globalThis.fetch = async () =>
      new Response(JSON.stringify(value), {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    await expect(sequencesApi.nextBatch("OrderNumber", 1)).resolves.toEqual({
      items: [value],
    });
  });

  it("keeps a single preallocated sequence iterable in a post-response script", async () => {
    globalThis.fetch = async () =>
      new Response(JSON.stringify(value), {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    const batch = await sequencesApi.nextBatch("OrderNumber", 1);
    const output = await executeScript({
      phase: "post-response",
      code: 'console.log(pw.seq.next("OrderNumber").formatted);',
      requestName: "Create order",
      variables: {},
      sequences: { OrderNumber: batch.items },
      request: { method: "POST", url: "https://example.test", headers: [], body: null },
      response: {
        status: 200,
        statusText: "OK",
        headers: [],
        body: "{}",
        bodyTruncated: false,
        responseTimeMs: 1,
        sizeBytes: 2,
      },
    });

    expect(output.error).toBeNull();
    expect(output.logs[0]?.message).toBe("0001");
  });

  it("keeps multi-item batch responses intact", async () => {
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ items: [value, { ...value, value: 2, formatted: "0002" }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    await expect(sequencesApi.nextBatch("OrderNumber", 2)).resolves.toEqual({
      items: [value, { ...value, value: 2, formatted: "0002" }],
    });
  });

  it("ignores commented-out seq.next calls while counting active ones", () => {
    const code = `
      // const skipped = pw.seq.next("CommentedLine");
      /*
        const alsoSkipped = pm.seq.next("CommentedBlock");
      */
      const url = "https://example.test/api"; // keep string with //
      const a = pw.seq.next("OrderNumber");
      const b = pm.seq.next("OrderNumber");
    `;
    const counts = extractSequenceCallCounts(code);
    expect([...counts.entries()]).toEqual([["OrderNumber", 2]]);
  });

  it("does not abort post-response scripts when a sequence is missing in an unexecuted branch", async () => {
    const code = `
      if (false) {
        pw.seq.next("LaterStepSeq");
      }
      pm.test("Status is 200", () => {
        pm.expect(pm.response.code).to.equal(200);
      });
      pm.environment.set("ran", "yes");
    `;

    const prealloc = await preallocateSequencesForCode(code, {
      nextBatch: async (name) => {
        throw new Error(`Sequence "${name}" not found`);
      },
    });

    expect(prealloc.sequences).toEqual({});
    expect(prealloc.errors).toEqual({
      LaterStepSeq: 'Sequence "LaterStepSeq" not found',
    });

    const output = await executeScript({
      phase: "post-response",
      code,
      requestName: "Verify status",
      variables: {},
      sequences: prealloc.sequences,
      sequenceErrors: prealloc.errors,
      request: { method: "GET", url: "https://example.test", headers: [], body: null },
      response: {
        status: 200,
        statusText: "OK",
        headers: [],
        body: "{}",
        bodyTruncated: false,
        responseTimeMs: 1,
        sizeBytes: 2,
      },
    });

    expect(output.ok).toBe(true);
    expect(output.error).toBeNull();
    expect(output.tests).toEqual([
      { name: "Status is 200", passed: true, skipped: false, error: null },
    ]);
    expect(output.variables.ran).toBe("yes");
  });

  it("surfaces the preallocation error when a missing sequence is actually called at runtime", async () => {
    const code = `
      const id = pw.seq.next("MissingSeq").formatted;
      pm.environment.set("id", id);
    `;

    const prealloc = await preallocateSequencesForCode(code, {
      nextBatch: async (name) => {
        throw new Error(`Sequence "${name}" not found`);
      },
    });

    const output = await executeScript({
      phase: "post-response",
      code,
      requestName: "Needs sequence",
      variables: {},
      sequences: prealloc.sequences,
      sequenceErrors: prealloc.errors,
      request: { method: "POST", url: "https://example.test", headers: [], body: null },
      response: {
        status: 200,
        statusText: "OK",
        headers: [],
        body: "{}",
        bodyTruncated: false,
        responseTimeMs: 1,
        sizeBytes: 2,
      },
    });

    expect(output.ok).toBe(false);
    expect(output.error).toContain("Sequence 'MissingSeq' could not be loaded");
    expect(output.error).toContain('Sequence "MissingSeq" not found');
  });
});
