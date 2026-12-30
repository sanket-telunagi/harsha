import { Calendar, ChevronLeft, ChevronRight, X } from "lucide-react";
import { useMemo, useState } from "react";
import {
  UiSdkPopover,
  UiSdkPopoverContent,
  UiSdkPopoverTrigger,
} from "@/components/ui-sdk/popover";

export interface NotionDatePickerProps {
  value?: string | null;
  onChange?: (dateStr: string) => void;
  readOnly?: boolean;
}

const DAYS_OF_WEEK = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const MONTH_NAMES = [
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

function formatDateISO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function NotionDatePicker({ value, onChange, readOnly = false }: NotionDatePickerProps) {
  const selectedDate = useMemo(() => {
    if (!value) return null;
    const t = Date.parse(value);
    return Number.isNaN(t) ? null : new Date(value);
  }, [value]);

  const [currentMonth, setCurrentMonth] = useState<Date>(() => selectedDate ?? new Date());
  const [manualInput, setManualInput] = useState<string>(value ?? "");
  const [open, setOpen] = useState(false);

  const year = currentMonth.getFullYear();
  const month = currentMonth.getMonth();

  const calendarDays = useMemo(() => {
    const firstDayIndex = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const daysInPrevMonth = new Date(year, month, 0).getDate();

    const days: { day: number; isCurrentMonth: boolean; isoDate: string }[] = [];

    for (let i = firstDayIndex - 1; i >= 0; i--) {
      const prevD = daysInPrevMonth - i;
      const prevMonthIdx = month === 0 ? 11 : month - 1;
      const prevYear = month === 0 ? year - 1 : year;
      days.push({
        day: prevD,
        isCurrentMonth: false,
        isoDate: formatDateISO(new Date(prevYear, prevMonthIdx, prevD)),
      });
    }

    for (let i = 1; i <= daysInMonth; i++) {
      days.push({
        day: i,
        isCurrentMonth: true,
        isoDate: formatDateISO(new Date(year, month, i)),
      });
    }

    const totalSlots = days.length <= 35 ? 35 : 42;
    const remaining = totalSlots - days.length;
    for (let i = 1; i <= remaining; i++) {
      const nextMonthIdx = month === 11 ? 0 : month + 1;
      const nextYear = month === 11 ? year + 1 : year;
      days.push({
        day: i,
        isCurrentMonth: false,
        isoDate: formatDateISO(new Date(nextYear, nextMonthIdx, i)),
      });
    }

    return days;
  }, [year, month]);

  const handleSelectIso = (iso: string) => {
    setManualInput(iso);
    onChange?.(iso);
    setOpen(false);
  };

  const handleQuickPreset = (preset: "today" | "tomorrow" | "yesterday" | "clear") => {
    if (preset === "clear") {
      setManualInput("");
      onChange?.("");
      setOpen(false);
      return;
    }
    const d = new Date();
    if (preset === "tomorrow") d.setDate(d.getDate() + 1);
    if (preset === "yesterday") d.setDate(d.getDate() - 1);
    const iso = formatDateISO(d);
    setCurrentMonth(d);
    handleSelectIso(iso);
  };

  const todayIso = formatDateISO(new Date());

  return (
    <UiSdkPopover open={open} onOpenChange={setOpen}>
      <UiSdkPopoverTrigger
        disabled={readOnly}
        className={`inline-flex items-center gap-6 rounded px-4 py-1 text-caption transition-colors outline-none cursor-pointer max-w-full truncate ${
          value ? "font-mono text-primary hover:bg-subtle" : "text-secondary/40 italic hover:bg-subtle/50"
        }`}
      >
        <Calendar className="size-12 text-secondary shrink-0" />
        <span className="truncate">{value || "Empty"}</span>
      </UiSdkPopoverTrigger>

      <UiSdkPopoverContent
        align="start"
        className="w-[260px] p-10 bg-popover select-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-4 mb-8">
          <input
            type="text"
            placeholder="YYYY-MM-DD"
            value={manualInput}
            onChange={(e) => setManualInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && manualInput.trim()) {
                const t = Date.parse(manualInput.trim());
                if (!Number.isNaN(t)) handleSelectIso(manualInput.trim());
              }
            }}
            className="h-26 flex-1 rounded-md border border-line bg-subtle/40 px-8 font-mono text-eyebrow text-primary outline-none focus:border-line-focus"
          />
          {value && (
            <button
              type="button"
              onClick={() => handleQuickPreset("clear")}
              className="p-4 text-secondary hover:text-destructive rounded-md hover:bg-subtle cursor-pointer"
              title="Clear date"
            >
              <X className="size-12" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-3 gap-4 mb-8">
          {(["yesterday", "today", "tomorrow"] as const).map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => handleQuickPreset(preset)}
              className="h-22 rounded-md bg-subtle px-4 text-eyebrow font-medium capitalize text-secondary hover:text-primary cursor-pointer"
            >
              {preset}
            </button>
          ))}
        </div>

        <div className="flex items-center justify-between mb-6 px-2">
          <button
            type="button"
            onClick={() => setCurrentMonth(new Date(year, month - 1, 1))}
            className="flex size-22 items-center justify-center rounded-md hover:bg-subtle text-secondary hover:text-primary cursor-pointer"
          >
            <ChevronLeft className="size-13" />
          </button>
          <span className="text-caption font-semibold text-primary">
            {MONTH_NAMES[month]} {year}
          </span>
          <button
            type="button"
            onClick={() => setCurrentMonth(new Date(year, month + 1, 1))}
            className="flex size-22 items-center justify-center rounded-md hover:bg-subtle text-secondary hover:text-primary cursor-pointer"
          >
            <ChevronRight className="size-13" />
          </button>
        </div>

        <div className="grid grid-cols-7 gap-2 text-center mb-4">
          {DAYS_OF_WEEK.map((d) => (
            <span key={d} className="text-[11px] font-medium text-secondary/70">
              {d}
            </span>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-2">
          {calendarDays.map((item) => {
            const isSelected = item.isoDate === value;
            const isToday = item.isoDate === todayIso;
            return (
              <button
                key={item.isoDate}
                type="button"
                onClick={() => handleSelectIso(item.isoDate)}
                className={`flex size-28 items-center justify-center rounded-md text-eyebrow transition-[color,background-color,border-color,opacity,transform] cursor-pointer ${
                  isSelected
                    ? "bg-[#2383e2] text-white font-bold shadow-xs"
                    : item.isCurrentMonth
                      ? isToday
                        ? "font-bold text-[#2383e2] ring-1 ring-[#2383e2] hover:bg-subtle"
                        : "text-primary hover:bg-subtle"
                      : "text-secondary/35 hover:bg-subtle/40"
                }`}
              >
                {item.day}
              </button>
            );
          })}
        </div>
      </UiSdkPopoverContent>
    </UiSdkPopover>
  );
}

export default NotionDatePicker;
