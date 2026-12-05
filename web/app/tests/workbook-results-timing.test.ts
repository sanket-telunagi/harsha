import { describe, expect, it } from "bun:test";
import { isDuplicateServerTime } from "../src/lib/format";

describe("Workbook results timing display", () => {
  it("identifies matching server and duration times as duplicates", () => {
    // Exact duplicate from user screenshot: 504 ms vs 504ms
    expect(isDuplicateServerTime(504, "504ms")).toBe(true);
    expect(isDuplicateServerTime(504, "504 ms")).toBe(true);
    expect(isDuplicateServerTime(1, "1ms")).toBe(true);
    expect(isDuplicateServerTime(1000, "1 s")).toBe(true);
  });

  it("permits distinct server execution times to display alongside client roundtrip", () => {
    // Distinct times (client roundtrip vs server execution)
    expect(isDuplicateServerTime(535, "504ms")).toBe(false);
    expect(isDuplicateServerTime(504, "12ms")).toBe(false);
    expect(isDuplicateServerTime(1200, "300ms")).toBe(false);
  });

  it("handles null and empty server elapsed values gracefully", () => {
    expect(isDuplicateServerTime(null, "504ms")).toBe(true);
    expect(isDuplicateServerTime(504, null)).toBe(true);
    expect(isDuplicateServerTime(504, undefined)).toBe(true);
    expect(isDuplicateServerTime(504, "")).toBe(true);
  });
});
