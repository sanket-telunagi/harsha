import { useNavigate } from "@tanstack/react-router";
import { Code2, Edit3, ExternalLink, Maximize2, Minimize2, Play, Wrench, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  type CustomToolDetail,
  fetchCustomTool,
  findMarimoWidgetNode,
  resolveToolNewTabUrl,
} from "../api";
import { CurrentToolProvider, currentToolFrom } from "../engine/current-tool";
import { OpenUIToolRunner } from "../engine/openui-tool-runner";
import { ToolStateProvider } from "../engine/state";
import { WidgetOutlet } from "../engine/widget-outlet";
import "../registry";
import { ToolVisibilityBadge } from "./tool-card-shared";

export interface ToolModalRunnerProps {
  toolId: string | null;
  onClose: () => void;
}

export function ToolModalRunner({ toolId, onClose }: ToolModalRunnerProps) {
  const navigate = useNavigate();
  const [tool, setTool] = useState<CustomToolDetail | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isMaximized, setIsMaximized] = useState(false);
  const [marimoTabMode, setMarimoTabMode] = useState<"edit" | "run">("edit");

  const marimoWidget = useMemo(
    () => (tool?.layout ? findMarimoWidgetNode(tool.layout) : null),
    [tool],
  );

  useEffect(() => {
    if (marimoWidget) {
      setMarimoTabMode(marimoWidget.mode === "edit" ? "edit" : "run");
    }
  }, [marimoWidget]);

  useEffect(() => {
    if (!toolId) {
      setTool(null);
      return;
    }
    setIsLoading(true);
    setError(null);
    fetchCustomTool(toolId)
      .then((data) => setTool(data))
      .catch((err) => setError(err?.message || "Failed to load custom tool"))
      .finally(() => setIsLoading(false));
  }, [toolId]);

  if (!toolId) return null;

  const canEdit = Boolean(tool?.canEdit ?? tool?.can_edit);
  const effectiveMarimoTabMode = marimoTabMode === "edit" && !canEdit ? "run" : marimoTabMode;

  const handleOpenInNewTab = () => {
    const url = resolveToolNewTabUrl(
      toolId,
      tool,
      marimoWidget ? effectiveMarimoTabMode : undefined,
    );
    window.open(url, "_blank", "noopener,noreferrer");
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-testid="tool-modal-runner"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-16 animate-in fade-in"
    >
      <div
        className={`bg-card border border-border shadow-2xl rounded-xl flex flex-col overflow-hidden transition-[color,background-color,border-color,opacity,transform] duration-200 ${
          isMaximized ? "w-[98vw] h-[96vh]" : "w-full max-w-5xl h-[85vh]"
        }`}
      >
        {/* Unified h-48 Modal Header */}
        <div className="h-48 border-b border-border bg-card px-16 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-10 min-w-0">
            <div className="size-28 rounded-md bg-subtle border border-line text-foreground flex items-center justify-center shrink-0">
              <Wrench className="size-14" />
            </div>
            <div className="flex items-center gap-8 min-w-0">
              <h2 className="text-sm font-semibold text-foreground truncate">
                {tool?.name || "Loading Tool..."}
              </h2>
              {tool?.visibility && <ToolVisibilityBadge visibility={tool.visibility} />}
            </div>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            {marimoWidget && (
              <div
                className="flex items-center bg-subtle/80 border border-border rounded-md p-2"
                title="Mode used when opening Marimo in a new tab"
              >
                <button
                  type="button"
                  disabled={!canEdit}
                  onClick={() => setMarimoTabMode("edit")}
                  data-testid="modal-marimo-mode-edit"
                  className={`h-22 px-7 rounded text-[11px] font-medium inline-flex items-center gap-3 transition cursor-pointer disabled:opacity-45 ${
                    effectiveMarimoTabMode === "edit"
                      ? "bg-background text-indigo-600 dark:text-indigo-300 font-semibold"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Code2 className="size-11" />
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => setMarimoTabMode("run")}
                  data-testid="modal-marimo-mode-run"
                  className={`h-22 px-7 rounded text-[11px] font-medium inline-flex items-center gap-3 transition cursor-pointer ${
                    effectiveMarimoTabMode === "run"
                      ? "bg-background text-emerald-600 dark:text-emerald-300 font-semibold"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Play className="size-11" />
                  Run
                </button>
              </div>
            )}
            {canEdit && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  navigate({ to: "/tools/$toolId/edit", params: { toolId } });
                }}
                className="inline-flex items-center gap-4 h-28 px-10 rounded-md border border-border bg-background hover:bg-muted text-xs font-medium text-foreground transition"
              >
                <Edit3 className="size-12" />
                Edit
              </button>
            )}
            <button
              type="button"
              onClick={handleOpenInNewTab}
              data-testid="modal-open-newtab-btn"
              className="size-28 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center transition"
              title={
                marimoWidget
                  ? `Open Marimo in new tab (${effectiveMarimoTabMode} mode)`
                  : "Open in new browser tab"
              }
            >
              <ExternalLink className="size-14" />
            </button>
            <button
              type="button"
              onClick={() => setIsMaximized((prev) => !prev)}
              data-testid="modal-toggle-maximize-btn"
              className="size-28 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center transition"
              title={isMaximized ? "Restore size" : "Maximize dialog"}
            >
              {isMaximized ? <Minimize2 className="size-14" /> : <Maximize2 className="size-14" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              data-testid="modal-close-btn"
              className="size-28 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center transition"
              title="Close modal"
            >
              <X className="size-15" />
            </button>
          </div>
        </div>

        {/* Modal Content */}
        <div className="flex-1 overflow-y-auto p-20 bg-canvas/50">
          {isLoading && (
            <div className="flex items-center justify-center h-full text-xs text-muted-foreground animate-pulse">
              Loading tool components...
            </div>
          )}

          {error && (
            <div className="flex flex-col items-center justify-center h-full gap-8 text-center">
              <p className="text-xs text-destructive font-medium">{error}</p>
              <button
                type="button"
                onClick={onClose}
                className="h-30 px-12 rounded-md border border-border bg-card text-foreground text-xs font-medium hover:bg-muted"
              >
                Close
              </button>
            </div>
          )}

          {tool && tool.layout && (
            <div className="max-w-1200 mx-auto w-full">
              <CurrentToolProvider tool={currentToolFrom(tool)}>
                <ToolStateProvider initialVars={tool.variables}>
                  {(() => {
                    const openUiCode =
                      (tool as any).openui_script || (tool.layout as any)?.openui || "";
                    return openUiCode ? (
                      <OpenUIToolRunner script={openUiCode} />
                    ) : (
                      <WidgetOutlet node={tool.layout} />
                    );
                  })()}
                </ToolStateProvider>
              </CurrentToolProvider>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default ToolModalRunner;
