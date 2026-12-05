import { describe, expect, it } from "bun:test";
import { removeTableRows } from "../src/features/tables/lib/table-row-operations";

describe("table row operations", () => {
  it("removes every selected row in one batch", () => {
    const rows = [
      { id: "row-a", cells: {}, createdAt: "", updatedAt: "" },
      { id: "row-b", cells: {}, createdAt: "", updatedAt: "" },
      { id: "row-c", cells: {}, createdAt: "", updatedAt: "" },
    ];

    expect(removeTableRows(rows, ["row-a", "row-c"]).map((row) => row.id)).toEqual(["row-b"]);
  });
});
