import type { ColumnType, TableColumn, TableRow } from "../types";

export type CalcCategory = "any" | "number" | "date" | "checkbox";

export interface CalcOption {
  key: string;
  label: string;
  category: CalcCategory;
}

export const COMMON_CALC_OPTIONS: CalcOption[] = [
  { key: "count", label: "Count all", category: "any" },
  { key: "unique", label: "Count unique values", category: "any" },
  { key: "empty", label: "Count empty", category: "any" },
  { key: "notEmpty", label: "Count not empty", category: "any" },
  { key: "percentEmpty", label: "Percent empty", category: "any" },
  { key: "percentNotEmpty", label: "Percent not empty", category: "any" },
];

export const NUMBER_CALC_OPTIONS: CalcOption[] = [
  { key: "sum", label: "Sum", category: "number" },
  { key: "average", label: "Average", category: "number" },
  { key: "median", label: "Median", category: "number" },
  { key: "min", label: "Min", category: "number" },
  { key: "max", label: "Max", category: "number" },
  { key: "range", label: "Range", category: "number" },
  { key: "stddev", label: "Standard deviation", category: "number" },
];

export const DATE_CALC_OPTIONS: CalcOption[] = [
  { key: "earliest", label: "Earliest date", category: "date" },
  { key: "latest", label: "Latest date", category: "date" },
  { key: "dateRange", label: "Date range", category: "date" },
];

export const CHECKBOX_CALC_OPTIONS: CalcOption[] = [
  { key: "checked", label: "Checked", category: "checkbox" },
  { key: "unchecked", label: "Unchecked", category: "checkbox" },
  { key: "percentChecked", label: "Percent checked", category: "checkbox" },
  { key: "percentUnchecked", label: "Percent unchecked", category: "checkbox" },
];

export function getCalcOptionsForColumnType(type: ColumnType): CalcOption[] {
  switch (type) {
    case "number":
    case "rating":
    case "progress":
      return [...COMMON_CALC_OPTIONS, ...NUMBER_CALC_OPTIONS];
    case "date":
      return [...COMMON_CALC_OPTIONS, ...DATE_CALC_OPTIONS];
    case "checkbox":
      return [...COMMON_CALC_OPTIONS, ...CHECKBOX_CALC_OPTIONS];
    default:
      return [...COMMON_CALC_OPTIONS];
  }
}

export function getCalculationLabel(key: string, _type: ColumnType): string {
  const all = [
    ...COMMON_CALC_OPTIONS,
    ...NUMBER_CALC_OPTIONS,
    ...DATE_CALC_OPTIONS,
    ...CHECKBOX_CALC_OPTIONS,
  ];
  const found = all.find((o) => o.key === key);
  return found?.label ?? key;
}

export function formatPercent(part: number, total: number): string {
  if (total <= 0) return "0%";
  const pct = Math.round((part / total) * 1000) / 10;
  return `${pct}%`;
}

function formatNumber(num: number): string {
  if (!Number.isFinite(num)) return "—";
  if (Number.isInteger(num)) {
    return num.toLocaleString();
  }
  return (Math.round(num * 100) / 100).toLocaleString();
}

function isValueEmpty(val: unknown): boolean {
  if (val === null || val === undefined) return true;
  if (typeof val === "string") return val.trim().length === 0;
  if (Array.isArray(val)) return val.length === 0;
  return false;
}

export function computeCalculation(rows: TableRow[], column: TableColumn, calcKey: string): string {
  if (!calcKey || rows.length === 0) {
    if (calcKey === "count") return "0";
    if (calcKey?.startsWith("percent")) return "0%";
    return "—";
  }

  const values = rows.map((r) => r.cells[column.id]);
  const total = rows.length;

  if (calcKey === "count") {
    return String(total);
  }

  if (calcKey === "empty") {
    return String(values.filter(isValueEmpty).length);
  }

  if (calcKey === "notEmpty") {
    return String(values.filter((v) => !isValueEmpty(v)).length);
  }

  if (calcKey === "percentEmpty") {
    return formatPercent(values.filter(isValueEmpty).length, total);
  }

  if (calcKey === "percentNotEmpty") {
    return formatPercent(values.filter((v) => !isValueEmpty(v)).length, total);
  }

  if (calcKey === "unique") {
    const set = new Set<string>();
    for (const v of values) {
      if (!isValueEmpty(v)) {
        if (Array.isArray(v)) {
          for (const item of v) set.add(String(item));
        } else {
          set.add(typeof v === "object" ? JSON.stringify(v) : String(v));
        }
      }
    }
    return String(set.size);
  }

  if (
    calcKey === "checked" ||
    calcKey === "unchecked" ||
    calcKey === "percentChecked" ||
    calcKey === "percentUnchecked"
  ) {
    const checkedCount = values.filter((v) => v === true || v === "true" || v === 1).length;
    const uncheckedCount = total - checkedCount;

    if (calcKey === "checked") return String(checkedCount);
    if (calcKey === "unchecked") return String(uncheckedCount);
    if (calcKey === "percentChecked") return formatPercent(checkedCount, total);
    if (calcKey === "percentUnchecked") return formatPercent(uncheckedCount, total);
  }

  if (calcKey === "earliest" || calcKey === "latest" || calcKey === "dateRange") {
    const timestamps: number[] = [];
    for (const v of values) {
      if (typeof v === "string" && v.trim()) {
        const t = Date.parse(v);
        if (!Number.isNaN(t)) timestamps.push(t);
      }
    }

    if (timestamps.length === 0) return "—";
    const minT = Math.min(...timestamps);
    const maxT = Math.max(...timestamps);

    if (calcKey === "earliest") return new Date(minT).toISOString().slice(0, 10);
    if (calcKey === "latest") return new Date(maxT).toISOString().slice(0, 10);
    if (calcKey === "dateRange") {
      const diffDays = Math.round((maxT - minT) / (1000 * 60 * 60 * 24));
      if (diffDays === 0) return "Same day";
      if (diffDays === 1) return "1 day";
      return `${diffDays} days`;
    }
  }

  if (
    calcKey === "sum" ||
    calcKey === "average" ||
    calcKey === "median" ||
    calcKey === "min" ||
    calcKey === "max" ||
    calcKey === "range" ||
    calcKey === "stddev"
  ) {
    const nums: number[] = [];
    for (const v of values) {
      if (typeof v === "number" && Number.isFinite(v)) {
        nums.push(v);
      } else if (typeof v === "string" && v.trim().length > 0) {
        const parsed = Number(v);
        if (Number.isFinite(parsed)) nums.push(parsed);
      }
    }

    if (nums.length === 0) return "—";

    if (calcKey === "sum") return formatNumber(nums.reduce((acc, curr) => acc + curr, 0));
    if (calcKey === "average") {
      return formatNumber(nums.reduce((acc, curr) => acc + curr, 0) / nums.length);
    }
    if (calcKey === "min") return formatNumber(Math.min(...nums));
    if (calcKey === "max") return formatNumber(Math.max(...nums));
    if (calcKey === "range") return formatNumber(Math.max(...nums) - Math.min(...nums));
    if (calcKey === "median") {
      const sorted = [...nums].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      if (sorted.length % 2 === 0) {
        return formatNumber((sorted[mid - 1]! + sorted[mid]!) / 2);
      }
      return formatNumber(sorted[mid]!);
    }
    if (calcKey === "stddev") {
      const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
      const variance = nums.reduce((sum, n) => sum + (n - mean) ** 2, 0) / nums.length;
      return formatNumber(Math.sqrt(variance));
    }
  }

  return "—";
}
