/**
 * Web Worker for off-thread query analytics and data profiling.
 * Runs all heavy statistical calculations, serialization, and exports off the main thread,
 * ensuring the UI and Monaco editor remain 100% fluid at 60fps on large datasets (100k+ rows).
 */

import type { WorkbookColumnMeta } from "./api";

function formatCellText(cell: string | number | boolean | null | undefined): string {
  return cell === null || cell === undefined ? "NULL" : String(cell);
}

export interface ColumnProfile {
  name: string;
  type: string;
  nullCount: number;
  nullPct: number;
  nonNullCount: number;
  distinctCount?: number;
  min?: number | string | null;
  max?: number | string | null;
  avg?: number | null;
}

export interface WorkerJobPayload {
  jobId: number;
  type: "profile" | "exportCsv" | "exportJson" | "copyMarkdown";
  columns: WorkbookColumnMeta[];
  rows: Array<Array<string | number | boolean | null>>;
  databaseName?: string | null;
}

let latestJobId = 0;

self.onmessage = (event: MessageEvent<WorkerJobPayload>) => {
  const { jobId, type, columns, rows, databaseName } = event.data;
  latestJobId = jobId;

  if (type === "profile") {
    const profile = computeProfiling(columns, rows, jobId);
    if (jobId === latestJobId && profile) {
      self.postMessage({ jobId, type: "profileResult", profile });
    }
    return;
  }

  if (type === "exportCsv") {
    const csvContent = generateCsv(columns, rows);
    self.postMessage({
      jobId,
      type: "exportCsvResult",
      csvContent,
      filename: `${databaseName || "query_results"}_${Date.now()}.csv`,
    });
    return;
  }

  if (type === "exportJson") {
    const jsonContent = generateJson(columns, rows);
    self.postMessage({
      jobId,
      type: "exportJsonResult",
      jsonContent,
      filename: `${databaseName || "query_results"}_${Date.now()}.json`,
    });
    return;
  }

  if (type === "copyMarkdown") {
    const markdownContent = generateMarkdown(columns, rows);
    self.postMessage({
      jobId,
      type: "copyMarkdownResult",
      markdownContent,
    });
    return;
  }
};

function computeProfiling(
  columns: WorkbookColumnMeta[],
  rows: Array<Array<string | number | boolean | null>>,
  jobId: number,
): ColumnProfile[] | null {
  const totalRows = rows.length;
  const numCols = columns.length;
  const profiles: ColumnProfile[] = [];

  for (let colIdx = 0; colIdx < numCols; colIdx++) {
    // If a newer query has arrived, abort this stale computation
    if (jobId !== latestJobId) return null;

    const col = columns[colIdx];
    if (!col) continue;

    const colType = (col.type || "ANY").toUpperCase();
    const isNumeric =
      colType.includes("INT") ||
      colType.includes("REAL") ||
      colType.includes("DOUBLE") ||
      colType.includes("NUM");

    let nullCount = 0;
    let sum = 0;
    let numericCount = 0;
    let min: number | string | null = null;
    let max: number | string | null = null;
    const sampledSet = new Set<string>();

    for (let r = 0; r < totalRows; r++) {
      const val = rows[r]?.[colIdx];
      if (val === null || val === undefined) {
        nullCount++;
      } else {
        if (isNumeric && typeof val === "number") {
          sum += val;
          numericCount++;
          if (min === null || val < (min as number)) min = val;
          if (max === null || val > (max as number)) max = val;
        }

        // Distinct sampling up to 5,000 distinct items for cardinality estimation
        if (sampledSet.size < 5000) {
          sampledSet.add(String(val));
        }
      }
    }

    const nonNullCount = totalRows - nullCount;
    const nullPct = totalRows > 0 ? Math.round((nullCount / totalRows) * 100) : 0;
    const avg = numericCount > 0 ? Number((sum / numericCount).toFixed(2)) : null;

    profiles.push({
      name: col.name,
      type: col.type || "ANY",
      nullCount,
      nullPct,
      nonNullCount,
      distinctCount: sampledSet.size,
      min,
      max,
      avg,
    });
  }

  return profiles;
}

function generateCsv(
  columns: WorkbookColumnMeta[],
  rows: Array<Array<string | number | boolean | null>>,
): string {
  const header = columns.map((c) => `"${c.name.replace(/"/g, '""')}"`).join(",");
  const rowsFormatted = rows.map((row) =>
    row
      .map((cell) => {
        if (cell === null || cell === undefined) return "";
        const txt = formatCellText(cell);
        return `"${txt.replace(/"/g, '""')}"`;
      })
      .join(","),
  );
  return [header, ...rowsFormatted].join("\n");
}

function generateJson(
  columns: WorkbookColumnMeta[],
  rows: Array<Array<string | number | boolean | null>>,
): string {
  const cols = columns.map((c) => c.name);
  const data = rows.map((row) => {
    const obj: Record<string, unknown> = {};
    for (let i = 0; i < cols.length; i++) {
      const colName = cols[i];
      if (colName !== undefined) {
        obj[colName] = row[i];
      }
    }
    return obj;
  });
  return JSON.stringify(data, null, 2);
}

function generateMarkdown(
  columns: WorkbookColumnMeta[],
  rows: Array<Array<string | number | boolean | null>>,
): string {
  const cols = columns.map((c) => c.name);
  const header = `| ${cols.join(" | ")} |`;
  const separator = `| ${cols.map(() => "---").join(" | ")} |`;
  const sampleRows = rows.slice(0, 100).map((row) => {
    return `| ${row.map((cell) => formatCellText(cell).replace(/\|/g, "\\|")).join(" | ")} |`;
  });
  return [header, ...sampleRows].join("\n");
}
