import { Theme } from "@astryxdesign/core/theme";
import { useNavigate } from "@tanstack/react-router";
import { ArrowUpRight, FolderGit2, Hammer, Lock, Plus, Rocket, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { defaultThemeSlug, themes } from "@/astryx-themes";
import { toast } from "@/components/ui/sonner";
import { useDarkMode } from "@/lib/use-dark-mode";
import { AppLayout } from "@/shell/app-layout";
import {
  type IdeFileEntry,
  type IdePreviewStatus,
  type IdeProjectDetail,
  type IdeProjectSummary,
  type IdeTaskName,
  type IdeTemplate,
  ideApi,
} from "./api";
import { IdeWorkspace, type IdeWorkspaceHandle } from "./ide-workspace";
import { IdeShellNav } from "./shell-nav";
import { type IdeFile, normalizeWorkspacePath } from "./workspace-files";

function toIdeFiles(entries: IdeFileEntry[]): IdeFile[] {
  return entries
    .filter((e) => !e.isBinary && typeof e.content === "string")
    .map((e) => ({
      id: e.path,
      path: e.path,
      name: e.name,
      content: e.content ?? "",
      savedContent: e.content ?? "",
      lastModified: "Saved",
    }));
}

function defaultOpenTabs(files: IdeFile[]): string[] {
  const preferred = [
    "web/src/index.tsx",
    "web/dist/index.html",
    "app.py",
    "backend/main.py",
    "harsha-plugin.json",
    "README.md",
  ];
  const found = preferred.filter((p) => files.some((f) => f.path === p));
  if (found.length > 0) return found.slice(0, 3);
  return files.slice(0, 3).map((f) => f.path);
}

export function IdeScreen() {
  const dark = useDarkMode();
  const navigate = useNavigate();
  const workspaceRef = useRef<IdeWorkspaceHandle | null>(null);

  const [projects, setProjects] = useState<IdeProjectSummary[]>([]);
  const [activeDetail, setActiveDetail] = useState<IdeProjectDetail | null>(null);
  const [files, setFiles] = useState<IdeFile[]>([]);
  const [openTabPaths, setOpenTabPaths] = useState<string[]>([]);
  const [activeFilePath, setActiveFilePath] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [previewBusy, setPreviewBusy] = useState(false);

  const [showExplorer, setShowExplorer] = useState(true);
  const [showInspector, setShowInspector] = useState(true);
  const [showTerminal, setShowTerminal] = useState(true);

  const [newProjOpen, setNewProjOpen] = useState(false);
  const [newProjName, setNewProjName] = useState("");
  const [newProjTemplate, setNewProjTemplate] = useState<IdeTemplate>("esm-python-uv");
  const [newProjBusy, setNewProjBusy] = useState(false);

  const applyProjectDetail = useCallback((detail: IdeProjectDetail, preserveOpenTabs = false) => {
    setActiveDetail(detail);
    const nextFiles = toIdeFiles(detail.files);
    setFiles(nextFiles);
    if (!preserveOpenTabs) {
      const tabs = defaultOpenTabs(nextFiles);
      setOpenTabPaths(tabs);
      setActiveFilePath(tabs[0] ?? null);
    }
  }, []);

  const loadProject = useCallback(
    async (projectId: string, preserveTabs = false) => {
      const detail = await ideApi.getProject(projectId);
      applyProjectDetail(detail, preserveTabs);
    },
    [applyProjectDetail],
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const list = await ideApi.listProjects(true);
      setProjects(list);
      if (list.length > 0 && list[0]) {
        await loadProject(list[0].id, false);
      } else {
        setActiveDetail(null);
        setFiles([]);
        setOpenTabPaths([]);
        setActiveFilePath(null);
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to load private IDE projects");
    } finally {
      setLoading(false);
    }
  }, [loadProject]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSelectFile = useCallback((path: string) => {
    setOpenTabPaths((prev) => (prev.includes(path) ? prev : [...prev, path]));
    setActiveFilePath(path);
  }, []);

  const handleCloseTab = useCallback(
    (path: string) => {
      setOpenTabPaths((prev) => {
        const next = prev.filter((p) => p !== path);
        if (activeFilePath === path) {
          const idx = prev.indexOf(path);
          const fallback = next[Math.min(idx, next.length - 1)] ?? null;
          setActiveFilePath(fallback);
        }
        return next;
      });
    },
    [activeFilePath],
  );

  const handleCloseOtherTabs = useCallback((path: string) => {
    setOpenTabPaths([path]);
    setActiveFilePath(path);
  }, []);

  const handleUpdateFileContent = useCallback((path: string, content: string) => {
    setFiles((prev) =>
      prev.map((f) => (f.path === path ? { ...f, content, lastModified: "Edited" } : f)),
    );
  }, []);

  const handleSaveFile = useCallback(
    async (path: string) => {
      if (!activeDetail) return;
      const target = files.find((f) => f.path === path);
      if (!target) return;
      await ideApi.writeFile(activeDetail.project.id, target.path, target.content);
      setFiles((prev) =>
        prev.map((f) =>
          f.path === path ? { ...f, savedContent: f.content, lastModified: "Just now" } : f,
        ),
      );
    },
    [activeDetail, files],
  );

  const handleSaveAllFiles = useCallback(async () => {
    if (!activeDetail) return;
    const dirty = files.filter((f) => f.content !== f.savedContent);
    for (const f of dirty) {
      await ideApi.writeFile(activeDetail.project.id, f.path, f.content);
    }
    setFiles((prev) =>
      prev.map((f) =>
        f.content !== f.savedContent
          ? { ...f, savedContent: f.content, lastModified: "Just now" }
          : f,
      ),
    );
  }, [activeDetail, files]);

  const handleCreateFile = useCallback(
    async (rawPath: string): Promise<{ ok: boolean; error?: string }> => {
      if (!activeDetail) return { ok: false, error: "No active project." };
      const normalized = normalizeWorkspacePath(rawPath);
      if (!normalized || normalized.endsWith("/")) {
        return { ok: false, error: "Enter a valid file path (e.g. web/src/Panel.tsx)." };
      }
      if (files.some((f) => f.path === normalized)) {
        return { ok: false, error: `File '${normalized}' already exists.` };
      }
      const starter = normalized.endsWith(".py")
        ? `"""${normalized}"""\n`
        : normalized.endsWith(".ts") || normalized.endsWith(".tsx")
          ? `// ${normalized}\nexport function helper() {\n  return "ok";\n}\n`
          : normalized.endsWith(".json")
            ? "{}\n"
            : "";
      const created = await ideApi.writeFile(activeDetail.project.id, normalized, starter);
      const ideFile: IdeFile = {
        id: created.path,
        path: created.path,
        name: created.name,
        content: starter,
        savedContent: starter,
        lastModified: "Just now",
      };
      setFiles((prev) => [...prev, ideFile]);
      setOpenTabPaths((prev) => [...prev, created.path]);
      setActiveFilePath(created.path);
      return { ok: true };
    },
    [activeDetail, files],
  );

  const handleDeleteFile = useCallback(
    async (path: string) => {
      if (!activeDetail) return;
      await ideApi.deleteFile(activeDetail.project.id, path);
      setFiles((prev) => prev.filter((f) => f.path !== path));
      handleCloseTab(path);
    },
    [activeDetail, handleCloseTab],
  );

  const handleRunTask = useCallback(
    async (
      task: IdeTaskName,
      options?: { filePath?: string; args?: string[]; command?: string },
    ) => {
      if (!activeDetail) {
        throw new Error("No active project.");
      }
      await handleSaveAllFiles();
      const res = await ideApi.runTask(activeDetail.project.id, {
        task,
        filePath: options?.filePath,
        args: options?.args,
        command: options?.command,
      });
      if (task === "build-ui") {
        await loadProject(activeDetail.project.id, true);
      }
      return res;
    },
    [activeDetail, handleSaveAllFiles, loadProject],
  );

  const handleRefreshPreview = useCallback(async () => {
    if (!activeDetail) return;
    setPreviewBusy(true);
    try {
      await handleSaveAllFiles();
      const previewStatus: IdePreviewStatus = await ideApi.startPreview(activeDetail.project.id, {
        rebuildUi: true,
      });
      setActiveDetail((prev) => (prev ? { ...prev, preview: previewStatus } : prev));
      toast.success("Preview built & ready");
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to build preview");
    } finally {
      setPreviewBusy(false);
    }
  }, [activeDetail, handleSaveAllFiles]);

  const handleStopPreview = useCallback(async () => {
    if (!activeDetail) return;
    setPreviewBusy(true);
    try {
      const previewStatus = await ideApi.stopPreview(activeDetail.project.id);
      setActiveDetail((prev) => (prev ? { ...prev, preview: previewStatus } : prev));
      toast.info("Preview worker stopped");
    } finally {
      setPreviewBusy(false);
    }
  }, [activeDetail]);

  const handleDeployPlugin = useCallback(async () => {
    if (!activeDetail) return;
    setPreviewBusy(true);
    try {
      await handleSaveAllFiles();
      const result = await ideApi.deployProject(activeDetail.project.id);
      setProjects((prev) => prev.map((p) => (p.id === result.project.id ? result.project : p)));
      setActiveDetail((prev) => (prev ? { ...prev, project: result.project } : prev));
      toast.success(`Deployed "${result.pluginId}@${result.version}" to your Private Plugins!`);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Deploy failed");
    } finally {
      setPreviewBusy(false);
    }
  }, [activeDetail, handleSaveAllFiles]);

  const handleCreateProject = async () => {
    if (!newProjName.trim()) return;
    setNewProjBusy(true);
    try {
      const detail = await ideApi.createProject({
        name: newProjName.trim(),
        template: newProjTemplate,
      });
      setProjects((prev) => [detail.project, ...prev]);
      applyProjectDetail(detail, false);
      setNewProjOpen(false);
      setNewProjName("");
      toast.success(`Created private project "${detail.project.name}"`);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to create project");
    } finally {
      setNewProjBusy(false);
    }
  };

  const handleDeleteProject = async () => {
    if (!activeDetail) return;
    const id = activeDetail.project.id;
    try {
      await ideApi.deleteProject(id);
      const remaining = projects.filter((p) => p.id !== id);
      setProjects(remaining);
      if (remaining[0]) {
        await loadProject(remaining[0].id, false);
      } else {
        setActiveDetail(null);
        setFiles([]);
        setOpenTabPaths([]);
        setActiveFilePath(null);
      }
      toast.info("Deleted private IDE project");
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to delete project");
    }
  };

  const handleToggleZen = useCallback(() => {
    const anyOpen = showExplorer || showInspector || showTerminal;
    setShowExplorer(!anyOpen);
    setShowInspector(!anyOpen);
    setShowTerminal(!anyOpen);
  }, [showExplorer, showInspector, showTerminal]);

  return (
    <AppLayout flush>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* Private Per-User Project Bar */}
        <div
          data-testid="ide-project-bar"
          className="h-42 shrink-0 border-b border-border bg-card px-14 flex items-center justify-between gap-12"
        >
          <div className="flex items-center gap-8 min-w-0">
            <span className="inline-flex items-center gap-5 text-[11px] font-medium px-7 py-2 rounded bg-subtle border border-line text-foreground shrink-0">
              <Lock className="size-11" /> Private User Studio
            </span>
            <FolderGit2 className="size-14 text-muted-foreground shrink-0" />
            <select
              aria-label="Active private IDE project"
              value={activeDetail?.project.id ?? ""}
              onChange={(e) => {
                if (e.target.value) void loadProject(e.target.value, false);
              }}
              data-testid="ide-project-select"
              className="h-28 px-8 rounded-md border border-border bg-background text-xs font-medium text-foreground max-w-240"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.uiMode}/{p.backendRuntime})
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setNewProjOpen(true)}
              data-testid="ide-new-project-btn"
              className="inline-flex items-center gap-4 h-28 px-10 rounded-md border border-border bg-background hover:bg-muted text-xs font-medium cursor-pointer"
            >
              <Plus className="size-12" /> New Project
            </button>

            {activeDetail ? (
              <button
                type="button"
                onClick={() => void handleDeleteProject()}
                data-testid="ide-delete-project-btn"
                title="Delete active project"
                className="inline-flex items-center justify-center size-28 rounded-md border border-border bg-background hover:bg-destructive/10 hover:text-destructive text-muted-foreground cursor-pointer"
              >
                <Trash2 className="size-12" />
              </button>
            ) : null}
          </div>

          {activeDetail ? (
            <div className="flex items-center gap-8 shrink-0">
              <button
                type="button"
                disabled={previewBusy}
                onClick={() => void handleRefreshPreview()}
                className="inline-flex items-center gap-5 h-28 px-10 rounded-md border border-border bg-background hover:bg-muted text-xs font-medium cursor-pointer"
              >
                <Hammer className="size-12" /> Build & Preview
              </button>
              <button
                type="button"
                disabled={previewBusy}
                onClick={() => void handleDeployPlugin()}
                className="inline-flex items-center gap-5 h-28 px-10 rounded-md bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 cursor-pointer"
              >
                <Rocket className="size-12" /> Use as Plugin
              </button>
              {activeDetail.project.deployedPluginId ? (
                <button
                  type="button"
                  onClick={() =>
                    void navigate({
                      to: "/tools/p/$pluginId",
                      params: { pluginId: activeDetail.project.deployedPluginId as string },
                    })
                  }
                  className="inline-flex items-center gap-4 h-28 px-10 rounded-md border border-emerald-500/40 bg-emerald-500/10 text-xs font-medium text-emerald-700 dark:text-emerald-300 cursor-pointer"
                >
                  Open Tool <ArrowUpRight className="size-12" />
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        <Theme theme={themes[defaultThemeSlug]} mode={dark ? "dark" : "light"}>
          <div className="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden">
            {loading ? (
              <div className="flex-1 flex items-center justify-center text-xs text-muted-foreground animate-pulse">
                Loading your private IDE workspace...
              </div>
            ) : !activeDetail ? (
              <div className="flex-1 flex flex-col items-center justify-center gap-12 p-24 text-center">
                <p className="text-sm font-semibold">No private IDE projects yet</p>
                <button
                  type="button"
                  onClick={() => setNewProjOpen(true)}
                  className="inline-flex items-center gap-6 h-32 px-14 rounded-md bg-primary text-primary-foreground text-xs font-semibold cursor-pointer"
                >
                  <Plus className="size-13" /> Create Private Plugin Project
                </button>
              </div>
            ) : (
              <IdeShellNav
                files={files}
                activeFilePath={activeFilePath}
                showExplorer={showExplorer}
                onSelectFile={(path) => {
                  if (workspaceRef.current) {
                    workspaceRef.current.openFile(path);
                  } else {
                    handleSelectFile(path);
                  }
                }}
                onAction={(actionId) => workspaceRef.current?.handleAction(actionId)}
              >
                <IdeWorkspace
                  ref={workspaceRef}
                  key={activeDetail.project.id}
                  project={activeDetail.project}
                  preview={activeDetail.preview}
                  shellAllowed={activeDetail.shellAllowed}
                  previewBusy={previewBusy}
                  files={files}
                  openTabPaths={openTabPaths}
                  activeFilePath={activeFilePath}
                  showInspector={showInspector}
                  showTerminal={showTerminal}
                  onSelectFile={handleSelectFile}
                  onCloseTab={handleCloseTab}
                  onCloseOtherTabs={handleCloseOtherTabs}
                  onUpdateFileContent={handleUpdateFileContent}
                  onSaveFile={handleSaveFile}
                  onSaveAllFiles={handleSaveAllFiles}
                  onCreateFile={handleCreateFile}
                  onDeleteFile={handleDeleteFile}
                  onRefreshWorkspace={() => loadProject(activeDetail.project.id, true)}
                  onRunTask={handleRunTask}
                  onRefreshPreview={handleRefreshPreview}
                  onStopPreview={handleStopPreview}
                  onDeployPlugin={handleDeployPlugin}
                  onToggleExplorer={() => setShowExplorer((v) => !v)}
                  onToggleInspector={() => setShowInspector((v) => !v)}
                  onToggleTerminal={() => setShowTerminal((v) => !v)}
                  onToggleZen={handleToggleZen}
                />
              </IdeShellNav>
            )}
          </div>
        </Theme>

        {newProjOpen ? (
          <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-16">
            <div className="w-full max-w-420 rounded-xl border border-border bg-card p-20 flex flex-col gap-12 shadow-xl">
              <h2 className="text-sm font-semibold text-foreground">New Private Plugin Project</h2>
              <p className="text-xs text-muted-foreground">
                Stored privately under your account directory (`users/&lt;you&gt;/ide_projects/`).
              </p>
              <label className="flex flex-col gap-4 text-xs">
                <span className="font-medium">Project Name</span>
                <input
                  value={newProjName}
                  onChange={(e) => setNewProjName(e.target.value)}
                  placeholder="Acme Internal Dashboard"
                  data-testid="new-project-name-input"
                  className="h-32 px-10 rounded-md border border-input bg-background text-xs"
                />
              </label>
              <label className="flex flex-col gap-4 text-xs">
                <span className="font-medium">Starter Template</span>
                <select
                  value={newProjTemplate}
                  onChange={(e) => setNewProjTemplate(e.target.value as IdeTemplate)}
                  data-testid="new-project-template-select"
                  className="h-32 px-10 rounded-md border border-input bg-background text-xs"
                >
                  <option value="esm-python-uv">React 19 ESM UI + Python/uv Backend</option>
                  <option value="iframe-isolated">Sandboxed Iframe App + Python Backend</option>
                  <option value="marimo-notebook">Full Interactive Marimo Notebook</option>
                  <option value="blank">Blank HTML Plugin</option>
                </select>
              </label>
              <div className="flex justify-end gap-8 pt-8">
                <button
                  type="button"
                  onClick={() => setNewProjOpen(false)}
                  className="h-30 px-12 rounded-md border border-border text-xs cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={newProjBusy || !newProjName.trim()}
                  onClick={() => void handleCreateProject()}
                  data-testid="confirm-new-project-btn"
                  className="h-30 px-14 rounded-md bg-primary text-primary-foreground text-xs font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {newProjBusy ? "Creating..." : "Create Project"}
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </AppLayout>
  );
}

export default IdeScreen;
