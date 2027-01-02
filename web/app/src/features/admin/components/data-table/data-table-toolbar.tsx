import { RefreshCw, Search, X } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";

export interface FacetOption {
  label: string;
  value: string;
}

export interface FacetFilterConfig {
  id: string;
  label: string;
  value: string;
  options: FacetOption[];
  onChange: (value: string) => void;
}

export interface DataTableToolbarProps {
  search?: string;
  searchPlaceholder?: string;
  onSearchChange?: (value: string) => void;
  filters?: FacetFilterConfig[];
  onResetFilters?: () => void;
  hasActiveFilters?: boolean;
  onRefresh?: () => void;
  refreshing?: boolean;
  actions?: ReactNode;
}

export function DataTableToolbar({
  search = "",
  searchPlaceholder = "Search…",
  onSearchChange,
  filters = [],
  onResetFilters,
  hasActiveFilters = false,
  onRefresh,
  refreshing = false,
  actions,
}: DataTableToolbarProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-10">
      <div className="flex flex-1 flex-wrap items-center gap-8 min-w-0">
        {onSearchChange && (
          <div className="relative w-full max-w-[300px]">
            <Search className="pointer-events-none absolute left-10 top-1/2 size-14 -translate-y-1/2 text-placeholder" />
            <input
              type="text"
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={searchPlaceholder}
              className="h-32 w-full rounded-md border border-line-strong bg-field pl-30 pr-28 text-label text-primary placeholder:text-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus"
            />
            {search && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => onSearchChange("")}
                className="absolute right-8 top-1/2 -translate-y-1/2 rounded p-2 text-secondary hover:text-primary cursor-pointer"
              >
                <X className="size-13" />
              </button>
            )}
          </div>
        )}

        {filters.map((filter) => (
          <select
            key={filter.id}
            aria-label={filter.label}
            value={filter.value}
            onChange={(e) => filter.onChange(e.target.value)}
            className="h-32 rounded-md border border-line-strong bg-field px-10 text-label text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus"
          >
            <option value="">{filter.label}: All</option>
            {filter.options.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {filter.label}: {opt.label}
              </option>
            ))}
          </select>
        ))}

        {hasActiveFilters && onResetFilters && (
          <Button variant="ghost" size="sm" onClick={onResetFilters}>
            <X className="size-13" />
            Reset
          </Button>
        )}
      </div>

      <div className="flex items-center gap-8">
        {onRefresh && (
          <Button variant="outline" size="sm" onClick={onRefresh} disabled={refreshing}>
            <RefreshCw className={refreshing ? "size-13 animate-spin" : "size-13"} />
            Refresh
          </Button>
        )}
        {actions}
      </div>
    </div>
  );
}
