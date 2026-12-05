import { Check, ChevronDown, ChevronRight, Copy } from "lucide-react";
import { useMemo, useState } from "react";
import { GEIST_MONO_STACK } from "@/lib/fonts";
import { copyToClipboard } from "./copy-formatters";
import { OverlayScrollArea } from "./overlay-scroll-area";
import { HighlightedText } from "./results-utils";

const KEY_CLASS = "text-[#881391] dark:text-[#c084fc]";

function containsQuery(value: unknown, q: string): boolean {
  if (!q) return false;
  if (value === null || typeof value !== "object") return String(value).toLowerCase().includes(q);
  if (Array.isArray(value)) return value.some((item) => containsQuery(item, q));
  return Object.entries(value).some(
    ([key, child]) => key.toLowerCase().includes(q) || containsQuery(child, q),
  );
}

function PrimitiveValue({ value, query }: { value: unknown; query: string }) {
  if (value === null || value === undefined) {
    return <span className="italic text-placeholder">null</span>;
  }
  if (typeof value === "boolean") {
    return (
      <span className="text-[#7c3aed] dark:text-[#a78bfa]">
        <HighlightedText text={String(value)} query={query} />
      </span>
    );
  }
  if (typeof value === "number") {
    return (
      <span className="tabular-nums text-[#2563eb] dark:text-[#60a5fa]">
        <HighlightedText text={String(value)} query={query} />
      </span>
    );
  }
  return (
    <span className="break-all text-[#047857] dark:text-[#6ee7b7]">
      &quot;
      <HighlightedText text={String(value)} query={query} />
      &quot;
    </span>
  );
}

export function JsonTreeNode({
  label,
  value,
  depth,
  query,
  currentPath = "$",
  onCopyPath,
}: {
  label?: string;
  value: unknown;
  depth: number;
  query: string;
  currentPath?: string;
  onCopyPath?: (path: string) => void;
}) {
  const q = query.trim().toLowerCase();
  const hasMatch = q ? containsQuery(value, q) : false;
  const [open, setOpen] = useState(depth < 2 || hasMatch);
  const [copiedPath, setCopiedPath] = useState(false);

  const indent = depth * 14;
  const isArray = Array.isArray(value);
  const isObject = value !== null && typeof value === "object";

  const handleCopyPath = (e: React.MouseEvent) => {
    e.stopPropagation();
    void copyToClipboard(currentPath);
    setCopiedPath(true);
    setTimeout(() => setCopiedPath(false), 1200);
    onCopyPath?.(currentPath);
  };

  if (!isObject) {
    return (
      <div
        className="group/leaf flex items-baseline gap-6 py-1 pr-12 hover:bg-subtle/40 rounded transition-colors"
        style={{ paddingLeft: indent + 20 }}
      >
        {label !== undefined ? (
          <span className={`shrink-0 font-medium ${KEY_CLASS}`}>
            <HighlightedText text={label} query={query} />:
          </span>
        ) : null}
        <PrimitiveValue value={value} query={query} />

        {/* 1-click JSONPath copy */}
        <button
          type="button"
          onClick={handleCopyPath}
          title={`Copy JSONPath: ${currentPath}`}
          className="ml-auto inline-flex items-center gap-2 rounded px-4 py-1 text-[10px] text-secondary/40 opacity-0 group-hover/leaf:opacity-100 hover:bg-subtle hover:text-primary transition-opacity"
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
      </div>
    );
  }

  const entries: Array<[string, unknown]> = isArray
    ? (value as unknown[]).map((item, index) => [String(index), item])
    : Object.entries(value as Record<string, unknown>);
  const summary = isArray ? `Array[${entries.length}]` : `{${entries.length}}`;

  return (
    <div className="group/branch">
      <div
        onClick={() => setOpen((current) => !current)}
        className="flex w-full cursor-pointer items-center justify-between py-1 pr-8 text-left hover:bg-subtle/50 rounded transition-colors"
        style={{ paddingLeft: indent + 4 }}
      >
        <div className="flex items-center gap-4 min-w-0">
          {open ? (
            <ChevronDown className="size-13 shrink-0 text-secondary" aria-hidden />
          ) : (
            <ChevronRight className="size-13 shrink-0 text-secondary" aria-hidden />
          )}
          {label !== undefined ? (
            <span className={`font-medium ${KEY_CLASS}`}>
              <HighlightedText text={label} query={query} />:
            </span>
          ) : null}
          <span className="text-secondary text-[11px]">{summary}</span>
        </div>

        {/* JSONPath breadcrumb copy */}
        <button
          type="button"
          onClick={handleCopyPath}
          title={`Copy JSONPath: ${currentPath}`}
          className="inline-flex items-center gap-2 rounded px-4 py-1 text-[10px] text-secondary/40 opacity-0 group-hover/branch:opacity-100 hover:bg-subtle hover:text-primary transition-opacity"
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
      </div>

      {open
        ? entries.map(([key, child]) => {
            const nextPath = isArray
              ? `${currentPath}[${key}]`
              : /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key)
                ? `${currentPath}.${key}`
                : `${currentPath}["${key.replace(/"/g, '\\"')}"]`;

            return (
              <JsonTreeNode
                key={key}
                label={key}
                value={child}
                depth={depth + 1}
                query={query}
                currentPath={nextPath}
                onCopyPath={onCopyPath}
              />
            );
          })
        : null}
    </div>
  );
}

export function JsonTreeView({
  data,
  query = "",
  className = "",
  onCopyPath,
}: {
  data: unknown;
  query?: string;
  className?: string;
  onCopyPath?: (path: string) => void;
}) {
  return (
    <OverlayScrollArea className={`flex-1 ${className}`} nativeScrollbars>
      <div
        className="min-w-max py-6 px-4 text-[12px] leading-relaxed select-text"
        style={{ fontFamily: GEIST_MONO_STACK }}
      >
        <JsonTreeNode
          key={query}
          value={data}
          depth={0}
          query={query}
          currentPath="$"
          onCopyPath={onCopyPath}
        />
      </div>
    </OverlayScrollArea>
  );
}
