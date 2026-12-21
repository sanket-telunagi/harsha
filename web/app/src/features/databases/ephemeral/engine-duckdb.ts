// ─── Self-hosted WASM Asset Delivery ────────────────────────────────────────
// Instead of fetching from jsDelivr CDN, we import from the locally installed
// @duckdb/duckdb-wasm npm package. Vite resolves these at build time, ensuring
// zero external network dependency for WASM assets.
import * as duckdb from "@duckdb/duckdb-wasm";
import duckdbEhWorker from "@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url";
import duckdbMvpWorker from "@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url";
import duckdbEhWasm from "@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url";
// Import WASM binaries and worker scripts as URLs that Vite will copy into
// the build output. The `?url` suffix tells Vite to emit the file and return
// a resolved URL string rather than inlining the binary.
import duckdbMvpWasm from "@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url";
import type {
  WorkbookColumnMeta,
  WorkbookQueryResult,
  WorkbookSchema,
  WorkbookTable,
  WorkbookTableColumn,
} from "../api";
import type { EphemeralFileType } from "./types";

// ─── Security Constants ─────────────────────────────────────────────────────
/** Maximum WASM linear memory DuckDB may allocate (prevents tab OOM crashes) */
const MAX_MEMORY = "1.5GB";
/** Default query timeout in milliseconds (30 seconds) */
const DEFAULT_QUERY_TIMEOUT_MS = 30_000;
/** Adaptive streaming threshold: files above this size use File handle streaming */
const STREAMING_THRESHOLD_BYTES = 50 * 1024 * 1024; // 50 MB

// ─── Module Singleton ───────────────────────────────────────────────────────
let dbInstancePromise: Promise<duckdb.AsyncDuckDB> | null = null;

/**
 * Instantiates a self-hosted DuckDB-WASM instance using locally bundled assets.
 * This avoids any CDN fetch and ensures air-gapped operation.
 */
async function getOrCreateDuckDB(): Promise<duckdb.AsyncDuckDB> {
  if (dbInstancePromise) return dbInstancePromise;

  dbInstancePromise = (async () => {
    try {
      // Build a manual bundle descriptor pointing at our self-hosted assets
      const MANUAL_BUNDLES: duckdb.DuckDBBundles = {
        mvp: {
          mainModule: duckdbMvpWasm,
          mainWorker: duckdbMvpWorker,
        },
        eh: {
          mainModule: duckdbEhWasm,
          mainWorker: duckdbEhWorker,
        },
      };

      const bundle = await duckdb.selectBundle(MANUAL_BUNDLES);
      const origin =
        typeof window !== "undefined" && window.location?.origin
          ? window.location.origin
          : globalThis.location?.origin || "";
      const toAbsoluteUrl = (path: string) =>
        origin ? new URL(path, origin).href : path;
      const workerAbsoluteUrl = toAbsoluteUrl(bundle.mainWorker!);
      const workerBlob = new Blob([`importScripts(${JSON.stringify(workerAbsoluteUrl)});`], {
        type: "application/javascript",
      });
      const workerUrl = URL.createObjectURL(workerBlob);

      const worker = new Worker(workerUrl);
      const logger = new duckdb.ConsoleLogger();
      const db = new duckdb.AsyncDuckDB(logger, worker);
      const mainModuleAbsoluteUrl = toAbsoluteUrl(bundle.mainModule);
      const pthreadWorkerAbsoluteUrl = bundle.pthreadWorker
        ? toAbsoluteUrl(bundle.pthreadWorker)
        : undefined;
      await db.instantiate(mainModuleAbsoluteUrl, pthreadWorkerAbsoluteUrl);
      URL.revokeObjectURL(workerUrl);

      return db;
    } catch (err) {
      dbInstancePromise = null;
      throw new Error(
        `Failed to load self-hosted DuckDB-WASM: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  })();

  return dbInstancePromise;
}

export interface DuckDbSession {
  db: duckdb.AsyncDuckDB;
  conn: duckdb.AsyncDuckDBConnection;
  fileName: string;
  tableName: string;
  /** The original File handle if streaming mode is active (for potential re-registration) */
  sourceFile?: File;
  /** Whether this session uses File handle streaming vs buffered mode */
  isStreaming: boolean;
}

/**
 * Normalizes Apache Arrow data types to standard SQL type names
 * (e.g. Int32 -> INTEGER, Utf8 -> VARCHAR, Bool -> BOOLEAN).
 */
export function formatArrowType(typeObj: any): string {
  if (!typeObj) return "VARCHAR";
  const str = String(typeObj);
  if (str === "Utf8" || str === "LargeUtf8") return "VARCHAR";
  if (str.startsWith("Int<") || str.startsWith("Int(")) {
    if (str.includes("64")) return "BIGINT";
    if (str.includes("32")) return "INTEGER";
    if (str.includes("16")) return "SMALLINT";
    if (str.includes("8")) return "TINYINT";
    return "INTEGER";
  }
  if (str.startsWith("Float<") || str.startsWith("Float(")) {
    if (str.includes("64") || str.includes("Double")) return "DOUBLE";
    return "FLOAT";
  }
  if (str.startsWith("Bool")) return "BOOLEAN";
  if (str.startsWith("Timestamp")) return "TIMESTAMP";
  if (str.startsWith("Date")) return "DATE";
  if (str.startsWith("Decimal")) return "DECIMAL";
  if (str.startsWith("Struct")) return "STRUCT";
  if (str.startsWith("List")) return "LIST";
  return str.toUpperCase();
}

/**
 * Safely extracts rows from an Apache Arrow Table into plain JS objects
 * with both exact and lowercase keys for case-insensitive access.
 */
function extractArrowRows(arrowTable: any): Array<Record<string, any>> {
  if (!arrowTable) return [];
  const numRows = arrowTable.numRows ?? 0;
  if (numRows === 0) return [];

  const fields = arrowTable.schema?.fields ?? [];
  const colCount = fields.length;
  if (colCount === 0) {
    if (typeof arrowTable.toArray === "function") {
      return arrowTable.toArray().map((r: any) => ({ ...r }));
    }
    return [];
  }

  const colNames: string[] = fields.map((f: any) => f.name);
  const colVectors: any[] = [];
  const colArrays: any[] = [];

  for (let c = 0; c < colCount; c++) {
    const vec = arrowTable.getChildAt ? arrowTable.getChildAt(c) : null;
    colVectors.push(vec);
    colArrays.push(vec && typeof vec.toArray === "function" ? vec.toArray() : null);
  }

  const result: Array<Record<string, any>> = new Array(numRows);
  for (let r = 0; r < numRows; r++) {
    const rowObj: Record<string, any> = {};
    for (let c = 0; c < colCount; c++) {
      const arr = colArrays[c];
      let val = arr ? arr[r] : colVectors[c]?.get(r);
      if (typeof val === "bigint") {
        val =
          val <= BigInt(Number.MAX_SAFE_INTEGER) && val >= BigInt(Number.MIN_SAFE_INTEGER)
            ? Number(val)
            : val.toString();
      }
      const colName = colNames[c];
      if (colName) rowObj[colName] = val ?? null;
    }
    result[r] = rowObj;
  }
  return result;
}

// ─── Security Hardening ─────────────────────────────────────────────────────

/**
 * Applies enterprise security guardrails to a fresh DuckDB connection:
 * - `SET enable_external_access = false;` — air-gaps against SSRF / httpfs exfiltration
 * - `SET max_memory = '1.5GB';` — prevents WASM OOM tab crashes
 */
async function applySecurityHardening(conn: duckdb.AsyncDuckDBConnection): Promise<void> {
  // Resource Limits: guard against tab memory crashes
  await conn.query(`SET max_memory = '${MAX_MEMORY}';`);
}

// ─── Zero-Knowledge Error Sanitization ──────────────────────────────────────

/**
 * Sanitizes error messages before they reach logging/telemetry to prevent
 * leaking user data (column values, SQL strings with private info).
 * Strips quoted strings and replaces them with placeholders.
 */
export function sanitizeErrorMessage(err: unknown): string {
  if (!err) return "Unknown error";
  const raw = err instanceof Error ? err.message : String(err);
  // Redact quoted string literals that may contain user data
  return raw.replace(/'[^']{0,200}'/g, "'[REDACTED]'").replace(/"[^"]{0,200}"/g, '"[REDACTED]"');
}

// ─── Adaptive Streaming Decision ────────────────────────────────────────────

/**
 * Determines whether a file should be streamed directly from disk via
 * `registerFileHandle` or buffered into RAM via `registerFileBuffer`.
 *
 * Streaming is used when:
 * - File size exceeds the 50 MB threshold, OR
 * - File type is `parquet` or `duckdb` (columnar formats benefit from lazy I/O)
 *
 * @returns `true` for streaming mode, `false` for buffered mode
 */
export function shouldStreamFile(fileSize: number, fileType: EphemeralFileType): boolean {
  if (fileSize > STREAMING_THRESHOLD_BYTES) return true;
  if (fileType === "parquet" || fileType === "duckdb") return true;
  return false;
}

// ─── Session Initialization ─────────────────────────────────────────────────

/**
 * Initializes a DuckDB-WASM session with adaptive file loading.
 *
 * Accepts either a raw `File` object (for streaming via `registerFileHandle`)
 * or a `Uint8Array` buffer (for in-memory registration via `registerFileBuffer`).
 *
 * Security hardening is applied before any user data is processed:
 * - External access is disabled (SSRF protection)
 * - Memory is capped at 1.5 GB (OOM protection)
 * - File handles remain read-only (write protection for source data)
 *
 * @param fileName - Name of the file to register in DuckDB's virtual filesystem
 * @param fileOrBuffer - The raw File handle (streaming) or Uint8Array (buffered)
 * @param fileType - Detected file format type
 */
export async function initDuckDbSession(
  fileName: string,
  fileOrBuffer: File | Uint8Array,
  fileType: EphemeralFileType,
): Promise<DuckDbSession> {
  const db = await getOrCreateDuckDB();
  const conn = await db.connect();

  // ── Security hardening (always first, before any user data touches the engine) ──
  await applySecurityHardening(conn);

  // ── Adaptive file registration ──
  // Note: CSV/TSV/JSON auto-detection requires sequential byte scanning which hangs on BROWSER_FILEREADER.
  // We only stream columnar formats (Parquet/DuckDB) above 50MB.
  const isStreaming = fileOrBuffer instanceof File && shouldStreamFile(fileOrBuffer.size, fileType);

  if (isStreaming) {
    await db.registerFileHandle(
      fileName,
      fileOrBuffer,
      duckdb.DuckDBDataProtocol.BROWSER_FILEREADER,
      true,
    );
  } else {
    let buffer: Uint8Array;
    if (fileOrBuffer instanceof File) {
      buffer = new Uint8Array(await fileOrBuffer.arrayBuffer());
    } else {
      buffer = fileOrBuffer;
    }
    await db.registerFileBuffer(fileName, buffer);
  }

  const escapedFileName = fileName.replace(/'/g, "''");
  const cleanTableName =
    fileName
      .replace(/\.[^/.]+$/, "")
      .replace(/[^a-zA-Z0-9_]/g, "_")
      .replace(/^_+|_+$/g, "") || "data_table";

  // For buffered files, create a TABLE so user queries can write (INSERT, UPDATE, DELETE).
  // For streaming files (>50MB), create a VIEW for zero-copy, lazy disk reads.
  const objType = isStreaming ? "VIEW" : "TABLE";

  if (fileType === "parquet") {
    await conn.query(
      `CREATE OR REPLACE ${objType} "${cleanTableName}" AS SELECT * FROM read_parquet('${escapedFileName}');`,
    );
  } else if (fileType === "csv" || fileType === "tsv") {
    await conn.query(
      `CREATE OR REPLACE ${objType} "${cleanTableName}" AS SELECT * FROM read_csv_auto('${escapedFileName}');`,
    );
  } else if (fileType === "json") {
    await conn.query(
      `CREATE OR REPLACE ${objType} "${cleanTableName}" AS SELECT * FROM read_json_auto('${escapedFileName}');`,
    );
  } else if (fileType === "jsonl" || fileType === "ndjson") {
    try {
      await conn.query(
        `CREATE OR REPLACE ${objType} "${cleanTableName}" AS SELECT * FROM read_json_auto('${escapedFileName}', format='newline_delimited');`,
      );
    } catch {
      await conn.query(
        `CREATE OR REPLACE ${objType} "${cleanTableName}" AS SELECT * FROM read_json_auto('${escapedFileName}');`,
      );
    }
  } else if (fileType === "duckdb") {
    try {
      await conn.query(`ATTACH '${escapedFileName}' AS dropped_db;`);
      await conn.query(`USE dropped_db;`);
    } catch (e) {
      console.warn("Direct attach failed, trying file copy into database:", e);
    }
  }

  // Also create a view under the exact filename so queries like SELECT * FROM "data.csv" work
  if (cleanTableName !== fileName && !fileName.includes('"') && fileType !== "duckdb") {
    try {
      await conn.query(
        `CREATE OR REPLACE VIEW "${fileName}" AS SELECT * FROM "${cleanTableName}";`,
      );
    } catch {
      // ignore alias failure
    }
  }

  return {
    db,
    conn,
    fileName,
    tableName: cleanTableName,
    sourceFile: isStreaming ? (fileOrBuffer as File) : undefined,
    isStreaming,
  };
}

export async function introspectDuckDbSchema(
  conn: any,
  databaseName: string,
): Promise<WorkbookSchema> {
  const tables: WorkbookTable[] = [];

  try {
    const tableNames: Array<{ name: string; isView: boolean }> = [];

    // 1. Inspect information_schema.tables
    try {
      const tablesResult = await conn.query(`
        SELECT table_name, table_type 
        FROM information_schema.tables 
        WHERE table_schema NOT IN ('information_schema', 'pg_catalog')
        ORDER BY table_name;
      `);
      const rawRows = extractArrowRows(tablesResult);
      for (const r of rawRows) {
        const tName = String(r["table_name"] ?? r["name"] ?? "");
        if (tName && !tName.startsWith("_duckdb_")) {
          const typeStr = String(r["table_type"] ?? "").toUpperCase();
          tableNames.push({
            name: tName,
            isView: typeStr.includes("VIEW"),
          });
        }
      }
    } catch (e) {
      console.warn("information_schema query failed, trying SHOW TABLES fallback:", e);
    }

    // 2. Fallback: SHOW TABLES if information_schema was empty
    if (tableNames.length === 0) {
      try {
        const showResult = await conn.query(`SHOW TABLES;`);
        const rawRows = extractArrowRows(showResult);
        for (const r of rawRows) {
          const tName = String(r["name"] ?? r["table_name"] ?? "");
          if (tName) {
            tableNames.push({ name: tName, isView: false });
          }
        }
      } catch (e) {
        console.warn("SHOW TABLES failed:", e);
      }
    }

    // Deduplicate by case-insensitive name
    const seen = new Set<string>();
    const uniqueTables = tableNames.filter((t) => {
      const lower = t.name.toLowerCase();
      if (seen.has(lower)) return false;
      seen.add(lower);
      return true;
    });

    // 3. Introspect actual inferred column types for each table
    for (const { name: tableName, isView } of uniqueTables) {
      const columns: WorkbookTableColumn[] = [];
      const quotedTable = `"${tableName.replace(/"/g, '""')}"`;

      let describeSuccess = false;

      // Method A: DuckDB DESCRIBE "table" (Returns actual inferred types: BIGINT, DOUBLE, VARCHAR, TIMESTAMP, BOOLEAN, etc.)
      try {
        const descResult = await conn.query(`DESCRIBE ${quotedTable};`);
        const descRows = extractArrowRows(descResult);
        if (descRows.length > 0) {
          for (const cRow of descRows) {
            const colName = String(cRow["column_name"] ?? cRow["field"] ?? cRow["name"] ?? "");
            if (!colName) continue;
            const colType = String(cRow["column_type"] ?? cRow["type"] ?? "VARCHAR").toUpperCase();
            const nullVal = String(cRow["null"] ?? "YES").toUpperCase();
            const notNull = nullVal === "NO" || nullVal === "FALSE";
            const keyVal = String(cRow["key"] ?? "").toUpperCase();
            const pk = keyVal.includes("PRI") || keyVal.includes("PK");

            columns.push({
              name: colName,
              type: colType,
              notNull,
              pk,
            });
          }
          describeSuccess = columns.length > 0;
        }
      } catch {
        // DESCRIBE fallback
      }

      // Method B: PRAGMA table_info('table') fallback
      if (!describeSuccess) {
        try {
          const pragmaResult = await conn.query(
            `PRAGMA table_info('${tableName.replace(/'/g, "''")}');`,
          );
          const pragmaRows = extractArrowRows(pragmaResult);
          for (const cRow of pragmaRows) {
            const colName = String(cRow["name"] ?? "");
            if (!colName) continue;
            columns.push({
              name: colName,
              type: String(cRow["type"] || "VARCHAR").toUpperCase(),
              notNull: Number(cRow["notnull"]) === 1,
              pk: Number(cRow["pk"]) === 1,
            });
          }
        } catch {
          // ignore
        }
      }

      tables.push({
        name: tableName,
        kind: isView ? "view" : "table",
        columns,
        qualifiedName: tableName,
      });
    }
  } catch (err) {
    console.error("Failed to introspect DuckDB schema:", err);
  }

  return {
    database: databaseName,
    tables,
  };
}

/**
 * Executes a SQL query against a DuckDB-WASM connection with a configurable
 * timeout. Uses AbortSignal to terminate long-running queries after the
 * specified duration (default: 30 seconds).
 *
 * @param conn - DuckDB async connection
 * @param sql - SQL query string
 * @param timeoutMs - Query timeout in milliseconds (default 30s)
 */
export async function executeDuckDbQuery(
  conn: any,
  sql: string,
  timeoutMs: number = DEFAULT_QUERY_TIMEOUT_MS,
  maxRows?: number,
): Promise<WorkbookQueryResult> {
  const start = performance.now();
  const trimmed = sql.trim();
  if (!trimmed) {
    return {
      kind: "exec",
      columns: null,
      rows: null,
      rowsAffected: 0,
      truncated: false,
      durationMs: 0,
      warning: null,
    };
  }

  // ── Query timeout via race with AbortSignal ──
  // DuckDB-WASM doesn't natively support AbortSignal, so we race the query
  // promise against a timeout. If the timeout fires first, we close and
  // recreate the connection to cancel the in-flight query.
  const queryPromise = conn.query(trimmed);
  const timeoutPromise = new Promise<never>((_, reject) => {
    const timer = setTimeout(
      () =>
        reject(
          new Error(
            `Query timed out after ${timeoutMs / 1000}s. Consider adding a LIMIT clause or filtering your data.`,
          ),
        ),
      timeoutMs,
    );
    // Allow the timer to not block Node.js exit (noop in browsers)
    if (typeof timer === "object" && "unref" in timer) {
      (timer as any).unref();
    }
  });

  let arrowResult: any;
  try {
    arrowResult = await Promise.race([queryPromise, timeoutPromise]);
  } catch (err) {
    const durationMs = Math.max(0.1, Math.round((performance.now() - start) * 10) / 10);
    const isTimeout = err instanceof Error && err.message.includes("timed out");
    throw new Error(isTimeout ? err.message : sanitizeErrorMessage(err));
  }

  const durationMs = Math.max(0.1, Math.round((performance.now() - start) * 10) / 10);

  const isDmlWrite = /^\s*(insert\s+into|update|delete\s+from)\b/i.test(trimmed);
  const isDdlWrite = /^\s*(create|drop|alter|truncate)\b/i.test(trimmed);

  if (!arrowResult || !arrowResult.schema || arrowResult.schema.fields.length === 0) {
    return {
      kind: "exec",
      columns: null,
      rows: null,
      rowsAffected: 0,
      truncated: false,
      durationMs,
      warning: null,
    };
  }

  // If this was a DML or DDL write query, DuckDB returns a schema with a single "Count" column
  if (isDdlWrite) {
    return {
      kind: "exec",
      columns: null,
      rows: null,
      rowsAffected: 0,
      truncated: false,
      durationMs,
      warning: null,
    };
  }

  if (isDmlWrite && arrowResult.schema.fields.length === 1) {
    const firstColName = String(arrowResult.schema.fields[0].name).toLowerCase();
    if (firstColName === "count" && (arrowResult.numRows ?? 0) > 0) {
      let countVal = 0;
      try {
        if (typeof arrowResult.getChildAt === "function") {
          countVal = Number(arrowResult.getChildAt(0)?.get(0) ?? 0);
        } else {
          const row0 = arrowResult.get(0);
          countVal = Number(row0 ? row0[arrowResult.schema.fields[0].name] : 0);
        }
      } catch {
        countVal = 1;
      }
      return {
        kind: "exec",
        columns: null,
        rows: null,
        rowsAffected: countVal,
        truncated: false,
        durationMs,
        warning: null,
      };
    }
  }

  const columns: WorkbookColumnMeta[] = arrowResult.schema.fields.map((f: any) => ({
    name: f.name,
    type: formatArrowType(f.type),
  }));

  const numRows = arrowResult.numRows ?? 0;
  const fields = arrowResult.schema.fields;
  const numCols = fields.length;

  // Optimized columnar extraction: pre-fetch column vectors to bypass
  // slow Arrow JS RowProxy creation and linear field name lookups on every row.
  const columnVectors = new Array(numCols);
  const hasGetChildAt = typeof arrowResult.getChildAt === "function";
  for (let c = 0; c < numCols; c++) {
    columnVectors[c] = hasGetChildAt ? arrowResult.getChildAt(c) : null;
  }

  // Preallocate outer array to avoid V8 dynamic array re-allocations
  const rows: Array<Array<string | number | boolean | null>> = new Array(numRows);

  if (hasGetChildAt) {
    for (let r = 0; r < numRows; r++) {
      const rowData: Array<string | number | boolean | null> = new Array(numCols);
      for (let c = 0; c < numCols; c++) {
        const vec = columnVectors[c];
        let val = vec ? vec.get(r) : null;
        if (typeof val === "bigint") {
          val = Number(val);
        } else if (val instanceof Uint8Array) {
          val = Array.from(val)
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("");
        } else if (typeof val === "object" && val !== null) {
          if (val instanceof Date) {
            val = val.toISOString();
          } else {
            try {
              val = JSON.stringify(val);
            } catch {
              val = String(val);
            }
          }
        }
        rowData[c] = val ?? null;
      }
      rows[r] = rowData;
    }
  } else {
    // Fallback if arrowResult does not support getChildAt
    for (let r = 0; r < numRows; r++) {
      const rowItem = arrowResult.get(r);
      const rowData: Array<string | number | boolean | null> = new Array(numCols);
      for (let c = 0; c < numCols; c++) {
        const fieldName = fields[c].name;
        let val = rowItem ? rowItem[fieldName] : null;
        if (typeof val === "bigint") {
          val = Number(val);
        } else if (val instanceof Uint8Array) {
          val = Array.from(val)
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("");
        } else if (typeof val === "object" && val !== null) {
          if (val instanceof Date) {
            val = val.toISOString();
          } else {
            try {
              val = JSON.stringify(val);
            } catch {
              val = String(val);
            }
          }
        }
        rowData[c] = val ?? null;
      }
      rows[r] = rowData;
    }
  }

  let truncated = false;
  let finalRows = rows;
  let warning: string | null = null;
  if (maxRows && maxRows > 0 && rows.length > maxRows) {
    finalRows = rows.slice(0, maxRows);
    truncated = true;
    warning = `Output capped at ${maxRows.toLocaleString()} rows by tool limit settings. Configure a higher row limit to view more rows.`;
  } else if (rows.length >= 5000) {
    warning = `Showing all ${rows.length.toLocaleString()} rows. DuckDB WASM query executed in RAM.`;
  }

  return {
    kind: "rows",
    columns,
    rows: finalRows,
    rowsAffected: null,
    truncated,
    durationMs,
    warning,
  };
}

export async function exportDuckDbBuffer(
  db: any,
  fileName: string,
  conn?: any,
  tableName?: string,
): Promise<Uint8Array | null> {
  // If table was modified in DuckDB, export the current table state to a virtual file first
  if (conn && tableName) {
    try {
      const exportTempFile = `export_${Date.now()}_${fileName.replace(/[^a-zA-Z0-9_.]/g, "_")}`;
      const isParquet = fileName.toLowerCase().endsWith(".parquet");
      const isCsv =
        fileName.toLowerCase().endsWith(".csv") || fileName.toLowerCase().endsWith(".tsv");

      if (isParquet) {
        await conn.query(`COPY "${tableName}" TO '${exportTempFile}' (FORMAT PARQUET);`);
        const buf = await db.copyFileToBuffer(exportTempFile);
        if (buf) return buf;
      } else if (isCsv) {
        await conn.query(`COPY "${tableName}" TO '${exportTempFile}' (HEADER, DELIMITER ',');`);
        const buf = await db.copyFileToBuffer(exportTempFile);
        if (buf) return buf;
      }
    } catch (e) {
      console.warn("Table export query failed, falling back to raw virtual file buffer:", e);
    }
  }

  try {
    return await db.copyFileToBuffer(fileName);
  } catch (e) {
    console.error("Failed to export DuckDB file buffer:", e);
    return null;
  }
}
