import { useNavigate } from "@tanstack/react-router";
import { Code2, Edit3, ExternalLink, Maximize2, Play, Wrench, X } from "lucide-react";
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

export interface ToolSidePanelProps {
  toolId: string;
  onClose: () => void;
  onOpenModal?: (toolId: string) => void;
}

/**
 * OpenCode-style docked side-by-side runner panel for Tools Gallery.
 * Renders native React widgets and zero-iframe Marimo UI right alongside the gallery.
 */
export function ToolSidePanel({ toolId, onClose, onOpenModal }: ToolSidePanelProps) {
  const navigate = useNavigate();
  const [tool, setTool] = useState<CustomToolDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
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
    let cancelled = false;
    setIsLoading(true);
    setError(null);
    fetchCustomTool(toolId)
      .then((data) => {
        if (!cancelled) setTool(data);
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || "Failed to load custom tool");
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [toolId]);

  const canEdit = Boolean(tool?.canEdit ?? tool?.can_edit);
  const effectiveMarimoTabMode = marimoTabMode === "edit" && !canEdit ? "run" : marimoTabMode;

  return (
    <aside
      data-testid="tool-side-panel"
      className="flex flex-col h-full min-h-0 bg-canvas border-l border-border overflow-hidden"
    >
      {/* Unified h-48 Header */}
      <div className="h-48 shrink-0 border-b border-border bg-card px-16 flex items-center justify-between gap-8">
        <div className="flex items-center gap-8 min-w-0">
          <div className="size-28 rounded-md bg-subtle border border-line text-foreground flex items-center justify-center shrink-0">
            <Wrench className="size-13" />
          </div>
          <span className="text-xs font-semibold text-foreground truncate">
            {tool?.name || "Loading tool..."}
          </span>
          {tool?.visibility && (
            <div className="shrink-0">
              <ToolVisibilityBadge visibility={tool.visibility} />
            </div>
          )}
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
                data-testid="side-panel-marimo-mode-edit"
                className={`h-22 px-7 rounded text-[11px] font-medium inline-flex items-center gap-3 transition cursor-pointer disabled:opacity-45 ${
                  effectiveMarimoTabMode === "edit"
                    ? "bg-background text-indigo-600 dark:text-indigo-300 font-semibold shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Code2 className="size-11" />
                Edit
              </button>
              <button
                type="button"
                onClick={() => setMarimoTabMode("run")}
                data-testid="side-panel-marimo-mode-run"
                className={`h-22 px-7 rounded text-[11px] font-medium inline-flex items-center gap-3 transition cursor-pointer ${
                  effectiveMarimoTabMode === "run"
                    ? "bg-background text-emerald-600 dark:text-emerald-300 font-semibold shadow-2xs"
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
              onClick={() => navigate({ to: "/tools/$toolId/edit", params: { toolId } })}
              data-testid="side-panel-edit-btn"
              title="Edit in Canvas Builder"
              className="inline-flex items-center gap-4 h-28 px-10 rounded-md border border-border bg-background hover:bg-muted text-xs font-medium text-foreground transition"
            >
              <Edit3 className="size-12" />
              Edit
            </button>
          )}
          {onOpenModal && (
            <button
              type="button"
              onClick={() => onOpenModal(toolId)}
              data-testid="side-panel-modal-btn"
              title="Expand to Modal"
              className="size-28 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center transition"
            >
              <Maximize2 className="size-13" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              const url = resolveToolNewTabUrl(
                toolId,
                tool,
                marimoWidget ? effectiveMarimoTabMode : undefined,
              );
              window.open(url, "_blank", "noopener,noreferrer");
            }}
            title={
              marimoWidget
                ? `Open Marimo in New Tab (${effectiveMarimoTabMode} mode)`
                : "Open in New Tab"
            }
            className="size-28 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center transition"
          >
            <ExternalLink className="size-13" />
          </button>
          <button
            type="button"
            onClick={onClose}
            data-testid="side-panel-close-btn"
            title="Close Side Panel"
            className="size-28 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center transition"
          >
            <X className="size-14" />
          </button>
        </div>
      </div>

      {/* Side Panel Content */}
      <div className="flex-1 overflow-y-auto p-16">
        {isLoading && (
          <div className="flex items-center justify-center h-full text-xs text-muted-foreground animate-pulse">
            Loading tool...
          </div>
        )}
        {error && (
          <div className="p-12 rounded-lg border border-destructive/30 bg-destructive/10 text-xs text-destructive">
            {error}
          </div>
        )}
        {!isLoading && !error && tool && (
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
        )}
      </div>
    </aside>
  );
}
