import {
  Braces,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  FileCode2,
  Folder,
  FolderOpen,
  FolderPlus,
  History,
  Layers,
  Loader2,
  MoreHorizontal,
  PanelLeft,
  PanelRight,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Search,
  Server,
  Settings,
  Settings2,
  Sheet,
  Square,
  Trash2,
  Type,
  Users,
} from "lucide-react";
import { memo, useDeferredValue, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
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
  UiSdkSelect,
  UiSdkSelectContent,
  UiSdkSelectItem,
  UiSdkSelectTrigger,
  UiSdkSelectValue,
} from "@/components/ui-sdk/select";
import {
  DEFAULT_FONT_SETTINGS,
  FONT_SIZES,
  MONO_FONTS,
  useFontSettings,
} from "@/lib/font-settings";
import { cn } from "@/lib/utils";
import type {
  CreateScheduleRequest,
  FileKind,
  ProjectFileView,
  ProjectView,
  RunnerView,
  RunView,
  ScheduleView,
} from "../api";
import { formatSeconds } from "../k6-options";
import { kindIcon } from "./dialogs";
import { FILE_DRAG_MIME } from "./editor-group-view";
import type { ReadyInfo } from "./run-panel";
import { formatWhen, isLive, RunStateBadge } from "./run-status";

export type LoadTestSidebarView = "files" | "history" | "schedules" | "runners" | "settings";

interface FolderNode {
  name: string;
  path: string;
  folders: FolderNode[];
  files: ProjectFileView[];
}

function buildTree(files: ProjectFileView[]): FolderNode {
  const root: FolderNode = { name: "", path: "", folders: [], files: [] };
  for (const file of files) {
    const parts = file.path.split("/");
    let node = root;
    for (const part of parts.slice(0, -1)) {
      const path = node.path ? `${node.path}/${part}` : part;
      let next = node.folders.find((f) => f.name === part);
      if (!next) {
        next = { name: part, path, folders: [], files: [] };
        node.folders.push(next);
      }
      node = next;
    }
    node.files.push(file);
  }
  const sort = (node: FolderNode) => {
    node.folders.sort((a, b) => a.name.localeCompare(b.name));
    node.files.sort((a, b) => a.path.localeCompare(b.path));
    node.folders.forEach(sort);
  };
  sort(root);
  return root;
}

function guessKind(folder: string): FileKind {
  const top = folder.split("/")[0] ?? "";
  if (/^(data|fixtures|testdata)$/i.test(top)) return "data";
  if (/^(lib|modules|helpers|utils|shared)$/i.test(top)) return "module";
  return "scenario";
}

export interface LoadTestSidebarProps {
  panelExpanded: boolean;
  onExpand: () => void;
  sidebarSide?: "left" | "right";
  onToggleSide?: () => void;
  view: LoadTestSidebarView;
  onViewChange: (view: LoadTestSidebarView) => void;
  projects: ProjectView[];
  project: ProjectView | null;
  files: ProjectFileView[];
  activeFileId: string | null;
  dirtyIds: Set<string>;
  runningFileId: string | null;
  onSelectProject: (id: string) => void;
  onNewProject: () => void;
  onProjectSettings: () => void;
  onDeleteProject: () => void;
  onOpenFile: (file: ProjectFileView, split?: boolean) => void;
  onMoveFile?: (fileId: string, targetFolder: string) => void;
  onDropExternalFiles?: (files: FileList) => void;
  onNewFile: (kind: FileKind, folder?: string) => void;
  onRenameFile: (file: ProjectFileView) => void;
  onDuplicateFile: (file: ProjectFileView) => void;
  onDeleteFile: (file: ProjectFileView) => void;
  onRunFile: (file: ProjectFileView) => void;
  runs: RunView[];
  selectedRunId: string | null;
  onSelectRun: (id: string | null) => void;
  onStopRun?: (runId: string) => void;
  traceMode?: "off" | "errors_slow" | "debug";
  onTraceModeChange?: (mode: "off" | "errors_slow" | "debug") => void;
  slowThresholdMs?: number;
  onSlowThresholdChange?: (ms: number) => void;
  schedules: ScheduleView[];
  schedulesLoading: boolean;
  ready: ReadyInfo;
  onCreateSchedule: (
    data: Omit<CreateScheduleRequest, "runnerId" | "script" | "vus" | "durationSeconds">,
  ) => Promise<void>;
  onToggleSchedule: (id: string, enabled: boolean) => Promise<void>;
  onDeleteSchedule: (id: string) => Promise<void>;
  runners: RunnerView[];
  activeRunnerId: string;
  onSelectRunner: (id: string) => void;
  onOpenRunners: () => void;
}

const RAIL: { id: LoadTestSidebarView; label: string; icon: typeof Layers }[] = [
  { id: "files", label: "Files", icon: Layers },
  { id: "history", label: "Run History", icon: History },
  { id: "schedules", label: "Schedules", icon: CalendarClock },
  { id: "runners", label: "Runners", icon: Server },
  { id: "settings", label: "Settings", icon: Settings },
];

export const LoadTestSidebar = memo(function LoadTestSidebar(props: LoadTestSidebarProps) {
  const {
    panelExpanded,
    onExpand,
    view,
    onViewChange,
    projects,
    project,
    files,
    runs,
    schedules,
    runners,
    onSelectProject,
    onNewProject,
    onProjectSettings,
    onDeleteProject,
    onNewFile,
  } = props;

  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query.trim().toLowerCase());
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(new Set());
  const [historyFilter, setHistoryFilter] = useState<"all" | "passed" | "failed">("all");

  const visibleFiles = useMemo(() => {
    return deferredQuery
      ? files.filter((f) => f.path.toLowerCase().includes(deferredQuery))
      : files;
  }, [files, deferredQuery]);

  const tree = useMemo(() => buildTree(visibleFiles), [visibleFiles]);

  const filteredRuns = useMemo(() => {
    return runs.filter((run) => {
      if (historyFilter === "passed" && (run.state !== "completed" || run.thresholdsFailed)) {
        return false;
      }
      if (
        historyFilter === "failed" &&
        run.state !== "failed" &&
        run.state !== "lost" &&
        !run.thresholdsFailed
      ) {
        return false;
      }
      if (!deferredQuery) return true;
      return (
        run.name.toLowerCase().includes(deferredQuery) ||
        (run.runnerName ?? "").toLowerCase().includes(deferredQuery)
      );
    });
  }, [runs, historyFilter, deferredQuery]);

  const toggleFolder = (path: string) =>
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const liveRuns = runs.filter((r) => isLive(r.state)).length;
  const enabledSchedules = schedules.filter((s) => s.enabled).length;

  return (
    <div
      className={cn(
        "lt-contain-pane flex h-full min-h-0 overflow-hidden bg-canvas",
        props.sidebarSide === "left" ? "flex-row" : "flex-row-reverse",
      )}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
        }
      }}
      onDrop={(e) => {
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          e.preventDefault();
          props.onDropExternalFiles?.(e.dataTransfer.files);
        }
      }}
    >
      {/* 40px Vertical Icon Rail */}
      <nav
        aria-label="Load testing views"
        className={cn(
          "flex w-40 shrink-0 flex-col items-center gap-4 bg-subtle/30 py-8",
          props.sidebarSide === "left" ? "border-r border-line" : "border-l border-line",
        )}
      >
        {RAIL.map((item) => {
          const Icon = item.icon;
          const active = item.id === view;
          const showPulse = item.id === "history" && liveRuns > 0;
          const showDot = item.id === "schedules" && enabledSchedules > 0;
          return (
            <button
              key={item.id}
              type="button"
              title={item.label}
              aria-label={item.label}
              aria-current={active ? "page" : undefined}
              onClick={() => {
                if (!panelExpanded) onExpand();
                onViewChange(item.id);
                setQuery("");
              }}
              className={cn(
                "relative flex size-28 cursor-pointer items-center justify-center rounded-control border transition-colors",
                active
                  ? "border-line bg-canvas text-action shadow-xs"
                  : "border-transparent text-secondary hover:bg-canvas/80 hover:text-primary",
              )}
            >
              <Icon className="size-14" strokeWidth={1.75} />
              {showPulse && (
                <span className="loadtest-pulse absolute right-3 top-3 size-6 rounded-full bg-emerald-500" />
              )}
              {!showPulse && showDot && (
                <span className="absolute right-3 top-3 size-5 rounded-full bg-primary/70" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Expanded Sidebar Content */}
      {panelExpanded ? (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* Header Section (matching API Client) */}
          <div className="flex flex-col gap-8 border-b border-line px-12 py-10">
            <div className="flex items-center gap-6 text-caption text-secondary">
              <span className="truncate">{project?.name ?? "Workspace"}</span>
              <ChevronRight className="size-11 shrink-0 opacity-50" />
              <span className="truncate font-medium text-primary">
                {view === "files"
                  ? "Files"
                  : view === "history"
                    ? "History"
                    : view === "schedules"
                      ? "Schedules"
                      : view === "runners"
                        ? "Runners"
                        : "Settings"}
              </span>
              {props.onToggleSide && (
                <button
                  type="button"
                  onClick={props.onToggleSide}
                  aria-label={
                    props.sidebarSide === "left"
                      ? "Move Explorer to right"
                      : "Move Explorer to left"
                  }
                  title={
                    props.sidebarSide === "left"
                      ? "Move Explorer to right"
                      : "Move Explorer to left"
                  }
                  className="lt-toolbar-btn ml-auto"
                >
                  {props.sidebarSide === "left" ? (
                    <PanelRight className="size-12" />
                  ) : (
                    <PanelLeft className="size-12" />
                  )}
                </button>
              )}
            </div>

            {view === "files" && (
              <>
                {/* Project Switcher */}
                <UiSdkMenu>
                  <UiSdkMenuTrigger className="flex h-30 w-full min-w-0 items-center gap-6 rounded-control border border-line bg-field px-8 text-left transition-colors hover:bg-subtle/50">
                    <span className="flex size-18 shrink-0 items-center justify-center rounded-mark bg-action text-eyebrow text-on-action">
                      {(project?.name ?? "?").slice(0, 1).toUpperCase()}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-caption font-medium text-primary">
                      {project?.name ?? "No project"}
                    </span>
                    {project?.shared && <Users className="size-12 shrink-0 text-secondary" />}
                    <ChevronDown className="size-12 shrink-0 text-secondary" />
                  </UiSdkMenuTrigger>
                  <UiSdkMenuContent align="end" className="w-240">
                    <UiSdkMenuGroup>
                      <UiSdkMenuLabel>Projects</UiSdkMenuLabel>
                      <div className="max-h-240 overflow-y-auto">
                        {projects.map((p) => (
                          <UiSdkMenuItem
                            key={p.id}
                            onSelect={() => onSelectProject(p.id)}
                            className="gap-8"
                          >
                            <span className="flex size-14 shrink-0 items-center justify-center">
                              {p.id === project?.id && <Check className="size-12" />}
                            </span>
                            <span className="min-w-0 flex-1 truncate">{p.name}</span>
                            {p.shared && <Users className="size-12 shrink-0 text-secondary" />}
                          </UiSdkMenuItem>
                        ))}
                      </div>
                    </UiSdkMenuGroup>
                    <UiSdkMenuSeparator />
                    <UiSdkMenuItem onSelect={onNewProject} className="gap-8">
                      <Plus className="size-14 shrink-0" /> New project
                    </UiSdkMenuItem>
                    {project && (
                      <UiSdkMenuItem onSelect={onProjectSettings} className="gap-8">
                        <Settings2 className="size-14 shrink-0" /> Project settings
                      </UiSdkMenuItem>
                    )}
                    {project?.canManage && (
                      <UiSdkMenuItem destructive onSelect={onDeleteProject} className="gap-8">
                        <Trash2 className="size-14 shrink-0" /> Delete project
                      </UiSdkMenuItem>
                    )}
                  </UiSdkMenuContent>
                </UiSdkMenu>

                {/* File Filter */}
                <div className="relative">
                  <Search className="pointer-events-none absolute left-0 top-1/2 size-13 -translate-y-1/2 text-secondary/70" />
                  <Input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Filter files"
                    className="h-26 border-0 bg-transparent pl-22 shadow-none focus-visible:ring-0"
                  />
                </div>

                {/* Action Buttons */}
                <div className="flex items-center justify-between gap-6">
                  <div className="flex items-center gap-6">
                    <UiSdkMenu>
                      <UiSdkMenuTrigger
                        disabled={!project}
                        className="inline-flex h-24 items-center justify-center gap-4 rounded-control border border-line bg-canvas px-8 text-caption font-medium text-primary hover:bg-subtle disabled:pointer-events-none disabled:opacity-50"
                      >
                        <Plus className="size-12" /> New
                      </UiSdkMenuTrigger>
                      <UiSdkMenuContent align="start" className="w-180 text-caption">
                        <UiSdkMenuItem onSelect={() => onNewFile("scenario")}>
                          <FileCode2 className="size-13 text-[#3b82f6]" />
                          <span>Scenario (.js)</span>
                        </UiSdkMenuItem>
                        <UiSdkMenuItem onSelect={() => onNewFile("module")}>
                          <Braces className="size-13 text-[#8b5cf6]" />
                          <span>Module (.js)</span>
                        </UiSdkMenuItem>
                        <UiSdkMenuItem onSelect={() => onNewFile("data")}>
                          <Sheet className="size-13 text-[#10b981]" />
                          <span>Test Data (.csv/.json)</span>
                        </UiSdkMenuItem>
                        <UiSdkMenuSeparator />
                        <UiSdkMenuItem onSelect={onNewProject}>
                          <FolderPlus className="size-13 text-secondary" />
                          <span>New Project</span>
                        </UiSdkMenuItem>
                      </UiSdkMenuContent>
                    </UiSdkMenu>

                    <Button
                      variant="outline"
                      size="xs"
                      disabled={!project}
                      className="h-24 gap-4 border-line px-8 text-caption"
                      onClick={() => onNewFile("scenario")}
                      title="Create new k6 scenario"
                    >
                      <FileCode2 className="size-12 text-[#3b82f6]" /> Scenario
                    </Button>
                  </div>
                  <span className="font-mono text-[10px] text-secondary">{files.length}</span>
                </div>
              </>
            )}

            {view === "history" && (
              <>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-0 top-1/2 size-13 -translate-y-1/2 text-secondary/70" />
                  <Input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search runs or runners"
                    className="h-26 border-0 bg-transparent pl-22 shadow-none focus-visible:ring-0"
                  />
                </div>
                <div className="flex items-center gap-4">
                  {(["all", "passed", "failed"] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setHistoryFilter(f)}
                      className={cn(
                        "cursor-pointer rounded-control border px-8 py-3 text-[11px] font-medium capitalize transition-colors",
                        historyFilter === f
                          ? "border-line bg-canvas text-primary shadow-2xs"
                          : "border-transparent text-secondary hover:bg-subtle hover:text-primary",
                      )}
                    >
                      {f}
                    </button>
                  ))}
                  <span className="ml-auto font-mono text-[10px] text-secondary">
                    {filteredRuns.length}
                  </span>
                </div>
              </>
            )}
          </div>

          {/* Body */}
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden px-6 py-6 [scrollbar-width:thin]">
            {view === "files" ? (
              !project ? (
                <div className="flex flex-col items-start gap-8 px-8 py-16 text-caption text-secondary">
                  Create a project to start writing k6 scenarios.
                  <Button size="sm" onClick={onNewProject}>
                    <Plus className="size-14" /> New project
                  </Button>
                </div>
              ) : visibleFiles.length === 0 ? (
                <div className="flex flex-col items-center gap-8 px-12 py-20 text-center text-caption text-secondary">
                  <span>
                    {deferredQuery
                      ? "No files match your filter."
                      : "No files in this project yet."}
                  </span>
                  {!deferredQuery && (
                    <Button
                      size="xs"
                      variant="outline"
                      className="border-line"
                      onClick={() => onNewFile("scenario")}
                    >
                      <Plus className="size-12" /> Create scenario
                    </Button>
                  )}
                </div>
              ) : (
                <div role="tree" className="flex flex-col">
                  <TreeLevel
                    node={tree}
                    depth={0}
                    collapsed={collapsedFolders}
                    onToggle={toggleFolder}
                    {...props}
                  />
                </div>
              )
            ) : view === "history" ? (
              <SidebarHistoryList
                runs={filteredRuns}
                selectedRunId={props.selectedRunId}
                onSelectRun={props.onSelectRun}
                onStopRun={props.onStopRun}
              />
            ) : view === "schedules" ? (
              <SidebarSchedulesPanel
                ready={props.ready}
                schedules={props.schedules}
                schedulesLoading={props.schedulesLoading}
                onCreateSchedule={props.onCreateSchedule}
                onToggleSchedule={props.onToggleSchedule}
                onDeleteSchedule={props.onDeleteSchedule}
              />
            ) : view === "runners" ? (
              <SidebarRunnersPanel
                runners={runners}
                activeRunnerId={props.activeRunnerId}
                onSelectRunner={props.onSelectRunner}
                onOpenRunners={props.onOpenRunners}
              />
            ) : (
              <SidebarSettingsPanel
                project={project}
                runners={runners}
                activeRunnerId={props.activeRunnerId}
                onSelectRunner={props.onSelectRunner}
                onOpenRunners={props.onOpenRunners}
                onProjectSettings={onProjectSettings}
                onDeleteProject={onDeleteProject}
                traceMode={props.traceMode}
                onTraceModeChange={props.onTraceModeChange}
                slowThresholdMs={props.slowThresholdMs}
                onSlowThresholdChange={props.onSlowThresholdChange}
              />
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
});

function TreeLevel({
  node,
  depth,
  collapsed,
  onToggle,
  ...props
}: LoadTestSidebarProps & {
  node: FolderNode;
  depth: number;
  collapsed: Set<string>;
  onToggle: (path: string) => void;
}) {
  return (
    <>
      {node.folders.map((folder) => {
        const open = !collapsed.has(folder.path);
        return (
          <div
            key={folder.path}
            role="group"
            className="flex flex-col"
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes(FILE_DRAG_MIME)) {
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = "move";
              }
            }}
            onDrop={(e) => {
              const fileId = e.dataTransfer.getData(FILE_DRAG_MIME);
              if (fileId && props.onMoveFile) {
                e.preventDefault();
                e.stopPropagation();
                document.body.classList.remove("lt-dragging");
                props.onMoveFile(fileId, folder.path);
              }
            }}
          >
            <div className="group flex h-26 items-center gap-4 rounded-control pr-4 text-label text-primary hover:bg-subtle/60">
              <button
                type="button"
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-5 px-6 text-left"
                onClick={() => onToggle(folder.path)}
                aria-expanded={open}
              >
                <ChevronRight
                  className={cn(
                    "size-11 shrink-0 text-secondary transition-transform",
                    open && "rotate-90",
                  )}
                />
                {open ? (
                  <FolderOpen className="size-13 shrink-0 text-secondary" strokeWidth={1.75} />
                ) : (
                  <Folder className="size-13 shrink-0 text-secondary" strokeWidth={1.75} />
                )}
                <span className="truncate text-[12px] font-medium">{folder.name}</span>
              </button>
              <Button
                variant="ghost"
                size="icon-xs"
                className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                title={`New file in ${folder.path}`}
                aria-label={`New file in ${folder.path}`}
                onClick={() => props.onNewFile(guessKind(folder.path), folder.path)}
              >
                <Plus className="size-12" />
              </Button>
            </div>
            {open && (
              <div className="ml-12 flex flex-col border-l border-line pl-4">
                <TreeLevel
                  node={folder}
                  depth={depth + 1}
                  collapsed={collapsed}
                  onToggle={onToggle}
                  {...props}
                />
              </div>
            )}
          </div>
        );
      })}
      {node.files.map((file) => (
        <FileRow key={file.id} file={file} {...props} />
      ))}
    </>
  );
}

function FileRow({
  file,
  activeFileId,
  dirtyIds,
  runningFileId,
  onOpenFile,
  onRenameFile,
  onDuplicateFile,
  onDeleteFile,
  onRunFile,
}: LoadTestSidebarProps & { file: ProjectFileView }) {
  const name = file.path.split("/").pop() ?? file.path;
  const active = file.id === activeFileId;
  return (
    <div
      role="treeitem"
      aria-selected={active}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(FILE_DRAG_MIME, file.id);
        e.dataTransfer.effectAllowed = "move";
        document.body.classList.add("lt-dragging");
      }}
      onDragEnd={() => {
        document.body.classList.remove("lt-dragging");
      }}
      className={cn(
        "lt-drag-handle group flex h-26 items-center gap-4 rounded-control border pr-4 text-label transition-colors",
        active
          ? "border-line bg-subtle text-primary"
          : "border-transparent text-primary hover:bg-subtle/60",
      )}
    >
      <button
        type="button"
        onClick={(e) => onOpenFile(file, e.ctrlKey || e.metaKey || e.altKey)}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-6 px-6 text-left"
        title={`${file.path} — drag onto editor edge to split`}
      >
        {kindIcon(file.kind, "size-13 shrink-0")}
        <span className={cn("truncate text-[12px]", active && "font-medium")}>{name}</span>
        {runningFileId === file.id && (
          <span
            className="loadtest-pulse size-6 shrink-0 rounded-full bg-emerald-500"
            title="Running"
          />
        )}
        {dirtyIds.has(file.id) && (
          <span className="size-6 shrink-0 rounded-full bg-amber-500" title="Unsaved changes" />
        )}
      </button>

      {file.kind === "scenario" && (
        <Button
          variant="ghost"
          size="icon-xs"
          className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
          title={`Run ${name}`}
          aria-label={`Run ${name}`}
          onClick={() => onRunFile(file)}
        >
          <Play className="size-11 text-emerald-500" />
        </Button>
      )}

      <UiSdkMenu>
        <UiSdkMenuTrigger
          className="flex size-20 items-center justify-center rounded-control text-secondary opacity-0 hover:bg-line/40 hover:text-primary focus-visible:opacity-100 group-hover:opacity-100 data-[open]:opacity-100"
          aria-label={`Actions for ${name}`}
        >
          <MoreHorizontal className="size-13" />
        </UiSdkMenuTrigger>
        <UiSdkMenuContent align="end" className="w-170">
          <UiSdkMenuItem onSelect={() => onRenameFile(file)} className="gap-8">
            <Pencil className="size-13 shrink-0" /> Rename or move
          </UiSdkMenuItem>
          <UiSdkMenuItem onSelect={() => onDuplicateFile(file)} className="gap-8">
            <Copy className="size-13 shrink-0" /> Duplicate
          </UiSdkMenuItem>
          <UiSdkMenuSeparator />
          <UiSdkMenuItem destructive onSelect={() => onDeleteFile(file)} className="gap-8">
            <Trash2 className="size-13 shrink-0" /> Delete
          </UiSdkMenuItem>
        </UiSdkMenuContent>
      </UiSdkMenu>
    </div>
  );
}

function SidebarHistoryList({
  runs,
  selectedRunId,
  onSelectRun,
  onStopRun,
}: {
  runs: RunView[];
  selectedRunId: string | null;
  onSelectRun: (id: string | null) => void;
  onStopRun?: (runId: string) => void;
}) {
  const activeRuns = useMemo(() => runs.filter((r) => isLive(r.state)), [runs]);
  const pastRuns = useMemo(() => runs.filter((r) => !isLive(r.state)), [runs]);

  if (runs.length === 0) {
    return (
      <div className="flex flex-col items-center gap-6 px-12 py-24 text-center">
        <History className="size-18 text-secondary/60" />
        <span className="text-label font-medium text-primary">No matching runs</span>
        <span className="text-caption text-secondary">
          Runs of this project&apos;s scenarios appear here.
        </span>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-10 p-4">
      {activeRuns.length > 0 && (
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between px-4 text-[10px] font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
            <span className="inline-flex items-center gap-5">
              <span className="loadtest-pulse size-6 rounded-full bg-emerald-500" />
              Running Now ({activeRuns.length})
            </span>
          </div>
          <ul className="flex flex-col gap-4">
            {activeRuns.map((run) => {
              const selected = run.id === selectedRunId;
              return (
                <li
                  key={run.id}
                  className={cn(
                    "flex flex-col gap-4 rounded-lg border px-10 py-8 transition-colors",
                    selected
                      ? "border-emerald-500/50 bg-emerald-500/8 shadow-2xs"
                      : "border-emerald-500/25 bg-field",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => onSelectRun(run.id)}
                    className="flex w-full cursor-pointer items-center gap-6 text-left"
                  >
                    <span className="min-w-0 flex-1 truncate text-caption font-semibold text-primary">
                      {run.name}
                    </span>
                    <RunStateBadge run={run} />
                  </button>
                  <div className="flex items-center justify-between gap-6 font-mono text-[10.5px] text-secondary">
                    <span>
                      {run.vus} VUs · {formatWhen(run.createdAt)}
                    </span>
                    {onStopRun && run.canCancel && (
                      <button
                        type="button"
                        onClick={() => onStopRun(run.id)}
                        className="inline-flex h-20 cursor-pointer items-center gap-3 rounded border border-rose-500/35 bg-rose-500/12 px-6 text-[10px] font-semibold text-rose-600 hover:bg-rose-500/20 dark:text-rose-300"
                      >
                        <Square className="size-9 fill-current" />
                        Stop
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {pastRuns.length > 0 && (
        <ul className="flex flex-col gap-4">
          {pastRuns.map((run) => {
            const duration =
              run.finishedAt && run.startedAt ? (run.finishedAt - run.startedAt) / 1000 : null;
            const selected = run.id === selectedRunId;
            return (
              <li key={run.id}>
                <button
                  type="button"
                  onClick={() => onSelectRun(run.id)}
                  className={cn(
                    "flex w-full cursor-pointer flex-col gap-4 rounded-lg border px-10 py-8 text-left transition-colors",
                    selected
                      ? "border-line-focus/60 bg-subtle text-primary shadow-2xs"
                      : "border-line bg-field hover:bg-subtle/50",
                  )}
                >
                  <span className="flex items-center gap-8">
                    <span className="min-w-0 flex-1 truncate text-caption font-medium text-primary">
                      {run.name}
                    </span>
                    <RunStateBadge run={run} />
                  </span>
                  <span className="flex flex-wrap gap-8 font-mono text-[10.5px] text-secondary">
                    <span>{formatWhen(run.createdAt)}</span>
                    {duration !== null && <span>{formatSeconds(duration)}</span>}
                    {run.latest && <span>{run.latest.rps.toFixed(1)}/s</span>}
                    {run.latest?.p95Ms != null && <span>p95 {run.latest.p95Ms.toFixed(0)}ms</span>}
                    {run.runnerName && <span className="ml-auto truncate">{run.runnerName}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

const CRON_PRESETS = [
  { label: "15m", expr: "*/15 * * * *" },
  { label: "Hourly", expr: "0 * * * *" },
  { label: "Daily", expr: "0 0 * * *" },
  { label: "Weekdays", expr: "0 9 * * 1-5" },
];

function SidebarSchedulesPanel({
  ready,
  schedules,
  schedulesLoading,
  onCreateSchedule,
  onToggleSchedule,
  onDeleteSchedule,
}: {
  ready: ReadyInfo;
  schedules: ScheduleView[];
  schedulesLoading: boolean;
  onCreateSchedule: (
    data: Omit<CreateScheduleRequest, "runnerId" | "script" | "vus" | "durationSeconds">,
  ) => Promise<void>;
  onToggleSchedule: (id: string, enabled: boolean) => Promise<void>;
  onDeleteSchedule: (id: string) => Promise<void>;
}) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState(ready.scenarioPath ? `${ready.scenarioPath} schedule` : "");
  const [cronExpr, setCronExpr] = useState("0 * * * *");
  const [busy, setBusy] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    if (ready.scenarioPath && !creating) {
      setName(ready.scenarioPath.replace(/^scenarios\//, ""));
    }
  }, [ready.scenarioPath, creating]);

  const canCreate = Boolean(ready.scenarioPath && ready.runnerId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !cronExpr.trim()) return;
    setBusy(true);
    try {
      await onCreateSchedule({
        name: name.trim(),
        cronExpression: cronExpr.trim(),
        enabled: true,
      });
      setCreating(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-10 p-6">
      <div className="flex items-center justify-between gap-6">
        <span className="text-caption text-secondary">Recurring k6 runs (UTC)</span>
        {!creating && (
          <Button
            size="xs"
            disabled={!canCreate}
            title={
              canCreate
                ? "Schedule the open scenario on the selected runner"
                : "Open a scenario and pick a runner first"
            }
            onClick={() => setCreating(true)}
          >
            <Plus className="size-12" /> Schedule
          </Button>
        )}
      </div>

      {creating && (
        <form
          onSubmit={handleSubmit}
          className="flex flex-col gap-10 rounded-lg border border-line bg-field p-10 shadow-2xs"
        >
          <div className="flex items-center justify-between gap-6 border-b border-line pb-6">
            <span className="truncate text-caption font-semibold text-primary">
              {ready.scenarioPath}
            </span>
            <span className="shrink-0 font-mono text-[10px] text-secondary">
              {ready.runnerName}
            </span>
          </div>

          <div className="flex flex-col gap-4">
            <Label htmlFor="schedule-name" className="text-caption">
              Name
            </Label>
            <Input
              id="schedule-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nightly smoke test"
              className="h-28 border-line text-caption"
            />
          </div>

          <div className="flex flex-col gap-4">
            <Label htmlFor="schedule-cron" className="text-caption">
              Cron Expression (UTC)
            </Label>
            <Input
              id="schedule-cron"
              value={cronExpr}
              onChange={(e) => setCronExpr(e.target.value)}
              placeholder="0 * * * *"
              className="h-28 border-line font-mono text-caption"
              spellCheck={false}
            />
            <div className="flex flex-wrap gap-4 pt-2">
              {CRON_PRESETS.map((preset) => (
                <button
                  key={preset.expr}
                  type="button"
                  onClick={() => setCronExpr(preset.expr)}
                  className={cn(
                    "cursor-pointer rounded border px-6 py-2 text-[10px] transition",
                    cronExpr === preset.expr
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-line bg-subtle/50 text-secondary hover:text-primary",
                  )}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-6 border-t border-line pt-8">
            <Button
              type="button"
              variant="outline"
              size="xs"
              className="border-line"
              onClick={() => setCreating(false)}
            >
              Cancel
            </Button>
            <Button type="submit" size="xs" disabled={busy || !name.trim() || !cronExpr.trim()}>
              {busy && <Loader2 className="size-11 animate-spin" />}
              Create
            </Button>
          </div>
        </form>
      )}

      {schedulesLoading && schedules.length === 0 ? (
        <div className="flex items-center justify-center gap-6 py-24 text-caption text-secondary">
          <Loader2 className="size-14 animate-spin" /> Loading schedules…
        </div>
      ) : schedules.length === 0 ? (
        <div className="flex flex-col items-center gap-6 rounded-lg border border-dashed border-line p-20 text-center">
          <Clock className="size-18 text-secondary/70" />
          <span className="text-label font-medium text-primary">No scheduled runs</span>
          <span className="text-caption text-secondary">
            Open a scenario and click Schedule to automate recurring tests.
          </span>
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          {schedules.map((sched) => (
            <article
              key={sched.id}
              className="flex flex-col gap-6 rounded-lg border border-line bg-field p-10"
            >
              <div className="flex items-center justify-between gap-6">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-6">
                    <span className="truncate text-caption font-semibold text-primary">
                      {sched.name}
                    </span>
                    <span className="rounded border border-line bg-subtle px-5 py-1 font-mono text-[10px] text-secondary">
                      {sched.cronExpression ?? "one-shot"}
                    </span>
                  </div>
                  <p className="mt-2 truncate font-mono text-[10.5px] text-secondary">
                    {sched.runnerName} · {sched.vus} VUs · {formatSeconds(sched.durationSeconds)}
                  </p>
                </div>

                {sched.canManage && (
                  <div className="flex shrink-0 items-center gap-4">
                    <Switch
                      checked={sched.enabled}
                      disabled={togglingId === sched.id}
                      aria-label={`Toggle ${sched.name}`}
                      onCheckedChange={async (checked) => {
                        setTogglingId(sched.id);
                        try {
                          await onToggleSchedule(sched.id, checked);
                        } finally {
                          setTogglingId(null);
                        }
                      }}
                    />
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      disabled={deletingId === sched.id}
                      aria-label={`Delete ${sched.name}`}
                      onClick={async () => {
                        setDeletingId(sched.id);
                        try {
                          await onDeleteSchedule(sched.id);
                        } finally {
                          setDeletingId(null);
                        }
                      }}
                      className="text-secondary hover:text-destructive"
                    >
                      <Trash2 className="size-12" />
                    </Button>
                  </div>
                )}
              </div>

              {(sched.nextRunAt || sched.lastRunAt) && (
                <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line pt-6 text-[10px] text-secondary">
                  <span>
                    {sched.lastRunAt ? `Last: ${formatWhen(sched.lastRunAt)}` : "Never run"}
                  </span>
                  {sched.nextRunAt && sched.enabled && (
                    <span>Next: {new Date(sched.nextRunAt).toLocaleString()}</span>
                  )}
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

function SidebarRunnersPanel({
  runners,
  activeRunnerId,
  onSelectRunner,
  onOpenRunners,
}: {
  runners: RunnerView[];
  activeRunnerId: string;
  onSelectRunner: (id: string) => void;
  onOpenRunners: () => void;
}) {
  return (
    <div className="flex flex-col gap-8 p-6">
      <div className="flex items-center justify-between gap-6">
        <span className="text-caption text-secondary">Available execution targets</span>
        <Button variant="outline" size="xs" className="border-line" onClick={onOpenRunners}>
          <Settings2 className="size-12" /> Manage
        </Button>
      </div>

      {runners.length === 0 ? (
        <div className="flex flex-col items-center gap-8 rounded-lg border border-dashed border-line p-20 text-center">
          <Server className="size-18 text-secondary/70" />
          <span className="text-label font-medium text-primary">No runners configured</span>
          <span className="text-caption text-secondary">
            Add a local or SSH k6 runner to execute load tests.
          </span>
          <Button size="xs" onClick={onOpenRunners}>
            <Plus className="size-12" /> Add runner
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          {runners.map((runner) => {
            const active = runner.id === activeRunnerId;
            return (
              <button
                key={runner.id}
                type="button"
                onClick={() => onSelectRunner(runner.id)}
                className={cn(
                  "flex w-full cursor-pointer flex-col gap-4 rounded-lg border p-10 text-left transition-colors",
                  active
                    ? "border-line-focus/60 bg-subtle/60 shadow-2xs"
                    : "border-line bg-field hover:bg-subtle/40",
                )}
              >
                <div className="flex items-center justify-between gap-6">
                  <span className="flex min-w-0 items-center gap-6">
                    <span
                      className={cn(
                        "size-7 shrink-0 rounded-full",
                        runner.enabled ? "bg-emerald-500" : "bg-secondary/40",
                      )}
                    />
                    <span className="truncate text-caption font-semibold text-primary">
                      {runner.name}
                    </span>
                  </span>
                  <span className="rounded border border-line bg-subtle px-5 py-1 font-mono text-[10px] text-secondary uppercase">
                    {runner.connection}
                  </span>
                </div>
                <div className="flex items-center justify-between font-mono text-[10.5px] text-secondary">
                  <span>Max {runner.config.maxVus} VUs</span>
                  <span>{formatSeconds(runner.config.maxDurationSeconds)} cap</span>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function SidebarSettingsPanel({
  project,
  runners,
  activeRunnerId,
  onSelectRunner,
  onOpenRunners,
  onProjectSettings,
  onDeleteProject,
  traceMode = "off",
  onTraceModeChange,
  slowThresholdMs = 1000,
  onSlowThresholdChange,
}: {
  project: ProjectView | null;
  runners: RunnerView[];
  activeRunnerId: string;
  onSelectRunner: (id: string) => void;
  onOpenRunners: () => void;
  onProjectSettings: () => void;
  onDeleteProject: () => void;
  traceMode?: "off" | "errors_slow" | "debug";
  onTraceModeChange?: (mode: "off" | "errors_slow" | "debug") => void;
  slowThresholdMs?: number;
  onSlowThresholdChange?: (ms: number) => void;
}) {
  const { settings, updateSettings, resetSettings } = useFontSettings();
  const monoItems = useMemo(() => MONO_FONTS.map((f) => ({ value: f.id, label: f.name })), []);
  const runnerItems = useMemo(
    () => runners.map((r) => ({ value: r.id, label: r.enabled ? r.name : `${r.name} (disabled)` })),
    [runners],
  );

  const isDefault =
    settings.monoFontId === DEFAULT_FONT_SETTINGS.monoFontId &&
    settings.editorFontSize === DEFAULT_FONT_SETTINGS.editorFontSize &&
    settings.ligatures === DEFAULT_FONT_SETTINGS.ligatures;

  return (
    <div className="flex flex-col gap-16 p-8">
      <div className="flex flex-col gap-10">
        <span className="flex items-center gap-6 text-eyebrow uppercase tracking-wider text-secondary">
          <Server className="size-12" />
          <span>Execution Runner</span>
        </span>
        <UiSdkSelect
          value={activeRunnerId || undefined}
          items={runnerItems}
          onValueChange={(val) => {
            if (val) onSelectRunner(val);
          }}
        >
          <UiSdkSelectTrigger className="h-30 w-full border-line bg-field text-caption">
            <UiSdkSelectValue placeholder="Select runner" />
          </UiSdkSelectTrigger>
          <UiSdkSelectContent align="end" side="bottom" className="w-240">
            {runners.map((r) => (
              <UiSdkSelectItem
                key={r.id}
                value={r.id}
                label={r.enabled ? r.name : `${r.name} (disabled)`}
              >
                <div className="flex min-w-0 items-center gap-6">
                  <span
                    className={cn(
                      "size-6 shrink-0 rounded-full",
                      r.enabled ? "bg-emerald-500" : "bg-secondary/40",
                    )}
                  />
                  <span className="truncate">{r.name}</span>
                </div>
              </UiSdkSelectItem>
            ))}
          </UiSdkSelectContent>
        </UiSdkSelect>
        <Button
          variant="outline"
          size="xs"
          className="w-full justify-start border-line"
          onClick={onOpenRunners}
        >
          <Settings2 className="size-12" /> Configure Runners…
        </Button>
      </div>

      {onTraceModeChange && (
        <div className="flex flex-col gap-8 border-t border-line pt-14">
          <span className="text-eyebrow uppercase tracking-wider text-secondary">
            Results Tree Capture
          </span>
          <div className="grid grid-cols-3 gap-2 rounded-md border border-line bg-subtle/40 p-2">
            {(
              [
                { id: "off", label: "Off" },
                { id: "errors_slow", label: "Err/Slow" },
                { id: "debug", label: "Debug" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={traceMode === opt.id}
                onClick={() => onTraceModeChange(opt.id)}
                className={cn(
                  "cursor-pointer rounded px-4 py-4 text-[10.5px] font-medium transition-colors",
                  traceMode === opt.id
                    ? "border border-line bg-canvas text-primary shadow-2xs"
                    : "border border-transparent text-secondary hover:text-primary",
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {onSlowThresholdChange && (
            <label className="flex items-center justify-between gap-6 text-caption text-secondary">
              <span>Slow threshold (ms)</span>
              <Input
                type="number"
                min={50}
                max={60000}
                step={50}
                value={slowThresholdMs}
                onChange={(e) =>
                  onSlowThresholdChange(Math.max(50, Number(e.target.value) || 1000))
                }
                className="h-26 w-76 border-line text-right font-mono text-[11px]"
              />
            </label>
          )}
        </div>
      )}

      <div className="flex flex-col gap-10 border-t border-line pt-14">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-6 text-eyebrow uppercase tracking-wider text-secondary">
            <Type className="size-12" />
            <span>Editor Typography</span>
          </span>
          <button
            type="button"
            disabled={isDefault}
            onClick={resetSettings}
            className="inline-flex cursor-pointer items-center gap-4 rounded px-4 py-2 text-[11px] font-medium text-secondary transition-colors hover:bg-subtle hover:text-primary disabled:pointer-events-none disabled:opacity-40"
          >
            <RotateCcw className="size-11" />
            <span>Reset</span>
          </button>
        </div>

        <div className="flex flex-col gap-5">
          <span className="text-caption font-medium text-primary">Monospace Font</span>
          <UiSdkSelect
            value={settings.monoFontId}
            items={monoItems}
            onValueChange={(val) => updateSettings({ monoFontId: val })}
          >
            <UiSdkSelectTrigger className="h-30 w-full border-line bg-field text-caption">
              <UiSdkSelectValue placeholder="Select monospace font" />
            </UiSdkSelectTrigger>
            <UiSdkSelectContent align="end" side="bottom" className="w-240">
              {MONO_FONTS.map((font) => (
                <UiSdkSelectItem key={font.id} value={font.id} label={font.name}>
                  <span style={{ fontFamily: font.family }}>{font.name}</span>
                </UiSdkSelectItem>
              ))}
            </UiSdkSelectContent>
          </UiSdkSelect>
        </div>

        <div className="flex items-center justify-between">
          <span className="text-caption font-medium text-primary">Font Size</span>
          <div className="flex items-center gap-2 rounded-md border border-line bg-subtle/50 p-2">
            {FONT_SIZES.map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => updateSettings({ editorFontSize: sz })}
                className={cn(
                  "cursor-pointer rounded px-6 py-2 font-mono text-[11px] transition-colors",
                  settings.editorFontSize === sz
                    ? "border border-line bg-canvas font-semibold text-primary shadow-2xs"
                    : "text-secondary hover:text-primary",
                )}
              >
                {sz}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between">
          <span className="text-caption font-medium text-primary">Font Ligatures</span>
          <Switch
            checked={settings.ligatures}
            onCheckedChange={(ligatures) => updateSettings({ ligatures })}
            aria-label="Toggle font ligatures"
          />
        </div>
      </div>

      {project && (
        <div className="flex flex-col gap-8 border-t border-line pt-14">
          <span className="text-eyebrow uppercase tracking-wider text-secondary">Project</span>
          <Button
            variant="outline"
            size="sm"
            className="w-full justify-start border-line"
            onClick={onProjectSettings}
          >
            <Settings2 className="size-13" /> Project Settings
          </Button>
          {project.canManage && (
            <Button
              variant="destructive"
              size="sm"
              className="w-full justify-start border border-destructive/25"
              onClick={onDeleteProject}
            >
              <Trash2 className="size-13" /> Delete Project
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
