import {
  Box,
  Columns2,
  FolderTree,
  Layers,
  LayoutGrid,
  Search,
  Sliders,
  Sparkles,
} from "lucide-react";
import * as React from "react";
import type { ComponentCategory, UIComponentPlugin } from "@/components/plugins/core/types";
import { ALL_UI_PLUGINS } from "@/components/plugins/registry-index";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { ComponentInspector } from "./component-inspector";
import { PreviewCard } from "./preview-card";

const CATEGORIES: Array<{ key: ComponentCategory | "all"; label: string }> = [
  { key: "all", label: "All Components" },
  { key: "primitive", label: "Primitives" },
  { key: "layout", label: "Layout" },
  { key: "form", label: "Forms" },
  { key: "feedback", label: "Feedback" },
  { key: "overlay", label: "Overlays" },
  { key: "navigation", label: "Navigation" },
  { key: "data", label: "Data" },
];

export function ComponentShowcasePage() {
  const [searchQuery, setSearchQuery] = React.useState("");
  const [selectedCategory, setSelectedCategory] = React.useState<ComponentCategory | "all">("all");
  const [selectedPluginId, setSelectedPluginId] = React.useState<string>(
    ALL_UI_PLUGINS[0]?.id || "ui.button",
  );
  const [viewMode, setViewMode] = React.useState<"split" | "grid">("split");

  const searchInputRef = React.useRef<HTMLInputElement>(null);

  // Keyboard shortcut '/' or 'Ctrl+K' to focus search
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        (e.key === "/" || (e.ctrlKey && e.key === "k")) &&
        document.activeElement !== searchInputRef.current
      ) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Filter plugins based on category and search query
  const filteredPlugins = React.useMemo(() => {
    return ALL_UI_PLUGINS.filter((plugin) => {
      const matchesCategory = selectedCategory === "all" || plugin.category === selectedCategory;
      if (!matchesCategory) return false;

      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase().trim();
      return (
        plugin.name.toLowerCase().includes(q) ||
        plugin.id.toLowerCase().includes(q) ||
        plugin.description.toLowerCase().includes(q) ||
        plugin.tags?.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [selectedCategory, searchQuery]);

  // Active selected plugin
  const selectedPlugin = React.useMemo(() => {
    return (
      filteredPlugins.find((p) => p.id === selectedPluginId) ||
      ALL_UI_PLUGINS.find((p) => p.id === selectedPluginId) ||
      filteredPlugins[0] ||
      ALL_UI_PLUGINS[0]
    );
  }, [filteredPlugins, selectedPluginId]);

  return (
    <div className="flex min-h-dvh flex-col bg-canvas text-primary">
      <title>UI Component Plugins · Workbench</title>

      {/* Showcase Header */}
      <header className="sticky top-0 z-40 border-b border-line bg-canvas/80 backdrop-blur-md px-(--layout-page-x) py-16">
        <div className="flex flex-col gap-16 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-4">
            <div className="flex items-center gap-8">
              <span className="flex size-24 items-center justify-center rounded-control bg-action text-on-action">
                <Box className="size-14" />
              </span>
              <h1 className="text-brand font-semibold tracking-tight text-primary">
                UI Component Plugins
              </h1>
              <Badge variant="good" className="text-[10px]">
                {ALL_UI_PLUGINS.length} Modular Plugins
              </Badge>
            </div>
            <p className="text-caption text-secondary">
              Zero-dependency, React 19-native, Tailwind v4 design tokens with interactive property
              inspector and states gallery.
            </p>
          </div>

          {/* Search bar & View toggle */}
          <div className="flex items-center gap-12">
            <div className="relative w-full max-w-sm">
              <Search className="absolute left-10 top-1/2 -translate-y-1/2 size-14 text-secondary pointer-events-none" />
              <Input
                ref={searchInputRef}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search components, tokens, tags... (Press /)"
                className="pl-32 pr-24 h-32 text-caption bg-card"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-8 top-1/2 -translate-y-1/2 text-[10px] text-secondary hover:text-primary cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>

            <div className="hidden sm:flex items-center rounded-control border border-line bg-card p-2">
              <Button
                variant={viewMode === "split" ? "default" : "ghost"}
                size="icon-xs"
                onClick={() => setViewMode("split")}
                title="Split Workbench View"
              >
                <Columns2 className="size-13" />
              </Button>
              <Button
                variant={viewMode === "grid" ? "default" : "ghost"}
                size="icon-xs"
                onClick={() => setViewMode("grid")}
                title="Grid Gallery View"
              >
                <LayoutGrid className="size-13" />
              </Button>
            </div>
          </div>
        </div>

        {/* Category Tabs */}
        <div className="mt-16 flex items-center gap-6 overflow-x-auto pb-4 no-scrollbar">
          {CATEGORIES.map((cat) => {
            const count =
              cat.key === "all"
                ? ALL_UI_PLUGINS.length
                : ALL_UI_PLUGINS.filter((p) => p.category === cat.key).length;

            return (
              <button
                key={cat.key}
                type="button"
                onClick={() => setSelectedCategory(cat.key)}
                className={cn(
                  "inline-flex shrink-0 items-center gap-6 rounded-control px-12 py-6 text-caption font-medium transition-colors cursor-pointer select-none",
                  selectedCategory === cat.key
                    ? "bg-action text-on-action shadow-xs"
                    : "border border-line bg-card text-secondary hover:bg-subtle hover:text-primary",
                )}
              >
                <span>{cat.label}</span>
                <span
                  className={cn(
                    "rounded-full px-5 py-1 text-[10px] font-mono",
                    selectedCategory === cat.key
                      ? "bg-on-action/20 text-on-action"
                      : "bg-subtle text-secondary",
                  )}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 px-(--layout-page-x) py-24">
        {filteredPlugins.length === 0 ? (
          <div className="flex min-h-240 flex-col items-center justify-center rounded-control border border-dashed border-line p-32 text-center">
            <Box className="size-32 text-secondary mb-12 opacity-50" />
            <h3 className="text-label-strong font-medium text-primary">
              No component plugins match your filter
            </h3>
            <p className="text-caption text-secondary mt-4 max-w-sm">
              Try adjusting your search query or selecting a different component category.
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setSearchQuery("");
                setSelectedCategory("all");
              }}
              className="mt-16"
            >
              Reset Filters
            </Button>
          </div>
        ) : viewMode === "split" ? (
          /* Split Workbench View */
          <div className="grid gap-24 lg:grid-cols-12 items-start">
            {/* Left Nav List */}
            <div className="lg:col-span-4 xl:col-span-4 space-y-12">
              <div className="flex items-center justify-between text-caption text-secondary pb-4">
                <span>Matching Components</span>
                <span className="font-mono text-[11px]">{filteredPlugins.length} found</span>
              </div>

              <div className="grid gap-12 sm:grid-cols-2 lg:grid-cols-1 max-h-[calc(100vh-220px)] overflow-y-auto pr-4">
                {filteredPlugins.map((plugin) => (
                  <PreviewCard
                    key={plugin.id}
                    plugin={plugin}
                    isSelected={selectedPlugin?.id === plugin.id}
                    onSelect={(p) => setSelectedPluginId(p.id)}
                  />
                ))}
              </div>
            </div>

            {/* Right Inspector & Sandbox */}
            <div className="lg:col-span-8 xl:col-span-8 rounded-control border border-line bg-card p-24 shadow-xs">
              {selectedPlugin ? (
                <ComponentInspector plugin={selectedPlugin} />
              ) : (
                <div className="text-caption text-secondary text-center py-48">
                  Select a component plugin to inspect live states.
                </div>
              )}
            </div>
          </div>
        ) : (
          /* Full Grid View */
          <div className="grid gap-16 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {filteredPlugins.map((plugin) => (
              <PreviewCard
                key={plugin.id}
                plugin={plugin}
                isSelected={selectedPlugin?.id === plugin.id}
                onSelect={(p) => {
                  setSelectedPluginId(p.id);
                  setViewMode("split");
                }}
              />
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
