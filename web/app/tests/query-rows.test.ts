import { describe, expect, it } from "bun:test";
import { groupRowsByColumn, processTableRows } from "../src/features/tables/lib/query-rows";
import type { TableColumn, TableRow } from "../src/features/tables/types";

describe("table row views", () => {
  const columns: TableColumn[] = [
    { id: "name", name: "Name", type: "text" },
    { id: "status", name: "Status", type: "status" },
    { id: "due", name: "Due", type: "date" },
  ];
  const rows: TableRow[] = [
    {
      id: "row-later",
      cells: { name: "API review", status: "In progress", due: "2026-12-10" },
      createdAt: "2026-01-01",
      updatedAt: "2026-01-01",
    },
    {
      id: "row-sooner",
      cells: { name: "API release", status: "Done", due: "2026-12-01" },
      notes: "Release checklist",
      createdAt: "2026-01-02",
      updatedAt: "2026-01-02",
    },
    {
      id: "row-other",
      cells: { name: "Design", status: "Not started", due: null },
      createdAt: "2026-01-03",
      updatedAt: "2026-01-03",
    },
  ];

  it("applies search, filters, and sorting to rows used by every layout", () => {
    const result = processTableRows(
      rows,
      columns,
      "api",
      [{ id: "filter-started", columnId: "status", operator: "notEquals", value: "Not started" }],
      [{ columnId: "due", direction: "asc" }],
    );

    expect(result.map((row) => row.id)).toEqual(["row-sooner", "row-later"]);
  });

  it("groups rows by a database property and keeps ungrouped rows available", () => {
    const groups = groupRowsByColumn(rows, columns[1]);
    expect(groups.map((group) => group.label)).toEqual(["In progress", "Done", "Not started"]);

    const ungrouped = groupRowsByColumn(rows, undefined);
    expect(ungrouped).toEqual([{ key: "__all", label: "All rows", color: "gray", rows }]);
  });
});
