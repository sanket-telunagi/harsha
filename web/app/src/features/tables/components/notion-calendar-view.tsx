import { Calendar as CalendarIcon, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { TableCellData, TableColumn, TableRow } from "../types";
import { getNotionPillStyles, getTagBadgeVariant } from "./color-utils";

export interface NotionCalendarViewProps {
  columns: TableColumn[];
  rows: TableRow[];
  dateColumnId?: string;
  readOnly?: boolean;
  isDark?: boolean;
  onOpenRow: (row: TableRow) => void;
  onAddRowWithCells: (initialCells: Record<string, TableCellData>) => void;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function toIsoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function NotionCalendarView({
  columns,
  rows,
  dateColumnId,
  readOnly = false,
  isDark = false,
  onOpenRow,
  onAddRowWithCells,
}: NotionCalendarViewProps) {
  const [cursor, setCursor] = useState(() => new Date());
  const dateCol = useMemo(
    () =>
      (dateColumnId ? columns.find((c) => c.id === dateColumnId) : undefined) ??
      columns.find((c) => c.type === "date"),
    [columns, dateColumnId],
  );
  const titleCol = columns[0];
  const colorCol = columns.find((c) => c.type === "status" || c.type === "select");

  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const todayIso = toIsoDate(new Date());

  const cells = useMemo(() => {
    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const prevMonthDays = new Date(year, month, 0).getDate();

    const list: { day: number; iso: string; inMonth: boolean }[] = [];
    for (let i = firstDay - 1; i >= 0; i--) {
      const d = new Date(year, month - 1, prevMonthDays - i);
      list.push({ day: d.getDate(), iso: toIsoDate(d), inMonth: false });
    }
    for (let i = 1; i <= daysInMonth; i++) {
      const d = new Date(year, month, i);
      list.push({ day: i, iso: toIsoDate(d), inMonth: true });
    }
    const total = list.length <= 35 ? 35 : 42;
    for (let i = 1; list.length < total; i++) {
      const d = new Date(year, month + 1, i);
      list.push({ day: d.getDate(), iso: toIsoDate(d), inMonth: false });
    }
    return list;
  }, [year, month]);

  const eventsByDate = useMemo(() => {
    const map = new Map<string, TableRow[]>();
    if (!dateCol) return map;
    for (const row of rows) {
      const raw = row.cells[dateCol.id];
      if (!raw) continue;
      const iso = String(raw).slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) continue;
      const existing = map.get(iso) ?? [];
      existing.push(row);
      map.set(iso, existing);
    }
    return map;
  }, [rows, dateCol]);

  if (!dateCol) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-8 p-24 text-secondary">
        <CalendarIcon className="size-24 opacity-50" />
        <p className="text-[13px]">Add a Date property to display records on the Calendar view.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden p-14 min-h-0">
      {/* Calendar Month Header */}
      <div className="mb-10 flex items-center justify-between">
        <div className="flex items-center gap-10">
          <h3 className="text-[16px] font-semibold text-primary">
            {MONTHS[month]} {year}
          </h3>
          <span className="rounded-md bg-subtle px-6 py-2 text-[11px] text-secondary">
            By {dateCol.name}
          </span>
        </div>

        <div className="flex items-center gap-4">
          <Button
            variant="outline"
            size="xs"
            onClick={() => setCursor(new Date(year, month - 1, 1))}
            aria-label="Previous month"
          >
            <ChevronLeft className="size-13" />
          </Button>
          <Button variant="outline" size="xs" onClick={() => setCursor(new Date())}>
            Today
          </Button>
          <Button
            variant="outline"
            size="xs"
            onClick={() => setCursor(new Date(year, month + 1, 1))}
            aria-label="Next month"
          >
            <ChevronRight className="size-13" />
          </Button>
        </div>
      </div>

      {/* Calendar Grid */}
      <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-[var(--notion-border,var(--color-line))] bg-[var(--notion-bg)] min-h-0">
        <div className="grid grid-cols-7 border-b border-[var(--notion-border,var(--color-line))] bg-[var(--notion-sidebar-bg)]/50">
          {WEEKDAYS.map((day) => (
            <div
              key={day}
              className="px-8 py-6 text-center text-caption font-medium text-secondary"
            >
              {day}
            </div>
          ))}
        </div>

        <div className="grid flex-1 grid-cols-7 auto-rows-fr overflow-y-auto">
          {cells.map((cell) => {
            const items = eventsByDate.get(cell.iso) ?? [];
            const isToday = cell.iso === todayIso;
            return (
              <div
                key={cell.iso}
                className={cn(
                  "group/day flex flex-col gap-4 border-r border-b border-[var(--notion-border,var(--color-line))] p-6 min-h-[96px] transition-colors",
                  !cell.inMonth && "bg-subtle/25 text-secondary/50",
                  "hover:bg-[var(--notion-hover)]",
                )}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={cn(
                      "inline-flex size-20 items-center justify-center rounded-full text-[11px] font-medium",
                      isToday ? "bg-[#eb5757] text-white font-bold" : "text-secondary",
                    )}
                  >
                    {cell.day}
                  </span>
                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() => onAddRowWithCells({ [dateCol.id]: cell.iso })}
                      aria-label={`Add row on ${cell.iso}`}
                      className="opacity-0 group-hover/day:opacity-100 flex size-18 items-center justify-center rounded hover:bg-subtle text-secondary hover:text-primary cursor-pointer"
                    >
                      <Plus className="size-11" />
                    </button>
                  )}
                </div>

                <div className="flex flex-col gap-3 overflow-y-auto">
                  {items.map((row) => {
                    const title = titleCol ? String(row.cells[titleCol.id] || "Untitled") : "Untitled";
                    const tagVal = colorCol ? String(row.cells[colorCol.id] || "") : "";
                    const opt = colorCol?.options?.find((o) => o.label === tagVal);
                    const variant = getTagBadgeVariant(opt?.color || (tagVal ? undefined : "blue"), tagVal || title);
                    const pillStyle = getNotionPillStyles(opt?.color || (tagVal ? undefined : "blue"), isDark);
                    return (
                      <button
                        key={row.id}
                        type="button"
                        onClick={() => onOpenRow(row)}
                        style={pillStyle}
                        className={cn(
                          "flex min-h-[22px] items-center gap-[5px] rounded-md border px-[7px] py-[2px] text-left text-[12px] leading-[16px] font-medium truncate hover:brightness-95 cursor-pointer",
                          !pillStyle && `pastel-pill-${variant}`,
                        )}
                      >
                        <span className="shrink-0">{row.icon || "📄"}</span>
                        <span className="truncate">{title}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export default NotionCalendarView;
