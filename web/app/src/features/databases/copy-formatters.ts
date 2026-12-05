import type { WorkbookColumnMeta } from "./api";
import type { Cell, ColumnKind } from "./results-utils";

export type CopyFormat =
  | "tsv"
  | "csv"
  | "json-objects"
  | "json-matrix"
  | "json-kv"
  | "sql-in"
  | "sql-insert"
  | "sql-values"
  | "markdown"
  | "html";

/**
 * Formats a raw cell value into a clean SQL literal according to standard SQL / SQLite / DuckDB syntax.
 */
export function cellToSqlLiteral(cell: Cell, kind?: ColumnKind): string {
  if (cell === null || cell === undefined) {
    return "NULL";
  }

  if (typeof cell === "boolean") {
    return cell ? "TRUE" : "FALSE";
  }

  if (typeof cell === "number") {
    return Number.isFinite(cell) ? String(cell) : "NULL";
  }

  if (typeof cell === "bigint") {
    return (cell as any).toString();
  }

  if (typeof cell === "object") {
    const jsonStr = JSON.stringify(cell);
    return `'${jsonStr.replace(/'/g, "''")}'`;
  }

  const str = String(cell);

  // If already identified as numeric kind and strictly numbers
  if (kind === "Integer" || kind === "Double") {
    if (/^-?\d+(\.\d+)?$/.test(str.trim())) {
      return str.trim();
    }
  }

  // Escape single quotes by doubling them (' -> '')
  return `'${str.replace(/'/g, "''")}'`;
}

/**
 * Formats a cell value for CSV (RFC 4180 standard).
 */
export function cellToCsvField(cell: Cell): string {
  if (cell === null || cell === undefined) return "";
  const str = String(cell);
  // If string contains comma, double quote, or newline, escape double quotes and wrap in quotes
  if (str.includes(",") || str.includes('"') || str.includes("\n") || str.includes("\r")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Formats a cell value for TSV.
 */
export function cellToTsvField(cell: Cell): string {
  if (cell === null || cell === undefined) return "";
  return String(cell).replace(/[\t\r\n]+/g, " ");
}

/**
 * Formats 2D selection as TSV (standard clipboard format for Excel & Google Sheets).
 */
export function formatAsTsv(
  columns: WorkbookColumnMeta[],
  matrix: Cell[][],
  includeHeaders = true,
): string {
  const lines: string[] = [];
  if (includeHeaders && columns.length > 0) {
    lines.push(columns.map((c) => cellToTsvField(c.name)).join("\t"));
  }
  for (const row of matrix) {
    lines.push(row.map((cell) => cellToTsvField(cell)).join("\t"));
  }
  return lines.join("\n");
}

/**
 * Formats 2D selection as CSV (RFC 4180).
 */
export function formatAsCsv(
  columns: WorkbookColumnMeta[],
  matrix: Cell[][],
  includeHeaders = true,
): string {
  const lines: string[] = [];
  if (includeHeaders && columns.length > 0) {
    lines.push(columns.map((c) => cellToCsvField(c.name)).join(","));
  }
  for (const row of matrix) {
    lines.push(row.map((cell) => cellToCsvField(cell)).join(","));
  }
  return lines.join("\n");
}

/**
 * Formats 2D selection as JSON Array of Objects.
 */
export function formatAsJsonObjects(columns: WorkbookColumnMeta[], matrix: Cell[][]): string {
  const objects = matrix.map((row) => {
    const obj: Record<string, Cell> = {};
    columns.forEach((col, idx) => {
      const colName = col.name || `col_${idx + 1}`;
      obj[colName] = row[idx] ?? null;
    });
    return obj;
  });
  return JSON.stringify(objects, null, 2);
}

/**
 * Formats 2D selection as JSON 2D Matrix.
 */
export function formatAsJsonMatrix(matrix: Cell[][]): string {
  return JSON.stringify(matrix, null, 2);
}

/**
 * Formats 2D selection as JSON Key-Value Map (if 2 columns selected).
 */
export function formatAsJsonKeyValue(matrix: Cell[][]): string {
  const map: Record<string, Cell> = {};
  for (const row of matrix) {
    if (row.length >= 2) {
      const key = String(row[0] ?? "");
      map[key] = row[1] ?? null;
    }
  }
  return JSON.stringify(map, null, 2);
}

/**
 * Formats selection as a SQL IN (...) filter clause.
 * - Single column: `IN ('val1', 'val2', 123)`
 * - Multi column: `(col1, col2) IN ((1, 'a'), (2, 'b'))`
 */
export function formatAsSqlInClause(
  columns: WorkbookColumnMeta[],
  matrix: Cell[][],
  kinds?: ColumnKind[],
): string {
  if (matrix.length === 0) return "IN ()";

  if (columns.length === 1) {
    const kind = kinds?.[0];
    const values = matrix
      .map((row) => cellToSqlLiteral(row[0] ?? null, kind))
      .filter((v, i, self) => self.indexOf(v) === i); // deduplicate

    return `IN (${values.join(", ")})`;
  }

  // Multi-column tuple IN clause
  const colNames = columns.map((c) => `"${c.name}"`).join(", ");
  const rowsTuple = matrix.map((row) => {
    const literals = row.map((cell, idx) => cellToSqlLiteral(cell, kinds?.[idx]));
    return `  (${literals.join(", ")})`;
  });

  return `(${colNames}) IN (\n${rowsTuple.join(",\n")}\n)`;
}

/**
 * Formats selection as SQL INSERT INTO statements.
 */
export function formatAsSqlInsert(
  tableName: string,
  columns: WorkbookColumnMeta[],
  matrix: Cell[][],
  kinds?: ColumnKind[],
): string {
  if (matrix.length === 0) return "";

  const cleanTable = tableName ? `"${tableName.replace(/"/g, '""')}"` : '"target_table"';
  const colNames = columns.map((c) => `"${c.name.replace(/"/g, '""')}"`).join(", ");

  const rowTuples = matrix.map((row) => {
    const values = row.map((cell, idx) => cellToSqlLiteral(cell, kinds?.[idx]));
    return `  (${values.join(", ")})`;
  });

  return `INSERT INTO ${cleanTable} (${colNames}) VALUES\n${rowTuples.join(",\n")};`;
}

/**
 * Formats selection as SQL VALUES clause.
 */
export function formatAsSqlValues(matrix: Cell[][], kinds?: ColumnKind[]): string {
  if (matrix.length === 0) return "VALUES ()";

  const rowTuples = matrix.map((row) => {
    const values = row.map((cell, idx) => cellToSqlLiteral(cell, kinds?.[idx]));
    return `  (${values.join(", ")})`;
  });

  return `VALUES\n${rowTuples.join(",\n")}`;
}

/**
 * Formats selection as a GitHub Flavored Markdown Table.
 */
export function formatAsMarkdownTable(
  columns: WorkbookColumnMeta[],
  matrix: Cell[][],
  kinds?: ColumnKind[],
): string {
  if (columns.length === 0) return "";

  const colNames = columns.map((c) => c.name || " ");
  const alignments = columns.map((_, idx) => {
    const kind = kinds?.[idx];
    return kind === "Integer" || kind === "Double" ? "---:" : ":---";
  });

  const lines: string[] = [`| ${colNames.join(" | ")} |`, `| ${alignments.join(" | ")} |`];

  for (const row of matrix) {
    const cells = row.map((cell) => {
      if (cell === null || cell === undefined) return "*NULL*";
      return String(cell)
        .replace(/\|/g, "\\|")
        .replace(/[\r\n]+/g, " ");
    });
    lines.push(`| ${cells.join(" | ")} |`);
  }

  return lines.join("\n");
}

/**
 * Formats selection as clean HTML <table> for rich-text clipboard pasting (Google Docs, Word, Slack).
 */
export function formatAsHtmlTable(columns: WorkbookColumnMeta[], matrix: Cell[][]): string {
  const ths = columns
    .map(
      (c) =>
        `<th style="border:1px solid #ddd;padding:6px;background:#f5f5f5;">${escapeHtml(c.name)}</th>`,
    )
    .join("");
  const trs = matrix
    .map((row) => {
      const tds = row
        .map(
          (cell) =>
            `<td style="border:1px solid #ddd;padding:6px;">${escapeHtml(cell === null ? "" : String(cell))}</td>`,
        )
        .join("");
      return `<tr>${tds}</tr>`;
    })
    .join("\n");

  return `<table style="border-collapse:collapse;font-family:sans-serif;font-size:12px;">\n<thead><tr>${ths}</tr></thead>\n<tbody>\n${trs}\n</tbody>\n</table>`;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

/**
 * Infers target table name from user query for SQL INSERT statements.
 */
export function inferTableNameFromQuery(query: string): string {
  if (!query) return "query_results";
  const clean = query
    .replace(/'(?:''|[^'])*'/g, "''")
    .replace(/--.*$/gm, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");

  const match = clean.match(/\bFROM\s+["']?([a-zA-Z0-9_.]+)["']?/i);
  if (match && match[1]) {
    const raw = match[1];
    return raw.includes(".") ? raw.split(".").pop()! : raw;
  }
  return "query_results";
}

/**
 * Dual-MIME clipboard writer: writes both text/plain and text/html so pasting into
 * rich editors (Docs, Word, Slack) formats as a native table, while code editors get plain text.
 */
export async function copyToClipboard(plainText: string, htmlText?: string): Promise<boolean> {
  if (!plainText && !htmlText) return false;

  // 1. Modern Async Clipboard API (for secure browser contexts)
  if (typeof window !== "undefined" && window.isSecureContext && navigator.clipboard) {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard.write && htmlText) {
      try {
        const blobPlain = new Blob([plainText], { type: "text/plain" });
        const blobHtml = new Blob([htmlText], { type: "text/html" });
        const item = new ClipboardItem({
          "text/plain": blobPlain,
          "text/html": blobHtml,
        });
        await navigator.clipboard.write([item]);
        return true;
      } catch {
        // Fallback below
      }
    }

    if (navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(plainText);
        return true;
      } catch {
        // Fallback below
      }
    }
  }

  // 2. Resilient viewport-safe document.execCommand fallback
  // Critical for Electron, WebView2, file:// URLs, and portable desktop builds
  if (typeof document !== "undefined") {
    try {
      let copyIntercepted = false;
      const onCopyCapture = (e: ClipboardEvent) => {
        if (!e.clipboardData) return;
        e.clipboardData.setData("text/plain", plainText);
        if (htmlText) {
          e.clipboardData.setData("text/html", htmlText);
        }
        e.preventDefault();
        copyIntercepted = true;
      };

      document.addEventListener("copy", onCopyCapture, { capture: true, once: true });

      const textarea = document.createElement("textarea");
      textarea.value = plainText;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.top = "0";
      textarea.style.left = "0";
      textarea.style.width = "2em";
      textarea.style.height = "2em";
      textarea.style.padding = "0";
      textarea.style.border = "none";
      textarea.style.outline = "none";
      textarea.style.boxShadow = "none";
      textarea.style.background = "transparent";
      textarea.style.opacity = "0.01";
      textarea.style.zIndex = "-1";
      textarea.style.pointerEvents = "none";

      document.body.appendChild(textarea);
      textarea.focus({ preventScroll: true });
      textarea.select();
      textarea.setSelectionRange(0, textarea.value.length);

      const execOk = document.execCommand("copy");
      document.body.removeChild(textarea);
      document.removeEventListener("copy", onCopyCapture, { capture: true });

      if (execOk || copyIntercepted) {
        return true;
      }
    } catch {
      // Fall through
    }
  }

  return false;
}
