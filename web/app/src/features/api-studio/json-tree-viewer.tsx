import {
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  ListTree,
  Maximize2,
  Minimize2,
  Search,
  Table,
  X,
} from "lucide-react";
import {
  type MouseEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { OverlayScrollArea } from "@/features/databases/overlay-scroll-area";
import { GEIST_MONO_STACK, GEIST_SANS_STACK } from "../../lib/fonts";
import {
  type JsonSearchResult,
  MAX_VISIBLE_JSON_SEARCH_MATCHES,
  searchJsonTree,
} from "./json-tree-search";

const KEY_CLASS = "text-[#881391] dark:text-[#c084fc] font-medium";
const COLLAPSED_ROW_HEIGHT = 28;
const OVERSCAN_COUNT = 15;
const MAX_EAGER_TREE_CHILDREN = 250;
const MAX_EAGER_TREE_ENTRIES = 2_000;
const EMPTY_MATCHING_PATHS = new Set<string>();
const EMPTY_MATCHING_ARRAY_INDICES = new Set<number>();
const EMPTY_MATCHING_CHILDREN = new Map<string, Set<string>>();

export type JsonViewMode = "tree" | "table" | "pretty" | "raw";

export interface JsonTreeViewerProps {
  data: unknown;
  rawText?: string;
  defaultExpandedDepth?: number;
  className?: string;
  viewMode?: JsonViewMode;
  onViewModeChange?: (mode: JsonViewMode) => void;
}

function getNextPath(currentPath: string, key: string, isArray: boolean): string {
  if (isArray) return `${currentPath}[${key}]`;
  if (/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(key)) {
    return currentPath === "$" ? `$.${key}` : `${currentPath}.${key}`;
  }
  return `${currentPath}["${key.replace(/"/g, '\\"')}"]`;
}

function hasManyChildren(value: object): boolean {
  if (Array.isArray(value)) return value.length > MAX_EAGER_TREE_CHILDREN;
  let count = 0;
  for (const key in value) {
    if (Object.prototype.hasOwnProperty.call(value, key)) {
      count += 1;
      if (count > MAX_EAGER_TREE_CHILDREN) return true;
    }
  }
  return false;
}

function SearchHighlight({ text, query }: { text: string; query: string }) {
  const q = query.trim().toLowerCase().replace(/\s+/g, "");
  if (!q) return text;

  const normalized = text.toLowerCase();
  const matches: number[] = [];
  let queryIndex = 0;
  for (let index = 0; index < normalized.length && queryIndex < q.length; index += 1) {
    if (normalized[index] === q[queryIndex]) {
      matches.push(index);
      queryIndex += 1;
    }
  }
  if (queryIndex !== q.length) return text;

  const matchSet = new Set(matches);
  const parts: ReactNode[] = [];
  let index = 0;
  while (index < text.length) {
    const isMatch = matchSet.has(index);
    let end = index + 1;
    while (end < text.length && matchSet.has(end) === isMatch) end += 1;
    const part = text.slice(index, end);
    parts.push(
      isMatch ? (
        <mark
          key={index}
          className="rounded-sm bg-indigo-400/30 text-inherit dark:bg-indigo-400/25"
        >
          {part}
        </mark>
      ) : (
        part
      ),
    );
    index = end;
  }
  return <>{parts}</>;
}

function PrimitiveValue({ value, query }: { value: unknown; query: string }) {
  if (value === null || value === undefined) {
    return (
      <span className="italic text-placeholder">
        <SearchHighlight text="null" query={query} />
      </span>
    );
  }
  if (typeof value === "boolean") {
    return (
      <span className="text-[#7c3aed] dark:text-[#a78bfa] font-medium">
        <SearchHighlight text={String(value)} query={query} />
      </span>
    );
  }
  if (typeof value === "number") {
    return (
      <span className="tabular-nums text-[#2563eb] dark:text-[#60a5fa]">
        <SearchHighlight text={String(value)} query={query} />
      </span>
    );
  }
  return (
    <span className="break-all text-[#047857] dark:text-[#6ee7b7]">
      &quot;
      <SearchHighlight text={String(value)} query={query} />
      &quot;
    </span>
  );
}

export function JsonTreeNode({
  label,
  value,
  depth,
  query,
  matchingPaths,
  matchingChildrenByPath,
  currentPath = "$",
  expandedPaths,
  onTogglePath,
  onCopyPath,
}: {
  label?: string;
  value: unknown;
  depth: number;
  query: string;
  matchingPaths?: ReadonlySet<string> | null;
  matchingChildrenByPath?: ReadonlyMap<string, ReadonlySet<string>> | null;
  currentPath?: string;
  expandedPaths?: Set<string>;
  onTogglePath?: (path: string) => void;
  onCopyPath?: (path: string) => void;
}) {
  const hasMatch = matchingPaths?.has(currentPath) ?? false;

  const [localOpen, setLocalOpen] = useState(depth < 2 || hasMatch);
  const [copiedPath, setCopiedPath] = useState(false);
  const [copiedVal, setCopiedVal] = useState(false);

  // If controlled expandedPaths set is provided, use it, otherwise fall back to localOpen
  const isOpen = expandedPaths ? expandedPaths.has(currentPath) || hasMatch : localOpen;

  const handleToggle = () => {
    if (onTogglePath) {
      onTogglePath(currentPath);
    } else {
      setLocalOpen((prev) => !prev);
    }
  };

  const handleCopyPath = async (e: MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(currentPath);
      setCopiedPath(true);
      setTimeout(() => setCopiedPath(false), 1200);
      onCopyPath?.(currentPath);
    } catch {
      /* ignore */
    }
  };

  const handleCopyValue = async (e: MouseEvent) => {
    e.stopPropagation();
    try {
      const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
      await navigator.clipboard.writeText(text);
      setCopiedVal(true);
      setTimeout(() => setCopiedVal(false), 1200);
    } catch {
      /* ignore */
    }
  };

  const indent = depth * 14;
  const isArray = Array.isArray(value);
  const isObject = value !== null && typeof value === "object";

  if (matchingPaths && !hasMatch) return null;

  if (!isObject) {
    return (
      <div
        className="group/leaf flex items-baseline gap-6 py-1 pr-12 hover:bg-subtle/50 rounded transition-colors font-mono text-[12px] leading-relaxed"
        style={{ paddingLeft: indent + 20 }}
      >
        {label !== undefined ? (
          <span className={`shrink-0 ${KEY_CLASS}`}>
            <SearchHighlight text={label} query={query} />:
          </span>
        ) : null}
        <PrimitiveValue value={value} query={query} />

        {/* 1-click JSONPath & value copy on hover */}
        <div className="opacity-0 group-hover/leaf:opacity-100 transition-opacity ml-auto flex items-center gap-4 text-xs select-none">
          <button
            type="button"
            onClick={handleCopyPath}
            title={`Copy JSONPath: ${currentPath}`}
            className="inline-flex items-center gap-2 rounded px-4 py-1 text-[10px] text-secondary/60 hover:text-primary bg-canvas border border-line hover:bg-subtle transition-colors"
          >
            {copiedPath ? (
              <>
                <Check className="size-10 text-emerald-500" />
                <span className="text-emerald-500 font-mono text-[9px]">Copied!</span>
              </>
            ) : (
              <>
                <Copy className="size-10" />
                <span className="font-mono text-[9px]">{currentPath}</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={handleCopyValue}
            title="Copy value"
            className="inline-flex items-center gap-2 rounded px-4 py-1 text-[10px] text-secondary/60 hover:text-primary bg-canvas border border-line hover:bg-subtle transition-colors"
          >
            {copiedVal ? (
              <>
                <Check className="size-10 text-emerald-500" />
                <span className="text-emerald-500 font-mono text-[9px]">Copied!</span>
              </>
            ) : (
              <>
                <Copy className="size-10" />
                <span className="font-mono text-[9px]">val</span>
              </>
            )}
          </button>
        </div>
      </div>
    );
  }

  const entries: Array<[string, unknown]> = matchingPaths
    ? Array.from(matchingChildrenByPath?.get(currentPath) ?? [], (key) => [
        key,
        isArray ? (value as unknown[])[Number(key)] : (value as Record<string, unknown>)[key],
      ])
    : isArray
      ? (value as unknown[]).map((item, index) => [String(index), item])
      : Object.entries(value as Record<string, unknown>);
  const summary = isArray ? `Array[${entries.length}]` : `{${entries.length}}`;

  return (
    <div className="group/branch font-mono text-[12px] leading-relaxed">
      <div
        className="group flex w-full items-center justify-between py-1 pr-8 text-left hover:bg-subtle/50 rounded transition-colors select-none"
        style={{ paddingLeft: indent + 4 }}
      >
        <button
          type="button"
          onClick={handleToggle}
          className="flex items-center gap-4 min-w-0 text-left outline-none cursor-pointer"
        >
          {isOpen ? (
            <ChevronDown className="size-13 shrink-0 text-secondary" aria-hidden />
          ) : (
            <ChevronRight className="size-13 shrink-0 text-secondary" aria-hidden />
          )}
          {label !== undefined ? (
            <span className={KEY_CLASS}>
              <SearchHighlight text={label} query={query} />:
            </span>
          ) : null}
          <span className="text-secondary text-[11px] font-mono">{summary}</span>
        </button>

        {/* 1-click JSONPath & JSON copy */}
        <div className="opacity-0 group-hover:opacity-100 transition-opacity ml-auto flex items-center gap-4 text-xs select-none">
          <button
            type="button"
            onClick={handleCopyPath}
            title={`Copy JSONPath: ${currentPath}`}
            className="inline-flex items-center gap-2 rounded px-4 py-1 text-[10px] text-secondary/60 hover:text-primary bg-canvas border border-line hover:bg-subtle transition-colors"
          >
            {copiedPath ? (
              <>
                <Check className="size-10 text-emerald-500" />
                <span className="text-emerald-500 font-mono text-[9px]">Copied!</span>
              </>
            ) : (
              <>
                <Copy className="size-10" />
                <span className="font-mono text-[9px]">{currentPath}</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={handleCopyValue}
            title="Copy JSON"
            className="inline-flex items-center gap-2 rounded px-4 py-1 text-[10px] text-secondary/60 hover:text-primary bg-canvas border border-line hover:bg-subtle transition-colors"
          >
            {copiedVal ? (
              <>
                <Check className="size-10 text-emerald-500" />
                <span className="text-emerald-500 font-mono text-[9px]">Copied!</span>
              </>
            ) : (
              <>
                <Copy className="size-10" />
                <span className="font-mono text-[9px]">json</span>
              </>
            )}
          </button>
        </div>
      </div>

      {isOpen && (
        <div className="border-l border-line/40 ml-12">
          {entries.map(([key, child]) => {
            const nextPath = getNextPath(currentPath, key, isArray);
            return (
              <JsonTreeNode
                key={key}
                label={key}
                value={child}
                depth={depth + 1}
                query={query}
                matchingPaths={matchingPaths}
                matchingChildrenByPath={matchingChildrenByPath}
                currentPath={nextPath}
                expandedPaths={expandedPaths}
                onTogglePath={onTogglePath}
                onCopyPath={onCopyPath}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

/**
 * High-performance virtualized list for arrays matching the Database page's VirtualizedJsonResultView.
 * Smooth 60 FPS scrolling for thousands of items without freezing the browser thread.
 */
function VirtualizedJsonArrayView({
  items,
  query,
  matchingPaths,
  matchingChildrenByPath,
  matchingArrayIndices,
}: {
  items: unknown[];
  query: string;
  matchingPaths: ReadonlySet<string> | null;
  matchingChildrenByPath: ReadonlyMap<string, ReadonlySet<string>> | null;
  matchingArrayIndices: ReadonlySet<number> | null;
}) {
  const rowIndices = useMemo(
    () =>
      matchingArrayIndices ? Array.from(matchingArrayIndices) : items.map((_, index) => index),
    [items, matchingArrayIndices],
  );
  const totalRows = rowIndices.length;
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(500);
  const [expandedRows, setExpandedRows] = useState<Set<number>>(new Set());
  const [copiedRow, setCopiedRow] = useState<number | null>(null);

  useEffect(() => {
    setScrollTop(0);
  }, [matchingArrayIndices]);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setViewportHeight(entry.contentRect.height);
      }
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  const rafScrollRef = useRef<number | null>(null);
  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const nextTop = e.currentTarget.scrollTop;
    if (rafScrollRef.current === null) {
      rafScrollRef.current = requestAnimationFrame(() => {
        rafScrollRef.current = null;
        setScrollTop(nextTop);
      });
    }
  }, []);

  const toggleRow = (idx: number) => {
    setExpandedRows((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const copyRow = async (idx: number) => {
    try {
      const val = items[idx];
      await navigator.clipboard.writeText(JSON.stringify(val, null, 2));
      setCopiedRow(idx);
      setTimeout(() => setCopiedRow((curr) => (curr === idx ? null : curr)), 1500);
    } catch {
      /* ignore */
    }
  };

  const startIndex = Math.max(0, Math.floor(scrollTop / COLLAPSED_ROW_HEIGHT) - OVERSCAN_COUNT);
  const endIndex = Math.min(
    totalRows,
    Math.ceil((scrollTop + viewportHeight) / COLLAPSED_ROW_HEIGHT) + OVERSCAN_COUNT,
  );

  const visibleRowIndices = useMemo(() => {
    const list: number[] = [];
    for (let i = startIndex; i < endIndex; i++) list.push(i);
    return list;
  }, [startIndex, endIndex]);

  const topPadding = startIndex * COLLAPSED_ROW_HEIGHT;

  return (
    <div
      ref={scrollContainerRef}
      onScroll={handleScroll}
      className="flex-1 overflow-auto p-8 leading-relaxed font-mono select-text"
      style={{ fontFamily: GEIST_MONO_STACK }}
    >
      <div className="text-[12px] font-medium text-secondary/70">
        <span className="text-secondary">[</span>
      </div>

      <div
        style={{
          height: Math.max(0, totalRows * COLLAPSED_ROW_HEIGHT),
          position: "relative",
          width: "100%",
        }}
      >
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            transform: `translate3d(0, ${topPadding}px, 0)`,
            willChange: "transform",
          }}
        >
          {visibleRowIndices.map((rowPosition) => {
            const rowIndex = rowIndices[rowPosition];
            if (rowIndex === undefined) return null;
            const rowData = items[rowIndex];
            const isExpanded = expandedRows.has(rowIndex);
            const isCopied = copiedRow === rowIndex;
            const isObj = rowData !== null && typeof rowData === "object";
            const rowPath = `$[${rowIndex}]`;

            let previewText = "";
            if (isObj) {
              const record = rowData as Record<string, unknown>;
              const matchedKeys = matchingChildrenByPath?.get(rowPath);
              const entries = matchedKeys
                ? Array.from(matchedKeys, (key) => [key, record[key]] as [string, unknown]).slice(
                    0,
                    3,
                  )
                : Object.entries(record).slice(0, 3);
              previewText = entries
                .map(
                  ([k, v]) =>
                    `${k}: ${v === null ? "null" : typeof v === "object" ? "{…}" : String(v)}`,
                )
                .join(", ");
            } else {
              previewText = String(rowData);
            }

            return (
              <div key={rowIndex} className="group/row text-[12px]">
                <div className="flex items-center justify-between rounded hover:bg-subtle/50 py-1 pl-8 pr-6">
                  <button
                    type="button"
                    onClick={() => toggleRow(rowIndex)}
                    className="flex min-w-0 flex-1 items-center gap-6 text-left outline-none"
                  >
                    {isExpanded ? (
                      <ChevronDown className="size-13 shrink-0 text-secondary" />
                    ) : (
                      <ChevronRight className="size-13 shrink-0 text-secondary" />
                    )}

                    <span className="font-mono text-[11px] text-secondary/60">[{rowIndex}]:</span>

                    <span className="truncate text-secondary">
                      {isExpanded ? (
                        <span className="text-primary font-medium">{isObj ? "{" : ""}</span>
                      ) : (
                        <span className="text-secondary text-[11px]">
                          {isObj ? "{ " : ""}
                          <SearchHighlight text={previewText} query={query} />
                          {isObj && Object.keys(rowData as Record<string, unknown>).length > 3
                            ? ", …"
                            : ""}
                          {isObj ? " }" : ""}
                        </span>
                      )}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void copyRow(rowIndex)}
                    title={`Copy item [${rowIndex}] JSON`}
                    className="inline-flex size-20 items-center justify-center rounded text-secondary/60 opacity-0 group-hover/row:opacity-100 hover:bg-subtle hover:text-primary transition-opacity"
                  >
                    {isCopied ? (
                      <Check className="size-11 text-emerald-500" />
                    ) : (
                      <Copy className="size-11" />
                    )}
                  </button>
                </div>

                {isExpanded && (
                  <div className="ml-24 border-l border-line/60 pl-8 pb-4">
                    <JsonTreeNode
                      value={rowData}
                      depth={0}
                      query={query}
                      matchingPaths={matchingPaths}
                      matchingChildrenByPath={matchingChildrenByPath}
                      currentPath={rowPath}
                    />
                    {isObj && (
                      <div className="text-[12px] text-primary font-medium pt-2">{"}"}</div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="text-[12px] font-medium text-secondary/70 pt-4">
        <span className="text-secondary">]</span>
      </div>
    </div>
  );
}

/**
 * Tabular View matching cell-detail-panel.tsx for arrays of objects or key-value dictionaries.
 */
function JsonTableView({
  data,
  query,
  matchingPaths,
  matchingChildrenByPath,
  matchingArrayIndices,
}: {
  data: unknown;
  query: string;
  matchingPaths: ReadonlySet<string> | null;
  matchingChildrenByPath: ReadonlyMap<string, ReadonlySet<string>> | null;
  matchingArrayIndices: ReadonlySet<number> | null;
}) {
  const isArray = Array.isArray(data);
  const isObj = data !== null && typeof data === "object";
  const arrayItems = isArray ? data : null;
  const isArrayOfObjects = useMemo(
    () =>
      arrayItems !== null &&
      arrayItems.length > 0 &&
      arrayItems.every((item) => item !== null && typeof item === "object"),
    [arrayItems],
  );
  const columns = useMemo(
    () =>
      arrayItems && isArrayOfObjects
        ? Array.from(
            new Set(arrayItems.flatMap((item) => Object.keys(item as Record<string, unknown>))),
          )
        : [],
    [arrayItems, isArrayOfObjects],
  );
  const arrayRows = useMemo<Array<{ index: number; row: unknown }>>(() => {
    if (!arrayItems || !isArrayOfObjects) return [];
    const indices = matchingArrayIndices
      ? Array.from(matchingArrayIndices)
      : arrayItems.map((_, index) => index);
    return indices.flatMap((index) => {
      const row = arrayItems[index];
      return row !== null && typeof row === "object" ? [{ index, row }] : [];
    });
  }, [arrayItems, isArrayOfObjects, matchingArrayIndices]);
  const objectEntries = useMemo<Array<[string, unknown]>>(
    () => (isObj && !isArray ? Object.entries(data as Record<string, unknown>) : []),
    [data, isArray, isObj],
  );
  const filteredObjectEntries = useMemo(() => {
    if (!matchingPaths) return objectEntries;
    return Array.from(
      matchingChildrenByPath?.get("$") ?? [],
      (key) => [key, (data as Record<string, unknown>)[key]] as [string, unknown],
    );
  }, [data, matchingChildrenByPath, matchingPaths, objectEntries]);

  if (isArray) {
    if (isArrayOfObjects) {
      return (
        <OverlayScrollArea className="flex-1" nativeScrollbars>
          <div className="min-w-max p-8 text-[11px]" style={{ fontFamily: GEIST_MONO_STACK }}>
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-line bg-subtle/50 text-[10px] font-semibold text-secondary uppercase tracking-wider">
                  <th className="p-4 w-32 text-center text-secondary/60">#</th>
                  {columns.map((col) => (
                    <th key={col} className={`p-6 ${KEY_CLASS}`}>
                      <SearchHighlight text={col} query={query} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line/40">
                {arrayRows.map(({ index, row }) => (
                  <tr key={index} className="hover:bg-subtle/40 transition-colors">
                    <td className="p-4 text-center text-secondary/50 font-mono text-[10px]">
                      {index}
                    </td>
                    {columns.map((col) => {
                      const cellVal = (row as Record<string, unknown>)[col];
                      return (
                        <td key={col} className="p-6 break-all max-w-280">
                          <PrimitiveValue value={cellVal} query={query} />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </OverlayScrollArea>
      );
    }
  }

  if (isObj) {
    return (
      <OverlayScrollArea className="flex-1" nativeScrollbars>
        <div className="p-8 text-[11px]" style={{ fontFamily: GEIST_MONO_STACK }}>
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-line bg-subtle/50 text-[10px] font-semibold text-secondary uppercase tracking-wider">
                <th className="p-6 w-160 font-medium text-primary">Key</th>
                <th className="p-6 font-medium text-primary">Value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/40">
              {filteredObjectEntries.map(([k, v]) => (
                <tr key={k} className="hover:bg-subtle/40 transition-colors">
                  <td className={`p-6 ${KEY_CLASS} align-top`}>
                    <SearchHighlight text={k} query={query} />
                  </td>
                  <td className="p-6 break-all">
                    {v !== null && typeof v === "object" ? (
                      <JsonTreeNode
                        value={v}
                        depth={0}
                        query={query}
                        matchingPaths={matchingPaths}
                        matchingChildrenByPath={matchingChildrenByPath}
                        currentPath={getNextPath("$", k, false)}
                      />
                    ) : (
                      <PrimitiveValue value={v} query={query} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </OverlayScrollArea>
    );
  }

  return (
    <div className="flex flex-1 items-center justify-center p-24 text-secondary text-caption">
      Tabular view not applicable for primitive value.
    </div>
  );
}

/**
 * Syntax-highlighted code block with line numbers for formatted Pretty/Raw JSON.
 */
function SyntaxHighlightedJson({ text, query }: { text: string; query: string }) {
  const lines = useMemo(() => text.split("\n"), [text]);

  const renderTokenizedLine = (line: string) => {
    const keyMatch = line.match(/^(\s*)("([^"]+)")(\s*:\s*)(.*)$/);
    if (keyMatch && keyMatch[3] !== undefined && keyMatch[5] !== undefined) {
      const indent = keyMatch[1] ?? "";
      const keyName = keyMatch[3];
      const colon = keyMatch[4] ?? ": ";
      const rest = keyMatch[5];
      let valElem: ReactNode = rest;
      const trimmedRest = rest.trim();

      if (trimmedRest.startsWith('"')) {
        const strVal = trimmedRest.replace(/^"|"$/g, "");
        valElem = (
          <span className="text-[#047857] dark:text-[#6ee7b7]">
            &quot;
            <SearchHighlight text={strVal} query={query} />
            &quot;
          </span>
        );
      } else if (trimmedRest === "true" || trimmedRest === "false") {
        valElem = (
          <span className="text-[#7c3aed] dark:text-[#a78bfa] font-medium">
            <SearchHighlight text={trimmedRest} query={query} />
          </span>
        );
      } else if (trimmedRest === "null") {
        valElem = <span className="italic text-placeholder">null</span>;
      } else if (/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(trimmedRest.replace(/,$/, ""))) {
        valElem = (
          <span className="text-[#2563eb] dark:text-[#60a5fa] tabular-nums">
            <SearchHighlight text={trimmedRest} query={query} />
          </span>
        );
      }

      return (
        <>
          <span>{indent}</span>
          <span className={KEY_CLASS}>
            &quot;
            <SearchHighlight text={keyName} query={query} />
            &quot;
          </span>
          <span className="text-secondary">{colon}</span>
          {valElem}
        </>
      );
    }

    return <SearchHighlight text={line} query={query} />;
  };

  return (
    <OverlayScrollArea className="flex-1" nativeScrollbars>
      <div
        className="p-8 font-mono text-[11px] leading-relaxed select-text"
        style={{ fontFamily: GEIST_MONO_STACK }}
      >
        <table className="border-collapse">
          <tbody>
            {lines.map((line, idx) => (
              <tr key={idx} className="hover:bg-subtle/30">
                <td className="select-none pr-12 text-secondary/40 text-right w-36 font-mono text-[10px] tabular-nums">
                  {idx + 1}
                </td>
                <td className="whitespace-pre break-all">{renderTokenizedLine(line)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </OverlayScrollArea>
  );
}

/**
 * Enhanced, full-featured JSON Viewer matching the Database page.
 * Includes:
 * - Rich syntax highlighting (keys, strings, numbers, booleans, null)
 * - "Infinite kind of viewing" (virtualized 60 FPS scrolling for arrays)
 * - 1-Click JSONPath copy
 * - Filter with match count badge and text highlights
 * - Tree, Table, and Pretty/Raw modes
 * - Expand All / Collapse All controls
 * - 1-Click Copy All JSON
 */
export function JsonTreeViewer({
  data,
  rawText,
  defaultExpandedDepth = 2,
  className = "",
  viewMode: controlledViewMode,
  onViewModeChange,
}: JsonTreeViewerProps) {
  const [internalViewMode, setInternalViewMode] = useState<JsonViewMode>("tree");
  const viewMode = controlledViewMode ?? internalViewMode;
  const setViewMode = (mode: JsonViewMode) => {
    setInternalViewMode(mode);
    onViewModeChange?.(mode);
  };

  const [filter, setFilter] = useState("");
  const [copiedAll, setCopiedAll] = useState(false);
  const [searchResult, setSearchResult] = useState<
    (JsonSearchResult & { data: unknown; query: string }) | null
  >(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const normalizedFilter = filter.trim();

  useEffect(() => {
    if (!normalizedFilter) {
      setSearchResult(null);
      setSearchError(null);
      setSearching(false);
      return;
    }

    const controller = new AbortController();
    setSearching(true);
    setSearchError(null);
    const timeout = window.setTimeout(() => {
      void searchJsonTree(data, normalizedFilter, controller.signal)
        .then((result) => {
          if (!result || controller.signal.aborted) return;
          setSearchResult({ ...result, data, query: normalizedFilter });
          setSearching(false);
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          setSearching(false);
          setSearchError(
            error instanceof Error ? error.message : "Unable to search this JSON response.",
          );
        });
    }, 120);

    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [data, normalizedFilter]);

  const currentSearch = searchResult?.data === data ? searchResult : null;
  const matchingPaths = normalizedFilter
    ? (currentSearch?.matchingPaths ?? EMPTY_MATCHING_PATHS)
    : null;
  const matchingArrayIndices = normalizedFilter
    ? (currentSearch?.matchingArrayIndices ?? EMPTY_MATCHING_ARRAY_INDICES)
    : null;
  const matchingChildrenByPath = normalizedFilter
    ? (currentSearch?.matchingChildrenByPath ?? EMPTY_MATCHING_CHILDREN)
    : null;
  const displayedQuery = normalizedFilter ? (currentSearch?.query ?? "") : "";
  const isSearchPending =
    Boolean(normalizedFilter) && (searching || currentSearch?.query !== normalizedFilter);

  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(() => {
    const keys = new Set<string>();
    let expandedEntries = 0;
    const scan = (val: unknown, currentPath: string, currentDepth: number) => {
      if (currentDepth > defaultExpandedDepth || expandedEntries >= MAX_EAGER_TREE_ENTRIES) return;
      if (typeof val === "object" && val !== null && !hasManyChildren(val)) {
        const entries = Array.isArray(val)
          ? val.map((child, index) => [String(index), child] as const)
          : Object.entries(val);
        if (expandedEntries + entries.length > MAX_EAGER_TREE_ENTRIES) return;
        expandedEntries += entries.length;
        keys.add(currentPath);
        for (const [k, v] of entries) {
          const next = Array.isArray(val)
            ? `${currentPath}[${k}]`
            : `${currentPath ? `${currentPath}.` : ""}${k}`;
          scan(v, next, currentDepth + 1);
        }
      }
    };
    scan(data, "$", 0);
    return keys;
  });

  const togglePath = useCallback((path: string) => {
    setExpandedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const expandAll = useCallback(() => {
    const paths = new Set<string>();
    const stack: Array<{ value: unknown; path: string }> = [{ value: data, path: "$" }];
    while (stack.length > 0) {
      const current = stack.pop();
      if (!current || current.value === null || typeof current.value !== "object") continue;
      paths.add(current.path);
      const entries = Array.isArray(current.value)
        ? current.value.map((value, index) => [String(index), value] as const)
        : Object.entries(current.value);
      for (const [key, value] of entries) {
        stack.push({
          value,
          path: getNextPath(current.path, key, Array.isArray(current.value)),
        });
      }
    }
    setExpandedPaths(paths);
  }, [data]);

  const collapseAll = useCallback(() => {
    setExpandedPaths(new Set());
  }, []);

  const copyAllJson = useCallback(async () => {
    try {
      const formatted = JSON.stringify(data, null, 2);
      await navigator.clipboard.writeText(formatted);
      setCopiedAll(true);
      setTimeout(() => setCopiedAll(false), 1500);
    } catch {
      /* ignore */
    }
  }, [data]);

  const isArray = Array.isArray(data);
  const isObject = data !== null && typeof data === "object";
  const formattedRaw = useMemo(() => {
    if (viewMode !== "pretty" && viewMode !== "raw") return "";
    if (rawText !== undefined) return rawText;
    try {
      return JSON.stringify(data, null, 2);
    } catch {
      return String(data);
    }
  }, [data, rawText, viewMode]);

  const metaSummary = useMemo(() => {
    if (isArray) return `Array[${data.length.toLocaleString()} items]`;
    if (isObject) return `Object {${Object.keys(data as Record<string, unknown>).length} keys}`;
    return typeof data;
  }, [data, isArray, isObject]);

  return (
    <div
      className={`flex flex-col h-full min-h-0 bg-canvas border border-line rounded-control ${className}`}
      style={{ fontFamily: GEIST_SANS_STACK }}
    >
      {/* Top Action Header Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-6 border-b border-line px-8 py-5 bg-subtle/30 text-caption">
        {/* Left: Search Bar with live highlights & match count */}
        <div className="flex items-center gap-6 flex-1 max-w-320">
          <div className="relative flex-1">
            <Search className="absolute left-6 top-1/2 -translate-y-1/2 size-12 text-secondary pointer-events-none" />
            <input
              type="text"
              placeholder="Fuzzy search keys, values, or JSONPath…"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="w-full h-24 pl-22 pr-20 text-[11px] rounded-input border border-line bg-field text-primary placeholder:text-secondary/60 focus-visible:outline-2 focus-visible:outline-line-focus font-sans"
            />
            {filter && (
              <button
                type="button"
                onClick={() => setFilter("")}
                className="absolute right-6 top-1/2 -translate-y-1/2 text-secondary hover:text-primary"
                title="Clear filter"
              >
                <X className="size-10" />
              </button>
            )}
          </div>

          {normalizedFilter && (
            <span
              role="status"
              aria-live="polite"
              title={searchError ?? "Fuzzy matches allow gaps between query characters."}
              className={`rounded px-4 py-1 font-mono text-[9px] font-medium shrink-0 ${
                searchError
                  ? "bg-error/10 text-error"
                  : "bg-indigo-500/10 text-indigo-500 dark:bg-indigo-500/20 dark:text-indigo-400"
              }`}
            >
              {searchError
                ? "Search failed"
                : isSearchPending
                  ? "Searching…"
                  : currentSearch?.query === normalizedFilter
                    ? `${currentSearch.matchCount} ${currentSearch.matchCount === 1 ? "match" : "matches"}`
                    : "Searching…"}
            </span>
          )}
        </div>

        {/* Center: View Mode Toggles (Tree | Table | Raw) */}
        <div className="flex items-center rounded-control border border-line bg-subtle/40 p-1 text-[10px]">
          <button
            type="button"
            onClick={() => setViewMode("tree")}
            className={`inline-flex items-center gap-3 rounded px-6 py-1 transition-colors ${
              viewMode === "tree"
                ? "bg-canvas font-medium text-primary shadow-xs"
                : "text-secondary hover:text-primary"
            }`}
            title="Collapsible Tree View"
          >
            <ListTree className="size-11" />
            <span>Tree</span>
          </button>

          {(isArray || isObject) && (
            <button
              type="button"
              onClick={() => setViewMode("table")}
              className={`inline-flex items-center gap-3 rounded px-6 py-1 transition-colors ${
                viewMode === "table"
                  ? "bg-canvas font-medium text-primary shadow-xs"
                  : "text-secondary hover:text-primary"
              }`}
              title="Tabular Grid View"
            >
              <Table className="size-11" />
              <span>Table</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setViewMode("pretty")}
            className={`inline-flex items-center gap-3 rounded px-6 py-1 transition-colors ${
              viewMode === "pretty" || viewMode === "raw"
                ? "bg-canvas font-medium text-primary shadow-xs"
                : "text-secondary hover:text-primary"
            }`}
            title="Formatted Syntax Highlighted JSON"
          >
            <Code2 className="size-11" />
            <span>Raw</span>
          </button>
        </div>

        {/* Right: Expand / Collapse / Copy Controls */}
        <div className="flex items-center gap-4">
          <span className="font-mono text-[10px] text-secondary shrink-0 hidden sm:inline">
            {metaSummary}
          </span>

          {viewMode === "tree" && (
            <>
              <button
                type="button"
                onClick={expandAll}
                title="Expand All"
                className="h-24 px-6 text-[10px] text-secondary hover:text-primary rounded border border-line bg-canvas flex items-center gap-3 hover:bg-subtle transition-colors"
              >
                <Maximize2 className="size-11" />
                <span>Expand</span>
              </button>
              <button
                type="button"
                onClick={collapseAll}
                title="Collapse All"
                className="h-24 px-6 text-[10px] text-secondary hover:text-primary rounded border border-line bg-canvas flex items-center gap-3 hover:bg-subtle transition-colors"
              >
                <Minimize2 className="size-11" />
                <span>Collapse</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => void copyAllJson()}
            title="Copy entire JSON formatted"
            className="h-24 px-6 text-[10px] font-medium text-primary rounded border border-line bg-canvas flex items-center gap-3 hover:bg-subtle shadow-xs transition-colors"
          >
            {copiedAll ? (
              <>
                <Check className="size-11 text-emerald-500" />
                <span className="text-emerald-500 font-mono">Copied!</span>
              </>
            ) : (
              <>
                <Copy className="size-11 text-secondary" />
                <span>Copy JSON</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Main View Area */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {normalizedFilter && currentSearch?.truncated && !isSearchPending && (
          <div className="border-b border-line px-12 py-5 text-caption text-secondary">
            Showing the first {MAX_VISIBLE_JSON_SEARCH_MATCHES.toLocaleString()} matches. Refine
            your search to see other results.
          </div>
        )}
        {searchError ? (
          <div role="alert" className="p-16 text-center text-caption text-error">
            {searchError}
          </div>
        ) : normalizedFilter &&
          !isSearchPending &&
          currentSearch?.query === normalizedFilter &&
          currentSearch.matchCount === 0 ? (
          <div role="status" className="p-16 text-center text-caption text-secondary">
            No matches found.
          </div>
        ) : viewMode === "tree" ? (
          isArray && data.length > 25 ? (
            /* Virtualized Infinite View for Large Arrays */
            <VirtualizedJsonArrayView
              items={data}
              query={displayedQuery}
              matchingPaths={matchingPaths}
              matchingChildrenByPath={matchingChildrenByPath}
              matchingArrayIndices={matchingArrayIndices}
            />
          ) : (
            /* Interactive Collapsible Colorful Tree */
            <OverlayScrollArea className="flex-1" nativeScrollbars>
              <div
                className="min-w-max p-8 text-[12px] leading-relaxed select-text font-mono"
                style={{ fontFamily: GEIST_MONO_STACK }}
              >
                <JsonTreeNode
                  value={data}
                  depth={0}
                  query={displayedQuery}
                  matchingPaths={matchingPaths}
                  matchingChildrenByPath={matchingChildrenByPath}
                  currentPath="$"
                  expandedPaths={expandedPaths}
                  onTogglePath={togglePath}
                />
              </div>
            </OverlayScrollArea>
          )
        ) : viewMode === "table" ? (
          <JsonTableView
            data={data}
            query={displayedQuery}
            matchingPaths={matchingPaths}
            matchingChildrenByPath={matchingChildrenByPath}
            matchingArrayIndices={matchingArrayIndices}
          />
        ) : (
          <SyntaxHighlightedJson text={formattedRaw} query={displayedQuery} />
        )}
      </div>
    </div>
  );
}
