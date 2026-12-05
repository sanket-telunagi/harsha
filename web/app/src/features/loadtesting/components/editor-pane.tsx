import Editor, { type OnMount } from "@monaco-editor/react";
import { ChevronRight, Code2, Loader2, Play, Save, Sparkles, WrapText, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  UiSdkMenu,
  UiSdkMenuContent,
  UiSdkMenuGroup,
  UiSdkMenuItem,
  UiSdkMenuLabel,
  UiSdkMenuTrigger,
} from "@/components/ui-sdk/menu";
import { cn } from "@/lib/utils";
import { useDarkMode } from "../../api-studio/use-dark-mode";
import type { FileKind } from "../api";
import { K6_SNIPPETS, registerK6Editor } from "../k6-monaco";
import { kindIcon } from "./dialogs";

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
  saveState: SaveState;
  canRun: boolean;
  running: boolean;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onChange: (id: string, content: string) => void;
  onSave: () => void;
  onRun: () => void;
}

export function EditorPane({
  buffers,
  activeId,
  saveState,
  canRun,
  running,
  onSelect,
  onClose,
  onChange,
  onSave,
  onRun,
}: EditorPaneProps) {
  const dark = useDarkMode();
  const editorRef = useRef<MonacoEditor | null>(null);
  const actions = useRef({ onSave, onRun });
  actions.current = { onSave, onRun };
  const active = buffers.find((b) => b.id === activeId) ?? null;
  const [wordWrap, setWordWrap] = useState(true);

  const handleMount: OnMount = (editor, monaco) => {
    editorRef.current = editor;
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => actions.current.onSave());
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => actions.current.onRun());
  };

  useEffect(() => {
    editorRef.current?.focus();
  }, [activeId]);

  const insertSnippet = (body: string) => {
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

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-canvas">
      {/* Open Buffer Tabs */}
      <div
        className="flex h-34 shrink-0 min-w-0 items-stretch overflow-x-auto no-scrollbar border-b border-line bg-subtle/60"
        role="tablist"
      >
        {buffers.map((buffer) => {
          const dirty = buffer.content !== buffer.saved;
          const selected = buffer.id === activeId;
          const name = buffer.path.split("/").pop();
          return (
            <div
              key={buffer.id}
              role="tab"
              aria-selected={selected}
              className={cn(
                "group relative flex shrink-0 items-center gap-6 border-r border-line pl-10 pr-4 text-label transition-colors",
                selected
                  ? "bg-canvas text-primary"
                  : "text-secondary hover:bg-canvas/60 hover:text-primary",
              )}
            >
              {selected && <span className="absolute inset-x-0 top-0 h-2 bg-action" />}
              <button
                type="button"
                className="flex items-center gap-6 cursor-pointer"
                onClick={() => onSelect(buffer.id)}
                onAuxClick={(e) => e.button === 1 && onClose(buffer.id)}
                title={buffer.path}
              >
                {kindIcon(buffer.kind, "size-13")}
                <span className="max-w-160 truncate">{name}</span>
              </button>
              <button
                type="button"
                onClick={() => onClose(buffer.id)}
                className="flex size-18 items-center justify-center rounded-mark text-secondary hover:bg-line/50 hover:text-primary cursor-pointer"
                aria-label={`Close ${name}`}
              >
                {dirty ? (
                  <span className="size-7 rounded-full bg-primary group-hover:hidden" />
                ) : null}
                <X className={cn("size-12", dirty && "hidden group-hover:block")} />
              </button>
            </div>
          );
        })}
      </div>

      {active ? (
        <>
          {/* Breadcrumb & Quick Actions Bar */}
          <div className="flex h-32 shrink-0 min-w-0 items-center gap-6 border-b border-line px-12 overflow-hidden bg-canvas">
            <div className="flex min-w-0 flex-1 items-center gap-4 overflow-hidden font-mono text-caption text-secondary">
              {segments.map((segment, index) => (
                <span key={`${segment}-${index}`} className="flex min-w-0 items-center gap-4">
                  {index > 0 && <ChevronRight className="size-11 shrink-0" />}
                  <span className={cn("truncate", index === segments.length - 1 && "text-primary")}>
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
                  className="h-24 px-6 text-caption"
                >
                  <Save className="size-12" /> Save
                </Button>
              )}

              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => setWordWrap((w) => !w)}
                title={wordWrap ? "Disable word wrap" : "Enable word wrap"}
                aria-label="Toggle word wrap"
                className={cn("size-24", wordWrap && "bg-subtle text-primary")}
              >
                <WrapText className="size-13" />
              </Button>

              {active.kind !== "data" && (
                <UiSdkMenu>
                  <UiSdkMenuTrigger className="flex h-24 items-center gap-4 rounded-control px-8 text-caption text-secondary hover:bg-subtle hover:text-primary">
                    <Sparkles className="size-12" /> Snippets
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
                          <span className="text-caption text-secondary">{snippet.detail}</span>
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
                >
                  {running ? (
                    <Loader2 className="size-12 animate-spin" />
                  ) : (
                    <Play className="size-12" />
                  )}
                  Run
                </Button>
              )}
            </div>
          </div>

          {/* Isolated Monaco Container (prevents flex/grid overflow on resize or long lines) */}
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
                    fontSize: 13,
                    fontFamily: "'Geist Mono Variable', ui-monospace, monospace",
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
        <EmptyEditor />
      )}
    </div>
  );
}

function SaveIndicator({ state, dirty }: { state: SaveState; dirty: boolean }) {
  const label =
    state === "saving" ? "Saving…" : state === "error" ? "Save failed" : dirty ? "Edited" : "Saved";
  return (
    <span
      className={cn(
        "flex items-center gap-4 text-caption px-4",
        state === "error" ? "text-[#B42318]" : "text-secondary",
      )}
      title="Changes save automatically. Ctrl+S saves now."
    >
      {state === "saving" && <Loader2 className="size-11 animate-spin" />}
      {label}
    </span>
  );
}

function EmptyEditor() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-12 px-24 text-center">
      <span className="flex size-40 items-center justify-center rounded-control border border-line bg-subtle">
        <Code2 className="size-18 text-secondary" />
      </span>
      <div className="flex flex-col gap-4">
        <span className="text-label-strong text-primary">Open a scenario to edit it</span>
        <span className="max-w-320 text-caption text-secondary">
          Pick a file on the left. Type <code className="font-mono">k6-</code> in the editor for
          snippets, <kbd className="font-mono">Ctrl+S</kbd> to save and{" "}
          <kbd className="font-mono">Ctrl+Enter</kbd> to run.
        </span>
      </div>
    </div>
  );
}
