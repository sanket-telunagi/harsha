import { describe, expect, it } from "bun:test";
import {
  appendRttSample,
  getRttSparklinePoints,
  getRttSummary,
  RTT_HISTORY_LIMIT,
} from "../src/features/tunnels/rtt-history";

describe("tunnel RTT history", () => {
  it("keeps a bounded rolling history", () => {
    const samples = Array.from({ length: RTT_HISTORY_LIMIT }, (_, index) => index);
    const next = appendRttSample(samples, 42);

    expect(next).toHaveLength(RTT_HISTORY_LIMIT);
    expect(next[0]).toBe(1);
    expect(next.at(-1)).toBe(42);
  });

  it("supports smaller configured sample limits", () => {
    expect(appendRttSample([1, 2, 3], 4, 2)).toEqual([3, 4]);
    expect(() => appendRttSample([], 1, 0)).toThrow(RangeError);
    expect(() => appendRttSample([], 1, RTT_HISTORY_LIMIT + 1)).toThrow(RangeError);
  });

  it("summarizes the current, average, and expected p95 latency", () => {
    expect(getRttSummary([20, 10, 30, 40])).toEqual({
      current: 40,
      average: 25,
      expectedP95: 40,
    });
    expect(getRttSummary([])).toEqual({
      current: null,
      average: null,
      expectedP95: null,
    });
  });

  it("maps samples to stable inline chart coordinates", () => {
    expect(getRttSparklinePoints([20, 10])).toBe("2.0,2.0 98.0,26.0");
    expect(getRttSparklinePoints([8])).toBe("50.0,14.0");
    expect(getRttSparklinePoints([])).toBe("");
  });

  it("rejects invalid measurements instead of charting them", () => {
    expect(() => appendRttSample([], -1)).toThrow(RangeError);
    expect(() => appendRttSample([], Number.NaN)).toThrow(RangeError);
  });
});
