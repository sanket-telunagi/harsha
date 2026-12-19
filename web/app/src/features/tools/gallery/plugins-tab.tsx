import { useNavigate } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Code2,
  FolderTree,
  Plug,
  Puzzle,
  RefreshCw,
  Terminal,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "@/components/ui/sonner";
import { isPlatformAdmin } from "@/features/auth/guard";
import { fetchAuthStatus } from "@/features/auth/status";
import {
  type ExternalPluginSummary,
  fetchExternalPlugins,
  fetchPluginDirectories,
  type PluginDirectoriesInfo,
  reloadExternalPlugins,
} from "@/features/plugins/api";

export interface PluginsTabProps {
  searchQuery?: string;
}

const STATUS_DOT: Record<ExternalPluginSummary["status"], string> = {
  running: "bg-emerald-500",
  stopped: "bg-amber-500",
  starting: "bg-sky-500 animate-pulse",
  "ui-only": "bg-sky-500",
  error: "bg-destructive",
  disabled: "bg-muted-foreground/40",
};

export function PluginsTab({ searchQuery = "" }: PluginsTabProps) {
  const navigate = useNavigate();
  const [plugins, setPlugins] = useState<ExternalPluginSummary[]>([]);
  const [dirs, setDirs] = useState<PluginDirectoriesInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloading, setReloading] = useState(false);
  const [showDirs, setShowDirs] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [pluginList, dirInfo] = await Promise.all([
        fetchExternalPlugins(),
        fetchPluginDirectories(),
      ]);
      setPlugins(pluginList);
      setDirs(dirInfo);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to load external plugins");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    void fetchAuthStatus()
      .then((status) => setIsAdmin(isPlatformAdmin(status)))
      .catch(() => setIsAdmin(false));
  }, [load]);

  const handleReload = async () => {
    setReloading(true);
    try {
      const updated = await reloadExternalPlugins();
      setPlugins(updated);
      setDirs(await fetchPluginDirectories());
      toast.success(`Reloaded ${updated.length} out-of-tree plugin(s)`);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Reload failed");
    } finally {
      setReloading(false);
    }
  };

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return plugins;
    return plugins.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.source.toLowerCase().includes(q),
    );
  }, [plugins, searchQuery]);

  const openPlugin = (plugin: ExternalPluginSummary) => {
    if (plugin.launchMode === "new_tab") {
      window.open(
        `/tools/p/${encodeURIComponent(plugin.id)}?standalone=1`,
        "_blank",
        "noopener,noreferrer",
      );
      return;
    }
    void navigate({
      to: "/tools/p/$pluginId",
      params: { pluginId: plugin.id },
    });
  };

  return (
    <div data-testid="plugins-tab" className="flex flex-col gap-16">
      <div className="flex flex-wrap items-center justify-between gap-12">
        <p className="text-xs text-muted-foreground">
          Out-of-tree private plugins from{" "}
          <span className="font-mono text-foreground">lib/ext/</span> & linked Git repositories,
          sharing <span className="font-mono text-foreground">lib/internal/</span> and{" "}
          <span className="font-mono text-foreground">lib/external/</span>.
        </p>
        <div className="flex items-center gap-8">
          <button
            type="button"
            onClick={() => void navigate({ to: "/ide" })}
            data-testid="open-ide-studio-btn"
            className="inline-flex items-center gap-6 h-32 px-12 rounded-md bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 transition cursor-pointer"
          >
            <Code2 className="size-13" />
            Build in IDE Studio
          </button>
          <button
            type="button"
            onClick={() => setShowDirs((prev) => !prev)}
            data-testid="toggle-plugin-dirs-btn"
            className="inline-flex items-center gap-6 h-32 px-12 rounded-md border border-border bg-card hover:bg-muted text-xs font-medium text-foreground transition cursor-pointer"
          >
            <FolderTree className="size-13" />
            Library Directories
            {showDirs ? <ChevronDown className="size-12" /> : <ChevronRight className="size-12" />}
          </button>
          {isAdmin ? (
            <button
              type="button"
              onClick={() => void handleReload()}
              disabled={reloading}
              data-testid="reload-plugins-btn"
              className="inline-flex items-center gap-6 h-32 px-12 rounded-md border border-border bg-card hover:bg-muted text-xs font-medium text-foreground transition cursor-pointer"
            >
              <RefreshCw className={`size-12 ${reloading ? "animate-spin" : ""}`} />
              Reload Plugins
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-6 h-32 px-12 rounded-md border border-border bg-card hover:bg-muted text-xs font-medium text-foreground transition cursor-pointer"
            >
              <RefreshCw className={`size-12 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
          )}
        </div>
      </div>

      {showDirs && dirs ? (
        <div
          data-testid="plugin-directories-panel"
          className="rounded-xl border border-border bg-card p-16 flex flex-col gap-12"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-foreground">
              JMeter-Style Library & Plugin Directory Layout
            </h3>
            <span className="text-[11px] font-mono text-muted-foreground">{dirs.libDir}</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-10">
            {dirs.directories.map((dir) => (
              <div
                key={`${dir.role}-${dir.path}`}
                className="rounded-lg border border-border bg-background/60 p-12 flex flex-col gap-4"
              >
                <div className="flex items-center justify-between gap-8">
                  <span className="text-xs font-semibold text-foreground">{dir.label}</span>
                  <span className="text-[11px] font-mono text-muted-foreground">
                    {dir.entries.length} item(s)
                  </span>
                </div>
                <code className="text-[11px] font-mono text-muted-foreground break-all">
                  {dir.path}
                </code>
                <p className="text-[11px] text-muted-foreground">{dir.description}</p>
                {dir.entries.length > 0 ? (
                  <div className="flex flex-wrap gap-4 mt-4">
                    {dir.entries.slice(0, 12).map((entry) => (
                      <span
                        key={entry}
                        className="text-[10px] font-mono px-6 py-1 rounded bg-subtle border border-line text-foreground"
                      >
                        {entry}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>

          {dirs.errors.length > 0 ? (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-10 text-xs text-amber-700 dark:text-amber-300 flex flex-col gap-4">
              <div className="flex items-center gap-6 font-semibold">
                <AlertTriangle className="size-13" /> Discovery Warnings
              </div>
              {dirs.errors.map((err) => (
                <div key={`${err.path}-${err.message}`} className="font-mono text-[11px]">
                  {err.path}: {err.message}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-16 animate-pulse">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-160 rounded-xl border border-border bg-muted/20" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div
          data-testid="plugins-empty-state"
          className="flex flex-col items-center justify-center py-48 px-24 border border-dashed border-border rounded-xl text-center bg-card/50 gap-10"
        >
          <Plug className="size-24 text-muted-foreground/60" />
          <div>
            <p className="text-xs font-semibold text-foreground">
              {plugins.length === 0
                ? "No out-of-tree plugins linked or installed yet"
                : `No plugins match "${searchQuery}"`}
            </p>
            <p className="text-xs text-muted-foreground mt-4 max-w-520">
              Scaffold a standalone private plugin in its own Git repo using the starter templates,
              then link it into <span className="font-mono text-foreground">lib/ext/</span>:
            </p>
          </div>
          <pre className="text-[11px] font-mono bg-subtle border border-line rounded-lg px-14 py-10 text-left text-foreground overflow-x-auto max-w-full">
            <Terminal className="size-11 inline mr-6 text-muted-foreground" />
            uv run harsha plugins init my-private-tool --template esm-python-uv --out
            ../my-private-tool --link
          </pre>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-16">
          {filtered.map((plugin) => (
            <div
              key={plugin.id}
              data-testid={`external-plugin-card-${plugin.id}`}
              className="flex flex-col gap-12 p-16 rounded-xl border border-border bg-card hover:border-line-selected/50 transition"
            >
              <div className="flex items-start justify-between gap-8">
                <div className="flex items-center gap-10 min-w-0">
                  <div className="size-32 rounded-lg bg-subtle border border-line text-foreground flex items-center justify-center shrink-0">
                    <Puzzle className="size-16" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-semibold text-sm text-foreground truncate">
                      {plugin.name}
                    </div>
                    <div className="text-[11px] font-mono text-muted-foreground truncate">
                      {plugin.id}@{plugin.version}
                    </div>
                  </div>
                </div>
                <span className="inline-flex items-center gap-5 text-[11px] font-mono px-6 py-2 rounded-md bg-subtle border border-line text-foreground shrink-0">
                  <span className={`size-6 rounded-full ${STATUS_DOT[plugin.status]}`} />
                  {plugin.status}
                </span>
              </div>

              <p className="text-xs text-muted-foreground leading-relaxed flex-1">
                {plugin.description || "Private out-of-tree plugin"}
              </p>

              <div className="flex flex-wrap gap-6">
                <span className="text-[11px] font-mono px-6 py-2 rounded-md bg-subtle text-muted-foreground border border-line">
                  ui:{plugin.uiMode}
                </span>
                <span className="text-[11px] font-mono px-6 py-2 rounded-md bg-subtle text-muted-foreground border border-line">
                  backend:{plugin.backendRuntime}
                </span>
                <span className="text-[11px] font-mono px-6 py-2 rounded-md bg-subtle text-muted-foreground border border-line">
                  {plugin.scope === "user" ? "my-private" : plugin.source}
                </span>
              </div>

              <div className="pt-12 border-t border-border/60 flex items-center justify-between gap-8">
                <span className="text-[11px] text-muted-foreground truncate" title={plugin.rootDir}>
                  {plugin.category}
                </span>
                <button
                  type="button"
                  onClick={() => openPlugin(plugin)}
                  data-testid={`open-plugin-${plugin.id}`}
                  className="inline-flex items-center justify-center gap-6 h-32 px-14 rounded-md bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 transition cursor-pointer shrink-0"
                >
                  Open Plugin <ArrowUpRight className="size-13" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
