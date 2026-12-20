import { Box, FileCode2, Plus, Sliders, Trash2 } from "lucide-react";
import React, { useEffect, useState } from "react";
import { type NotebookSummary, notebooksApi } from "@/features/notebooks/api";
import type { ContainerInstanceNode, LayoutNode, WidgetInstanceNode } from "../ast";
import { StyledSelect } from "../gallery/tool-card-shared";
import type { FilterFieldSpec } from "../widgets/ui-primitives";

export interface PropertyInspectorProps {
  selectedNode: LayoutNode | null;
  onUpdateNode: (node: LayoutNode) => void;
  onDeleteNode: (id: string) => void;
  isRoot: boolean;
  availableActions?: string[];
  toolGridConfig?: {
    gridColSpan: number;
    gridRowSpan: number;
    defaultLaunchMode: "glance" | "modal" | "new_tab";
  };
  onUpdateToolGridConfig?: (config: {
    gridColSpan: number;
    gridRowSpan: number;
    defaultLaunchMode: "glance" | "modal" | "new_tab";
  }) => void;
}

const STARTER_HTML_UI = `<div class="stack">
  <div class="card row" style="justify-content: space-between;">
    <div>
      <div class="kpi-label">Custom Tool View</div>
      <strong id="status">Ready</strong>
    </div>
    <button id="runBtn" class="btn btn-primary">Run Action</button>
  </div>
  <pre id="out">Click Run Action to fetch data...</pre>
</div>
<script>
document.getElementById("runBtn").onclick = async () => {
  const status = document.getElementById("status");
  const out = document.getElementById("out");
  status.textContent = "Running...";
  try {
    const res = await tester.run("run", {});
    status.textContent = "Complete";
    out.textContent = JSON.stringify(res.result, null, 2);
  } catch (err) {
    status.textContent = "Error";
    out.textContent = err.message || String(err);
  }
};
</script>`;

export function PropertyInspector({
  selectedNode,
  onUpdateNode,
  onDeleteNode,
  isRoot,
  availableActions = ["run"],
  toolGridConfig,
  onUpdateToolGridConfig,
}: PropertyInspectorProps) {
  const [notebooks, setNotebooks] = useState<NotebookSummary[]>([]);
  const [paramsDraft, setParamsDraft] = useState<string>("{}");
  const [paramsError, setParamsError] = useState<string | null>(null);

  const widgetId =
    selectedNode && selectedNode.type === "widget"
      ? (selectedNode as WidgetInstanceNode).widgetId
      : "";

  useEffect(() => {
    if (widgetId !== "core.marimo-app" || typeof window === "undefined") return;
    void notebooksApi
      .list()
      .then(setNotebooks)
      .catch(() => setNotebooks([]));
  }, [widgetId]);

  useEffect(() => {
    if (!selectedNode || selectedNode.type !== "widget") return;
    const raw = (selectedNode as WidgetInstanceNode).config?.parameters;
    setParamsDraft(JSON.stringify(raw ?? {}, null, 2));
    setParamsError(null);
  }, [selectedNode?.id]);

  if (!selectedNode) {
    return (
      <div
        data-testid="property-inspector-empty"
        className="flex flex-col items-center justify-center p-32 text-center text-muted-foreground h-full"
      >
        <Box className="size-32 stroke-1 mb-10 text-muted-foreground/50" />
        <span className="text-xs font-medium">Select a container or widget on canvas</span>
        <span className="text-[11px] text-muted-foreground/70 mt-4">
          Click any block to customize its properties and layout.
        </span>
      </div>
    );
  }

  const isContainer = selectedNode.type === "container";
  const widgetNode = !isContainer ? (selectedNode as WidgetInstanceNode) : null;
  const containerNode = isContainer ? (selectedNode as ContainerInstanceNode) : null;

  const handleTitleChange = (title: string) => {
    onUpdateNode({ ...selectedNode, title });
  };

  const handlePropChange = (key: string, value: any) => {
    if (containerNode) {
      onUpdateNode({
        ...containerNode,
        props: {
          ...containerNode.props,
          [key]: value,
        },
      });
    }
  };

  const handleConfigChange = (key: string, value: any) => {
    if (widgetNode) {
      onUpdateNode({
        ...widgetNode,
        config: {
          ...widgetNode.config,
          [key]: value,
        },
      });
    }
  };

  const inputClass =
    "h-32 px-10 text-xs rounded-md border border-input bg-background focus:outline-none focus:ring-1 focus:ring-ring";
  const selectClass = "h-32 text-xs";
  const labelClass = "text-xs font-medium text-muted-foreground";

  const actionOptions = availableActions.length > 0 ? availableActions : ["run"];

  return (
    <div
      data-testid="property-inspector"
      className="p-16 flex flex-col gap-16 overflow-y-auto h-full"
    >
      <div className="flex items-center justify-between pb-12 border-b border-border">
        <div className="flex items-center gap-8">
          <Sliders className="size-14 text-primary" />
          <span className="text-xs font-semibold text-foreground">
            {isContainer ? `${containerNode!.containerType} Properties` : "Widget Configuration"}
          </span>
        </div>
        {!isRoot && (
          <button
            type="button"
            onClick={() => onDeleteNode(selectedNode.id)}
            title="Remove block"
            className="p-4 text-muted-foreground hover:text-destructive transition"
          >
            <Trash2 className="size-14" />
          </button>
        )}
      </div>

      {/* Title */}
      <div className="flex flex-col gap-6">
        <label className={labelClass}>Title</label>
        <input
          type="text"
          value={selectedNode.title || ""}
          onChange={(e) => handleTitleChange(e.target.value)}
          placeholder={isContainer ? "Container Title" : "Widget Title"}
          className={inputClass}
        />
      </div>

      {/* Root Tool Bento & Launch Configuration */}
      {isRoot && toolGridConfig && onUpdateToolGridConfig && (
        <div className="flex flex-col gap-10 p-12 rounded-lg border border-border bg-subtle/60">
          <span className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
            Board &amp; Launch Settings
          </span>
          <div className="grid grid-cols-2 gap-8">
            <div className="flex flex-col gap-4">
              <label className="text-[11px] text-muted-foreground font-medium">Grid Width</label>
              <StyledSelect
                value={String(toolGridConfig.gridColSpan)}
                onValueChange={(v) =>
                  onUpdateToolGridConfig({ ...toolGridConfig, gridColSpan: Number(v) })
                }
                testId="select-grid-col-span"
                className="h-30 text-xs"
                options={[
                  { value: "1", label: "1 Col (Narrow)" },
                  { value: "2", label: "2 Cols (Standard)" },
                  { value: "3", label: "3 Cols (Wide)" },
                  { value: "4", label: "4 Cols (Full Row)" },
                ]}
              />
            </div>
            <div className="flex flex-col gap-4">
              <label className="text-[11px] text-muted-foreground font-medium">Grid Height</label>
              <StyledSelect
                value={String(toolGridConfig.gridRowSpan)}
                onValueChange={(v) =>
                  onUpdateToolGridConfig({ ...toolGridConfig, gridRowSpan: Number(v) })
                }
                testId="select-grid-row-span"
                className="h-30 text-xs"
                options={[
                  { value: "1", label: "1 Row (Compact)" },
                  { value: "2", label: "2 Rows (Default)" },
                  { value: "3", label: "3 Rows (Tall)" },
                ]}
              />
            </div>
          </div>

          <div className="flex flex-col gap-4">
            <label className="text-[11px] text-muted-foreground font-medium">
              Default Launch Mode
            </label>
            <StyledSelect
              value={toolGridConfig.defaultLaunchMode}
              onValueChange={(v) =>
                onUpdateToolGridConfig({
                  ...toolGridConfig,
                  defaultLaunchMode: v as "glance" | "modal" | "new_tab",
                })
              }
              testId="select-default-launch-mode"
              className="h-30 text-xs"
              options={[
                { value: "glance", label: "At a Glance (Fullscreen)" },
                { value: "modal", label: "Popup Modal Dialog" },
                { value: "new_tab", label: "Open in New Tab" },
              ]}
            />
          </div>
        </div>
      )}

      {/* Container Specific Controls */}
      {containerNode && (
        <>
          {containerNode.containerType === "stack" && (
            <div className="flex flex-col gap-6">
              <label className={labelClass}>Direction</label>
              <StyledSelect
                value={String(containerNode.props?.direction || "vertical")}
                onValueChange={(v) => handlePropChange("direction", v)}
                className={selectClass}
                options={[
                  { value: "vertical", label: "Vertical (Column)" },
                  { value: "horizontal", label: "Horizontal (Row)" },
                ]}
              />
            </div>
          )}

          {containerNode.containerType === "grid" && (
            <div className="flex flex-col gap-6">
              <label className={labelClass}>Columns</label>
              <StyledSelect
                value={String(Number(containerNode.props?.columns ?? 2))}
                onValueChange={(v) => handlePropChange("columns", Number(v))}
                className={selectClass}
                options={[
                  { value: "1", label: "1 Column" },
                  { value: "2", label: "2 Columns" },
                  { value: "3", label: "3 Columns" },
                  { value: "4", label: "4 Columns" },
                ]}
              />
            </div>
          )}

          {containerNode.containerType === "split" && (
            <div className="flex flex-col gap-6">
              <label className={labelClass}>Split Direction</label>
              <StyledSelect
                value={String(containerNode.props?.direction || "horizontal")}
                onValueChange={(v) => handlePropChange("direction", v)}
                className={selectClass}
                options={[
                  { value: "horizontal", label: "Left / Right" },
                  { value: "vertical", label: "Top / Bottom" },
                ]}
              />
            </div>
          )}

          {containerNode.containerType === "tabs" && (
            <div className="flex flex-col gap-6">
              <label className={labelClass}>Tab Placement</label>
              <StyledSelect
                value={String(containerNode.props?.tabPlacement || "top")}
                onValueChange={(v) => handlePropChange("tabPlacement", v)}
                className={selectClass}
                options={[
                  { value: "top", label: "Top" },
                  { value: "bottom", label: "Bottom" },
                  { value: "left", label: "Left Sidebar" },
                ]}
              />
            </div>
          )}

          <div className="flex flex-col gap-6">
            <label className={labelClass}>Gap Spacing (px)</label>
            <StyledSelect
              value={String(Number(containerNode.props?.gap ?? 16))}
              onValueChange={(v) => handlePropChange("gap", Number(v))}
              className={selectClass}
              options={[
                { value: "0", label: "0 px" },
                { value: "8", label: "8 px" },
                { value: "12", label: "12 px" },
                { value: "16", label: "16 px" },
                { value: "24", label: "24 px" },
                { value: "32", label: "32 px" },
              ]}
            />
          </div>
        </>
      )}

      {/* Widget Specific Configuration */}
      {widgetNode && (
        <div className="flex flex-col gap-12">
          {widgetNode.widgetId === "core.sql-runner" && (
            <div className="flex flex-col gap-6">
              <label className={labelClass}>Default SQL Query</label>
              <textarea
                value={String(widgetNode.config?.query || "")}
                onChange={(e) => handleConfigChange("query", e.target.value)}
                rows={4}
                className="p-10 font-mono text-xs rounded-md border border-input bg-background focus:outline-none focus:ring-1 focus:ring-ring"
              />
            </div>
          )}

          {widgetNode.widgetId === "core.http-requester" && (
            <>
              <div className="flex flex-col gap-6">
                <label className={labelClass}>Default Method</label>
                <StyledSelect
                  value={String(widgetNode.config?.method || "GET")}
                  onValueChange={(v) => handleConfigChange("method", v)}
                  className={selectClass}
                  options={[
                    { value: "GET", label: "GET" },
                    { value: "POST", label: "POST" },
                    { value: "PUT", label: "PUT" },
                    { value: "DELETE", label: "DELETE" },
                  ]}
                />
              </div>
              <div className="flex flex-col gap-6">
                <label className={labelClass}>Default URL</label>
                <input
                  type="text"
                  value={String(widgetNode.config?.url || "")}
                  onChange={(e) => handleConfigChange("url", e.target.value)}
                  placeholder="https://api.example.com"
                  className={`${inputClass} font-mono`}
                />
              </div>
            </>
          )}

          {widgetNode.widgetId === "core.metric-sparkline" && (
            <div className="flex flex-col gap-6">
              <label className={labelClass}>Default Metric</label>
              <StyledSelect
                value={String(widgetNode.config?.metricKey || "cpu")}
                onValueChange={(v) => handleConfigChange("metricKey", v)}
                className={selectClass}
                options={[
                  { value: "cpu", label: "CPU Utilization" },
                  { value: "memory", label: "Memory Usage" },
                  { value: "latency", label: "Request Latency" },
                ]}
              />
            </div>
          )}

          {widgetNode.widgetId === "core.connector.action-button" && (
            <div data-testid="inspector-action-button" className="flex flex-col gap-12">
              <div className="flex flex-col gap-6">
                <label className={labelClass}>Backend Action</label>
                <StyledSelect
                  value={String(widgetNode.config?.action || "run")}
                  onValueChange={(v) => handleConfigChange("action", v)}
                  testId="inspector-action-select"
                  className={`${selectClass} font-mono`}
                  options={actionOptions.map((a) => ({ value: a, label: a }))}
                />
              </div>
              <div className="flex flex-col gap-6">
                <label className={labelClass}>Button Label</label>
                <input
                  type="text"
                  value={String(widgetNode.config?.label ?? "")}
                  onChange={(e) => handleConfigChange("label", e.target.value)}
                  placeholder="Run"
                  className={inputClass}
                />
              </div>
              <label className="flex items-center gap-8 text-xs text-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={widgetNode.config?.showResult !== false}
                  onChange={(e) => handleConfigChange("showResult", e.target.checked)}
                />
                Show JSON result inline
              </label>
              <label className="flex items-center gap-8 text-xs text-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(widgetNode.config?.autoRun)}
                  onChange={(e) => handleConfigChange("autoRun", e.target.checked)}
                />
                Auto-run read-only action on open
              </label>
              <div className="flex flex-col gap-6">
                <label className={labelClass}>Default Parameters (JSON)</label>
                <textarea
                  value={paramsDraft}
                  onChange={(e) => {
                    const next = e.target.value;
                    setParamsDraft(next);
                    try {
                      const parsed = next.trim() ? JSON.parse(next) : {};
                      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
                        setParamsError("Must be a JSON object");
                        return;
                      }
                      setParamsError(null);
                      handleConfigChange("parameters", parsed);
                    } catch {
                      setParamsError("Invalid JSON syntax");
                    }
                  }}
                  rows={3}
                  className="p-8 font-mono text-xs rounded-md border border-input bg-background"
                />
                {paramsError && <span className="text-[11px] text-destructive">{paramsError}</span>}
              </div>
            </div>
          )}

          {widgetNode.widgetId === "core.connector.data-table" && (
            <div data-testid="inspector-data-table" className="flex flex-col gap-12">
              <div className="flex flex-col gap-6">
                <label className={labelClass}>Array Path (optional)</label>
                <input
                  type="text"
                  value={String(widgetNode.config?.path ?? "")}
                  onChange={(e) => handleConfigChange("path", e.target.value)}
                  placeholder="e.g. pods or data.items"
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div className="flex flex-col gap-6">
                <label className={labelClass}>Visible Columns (comma-separated)</label>
                <input
                  type="text"
                  value={
                    Array.isArray(widgetNode.config?.columns)
                      ? widgetNode.config.columns.join(", ")
                      : ""
                  }
                  onChange={(e) =>
                    handleConfigChange(
                      "columns",
                      e.target.value
                        .split(",")
                        .map((s) => s.trim())
                        .filter(Boolean),
                    )
                  }
                  placeholder="Leave blank to auto-detect all columns"
                  className={`${inputClass} font-mono`}
                />
              </div>
            </div>
          )}

          {widgetNode.widgetId === "core.connector.stream-view" && (
            <div data-testid="inspector-stream-view" className="flex flex-col gap-12">
              <div className="flex flex-col gap-6">
                <label className={labelClass}>Polling Action (optional)</label>
                <StyledSelect
                  value={String(widgetNode.config?.action ?? "")}
                  onValueChange={(v) => handleConfigChange("action", v)}
                  className={`${selectClass} font-mono`}
                  options={[
                    { value: "", label: "None (use bound text input)" },
                    ...actionOptions.map((a) => ({ value: a, label: a })),
                  ]}
                />
              </div>
              <div className="grid grid-cols-2 gap-8">
                <div className="flex flex-col gap-4">
                  <label className="text-[10px] text-muted-foreground font-medium">
                    Poll Interval (s)
                  </label>
                  <input
                    type="number"
                    min={2}
                    value={Number(widgetNode.config?.intervalSeconds ?? 5)}
                    onChange={(e) =>
                      handleConfigChange("intervalSeconds", Math.max(2, Number(e.target.value)))
                    }
                    className={inputClass}
                  />
                </div>
                <div className="flex flex-col gap-4">
                  <label className="text-[10px] text-muted-foreground font-medium">Max Lines</label>
                  <input
                    type="number"
                    min={50}
                    value={Number(widgetNode.config?.maxLines ?? 2000)}
                    onChange={(e) =>
                      handleConfigChange("maxLines", Math.max(50, Number(e.target.value)))
                    }
                    className={inputClass}
                  />
                </div>
              </div>
              <label className="flex items-center gap-8 text-xs text-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(widgetNode.config?.autoStart)}
                  onChange={(e) => handleConfigChange("autoStart", e.target.checked)}
                />
                Auto-start polling on open
              </label>
            </div>
          )}

          {widgetNode.widgetId === "core.connector.html-sandbox" && (
            <div data-testid="inspector-html-sandbox" className="flex flex-col gap-12">
              <div className="flex items-center justify-between">
                <label className={labelClass}>Frame Height (px)</label>
                <button
                  type="button"
                  onClick={() => handleConfigChange("html", STARTER_HTML_UI)}
                  className="text-[11px] font-medium text-primary hover:underline"
                >
                  Insert Starter UI
                </button>
              </div>
              <input
                type="number"
                min={160}
                max={1200}
                value={Number(widgetNode.config?.height ?? 320)}
                onChange={(e) =>
                  handleConfigChange("height", Math.max(160, Number(e.target.value)))
                }
                className={inputClass}
              />
              <div className="flex flex-col gap-6">
                <label className={labelClass}>HTML / CSS / JS</label>
                <textarea
                  value={String(widgetNode.config?.html ?? "")}
                  onChange={(e) => handleConfigChange("html", e.target.value)}
                  rows={10}
                  spellCheck={false}
                  className="p-8 font-mono text-[11px] rounded-md border border-input bg-background focus:outline-none focus:ring-1 focus:ring-ring"
                />
                <span className="text-[10px] text-muted-foreground">
                  Uses Harsha theme tokens (<code className="font-mono">.card</code>,{" "}
                  <code className="font-mono">.btn-primary</code>,{" "}
                  <code className="font-mono">tester.run(action, params)</code>).
                </span>
              </div>
            </div>
          )}

          {widgetNode.widgetId === "core.ui.filter-bar" && (
            <FilterBarInspector
              config={widgetNode.config ?? {}}
              onConfigChange={handleConfigChange}
              labelClass={labelClass}
              inputClass={inputClass}
              selectClass={selectClass}
            />
          )}

          {widgetNode.widgetId === "core.ui.stat-card" && (
            <div data-testid="inspector-stat-card" className="flex flex-col gap-10">
              <div className="flex flex-col gap-4">
                <label className={labelClass}>Metric Label</label>
                <input
                  type="text"
                  value={String(widgetNode.config?.label ?? "")}
                  onChange={(e) => handleConfigChange("label", e.target.value)}
                  className={inputClass}
                />
              </div>
              <div className="flex flex-col gap-4">
                <label className={labelClass}>Static Value (or bind in Wiring)</label>
                <input
                  type="text"
                  value={String(widgetNode.config?.value ?? "")}
                  onChange={(e) => handleConfigChange("value", e.target.value)}
                  className={`${inputClass} font-mono`}
                />
              </div>
              <div className="grid grid-cols-2 gap-8">
                <div className="flex flex-col gap-4">
                  <label className="text-[10px] text-muted-foreground font-medium">Prefix</label>
                  <input
                    type="text"
                    value={String(widgetNode.config?.prefix ?? "")}
                    onChange={(e) => handleConfigChange("prefix", e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div className="flex flex-col gap-4">
                  <label className="text-[10px] text-muted-foreground font-medium">Suffix</label>
                  <input
                    type="text"
                    value={String(widgetNode.config?.suffix ?? "")}
                    onChange={(e) => handleConfigChange("suffix", e.target.value)}
                    className={inputClass}
                  />
                </div>
              </div>
              <div className="flex flex-col gap-4">
                <label className={labelClass}>Delta / Status Badge</label>
                <input
                  type="text"
                  value={String(widgetNode.config?.delta ?? "")}
                  onChange={(e) => handleConfigChange("delta", e.target.value)}
                  placeholder="e.g. Healthy or +12%"
                  className={inputClass}
                />
              </div>
              <div className="flex flex-col gap-4">
                <label className={labelClass}>Tone</label>
                <StyledSelect
                  value={String(widgetNode.config?.tone ?? "default")}
                  onValueChange={(v) => handleConfigChange("tone", v)}
                  className={selectClass}
                  options={[
                    { value: "default", label: "Default" },
                    { value: "success", label: "Success" },
                    { value: "warn", label: "Warning" },
                    { value: "danger", label: "Danger" },
                  ]}
                />
              </div>
            </div>
          )}

          {widgetNode.widgetId === "core.ui.markdown" && (
            <div data-testid="inspector-markdown" className="flex flex-col gap-10">
              <div className="flex flex-col gap-4">
                <label className={labelClass}>Callout Variant</label>
                <StyledSelect
                  value={String(widgetNode.config?.variant ?? "card")}
                  onValueChange={(v) => handleConfigChange("variant", v)}
                  className={selectClass}
                  options={[
                    { value: "card", label: "Card" },
                    { value: "info", label: "Info Callout" },
                    { value: "warn", label: "Warning Callout" },
                    { value: "success", label: "Success Callout" },
                  ]}
                />
              </div>
              <div className="flex flex-col gap-4">
                <label className={labelClass}>Content</label>
                <textarea
                  value={String(widgetNode.config?.content ?? "")}
                  onChange={(e) => handleConfigChange("content", e.target.value)}
                  rows={6}
                  className="p-8 text-xs rounded-md border border-input bg-background focus:outline-none focus:ring-1 focus:ring-ring"
                />
              </div>
            </div>
          )}

          {widgetNode.widgetId === "core.ui.json-viewer" && (
            <div className="flex flex-col gap-6">
              <label className={labelClass}>Default Expanded Depth</label>
              <input
                type="number"
                min={0}
                max={6}
                value={Number(widgetNode.config?.defaultExpandedDepth ?? 2)}
                onChange={(e) => handleConfigChange("defaultExpandedDepth", Number(e.target.value))}
                className={inputClass}
              />
            </div>
          )}

          {widgetNode.widgetId === "core.marimo-app" && (
            <div data-testid="inspector-marimo-app" className="flex flex-col gap-12">
              <div className="flex flex-col gap-6">
                <label className={labelClass}>Marimo Notebook</label>
                <StyledSelect
                  value={String(widgetNode.config?.notebookId ?? "")}
                  onValueChange={(v) => handleConfigChange("notebookId", v)}
                  testId="inspector-marimo-select"
                  placeholder="Select a notebook..."
                  className={selectClass}
                  options={[
                    { value: "", label: "Select a notebook..." },
                    ...notebooks.map((nb) => ({
                      value: nb.id,
                      label: `${nb.title} (${nb.visibility})`,
                    })),
                  ]}
                />
                <input
                  type="text"
                  value={String(widgetNode.config?.notebookId ?? "")}
                  onChange={(e) => handleConfigChange("notebookId", e.target.value)}
                  placeholder="Or paste Notebook UUID"
                  className={`${inputClass} font-mono`}
                />
              </div>

              <div className="grid grid-cols-2 gap-8">
                <div className="flex flex-col gap-4">
                  <label className="text-[11px] text-muted-foreground font-medium">
                    UI Renderer
                  </label>
                  <StyledSelect
                    value={String(widgetNode.config?.renderMode ?? "iframe")}
                    onValueChange={(v) => handleConfigChange("renderMode", v)}
                    testId="inspector-marimo-rendermode"
                    className={selectClass}
                    options={[
                      { value: "iframe", label: "Full Marimo UI (Reactive)" },
                      { value: "native", label: "Headless Static Preview" },
                    ]}
                  />
                </div>
                <div className="flex flex-col gap-4">
                  <label className="text-[11px] text-muted-foreground font-medium">
                    Iframe Mode
                  </label>
                  <StyledSelect
                    value={String(widgetNode.config?.mode ?? "run")}
                    onValueChange={(v) => handleConfigChange("mode", v)}
                    className={selectClass}
                    options={[
                      { value: "run", label: "App Mode (Hide Code)" },
                      { value: "edit", label: "Edit Mode (Cells)" },
                    ]}
                  />
                </div>
              </div>

              <div className="flex flex-col gap-4">
                <label className="text-[11px] text-muted-foreground font-medium">
                  Iframe Height (px)
                </label>
                <input
                  type="number"
                  min={280}
                  max={1400}
                  value={Number(widgetNode.config?.height ?? 620)}
                  onChange={(e) =>
                    handleConfigChange("height", Math.max(280, Number(e.target.value)))
                  }
                  className={inputClass}
                />
              </div>

              <label className="flex items-center gap-8 text-xs text-foreground cursor-pointer">
                <input
                  type="checkbox"
                  checked={widgetNode.config?.passParams !== false}
                  onChange={(e) => handleConfigChange("passParams", e.target.checked)}
                />
                Pass $vars / $state via URL query params
              </label>
              <div className="flex items-center gap-6 text-[11px] text-muted-foreground p-10 rounded-md bg-subtle border border-line">
                <FileCode2 className="size-13 text-accent-primary shrink-0" />
                <span>
                  Consumers with read access run interactively without modifying notebook source.
                </span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function FilterBarInspector({
  config,
  onConfigChange,
  labelClass,
  inputClass,
  selectClass,
}: {
  config: Record<string, any>;
  onConfigChange: (key: string, value: any) => void;
  labelClass: string;
  inputClass: string;
  selectClass: string;
}) {
  const fields: FilterFieldSpec[] = Array.isArray(config.fields) ? config.fields : [];

  const updateFields = (next: FilterFieldSpec[]) => onConfigChange("fields", next);

  const addField = () => {
    updateFields([
      ...fields,
      {
        key: `field_${fields.length + 1}`,
        label: `Field ${fields.length + 1}`,
        type: "text",
        placeholder: "",
      },
    ]);
  };

  const updateField = (idx: number, patch: Partial<FilterFieldSpec>) => {
    updateFields(fields.map((f, i) => (i === idx ? { ...f, ...patch } : f)));
  };

  const removeField = (idx: number) => {
    updateFields(fields.filter((_, i) => i !== idx));
  };

  return (
    <div data-testid="inspector-filter-bar" className="flex flex-col gap-12">
      <div className="grid grid-cols-2 gap-8">
        <div className="flex flex-col gap-4">
          <label className="text-[11px] text-muted-foreground font-medium">Columns</label>
          <StyledSelect
            value={String(Number(config.columns ?? 3))}
            onValueChange={(v) => onConfigChange("columns", Number(v))}
            className={selectClass}
            options={[
              { value: "1", label: "1 Col" },
              { value: "2", label: "2 Cols" },
              { value: "3", label: "3 Cols" },
              { value: "4", label: "4 Cols" },
            ]}
          />
        </div>
        <div className="flex flex-col gap-4">
          <label className="text-[10px] text-muted-foreground font-medium">Submit Label</label>
          <input
            type="text"
            value={String(config.submitLabel ?? "Apply")}
            onChange={(e) => onConfigChange("submitLabel", e.target.value)}
            className={inputClass}
          />
        </div>
      </div>

      <div className="flex flex-col gap-6">
        <label className="flex items-center gap-8 text-xs text-foreground cursor-pointer">
          <input
            type="checkbox"
            checked={config.liveSync !== false}
            onChange={(e) => onConfigChange("liveSync", e.target.checked)}
          />
          Sync $state.&lt;key&gt; live on edit
        </label>
        <label className="flex items-center gap-8 text-xs text-foreground cursor-pointer">
          <input
            type="checkbox"
            checked={config.showSubmit !== false}
            onChange={(e) => onConfigChange("showSubmit", e.target.checked)}
          />
          Show submit button
        </label>
      </div>

      <div className="flex items-center justify-between pt-4 border-t border-border/60">
        <span className={labelClass}>Fields ({fields.length})</span>
        <button
          type="button"
          onClick={addField}
          className="inline-flex items-center gap-4 text-[11px] font-semibold text-primary hover:underline"
        >
          <Plus className="size-12" /> Add Field
        </button>
      </div>

      <div className="flex flex-col gap-8">
        {fields.map((f, idx) => (
          <div
            key={idx}
            className="p-8 rounded-lg border border-border bg-muted/20 flex flex-col gap-6"
          >
            <div className="flex items-center justify-between gap-6">
              <input
                type="text"
                value={f.key}
                onChange={(e) => updateField(idx, { key: e.target.value })}
                placeholder="state_key"
                className="flex-1 h-26 px-6 text-[11px] font-mono rounded border border-input bg-background"
              />
              <StyledSelect
                value={f.type || "text"}
                onValueChange={(v) => updateField(idx, { type: v as any })}
                className="h-28 text-xs w-96 shrink-0"
                options={[
                  { value: "text", label: "Text" },
                  { value: "number", label: "Number" },
                  { value: "select", label: "Select" },
                  { value: "boolean", label: "Toggle" },
                ]}
              />
              <button
                type="button"
                onClick={() => removeField(idx)}
                className="p-2 text-muted-foreground hover:text-destructive"
              >
                <Trash2 className="size-12" />
              </button>
            </div>
            <input
              type="text"
              value={f.label || ""}
              onChange={(e) => updateField(idx, { label: e.target.value })}
              placeholder="Field label"
              className="h-26 px-6 text-[11px] rounded border border-input bg-background"
            />
            {f.type === "select" && (
              <input
                type="text"
                value={(f.options ?? []).join(", ")}
                onChange={(e) =>
                  updateField(idx, {
                    options: e.target.value
                      .split(",")
                      .map((s) => s.trim())
                      .filter(Boolean),
                  })
                }
                placeholder="Options: dev, staging, prod"
                className="h-26 px-6 text-[11px] rounded border border-input bg-background"
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export default PropertyInspector;
