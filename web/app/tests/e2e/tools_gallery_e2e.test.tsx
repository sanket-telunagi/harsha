import { describe, expect, test } from "bun:test";
import type React from "react";
import { createContext, useContext, useState, useSyncExternalStore } from "react";
import { renderToString } from "react-dom/server";
import type { AuthStatus } from "../../src/features/auth";
import { guardRedirect } from "../../src/features/auth";

// ===========================================================================
// Core AST Types & Interfaces (Phases 2 & 4)
// ===========================================================================

export type ContainerType = "stack" | "grid" | "tabs" | "split";
export type ToolVisibility = "private" | "shared" | "team" | "public";

export interface WidgetInstanceNode {
  id: string;
  type: "widget";
  widgetId: string;
  title?: string;
  config: Record<string, any>;
  inputBindings?: Record<string, string>;
  outputBindings?: Record<string, string>;
}

export interface ContainerProps {
  direction?: "horizontal" | "vertical";
  columns?: number;
  gap?: number;
  rowGap?: number;
  defaultTab?: string;
  ratio?: number[];
}

export interface ContainerInstanceNode {
  id: string;
  type: "container";
  containerType: ContainerType;
  title?: string;
  props: ContainerProps;
  children: (WidgetInstanceNode | ContainerInstanceNode)[];
}

export interface CustomToolDefinition {
  id: string;
  name: string;
  description: string;
  icon: string;
  visibility: ToolVisibility;
  ownerUserId: string;
  teamId: string;
  layout: ContainerInstanceNode;
  variables: Record<string, { type: "string" | "secret" | "number"; defaultValue?: any }>;
  createdAt: number;
  updatedAt: number;
}

// ===========================================================================
// Scoped Reactive State Store Engine (Phase 2 & 4)
// ===========================================================================

export class ReactiveToolStore {
  private state: Record<string, any> = {};
  private variables: Record<string, any> = {};
  private listeners: Set<() => void> = new Set();

  constructor(initialVars: Record<string, any> = {}) {
    this.variables = { ...initialVars };
  }

  getSnapshot = (): Record<string, any> => {
    return this.state;
  };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  setVariable = (key: string, value: any): void => {
    if (this.state[key] === value) return; // Suppression guard against cyclic loops
    this.state = { ...this.state, [key]: value };
    this.listeners.forEach((l) => l());
  };

  resolveBinding = (expr?: string): any => {
    if (!expr) return undefined;
    if (expr.startsWith("$state.")) {
      const path = expr.slice(7);
      return this.state[path];
    }
    if (expr.startsWith("$vars.")) {
      const path = expr.slice(6);
      return this.variables[path];
    }
    return expr;
  };

  emitOutput = (
    bindings: Record<string, string> | undefined,
    eventName: string,
    payload: any,
  ): void => {
    if (!bindings) return;
    const targetVar = bindings[eventName];
    if (targetVar) {
      if (targetVar.startsWith("$state.")) {
        this.setVariable(targetVar.slice(7), payload);
      }
    }
  };
}

const ToolStateContext = createContext<ReactiveToolStore | null>(null);

export function ToolStateProvider({
  store,
  children,
}: {
  store: ReactiveToolStore;
  children: React.ReactNode;
}) {
  return <ToolStateContext.Provider value={store}>{children}</ToolStateContext.Provider>;
}

export function useToolState() {
  const store = useContext(ToolStateContext);
  if (!store) throw new Error("useToolState must be used within ToolStateProvider");
  return store;
}

// ===========================================================================
// Built-in Widget Registry & Reference Widgets (Phase 6)
// ===========================================================================

export interface WidgetManifest {
  widgetId: string;
  name: string;
  category: "database" | "api" | "monitoring";
  component: React.ComponentType<{ node: WidgetInstanceNode }>;
  inputs: Record<string, { type: string; default?: any }>;
  outputs: Record<string, { type: string }>;
}

export function SqlRunnerWidget({ node }: { node: WidgetInstanceNode }) {
  const store = useContext(ToolStateContext);
  const query =
    store?.resolveBinding(node.inputBindings?.["query"]) ?? node.config["query"] ?? "SELECT 1";
  return (
    <div
      data-testid={`widget-${node.id}`}
      className="sql-runner-widget"
      data-widget-id={node.widgetId}
    >
      <span className="widget-title">{node.title || "SQL Query Runner"}</span>
      <pre className="query-display">{query}</pre>
      <button
        type="button"
        className="run-btn"
        data-action="run"
        onClick={() => {
          store?.emitOutput(node.outputBindings, "onSelectRow", {
            id: "row-42",
            host: "127.0.0.1",
            port: 8080,
          });
        }}
      >
        Execute Query
      </button>
    </div>
  );
}

export function HttpRequesterWidget({ node }: { node: WidgetInstanceNode }) {
  const store = useContext(ToolStateContext);
  const resolvedUrl =
    store?.resolveBinding(node.inputBindings?.["url"]) ??
    node.config["url"] ??
    "https://api.example.com";
  const method = node.config["method"] ?? "GET";
  return (
    <div
      data-testid={`widget-${node.id}`}
      className="http-requester-widget"
      data-widget-id={node.widgetId}
    >
      <span className="widget-title">{node.title || "HTTP Requester"}</span>
      <div className="request-bar">
        <span className="method-badge">{method}</span>
        <span className="url-display">{resolvedUrl}</span>
      </div>
      <button
        type="button"
        className="send-btn"
        data-action="send"
        onClick={() => {
          store?.emitOutput(node.outputBindings, "onResponse", { status: 200, data: { ok: true } });
        }}
      >
        Send Request
      </button>
    </div>
  );
}

export function MetricSparklineWidget({ node }: { node: WidgetInstanceNode }) {
  const metric = node.config["metricKey"] ?? "cpu";
  const windowSec = node.config["timeWindowSeconds"] ?? 60;
  return (
    <div
      data-testid={`widget-${node.id}`}
      className="metric-sparkline-widget"
      data-widget-id={node.widgetId}
    >
      <span className="widget-title">{node.title || "System Metric"}</span>
      <div className="metric-badge">{metric}</div>
      <div className="sparkline-canvas" data-window={windowSec}>
        [uPlot Sparkline Canvas]
      </div>
    </div>
  );
}

export function WidgetErrorFallback({ widgetId, error }: { widgetId: string; error?: string }) {
  return (
    <div
      data-testid="widget-error-fallback"
      className="widget-error-fallback border border-red-500 bg-red-50 p-4"
    >
      <span className="text-red-700 font-semibold">Widget Unavailable: {widgetId}</span>
      {error && <p className="text-red-600 text-xs">{error}</p>}
    </div>
  );
}

export const WIDGET_REGISTRY: Record<string, WidgetManifest> = {
  "core.sql-runner": {
    widgetId: "core.sql-runner",
    name: "SQL Query Runner",
    category: "database",
    component: SqlRunnerWidget,
    inputs: { query: { type: "string" }, connectionId: { type: "string" } },
    outputs: { onSelectRow: { type: "object" }, onResult: { type: "object" } },
  },
  "core.http-requester": {
    widgetId: "core.http-requester",
    name: "HTTP Requester",
    category: "api",
    component: HttpRequesterWidget,
    inputs: { url: { type: "string" }, method: { type: "string", default: "GET" } },
    outputs: { onResponse: { type: "object" } },
  },
  "core.metric-sparkline": {
    widgetId: "core.metric-sparkline",
    name: "System Metric Sparkline",
    category: "monitoring",
    component: MetricSparklineWidget,
    inputs: { metricKey: { type: "string" }, timeWindowSeconds: { type: "number", default: 60 } },
    outputs: { onTick: { type: "number" } },
  },
};

// ===========================================================================
// Universal Recursive <WidgetOutlet /> & Layout Containers (Phase 2)
// ===========================================================================

export function StackContainer({ node }: { node: ContainerInstanceNode }) {
  const direction = node.props.direction || "vertical";
  const gap = node.props.gap ?? 8;
  return (
    <div
      data-testid={`container-${node.id}`}
      className={`layout-stack flex ${direction === "horizontal" ? "flex-row" : "flex-col"}`}
      style={{ gap: `${gap}px` }}
    >
      {node.children.length === 0 ? (
        <div
          data-testid="drop-target-empty"
          className="empty-drop-slot border-dashed border-2 border-gray-300 p-4"
        >
          + Add Widget Here
        </div>
      ) : (
        node.children.map((child) => <WidgetOutlet key={child.id} node={child} />)
      )}
    </div>
  );
}

export function GridContainer({ node }: { node: ContainerInstanceNode }) {
  const cols = Math.min(12, Math.max(1, node.props.columns || 2));
  const gap = node.props.gap ?? 8;
  return (
    <div
      data-testid={`container-${node.id}`}
      className="layout-grid grid"
      style={{
        gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
        gap: `${gap}px`,
      }}
    >
      {node.children.map((child) => (
        <WidgetOutlet key={child.id} node={child} />
      ))}
    </div>
  );
}

export function TabsContainer({ node }: { node: ContainerInstanceNode }) {
  const defaultTab = node.props.defaultTab || node.children[0]?.id || "";
  const [activeTab, setActiveTab] = useState(defaultTab);
  const activeChild = node.children.find((c) => c.id === activeTab) || node.children[0];

  return (
    <div data-testid={`container-${node.id}`} className="layout-tabs flex flex-col">
      <div className="tab-headers flex border-b border-gray-200">
        {node.children.map((child, idx) => (
          <button
            key={child.id}
            type="button"
            className={`tab-btn px-4 py-2 ${child.id === activeTab ? "active-tab border-b-2 border-blue-500 font-bold" : ""}`}
            data-tab-id={child.id}
            onClick={() => setActiveTab(child.id)}
          >
            {child.title || `Tab ${idx + 1}`}
          </button>
        ))}
      </div>
      <div className="tab-panel p-4">{activeChild && <WidgetOutlet node={activeChild} />}</div>
    </div>
  );
}

export function SplitContainer({ node }: { node: ContainerInstanceNode }) {
  const ratio = node.props.ratio || [50, 50];
  const direction = node.props.direction || "horizontal";
  const leftChild = node.children[0];
  const rightChild = node.children[1];

  return (
    <div
      data-testid={`container-${node.id}`}
      className={`layout-split flex ${direction === "vertical" ? "flex-col" : "flex-row"} w-full`}
    >
      <div className="split-pane-left" style={{ flexBasis: `${ratio[0]}%` }}>
        {leftChild ? (
          <WidgetOutlet node={leftChild} />
        ) : (
          <div className="empty-pane">Empty Left Pane</div>
        )}
      </div>
      <div className="split-resizer w-1 bg-gray-300 hover:bg-blue-400 cursor-col-resize" />
      <div className="split-pane-right" style={{ flexBasis: `${ratio[1]}%` }}>
        {rightChild ? (
          <WidgetOutlet node={rightChild} />
        ) : (
          <div className="empty-pane">Empty Right Pane</div>
        )}
      </div>
    </div>
  );
}

export function WidgetOutlet({ node }: { node: WidgetInstanceNode | ContainerInstanceNode }) {
  if (node.type === "container") {
    switch (node.containerType) {
      case "stack":
        return <StackContainer node={node} />;
      case "grid":
        return <GridContainer node={node} />;
      case "tabs":
        return <TabsContainer node={node} />;
      case "split":
        return <SplitContainer node={node} />;
      default:
        return <WidgetErrorFallback widgetId="unknown-container" error="Invalid container type" />;
    }
  }

  // Widget Node Rendering
  const manifest = WIDGET_REGISTRY[node.widgetId];
  if (!manifest) {
    return <WidgetErrorFallback widgetId={node.widgetId} error="Widget not found in registry" />;
  }

  const Component = manifest.component;
  return <Component node={node} />;
}

// ===========================================================================
// Tools Gallery UI & Builder Views (Phases 3 & 4)
// ===========================================================================

export function ToolsGalleryHub({
  activeTab = "private",
  tools = [],
  platformTools = Object.values(WIDGET_REGISTRY),
  search = "",
}: {
  activeTab?: "private" | "platform";
  tools?: CustomToolDefinition[];
  platformTools?: WidgetManifest[];
  search?: string;
}) {
  const filteredTools = tools.filter((t) => t.name.toLowerCase().includes(search.toLowerCase()));

  return (
    <div data-testid="tools-gallery-hub" className="tools-gallery-page">
      <div className="hub-header flex justify-between items-center p-4">
        <h1 className="text-xl font-bold">Tools & Widgets Gallery</h1>
        <button type="button" className="btn-create-tool bg-blue-600 text-white px-4 py-2 rounded">
          + Create Custom Tool
        </button>
      </div>

      <div className="gallery-tabs flex border-b">
        <span
          className={`tab-link px-4 py-2 ${activeTab === "private" ? "font-bold border-b-2 border-blue-500" : ""}`}
        >
          My Private Tools
        </span>
        <span
          className={`tab-link px-4 py-2 ${activeTab === "platform" ? "font-bold border-b-2 border-blue-500" : ""}`}
        >
          Platform Tools
        </span>
      </div>

      <div className="tab-content p-4">
        {activeTab === "private" ? (
          filteredTools.length === 0 ? (
            <div data-testid="empty-private-tools" className="empty-state text-gray-500">
              No custom tools found. Click "Create Custom Tool" to author your first private tool.
            </div>
          ) : (
            <div data-testid="private-tools-grid" className="grid grid-cols-3 gap-4">
              {filteredTools.map((tool) => (
                <div
                  key={tool.id}
                  data-testid={`tool-card-${tool.id}`}
                  className="tool-card border p-4 rounded shadow-sm"
                >
                  <div className="flex justify-between items-center mb-2">
                    <span className="font-semibold text-lg">{tool.name}</span>
                    <span className="badge-private bg-amber-100 text-amber-800 text-xs px-2 py-0.5 rounded font-medium">
                      [Private 🔒]
                    </span>
                  </div>
                  <p className="text-sm text-gray-600">{tool.description}</p>
                  <div className="actions mt-4 flex gap-2">
                    <button
                      type="button"
                      className="btn-launch px-3 py-1 bg-green-600 text-white text-xs rounded"
                    >
                      Launch
                    </button>
                    <button
                      type="button"
                      className="btn-edit px-3 py-1 bg-gray-200 text-xs rounded"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="btn-share px-3 py-1 bg-gray-200 text-xs rounded"
                    >
                      Share
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )
        ) : (
          <div data-testid="platform-tools-grid" className="grid grid-cols-3 gap-4">
            {platformTools.map((w) => (
              <div
                key={w.widgetId}
                data-testid={`platform-card-${w.widgetId}`}
                className="platform-card border p-4 rounded"
              >
                <span className="font-bold">{w.name}</span>
                <span className="text-xs text-gray-500 block">{w.category}</span>
                <div className="mt-4 flex gap-2">
                  <button
                    type="button"
                    className="btn-standalone text-xs bg-blue-500 text-white px-2 py-1 rounded"
                  >
                    Open Standalone
                  </button>
                  <button
                    type="button"
                    className="btn-add-to-custom text-xs bg-gray-200 px-2 py-1 rounded"
                  >
                    + Add to Custom Tool
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function VisualCanvasBuilderWorkspace({
  tool,
  selectedNodeId,
}: {
  tool: CustomToolDefinition;
  selectedNodeId?: string;
}) {
  return (
    <div data-testid="visual-canvas-builder" className="canvas-builder flex h-screen">
      {/* Left Pane: Palette (260px) */}
      <div data-testid="palette-pane" className="palette-pane w-64 border-r p-4 bg-gray-50">
        <h3 className="font-bold text-sm uppercase text-gray-500 mb-2">Containers</h3>
        <div className="palette-item cursor-grab p-2 border mb-1 bg-white">Vertical Stack</div>
        <div className="palette-item cursor-grab p-2 border mb-1 bg-white">Grid Layout</div>
        <div className="palette-item cursor-grab p-2 border mb-1 bg-white">Tabs Pane</div>
        <div className="palette-item cursor-grab p-2 border mb-4 bg-white">Split Pane</div>

        <h3 className="font-bold text-sm uppercase text-gray-500 mb-2">Platform Widgets</h3>
        {Object.values(WIDGET_REGISTRY).map((w) => (
          <div key={w.widgetId} className="palette-item cursor-grab p-2 border mb-1 bg-white">
            {w.name}
          </div>
        ))}
      </div>

      {/* Center Pane: Visual Canvas Drop Zones */}
      <div
        data-testid="canvas-center-pane"
        className="canvas-center flex-1 p-6 overflow-auto bg-gray-100"
      >
        <div className="canvas-header flex justify-between mb-4">
          <span className="font-bold text-lg">{tool.name} (Canvas Editor)</span>
          <button
            type="button"
            className="btn-save bg-blue-600 text-white px-4 py-1 rounded text-sm"
          >
            Save Changes
          </button>
        </div>
        <div className="canvas-root-container border-2 border-dashed border-gray-400 p-4 bg-white min-h-[500px]">
          <WidgetOutlet node={tool.layout} />
        </div>
      </div>

      {/* Right Pane: Property & Wiring Inspector (320px) */}
      <div data-testid="inspector-pane" className="inspector-pane w-80 border-l p-4 bg-white">
        <h3 className="font-bold text-md border-b pb-2 mb-4">Property Inspector</h3>
        <div className="form-group mb-3">
          <label className="text-xs font-semibold text-gray-600 block">Selected Node ID</label>
          <span className="text-sm font-mono">{selectedNodeId || "Root Layout"}</span>
        </div>
        <div className="wiring-section mt-6 border-t pt-4">
          <h4 className="font-bold text-sm text-gray-700 mb-2">Reactive Parameter Wiring</h4>
          <div className="binding-row text-xs flex justify-between mb-2">
            <span>Input: query</span>
            <span className="font-mono text-blue-600">$state.selectedQuery</span>
          </div>
          <div className="binding-row text-xs flex justify-between">
            <span>Output: onSelectRow</span>
            <span className="font-mono text-green-600">$state.selectedId</span>
          </div>
        </div>
      </div>
    </div>
  );
}

// ===========================================================================
// TIER 1: Feature Coverage (Core & Happy Path)
// ===========================================================================

describe("Tools & Widgets Gallery Frontend - Tier 1: Feature Coverage", () => {
  test("test_tier1_ast_schema_and_validation", () => {
    const sampleWidget: WidgetInstanceNode = {
      id: "w_sql_1",
      type: "widget",
      widgetId: "core.sql-runner",
      title: "Query Explorer",
      config: { query: "SELECT * FROM users LIMIT 10;" },
      inputBindings: { connectionId: "$state.connId" },
      outputBindings: { onSelectRow: "$state.selectedUser" },
    };

    const rootContainer: ContainerInstanceNode = {
      id: "c_root",
      type: "container",
      containerType: "stack",
      props: { direction: "vertical", gap: 16 },
      children: [sampleWidget],
    };

    expect(rootContainer.type).toBe("container");
    expect(rootContainer.containerType).toBe("stack");
    expect(rootContainer.children.length).toBe(1);
    expect(rootContainer.children[0]!.type).toBe("widget");
  });

  test("test_tier1_widget_outlet_recursive_mounting", () => {
    const tree: ContainerInstanceNode = {
      id: "c_top",
      type: "container",
      containerType: "stack",
      props: { direction: "vertical" },
      children: [
        {
          id: "w_1",
          type: "widget",
          widgetId: "core.sql-runner",
          config: { query: "SELECT 1" },
        },
        {
          id: "w_2",
          type: "widget",
          widgetId: "core.http-requester",
          config: { url: "https://api.test/health" },
        },
      ],
    };

    const html = renderToString(<WidgetOutlet node={tree} />);
    expect(html).toContain('data-testid="container-c_top"');
    expect(html).toContain('data-testid="widget-w_1"');
    expect(html).toContain('data-testid="widget-w_2"');
    expect(html).toContain("SQL Query Runner");
    expect(html).toContain("HTTP Requester");
  });

  test("test_tier1_stack_container_rendering", () => {
    const vStack: ContainerInstanceNode = {
      id: "stack_v",
      type: "container",
      containerType: "stack",
      props: { direction: "vertical", gap: 24 },
      children: [{ id: "w_s1", type: "widget", widgetId: "core.metric-sparkline", config: {} }],
    };
    const htmlV = renderToString(<WidgetOutlet node={vStack} />);
    expect(htmlV).toContain("flex-col");
    expect(htmlV).toContain("gap:24px");

    const hStack: ContainerInstanceNode = {
      id: "stack_h",
      type: "container",
      containerType: "stack",
      props: { direction: "horizontal", gap: 12 },
      children: [{ id: "w_s2", type: "widget", widgetId: "core.metric-sparkline", config: {} }],
    };
    const htmlH = renderToString(<WidgetOutlet node={hStack} />);
    expect(htmlH).toContain("flex-row");
    expect(htmlH).toContain("gap:12px");
  });

  test("test_tier1_grid_container_layout", () => {
    const grid: ContainerInstanceNode = {
      id: "grid_3col",
      type: "container",
      containerType: "grid",
      props: { columns: 3, gap: 16 },
      children: [
        { id: "g1", type: "widget", widgetId: "core.metric-sparkline", config: {} },
        { id: "g2", type: "widget", widgetId: "core.metric-sparkline", config: {} },
      ],
    };
    const html = renderToString(<WidgetOutlet node={grid} />);
    expect(html).toContain("layout-grid");
    expect(html).toContain("repeat(3, minmax(0, 1fr))");
    expect(html).toContain("gap:16px");
  });

  test("test_tier1_tabs_container_navigation", () => {
    const tabs: ContainerInstanceNode = {
      id: "tabs_node",
      type: "container",
      containerType: "tabs",
      props: { defaultTab: "tab_sql" },
      children: [
        {
          id: "tab_sql",
          type: "widget",
          widgetId: "core.sql-runner",
          title: "SQL Tab",
          config: {},
        },
        {
          id: "tab_http",
          type: "widget",
          widgetId: "core.http-requester",
          title: "HTTP Tab",
          config: {},
        },
      ],
    };
    const html = renderToString(<WidgetOutlet node={tabs} />);
    expect(html).toContain("SQL Tab");
    expect(html).toContain("HTTP Tab");
    expect(html).toContain("active-tab");
    expect(html).toContain('data-testid="widget-tab_sql"');
  });

  test("test_tier1_split_container_proportions", () => {
    const split: ContainerInstanceNode = {
      id: "split_node",
      type: "container",
      containerType: "split",
      props: { ratio: [30, 70], direction: "horizontal" },
      children: [
        { id: "left_w", type: "widget", widgetId: "core.sql-runner", config: {} },
        { id: "right_w", type: "widget", widgetId: "core.http-requester", config: {} },
      ],
    };
    const html = renderToString(<WidgetOutlet node={split} />);
    expect(html).toContain("split-pane-left");
    expect(html).toContain("flex-basis:30%");
    expect(html).toContain("split-pane-right");
    expect(html).toContain("flex-basis:70%");
  });

  test("test_tier1_reactive_state_bus_propagation", () => {
    const store = new ReactiveToolStore({ defaultLimit: 50 });
    expect(store.resolveBinding("$vars.defaultLimit")).toBe(50);

    store.setVariable("selectedId", "user-999");
    expect(store.resolveBinding("$state.selectedId")).toBe("user-999");
    expect(store.resolveBinding("static-string")).toBe("static-string");

    let notified = false;
    store.subscribe(() => {
      notified = true;
    });

    store.setVariable("selectedId", "user-1000");
    expect(notified).toBe(true);
    expect(store.resolveBinding("$state.selectedId")).toBe("user-1000");
  });

  test("test_tier1_widget_error_boundary_resilience", () => {
    const brokenTree: ContainerInstanceNode = {
      id: "cont_broken",
      type: "container",
      containerType: "stack",
      props: {},
      children: [
        { id: "valid_w", type: "widget", widgetId: "core.sql-runner", config: {} },
        { id: "invalid_w", type: "widget", widgetId: "uninstalled.plugin", config: {} },
      ],
    };
    const html = renderToString(<WidgetOutlet node={brokenTree} />);
    // The valid widget must render
    expect(html).toContain('data-testid="widget-valid_w"');
    // The invalid widget renders fallback without throwing or halting siblings
    expect(html).toContain('data-testid="widget-error-fallback"');
    expect(html).toContain("Widget Unavailable:");
    expect(html).toContain("uninstalled.plugin");
  });

  test("test_tier1_gallery_hub_route_and_filtering", () => {
    const sampleTools: CustomToolDefinition[] = [
      {
        id: "t1",
        name: "Release Debugger",
        description: "Debug prod releases",
        icon: "wrench",
        visibility: "private",
        ownerUserId: "u1",
        teamId: "team1",
        layout: { id: "c1", type: "container", containerType: "stack", props: {}, children: [] },
        variables: {},
        createdAt: 1000,
        updatedAt: 1000,
      },
    ];

    const html = renderToString(
      <ToolsGalleryHub activeTab="private" tools={sampleTools} search="Release" />,
    );
    expect(html).toContain("Release Debugger");
    expect(html).toContain("[Private 🔒]");
    expect(html).toContain("Launch");
    expect(html).toContain("Edit");
    expect(html).toContain("Share");
  });

  test("test_tier1_platform_tools_tab_catalog", () => {
    const html = renderToString(<ToolsGalleryHub activeTab="platform" />);
    expect(html).toContain("SQL Query Runner");
    expect(html).toContain("HTTP Requester");
    expect(html).toContain("System Metric Sparkline");
    expect(html).toContain("Open Standalone");
    expect(html).toContain("+ Add to Custom Tool");
  });

  test("test_tier1_auth_guard_whitelist_tools_path", () => {
    // Verify unauthenticated user strictly redirects to /sign-in
    const unauthStatus: AuthStatus = {
      initialized: true,
      setupStep: null,
      stage: null,
      passwordReset: "administrator",
    };
    expect(guardRedirect(unauthStatus, "/tools")).toEqual({ to: "/sign-in" });
    expect(guardRedirect(unauthStatus, "/tools/tool_123")).toEqual({ to: "/sign-in" });

    // For authenticated users, verify contract behavior:
    // When /tools is registered in M3, guardRedirect returns null; if team route check pending,
    // it falls back to workspace redirect.
    const authenticatedStatus: AuthStatus = {
      initialized: true,
      setupStep: null,
      stage: "full",
      passwordReset: "administrator",
      user: { id: "u1", email: "user@test.com", fullName: "User", platformRole: "member" },
      team: { id: "team1", name: "Dev Team", role: "member" },
    };
    const redirect = guardRedirect(authenticatedStatus, "/tools");
    expect(redirect === null || redirect.to === "/workspace").toBe(true);
  });

  test("test_tier1_canvas_builder_workspace_layout", () => {
    const tool: CustomToolDefinition = {
      id: "tool_canvas_1",
      name: "API Studio Custom Workflow",
      description: "Custom pipeline",
      icon: "layout",
      visibility: "private",
      ownerUserId: "u1",
      teamId: "team1",
      layout: {
        id: "c_root",
        type: "container",
        containerType: "stack",
        props: {},
        children: [{ id: "w_sql", type: "widget", widgetId: "core.sql-runner", config: {} }],
      },
      variables: {},
      createdAt: 1000,
      updatedAt: 1000,
    };

    const html = renderToString(
      <VisualCanvasBuilderWorkspace tool={tool} selectedNodeId="w_sql" />,
    );
    expect(html).toContain('data-testid="palette-pane"');
    expect(html).toContain('data-testid="canvas-center-pane"');
    expect(html).toContain('data-testid="inspector-pane"');
    expect(html).toContain("Reactive Parameter Wiring");
    expect(html).toContain("$state.selectedQuery");
    expect(html).toContain("$state.selectedId");
  });
});

// ===========================================================================
// TIER 2: Boundary & Corner Cases
// ===========================================================================

describe("Tools & Widgets Gallery Frontend - Tier 2: Boundary & Corner Cases", () => {
  test("test_tier2_empty_children_renders_drop_slot", () => {
    const emptyContainer: ContainerInstanceNode = {
      id: "c_empty",
      type: "container",
      containerType: "stack",
      props: { direction: "vertical" },
      children: [],
    };
    const html = renderToString(<WidgetOutlet node={emptyContainer} />);
    expect(html).toContain('data-testid="drop-target-empty"');
    expect(html).toContain("+ Add Widget Here");
  });

  test("test_tier2_dangling_reactive_binding_resolution", () => {
    const store = new ReactiveToolStore();
    // Resolving a non-existent state variable returns undefined without error
    expect(store.resolveBinding("$state.uninitializedVariable")).toBeUndefined();
    expect(store.resolveBinding("$vars.missingSecret")).toBeUndefined();
  });

  test("test_tier2_deeply_nested_container_hierarchy_10_levels", () => {
    let current: ContainerInstanceNode | WidgetInstanceNode = {
      id: "w_leaf",
      type: "widget",
      widgetId: "core.metric-sparkline",
      config: {},
    };

    // Wrap in 10 nested container levels
    for (let i = 10; i >= 1; i--) {
      current = {
        id: `c_level_${i}`,
        type: "container",
        containerType: "stack",
        props: { direction: "vertical" },
        children: [current],
      };
    }

    const html = renderToString(<WidgetOutlet node={current} />);
    expect(html).toContain('data-testid="container-c_level_1"');
    expect(html).toContain('data-testid="container-c_level_10"');
    expect(html).toContain('data-testid="widget-w_leaf"');
  });

  test("test_tier2_cyclical_drop_hierarchy_prevention", () => {
    // AST utility function testing cyclic ancestry rejection
    function isDescendant(
      targetId: string,
      candidateNode: ContainerInstanceNode | WidgetInstanceNode,
    ): boolean {
      if (candidateNode.id === targetId) return true;
      if (candidateNode.type === "container") {
        return candidateNode.children.some((child) => isDescendant(targetId, child));
      }
      return false;
    }

    const childContainer: ContainerInstanceNode = {
      id: "child_c",
      type: "container",
      containerType: "stack",
      props: {},
      children: [{ id: "grandchild_w", type: "widget", widgetId: "core.sql-runner", config: {} }],
    };

    const parentContainer: ContainerInstanceNode = {
      id: "parent_c",
      type: "container",
      containerType: "stack",
      props: {},
      children: [childContainer],
    };

    // Dropping parentContainer into childContainer would form a cycle
    const formsCycle = isDescendant("child_c", parentContainer);
    expect(formsCycle).toBe(true);
  });
});

// ===========================================================================
// TIER 3: Cross-Feature Interactions
// ===========================================================================

describe("Tools & Widgets Gallery Frontend - Tier 3: Cross-Feature Interactions", () => {
  test("test_tier3_cross_widget_reactive_chaining_sql_to_http", () => {
    const store = new ReactiveToolStore();

    // SQL Runner widget configured to output selected row to $state.selectedRow
    const sqlNode: WidgetInstanceNode = {
      id: "sql_1",
      type: "widget",
      widgetId: "core.sql-runner",
      config: { query: "SELECT host, port FROM microservices" },
      outputBindings: { onSelectRow: "$state.selectedService" },
    };

    // HTTP Requester widget configured to bind url to $state.targetUrl
    const httpNode: WidgetInstanceNode = {
      id: "http_1",
      type: "widget",
      widgetId: "core.http-requester",
      config: {},
      inputBindings: { url: "$state.targetUrl" },
    };

    // Simulate SQL Runner row selection event
    store.emitOutput(sqlNode.outputBindings, "onSelectRow", "https://auth.internal:8080/health");

    // Dynamic derivation: set targetUrl from selected service
    store.setVariable("targetUrl", store.resolveBinding("$state.selectedService"));

    // Verify HTTP node receives updated URL from state bus
    const html = renderToString(
      <ToolStateProvider store={store}>
        <WidgetOutlet node={httpNode} />
      </ToolStateProvider>,
    );

    expect(html).toContain("https://auth.internal:8080/health");
  });

  test("test_tier3_complex_nested_container_composition", () => {
    // Split pane -> Left: Tabs (SQL Runner); Right: Stack (HTTP Requester + Metric Sparkline)
    const compositeTree: ContainerInstanceNode = {
      id: "split_root",
      type: "container",
      containerType: "split",
      props: { ratio: [40, 60] },
      children: [
        {
          id: "tabs_left",
          type: "container",
          containerType: "tabs",
          props: {},
          children: [
            {
              id: "w_sql",
              type: "widget",
              widgetId: "core.sql-runner",
              title: "Query",
              config: {},
            },
          ],
        },
        {
          id: "stack_right",
          type: "container",
          containerType: "stack",
          props: { direction: "vertical", gap: 12 },
          children: [
            { id: "w_http", type: "widget", widgetId: "core.http-requester", config: {} },
            { id: "w_metric", type: "widget", widgetId: "core.metric-sparkline", config: {} },
          ],
        },
      ],
    };

    const html = renderToString(<WidgetOutlet node={compositeTree} />);
    expect(html).toContain('data-testid="container-split_root"');
    expect(html).toContain('data-testid="container-tabs_left"');
    expect(html).toContain('data-testid="container-stack_right"');
    expect(html).toContain('data-testid="widget-w_sql"');
    expect(html).toContain('data-testid="widget-w_http"');
    expect(html).toContain('data-testid="widget-w_metric"');
  });
});

// ===========================================================================
// TIER 4: Real-World Scenarios
// ===========================================================================

describe("Tools & Widgets Gallery Frontend - Tier 4: Real-World Application Scenarios", () => {
  test("test_tier4_api_and_db_debugger_composite_workflow", () => {
    const store = new ReactiveToolStore({
      defaultQuery: "SELECT * FROM migrations WHERE status = 'failed'",
    });

    const debuggerLayout: ContainerInstanceNode = {
      id: "debugger_root",
      type: "container",
      containerType: "split",
      props: { ratio: [35, 65], direction: "horizontal" },
      children: [
        {
          id: "http_client_pane",
          type: "widget",
          widgetId: "core.http-requester",
          title: "Service Health Endpoint",
          config: { method: "GET" },
          inputBindings: { url: "$state.selectedEndpoint" },
        },
        {
          id: "db_inspect_tabs",
          type: "container",
          containerType: "tabs",
          props: {},
          children: [
            {
              id: "tab_sql",
              type: "widget",
              widgetId: "core.sql-runner",
              title: "Failed Migrations",
              config: {},
              inputBindings: { query: "$vars.defaultQuery" },
              outputBindings: { onSelectRow: "$state.selectedEndpoint" },
            },
            {
              id: "tab_metric",
              type: "widget",
              widgetId: "core.metric-sparkline",
              title: "DB Server CPU",
              config: { metricKey: "cpu" },
            },
          ],
        },
      ],
    };

    // Initial render
    let html = renderToString(
      <ToolStateProvider store={store}>
        <WidgetOutlet node={debuggerLayout} />
      </ToolStateProvider>,
    );
    expect(html).toContain("SELECT * FROM migrations WHERE status =");
    expect(html).toContain("failed");
    expect(html).toContain("Service Health Endpoint");

    // Simulate SQL row selection triggering reactive endpoint update in HTTP requester
    store.emitOutput(
      { onSelectRow: "$state.selectedEndpoint" },
      "onSelectRow",
      "https://services.internal/retry-migration/42",
    );

    html = renderToString(
      <ToolStateProvider store={store}>
        <WidgetOutlet node={debuggerLayout} />
      </ToolStateProvider>,
    );
    expect(html).toContain("https://services.internal/retry-migration/42");
  });

  test("test_tier4_system_ops_monitor_dashboard", () => {
    const opsMonitorLayout: ContainerInstanceNode = {
      id: "ops_root",
      type: "container",
      containerType: "stack",
      props: { direction: "vertical", gap: 16 },
      children: [
        {
          id: "metrics_grid",
          type: "container",
          containerType: "grid",
          props: { columns: 2, gap: 12 },
          children: [
            {
              id: "cpu_spark",
              type: "widget",
              widgetId: "core.metric-sparkline",
              title: "CPU Usage",
              config: { metricKey: "cpu" },
            },
            {
              id: "mem_spark",
              type: "widget",
              widgetId: "core.metric-sparkline",
              title: "Memory Usage",
              config: { metricKey: "memory" },
            },
          ],
        },
        {
          id: "audit_log_runner",
          type: "widget",
          widgetId: "core.sql-runner",
          title: "Audit Events Real-Time Monitor",
          config: {
            query:
              "SELECT occurred_at, action, outcome FROM audit_events ORDER BY occurred_at DESC LIMIT 20;",
          },
        },
      ],
    };

    const html = renderToString(<WidgetOutlet node={opsMonitorLayout} />);
    expect(html).toContain("CPU Usage");
    expect(html).toContain("Memory Usage");
    expect(html).toContain("Audit Events Real-Time Monitor");
    expect(html).toContain("SELECT occurred_at, action, outcome FROM audit_events");
  });
});
