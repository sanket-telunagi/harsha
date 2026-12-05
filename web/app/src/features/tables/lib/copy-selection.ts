import type { WorkbookColumnMeta } from "../../databases/api";
import {
  type CopyFormat,
  formatAsCsv,
  formatAsHtmlTable,
  formatAsJsonKeyValue,
  formatAsJsonMatrix,
  formatAsJsonObjects,
  formatAsMarkdownTable,
  formatAsSqlInClause,
  formatAsSqlInsert,
  formatAsSqlValues,
  formatAsTsv,
} from "../../databases/copy-formatters";
import type { Cell, ColumnKind } from "../../databases/results-utils";
import type { TableColumn, TableRow } from "../types";

export const TABLE_COPY_FORMATS: readonly { format: CopyFormat; label: string }[] = [
  { format: "tsv", label: "TSV (spreadsheet)" },
  { format: "csv", label: "CSV" },
  { format: "json-objects", label: "JSON · Array of objects" },
  { format: "json-matrix", label: "JSON · 2D matrix" },
  { format: "json-kv", label: "JSON · Key-value map" },
  { format: "sql-in", label: "SQL · IN clause" },
  { format: "sql-insert", label: "SQL · INSERT statements" },
  { format: "sql-values", label: "SQL · VALUES clause" },
  { format: "markdown", label: "Markdown table" },
  { format: "html", label: "HTML table" },
];

export function getTableCopySelection(
  columns: TableColumn[],
  rows: TableRow[],
  selectedColumnIds: string[],
  selectedRowIds: string[],
) {
  const selectedColumns = selectedColumnIds.length ? new Set(selectedColumnIds) : null;
  const selectedRows = selectedRowIds.length ? new Set(selectedRowIds) : null;

  return {
    columns: selectedColumns
      ? columns.filter((column) => selectedColumns.has(column.id))
      : columns,
    rows: selectedRows ? rows.filter((row) => selectedRows.has(row.id)) : rows,
  };
}

function getColumnKind(column: TableColumn): ColumnKind {
  switch (column.type) {
    case "number":
    case "rating":
    case "progress":
      return "Double";
    case "checkbox":
      return "Boolean";
    case "json":
      return "Json";
    case "date":
      return "Date";
    case "text":
    case "select":
    case "multiSelect":
    case "status":
    case "sequence":
    case "url":
    case "email":
    case "person":
      return "Varchar";
  }
}

function toCopyCell(value: TableRow["cells"][string]): Cell {
  if (value === null || value === undefined) return null;
  if (typeof value === "object") return JSON.stringify(value);
  return value;
}

export function formatTableCopy(
  format: CopyFormat,
  tableName: string,
  columns: TableColumn[],
  rows: TableRow[],
): { text: string; html?: string } {
  const copyColumns: WorkbookColumnMeta[] = columns.map((column) => ({
    name: column.name,
    type: getColumnKind(column),
  }));
  const kinds = columns.map(getColumnKind);
  const matrix: Cell[][] = rows.map((row) =>
    columns.map((column) => toCopyCell(row.cells[column.id])),
  );
  const includeHeaders = matrix.length > 1 || copyColumns.length > 1;

  switch (format) {
    case "tsv":
      return {
        text: formatAsTsv(copyColumns, matrix, includeHeaders),
        html: formatAsHtmlTable(copyColumns, matrix),
      };
    case "csv":
      return { text: formatAsCsv(copyColumns, matrix, includeHeaders) };
    case "json-objects":
      return { text: formatAsJsonObjects(copyColumns, matrix) };
    case "json-matrix":
      return { text: formatAsJsonMatrix(matrix) };
    case "json-kv":
      return { text: formatAsJsonKeyValue(matrix) };
    case "sql-in":
      return { text: formatAsSqlInClause(copyColumns, matrix, kinds) };
    case "sql-insert":
      return { text: formatAsSqlInsert(tableName, copyColumns, matrix, kinds) };
    case "sql-values":
      return { text: formatAsSqlValues(matrix, kinds) };
    case "markdown":
      return { text: formatAsMarkdownTable(copyColumns, matrix, kinds) };
    case "html": {
      const html = formatAsHtmlTable(copyColumns, matrix);
      return { text: html, html };
    }
    default: {
      const unsupportedFormat: never = format;
      throw new Error(`Unsupported table copy format: ${unsupportedFormat}`);
    }
  }
}
