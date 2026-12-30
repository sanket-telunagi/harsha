import Editor, { type OnMount } from "@monaco-editor/react";
import {
  UiSdkTabs as Tabs,
  UiSdkTabsIndicator as TabsIndicator,
  UiSdkTabsList as TabsList,
  UiSdkTabsPanel as TabsPanel,
  UiSdkTabsTab as TabsTab,
} from "@/components/ui-sdk/tabs";
import {
  Check,
  ChevronRight,
  Code2,
  Copy,
  FileCode2,
  FolderPlus,
  KeyRound,
  Loader2,
  Play,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Sparkles,
  WrapText,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import {
  PANEL_ACCESSORY_TAB_CLASS,
  PANEL_TAB_BAR_CLASS,
  PANEL_TAB_CLASS,
  SECTION_BAR_CLASS,
  TAB_INDICATOR_CLASS,
} from "@/features/api-client/components/panel-chrome";
import { compactEditorFontSize, useFontSettings } from "@/lib/font-settings";
import { cn } from "@/lib/utils";
import { useDarkMode } from "../../api-studio/use-dark-mode";
import type { FileKind } from "../api";
import { K6_SNIPPETS, registerK6Editor } from "../k6-monaco";
import { formatSeconds, type LoadProfile } from "../k6-options";
import { EnvironmentPanel, type EnvironmentPanelProps } from "./environment-panel";

registerK6Editor();

export interface Buffer {
  id: string;
  path: string;
  kind: FileKind;
  content: string;
  saved: string;
  loading?: boolean;
}

export type SaveState = "idle" | "saving" | "saved" | "error";
export type EditorTab = "script" | "profile" | "environment";

function languageFor(path: string): string {
  if (/\.(js|mjs)$/i.test(path)) return "javascript";
  if (/\.ts$/i.test(path)) return "typescript";
  if (/\.json$/i.test(path)) return "json";
  return "plaintext";
}

type MonacoEditor = Parameters<OnMount>[0];

export interface EditorPaneProps {
  buffers: Buffer[];
  activeId: string | null;
  activeTab: EditorTab;
  onTabChange: (tab: EditorTab) => void;
  saveState: SaveState;
  canRun: boolean;
  running: boolean;
  scriptProfile: LoadProfile;
  customLimit: { vus: number; durationSeconds: number } | null;
  onFollowScriptLimit: () => void;
  onApplyLimit: (limit: { vus: number; durationSeconds: number }) => void;
  environment: EnvironmentPanelProps;
  onChange: (id: string, content: string) => void;
  onSave: () => void;
  onRun: () => void;
  onNewFile: (kind: FileKind) => void;
}

export function EditorPane({
  buffers,
  activeId,
  activeTab,
  onTabChange,
  saveState,
  canRun,
  running,
  scriptProfile,
  customLimit,
  onFollowScriptLimit,
  onApplyLimit,
  environment,
  onChange,
  onSave,
  onRun,
  onNewFile,
}: EditorPaneProps) {
  const dark = useDarkMode();
  const { settings: fontSettings, activeMonoFont } = useFontSettings();
  const editorRef = useRef<MonacoEditor | null>(null);
  const actions = useRef({ onSave, onRun });
  actions.current = { onSave, onRun };
  const active = buffers.find((b) => b.id === activeId) ?? null;
  const [wordWrap, setWordWrap] = useState(true);
  const [copied, setCopied] = useState(false);

  const handleMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => actions.current.onSave());
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => actions.current.onRun());
  };

  useEffect(() => {
    if (activeTab === "script") {
      editorRef.current?.focus();
    }
  }, [activeId, activeTab]);

  const insertSnippet = (body: string) => {
    if (activeTab !== "script") onTabChange("script");
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();
    const controller = editor.getContribution("snippetController2") as unknown as {
      insert(template: string): void;
    } | null;
    controller?.insert(body);
  };

  const segments = active?.path.split("/") ?? [];
  const isDirty = Boolean(active && active.content !== active.saved);
  const activeEnv = environment.environments.find((e) => e.id === environment.activeId) ?? null;
  const monoFont = activeMonoFont.family;
  const editorFontSize = compactEditorFontSize(fontSettings.editorFontSize);

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-canvas">
      <Tabs
        value={activeTab}
        onValueChange={(v) => {
          if (v) onTabChange(v as EditorTab);
        }}
        className="flex min-h-0 min-w-0 flex-1 flex-col"
      >
        {/* Tab Strip matching API Client RequestEditor */}
        <div className={cn(PANEL_TAB_BAR_CLASS, "relative z-20 overflow-visible")}>
          <TabsList className="relative flex h-full w-full min-w-0 flex-nowrap items-center gap-12 overflow-x-auto whitespace-nowrap no-scrollbar">
            <TabsTab value="script" className={PANEL_TAB_CLASS}>
              <span>Script</span>
              {isDirty && (
                <span className="size-6 rounded-full bg-amber-500" title="Unsaved changes" />
              )}
            </TabsTab>
            <TabsTab value="profile" className={PANEL_TAB_CLASS}>
              <span>Load Profile</span>
              {customLimit && (
                <Badge variant="info" className="!px-5 !py-0.5 font-mono text-[11px]">
                  Cap
                </Badge>
              )}
            </TabsTab>
            <TabsTab value="environment" className={cn(PANEL_ACCESSORY_TAB_CLASS, "ml-auto")}>
              <KeyRound className="size-12 shrink-0" />
              <span>Environment</span>
              {activeEnv && (
                <span className="inline-flex items-center gap-4 text-caption text-secondary">
                  <span className="size-6 rounded-full bg-emerald-500" />
                  <span>{activeEnv.name}</span>
                </span>
              )}
            </TabsTab>
            <TabsIndicator className={TAB_INDICATOR_CLASS} />
          </TabsList>
        </div>

        <div data-slot="stack">
          <TabsPanel
            value="script"
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          >
            {active ? (
              <>
                <div className={SECTION_BAR_CLASS}>
                  <div className="flex min-w-0 flex-1 items-center gap-4 overflow-hidden font-mono text-caption text-secondary">
                    {segments.map((segment, index) => (
                      <span key={`${segment}-${index}`} className="flex min-w-0 items-center gap-4">
                        {index > 0 && <ChevronRight className="size-11 shrink-0 opacity-60" />}
                        <span
                          className={cn(
                            "truncate",
                            index === segments.length - 1 && "font-medium text-primary",
                          )}
                        >
                          {segment}
                        </span>
                      </span>
                    ))}
                  </div>

                  <div className="flex shrink-0 items-center gap-4">
                    <SaveIndicator state={saveState} dirty={isDirty} />

                    {isDirty && (
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={onSave}
                        title="Save now (Ctrl+S)"
                        className="h-22 px-6 text-caption"
                      >
                        <Save className="size-11" /> Save
                      </Button>
                    )}

                    <UiSdkTooltip delay={360}>
                      <UiSdkTooltipTrigger
                        render={
                          <button
                            type="button"
                            onClick={async () => {
                              await navigator.clipboard.writeText(active.content);
                              setCopied(true);
                              window.setTimeout(() => setCopied(false), 1200);
                            }}
                            aria-label="Copy file content"
                            className="flex size-22 cursor-pointer items-center justify-center rounded-control text-secondary transition-colors hover:bg-subtle hover:text-primary"
                          >
                            {copied ? (
                              <Check className="size-12 text-emerald-500" />
                            ) : (
                              <Copy className="size-12" />
                            )}
                          </button>
                        }
                      />
                      <UiSdkTooltipContent side="bottom">Copy file content</UiSdkTooltipContent>
                    </UiSdkTooltip>

                    <UiSdkTooltip delay={360}>
                      <UiSdkTooltipTrigger
                        render={
                          <button
                            type="button"
                            onClick={() => setWordWrap((w) => !w)}
                            aria-label={wordWrap ? "Disable word wrap" : "Enable word wrap"}
                            className={cn(
                              "flex size-22 cursor-pointer items-center justify-center rounded-control transition-colors",
                              wordWrap
                                ? "bg-subtle text-primary"
                                : "text-secondary hover:bg-subtle hover:text-primary",
                            )}
                          >
                            <WrapText className="size-12" />
                          </button>
                        }
                      />
                      <UiSdkTooltipContent side="bottom">
                        {wordWrap ? "Disable word wrap" : "Enable word wrap"}
                      </UiSdkTooltipContent>
                    </UiSdkTooltip>

                    {active.kind !== "data" && (
                      <UiSdkMenu>
                        <UiSdkMenuTrigger className="flex h-22 items-center gap-4 rounded-control border border-line bg-canvas px-8 text-caption font-medium text-secondary transition-colors hover:bg-subtle hover:text-primary">
                          <Sparkles className="size-11" /> Snippets
                        </UiSdkMenuTrigger>
                        <UiSdkMenuContent align="end" className="w-260">
                          <UiSdkMenuGroup>
                            <UiSdkMenuLabel>Insert at cursor</UiSdkMenuLabel>
                            {K6_SNIPPETS.map((snippet) => (
                              <UiSdkMenuItem
                                key={snippet.label}
                                onSelect={() => insertSnippet(snippet.body)}
                                className="flex-col items-start gap-2"
                              >
                                <span className="font-mono text-caption text-primary">
                                  {snippet.label}
                                </span>
                                <span className="text-caption text-secondary">
                                  {snippet.detail}
                                </span>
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
                        onClick={onRun}
                        title="Run this scenario (Ctrl+Enter)"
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

                {/* Isolated Monaco Container */}
                <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
                  {active.loading ? (
                    <div className="flex h-full items-center justify-center gap-8 text-caption text-secondary">
                      <Loader2 className="size-14 animate-spin" /> Opening {active.path}…
                    </div>
                  ) : (
                    <div className="absolute inset-0 overflow-hidden">
                      <Editor
                        width="100%"
                        height="100%"
                        path={`file:///loadtest/${active.id}/${active.path}`}
                        language={languageFor(active.path)}
                        theme={dark ? "tester-dark" : "tester-light"}
                        value={active.content}
                        onChange={(next) => onChange(active.id, next ?? "")}
                        onMount={handleMount}
                        options={{
                          automaticLayout: true,
                          minimap: { enabled: false },
                          fontSize: editorFontSize,
                          fontFamily: monoFont,
                          fontLigatures: fontSettings.ligatures,
                          lineNumbers: "on",
                          scrollBeyondLastLine: false,
                          wordWrap: active.kind === "data" ? "off" : wordWrap ? "on" : "off",
                          padding: { top: 10, bottom: 10 },
                          tabSize: 2,
                          renderLineHighlight: "line",
                          overviewRulerLanes: 0,
                          hideCursorInOverviewRuler: true,
                          quickSuggestions: { other: true, strings: false, comments: false },
                        }}
                      />
                    </div>
                  )}
                </div>
              </>
            ) : (
              <EmptyEditor onNewFile={onNewFile} />
            )}
          </TabsPanel>

          <TabsPanel
            value="profile"
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overflow-x-hidden"
          >
            <LoadProfileTab
              active={active}
              scriptProfile={scriptProfile}
              customLimit={customLimit}
              onFollowScriptLimit={onFollowScriptLimit}
              onApplyLimit={onApplyLimit}
              onInsertSnippet={insertSnippet}
            />
          </TabsPanel>

          <TabsPanel
            value="environment"
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          >
            <EnvironmentPanel {...environment} />
          </TabsPanel>
        </div>
      </Tabs>
    </div>
  );
}

function LoadProfileTab({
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

  useEffect(() => {
    setVusInput(String(customLimit?.vus ?? scriptProfile.vus));
    setDurationInput(String(customLimit?.durationSeconds ?? scriptProfile.durationSeconds));
  }, [customLimit, scriptProfile.vus, scriptProfile.durationSeconds]);

  const effective = customLimit
    ? {
        vus: customLimit.vus,
        durationSeconds: customLimit.durationSeconds,
        mode: "Custom Cap",
      }
    : {
        vus: scriptProfile.vus,
        durationSeconds: scriptProfile.durationSeconds,
        mode: `Script (${scriptProfile.source})`,
      };

  return (
    <div className="flex flex-col">
      <div className={SECTION_BAR_CLASS}>
        <span className="text-[12px] font-semibold text-primary">
          Load Profile &amp; Runner Caps
        </span>
        <Badge variant={customLimit ? "info" : "secondary"} className="font-mono text-[11px]">
          {effective.mode}
        </Badge>
      </div>

      <div className="flex flex-col gap-14 p-14">
        <div className="grid grid-cols-1 gap-8 sm:grid-cols-3">
          <div className="flex flex-col gap-3 rounded-lg border border-line bg-field px-12 py-10">
            <span className="text-eyebrow uppercase tracking-wider text-secondary">
              Peak Virtual Users
            </span>
            <span className="font-mono text-[16px] font-semibold text-primary tabular-nums">
              {effective.vus} VUs
            </span>
            <span className="text-caption text-secondary">
              {customLimit
                ? `Script declares ${scriptProfile.vus}`
                : "Detected from script options"}
            </span>
          </div>
          <div className="flex flex-col gap-3 rounded-lg border border-line bg-field px-12 py-10">
            <span className="text-eyebrow uppercase tracking-wider text-secondary">
              Target Duration
            </span>
            <span className="font-mono text-[16px] font-semibold text-primary tabular-nums">
              {formatSeconds(effective.durationSeconds)}
            </span>
            <span className="text-caption text-secondary">
              {customLimit
                ? `Script declares ${formatSeconds(scriptProfile.durationSeconds)}`
                : "Hard-stop window"}
            </span>
          </div>
          <div className="flex flex-col gap-3 rounded-lg border border-line bg-field px-12 py-10">
            <span className="text-eyebrow uppercase tracking-wider text-secondary">Source</span>
            <span className="font-mono text-[13px] font-semibold text-primary capitalize">
              {scriptProfile.source}
            </span>
            <span className="truncate text-caption text-secondary">{scriptProfile.summary}</span>
          </div>
        </div>

        {/* Override / Cap Editor */}
        <div className="flex flex-col rounded-lg border border-line bg-field overflow-hidden">
          <div className="flex items-center justify-between border-b border-line bg-subtle/30 px-12 py-8">
            <div className="flex items-center gap-6">
              <SlidersHorizontal className="size-13 text-secondary" />
              <span className="text-label font-semibold text-primary">Execution Cap Override</span>
            </div>
            {customLimit && (
              <Button variant="ghost" size="xs" onClick={onFollowScriptLimit}>
                <RotateCcw className="size-11" /> Follow script
              </Button>
            )}
          </div>
          <div className="grid grid-cols-1 gap-12 p-12 sm:grid-cols-2">
            <label className="flex flex-col gap-5 text-caption text-secondary">
              <span>Max Virtual Users (VUs)</span>
              <Input
                value={vusInput}
                onChange={(e) => setVusInput(e.target.value)}
                inputMode="numeric"
                className="h-30 border-line font-mono text-caption"
              />
            </label>
            <label className="flex flex-col gap-5 text-caption text-secondary">
              <span>Hard-stop Duration (seconds)</span>
              <Input
                value={durationInput}
                onChange={(e) => setDurationInput(e.target.value)}
                inputMode="numeric"
                className="h-30 border-line font-mono text-caption"
              />
            </label>
          </div>
          <div className="flex items-center justify-between gap-8 border-t border-line bg-subtle/20 px-12 py-8">
            <span className="text-caption text-secondary">
              Overrides do not rewrite your script; they enforce runner limits.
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

        {/* Quick k6 Snippets */}
        {active?.kind !== "data" && (
          <div className="flex flex-col rounded-lg border border-line bg-field overflow-hidden">
            <div className="flex items-center gap-6 border-b border-line bg-subtle/30 px-12 py-8">
              <Sparkles className="size-13 text-secondary" />
              <span className="text-label font-semibold text-primary">k6 Quick Snippets</span>
            </div>
            <div className="divide-y divide-line">
              {K6_SNIPPETS.map((snippet) => (
                <div
                  key={snippet.label}
                  className="flex items-center justify-between gap-10 px-12 py-8 hover:bg-subtle/30"
                >
                  <div className="min-w-0">
                    <div className="font-mono text-caption font-medium text-primary">
                      {snippet.label}
                    </div>
                    <div className="text-caption text-secondary">{snippet.detail}</div>
                  </div>
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => onInsertSnippet(snippet.body)}
                    className="shrink-0 border-line"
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

function SaveIndicator({ state, dirty }: { state: SaveState; dirty: boolean }) {
  const label =
    state === "saving" ? "Saving…" : state === "error" ? "Save failed" : dirty ? "Edited" : "Saved";
  return (
    <span
      className={cn(
        "flex items-center gap-4 px-4 text-caption",
        state === "error" ? "text-[#B42318] dark:text-rose-400" : "text-secondary",
      )}
      title="Changes save automatically. Ctrl+S saves now."
    >
      {state === "saving" && <Loader2 className="size-11 animate-spin" />}
      {label}
    </span>
  );
}

function EmptyEditor({ onNewFile }: { onNewFile: (kind: FileKind) => void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-14 px-24 text-center">
      <span className="flex size-42 items-center justify-center rounded-xl border border-line bg-subtle/50">
        <Code2 className="size-20 text-secondary" />
      </span>
      <div className="flex flex-col gap-5">
        <span className="text-label-strong font-semibold text-primary">
          Open a scenario or create a new test
        </span>
        <span className="max-w-340 text-caption text-secondary">
          Select a file from the right-hand explorer or type{" "}
          <code className="rounded border border-line bg-subtle px-4 py-1 font-mono">k6-</code> in
          the editor for snippets. Press <kbd className="font-mono">Ctrl+S</kbd> to save and{" "}
          <kbd className="font-mono">Ctrl+Enter</kbd> to run.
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
  );
}
