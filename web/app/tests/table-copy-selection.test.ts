import { describe, expect, it } from "bun:test";
import { formatTableCopy, getTableCopySelection } from "../src/features/tables/lib/copy-selection";
import type { TableColumn, TableRow } from "../src/features/tables/types";

const columns: TableColumn[] = [
  { id: "name", name: "Name", type: "text" },
  { id: "enabled", name: "Enabled", type: "checkbox" },
  { id: "score", name: "Score", type: "number" },
];

const rows: TableRow[] = [
  { id: "r1", cells: { name: "Alpha", enabled: true, score: 2 } },
  { id: "r2", cells: { name: "Beta", enabled: false, score: 4 } },
];

describe("table copy selection", () => {
  it("copies only selected columns and rows in their displayed order", () => {
    const selection = getTableCopySelection(columns, rows, ["score", "name"], ["r2"]);

    expect(selection.columns.map((column) => column.id)).toEqual(["name", "score"]);
    expect(selection.rows.map((row) => row.id)).toEqual(["r2"]);
  });

  it("defaults an empty selection dimension to all visible data", () => {
    const selection = getTableCopySelection(columns, rows, ["enabled"], []);

    expect(selection.columns.map((column) => column.id)).toEqual(["enabled"]);
    expect(selection.rows).toEqual(rows);
  });

  it("formats selected data using the existing database clipboard formats", () => {
    const selection = getTableCopySelection(columns, rows, ["name", "enabled"], ["r1"]);

    expect(formatTableCopy("tsv", "Checks", selection.columns, selection.rows).text).toBe(
      "Name\tEnabled\nAlpha\ttrue",
    );
    expect(formatTableCopy("csv", "Checks", selection.columns, selection.rows).text).toBe(
      "Name,Enabled\nAlpha,true",
    );
    expect(
      JSON.parse(
        formatTableCopy("json-objects", "Checks", selection.columns, selection.rows).text,
      ),
    ).toEqual([{ Name: "Alpha", Enabled: true }]);
    expect(formatTableCopy("sql-insert", "Checks", selection.columns, selection.rows).text).toBe(
      'INSERT INTO "Checks" ("Name", "Enabled") VALUES\n  (\'Alpha\', TRUE);',
    );
    expect(formatTableCopy("markdown", "Checks", selection.columns, selection.rows).text).toBe(
      "| Name | Enabled |\n| :--- | :--- |\n| Alpha | true |",
    );
    expect(formatTableCopy("html", "Checks", selection.columns, selection.rows).html).toContain(
      "<table",
    );
  });
});
