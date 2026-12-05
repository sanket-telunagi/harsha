import {
  Binary,
  Braces,
  CalendarDays,
  CircleDot,
  Clock,
  Hash,
  HelpCircle,
  ToggleLeft,
  Type,
} from "lucide-react";
import type { ReactNode } from "react";
import "./workbook-scroll.css";

export type Cell = string | number | boolean | null;

export type ColumnKind =
  | "Integer"
  | "Double"
  | "Varchar"
  | "Json"
  | "Boolean"
  | "Blob"
  | "Date"
  | "Timestamp"
  | "Any";

const TYPE_SAMPLE_SIZE = 50;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/;

function declaredKind(type: string | null | undefined): ColumnKind {
  const upper = (type ?? "").trim().toUpperCase();
  if (!upper) return "Any";
  if (upper.includes("INT")) return "Integer";
  if (upper.includes("BOOL")) return "Boolean";
  if (upper.includes("JSON")) return "Json";
  if (upper.includes("BLOB")) return "Blob";
  if (upper.includes("TIMESTAMP") || upper.includes("DATETIME")) return "Timestamp";
  if (upper.includes("DATE")) return "Date";
  if (upper.includes("CHAR") || upper.includes("CLOB") || upper.includes("TEXT")) return "Varchar";
  if (upper.includes("REAL") || upper.includes("FLOA") || upper.includes("DOUB")) return "Double";
  return "Any";
}

/** Parses object/array JSON text; returns undefined for anything else. */
export function tryParseJson(text: string): unknown {
  const trimmed = text.trim();
  if (
    !(trimmed.startsWith("{") && trimmed.endsWith("}")) &&
    !(trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    return undefined;
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

function inferKindFromValues(values: Cell[]): ColumnKind {
  const samples: Cell[] = [];
  for (const v of values) {
    if (v !== null) {
      samples.push(v);
      if (samples.length >= TYPE_SAMPLE_SIZE) break;
    }
  }
  if (samples.length === 0) return "Any";
  if (samples.every((v) => typeof v === "boolean")) return "Boolean";
  if (samples.every((v) => typeof v === "number")) {
    return samples.every((v) => Number.isInteger(v)) ? "Integer" : "Double";
  }
  const texts = samples.map(String);
  if (texts.every((t) => tryParseJson(t) !== undefined)) return "Json";
  if (texts.every((t) => DATE_RE.test(t))) return "Date";
  if (texts.every((t) => TIMESTAMP_RE.test(t))) return "Timestamp";
  return "Varchar";
}

export function resolveKind(declared: string | null | undefined, values: Cell[]): ColumnKind {
  const fromDecl = declaredKind(declared);
  if (fromDecl === "Any") return inferKindFromValues(values);
  if (fromDecl === "Varchar") {
    const inferred = inferKindFromValues(values);
    if (inferred === "Json" || inferred === "Date" || inferred === "Timestamp") return inferred;
  }
  return fromDecl;
}

export const KIND_ICON: Record<ColumnKind, { Icon: typeof Hash; className: string }> = {
  Integer: { Icon: Hash, className: "text-[#2563eb] dark:text-[#60a5fa]" },
  Double: { Icon: Binary, className: "text-[#2563eb] dark:text-[#60a5fa]" },
  Varchar: { Icon: Type, className: "text-[#047857] dark:text-[#6ee7b7]" },
  Json: { Icon: Braces, className: "text-[#c2410c] dark:text-[#fdba74]" },
  Boolean: { Icon: ToggleLeft, className: "text-[#6d28d9] dark:text-[#c4b5fd]" },
  Blob: { Icon: CircleDot, className: "text-[#c2410c] dark:text-[#fdba74]" },
  Date: { Icon: CalendarDays, className: "text-[#d97706] dark:text-[#fbbf24]" },
  Timestamp: { Icon: Clock, className: "text-[#d97706] dark:text-[#fbbf24]" },
  Any: { Icon: HelpCircle, className: "text-secondary" },
};

export function cellToText(cell: Cell): string {
  return cell === null ? "NULL" : String(cell);
}

export function matchesQuery(text: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  return q.length > 0 && text.toLowerCase().includes(q);
}

/** Wraps every case-insensitive occurrence of `query` in a highlight mark. */
export function HighlightedText({ text, query }: { text: string; query: string }): ReactNode {
  const q = query.trim().toLowerCase();
  if (!q) return text;
  const lower = text.toLowerCase();
  const parts: ReactNode[] = [];
  let cursor = 0;
  let hit = lower.indexOf(q, cursor);
  if (hit === -1) return text;
  while (hit !== -1) {
    if (hit > cursor) parts.push(text.slice(cursor, hit));
    parts.push(
      <mark key={hit} className="wb-mark">
        {text.slice(hit, hit + q.length)}
      </mark>,
    );
    cursor = hit + q.length;
    hit = lower.indexOf(q, cursor);
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}
