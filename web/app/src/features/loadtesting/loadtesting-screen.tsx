import {
  Activity,
  AlertTriangle,
  Check,
  ExternalLink,
  FileJson,
  Gauge,
  HelpCircle,
  Keyboard,
  LayoutGrid,
  Loader2,
  PanelBottom,
  PanelLeft,
  PanelRight,
  RotateCcw,
  Search,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Terminal,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePanelRef } from "react-resizable-panels";
import { useServerChanges } from "@/api/live-sync";
import { Button } from "@/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { toast } from "@/components/ui/toast";
import {
  UiSdkMenu,
  UiSdkMenuContent,
  UiSdkMenuGroup,
  UiSdkMenuItem,
  UiSdkMenuLabel,
  UiSdkMenuSeparator,
  UiSdkMenuTrigger,
} from "@/components/ui-sdk/menu";
import {
  UiSdkTooltip,
  UiSdkTooltipContent,
  UiSdkTooltipTrigger,
} from "@/components/ui-sdk/tooltip";
import {
  fetchAuthStatus,
  getSessionResetGeneration,
  registerSessionResetHandler,
} from "@/features/auth";
import { cn } from "@/lib/utils";
import { AppLayout } from "../../shell/app-layout";
import {
  type CreateScheduleRequest,
  cancelRun,
  createSchedule,
  DEFAULT_EXTRACT_CONFIG,
  deleteSchedule,
  type ExtractConfig,
  type FileKind,
  fetchRunners,
  fetchRuns,
  fetchSchedules,
  getExtractConfig,
  type ProjectFileView,
  type ProjectView,
  projectsApi,
  type RunDetailResponse,
  type RunnerView,
  type RunView,
  type ScheduleView,
  saveExtractConfig,
  startRun,
  type TraceMode,
  toggleSchedule,
} from "./api";
import {
  ConfirmDialog,
  NewFileDialog,
  ProjectDialog,
  type ProjectFormValue,
  RenameDialog,
} from "./components/dialogs";
import {
  type Buffer,
  EditorGroupTree,
  type EditorMode,
  type SaveState,
} from "./components/editor-group-view";
import { LoadTestSidebar, type LoadTestSidebarView } from "./components/loadtest-sidebar";
import { QuickOpenDialog } from "./components/quick-open-dialog";
import { type ReadyInfo, RunPanel, type RunPanelTab } from "./components/run-panel";
import { errorMessage, isLive } from "./components/run-status";
import { RunnersDialog } from "./components/runners-dialog";
import { detectPlannedFormat, guessFileKind, isBackendSupportedExtension } from "./engine-registry";
import { formatSeconds, readLoadProfile } from "./k6-options";
import {
  applyLayoutPreset,
  closeTabEverywhere,
  closeTabInGroup,
  collectLeaves,
  type DropZone,
  dropTabOnGroup,
  ensureValidFocus,
  findLeaf,
  loadWorkbenchLayout,
  type MonitorDock,
  openTabInGroup,
  reorderTabInGroup,
  type SidebarSide,
  type SplitDirection,
  saveWorkbenchLayout,
  setActiveTabInGroup,
  splitGroupWithTab,
  type WorkbenchLayoutState,
} from "./layout-state";
import { buildProjectBundle, downloadTextFile, slugifyFilename } from "./lib/project-export";
import { postMonitorSync, subscribeMonitorSync } from "./lib/telemetry";
import "./loadtesting.css";
import { useRunMonitor } from "./use-run-monitor";

const PROJECT_KEY = "loadtest_last_project";
const DRAFT_SCRIPT = "loadtest_draft_script";
const DRAFT_NAME = "loadtest_draft_name";

const runnerKey = (id: string) => `loadtest_runner_${id}`;
const envKey = (id: string) => `loadtest_env_${id}`;

function readDraft(): string | null {
  try {
    return sessionStorage.getItem(DRAFT_SCRIPT);
  } catch {
    return null;
  }
}

function scenarioPath(name: string, taken: string[]): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  const base = slug && /^[a-z0-9]/.test(slug) ? slug : "imported";
  const used = new Set(taken);
  let path = `scenarios/${base}.js`;
  let n = 2;
  while (used.has(path)) {
    path = `scenarios/${base}-${n}.js`;
    n += 1;
  }
  return path;
}

function copyPath(path: string, taken: Set<string>): string {
  const slash = path.lastIndexOf("/");
  const dot = path.lastIndexOf(".");
  const ext = dot > slash ? path.slice(dot) : "";
  const stem = ext ? path.slice(0, dot) : path;
  let next = `${stem}-copy${ext}`;
  let n = 2;
  while (taken.has(next)) {
    next = `${stem}-copy-${n}${ext}`;
    n += 1;
  }
  return next;
}

function template(kind: FileKind, path: string): string {
  if (kind === "module") {
    return "export function helper() {\n  return __ENV.BASE_URL;\n}\n";
  }
  if (kind === "data") {
    return path.endsWith(".json") ? "[]\n" : "id,name\n1,ada\n";
  }
  return `import http from "k6/http";
import { check, sleep } from "k6";

export const options = {
  vus: 5,
  duration: "30s",
  thresholds: {
    http_req_failed: ["rate<0.01"],
    http_req_duration: ["p(95)<500"],
  },
};

export default function () {
  const res = http.get(\`\${__ENV.BASE_URL}/\`);
  check(res, { "status is 200": (r) => r.status === 200 });
  sleep(1);
}
`;
}

interface ConfirmState {
  title: string;
  description: string;
  confirmLabel: string;
  run: () => Promise<void>;
}

interface LoadTestCache {
  projects: ProjectView[];
  runners: RunnerView[];
  schedules: ScheduleView[];
  canShare: boolean;
  lastProjectId: string | null;
  details: Record<string, Awaited<ReturnType<typeof projectsApi.get>>>;
  runs: Record<string, RunView[]>;
  fileContents: Record<string, string>;
}

const memoryCache: LoadTestCache = {
  projects: [],
  runners: [],
  schedules: [],
  canShare: false,
  lastProjectId: null,
  details: {},
  runs: {},
  fileContents: {},
};

function clearLoadTestMemoryCache(): void {
  memoryCache.projects = [];
  memoryCache.runners = [];
  memoryCache.schedules = [];
  memoryCache.canShare = false;
  memoryCache.lastProjectId = null;
  memoryCache.details = {};
  memoryCache.runs = {};
  memoryCache.fileContents = {};
}

registerSessionResetHandler(clearLoadTestMemoryCache);

/**
 * Lightweight, Cursor-IDE-style Load Testing Workbench.
 *
 * Key upgrades:
 * - Zero Monaco/ts.worker dependency (CodeMirror 6 editor with dynamic `__ENV.*` & path completion).
 * - Progressive non-blocking boot (projects render immediately; schedules/runners hydrate async).
 * - Configurable Explorer side (left/right), Monitor dock (left/right/bottom/hidden), and
 *   recursive split editor groups with drag-to-split — without remounting open buffers.
 * - Pop-out standalone monitor tab synced via BroadcastChannel.
 */
export function LoadTestingScreen() {
  const [bootId, setBootId] = useState(0);
  const [bootError, setBootError] = useState<string | null>(null);

  const initialStoredProjectId =
    typeof window !== "undefined" ? localStorage.getItem(PROJECT_KEY) : null;
  const initialProjectId = memoryCache.lastProjectId || initialStoredProjectId;
  const initialDetail = initialProjectId ? memoryCache.details[initialProjectId] || null : null;

  const [booted, setBooted] = useState(() =>
    Boolean(initialDetail || memoryCache.projects.length > 0),
  );
  const [canShare, setCanShare] = useState(() => memoryCache.canShare);
  const [projects, setProjects] = useState<ProjectView[]>(() => memoryCache.projects);
  const [projectId, setProjectId] = useState<string | null>(() => initialProjectId);
  const [detail, setDetail] = useState<Awaited<ReturnType<typeof projectsApi.get>> | null>(
    () => initialDetail,
  );
  const [buffers, setBuffers] = useState<Buffer[]>([]);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [runners, setRunners] = useState<RunnerView[]>(() => memoryCache.runners);
  const [runnerId, setRunnerId] = useState("");
  const [environmentId, setEnvironmentId] = useState<string | null>(null);
  const [limit, setLimit] = useState<{ vus: number; durationSeconds: number } | null>(null);
  const [runs, setRuns] = useState<RunView[]>(() =>
    initialProjectId ? memoryCache.runs[initialProjectId] || [] : [],
  );
  const [schedules, setSchedules] = useState<ScheduleView[]>(() => memoryCache.schedules);
  const [schedulesLoading, setSchedulesLoading] = useState(false);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);

  const [layout, setLayout] = useState<WorkbenchLayoutState>(loadWorkbenchLayout);
  const [editorMode, setEditorMode] = useState<EditorMode>("script");
  const [resultsTab, setResultsTab] = useState<RunPanelTab>("aggregate");
  const [extractConfig, setExtractConfig] = useState<ExtractConfig>(DEFAULT_EXTRACT_CONFIG);
  const [traceMode, setTraceMode] = useState<TraceMode>(() => {
    try {
      const saved = localStorage.getItem("loadtest_trace_mode");
      if (saved === "errors_slow" || saved === "debug" || saved === "off") return saved;
    } catch {}
    return "off";
  });
  const [slowThresholdMs, setSlowThresholdMs] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem("loadtest_slow_ms"));
      if (Number.isFinite(saved) && saved >= 50) return saved;
    } catch {}
    return 1000;
  });

  useEffect(() => {
    if (!projectId) {
      setExtractConfig(DEFAULT_EXTRACT_CONFIG);
      return;
    }
    let cancelled = false;
    void getExtractConfig(projectId)
      .then((cfg) => {
        if (!cancelled) setExtractConfig(cfg);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  useEffect(() => {
    try {
      localStorage.setItem("loadtest_trace_mode", traceMode);
      localStorage.setItem("loadtest_slow_ms", String(slowThresholdMs));
    } catch {}
  }, [traceMode, slowThresholdMs]);

  const restoredForRef = useRef<string | null>(null);
  useEffect(() => {
    try {
      if (!projectId) return;
      if (selectedRunId) {
        localStorage.setItem(`loadtest_selected_run_${projectId}`, selectedRunId);
      }
    } catch {}
  }, [projectId, selectedRunId]);

  useEffect(() => {
    if (!projectId || runs.length === 0) return;
    if (restoredForRef.current === projectId) return;
    restoredForRef.current = projectId;
    if (selectedRunId) return;
    const live = runs.find((r) => isLive(r.state));
    if (live) {
      setSelectedRunId(live.id);
      return;
    }
    try {
      const saved = localStorage.getItem(`loadtest_selected_run_${projectId}`);
      if (saved && runs.some((r) => r.id === saved)) {
        setSelectedRunId(saved);
      }
    } catch {}
  }, [projectId, runs, selectedRunId]);

  const handleSelectRun = useCallback((id: string | null) => {
    setSelectedRunId(id);
    if (id === null) {
      setLaunchError(null);
      setResultsTab("overview");
      try {
        if (projectIdRef.current) {
          localStorage.removeItem(`loadtest_selected_run_${projectIdRef.current}`);
        }
      } catch {}
    }
  }, []);

  const liveRunsCount = useMemo(() => runs.filter((r) => isLive(r.state)).length, [runs]);
  const [sidebarView, setSidebarView] = useState<LoadTestSidebarView>("files");
  const [quickOpen, setQuickOpen] = useState(false);
  const [statusAnnouncement, setStatusAnnouncement] = useState("");

  const [launching, setLaunching] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);
  const [activeLaunch, setActiveLaunch] = useState<{ runId: string; fileId: string } | null>(null);
  const [runnersOpen, setRunnersOpen] = useState(false);
  const [projectDialog, setProjectDialog] = useState<"create" | "edit" | null>(null);
  const [newFile, setNewFile] = useState<{ kind: FileKind; folder?: string } | null>(null);
  const [rename, setRename] = useState<ProjectFileView | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);

  const buffersRef = useRef<Buffer[]>([]);
  // Dedicated per-file draft map immune to React render clobbering (keeps typing 60 FPS).
  const latestContentRef = useRef(new Map<string, string>());
  const editorSaveTimersRef = useRef(new Map<string, number>());
  const inFlightSavesRef = useRef(0);
  const projectIdRef = useRef<string | null>(null);
  const writeChain = useRef(new Map<string, Promise<void>>());
  const openedFor = useRef<string | null>(null);
  const draftedFor = useRef<string | null>(null);
  const sidebarRef = usePanelRef();
  projectIdRef.current = projectId;

  const announce = useCallback((msg: string) => {
    setStatusAnnouncement("");
    window.setTimeout(() => setStatusAnnouncement(msg), 20);
  }, []);

  const updateLayout = useCallback((fn: (prev: WorkbenchLayoutState) => WorkbenchLayoutState) => {
    setLayout((prev) => {
      const next = fn(prev);
      saveWorkbenchLayout(next);
      return next;
    });
  }, []);

  const focusedLeaf = useMemo(
    () =>
      findLeaf(layout.editorTree, layout.focusedGroupId) ?? collectLeaves(layout.editorTree)[0]!,
    [layout.editorTree, layout.focusedGroupId],
  );
  const activeId = focusedLeaf.activeTabId;

  const setBufferState = useCallback((update: (prev: Buffer[]) => Buffer[]) => {
    setBuffers((prev) => {
      const next = update(prev);
      buffersRef.current = next;
      return next;
    });
  }, []);

  const reloadRunners = useCallback(() => {
    fetchRunners()
      .then((r) => {
        memoryCache.runners = r;
        setRunners(r);
      })
      .catch(() => {});
  }, []);

  const reloadRuns = useCallback((id: string) => {
    fetchRuns({ projectId: id, limit: 50 })
      .then((r) => {
        memoryCache.runs[id] = r;
        setRuns(r);
      })
      .catch(() => {});
  }, []);

  const reloadSchedules = useCallback(() => {
    setSchedulesLoading(true);
    fetchSchedules()
      .then((s) => {
        memoryCache.schedules = s;
        setSchedules(s);
      })
      .catch(() => {})
      .finally(() => setSchedulesLoading(false));
  }, []);

  const refreshProjects = useCallback(async () => {
    try {
      const list = await projectsApi.list();
      memoryCache.projects = list;
      setProjects(list);
    } catch {
      // ignore background refresh error
    }
  }, []);

  useServerChanges(["loadtest:projects"], () => void refreshProjects());
  useServerChanges(["loadtest:runners"], reloadRunners);
  useServerChanges(["loadtest:schedules"], reloadSchedules);
  useServerChanges(["loadtest:runs"], () => {
    const activeProject = projectIdRef.current;
    if (activeProject) reloadRuns(activeProject);
  });

  // Cross-tab BroadcastChannel sync with pop-out monitor windows.
  useEffect(() => {
    return subscribeMonitorSync((msg) => {
      if (msg.type === "run-updated" || msg.type === "run-stopped") {
        if (projectIdRef.current) reloadRuns(projectIdRef.current);
      }
    });
  }, [reloadRuns]);

  useEffect(() => {
    if (detail && detail.project?.id) {
      memoryCache.details[detail.project.id] = detail;
    }
  }, [detail]);

  useEffect(() => {
    return registerSessionResetHandler(() => {
      setProjects([]);
      setProjectId(null);
      setDetail(null);
      setBuffers([]);
      setRuns([]);
      setRunners([]);
      setSchedules([]);
      setSelectedRunId(null);
      setBooted(false);
    });
  }, []);

  // Progressive non-blocking boot: show project list & files ASAP; hydrate runners/schedules/auth in background.
  useEffect(() => {
    let cancel = false;
    const startGen = getSessionResetGeneration();
    setBootError(null);

    const stored = localStorage.getItem(PROJECT_KEY) || memoryCache.lastProjectId;

    // Background hydration (never blocks first paint).
    fetchRunners()
      .then((runnerList) => {
        if (cancel || getSessionResetGeneration() !== startGen) return;
        memoryCache.runners = runnerList;
        setRunners(runnerList);
      })
      .catch(() => {});

    fetchAuthStatus()
      .then((auth) => {
        if (cancel || getSessionResetGeneration() !== startGen) return;
        memoryCache.canShare = Boolean(auth.team);
        setCanShare(Boolean(auth.team));
      })
      .catch(() => {});

    fetchSchedules()
      .then((scheduleList) => {
        if (cancel || getSessionResetGeneration() !== startGen) return;
        memoryCache.schedules = scheduleList;
        setSchedules(scheduleList);
      })
      .catch(() => {});

    // Critical path: projects list (+ stored project detail in parallel).
    Promise.all([
      projectsApi.list(),
      stored ? projectsApi.get(stored).catch(() => null) : Promise.resolve(null),
      stored ? fetchRuns({ projectId: stored, limit: 50 }).catch(() => []) : Promise.resolve([]),
    ])
      .then(async ([list, initialProjDetail, initialProjRuns]) => {
        if (cancel || getSessionResetGeneration() !== startGen) return;
        let next = list;
        if (next.length === 0) {
          const created = await projectsApi.create({ name: "My load tests" });
          next = [created.project];
          memoryCache.details[created.project.id] = created;
          setDetail(created);
        }
        if (cancel) return;
        memoryCache.projects = next;
        setProjects(next);

        const pick = next.find((project) => project.id === stored) ?? next[0];
        const chosenId = pick?.id ?? null;
        memoryCache.lastProjectId = chosenId;
        setProjectId(chosenId);

        if (initialProjDetail && initialProjDetail.project.id === chosenId) {
          memoryCache.details[chosenId] = initialProjDetail;
          setDetail(initialProjDetail);
        }
        if (chosenId && initialProjRuns) {
          memoryCache.runs[chosenId] = initialProjRuns;
          setRuns(initialProjRuns);
        }
        setBooted(true);
      })
      .catch((err) => {
        if (!cancel) setBootError(errorMessage(err, "Couldn't load load testing."));
      });

    return () => {
      cancel = true;
    };
  }, [bootId]);

  useEffect(() => {
    if (!projectId) return;
    localStorage.setItem(PROJECT_KEY, projectId);
    memoryCache.lastProjectId = projectId;
    let cancel = false;

    if (memoryCache.details[projectId]) {
      setDetail(memoryCache.details[projectId]);
      if (memoryCache.runs[projectId]) setRuns(memoryCache.runs[projectId]);
    }

    Promise.all([projectsApi.get(projectId), fetchRuns({ projectId, limit: 50 })])
      .then(([next, list]) => {
        if (cancel) return;
        memoryCache.details[projectId] = next;
        memoryCache.runs[projectId] = list;
        setDetail(next);
        setRuns(list);
      })
      .catch((err) => {
        if (!cancel)
          toast.error("Failed to open project", errorMessage(err, "Couldn't open the project."));
      });
    return () => {
      cancel = true;
    };
  }, [projectId]);

  const openFile = useCallback(
    async (project: string, file: ProjectFileView, splitRight = false) => {
      setEditorMode("script");

      updateLayout((prev) => {
        if (splitRight) {
          const res = splitGroupWithTab(
            prev.editorTree,
            prev.focusedGroupId,
            "horizontal",
            file.id,
          );
          return { ...prev, editorTree: res.tree, focusedGroupId: res.focusedGroupId };
        }
        const res = openTabInGroup(prev.editorTree, prev.focusedGroupId, file.id);
        return { ...prev, editorTree: res.tree, focusedGroupId: res.focusedGroupId };
      });

      if (buffersRef.current.some((buffer) => buffer.id === file.id)) {
        return;
      }

      const cachedContent = memoryCache.fileContents[file.id];
      if (cachedContent !== undefined) {
        setBufferState((prev) => [
          ...prev,
          {
            id: file.id,
            path: file.path,
            kind: file.kind,
            content: cachedContent,
            saved: cachedContent,
            loading: false,
          },
        ]);
      } else {
        setBufferState((prev) => [
          ...prev,
          { id: file.id, path: file.path, kind: file.kind, content: "", saved: "", loading: true },
        ]);
      }

      try {
        const loaded = await projectsApi.file(project, file.id);
        memoryCache.fileContents[file.id] = loaded.content;
        setBufferState((prev) =>
          prev.map((buffer) =>
            buffer.id === file.id
              ? {
                  ...buffer,
                  path: loaded.path,
                  kind: loaded.kind,
                  content: loaded.content,
                  saved: loaded.content,
                  loading: false,
                }
              : buffer,
          ),
        );
      } catch (err) {
        if (cachedContent === undefined) {
          setBufferState((prev) => prev.filter((buffer) => buffer.id !== file.id));
          updateLayout((prev) => ({
            ...prev,
            editorTree: closeTabEverywhere(prev.editorTree, file.id),
          }));
          toast.error("Couldn't open file", errorMessage(err, "Couldn't open the file."));
        }
      }
    },
    [setBufferState, updateLayout],
  );

  // Ensure initial file opens when switching projects.
  useEffect(() => {
    if (!detail) return;
    if (openedFor.current === detail.project.id) return;
    openedFor.current = detail.project.id;
    latestContentRef.current.clear();
    setBufferState(() => []);
    updateLayout((prev) => ({
      ...prev,
      editorTree: { type: "leaf", id: "grp-main", tabIds: [], activeTabId: null },
      focusedGroupId: "grp-main",
    }));
    setLimit(null);
    const storedEnv = localStorage.getItem(envKey(detail.project.id));
    const env = detail.environments.find((item) => item.id === storedEnv) ?? detail.environments[0];
    setEnvironmentId(env?.id ?? null);
    if (readDraft()) return;
    const first = detail.files.find((file) => file.kind === "scenario") ?? detail.files[0];
    if (first) void openFile(detail.project.id, first);
  }, [detail, openFile, setBufferState, updateLayout]);

  // Import draft pushed from API Studio.
  useEffect(() => {
    if (!detail) return;
    const script = readDraft();
    if (!script || draftedFor.current === detail.project.id) return;
    draftedFor.current = detail.project.id;
    const name = sessionStorage.getItem(DRAFT_NAME) || "Imported scenario";
    sessionStorage.removeItem(DRAFT_SCRIPT);
    sessionStorage.removeItem(DRAFT_NAME);
    const path = scenarioPath(
      name,
      detail.files.map((file) => file.path),
    );
    const project = detail.project.id;
    projectsApi
      .createFile(project, { path, kind: "scenario", content: script })
      .then((file) => {
        const view: ProjectFileView = {
          id: file.id,
          path: file.path,
          kind: file.kind,
          size: file.content.length,
          updatedAt: file.updatedAt,
        };
        setDetail((current) =>
          current && current.project.id === project
            ? { ...current, files: [...current.files, view] }
            : current,
        );
        setBufferState((prev) => [
          ...prev.filter((buffer) => buffer.id !== file.id),
          {
            id: file.id,
            path: file.path,
            kind: file.kind,
            content: file.content,
            saved: file.content,
          },
        ]);
        updateLayout((prev) => {
          const res = openTabInGroup(prev.editorTree, prev.focusedGroupId, file.id);
          return { ...prev, editorTree: res.tree, focusedGroupId: res.focusedGroupId };
        });
        setEditorMode("script");
        toast.success("Imported from API Studio", file.path);
      })
      .catch((err) =>
        toast.error("Import failed", errorMessage(err, "Couldn't import the API Studio scenario.")),
      );
  }, [detail, setBufferState, updateLayout]);

  useEffect(() => {
    if (!detail || runners.length === 0) return;
    setRunnerId((prev) => {
      if (prev && runners.some((runner) => runner.id === prev)) return prev;
      const stored = localStorage.getItem(runnerKey(detail.project.id));
      const preferred = [stored, detail.project.defaultRunnerId].find((id) =>
        runners.some((runner) => runner.id === id),
      );
      return preferred ?? runners.find((runner) => runner.canRun)?.id ?? runners[0]?.id ?? "";
    });
  }, [detail, runners]);

  const writeFile = useCallback(
    async (id: string) => {
      const pendingTimer = editorSaveTimersRef.current.get(id);
      if (pendingTimer !== undefined) {
        window.clearTimeout(pendingTimer);
        editorSaveTimersRef.current.delete(id);
      }
      const run = async () => {
        const buffer = buffersRef.current.find((item) => item.id === id);
        const project = projectIdRef.current;
        if (!buffer || !project || buffer.loading) return;
        const snapshot = latestContentRef.current.get(id) ?? buffer.content;
        if (snapshot === buffer.saved) {
          if (buffer.content !== buffer.saved) {
            setBufferState((prev) =>
              prev.map((item) => (item.id === id ? { ...item, content: snapshot } : item)),
            );
          }
          return;
        }
        inFlightSavesRef.current += 1;
        setSaveState("saving");
        try {
          await projectsApi.updateFile(project, id, { content: snapshot });
          memoryCache.fileContents[id] = snapshot;
          const newest = latestContentRef.current.get(id) ?? snapshot;
          setBufferState((prev) =>
            prev.map((item) =>
              item.id === id ? { ...item, content: newest, saved: snapshot } : item,
            ),
          );
          inFlightSavesRef.current = Math.max(0, inFlightSavesRef.current - 1);
          if (inFlightSavesRef.current === 0) {
            setSaveState("saved");
          }
        } catch (err) {
          inFlightSavesRef.current = Math.max(0, inFlightSavesRef.current - 1);
          setSaveState("error");
          throw err;
        }
      };
      const previous = writeChain.current.get(id) ?? Promise.resolve();
      const next = previous.then(run, run);
      writeChain.current.set(
        id,
        next.then(
          () => {},
          () => {},
        ),
      );
      return next;
    },
    [setBufferState],
  );

  // Ref-based auto-save timer so typing stays 60 FPS with zero full-workbench re-renders.
  const handleBufferChange = useCallback(
    (id: string, content: string) => {
      latestContentRef.current.set(id, content);
      const prevBuf = buffersRef.current.find((b) => b.id === id);
      const becameDirty = Boolean(
        prevBuf && prevBuf.content === prevBuf.saved && content !== prevBuf.saved,
      );
      const becameClean = Boolean(
        prevBuf && prevBuf.content !== prevBuf.saved && content === prevBuf.saved,
      );
      buffersRef.current = buffersRef.current.map((buf) =>
        buf.id === id ? { ...buf, content } : buf,
      );
      if (becameDirty || becameClean) {
        setBufferState((prev) => prev.map((buf) => (buf.id === id ? { ...buf, content } : buf)));
      }
      const prevTimer = editorSaveTimersRef.current.get(id);
      if (prevTimer !== undefined) window.clearTimeout(prevTimer);
      if (prevBuf && content === prevBuf.saved) {
        editorSaveTimersRef.current.delete(id);
        return;
      }
      const nextTimer = window.setTimeout(() => {
        editorSaveTimersRef.current.delete(id);
        void writeFile(id).catch(() => {});
      }, 800);
      editorSaveTimersRef.current.set(id, nextTimer);
    },
    [writeFile, setBufferState],
  );

  // Flush any pending auto-saves on tab hide, unload, or unmount instead of dropping them.
  useEffect(() => {
    const timers = editorSaveTimersRef.current;
    const flushAllPending = () => {
      const ids = Array.from(timers.keys());
      for (const id of ids) {
        const timer = timers.get(id);
        if (timer !== undefined) window.clearTimeout(timer);
        timers.delete(id);
        void writeFile(id).catch(() => {});
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") flushAllPending();
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      const hasDirty = buffersRef.current.some((b) => {
        const latest = latestContentRef.current.get(b.id) ?? b.content;
        return !b.loading && latest !== b.saved;
      });
      if (hasDirty) {
        flushAllPending();
        e.preventDefault();
        e.returnValue = "";
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("beforeunload", onBeforeUnload);
      flushAllPending();
    };
  }, [writeFile]);

  useEffect(() => {
    if (saveState !== "saved") return;
    const timer = window.setTimeout(() => setSaveState("idle"), 1500);
    return () => window.clearTimeout(timer);
  }, [saveState]);

  const monitor = useRunMonitor(selectedRunId, () => {
    if (projectIdRef.current) reloadRuns(projectIdRef.current);
  });

  useEffect(() => {
    const run = monitor.detail?.run;
    if (!run) return;
    setRuns((prev) => prev.map((item) => (item.id === run.id ? run : item)));
  }, [monitor.detail]);

  // Global keyboard shortcuts (Ctrl+P, Ctrl+B, Ctrl+\, Ctrl+Shift+M).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      if (e.key.toLowerCase() === "p" && !e.shiftKey) {
        e.preventDefault();
        setQuickOpen(true);
      } else if (e.key.toLowerCase() === "b" && !e.shiftKey) {
        e.preventDefault();
        const panel = sidebarRef.current;
        if (panel) {
          if (panel.isCollapsed()) {
            panel.expand();
            updateLayout((prev) => ({ ...prev, sidebarOpen: true }));
          } else {
            panel.collapse();
            updateLayout((prev) => ({ ...prev, sidebarOpen: false }));
          }
        }
      } else if (e.key === "\\") {
        e.preventDefault();
        if (activeId) {
          updateLayout((prev) => {
            const res = splitGroupWithTab(
              prev.editorTree,
              prev.focusedGroupId,
              "horizontal",
              activeId,
            );
            return { ...prev, editorTree: res.tree, focusedGroupId: res.focusedGroupId };
          });
          announce("Editor split right");
        }
      } else if (e.shiftKey && e.key.toLowerCase() === "m") {
        if (selectedRunId) {
          e.preventDefault();
          window.open(
            `/load-testing/runs/${encodeURIComponent(selectedRunId)}`,
            "_blank",
            "noopener",
          );
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeId, selectedRunId, sidebarRef, updateLayout, announce]);

  const active = buffers.find((buffer) => buffer.id === activeId) ?? null;
  const scriptProfile = useMemo(() => readLoadProfile(active?.content ?? ""), [active?.content]);
  const profile = limit
    ? {
        ...scriptProfile,
        vus: limit.vus,
        durationSeconds: limit.durationSeconds,
        summary: `Cap ${limit.vus} VUs, hard stop ${formatSeconds(limit.durationSeconds)}`,
      }
    : scriptProfile;
  const runner = runners.find((item) => item.id === runnerId) ?? null;
  const environment = detail?.environments.find((item) => item.id === environmentId) ?? null;
  const dirtyIds = useMemo(
    () =>
      new Set(
        buffers.filter((buffer) => buffer.content !== buffer.saved).map((buffer) => buffer.id),
      ),
    [buffers],
  );
  const launchLive =
    activeLaunch !== null &&
    (runs.some((run) => run.id === activeLaunch.runId && isLive(run.state)) ||
      (monitor.detail?.run.id === activeLaunch.runId && isLive(monitor.detail.run.state)));

  const problems: string[] = [];
  if (!runner) problems.push("Add a runner before starting a test.");
  else if (!runner.enabled) problems.push("This runner is disabled.");
  else if (!runner.canRun) problems.push("You can't start runs on this runner.");
  if (active && active.kind !== "scenario") {
    problems.push("Open a scenario to run it. Modules and data are uploaded alongside it.");
  }
  if (active?.kind === "scenario" && scriptProfile.source === "default") {
    problems.push(
      "This script sets no vus, duration, stages, or scenarios. k6 runs 1 iteration until hard stop.",
    );
  }

  const ready: ReadyInfo = {
    scenarioPath: active?.kind === "scenario" ? active.path : null,
    runnerId: runner?.id ?? null,
    runnerName: runner?.name ?? null,
    environmentName: environment?.name ?? null,
    profile: active ? profile : null,
    problems,
  };

  const flush = async () => {
    for (let pass = 0; pass < 4; pass += 1) {
      const dirty = buffersRef.current.filter((buffer) => {
        const latest = latestContentRef.current.get(buffer.id) ?? buffer.content;
        return !buffer.loading && latest !== buffer.saved;
      });
      if (dirty.length === 0) return;
      for (const buffer of dirty) await writeFile(buffer.id);
    }
  };

  const revealMonitor = useCallback(() => {
    updateLayout((prev) =>
      prev.monitorDock === "hidden" ? { ...prev, monitorDock: "right" } : prev,
    );
  }, [updateLayout]);

  const launch = async (fileId?: string) => {
    const project = projectIdRef.current;
    if (!project) return;
    const id = fileId ?? activeId;
    if (!id) return;
    const meta = detail?.files.find((f) => f.id === id);
    const known = meta ?? buffersRef.current.find((buffer) => buffer.id === id);
    if (known && known.kind !== "scenario") {
      setLaunchError("Only a scenario can be launched.");
      revealMonitor();
      setResultsTab("overview");
      return;
    }
    if (!runnerId) {
      setLaunchError("Choose a runner first.");
      revealMonitor();
      setResultsTab("overview");
      setRunnersOpen(runners.length === 0);
      return;
    }
    setLaunching(true);
    setLaunchError(null);
    revealMonitor();
    setResultsTab("overview");
    try {
      if (!buffersRef.current.some((buffer) => buffer.id === id) && meta) {
        await openFile(project, meta);
      }
      await flush();
      const fresh = buffersRef.current.find((buffer) => buffer.id === id);
      if (!fresh || fresh.loading || fresh.kind !== "scenario") {
        setLaunchError("Couldn't open the scenario.");
        return;
      }
      const declared = readLoadProfile(fresh.content);
      const vus = limit?.vus ?? declared.vus;
      const durationSeconds = Math.max(1, limit?.durationSeconds ?? declared.durationSeconds);
      const run = await startRun({
        runnerId,
        name: fresh.path,
        script: fresh.content,
        vus: traceMode === "debug" ? 1 : vus,
        durationSeconds,
        projectId: project,
        environmentId,
        entryPath: fresh.path,
        traceMode,
        slowThresholdMs,
      });
      setSelectedRunId(run.id);
      setActiveLaunch({ runId: run.id, fileId: fresh.id });
      setResultsTab("aggregate");
      setRuns((prev) => [run, ...prev.filter((item) => item.id !== run.id)]);
      postMonitorSync({ type: "select-run", runId: run.id });
      announce(`Started load test ${run.name}`);
    } catch (err) {
      setLaunchError(errorMessage(err, "Couldn't start the run."));
    } finally {
      setLaunching(false);
    }
  };

  /** Replay exact snapshot script & load profile from a previous run. */
  const replaySnapshot = async (runDetail: RunDetailResponse) => {
    if (!runDetail.script) return;
    const targetRunner = runners.some((r) => r.id === runDetail.run.runnerId && r.canRun)
      ? runDetail.run.runnerId
      : runnerId;
    if (!targetRunner) {
      setRunnersOpen(true);
      return;
    }
    setLaunching(true);
    setLaunchError(null);
    revealMonitor();
    setResultsTab("overview");
    try {
      const run = await startRun({
        runnerId: targetRunner,
        name: runDetail.run.name,
        script: runDetail.script,
        vus: runDetail.run.vus,
        durationSeconds: runDetail.run.durationSeconds,
        projectId: projectIdRef.current,
        environmentId,
        entryPath: runDetail.run.name,
      });
      setSelectedRunId(run.id);
      setRuns((prev) => [run, ...prev.filter((item) => item.id !== run.id)]);
      toast.success("Replaying exact snapshot", run.name);
    } catch (err) {
      setLaunchError(errorMessage(err, "Couldn't replay snapshot."));
    } finally {
      setLaunching(false);
    }
  };

  const handleImportExternalFiles = async (fileList: FileList) => {
    if (!projectId || !detail) return;
    const files = Array.from(fileList);
    for (const file of files) {
      const planned = detectPlannedFormat(file.name);
      if (planned && !isBackendSupportedExtension(file.name)) {
        toast.info(
          `${planned.label} import queued`,
          `${file.name} conversion to k6 is coming in the next milestone.`,
        );
        continue;
      }
      if (!isBackendSupportedExtension(file.name)) {
        toast.error("Unsupported file type", file.name);
        continue;
      }
      try {
        const content = await file.text();
        const kind = guessFileKind(file.name);
        const folder = kind === "data" ? "data" : kind === "module" ? "lib" : "scenarios";
        const safeName = file.name.replace(/[^A-Za-z0-9_.-]/g, "-");
        const path = `${folder}/${safeName}`;
        const created = await projectsApi.createFile(projectId, { path, kind, content });
        const view: ProjectFileView = {
          id: created.id,
          path: created.path,
          kind: created.kind,
          size: created.content.length,
          updatedAt: created.updatedAt,
        };
        setDetail((cur) => (cur ? { ...cur, files: [...cur.files, view] } : cur));
        memoryCache.fileContents[created.id] = created.content;
        toast.success("Imported file", created.path);
        void openFile(projectId, view);
      } catch (err) {
        toast.error(`Failed to import ${file.name}`, errorMessage(err, "Import error."));
      }
    }
  };

  const handleMoveFile = async (fileId: string, targetFolder: string) => {
    if (!projectId || !detail) return;
    const file = detail.files.find((f) => f.id === fileId);
    if (!file) return;
    const basename = file.path.split("/").pop() ?? file.path;
    const nextPath = `${targetFolder}/${basename}`;
    if (nextPath === file.path) return;
    try {
      const updated = await projectsApi.updateFile(projectId, fileId, { path: nextPath });
      setDetail((cur) =>
        cur
          ? {
              ...cur,
              files: cur.files.map((item) =>
                item.id === fileId
                  ? { ...item, path: updated.path, updatedAt: updated.updatedAt }
                  : item,
              ),
            }
          : cur,
      );
      setBufferState((prev) =>
        prev.map((buf) => (buf.id === fileId ? { ...buf, path: updated.path } : buf)),
      );
      toast.success("Moved file", updated.path);
    } catch (err) {
      toast.error("Couldn't move file", errorMessage(err, "Move failed."));
    }
  };

  const handleExportProjectBundle = async () => {
    if (!detail) return;
    try {
      await flush();
      const loaded = await Promise.all(
        detail.files.map(async (meta) => {
          const openBuf = buffersRef.current.find((b) => b.id === meta.id);
          const content =
            openBuf?.content ??
            memoryCache.fileContents[meta.id] ??
            (await projectsApi.file(detail.project.id, meta.id)).content;
          return { meta, content };
        }),
      );
      const bundle = buildProjectBundle({
        project: detail.project,
        files: loaded,
        environments: detail.environments,
      });
      downloadTextFile(
        `${slugifyFilename(detail.project.name)}.loadtest.json`,
        bundle,
        "application/json;charset=utf-8",
      );
      toast.success("Project bundle exported", "Secret values were redacted.");
    } catch (err) {
      toast.error("Export failed", errorMessage(err, "Couldn't export project bundle."));
    }
  };

  const addFile = async (kind: FileKind, path: string) => {
    if (!projectId) return;
    const file = await projectsApi.createFile(projectId, {
      path,
      kind,
      content: "",
    });
    const view: ProjectFileView = {
      id: file.id,
      path: file.path,
      kind: file.kind,
      size: file.content.length,
      updatedAt: file.updatedAt,
    };
    setDetail((current) => (current ? { ...current, files: [...current.files, view] } : current));
    setBufferState((prev) => [
      ...prev,
      { id: file.id, path: file.path, kind: file.kind, content: file.content, saved: file.content },
    ]);
    updateLayout((prev) => {
      const res = openTabInGroup(prev.editorTree, prev.focusedGroupId, file.id);
      return { ...prev, editorTree: res.tree, focusedGroupId: res.focusedGroupId };
    });
    setEditorMode("script");
  };

  const duplicateFile = (file: ProjectFileView) => {
    if (!detail) return;
    void (async () => {
      const source = buffersRef.current.find((buffer) => buffer.id === file.id);
      const content =
        source?.content ?? (await projectsApi.file(detail.project.id, file.id)).content;
      const path = copyPath(file.path, new Set(detail.files.map((item) => item.path)));
      const created = await projectsApi.createFile(detail.project.id, {
        path,
        kind: file.kind,
        content,
      });
      const view: ProjectFileView = {
        id: created.id,
        path: created.path,
        kind: created.kind,
        size: created.content.length,
        updatedAt: created.updatedAt,
      };
      setDetail((current) => (current ? { ...current, files: [...current.files, view] } : current));
      setBufferState((prev) => [
        ...prev,
        {
          id: created.id,
          path: created.path,
          kind: created.kind,
          content: created.content,
          saved: created.content,
        },
      ]);
      updateLayout((prev) => {
        const res = openTabInGroup(prev.editorTree, prev.focusedGroupId, created.id);
        return { ...prev, editorTree: res.tree, focusedGroupId: res.focusedGroupId };
      });
      setEditorMode("script");
      toast.success("File duplicated", created.path);
    })().catch((err) =>
      toast.error("Duplicate failed", errorMessage(err, "Couldn't duplicate the file.")),
    );
  };

  const handleCloseTab = useCallback(
    (groupId: string, tabId: string) => {
      void writeFile(tabId).catch(() => {});
      updateLayout((prev) => {
        const nextTree = closeTabInGroup(prev.editorTree, groupId, tabId);
        return {
          ...prev,
          editorTree: nextTree,
          focusedGroupId: ensureValidFocus(nextTree, prev.focusedGroupId),
        };
      });
    },
    [writeFile, updateLayout],
  );

  const handleDropTab = useCallback(
    (targetGroupId: string, tabId: string, zone: DropZone, sourceGroupId: string | null) => {
      // If dragging a file from the Explorer that isn't loaded into buffers yet, fetch it now.
      if (!sourceGroupId && projectIdRef.current && detail) {
        const fileMeta = detail.files.find((f) => f.id === tabId);
        if (fileMeta && !buffersRef.current.some((b) => b.id === tabId)) {
          setBufferState((prev) => [
            ...prev,
            {
              id: fileMeta.id,
              path: fileMeta.path,
              kind: fileMeta.kind,
              content: "",
              saved: "",
              loading: true,
            },
          ]);
          void projectsApi
            .file(projectIdRef.current, fileMeta.id)
            .then((loaded) => {
              memoryCache.fileContents[loaded.id] = loaded.content;
              setBufferState((prev) =>
                prev.map((buf) =>
                  buf.id === loaded.id
                    ? { ...buf, content: loaded.content, saved: loaded.content, loading: false }
                    : buf,
                ),
              );
            })
            .catch(() => {});
        }
      }

      updateLayout((prev) => {
        const res = dropTabOnGroup(prev.editorTree, targetGroupId, tabId, zone, sourceGroupId);
        return { ...prev, editorTree: res.tree, focusedGroupId: res.focusedGroupId };
      });
      setEditorMode("script");
    },
    [detail, setBufferState, updateLayout],
  );

  const handleCreateSchedule = async (
    partial: Omit<CreateScheduleRequest, "runnerId" | "script" | "vus" | "durationSeconds">,
  ) => {
    if (!runnerId || !active || active.kind !== "scenario") return;
    await flush();
    const declared = readLoadProfile(active.content);
    const vus = limit?.vus ?? declared.vus;
    const durationSeconds = Math.max(1, limit?.durationSeconds ?? declared.durationSeconds);
    try {
      const created = await createSchedule({
        ...partial,
        runnerId,
        script: active.content,
        vus,
        durationSeconds,
        env: environment?.variables
          .filter((v) => !v.secret && v.value)
          .map((v) => ({ key: v.key, value: v.value })),
      });
      setSchedules((prev) => [created, ...prev]);
      toast.success("Schedule created", `${created.name} scheduled on ${created.runnerName}`);
    } catch (err) {
      toast.error("Failed to create schedule", errorMessage(err, "Couldn't create schedule."));
      throw err;
    }
  };

  const handleToggleSchedule = async (id: string, enabled: boolean) => {
    try {
      const updated = await toggleSchedule(id, enabled);
      setSchedules((prev) => prev.map((s) => (s.id === id ? updated : s)));
      toast.success(enabled ? "Schedule enabled" : "Schedule paused", updated.name);
    } catch (err) {
      toast.error("Update failed", errorMessage(err, "Couldn't update schedule."));
    }
  };

  const handleDeleteSchedule = async (id: string) => {
    try {
      await deleteSchedule(id);
      setSchedules((prev) => prev.filter((s) => s.id !== id));
      toast.success("Schedule deleted");
    } catch (err) {
      toast.error("Delete failed", errorMessage(err, "Couldn't delete schedule."));
    }
  };

  const toggleSidebar = useCallback(() => {
    const panel = sidebarRef.current;
    if (!panel) return;
    if (panel.isCollapsed()) {
      panel.expand();
      updateLayout((prev) => ({ ...prev, sidebarOpen: true }));
    } else {
      panel.collapse();
      updateLayout((prev) => ({ ...prev, sidebarOpen: false }));
    }
  }, [sidebarRef, updateLayout]);

  const setSidebarSide = (side: SidebarSide) => {
    updateLayout((prev) => ({ ...prev, sidebarSide: side, preset: "custom" }));
    announce(`Explorer moved to ${side}`);
  };

  const setMonitorDock = (dock: MonitorDock) => {
    updateLayout((prev) => ({
      ...prev,
      monitorDock: dock,
      monitorMaximized: false,
      preset: "custom",
    }));
    announce(`Monitor panel ${dock === "hidden" ? "hidden" : `docked ${dock}`}`);
  };

  const openPopOutMonitor = (runId: string) => {
    window.open(`/load-testing/runs/${encodeURIComponent(runId)}`, "_blank", "noopener");
  };

  const breadcrumb = detail?.project.name
    ? active
      ? `${detail.project.name} / ${active.path}`
      : detail.project.name
    : "…";

  const sidebarNode = detail && (
    <ResizablePanel
      id="lt-sidebar-panel"
      panelRef={sidebarRef}
      collapsible
      collapsedSize="40px"
      defaultSize="21%"
      minSize="14%"
      maxSize="35%"
      onResize={() =>
        updateLayout((prev) => ({
          ...prev,
          sidebarOpen: !(sidebarRef.current?.isCollapsed() ?? false),
        }))
      }
      className="flex min-h-0 min-w-0 flex-col overflow-hidden"
    >
      <LoadTestSidebar
        panelExpanded={layout.sidebarOpen}
        sidebarSide={layout.sidebarSide}
        onToggleSide={() => setSidebarSide(layout.sidebarSide === "left" ? "right" : "left")}
        onExpand={() => {
          sidebarRef.current?.expand();
          updateLayout((prev) => ({ ...prev, sidebarOpen: true }));
        }}
        view={sidebarView}
        onViewChange={(nextView) => {
          setSidebarView(nextView);
          if (nextView === "schedules") reloadSchedules();
        }}
        projects={projects}
        project={detail.project}
        files={detail.files}
        activeFileId={activeId}
        dirtyIds={dirtyIds}
        runningFileId={launchLive ? (activeLaunch?.fileId ?? null) : null}
        onSelectProject={(id) => {
          if (id === projectId) return;
          void flush().catch(() => {});
          openedFor.current = null;
          setDetail(null);
          setProjectId(id);
          setSelectedRunId(null);
        }}
        onNewProject={() => setProjectDialog("create")}
        onProjectSettings={() => setProjectDialog("edit")}
        onDeleteProject={() =>
          setConfirm({
            title: `Delete ${detail.project.name}?`,
            description: "Scenarios, data and environments go with it. Past runs stay in history.",
            confirmLabel: "Delete project",
            run: async () => {
              await projectsApi.remove(detail.project.id);
              const rest = projects.filter((item) => item.id !== detail.project.id);
              setProjects(rest);
              openedFor.current = null;
              setDetail(null);
              setProjectId(rest[0]?.id ?? null);
              toast.success("Project deleted");
              if (rest.length === 0) setBootId((value) => value + 1);
            },
          })
        }
        onOpenFile={(file, split) => void openFile(detail.project.id, file, split)}
        onMoveFile={(fileId, folder) => void handleMoveFile(fileId, folder)}
        onDropExternalFiles={(files) => void handleImportExternalFiles(files)}
        onNewFile={(kind, folder) => setNewFile({ kind, folder })}
        onRenameFile={setRename}
        onDuplicateFile={duplicateFile}
        onDeleteFile={(file) =>
          setConfirm({
            title: `Delete ${file.path}?`,
            description: "The file is removed from the project. Past runs keep their snapshot.",
            confirmLabel: "Delete file",
            run: async () => {
              await projectsApi.deleteFile(detail.project.id, file.id);
              setDetail((current) =>
                current
                  ? { ...current, files: current.files.filter((item) => item.id !== file.id) }
                  : current,
              );
              setBufferState((prev) => prev.filter((buffer) => buffer.id !== file.id));
              updateLayout((prev) => {
                const nextTree = closeTabEverywhere(prev.editorTree, file.id);
                return {
                  ...prev,
                  editorTree: nextTree,
                  focusedGroupId: ensureValidFocus(nextTree, prev.focusedGroupId),
                };
              });
              toast.success("File deleted", file.path);
            },
          })
        }
        onRunFile={(file) => void launch(file.id)}
        runs={runs}
        selectedRunId={selectedRunId}
        onSelectRun={(id) => {
          setSelectedRunId(id);
          revealMonitor();
          setResultsTab("aggregate");
        }}
        onStopRun={(id) => {
          void cancelRun(id)
            .then(() => {
              if (projectIdRef.current) reloadRuns(projectIdRef.current);
              postMonitorSync({ type: "run-stopped", runId: id });
            })
            .catch((err) =>
              toast.error("Stop failed", errorMessage(err, "Couldn't stop the run.")),
            );
        }}
        traceMode={traceMode}
        onTraceModeChange={setTraceMode}
        slowThresholdMs={slowThresholdMs}
        onSlowThresholdChange={setSlowThresholdMs}
        schedules={schedules}
        schedulesLoading={schedulesLoading}
        ready={ready}
        onCreateSchedule={handleCreateSchedule}
        onToggleSchedule={handleToggleSchedule}
        onDeleteSchedule={handleDeleteSchedule}
        runners={runners}
        activeRunnerId={runnerId}
        onSelectRunner={(id) => {
          setRunnerId(id);
          if (projectId) localStorage.setItem(runnerKey(projectId), id);
        }}
        onOpenRunners={() => setRunnersOpen(true)}
      />
    </ResizablePanel>
  );

  const monitorNode = detail && (
    <RunPanel
      tab={resultsTab}
      onTabChange={setResultsTab}
      runs={runs}
      selectedRunId={selectedRunId}
      onSelectRun={handleSelectRun}
      detail={monitor.detail}
      chartSamples={monitor.chartSamples}
      samples={monitor.samples}
      monitorError={monitor.error}
      ready={ready}
      traceMode={traceMode}
      onTraceModeChange={setTraceMode}
      slowThresholdMs={slowThresholdMs}
      onSlowThresholdChange={setSlowThresholdMs}
      launching={launching}
      launchError={launchError}
      dock={layout.monitorDock}
      maximized={layout.monitorMaximized}
      onDockChange={setMonitorDock}
      onToggleMaximize={() =>
        updateLayout((prev) => ({ ...prev, monitorMaximized: !prev.monitorMaximized }))
      }
      onPopOut={openPopOutMonitor}
      onRun={() => void launch()}
      onReplaySnapshot={(d) => void replaySnapshot(d)}
      onDiffSnapshot={() => setEditorMode("diff")}
      onExportBundle={() => void handleExportProjectBundle()}
      onStop={async (run) => {
        await cancelRun(run.id);
        postMonitorSync({ type: "run-stopped", runId: run.id });
      }}
      onOpenRunners={() => setRunnersOpen(true)}
      onOpenSchedules={() => {
        if (!layout.sidebarOpen) {
          sidebarRef.current?.expand();
          updateLayout((prev) => ({ ...prev, sidebarOpen: true }));
        }
        setSidebarView("schedules");
        reloadSchedules();
      }}
      onOpenHistory={() => {
        if (!layout.sidebarOpen) {
          sidebarRef.current?.expand();
          updateLayout((prev) => ({ ...prev, sidebarOpen: true }));
        }
        setSidebarView("history");
      }}
    />
  );

  const editorTreeNode = detail && (
    <EditorGroupTree
      node={layout.editorTree}
      focusedGroupId={focusedLeaf.id}
      buffers={buffers}
      projectFiles={detail.files}
      activeEnvironment={environment}
      environmentProps={{
        environments: detail.environments,
        activeId: environmentId,
        onSelect: (id) => {
          setEnvironmentId(id);
          if (projectId) localStorage.setItem(envKey(projectId), id ?? "");
        },
        onCreate: async (name) => {
          const created = await projectsApi.createEnvironment(detail.project.id, {
            name,
            variables: [],
          });
          setDetail((current) =>
            current ? { ...current, environments: [...current.environments, created] } : current,
          );
          setEnvironmentId(created.id);
          toast.success("Environment created", created.name);
        },
        onSave: async (id, name, variables) => {
          const saved = await projectsApi.updateEnvironment(detail.project.id, id, {
            name,
            variables,
          });
          setDetail((current) =>
            current
              ? {
                  ...current,
                  environments: current.environments.map((item) => (item.id === id ? saved : item)),
                }
              : current,
          );
        },
        onRevealSecret: async (envId, key) => {
          const res = await projectsApi.revealSecret(detail.project.id, envId, key);
          return res.value;
        },
        onDelete: (env) =>
          setConfirm({
            title: `Delete ${env.name}?`,
            description: "Variables in this environment are removed. Secrets cannot be recovered.",
            confirmLabel: "Delete environment",
            run: async () => {
              await projectsApi.deleteEnvironment(detail.project.id, env.id);
              const rest = detail.environments.filter((item) => item.id !== env.id);
              setDetail((current) => (current ? { ...current, environments: rest } : current));
              if (environmentId === env.id) setEnvironmentId(rest[0]?.id ?? null);
              toast.success("Environment deleted", env.name);
            },
          }),
      }}
      extractProps={{
        projectId,
        config: extractConfig,
        onSave: async (next) => {
          if (!projectId) return;
          const saved = await saveExtractConfig(projectId, next);
          setExtractConfig(saved);
          toast.success("Extraction config saved");
        },
      }}
      saveState={saveState}
      canRun={active?.kind === "scenario" && Boolean(runnerId)}
      running={launching || launchLive}
      runningFileId={launchLive ? (activeLaunch?.fileId ?? null) : null}
      activeMode={editorMode}
      onModeChange={setEditorMode}
      scriptProfile={scriptProfile}
      customLimit={limit}
      onFollowScriptLimit={() => setLimit(null)}
      onApplyLimit={setLimit}
      snapshotScript={monitor.detail?.script ?? null}
      snapshotLabel={
        monitor.detail ? `${monitor.detail.run.name} (${monitor.detail.run.id.slice(0, 6)})` : null
      }
      onRestoreSnapshot={(content) => {
        if (!activeId) return;
        handleBufferChange(activeId, content);
        toast.success("Snapshot restored to editor");
      }}
      onFocusGroup={(groupId) =>
        updateLayout((prev) =>
          prev.focusedGroupId === groupId ? prev : { ...prev, focusedGroupId: groupId },
        )
      }
      onSelectTab={(groupId, tabId) =>
        updateLayout((prev) => ({
          ...prev,
          focusedGroupId: groupId,
          editorTree: setActiveTabInGroup(prev.editorTree, groupId, tabId),
        }))
      }
      onCloseTab={handleCloseTab}
      onSplitGroup={(groupId, direction: SplitDirection) => {
        const leaf = findLeaf(layout.editorTree, groupId);
        const tabId = leaf?.activeTabId ?? activeId;
        if (!tabId) return;
        updateLayout((prev) => {
          const res = splitGroupWithTab(prev.editorTree, groupId, direction, tabId);
          return { ...prev, editorTree: res.tree, focusedGroupId: res.focusedGroupId };
        });
      }}
      onDropTab={handleDropTab}
      onReorderTab={(groupId, fromTabId, toTabId) =>
        updateLayout((prev) => ({
          ...prev,
          editorTree: reorderTabInGroup(prev.editorTree, groupId, fromTabId, toTabId),
        }))
      }
      onDropExternalFiles={(files) => void handleImportExternalFiles(files)}
      onChangeBuffer={handleBufferChange}
      onSaveBuffer={(id) => void writeFile(id).catch(() => {})}
      onRunBuffer={(id) => void launch(id)}
      onNewFile={(kind) => setNewFile({ kind })}
    />
  );

  const showMonitor = layout.monitorDock !== "hidden";
  const monitorOrientation = layout.monitorDock === "bottom" ? "vertical" : "horizontal";

  return (
    <AppLayout
      wide
      flush
      topBarCenter={
        <div className="flex min-w-0 items-center gap-8">
          <div className="flex size-20 shrink-0 items-center justify-center rounded-control bg-sky-600 text-white shadow-xs">
            <Gauge className="size-11" />
          </div>
          <span className="text-caption font-semibold tracking-tight text-primary">
            Load Testing
          </span>
          <span className="text-caption text-secondary/60">/</span>
          <span className="max-w-320 truncate text-caption font-medium text-secondary">
            {breadcrumb}
          </span>
        </div>
      }
    >
      <div className="loadtesting flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-canvas text-body">
        {/* Polite live-region for accessible toolbar & drag announcements */}
        <p role="status" aria-live="polite" className="sr-only">
          {statusAnnouncement}
        </p>

        {bootError ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-10">
            <p className="text-label text-primary">{bootError}</p>
            <Button size="sm" onClick={() => setBootId((value) => value + 1)}>
              Try again
            </Button>
          </div>
        ) : !booted || !detail ? (
          <div className="flex flex-1 items-center justify-center gap-8 text-caption text-secondary">
            <Loader2 className="size-14 animate-spin" /> Opening workbench…
          </div>
        ) : (
          <ResizablePanelGroup
            id="lt-outer-shell"
            orientation="horizontal"
            className="min-h-0 min-w-0 flex-1 overflow-hidden"
          >
            {layout.sidebarSide === "left" && (
              <>
                {sidebarNode}
                <ResizableHandle className="bg-line" />
              </>
            )}

            <ResizablePanel id="lt-main-panel" defaultSize="79%" minSize="40%">
              <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
                {launchError && (
                  <div
                    role="alert"
                    className="flex shrink-0 items-center gap-8 border-b border-rose-500/25 bg-rose-500/10 px-12 py-5 text-caption text-rose-700 dark:text-rose-300"
                  >
                    <AlertTriangle className="size-13 shrink-0" />
                    <span className="min-w-0 flex-1 truncate">{launchError}</span>
                    <button
                      type="button"
                      aria-label="Dismiss error"
                      onClick={() => setLaunchError(null)}
                      className="lt-toolbar-btn"
                    >
                      <X className="size-12" />
                    </button>
                  </div>
                )}

                {/* Stable Editor + Monitor Layout (never remounts editor on dock switches) */}
                {layout.monitorMaximized && showMonitor ? (
                  <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                    {monitorNode}
                  </div>
                ) : (
                  <ResizablePanelGroup
                    id="lt-workspace-group"
                    orientation={monitorOrientation}
                    className="min-h-0 min-w-0 flex-1 overflow-hidden"
                  >
                    {showMonitor && layout.monitorDock === "left" && (
                      <>
                        <ResizablePanel
                          id="lt-monitor-panel"
                          defaultSize="42%"
                          minSize="22%"
                          maxSize="72%"
                          className="flex min-h-0 min-w-0 flex-col overflow-hidden"
                        >
                          {monitorNode}
                        </ResizablePanel>
                        <ResizableHandle className="bg-line" />
                      </>
                    )}

                    <ResizablePanel
                      id="lt-editors-panel"
                      defaultSize={showMonitor ? "56%" : "100%"}
                      minSize="26%"
                      className="flex min-h-0 min-w-0 flex-col overflow-hidden"
                    >
                      {editorTreeNode}
                    </ResizablePanel>

                    {showMonitor && layout.monitorDock !== "left" && (
                      <>
                        <ResizableHandle className="bg-line" />
                        <ResizablePanel
                          id="lt-monitor-panel"
                          defaultSize={layout.monitorDock === "bottom" ? "44%" : "44%"}
                          minSize="20%"
                          maxSize="75%"
                          className="flex min-h-0 min-w-0 flex-col overflow-hidden"
                        >
                          {monitorNode}
                        </ResizablePanel>
                      </>
                    )}
                  </ResizablePanelGroup>
                )}
              </div>
            </ResizablePanel>

            {layout.sidebarSide === "right" && (
              <>
                <ResizableHandle className="bg-line" />
                {sidebarNode}
              </>
            )}
          </ResizablePanelGroup>
        )}

        {/* Accessible Bottom Status & Layout Bar */}
        <footer
          role="toolbar"
          aria-label="Workbench controls"
          className="flex h-28 shrink-0 items-center justify-between gap-8 border-t border-line bg-canvas px-10 text-caption text-secondary select-none"
        >
          <div className="flex items-center gap-4">
            <UiSdkTooltip>
              <UiSdkTooltipTrigger
                aria-label="Quick open file"
                onClick={() => setQuickOpen(true)}
                className="lt-toolbar-btn gap-4 px-6 text-[11px]"
              >
                <Search className="size-12" />
                <span className="hidden sm:inline">Ctrl+P</span>
              </UiSdkTooltipTrigger>
              <UiSdkTooltipContent side="top" sideOffset={6}>
                Quick open file (Ctrl+P)
              </UiSdkTooltipContent>
            </UiSdkTooltip>

            <button
              type="button"
              aria-label="Environment & secrets"
              onClick={() => setEditorMode("environment")}
              className="lt-toolbar-btn gap-4 px-6 text-[11px]"
            >
              <ShieldCheck className="size-12 text-emerald-600 dark:text-emerald-400" />
              <span className="hidden md:inline">{environment?.name ?? "Env"}</span>
            </button>

            <button
              type="button"
              aria-label="Open Output log"
              onClick={() => {
                revealMonitor();
                setResultsTab("output");
              }}
              className="lt-toolbar-btn"
            >
              <Terminal className="size-12" />
            </button>

            <button
              type="button"
              aria-label="Export project bundle"
              title="Export secret-redacted project bundle"
              onClick={() => void handleExportProjectBundle()}
              className="lt-toolbar-btn hidden sm:inline-flex"
            >
              <FileJson className="size-12" />
            </button>

            <span className="ml-4 hidden items-center gap-4 text-[11px] text-emerald-600 dark:text-emerald-400 sm:inline-flex">
              <span className="size-6 rounded-full bg-emerald-500" />
              CodeMirror 6
            </span>

            {liveRunsCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (!layout.sidebarOpen) {
                    sidebarRef.current?.expand();
                    updateLayout((prev) => ({ ...prev, sidebarOpen: true }));
                  }
                  setSidebarView("history");
                }}
                className="ml-6 inline-flex h-20 cursor-pointer items-center gap-5 rounded-full border border-emerald-500/35 bg-emerald-500/12 px-8 font-mono text-[10.5px] font-semibold text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
              >
                <span className="loadtest-pulse size-6 rounded-full bg-emerald-500" />
                {liveRunsCount} running
              </button>
            )}
          </div>

          <div className="flex items-center gap-4">
            <UiSdkMenu>
              <UiSdkMenuTrigger className="lt-toolbar-btn gap-4 px-6 text-[11px] font-medium">
                <LayoutGrid className="size-12" />
                <span className="hidden sm:inline">Layout</span>
              </UiSdkMenuTrigger>
              <UiSdkMenuContent
                align="end"
                side="top"
                sideOffset={6}
                className="w-220 text-caption"
              >
                <UiSdkMenuGroup>
                  <UiSdkMenuLabel>Presets</UiSdkMenuLabel>
                  <UiSdkMenuItem
                    onSelect={() => updateLayout((p) => applyLayoutPreset(p, "authoring"))}
                  >
                    <PanelRight className="size-13" /> Authoring (split right)
                  </UiSdkMenuItem>
                  <UiSdkMenuItem
                    onSelect={() => updateLayout((p) => applyLayoutPreset(p, "monitor"))}
                  >
                    <PanelBottom className="size-13" /> Monitor (bottom graphs)
                  </UiSdkMenuItem>
                  <UiSdkMenuItem
                    onSelect={() => updateLayout((p) => applyLayoutPreset(p, "focus"))}
                  >
                    <Activity className="size-13" /> Focus (full editor)
                  </UiSdkMenuItem>
                </UiSdkMenuGroup>
                <UiSdkMenuSeparator />
                <UiSdkMenuGroup>
                  <UiSdkMenuLabel>Explorer side</UiSdkMenuLabel>
                  <UiSdkMenuItem onSelect={() => setSidebarSide("left")}>
                    <PanelLeft className="size-13" /> Move Explorer left
                  </UiSdkMenuItem>
                  <UiSdkMenuItem onSelect={() => setSidebarSide("right")}>
                    <PanelRight className="size-13" /> Move Explorer right
                  </UiSdkMenuItem>
                </UiSdkMenuGroup>
                <UiSdkMenuSeparator />
                <UiSdkMenuItem
                  onSelect={() => {
                    updateLayout((p) => ({
                      ...p,
                      sidebarSide: "right",
                      sidebarOpen: true,
                      monitorDock: "right",
                      monitorMaximized: false,
                      preset: "authoring",
                    }));
                    sidebarRef.current?.expand();
                    announce("Layout reset to default");
                  }}
                >
                  <RotateCcw className="size-13" /> Reset layout
                </UiSdkMenuItem>
              </UiSdkMenuContent>
            </UiSdkMenu>

            <button
              type="button"
              aria-label="Toggle explorer sidebar"
              aria-pressed={layout.sidebarOpen}
              onClick={toggleSidebar}
              className="lt-toolbar-btn"
            >
              {layout.sidebarSide === "left" ? (
                <PanelLeft className="size-13" />
              ) : (
                <PanelRight className="size-13" />
              )}
            </button>

            {selectedRunId && (
              <button
                type="button"
                aria-label="Pop out monitor to new tab"
                onClick={() => openPopOutMonitor(selectedRunId)}
                className="lt-toolbar-btn"
              >
                <ExternalLink className="size-12" />
              </button>
            )}

            <button
              type="button"
              aria-label="Open trace capture settings"
              title="Configure Results Tree capture mode & slow threshold"
              onClick={() => {
                if (!layout.sidebarOpen) {
                  sidebarRef.current?.expand();
                  updateLayout((prev) => ({ ...prev, sidebarOpen: true }));
                }
                setSidebarView("settings");
              }}
              className={cn(
                "lt-toolbar-btn hidden gap-4 px-6 font-mono text-[11px] xl:inline-flex",
                traceMode !== "off" && "text-sky-600 dark:text-sky-400",
              )}
            >
              <span>
                Trace: {traceMode === "off" ? "Off" : traceMode === "debug" ? "Debug" : "Err/Slow"}
              </span>
            </button>

            <button
              type="button"
              aria-label="Load profile and runner caps"
              title={profile.summary}
              onClick={() => setEditorMode("profile")}
              className={cn(
                "lt-toolbar-btn hidden gap-4 px-6 font-mono text-[11px] lg:inline-flex",
                limit && "text-sky-600 dark:text-sky-400",
              )}
            >
              <SlidersHorizontal className="size-12" />
              <span>
                {limit ? `Cap ${limit.vus} VU` : `${profile.vus} VU`} ·{" "}
                {formatSeconds(profile.durationSeconds)}
              </span>
            </button>

            <UiSdkMenu>
              <UiSdkMenuTrigger
                aria-label="Select or manage runner"
                className="lt-toolbar-btn gap-4 px-6 text-[11px] font-medium"
              >
                <Server
                  className={cn(
                    "size-12",
                    runner?.enabled ? "text-emerald-600 dark:text-emerald-400" : "text-secondary",
                  )}
                />
                <span className="hidden max-w-150 truncate sm:inline">
                  {runner ? runner.name : `Runners (${runners.length})`}
                </span>
              </UiSdkMenuTrigger>
              <UiSdkMenuContent
                align="end"
                side="top"
                sideOffset={6}
                className="w-240 text-caption"
              >
                <UiSdkMenuGroup>
                  <UiSdkMenuLabel>Execution runner</UiSdkMenuLabel>
                  {runners.length === 0 ? (
                    <div className="px-10 py-6 text-caption text-secondary">
                      No runners configured yet.
                    </div>
                  ) : (
                    runners.map((r) => (
                      <UiSdkMenuItem
                        key={r.id}
                        onSelect={() => {
                          setRunnerId(r.id);
                          if (projectId) localStorage.setItem(runnerKey(projectId), r.id);
                        }}
                      >
                        <span className="flex size-14 shrink-0 items-center justify-center">
                          {r.id === runnerId && <Check className="size-12 text-emerald-500" />}
                        </span>
                        <span className="min-w-0 flex-1 truncate">{r.name}</span>
                        <span className="font-mono text-[10px] uppercase text-secondary">
                          {r.connection}
                        </span>
                      </UiSdkMenuItem>
                    ))
                  )}
                </UiSdkMenuGroup>
                <UiSdkMenuSeparator />
                <UiSdkMenuItem onSelect={() => setRunnersOpen(true)}>
                  <Server className="size-13" /> Configure runners…
                </UiSdkMenuItem>
              </UiSdkMenuContent>
            </UiSdkMenu>

            <button
              type="button"
              aria-label="k6 documentation"
              onClick={() =>
                window.open("https://grafana.com/docs/k6/latest/", "_blank", "noopener,noreferrer")
              }
              className="lt-toolbar-btn hidden sm:inline-flex"
            >
              <HelpCircle className="size-12" />
            </button>

            <button
              type="button"
              aria-label="Keyboard shortcuts"
              title="Ctrl+P Quick Open · Ctrl+B Sidebar · Ctrl+\ Split · Ctrl+S Save · Ctrl+Enter Run · Ctrl+Shift+M Pop out"
              onClick={() =>
                toast.info(
                  "Keyboard shortcuts",
                  "Ctrl+P Quick Open · Ctrl+B Sidebar · Ctrl+\\ Split · Ctrl+S Save · Ctrl+↵ Run · Ctrl+Shift+M Pop out",
                )
              }
              className="lt-toolbar-btn"
            >
              <Keyboard className="size-12" />
            </button>
          </div>
        </footer>
      </div>

      {detail && (
        <QuickOpenDialog
          open={quickOpen}
          onOpenChange={setQuickOpen}
          files={detail.files}
          activeFileId={activeId}
          onOpenFile={(file, split) => void openFile(detail.project.id, file, split)}
        />
      )}

      <RunnersDialog
        open={runnersOpen}
        onOpenChange={setRunnersOpen}
        runners={runners}
        onChanged={reloadRunners}
      />

      <ProjectDialog
        open={projectDialog !== null}
        onOpenChange={(open) => !open && setProjectDialog(null)}
        mode={projectDialog === "edit" ? "edit" : "create"}
        canShare={canShare}
        runners={runners}
        initial={
          projectDialog === "edit" && detail
            ? {
                name: detail.project.name,
                description: detail.project.description,
                shared: detail.project.shared,
                defaultRunnerId: detail.project.defaultRunnerId,
              }
            : undefined
        }
        onSubmit={async (value: ProjectFormValue) => {
          if (projectDialog === "edit" && detail) {
            const project = await projectsApi.update(detail.project.id, {
              name: value.name,
              description: value.description,
              shared: value.shared,
              defaultRunnerId: value.defaultRunnerId ?? null,
            });
            setProjects((prev) => prev.map((item) => (item.id === project.id ? project : item)));
            setDetail((current) => (current ? { ...current, project } : current));
            toast.success("Project updated", project.name);
            return;
          }
          const created = await projectsApi.create({
            name: value.name,
            description: value.description,
            shared: value.shared,
          });
          setProjects((prev) => [...prev, created.project]);
          openedFor.current = null;
          setProjectId(created.project.id);
          toast.success("Project created", created.project.name);
        }}
      />

      <NewFileDialog
        open={newFile !== null}
        onOpenChange={(open) => !open && setNewFile(null)}
        initialKind={newFile?.kind}
        initialFolder={newFile?.folder}
        onCreate={addFile}
      />

      <RenameDialog
        open={rename !== null}
        onOpenChange={(open) => !open && setRename(null)}
        title="Rename file"
        initialValue={rename?.path ?? ""}
        onSubmit={async (path) => {
          if (!rename || !projectId) return;
          const file = await projectsApi.updateFile(projectId, rename.id, { path });
          setDetail((current) =>
            current
              ? {
                  ...current,
                  files: current.files.map((item) =>
                    item.id === file.id
                      ? { ...item, path: file.path, updatedAt: file.updatedAt }
                      : item,
                  ),
                }
              : current,
          );
          setBufferState((prev) =>
            prev.map((buffer) => (buffer.id === file.id ? { ...buffer, path: file.path } : buffer)),
          );
        }}
      />

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={confirm?.title ?? ""}
        description={confirm?.description ?? ""}
        confirmLabel={confirm?.confirmLabel ?? "Delete"}
        onConfirm={async () => {
          if (confirm) await confirm.run();
        }}
      />
    </AppLayout>
  );
}
