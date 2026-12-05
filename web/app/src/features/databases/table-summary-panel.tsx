import { Eye, Hash, Search, Table2 } from "lucide-react";
import { useMemo, useState } from "react";
import type { WorkbookTable, WorkbookTableColumn } from "./api";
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

export function TableSummaryPanel({
  table,
  loading = false,
  onPreviewTable,
  onCountTable,
  onPickColumn,
}: {
  table: WorkbookTable | null;
  loading?: boolean;
  onPreviewTable?: (table: WorkbookTable) => void;
  onCountTable?: (table: WorkbookTable) => void;
  onPickColumn?: (table: WorkbookTable, columnName: string) => void;
}) {
  const [filter, setFilter] = useState("");

  const filteredColumns = useMemo(() => {
    if (!table) return [];
    const q = filter.trim().toLowerCase();
    if (!q) return table.columns;
    return table.columns.filter(
      (col) =>
        col.name.toLowerCase().includes(q) || (col.type && col.type.toLowerCase().includes(q)),
    );
  }, [filter, table]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas border-t border-line">
      {/* Panel Header */}
      <div className="shrink-0 border-b border-line px-10 py-7">
        <div className="flex items-center justify-between gap-6">
          <div className="flex min-w-0 items-center gap-6">
            <Table2 className="size-13 shrink-0 text-secondary" aria-hidden="true" />
            <span className="truncate text-label-small font-medium text-primary">
              Table Summary
            </span>
          </div>
          {table ? (
            <span className="shrink-0 rounded-[2px] bg-subtle px-4 py-1 text-[10px] font-medium uppercase tracking-wide text-secondary">
              {table.kind}
            </span>
          ) : null}
        </div>

        {table ? (
          <div className="mt-4 flex items-center justify-between gap-4">
            <span
              className="truncate font-mono text-[12px] font-medium text-primary"
              title={table.name}
            >
              {table.name}
            </span>
            <span className="shrink-0 tabular-nums text-caption text-secondary">
              {table.columns.length} {table.columns.length === 1 ? "column" : "columns"}
            </span>
          </div>
        ) : null}

        {/* Quick action buttons */}
        {table ? (
          <div className="mt-6 flex items-center gap-6">
            <button
              type="button"
              onClick={() => onPreviewTable?.(table)}
              className="inline-flex h-24 items-center gap-4 rounded-control border border-line bg-canvas px-6 text-[11px] text-primary transition-colors hover:bg-subtle focus-visible:outline-2 focus-visible:outline-line-focus"
              title="Preview top 100 rows"
            >
              <Eye className="size-12 text-secondary" aria-hidden="true" />
              <span>Preview (100)</span>
            </button>
            <button
              type="button"
              onClick={() => onCountTable?.(table)}
              className="inline-flex h-24 items-center gap-4 rounded-control border border-line bg-canvas px-6 text-[11px] text-primary transition-colors hover:bg-subtle focus-visible:outline-2 focus-visible:outline-line-focus"
              title="Count total rows"
            >
              <Hash className="size-12 text-secondary" aria-hidden="true" />
              <span>COUNT(*)</span>
            </button>
          </div>
        ) : null}

        {/* Search input if columns > 4 */}
        {table && table.columns.length > 4 ? (
          <label className="relative mt-6 block">
            <span className="sr-only">Filter columns</span>
            <Search
              aria-hidden
              className="pointer-events-none absolute left-7 top-1/2 size-11 -translate-y-1/2 text-secondary"
            />
            <input
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter columns…"
              className="h-24 w-full rounded-control border border-line bg-field pl-24 pr-6 text-[11px] text-primary outline-none placeholder:text-placeholder focus:border-line-focus focus:ring-1 focus:ring-line-focus"
            />
          </label>
        ) : null}
      </div>

      {/* Content area */}
      <OverlayScrollArea className="flex-1">
        {loading ? (
          <p className="px-10 py-12 text-caption text-secondary">Loading table details…</p>
        ) : !table ? (
          <div className="flex h-full flex-col items-center justify-center p-12 text-center">
            <Table2 className="size-20 text-secondary/50" aria-hidden="true" />
            <p className="mt-6 text-label-small text-secondary">No table selected</p>
            <p className="mt-2 text-caption text-secondary/80">
              Select a table or view from Attached DB above to view columns and quick actions.
            </p>
          </div>
        ) : filteredColumns.length === 0 ? (
          <p className="px-10 py-12 text-caption text-secondary">No matching columns found.</p>
        ) : (
          <div className="p-6">
            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)_auto] gap-6 border-b border-line/60 px-4 pb-4 pt-1 text-[10px] font-medium uppercase tracking-wide text-secondary">
              <span>Column</span>
              <span>Type</span>
              <span className="text-right">Keys</span>
            </div>
            <ul className="pt-2">
              {filteredColumns.map((col) => (
                <li key={col.name}>
                  <button
                    type="button"
                    onClick={() => onPickColumn?.(table, col.name)}
                    className="grid w-full grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)_auto] items-center gap-6 rounded-control px-4 py-4 text-left transition-colors hover:bg-subtle"
                    title={`Click to insert "${col.name}" into editor`}
                  >
                    <span className="truncate font-mono text-[11px] text-primary">{col.name}</span>
                    <span className="truncate font-mono text-[10px] text-secondary">
                      {col.type || "ANY"}
                    </span>
                    <span className="flex justify-end">
                      <ColumnBadges column={col} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </OverlayScrollArea>
    </div>
  );
}
