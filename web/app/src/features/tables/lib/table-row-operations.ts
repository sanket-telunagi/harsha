import type { TableRow } from "../types";

export function removeTableRows(rows: TableRow[], rowIds: readonly string[]): TableRow[] {
  const rowsToRemove = new Set(rowIds);
  return rows.filter((row) => !rowsToRemove.has(row.id));
}
