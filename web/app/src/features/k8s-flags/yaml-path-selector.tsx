import {
  ChevronDown,
  ChevronRight,
  Flag,
  FolderTree,
  Pin,
  Search,
  ToggleLeft,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  type ParsedConfigData,
  toBooleanState,
  type YamlNodeKind,
  type YamlTreeNode,
} from "./yaml-engine";

export interface YamlPathSelectorProps {
  parsed: ParsedConfigData;
  selectedPath: string;
  pinnedPaths: string[];
  onSelectNode: (node: YamlTreeNode) => void;
  onTogglePin: (node: YamlTreeNode) => void;
}

function filterTree(nodes: YamlTreeNode[], query: string, flagsOnly: boolean): YamlTreeNode[] {
  const q = query.trim().toLowerCase();
  const walk = (list: YamlTreeNode[]): YamlTreeNode[] => {
    const out: YamlTreeNode[] = [];
    for (const node of list) {
      const children = walk(node.children);
      const matchesText =
        !q ||
        node.key.toLowerCase().includes(q) ||
        node.path.toLowerCase().includes(q) ||
        node.preview.toLowerCase().includes(q);
      const matchesFlag = !flagsOnly || node.isFlagLike;

      if (node.kind === "object" || node.kind === "array") {
        if (children.length > 0 || (matchesText && !flagsOnly)) {
          out.push({ ...node, children });
        }
      } else if (matchesText && matchesFlag) {
        out.push(node);
      }
    }
    return out;
  };
  return walk(nodes);
}

function collectExpandableIds(nodes: YamlTreeNode[], maxAutoDepth = 2): Set<string> {
  const ids = new Set<string>();
  const walk = (list: YamlTreeNode[], depth: number) => {
    for (const n of list) {
      if ((n.kind === "object" || n.kind === "array") && depth < maxAutoDepth) {
        ids.add(n.id);
      }
      if (n.children.length > 0) walk(n.children, depth + 1);
    }
  };
  walk(nodes, 0);
  return ids;
}

function KindBadge({ kind, value }: { kind: YamlNodeKind; value: unknown }) {
  const boolVal = toBooleanState(value);
  if (kind === "boolean" || (kind === "string" && boolVal !== null)) {
    return (
      <span
        className={`px-6 py-1 rounded-full text-[10px] font-mono font-semibold border shrink-0 ${
          boolVal
            ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border-emerald-500/30"
            : "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/25"
        }`}
      >
        {String(value)}
      </span>
    );
  }
  if (kind === "object" || kind === "array") {
    return (
      <span className="px-5 py-1 rounded text-[10px] font-mono bg-subtle text-muted-foreground shrink-0">
        {String(value)}
      </span>
    );
  }
  return (
    <span className="px-6 py-1 rounded text-[10px] font-mono bg-muted/60 text-foreground/80 max-w-180 truncate shrink-0">
      {kind === "null" ? "null" : String(value)}
    </span>
  );
}

export function YamlPathSelector({
  parsed,
  selectedPath,
  pinnedPaths,
  onSelectNode,
  onTogglePin,
}: YamlPathSelectorProps) {
  const [search, setSearch] = useState("");
  const [flagsOnly, setFlagsOnly] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() =>
    collectExpandableIds(parsed.nodes, 2),
  );

  // Sync default expansion when parsed tree changes root structure
  const autoExpanded = useMemo(() => collectExpandableIds(parsed.nodes, 2), [parsed.nodes]);
  const visibleNodes = useMemo(
    () => filterTree(parsed.nodes, search, flagsOnly),
    [parsed.nodes, search, flagsOnly],
  );
  const forceExpandAll = Boolean(search.trim() || flagsOnly);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev.size > 0 ? prev : autoExpanded);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const expandAll = () => {
    setExpandedIds(collectExpandableIds(parsed.nodes, 32));
  };

  const collapseAll = () => {
    setExpandedIds(new Set(["__none__"]));
  };

  const isExpanded = (id: string) => {
    if (forceExpandAll) return true;
    if (expandedIds.size === 0) return autoExpanded.has(id);
    return expandedIds.has(id);
  };

  const renderNodes = (nodes: YamlTreeNode[], depth: number) =>
    nodes.map((node) => {
      const isContainer = node.kind === "object" || node.kind === "array";
      const expanded = isContainer && isExpanded(node.id);
      const isSelected = node.path === selectedPath;
      const isPinned = pinnedPaths.includes(node.path);

      return (
        <div key={node.id}>
          <div
            onClick={() => {
              if (isContainer) toggleExpand(node.id);
              onSelectNode(node);
            }}
            data-testid={`yaml-node-${node.path || node.key}`}
            style={{ paddingLeft: `${8 + depth * 14}px` }}
            className={`group flex items-center justify-between gap-6 pr-8 py-4 rounded-md text-xs cursor-pointer transition ${
              isSelected
                ? "bg-primary/12 text-foreground ring-1 ring-primary/35"
                : "hover:bg-muted/60 text-foreground"
            }`}
          >
            <div className="flex items-center gap-5 min-w-0 flex-1">
              {isContainer ? (
                <span className="size-14 flex items-center justify-center text-muted-foreground shrink-0">
                  {expanded ? (
                    <ChevronDown className="size-12" />
                  ) : (
                    <ChevronRight className="size-12" />
                  )}
                </span>
              ) : (
                <span className="size-14 flex items-center justify-center shrink-0">
                  {node.isFlagLike ? (
                    <Flag className="size-10 text-amber-500" />
                  ) : (
                    <span className="size-4 rounded-full bg-muted-foreground/40" />
                  )}
                </span>
              )}

              <span className="font-mono font-medium truncate">{node.key}</span>

              {node.comment && (
                <span
                  className="text-[10px] text-muted-foreground/80 truncate hidden sm:inline"
                  title={node.comment}
                >
                  # {node.comment}
                </span>
              )}
            </div>

            <div className="flex items-center gap-6 shrink-0">
              <KindBadge kind={node.kind} value={node.value} />
              {!isContainer && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onTogglePin(node);
                  }}
                  title={isPinned ? "Remove from watchlist" : "Pin flag to watchlist"}
                  data-testid={`yaml-pin-${node.path || node.key}`}
                  className={`size-20 rounded flex items-center justify-center transition cursor-pointer ${
                    isPinned
                      ? "text-amber-500 bg-amber-500/10"
                      : "opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-foreground hover:bg-muted"
                  }`}
                >
                  <Pin className="size-11" />
                </button>
              )}
            </div>
          </div>

          {isContainer && expanded && node.children.length > 0 && (
            <div className="border-l border-border/50 ml-14">
              {renderNodes(node.children, depth + 1)}
            </div>
          )}
        </div>
      );
    });

  return (
    <div
      data-testid="k8s-yaml-path-selector"
      className="flex flex-col border border-border rounded-lg bg-card overflow-hidden flex-1 min-h-0"
    >
      {/* Toolbar */}
      <div className="p-8 border-b border-border/60 bg-canvas/60 flex flex-wrap items-center gap-6">
        <div className="relative flex-1 min-w-160">
          <Search className="size-12 absolute left-8 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter YAML path, key, or value..."
            data-testid="k8s-yaml-search-input"
            className="w-full h-28 pl-26 pr-22 rounded border border-input bg-background text-xs font-mono focus:outline-none focus:ring-1 focus:ring-ring"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="absolute right-6 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="size-11" />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => setFlagsOnly((prev) => !prev)}
          data-testid="k8s-yaml-flags-only-btn"
          className={`h-28 px-8 rounded border text-[11px] font-medium inline-flex items-center gap-4 transition cursor-pointer ${
            flagsOnly
              ? "bg-amber-500/15 border-amber-500/40 text-amber-700 dark:text-amber-300"
              : "bg-background border-border text-muted-foreground hover:text-foreground"
          }`}
          title="Show boolean and flag-like entries"
        >
          <ToggleLeft className="size-12" />
          Flags Only
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={expandAll}
            className="h-28 px-7 rounded border border-border bg-background hover:bg-muted text-[11px] text-muted-foreground hover:text-foreground transition cursor-pointer"
          >
            Expand
          </button>
          <button
            type="button"
            onClick={collapseAll}
            className="h-28 px-7 rounded border border-border bg-background hover:bg-muted text-[11px] text-muted-foreground hover:text-foreground transition cursor-pointer"
          >
            Collapse
          </button>
        </div>
      </div>

      {/* Tree Content */}
      <div className="flex-1 overflow-y-auto p-6 min-h-180 max-h-380">
        {parsed.error ? (
          <div className="p-12 rounded-md bg-destructive/10 border border-destructive/20 text-xs text-destructive font-mono">
            YAML Parse Error: {parsed.error}
          </div>
        ) : visibleNodes.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-36 text-center text-xs text-muted-foreground gap-6">
            <FolderTree className="size-18 opacity-40" />
            <span>
              {parsed.nodes.length === 0
                ? "Select a ConfigMap and key to browse YAML paths."
                : "No YAML paths match the current filter."}
            </span>
          </div>
        ) : (
          renderNodes(visibleNodes, 0)
        )}
      </div>

      <div className="px-10 py-5 border-t border-border/60 bg-canvas/40 flex items-center justify-between text-[10px] text-muted-foreground font-mono">
        <span>
          Format: <strong className="text-foreground uppercase">{parsed.format}</strong>
        </span>
        <span>{parsed.leafCount} selectable leaves</span>
      </div>
    </div>
  );
}
