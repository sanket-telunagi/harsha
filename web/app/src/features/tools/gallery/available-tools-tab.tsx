import {
  Activity,
  Check,
  Clock,
  Columns,
  Copy,
  Database,
  Flag,
  LayoutGrid,
  Maximize2,
  MessageSquare,
  Network,
  PanelRightOpen,
  Plus,
  Rows,
  Search,
  Send,
  Sparkles,
  X,
  Zap,
} from "lucide-react";
import type React from "react";
import { useMemo, useState } from "react";
import { toast } from "@/components/ui/sonner";
import type { WidgetInstanceNode } from "../ast";
import { ToolStateProvider } from "../engine/state";
import { HttpRequesterWidget } from "../widgets/http-requester";
import { K8sConfigMapFlagsWidget } from "../widgets/k8s-configmap-flags";
import { LoadtestStudioWidget } from "../widgets/loadtest-studio";
import { MetricSparklineWidget } from "../widgets/metric-sparkline";
import { ModelSelectorWidget } from "../widgets/model-selector";
import { SqlRunnerWidget } from "../widgets/sql-runner";
import { TimeConverterWidget } from "../widgets/time-converter";
import { TunnelNetworkWidget } from "../widgets/tunnel-network";
import { WidgetDensityToggle, type WidgetViewDensity } from "../widgets/widget-density-toggle";
import { ChatAssistantPreview } from "./gallery-showcase-widgets";

export interface AvailableToolItem {
  id: string;
  name: string;
  title: string;
  category: "utility" | "database" | "api" | "monitoring";
  categoryLabel: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  tags: string[];
  widgetId: string;
  featured?: boolean;
  renderPreview: (density?: WidgetViewDensity, onOpenPopup?: () => void) => React.ReactNode;
}

export const AVAILABLE_TOOLS_LIST: AvailableToolItem[] = [
  {
    id: "k8s-configmap-flags",
    widgetId: "core.k8s-configmap-flags",
    name: "Kubernetes ConfigMap Flag Manager",
    title: "Kubernetes ConfigMap Flag & Rollout Workbench",
    category: "monitoring",
    categoryLabel: "Monitoring",
    description:
      "Connect to Kubernetes Dashboard or API Server over a tunnel, browse ConfigMaps via searchable dropdown, pick YAML flag paths visually, toggle flags, and auto-restart pods until Ready.",
    icon: Flag,
    featured: true,
    tags: [
      "kubernetes",
      "k8s",
      "configmap",
      "yaml",
      "flags",
      "feature",
      "tunnel",
      "pods",
      "restart",
    ],
    renderPreview: (density = "large", onOpenPopup?: () => void) => (
      <div className="w-full flex flex-col">
        <K8sConfigMapFlagsWidget
          id="gallery_k8s_flags"
          density={density}
          onOpenPopup={onOpenPopup}
        />
      </div>
    ),
  },
  {
    id: "time-converter",
    widgetId: "core.time-converter",
    name: "Timezone Converter",
    title: "Global Timezone Conversion Workbench",
    category: "utility",
    categoryLabel: "Utilities",
    description:
      "Convert time between global timezones with DST detection, fractional offsets, relative day differences, and interactive solar terminator world map.",
    icon: Clock,
    featured: true,
    tags: ["time", "timezone", "converter", "world map", "clock", "dst", "utc", "ist"],
    renderPreview: (density = "large") => (
      <div className="w-full flex flex-col">
        <TimeConverterWidget
          id="gallery_time_conv"
          density={density}
          config={{
            defaultSourceZone: "UTC",
            defaultTargetZone: "Asia/Kolkata",
            default24Hour: false,
            showWorldMap: true,
          }}
        />
      </div>
    ),
  },
  {
    id: "loadtest-studio",
    widgetId: "core.loadtest-studio",
    name: "Distributed Load Tester",
    title: "High-Concurrency Synthetic Load Generator",
    category: "monitoring",
    categoryLabel: "Monitoring",
    description:
      "Simulate concurrent traffic spikes up to 1,000 VUs across multi-region worker nodes with live RPS sparklines and p95/p99 latency percentiles.",
    icon: Zap,
    featured: true,
    tags: ["loadtest", "stress", "performance", "k6", "rps", "latency", "benchmark"],
    renderPreview: (density = "large") => (
      <div className="w-full flex flex-col">
        <LoadtestStudioWidget id="gallery_loadtest" density={density} />
      </div>
    ),
  },
  {
    id: "sql-runner",
    widgetId: "core.sql-runner",
    name: "SQL Query Runner",
    title: "Interactive Database Query Runner",
    category: "database",
    categoryLabel: "Database",
    description:
      "Execute ad-hoc SQL queries against attached database connections with interactive query editor, schema explorer, and tabular result sets.",
    icon: Database,
    tags: ["sql", "database", "query", "runner", "postgres", "sqlite", "table", "data"],
    renderPreview: (density = "large") => {
      const node: WidgetInstanceNode = {
        id: "gallery_sql_node",
        type: "widget",
        widgetId: "core.sql-runner",
        title: "SQL Query Runner",
        config: {
          query:
            "SELECT 1 AS service_id, 'Production DB' AS service_name, 'healthy' AS status, 42 AS active_conns;",
        },
      };
      return (
        <div className="w-full min-h-[160px] flex flex-col">
          <ToolStateProvider>
            <SqlRunnerWidget node={node} density={density} />
          </ToolStateProvider>
        </div>
      );
    },
  },
  {
    id: "tunnel-network",
    widgetId: "core.tunnel-network",
    name: "Tunnel & Remote Networking",
    title: "Encrypted Multi-Hop VPC Mesh Router",
    category: "api",
    categoryLabel: "API & Network",
    description:
      "Tunnel into isolated private VPCs and Kubernetes pods with mutual TLS 1.3 encryption, hop-chain latency monitors, and local forward ports.",
    icon: Network,
    tags: ["tunnel", "networking", "vpc", "ssh", "wireguard", "proxy", "mtls"],
    renderPreview: (density = "large") => (
      <div className="w-full flex flex-col">
        <TunnelNetworkWidget id="gallery_tunnel" density={density} />
      </div>
    ),
  },
  {
    id: "http-requester",
    widgetId: "core.http-requester",
    name: "HTTP REST Requester",
    title: "REST API Endpoint Requester",
    category: "api",
    categoryLabel: "API & Network",
    description:
      "Author and dispatch REST API requests with method selector, zero-CORS proxy, request body tabs, and formatted JSON response viewer.",
    icon: Send,
    tags: ["http", "api", "rest", "postman", "curl", "fetch", "endpoint"],
    renderPreview: (density = "large") => {
      const node: WidgetInstanceNode = {
        id: "gallery_http_node",
        type: "widget",
        widgetId: "core.http-requester",
        title: "HTTP Requester",
        config: {
          method: "GET",
          url: "https://httpbin.org/get",
        },
      };
      return (
        <div className="w-full min-h-[160px] flex flex-col">
          <ToolStateProvider>
            <HttpRequesterWidget node={node} density={density} />
          </ToolStateProvider>
        </div>
      );
    },
  },
  {
    id: "model-selector",
    widgetId: "core.model-selector",
    name: "Model & Effort Selector",
    title: "AI Model & Reasoning Console",
    category: "utility",
    categoryLabel: "Utilities",
    description:
      "Adaptive model and reasoning effort selector dropdown menu nested inside an action-oriented input group with trace inspection.",
    icon: Sparkles,
    tags: ["model", "selector", "dropdown", "effort", "openai", "anthropic"],
    renderPreview: (density = "large") => (
      <div className="w-full flex flex-col">
        <ModelSelectorWidget id="gallery_model_selector" density={density} />
      </div>
    ),
  },
  {
    id: "metric-sparkline",
    widgetId: "core.metric-sparkline",
    name: "Telemetry Sparkline",
    title: "Real-time Metric Sparkline",
    category: "monitoring",
    categoryLabel: "Monitoring",
    description:
      "Visualize live system resource telemetry (CPU load, memory allocation, request latencies) with responsive vector charts and window presets.",
    icon: Activity,
    tags: ["telemetry", "metrics", "sparkline", "chart", "monitoring", "cpu", "latency"],
    renderPreview: () => {
      const node: WidgetInstanceNode = {
        id: "gallery_sparkline_node",
        type: "widget",
        widgetId: "core.metric-sparkline",
        title: "System Metrics",
        config: {
          metricKey: "cpu",
          timeWindow: "5m",
        },
      };
      return (
        <div className="w-full min-h-[200px] flex flex-col">
          <ToolStateProvider>
            <MetricSparklineWidget node={node} />
          </ToolStateProvider>
        </div>
      );
    },
  },
  {
    id: "chat-assistant",
    widgetId: "core.chat-assistant",
    name: "Agent Prompt Console",
    title: "Interactive Automation Console",
    category: "utility",
    categoryLabel: "Utilities",
    description:
      "Lightweight prompt and command dispatcher console with streaming trace output for sandboxed operational runs.",
    icon: MessageSquare,
    tags: ["chat", "assistant", "agent", "prompt", "terminal", "console"],
    renderPreview: () => <ChatAssistantPreview />,
  },
];

export const AVAILABLE_LIBRARY_COUNT = AVAILABLE_TOOLS_LIST.length;

export interface AvailableToolsTabProps {
  searchQuery?: string;
  onSearchChange?: (q: string) => void;
  onAddToCustomTool: (widgetId: string) => void;
  onOpenSidePanel?: (item: AvailableToolItem) => void;
  onOpenK8sPopup?: () => void;
}

const CATEGORIES = [
  { id: "all", label: "All Tools" },
  { id: "utility", label: "Utilities" },
  { id: "database", label: "Database" },
  { id: "api", label: "API & Network" },
  { id: "monitoring", label: "Monitoring" },
] as const;

export function AvailableToolsTab({
  searchQuery = "",
  onSearchChange,
  onAddToCustomTool,
  onOpenSidePanel,
  onOpenK8sPopup,
}: AvailableToolsTabProps) {
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [localSearch, setLocalSearch] = useState(searchQuery);
  const [layoutMode, setLayoutMode] = useState<"masonry" | "grid" | "rows">("masonry");
  const [inspectTool, setInspectTool] = useState<AvailableToolItem | null>(null);
  const [inspectDensity, setInspectDensity] = useState<WidgetViewDensity>("expanded");
  const [cardDensities, setCardDensities] = useState<Record<string, WidgetViewDensity>>({});

  const activeSearch = onSearchChange ? searchQuery : localSearch;

  const handleSearchInput = (val: string) => {
    if (onSearchChange) {
      onSearchChange(val);
    } else {
      setLocalSearch(val);
    }
  };

  const filteredTools = useMemo(() => {
    return AVAILABLE_TOOLS_LIST.filter((tool) => {
      const matchesCategory = selectedCategory === "all" || tool.category === selectedCategory;
      if (!matchesCategory) return false;

      if (!activeSearch.trim()) return true;
      const q = activeSearch.toLowerCase().trim();
      return (
        tool.name.toLowerCase().includes(q) ||
        tool.title.toLowerCase().includes(q) ||
        tool.description.toLowerCase().includes(q) ||
        tool.widgetId.toLowerCase().includes(q) ||
        tool.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [selectedCategory, activeSearch]);

  const handleCopyManifest = (tool: AvailableToolItem) => {
    const json = JSON.stringify(
      {
        name: tool.name,
        description: tool.description,
        widgetId: tool.widgetId,
        category: tool.category,
      },
      null,
      2,
    );
    void navigator.clipboard.writeText(json);
    setCopiedId(tool.id);
    toast.success(`Copied "${tool.name}" definition to clipboard`);
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <div data-testid="available-tools-gallery" className="flex flex-col gap-20">
      {/* Filter Bar (single search when mounted standalone; relies on page header search in ToolsPage) */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-12 border-b border-border pb-14">
        <div className="flex flex-wrap items-center gap-6" data-testid="gallery-categories">
          {CATEGORIES.map((cat) => {
            const count =
              cat.id === "all"
                ? AVAILABLE_TOOLS_LIST.length
                : AVAILABLE_TOOLS_LIST.filter((t) => t.category === cat.id).length;
            const active = selectedCategory === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setSelectedCategory(cat.id)}
                data-testid={`category-filter-${cat.id}`}
                className={`h-30 px-12 rounded-md text-xs font-medium inline-flex items-center gap-6 border transition cursor-pointer ${
                  active
                    ? "bg-primary text-primary-foreground border-primary"
                    : "bg-card text-muted-foreground border-border hover:bg-muted hover:text-foreground"
                }`}
              >
                <span>{cat.label}</span>
                <span
                  className={`text-[11px] font-mono ${
                    active ? "opacity-80" : "text-muted-foreground/70"
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-10 shrink-0">
          {/* Layout Mode Switcher: Masonry vs Bento Grid vs Focused Rows */}
          <div
            data-testid="gallery-layout-switcher"
            className="flex items-center gap-2 border border-border rounded-md p-2 bg-card"
          >
            <button
              type="button"
              onClick={() => setLayoutMode("masonry")}
              data-testid="toggle-layout-masonry"
              title="Masonry Gallery View"
              className={`p-5 rounded transition cursor-pointer ${
                layoutMode === "masonry"
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Columns className="size-13 rotate-90" />
            </button>
            <button
              type="button"
              onClick={() => setLayoutMode("grid")}
              data-testid="toggle-layout-grid"
              title="Grid View"
              className={`p-5 rounded transition cursor-pointer ${
                layoutMode === "grid"
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <LayoutGrid className="size-13" />
            </button>
            <button
              type="button"
              onClick={() => setLayoutMode("rows")}
              data-testid="toggle-layout-rows"
              title="Expanded Rows View"
              className={`p-5 rounded transition cursor-pointer ${
                layoutMode === "rows"
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Rows className="size-13" />
            </button>
          </div>

          {!onSearchChange && (
            <div className="relative w-full sm:w-240">
              <Search className="size-14 absolute left-10 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                value={activeSearch}
                onChange={(e) => handleSearchInput(e.target.value)}
                placeholder="Filter library..."
                data-testid="available-tools-search-input"
                className="w-full h-32 pl-32 pr-12 text-xs rounded-md border border-input bg-background focus:outline-none focus:ring-1 focus:ring-ring"
              />
            </div>
          )}

          <span className="text-xs text-muted-foreground font-mono whitespace-nowrap hidden sm:inline">
            {filteredTools.length} {filteredTools.length === 1 ? "tool" : "tools"}
          </span>
        </div>
      </div>

      {/* Empty State */}
      {filteredTools.length === 0 ? (
        <div
          data-testid="gallery-empty-state"
          className="flex flex-col items-center justify-center py-64 px-24 border border-dashed border-border rounded-xl text-center bg-card/40"
        >
          <div className="size-44 rounded-xl bg-subtle border border-line text-muted-foreground flex items-center justify-center mb-16">
            <Search className="size-20" />
          </div>
          <h3 className="text-base font-semibold text-foreground">No matching tools found</h3>
          <p className="text-xs text-muted-foreground mt-4 mb-16 max-w-360 leading-relaxed">
            No components match "{activeSearch}". Try searching for timezone, sql, http, or reset
            category filters.
          </p>
          <button
            type="button"
            onClick={() => {
              handleSearchInput("");
              setSelectedCategory("all");
            }}
            className="h-32 px-14 rounded-md border border-border bg-card text-xs font-medium hover:bg-muted text-foreground transition cursor-pointer"
          >
            Clear Filters
          </button>
        </div>
      ) : (
        <div
          data-testid="gallery-cards-list"
          className={
            layoutMode === "masonry"
              ? "columns-1 md:columns-2 xl:columns-3 2xl:columns-4 gap-20 [column-fill:_balance]"
              : layoutMode === "grid"
                ? "grid grid-cols-1 lg:grid-cols-2 gap-16"
                : "flex flex-col gap-20 max-w-5xl mx-auto w-full"
          }
        >
          {filteredTools.map((tool) => {
            const Icon = tool.icon;
            const currentDensity = cardDensities[tool.id] ?? "large";

            return (
              <div
                key={tool.id}
                data-testid={`gallery-tool-card-${tool.id}`}
                className={`group flex flex-col rounded-xl border border-border bg-card text-card-foreground hover:border-line-selected/60 transition overflow-hidden ${
                  layoutMode === "masonry" ? "break-inside-avoid mb-20" : ""
                }`}
              >
                {/* Clean Single Card Header */}
                <div className="flex items-center justify-between gap-10 border-b border-border/70 px-16 py-12">
                  <div className="flex items-center gap-10 min-w-0">
                    <div className="size-32 rounded-lg bg-subtle border border-line text-foreground flex items-center justify-center shrink-0">
                      <Icon className="size-16" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-8">
                        <h2 className="font-semibold text-sm text-foreground truncate">
                          {tool.name}
                        </h2>
                        <span className="text-[11px] font-medium px-6 py-1 rounded bg-subtle text-muted-foreground shrink-0">
                          {tool.categoryLabel}
                        </span>
                      </div>
                      <span className="sr-only">Live Component</span>
                    </div>
                  </div>

                  {/* Header Actions + Inline Density Switcher */}
                  <div className="flex items-center gap-6 shrink-0">
                    <div className="hidden sm:block">
                      <WidgetDensityToggle
                        density={currentDensity}
                        onChange={(d) => setCardDensities((prev) => ({ ...prev, [tool.id]: d }))}
                      />
                    </div>

                    {onOpenSidePanel && (
                      <button
                        type="button"
                        onClick={() => onOpenSidePanel(tool)}
                        data-testid={`btn-side-library-${tool.id}`}
                        title="Open Side-by-Side"
                        className="size-28 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center transition cursor-pointer"
                      >
                        <PanelRightOpen className="size-14" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setInspectTool(tool);
                        setInspectDensity("expanded");
                      }}
                      title="Expand Focus Modal"
                      className="size-28 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center transition cursor-pointer"
                    >
                      <Maximize2 className="size-13" />
                    </button>

                    <button
                      type="button"
                      data-testid={`btn-copy-manifest-${tool.id}`}
                      onClick={() => handleCopyManifest(tool)}
                      title="Copy Widget Spec"
                      className="size-28 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center transition cursor-pointer"
                    >
                      {copiedId === tool.id ? (
                        <Check className="size-13 text-emerald-500" />
                      ) : (
                        <Copy className="size-13" />
                      )}
                    </button>

                    <button
                      type="button"
                      data-testid={`btn-create-from-gallery-${tool.id}`}
                      onClick={() => {
                        onAddToCustomTool(tool.widgetId);
                      }}
                      title="Use in Custom Tool"
                      className="inline-flex items-center gap-4 h-28 px-10 rounded-md bg-primary text-primary-foreground text-xs font-medium hover:opacity-90 transition cursor-pointer"
                    >
                      <Plus className="size-12" />
                      Use
                    </button>
                  </div>
                </div>

                {/* Live Component Surface */}
                <div
                  data-testid={`gallery-live-preview-${tool.id}`}
                  className="p-14 bg-canvas/50 overflow-x-auto flex-1"
                >
                  {tool.renderPreview(
                    currentDensity,
                    tool.id === "k8s-configmap-flags"
                      ? (onOpenK8sPopup ??
                          (() => {
                            setInspectTool(tool);
                            setInspectDensity("expanded");
                          }))
                      : undefined,
                  )}
                </div>

                {/* Minimal Footer */}
                <div className="flex items-center justify-between gap-12 border-t border-border/60 px-16 py-10 text-xs">
                  <p className="text-xs text-muted-foreground line-clamp-1 flex-1">
                    {tool.description}
                  </p>
                  <span className="font-mono text-[11px] text-muted-foreground shrink-0">
                    {tool.widgetId}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Focus Inspection Modal */}
      {inspectTool && (
        <div
          data-testid="gallery-inspect-modal"
          className="fixed inset-0 z-50 bg-background/80 backdrop-blur-sm flex items-center justify-center p-16 sm:p-24"
        >
          <div className="relative w-full max-w-4xl max-h-[92vh] bg-card border border-border rounded-xl shadow-2xl flex flex-col overflow-hidden animate-in fade-in-0 zoom-in-95">
            <div className="h-48 shrink-0 flex items-center justify-between px-20 border-b border-border bg-card">
              <div className="flex items-center gap-10">
                <div className="size-32 rounded-lg bg-subtle border border-line text-foreground flex items-center justify-center">
                  <inspectTool.icon className="size-16" />
                </div>
                <div>
                  <h3 className="font-semibold text-sm text-foreground">{inspectTool.name}</h3>
                  <p className="text-xs text-muted-foreground">{inspectTool.title}</p>
                </div>
              </div>

              <div className="flex items-center gap-8">
                <WidgetDensityToggle density={inspectDensity} onChange={setInspectDensity} />
                <button
                  type="button"
                  onClick={() => {
                    onAddToCustomTool(inspectTool.widgetId);
                    setInspectTool(null);
                  }}
                  className="inline-flex items-center gap-6 h-32 px-12 rounded-md bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 transition cursor-pointer"
                >
                  <Plus className="size-13" />
                  Create Custom Tool
                </button>
                <button
                  type="button"
                  onClick={() => setInspectTool(null)}
                  className="size-30 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center transition cursor-pointer"
                >
                  <X className="size-16" />
                </button>
              </div>
            </div>

            <div className="p-24 overflow-y-auto flex-1 bg-canvas/40">
              <div className="w-full mx-auto">{inspectTool.renderPreview(inspectDensity)}</div>
            </div>

            <div className="flex items-center justify-between px-20 py-12 border-t border-border bg-card text-xs text-muted-foreground">
              <span className="font-mono text-[11px]">{inspectTool.widgetId}</span>
              <button
                type="button"
                onClick={() => handleCopyManifest(inspectTool)}
                className="inline-flex items-center gap-4 text-xs hover:text-foreground transition font-medium cursor-pointer"
              >
                <Copy className="size-12" />
                Copy Spec
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default AvailableToolsTab;
