import { afterEach, describe, expect, it } from "bun:test";
import { executeScript } from "../src/features/api-studio/scripts/runtime";
import { sequencesApi } from "../src/features/tables/sequences-api";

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
});
