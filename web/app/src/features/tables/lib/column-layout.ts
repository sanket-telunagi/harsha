import type { TableColumn, TableRow } from "../types";

const MIN_WIDTH = 80;
const MAX_WIDTH = 640;
const MAX_WIDTH_SAMPLES = 200;
const MAX_MEASURED_TEXT_LENGTH = 256;

export function reorderVisibleColumns(
  columns: TableColumn[],
  visibleColumnIds: string[],
  reorderedVisibleColumnIds: string[],
): TableColumn[] {
  const visible = new Set(visibleColumnIds);
  const columnsById = new Map(columns.map((column) => [column.id, column]));
  const orderedIds = [
    ...new Set(reorderedVisibleColumnIds.filter((id) => visible.has(id) && columnsById.has(id))),
    ...visibleColumnIds.filter((id) => !reorderedVisibleColumnIds.includes(id)),
  ];
  let visibleIndex = 0;
  return columns.map((column) =>
    visible.has(column.id) ? columnsById.get(orderedIds[visibleIndex++]!)! : column,
  );
}

export function getMinimumColumnWidth(column: Pick<TableColumn, "type">): number {
  if (column.type === "multiSelect") return 140;
  if (column.type === "select" || column.type === "status") return 120;
  return MIN_WIDTH;
}

export function getColumnWidth(column: Pick<TableColumn, "type" | "width">): number {
  return Math.max(getMinimumColumnWidth(column), Math.min(MAX_WIDTH, column.width || 180));
}

function cellText(value: TableRow["cells"][string]): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export function calculateAutoColumnWidth(
  column: TableColumn,
  rows: TableRow[],
  measureText: (text: string) => number,
): number {
  let measured = measureText(column.name);
  const sampleCount = Math.min(rows.length, MAX_WIDTH_SAMPLES);

  for (let index = 0; index < sampleCount; index++) {
    const rowIndex =
      sampleCount === rows.length || sampleCount === 1
        ? index
        : Math.floor((index * (rows.length - 1)) / (sampleCount - 1));
    const text = cellText(rows[rowIndex]!.cells[column.id]).slice(0, MAX_MEASURED_TEXT_LENGTH);
    measured = Math.max(measured, measureText(text));
  }

  return Math.max(getMinimumColumnWidth(column), Math.min(MAX_WIDTH, Math.ceil(measured + 44)));
}
