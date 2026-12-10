import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { useHotkeys, useMediaQuery } from "@astryxdesign/core/hooks";
import { Icon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Layout, LayoutContent, LayoutPanel, Stack, StackItem } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import { MetadataList, MetadataListItem } from "@astryxdesign/core/MetadataList";
import { ResizeHandle, useResizable } from "@astryxdesign/core/Resizable";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Heading, Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { useToast } from "@astryxdesign/core/Toast";
import { colorVars, spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";
import { ClockIcon, DocumentTextIcon, XMarkIcon } from "@heroicons/react/24/outline";
import Editor, { type OnMount } from "@monaco-editor/react";
import * as stylex from "@stylexjs/stylex";
import type * as monacoNs from "monaco-editor";
import {
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { monaco } from "@/features/databases/monaco-setup";
import { useEditorPreferences } from "@/lib/editor-settings";
import { useDarkMode } from "@/lib/use-dark-mode";
import { type BottomPanelTab, IdeBottomPanel } from "./ide-terminal";
import {
  analyzeFileMetrics,
  type IdeFile,
  type IdeHistoryEntry,
  type IdeProblem,
  type IdeTerminalLine,
  languageForPath,
  normalizeWorkspacePath,
} from "./workspace-files";

let tsConfigured = false;
function ensureIdeMonacoLibs() {
  if (tsConfigured) return;
  tsConfigured = true;

  const tsDefaults = monaco.typescript.typescriptDefaults;
  tsDefaults.setCompilerOptions({
    target: monaco.typescript.ScriptTarget.ES2020,
    module: monaco.typescript.ModuleKind.ESNext,
    moduleResolution: monaco.typescript.ModuleResolutionKind.NodeJs,
    jsx: monaco.typescript.JsxEmit.ReactJSX,
    allowNonTsExtensions: true,
    esModuleInterop: true,
    strict: true,
    noEmit: false,
  });

  tsDefaults.addExtraLib(
    `declare module "react" {
      export type ReactNode = any;
      export function useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void];
      export function useCallback<T extends (...args: any[]) => any>(fn: T, deps: readonly unknown[]): T;
      export function useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
      export function useMemo<T>(factory: () => T, deps: readonly unknown[]): T;
      export function useRef<T>(initial: T): { current: T };
    }
    declare module "react/jsx-runtime" {
      export const jsx: any;
      export const jsxs: any;
      export const Fragment: any;
    }
    declare module "@astryxdesign/core/Button" {
      export function Button(props: { label: string; variant?: "primary" | "secondary" | "ghost"; size?: "sm" | "md" | "lg"; onClick?: () => void }): any;
    }
    declare module "@astryxdesign/core/Text" {
      export function Text(props: { children?: any; type?: string; color?: string; maxLines?: number }): any;
      export function Heading(props: { children?: any; level?: number }): any;
    }
    declare module "@astryxdesign/core/Layout" {
      export function Layout(props: Record<string, any>): any;
      export function LayoutContent(props: Record<string, any>): any;
    }`,
    "file:///node_modules/@types/harsha-ide-ambient/index.d.ts",
  );
}

const styles = stylex.create({
  contentFill: {
    height: "100%",
    minHeight: 0,
  },
  tabStrip: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: colorVars["--color-border"],
    backgroundColor: colorVars["--color-background-surface"],
    minHeight: 36,
    flexShrink: 0,
  },
  tabScroll: {
    display: "flex",
    alignItems: "stretch",
    overflowX: "auto",
    minWidth: 0,
    flex: 1,
  },
  tabButton: {
    display: "inline-flex",
    alignItems: "center",
    gap: spacingVars["--spacing-1-5"],
    paddingInline: spacingVars["--spacing-3"],
    paddingBlock: spacingVars["--spacing-1-5"],
    borderRightWidth: "1px",
    borderRightStyle: "solid",
    borderRightColor: colorVars["--color-border"],
    backgroundColor: "transparent",
    color: colorVars["--color-text-secondary"],
    fontSize: "12px",
    cursor: "pointer",
    whiteSpace: "nowrap",
  },
  tabButtonActive: {
    backgroundColor: colorVars["--color-background-body"],
    color: colorVars["--color-text-primary"],
    fontWeight: 600,
    boxShadow: `inset 0 2px 0 0 ${colorVars["--color-accent"]}`,
  },
  tabClose: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: 18,
    height: 18,
    borderRadius: "4px",
    borderWidth: 0,
    backgroundColor: "transparent",
    color: colorVars["--color-text-secondary"],
    cursor: "pointer",
  },
  tabStatus: {
    display: "flex",
    alignItems: "center",
    gap: spacingVars["--spacing-2"],
    paddingInline: spacingVars["--spacing-3"],
    flexShrink: 0,
  },
  breadcrumbBar: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacingVars["--spacing-2"],
    paddingInline: spacingVars["--spacing-3"],
    paddingBlock: spacingVars["--spacing-1"],
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: colorVars["--color-border"],
    backgroundColor: colorVars["--color-background-surface"],
    fontSize: "12px",
    flexShrink: 0,
  },
  editorArea: {
    flex: 1,
    minHeight: 0,
    minWidth: 0,
    position: "relative",
    overflow: "hidden",
  },
  emptyEditor: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    height: "100%",
    gap: spacingVars["--spacing-3"],
    padding: spacingVars["--spacing-6"],
  },
  terminalPanel: {
    flexShrink: 0,
    overflow: "hidden",
  },
  propertiesPanel: {
    height: "100%",
    minHeight: 0,
    padding: spacingVars["--spacing-4"],
  },
  propertiesContent: {
    flex: 1,
    minHeight: 0,
    overflowY: "auto",
  },
  metadataCompact: {
    gap: `${spacingVars["--spacing-1"]} ${spacingVars["--spacing-3"]}`,
  },
  propertyActions: {
    marginTop: "auto",
    paddingTop: spacingVars["--spacing-3"],
  },
  dialogBody: {
    display: "flex",
    flexDirection: "column",
    gap: spacingVars["--spacing-3"],
  },
  dialogActions: {
    display: "flex",
    justifyContent: "flex-end",
    gap: spacingVars["--spacing-2"],
  },
});

export interface IdeWorkspaceHandle {
  handleAction: (actionId: string) => void;
  openFile: (path: string) => void;
}

export interface IdeWorkspaceProps {
  ref?: Ref<IdeWorkspaceHandle>;
  files: IdeFile[];
  openTabPaths: string[];
  activeFilePath: string | null;
  showInspector: boolean;
  showTerminal: boolean;
  onSelectFile: (path: string) => void;
  onCloseTab: (path: string) => void;
  onCloseOtherTabs: (path: string) => void;
  onUpdateFileContent: (path: string, content: string) => void;
  onSaveFile: (path: string) => void;
  onSaveAllFiles: () => void;
  onCreateFile: (path: string) => { ok: boolean; error?: string };
  onDeleteFile: (path: string) => void;
  onResetWorkspace: () => void;
  onToggleExplorer: () => void;
  onToggleInspector: () => void;
  onToggleTerminal: () => void;
  onToggleZen: () => void;
}

type MonacoEditorInstance = Parameters<OnMount>[0];

function formatNowTime(): string {
  return new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

let lineIdCounter = 0;
function makeLine(kind: IdeTerminalLine["kind"], text: string): IdeTerminalLine {
  lineIdCounter += 1;
  return { id: `ide-line-${lineIdCounter}`, kind, text };
}

export function IdeWorkspace({
  ref,
  files,
  openTabPaths,
  activeFilePath,
  showInspector,
  showTerminal,
  onSelectFile,
  onCloseTab,
  onCloseOtherTabs,
  onUpdateFileContent,
  onSaveFile,
  onSaveAllFiles,
  onCreateFile,
  onToggleExplorer,
  onToggleInspector,
  onToggleTerminal,
  onToggleZen,
  onResetWorkspace,
}: IdeWorkspaceProps) {
  const showToast = useToast();
  const dark = useDarkMode();
  const { preferences: editorPrefs } = useEditorPreferences();
  const isMobile = useMediaQuery("(max-width: 768px)");

  const editorRef = useRef<MonacoEditorInstance | null>(null);
  const [activeTermTab, setActiveTermTab] = useState<BottomPanelTab>("terminal");
  const [activePropertiesTab, setActivePropertiesTab] = useState<"properties" | "history">(
    "properties",
  );
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const [problems, setProblems] = useState<IdeProblem[]>([]);
  const [history, setHistory] = useState<IdeHistoryEntry[]>([
    { id: "init-1", label: "Opened src/components/Counter.tsx", time: "Session start" },
  ]);
  const [terminalLines, setTerminalLines] = useState<IdeTerminalLine[]>([
    makeLine("info", "Harsha IDE Terminal ready. Type 'help' or press Ctrl/Cmd+Enter to run."),
  ]);
  const [outputLines, setOutputLines] = useState<IdeTerminalLine[]>([
    makeLine("info", `[${formatNowTime()}] Monaco TypeScript & JSON workers initialized.`),
  ]);

  const [newFileDialogOpen, setNewFileDialogOpen] = useState(false);
  const [newFilePath, setNewFilePath] = useState("src/utils/example.ts");
  const [newFileError, setNewFileError] = useState<string | null>(null);

  const endPanel = useResizable({
    defaultSize: 296,
    minSize: 200,
    maxSize: 460,
    collapsible: true,
    collapsedSize: 48,
  });

  const bottomPanel = useResizable({
    defaultSize: 220,
    minSize: 96,
    maxSize: 480,
    direction: "vertical",
    collapsible: true,
    collapsedSize: 40,
  });

  const activeFile = useMemo(
    () => files.find((f) => f.path === activeFilePath) ?? null,
    [files, activeFilePath],
  );

  const openTabs = useMemo(
    () =>
      openTabPaths
        .map((p) => files.find((f) => f.path === p))
        .filter((f): f is IdeFile => Boolean(f)),
    [files, openTabPaths],
  );

  const activeMetrics = useMemo(
    () => (activeFile ? analyzeFileMetrics(activeFile) : null),
    [activeFile],
  );

  const dirtyCount = useMemo(
    () => files.filter((f) => f.content !== f.savedContent).length,
    [files],
  );

  const appendHistory = useCallback((label: string) => {
    setHistory((prev) => [
      { id: `${Date.now()}-${Math.random()}`, label, time: formatNowTime() },
      ...prev.slice(0, 29),
    ]);
  }, []);

  const appendOutput = useCallback((kind: IdeTerminalLine["kind"], text: string) => {
    setOutputLines((prev) => [...prev.slice(-199), makeLine(kind, `[${formatNowTime()}] ${text}`)]);
  }, []);

  const appendTerminal = useCallback((...lines: IdeTerminalLine[]) => {
    setTerminalLines((prev) => [...prev.slice(-299), ...lines]);
  }, []);

  const syncMarkers = useCallback(() => {
    const allMarkers = monaco.editor.getModelMarkers({});
    const mapped: IdeProblem[] = allMarkers.map((m: monacoNs.editor.IMarker) => {
      const cleanPath = m.resource.path.replace(/^\/+/, "");
      const severity: IdeProblem["severity"] =
        m.severity === monaco.MarkerSeverity.Error
          ? "error"
          : m.severity === monaco.MarkerSeverity.Warning
            ? "warning"
            : "info";
      return {
        filePath: cleanPath || "workspace",
        message: m.message,
        severity,
        line: m.startLineNumber,
        column: m.startColumn,
      };
    });
    setProblems(mapped);
  }, []);

  useEffect(() => {
    ensureIdeMonacoLibs();
    const sub = monaco.editor.onDidChangeMarkers(() => {
      syncMarkers();
    });
    syncMarkers();
    return () => sub.dispose();
  }, [syncMarkers]);

  const runFile = useCallback(
    async (targetFile: IdeFile | null) => {
      if (!targetFile) {
        showToast({ body: "No active file to run.", uniqueID: "ide-run-empty" });
        return;
      }
      if (!showTerminal) onToggleTerminal();
      setActiveTermTab("terminal");
      appendTerminal(makeLine("command", `$ run ${targetFile.path}`));
      appendOutput("info", `Running ${targetFile.path}…`);
      appendHistory(`Ran ${targetFile.name}`);

      const lang = languageForPath(targetFile.path);
      if (lang === "json") {
        try {
          const parsed = JSON.parse(targetFile.content) as unknown;
          const summary = Array.isArray(parsed)
            ? `Valid JSON array (${parsed.length} items)`
            : typeof parsed === "object" && parsed !== null
              ? `Valid JSON object (${Object.keys(parsed).length} keys: ${Object.keys(parsed).join(", ")})`
              : `Valid JSON value (${typeof parsed})`;
          appendTerminal(makeLine("success", summary));
          appendOutput("success", `${targetFile.path}: ${summary}`);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          appendTerminal(makeLine("stderr", `JSON syntax error: ${msg}`));
          appendOutput("stderr", `${targetFile.path}: ${msg}`);
        }
        return;
      }

      if (lang === "markdown") {
        const headings = (targetFile.content.match(/^#{1,6}\s+.+$/gm) ?? []).length;
        const words = targetFile.content.trim().split(/\s+/).filter(Boolean).length;
        const msg = `Markdown preview ready: ${headings} headings, ${words} words.`;
        appendTerminal(makeLine("success", msg));
        appendOutput("info", msg);
        return;
      }

      if (lang !== "typescript" && lang !== "javascript") {
        appendTerminal(
          makeLine("info", `No local runtime for ${lang} files; syntax highlighting is active.`),
        );
        return;
      }

      try {
        let runnableJs = targetFile.content;
        if (lang === "typescript") {
          const getWorker = await monaco.typescript.getTypeScriptWorker();
          const uri = monaco.Uri.parse(`file:///${targetFile.path}`);
          const client = await getWorker(uri);
          const emit = await client.getEmitOutput(uri.toString());
          const jsFile = emit.outputFiles.find(
            (f: { name: string; text: string }) =>
              f.name.endsWith(".js") || f.name.endsWith(".mjs") || f.name.endsWith(".jsx"),
          );
          if (jsFile) {
            runnableJs = jsFile.text;
          }
        }

        // Strip module import/export wrappers so standalone scripts & snippets execute in-browser.
        const stripped = runnableJs
          .replace(/^\s*import\s+[\s\S]*?from\s+["'][^"']+["'];?\s*$/gm, "")
          .replace(/^\s*import\s+["'][^"']+["'];?\s*$/gm, "")
          .replace(/^\s*export\s+default\s+/gm, "")
          .replace(/^\s*export\s+(?=(const|let|var|function|class|async)\b)/gm, "")
          .replace(/^\s*export\s*\{[^}]*\};?\s*$/gm, "");

        const logs: IdeTerminalLine[] = [];
        const formatVal = (v: unknown) => {
          if (typeof v === "string") return v;
          try {
            return JSON.stringify(v);
          } catch {
            return String(v);
          }
        };

        const sandboxConsole = {
          log: (...args: unknown[]) => logs.push(makeLine("stdout", args.map(formatVal).join(" "))),
          info: (...args: unknown[]) => logs.push(makeLine("info", args.map(formatVal).join(" "))),
          warn: (...args: unknown[]) =>
            logs.push(makeLine("info", `[warn] ${args.map(formatVal).join(" ")}`)),
          error: (...args: unknown[]) =>
            logs.push(makeLine("stderr", args.map(formatVal).join(" "))),
        };

        const t0 = performance.now();
        const fn = new Function("console", stripped) as (c: typeof sandboxConsole) => unknown;
        const result = fn(sandboxConsole);
        const elapsed = (performance.now() - t0).toFixed(1);

        if (logs.length === 0 && result === undefined) {
          logs.push(
            makeLine(
              "info",
              "Compiled & evaluated cleanly (no console output; add console.log(...) to inspect values).",
            ),
          );
        } else if (result !== undefined) {
          logs.push(makeLine("stdout", `=> ${formatVal(result)}`));
        }
        logs.push(makeLine("success", `Done in ${elapsed}ms.`));
        appendTerminal(...logs);
        appendOutput("success", `Executed ${targetFile.path} in ${elapsed}ms.`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        appendTerminal(makeLine("stderr", `Runtime error: ${msg}`));
        appendOutput("stderr", `Run failed for ${targetFile.path}: ${msg}`);
      }
    },
    [appendHistory, appendOutput, appendTerminal, onToggleTerminal, showTerminal, showToast],
  );

  const downloadActiveFile = useCallback(() => {
    if (!activeFile) return;
    const blob = new Blob([activeFile.content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = activeFile.name;
    a.click();
    URL.revokeObjectURL(url);
    appendOutput("info", `Downloaded ${activeFile.name}`);
    showToast({ body: `Downloaded ${activeFile.name}`, uniqueID: "ide-download" });
  }, [activeFile, appendOutput, showToast]);

  const handleAction = useCallback(
    (actionId: string) => {
      const editor = editorRef.current;
      switch (actionId) {
        case "new-file": {
          setNewFileError(null);
          setNewFilePath("src/utils/helper.ts");
          setNewFileDialogOpen(true);
          return;
        }
        case "save": {
          if (!activeFile) return;
          onSaveFile(activeFile.path);
          appendHistory(`Saved ${activeFile.name}`);
          appendOutput("success", `Saved ${activeFile.path}`);
          showToast({ body: `Saved ${activeFile.name}`, uniqueID: "ide-save" });
          return;
        }
        case "save-all": {
          onSaveAllFiles();
          appendHistory("Saved all files");
          appendOutput("success", "Saved all modified files.");
          showToast({ body: "All workspace files saved", uniqueID: "ide-save-all" });
          return;
        }
        case "download-file": {
          downloadActiveFile();
          return;
        }
        case "close-editor": {
          if (activeFile) onCloseTab(activeFile.path);
          return;
        }
        case "close-others": {
          if (activeFile) onCloseOtherTabs(activeFile.path);
          return;
        }
        case "next-tab": {
          if (openTabPaths.length < 2 || !activeFilePath) return;
          const idx = openTabPaths.indexOf(activeFilePath);
          const nextPath = openTabPaths[(idx + 1) % openTabPaths.length];
          if (nextPath) onSelectFile(nextPath);
          return;
        }
        case "prev-tab": {
          if (openTabPaths.length < 2 || !activeFilePath) return;
          const idx = openTabPaths.indexOf(activeFilePath);
          const prevPath = openTabPaths[(idx - 1 + openTabPaths.length) % openTabPaths.length];
          if (prevPath) onSelectFile(prevPath);
          return;
        }
        case "undo": {
          editor?.focus();
          editor?.trigger("ide-menu", "undo", null);
          return;
        }
        case "redo": {
          editor?.focus();
          editor?.trigger("ide-menu", "redo", null);
          return;
        }
        case "find": {
          editor?.focus();
          void editor?.getAction("actions.find")?.run();
          return;
        }
        case "format": {
          if (!editor) return;
          editor.focus();
          void editor
            .getAction("editor.action.formatDocument")
            ?.run()
            .then(() => {
              if (activeFile) {
                appendHistory(`Formatted ${activeFile.name}`);
                appendOutput("info", `Formatted ${activeFile.path}`);
              }
              showToast({ body: "Document formatted", uniqueID: "ide-format" });
            });
          return;
        }
        case "go-to-definition": {
          editor?.focus();
          void editor?.getAction("editor.action.revealDefinition")?.run();
          return;
        }
        case "find-references": {
          editor?.focus();
          void editor?.getAction("editor.action.referenceSearch.trigger")?.run();
          return;
        }
        case "run-active": {
          void runFile(activeFile);
          return;
        }
        case "toggle-explorer": {
          onToggleExplorer();
          return;
        }
        case "toggle-inspector": {
          onToggleInspector();
          return;
        }
        case "toggle-terminal": {
          onToggleTerminal();
          return;
        }
        case "toggle-zen": {
          onToggleZen();
          return;
        }
        case "reset-workspace": {
          onResetWorkspace();
          appendOutput("info", "Workspace reset to default Astryx demo files.");
          appendHistory("Reset demo workspace");
          showToast({ body: "Demo workspace reset", uniqueID: "ide-reset" });
          return;
        }
        case "terminal-help": {
          if (!showTerminal) onToggleTerminal();
          setActiveTermTab("terminal");
          appendTerminal(
            makeLine(
              "info",
              "Commands: help, ls, cat <path>, open <path>, new <path>, run [path], status, pwd, echo <text>, clear",
            ),
          );
          return;
        }
        case "about-ide": {
          showToast({
            body: "Harsha IDE — Astryx Shell Nav + Monaco TypeScript Editor",
            uniqueID: "ide-about",
          });
          return;
        }
      }
    },
    [
      activeFile,
      activeFilePath,
      appendHistory,
      appendOutput,
      appendTerminal,
      downloadActiveFile,
      onCloseOtherTabs,
      onCloseTab,
      onResetWorkspace,
      onSaveAllFiles,
      onSaveFile,
      onSelectFile,
      onToggleExplorer,
      onToggleInspector,
      onToggleTerminal,
      onToggleZen,
      openTabPaths,
      runFile,
      showTerminal,
      showToast,
    ],
  );

  const openFileWithHistory = useCallback(
    (path: string) => {
      onSelectFile(path);
      appendHistory(`Opened ${path}`);
    },
    [appendHistory, onSelectFile],
  );

  useImperativeHandle(
    ref,
    () => ({
      handleAction,
      openFile: openFileWithHistory,
    }),
    [handleAction, openFileWithHistory],
  );

  useHotkeys([
    { keys: "mod+s", onPress: () => handleAction("save"), allowInInputs: true },
    { keys: "mod+shift+s", onPress: () => handleAction("save-all"), allowInInputs: true },
    { keys: "alt+n", onPress: () => handleAction("new-file"), allowInInputs: true },
    { keys: "alt+w", onPress: () => handleAction("close-editor"), allowInInputs: true },
    { keys: "alt+e", onPress: () => handleAction("toggle-explorer"), allowInInputs: true },
    { keys: "alt+i", onPress: () => handleAction("toggle-inspector"), allowInInputs: true },
    { keys: "alt+z", onPress: () => handleAction("toggle-zen"), allowInInputs: true },
    { keys: "ctrl+`", onPress: () => handleAction("toggle-terminal"), allowInInputs: true },
  ]);

  const actionsRef = useRef({ handleAction });
  actionsRef.current = { handleAction };

  const handleMount: OnMount = (editor, monacoInstance) => {
    editorRef.current = editor;
    editor.addCommand(monacoInstance.KeyMod.CtrlCmd | monacoInstance.KeyCode.KeyS, () => {
      actionsRef.current.handleAction("save");
    });
    editor.addCommand(monacoInstance.KeyMod.CtrlCmd | monacoInstance.KeyCode.Enter, () => {
      actionsRef.current.handleAction("run-active");
    });
    editor.onDidChangeCursorPosition((event) => {
      setCursor({ line: event.position.lineNumber, column: event.position.column });
    });
    syncMarkers();
  };

  const handleSelectProblem = (problem: IdeProblem) => {
    const matched = files.find((f) => f.path === problem.filePath);
    if (matched) {
      openFileWithHistory(matched.path);
    }
    requestAnimationFrame(() => {
      const ed = editorRef.current;
      if (!ed) return;
      ed.revealPositionInCenter({ lineNumber: problem.line, column: problem.column });
      ed.setPosition({ lineNumber: problem.line, column: problem.column });
      ed.focus();
    });
  };

  const handleRunCommand = (rawCommand: string) => {
    const parts = rawCommand.trim().split(/\s+/);
    const cmd = (parts[0] ?? "").toLowerCase();
    const arg = parts.slice(1).join(" ");

    if (cmd === "clear") {
      setTerminalLines([]);
      return;
    }

    appendTerminal(makeLine("command", `$ ${rawCommand}`));

    if (cmd === "help") {
      appendTerminal(
        makeLine(
          "info",
          "Available commands: help, ls, cat <path>, open <path>, new <path>, run [path], status, pwd, echo <text>, clear",
        ),
      );
      return;
    }

    if (cmd === "pwd") {
      appendTerminal(makeLine("stdout", "/workspace/harsha-ide"));
      return;
    }

    if (cmd === "echo") {
      appendTerminal(makeLine("stdout", arg));
      return;
    }

    if (cmd === "ls") {
      const prefix = normalizeWorkspacePath(arg);
      const list = files
        .filter((f) => !prefix || f.path.startsWith(prefix))
        .map((f) => `${f.content !== f.savedContent ? "* " : "  "}${f.path}`)
        .join("\n");
      appendTerminal(makeLine("stdout", list || "(no matching files)"));
      return;
    }

    if (cmd === "cat") {
      const normalized = normalizeWorkspacePath(arg);
      const found = files.find((f) => f.path === normalized || f.name === normalized);
      if (!found) {
        appendTerminal(makeLine("stderr", `cat: ${arg || "<missing path>"}: No such file`));
        return;
      }
      appendTerminal(makeLine("stdout", found.content));
      return;
    }

    if (cmd === "open") {
      const normalized = normalizeWorkspacePath(arg);
      const found = files.find((f) => f.path === normalized || f.name === normalized);
      if (!found) {
        appendTerminal(makeLine("stderr", `open: ${arg || "<missing path>"}: No such file`));
        return;
      }
      openFileWithHistory(found.path);
      appendTerminal(makeLine("success", `Opened ${found.path}`));
      return;
    }

    if (cmd === "new") {
      const res = onCreateFile(arg);
      if (!res.ok) {
        appendTerminal(makeLine("stderr", res.error ?? "Could not create file"));
      } else {
        appendTerminal(makeLine("success", `Created ${normalizeWorkspacePath(arg)}`));
        appendHistory(`Created ${normalizeWorkspacePath(arg)}`);
      }
      return;
    }

    if (cmd === "status") {
      const dirtyPaths = files
        .filter((f) => f.content !== f.savedContent)
        .map((f) => f.path)
        .join(", ");
      appendTerminal(
        makeLine(
          "info",
          `Files: ${files.length} | Open tabs: ${openTabPaths.length} | Modified: ${dirtyCount}${dirtyPaths ? ` (${dirtyPaths})` : ""} | Problems: ${problems.length}`,
        ),
      );
      return;
    }

    if (cmd === "run") {
      const normalized = normalizeWorkspacePath(arg);
      const target = arg
        ? (files.find((f) => f.path === normalized || f.name === normalized) ?? null)
        : activeFile;
      if (!target) {
        appendTerminal(makeLine("stderr", `run: ${arg || "no active file"}: File not found`));
        return;
      }
      void runFile(target);
      return;
    }

    appendTerminal(
      makeLine("stderr", `Unknown command: '${cmd}'. Type 'help' for built-in commands.`),
    );
  };

  const handleConfirmNewFile = () => {
    const res = onCreateFile(newFilePath);
    if (!res.ok) {
      setNewFileError(res.error ?? "Invalid file path");
      return;
    }
    const normalized = normalizeWorkspacePath(newFilePath);
    setNewFileDialogOpen(false);
    appendHistory(`Created ${normalized}`);
    appendOutput("success", `Created ${normalized}`);
  };

  return (
    <>
      <Layout
        height="fill"
        content={
          <LayoutContent role="main" padding={0}>
            <VisuallyHidden as="h1">Code editor</VisuallyHidden>
            <Layout
              height="fill"
              content={
                <LayoutContent padding={0}>
                  <Stack direction="vertical" xstyle={styles.contentFill}>
                    {/* Open Editor Tabs */}
                    <div {...stylex.props(styles.tabStrip)}>
                      <div role="tablist" {...stylex.props(styles.tabScroll)}>
                        {openTabs.map((tab) => {
                          const selected = tab.path === activeFilePath;
                          const dirty = tab.content !== tab.savedContent;
                          return (
                            <div
                              key={tab.path}
                              role="tab"
                              aria-selected={selected}
                              {...stylex.props(
                                styles.tabButton,
                                selected && styles.tabButtonActive,
                              )}
                              onClick={() => openFileWithHistory(tab.path)}
                              onAuxClick={(e) => {
                                if (e.button === 1) onCloseTab(tab.path);
                              }}
                              title={tab.path}
                            >
                              <Icon icon={DocumentTextIcon} size="xsm" />
                              <span>{tab.name}</span>
                              {dirty ? <span>•</span> : null}
                              <button
                                type="button"
                                aria-label={`Close ${tab.name}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onCloseTab(tab.path);
                                }}
                                {...stylex.props(styles.tabClose)}
                              >
                                <Icon icon={XMarkIcon} size="xsm" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                      <div {...stylex.props(styles.tabStatus)}>
                        {activeFile ? (
                          <Badge
                            label={
                              activeFile.content !== activeFile.savedContent ? "Modified" : "Saved"
                            }
                            variant={
                              activeFile.content !== activeFile.savedContent ? "warning" : "neutral"
                            }
                          />
                        ) : null}
                        <Button
                          label="Format"
                          size="sm"
                          variant="ghost"
                          onClick={() => handleAction("format")}
                        />
                        <Button
                          label="Save"
                          size="sm"
                          variant="secondary"
                          onClick={() => handleAction("save")}
                        />
                      </div>
                    </div>

                    {/* Breadcrumb & Cursor Status */}
                    {activeFile ? (
                      <div {...stylex.props(styles.breadcrumbBar)}>
                        <Text type="supporting" color="secondary" maxLines={1}>
                          {activeFile.path}
                        </Text>
                        <Text type="supporting" color="secondary" maxLines={1}>
                          Ln {cursor.line}, Col {cursor.column} ·{" "}
                          {activeMetrics?.languageLabel ?? "Text"}
                        </Text>
                      </div>
                    ) : null}

                    {/* Monaco Editor */}
                    <div {...stylex.props(styles.editorArea)}>
                      {activeFile ? (
                        <Editor
                          height="100%"
                          width="100%"
                          path={`file:///${activeFile.path}`}
                          language={languageForPath(activeFile.path)}
                          value={activeFile.content}
                          theme={dark ? "tester-dark" : "tester-light"}
                          onMount={handleMount}
                          onChange={(value) => {
                            if (typeof value === "string") {
                              onUpdateFileContent(activeFile.path, value);
                            }
                          }}
                          options={{
                            automaticLayout: true,
                            fontSize: 13,
                            tabSize: editorPrefs.tabSize,
                            wordWrap: editorPrefs.wordWrap ? "on" : "off",
                            lineNumbers: editorPrefs.lineNumbers ? "on" : "off",
                            minimap: { enabled: editorPrefs.minimap },
                            formatOnPaste: editorPrefs.formatOnPaste,
                            scrollBeyondLastLine: false,
                            smoothScrolling: true,
                            padding: { top: 10, bottom: 10 },
                            fontFamily: "var(--font-mono)",
                            fontLigatures: true,
                          }}
                        />
                      ) : (
                        <div {...stylex.props(styles.emptyEditor)}>
                          <Heading level={3}>No file open</Heading>
                          <Text color="secondary">
                            Select a file from the Explorer or create a new file to start editing.
                          </Text>
                          <Button
                            label="New File"
                            variant="primary"
                            onClick={() => handleAction("new-file")}
                          />
                        </div>
                      )}
                    </div>

                    {/* Resizable Bottom Terminal / Problems / Output / Debug */}
                    {showTerminal ? (
                      <>
                        <ResizeHandle
                          direction="vertical"
                          hasDivider
                          isReversed
                          isAlwaysVisible={false}
                          resizable={bottomPanel.props}
                          label="Resize terminal"
                        />
                        {!bottomPanel.isCollapsed ? (
                          <Stack
                            direction="vertical"
                            height={bottomPanel.size}
                            xstyle={styles.terminalPanel}
                          >
                            <IdeBottomPanel
                              activeTab={activeTermTab}
                              onTabChange={setActiveTermTab}
                              terminalLines={terminalLines}
                              outputLines={outputLines}
                              problems={problems}
                              activeFile={activeFile}
                              activeMetrics={activeMetrics}
                              cursor={cursor}
                              dirtyCount={dirtyCount}
                              openTabsCount={openTabs.length}
                              onRunCommand={handleRunCommand}
                              onClearTerminal={() => setTerminalLines([])}
                              onClearOutput={() => setOutputLines([])}
                              onSelectProblem={handleSelectProblem}
                              onRunActiveFile={() => handleAction("run-active")}
                            />
                          </Stack>
                        ) : null}
                      </>
                    ) : null}
                  </Stack>
                </LayoutContent>
              }
              end={
                isMobile || !showInspector ? undefined : (
                  <>
                    <ResizeHandle
                      direction="horizontal"
                      hasDivider
                      isAlwaysVisible={false}
                      isReversed
                      resizable={endPanel.props}
                      label="Resize properties panel"
                    />
                    {!endPanel.isCollapsed ? (
                      <LayoutPanel width={endPanel.size} hasDivider={false} padding={0}>
                        <Stack direction="vertical" xstyle={styles.propertiesPanel} gap={3}>
                          <SegmentedControl
                            value={activePropertiesTab}
                            onChange={(val) =>
                              setActivePropertiesTab(val as "properties" | "history")
                            }
                            label="Inspector view"
                            size="sm"
                            layout="fill"
                          >
                            <SegmentedControlItem value="properties" label="Properties" />
                            <SegmentedControlItem value="history" label="History" />
                          </SegmentedControl>

                          <div {...stylex.props(styles.propertiesContent)}>
                            {activePropertiesTab === "properties" ? (
                              <Stack direction="vertical" gap={3} xstyle={styles.contentFill}>
                                <Stack direction="vertical" gap={1}>
                                  <Heading level={4}>
                                    {activeFile ? activeFile.name : "Workspace"}
                                  </Heading>
                                  <Text type="supporting" color="secondary" maxLines={1}>
                                    {activeFile ? activeFile.path : "No active buffer"}
                                  </Text>
                                </Stack>

                                {activeFile && activeMetrics ? (
                                  <MetadataList xstyle={styles.metadataCompact}>
                                    <MetadataListItem label="Type">
                                      {activeMetrics.typeLabel}
                                    </MetadataListItem>
                                    <MetadataListItem label="Language">
                                      {activeMetrics.languageLabel}
                                    </MetadataListItem>
                                    <MetadataListItem label="Lines">
                                      {String(activeMetrics.lines)}
                                    </MetadataListItem>
                                    <MetadataListItem label="Size">
                                      {activeMetrics.sizeLabel}
                                    </MetadataListItem>
                                    <MetadataListItem label="Cursor">
                                      Ln {cursor.line}, Col {cursor.column}
                                    </MetadataListItem>
                                    <MetadataListItem label="Imports">
                                      {String(activeMetrics.importsCount)}
                                    </MetadataListItem>
                                    <MetadataListItem label="Exports">
                                      {String(activeMetrics.exportsCount)}
                                    </MetadataListItem>
                                    <MetadataListItem label="Hooks">
                                      {activeMetrics.hooksSummary}
                                    </MetadataListItem>
                                    <MetadataListItem label="Modified">
                                      {activeFile.lastModified}
                                    </MetadataListItem>
                                  </MetadataList>
                                ) : null}

                                <Stack direction="vertical" gap={2} xstyle={styles.propertyActions}>
                                  <Button
                                    label="Format Document"
                                    size="sm"
                                    variant="secondary"
                                    onClick={() => handleAction("format")}
                                  />
                                  <Button
                                    label="Go to Definition"
                                    size="sm"
                                    variant="secondary"
                                    onClick={() => handleAction("go-to-definition")}
                                  />
                                  <Button
                                    label="Find References"
                                    size="sm"
                                    variant="secondary"
                                    onClick={() => handleAction("find-references")}
                                  />
                                  <Button
                                    label="Download File"
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => handleAction("download-file")}
                                  />
                                </Stack>
                              </Stack>
                            ) : (
                              <List density="compact" edge="flush">
                                {history.map((item) => (
                                  <ListItem
                                    key={item.id}
                                    label={item.label}
                                    endContent={
                                      <Text type="supporting" color="secondary" maxLines={1}>
                                        {item.time}
                                      </Text>
                                    }
                                    startContent={
                                      <Icon icon={ClockIcon} size="xsm" color="secondary" />
                                    }
                                  />
                                ))}
                              </List>
                            )}
                          </div>
                        </Stack>
                      </LayoutPanel>
                    ) : null}
                  </>
                )
              }
            />
          </LayoutContent>
        }
      />

      <Dialog
        isOpen={newFileDialogOpen}
        onOpenChange={setNewFileDialogOpen}
        purpose="form"
        width={420}
      >
        <div {...stylex.props(styles.dialogBody)}>
          <DialogHeader
            title="New File"
            onOpenChange={(open) => {
              if (!open) setNewFileDialogOpen(false);
            }}
          />
          <TextInput
            label="File path"
            value={newFilePath}
            onChange={(val) => {
              setNewFilePath(val);
              setNewFileError(null);
            }}
            onEnter={handleConfirmNewFile}
            placeholder="src/utils/helper.ts"
            hasAutoFocus
            status={newFileError ? { type: "error", message: newFileError } : undefined}
          />
          <div {...stylex.props(styles.dialogActions)}>
            <Button
              label="Cancel"
              variant="ghost"
              size="sm"
              onClick={() => setNewFileDialogOpen(false)}
            />
            <Button
              label="Create File"
              variant="primary"
              size="sm"
              onClick={handleConfirmNewFile}
            />
          </div>
        </div>
      </Dialog>
    </>
  );
}
