import {
  AlertTriangle,
  CheckCircle2,
  FileCode2,
  FileSpreadsheet,
  HardDrive,
  Info,
  Loader2,
  Lock,
  UploadCloud,
  X,
  Zap,
} from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { Button, Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { initDuckDbSession, introspectDuckDbSchema, shouldStreamFile } from "./engine-duckdb";
import { checkSqliteWalHeader, initSqliteDatabase, introspectSqliteSchema } from "./engine-sqlite";
import { ephemeralStore } from "./ephemeral-store";
import type {
  EphemeralDatabase,
  EphemeralEngineType,
  EphemeralFileType,
  EphemeralLoadMode,
} from "./types";

const MAX_RECOMMENDED_SIZE_BYTES = 250 * 1024 * 1024; // 250 MB

export interface DropzoneDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onDatabaseOpened: (databaseId: string) => void;
}

export function DropzoneDialog({ isOpen, onOpenChange, onDatabaseOpened }: DropzoneDialogProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [walWarning, setWalWarning] = useState<string | null>(null);
  const [sizeWarning, setSizeWarning] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const resetState = useCallback(() => {
    setLoading(false);
    setStatusMessage(null);
    setError(null);
    setWalWarning(null);
    setSizeWarning(null);
    setIsDragging(false);
  }, []);

  const handleOpenChange = (open: boolean) => {
    if (!open) {
      resetState();
    }
    onOpenChange(open);
  };

  const processFiles = async (files: FileList | File[]) => {
    if (!files || files.length === 0) return;
    setError(null);
    setWalWarning(null);
    setSizeWarning(null);
    setLoading(true);

    try {
      const fileArray = Array.from(files);
      // Look for main database file and potential WAL file
      const walFile = fileArray.find((f) => f.name.endsWith("-wal") || f.name.endsWith(".wal"));
      const mainFile =
        fileArray.find(
          (f) =>
            !f.name.endsWith("-wal") &&
            !f.name.endsWith(".wal") &&
            !f.name.endsWith("-shm") &&
            !f.name.endsWith(".shm"),
        ) ?? fileArray[0];

      if (!mainFile) {
        throw new Error("No database file found in selection.");
      }

      const fileName = mainFile.name;
      const lowerName = fileName.toLowerCase();
      const fileSize = mainFile.size;

      if (fileSize > MAX_RECOMMENDED_SIZE_BYTES) {
        const sizeMb = Math.round(fileSize / (1024 * 1024));
        setSizeWarning(
          `Large file warning: ${sizeMb} MB. Browsers have memory limits per tab (~2-4 GB). Large queries may be slow or cause high memory pressure.`,
        );
      }

      // ── Determine engine & file type ──
      let engine: EphemeralEngineType = "duckdb";
      let fileType: EphemeralFileType = "csv";

      if (lowerName.endsWith(".parquet")) {
        engine = "duckdb";
        fileType = "parquet";
      } else if (lowerName.endsWith(".csv") || lowerName.endsWith(".csv.gz")) {
        engine = "duckdb";
        fileType = "csv";
      } else if (
        lowerName.endsWith(".tsv") ||
        lowerName.endsWith(".tab") ||
        lowerName.endsWith(".tsv.gz")
      ) {
        engine = "duckdb";
        fileType = "tsv";
      } else if (lowerName.endsWith(".jsonl") || lowerName.endsWith(".jsonl.gz")) {
        engine = "duckdb";
        fileType = "jsonl";
      } else if (lowerName.endsWith(".ndjson") || lowerName.endsWith(".ndjson.gz")) {
        engine = "duckdb";
        fileType = "ndjson";
      } else if (lowerName.endsWith(".json") || lowerName.endsWith(".json.gz")) {
        engine = "duckdb";
        fileType = "json";
      } else if (lowerName.endsWith(".duckdb") || lowerName.endsWith(".ddb")) {
        engine = "duckdb";
        fileType = "duckdb";
      } else {
        // For SQLite detection we need to read the header bytes.
        // We only read a small slice (first 100 bytes) to sniff the format,
        // avoiding reading the entire file for large files.
        const headerSlice = mainFile.slice(0, 100);
        const headerBuffer = await headerSlice.arrayBuffer();
        const headerBytes = new Uint8Array(headerBuffer);

        const { isSqlite } = checkSqliteWalHeader(headerBytes);
        if (isSqlite || lowerName.endsWith(".sqlite") || lowerName.endsWith(".sqlite3")) {
          engine = "sqlite";
          fileType = "sqlite";
        } else {
          // Sniff text content for JSON vs CSV
          const sample = new TextDecoder().decode(headerBytes).trim();
          if (sample.startsWith("{") || sample.startsWith("[")) {
            engine = "duckdb";
            fileType = "json";
          } else {
            engine = "duckdb";
            fileType = "csv";
          }
        }
      }

      // ── Adaptive loading decision ──
      // Determines whether to stream directly from File handle or buffer in RAM.
      const useStreaming = engine === "duckdb" && shouldStreamFile(fileSize, fileType);
      const loadMode: EphemeralLoadMode = useStreaming ? "streaming" : "buffered";

      let hasWalWarning = false;
      let databaseInstance: any = null;
      let schema: any = null;

      if (engine === "sqlite") {
        // SQLite always uses buffered mode (sql.js requires the full buffer)
        setStatusMessage("Reading file bytes into browser RAM…");
        const arrayBuffer = await mainFile.arrayBuffer();
        const uint8 = new Uint8Array(arrayBuffer);

        const { hasWal } = checkSqliteWalHeader(uint8);
        if (hasWal || walFile) {
          hasWalWarning = true;
          setWalWarning(
            "Write-Ahead Logging (WAL) detected. If uncheckpointed transactions are missing, run PRAGMA wal_checkpoint(TRUNCATE) on the source database before dropping.",
          );
        }

        setStatusMessage("Initializing SQLite WebAssembly runtime…");
        databaseInstance = await initSqliteDatabase(uint8);

        setStatusMessage("Introspecting tables and columns…");
        schema = await introspectSqliteSchema(databaseInstance, fileName);
      } else {
        // DuckDB: adaptive streaming or buffered
        if (useStreaming) {
          setStatusMessage(
            `Streaming ${fileType.toUpperCase()} file directly from disk (${Math.round(fileSize / (1024 * 1024))} MB)…`,
          );
          // Pass the raw File handle — zero-copy, lazy I/O
          const duckSession = await initDuckDbSession(fileName, mainFile, fileType);
          databaseInstance = duckSession;
        } else {
          setStatusMessage("Reading file bytes into browser RAM…");
          const arrayBuffer = await mainFile.arrayBuffer();
          const uint8 = new Uint8Array(arrayBuffer);

          setStatusMessage(`Initializing DuckDB WebAssembly engine for ${fileType.toUpperCase()}…`);
          const duckSession = await initDuckDbSession(fileName, uint8, fileType);
          databaseInstance = duckSession;
        }

        setStatusMessage("Introspecting tables and views with exact types…");
        schema = await introspectDuckDbSchema((databaseInstance as any).conn, fileName);
      }

      const ephemeralId = `ephemeral-${engine}-${Date.now()}`;
      const newEphemeralDb: EphemeralDatabase = {
        id: ephemeralId,
        name: fileName,
        engine,
        fileType,
        sizeBytes: fileSize,
        createdAt: Date.now(),
        hasWalWarning,
        isLarge: fileSize > MAX_RECOMMENDED_SIZE_BYTES,
        tables: schema.tables,
        schema,
        instance: databaseInstance,
        loadMode,
        sourceFile: useStreaming ? mainFile : undefined,
      };

      ephemeralStore.add(newEphemeralDb);
      setStatusMessage("Ready!");

      // Brief delay so user sees ready status, then open
      setTimeout(() => {
        onDatabaseOpened(ephemeralId);
        handleOpenChange(false);
      }, 350);
    } catch (err: unknown) {
      console.error("Failed to load ephemeral database:", err);
      setError(
        err instanceof Error
          ? err.message
          : "Failed to open database file. Ensure the file is not corrupted.",
      );
      setLoading(false);
      setStatusMessage(null);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void processFiles(e.dataTransfer.files);
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      void processFiles(e.target.files);
    }
  };

  return (
    <ModalOverlay
      isOpen={isOpen}
      onOpenChange={handleOpenChange}
      isDismissable={!loading}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 dark:bg-black/75 p-16 sm:p-24 backdrop-blur-sm"
    >
      <Modal className="w-full max-w-500 mx-auto my-auto outline-none">
        <Dialog className="rounded-control border border-line bg-canvas p-20 shadow-2xl outline-none">
          {({ close }) => (
            <>
              <div className="flex items-start justify-between gap-12">
                <div className="flex min-w-0 items-start gap-12">
                  <span className="inline-flex size-42 shrink-0 items-center justify-center rounded-md border border-line bg-subtle text-primary">
                    <Zap className="size-24" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <Heading slot="title" className="text-label-strong text-primary">
                      Open Local Database (In-Browser)
                    </Heading>
                    <p className="mt-4 text-caption text-secondary">
                      Drop SQLite, DuckDB, Parquet, or CSV files to query them instantly in your
                      browser tab.
                    </p>
                  </div>
                </div>
                <Button
                  onPress={close}
                  isDisabled={loading}
                  className="inline-flex size-28 shrink-0 items-center justify-center rounded-control text-secondary hover:bg-subtle hover:text-primary focus-visible:outline-2 focus-visible:outline-line-focus disabled:opacity-40"
                  aria-label="Close dialog"
                >
                  <X aria-hidden="true" className="size-16" />
                </Button>
              </div>

              {/* Zero-upload privacy guarantee */}
              <div className="mt-14 flex items-center gap-8 rounded-control border border-emerald-500/20 bg-emerald-500/10 px-10 py-7 text-[11px] text-emerald-400">
                <Lock className="size-14 shrink-0" aria-hidden="true" />
                <span>
                  <strong>Zero-Upload Guarantee:</strong> Your data never leaves your computer.
                  Files live only in this browser tab&apos;s memory and are cleared when closed.
                  Large files stream directly from disk — no full RAM copy needed.
                </span>
              </div>

              {/* Drag and Drop Zone */}
              <div
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                onClick={() => !loading && fileInputRef.current?.click()}
                className={`mt-14 flex cursor-pointer flex-col items-center justify-center rounded-control border-2 border-dashed p-24 text-center transition-[color,background-color,border-color,opacity,transform] ${
                  isDragging
                    ? "border-indigo-500 bg-indigo-500/10 text-primary"
                    : "border-line bg-subtle/30 hover:border-line-focus hover:bg-subtle/60"
                } ${loading ? "pointer-events-none opacity-60" : ""}`}
              >
                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handleFileInputChange}
                  multiple
                  accept=".db,.sqlite,.sqlite3,.duckdb,.ddb,.parquet,.csv,.tsv,.tab,.json,.jsonl,.ndjson,.gz,.wal"
                  className="hidden"
                />

                {loading ? (
                  <div className="flex flex-col items-center gap-10 py-12">
                    <Loader2 className="size-32 animate-spin text-indigo-500" />
                    <span className="text-label font-medium text-primary">
                      {statusMessage ?? "Loading database…"}
                    </span>
                    <span className="text-[11px] text-secondary">
                      WASM query engine running in client RAM
                    </span>
                  </div>
                ) : (
                  <>
                    <UploadCloud className="size-38 text-secondary/70 transition-transform group-hover:scale-105" />
                    <p className="mt-10 text-label font-medium text-primary">
                      Click to choose or drag and drop your data file
                    </p>
                    <p className="mt-4 text-[11px] text-secondary">
                      Supports <span className="font-mono text-primary">SQLite</span>,{" "}
                      <span className="font-mono text-primary">DuckDB</span>,{" "}
                      <span className="font-mono text-primary">Parquet</span>,{" "}
                      <span className="font-mono text-primary">CSV / TSV</span>, and{" "}
                      <span className="font-mono text-primary">JSON / JSONL / NDJSON</span>
                    </p>
                  </>
                )}
              </div>

              {/* Supported engines list */}
              <div className="mt-12 grid grid-cols-4 gap-6">
                <div className="flex items-center gap-5 rounded-control border border-line bg-subtle/20 p-7">
                  <HardDrive className="size-15 shrink-0 text-secondary" />
                  <div className="min-w-0">
                    <p className="truncate text-[11px] font-medium text-primary">SQLite</p>
                    <p className="truncate text-[11px] text-secondary">.sqlite, .db</p>
                  </div>
                </div>
                <div className="flex items-center gap-5 rounded-control border border-line bg-subtle/20 p-7">
                  <FileCode2 className="size-15 shrink-0 text-secondary" />
                  <div className="min-w-0">
                    <p className="truncate text-[11px] font-medium text-primary">
                      DuckDB / Parquet
                    </p>
                    <p className="truncate text-[11px] text-secondary">.duckdb, .parquet</p>
                  </div>
                </div>
                <div className="flex items-center gap-5 rounded-control border border-line bg-subtle/20 p-7">
                  <FileSpreadsheet className="size-15 shrink-0 text-secondary" />
                  <div className="min-w-0">
                    <p className="truncate text-[11px] font-medium text-primary">CSV / TSV</p>
                    <p className="truncate text-[11px] text-secondary">Auto-parsed</p>
                  </div>
                </div>
                <div className="flex items-center gap-5 rounded-control border border-line bg-subtle/20 p-7">
                  <Zap className="size-15 shrink-0 text-indigo-400" />
                  <div className="min-w-0">
                    <p className="truncate text-[11px] font-medium text-primary">JSON / NDJSON</p>
                    <p className="truncate text-[11px] text-secondary">.json, .jsonl</p>
                  </div>
                </div>
              </div>

              {/* Warnings and errors */}
              {walWarning && (
                <div className="mt-12 flex items-start gap-8 rounded-control border border-amber-500/25 bg-amber-500/10 p-10 text-[11px] text-amber-300">
                  <AlertTriangle className="size-16 shrink-0 text-amber-400" />
                  <span>{walWarning}</span>
                </div>
              )}

              {sizeWarning && (
                <div className="mt-10 flex items-start gap-8 rounded-control border border-amber-500/25 bg-amber-500/10 p-10 text-[11px] text-amber-300">
                  <Info className="size-16 shrink-0 text-amber-400" />
                  <span>{sizeWarning}</span>
                </div>
              )}

              {error && (
                <div className="mt-12 flex items-start gap-8 rounded-control border border-error/25 bg-error/10 p-10 text-[11px] text-error">
                  <AlertTriangle className="size-16 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {statusMessage === "Ready!" && (
                <div className="mt-12 flex items-center gap-8 rounded-control border border-emerald-500/25 bg-emerald-500/10 p-10 text-[11px] text-emerald-400">
                  <CheckCircle2 className="size-16 shrink-0" />
                  <span>Database ready! Opening session…</span>
                </div>
              )}
            </>
          )}
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
