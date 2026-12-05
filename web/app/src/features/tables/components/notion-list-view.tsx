import { Plus } from "lucide-react";
import type { SequenceSpec } from "../sequences-api";
import type { TableCellData, TableColumn, TableRow } from "../types";
import { NotionCellRenderer } from "./notion-cell-renderer";

export interface NotionListViewProps {
  columns: TableColumn[];
  rows: TableRow[];
  hiddenColumnIds: string[];
  readOnly?: boolean;
  isDark?: boolean;
  sequences?: SequenceSpec[];
  onOpenRow: (row: TableRow) => void;
  onAddRow: () => void;
  onUpdateCell: (rowId: string, columnId: string, value: TableCellData) => void;
  onUpdateColumn?: (col: TableColumn) => void;
}

export function NotionListView({
  columns,
  rows,
  hiddenColumnIds,
  readOnly = false,
  isDark = false,
  sequences = [],
  onOpenRow,
  onAddRow,
  onUpdateCell,
  onUpdateColumn,
}: NotionListViewProps) {
  const titleCol = columns[0];
  const trailingCols = columns.filter(
    (c) => c.id !== titleCol?.id && !hiddenColumnIds.includes(c.id),
  );

  return (
    <div className="flex-1 overflow-y-auto px-16 py-10">
      <div className="flex flex-col divide-y divide-[var(--notion-border,var(--color-line))] rounded-lg border border-[var(--notion-border,var(--color-line))]">
        {rows.map((row) => {
          const title = titleCol ? String(row.cells[titleCol.id] ?? "") : "";
          return (
            <div
              key={row.id}
              onClick={() => onOpenRow(row)}
              className="group flex flex-wrap items-center justify-between gap-12 px-12 py-8 hover:bg-[var(--notion-hover)] transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-8 min-w-[200px] flex-1">
                <span className="text-[15px] shrink-0 select-none">{row.icon || "📄"}</span>
                <span className="truncate text-[13px] font-medium text-primary">
                  {title || <span className="text-secondary/50 italic">Untitled</span>}
                </span>
                <span className="opacity-0 group-hover:opacity-100 rounded border border-[var(--notion-border-strong)] bg-canvas px-6 py-1 text-[10px] font-semibold text-secondary transition-opacity">
                  OPEN ROW
                </span>
              </div>

              <div
                className="flex flex-wrap items-center gap-10"
                onClick={(e) => e.stopPropagation()}
              >
                {trailingCols.slice(0, 5).map((col) => (
                  <div key={col.id} className="max-w-[180px] text-[12px]">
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
                ))}
              </div>
            </div>
          );
        })}

        {rows.length === 0 && (
          <div className="py-32 text-center text-[13px] text-secondary">
            No rows in this view.
          </div>
        )}

        {!readOnly && (
          <button
            type="button"
            onClick={onAddRow}
            className="flex items-center gap-6 px-12 py-8 text-[13px] text-secondary hover:bg-[var(--notion-hover)] hover:text-primary transition-colors cursor-pointer"
          >
            <Plus className="size-14" />
            <span>New row</span>
          </button>
        )}
      </div>
    </div>
  );
}

export default NotionListView;
