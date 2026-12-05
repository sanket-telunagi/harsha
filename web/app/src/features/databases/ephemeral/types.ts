import type { WorkbookSchema, WorkbookTable } from "../api";

export type EphemeralEngineType = "sqlite" | "duckdb";
export type EphemeralFileType =
  | "sqlite"
  | "duckdb"
  | "parquet"
  | "csv"
  | "tsv"
  | "json"
  | "jsonl"
  | "ndjson";

/** How the file was loaded into the WASM engine */
export type EphemeralLoadMode = "buffered" | "streaming";

export interface EphemeralDatabase {
  id: string;
  name: string;
  engine: EphemeralEngineType;
  fileType: EphemeralFileType;
  sizeBytes: number;
  createdAt: number;
  hasWalWarning?: boolean;
  isLarge?: boolean;
  tables: WorkbookTable[];
  schema: WorkbookSchema;
  instance: unknown;
  modified?: boolean;
  /** The original File handle retained for streaming mode */
  sourceFile?: File;
  /** Whether the file was streamed from disk or buffered in RAM */
  loadMode: EphemeralLoadMode;
}

export interface EphemeralLoadProgress {
  step: "reading" | "initializing" | "introspecting" | "ready" | "error";
  message: string;
  percent?: number;
}
