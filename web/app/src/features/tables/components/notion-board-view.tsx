import {
  DndContext,
  type DragEndEvent,
  DragOverlay,
  type DragStartEvent,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { groupRowsByColumn } from "../lib/query-rows";
import type { SequenceSpec } from "../sequences-api";
import type { TableCellData, TableColumn, TableRow } from "../types";
import { getColorDef, getNotionPillStyles, resolveCoverBackground } from "./color-utils";
import { NotionCellRenderer } from "./notion-cell-renderer";

export interface NotionBoardViewProps {
  columns: TableColumn[];
  rows: TableRow[];
  hiddenColumnIds: string[];
  groupByColumnId?: string;
  readOnly?: boolean;
  isDark?: boolean;
  sequences?: SequenceSpec[];
  onOpenRow: (row: TableRow) => void;
  onAddRowWithCells: (initialCells: Record<string, TableCellData>) => void;
  onUpdateCell: (rowId: string, columnId: string, value: TableCellData) => void;
  onUpdateColumn?: (col: TableColumn) => void;
}

function BoardCard({
  row,
  titleCol,
  displayCols,
  readOnly,
  isDark,
  sequences,
  onOpenRow,
  onUpdateCell,
  onUpdateColumn,
}: {
  row: TableRow;
  titleCol?: TableColumn;
  displayCols: TableColumn[];
  readOnly?: boolean;
  isDark?: boolean;
  sequences: SequenceSpec[];
  onOpenRow: (row: TableRow) => void;
  onUpdateCell: (rowId: string, columnId: string, value: TableCellData) => void;
  onUpdateColumn?: (col: TableColumn) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: row.id,
    disabled: readOnly,
  });

  const style: React.CSSProperties = transform
    ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` }
    : {};

  const title = titleCol ? String(row.cells[titleCol.id] ?? "") : "";
  const coverBg = resolveCoverBackground(row.cover);

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      onClick={() => onOpenRow(row)}
      className={cn(
        "group rounded-lg border border-[var(--notion-border,var(--color-line))] bg-[var(--notion-surface,var(--color-field))] hover:shadow-sm hover:border-[var(--notion-border-strong)] transition-[color,background-color,border-color,opacity,transform] cursor-pointer overflow-hidden",
        isDragging && "opacity-40 shadow-lg",
      )}
    >
      {coverBg && <div className="h-[52px] w-full" style={{ background: coverBg }} />}
      <div className="p-10 flex flex-col gap-8">
        <div className="flex items-start gap-6">
          <span className="text-[15px] leading-snug shrink-0 select-none">{row.icon || "📄"}</span>
          <span className="text-[13px] font-medium text-primary leading-snug break-words">
            {title || <span className="text-secondary/50 italic">Untitled</span>}
          </span>
        </div>

        {displayCols.length > 0 && (
          <div
            className="flex flex-col gap-5"
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
          >
            {displayCols.map((col) => {
              const val = row.cells[col.id];
              const isEmpty =
                val === null ||
                val === undefined ||
                val === "" ||
                (Array.isArray(val) && val.length === 0);
              if (isEmpty && col.type !== "checkbox" && col.type !== "sequence") return null;
              return (
                <div key={col.id} className="flex items-center gap-6 text-[11px] min-w-0">
                  <NotionCellRenderer
                    column={col}
                    rowId={row.id}
                    value={val}
                    readOnly={readOnly}
                    isDark={isDark}
                    sequences={sequences}
                    onChange={(next) => onUpdateCell(row.id, col.id, next)}
                    onUpdateColumn={onUpdateColumn}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function BoardColumnLane({
  groupKey,
  label,
  color,
  count,
  isDark,
  children,
  onAddCard,
  readOnly,
}: {
  groupKey: string;
  label: string;
  color?: string;
  count: number;
  isDark?: boolean;
  children: React.ReactNode;
  onAddCard: () => void;
  readOnly?: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: groupKey });
  const pillStyle = getNotionPillStyles(color, isDark);
  const colorDef = getColorDef(color, label);

  return (
    <div
      ref={setNodeRef}
      className={cn(
        "flex w-[272px] shrink-0 flex-col rounded-xl p-8 transition-colors",
        isOver
          ? "bg-[var(--notion-accent-soft,rgba(35,131,226,0.1))] ring-1 ring-[#2383e2]/40"
          : "bg-[var(--notion-sidebar-bg,var(--color-subtle))]/60",
      )}
    >
      <div className="mb-8 flex items-center justify-between px-4">
        <div className="flex items-center gap-6 min-w-0">
          <span
            style={pillStyle}
            className={`inline-flex items-center gap-5 rounded-md px-8 py-2 text-[12px] font-semibold truncate ${
              pillStyle ? "" : colorDef.pillClasses
            }`}
          >
            <span
              className={`size-7 rounded-full shrink-0 ${pillStyle ? "" : colorDef.dotColor}`}
              style={pillStyle ? { backgroundColor: pillStyle.color as string } : undefined}
            />
            <span className="truncate">{label}</span>
          </span>
          <span className="text-[12px] font-mono text-secondary">{count}</span>
        </div>

        {!readOnly && (
          <button
            type="button"
            onClick={onAddCard}
            aria-label={`Add card to ${label}`}
            className="flex size-22 items-center justify-center rounded-md text-secondary hover:bg-subtle hover:text-primary cursor-pointer"
          >
            <Plus className="size-13" />
          </button>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-8 overflow-y-auto min-h-[120px] pr-2">
        {children}
      </div>

      {!readOnly && (
        <button
          type="button"
          onClick={onAddCard}
          className="mt-8 flex items-center gap-6 rounded-lg px-8 py-6 text-[12px] font-medium text-secondary hover:bg-subtle hover:text-primary transition-colors cursor-pointer"
        >
          <Plus className="size-13" />
          <span>New row</span>
        </button>
      )}
    </div>
  );
}

export function NotionBoardView({
  columns,
  rows,
  hiddenColumnIds,
  groupByColumnId,
  readOnly = false,
  isDark = false,
  sequences = [],
  onOpenRow,
  onAddRowWithCells,
  onUpdateCell,
  onUpdateColumn,
}: NotionBoardViewProps) {
  const [draggingRowId, setDraggingRowId] = useState<string | null>(null);

  const groupCol = useMemo(() => {
    if (groupByColumnId) {
      const explicit = columns.find((c) => c.id === groupByColumnId);
      if (explicit) return explicit;
    }
    return (
      columns.find((c) => c.type === "status" || c.type === "select") ??
      columns.find((c) => c.type === "multiSelect" || c.type === "checkbox")
    );
  }, [columns, groupByColumnId]);

  const titleCol = columns[0];
  const displayCols = useMemo(
    () =>
      columns.filter(
        (c) =>
          c.id !== titleCol?.id &&
          c.id !== groupCol?.id &&
          !hiddenColumnIds.includes(c.id),
      ),
    [columns, titleCol?.id, groupCol?.id, hiddenColumnIds],
  );

  const groups = useMemo(() => groupRowsByColumn(rows, groupCol), [rows, groupCol]);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    }),
  );

  const handleDragStart = (e: DragStartEvent) => {
    setDraggingRowId(String(e.active.id));
  };

  const handleDragEnd = (e: DragEndEvent) => {
    setDraggingRowId(null);
    if (!e.over || !groupCol) return;
    const rowId = String(e.active.id);
    const targetGroup = String(e.over.id);

    if (groupCol.type === "checkbox") {
      onUpdateCell(rowId, groupCol.id, targetGroup === "true");
    } else if (groupCol.type === "multiSelect") {
      onUpdateCell(rowId, groupCol.id, targetGroup === "__empty__" ? [] : [targetGroup]);
    } else {
      onUpdateCell(rowId, groupCol.id, targetGroup === "__empty__" ? "" : targetGroup);
    }
  };

  const draggingRow = draggingRowId ? rows.find((r) => r.id === draggingRowId) : null;

  return (
    <div className="flex flex-1 overflow-x-auto overflow-y-hidden p-12 min-h-0">
      <DndContext sensors={sensors} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
        <div className="flex items-stretch gap-12 h-full">
          {groups.map((grp) => (
            <BoardColumnLane
              key={grp.key}
              groupKey={grp.key}
              label={grp.label}
              color={grp.color}
              count={grp.rows.length}
              isDark={isDark}
              readOnly={readOnly}
              onAddCard={() => {
                if (!groupCol || grp.key === "__empty__") {
                  onAddRowWithCells({});
                } else if (groupCol.type === "checkbox") {
                  onAddRowWithCells({ [groupCol.id]: grp.key === "true" });
                } else if (groupCol.type === "multiSelect") {
                  onAddRowWithCells({ [groupCol.id]: [grp.key] });
                } else {
                  onAddRowWithCells({ [groupCol.id]: grp.key });
                }
              }}
            >
              {grp.rows.map((row) => (
                <BoardCard
                  key={row.id}
                  row={row}
                  titleCol={titleCol}
                  displayCols={displayCols}
                  readOnly={readOnly}
                  isDark={isDark}
                  sequences={sequences}
                  onOpenRow={onOpenRow}
                  onUpdateCell={onUpdateCell}
                  onUpdateColumn={onUpdateColumn}
                />
              ))}
            </BoardColumnLane>
          ))}
        </div>

        <DragOverlay>
          {draggingRow && (
            <div className="w-[256px] rounded-lg border border-[#2383e2] bg-[var(--notion-surface,var(--color-field))] p-10 shadow-xl">
              <div className="flex items-center gap-6">
                <span>{draggingRow.icon || "📄"}</span>
                <span className="text-[13px] font-medium text-primary truncate">
                  {titleCol ? String(draggingRow.cells[titleCol.id] || "Untitled") : "Untitled"}
                </span>
              </div>
            </div>
          )}
        </DragOverlay>
      </DndContext>
    </div>
  );
}

export default NotionBoardView;
