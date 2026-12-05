import { Gauge, Loader2, Play, Server, SlidersHorizontal, Square } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePanelRef } from "react-resizable-panels";
import { useServerChanges } from "@/api/live-sync";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { toast } from "@/components/ui/toast";
import {
  UiSdkPopover,
  UiSdkPopoverContent,
  UiSdkPopoverTrigger,
} from "@/components/ui-sdk/popover";
import {
  UiSdkSelect,
  UiSdkSelectContent,
  UiSdkSelectItem,
  UiSdkSelectTrigger,
  UiSdkSelectValue,
} from "@/components/ui-sdk/select";
import { fetchAuthStatus } from "@/features/auth";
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
import { BottomPanel, type BottomTab } from "./components/bottom-panel";
import {
  ConfirmDialog,
  NewFileDialog,
  ProjectDialog,
  type ProjectFormValue,
  RenameDialog,
} from "./components/dialogs";
import { type Buffer, EditorPane, type SaveState } from "./components/editor-pane";
import { ProjectExplorer } from "./components/project-explorer";
import { type ReadyInfo, RunPanel, type RunPanelTab } from "./components/run-panel";
import { errorMessage, isLive } from "./components/run-status";
import { RunnersDialog } from "./components/runners-dialog";
import { formatSeconds, readLoadProfile } from "./k6-options";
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
  const [rightTab, setRightTab] = useState<RunPanelTab>("run");
  const [bottomTab, setBottomTab] = useState<BottomTab>("environment");
  const [bottomCollapsed, setBottomCollapsed] = useState(false);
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
  const bottomRef = usePanelRef();
  buffersRef.current = buffers;
  projectIdRef.current = projectId;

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

  // Concurrent boot fetch
  useEffect(() => {
    let cancel = false;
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
        if (cancel) return;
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
      setRightTab("run");
      return;
    }
    if (!runnerId) {
      setLaunchError("Choose a runner first.");
      setRightTab("run");
      setRunnersOpen(runners.length === 0);
      return;
    }
    setLaunching(true);
    setLaunchError(null);
    setRightTab("run");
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
      setBottomTab("output");
      if (bottomRef.current?.isCollapsed()) bottomRef.current.expand();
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

  const runnerOptions = useMemo(
    () =>
      runners.map((item) => ({
        value: item.id,
        label: item.enabled ? item.name : `${item.name} (disabled)`,
      })),
    [runners],
  );

  const envOptions = useMemo(
    () => [
      { value: "none", label: "No environment" },
      ...(detail?.environments ?? []).map((item) => ({
        value: item.id,
        label: item.name,
      })),
    ],
    [detail?.environments],
  );

  return (
    <AppLayout wide flush>
      <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex h-40 shrink-0 min-w-0 items-center gap-8 border-b border-line bg-canvas px-10">
          <Gauge className="size-14 shrink-0 text-secondary" />
          <span className="hidden text-caption text-secondary sm:inline">Load testing</span>
          <span className="hidden text-secondary sm:inline">/</span>
          <span className="min-w-0 max-w-200 truncate text-label text-primary">
            {detail?.project.name ?? "…"}
          </span>

          <div className="ml-auto flex min-w-0 items-center gap-6">
            <div className="w-150 shrink-0">
              <UiSdkSelect
                value={runnerId}
                placeholder="Select runner"
                items={runnerOptions}
                onValueChange={(id) => {
                  setRunnerId(id);
                  if (projectId) localStorage.setItem(runnerKey(projectId), id);
                }}
              >
                <UiSdkSelectTrigger className="h-28 text-caption" aria-label="Runner">
                  <UiSdkSelectValue placeholder="Runner" />
                </UiSdkSelectTrigger>
                <UiSdkSelectContent className="w-200">
                  {runnerOptions.length === 0 ? (
                    <div className="px-10 py-6 text-caption text-secondary">No runners yet</div>
                  ) : (
                    runnerOptions.map((option) => (
                      <UiSdkSelectItem key={option.value} value={option.value}>
                        {option.label}
                      </UiSdkSelectItem>
                    ))
                  )}
                </UiSdkSelectContent>
              </UiSdkSelect>
            </div>

            <div className="hidden w-150 shrink-0 sm:block">
              <UiSdkSelect
                value={environmentId ?? "none"}
                placeholder="Environment"
                items={envOptions}
                onValueChange={(id) => {
                  const next = id === "none" ? null : id;
                  setEnvironmentId(next);
                  if (projectId) localStorage.setItem(envKey(projectId), next ?? "");
                  setBottomTab("environment");
                  if (bottomRef.current?.isCollapsed()) bottomRef.current.expand();
                }}
              >
                <UiSdkSelectTrigger className="h-28 text-caption" aria-label="Environment">
                  <UiSdkSelectValue placeholder="Environment" />
                </UiSdkSelectTrigger>
                <UiSdkSelectContent className="w-180">
                  {envOptions.map((option) => (
                    <UiSdkSelectItem key={option.value} value={option.value}>
                      {option.label}
                    </UiSdkSelectItem>
                  ))}
                </UiSdkSelectContent>
              </UiSdkSelect>
            </div>

            <LimitPopover
              summary={profile.summary}
              custom={limit !== null}
              initial={profile}
              onFollowScript={() => setLimit(null)}
              onApply={setLimit}
            />

            {launchLive && activeLaunch ? (
              <Button
                variant="destructive"
                size="sm"
                onClick={() => {
                  const run = runs.find((item) => item.id === activeLaunch.runId);
                  if (run)
                    void cancelRun(run.id).catch((err) =>
                      setLaunchError(errorMessage(err, "Couldn't stop the run.")),
                    );
                }}
              >
                <Square className="size-12" /> Stop
              </Button>
            ) : (
              <Button
                variant="run"
                size="sm"
                disabled={launching || active?.kind !== "scenario"}
                onClick={() => void launch()}
              >
                {launching ? (
                  <Loader2 className="size-13 animate-spin" />
                ) : (
                  <Play className="size-13" />
                )}
                Run
              </Button>
            )}

            <Button variant="outline" size="sm" onClick={() => setRunnersOpen(true)}>
              <Server className="size-13" />
              <span className="hidden md:inline">Runners</span>
              {runners.length > 0 && (
                <span className="hidden rounded-full bg-subtle px-5 py-1 font-mono text-[10px] text-secondary md:inline">
                  {runners.length}
                </span>
              )}
            </Button>
          </div>
        </header>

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
            <ResizablePanel
              id="loadtest-explorer"
              defaultSize="18%"
              minSize="12%"
              maxSize="34%"
              className="min-w-0 min-h-0 overflow-hidden"
            >
              <ProjectExplorer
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
                onDuplicateFile={(file) => {
                  void (async () => {
                    const source = buffersRef.current.find((buffer) => buffer.id === file.id);
                    const content =
                      source?.content ??
                      (await projectsApi.file(detail.project.id, file.id)).content;
                    const path = copyPath(
                      file.path,
                      new Set(detail.files.map((item) => item.path)),
                    );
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
                    setDetail((current) =>
                      current ? { ...current, files: [...current.files, view] } : current,
                    );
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
                    toast.success("File duplicated", created.path);
                  })().catch((err) =>
                    toast.error(
                      "Duplicate failed",
                      errorMessage(err, "Couldn't duplicate the file."),
                    ),
                  );
                }}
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
              />
            </ResizablePanel>

            <ResizableHandle withHandle />

            <ResizablePanel
              id="loadtest-center"
              defaultSize="52%"
              minSize="34%"
              className="min-w-0 min-h-0 overflow-hidden"
            >
              <ResizablePanelGroup
                id="loadtest-editor-group"
                orientation="vertical"
                className="min-h-0 min-w-0 overflow-hidden"
              >
                <ResizablePanel
                  id="loadtest-editor"
                  defaultSize="70%"
                  minSize="30%"
                  className="min-w-0 min-h-0 overflow-hidden"
                >
                  <EditorPane
                    buffers={buffers}
                    activeId={activeId}
                    saveState={saveState}
                    canRun={active?.kind === "scenario" && Boolean(runnerId)}
                    running={launching || launchLive}
                    onSelect={setActiveId}
                    onClose={(id) => {
                      void writeFile(id)
                        .catch(() => {})
                        .finally(() => {
                          setBufferState((prev) => prev.filter((buffer) => buffer.id !== id));
                          setActiveId((current) => (current === id ? null : current));
                        });
                    }}
                    onChange={(id, content) =>
                      setBufferState((prev) =>
                        prev.map((buffer) => (buffer.id === id ? { ...buffer, content } : buffer)),
                      )
                    }
                    onSave={() => {
                      if (activeId) void writeFile(activeId).catch(() => {});
                    }}
                    onRun={() => void launch()}
                  />
                </ResizablePanel>

                <ResizableHandle withHandle />

                <ResizablePanel
                  id="loadtest-bottom"
                  panelRef={bottomRef}
                  collapsible
                  collapsedSize="36px"
                  defaultSize="30%"
                  minSize="140px"
                  onResize={() => setBottomCollapsed(bottomRef.current?.isCollapsed() ?? false)}
                  className="min-w-0 min-h-0 overflow-hidden"
                >
                  <BottomPanel
                    tab={bottomTab}
                    onTabChange={setBottomTab}
                    collapsed={bottomCollapsed}
                    onToggleCollapsed={() => {
                      const panel = bottomRef.current;
                      if (!panel) return;
                      if (panel.isCollapsed()) panel.expand();
                      else panel.collapse();
                    }}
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
                    detail={selectedRunId ? monitor.detail : null}
                    selectedRunId={selectedRunId}
                  />
                </ResizablePanel>
              </ResizablePanelGroup>
            </ResizablePanel>

            <ResizableHandle withHandle />

            <ResizablePanel
              id="loadtest-run"
              defaultSize="30%"
              minSize="22%"
              maxSize="46%"
              className="min-w-0 min-h-0 overflow-hidden"
            >
              <RunPanel
                tab={rightTab}
                onTabChange={(nextTab) => {
                  setRightTab(nextTab);
                  if (nextTab === "schedules") reloadSchedules();
                }}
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
                schedules={schedules}
                schedulesLoading={schedulesLoading}
                activeScript={active?.content}
                onCreateSchedule={handleCreateSchedule}
                onToggleSchedule={handleToggleSchedule}
                onDeleteSchedule={handleDeleteSchedule}
              />
            </ResizablePanel>
          </ResizablePanelGroup>
        )}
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

function LimitPopover({
  summary,
  custom,
  initial,
  onFollowScript,
  onApply,
}: {
  summary: string;
  custom: boolean;
  initial: { vus: number; durationSeconds: number };
  onFollowScript: () => void;
  onApply: (value: { vus: number; durationSeconds: number }) => void;
}) {
  const [open, setOpen] = useState(false);
  const [vus, setVus] = useState(String(initial.vus));
  const [seconds, setSeconds] = useState(String(initial.durationSeconds));

  useEffect(() => {
    if (!custom) {
      setVus(String(initial.vus));
      setSeconds(String(initial.durationSeconds));
    }
  }, [custom, initial.vus, initial.durationSeconds]);

  return (
    <UiSdkPopover open={open} onOpenChange={setOpen}>
      <UiSdkPopoverTrigger
        className="hidden h-28 max-w-220 items-center gap-6 rounded-control border border-line px-8 text-caption text-primary hover:bg-subtle md:flex"
        title="Configure VU cap and hard-stop duration"
      >
        <SlidersHorizontal className="size-12 shrink-0 text-secondary" />
        <span className="truncate">{custom ? summary : `Script · ${summary}`}</span>
      </UiSdkPopoverTrigger>
      <UiSdkPopoverContent align="end" className="w-280">
        <div className="flex flex-col gap-10">
          <p className="text-caption text-secondary">
            k6 follows the script. A cap only limits the runner and sets when Tester stops the run.
          </p>
          <Button
            variant={!custom ? "secondary" : "outline"}
            size="xs"
            onClick={() => {
              onFollowScript();
              setOpen(false);
            }}
            className="justify-start"
          >
            Follow the script
          </Button>
          <div className="flex flex-col gap-8 border-t border-line pt-8">
            <label className="flex items-center justify-between gap-8 text-caption text-secondary">
              VU cap
              <Input
                value={vus}
                onChange={(e) => setVus(e.target.value)}
                className="h-26 w-80 text-caption"
                inputMode="numeric"
              />
            </label>
            <label className="flex items-center justify-between gap-8 text-caption text-secondary">
              Hard stop (seconds)
              <Input
                value={seconds}
                onChange={(e) => setSeconds(e.target.value)}
                className="h-26 w-80 text-caption"
                inputMode="numeric"
              />
            </label>
            <Button
              size="xs"
              onClick={() => {
                onApply({
                  vus: Math.max(1, Math.round(Number(vus) || initial.vus)),
                  durationSeconds: Math.max(
                    1,
                    Math.round(Number(seconds) || initial.durationSeconds),
                  ),
                });
                setOpen(false);
              }}
            >
              Use this cap
            </Button>
          </div>
        </div>
      </UiSdkPopoverContent>
    </UiSdkPopover>
  );
}
