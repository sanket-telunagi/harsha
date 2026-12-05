import {
  Activity,
  ArrowDown,
  ArrowUp,
  Braces,
  ChevronRight,
  Code,
  Columns,
  Database,
  FileCode2,
  FileText,
  FolderTree,
  Grid,
  Layers,
  Play,
  Plus,
  Rows,
  ScrollText,
  Search,
  Send,
  Sliders,
  Table,
  Trash2,
} from "lucide-react";
import type React from "react";
import { useMemo, useState } from "react";
import type { ContainerType, LayoutNode } from "../ast";
import { BUILTIN_WIDGET_CATALOG } from "../registry";

export interface WidgetPaletteProps {
  onAddContainer: (type: ContainerType) => void;
  onAddWidget: (widgetId: string) => void;
  rootNode: LayoutNode;
  selectedNodeId: string | null;
  onSelectNode: (id: string) => void;
  onDeleteNode: (id: string) => void;
  onMoveNode?: (id: string, direction: "up" | "down") => void;
}

const CONTAINER_ITEMS: Array<{
  type: ContainerType;
  name: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { type: "stack", name: "Stack", description: "Flexbox row or column", icon: Rows },
  { type: "grid", name: "Grid", description: "Multi-column responsive grid", icon: Grid },
  { type: "split", name: "Split Pane", description: "Resizable two-column layout", icon: Columns },
  { type: "tabs", name: "Tabs", description: "Tabbed switchable panels", icon: Layers },
];

const WIDGET_ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  "core.sql-runner": Database,
  "core.http-requester": Send,
  "core.metric-sparkline": Activity,
  "core.connector.action-button": Play,
  "core.connector.data-table": Table,
  "core.connector.stream-view": ScrollText,
  "core.connector.html-sandbox": Code,
  "core.ui.filter-bar": Sliders,
  "core.ui.stat-card": Activity,
  "core.ui.markdown": FileText,
  "core.ui.json-viewer": Braces,
  "core.marimo-app": FileCode2,
};

const PALETTE_CATEGORIES = [
  { id: "all", label: "All" },
  { id: "ui", label: "UI" },
  { id: "connector", label: "Connectors" },
  { id: "notebook", label: "Marimo" },
  { id: "database", label: "Data" },
] as const;

function TreeItem({
  node,
  selectedId,
  onSelect,
  onDelete,
  onMove,
  depth = 0,
  index = 0,
  siblingCount = 1,
}: {
  node: LayoutNode;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  onMove?: (id: string, direction: "up" | "down") => void;
  depth?: number;
  index?: number;
  siblingCount?: number;
}) {
  const isSelected = selectedId === node.id;
  const isContainer = node.type === "container";

  return (
    <div className="flex flex-col">
      <div
        onClick={() => onSelect(node.id)}
        style={{ paddingLeft: `${depth * 12 + 8}px` }}
        className={`group flex items-center justify-between py-6 pr-8 rounded-md text-xs transition cursor-pointer ${
          isSelected
            ? "bg-primary/10 text-primary font-semibold"
            : "hover:bg-muted/60 text-muted-foreground hover:text-foreground"
        }`}
      >
        <div className="flex items-center gap-6 truncate">
          <ChevronRight
            className={`size-10 transition-transform ${isContainer ? "text-primary" : "text-muted-foreground/40"}`}
          />
          <span className="truncate">
            {node.title || (isContainer ? `${node.containerType} container` : node.widgetId)}
          </span>
        </div>

        {depth > 0 && (
          <div className="flex items-center gap-2 opacity-0 group-hover:opacity-100 transition">
            {onMove && index > 0 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onMove(node.id, "up");
                }}
                title="Move up"
                className="p-2 text-muted-foreground hover:text-foreground"
              >
                <ArrowUp className="size-11" />
              </button>
            )}
            {onMove && index < siblingCount - 1 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onMove(node.id, "down");
                }}
                title="Move down"
                className="p-2 text-muted-foreground hover:text-foreground"
              >
                <ArrowDown className="size-11" />
              </button>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDelete(node.id);
              }}
              title="Delete block"
              className="p-2 text-muted-foreground hover:text-destructive transition"
            >
              <Trash2 className="size-12" />
            </button>
          </div>
        )}
      </div>

      {isContainer &&
        node.children &&
        node.children.map((child, idx) => (
          <TreeItem
            key={child.id}
            node={child}
            selectedId={selectedId}
            onSelect={onSelect}
            onDelete={onDelete}
            onMove={onMove}
            depth={depth + 1}
            index={idx}
            siblingCount={node.children.length}
          />
        ))}
    </div>
  );
}

export function WidgetPalette({
  onAddContainer,
  onAddWidget,
  rootNode,
  selectedNodeId,
  onSelectNode,
  onDeleteNode,
  onMoveNode,
}: WidgetPaletteProps) {
  const [category, setCategory] = useState<string>("all");
  const [search, setSearch] = useState("");

  const filteredWidgets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return BUILTIN_WIDGET_CATALOG.filter((w) => {
      if (category !== "all") {
        if (category === "database") {
          if (!["database", "api", "monitoring", "utility"].includes(w.category)) return false;
        } else if (w.category !== category) {
          return false;
        }
      }
      if (q) {
        return (
          w.name.toLowerCase().includes(q) ||
          w.description.toLowerCase().includes(q) ||
          w.widgetId.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [category, search]);

  return (
    <div
      data-testid="widget-palette"
      className="w-236 shrink-0 border-r border-border bg-card flex flex-col h-full overflow-hidden"
    >
      <div className="px-14 py-12 border-b border-border/80">
        <h3 className="font-semibold text-[11px] tracking-wider uppercase text-muted-foreground">
          Palette &amp; Tree
        </h3>
      </div>

      <div className="flex-1 overflow-y-auto p-12 flex flex-col gap-16">
        {/* Layout Containers Section */}
        <div>
          <span className="text-[11px] font-medium text-muted-foreground px-4 block mb-6">
            Containers
          </span>
          <div className="grid grid-cols-2 gap-6">
            {CONTAINER_ITEMS.map((c) => {
              const IconComp = c.icon;
              return (
                <button
                  key={c.type}
                  type="button"
                  onClick={() => onAddContainer(c.type)}
                  data-testid={`palette-add-${c.type}`}
                  className="flex flex-col items-center justify-center p-10 rounded-lg border border-border bg-background hover:border-line-selected hover:bg-subtle/60 transition text-center group cursor-pointer"
                >
                  <IconComp className="size-15 text-muted-foreground group-hover:text-foreground mb-4" />
                  <span className="text-[11px] font-medium text-foreground">{c.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Built-in Widgets Section */}
        <div className="flex flex-col gap-8">
          <span className="text-[11px] font-medium text-muted-foreground px-4 block">Widgets</span>

          <div className="relative">
            <Search className="size-12 text-muted-foreground absolute left-8 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter widgets..."
              className="w-full h-28 pl-26 pr-8 text-xs rounded-md border border-input bg-background focus:outline-none focus:ring-1 focus:ring-ring"
            />
          </div>

          <div className="flex flex-wrap gap-4">
            {PALETTE_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategory(cat.id)}
                className={`px-8 py-3 rounded-md text-[11px] font-medium border transition cursor-pointer ${
                  category === cat.id
                    ? "border-accent-primary bg-accent-soft text-accent-primary"
                    : "border-border bg-background text-muted-foreground hover:text-foreground"
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-6">
            {filteredWidgets.map((w) => {
              const IconComp = WIDGET_ICON_MAP[w.widgetId] || Database;
              return (
                <button
                  key={w.widgetId}
                  type="button"
                  onClick={() => onAddWidget(w.widgetId)}
                  data-testid={`palette-add-${w.widgetId}`}
                  className="flex items-center justify-between p-8 rounded-lg border border-border bg-background hover:border-line-selected hover:bg-subtle/60 transition group text-left cursor-pointer"
                >
                  <div className="flex items-center gap-8 truncate">
                    <IconComp className="size-15 text-foreground shrink-0" />
                    <div className="truncate">
                      <div className="text-xs font-medium text-foreground truncate">{w.name}</div>
                      <div className="text-[11px] text-muted-foreground truncate">{w.category}</div>
                    </div>
                  </div>
                  <Plus className="size-13 text-muted-foreground group-hover:text-foreground shrink-0 ml-4" />
                </button>
              );
            })}
          </div>
        </div>

        {/* AST Structure Tree */}
        <div className="pt-12 border-t border-border/80">
          <div className="flex items-center gap-6 px-6 mb-8 text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
            <FolderTree className="size-12" />
            <span>Layout Tree</span>
          </div>
          <div className="flex flex-col gap-2">
            <TreeItem
              node={rootNode}
              selectedId={selectedNodeId}
              onSelect={onSelectNode}
              onDelete={onDeleteNode}
              onMove={onMoveNode}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

export default WidgetPalette;
