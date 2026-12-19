import { useNavigate, useParams } from "@tanstack/react-router";
import {
  Activity,
  ArrowLeft,
  Check,
  Database,
  Download,
  Edit2,
  Eye,
  GitBranch,
  History,
  KeyRound,
  Layers,
  PanelLeft,
  PanelRight,
  PanelRightOpen,
  Play,
  Plus,
  Save,
  Send,
  Share2,
  Sliders,
  Terminal,
  Trash2,
  Wrench,
} from "lucide-react";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { toast } from "@/components/ui/sonner";
import { AppLayout } from "../../../shell/app-layout";
import {
  type BackendScriptConfig,
  type CustomToolDetail,
  exportCustomTool,
  fetchCustomTool,
  updateCustomTool,
} from "../api";
import type {
  ContainerInstanceNode,
  ContainerType,
  LayoutNode,
  VariableDefinition,
  WidgetInstanceNode,
} from "../ast";
import { CurrentToolProvider, currentToolFrom } from "../engine/current-tool";
import { ToolStateProvider } from "../engine/state";
import { WidgetOutlet } from "../engine/widget-outlet";
import { getWidgetCatalogItem } from "../registry";
import { ToolRenderContext } from "../widgets/marimo-app";
import { PropertyInspector } from "./property-inspector";
import { ScriptEditor } from "./script-editor";
import { HistoryDiffModal } from "./history-diff-modal";
import { MarimoNotebookPanel } from "./marimo-notebook-panel";
import { ShareModal } from "./share-modal";
import { VariablesEditor } from "./variables-editor";
import { WidgetPalette } from "./widget-palette";
import { WiringEditor } from "./wiring-editor";

export function CanvasBuilder() {
  const params = useParams({ strict: false });
  const toolId = (params as any)?.toolId as string;
  const navigate = useNavigate();

  const [tool, setTool] = useState<CustomToolDetail | null>(null);
  const [layout, setLayout] = useState<ContainerInstanceNode | null>(null);
  const [backendScript, setBackendScript] = useState<BackendScriptConfig | null>(null);
  const [variables, setVariables] = useState<Record<string, VariableDefinition>>({});
  const [variableValues, setVariableValues] = useState<Record<string, any>>({});
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [activeInspectorTab, setActiveInspectorTab] = useState<
    "properties" | "wiring" | "script" | "variables"
  >("properties");
  const [mode, setMode] = useState<"edit" | "split" | "preview">("edit");
  const [showPalette, setShowPalette] = useState(true);
  const [showInspector, setShowInspector] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  const handleModeChange = (next: "edit" | "split" | "preview") => {
    setMode(next);
    if (next === "split") {
      // Auto-collapse left palette in Side-by-Side mode so canvas + preview have generous width
      setShowPalette(false);
    } else if (next === "edit") {
      setShowPalette(true);
    }
  };
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [isShareOpen, setIsShareOpen] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isMarimoOpen, setIsMarimoOpen] = useState(false);

  useEffect(() => {
    if (!toolId) return;
    void (async () => {
      try {
        const data = await fetchCustomTool(toolId);
        setTool(data);
        setLayout(data.layout);
        setBackendScript(data.backendScript ?? data.backend_script ?? null);
        setVariables(data.variables ?? {});
        setVariableValues(data.variableValues ?? {});
        if (data.layout) {
          setSelectedNodeId(data.layout.id);
        }
      } catch (err) {
        console.error("Failed to load tool", err);
      }
    })();
  }, [toolId]);

  // Recursively find a node by ID in layout tree
  const findNode = useCallback((node: LayoutNode, id: string): LayoutNode | null => {
    if (node.id === id) return node;
    if (node.type === "container" && node.children) {
      for (const child of node.children) {
        const found = findNode(child, id);
        if (found) return found;
      }
    }
    return null;
  }, []);

  // Recursively update a node in layout tree
  const updateNodeInTree = useCallback(
    (current: ContainerInstanceNode, updated: LayoutNode): ContainerInstanceNode => {
      if (current.id === updated.id) {
        return updated as ContainerInstanceNode;
      }
      return {
        ...current,
        children: current.children.map((child) => {
          if (child.id === updated.id) {
            return updated;
          }
          if (child.type === "container") {
            return updateNodeInTree(child as ContainerInstanceNode, updated);
          }
          return child;
        }),
      };
    },
    [],
  );

  // Recursively remove a node by ID
  const removeNodeFromTree = useCallback(
    (current: ContainerInstanceNode, idToRemove: string): ContainerInstanceNode => {
      return {
        ...current,
        children: current.children
          .filter((child) => child.id !== idToRemove)
          .map((child) => {
            if (child.type === "container") {
              return removeNodeFromTree(child as ContainerInstanceNode, idToRemove);
            }
            return child;
          }),
      };
    },
    [],
  );

  // Add child to currently selected container or root
  const addChildToContainer = useCallback(
    (newChild: LayoutNode) => {
      if (!layout) return;
      let targetContainerId = selectedNodeId || layout.id;
      const target = findNode(layout, targetContainerId);
      if (!target || target.type !== "container") {
        targetContainerId = layout.id;
      }

      const appendChild = (node: ContainerInstanceNode): ContainerInstanceNode => {
        if (node.id === targetContainerId) {
          return {
            ...node,
            children: [...node.children, newChild],
          };
        }
        return {
          ...node,
          children: node.children.map((child) => {
            if (child.type === "container") {
              return appendChild(child as ContainerInstanceNode);
            }
            return child;
          }),
        };
      };

      const newLayout = appendChild(layout);
      setLayout(newLayout);
      setSelectedNodeId(newChild.id);
    },
    [layout, selectedNodeId, findNode],
  );

  const handleAddContainer = (type: ContainerType) => {
    const newContainer: ContainerInstanceNode = {
      id: `c_${type}_${Date.now().toString(36)}`,
      type: "container",
      containerType: type,
      props: type === "grid" ? { columns: 2, gap: 16 } : { direction: "vertical", gap: 16 },
      children: [],
    };
    addChildToContainer(newContainer);
  };

  const handleAddWidget = (widgetId: string) => {
    const catalogItem = getWidgetCatalogItem(widgetId);
    const newWidget: WidgetInstanceNode = {
      id: `w_${Date.now().toString(36)}`,
      type: "widget",
      widgetId,
      title: catalogItem?.title ?? widgetId,
      config: structuredClone(catalogItem?.defaultConfig ?? {}),
      inputBindings: {},
      outputBindings: {},
    };
    addChildToContainer(newWidget);
  };

  const handleExport = async () => {
    if (!tool) return;
    try {
      const manifest = await exportCustomTool(tool.id);
      const blob = new Blob([`${JSON.stringify(manifest, null, 2)}\n`], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${manifest.id}.tool.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      toast.error(`Export failed: ${err?.message || "Unknown error"}`);
    }
  };

  const handleUpdateNode = (updated: LayoutNode) => {
    if (!layout) return;
    const newLayout = updateNodeInTree(layout, updated);
    setLayout(newLayout);
  };

  const handleDeleteNode = (id: string) => {
    if (!layout || id === layout.id) return;
    const newLayout = removeNodeFromTree(layout, id);
    setLayout(newLayout);
    setSelectedNodeId(layout.id);
  };

  const moveNodeInTree = useCallback(
    (
      current: ContainerInstanceNode,
      id: string,
      direction: "up" | "down",
    ): ContainerInstanceNode => {
      const idx = current.children.findIndex((c) => c.id === id);
      if (idx !== -1) {
        const swapWith = direction === "up" ? idx - 1 : idx + 1;
        if (swapWith < 0 || swapWith >= current.children.length) return current;
        const nextChildren = [...current.children];
        const [item] = nextChildren.splice(idx, 1);
        nextChildren.splice(swapWith, 0, item!);
        return { ...current, children: nextChildren };
      }
      return {
        ...current,
        children: current.children.map((child) =>
          child.type === "container"
            ? moveNodeInTree(child as ContainerInstanceNode, id, direction)
            : child,
        ),
      };
    },
    [],
  );

  const handleMoveNode = (id: string, direction: "up" | "down") => {
    if (!layout || id === layout.id) return;
    setLayout(moveNodeInTree(layout, id, direction));
  };

  const availableActions = useMemo(() => {
    const names = new Set<string>(tool?.actions ?? []);
    const code = backendScript?.code ?? "";
    const fnMatches = code.matchAll(/^(?:async\s+)?def\s+([a-zA-Z][a-zA-Z0-9_]*)\s*\(/gm);
    for (const m of fnMatches) {
      if (m[1] && !m[1].startsWith("_")) names.add(m[1]);
    }
    if (names.size === 0) names.add("run");
    return Array.from(names);
  }, [tool?.actions, backendScript?.code]);

  const handleSave = async () => {
    if (!tool || !layout) return;
    setIsSaving(true);
    setSaveSuccess(false);
    try {
      const updated = await updateCustomTool(tool.id, {
        layout,
        backendScript: backendScript ?? undefined,
        variables,
        variableValues,
        gridColSpan: tool.gridColSpan ?? tool.grid_col_span ?? 2,
        gridRowSpan: tool.gridRowSpan ?? tool.grid_row_span ?? 2,
        defaultLaunchMode: tool.defaultLaunchMode ?? tool.default_launch_mode ?? "glance",
      });
      setTool(updated);
      setSaveSuccess(true);
      toast.success("Canvas layout & script saved successfully");
      setTimeout(() => setSaveSuccess(false), 2500);
    } catch (err: any) {
      console.error("Failed to save tool", err);
      toast.error("Failed to save tool: " + (err?.message || "Unknown error"));
    } finally {
      setIsSaving(false);
    }
  };

  const selectedNode = layout && selectedNodeId ? findNode(layout, selectedNodeId) : null;

  if (!tool || !layout) {
    return (
      <AppLayout wide flush>
        <div className="flex-1 flex items-center justify-center p-48 text-muted-foreground animate-pulse">
          Loading canvas workspace...
        </div>
      </AppLayout>
    );
  }

  return (
    <AppLayout activeTeamId={tool.teamId ?? tool.team_id} wide flush>
      <div
        data-testid="canvas-builder-workspace"
        className="flex-1 flex flex-col h-full bg-background overflow-hidden"
      >
        {/* Builder Top Bar */}
        <div className="h-48 border-b border-border bg-card/80 backdrop-blur px-16 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-12">
            <button
              type="button"
              onClick={() => navigate({ to: "/tools" })}
              className="p-6 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground transition"
              title="Back to Gallery"
            >
              <ArrowLeft className="size-16" />
            </button>

            <div className="flex items-center gap-8">
              <span className="font-semibold text-sm text-foreground">{tool.name}</span>
              <span className="text-[11px] px-6 py-1 rounded bg-muted text-muted-foreground font-mono">
                {tool.visibility}
              </span>
            </div>
          </div>

          {/* Center: Mode Switcher + Pane Toggles */}
          <div className="flex items-center gap-8">
            {mode !== "preview" && (
              <button
                type="button"
                onClick={() => setShowPalette((v) => !v)}
                data-testid="toggle-palette-pane"
                title={showPalette ? "Hide Palette & Tree" : "Show Palette & Tree"}
                className={`size-28 rounded-md border flex items-center justify-center transition cursor-pointer ${
                  showPalette
                    ? "border-border bg-muted text-foreground"
                    : "border-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                }`}
              >
                <PanelLeft className="size-14" />
              </button>
            )}

            <div className="flex items-center gap-4 p-2 rounded-lg bg-muted/60 border border-border/40">
              <button
                type="button"
                onClick={() => handleModeChange("edit")}
                data-testid="mode-edit-btn"
                className={`inline-flex items-center gap-6 px-10 py-4 rounded-md text-xs font-medium transition cursor-pointer ${
                  mode === "edit"
                    ? "bg-background text-foreground shadow-xs font-semibold"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Edit2 className="size-12" />
                Canvas
              </button>
              <button
                type="button"
                onClick={() => handleModeChange("split")}
                data-testid="mode-split-btn"
                className={`inline-flex items-center gap-6 px-10 py-4 rounded-md text-xs font-medium transition cursor-pointer ${
                  mode === "split"
                    ? "bg-background text-foreground shadow-xs font-semibold"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <PanelRightOpen className="size-12" />
                Side-by-Side
              </button>
              <button
                type="button"
                onClick={() => handleModeChange("preview")}
                data-testid="mode-preview-btn"
                className={`inline-flex items-center gap-6 px-10 py-4 rounded-md text-xs font-medium transition cursor-pointer ${
                  mode === "preview"
                    ? "bg-background text-foreground shadow-xs font-semibold"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Eye className="size-12" />
                Live Preview
              </button>
            </div>

            {mode !== "preview" && (
              <button
                type="button"
                onClick={() => setShowInspector((v) => !v)}
                data-testid="toggle-inspector-pane"
                title={showInspector ? "Hide Inspector" : "Show Inspector"}
                className={`size-28 rounded-md border flex items-center justify-center transition cursor-pointer ${
                  showInspector
                    ? "border-border bg-muted text-foreground"
                    : "border-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                }`}
              >
                <PanelRight className="size-14" />
              </button>
            )}
          </div>

          {/* Right Action Buttons */}
          <div className="flex items-center gap-8">
            <button
              type="button"
              onClick={() => setIsMarimoOpen(true)}
              data-testid="builder-marimo-btn"
              className="inline-flex items-center gap-6 h-32 px-12 rounded-md border border-border text-xs font-semibold hover:bg-muted transition text-foreground"
            >
              <Play className="w-13 h-13" />
              Marimo App
            </button>
            <button
              type="button"
              onClick={() => setIsHistoryOpen(true)}
              data-testid="builder-history-btn"
              className="inline-flex items-center gap-6 h-32 px-12 rounded-md border border-border text-xs font-semibold hover:bg-muted transition text-foreground"
            >
              <History className="w-13 h-13" />
              History
            </button>
            {(tool.isOwner ?? tool.is_owner) && (
              <button
                type="button"
                onClick={() => setIsShareOpen(true)}
                data-testid="builder-share-btn"
                className="inline-flex items-center gap-6 h-32 px-12 rounded-md border border-border text-xs font-semibold hover:bg-muted transition text-foreground"
              >
                <Share2 className="size-12" />
                Share
              </button>
            )}

            <button
              type="button"
              onClick={handleExport}
              data-testid="export-tool-btn"
              title="Download as tool.json (definitions and defaults, no stored values)"
              className="inline-flex items-center gap-6 h-32 px-12 rounded-md border border-border text-xs font-semibold hover:bg-muted transition text-foreground"
            >
              <Download className="size-12" />
              Export
            </button>

            <button
              type="button"
              onClick={handleSave}
              disabled={isSaving}
              data-testid="save-canvas-btn"
              className="inline-flex items-center gap-6 h-32 px-14 rounded-md bg-secondary text-secondary-foreground text-xs font-semibold hover:bg-primary hover:text-primary-foreground transition"
            >
              {saveSuccess ? (
                <>
                  <Check className="size-12 text-emerald-500" />
                  Saved
                </>
              ) : (
                <>
                  <Save className="size-12" />
                  {isSaving ? "Saving..." : "Save"}
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => navigate({ to: "/tools/$toolId", params: { toolId: tool.id } })}
              data-testid="launch-tool-btn"
              className="inline-flex items-center gap-6 h-32 px-14 rounded-md bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 transition shadow-xs"
            >
              <Play className="size-12 fill-current" />
              Launch
            </button>
          </div>
        </div>

        {/* 3-Pane Authoring Workspace */}
        <div className="flex-1 flex overflow-hidden">
          {/* Left: Palette & Tree Pane (Toggleable in Edit & Split Modes) */}
          {(mode === "edit" || mode === "split") && showPalette && (
            <WidgetPalette
              onAddContainer={handleAddContainer}
              onAddWidget={handleAddWidget}
              rootNode={layout}
              selectedNodeId={selectedNodeId}
              onSelectNode={(id) => setSelectedNodeId(id)}
              onDeleteNode={handleDeleteNode}
              onMoveNode={handleMoveNode}
            />
          )}

          {/* Center: Canvas Drop Zones & Preview (Single or OpenCode-style Side-by-Side) */}
          {mode === "split" ? (
            <ResizablePanelGroup orientation="horizontal" className="flex-1 min-w-0">
              <ResizablePanel defaultSize={50} minSize="30%">
                <div
                  data-testid="canvas-center-viewport"
                  className="h-full bg-canvas p-20 overflow-y-auto flex flex-col"
                >
                  <div className="w-full flex-1 flex flex-col gap-12">
                    <ToolRenderContext.Provider value={{ builderEditMode: true }}>
                      <CurrentToolProvider tool={currentToolFrom(tool)}>
                        <ToolStateProvider initialVars={tool.variables}>
                          <div className="flex-1 transition border border-dashed border-line p-16 rounded-xl bg-card/40 min-h-360">
                            <WidgetOutlet node={layout} />
                          </div>
                        </ToolStateProvider>
                      </CurrentToolProvider>
                    </ToolRenderContext.Provider>
                  </div>
                </div>
              </ResizablePanel>

              <ResizableHandle withHandle />

              <ResizablePanel defaultSize={50} minSize="30%">
                <div
                  data-testid="canvas-split-preview-pane"
                  className="h-full bg-background flex flex-col overflow-hidden border-l border-border"
                >
                  <div className="h-38 px-16 border-b border-border bg-card flex items-center justify-between shrink-0">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-6">
                      <Eye className="size-12 text-accent-primary" />
                      Live Side-by-Side Preview
                    </span>
                    <span className="text-[11px] font-mono text-muted-foreground">
                      Interactive Runtime
                    </span>
                  </div>
                  <div className="flex-1 p-20 overflow-y-auto">
                    <ToolRenderContext.Provider value={{ builderEditMode: false }}>
                      <CurrentToolProvider tool={currentToolFrom(tool)}>
                        <ToolStateProvider initialVars={tool.variables}>
                          <WidgetOutlet node={layout} />
                        </ToolStateProvider>
                      </CurrentToolProvider>
                    </ToolRenderContext.Provider>
                  </div>
                </div>
              </ResizablePanel>
            </ResizablePanelGroup>
          ) : (
            <div
              data-testid="canvas-center-viewport"
              className="flex-1 bg-canvas p-24 overflow-y-auto flex flex-col"
            >
              <div className="max-w-960 mx-auto w-full flex-1 flex flex-col gap-16">
                <ToolRenderContext.Provider value={{ builderEditMode: mode === "edit" }}>
                  <CurrentToolProvider tool={currentToolFrom(tool)}>
                    <ToolStateProvider initialVars={tool.variables}>
                      <div
                        className={`flex-1 transition ${
                          mode === "edit"
                            ? "border border-dashed border-line p-16 rounded-xl bg-card/40 min-h-360"
                            : "p-0"
                        }`}
                      >
                        <WidgetOutlet node={layout} />
                      </div>
                    </ToolStateProvider>
                  </CurrentToolProvider>
                </ToolRenderContext.Provider>
              </div>
            </div>
          )}

          {/* Right: Inspector Pane (Toggleable in Edit & Split Modes) */}
          {(mode === "edit" || mode === "split") && showInspector && (
            <div
              data-testid="canvas-inspector-pane"
              className="w-300 shrink-0 border-l border-border bg-card flex flex-col h-full overflow-hidden"
            >
              {/* Inspector Navigation Tabs */}
              <div className="flex items-center border-b border-border/80 bg-muted/20">
                <button
                  type="button"
                  onClick={() => setActiveInspectorTab("properties")}
                  data-testid="tab-inspector-props"
                  className={`flex-1 py-10 text-[11px] font-semibold text-center border-b-2 flex items-center justify-center gap-4 transition ${
                    activeInspectorTab === "properties"
                      ? "border-primary text-primary bg-card"
                      : "border-transparent text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Sliders className="size-12" />
                  Properties
                </button>
                <button
                  type="button"
                  onClick={() => setActiveInspectorTab("wiring")}
                  data-testid="tab-inspector-wiring"
                  className={`flex-1 py-10 text-[11px] font-semibold text-center border-b-2 flex items-center justify-center gap-4 transition ${
                    activeInspectorTab === "wiring"
                      ? "border-primary text-primary bg-card"
                      : "border-transparent text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <GitBranch className="size-12" />
                  Wiring
                </button>
                <button
                  type="button"
                  onClick={() => setActiveInspectorTab("script")}
                  data-testid="tab-inspector-script"
                  className={`flex-1 py-10 text-[11px] font-semibold text-center border-b-2 flex items-center justify-center gap-4 transition ${
                    activeInspectorTab === "script"
                      ? "border-primary text-primary bg-card"
                      : "border-transparent text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Terminal className="size-12" />
                  Script
                </button>
                <button
                  type="button"
                  onClick={() => setActiveInspectorTab("variables")}
                  data-testid="tab-inspector-variables"
                  className={`flex-1 py-10 text-[11px] font-semibold text-center border-b-2 flex items-center justify-center gap-4 transition ${
                    activeInspectorTab === "variables"
                      ? "border-primary text-primary bg-card"
                      : "border-transparent text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <KeyRound className="size-12" />
                  Vault
                </button>
              </div>

              {/* Inspector Tab Content */}
              <div className="flex-1 overflow-hidden">
                {activeInspectorTab === "properties" && (
                  <PropertyInspector
                    selectedNode={selectedNode}
                    onUpdateNode={handleUpdateNode}
                    onDeleteNode={handleDeleteNode}
                    isRoot={selectedNode?.id === layout.id}
                    availableActions={availableActions}
                    toolGridConfig={{
                      gridColSpan: tool.gridColSpan ?? tool.grid_col_span ?? 2,
                      gridRowSpan: tool.gridRowSpan ?? tool.grid_row_span ?? 2,
                      defaultLaunchMode:
                        tool.defaultLaunchMode ?? tool.default_launch_mode ?? "glance",
                    }}
                    onUpdateToolGridConfig={(cfg) => {
                      setTool({
                        ...tool,
                        gridColSpan: cfg.gridColSpan,
                        gridRowSpan: cfg.gridRowSpan,
                        defaultLaunchMode: cfg.defaultLaunchMode,
                      });
                    }}
                  />
                )}
                {activeInspectorTab === "wiring" && (
                  <WiringEditor
                    selectedNode={selectedNode}
                    onUpdateNode={handleUpdateNode}
                    rootNode={layout}
                    variables={variables}
                  />
                )}
                {activeInspectorTab === "script" && (
                  <ScriptEditor
                    toolId={tool.id}
                    scriptConfig={backendScript}
                    savedActions={availableActions}
                    onChange={(cfg) => setBackendScript(cfg)}
                    onSave={handleSave}
                  />
                )}
                {activeInspectorTab === "variables" && (
                  <VariablesEditor
                    variables={variables}
                    variableValues={variableValues}
                    configuredSecrets={tool.configuredSecrets ?? []}
                    onChange={(updatedDefs, updatedVals) => {
                      setVariables(updatedDefs);
                      setVariableValues(updatedVals);
                    }}
                  />
                )}
              </div>
            </div>
          )}
        </div>

        <ShareModal
          isOpen={isShareOpen}
          toolId={tool.id}
          toolName={tool.name}
          currentVisibility={tool.visibility}
          onClose={() => setIsShareOpen(false)}
          onVisibilityChange={(v) => setTool({ ...tool, visibility: v })}
        />
        <HistoryDiffModal
          toolId={tool.id}
          open={isHistoryOpen}
          onClose={() => setIsHistoryOpen(false)}
          onRestored={() => {
            void fetchCustomTool(tool.id).then((updated) => {
              setTool(updated);
              setLayout(updated.layout);
              setBackendScript(updated.backendScript ?? updated.backend_script ?? null);
            });
          }}
        />
        <MarimoNotebookPanel
          toolId={tool.id}
          open={isMarimoOpen}
          onClose={() => setIsMarimoOpen(false)}
        />
      </div>
    </AppLayout>
  );
}

export default CanvasBuilder;
