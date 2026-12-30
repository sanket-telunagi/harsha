import Editor, { type OnMount } from "@monaco-editor/react";
import { Clock, FileText, X } from "lucide-react";
import type * as monacoNs from "monaco-editor";
import {
  type PointerEvent as ReactPointerEvent,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Label } from "@/components/ui/input";
import { toast } from "@/components/ui/sonner";
import { monaco } from "@/features/databases/monaco-setup";
import { useEditorPreferences } from "@/lib/editor-settings";
import { useDarkMode } from "@/lib/use-dark-mode";
import { cn } from "@/lib/utils";
import type { IdePreviewStatus, IdeProjectSummary, IdeTaskName, IdeTaskResult } from "./api";
import { IdePreviewPanel } from "./ide-preview";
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
    declare module "@harsha/plugin-sdk" {
      export interface PluginApiClient {
        baseUrl: string;
        request<T = unknown>(path: string, init?: RequestInit): Promise<T>;
        get<T = unknown>(path: string): Promise<T>;
        post<T = unknown>(path: string, body?: unknown): Promise<T>;
        put<T = unknown>(path: string, body?: unknown): Promise<T>;
        patch<T = unknown>(path: string, body?: unknown): Promise<T>;
        del<T = unknown>(path: string): Promise<T>;
      }
      export function useHarshaPlugin(): {
        plugin: { id: string; name: string; version: string; description: string };
        api: PluginApiClient;
        toast: { success(m: string): void; error(m: string): void; info(m: string): void };
      };
      export function createPluginApi(pluginId: string): PluginApiClient;
      export function PluginHeader(props: { title: string; subtitle?: string; right?: any }): any;
      export function PluginCard(props: { title?: string; children?: any; className?: string }): any;
      export function PluginButton(props: any): any;
      export function PluginBadge(props: { children?: any }): any;
    }`,
    "file:///node_modules/@types/harsha-ide-ambient/index.d.ts",
  );
}

export interface IdeWorkspaceHandle {
  handleAction: (actionId: string) => void;
  openFile: (path: string) => void;
}

export interface IdeWorkspaceProps {
  ref?: Ref<IdeWorkspaceHandle>;
  project: IdeProjectSummary;
  preview: IdePreviewStatus;
  shellAllowed: boolean;
  previewBusy: boolean;
  files: IdeFile[];
  openTabPaths: string[];
  activeFilePath: string | null;
  showInspector: boolean;
  showTerminal: boolean;
  onSelectFile: (path: string) => void;
  onCloseTab: (path: string) => void;
  onCloseOtherTabs: (path: string) => void;
  onUpdateFileContent: (path: string, content: string) => void;
  onSaveFile: (path: string) => Promise<void> | void;
  onSaveAllFiles: () => Promise<void> | void;
  onCreateFile: (
    path: string,
  ) => Promise<{ ok: boolean; error?: string }> | { ok: boolean; error?: string };
  onDeleteFile: (path: string) => Promise<void> | void;
  onRefreshWorkspace: () => Promise<void> | void;
  onRunTask: (
    task: IdeTaskName,
    options?: { filePath?: string; args?: string[]; command?: string },
  ) => Promise<IdeTaskResult>;
  onRefreshPreview: () => Promise<void>;
  onStopPreview: () => Promise<void>;
  onDeployPlugin: () => Promise<void>;
  onToggleExplorer: () => void;
  onToggleInspector: () => void;
  onToggleTerminal: () => void;
  onToggleZen: () => void;
}

type MonacoEditorInstance = Parameters<OnMount>[0];

function useIsMobile() {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 768px)").matches : false,
  );
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 768px)");
    const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    setIsMobile(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return isMobile;
}

function usePointerResize({
  defaultSize,
  minSize,
  maxSize,
  axis,
}: {
  defaultSize: number;
  minSize: number;
  maxSize: number;
  axis: "horizontal" | "vertical";
}) {
  const [size, setSize] = useState(defaultSize);
  const onPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      const startPos = axis === "horizontal" ? e.clientX : e.clientY;
      const startSize = size;
      const handleMove = (ev: PointerEvent) => {
        const current = axis === "horizontal" ? ev.clientX : ev.clientY;
        const delta = startPos - current;
        setSize(Math.min(maxSize, Math.max(minSize, startSize + delta)));
      };
      const handleUp = () => {
        window.removeEventListener("pointermove", handleMove);
        window.removeEventListener("pointerup", handleUp);
      };
      window.addEventListener("pointermove", handleMove);
      window.addEventListener("pointerup", handleUp);
    },
    [axis, maxSize, minSize, size],
  );
  return { size, onPointerDown };
}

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
  project,
  preview,
  shellAllowed,
  previewBusy,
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
  onDeleteFile,
  onRefreshWorkspace,
  onRunTask,
  onRefreshPreview,
  onStopPreview,
  onDeployPlugin,
  onToggleExplorer,
  onToggleInspector,
  onToggleTerminal,
  onToggleZen,
}: IdeWorkspaceProps) {
  const dark = useDarkMode();
  const { preferences: editorPrefs } = useEditorPreferences();
  const isMobile = useIsMobile();

  const editorRef = useRef<MonacoEditorInstance | null>(null);
  const [activeTermTab, setActiveTermTab] = useState<BottomPanelTab>("terminal");
  const [activePropertiesTab, setActivePropertiesTab] = useState<
    "preview" | "properties" | "history"
  >("preview");
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const [problems, setProblems] = useState<IdeProblem[]>([]);
  const [history, setHistory] = useState<IdeHistoryEntry[]>([
    { id: "init-1", label: `Opened ${project.slug}`, time: "Session start" },
  ]);
  const [terminalLines, setTerminalLines] = useState<IdeTerminalLine[]>([
    makeLine(
      "info",
      "Harsha Private IDE Terminal ready. Type 'help' (or validate, build, run, test, test-ui, git, preview, deploy).",
    ),
  ]);
  const [outputLines, setOutputLines] = useState<IdeTerminalLine[]>([
    makeLine("info", `[${formatNowTime()}] Private workspace '${project.slug}' ready.`),
  ]);

  const [newFileDialogOpen, setNewFileDialogOpen] = useState(false);
  const [newFilePath, setNewFilePath] = useState("web/src/components/Panel.tsx");
  const [newFileError, setNewFileError] = useState<string | null>(null);

  const endPanel = usePointerResize({
    defaultSize: 480,
    minSize: 300,
    maxSize: 960,
    axis: "horizontal",
  });

  const bottomPanel = usePointerResize({
    defaultSize: 220,
    minSize: 96,
    maxSize: 480,
    axis: "vertical",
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

  const logTaskResult = useCallback(
    (res: IdeTaskResult) => {
      if (res.stdout.trim()) {
        for (const line of res.stdout.replace(/\r\n/g, "\n").split("\n")) {
          if (line.length > 0) appendTerminal(makeLine("stdout", line));
        }
      }
      if (res.stderr.trim()) {
        for (const line of res.stderr.replace(/\r\n/g, "\n").split("\n")) {
          if (line.length > 0) appendTerminal(makeLine("stderr", line));
        }
      }
      const statusKind = res.ok ? "success" : "stderr";
      const summary = `${res.task} exited with ${res.exitCode} (${res.durationMs}ms)`;
      appendTerminal(makeLine(statusKind, summary));
      appendOutput(statusKind, summary);
    },
    [appendOutput, appendTerminal],
  );

  const runFile = useCallback(
    async (targetFile: IdeFile | null) => {
      if (!targetFile) {
        toast.info("No active file to run.", { id: "ide-run-empty" });
        return;
      }
      if (!showTerminal) onToggleTerminal();
      setActiveTermTab("terminal");
      if (targetFile.content !== targetFile.savedContent) {
        await onSaveFile(targetFile.path);
      }
      appendTerminal(makeLine("command", `$ run ${targetFile.path}`));
      appendOutput("info", `Running ${targetFile.path} on server…`);
      appendHistory(`Ran ${targetFile.name}`);

      try {
        const res = await onRunTask("run-file", { filePath: targetFile.path });
        logTaskResult(res);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        appendTerminal(makeLine("stderr", `Run error: ${msg}`));
        appendOutput("stderr", `Run failed for ${targetFile.path}: ${msg}`);
      }
    },
    [
      appendHistory,
      appendOutput,
      appendTerminal,
      logTaskResult,
      onRunTask,
      onSaveFile,
      onToggleTerminal,
      showTerminal,
    ],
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
    toast.info(`Downloaded ${activeFile.name}`, { id: "ide-download" });
  }, [activeFile, appendOutput]);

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
          void Promise.resolve(onSaveFile(activeFile.path)).then(() => {
            appendHistory(`Saved ${activeFile.name}`);
            appendOutput("success", `Saved ${activeFile.path}`);
            toast.success(`Saved ${activeFile.name}`, { id: "ide-save" });
          });
          return;
        }
        case "save-all": {
          void Promise.resolve(onSaveAllFiles()).then(() => {
            appendHistory("Saved all files");
            appendOutput("success", "Saved all modified files.");
            toast.success("All workspace files saved", { id: "ide-save-all" });
          });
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
              toast.info("Document formatted", { id: "ide-format" });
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
        case "delete-file": {
          if (!activeFile) return;
          void Promise.resolve(onDeleteFile(activeFile.path)).then(() => {
            appendHistory(`Deleted ${activeFile.name}`);
            appendOutput("info", `Deleted ${activeFile.path}`);
          });
          return;
        }
        case "refresh-workspace": {
          void Promise.resolve(onRefreshWorkspace()).then(() => {
            appendOutput("info", "Reloaded workspace files from private project directory.");
          });
          return;
        }
        case "build-ui": {
          if (!showTerminal) onToggleTerminal();
          setActiveTermTab("terminal");
          appendTerminal(makeLine("command", "$ build-ui"));
          void onRunTask("build-ui")
            .then(logTaskResult)
            .catch((err) =>
              appendTerminal(makeLine("stderr", err instanceof Error ? err.message : String(err))),
            );
          return;
        }
        case "deploy-plugin": {
          void onDeployPlugin();
          return;
        }
        case "terminal-help": {
          if (!showTerminal) onToggleTerminal();
          setActiveTermTab("terminal");
          appendTerminal(
            makeLine(
              "info",
              "Commands: help, ls, cat <path>, open <path>, new <path>, rm <path>, validate, build, run [path], test, test-ui, git <cmd>, preview start|stop, deploy, status, clear",
            ),
          );
          return;
        }
        case "about-ide": {
          toast.info("Harsha IDE — Private Plugin Studio + Monaco TypeScript Editor", {
            id: "ide-about",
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
      logTaskResult,
      onCloseOtherTabs,
      onCloseTab,
      onDeleteFile,
      onDeployPlugin,
      onRefreshWorkspace,
      onRunTask,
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

  const actionsRef = useRef({ handleAction });
  actionsRef.current = { handleAction };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod && key === "s" && e.shiftKey) {
        e.preventDefault();
        actionsRef.current.handleAction("save-all");
      } else if (mod && key === "s") {
        e.preventDefault();
        actionsRef.current.handleAction("save");
      } else if (e.altKey && !mod && key === "n") {
        e.preventDefault();
        actionsRef.current.handleAction("new-file");
      } else if (e.altKey && !mod && key === "w") {
        e.preventDefault();
        actionsRef.current.handleAction("close-editor");
      } else if (e.altKey && !mod && key === "e") {
        e.preventDefault();
        actionsRef.current.handleAction("toggle-explorer");
      } else if (e.altKey && !mod && key === "i") {
        e.preventDefault();
        actionsRef.current.handleAction("toggle-inspector");
      } else if (e.altKey && !mod && key === "z") {
        e.preventDefault();
        actionsRef.current.handleAction("toggle-zen");
      } else if (e.ctrlKey && e.key === "`") {
        e.preventDefault();
        actionsRef.current.handleAction("toggle-terminal");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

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

  const handleRunCommand = async (rawCommand: string) => {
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
          "Commands: help, ls, cat <path>, open <path>, new <path>, rm <path>, validate, build, run [path], test, test-ui, git <subcmd>, preview start|stop, deploy, status, clear",
        ),
      );
      return;
    }

    if (cmd === "pwd") {
      appendTerminal(makeLine("stdout", `/users/private/ide_projects/${project.slug}`));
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
      const res = await Promise.resolve(onCreateFile(arg));
      if (!res.ok) {
        appendTerminal(makeLine("stderr", res.error ?? "Could not create file"));
      } else {
        appendTerminal(makeLine("success", `Created ${normalizeWorkspacePath(arg)}`));
        appendHistory(`Created ${normalizeWorkspacePath(arg)}`);
      }
      return;
    }

    if (cmd === "rm") {
      const normalized = normalizeWorkspacePath(arg);
      const found = files.find((f) => f.path === normalized);
      if (!found) {
        appendTerminal(makeLine("stderr", `rm: ${arg || "<missing path>"}: No such file`));
        return;
      }
      await Promise.resolve(onDeleteFile(found.path));
      appendTerminal(makeLine("success", `Deleted ${found.path}`));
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
          `Project: ${project.slug} | Files: ${files.length} | Modified: ${dirtyCount}${dirtyPaths ? ` (${dirtyPaths})` : ""} | Preview: ${preview.status} | Deployed: ${project.deployedPluginId ?? "none"}`,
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
      await runFile(target);
      return;
    }

    if (cmd === "validate" || cmd === "build" || cmd === "test" || cmd === "test-ui") {
      const taskMap = {
        validate: "validate",
        build: "build-ui",
        test: "test-backend",
        "test-ui": "test-ui",
      } as const;
      try {
        const res = await onRunTask(taskMap[cmd], { args: parts.slice(1) });
        logTaskResult(res);
      } catch (err) {
        appendTerminal(makeLine("stderr", err instanceof Error ? err.message : String(err)));
      }
      return;
    }

    if (cmd === "git") {
      try {
        const res = await onRunTask("git", { args: parts.slice(1) });
        logTaskResult(res);
      } catch (err) {
        appendTerminal(makeLine("stderr", err instanceof Error ? err.message : String(err)));
      }
      return;
    }

    if (cmd === "preview") {
      if (arg === "stop") {
        await onStopPreview();
        appendTerminal(makeLine("info", "Preview worker stopped."));
      } else {
        await onRefreshPreview();
        appendTerminal(makeLine("success", "Preview built and started."));
      }
      return;
    }

    if (cmd === "deploy") {
      await onDeployPlugin();
      appendTerminal(makeLine("success", "Deployed project as personal private plugin."));
      return;
    }

    if (shellAllowed) {
      try {
        const res = await onRunTask("shell", { command: rawCommand });
        logTaskResult(res);
      } catch (err) {
        appendTerminal(makeLine("stderr", err instanceof Error ? err.message : String(err)));
      }
      return;
    }

    appendTerminal(
      makeLine(
        "stderr",
        `Unknown command: '${cmd}'. Type 'help' for built-in commands (arbitrary shell disabled by policy).`,
      ),
    );
  };

  const handleConfirmNewFile = async () => {
    const res = await Promise.resolve(onCreateFile(newFilePath));
    if (!res.ok) {
      setNewFileError(res.error ?? "Invalid file path");
      return;
    }
    const normalized = normalizeWorkspacePath(newFilePath);
    setNewFileDialogOpen(false);
    appendHistory(`Created ${normalized}`);
    appendOutput("success", `Created ${normalized}`);
  };

  const isDirty = activeFile ? activeFile.content !== activeFile.savedContent : false;

  return (
    <>
      <main className="flex h-full min-h-0 flex-1 overflow-hidden bg-background">
        <h1 className="sr-only">Code editor</h1>

        {/* Main Editor Column */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {/* Open Editor Tabs */}
          <div className="flex min-h-[36px] shrink-0 items-center justify-between border-b border-line bg-card">
            <div role="tablist" className="flex min-w-0 flex-1 items-stretch overflow-x-auto">
              {openTabs.map((tab) => {
                const selected = tab.path === activeFilePath;
                const dirty = tab.content !== tab.savedContent;
                return (
                  <div
                    key={tab.path}
                    role="tab"
                    tabIndex={0}
                    aria-selected={selected}
                    title={tab.path}
                    onClick={() => openFileWithHistory(tab.path)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        openFileWithHistory(tab.path);
                      }
                    }}
                    onAuxClick={(e) => {
                      if (e.button === 1) onCloseTab(tab.path);
                    }}
                    className={cn(
                      "inline-flex cursor-pointer items-center gap-6 whitespace-nowrap border-r border-line px-12 py-6 text-[12px] transition-colors",
                      selected
                        ? "bg-background font-semibold text-foreground shadow-[inset_0_2px_0_0_var(--color-action)]"
                        : "bg-transparent text-secondary hover:bg-subtle hover:text-foreground",
                    )}
                  >
                    <FileText className="size-13 shrink-0" />
                    <span>{tab.name}</span>
                    {dirty ? <span className="text-amber-500">•</span> : null}
                    <button
                      type="button"
                      aria-label={`Close ${tab.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onCloseTab(tab.path);
                      }}
                      className="inline-flex size-18 cursor-pointer items-center justify-center rounded text-secondary hover:bg-subtle hover:text-foreground"
                    >
                      <X className="size-12" />
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="flex shrink-0 items-center gap-8 px-12">
              {activeFile ? (
                <Badge variant={isDirty ? "warn" : "secondary"}>
                  {isDirty ? "Modified" : "Saved"}
                </Badge>
              ) : null}
              <Button size="sm" variant="ghost" onClick={() => handleAction("format")}>
                Format
              </Button>
              <Button size="sm" variant="secondary" onClick={() => handleAction("save")}>
                Save
              </Button>
            </div>
          </div>

          {/* Breadcrumb & Cursor Status */}
          {activeFile ? (
            <div className="flex shrink-0 items-center justify-between gap-8 border-b border-line bg-card px-12 py-4 text-[12px] text-secondary">
              <span className="truncate font-mono">{activeFile.path}</span>
              <span className="shrink-0 tabular-nums">
                Ln {cursor.line}, Col {cursor.column} · {activeMetrics?.languageLabel ?? "Text"}
              </span>
            </div>
          ) : null}

          {/* Monaco Editor */}
          <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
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
              <div className="flex h-full flex-col items-center justify-center gap-12 p-24 text-center">
                <h3 className="text-[14px] font-semibold text-foreground">No file open</h3>
                <p className="max-w-[360px] text-[12px] text-secondary">
                  Select a file from the Explorer or create a new file to start editing.
                </p>
                <Button size="sm" onClick={() => handleAction("new-file")}>
                  New File
                </Button>
              </div>
            )}
          </div>

          {/* Resizable Bottom Terminal / Problems / Output / Debug */}
          {showTerminal ? (
            <>
              <div
                role="separator"
                aria-orientation="horizontal"
                aria-label="Resize terminal"
                onPointerDown={bottomPanel.onPointerDown}
                className="h-4 shrink-0 cursor-row-resize border-t border-line bg-card transition-colors hover:bg-line-strong"
              />
              <div
                className="shrink-0 overflow-hidden"
                style={{ height: bottomPanel.size }}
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
              </div>
            </>
          ) : null}
        </div>

        {/* Resizable Right Inspector */}
        {!isMobile && showInspector ? (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize properties panel"
              onPointerDown={endPanel.onPointerDown}
              className="w-4 shrink-0 cursor-col-resize border-l border-line bg-card transition-colors hover:bg-line-strong"
            />
            <aside
              className="flex h-full min-h-0 shrink-0 flex-col gap-12 overflow-hidden bg-card p-16"
              style={{ width: endPanel.size }}
            >
              <div
                role="tablist"
                aria-label="Inspector view"
                className="grid shrink-0 grid-cols-3 rounded-md border border-line bg-subtle p-2"
              >
                {(
                  [
                    ["preview", "Preview & Test"],
                    ["properties", "Properties"],
                    ["history", "History"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    role="tab"
                    aria-selected={activePropertiesTab === value}
                    onClick={() => setActivePropertiesTab(value)}
                    className={cn(
                      "cursor-pointer rounded px-8 py-4 text-[12px] font-medium transition-colors",
                      activePropertiesTab === value
                        ? "bg-background text-foreground shadow-xs"
                        : "text-secondary hover:text-foreground",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto">
                {activePropertiesTab === "preview" ? (
                  <IdePreviewPanel
                    project={project}
                    preview={preview}
                    busy={previewBusy}
                    onRefreshPreview={onRefreshPreview}
                    onStopPreview={onStopPreview}
                    onDeployPlugin={onDeployPlugin}
                    onRunTests={(kind) => onRunTask(kind)}
                  />
                ) : activePropertiesTab === "properties" ? (
                  <div className="flex h-full min-h-0 flex-col gap-12">
                    <div className="flex flex-col gap-4">
                      <h4 className="text-[13px] font-semibold text-foreground">
                        {activeFile ? activeFile.name : "Workspace"}
                      </h4>
                      <p className="truncate font-mono text-[12px] text-secondary">
                        {activeFile ? activeFile.path : "No active buffer"}
                      </p>
                    </div>

                    {activeFile && activeMetrics ? (
                      <dl className="grid grid-cols-[auto_1fr] gap-x-12 gap-y-4 text-[12px]">
                        <dt className="text-secondary">Type</dt>
                        <dd className="text-foreground">{activeMetrics.typeLabel}</dd>
                        <dt className="text-secondary">Language</dt>
                        <dd className="text-foreground">{activeMetrics.languageLabel}</dd>
                        <dt className="text-secondary">Lines</dt>
                        <dd className="tabular-nums text-foreground">{activeMetrics.lines}</dd>
                        <dt className="text-secondary">Size</dt>
                        <dd className="tabular-nums text-foreground">{activeMetrics.sizeLabel}</dd>
                        <dt className="text-secondary">Cursor</dt>
                        <dd className="tabular-nums text-foreground">
                          Ln {cursor.line}, Col {cursor.column}
                        </dd>
                        <dt className="text-secondary">Imports</dt>
                        <dd className="tabular-nums text-foreground">
                          {activeMetrics.importsCount}
                        </dd>
                        <dt className="text-secondary">Exports</dt>
                        <dd className="tabular-nums text-foreground">
                          {activeMetrics.exportsCount}
                        </dd>
                        <dt className="text-secondary">Hooks</dt>
                        <dd className="text-foreground">{activeMetrics.hooksSummary}</dd>
                        <dt className="text-secondary">Modified</dt>
                        <dd className="text-foreground">{activeFile.lastModified}</dd>
                      </dl>
                    ) : null}

                    <div className="mt-auto flex flex-col gap-8 pt-12">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => handleAction("format")}
                      >
                        Format Document
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => handleAction("go-to-definition")}
                      >
                        Go to Definition
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => handleAction("find-references")}
                      >
                        Find References
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => handleAction("download-file")}
                      >
                        Download File
                      </Button>
                    </div>
                  </div>
                ) : (
                  <ul className="flex flex-col divide-y divide-line">
                    {history.map((item) => (
                      <li
                        key={item.id}
                        className="flex items-center justify-between gap-8 py-8 text-[12px]"
                      >
                        <span className="flex min-w-0 items-center gap-8 text-foreground">
                          <Clock className="size-13 shrink-0 text-secondary" />
                          <span className="truncate">{item.label}</span>
                        </span>
                        <span className="shrink-0 tabular-nums text-[11px] text-secondary">
                          {item.time}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </aside>
          </>
        ) : null}
      </main>

      <Dialog open={newFileDialogOpen} onOpenChange={setNewFileDialogOpen}>
        <DialogContent widthClass="max-w-[420px]">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleConfirmNewFile();
            }}
            className="flex flex-col gap-12"
          >
            <DialogHeader>
              <DialogTitle>New File</DialogTitle>
            </DialogHeader>
            <div className="flex flex-col gap-6 pt-8">
              <Label htmlFor="ide-new-file-path">File path</Label>
              <Input
                id="ide-new-file-path"
                autoFocus
                value={newFilePath}
                onChange={(e) => {
                  setNewFilePath(e.target.value);
                  setNewFileError(null);
                }}
                placeholder="src/utils/helper.ts"
                aria-invalid={Boolean(newFileError)}
              />
              {newFileError ? (
                <p className="text-[12px] text-destructive">{newFileError}</p>
              ) : null}
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setNewFileDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm">
                Create File
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
