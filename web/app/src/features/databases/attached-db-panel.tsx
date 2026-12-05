import { Database, Eye, Plus, Search, Table2 } from "lucide-react";
import { useMemo, useState } from "react";
import type { PrivateWorkbookDatabase, WorkbookSchema, WorkbookTable } from "./api";
import { OverlayScrollArea } from "./overlay-scroll-area";

export function AttachedDbPanel({
  databases,
  selectedDatabaseId,
  onSelectDatabase,
  onOpenAttachDialog,
  schema,
  loading,
  error,
  selectedTable,
  onSelectTable,
  onPreviewTable,
}: {
  databases: PrivateWorkbookDatabase[];
  selectedDatabaseId: string | null;
  onSelectDatabase: (databaseId: string) => void;
  onOpenAttachDialog: () => void;
  schema: WorkbookSchema | null;
  loading: boolean;
  error?: string | null;
  selectedTable: WorkbookTable | null;
  onSelectTable: (table: WorkbookTable) => void;
  onPreviewTable: (table: WorkbookTable) => void;
}) {
  const [filter, setFilter] = useState("");

  const tables = schema?.tables ?? [];

  const filteredTables = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return tables;
    return tables.filter(
      (table) =>
        table.name.toLowerCase().includes(q) ||
        table.columns.some((c) => c.name.toLowerCase().includes(q)),
    );
  }, [filter, tables]);

  const activeDatabase = databases.find((d) => d.id === selectedDatabaseId);

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      {/* Header */}
      <div className="shrink-0 border-b border-line px-10 py-7">
        <div className="flex items-center justify-between gap-6">
          <div className="flex min-w-0 items-center gap-6">
            <Database className="size-13 shrink-0 text-secondary" aria-hidden="true" />
            <span className="truncate text-label-small font-medium text-primary">Attached DB</span>
          </div>
          <button
            type="button"
            onClick={onOpenAttachDialog}
            className="inline-flex size-22 shrink-0 items-center justify-center rounded-control border border-line bg-canvas text-secondary transition-colors hover:bg-subtle hover:text-primary focus-visible:outline-2 focus-visible:outline-line-focus"
            aria-label="Attach or create database"
            title="Attach or create database"
          >
            <Plus className="size-13" aria-hidden="true" />
          </button>
        </div>

        {/* Database selector if databases exist */}
        {databases.length > 0 ? (
          <div className="relative mt-6">
            <label className="block">
              <span className="sr-only">Select database</span>
              <select
                value={selectedDatabaseId ?? ""}
                onChange={(e) => onSelectDatabase(e.target.value)}
                className="h-26 w-full appearance-none rounded-control border border-line bg-field pl-7 pr-20 text-[11px] font-medium text-primary outline-none focus:border-line-focus focus:ring-1 focus:ring-line-focus"
              >
                {databases.map((db) => (
                  <option key={db.id} value={db.id}>
                    {db.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="pointer-events-none absolute right-6 top-1/2 -translate-y-1/2 text-secondary">
              <svg className="size-10" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M19 9l-7 7-7-7"
                />
              </svg>
            </div>
          </div>
        ) : null}

        {/* Filter search */}
        {tables.length > 2 ? (
          <label className="relative mt-6 block">
            <span className="sr-only">Filter tables</span>
            <Search
              aria-hidden
              className="pointer-events-none absolute left-7 top-1/2 size-11 -translate-y-1/2 text-secondary"
            />
            <input
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter tables…"
              className="h-24 w-full rounded-control border border-line bg-field pl-24 pr-6 text-[11px] text-primary outline-none placeholder:text-placeholder focus:border-line-focus focus:ring-1 focus:ring-line-focus"
            />
          </label>
        ) : null}
      </div>

      {/* Tables list */}
      <OverlayScrollArea className="flex-1">
        {loading ? (
          <p className="px-10 py-12 text-caption text-secondary">Loading schema…</p>
        ) : null}
        {!loading && error ? (
          <p role="alert" className="px-10 py-12 text-caption text-error">
            {error}
          </p>
        ) : null}
        {!loading && !error && databases.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-caption text-secondary">No databases attached.</p>
            <button
              type="button"
              onClick={onOpenAttachDialog}
              className="mt-6 inline-flex items-center gap-4 rounded-control border border-line px-8 py-4 text-[11px] text-primary hover:bg-subtle"
            >
              <Plus className="size-12" />
              Attach Database
            </button>
          </div>
        ) : null}
        {!loading && !error && databases.length > 0 && tables.length === 0 ? (
          <div className="p-10 text-caption text-secondary">
            No tables yet. Run SQL in the editor to create tables or load sample data.
          </div>
        ) : null}
        {!loading && tables.length > 0 && filteredTables.length === 0 ? (
          <p className="px-10 py-12 text-caption text-secondary">No matching tables.</p>
        ) : null}
        {!loading && filteredTables.length > 0 ? (
          <ul className="px-4 py-3 space-y-1" role="list">
            {filteredTables.map((table) => {
              const isSelected = selectedTable?.name === table.name;
              const isView = table.kind === "view";

              return (
                <li
                  key={table.name}
                  className={`group flex items-center justify-between gap-4 rounded-control px-6 py-4 transition-colors ${
                    isSelected
                      ? "bg-subtle text-primary font-medium"
                      : "text-secondary hover:bg-subtle/60 hover:text-primary"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectTable(table)}
                    className="flex min-w-0 flex-1 items-center gap-6 text-left outline-none"
                    title={`Select ${table.name}`}
                  >
                    <Table2
                      aria-hidden
                      className={`size-13 shrink-0 ${
                        isSelected
                          ? "text-primary"
                          : isView
                            ? "text-secondary/70"
                            : "text-secondary"
                      }`}
                    />
                    <span className="truncate font-mono text-[11px]">{table.name}</span>
                  </button>

                  <div className="flex shrink-0 items-center gap-4">
                    <span className="text-[10px] uppercase tracking-wide text-secondary/70">
                      {table.kind}
                    </span>
                    <span className="tabular-nums text-[10px] text-secondary">
                      {table.columns.length}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPreviewTable(table);
                      }}
                      className="inline-flex size-20 items-center justify-center rounded-control text-secondary opacity-0 transition-opacity hover:bg-subtle hover:text-primary group-hover:opacity-100"
                      title="Preview rows (LIMIT 100)"
                      aria-label={`Preview rows from ${table.name}`}
                    >
                      <Eye className="size-11" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : null}
      </OverlayScrollArea>
    </div>
  );
}
