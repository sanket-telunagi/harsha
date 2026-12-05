import { describe, expect, it } from "bun:test";
import {
  calculateAutoColumnWidth,
  getColumnWidth,
  getMinimumColumnWidth,
  reorderVisibleColumns,
} from "../src/features/tables/lib/column-layout";
import type { TableColumn, TableRow } from "../src/features/tables/types";

const columns: TableColumn[] = [
  { id: "a", name: "Alpha", type: "text" },
  { id: "hidden", name: "Hidden", type: "text" },
  { id: "b", name: "Beta", type: "text" },
];

describe("table column layout", () => {
  it("reorders visible columns while keeping hidden columns in their existing slots", () => {
    expect(
      reorderVisibleColumns(columns, ["a", "b"], ["b", "a"]).map((column) => column.id),
    ).toEqual(["b", "hidden", "a"]);
  });

  it("sizes to sampled content, with minimum and maximum bounds", () => {
    const row = (value: string): TableRow => ({
      id: value,
      cells: { a: value },
      createdAt: "",
      updatedAt: "",
    });

    expect(
      calculateAutoColumnWidth(columns[0]!, [row("long content")], (text) => text.length * 8),
    ).toBe(140);
    expect(calculateAutoColumnWidth(columns[0]!, [], () => 1)).toBe(80);
    expect(
      calculateAutoColumnWidth(columns[0]!, [row("x".repeat(300))], (text) => text.length * 8),
    ).toBe(640);
  });

  it("uses readable minimums for tag columns without changing ordinary columns", () => {
    expect(getMinimumColumnWidth({ id: "tags", name: "Tags", type: "multiSelect" })).toBe(140);
    expect(getMinimumColumnWidth({ id: "status", name: "Status", type: "status" })).toBe(120);
    expect(getMinimumColumnWidth({ id: "name", name: "Name", type: "text" })).toBe(80);
    expect(getColumnWidth({ id: "tags", name: "Tags", type: "multiSelect", width: 80 })).toBe(140);
    expect(getColumnWidth({ id: "name", name: "Name", type: "text", width: 80 })).toBe(80);
  });
});
