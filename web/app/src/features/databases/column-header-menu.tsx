import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Filter,
  FilterX,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import type { WorkbookColumnMeta } from "./api";
import { type Cell, type ColumnKind, cellToText, KIND_ICON } from "./results-utils";

export type SortDirection = "asc" | "desc";

export interface ColumnSort {
  colIndex: number;
  direction: SortDirection;
}

export type FilterOperator =
  | "contains"
  | "not_contains"
  | "equals"
  | "not_equals"
  | "starts_with"
  | "ends_with"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "is_null"
  | "not_null"
  | "is_true"
  | "is_false";

export interface ColumnFilter {
  colIndex: number;
  operator: FilterOperator;
  value: string;
}

export function isNumericKind(kind: ColumnKind): boolean {
  return kind === "Integer" || kind === "Double";
}

export function getAvailableOperators(
  kind: ColumnKind,
): { value: FilterOperator; label: string }[] {
  if (kind === "Boolean") {
    return [
      { value: "is_true", label: "Is True" },
      { value: "is_false", label: "Is False" },
      { value: "is_null", label: "Is NULL / Empty" },
      { value: "not_null", label: "Is NOT NULL" },
    ];
  }

  if (isNumericKind(kind)) {
    return [
      { value: "equals", label: "Equals (=)" },
      { value: "not_equals", label: "Not equal (≠)" },
      { value: "gt", label: "Greater than (>)" },
      { value: "gte", label: "Greater or equal (≥)" },
      { value: "lt", label: "Less than (<)" },
      { value: "lte", label: "Less or equal (≤)" },
      { value: "is_null", label: "Is NULL" },
      { value: "not_null", label: "Is NOT NULL" },
    ];
  }

  if (kind === "Date" || kind === "Timestamp") {
    return [
      { value: "contains", label: "Contains" },
      { value: "equals", label: "On date (=)" },
      { value: "gt", label: "After (>)" },
      { value: "lt", label: "Before (<)" },
      { value: "is_null", label: "Is NULL" },
      { value: "not_null", label: "Is NOT NULL" },
    ];
  }

  return [
    { value: "contains", label: "Contains" },
    { value: "not_contains", label: "Does not contain" },
    { value: "equals", label: "Equals exactly" },
    { value: "starts_with", label: "Starts with" },
    { value: "ends_with", label: "Ends with" },
    { value: "is_null", label: "Is NULL / Empty" },
    { value: "not_null", label: "Is NOT NULL" },
  ];
}

export function matchesFilter(cell: Cell, filter: ColumnFilter, kind: ColumnKind): boolean {
  const { operator, value } = filter;

  if (operator === "is_null") {
    return cell === null || cell === undefined || (typeof cell === "string" && cell.trim() === "");
  }
  if (operator === "not_null") {
    return cell !== null && cell !== undefined && !(typeof cell === "string" && cell.trim() === "");
  }
  if (operator === "is_true") {
    return cell === true || String(cell).toLowerCase() === "true" || cell === 1;
  }
  if (operator === "is_false") {
    return cell === false || String(cell).toLowerCase() === "false" || cell === 0;
  }

  if (cell === null || cell === undefined) {
    return false;
  }

  const isNumeric = isNumericKind(kind);
  const isDate = kind === "Date" || kind === "Timestamp";
  const queryStr = value.trim().toLowerCase();
  const cellStr = cellToText(cell).toLowerCase();

  switch (operator) {
    case "contains":
      return cellStr.includes(queryStr);
    case "not_contains":
      return !cellStr.includes(queryStr);
    case "starts_with":
      return cellStr.startsWith(queryStr);
    case "ends_with":
      return cellStr.endsWith(queryStr);
    case "equals": {
      if (isNumeric) {
        const numCell = typeof cell === "number" ? cell : Number(cell);
        const numQuery = Number(value.trim());
        if (!isNaN(numCell) && !isNaN(numQuery)) return numCell === numQuery;
      }
      return cellStr === queryStr;
    }
    case "not_equals": {
      if (isNumeric) {
        const numCell = typeof cell === "number" ? cell : Number(cell);
        const numQuery = Number(value.trim());
        if (!isNaN(numCell) && !isNaN(numQuery)) return numCell !== numQuery;
      }
      return cellStr !== queryStr;
    }
    case "gt": {
      if (isNumeric) {
        const numCell = typeof cell === "number" ? cell : Number(cell);
        const numQuery = Number(value.trim());
        if (!isNaN(numCell) && !isNaN(numQuery)) return numCell > numQuery;
      }
      if (isDate) {
        const dateCell = Date.parse(String(cell));
        const dateQuery = Date.parse(value.trim());
        if (!isNaN(dateCell) && !isNaN(dateQuery)) return dateCell > dateQuery;
      }
      return cellStr > queryStr;
    }
    case "gte": {
      if (isNumeric) {
        const numCell = typeof cell === "number" ? cell : Number(cell);
        const numQuery = Number(value.trim());
        if (!isNaN(numCell) && !isNaN(numQuery)) return numCell >= numQuery;
      }
      if (isDate) {
        const dateCell = Date.parse(String(cell));
        const dateQuery = Date.parse(value.trim());
        if (!isNaN(dateCell) && !isNaN(dateQuery)) return dateCell >= dateQuery;
      }
      return cellStr >= queryStr;
    }
    case "lt": {
      if (isNumeric) {
        const numCell = typeof cell === "number" ? cell : Number(cell);
        const numQuery = Number(value.trim());
        if (!isNaN(numCell) && !isNaN(numQuery)) return numCell < numQuery;
      }
      if (isDate) {
        const dateCell = Date.parse(String(cell));
        const dateQuery = Date.parse(value.trim());
        if (!isNaN(dateCell) && !isNaN(dateQuery)) return dateCell < dateQuery;
      }
      return cellStr < queryStr;
    }
    case "lte": {
      if (isNumeric) {
        const numCell = typeof cell === "number" ? cell : Number(cell);
        const numQuery = Number(value.trim());
        if (!isNaN(numCell) && !isNaN(numQuery)) return numCell <= numQuery;
      }
      if (isDate) {
        const dateCell = Date.parse(String(cell));
        const dateQuery = Date.parse(value.trim());
        if (!isNaN(dateCell) && !isNaN(dateQuery)) return dateCell <= dateQuery;
      }
      return cellStr <= queryStr;
    }
    default:
      return cellStr.includes(queryStr);
  }
}

export function compareCells(a: Cell, b: Cell, kind: ColumnKind, direction: SortDirection): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;

  const isNumeric = isNumericKind(kind);
  const isDate = kind === "Date" || kind === "Timestamp";

  let diff = 0;
  if (isNumeric) {
    const na = typeof a === "number" ? a : Number(a);
    const nb = typeof b === "number" ? b : Number(b);
    if (!isNaN(na) && !isNaN(nb)) {
      diff = na - nb;
    } else {
      diff = String(a).localeCompare(String(b), undefined, { numeric: true });
    }
  } else if (isDate) {
    const da = Date.parse(String(a));
    const db = Date.parse(String(b));
    if (!isNaN(da) && !isNaN(db)) {
      diff = da - db;
    } else {
      diff = String(a).localeCompare(String(b));
    }
  } else if (typeof a === "boolean" && typeof b === "boolean") {
    diff = a === b ? 0 : a ? 1 : -1;
  } else {
    diff = String(a).localeCompare(String(b), undefined, {
      numeric: true,
      sensitivity: "base",
    });
  }

  return direction === "asc" ? diff : -diff;
}

export interface ColumnHeaderMenuProps {
  column: WorkbookColumnMeta;
  colIndex: number;
  kind: ColumnKind;
  position: { x: number; y: number } | null;
  sort: ColumnSort | null;
  filter: ColumnFilter | undefined;
  onSortChange: (sort: ColumnSort | null) => void;
  onFilterChange: (filter: ColumnFilter | null) => void;
  onClose: () => void;
  onCopyColumnName: () => void;
  onCopyDistinctValues: () => void;
  onResetColumnWidth?: () => void;
  matchedCount?: number;
  totalCount?: number;
}

export function ColumnHeaderMenu({
  column,
  colIndex,
  kind,
  position,
  sort,
  filter,
  onSortChange,
  onFilterChange,
  onClose,
  onCopyColumnName,
  onCopyDistinctValues,
  onResetColumnWidth,
  matchedCount,
  totalCount,
}: ColumnHeaderMenuProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const operators = useMemo(() => getAvailableOperators(kind), [kind]);

  const defaultOperator: FilterOperator = useMemo(() => {
    if (kind === "Boolean") return "is_true";
    if (isNumericKind(kind)) return "equals";
    return "contains";
  }, [kind]);

  const [operator, setOperator] = useState<FilterOperator>(filter?.operator ?? defaultOperator);
  const [filterText, setFilterText] = useState<string>(filter?.value ?? "");

  // Sync internal state when opened for different column
  useEffect(() => {
    setOperator(filter?.operator ?? defaultOperator);
    setFilterText(filter?.value ?? "");
  }, [filter, defaultOperator]);

  const isCurrentSortAsc = sort?.colIndex === colIndex && sort.direction === "asc";
  const isCurrentSortDesc = sort?.colIndex === colIndex && sort.direction === "desc";
  const isCurrentlySorted = isCurrentSortAsc || isCurrentSortDesc;

  const noInputNeeded =
    operator === "is_null" ||
    operator === "not_null" ||
    operator === "is_true" ||
    operator === "is_false";

  const hasFilter = Boolean(filter && (noInputNeeded || filter.value.trim().length > 0));

  const safePosition = useMemo(() => {
    if (!position) return null;
    if (typeof window === "undefined") return position;

    const menuWidth = 264;
    const menuHeight = 360;
    const screenWidth = window.innerWidth;
    const screenHeight = window.innerHeight;

    let x = position.x;
    let y = position.y;

    if (x + menuWidth > screenWidth - 12) {
      x = Math.max(12, screenWidth - menuWidth - 12);
    }
    if (y + menuHeight > screenHeight - 12) {
      y = Math.max(12, y - menuHeight - 36);
    }

    return { x, y };
  }, [position]);

  const handleApplyFilter = (nextOperator: FilterOperator, nextValue: string) => {
    const isValueless =
      nextOperator === "is_null" ||
      nextOperator === "not_null" ||
      nextOperator === "is_true" ||
      nextOperator === "is_false";

    if (!isValueless && nextValue.trim().length === 0) {
      onFilterChange(null);
    } else {
      onFilterChange({
        colIndex,
        operator: nextOperator,
        value: nextValue,
      });
    }
  };

  const handleOperatorChange = (newOp: FilterOperator) => {
    setOperator(newOp);
    handleApplyFilter(newOp, filterText);
  };

  const handleTextChange = (newText: string) => {
    setFilterText(newText);
    handleApplyFilter(operator, newText);
  };

  const handleClearFilter = () => {
    setFilterText("");
    setOperator(defaultOperator);
    onFilterChange(null);
  };

  if (!position || !safePosition) return null;

  const { Icon, className: iconClass } = KIND_ICON[kind];

  const sortAscLabel = isNumericKind(kind)
    ? "Sort Smallest to Largest (1 → 9)"
    : kind === "Date" || kind === "Timestamp"
      ? "Sort Oldest to Newest"
      : kind === "Boolean"
        ? "Sort False to True"
        : "Sort Ascending (A → Z)";

  const sortDescLabel = isNumericKind(kind)
    ? "Sort Largest to Smallest (9 → 1)"
    : kind === "Date" || kind === "Timestamp"
      ? "Sort Newest to Oldest"
      : kind === "Boolean"
        ? "Sort True to False"
        : "Sort Descending (Z → A)";

  return (
    <div
      ref={containerRef}
      style={{
        position: "fixed",
        left: `${safePosition.x}px`,
        top: `${safePosition.y}px`,
        zIndex: 60,
      }}
    >
      <DropdownMenu open={Boolean(position)} onOpenChange={(open) => !open && onClose()}>
        <DropdownMenuContent
          align="start"
          className="w-264 select-none rounded-control border border-line bg-canvas p-4 text-[12px] shadow-2xl backdrop-blur-md animate-in fade-in-0 zoom-in-95 duration-100 overflow-visible"
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-line px-6 pb-6 mb-3 text-[11px] font-semibold text-secondary">
            <div className="flex items-center gap-6 min-w-0">
              <Icon className={`size-13 shrink-0 ${iconClass}`} />
              <span className="truncate font-semibold text-primary" title={column.name}>
                {column.name}
              </span>
              <Badge variant="secondary" className="px-4 py-0.5 text-[9px] uppercase font-mono">
                {kind}
              </Badge>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="text-placeholder hover:text-primary transition-colors ml-4 p-2 rounded hover:bg-subtle"
              title="Close menu"
            >
              <X className="size-12" />
            </button>
          </div>

          <div className="flex flex-col gap-1">
            {/* Sort Ascending */}
            <DropdownMenuItem
              onClick={() => {
                onSortChange({ colIndex, direction: "asc" });
                onClose();
              }}
              className={`gap-8 text-[12px] cursor-pointer ${
                isCurrentSortAsc ? "bg-subtle/80 font-semibold text-primary" : ""
              }`}
            >
              <ArrowUp className="size-13 text-secondary shrink-0" />
              <span className="flex-1 truncate">{sortAscLabel}</span>
              {isCurrentSortAsc && <Check className="size-12 text-action stroke-[2.5]" />}
            </DropdownMenuItem>

            {/* Sort Descending */}
            <DropdownMenuItem
              onClick={() => {
                onSortChange({ colIndex, direction: "desc" });
                onClose();
              }}
              className={`gap-8 text-[12px] cursor-pointer ${
                isCurrentSortDesc ? "bg-subtle/80 font-semibold text-primary" : ""
              }`}
            >
              <ArrowDown className="size-13 text-secondary shrink-0" />
              <span className="flex-1 truncate">{sortDescLabel}</span>
              {isCurrentSortDesc && <Check className="size-12 text-action stroke-[2.5]" />}
            </DropdownMenuItem>

            {/* Clear Sort (if active) */}
            {isCurrentlySorted && (
              <DropdownMenuItem
                onClick={() => {
                  onSortChange(null);
                  onClose();
                }}
                className="gap-8 text-[12px] text-secondary hover:text-primary cursor-pointer"
              >
                <RotateCcw className="size-13 shrink-0" />
                <span className="flex-1">Clear Sort</span>
              </DropdownMenuItem>
            )}

            <DropdownMenuSeparator className="my-3" />

            {/* Filter Section */}
            <div className="px-6 py-2 flex flex-col gap-6" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-secondary flex items-center gap-4">
                  <Filter className="size-11 text-action" />
                  Filter Column
                </span>
                {hasFilter && (
                  <button
                    type="button"
                    onClick={handleClearFilter}
                    className="text-[11px] font-medium text-action hover:underline flex items-center gap-2 cursor-pointer"
                  >
                    <FilterX className="size-11" />
                    Clear
                  </button>
                )}
              </div>

              {/* Operator Selector */}
              <div className="flex flex-col gap-2">
                <select
                  value={operator}
                  onChange={(e) => handleOperatorChange(e.target.value as FilterOperator)}
                  className="w-full h-28 rounded-control border border-line bg-field px-6 text-[11px] text-primary outline-none transition-colors focus:border-ring focus:ring-1 focus:ring-ring cursor-pointer"
                >
                  {operators.map((op) => (
                    <option key={op.value} value={op.value}>
                      {op.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Filter Value Input */}
              {!noInputNeeded && (
                <div className="relative flex items-center">
                  <Search className="absolute left-8 size-12 text-secondary pointer-events-none" />
                  <Input
                    ref={inputRef}
                    type={
                      isNumericKind(kind) &&
                      (operator === "gt" ||
                        operator === "lt" ||
                        operator === "gte" ||
                        operator === "lte")
                        ? "number"
                        : "text"
                    }
                    value={filterText}
                    onChange={(e) => handleTextChange(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        onClose();
                      }
                    }}
                    placeholder={isNumericKind(kind) ? "e.g. 100" : "Filter values..."}
                    className="h-28 pl-26 pr-24 text-[12px] bg-field border-line"
                    autoFocus
                  />
                  {filterText ? (
                    <button
                      type="button"
                      onClick={() => handleTextChange("")}
                      className="absolute right-6 p-2 text-secondary hover:text-primary transition-colors"
                      title="Clear text"
                    >
                      <X className="size-11" />
                    </button>
                  ) : null}
                </div>
              )}

              {/* Feedback status */}
              <div className="flex items-center justify-between text-[11px] text-secondary tabular-nums pt-1">
                <span>
                  {hasFilter
                    ? `${matchedCount ?? 0} of ${totalCount ?? 0} rows match`
                    : `${totalCount ?? 0} total rows`}
                </span>
                {hasFilter ? (
                  <Badge variant="good" className="text-[9px] px-4 py-0.5">
                    Active
                  </Badge>
                ) : null}
              </div>
            </div>

            <DropdownMenuSeparator className="my-3" />

            {/* Quick Actions */}
            <DropdownMenuItem
              onClick={() => {
                onCopyColumnName();
                onClose();
              }}
              className="gap-8 text-[12px] cursor-pointer"
            >
              <Copy className="size-13 text-secondary shrink-0" />
              <span className="flex-1 truncate">Copy Column Name</span>
            </DropdownMenuItem>

            <DropdownMenuItem
              onClick={() => {
                onCopyDistinctValues();
                onClose();
              }}
              className="gap-8 text-[12px] cursor-pointer"
            >
              <Copy className="size-13 text-secondary shrink-0" />
              <span className="flex-1 truncate">Copy Distinct Values</span>
            </DropdownMenuItem>

            {onResetColumnWidth && (
              <DropdownMenuItem
                onClick={() => {
                  onResetColumnWidth();
                  onClose();
                }}
                className="gap-8 text-[12px] text-secondary hover:text-primary cursor-pointer"
              >
                <RotateCcw className="size-13 shrink-0" />
                <span className="flex-1 truncate">Reset Column Width</span>
              </DropdownMenuItem>
            )}
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
