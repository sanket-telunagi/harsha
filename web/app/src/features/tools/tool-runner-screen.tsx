import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { ArrowLeft, Edit3, Globe, LayoutDashboard, Lock, Users, Wrench } from "lucide-react";
import React, { useEffect, useState } from "react";
import { AppLayout } from "../../shell/app-layout";
import { type CustomToolDetail, fetchCustomTool } from "./api";
import { CurrentToolProvider, currentToolFrom } from "./engine/current-tool";
import { OpenUIToolRunner } from "./engine/openui-tool-runner";
import { ToolStateProvider } from "./engine/state";
import { WidgetOutlet } from "./engine/widget-outlet";
import "./registry";

export function ToolRunnerScreen() {
  const params = useParams({ strict: false });
  const toolId = (params as any)?.toolId as string;
  const navigate = useNavigate();
  const searchParams = useSearch({ strict: false }) as { standalone?: string } | undefined;
  const isStandalone = searchParams?.standalone === "1" || searchParams?.standalone === "true";

  const [tool, setTool] = useState<CustomToolDetail | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!toolId) return;
    void (async () => {
      setIsLoading(true);
      setError(null);
      try {
        const data = await fetchCustomTool(toolId);
        setTool(data);
      } catch (err: any) {
        setError(err?.message || "Failed to load custom tool");
      } finally {
        setIsLoading(false);
      }
    })();
  }, [toolId]);

  if (isLoading) {
    return (
      <AppLayout wide flush>
        <div className="flex-1 flex items-center justify-center p-48 text-muted-foreground animate-pulse">
          Loading custom tool...
        </div>
      </AppLayout>
    );
  }

  if (error || !tool) {
    return (
      <AppLayout wide flush>
        <div className="flex-1 flex flex-col items-center justify-center p-48 text-center">
          <div className="size-44 rounded-full bg-destructive/10 text-destructive flex items-center justify-center mb-16">
            <Wrench className="size-22" />
          </div>
          <h2 className="text-base font-semibold">Unable to load tool</h2>
          <p className="text-xs text-muted-foreground mt-4 mb-20">{error || "Tool not found"}</p>
          <button
            type="button"
            onClick={() => navigate({ to: "/tools" })}
            className="h-32 px-16 rounded-md bg-primary text-primary-foreground text-xs font-semibold"
          >
            Return to Tools Gallery
          </button>
        </div>
      </AppLayout>
    );
  }

  const viewportContent = (
    <div
      data-testid="tool-runner-screen"
      className="flex-1 flex flex-col h-full bg-background overflow-hidden"
    >
      {/* Runner Top Bar */}
      <div className="h-48 border-b border-border bg-card/60 backdrop-blur-sm px-20 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-12">
          {isStandalone ? (
            <button
              type="button"
              onClick={() => navigate({ to: "/tools" })}
              className="inline-flex items-center gap-6 h-30 px-10 rounded-md border border-border text-xs font-medium hover:bg-muted transition text-foreground"
              title="Open in Main Tester App"
            >
              <LayoutDashboard className="size-13" />
              Open in Main UI
            </button>
          ) : (
            <button
              type="button"
              onClick={() => navigate({ to: "/tools" })}
              className="p-6 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground transition"
              title="Back to Gallery"
            >
              <ArrowLeft className="size-16" />
            </button>
          )}

          <div className="flex items-center gap-8">
            <h1 className="font-semibold text-sm text-foreground">{tool.name}</h1>
            <span className="text-[11px] px-6 py-1 rounded bg-muted text-muted-foreground font-mono">
              {tool.visibility}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-8">
          {(tool.canEdit ?? tool.can_edit) && (
            <button
              type="button"
              onClick={() => navigate({ to: "/tools/$toolId/edit", params: { toolId: tool.id } })}
              data-testid="runner-edit-tool-btn"
              className="inline-flex items-center gap-6 h-30 px-12 rounded-md border border-border text-xs font-medium hover:bg-muted transition text-foreground"
            >
              <Edit3 className="size-12" />
              Edit Canvas
            </button>
          )}
        </div>
      </div>

      {/* Live Tool Container Viewport */}
      <div className="flex-1 p-24 overflow-y-auto">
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
      </div>
    </div>
  );

  if (isStandalone) {
    return viewportContent;
  }

  return (
    <AppLayout activeTeamId={tool?.teamId ?? tool?.team_id} wide flush>
      {viewportContent}
    </AppLayout>
  );
}

export default ToolRunnerScreen;
