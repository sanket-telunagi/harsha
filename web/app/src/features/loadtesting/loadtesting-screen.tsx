import {
  Columns2,
  Gauge,
  HelpCircle,
  Keyboard,
  Loader2,
  PanelRightClose,
  PanelRightOpen,
  Rows2,
  Server,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePanelRef } from "react-resizable-panels";
import { useServerChanges } from "@/api/live-sync";
import { Button } from "@/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { toast } from "@/components/ui/toast";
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
  deleteSchedule,
  type FileKind,
  fetchRunners,
  fetchRuns,
  fetchSchedules,
  type ProjectFileView,
  type ProjectView,
  projectsApi,
  type RunnerView,
  type RunView,
  type ScheduleView,
  startRun,
  toggleSchedule,
} from "./api";
import {
  ConfirmDialog,
  NewFileDialog,
  ProjectDialog,
  type ProjectFormValue,
  RenameDialog,
} from "./components/dialogs";
import { type Buffer, EditorPane, type EditorTab, type SaveState } from "./components/editor-pane";
import { LoadTestSidebar, type LoadTestSidebarView } from "./components/loadtest-sidebar";
import { type ReadyInfo, RunPanel, type RunPanelTab } from "./components/run-panel";
import { errorMessage, isLive } from "./components/run-status";
import { RunnersDialog } from "./components/runners-dialog";
import { ScenarioRunBar } from "./components/scenario-run-bar";
import { LoadTestTabStrip } from "./components/tab-strip";
import { formatSeconds, readLoadProfile } from "./k6-options";
import "./loadtesting.css";
import { useRunMonitor } from "./use-run-monitor";

const PROJECT_KEY = "loadtest_last_project";
const LAYOUT_KEY = "loadtest_results_layout_v1";
const DRAFT_SCRIPT = "loadtest_draft_script";
const DRAFT_NAME = "loadtest_draft_name";

const runnerKey = (id: string) => `loadtest_runner_${id}`;
const envKey = (id: string) => `loadtest_env_${id}`;

type ResultsLayout = "vertical" | "horizontal";

function loadResultsLayout(): ResultsLayout {
  try {
    const saved = localStorage.getItem(LAYOUT_KEY);
    if (saved === "vertical" || saved === "horizontal") return saved;
  } catch {
    // fall through
  }
  return "vertical";
}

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
  const [activeId, setActiveId] = useState<string | null>(null);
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

  const [editorTab, setEditorTab] = useState<EditorTab>("script");
  const [resultsTab, setResultsTab] = useState<RunPanelTab>("overview");
  const [resultsLayout, setResultsLayout] = useState<ResultsLayout>(loadResultsLayout);
  const [sidebarView, setSidebarView] = useState<LoadTestSidebarView>("files");
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const [launching, setLaunching] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);
  const [activeLaunch, setActiveLaunch] = useState<{ runId: string; fileId: string } | null>(null);
  const [runnersOpen, setRunnersOpen] = useState(false);
  const [projectDialog, setProjectDialog] = useState<"create" | "edit" | null>(null);
  const [newFile, setNewFile] = useState<{ kind: FileKind; folder?: string } | null>(null);
  const [rename, setRename] = useState<ProjectFileView | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);

  const buffersRef = useRef<Buffer[]>([]);
  const projectIdRef = useRef<string | null>(null);
  const writeChain = useRef(new Map<string, Promise<void>>());
  const openedFor = useRef<string | null>(null);
  const draftedFor = useRef<string | null>(null);
  const sidebarRef = usePanelRef();
  buffersRef.current = buffers;
  projectIdRef.current = projectId;

  const setBufferState = useCallback((update: (prev: Buffer[]) => Buffer[]) => {
    setBuffers((prev) => {
      const next = update(prev);
      buffersRef.current = next;
      return next;
    });
  }, []);

  const toggleSidebarPanel = useCallback(() => {
    const panel = sidebarRef.current;
    if (!panel) return;
    if (panel.isCollapsed()) {
      panel.expand();
      setSidebarOpen(true);
    } else {
      panel.collapse();
      setSidebarOpen(false);
    }
  }, [sidebarRef]);

  const handleSetResultsLayout = useCallback((layout: ResultsLayout) => {
    setResultsLayout(layout);
    try {
      localStorage.setItem(LAYOUT_KEY, layout);
    } catch {
      // ignore
    }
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
    } catch (error) {
      console.error("Failed to refresh load-test projects", error);
    }
  }, []);

  useServerChanges(["loadtest:projects"], () => void refreshProjects());
  useServerChanges(["loadtest:runners"], reloadRunners);
  useServerChanges(["loadtest:schedules"], reloadSchedules);
  useServerChanges(["loadtest:runs"], () => {
    const activeProject = projectIdRef.current;
    if (activeProject) reloadRuns(activeProject);
  });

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
      setActiveId(null);
      setRuns([]);
      setRunners([]);
      setSchedules([]);
      setSelectedRunId(null);
      setBooted(false);
    });
  }, []);

  useEffect(() => {
    let cancel = false;
    const startGen = getSessionResetGeneration();
    setBootError(null);

    const stored = localStorage.getItem(PROJECT_KEY) || memoryCache.lastProjectId;

    Promise.all([
      projectsApi.list(),
      fetchRunners(),
      fetchAuthStatus(),
      fetchSchedules().catch(() => [] as ScheduleView[]),
      stored ? projectsApi.get(stored).catch(() => null) : Promise.resolve(null),
      stored ? fetchRuns({ projectId: stored, limit: 50 }).catch(() => []) : Promise.resolve([]),
    ])
      .then(async ([list, runnerList, auth, scheduleList, initialProjDetail, initialProjRuns]) => {
        if (cancel || getSessionResetGeneration() !== startGen) return;
        memoryCache.runners = runnerList;
        memoryCache.schedules = scheduleList;
        memoryCache.canShare = Boolean(auth.team);
        setRunners(runnerList);
        setSchedules(scheduleList);
        setCanShare(Boolean(auth.team));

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
        if (initialProjRuns && chosenId) {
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
      if (memoryCache.runs[projectId]) {
        setRuns(memoryCache.runs[projectId]);
      }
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
    async (project: string, file: ProjectFileView) => {
      setEditorTab("script");
      if (buffersRef.current.some((buffer) => buffer.id === file.id)) {
        setActiveId(file.id);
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
        setActiveId(file.id);
      } else {
        setBufferState((prev) => [
          ...prev,
          { id: file.id, path: file.path, kind: file.kind, content: "", saved: "", loading: true },
        ]);
        setActiveId(file.id);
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
          toast.error("Couldn't open file", errorMessage(err, "Couldn't open the file."));
        }
      }
    },
    [setBufferState],
  );

  useEffect(() => {
    if (!detail) return;
    if (openedFor.current === detail.project.id) return;
    openedFor.current = detail.project.id;
    setBufferState(() => []);
    setActiveId(null);
    setLimit(null);
    const storedEnv = localStorage.getItem(envKey(detail.project.id));
    const env = detail.environments.find((item) => item.id === storedEnv) ?? detail.environments[0];
    setEnvironmentId(env?.id ?? null);
    if (readDraft()) return;
    const first = detail.files.find((file) => file.kind === "scenario") ?? detail.files[0];
    if (first) void openFile(detail.project.id, first);
  }, [detail, openFile, setBufferState]);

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
        setActiveId(file.id);
        setEditorTab("script");
        toast.success("Imported from API Studio", file.path);
      })
      .catch((err) =>
        toast.error("Import failed", errorMessage(err, "Couldn't import the API Studio scenario.")),
      );
  }, [detail, setBufferState]);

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
      const run = async () => {
        const buffer = buffersRef.current.find((item) => item.id === id);
        const project = projectIdRef.current;
        if (!buffer || !project || buffer.loading || buffer.content === buffer.saved) return;
        const snapshot = buffer.content;
        setSaveState("saving");
        try {
          await projectsApi.updateFile(project, id, { content: snapshot });
          memoryCache.fileContents[id] = snapshot;
          setBufferState((prev) =>
            prev.map((item) =>
              item.id === id && item.content === snapshot ? { ...item, saved: snapshot } : item,
            ),
          );
          setSaveState("saved");
        } catch (err) {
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

  useEffect(() => {
    const buffer = buffers.find((item) => item.id === activeId);
    if (!buffer || buffer.loading || buffer.content === buffer.saved) return;
    const id = buffer.id;
    const timer = window.setTimeout(() => {
      void writeFile(id).catch(() => {});
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [buffers, activeId, writeFile]);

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
      "This script sets no vus, duration, stages, or scenarios. k6 runs a single iteration, and the runner stops it at the hard-stop time.",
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
      const dirty = buffersRef.current.filter(
        (buffer) => !buffer.loading && buffer.content !== buffer.saved,
      );
      if (dirty.length === 0) return;
      for (const buffer of dirty) await writeFile(buffer.id);
    }
  };

  const launch = async (file?: ProjectFileView) => {
    const project = projectIdRef.current;
    if (!project) return;
    const id = file?.id ?? activeId;
    if (!id) return;
    const known = file ?? buffersRef.current.find((buffer) => buffer.id === id);
    if (known && known.kind !== "scenario") {
      setLaunchError("Only a scenario can be launched.");
      setResultsTab("overview");
      return;
    }
    if (!runnerId) {
      setLaunchError("Choose a runner first.");
      setResultsTab("overview");
      setRunnersOpen(runners.length === 0);
      return;
    }
    setLaunching(true);
    setLaunchError(null);
    setResultsTab("overview");
    try {
      if (!buffersRef.current.some((buffer) => buffer.id === id) && file) {
        await openFile(project, file);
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
        vus,
        durationSeconds,
        projectId: project,
        environmentId,
        entryPath: fresh.path,
      });
      setSelectedRunId(run.id);
      setActiveLaunch({ runId: run.id, fileId: fresh.id });
      setRuns((prev) => [run, ...prev.filter((item) => item.id !== run.id)]);
      setResultsTab("overview");
    } catch (err) {
      setLaunchError(errorMessage(err, "Couldn't start the run."));
    } finally {
      setLaunching(false);
    }
  };

  const selectProject = (id: string) => {
    if (id === projectId) return;
    openedFor.current = null;
    setDetail(null);
    setProjectId(id);
    setSelectedRunId(null);
  };

  const replaceProject = (project: ProjectView) => {
    setProjects((prev) => prev.map((item) => (item.id === project.id ? project : item)));
    setDetail((current) => (current ? { ...current, project } : current));
  };

  const addFile = async (kind: FileKind, path: string) => {
    if (!projectId) return;
    const file = await projectsApi.createFile(projectId, {
      path,
      kind,
      content: template(kind, path),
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
    setActiveId(file.id);
    setEditorTab("script");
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
      setActiveId(created.id);
      setEditorTab("script");
      toast.success("File duplicated", created.path);
    })().catch((err) =>
      toast.error("Duplicate failed", errorMessage(err, "Couldn't duplicate the file.")),
    );
  };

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

  const closeBuffer = (id: string) => {
    void writeFile(id)
      .catch(() => {})
      .finally(() => {
        setBufferState((prev) => {
          const idx = prev.findIndex((b) => b.id === id);
          const next = prev.filter((buffer) => buffer.id !== id);
          setActiveId((current) => {
            if (current !== id) return current;
            return next[Math.min(idx, next.length - 1)]?.id ?? null;
          });
          return next;
        });
      });
  };

  const activeFileView = useMemo(
    () => detail?.files.find((f) => f.id === activeId) ?? null,
    [detail?.files, activeId],
  );

  const breadcrumb = detail?.project.name
    ? active
      ? `${detail.project.name} / ${active.path}`
      : detail.project.name
    : "…";

  return (
    <AppLayout
      wide
      flush
      topBarCenter={
        <div className="flex min-w-0 items-center gap-8">
          <div className="flex size-20 shrink-0 items-center justify-center rounded-control bg-primary text-on-action shadow-xs">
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
        {bootError ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-10">
            <p className="text-label text-primary">{bootError}</p>
            <Button size="sm" onClick={() => setBootId((value) => value + 1)}>
              Try again
            </Button>
          </div>
        ) : !booted || !detail ? (
          <div className="flex flex-1 items-center justify-center gap-8 text-caption text-secondary">
            <Loader2 className="size-14 animate-spin" /> Opening the project…
          </div>
        ) : (
          <ResizablePanelGroup
            id="loadtest-workspace"
            orientation="horizontal"
            className="min-h-0 min-w-0 flex-1 overflow-hidden"
          >
            {/* Left/Main Workbench Area (matching API Client) */}
            <ResizablePanel id="loadtest-main" defaultSize="78%" minSize="42%">
              <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
                <LoadTestTabStrip
                  buffers={buffers}
                  activeId={activeId}
                  environments={detail.environments}
                  activeEnvId={environmentId}
                  runningFileId={launchLive ? (activeLaunch?.fileId ?? null) : null}
                  canCreateFile={Boolean(detail.project)}
                  onSelectEnvironment={(next) => {
                    setEnvironmentId(next);
                    if (projectId) localStorage.setItem(envKey(projectId), next ?? "");
                  }}
                  onManageEnvironments={() => setEditorTab("environment")}
                  onSelect={(id) => {
                    setActiveId(id);
                    setEditorTab("script");
                  }}
                  onClose={closeBuffer}
                  onNewFile={(kind) => setNewFile({ kind })}
                />

                <ScenarioRunBar
                  files={detail.files}
                  activeBuffer={active}
                  saveState={saveState}
                  runners={runners}
                  runnerId={runnerId}
                  profile={profile}
                  customLimit={limit}
                  launching={launching}
                  launchLive={launchLive}
                  launchError={launchError}
                  problems={problems}
                  onSelectFile={(file) => void openFile(detail.project.id, file)}
                  onSelectRunner={(id) => {
                    setRunnerId(id);
                    if (projectId) localStorage.setItem(runnerKey(projectId), id);
                  }}
                  onOpenRunners={() => setRunnersOpen(true)}
                  onFollowScriptLimit={() => setLimit(null)}
                  onApplyLimit={setLimit}
                  onSave={() => {
                    if (activeId) void writeFile(activeId).catch(() => {});
                  }}
                  onRenameActive={() => {
                    if (activeFileView) setRename(activeFileView);
                  }}
                  onDuplicateActive={() => {
                    if (activeFileView) duplicateFile(activeFileView);
                  }}
                  onNewFile={(kind) => setNewFile({ kind })}
                  onRun={() => void launch()}
                  onStop={() => {
                    if (!activeLaunch) return;
                    const run = runs.find((item) => item.id === activeLaunch.runId);
                    if (run) {
                      void cancelRun(run.id).catch((err) =>
                        setLaunchError(errorMessage(err, "Couldn't stop the run.")),
                      );
                    }
                  }}
                  onSchedule={() => {
                    if (!sidebarOpen) {
                      sidebarRef.current?.expand();
                      setSidebarOpen(true);
                    }
                    setSidebarView("schedules");
                    reloadSchedules();
                  }}
                  onDismissLaunchError={() => setLaunchError(null)}
                />

                <ResizablePanelGroup
                  key={resultsLayout}
                  id={`loadtest-editor-group-${resultsLayout}`}
                  orientation={resultsLayout === "vertical" ? "horizontal" : "vertical"}
                  className="min-h-0 flex-1"
                >
                  <ResizablePanel
                    id="loadtest-editor"
                    defaultSize="52%"
                    minSize="25%"
                    className="flex min-h-0 min-w-0 flex-col overflow-hidden"
                  >
                    <EditorPane
                      buffers={buffers}
                      activeId={activeId}
                      activeTab={editorTab}
                      onTabChange={setEditorTab}
                      saveState={saveState}
                      canRun={active?.kind === "scenario" && Boolean(runnerId)}
                      running={launching || launchLive}
                      scriptProfile={scriptProfile}
                      customLimit={limit}
                      onFollowScriptLimit={() => setLimit(null)}
                      onApplyLimit={setLimit}
                      environment={{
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
                            current
                              ? { ...current, environments: [...current.environments, created] }
                              : current,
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
                                  environments: current.environments.map((item) =>
                                    item.id === id ? saved : item,
                                  ),
                                }
                              : current,
                          );
                          toast.success("Environment saved", saved.name);
                        },
                        onDelete: (env) =>
                          setConfirm({
                            title: `Delete ${env.name}?`,
                            description:
                              "Variables in this environment are removed. Stored secrets cannot be recovered.",
                            confirmLabel: "Delete environment",
                            run: async () => {
                              await projectsApi.deleteEnvironment(detail.project.id, env.id);
                              const rest = detail.environments.filter((item) => item.id !== env.id);
                              setDetail((current) =>
                                current ? { ...current, environments: rest } : current,
                              );
                              if (environmentId === env.id) setEnvironmentId(rest[0]?.id ?? null);
                              toast.success("Environment deleted", env.name);
                            },
                          }),
                      }}
                      onChange={(id, content) =>
                        setBufferState((prev) =>
                          prev.map((buffer) =>
                            buffer.id === id ? { ...buffer, content } : buffer,
                          ),
                        )
                      }
                      onSave={() => {
                        if (activeId) void writeFile(activeId).catch(() => {});
                      }}
                      onRun={() => void launch()}
                      onNewFile={(kind) => setNewFile({ kind })}
                    />
                  </ResizablePanel>

                  <ResizableHandle withHandle />

                  <ResizablePanel
                    id="loadtest-results"
                    defaultSize="48%"
                    minSize="20%"
                    maxSize="75%"
                    className="flex min-h-0 min-w-0 flex-col overflow-hidden"
                  >
                    <RunPanel
                      tab={resultsTab}
                      onTabChange={setResultsTab}
                      runs={runs}
                      selectedRunId={selectedRunId}
                      onSelectRun={setSelectedRunId}
                      detail={monitor.detail}
                      samples={monitor.samples}
                      monitorError={monitor.error}
                      ready={ready}
                      launching={launching}
                      launchError={launchError}
                      onRun={() => void launch()}
                      onStop={async (run) => {
                        await cancelRun(run.id);
                      }}
                      onOpenRunners={() => setRunnersOpen(true)}
                      onOpenSchedules={() => {
                        if (!sidebarOpen) {
                          sidebarRef.current?.expand();
                          setSidebarOpen(true);
                        }
                        setSidebarView("schedules");
                        reloadSchedules();
                      }}
                    />
                  </ResizablePanel>
                </ResizablePanelGroup>
              </div>
            </ResizablePanel>

            <ResizableHandle withHandle />

            {/* Right-Hand File Explorer & Tools Sidebar (matching API Client Sidebar) */}
            <ResizablePanel
              id="loadtest-sidebar"
              panelRef={sidebarRef}
              collapsible
              collapsedSize="40px"
              defaultSize="22%"
              minSize="15%"
              maxSize="36%"
              onResize={() => setSidebarOpen(!(sidebarRef.current?.isCollapsed() ?? false))}
              className="flex min-h-0 min-w-0 flex-col overflow-hidden"
            >
              <LoadTestSidebar
                panelExpanded={sidebarOpen}
                onExpand={() => {
                  sidebarRef.current?.expand();
                  setSidebarOpen(true);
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
                onSelectProject={selectProject}
                onNewProject={() => setProjectDialog("create")}
                onProjectSettings={() => setProjectDialog("edit")}
                onDeleteProject={() =>
                  setConfirm({
                    title: `Delete ${detail.project.name}?`,
                    description:
                      "Scenarios, data and environments go with it. Past runs stay in history.",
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
                onOpenFile={(file) => void openFile(detail.project.id, file)}
                onNewFile={(kind, folder) => setNewFile({ kind, folder })}
                onRenameFile={setRename}
                onDuplicateFile={duplicateFile}
                onDeleteFile={(file) =>
                  setConfirm({
                    title: `Delete ${file.path}?`,
                    description:
                      "The file is removed from the project. Runs that already finished keep their copy.",
                    confirmLabel: "Delete file",
                    run: async () => {
                      await projectsApi.deleteFile(detail.project.id, file.id);
                      setDetail((current) =>
                        current
                          ? {
                              ...current,
                              files: current.files.filter((item) => item.id !== file.id),
                            }
                          : current,
                      );
                      setBufferState((prev) => prev.filter((buffer) => buffer.id !== file.id));
                      if (activeId === file.id) setActiveId(null);
                      toast.success("File deleted", file.path);
                    },
                  })
                }
                onRunFile={(file) => void launch(file)}
                runs={runs}
                selectedRunId={selectedRunId}
                onSelectRun={(id) => {
                  setSelectedRunId(id);
                  setResultsTab("overview");
                }}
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
          </ResizablePanelGroup>
        )}

        {/* Bottom Status / Utility Bar (matching API Client) */}
        <div className="flex h-28 shrink-0 items-center justify-between border-t border-line bg-canvas px-12 text-caption text-secondary select-none">
          <div className="flex items-center gap-6">
            <UiSdkTooltip>
              <UiSdkTooltipTrigger
                aria-label={sidebarOpen ? "Collapse right sidebar" : "Expand right sidebar"}
                onClick={toggleSidebarPanel}
                className="flex size-20 cursor-pointer items-center justify-center rounded-control transition-all duration-150 ease-out hover:bg-subtle hover:text-primary"
              >
                {sidebarOpen ? (
                  <PanelRightClose className="size-13 text-secondary hover:text-primary" />
                ) : (
                  <PanelRightOpen className="size-13 text-primary" />
                )}
              </UiSdkTooltipTrigger>
              <UiSdkTooltipContent side="top" sideOffset={6}>
                {sidebarOpen ? "Collapse explorer sidebar" : "Expand explorer sidebar"}
              </UiSdkTooltipContent>
            </UiSdkTooltip>

            <UiSdkTooltip>
              <UiSdkTooltipTrigger
                aria-label="Environment & secrets"
                onClick={() => setEditorTab("environment")}
                className="flex size-20 cursor-pointer items-center justify-center rounded-control transition-all duration-150 ease-out hover:bg-subtle hover:text-primary"
              >
                <ShieldCheck className="size-13 text-emerald-600 dark:text-emerald-400" />
              </UiSdkTooltipTrigger>
              <UiSdkTooltipContent side="top" sideOffset={6}>
                Environment variables &amp; secrets
              </UiSdkTooltipContent>
            </UiSdkTooltip>

            <UiSdkTooltip>
              <UiSdkTooltipTrigger
                aria-label="k6 Live Output"
                onClick={() => setResultsTab("output")}
                className="flex size-20 cursor-pointer items-center justify-center rounded-control transition-all duration-150 ease-out hover:bg-subtle hover:text-primary"
              >
                <Terminal className="size-13 text-secondary hover:text-primary" />
              </UiSdkTooltipTrigger>
              <UiSdkTooltipContent side="top" sideOffset={6}>
                k6 Output Terminal
              </UiSdkTooltipContent>
            </UiSdkTooltip>

            <div className="flex h-20 items-center gap-4 px-6 text-caption font-medium text-emerald-600 dark:text-emerald-400">
              <span className="size-6 rounded-full bg-emerald-500" />
              <span>Auto-save</span>
            </div>
          </div>

          <div className="flex items-center gap-6">
            <UiSdkTooltip>
              <UiSdkTooltipTrigger
                aria-label="Manage runners"
                onClick={() => setRunnersOpen(true)}
                className="flex h-20 cursor-pointer items-center gap-4 rounded-control px-6 transition-all duration-150 ease-out hover:bg-subtle hover:text-primary"
              >
                <Server className="size-12" />
                <span className="text-caption font-medium">Runners ({runners.length})</span>
              </UiSdkTooltipTrigger>
              <UiSdkTooltipContent side="top" sideOffset={6}>
                Configure local &amp; remote SSH k6 runners
              </UiSdkTooltipContent>
            </UiSdkTooltip>

            <UiSdkTooltip>
              <UiSdkTooltipTrigger
                aria-label="k6 Documentation"
                onClick={() =>
                  window.open(
                    "https://grafana.com/docs/k6/latest/",
                    "_blank",
                    "noopener,noreferrer",
                  )
                }
                className="hidden h-20 cursor-pointer items-center gap-4 rounded-control px-6 transition-all duration-150 ease-out hover:bg-subtle hover:text-primary sm:flex"
              >
                <HelpCircle className="size-13" />
                <span className="text-caption font-medium">k6 Docs</span>
              </UiSdkTooltipTrigger>
              <UiSdkTooltipContent side="top" sideOffset={6}>
                Open Grafana k6 Documentation
              </UiSdkTooltipContent>
            </UiSdkTooltip>

            <UiSdkTooltip>
              <UiSdkTooltipTrigger
                aria-label="Keyboard shortcuts"
                onClick={() => {
                  window.dispatchEvent(
                    new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }),
                  );
                }}
                className="flex size-20 cursor-pointer items-center justify-center rounded-control transition-all duration-150 ease-out hover:bg-subtle hover:text-primary"
              >
                <Keyboard className="size-13" />
              </UiSdkTooltipTrigger>
              <UiSdkTooltipContent side="top" sideOffset={6}>
                Command Palette (Ctrl+K) · Save (Ctrl+S) · Run (Ctrl+↵)
              </UiSdkTooltipContent>
            </UiSdkTooltip>

            <UiSdkTooltip>
              <UiSdkTooltipTrigger
                aria-label="Toggle split layout"
                onClick={() =>
                  handleSetResultsLayout(resultsLayout === "horizontal" ? "vertical" : "horizontal")
                }
                className={cn(
                  "flex size-20 cursor-pointer items-center justify-center rounded-control text-secondary transition-all duration-150 ease-out hover:bg-subtle hover:text-primary active:scale-90",
                )}
              >
                {resultsLayout === "vertical" ? (
                  <Columns2 className="size-13 text-primary" />
                ) : (
                  <Rows2 className="size-13 text-primary" />
                )}
              </UiSdkTooltipTrigger>
              <UiSdkTooltipContent side="top" sideOffset={6}>
                {resultsLayout === "vertical"
                  ? "Side-by-side layout (click for two-row layout)"
                  : "Two-row layout (click for side-by-side layout)"}
              </UiSdkTooltipContent>
            </UiSdkTooltip>
          </div>
        </div>
      </div>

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
            replaceProject(project);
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
