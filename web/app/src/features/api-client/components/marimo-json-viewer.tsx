import { Check, ChevronDown, ChevronRight, Copy, Expand, Minimize2, Search, X } from "lucide-react";
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { useFontSettings } from "@/lib/font-settings";
import { cn } from "@/lib/utils";
import { SECTION_BAR_CLASS } from "./panel-chrome";

export interface MarimoJsonViewerProps {
  data: unknown;
  className?: string;
  compact?: boolean;
  defaultExpandDepth?: number;
}

const VALID_IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

export function formatJsonPath(parentPath: string, key: string | number): string {
  if (typeof key === "number") return `${parentPath}[${key}]`;
  if (VALID_IDENT.test(key)) return `${parentPath}.${key}`;
  return `${parentPath}[${JSON.stringify(key)}]`;
}

function nodeKey(path: string): string {
  return path;
}

function collectExpandablePaths(
  value: unknown,
  path = "$",
  depth = 0,
  maxDepth = Number.POSITIVE_INFINITY,
  out = new Set<string>(),
): Set<string> {
  if (value === null || typeof value !== "object" || depth >= maxDepth) return out;
  out.add(path);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length && i < 2000; i += 1) {
      collectExpandablePaths(value[i], `${path}[${i}]`, depth + 1, maxDepth, out);
    }
  } else {
    let count = 0;
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (count++ >= 2000) break;
      collectExpandablePaths(v, formatJsonPath(path, k), depth + 1, maxDepth, out);
    }
  }
  return out;
}

const MAX_SCAN_NODES = 60_000;
const INITIAL_VISIBLE_CHILDREN = 100;

export function collectMatchingPaths(
  value: unknown,
  query: string,
  path = "$",
  keyLabel?: string,
): { matches: Set<string>; directHits: number; truncated: boolean } {
  const matches = new Set<string>();
  let directHits = 0;
  let scanned = 0;
  let truncated = false;
  const q = query.trim().toLowerCase();
  if (!q) return { matches, directHits, truncated };

  const visit = (val: unknown, curPath: string, label?: string): boolean => {
    if (scanned >= MAX_SCAN_NODES) {
      truncated = true;
      return false;
    }
    scanned += 1;

    const labelHit = label !== undefined && label.toLowerCase().includes(q);
    if (val === null || typeof val !== "object") {
      const valStr = typeof val === "string" ? val : String(val);
      const hit = labelHit || valStr.toLowerCase().includes(q);
      if (hit) {
        matches.add(curPath);
        directHits += 1;
      }
      return hit;
    }

    let childHit = false;
    if (Array.isArray(val)) {
      for (let i = 0; i < val.length; i += 1) {
        if (scanned >= MAX_SCAN_NODES) {
          truncated = true;
          break;
        }
        if (visit(val[i], `${curPath}[${i}]`, `[${i}]`)) childHit = true;
      }
    } else {
      for (const k in val as Record<string, unknown>) {
        if (!Object.hasOwn(val, k)) continue;
        if (scanned >= MAX_SCAN_NODES) {
          truncated = true;
          break;
        }
        const v = (val as Record<string, unknown>)[k];
        if (visit(v, formatJsonPath(curPath, k), k)) childHit = true;
      }
    }
    if (labelHit || childHit) {
      if (labelHit) directHits += 1;
      matches.add(curPath);
      return true;
    }
    return false;
  };

  visit(value, path, keyLabel);
  return { matches, directHits, truncated };
}

function renderHighlighted(text: string, query: string) {
  const q = query.trim();
  if (!q) return text;
  const lower = text.toLowerCase();
  const qLower = q.toLowerCase();
  const idx = lower.indexOf(qLower);
  if (idx === -1) return text;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="rounded-[2px] bg-amber-300/60 px-0.5 text-primary dark:bg-amber-500/35">
        {text.slice(idx, idx + q.length)}
      </mark>
      {text.slice(idx + q.length)}
    </>
  );
}

interface NodeRowProps {
  label?: string;
  arrayIndex?: number;
  value: unknown;
  path: string;
  depth: number;
  expanded: Set<string>;
  onToggle: (path: string) => void;
  onHoverPath: (path: string | null) => void;
  query: string;
  matchingPaths: Set<string> | null;
}

const STRING_PREVIEW_LIMIT = 240;

const MarimoNode = memo(function MarimoNode({
  label,
  arrayIndex,
  value,
  path,
  depth,
  expanded,
  onToggle,
  onHoverPath,
  query,
  matchingPaths,
}: NodeRowProps) {
  const [copiedMode, setCopiedMode] = useState<"val" | "path" | null>(null);
  const [fullString, setFullString] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_VISIBLE_CHILDREN);

  useEffect(() => {
    setVisibleLimit(INITIAL_VISIBLE_CHILDREN);
  }, [matchingPaths]);

  const isObj = value !== null && typeof value === "object";
  const isArray = Array.isArray(value);
  const entries: Array<{ key: string | number; val: unknown }> = useMemo(() => {
    if (!isObj) return [];
    if (isArray) return (value as unknown[]).map((val, i) => ({ key: i, val }));
    return Object.entries(value as Record<string, unknown>).map(([k, val]) => ({ key: k, val }));
  }, [isObj, isArray, value]);

  const visibleEntries = useMemo(() => {
    if (!matchingPaths) return entries;
    return entries.filter((entry) => matchingPaths.has(formatJsonPath(path, entry.key)));
  }, [entries, matchingPaths, path]);

  if (matchingPaths && !matchingPaths.has(path)) return null;

  const count = entries.length;
  const isEmpty = isObj && count === 0;
  const isOpen = isObj && !isEmpty && (matchingPaths ? true : expanded.has(path));

  const copyText = async (e: React.MouseEvent, mode: "val" | "path") => {
    e.stopPropagation();
    const payload =
      mode === "path" ? path : typeof value === "string" ? value : JSON.stringify(value, null, 2);
    try {
      await navigator.clipboard.writeText(payload);
      setCopiedMode(mode);
      window.setTimeout(() => setCopiedMode((c) => (c === mode ? null : c)), 1200);
    } catch {
      toast.error("Could not copy to clipboard");
    }
  };

  const indentPx = depth * 16;

  if (!isObj) {
    const strVal = typeof value === "string" ? value : "";
    const truncated =
      typeof value === "string" && !fullString && strVal.length > STRING_PREVIEW_LIMIT;
    const shownStr = truncated ? `${strVal.slice(0, STRING_PREVIEW_LIMIT)}...` : strVal;

    return (
      <div
        onMouseEnter={() => onHoverPath(path)}
        onMouseLeave={() => onHoverPath(null)}
        style={{ paddingLeft: indentPx + 18 }}
        className="group/jsonrow flex min-h-[21px] items-baseline gap-5 rounded-[3px] pr-8 transition-colors hover:bg-subtle/65"
      >
        {label !== undefined && (
          <span className="shrink-0 select-text font-medium text-[#1d5b9c] dark:text-primary/90">
            "{renderHighlighted(label, query)}"<span className="text-secondary">:</span>
          </span>
        )}
        {arrayIndex !== undefined && label === undefined && (
          <span className="shrink-0 select-none text-[10.5px] text-secondary/80">
            {arrayIndex}:
          </span>
        )}

        <span className="min-w-0 break-all select-text">
          {value === null ? (
            <span className="italic text-[#8b2c6b] dark:text-secondary">{renderHighlighted("null", query)}</span>
          ) : typeof value === "boolean" ? (
            <span className="font-medium text-[#b44c18] dark:text-[#93c5fd]">
              {renderHighlighted(String(value), query)}
            </span>
          ) : typeof value === "number" ? (
            <span className="text-[#b44c18] dark:text-[#38bdf8]">
              {renderHighlighted(String(value), query)}
            </span>
          ) : (
            <span
              onClick={
                strVal.length > STRING_PREVIEW_LIMIT
                  ? () => setFullString((prev) => !prev)
                  : undefined
              }
              className={cn(
                "text-[#1f7a6c] dark:text-[#fb923c]",
                strVal.length > STRING_PREVIEW_LIMIT && "cursor-pointer",
              )}
            >
              "{renderHighlighted(shownStr, query)}"
              {truncated && (
                <span className="ml-4 rounded bg-subtle px-4 py-0.5 font-sans text-[10px] text-secondary">
                  +{strVal.length - STRING_PREVIEW_LIMIT} chars
                </span>
              )}
            </span>
          )}
        </span>

        {/* Hover Copy & JSONPath actions */}
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-4 pl-6 select-none transition-opacity duration-100",
            copiedMode ? "opacity-100" : "opacity-0 group-hover/jsonrow:opacity-100",
          )}
        >
          <button
            type="button"
            onClick={(e) => void copyText(e, "val")}
            aria-label="Copy value"
            className="inline-flex size-18 cursor-pointer items-center justify-center rounded-[3px] text-secondary transition-colors hover:bg-subtle hover:text-primary"
          >
            {copiedMode === "val" ? (
              <Check className="size-11 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Copy className="size-11" />
            )}
          </button>
          <button
            type="button"
            onClick={(e) => void copyText(e, "path")}
            className="inline-flex h-18 max-w-[220px] cursor-pointer items-center truncate rounded-[3px] border border-line/70 bg-canvas px-5 font-mono text-[10px] italic leading-none text-secondary transition-colors hover:border-line-focus/60 hover:text-primary"
          >
            {copiedMode === "path" ? (
              <span className="text-emerald-600 dark:text-emerald-400">Copied path</span>
            ) : (
              path
            )}
          </button>
        </span>
      </div>
    );
  }

  const openBracket = isArray ? "[" : "{";
  const closeBracket = isArray ? "]" : "}";
  const countLabel = `${count} ${count === 1 ? "Item" : "Items"}`;

  return (
    <div className="min-w-0">
      <div
        onMouseEnter={() => onHoverPath(path)}
        onMouseLeave={() => onHoverPath(null)}
        onClick={() => !isEmpty && onToggle(path)}
        style={{ paddingLeft: indentPx + 2 }}
        className={cn(
          "group/jsonrow flex min-h-[21px] items-center gap-4 rounded-[3px] pr-8 transition-colors hover:bg-subtle/65",
          !isEmpty && "cursor-pointer",
        )}
      >
        <span className="inline-flex size-14 shrink-0 items-center justify-center text-secondary/75">
          {!isEmpty &&
            (isOpen ? <ChevronDown className="size-12" /> : <ChevronRight className="size-12" />)}
        </span>

        {label !== undefined && (
          <span className="shrink-0 select-text text-primary/85">
            "{renderHighlighted(label, query)}"<span className="text-secondary/75">:</span>
          </span>
        )}
        {arrayIndex !== undefined && label === undefined && (
          <span className="shrink-0 select-none text-[10.5px] text-secondary/55">
            {arrayIndex}:
          </span>
        )}

        <span className="inline-flex items-baseline gap-6 select-text">
          <span className="text-secondary/90">
            {openBracket}
            {!isOpen && (
              <>
                <span className="inline-block w-12" />
                {closeBracket}
              </>
            )}
          </span>
          <span className="font-sans text-[11px] italic text-secondary/65 select-none">
            {countLabel}
          </span>
        </span>

        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-4 pl-6 select-none transition-opacity duration-100",
            copiedMode ? "opacity-100" : "opacity-0 group-hover/jsonrow:opacity-100",
          )}
        >
          <button
            type="button"
            onClick={(e) => void copyText(e, "val")}
            aria-label="Copy JSON object"
            className="inline-flex size-18 cursor-pointer items-center justify-center rounded-[3px] text-secondary transition-colors hover:bg-subtle hover:text-primary"
          >
            {copiedMode === "val" ? (
              <Check className="size-11 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Copy className="size-11" />
            )}
          </button>
          <button
            type="button"
            onClick={(e) => void copyText(e, "path")}
            className="inline-flex h-18 max-w-[220px] cursor-pointer items-center truncate rounded-[3px] border border-line/70 bg-canvas px-5 font-mono text-[10px] italic leading-none text-secondary transition-colors hover:border-line-focus/60 hover:text-primary"
          >
            {copiedMode === "path" ? (
              <span className="text-emerald-600 dark:text-emerald-400">Copied path</span>
            ) : (
              path
            )}
          </button>
        </span>
      </div>

      {isOpen && (
        <div className="relative">
          <span
            aria-hidden="true"
            style={{ left: indentPx + 9 }}
            className="pointer-events-none absolute top-0 bottom-4 w-px bg-line/65"
          />
          {visibleEntries.slice(0, visibleLimit).map((entry) => {
            const childPath = formatJsonPath(path, entry.key);
            return (
              <MarimoNode
                key={nodeKey(childPath)}
                label={typeof entry.key === "string" ? entry.key : undefined}
                arrayIndex={typeof entry.key === "number" ? entry.key : undefined}
                value={entry.val}
                path={childPath}
                depth={depth + 1}
                expanded={expanded}
                onToggle={onToggle}
                onHoverPath={onHoverPath}
                query={query}
                matchingPaths={matchingPaths}
              />
            );
          })}
          {visibleEntries.length > visibleLimit && (
            <div
              style={{ paddingLeft: indentPx + 18 }}
              className="flex items-center gap-8 py-3 font-sans text-[11px] text-secondary"
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setVisibleLimit((prev) => prev + INITIAL_VISIBLE_CHILDREN);
                }}
                className="cursor-pointer rounded border border-line/70 bg-subtle/40 px-8 py-2 text-[10.5px] font-medium text-primary hover:bg-subtle"
              >
                Show {Math.min(INITIAL_VISIBLE_CHILDREN, visibleEntries.length - visibleLimit)} more (
                {visibleEntries.length - visibleLimit} remaining)
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setVisibleLimit(visibleEntries.length);
                }}
                className="cursor-pointer text-[10.5px] text-action hover:underline"
              >
                Show all ({visibleEntries.length})
              </button>
            </div>
          )}
          <div
            style={{ paddingLeft: indentPx + 18 }}
            className="min-h-[20px] leading-[1.45] text-secondary/90 select-text"
          >
            {closeBracket}
          </div>
        </div>
      )}
    </div>
  );
});

export const MarimoJsonViewer = memo(function MarimoJsonViewer({
  data,
  className,
  compact = false,
  defaultExpandDepth = 2,
}: MarimoJsonViewerProps) {
  const { settings, activeMonoFont } = useFontSettings();
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const activeQuery = useDeferredValue(debouncedQuery);
  const [hoveredPath, setHoveredPath] = useState<string | null>(null);
  const [copiedHoverPath, setCopiedHoverPath] = useState(false);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setDebouncedQuery("");
      return;
    }
    const timer = window.setTimeout(() => setDebouncedQuery(query), 140);
    return () => window.clearTimeout(timer);
  }, [query]);

  const initialExpanded = useMemo(
    () => collectExpandablePaths(data, "$", 0, defaultExpandDepth),
    [data, defaultExpandDepth],
  );
  const [expanded, setExpanded] = useState<Set<string>>(initialExpanded);

  // Sync expansion when root payload reference changes
  useEffect(() => {
    setExpanded(initialExpanded);
  }, [initialExpanded]);

  const { matchingPaths, directHits, truncated } = useMemo(() => {
    if (!activeQuery.trim()) return { matchingPaths: null, directHits: 0, truncated: false };
    const result = collectMatchingPaths(data, activeQuery);
    return {
      matchingPaths: result.matches,
      directHits: result.directHits,
      truncated: result.truncated,
    };
  }, [data, activeQuery]);

  const isFiltering = query.trim() !== activeQuery.trim();

  const handleToggle = useCallback((path: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const expandAll = () => setExpanded(collectExpandablePaths(data, "$", 0, 12));
  const collapseAll = () => setExpanded(new Set(["$"]));

  const copyHoveredPath = async () => {
    if (!hoveredPath) return;
    await navigator.clipboard.writeText(hoveredPath);
    setCopiedHoverPath(true);
    window.setTimeout(() => setCopiedHoverPath(false), 1200);
  };

  const monoSize = Math.max(10.5, Math.min(settings.editorFontSize, 12.5));

  return (
    <div className={cn("flex h-full min-h-0 flex-col bg-canvas", className)}>
      {!compact && (
        <div className={cn(SECTION_BAR_CLASS, "h-[29px] px-10")}>
          <div className="flex min-w-0 flex-1 items-center gap-6">
            <Search className="size-12 shrink-0 text-secondary" />
            <input
              id="api-client-json-filter"
              name="api-client-json-filter"
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter keys or values..."
              aria-label="Filter JSON keys or values"
              className="w-full max-w-220 min-w-80 bg-transparent text-[11px] text-primary outline-none placeholder:text-placeholder"
            />
            {query && (
              <>
                <span className="shrink-0 font-mono text-[10px] text-secondary">
                  {isFiltering
                    ? "Filtering…"
                    : `${directHits}${truncated ? "+" : ""} match${directHits === 1 ? "" : "es"}`}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setDebouncedQuery("");
                  }}
                  aria-label="Clear filter"
                  className="inline-flex size-16 cursor-pointer items-center justify-center rounded text-secondary hover:text-primary"
                >
                  <X className="size-11" />
                </button>
              </>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-6">
            {hoveredPath && (
              <button
                type="button"
                onClick={() => void copyHoveredPath()}
                className="hidden max-w-[260px] cursor-pointer items-center gap-4 truncate rounded border border-line/70 bg-canvas px-6 py-2 font-mono text-[10px] leading-none text-secondary hover:text-primary sm:inline-flex"
              >
                {copiedHoverPath ? (
                  <Check className="size-10 shrink-0 text-emerald-500" />
                ) : (
                  <Copy className="size-10 shrink-0" />
                )}
                <span className="truncate">{hoveredPath}</span>
              </button>
            )}
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={expandAll}
                className="h-20 gap-3 px-6 text-[10.5px] leading-none text-secondary"
              >
                <Expand className="size-10" />
                <span>Expand</span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={collapseAll}
                className="h-20 gap-3 px-6 text-[10.5px] leading-none text-secondary"
              >
                <Minimize2 className="size-10" />
                <span>Collapse</span>
              </Button>
            </div>
          </div>
        </div>
      )}

      <div
        onScroll={(e) => {
          const el = e.currentTarget;
          el.classList.add("is-scrolling");
          const prev = Number(el.dataset.scrollTimer || 0);
          if (prev) window.clearTimeout(prev);
          el.dataset.scrollTimer = String(
            window.setTimeout(() => el.classList.remove("is-scrolling"), 900),
          );
        }}
        className="scroll-fade min-h-0 flex-1 overflow-auto px-10 py-8"
        style={{
          fontFamily: activeMonoFont.family,
          fontSize: `${monoSize}px`,
          lineHeight: 1.48,
        }}
      >
        <MarimoNode
          value={data}
          path="$"
          depth={0}
          expanded={expanded}
          onToggle={handleToggle}
          onHoverPath={setHoveredPath}
          query={activeQuery}
          matchingPaths={matchingPaths}
        />
      </div>
    </div>
  );
});
