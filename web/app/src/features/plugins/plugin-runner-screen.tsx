import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { ArrowLeft, Code2, LayoutDashboard, Play, Puzzle, RotateCw, Square } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "@/components/ui/sonner";
import { isPlatformAdmin } from "@/features/auth/guard";
import { fetchAuthStatus } from "@/features/auth/status";
import { AppLayout } from "@/shell/app-layout";
import {
  type ExternalPluginDetail,
  fetchExternalPlugin,
  type PluginMarimoMode,
  restartExternalPlugin,
  startExternalPlugin,
  stopExternalPlugin,
} from "./api";
import { PluginHost } from "./plugin-host";

export function PluginRunnerScreen() {
  const params = useParams({ strict: false });
  const pluginId = (params as { pluginId?: string }).pluginId ?? "";
  const navigate = useNavigate();
  const searchParams = useSearch({ strict: false }) as { standalone?: string } | undefined;
  const isStandalone = searchParams?.standalone === "1" || searchParams?.standalone === "true";

  const [canManage, setCanManage] = useState(false);

  useEffect(() => {
    void fetchAuthStatus()
      .then((status) => setCanManage(isPlatformAdmin(status)))
      .catch(() => setCanManage(false));
  }, []);

  const [plugin, setPlugin] = useState<ExternalPluginDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadPlugin = useCallback(async () => {
    if (!pluginId) return;
    setLoading(true);
    setError(null);
    try {
      const detail = await fetchExternalPlugin(pluginId);
      setPlugin(detail);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load plugin");
    } finally {
      setLoading(false);
    }
  }, [pluginId]);

  useEffect(() => {
    void loadPlugin();
  }, [loadPlugin]);

  const handleLifecycle = async (
    action: "start" | "restart" | "stop",
    marimoMode?: PluginMarimoMode,
  ) => {
    if (!plugin) return;
    setBusy(true);
    try {
      const updated =
        action === "start"
          ? await startExternalPlugin(plugin.id, marimoMode)
          : action === "restart"
            ? await restartExternalPlugin(plugin.id, marimoMode)
            : await stopExternalPlugin(plugin.id);
      setPlugin(updated);
      toast.success(`Plugin "${updated.name}" ${action}ed`);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : `Failed to ${action} plugin`);
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <AppLayout wide flush>
        <div className="flex-1 flex items-center justify-center p-48 text-xs text-muted-foreground animate-pulse">
          Loading private plugin...
        </div>
      </AppLayout>
    );
  }

  if (error || !plugin) {
    return (
      <AppLayout wide flush>
        <div className="flex-1 flex flex-col items-center justify-center p-48 text-center">
          <div className="size-44 rounded-full bg-destructive/10 text-destructive flex items-center justify-center mb-16">
            <Puzzle className="size-22" />
          </div>
          <h2 className="text-base font-semibold">Plugin unavailable</h2>
          <p className="text-xs text-muted-foreground mt-4 mb-20">{error || "Plugin not found"}</p>
          <button
            type="button"
            onClick={() => navigate({ to: "/tools" })}
            className="h-32 px-16 rounded-md bg-primary text-primary-foreground text-xs font-semibold cursor-pointer"
          >
            Return to Tools
          </button>
        </div>
      </AppLayout>
    );
  }

  const content = (
    <div
      data-testid="plugin-runner-screen"
      className="flex-1 flex flex-col h-full bg-background overflow-hidden"
    >
      <div className="h-48 border-b border-border bg-card/70 backdrop-blur-sm px-20 flex items-center justify-between gap-12 shrink-0">
        <div className="flex items-center gap-10 min-w-0">
          {isStandalone ? (
            <button
              type="button"
              onClick={() => navigate({ to: "/tools" })}
              className="inline-flex items-center gap-6 h-30 px-10 rounded-md border border-border text-xs font-medium hover:bg-muted transition text-foreground cursor-pointer"
            >
              <LayoutDashboard className="size-13" />
              Open in Main UI
            </button>
          ) : (
            <button
              type="button"
              onClick={() => navigate({ to: "/tools" })}
              className="p-6 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground transition cursor-pointer"
              title="Back to Tools"
            >
              <ArrowLeft className="size-16" />
            </button>
          )}
          <div className="flex items-center gap-8 min-w-0">
            <h1 className="font-semibold text-sm text-foreground truncate">{plugin.name}</h1>
            <span className="text-[11px] px-6 py-1 rounded bg-subtle border border-line text-muted-foreground font-mono">
              v{plugin.version}
            </span>
            <span className="text-[11px] px-6 py-1 rounded bg-subtle border border-line text-muted-foreground font-mono">
              {plugin.source}
            </span>
            <span className="text-[11px] px-6 py-1 rounded bg-subtle border border-line text-muted-foreground font-mono">
              {plugin.ui.mode}/{plugin.backendRuntime}
            </span>
          </div>
        </div>

        {canManage && (plugin.backendRuntime !== "none" || plugin.ui.mode === "marimo") ? (
          <div className="flex items-center gap-6 shrink-0">
            {plugin.ui.mode === "marimo" ? (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleLifecycle("restart", "run")}
                  className="inline-flex items-center gap-6 h-28 px-10 rounded-md border border-border bg-background hover:bg-muted text-xs font-medium cursor-pointer"
                  title="Run Marimo App"
                >
                  <Play className="size-12" /> Run Mode
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleLifecycle("restart", "edit")}
                  className="inline-flex items-center gap-6 h-28 px-10 rounded-md border border-border bg-background hover:bg-muted text-xs font-medium cursor-pointer"
                  title="Edit Marimo Cells"
                >
                  <Code2 className="size-12" /> Edit Cells
                </button>
              </>
            ) : null}
            {plugin.status !== "running" ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleLifecycle("start")}
                className="inline-flex items-center gap-6 h-28 px-10 rounded-md border border-border bg-background hover:bg-muted text-xs font-medium cursor-pointer"
              >
                <Play className="size-12" /> Start Worker
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleLifecycle("restart")}
                  className="inline-flex items-center gap-6 h-28 px-10 rounded-md border border-border bg-background hover:bg-muted text-xs font-medium cursor-pointer"
                >
                  <RotateCw className="size-12" /> Restart
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleLifecycle("stop")}
                  className="inline-flex items-center gap-6 h-28 px-10 rounded-md border border-border bg-background hover:bg-muted text-xs font-medium cursor-pointer"
                >
                  <Square className="size-12" /> Stop
                </button>
              </>
            )}
          </div>
        ) : null}
      </div>

      <div className="flex-1 p-24 overflow-y-auto">
        <div className="max-w-1200 mx-auto w-full">
          <PluginHost plugin={plugin} />
        </div>
      </div>
    </div>
  );

  if (isStandalone) {
    return content;
  }

  return (
    <AppLayout wide flush>
      {content}
    </AppLayout>
  );
}

export default PluginRunnerScreen;
