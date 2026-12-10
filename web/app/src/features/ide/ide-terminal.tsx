import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Icon } from "@astryxdesign/core/Icon";
import { Stack, StackItem } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import { MetadataList, MetadataListItem } from "@astryxdesign/core/MetadataList";
import { Tab, TabList } from "@astryxdesign/core/TabList";
import { Text } from "@astryxdesign/core/Text";
import { colorVars, spacingVars } from "@astryxdesign/core/theme/tokens.stylex";
import {
  ExclamationTriangleIcon,
  InformationCircleIcon,
  XCircleIcon,
} from "@heroicons/react/24/outline";
import * as stylex from "@stylexjs/stylex";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import type { IdeFile, IdeFileMetrics, IdeProblem, IdeTerminalLine } from "./workspace-files";

export type BottomPanelTab = "terminal" | "problems" | "output" | "debug";

const styles = stylex.create({
  root: {
    display: "flex",
    flexDirection: "column",
    height: "100%",
    minHeight: 0,
    backgroundColor: colorVars["--color-background-surface"],
  },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    paddingInlineEnd: spacingVars["--spacing-3"],
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: colorVars["--color-border"],
    flexShrink: 0,
  },
  headerActions: {
    display: "flex",
    alignItems: "center",
    gap: spacingVars["--spacing-2"],
  },
  body: {
    flex: 1,
    minHeight: 0,
    overflowY: "auto",
    paddingBlock: spacingVars["--spacing-2"],
    paddingInline: spacingVars["--spacing-3"],
  },
  terminalLog: {
    display: "flex",
    flexDirection: "column",
    gap: "2px",
    fontFamily: "var(--font-family-code)",
    fontSize: "12px",
    lineHeight: 1.5,
  },
  terminalPromptRow: {
    display: "flex",
    alignItems: "center",
    gap: spacingVars["--spacing-2"],
    marginTop: spacingVars["--spacing-1"],
    fontFamily: "var(--font-family-code)",
    fontSize: "12px",
  },
  promptSymbol: {
    color: colorVars["--color-text-accent"],
    fontWeight: 600,
    userSelect: "none",
  },
  promptInput: {
    flex: 1,
    minWidth: 0,
    backgroundColor: "transparent",
    borderWidth: 0,
    outline: "none",
    color: colorVars["--color-text-primary"],
    fontFamily: "var(--font-family-code)",
    fontSize: "12px",
  },
  lineCommand: {
    color: colorVars["--color-text-primary"],
    fontWeight: 600,
  },
  lineStdout: {
    color: colorVars["--color-text-primary"],
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
  },
  lineStderr: {
    color: colorVars["--color-text-error"],
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
  },
  lineInfo: {
    color: colorVars["--color-text-secondary"],
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
  },
  lineSuccess: {
    color: colorVars["--color-text-success"],
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
  },
  emptyState: {
    paddingBlock: spacingVars["--spacing-3"],
  },
});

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

  const lineStyleFor = (kind: IdeTerminalLine["kind"]) => {
    switch (kind) {
      case "command":
        return styles.lineCommand;
      case "stderr":
        return styles.lineStderr;
      case "info":
        return styles.lineInfo;
      case "success":
        return styles.lineSuccess;
      default:
        return styles.lineStdout;
    }
  };

  const errorCount = problems.filter((p) => p.severity === "error").length;

  return (
    <div {...stylex.props(styles.root)}>
      <div {...stylex.props(styles.header)}>
        <TabList
          value={activeTab}
          onChange={(val) => onTabChange(val as BottomPanelTab)}
          size="sm"
          hasDivider={false}
        >
          <Tab label="Terminal" value="terminal" />
          <Tab
            label={problems.length > 0 ? `Problems (${problems.length})` : "Problems"}
            value="problems"
          />
          <Tab label="Output" value="output" />
          <Tab label="Debug" value="debug" />
        </TabList>

        <div {...stylex.props(styles.headerActions)}>
          {errorCount > 0 ? (
            <Badge label={`${errorCount} error${errorCount === 1 ? "" : "s"}`} variant="error" />
          ) : null}
          {activeTab === "terminal" ? (
            <>
              <Button label="Run File" size="sm" variant="secondary" onClick={onRunActiveFile} />
              <Button label="Clear" size="sm" variant="ghost" onClick={onClearTerminal} />
            </>
          ) : null}
          {activeTab === "output" ? (
            <Button label="Clear" size="sm" variant="ghost" onClick={onClearOutput} />
          ) : null}
        </div>
      </div>

      <div
        ref={bodyRef}
        {...stylex.props(styles.body)}
        onClick={() => {
          if (activeTab === "terminal") {
            inputRef.current?.focus();
          }
        }}
      >
        {activeTab === "terminal" ? (
          <div {...stylex.props(styles.terminalLog)}>
            {terminalLines.map((line) => (
              <div key={line.id} {...stylex.props(lineStyleFor(line.kind))}>
                {line.text}
              </div>
            ))}
            <div {...stylex.props(styles.terminalPromptRow)}>
              <span {...stylex.props(styles.promptSymbol)}>$</span>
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
                {...stylex.props(styles.promptInput)}
              />
            </div>
          </div>
        ) : null}

        {activeTab === "problems" ? (
          problems.length === 0 ? (
            <div {...stylex.props(styles.emptyState)}>
              <Text type="supporting" color="secondary">
                No problems have been detected in the workspace.
              </Text>
            </div>
          ) : (
            <List density="compact" edge="flush">
              {problems.map((problem, idx) => {
                const icon =
                  problem.severity === "error"
                    ? XCircleIcon
                    : problem.severity === "warning"
                      ? ExclamationTriangleIcon
                      : InformationCircleIcon;
                const color =
                  problem.severity === "error"
                    ? "error"
                    : problem.severity === "warning"
                      ? "warning"
                      : "secondary";
                return (
                  <ListItem
                    key={`${problem.filePath}:${problem.line}:${problem.column}:${idx}`}
                    label={problem.message}
                    startContent={<Icon icon={icon} size="xsm" color={color} />}
                    endContent={
                      <Text type="supporting" color="secondary" maxLines={1}>
                        {problem.filePath}:{problem.line}:{problem.column}
                      </Text>
                    }
                    onClick={() => onSelectProblem(problem)}
                  />
                );
              })}
            </List>
          )
        ) : null}

        {activeTab === "output" ? (
          outputLines.length === 0 ? (
            <div {...stylex.props(styles.emptyState)}>
              <Text type="supporting" color="secondary">
                No IDE output logged yet.
              </Text>
            </div>
          ) : (
            <div {...stylex.props(styles.terminalLog)}>
              {outputLines.map((line) => (
                <div key={line.id} {...stylex.props(lineStyleFor(line.kind))}>
                  {line.text}
                </div>
              ))}
            </div>
          )
        ) : null}

        {activeTab === "debug" ? (
          <Stack direction="vertical" gap={2}>
            <StackItem>
              <MetadataList columns="multi">
                <MetadataListItem label="Active File">
                  {activeFile ? activeFile.path : "None"}
                </MetadataListItem>
                <MetadataListItem label="Cursor">
                  Ln {cursor.line}, Col {cursor.column}
                </MetadataListItem>
                <MetadataListItem label="Language">
                  {activeMetrics ? activeMetrics.languageLabel : "—"}
                </MetadataListItem>
                <MetadataListItem label="Open Tabs">{String(openTabsCount)}</MetadataListItem>
                <MetadataListItem label="Unsaved Files">{String(dirtyCount)}</MetadataListItem>
                <MetadataListItem label="Diagnostics">{String(problems.length)}</MetadataListItem>
                <MetadataListItem label="Hooks Detected">
                  {activeMetrics ? activeMetrics.hooksSummary : "None"}
                </MetadataListItem>
                <MetadataListItem label="Module State">
                  {activeFile
                    ? activeFile.content !== activeFile.savedContent
                      ? "Modified (Unsaved)"
                      : "Clean (Saved)"
                    : "Idle"}
                </MetadataListItem>
              </MetadataList>
            </StackItem>
          </Stack>
        ) : null}
      </div>
    </div>
  );
}
