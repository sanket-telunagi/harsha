import {
  Check,
  ChevronRight,
  Code2,
  Columns2,
  Copy,
  Database,
  Download,
  FileCode2,
  FolderPlus,
  GitCompareArrows,
  KeyRound,
  Loader2,
  Play,
  RotateCcw,
  Rows2,
  Save,
  SlidersHorizontal,
  Sparkles,
  WrapText,
  X,
} from "lucide-react";
import { type DragEvent, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import {
  UiSdkMenu,
  UiSdkMenuContent,
  UiSdkMenuGroup,
  UiSdkMenuItem,
  UiSdkMenuLabel,
  UiSdkMenuTrigger,
} from "@/components/ui-sdk/menu";
import {
  UiSdkTooltip,
  UiSdkTooltipContent,
  UiSdkTooltipTrigger,
} from "@/components/ui-sdk/tooltip";
import { cn } from "@/lib/utils";
import type { EnvironmentView, FileKind, ProjectFileView } from "../api";
import { detectFormat } from "../engine-registry";
import { Cm6K6Editor, type Cm6K6EditorHandle } from "../k6-editor/cm6-k6-editor";
import { K6_SNIPPETS } from "../k6-editor/k6-completions";
import { formatSeconds, type LoadProfile } from "../k6-options";
import type { DropZone, EditorGroupNode, EditorLeafNode, SplitDirection } from "../layout-state";
import { exportSingleFile } from "../lib/project-export";
import { EnvironmentPanel, type EnvironmentPanelProps } from "./environment-panel";
import { ExtractPanel, type ExtractPanelProps } from "./extract-panel";
import { ScriptDiffView } from "./script-diff-view";

export interface Buffer {
  id: string;
  path: string;
  kind: FileKind;
  content: string;
  saved: string;
  loading?: boolean;
}

export type SaveState = "idle" | "saving" | "saved" | "error";
export type EditorMode = "script" | "profile" | "environment" | "extract" | "diff";

export interface EditorGroupTreeProps {
  node: EditorGroupNode;
  focusedGroupId: string;
  buffers: Buffer[];
  projectFiles: ProjectFileView[];
  activeEnvironment: EnvironmentView | null;
  environmentProps: EnvironmentPanelProps;
  extractProps?: ExtractPanelProps;
  saveState: SaveState;
  canRun: boolean;
  running: boolean;
  runningFileId: string | null;
  activeMode: EditorMode;
  onModeChange: (mode: EditorMode) => void;
  scriptProfile: LoadProfile;
  customLimit: { vus: number; durationSeconds: number } | null;
  onFollowScriptLimit: () => void;
  onApplyLimit: (limit: { vus: number; durationSeconds: number }) => void;
  snapshotScript: string | null;
  snapshotLabel: string | null;
  onRestoreSnapshot: (content: string) => void;
  onFocusGroup: (groupId: string) => void;
  onSelectTab: (groupId: string, tabId: string) => void;
  onCloseTab: (groupId: string, tabId: string) => void;
  onSplitGroup: (groupId: string, direction: SplitDirection) => void;
  onDropTab: (
    targetGroupId: string,
    tabId: string,
    zone: DropZone,
    sourceGroupId: string | null,
  ) => void;
  onReorderTab: (groupId: string, fromTabId: string, toTabId: string) => void;
  onDropExternalFiles: (files: FileList) => void;
  onChangeBuffer: (id: string, content: string) => void;
  onSaveBuffer: (id: string) => void;
  onRunBuffer: (id: string) => void;
  onNewFile: (kind: FileKind) => void;
}

export const TAB_DRAG_MIME = "application/x-loadtest-tab";
export const FILE_DRAG_MIME = "application/x-loadtest-file";

function detectDropZone(e: DragEvent<HTMLDivElement>): DropZone {
  const rect = e.currentTarget.getBoundingClientRect();
  const x = (e.clientX - rect.left) / Math.max(1, rect.width);
  const y = (e.clientY - rect.top) / Math.max(1, rect.height);
  if (x < 0.22) return "left";
  if (x > 0.78) return "right";
  if (y < 0.22) return "top";
  if (y > 0.78) return "bottom";
  return "center";
}

function dropOverlayStyle(zone: DropZone): string {
  if (zone === "left") return "inset-y-6 left-6 w-[46%]";
  if (zone === "right") return "inset-y-6 right-6 w-[46%]";
  if (zone === "top") return "inset-x-6 top-6 h-[46%]";
  if (zone === "bottom") return "inset-x-6 bottom-6 h-[46%]";
  return "inset-6";
}

export function EditorGroupTree(props: EditorGroupTreeProps) {
  const { node } = props;
  if (node.type === "leaf") {
    return <EditorLeafPane {...props} leaf={node} />;
  }
  return (
    <ResizablePanelGroup
      id={`lt-split-${node.id}`}
      orientation={node.direction}
      className="min-h-0 min-w-0 flex-1 overflow-hidden"
    >
      {node.children.map((child, idx) => (
        <div key={child.id} className="contents">
          {idx > 0 && <ResizableHandle className="bg-line" />}
          <ResizablePanel
            id={`lt-panel-${child.id}`}
            defaultSize={`${Math.floor(100 / node.children.length)}%`}
            minSize="18%"
            className="flex min-h-0 min-w-0 flex-col overflow-hidden"
          >
            <EditorGroupTree {...props} node={child} />
          </ResizablePanel>
        </div>
      ))}
    </ResizablePanelGroup>
  );
}

function EditorLeafPane(props: EditorGroupTreeProps & { leaf: EditorLeafNode }) {
  const {
    leaf,
    focusedGroupId,
    buffers,
    projectFiles,
    activeEnvironment,
    environmentProps,
    extractProps,
    saveState,
    canRun,
    running,
    runningFileId,
    activeMode,
    onModeChange,
    scriptProfile,
    customLimit,
    onFollowScriptLimit,
    onApplyLimit,
    snapshotScript,
    snapshotLabel,
    onRestoreSnapshot,
    onFocusGroup,
    onSelectTab,
    onCloseTab,
    onSplitGroup,
    onDropTab,
    onReorderTab,
    onDropExternalFiles,
    onChangeBuffer,
    onSaveBuffer,
    onRunBuffer,
    onNewFile,
  } = props;

  const isFocused = leaf.id === focusedGroupId;
  const active = buffers.find((b) => b.id === leaf.activeTabId) ?? null;
  const editorRef = useRef<Cm6K6EditorHandle | null>(null);
  const [wordWrap, setWordWrap] = useState(true);
  const [copied, setCopied] = useState(false);
  const [dropZone, setDropZone] = useState<DropZone | null>(null);

  const leafBuffers = leaf.tabIds
    .map((id) => buffers.find((b) => b.id === id))
    .filter((b): b is Buffer => Boolean(b));

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    const types = e.dataTransfer.types;
    if (
      types.includes(TAB_DRAG_MIME) ||
      types.includes(FILE_DRAG_MIME) ||
      types.includes("Files")
    ) {
      e.preventDefault();
      e.dataTransfer.dropEffect = types.includes("Files") ? "copy" : "move";
      setDropZone(detectDropZone(e));
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const zone = dropZone ?? detectDropZone(e);
    setDropZone(null);
    document.body.classList.remove("lt-dragging");

    const tabPayload = e.dataTransfer.getData(TAB_DRAG_MIME);
    if (tabPayload) {
      try {
        const parsed = JSON.parse(tabPayload) as { tabId: string; groupId: string };
        onDropTab(leaf.id, parsed.tabId, zone, parsed.groupId);
        return;
      } catch {
        // ignore malformed drag payload
      }
    }

    const fileId = e.dataTransfer.getData(FILE_DRAG_MIME);
    if (fileId) {
      onDropTab(leaf.id, fileId, zone, null);
      return;
    }

    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onDropExternalFiles(e.dataTransfer.files);
    }
  };

  const insertSnippet = (body: string) => {
    if (activeMode !== "script") onModeChange("script");
    window.setTimeout(() => editorRef.current?.insertText(body), 0);
  };

  const activeFormat = active ? detectFormat(active.path, active.kind) : null;
  const isDirty = Boolean(active && active.content !== active.saved);
  const segments = active?.path.split("/") ?? [];
  const effectiveMode: EditorMode = isFocused ? activeMode : "script";

  return (
    <div
      className="lt-contain-pane relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-canvas"
      onMouseDown={() => onFocusGroup(leaf.id)}
      onDragOver={handleDragOver}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDropZone(null);
        }
      }}
      onDrop={handleDrop}
    >
      {/* Draggable Tab Bar (flush h-32 aligned with adjacent 1px-bordered headers) */}
      <div className="flex h-32 shrink-0 items-stretch border-b border-line bg-subtle/25 select-none">
        <div
          role="tablist"
          aria-label="Open script tabs"
          className="flex min-w-0 flex-1 items-stretch overflow-x-auto no-scrollbar"
        >
          {leafBuffers.length === 0 ? (
            <div className="flex items-center px-12 text-caption text-secondary/80">
              Drag a file here or press{" "}
              <kbd className="mx-4 rounded border border-line bg-canvas px-4 font-mono text-[11px]">
                Ctrl+P
              </kbd>
            </div>
          ) : (
            leafBuffers.map((b) => {
              const selected = b.id === leaf.activeTabId && effectiveMode === "script";
              const dirty = b.content !== b.saved;
              const name = b.path.split("/").pop() ?? b.path;
              const fmt = detectFormat(b.path, b.kind);
              const isRun = runningFileId === b.id;

              return (
                <div
                  key={b.id}
                  role="tab"
                  tabIndex={0}
                  draggable
                  aria-selected={selected}
                  onDragStart={(e) => {
                    e.dataTransfer.setData(
                      TAB_DRAG_MIME,
                      JSON.stringify({ tabId: b.id, groupId: leaf.id }),
                    );
                    e.dataTransfer.effectAllowed = "move";
                    document.body.classList.add("lt-dragging");
                  }}
                  onDragEnd={() => {
                    document.body.classList.remove("lt-dragging");
                    setDropZone(null);
                  }}
                  onDragOver={(e) => {
                    if (e.dataTransfer.types.includes(TAB_DRAG_MIME)) {
                      e.preventDefault();
                      e.stopPropagation();
                    }
                  }}
                  onDrop={(e) => {
                    const raw = e.dataTransfer.getData(TAB_DRAG_MIME);
                    if (!raw) return;
                    e.preventDefault();
                    e.stopPropagation();
                    document.body.classList.remove("lt-dragging");
                    setDropZone(null);
                    try {
                      const parsed = JSON.parse(raw) as { tabId: string; groupId: string };
                      if (parsed.groupId === leaf.id) {
                        onReorderTab(leaf.id, parsed.tabId, b.id);
                      } else {
                        onDropTab(leaf.id, parsed.tabId, "center", parsed.groupId);
                      }
                    } catch {
                      // ignore
                    }
                  }}
                  onClick={() => {
                    onFocusGroup(leaf.id);
                    onSelectTab(leaf.id, b.id);
                    onModeChange("script");
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onSelectTab(leaf.id, b.id);
                      onModeChange("script");
                    }
                  }}
                  onAuxClick={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      onCloseTab(leaf.id, b.id);
                    }
                  }}
                  title={`${b.path} — drag to edge to split`}
                  className={cn(
                    "lt-drag-handle group relative flex max-w-210 min-w-96 shrink-0 cursor-pointer items-center gap-6 border-r border-line px-10 text-caption transition-colors",
                    selected
                      ? "bg-canvas font-medium text-primary"
                      : "text-secondary hover:bg-canvas/55 hover:text-primary",
                  )}
                >
                  {selected && (
                    <span className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-sky-500" />
                  )}
                  <span
                    className={cn("shrink-0 font-mono text-[11px] font-semibold", fmt.badgeColor)}
                  >
                    {fmt.shortBadge}
                  </span>
                  <span className="flex-1 truncate">{name}</span>
                  {isRun && (
                    <span
                      className="loadtest-pulse size-6 shrink-0 rounded-full bg-emerald-500"
                      title="Running"
                    />
                  )}
                  <button
                    type="button"
                    aria-label={`Close ${name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onCloseTab(leaf.id, b.id);
                    }}
                    className="relative flex size-18 shrink-0 cursor-pointer items-center justify-center rounded-control text-secondary hover:bg-subtle hover:text-primary"
                  >
                    {dirty && (
                      <span className="absolute size-6 rounded-full bg-amber-500 group-hover:scale-0" />
                    )}
                    <X
                      className={cn(
                        "size-11",
                        dirty
                          ? "opacity-0 group-hover:opacity-100"
                          : selected
                            ? "opacity-90"
                            : "opacity-0 group-hover:opacity-100",
                      )}
                    />
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Flush pane mode & split controls */}
        <div className="flex shrink-0 items-center gap-1 border-l border-line px-4">
          {isFocused && (
            <>
              <button
                type="button"
                aria-pressed={effectiveMode === "profile"}
                onClick={() => onModeChange(effectiveMode === "profile" ? "script" : "profile")}
                title="Load Profile & Caps"
                className="lt-toolbar-btn h-24 gap-4 px-6 text-[11px] font-medium"
              >
                <SlidersHorizontal className="size-12" />
                <span className="hidden 2xl:inline">Profile</span>
              </button>
              <button
                type="button"
                aria-pressed={effectiveMode === "environment"}
                onClick={() =>
                  onModeChange(effectiveMode === "environment" ? "script" : "environment")
                }
                title="Environment variables & secrets"
                className="lt-toolbar-btn h-24 gap-4 px-6 text-[11px] font-medium"
              >
                <KeyRound className="size-12" />
                <span className="hidden 2xl:inline">Env</span>
              </button>
              {extractProps && (
                <button
                  type="button"
                  aria-pressed={effectiveMode === "extract"}
                  onClick={() => onModeChange(effectiveMode === "extract" ? "script" : "extract")}
                  title="Extraction rules, Table sink, output format & caps"
                  className="lt-toolbar-btn h-24 gap-4 px-6 text-[11px] font-medium"
                >
                  <Database className="size-12" />
                  <span className="hidden 2xl:inline">Extract</span>
                </button>
              )}
              {snapshotScript && (
                <button
                  type="button"
                  aria-pressed={effectiveMode === "diff"}
                  onClick={() => onModeChange(effectiveMode === "diff" ? "script" : "diff")}
                  title="Diff active script against selected run snapshot"
                  className="lt-toolbar-btn h-24 gap-4 px-6 text-[11px] font-medium"
                >
                  <GitCompareArrows className="size-12" />
                  <span className="hidden 2xl:inline">Diff</span>
                </button>
              )}
              <span
                role="separator"
                aria-orientation="vertical"
                className="mx-2 h-14 w-px bg-line"
              />
            </>
          )}

          <UiSdkTooltip delay={320}>
            <UiSdkTooltipTrigger
              render={
                <button
                  type="button"
                  aria-label="Split editor right"
                  disabled={!active}
                  onClick={() => onSplitGroup(leaf.id, "horizontal")}
                  className="lt-toolbar-btn disabled:opacity-40"
                >
                  <Columns2 className="size-13" />
                </button>
              }
            />
            <UiSdkTooltipContent side="bottom">Split right (Ctrl+\)</UiSdkTooltipContent>
          </UiSdkTooltip>

          <UiSdkTooltip delay={320}>
            <UiSdkTooltipTrigger
              render={
                <button
                  type="button"
                  aria-label="Split editor down"
                  disabled={!active}
                  onClick={() => onSplitGroup(leaf.id, "vertical")}
                  className="lt-toolbar-btn disabled:opacity-40"
                >
                  <Rows2 className="size-13" />
                </button>
              }
            />
            <UiSdkTooltipContent side="bottom">Split down</UiSdkTooltipContent>
          </UiSdkTooltip>
        </div>
      </div>

      {/* Main Content */}
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {effectiveMode === "environment" ? (
          <EnvironmentPanel {...environmentProps} />
        ) : effectiveMode === "extract" && extractProps ? (
          <ExtractPanel {...extractProps} />
        ) : effectiveMode === "profile" ? (
          <LoadProfileView
            active={active}
            scriptProfile={scriptProfile}
            customLimit={customLimit}
            onFollowScriptLimit={onFollowScriptLimit}
            onApplyLimit={onApplyLimit}
            onInsertSnippet={insertSnippet}
          />
        ) : effectiveMode === "diff" && snapshotScript && active ? (
          <ScriptDiffView
            snapshotScript={snapshotScript}
            snapshotLabel={snapshotLabel ?? "Run snapshot"}
            currentScript={active.content}
            currentLabel={active.path}
            onRestoreSnapshot={() => {
              onRestoreSnapshot(snapshotScript);
              onModeChange("script");
            }}
          />
        ) : active ? (
          <>
            {/* Breadcrumb & Micro-actions */}
            <div className="flex h-28 shrink-0 items-center justify-between gap-8 border-b border-line bg-canvas px-10 text-caption">
              <div className="flex min-w-0 flex-1 items-center gap-4 overflow-hidden font-mono text-secondary">
                {segments.map((seg, idx) => (
                  <span key={`${seg}-${idx}`} className="flex min-w-0 items-center gap-4">
                    {idx > 0 && <ChevronRight className="size-11 shrink-0 opacity-50" />}
                    <span
                      className={cn(
                        "truncate",
                        idx === segments.length - 1 && "font-medium text-primary",
                      )}
                    >
                      {seg}
                    </span>
                  </span>
                ))}
                {activeFormat && !activeFormat.runnable && activeFormat.runHint && (
                  <span className="ml-8 hidden truncate rounded bg-subtle px-6 py-1 font-sans text-[11px] text-secondary xl:inline">
                    {activeFormat.runHint}
                  </span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-3">
                <span
                  className={cn(
                    "mr-4 text-[11px]",
                    saveState === "error" ? "text-destructive" : "text-secondary",
                  )}
                >
                  {saveState === "saving"
                    ? "Saving…"
                    : saveState === "error"
                      ? "Save failed"
                      : isDirty
                        ? "Unsaved"
                        : "Saved"}
                </span>

                {isDirty && (
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => onSaveBuffer(active.id)}
                    className="h-22 px-6 text-[11px]"
                  >
                    <Save className="size-11" /> Save
                  </Button>
                )}

                <button
                  type="button"
                  aria-label="Download file"
                  title="Download script file"
                  onClick={() => exportSingleFile(active.path, active.content)}
                  className="lt-toolbar-btn"
                >
                  <Download className="size-12" />
                </button>

                <button
                  type="button"
                  aria-label="Copy file content"
                  title="Copy content"
                  onClick={async () => {
                    await navigator.clipboard.writeText(active.content);
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1200);
                  }}
                  className="lt-toolbar-btn"
                >
                  {copied ? (
                    <Check className="size-12 text-emerald-500" />
                  ) : (
                    <Copy className="size-12" />
                  )}
                </button>

                <button
                  type="button"
                  aria-pressed={wordWrap}
                  aria-label="Toggle word wrap"
                  title="Toggle word wrap"
                  onClick={() => setWordWrap((w) => !w)}
                  className="lt-toolbar-btn"
                >
                  <WrapText className="size-12" />
                </button>

                {active.kind !== "data" && (
                  <UiSdkMenu>
                    <UiSdkMenuTrigger className="inline-flex h-22 cursor-pointer items-center gap-4 rounded-control border border-line bg-canvas px-7 text-[11px] font-medium text-secondary hover:bg-subtle hover:text-primary">
                      <Sparkles className="size-11" /> Snippets
                    </UiSdkMenuTrigger>
                    <UiSdkMenuContent align="end" className="w-260">
                      <UiSdkMenuGroup>
                        <UiSdkMenuLabel>Insert k6 snippet</UiSdkMenuLabel>
                        {K6_SNIPPETS.map((s) => (
                          <UiSdkMenuItem
                            key={s.label}
                            onSelect={() => insertSnippet(s.template)}
                            className="flex-col items-start gap-2"
                          >
                            <span className="font-mono text-caption text-primary">{s.label}</span>
                            <span className="text-caption text-secondary">{s.detail}</span>
                          </UiSdkMenuItem>
                        ))}
                      </UiSdkMenuGroup>
                    </UiSdkMenuContent>
                  </UiSdkMenu>
                )}

                {active.kind === "scenario" && (
                  <Button
                    variant="run"
                    size="xs"
                    disabled={!canRun || running}
                    onClick={() => onRunBuffer(active.id)}
                    title="Run scenario (Ctrl+Enter)"
                    className="h-22 px-8"
                  >
                    {running ? (
                      <Loader2 className="size-11 animate-spin" />
                    ) : (
                      <Play className="size-11" />
                    )}
                    Run
                  </Button>
                )}
              </div>
            </div>

            {active.loading ? (
              <div className="flex flex-1 items-center justify-center gap-8 text-caption text-secondary">
                <Loader2 className="size-14 animate-spin" /> Opening {active.path}…
              </div>
            ) : (
              <Cm6K6Editor
                ref={editorRef}
                docKey={active.id}
                initialValue={active.content}
                path={active.path}
                syntax={activeFormat?.syntax ?? "javascript"}
                isScenario={active.kind === "scenario"}
                wordWrap={wordWrap}
                activeEnvironment={activeEnvironment}
                projectFiles={projectFiles}
                onChange={(next) => onChangeBuffer(active.id, next)}
                onSave={() => onSaveBuffer(active.id)}
                onRun={() => {
                  if (active.kind === "scenario" && canRun) onRunBuffer(active.id);
                }}
              />
            )}
          </>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-14 px-24 text-center">
            <span className="flex size-42 items-center justify-center rounded-xl border border-line bg-subtle/50">
              <Code2 className="size-20 text-secondary" />
            </span>
            <div className="flex flex-col gap-5">
              <span className="text-label-strong font-semibold text-primary">
                Lightweight k6 Workbench
              </span>
              <span className="max-w-360 text-caption text-secondary">
                Open a scenario, drag files directly from your desktop or Explorer edge to
                auto-split, and type{" "}
                <code className="rounded border border-line bg-subtle px-4 font-mono">__ENV.</code>{" "}
                or <code className="rounded border border-line bg-subtle px-4 font-mono">k6-</code>{" "}
                for instant autocomplete.
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-8">
              <Button size="sm" onClick={() => onNewFile("scenario")}>
                <FileCode2 className="size-13" /> New Scenario
              </Button>
              <Button variant="outline" size="sm" onClick={() => onNewFile("module")}>
                <FolderPlus className="size-13" /> New Module
              </Button>
            </div>
          </div>
        )}

        {/* Drag-and-drop auto-split overlay */}
        {dropZone && (
          <div
            aria-hidden
            className={cn(
              "lt-drop-indicator absolute z-30 transition-[color,background-color,border-color,opacity,transform] duration-100",
              dropOverlayStyle(dropZone),
            )}
          />
        )}
      </div>
    </div>
  );
}

function LoadProfileView({
  active,
  scriptProfile,
  customLimit,
  onFollowScriptLimit,
  onApplyLimit,
  onInsertSnippet,
}: {
  active: Buffer | null;
  scriptProfile: LoadProfile;
  customLimit: { vus: number; durationSeconds: number } | null;
  onFollowScriptLimit: () => void;
  onApplyLimit: (limit: { vus: number; durationSeconds: number }) => void;
  onInsertSnippet: (body: string) => void;
}) {
  const [vusInput, setVusInput] = useState(String(customLimit?.vus ?? scriptProfile.vus));
  const [durationInput, setDurationInput] = useState(
    String(customLimit?.durationSeconds ?? scriptProfile.durationSeconds),
  );

  const effective = customLimit
    ? { vus: customLimit.vus, durationSeconds: customLimit.durationSeconds, mode: "Custom Cap" }
    : {
        vus: scriptProfile.vus,
        durationSeconds: scriptProfile.durationSeconds,
        mode: `Script (${scriptProfile.source})`,
      };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="flex h-32 shrink-0 items-center justify-between border-b border-line bg-subtle/25 px-14">
        <span className="text-[12px] font-semibold text-primary">
          Load Profile &amp; Execution Caps
        </span>
        <Badge variant={customLimit ? "info" : "secondary"} className="font-mono text-[11px]">
          {effective.mode}
        </Badge>
      </div>

      <div className="flex flex-col gap-14 p-14">
        <div className="grid grid-cols-1 gap-8 sm:grid-cols-3">
          <div className="flex flex-col gap-3 rounded-lg border border-line bg-field px-12 py-10">
            <span className="text-eyebrow uppercase tracking-wider text-secondary">Peak VUs</span>
            <span className="font-mono text-[16px] font-semibold tabular-nums text-primary">
              {effective.vus}
            </span>
          </div>
          <div className="flex flex-col gap-3 rounded-lg border border-line bg-field px-12 py-10">
            <span className="text-eyebrow uppercase tracking-wider text-secondary">Duration</span>
            <span className="font-mono text-[16px] font-semibold tabular-nums text-primary">
              {formatSeconds(effective.durationSeconds)}
            </span>
          </div>
          <div className="flex flex-col gap-3 rounded-lg border border-line bg-field px-12 py-10">
            <span className="text-eyebrow uppercase tracking-wider text-secondary">Summary</span>
            <span className="truncate text-caption text-primary">{scriptProfile.summary}</span>
          </div>
        </div>

        <div className="overflow-hidden rounded-lg border border-line bg-field">
          <div className="flex items-center justify-between border-b border-line bg-subtle/30 px-12 py-8">
            <span className="text-label font-semibold text-primary">
              Runner Safety Cap Override
            </span>
            {customLimit && (
              <Button variant="ghost" size="xs" onClick={onFollowScriptLimit}>
                <RotateCcw className="size-11" /> Follow script
              </Button>
            )}
          </div>
          <div className="grid grid-cols-1 gap-12 p-12 sm:grid-cols-2">
            <label className="flex flex-col gap-4 text-caption text-secondary">
              <span>Max Virtual Users</span>
              <Input
                value={vusInput}
                onChange={(e) => setVusInput(e.target.value)}
                inputMode="numeric"
                className="h-30 border-line font-mono text-caption"
              />
            </label>
            <label className="flex flex-col gap-4 text-caption text-secondary">
              <span>Hard-stop Duration (seconds)</span>
              <Input
                value={durationInput}
                onChange={(e) => setDurationInput(e.target.value)}
                inputMode="numeric"
                className="h-30 border-line font-mono text-caption"
              />
            </label>
          </div>
          <div className="flex items-center justify-between border-t border-line bg-subtle/20 px-12 py-8">
            <span className="text-caption text-secondary">
              Enforces limits without mutating your script file.
            </span>
            <Button
              size="xs"
              onClick={() =>
                onApplyLimit({
                  vus: Math.max(1, Math.round(Number(vusInput) || scriptProfile.vus)),
                  durationSeconds: Math.max(
                    1,
                    Math.round(Number(durationInput) || scriptProfile.durationSeconds),
                  ),
                })
              }
            >
              Apply Cap
            </Button>
          </div>
        </div>

        {active?.kind !== "data" && (
          <div className="overflow-hidden rounded-lg border border-line bg-field">
            <div className="border-b border-line bg-subtle/30 px-12 py-8 text-label font-semibold text-primary">
              Quick Snippets
            </div>
            <div className="divide-y divide-line">
              {K6_SNIPPETS.map((s) => (
                <div key={s.label} className="flex items-center justify-between gap-10 px-12 py-8">
                  <div className="min-w-0">
                    <div className="font-mono text-caption font-medium text-primary">{s.label}</div>
                    <div className="text-caption text-secondary">{s.detail}</div>
                  </div>
                  <Button
                    variant="outline"
                    size="xs"
                    className="shrink-0 border-line"
                    onClick={() => onInsertSnippet(s.template)}
                  >
                    Insert
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
