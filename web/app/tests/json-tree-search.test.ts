import { describe, expect, test } from "bun:test";
import { searchJsonTree } from "../src/features/api-studio/json-tree-search";

describe("JSON tree search", () => {
  test("keeps the event loop responsive while searching a large response", async () => {
    const data = Array.from({ length: 20_000 }, (_, index) => ({
      id: index,
      metadata: {
        region: index % 3 === 0 ? "north" : "south",
        detail: { code: `item-code-${index}` },
      },
    }));
    let timerFired = false;
    setTimeout(() => {
      timerFired = true;
    }, 0);

    const result = await searchJsonTree(data, "north");

    expect(result).not.toBeNull();
    if (!result) throw new Error("Search was unexpectedly cancelled.");
    expect(timerFired).toBe(true);
    expect(result.matchCount).toBe(6_667);
    expect(result.truncated).toBe(true);
    expect(result.matchingArrayIndices.size).toBe(500);
  });

  test("yields while traversing wide JSON objects", async () => {
    const data = Object.fromEntries(
      Array.from({ length: 20_000 }, (_, index) => [
        `record-${index}`,
        index % 3 === 0 ? "north" : "south",
      ]),
    );
    let timerFired = false;
    setTimeout(() => {
      timerFired = true;
    }, 0);

    const result = await searchJsonTree(data, "north");

    expect(result).not.toBeNull();
    if (!result) throw new Error("Search was unexpectedly cancelled.");
    expect(timerFired).toBe(true);
    expect(result.matchCount).toBe(6_667);
    expect(result.truncated).toBe(true);
  });

  test("matches fuzzy key and value queries and includes ancestor paths", async () => {
    const result = await searchJsonTree(
      { records: [{ region: "north" }, { region: "south" }] },
      "nrt",
    );

    expect(result).not.toBeNull();
    if (!result) throw new Error("Search was unexpectedly cancelled.");
    expect(result.matchCount).toBe(1);
    expect(result.matchingPaths).toEqual(
      new Set(["$", "$.records", "$.records[0]", "$.records[0].region"]),
    );
    expect(result.matchingChildrenByPath.get("$")).toEqual(new Set(["records"]));
    expect(result.matchingChildrenByPath.get("$.records")).toEqual(new Set(["0"]));
    expect(result.matchingArrayIndices.size).toBe(0);
  });

  test("finds misspelled field names", async () => {
    const result = await searchJsonTree({ profile: { nickname: "Ada" } }, "ncknm");

    expect(result).not.toBeNull();
    if (!result) throw new Error("Search was unexpectedly cancelled.");
    expect(result.matchCount).toBe(1);
    expect(result.matchingPaths.has("$.profile.nickname")).toBe(true);
  });

  test("stops work when a newer query cancels the previous search", async () => {
    const data = Array.from({ length: 20_000 }, (_, index) => `record-${index}`);
    const controller = new AbortController();
    const pending = searchJsonTree(data, "record", controller.signal);

    controller.abort();

    expect(await pending).toBeNull();
  });
});
