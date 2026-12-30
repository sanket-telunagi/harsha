import {
  Code2,
  Cpu,
  Database,
  Download,
  ExternalLink,
  FileCode2,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Server,
  Share2,
  Square,
  Trash2,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerChanges } from "@/api/live-sync";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { toast } from "@/components/ui/sonner";
import { type AuthStatus, fetchAuthStatus } from "@/features/auth";
import {
  type NotebookDetail,
  type NotebookMode,
  type NotebookRuntimeMode,
  type NotebookSummary,
  notebooksApi,
} from "@/features/notebooks/api";
import { ConnectionsDrawer } from "@/features/notebooks/connections-drawer";
import { CreateNotebookDialog } from "@/features/notebooks/create-notebook-dialog";
import { ShareNotebookDialog } from "@/features/notebooks/share-notebook-dialog";
import { formatRelativeTime } from "@/lib/format";

type FilterScope = "all" | "mine" | "team" | "shared";

const MARIMO_IFRAME_SANDBOX =
  "allow-scripts allow-same-origin allow-forms allow-downloads allow-popups allow-modals allow-clipboard-read allow-clipboard-write";

export interface MarimoNotebooksTabProps {
  searchQuery: string;
  onCountChange?: (count: number) => void;
}

export function MarimoNotebooksTab({ searchQuery, onCountChange }: MarimoNotebooksTabProps) {
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const hasTeam = Boolean(authStatus?.team?.id);

  useEffect(() => {
    if (typeof window === "undefined") return;
    void fetchAuthStatus()
      .then(setAuthStatus)
      .catch(() => {});
  }, []);

  const [notebooks, setNotebooks] = useState<NotebookSummary[]>([]);
  const [scope, setScope] = useState<FilterScope>("all");
  const [loadingList, setLoadingList] = useState(true);

  const [activeId, setActiveId] = useState<string | null>(null);
  const [activeNotebook, setActiveNotebook] = useState<NotebookDetail | null>(null);

  // Default runtime is In-Process; users can switch to External Server anytime.
  const [runtimeMode, setRuntimeMode] = useState<NotebookRuntimeMode>("inprocess");
  const [activeMode, setActiveMode] = useState<NotebookMode>("edit");
  const [externalProxyUrl, setExternalProxyUrl] = useState<string | null>(null);
  const [sessionBusy, setSessionBusy] = useState(false);
  const [frameLoading, setFrameLoading] = useState(false);
  const [frameKey, setFrameKey] = useState(0);

  const [createOpen, setCreateOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<NotebookSummary | null>(null);
  const [connectionsOpen, setConnectionsOpen] = useState(false);

  const selectedSummary = useMemo(
    () => notebooks.find((n) => n.id === activeId) ?? null,
    [notebooks, activeId],
  );
  const currentNotebook: NotebookSummary | null =
    activeNotebook && activeNotebook.id === activeId ? activeNotebook : selectedSummary;

  const loadList = useCallback(async () => {
    setLoadingList(true);
    try {
      const items = await notebooksApi.list({ scope, search: searchQuery });
      setNotebooks(items);
      onCountChange?.(items.length);
      setActiveId((prev) => {
        if (prev && items.some((n) => n.id === prev)) return prev;
        return items[0]?.id ?? null;
      });
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to load Marimo notebooks.");
    } finally {
      setLoadingList(false);
    }
  }, [scope, searchQuery, onCountChange]);

  useServerChanges(["notebooks"], () => void loadList());

  useEffect(() => {
    if (typeof window === "undefined") return;
    void loadList();
  }, [loadList]);

  const startOrAttachExternal = useCallback(
    async (nb: NotebookSummary, desiredMode: NotebookMode) => {
      const targetMode: NotebookMode =
        desiredMode === "edit" && !nb.canEdit ? "run" : desiredMode;
      setActiveMode(targetMode);
      if (nb.session?.running && nb.session.mode === targetMode && nb.session.proxyUrl) {
        setExternalProxyUrl(nb.session.proxyUrl);
        return;
      }
      setSessionBusy(true);
      try {
        const sess = await notebooksApi.startSession(nb.id, targetMode);
        setExternalProxyUrl(sess.proxyUrl ?? notebooksApi.externalProxyUrl(nb.id, sess.mode));
        setFrameLoading(true);
        setFrameKey((k) => k + 1);
      } catch (err: unknown) {
        toast.error(
          err instanceof Error ? err.message : "Failed to start external Marimo server.",
        );
      } finally {
        setSessionBusy(false);
      }
    },
    [],
  );

  // Hydrate selected notebook detail without blocking initial in-process iframe mount
  useEffect(() => {
    if (!activeId || typeof window === "undefined") {
      setActiveNotebook(null);
      setExternalProxyUrl(null);
      setFrameLoading(false);
      return;
    }
    const summary = notebooks.find((n) => n.id === activeId);
    if (summary) {
      const initialMode: NotebookMode =
        summary.canEdit && summary.defaultMode === "edit" ? "edit" : "run";
      setActiveMode(initialMode);
      setExternalProxyUrl(
        summary.session?.running ? (summary.session.proxyUrl ?? null) : null,
      );
      if (runtimeMode === "inprocess") {
        setFrameLoading(true);
      }
    }
    let cancelled = false;
    void (async () => {
      try {
        const detail = await notebooksApi.get(activeId);
        if (cancelled) return;
        setActiveNotebook(detail);
        const preferredMode: NotebookMode =
          detail.canEdit && detail.defaultMode === "edit" ? "edit" : "run";
        setActiveMode(preferredMode);
        if (runtimeMode === "external") {
          await startOrAttachExternal(detail, preferredMode);
        } else {
          setExternalProxyUrl(
            detail.session?.running ? (detail.session.proxyUrl ?? null) : null,
          );
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setActiveNotebook(null);
          setExternalProxyUrl(null);
          toast.error(err instanceof Error ? err.message : "Notebook unavailable.");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeId]);

  const handleRuntimeSwitch = async (nextRuntime: NotebookRuntimeMode) => {
    setRuntimeMode(nextRuntime);
    if (!currentNotebook) return;
    if (nextRuntime === "external") {
      await startOrAttachExternal(currentNotebook, activeMode);
    } else {
      setFrameLoading(true);
      setFrameKey((k) => k + 1);
    }
  };

  const handleModeSwitch = async (nextMode: NotebookMode) => {
    if (!currentNotebook) return;
    if (nextMode === "edit" && !currentNotebook.canEdit) {
      toast.error("You only have run permission on this notebook.");
      return;
    }
    setActiveMode(nextMode);
    if (runtimeMode === "external") {
      await startOrAttachExternal(currentNotebook, nextMode);
    } else {
      setFrameLoading(true);
      setFrameKey((k) => k + 1);
    }
    // Persist the chosen default open mode so reopening uses it
    if (currentNotebook.canEdit && currentNotebook.defaultMode !== nextMode) {
      void notebooksApi
        .update(currentNotebook.id, { defaultMode: nextMode })
        .then((updated) => {
          setActiveNotebook((prev) => (prev?.id === updated.id ? updated : prev));
          setNotebooks((prev) =>
            prev.map((n) => (n.id === updated.id ? { ...n, defaultMode: updated.defaultMode } : n)),
          );
        })
        .catch(() => {});
    }
  };

  const handleRestart = async () => {
    if (!currentNotebook) return;
    setSessionBusy(true);
    try {
      if (runtimeMode === "inprocess") {
        await notebooksApi.restartInprocess(currentNotebook.id, activeMode);
        setFrameLoading(true);
        setFrameKey((k) => k + 1);
        toast.success("In-process Marimo kernel restarted");
      } else {
        const sess = await notebooksApi.restartSession(currentNotebook.id, activeMode);
        setExternalProxyUrl(
          sess.proxyUrl ?? notebooksApi.externalProxyUrl(currentNotebook.id, sess.mode),
        );
        setFrameLoading(true);
        setFrameKey((k) => k + 1);
        toast.success("External Marimo server restarted");
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to restart Marimo kernel.");
    } finally {
      setSessionBusy(false);
    }
  };

  const handleStopExternal = async () => {
    if (!currentNotebook) return;
    setSessionBusy(true);
    try {
      await notebooksApi.stopSession(currentNotebook.id);
      setExternalProxyUrl(null);
      toast.info("External Marimo server stopped");
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to stop external server.");
    } finally {
      setSessionBusy(false);
    }
  };

  const handleDeleteNotebook = (nb: NotebookSummary) => {
    setDeleteTarget(nb);
  };

  const executeDeleteNotebook = async (nb: NotebookSummary) => {
    try {
      await notebooksApi.remove(nb.id);
      toast.success(`Deleted "${nb.title}"`);
      if (activeId === nb.id) {
        setActiveId(null);
        setActiveNotebook(null);
        setExternalProxyUrl(null);
      }
      await loadList();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to delete notebook.");
    }
  };

  const effectiveMode: NotebookMode =
    currentNotebook && activeMode === "edit" && !currentNotebook.canEdit ? "run" : activeMode;

  const activeFrameUrl = useMemo(() => {
    if (!currentNotebook) return null;
    if (runtimeMode === "inprocess") {
      return notebooksApi.inprocessUrl(currentNotebook.id, effectiveMode);
    }
    return externalProxyUrl;
  }, [currentNotebook, runtimeMode, effectiveMode, externalProxyUrl]);

  const handleOpenInNewTab = async (modeOverride?: NotebookMode) => {
    if (!currentNotebook) return;
    const desiredMode = modeOverride ?? effectiveMode;
    const targetMode: NotebookMode =
      desiredMode === "edit" && !currentNotebook.canEdit ? "run" : desiredMode;
    if (runtimeMode === "inprocess") {
      window.open(
        notebooksApi.inprocessUrl(currentNotebook.id, targetMode),
        "_blank",
        "noopener,noreferrer",
      );
      return;
    }
    // External server mode: ensure server is running in targetMode, then open its full Marimo UI URL
    const targetUrl =
      externalProxyUrl && targetMode === effectiveMode
        ? externalProxyUrl
        : notebooksApi.externalProxyUrl(currentNotebook.id, targetMode);
    if (!externalProxyUrl || targetMode !== effectiveMode) {
      await startOrAttachExternal(currentNotebook, targetMode);
    }
    window.open(targetUrl, "_blank", "noopener,noreferrer");
  };

  const permBadge = useMemo(() => {
    if (!currentNotebook) return null;
    if (currentNotebook.effectivePermission === "owner") {
      return { label: "Owner", variant: "lavender" as const };
    }
    if (currentNotebook.effectivePermission === "edit") {
      return { label: "Can edit", variant: "cyan" as const };
    }
    return { label: "Can run (App)", variant: "sage" as const };
  }, [currentNotebook]);

  return (
    <div
      data-testid="marimo-notebooks-tab"
      className="flex h-full min-h-560 w-full overflow-hidden rounded-xl border border-border bg-card shadow-xs"
    >
      {/* Left Notebook Catalog Sidebar */}
      <aside className="w-260 shrink-0 border-r border-border bg-canvas/50 flex flex-col overflow-hidden">
        <div className="p-12 border-b border-border flex flex-col gap-10">
          <div className="flex items-center justify-between gap-8">
            <div className="flex items-center gap-6">
              <span className="size-24 rounded-md bg-indigo-500/12 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                <FileCode2 className="size-13" />
              </span>
              <span className="text-xs font-semibold text-foreground">Notebooks</span>
            </div>
            <Button
              size="sm"
              data-testid="marimo-tab-new-notebook-btn"
              onClick={() => setCreateOpen(true)}
            >
              <Plus className="size-12" />
              New
            </Button>
          </div>

          <div className="grid grid-cols-4 gap-3 bg-subtle/80 p-3 rounded-md border border-border/70">
            {(
              [
                { id: "all", label: "All" },
                { id: "mine", label: "Mine" },
                { id: "team", label: "Team" },
                { id: "shared", label: "Shared" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setScope(tab.id)}
                className={`h-24 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                  scope === tab.id
                    ? "bg-background text-foreground font-semibold"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-8 space-y-6">
          {loadingList ? (
            <div className="text-xs text-muted-foreground py-20 text-center">
              Loading notebooks...
            </div>
          ) : notebooks.length === 0 ? (
            <div className="text-xs text-muted-foreground py-24 px-12 text-center border border-dashed border-border rounded-lg bg-background/40">
              No Marimo notebooks yet. Click <strong>New</strong> to create one.
            </div>
          ) : (
            notebooks.map((nb) => {
              const isActive = nb.id === activeId;
              return (
                <div
                  key={nb.id}
                  onClick={() => setActiveId(nb.id)}
                  data-testid={`marimo-notebook-item-${nb.id}`}
                  className={`group rounded-lg border p-10 cursor-pointer transition-[color,background-color,border-color,opacity,transform] ${
                    isActive
                      ? "border-indigo-500/45 bg-indigo-500/8 dark:bg-indigo-400/10"
                      : "border-border/70 bg-background/80 hover:bg-subtle/60 hover:border-border"
                  }`}
                >
                  <div className="flex items-start justify-between gap-6">
                    <span className="text-xs font-semibold text-foreground truncate">
                      {nb.title}
                    </span>
                    <span className="shrink-0 flex items-center gap-4 text-[11px] text-muted-foreground">
                      {nb.session?.running && (
                        <span
                          className="size-7 rounded-full bg-emerald-500 ring-2 ring-emerald-500/25"
                          title="External server running"
                        />
                      )}
                      {nb.visibility === "team" ? (
                        <Users className="size-12 text-sky-600 dark:text-sky-400" />
                      ) : (
                        <Lock className="size-12 text-amber-600 dark:text-amber-400" />
                      )}
                    </span>
                  </div>

                  {nb.description && (
                    <p className="text-[11px] text-muted-foreground line-clamp-1 mt-3">
                      {nb.description}
                    </p>
                  )}

                  <div className="flex items-center justify-between mt-8 text-[11px] text-muted-foreground">
                    <span>
                      {nb.isOwner ? "Owner" : nb.canEdit ? "Can edit" : "Can run"}
                      {nb.shareCount > 0 ? ` · ${nb.shareCount} shared` : ""}
                    </span>
                    <div className="flex items-center gap-4">
                      <span>{formatRelativeTime(nb.updatedAt)}</span>
                      {nb.canManage && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDeleteNotebook(nb);
                          }}
                          title="Delete notebook"
                          className="opacity-0 group-hover:opacity-100 p-2 rounded hover:text-rose-500 transition-opacity cursor-pointer"
                        >
                          <Trash2 className="size-11" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Main Marimo Workspace */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden bg-background">
        {currentNotebook ? (
          <>
            {/* Workspace Top Toolbar */}
            <div className="min-h-48 shrink-0 px-14 py-8 border-b border-border bg-card flex flex-wrap items-center justify-between gap-10">
              <div className="flex items-center gap-8 min-w-0">
                <h2 className="text-xs font-semibold text-foreground truncate">
                  {currentNotebook.title}
                </h2>
                {permBadge && <Badge variant={permBadge.variant}>{permBadge.label}</Badge>}
              </div>

              <div className="flex flex-wrap items-center gap-8 shrink-0">
                {/* Runtime selector: In-Process (Default) vs External Server */}
                <div
                  role="radiogroup"
                  aria-label="Marimo runtime mode"
                  className="flex items-center bg-subtle/80 border border-border rounded-md p-2"
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={runtimeMode === "inprocess"}
                    disabled={sessionBusy}
                    onClick={() => void handleRuntimeSwitch("inprocess")}
                    data-testid="marimo-runtime-inprocess"
                    title="Run Marimo directly inside Harsha ASGI server (default, instant startup)"
                    className={`h-24 px-8 rounded text-[11px] font-medium flex items-center gap-4 transition-colors cursor-pointer ${
                      runtimeMode === "inprocess"
                        ? "bg-background text-indigo-600 dark:text-indigo-300 font-semibold"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <Cpu className="size-11" />
                    In-Process
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={runtimeMode === "external"}
                    disabled={sessionBusy}
                    onClick={() => void handleRuntimeSwitch("external")}
                    data-testid="marimo-runtime-external"
                    title="Spawn a dedicated external Marimo subprocess server with isolated environment"
                    className={`h-24 px-8 rounded text-[11px] font-medium flex items-center gap-4 transition-colors cursor-pointer ${
                      runtimeMode === "external"
                        ? "bg-background text-emerald-600 dark:text-emerald-300 font-semibold"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <Server className="size-11" />
                    External Server
                  </button>
                </div>

                {/* Edit / Run Mode Switch (persists as notebook default open mode) */}
                <div className="flex items-center bg-subtle/80 border border-border rounded-md p-2">
                  <button
                    type="button"
                    disabled={!currentNotebook.canEdit || sessionBusy}
                    onClick={() => void handleModeSwitch("edit")}
                    data-testid="marimo-ui-mode-edit"
                    title={
                      currentNotebook.canEdit
                        ? "Full Marimo cell editor UI (also sets default open mode)"
                        : "Edit mode requires edit permission"
                    }
                    className={`h-24 px-8 rounded text-[11px] font-medium flex items-center gap-4 transition-colors cursor-pointer disabled:opacity-45 ${
                      effectiveMode === "edit"
                        ? "bg-background text-indigo-600 dark:text-indigo-300 font-semibold"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <Code2 className="size-11" />
                    Edit
                  </button>
                  <button
                    type="button"
                    disabled={sessionBusy}
                    onClick={() => void handleModeSwitch("run")}
                    data-testid="marimo-ui-mode-run"
                    title="Interactive Marimo App view (also sets default open mode)"
                    className={`h-24 px-8 rounded text-[11px] font-medium flex items-center gap-4 transition-colors cursor-pointer ${
                      effectiveMode === "run"
                        ? "bg-background text-emerald-600 dark:text-emerald-300 font-semibold"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <Play className="size-11" />
                    Run App
                  </button>
                </div>

                {/* Runtime lifecycle buttons */}
                {runtimeMode === "inprocess" || externalProxyUrl ? (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={sessionBusy}
                      onClick={() => void handleRestart()}
                      data-testid="marimo-restart-btn"
                      title="Restart Marimo kernel"
                    >
                      <RefreshCw className={`size-12 ${sessionBusy ? "animate-spin" : ""}`} />
                      Restart
                    </Button>
                    {runtimeMode === "external" && externalProxyUrl && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={sessionBusy}
                        onClick={() => void handleStopExternal()}
                        data-testid="marimo-stop-external-btn"
                        title="Stop external Marimo server"
                      >
                        <Square className="size-11 text-rose-500" />
                        Stop
                      </Button>
                    )}
                  </>
                ) : (
                  <Button
                    variant="run"
                    size="sm"
                    disabled={sessionBusy}
                    onClick={() => void startOrAttachExternal(currentNotebook, effectiveMode)}
                    data-testid="marimo-start-external-btn"
                  >
                    <Play className="size-12" />
                    {sessionBusy ? "Starting..." : "Start Server"}
                  </Button>
                )}

                {/* Open in new browser tab with full Marimo UI */}
                <Button
                  variant="outline"
                  size="sm"
                  disabled={sessionBusy}
                  onClick={() => void handleOpenInNewTab()}
                  data-testid="marimo-open-new-tab"
                  title={`Open full Marimo UI (${effectiveMode === "edit" ? "Edit" : "Run App"} mode) in a new browser tab`}
                >
                  <ExternalLink className="size-12" />
                  New Tab
                </Button>

                {currentNotebook.canEdit && (
                  <a
                    href={notebooksApi.exportUrl(currentNotebook.id)}
                    className="h-28 px-8 rounded-md border border-border bg-background hover:bg-muted text-xs font-medium text-foreground flex items-center gap-4 transition-colors"
                    title="Download .py notebook"
                  >
                    <Download className="size-12 text-sky-600 dark:text-sky-400" />
                    .py
                  </a>
                )}

                <Button
                  variant={connectionsOpen ? "secondary" : "outline"}
                  size="sm"
                  onClick={() => setConnectionsOpen((v) => !v)}
                >
                  <Database className="size-12" />
                  Connections
                </Button>

                {currentNotebook.canManage && (
                  <Button size="sm" onClick={() => setShareOpen(true)}>
                    <Share2 className="size-12" />
                    Share
                  </Button>
                )}
              </div>
            </div>

            {/* Marimo Iframe + Optional Connections Drawer */}
            <div className="flex-1 flex min-h-0 overflow-hidden">
              <div className="flex-1 relative bg-canvas min-w-0">
                {sessionBusy && (
                  <div className="absolute inset-0 z-10 flex items-center justify-center bg-canvas/80 backdrop-blur-xs">
                    <div className="flex items-center gap-10 px-16 py-10 rounded-lg border border-border bg-card text-xs font-medium text-foreground shadow-md">
                      <RefreshCw className="size-14 animate-spin text-indigo-500" />
                      {runtimeMode === "inprocess"
                        ? "Restarting in-process Marimo kernel..."
                        : "Starting external Marimo server..."}
                    </div>
                  </div>
                )}

                {!sessionBusy && frameLoading && activeFrameUrl && (
                  <div className="pointer-events-none absolute right-12 top-12 z-10 flex items-center gap-6 rounded-md border border-border bg-card/95 px-10 py-6 text-[11px] font-medium text-muted-foreground shadow-xs">
                    <RefreshCw className="size-11 animate-spin text-indigo-500" />
                    Loading Marimo {effectiveMode === "edit" ? "Editor" : "App"}...
                  </div>
                )}

                {activeFrameUrl ? (
                  <iframe
                    key={`${currentNotebook.id}-${runtimeMode}-${effectiveMode}-${frameKey}`}
                    src={activeFrameUrl}
                    onLoad={() => setFrameLoading(false)}
                    title={`${currentNotebook.title} (Marimo)`}
                    sandbox={MARIMO_IFRAME_SANDBOX}
                    allow="clipboard-read; clipboard-write"
                    referrerPolicy="same-origin"
                    className="w-full h-full border-0 bg-canvas"
                  />
                ) : (
                  <div className="h-full flex flex-col items-center justify-center gap-10 text-center p-24">
                    <span className="size-48 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                      <Server className="size-22" />
                    </span>
                    <div className="text-sm font-semibold text-foreground">
                      External Marimo server is stopped
                    </div>
                    <p className="text-xs text-muted-foreground max-w-400">
                      Start the dedicated external Marimo subprocess server or switch back to{" "}
                      <strong>In-Process</strong> mode for instant execution.
                    </p>
                    <div className="flex items-center gap-8">
                      <Button
                        variant="run"
                        onClick={() => void startOrAttachExternal(currentNotebook, effectiveMode)}
                      >
                        <Play className="size-13" />
                        Start External Server
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => void handleRuntimeSwitch("inprocess")}
                      >
                        <Cpu className="size-13" />
                        Switch to In-Process
                      </Button>
                    </div>
                  </div>
                )}
              </div>

              <ConnectionsDrawer
                pinnedIds={currentNotebook.pinnedConnectionIds}
                isOpen={connectionsOpen}
              />
            </div>
          </>
        ) : (
          <div className="h-full flex flex-col items-center justify-center gap-12 p-24 text-center">
            <span className="size-52 rounded-2xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center border border-indigo-500/20">
              <FileCode2 className="size-26" />
            </span>
            <div className="text-base font-semibold text-foreground">
              Marimo Reactive Python Notebooks
            </div>
            <p className="text-xs text-muted-foreground max-w-460 leading-relaxed">
              Run full interactive Marimo notebooks <strong>In-Process</strong> by default or as a
              dedicated <strong>External Server</strong>, with complete UI support inline or in a
              new browser tab.
            </p>
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="size-14" />
              Create Your First Notebook
            </Button>
          </div>
        )}
      </div>

      <CreateNotebookDialog
        isOpen={createOpen}
        onOpenChange={setCreateOpen}
        hasTeam={hasTeam}
        onCreated={(created) => {
          void loadList();
          setActiveId(created.id);
        }}
      />

      <ShareNotebookDialog
        notebook={activeNotebook}
        isOpen={shareOpen}
        onOpenChange={setShareOpen}
        onUpdated={(updated) => {
          setActiveNotebook(updated);
          setNotebooks((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
        }}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title={deleteTarget ? `Delete notebook "${deleteTarget.title}"?` : "Delete notebook?"}
        description="This deletes the notebook and its stored .py file."
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          if (deleteTarget) void executeDeleteNotebook(deleteTarget);
        }}
      />
    </div>
  );
}
