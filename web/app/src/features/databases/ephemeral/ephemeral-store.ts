import { useSyncExternalStore } from "react";
import { registerSessionResetHandler } from "@/features/auth/status";
import type { WorkbookQueryResult, WorkbookSchema } from "../api";
import { registerDatabaseSchema, setExternalSchemaResolver } from "../sql-autocomplete";
import {
  type DuckDbSession,
  executeDuckDbQuery,
  exportDuckDbBuffer,
  introspectDuckDbSchema,
  sanitizeErrorMessage,
} from "./engine-duckdb";
import { executeSqliteQuery, exportSqliteDatabase, introspectSqliteSchema } from "./engine-sqlite";
import type { EphemeralDatabase } from "./types";

class EphemeralStore {
  private databases = new Map<string, EphemeralDatabase>();
  private listeners = new Set<() => void>();
  private snapshot: EphemeralDatabase[] = [];

  public subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private notify() {
    this.snapshot = Array.from(this.databases.values());
    this.listeners.forEach((listener) => listener());
  }

  public getAll(): EphemeralDatabase[] {
    return this.snapshot;
  }

  public get(id: string): EphemeralDatabase | undefined {
    return this.databases.get(id);
  }

  public getSchema(id: string): WorkbookSchema | undefined {
    return this.databases.get(id)?.schema;
  }

  public add(database: EphemeralDatabase) {
    this.databases.set(database.id, database);
    registerDatabaseSchema(database.id, database.schema);
    this.notify();
  }

  public remove(id: string) {
    const db = this.databases.get(id);
    if (!db) return;

    try {
      if (db.engine === "sqlite" && db.instance) {
        if (typeof (db.instance as any).close === "function") {
          (db.instance as any).close();
        }
      } else if (db.engine === "duckdb" && db.instance) {
        const session = db.instance as DuckDbSession;
        if (session.conn && typeof session.conn.close === "function") {
          session.conn.close().catch(() => {});
        }
        // Note: We do NOT terminate the shared db instance since it may be
        // used by other sessions. It will be GC'd when the tab closes.
      }
    } catch (err) {
      console.warn(`Error cleaning up ephemeral database ${id}:`, err);
    }

    this.databases.delete(id);
    this.notify();
  }

  /**
   * Executes a SQL query against an ephemeral database session.
   *
   * Security measures applied:
   * - DuckDB queries have a 30s timeout (configurable) to prevent tab hangs
   * - Error messages are sanitized to prevent data leakage in logs/telemetry
   * - DDL/DML statements trigger schema refresh for autocomplete accuracy
   */
  public async executeQuery(
    id: string,
    sql: string,
    maxRows?: number,
  ): Promise<WorkbookQueryResult> {
    const db = this.databases.get(id);
    if (!db) {
      throw new Error(`Ephemeral database session '${id}' not found or has been closed.`);
    }

    try {
      if (db.engine === "sqlite") {
        const res = await executeSqliteQuery(db.instance, sql, undefined, maxRows);
        if (res.kind === "exec" && (res.rowsAffected ?? 0) > 0) {
          db.modified = true;
          // Refresh schema in case of DDL
          void this.refreshSchema(id);
        }
        return res;
      }

      if (db.engine === "duckdb") {
        const session = db.instance as DuckDbSession;
        const res = await executeDuckDbQuery(session.conn, sql, undefined, maxRows);
        const isDdl = /^\s*(create|drop|alter|insert|update|delete)\b/i.test(sql);
        if (isDdl) {
          db.modified = true;
          void this.refreshSchema(id);
        }
        return res;
      }

      throw new Error(`Unsupported engine: ${db.engine}`);
    } catch (err) {
      // Zero-Knowledge: sanitize errors before they propagate to UI or telemetry.
      // The raw error may contain user data from SQL strings or column values.
      throw new Error(sanitizeErrorMessage(err));
    }
  }

  public async refreshSchema(id: string): Promise<WorkbookSchema | null> {
    const db = this.databases.get(id);
    if (!db) return null;

    let updatedSchema: WorkbookSchema;
    if (db.engine === "sqlite") {
      updatedSchema = await introspectSqliteSchema(db.instance, db.name);
    } else if (db.engine === "duckdb") {
      const session = db.instance as DuckDbSession;
      updatedSchema = await introspectDuckDbSchema(session.conn, db.name);
    } else {
      return null;
    }

    db.schema = updatedSchema;
    db.tables = updatedSchema.tables;
    registerDatabaseSchema(db.id, updatedSchema);
    this.notify();
    return updatedSchema;
  }

  public async exportBuffer(id: string): Promise<{ buffer: Uint8Array; filename: string } | null> {
    const db = this.databases.get(id);
    if (!db) return null;

    if (db.engine === "sqlite") {
      const buffer = await exportSqliteDatabase(db.instance);
      return { buffer, filename: db.name };
    }

    if (db.engine === "duckdb") {
      const session = db.instance as DuckDbSession;
      const buffer = await exportDuckDbBuffer(
        session.db,
        session.fileName,
        session.conn,
        session.tableName,
      );
      if (buffer) {
        return { buffer, filename: db.name };
      }
    }

    return null;
  }

  public clearAll() {
    for (const id of Array.from(this.databases.keys())) {
      this.remove(id);
    }
  }

  public async downloadExport(id: string) {
    const exportData = await this.exportBuffer(id);
    if (!exportData) {
      throw new Error("Unable to export ephemeral database buffer");
    }

    const { buffer, filename } = exportData;
    const blob = new Blob([buffer as any], { type: "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export const ephemeralStore = new EphemeralStore();
setExternalSchemaResolver((id) => ephemeralStore.getSchema(id));
registerSessionResetHandler(() => ephemeralStore.clearAll());

export function useEphemeralDatabases(): EphemeralDatabase[] {
  return useSyncExternalStore(
    ephemeralStore.subscribe,
    () => ephemeralStore.getAll(),
    () => [],
  );
}
