import { ChevronDown, ChevronRight, Eye, Search, Table2 } from "lucide-react";
import { useMemo, useState } from "react";
import type { WorkbookSchema, WorkbookTable, WorkbookTableColumn } from "./api";
import { OverlayScrollArea } from "./overlay-scroll-area";

function ColumnBadges({ column }: { column: WorkbookTableColumn }) {
  return (
    <span className="flex shrink-0 items-center gap-4">
      {column.pk ? (
        <span className="rounded-[2px] bg-subtle px-4 py-1 text-[10px] font-medium uppercase tracking-wide text-primary">
          PK
        </span>
      ) : null}
      {column.notNull && !column.pk ? (
        <span className="rounded-[2px] border border-line px-4 py-1 text-[10px] font-medium uppercase tracking-wide text-secondary">
          NN
        </span>
      ) : null}
    </span>
  );
}

function TableTreeItem({
  table,
  expanded,
  onToggle,
  onPreviewTable,
  onPickColumn,
}: {
  table: WorkbookTable;
  expanded: boolean;
  onToggle: () => void;
  onPreviewTable: () => void;
  onPickColumn: (columnName: string) => void;
}) {
  const isView = table.kind === "view";
  const hasColumns = table.kind === "table" || table.kind === "view" || table.columns.length > 0;

  return (
    <li className="border-b border-line/70 last:border-b-0">
      <div className="flex min-w-0 items-center gap-2 py-4 pr-6">
        {hasColumns ? (
          <button
            type="button"
            onClick={onToggle}
            className="inline-flex size-24 shrink-0 items-center justify-center rounded-control text-secondary hover:bg-subtle hover:text-primary"
            aria-expanded={expanded}
            aria-label={expanded ? `Collapse ${table.name}` : `Expand ${table.name}`}
          >
            {expanded ? (
              <ChevronDown aria-hidden className="size-14" />
            ) : (
              <ChevronRight aria-hidden className="size-14" />
            )}
          </button>
        ) : (
          <span aria-hidden className="size-24 shrink-0" />
        )}
        <Table2
          aria-hidden
          className={`size-14 shrink-0 ${isView ? "text-secondary" : "text-primary/80"}`}
        />
        <button
          type="button"
          onClick={onPreviewTable}
          className="min-w-0 flex-1 truncate text-left text-label-small text-primary hover:underline"
          title={`Preview ${table.name}`}
        >
          {table.name}
        </button>
        <span className="shrink-0 text-[10px] uppercase tracking-wide text-secondary">
          {table.kind}
        </span>
        {hasColumns ? (
          <span className="shrink-0 tabular-nums text-caption text-secondary">
            {table.columns.length}
          </span>
        ) : null}
        <button
          type="button"
          onClick={onPreviewTable}
          className="inline-flex size-24 shrink-0 items-center justify-center rounded-control text-secondary hover:bg-subtle hover:text-primary"
          aria-label={`Preview rows from ${table.name}`}
          title="Preview rows"
        >
          <Eye aria-hidden className="size-14" />
        </button>
      </div>
      {expanded && hasColumns ? (
        <ul className="pb-6 pl-28 pr-6" role="group" aria-label={`Columns in ${table.name}`}>
          <li className="grid grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)_auto] gap-6 border-b border-line/50 px-4 pb-4 pt-1 text-[10px] font-medium uppercase tracking-wide text-secondary">
            <span>Column</span>
            <span>Type</span>
            <span className="text-right">Keys</span>
          </li>
          {table.columns.map((column) => (
            <li key={column.name}>
              <button
                type="button"
                onClick={() => onPickColumn(column.name)}
                className="grid w-full grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)_auto] gap-6 rounded-control px-4 py-5 text-left hover:bg-subtle"
                title={`Insert ${column.name} into editor`}
              >
                <span className="truncate font-mono text-[12px] text-primary">{column.name}</span>
                <span className="truncate font-mono text-[11px] text-secondary">
                  {column.type || "ANY"}
                </span>
                <span className="flex justify-end">
                  <ColumnBadges column={column} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export function SchemaPanel({
  schema,
  loading,
  databaseName,
  emptyMessage = "No tables yet. Run DDL in the editor or load the example database.",
  error,
  onPreviewTable,
  onPickColumn,
}: {
  schema: WorkbookSchema | null;
  loading: boolean;
  databaseName?: string;
  emptyMessage?: string;
  error?: string | null;
  onPreviewTable: (table: WorkbookTable) => void;
  onPickColumn: (table: WorkbookTable, columnName: string) => void;
}) {
  const [filter, setFilter] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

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

  const toggleTable = (name: string) => {
    setExpanded((prev) => ({ ...prev, [name]: !prev[name] }));
  };

  const tableCount = tables.length;
  const columnCount = tables.reduce((sum, t) => sum + t.columns.length, 0);

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      <div className="shrink-0 border-b border-line px-10 py-8">
        <div className="flex items-baseline justify-between gap-8">
          <p className="text-label-small text-primary">Schema</p>
          <p className="truncate text-caption text-secondary">
            {tableCount} {tableCount === 1 ? "object" : "objects"}
            {columnCount > 0 ? ` · ${columnCount} cols` : ""}
          </p>
        </div>
        {databaseName ? (
          <p className="mt-4 truncate font-mono text-[11px] text-secondary" title={databaseName}>
            {databaseName}
          </p>
        ) : null}
        {tableCount > 2 ? (
          <label className="relative mt-8 block">
            <span className="sr-only">Filter tables and columns</span>
            <Search
              aria-hidden
              className="pointer-events-none absolute left-8 top-1/2 size-12 -translate-y-1/2 text-secondary"
            />
            <input
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter…"
              className="h-28 w-full rounded-control border border-line bg-field pl-28 pr-8 text-label-small text-primary outline-none placeholder:text-placeholder focus:border-line-focus focus:ring-1 focus:ring-line-focus"
            />
          </label>
        ) : null}
      </div>

      <OverlayScrollArea className="flex-1">
        {loading ? (
          <p className="px-10 py-12 text-caption text-secondary">Loading schema…</p>
        ) : null}
        {!loading && error ? (
          <p role="alert" className="px-10 py-12 text-caption text-error">
            {error}
          </p>
        ) : null}
        {!loading && !error && tableCount === 0 ? (
          <p className="px-10 py-12 text-caption text-secondary">{emptyMessage}</p>
        ) : null}
        {!loading && tableCount > 0 && filteredTables.length === 0 ? (
          <p className="px-10 py-12 text-caption text-secondary">No matches for this filter.</p>
        ) : null}
        {!loading && filteredTables.length > 0 ? (
          <ul className="px-4 pt-2">
            {filteredTables.map((table) => {
              const isExpanded = expanded[table.name] ?? false;
              return (
                <TableTreeItem
                  key={table.name}
                  table={table}
                  expanded={isExpanded}
                  onToggle={() => toggleTable(table.name)}
                  onPreviewTable={() => onPreviewTable(table)}
                  onPickColumn={(columnName) => onPickColumn(table, columnName)}
                />
              );
            })}
          </ul>
        ) : null}
      </OverlayScrollArea>
    </div>
  );
}
