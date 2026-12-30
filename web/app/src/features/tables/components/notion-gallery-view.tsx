import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import type { SequenceSpec } from "../sequences-api";
import type { TableCellData, TableColumn, TableRow } from "../types";
import { getColorDef, NOTION_COVER_PRESETS, resolveCoverBackground } from "./color-utils";
import { NotionCellRenderer } from "./notion-cell-renderer";
import { type ControlledPagination, TablePaginationBar, usePagination } from "./table-pagination";

export interface NotionGalleryViewProps {
  columns: TableColumn[];
  rows: TableRow[];
  hiddenColumnIds: string[];
  cardSize?: "small" | "medium" | "large";
  readOnly?: boolean;
  isDark?: boolean;
  sequences?: SequenceSpec[];
  pagination?: ControlledPagination;
  onOpenRow: (row: TableRow) => void;
  onAddRow: () => void;
  onUpdateCell: (rowId: string, columnId: string, value: TableCellData) => void;
  onUpdateColumn?: (col: TableColumn) => void;
}

export function NotionGalleryView({
  columns,
  rows,
  hiddenColumnIds,
  cardSize = "medium",
  readOnly = false,
  isDark = false,
  sequences = [],
  pagination,
  onOpenRow,
  onAddRow,
  onUpdateCell,
  onUpdateColumn,
}: NotionGalleryViewProps) {
  const titleCol = columns[0];
  const visibleProps = columns.filter(
    (c) => c.id !== titleCol?.id && !hiddenColumnIds.includes(c.id),
  );
  const localPagination = usePagination(rows);
  const page = pagination ? pagination.page : localPagination.page;
  const pageSize = pagination ? pagination.pageSize : localPagination.pageSize;
  const totalItems = pagination ? pagination.totalItems : localPagination.totalItems;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const startIdx = pagination ? (page - 1) * pageSize : localPagination.startIdx;
  const endIdx = pagination ? Math.min(startIdx + rows.length, totalItems) : localPagination.endIdx;
  const paginatedRows = pagination ? rows : localPagination.pageItems;
  const onPageChange = pagination ? pagination.onPageChange : localPagination.setPage;
  const onPageSizeChange = pagination ? pagination.onPageSizeChange : localPagination.setPageSize;

  const gridClass =
    cardSize === "small"
      ? "grid-cols-1 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5"
      : cardSize === "large"
        ? "grid-cols-1 md:grid-cols-2 xl:grid-cols-3"
        : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4";

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <div className="flex-1 overflow-y-auto p-16">
        <div className={cn("grid gap-14", gridClass)}>
          {paginatedRows.map((row, idx) => {
          const title = titleCol ? String(row.cells[titleCol.id] ?? "") : "";
          const fallbackPreset = NOTION_COVER_PRESETS[idx % NOTION_COVER_PRESETS.length];
          const coverBg = resolveCoverBackground(row.cover) ?? fallbackPreset?.css;
          const accentCol = columns.find((c) => c.type === "status" || c.type === "select");
          const accentVal = accentCol ? String(row.cells[accentCol.id] ?? "") : "";
          const accentColor = accentVal ? getColorDef(undefined, accentVal).solidBg : undefined;

          return (
            <div
              key={row.id}
              onClick={() => onOpenRow(row)}
              className="group flex flex-col overflow-hidden rounded-xl border border-[var(--notion-border,var(--color-line))] bg-[var(--notion-surface,var(--color-field))] hover:shadow-md hover:border-[var(--notion-border-strong)] transition-[color,background-color,border-color,opacity,transform] cursor-pointer"
            >
              {/* Notion Gallery Card Cover / Notes Preview */}
              <div
                className="relative h-[112px] w-full overflow-hidden p-12 flex flex-col justify-between"
                style={{
                  background: row.notes
                    ? isDark
                      ? "linear-gradient(135deg, rgba(255,255,255,0.04), rgba(255,255,255,0.01))"
                      : "linear-gradient(135deg, rgba(55,53,47,0.03), rgba(55,53,47,0.01))"
                    : coverBg,
                }}
              >
                {row.notes ? (
                  <p className="text-[11px] leading-relaxed text-secondary line-clamp-4 font-normal">
                    {row.notes.replace(/[#*`>-]/g, "").trim()}
                  </p>
                ) : (
                  <div className="mt-auto flex items-center justify-between">
                    <span className="text-[24px] drop-shadow-xs select-none">{row.icon || "📄"}</span>
                    {accentColor && (
                      <span
                        className="size-8 rounded-full ring-2 ring-white/70"
                        style={{ backgroundColor: accentColor }}
                      />
                    )}
                  </div>
                )}
              </div>

              {/* Card Body */}
              <div className="flex flex-1 flex-col gap-10 p-12 border-t border-[var(--notion-border,var(--color-line))]">
                <div className="flex items-center gap-6">
                  <span className="text-[15px] shrink-0 select-none">{row.icon || "📄"}</span>
                  <h3 className="truncate text-[13px] font-semibold text-primary">
                    {title || <span className="text-secondary/50 italic">Untitled</span>}
                  </h3>
                </div>

                <div
                  className="flex flex-col gap-6"
                  onClick={(e) => e.stopPropagation()}
                >
                  {visibleProps.slice(0, 4).map((col) => (
                    <div key={col.id} className="flex items-center justify-between gap-8 text-[11px]">
                      <span className="text-secondary truncate max-w-[90px]">{col.name}</span>
                      <div className="min-w-0 flex-1 flex justify-end">
                        <NotionCellRenderer
                          column={col}
                          rowId={row.id}
                          value={row.cells[col.id]}
                          readOnly={readOnly}
                          isDark={isDark}
                          sequences={sequences}
                          onChange={(val) => onUpdateCell(row.id, col.id, val)}
                          onUpdateColumn={onUpdateColumn}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          );
        })}

        {!readOnly && (
          <button
            type="button"
            onClick={onAddRow}
            className="flex min-h-[190px] flex-col items-center justify-center gap-6 rounded-xl border border-dashed border-[var(--notion-border-strong,var(--color-line))] text-[13px] font-medium text-secondary hover:bg-[var(--notion-hover)] hover:text-primary transition-colors cursor-pointer"
          >
            <Plus className="size-18" />
            <span>New row</span>
          </button>
        )}
        </div>
      </div>
      <TablePaginationBar
        page={page}
        pageSize={pageSize}
        totalPages={totalPages}
        totalItems={totalItems}
        startIdx={startIdx}
        endIdx={endIdx}
        loading={Boolean(pagination?.loading)}
        onPageChange={onPageChange}
        onPageSizeChange={onPageSizeChange}
      />
    </div>
  );
}

export default NotionGalleryView;
