import { AlertTriangle, Info, XCircle } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { IdeFile, IdeFileMetrics, IdeProblem, IdeTerminalLine } from "./workspace-files";

export type BottomPanelTab = "terminal" | "problems" | "output" | "debug";

export interface IdeBottomPanelProps {
  activeTab: BottomPanelTab;
  onTabChange: (tab: BottomPanelTab) => void;
  terminalLines: IdeTerminalLine[];
  outputLines: IdeTerminalLine[];
  problems: IdeProblem[];
  activeFile: IdeFile | null;
  activeMetrics: IdeFileMetrics | null;
  cursor: { line: number; column: number };
  dirtyCount: number;
  openTabsCount: number;
  onRunCommand: (command: string) => void;
  onClearTerminal: () => void;
  onClearOutput: () => void;
  onSelectProblem: (problem: IdeProblem) => void;
  onRunActiveFile: () => void;
}

const LINE_COLORS: Record<IdeTerminalLine["kind"], string> = {
  command: "font-semibold text-primary",
  stdout: "text-primary",
  stderr: "text-line-error",
  info: "text-secondary",
  success: "text-emerald-600 dark:text-emerald-400",
};

export function IdeBottomPanel({
  activeTab,
  onTabChange,
  terminalLines,
  outputLines,
  problems,
  activeFile,
  activeMetrics,
  cursor,
  dirtyCount,
  openTabsCount,
  onRunCommand,
  onClearTerminal,
  onClearOutput,
  onSelectProblem,
  onRunActiveFile,
}: IdeBottomPanelProps) {
  const [commandInput, setCommandInput] = useState("");
  const [commandHistory, setCommandHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState<number>(-1);
  const bodyRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    if (activeTab === "terminal" || activeTab === "output") {
      el.scrollTop = el.scrollHeight;
    }
  }, [activeTab, terminalLines.length, outputLines.length]);

  const handleSubmit = () => {
    const trimmed = commandInput.trim();
    if (!trimmed) return;
    setCommandHistory((prev) => [trimmed, ...prev.slice(0, 49)]);
    setHistoryIndex(-1);
    setCommandInput("");
    onRunCommand(trimmed);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleSubmit();
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (commandHistory.length === 0) return;
      const next = Math.min(historyIndex + 1, commandHistory.length - 1);
      setHistoryIndex(next);
      setCommandInput(commandHistory[next] ?? "");
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (historyIndex <= 0) {
        setHistoryIndex(-1);
        setCommandInput("");
      } else {
        const next = historyIndex - 1;
        setHistoryIndex(next);
        setCommandInput(commandHistory[next] ?? "");
      }
    }
  };

  const errorCount = problems.filter((p) => p.severity === "error").length;

  const tabs: Array<{ id: BottomPanelTab; label: string }> = [
    { id: "terminal", label: "Terminal" },
    { id: "problems", label: problems.length > 0 ? `Problems (${problems.length})` : "Problems" },
    { id: "output", label: "Output" },
    { id: "debug", label: "Debug" },
  ];

  const metaItems: Array<{ label: string; value: string }> = [
    { label: "Active File", value: activeFile ? activeFile.path : "None" },
    { label: "Cursor", value: `Ln ${cursor.line}, Col ${cursor.column}` },
    { label: "Language", value: activeMetrics ? activeMetrics.languageLabel : "—" },
    { label: "Open Tabs", value: String(openTabsCount) },
    { label: "Unsaved Files", value: String(dirtyCount) },
    { label: "Diagnostics", value: String(problems.length) },
    { label: "Hooks Detected", value: activeMetrics ? activeMetrics.hooksSummary : "None" },
    {
      label: "Module State",
      value: activeFile
        ? activeFile.content !== activeFile.savedContent
          ? "Modified (Unsaved)"
          : "Clean (Saved)"
        : "Idle",
    },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col bg-field">
      <div className="flex h-32 shrink-0 items-center justify-between border-b border-line px-10">
        <div role="tablist" className="flex h-full items-center gap-12">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onTabChange(tab.id)}
                className={cn(
                  "inline-flex h-full items-center border-b-2 px-2 text-label transition-colors cursor-pointer",
                  active
                    ? "border-primary font-semibold text-primary"
                    : "border-transparent text-secondary hover:text-primary",
                )}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-6">
          {errorCount > 0 && (
            <Badge variant="bad">
              {errorCount} error{errorCount === 1 ? "" : "s"}
            </Badge>
          )}
          {activeTab === "terminal" && (
            <>
              <Button size="xs" variant="secondary" onClick={onRunActiveFile}>
                Run File
              </Button>
              <Button size="xs" variant="ghost" onClick={onClearTerminal}>
                Clear
              </Button>
            </>
          )}
          {activeTab === "output" && (
            <Button size="xs" variant="ghost" onClick={onClearOutput}>
              Clear
            </Button>
          )}
        </div>
      </div>

      <div
        ref={bodyRef}
        className="min-h-0 flex-1 overflow-y-auto px-12 py-8"
        onClick={() => {
          if (activeTab === "terminal") inputRef.current?.focus();
        }}
      >
        {activeTab === "terminal" && (
          <div className="flex flex-col gap-2 font-mono text-[12px] leading-[18px]">
            {terminalLines.map((line) => (
              <div
                key={line.id}
                className={cn("whitespace-pre-wrap break-words", LINE_COLORS[line.kind])}
              >
                {line.text}
              </div>
            ))}
            <div className="mt-4 flex items-center gap-6 font-mono text-[12px]">
              <span className="select-none font-semibold text-primary">$</span>
              <input
                ref={inputRef}
                aria-label="IDE terminal command input"
                type="text"
                value={commandInput}
                onChange={(e) => setCommandInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Type a command (help, ls, cat, run, open, status, clear)…"
                spellCheck={false}
                autoComplete="off"
                className="min-w-0 flex-1 border-0 bg-transparent font-mono text-[12px] text-primary placeholder:text-placeholder outline-none"
              />
            </div>
          </div>
        )}

        {activeTab === "problems" &&
          (problems.length === 0 ? (
            <p className="py-8 text-caption text-secondary">
              No problems have been detected in the workspace.
            </p>
          ) : (
            <div className="flex flex-col">
              {problems.map((problem, idx) => (
                <button
                  key={`${problem.filePath}:${problem.line}:${problem.column}:${idx}`}
                  type="button"
                  onClick={() => onSelectProblem(problem)}
                  className="flex items-center gap-8 rounded-md px-6 py-4 text-left text-caption hover:bg-subtle cursor-pointer"
                >
                  {problem.severity === "error" ? (
                    <XCircle className="size-13 shrink-0 text-line-error" />
                  ) : problem.severity === "warning" ? (
                    <AlertTriangle className="size-13 shrink-0 text-amber-500" />
                  ) : (
                    <Info className="size-13 shrink-0 text-secondary" />
                  )}
                  <span className="min-w-0 flex-1 truncate text-primary">{problem.message}</span>
                  <span className="shrink-0 font-mono text-[11px] text-secondary tabular-nums">
                    {problem.filePath}:{problem.line}:{problem.column}
                  </span>
                </button>
              ))}
            </div>
          ))}

        {activeTab === "output" &&
          (outputLines.length === 0 ? (
            <p className="py-8 text-caption text-secondary">No IDE output logged yet.</p>
          ) : (
            <div className="flex flex-col gap-2 font-mono text-[12px] leading-[18px]">
              {outputLines.map((line) => (
                <div
                  key={line.id}
                  className={cn("whitespace-pre-wrap break-words", LINE_COLORS[line.kind])}
                >
                  {line.text}
                </div>
              ))}
            </div>
          ))}

        {activeTab === "debug" && (
          <dl className="grid grid-cols-2 gap-x-20 gap-y-8 sm:grid-cols-4">
            {metaItems.map((item) => (
              <div key={item.label} className="min-w-0">
                <dt className="text-eyebrow uppercase tracking-[0.05em] text-secondary">
                  {item.label}
                </dt>
                <dd className="mt-2 truncate font-mono text-[12px] text-primary tabular-nums">
                  {item.value}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </div>
  );
}
