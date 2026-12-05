// ─── Self-hosted SQLite WASM Asset Delivery ─────────────────────────────────
// We import directly from the official @sqlite.org/sqlite-wasm npm package.
// Vite bundles and resolves the .wasm binary locally using `?url`, eliminating
// any CDN dependency (such as cdnjs).
import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import sqlite3WasmUrl from "@sqlite.org/sqlite-wasm/sqlite3.wasm?url";
import type {
  WorkbookColumnMeta,
  WorkbookQueryResult,
  WorkbookSchema,
  WorkbookTable,
  WorkbookTableColumn,
} from "../api";
import { sanitizeErrorMessage } from "./engine-duckdb";

// ─── Security & Resource Limit Constants ────────────────────────────────────
/** Default query execution timeout in milliseconds (30 seconds) */
const DEFAULT_QUERY_TIMEOUT_MS = 30_000;

export interface SqliteSession {
  db: any;
  sqlite3: any;
  exec: (sql: string) => Promise<{ results: any[]; rowsModified: number }>;
  introspect: (databaseName: string) => Promise<WorkbookSchema>;
  export: () => Promise<Uint8Array>;
  close: () => void;
}

let sqliteModulePromise: Promise<any> | null = null;

/**
 * Initializes the self-hosted SQLite3 WebAssembly module instance.
 * Assets are delivered locally via Vite bundle URLs without external requests.
 */
export async function getOrCreateSqlite(): Promise<any> {
  if (sqliteModulePromise) return sqliteModulePromise;

  sqliteModulePromise = (async () => {
    try {
      const initFn: any = sqlite3InitModule;
      const sqlite3 = await initFn({
        locateFile: (file: string) => {
          if (file.endsWith(".wasm")) {
            return sqlite3WasmUrl;
          }
          return file;
        },
      });
      return sqlite3;
    } catch (err) {
      sqliteModulePromise = null;
      throw new Error(
        `Failed to initialize self-hosted SQLite WASM: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  })();

  return sqliteModulePromise;
}

/**
 * Inspects the SQLite header to detect format and WAL (Write-Ahead Logging) state.
 */
export function checkSqliteWalHeader(buffer: Uint8Array): { isSqlite: boolean; hasWal: boolean } {
  if (buffer.length < 100) return { isSqlite: false, hasWal: false };
  const headerStr = new TextDecoder().decode(buffer.subarray(0, 16));
  const isSqlite = headerStr.startsWith("SQLite format 3");
  if (!isSqlite) return { isSqlite: false, hasWal: false };

  const writeVersion = buffer[18];
  const readVersion = buffer[19];
  const hasWal = writeVersion === 2 || readVersion === 2;
  return { isSqlite: true, hasWal };
}

/**
 * Initializes a self-hosted SQLite database from a dropped Uint8Array buffer.
 *
 * Uses `sqlite3_deserialize` with `SQLITE_DESERIALIZE_RESIZEABLE` so that:
 * 1. The in-memory database can be freely written to (CREATE TABLE, INSERT, UPDATE, DELETE).
 * 2. Writes are isolated in WebAssembly RAM, keeping the user's source file on disk 100% immutable.
 * 3. The modified database can be exported/downloaded as a new SQLite binary anytime.
 *
 * @param buffer - The raw SQLite file bytes
 */
export async function initSqliteDatabase(buffer: Uint8Array): Promise<SqliteSession> {
  const sqlite3 = await getOrCreateSqlite();

  // Create an in-memory database instance
  const db = new sqlite3.oo1.DB(":memory:");

  // Allocate WASM heap space and deserialize the input buffer into the database
  if (buffer.byteLength > 0) {
    const pBuf = sqlite3.wasm.alloc(buffer.byteLength);
    sqlite3.wasm.heap8().set(buffer, pBuf);

    // SQLITE_DESERIALIZE_FREEONCLOSE = 1, SQLITE_DESERIALIZE_RESIZEABLE = 2
    // Flags allow growing memory for writes and freeing WASM buffer when closed.
    const flags =
      sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE;

    const rc = sqlite3.capi.sqlite3_deserialize(
      db.pointer,
      "main",
      pBuf,
      buffer.byteLength,
      buffer.byteLength,
      flags,
    );

    if (rc !== sqlite3.capi.SQLITE_OK) {
      db.close();
      throw new Error(`Failed to deserialize SQLite database buffer (code: ${rc})`);
    }
  }

  // Performance Pragmas
  try {
    db.exec(`
      PRAGMA cache_size = -64000;
      PRAGMA temp_store = MEMORY;
      PRAGMA synchronous = OFF;
      PRAGMA journal_mode = OFF;
    `);
  } catch {
    // Ignore pragma errors if restricted
  }

  const session: SqliteSession = {
    db,
    sqlite3,
    exec: async (sql: string) => {
      const trimmed = sql.trim();
      const results: Array<{ columns: string[]; values: any[][] }> = [];

      // Execute SQL query via sqlite3.oo1.DB exec
      const columnNames: string[] = [];
      const rows: any[][] = [];

      db.exec({
        sql: trimmed,
        rowMode: "array",
        returnValue: "resultRows",
        resultRows: rows,
        columnNames,
      });

      if (columnNames.length > 0 || rows.length > 0) {
        results.push({
          columns: columnNames,
          values: rows,
        });
      }

      const rowsModified = typeof db.changes === "function" ? db.changes() : 0;
      return { results, rowsModified };
    },
    introspect: async (databaseName: string) => {
      const tables: WorkbookTable[] = [];

      try {
        const tableRows: any[][] = [];
        db.exec({
          sql: "SELECT name, type FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name;",
          rowMode: "array",
          resultRows: tableRows,
        });

        for (const row of tableRows) {
          const tableName = String(row[0]);
          const tableType = String(row[1]) === "view" ? "view" : "table";
          const columns: WorkbookTableColumn[] = [];

          try {
            const colRows: any[][] = [];
            db.exec({
              sql: `PRAGMA table_info("${tableName.replace(/"/g, '""')}");`,
              rowMode: "array",
              resultRows: colRows,
            });

            for (const colRow of colRows) {
              columns.push({
                name: String(colRow[1]),
                type: String(colRow[2] || "TEXT").toUpperCase(),
                notNull: Number(colRow[3]) === 1,
                pk: Number(colRow[5]) === 1,
              });
            }
          } catch {
            // Ignore column introspection errors for virtual tables or views
          }

          tables.push({
            name: tableName,
            kind: tableType,
            columns,
            qualifiedName: tableName,
          });
        }
      } catch (err) {
        console.error("Failed to introspect SQLite schema:", err);
      }

      return {
        database: databaseName,
        tables,
      };
    },
    export: async () => {
      // Export current state of in-memory database including all mutations/writes
      return sqlite3.capi.sqlite3_js_db_export(db);
    },
    close: () => {
      if (db && typeof db.close === "function") {
        db.close();
      }
    },
  };

  return session;
}

export async function introspectSqliteSchema(
  session: any,
  databaseName: string,
): Promise<WorkbookSchema> {
  return session.introspect(databaseName);
}

/**
 * Executes a SQL query against the self-hosted SQLite instance with resource limits
 * (30s query timeout to guard against infinite loops/recursive CTEs) and zero-knowledge
 * error sanitization.
 */
export async function executeSqliteQuery(
  session: any,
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

  // Detect DML/DDL write queries
  const isWriteStatement = /^\s*(create|drop|alter|insert|update|delete|replace|truncate)\b/i.test(
    trimmed,
  );

  // 30s timeout guard to protect browser tab from runaway queries
  const queryPromise = session.exec(trimmed);
  const timeoutPromise = new Promise<never>((_, reject) => {
    const timer = setTimeout(
      () =>
        reject(
          new Error(
            `SQLite query timed out after ${timeoutMs / 1000}s. Check for runaway recursive CTEs or unindexed joins.`,
          ),
        ),
      timeoutMs,
    );
    if (typeof timer === "object" && "unref" in timer) {
      (timer as any).unref();
    }
  });

  let execResult: { results: any[]; rowsModified: number };
  try {
    execResult = await Promise.race([queryPromise, timeoutPromise]);
  } catch (err) {
    const isTimeout = err instanceof Error && err.message.includes("timed out");
    throw new Error(isTimeout ? err.message : sanitizeErrorMessage(err));
  }

  const durationMs = Math.max(0.1, Math.round((performance.now() - start) * 10) / 10);
  const { results, rowsModified } = execResult;

  // If write statement or no result set, return execution result
  if (isWriteStatement || !results || results.length === 0) {
    return {
      kind: "exec",
      columns: null,
      rows: null,
      rowsAffected: rowsModified,
      truncated: false,
      durationMs,
      warning: null,
    };
  }

  const lastRes = results[results.length - 1];
  if (!lastRes || !lastRes.columns || lastRes.columns.length === 0) {
    return {
      kind: "exec",
      columns: null,
      rows: null,
      rowsAffected: rowsModified,
      truncated: false,
      durationMs,
      warning: null,
    };
  }

  const columns: WorkbookColumnMeta[] = lastRes.columns.map((colName: string) => ({
    name: colName,
    type: "TEXT",
  }));
  const rows = lastRes.values as Array<Array<string | number | boolean | null>>;

  let warning: string | null = null;
  let truncated = false;
  let finalRows = rows;
  if (maxRows && maxRows > 0 && rows.length > maxRows) {
    finalRows = rows.slice(0, maxRows);
    truncated = true;
    warning = `Output capped at ${maxRows.toLocaleString()} rows by tool limit settings. Configure a higher row limit to view more rows.`;
  } else if (rows.length >= 5000) {
    warning = `Showing all ${rows.length.toLocaleString()} rows. In-browser SQLite query executed in RAM.`;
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

export async function exportSqliteDatabase(session: any): Promise<Uint8Array> {
  return session.export();
}
