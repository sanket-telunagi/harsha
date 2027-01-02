import { Separator } from "@/components/ui/separator";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Calendar,
  ChevronDown,
  Copy,
  Download,
  FileText,
  Kanban,
  LayoutGrid,
  List,
  MoreHorizontal,
  Plus,
  Search,
  Settings2,
  Sparkles,
  Table2,
  Trash2,
  X,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  UiSdkMenu,
  UiSdkMenuContent,
  UiSdkMenuItem,
  UiSdkMenuLabel,
  UiSdkMenuSeparator,
  UiSdkMenuTrigger,
} from "@/components/ui-sdk/menu";
import {
  UiSdkPopover,
  UiSdkPopoverContent,
  UiSdkPopoverTrigger,
} from "@/components/ui-sdk/popover";
import { UiSdkSwitch } from "@/components/ui-sdk/switch";
import {
  UiSdkTabs,
  UiSdkTabsIndicator,
  UiSdkTabsList,
  UiSdkTabsTab,
} from "@/components/ui-sdk/tabs";
import { cn } from "@/lib/utils";
import type { SequenceSpec } from "../sequences-api";
import type {
  TableFilter,
  TableSort,
  TableView,
  UserTable,
  ViewLayoutType,
} from "../types";
import { FilterBuilder } from "./filter-builder";
import { PropertyTypeIcon } from "./property-icons";

export interface TableToolbarProps {
  table: UserTable;
  activeView: TableView;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  filters: TableFilter[];
  onFiltersChange: (filters: TableFilter[]) => void;
  sorts: TableSort[];
  onSortsChange: (sorts: TableSort[]) => void;
  hiddenColumnIds: string[];
  onHiddenColumnsChange: (hidden: string[]) => void;
  wrapCells: boolean;
  onToggleWrapCells: () => void;
  verticalLines: boolean;
  onToggleVerticalLines: () => void;
  onUpdateView: (patch: Partial<TableView>) => void;
  onSelectView: (viewId: string) => void;
  onCreateView: (name: string, layout: ViewLayoutType) => void;
  onDeleteView: (viewId: string) => void;
  onAddRow: () => void;
  onBatchGenerateSequenceRows?: (sequenceName: string, count: number) => void;
  onAddColumn: () => void;
  onOpenExport: () => void;
  onDuplicateTable: () => void;
  onDeleteTable: () => void;
  sequences?: SequenceSpec[];
  headerLeft?: ReactNode;
  headerRight?: ReactNode;
}

export function getViewLayoutIcon(layout?: ViewLayoutType) {
  switch (layout) {
    case "board":
      return <Kanban className="size-13 shrink-0" />;
    case "gallery":
      return <LayoutGrid className="size-13 shrink-0" />;
    case "list":
      return <List className="size-13 shrink-0" />;
    case "calendar":
      return <Calendar className="size-13 shrink-0" />;
    case "page":
      return <FileText className="size-13 shrink-0" />;
    default:
      return <Table2 className="size-13 shrink-0" />;
  }
}

const VIEW_LAYOUTS: { id: ViewLayoutType; label: string; desc: string }[] = [
  { id: "table", label: "Table", desc: "Spreadsheet grid with calculations" },
  { id: "board", label: "Board", desc: "Kanban cards grouped by status" },
  { id: "gallery", label: "Gallery", desc: "Visual cards with covers & tags" },
  { id: "list", label: "List", desc: "Minimal compact rows" },
  { id: "calendar", label: "Calendar", desc: "Month grid by date property" },
  { id: "page", label: "Page & Blocks", desc: "Full Notion slash-command doc" },
];

export function TableToolbar({
  table,
  activeView,
  searchQuery,
  onSearchChange,
  filters,
  onFiltersChange,
  sorts,
  onSortsChange,
  hiddenColumnIds,
  onHiddenColumnsChange,
  wrapCells,
  onToggleWrapCells,
  verticalLines,
  onToggleVerticalLines,
  onUpdateView,
  onSelectView,
  onCreateView,
  onDeleteView,
  onAddRow,
  onBatchGenerateSequenceRows,
  onAddColumn,
  onOpenExport,
  onDuplicateTable,
  onDeleteTable,
  sequences = [],
  headerLeft,
  headerRight,
}: TableToolbarProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [newViewOpen, setNewViewOpen] = useState(false);
  const [newViewName, setNewViewName] = useState("");
  const [newViewLayout, setNewViewLayout] = useState<ViewLayoutType>("board");
  const [batchCount, setBatchCount] = useState(5);

  const views =
    table.views && table.views.length > 0
      ? table.views
      : [{ id: "view_default", name: "All Items", type: "table" as const, filters: [], sorts: [], hiddenColumnIds: [] }];

  const currentViewId = activeView.id;
  const activeLayout = activeView.type ?? "table";
  const groupableCols = table.columns.filter(
    (c) => c.type === "status" || c.type === "select" || c.type === "multiSelect" || c.type === "checkbox",
  );
  const dateCols = table.columns.filter((c) => c.type === "date");
  const seqCols = table.columns.filter((c) => c.type === "sequence" && c.config?.sequenceName);

  const handleCreateView = () => {
    const label = newViewName.trim() || VIEW_LAYOUTS.find((l) => l.id === newViewLayout)?.label || "View";
    onCreateView(label, newViewLayout);
    setNewViewName("");
    setNewViewOpen(false);
  };

  return (
    <div className="flex h-40 shrink-0 flex-nowrap items-center justify-between gap-8 border-b border-[var(--notion-border,var(--color-line))] bg-canvas px-12 select-none">
      {/* Left: Navigation Slot + View Switcher Tabs */}
      <div className="flex min-w-0 flex-1 items-center gap-6 overflow-x-auto scrollbar-none">
        {headerLeft}
        {headerLeft && <span className="h-16 w-px shrink-0 bg-line/80" />}
        <UiSdkTabs
          value={currentViewId}
          onValueChange={(viewId) => {
            if (viewId !== null) onSelectView(viewId);
          }}
        >
          <UiSdkTabsList className="relative flex items-center gap-2">
            {views.map((v) => {
              const isActive = v.id === currentViewId;
              return (
                <UiSdkTabsTab
                  key={v.id}
                  value={v.id}
                  className={cn(
                    "relative z-10 inline-flex h-26 items-center gap-4 px-7 text-[12px] font-medium transition-colors whitespace-nowrap cursor-pointer rounded-md",
                    isActive ? "text-primary font-semibold" : "text-secondary hover:text-primary",
                  )}
                >
                  {getViewLayoutIcon(v.type)}
                  <span>{v.name}</span>
                </UiSdkTabsTab>
              );
            })}
            <UiSdkTabsIndicator className="pointer-events-none absolute -bottom-px left-[var(--active-tab-left)] h-[2px] w-[var(--active-tab-width)] rounded-full bg-primary transition-[left,width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] data-[activation-direction=none]:transition-none motion-reduce:transition-none" />
          </UiSdkTabsList>
        </UiSdkTabs>

        {/* Add New View Popover */}
        <UiSdkPopover open={newViewOpen} onOpenChange={setNewViewOpen}>
          <UiSdkPopoverTrigger
            aria-label="Add view"
            className="inline-flex size-26 items-center justify-center rounded-md text-secondary hover:bg-[var(--notion-hover)] hover:text-primary cursor-pointer"
            title="Add view"
          >
            <Plus className="size-13" />
          </UiSdkPopoverTrigger>
          <UiSdkPopoverContent align="start" className="w-[300px] p-12 bg-popover">
            <div className="mb-8 text-caption font-semibold text-primary">Add View</div>
            <input
              type="text"
              value={newViewName}
              onChange={(e) => setNewViewName(e.target.value)}
              placeholder="View name (e.g. Sprint Board)"
              className="mb-10 h-30 w-full rounded-md border border-line bg-canvas px-8 text-caption text-primary outline-none focus:border-[#2383e2]"
            />
            <div className="grid grid-cols-2 gap-6 mb-10">
              {VIEW_LAYOUTS.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => setNewViewLayout(l.id)}
                  className={cn(
                    "flex flex-col gap-2 rounded-lg border p-8 text-left transition-[color,background-color,border-color,opacity,transform] cursor-pointer",
                    newViewLayout === l.id
                      ? "border-[#2383e2] bg-[#2383e2]/10"
                      : "border-line hover:bg-subtle/60",
                  )}
                >
                  <div className="flex items-center gap-5 text-caption font-semibold text-primary">
                    {getViewLayoutIcon(l.id)}
                    <span>{l.label}</span>
                  </div>
                  <span className="text-[11px] text-secondary leading-tight">{l.desc}</span>
                </button>
              ))}
            </div>
            <div className="flex items-center justify-between gap-6">
              {views.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    onDeleteView(currentViewId);
                    setNewViewOpen(false);
                  }}
                  className="text-eyebrow text-destructive hover:underline cursor-pointer"
                >
                  Delete current view
                </button>
              )}
              <Button size="xs" onClick={handleCreateView} className="ml-auto bg-[#2383e2] text-white">
                Create View
              </Button>
            </div>
          </UiSdkPopoverContent>
        </UiSdkPopover>
      </div>

      {/* Right: Notion Database Controls Toolbar */}
      <div
        role="toolbar"
        aria-label="Database view controls"
        className="flex items-center gap-4 shrink-0"
      >
        {/* Filter */}
        {activeLayout !== "page" && (
          <FilterBuilder columns={table.columns} filters={filters} onChange={onFiltersChange} />
        )}

        {/* Sort */}
        {activeLayout !== "page" && (
          <UiSdkPopover>
            <UiSdkPopoverTrigger
              className={cn(
                "inline-flex h-26 items-center gap-5 rounded-md px-8 text-[12px] font-medium transition-colors cursor-pointer",
                sorts.length > 0
                  ? "bg-[#2383e2]/12 text-[#2383e2]"
                  : "text-secondary hover:bg-[var(--notion-hover)] hover:text-primary",
              )}
            >
              <ArrowUpDown className="size-13" />
              <span>Sort</span>
              {sorts.length > 0 && (
                <span className="rounded-full bg-[#2383e2] px-5 py-0.5 text-[11px] font-semibold text-white">
                  {sorts.length}
                </span>
              )}
            </UiSdkPopoverTrigger>
            <UiSdkPopoverContent align="end" className="w-[260px] p-10 bg-popover">
              <div className="mb-8 flex items-center justify-between">
                <span className="text-caption font-semibold text-primary">Sort By</span>
                {sorts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onSortsChange([])}
                    className="text-eyebrow text-secondary hover:text-destructive cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
              <div className="flex flex-col gap-4 max-h-[240px] overflow-y-auto">
                {table.columns.map((c) => {
                  const active = sorts.find((s) => s.columnId === c.id);
                  return (
                    <div
                      key={c.id}
                      className="flex items-center justify-between gap-6 rounded-md px-6 py-4 hover:bg-subtle/60"
                    >
                      <div className="flex items-center gap-5 min-w-0">
                        <PropertyTypeIcon type={c.type} className="size-12 text-secondary shrink-0" />
                        <span className="truncate text-caption text-primary">{c.name}</span>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <button
                          type="button"
                          onClick={() => onSortsChange([{ columnId: c.id, direction: "asc" }])}
                          className={cn(
                            "rounded px-5 py-2 text-[11px] font-medium cursor-pointer",
                            active?.direction === "asc"
                              ? "bg-[#2383e2] text-white"
                              : "bg-subtle text-secondary hover:text-primary",
                          )}
                        >
                          <ArrowUp className="size-11" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onSortsChange([{ columnId: c.id, direction: "desc" }])}
                          className={cn(
                            "rounded px-5 py-2 text-[11px] font-medium cursor-pointer",
                            active?.direction === "desc"
                              ? "bg-[#2383e2] text-white"
                              : "bg-subtle text-secondary hover:text-primary",
                          )}
                        >
                          <ArrowDown className="size-11" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </UiSdkPopoverContent>
          </UiSdkPopover>
        )}

        {/* Group By (for Board view) */}
        {activeLayout === "board" && groupableCols.length > 0 && (
          <UiSdkMenu>
            <UiSdkMenuTrigger className="inline-flex h-26 items-center gap-5 rounded-md px-8 text-[12px] font-medium text-secondary hover:bg-[var(--notion-hover)] hover:text-primary cursor-pointer">
              <span>Group</span>
              <ChevronDown className="size-11" />
            </UiSdkMenuTrigger>
            <UiSdkMenuContent align="end" className="w-[190px]">
              <UiSdkMenuLabel>Group Board By</UiSdkMenuLabel>
              {groupableCols.map((c) => (
                <UiSdkMenuItem
                  key={c.id}
                  onSelect={() => onUpdateView({ groupByColumnId: c.id })}
                  className="text-caption py-5"
                >
                  <PropertyTypeIcon type={c.type} className="size-12 text-secondary" />
                  <span className="flex-1 truncate">{c.name}</span>
                </UiSdkMenuItem>
              ))}
            </UiSdkMenuContent>
          </UiSdkMenu>
        )}

        {/* Search */}
        {activeLayout !== "page" &&
          (searchOpen ? (
            <div className="relative flex items-center">
              <Search className="pointer-events-none absolute left-8 size-12 text-secondary" />
              <input
                type="text"
                autoFocus
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Type to search..."
                className="h-26 w-[170px] rounded-md border border-line bg-canvas pl-24 pr-22 text-[12px] text-primary placeholder:text-placeholder outline-none focus:border-[#2383e2]"
              />
              <button
                type="button"
                onClick={() => {
                  onSearchChange("");
                  setSearchOpen(false);
                }}
                aria-label="Clear search"
                className="absolute right-6 text-secondary hover:text-primary cursor-pointer"
              >
                <X className="size-11" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Search database"
              title="Search"
              className="inline-flex size-26 items-center justify-center rounded-md text-secondary hover:bg-[var(--notion-hover)] hover:text-primary cursor-pointer"
            >
              <Search className="size-13" />
            </button>
          ))}

        {/* View Settings & Properties */}
        <UiSdkPopover>
          <UiSdkPopoverTrigger
            aria-label="View settings"
            title="View settings & properties"
            className="inline-flex size-26 items-center justify-center rounded-md text-secondary hover:bg-[var(--notion-hover)] hover:text-primary cursor-pointer"
          >
            <Settings2 className="size-13" />
          </UiSdkPopoverTrigger>
          <UiSdkPopoverContent
            align="end"
            className="min-w-[272px] w-[272px] p-10 bg-popover"
          >
            <div className="flex flex-col gap-6">
              <div>
                <div className="mb-4 flex items-center justify-between px-8 py-2">
                  <span className="text-caption font-medium text-secondary">
                    Properties
                  </span>
                  {hiddenColumnIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => onHiddenColumnsChange([])}
                      className="text-[11px] font-medium text-[#2383e2] hover:underline cursor-pointer"
                    >
                      Show all
                    </button>
                  )}
                </div>
                <div className="flex flex-col gap-1 max-h-[200px] overflow-y-auto">
                  {table.columns.map((c) => {
                    const shown = !hiddenColumnIds.includes(c.id);
                    const isLastVisible =
                      shown && hiddenColumnIds.length >= table.columns.length - 1;
                    return (
                      <label
                        key={c.id}
                        className="flex items-center justify-between gap-12 rounded-md px-8 py-5 hover:bg-subtle/70 transition-colors cursor-pointer"
                      >
                        <span className="flex min-w-0 flex-1 items-center gap-7 text-[12.5px] text-primary">
                          <PropertyTypeIcon
                            type={c.type}
                            className="size-13 shrink-0 text-secondary"
                          />
                          <span className="truncate">{c.name}</span>
                        </span>
                        <UiSdkSwitch
                          checked={shown}
                          disabled={isLastVisible}
                          onCheckedChange={() => {
                            if (shown) {
                              if (isLastVisible) return;
                              onHiddenColumnsChange([...hiddenColumnIds, c.id]);
                            } else {
                              onHiddenColumnsChange(hiddenColumnIds.filter((id) => id !== c.id));
                            }
                          }}
                        />
                      </label>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={onAddColumn}
                  className="mt-4 flex w-full items-center gap-7 rounded-md px-8 py-5 text-[12.5px] font-medium text-secondary hover:bg-subtle/70 hover:text-primary transition-colors cursor-pointer"
                >
                  <Plus className="size-13 shrink-0" />
                  <span>New property</span>
                </button>
              </div>

              {(activeLayout === "table" ||
                activeLayout === "gallery" ||
                (activeLayout === "calendar" && dateCols.length > 0)) && (
                <Separator className="my-2 h-px w-full bg-line/70" />
              )}

              {activeLayout === "table" && (
                <div className="flex flex-col gap-1">
                  <div className="mb-2 px-8 py-2 text-caption font-medium text-secondary">
                    Layout
                  </div>
                  <label className="flex items-center justify-between gap-12 rounded-md px-8 py-5 text-[12.5px] text-primary hover:bg-subtle/70 transition-colors cursor-pointer">
                    <span className="truncate">Wrap all columns</span>
                    <UiSdkSwitch checked={wrapCells} onCheckedChange={onToggleWrapCells} />
                  </label>
                  <label className="flex items-center justify-between gap-12 rounded-md px-8 py-5 text-[12.5px] text-primary hover:bg-subtle/70 transition-colors cursor-pointer">
                    <span className="truncate">Vertical lines</span>
                    <UiSdkSwitch checked={verticalLines} onCheckedChange={onToggleVerticalLines} />
                  </label>
                </div>
              )}

              {activeLayout === "gallery" && (
                <div className="flex items-center justify-between gap-12 px-8 py-4 text-label text-primary">
                  <span>Card size</span>
                  <div
                    role="radiogroup"
                    aria-label="Card size"
                    className="inline-flex items-center gap-2 rounded-md border border-line bg-subtle p-2"
                  >
                    {(["small", "medium", "large"] as const).map((sz) => {
                      const active = (activeView.cardSize ?? "medium") === sz;
                      return (
                        <button
                          key={sz}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => onUpdateView({ cardSize: sz })}
                          className={cn(
                            "rounded-[4px] px-7 py-2 text-[11px] font-medium capitalize transition-colors cursor-pointer",
                            active
                              ? "bg-field text-primary shadow-xs"
                              : "text-secondary hover:text-primary",
                          )}
                        >
                          {sz}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {activeLayout === "calendar" && dateCols.length > 0 && (
                <div className="flex flex-col gap-6 px-8 py-4">
                  <span className="text-[11px] font-medium text-secondary">Show calendar by</span>
                  <div className="flex flex-wrap gap-4">
                    {dateCols.map((dc) => (
                      <button
                        key={dc.id}
                        type="button"
                        onClick={() => onUpdateView({ dateColumnId: dc.id })}
                        className={cn(
                          "rounded-md px-8 py-3 text-[12px] font-medium transition-colors cursor-pointer",
                          (activeView.dateColumnId ?? dateCols[0]?.id) === dc.id
                            ? "bg-[#2383e2] text-white"
                            : "bg-subtle text-secondary hover:text-primary",
                        )}
                      >
                        {dc.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </UiSdkPopoverContent>
        </UiSdkPopover>

        {/* Database Actions Menu */}
        <UiSdkMenu>
          <UiSdkMenuTrigger
            aria-label="Database actions"
            className="inline-flex size-26 items-center justify-center rounded-md text-secondary hover:bg-[var(--notion-hover)] hover:text-primary cursor-pointer"
          >
            <MoreHorizontal className="size-13" />
          </UiSdkMenuTrigger>
          <UiSdkMenuContent align="end" className="w-[210px]">
            <UiSdkMenuItem onSelect={onOpenExport} className="text-caption py-5">
              <Download className="size-13 text-secondary" />
              <span>Export (CSV, JSON, SQL, MD)</span>
            </UiSdkMenuItem>
            <UiSdkMenuItem onSelect={onDuplicateTable} className="text-caption py-5">
              <Copy className="size-13 text-secondary" />
              <span>Duplicate database</span>
            </UiSdkMenuItem>
            <UiSdkMenuSeparator />
            <UiSdkMenuItem destructive onSelect={onDeleteTable} className="text-caption py-5">
              <Trash2 className="size-13" />
              <span>Delete database</span>
            </UiSdkMenuItem>
          </UiSdkMenuContent>
        </UiSdkMenu>

        {/* Add a row to the active database view */}
        {headerRight}
        {activeLayout !== "page" && (
          <div className="inline-flex h-26 items-center overflow-hidden rounded-md bg-[#2383e2] text-white">
            <button
              type="button"
              onClick={onAddRow}
              className="h-full px-10 text-[12px] font-medium hover:bg-[#1b6ec2] transition-colors cursor-pointer"
            >
              New row
            </button>
            <UiSdkPopover>
              <UiSdkPopoverTrigger
                aria-label="New row options"
                className="flex h-full items-center border-l border-white/20 px-5 hover:bg-[#1b6ec2] transition-colors cursor-pointer"
              >
                <ChevronDown className="size-12" />
              </UiSdkPopoverTrigger>
              <UiSdkPopoverContent align="end" className="w-[250px] p-10 bg-popover">
                <div className="flex flex-col gap-8">
                  <button
                    type="button"
                    onClick={onAddRow}
                    className="flex items-center gap-6 rounded-md px-8 py-6 text-left text-caption font-medium text-primary hover:bg-subtle cursor-pointer"
                  >
                    <Plus className="size-13 text-secondary" />
                    <span>New blank row</span>
                  </button>

                  {onBatchGenerateSequenceRows &&
                    (seqCols.length > 0 || sequences.length > 0) && (
                      <>
                        <div className="h-px bg-line/60" />
                        <div className="px-4 text-caption font-medium text-secondary">
                          Generate Sequence Rows
                        </div>
                        <div className="flex items-center gap-4 px-4">
                          {[5, 10, 25].map((n) => (
                            <button
                              key={n}
                              type="button"
                              onClick={() => setBatchCount(n)}
                              className={cn(
                                "flex-1 rounded py-3 text-[11px] font-mono cursor-pointer",
                                batchCount === n
                                  ? "bg-[#2383e2] text-white font-semibold"
                                  : "bg-subtle text-secondary",
                              )}
                            >
                              {n}x
                            </button>
                          ))}
                        </div>
                        {(seqCols.length > 0
                          ? seqCols.map((c) => c.config?.sequenceName!).filter(Boolean)
                          : sequences.slice(0, 3).map((s) => s.name)
                        ).map((seqName) => (
                          <button
                            key={seqName}
                            type="button"
                            onClick={() => onBatchGenerateSequenceRows(seqName, batchCount)}
                            className="flex items-center justify-between rounded-md bg-sky-500/8 px-8 py-6 text-caption font-medium text-sky-700 dark:text-sky-300 hover:bg-sky-500/15 cursor-pointer"
                          >
                            <span className="flex items-center gap-5 truncate">
                              <Sparkles className="size-12 shrink-0" />
                              <span className="truncate">{seqName}</span>
                            </span>
                            <span className="font-mono text-[11px]">+{batchCount}</span>
                          </button>
                        ))}
                      </>
                    )}
                </div>
              </UiSdkPopoverContent>
            </UiSdkPopover>
          </div>
        )}
      </div>
    </div>
  );
}

export default TableToolbar;
