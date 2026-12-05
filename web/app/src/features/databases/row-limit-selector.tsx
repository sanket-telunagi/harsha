import { Check, ChevronDown, Hash, ListFilter } from "lucide-react";
import type React from "react";
import { useEffect, useRef, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";

export const ROW_LIMIT_PRESETS = [100, 200, 500, 1000, 2000, 5000, 10000, 50000] as const;
export const DEFAULT_ROW_LIMIT = 1000;
export const MAX_ROW_LIMIT = 50000;
export const STORAGE_KEY_ROW_LIMIT = "tester_rs:workbook_query_row_limit";

export function getStoredRowLimit(): number {
  if (typeof window === "undefined") return DEFAULT_ROW_LIMIT;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_ROW_LIMIT);
    if (!raw) return DEFAULT_ROW_LIMIT;
    const val = parseInt(raw, 10);
    if (!isNaN(val) && val >= 1 && val <= MAX_ROW_LIMIT) return val;
  } catch {
    // fallback
  }
  return DEFAULT_ROW_LIMIT;
}

export function setStoredRowLimit(limit: number): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY_ROW_LIMIT, String(limit));
  } catch {
    // ignore
  }
}

export interface RowLimitSelectorProps {
  value: number;
  onChange: (limit: number) => void;
  size?: "sm" | "xs";
  variant?: "ghost" | "outline" | "subtle";
  className?: string;
}

export function RowLimitSelector({
  value,
  onChange,
  size = "xs",
  className = "",
}: RowLimitSelectorProps) {
  const [open, setOpen] = useState(false);
  const [customText, setCustomText] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setCustomText(String(value));
    }
  }, [open, value]);

  const handleSelect = (limit: number) => {
    onChange(limit);
    setStoredRowLimit(limit);
    setOpen(false);
  };

  const handleCustomSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const parsed = parseInt(customText.trim(), 10);
    if (!isNaN(parsed) && parsed >= 1 && parsed <= MAX_ROW_LIMIT) {
      handleSelect(parsed);
    }
  };

  const formattedValue = value >= 1000 ? `${(value / 1000).toLocaleString()}k` : String(value);

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          title={`Query output row limit: ${value.toLocaleString()} rows (Click to change)`}
          className={`flex h-24 items-center gap-4 rounded-control border border-line bg-canvas px-6 text-[11px] font-medium text-secondary hover:bg-subtle hover:text-primary transition-colors cursor-pointer select-none ${className}`}
        >
          <ListFilter className="size-11 shrink-0 text-secondary" />
          <span>
            Limit: <strong className="font-semibold text-primary">{value.toLocaleString()}</strong>
          </span>
          <ChevronDown className="size-10 opacity-70" />
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align="start"
        className="w-48 select-none rounded-control border border-line bg-canvas p-4 text-[12px] shadow-xl backdrop-blur-md z-50 animate-in fade-in-0 zoom-in-95"
      >
        <DropdownMenuLabel className="px-6 py-2 text-[10px] uppercase font-semibold text-secondary tracking-wider">
          Query Output Row Limit
        </DropdownMenuLabel>

        <div className="flex flex-col gap-1">
          {ROW_LIMIT_PRESETS.map((preset) => {
            const isSelected = value === preset;
            return (
              <DropdownMenuItem
                key={preset}
                onClick={() => handleSelect(preset)}
                className={`flex items-center justify-between px-8 py-4 text-[11px] cursor-pointer rounded-control transition-colors ${
                  isSelected
                    ? "bg-subtle/80 font-semibold text-primary"
                    : "text-secondary hover:text-primary hover:bg-subtle"
                }`}
              >
                <span>
                  {preset.toLocaleString()} rows{" "}
                  {preset === DEFAULT_ROW_LIMIT
                    ? "(Default)"
                    : preset === MAX_ROW_LIMIT
                      ? "(Max)"
                      : ""}
                </span>
                {isSelected && <Check className="size-12 text-action stroke-[2.5]" />}
              </DropdownMenuItem>
            );
          })}
        </div>

        <DropdownMenuSeparator className="my-2" />

        {/* Custom Limit Input */}
        <div className="px-6 py-2 flex flex-col gap-4" onClick={(e) => e.stopPropagation()}>
          <span className="text-[10px] font-medium text-secondary">
            Custom Limit (1 - {MAX_ROW_LIMIT.toLocaleString()}):
          </span>
          <form onSubmit={handleCustomSubmit} className="flex items-center gap-4">
            <div className="relative flex-1">
              <Hash className="absolute left-6 top-1/2 -translate-y-1/2 size-11 text-secondary pointer-events-none" />
              <Input
                ref={inputRef}
                type="number"
                min={1}
                max={MAX_ROW_LIMIT}
                value={customText}
                onChange={(e) => setCustomText(e.target.value)}
                placeholder="Limit..."
                className="h-24 pl-20 pr-6 text-[11px] bg-field border-line"
              />
            </div>
            <button
              type="submit"
              className="h-24 px-8 text-[11px] font-medium rounded-control bg-subtle hover:bg-line/40 text-primary transition-colors cursor-pointer"
            >
              Set
            </button>
          </form>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
