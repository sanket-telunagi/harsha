import { useNavigate, useSearch } from "@tanstack/react-router";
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
  Search,
  Server,
  Share2,
  Square,
  Trash2,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "@/components/ui/sonner";
import { useServerChanges } from "@/api/live-sync";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { type AuthStatus, fetchAuthStatus } from "@/features/auth";
import { formatRelativeTime } from "@/lib/format";
import { AppLayout } from "@/shell/app-layout";
import {
  type NotebookDetail,
  type NotebookMode,
  type NotebookRuntimeMode,
  type NotebookSummary,
  notebooksApi,
} from "./api";
import { ConnectionsDrawer } from "./connections-drawer";
import { CreateNotebookDialog } from "./create-notebook-dialog";
import { ShareNotebookDialog } from "./share-notebook-dialog";

type FilterScope = "all" | "mine" | "team" | "shared";

export function NotebooksScreen() {
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { notebook?: string; team?: string };
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const hasTeam = Boolean(authStatus?.team?.id);

  useEffect(() => {
    void fetchAuthStatus()
      .then(setAuthStatus)
      .catch(() => {});
  }, []);

  const [notebooks, setNotebooks] = useState<NotebookSummary[]>([]);
  const [scope, setScope] = useState<FilterScope>("all");
  const [query, setQuery] = useState("");
  const [loadingList, setLoadingList] = useState(true);

  const [activeId, setActiveId] = useState<string | null>(search.notebook ?? null);
  const [activeNotebook, setActiveNotebook] = useState<NotebookDetail | null>(null);
  const [runtimeMode, setRuntimeMode] = useState<NotebookRuntimeMode>("inprocess");
  const [activeMode, setActiveMode] = useState<NotebookMode>("edit");
  const [sessionBusy, setSessionBusy] = useState(false);
  const [proxyUrl, setProxyUrl] = useState<string | null>(null);
  const [frameKey, setFrameKey] = useState(0);

  const [createOpen, setCreateOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<NotebookSummary | null>(null);
  const [connectionsOpen, setConnectionsOpen] = useState(true);

  const loadList = useCallback(async () => {
    setLoadingList(true);
    try {
      const items = await notebooksApi.list({ scope, search: query });
      setNotebooks(items);
      setActiveId((prev) => {
        if (prev && items.some((n) => n.id === prev)) return prev;
        if (search.notebook && items.some((n) => n.id === search.notebook)) return search.notebook;
        return items[0]?.id ?? null;
      });
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to load notebooks.");
    } finally {
      setLoadingList(false);
    }
  }, [scope, query, search.notebook]);

  useServerChanges(["notebooks"], () => void loadList());

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (search.notebook && search.notebook !== activeId) {
      setActiveId(search.notebook);
    }
  }, [search.notebook]);

  const startOrAttachSession = useCallback(
    async (
      nb: NotebookDetail,
      desiredMode: NotebookMode,
      desiredRuntime: NotebookRuntimeMode = runtimeMode,
    ) => {
      const targetMode: NotebookMode = desiredMode === "edit" && !nb.canEdit ? "run" : desiredMode;
      setActiveMode(targetMode);
      if (desiredRuntime === "inprocess") {
        setProxyUrl(notebooksApi.inprocessUrl(nb.id, targetMode));
        setFrameKey((k) => k + 1);
        return;
      }
      if (nb.session?.running && nb.session.mode === targetMode && nb.session.proxyUrl) {
        setProxyUrl(nb.session.proxyUrl);
        return;
      }
      setSessionBusy(true);
      try {
        const sess = await notebooksApi.startSession(nb.id, targetMode);
        setProxyUrl(sess.proxyUrl ?? notebooksApi.externalProxyUrl(nb.id, sess.mode));
        setFrameKey((k) => k + 1);
      } catch (err: unknown) {
        toast.error(err instanceof Error ? err.message : "Failed to start Marimo runtime.");
      } finally {
        setSessionBusy(false);
      }
    },
    [runtimeMode],
  );

  useEffect(() => {
    if (!activeId) {
      setActiveNotebook(null);
      setProxyUrl(null);
      return;
    }
    const summary = notebooks.find((n) => n.id === activeId);
    if (summary) {
      const initialMode: NotebookMode =
        summary.canEdit && summary.defaultMode === "edit" ? "edit" : "run";
      setActiveMode(initialMode);
      if (runtimeMode === "inprocess") {
        setProxyUrl(notebooksApi.inprocessUrl(summary.id, initialMode));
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
          await startOrAttachSession(detail, preferredMode, "external");
        } else {
          setProxyUrl(notebooksApi.inprocessUrl(detail.id, preferredMode));
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setActiveNotebook(null);
          setProxyUrl(null);
          toast.error(err instanceof Error ? err.message : "Notebook unavailable.");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeId]);

  const selectNotebook = (id: string) => {
    setActiveId(id);
    void navigate({
      to: "/notebooks",
      search: { ...(search.team ? { team: search.team } : {}), notebook: id },
      replace: true,
    });
  };

  const handleRuntimeSwitch = async (nextRuntime: NotebookRuntimeMode) => {
    setRuntimeMode(nextRuntime);
    if (!activeNotebook) return;
    await startOrAttachSession(activeNotebook, activeMode, nextRuntime);
  };

  const handleModeSwitch = async (nextMode: NotebookMode) => {
    if (!activeNotebook) return;
    if (nextMode === "edit" && !activeNotebook.canEdit) {
      toast.error("You only have run permission on this notebook.");
      return;
    }
    await startOrAttachSession(activeNotebook, nextMode, runtimeMode);
    if (activeNotebook.canEdit && activeNotebook.defaultMode !== nextMode) {
      void notebooksApi
        .update(activeNotebook.id, { defaultMode: nextMode })
        .then((updated) => {
          setActiveNotebook((prev) => (prev?.id === updated.id ? updated : prev));
          setNotebooks((prev) =>
            prev.map((n) => (n.id === updated.id ? { ...n, defaultMode: updated.defaultMode } : n)),
          );
        })
        .catch(() => {});
    }
  };

  const handleRestartSession = async () => {
    if (!activeNotebook) return;
    setSessionBusy(true);
    try {
      if (runtimeMode === "inprocess") {
        await notebooksApi.restartInprocess(activeNotebook.id, activeMode);
        setProxyUrl(notebooksApi.inprocessUrl(activeNotebook.id, activeMode));
        setFrameKey((k) => k + 1);
        toast.success("In-process Marimo kernel restarted");
      } else {
        const sess = await notebooksApi.restartSession(activeNotebook.id, activeMode);
        setProxyUrl(sess.proxyUrl ?? notebooksApi.externalProxyUrl(activeNotebook.id, sess.mode));
        setFrameKey((k) => k + 1);
        toast.success("External Marimo kernel restarted");
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to restart kernel.");
    } finally {
      setSessionBusy(false);
    }
  };

  const handleStopSession = async () => {
    if (!activeNotebook) return;
    setSessionBusy(true);
    try {
      await notebooksApi.stopSession(activeNotebook.id);
      setProxyUrl(null);
      toast.info("Notebook runtime stopped");
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to stop runtime.");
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
        setProxyUrl(null);
      }
      await loadList();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to delete notebook.");
    }
  };

  const permBadge = useMemo(() => {
    if (!activeNotebook) return null;
    if (activeNotebook.effectivePermission === "owner") {
      return { label: "Owner", variant: "lavender" as const };
    }
    if (activeNotebook.effectivePermission === "edit") {
      return { label: "Can edit", variant: "cyan" as const };
    }
    return { label: "Can run (App)", variant: "sage" as const };
  }, [activeNotebook]);

  return (
    <AppLayout wide flush activeTeamId={search.team ?? authStatus?.team?.id}>
      <div className="flex h-full w-full overflow-hidden bg-canvas">
        {/* Left Notebook Catalog Sidebar */}
        <aside className="w-280 shrink-0 border-r border-line bg-field/70 flex flex-col overflow-hidden">
          <div className="p-12 border-b border-line flex flex-col gap-10">
            <div className="flex items-center justify-between gap-8">
              <div className="flex items-center gap-6">
                <span className="size-24 rounded-control bg-indigo-500/12 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                  <FileCode2 className="size-14" />
                </span>
                <span className="text-xs font-semibold text-primary">Notebooks</span>
              </div>
              <Button size="sm" onClick={() => setCreateOpen(true)}>
                <Plus className="size-13" />
                New
              </Button>
            </div>

            <div className="relative">
              <Search className="size-13 text-secondary absolute left-9 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search notebooks..."
                className="w-full h-30 pl-28 pr-10 text-xs rounded-control border border-line bg-field text-primary placeholder:text-placeholder focus:outline-none focus:border-line-focus"
              />
            </div>

            <div className="grid grid-cols-4 gap-4 bg-subtle/80 p-3 rounded-control border border-line/70">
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
                  className={`h-24 rounded text-[11px] font-medium transition-colors ${
                    scope === tab.id
                      ? "bg-field text-primary font-semibold"
                      : "text-secondary hover:text-primary"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-8 space-y-6">
            {loadingList ? (
              <div className="text-xs text-secondary py-20 text-center">Loading notebooks...</div>
            ) : notebooks.length === 0 ? (
              <div className="text-xs text-secondary py-24 px-12 text-center border border-dashed border-line rounded-card bg-field/40">
                No notebooks found. Create a reactive Python notebook to get started.
              </div>
            ) : (
              notebooks.map((nb) => {
                const isActive = nb.id === activeId;
                return (
                  <div
                    key={nb.id}
                    onClick={() => selectNotebook(nb.id)}
                    className={`group rounded-control border p-10 cursor-pointer transition-[color,background-color,border-color,opacity,transform] ${
                      isActive
                        ? "border-indigo-500/45 bg-indigo-500/8 dark:bg-indigo-400/10"
                        : "border-line/70 bg-field/80 hover:bg-subtle/60 hover:border-line"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-6">
                      <span className="text-xs font-semibold text-primary truncate">
                        {nb.title}
                      </span>
                      <span className="shrink-0 flex items-center gap-4 text-[11px] text-secondary">
                        {nb.session?.running && (
                          <span
                            className="size-7 rounded-full bg-emerald-500 ring-2 ring-emerald-500/25"
                            title="Kernel running"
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
                      <p className="text-[11px] text-secondary line-clamp-1 mt-3">
                        {nb.description}
                      </p>
                    )}

                    <div className="flex items-center justify-between mt-8 text-[11px] text-secondary">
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
                            className="opacity-0 group-hover:opacity-100 p-2 rounded hover:text-rose-500 transition-opacity"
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
        <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
          {activeNotebook ? (
            <>
              {/* Workspace Top Toolbar */}
              <div className="h-48 shrink-0 px-16 border-b border-line bg-field flex items-center justify-between gap-12">
                <div className="flex items-center gap-10 min-w-0">
                  <h1 className="text-sm font-semibold text-primary truncate">
                    {activeNotebook.title}
                  </h1>
                  {permBadge && <Badge variant={permBadge.variant}>{permBadge.label}</Badge>}
                  <span className="text-[11px] text-secondary hidden lg:inline truncate">
                    by {activeNotebook.ownerName || activeNotebook.ownerEmail}
                  </span>
                </div>

                <div className="flex items-center gap-8 shrink-0">
                  {/* Runtime Mode Switch: In-Process (Default) vs External Server */}
                  <div className="flex items-center bg-subtle/80 border border-line rounded-control p-2">
                    <button
                      type="button"
                      disabled={sessionBusy}
                      onClick={() => void handleRuntimeSwitch("inprocess")}
                      title="Run Marimo in-process inside Harsha server (default)"
                      className={`h-24 px-8 rounded text-[11px] font-medium flex items-center gap-4 transition-colors ${
                        runtimeMode === "inprocess"
                          ? "bg-field text-indigo-600 dark:text-indigo-300 font-semibold"
                          : "text-secondary hover:text-primary"
                      }`}
                    >
                      <Cpu className="size-11" />
                      In-Process
                    </button>
                    <button
                      type="button"
                      disabled={sessionBusy}
                      onClick={() => void handleRuntimeSwitch("external")}
                      title="Run Marimo as a dedicated external subprocess server"
                      className={`h-24 px-8 rounded text-[11px] font-medium flex items-center gap-4 transition-colors ${
                        runtimeMode === "external"
                          ? "bg-field text-emerald-600 dark:text-emerald-300 font-semibold"
                          : "text-secondary hover:text-primary"
                      }`}
                    >
                      <Server className="size-11" />
                      External
                    </button>
                  </div>

                  {/* Edit / Run Mode Switch */}
                  <div className="flex items-center bg-subtle/80 border border-line rounded-control p-2">
                    <button
                      type="button"
                      disabled={!activeNotebook.canEdit || sessionBusy}
                      onClick={() => void handleModeSwitch("edit")}
                      title={
                        activeNotebook.canEdit
                          ? "Edit reactive Python cells"
                          : "Edit mode requires edit permission"
                      }
                      className={`h-24 px-10 rounded text-[11px] font-medium flex items-center gap-5 transition-colors disabled:opacity-45 ${
                        activeMode === "edit"
                          ? "bg-field text-indigo-600 dark:text-indigo-300 font-semibold"
                          : "text-secondary hover:text-primary"
                      }`}
                    >
                      <Code2 className="size-12" />
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={sessionBusy}
                      onClick={() => void handleModeSwitch("run")}
                      className={`h-24 px-10 rounded text-[11px] font-medium flex items-center gap-5 transition-colors ${
                        activeMode === "run"
                          ? "bg-field text-emerald-600 dark:text-emerald-300 font-semibold"
                          : "text-secondary hover:text-primary"
                      }`}
                    >
                      <Play className="size-12" />
                      Run App
                    </button>
                  </div>

                  {/* Runtime controls */}
                  {proxyUrl ? (
                    <>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={sessionBusy}
                        onClick={() => void handleRestartSession()}
                        title="Restart Marimo kernel"
                      >
                        <RefreshCw className={`size-13 ${sessionBusy ? "animate-spin" : ""}`} />
                        Restart
                      </Button>
                      {runtimeMode === "external" && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={sessionBusy}
                          onClick={() => void handleStopSession()}
                          title="Stop Marimo runtime"
                        >
                          <Square className="size-12 text-rose-500" />
                          Stop
                        </Button>
                      )}
                      <a
                        href={proxyUrl}
                        target="_blank"
                        rel="noreferrer"
                        title="Open in new tab"
                        className="h-28 px-8 rounded-lg border border-line bg-field hover:bg-subtle text-secondary hover:text-primary flex items-center transition-colors"
                      >
                        <ExternalLink className="size-13" />
                      </a>
                    </>
                  ) : (
                    <Button
                      variant="run"
                      size="sm"
                      disabled={sessionBusy}
                      onClick={() => void startOrAttachSession(activeNotebook, activeMode)}
                    >
                      <Play className="size-13" />
                      {sessionBusy ? "Starting..." : "Start Runtime"}
                    </Button>
                  )}

                  {activeNotebook.canEdit && (
                    <a
                      href={notebooksApi.exportUrl(activeNotebook.id)}
                      className="h-28 px-10 rounded-lg border border-line bg-field hover:bg-subtle text-label font-medium text-primary flex items-center gap-5 transition-colors"
                      title="Download .py notebook"
                    >
                      <Download className="size-13 text-sky-600 dark:text-sky-400" />
                      .py
                    </a>
                  )}

                  <Button
                    variant={connectionsOpen ? "secondary" : "outline"}
                    size="sm"
                    onClick={() => setConnectionsOpen((v) => !v)}
                    className={
                      connectionsOpen
                        ? "border-indigo-500/40 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300"
                        : ""
                    }
                  >
                    <Database className="size-13" />
                    Connections
                  </Button>

                  {activeNotebook.canManage && (
                    <Button size="sm" onClick={() => setShareOpen(true)}>
                      <Share2 className="size-13" />
                      Share
                    </Button>
                  )}
                </div>
              </div>

              {/* Workspace Body: Marimo Iframe + Connections Drawer */}
              <div className="flex-1 flex min-h-0 overflow-hidden">
                <div className="flex-1 relative bg-canvas min-w-0">
                  {sessionBusy && (
                    <div className="absolute inset-0 z-10 flex items-center justify-center bg-canvas/80 backdrop-blur-xs">
                      <div className="flex items-center gap-10 px-16 py-10 rounded-card border border-line bg-field text-xs font-medium text-primary shadow-md">
                        <RefreshCw className="size-15 animate-spin text-indigo-500" />
                        Starting isolated Marimo kernel...
                      </div>
                    </div>
                  )}
                  {proxyUrl ? (
                    <iframe
                      key={`${activeNotebook.id}-${runtimeMode}-${activeMode}-${frameKey}`}
                      src={proxyUrl}
                      title={activeNotebook.title}
                      sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-popups allow-modals allow-clipboard-read allow-clipboard-write"
                      allow="clipboard-read; clipboard-write"
                      referrerPolicy="same-origin"
                      className="w-full h-full border-0 bg-canvas"
                    />
                  ) : (
                    <div className="h-full flex flex-col items-center justify-center gap-10 text-center p-24">
                      <span className="size-48 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                        <FileCode2 className="size-24" />
                      </span>
                      <div className="text-sm font-semibold text-primary">
                        Notebook runtime is stopped
                      </div>
                      <p className="text-xs text-secondary max-w-400">
                        Start the Marimo kernel to edit reactive cells or interact with this
                        notebook using your shared Harsha connections.
                      </p>
                      <Button
                        variant="run"
                        onClick={() => void startOrAttachSession(activeNotebook, activeMode)}
                      >
                        <Play className="size-14" />
                        Start Notebook Runtime
                      </Button>
                    </div>
                  )}
                </div>

                <ConnectionsDrawer
                  pinnedIds={activeNotebook.pinnedConnectionIds}
                  isOpen={connectionsOpen}
                />
              </div>
            </>
          ) : (
            <div className="h-full flex flex-col items-center justify-center gap-12 p-24 text-center">
              <span className="size-56 rounded-2xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center border border-indigo-500/20">
                <FileCode2 className="size-28" />
              </span>
              <div className="text-base font-semibold text-primary">
                Marimo Reactive Python Notebooks
              </div>
              <p className="text-xs text-secondary max-w-460 leading-relaxed">
                Build reproducible reactive Python workflows stored as pure{" "}
                <code className="font-mono text-indigo-600 dark:text-indigo-400">.py</code> files,
                query team-shared databases safely via{" "}
                <code className="font-mono text-emerald-600 dark:text-emerald-400">
                  tester.connections
                </code>
                , and configure fine-grained team &amp; per-user permissions.
              </p>
              <Button onClick={() => setCreateOpen(true)}>
                <Plus className="size-14" />
                Create Your First Notebook
              </Button>
            </div>
          )}
        </div>
      </div>

      <CreateNotebookDialog
        isOpen={createOpen}
        onOpenChange={setCreateOpen}
        hasTeam={hasTeam}
        onCreated={(created) => {
          void loadList();
          selectNotebook(created.id);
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
    </AppLayout>
  );
}
