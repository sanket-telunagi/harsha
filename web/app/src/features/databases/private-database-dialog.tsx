import { ChevronRight, Database, Sparkles, X, Zap } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { get, post } from "@/api/client";
import type { PrivateWorkbookDatabase } from "./api";
import { CouchbaseIcon } from "./couchbase-icon";
import { exampleDatabaseName } from "./example-seed-sql";
import { SqliteIcon } from "./sqlite-icon";

export type DatabaseCreateKind = "blank" | "example";

export interface PrivateDatabaseDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  databases: PrivateWorkbookDatabase[];
  onDatabaseOpened: (databaseId: string) => void;
  onDatabaseCreated: (
    database: PrivateWorkbookDatabase,
    kind: DatabaseCreateKind,
  ) => void | Promise<void>;
  onNewCouchbase?: () => void;
  onOpenDropzone?: () => void;
}

export function PrivateDatabaseDialog({
  isOpen,
  onOpenChange,
  databases,
  onDatabaseOpened,
  onDatabaseCreated,
  onNewCouchbase,
  onOpenDropzone,
}: PrivateDatabaseDialogProps) {
  const [dialogMode, setDialogMode] = useState<"home" | "create" | "open">("home");
  const [databaseName, setDatabaseName] = useState("");
  const [list, setList] = useState<PrivateWorkbookDatabase[]>(databases);
  const [loadingList, setLoadingList] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setList(databases);
  }, [databases]);

  useEffect(() => {
    if (!isOpen) {
      setDialogMode("home");
      setDatabaseName("");
      setError(null);
      return;
    }
    if (dialogMode !== "open") return;
    setLoadingList(true);
    void get<{ databases: PrivateWorkbookDatabase[] }>("/api/workbook/databases")
      .then((response) => setList(response.databases))
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : "Could not load databases."),
      )
      .finally(() => setLoadingList(false));
  }, [isOpen, dialogMode]);

  const createDatabase = async (name: string, kind: DatabaseCreateKind) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setSaving(true);
    setError(null);
    try {
      const response = await post<{ database: PrivateWorkbookDatabase }>(
        "/api/workbook/databases",
        { name: trimmed },
      );
      onOpenChange(false);
      await onDatabaseCreated(response.database, kind);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not create database.");
    } finally {
      setSaving(false);
    }
  };

  const createExample = () => {
    const name = exampleDatabaseName(list.map((d) => d.name));
    void createDatabase(name, "example");
  };

  return (
    <ModalOverlay
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      isDismissable
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 dark:bg-black/75 p-16 sm:p-24 backdrop-blur-sm"
    >
      <Modal className="w-full max-w-440 mx-auto my-auto outline-none">
        <Dialog className="rounded-control border border-line bg-canvas p-16 shadow-2xl outline-none">
          {({ close }) => (
            <>
              <div className="flex items-start justify-between gap-12">
                <div className="flex min-w-0 items-start gap-12">
                  <SqliteIcon className="size-48 shrink-0" />
                  <div className="min-w-0">
                    <Heading slot="title" className="text-label-strong text-primary">
                      New connection
                    </Heading>
                    <p className="mt-4 text-caption text-secondary">
                      Create a private SQLite database stored with your account, or connect to a
                      Couchbase cluster.
                    </p>
                  </div>
                </div>
                <Button
                  onPress={close}
                  className="inline-flex size-28 shrink-0 items-center justify-center rounded-control text-secondary hover:bg-subtle hover:text-primary focus-visible:outline-2 focus-visible:outline-line-focus"
                  aria-label="Close dialog"
                >
                  <X aria-hidden="true" className="size-16" />
                </Button>
              </div>

              {dialogMode === "home" && (
                <div className="mt-16 flex flex-col gap-10">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void createExample()}
                    className="flex w-full items-start gap-12 rounded-control border border-line bg-subtle/40 p-12 text-left outline-none transition-colors hover:bg-subtle focus-visible:outline-2 focus-visible:outline-line-focus disabled:opacity-60"
                  >
                    <span className="inline-flex size-36 shrink-0 items-center justify-center rounded-control bg-canvas">
                      <Sparkles aria-hidden="true" className="size-18 text-action" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-label-strong text-primary">Example database</span>
                      <span className="mt-2 block text-caption text-secondary">
                        Creates a new SQLite file and loads a seed script in the editor (1,000 rows,
                        20 columns, nested JSON). Run it once to populate{" "}
                        <span className="font-mono">analytics_events</span>.
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDialogMode("create");
                      setError(null);
                    }}
                    className="flex w-full items-center gap-10 rounded-control border border-line px-12 py-10 text-left hover:bg-subtle focus-visible:outline-2 focus-visible:outline-line-focus"
                  >
                    <Database aria-hidden="true" className="size-16 shrink-0 text-secondary" />
                    <span className="text-label text-primary">Create blank database…</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDialogMode("open");
                      setError(null);
                    }}
                    className="flex w-full items-center gap-10 rounded-control border border-line px-12 py-10 text-left hover:bg-subtle focus-visible:outline-2 focus-visible:outline-line-focus"
                  >
                    <Database aria-hidden="true" className="size-16 shrink-0 text-secondary" />
                    <span className="text-label text-primary">Open existing database…</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onOpenChange(false);
                      onOpenDropzone?.();
                    }}
                    className="flex w-full items-start gap-12 rounded-control border border-indigo-500/30 bg-indigo-500/5 p-12 text-left outline-none transition-colors hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-line-focus"
                  >
                    <span className="inline-flex size-36 shrink-0 items-center justify-center rounded-control bg-indigo-500/10 text-indigo-500">
                      <Zap aria-hidden="true" className="size-18" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-6 text-label-strong text-primary">
                        <span>Drop local file (In-Browser)</span>
                        <span className="rounded-control bg-indigo-500/20 px-4 py-1 text-[9px] font-semibold text-indigo-400">
                          RAM ONLY
                        </span>
                      </span>
                      <span className="mt-2 block text-caption text-secondary">
                        Zero-upload local SQLite, DuckDB, Parquet, or CSV file. Runs 100% in browser
                        RAM.
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onOpenChange(false);
                      onNewCouchbase?.();
                    }}
                    className="flex w-full items-start gap-12 rounded-control border border-line p-12 text-left outline-none transition-colors hover:bg-subtle focus-visible:outline-2 focus-visible:outline-line-focus"
                  >
                    <CouchbaseIcon className="size-36 shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-label-strong text-primary">
                        Couchbase cluster…
                      </span>
                      <span className="mt-2 block text-caption text-secondary">
                        Query (N1QL) and Analytics endpoints, routed directly or through a tunnel.
                      </span>
                    </span>
                  </button>
                  {error && (
                    <p role="alert" className="text-caption text-error">
                      {error}
                    </p>
                  )}
                </div>
              )}

              {dialogMode === "create" && (
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    void createDatabase(databaseName, "blank");
                  }}
                  className="mt-16"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setDialogMode("home");
                      setError(null);
                    }}
                    className="mb-10 text-caption text-secondary hover:text-primary"
                  >
                    ← Back
                  </button>
                  <label
                    htmlFor="new-private-database"
                    className="mb-6 block text-label text-primary"
                  >
                    Database name
                  </label>
                  <input
                    id="new-private-database"
                    autoFocus
                    required
                    maxLength={64}
                    value={databaseName}
                    onChange={(event) => setDatabaseName(event.target.value)}
                    placeholder="e.g. Recipe collection"
                    className="h-40 w-full rounded-input border border-line bg-field px-10 text-body text-primary outline-none placeholder:text-placeholder focus:border-line-focus focus:ring-1 focus:ring-line-focus"
                  />
                  {error && (
                    <p role="alert" className="mt-8 text-caption text-error">
                      {error}
                    </p>
                  )}
                  <div className="mt-16 flex justify-end gap-8">
                    <Button
                      onPress={() => setDialogMode("home")}
                      className="h-36 rounded-control px-10 text-label text-secondary hover:bg-subtle hover:text-primary focus-visible:outline-2 focus-visible:outline-line-focus"
                    >
                      Cancel
                    </Button>
                    <button
                      type="submit"
                      disabled={saving || !databaseName.trim()}
                      className="inline-flex h-36 items-center gap-6 rounded-control bg-action px-12 text-label text-on-action hover:bg-action-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus disabled:cursor-not-allowed disabled:bg-action-disabled disabled:text-on-action-disabled"
                    >
                      <Database aria-hidden="true" className="size-14" />
                      {saving ? "Creating…" : "Create database"}
                    </button>
                  </div>
                </form>
              )}

              {dialogMode === "open" && (
                <div className="mt-16">
                  <button
                    type="button"
                    onClick={() => {
                      setDialogMode("home");
                      setError(null);
                    }}
                    className="mb-10 text-caption text-secondary hover:text-primary"
                  >
                    ← Back
                  </button>
                  {error && (
                    <p role="alert" className="mb-8 text-caption text-error">
                      {error}
                    </p>
                  )}
                  {loadingList ? (
                    <p className="px-8 py-16 text-caption text-secondary">Loading databases…</p>
                  ) : list.length === 0 ? (
                    <p className="px-8 py-16 text-caption text-secondary">
                      No private databases yet.
                    </p>
                  ) : (
                    <ul className="max-h-240 overflow-y-auto">
                      {list.map((database) => (
                        <li key={database.id}>
                          <button
                            type="button"
                            onClick={() => {
                              onOpenChange(false);
                              onDatabaseOpened(database.id);
                            }}
                            className="flex w-full items-center gap-10 rounded-control px-8 py-9 text-left hover:bg-subtle focus-visible:outline-2 focus-visible:outline-line-focus"
                          >
                            <Database
                              aria-hidden="true"
                              className="size-16 shrink-0 text-secondary"
                            />
                            <span className="min-w-0 flex-1 truncate text-label text-primary">
                              {database.name}
                            </span>
                            <ChevronRight aria-hidden="true" className="size-14 text-secondary" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </>
          )}
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
