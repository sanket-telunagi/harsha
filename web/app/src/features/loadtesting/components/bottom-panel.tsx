import {
  ArrowDown,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  KeyRound,
  Loader2,
  Search,
  Terminal,
  WrapText,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import {
  UiSdkTabs,
  UiSdkTabsIndicator,
  UiSdkTabsList,
  UiSdkTabsTab,
} from "@/components/ui-sdk/tabs";
import { cn } from "@/lib/utils";
import type { RunDetailResponse } from "../api";
import { EnvironmentPanel, type EnvironmentPanelProps } from "./environment-panel";
import { isLive } from "./run-status";

export type BottomTab = "environment" | "output";

export interface BottomPanelProps {
  tab: BottomTab;
  onTabChange: (tab: BottomTab) => void;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  environment: EnvironmentPanelProps;
  detail: RunDetailResponse | null;
  selectedRunId?: string | null;
}

const LINE_TAB_CLASS =
  "relative inline-flex h-32 shrink-0 cursor-pointer select-none items-center gap-6 whitespace-nowrap px-4 font-sans text-label font-medium text-secondary outline-none transition-colors hover:text-primary data-[selected]:font-semibold data-[selected]:text-primary";

export function BottomPanel({
  tab,
  onTabChange,
  collapsed,
  onToggleCollapsed,
  environment,
  detail,
  selectedRunId,
}: BottomPanelProps) {
  const active = environment.environments.find((e) => e.id === environment.activeId);
  const live = detail ? isLive(detail.run.state) : false;

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden border-t border-line bg-canvas">
      <div className="flex h-36 shrink-0 items-center gap-8 border-b border-line pl-12 pr-6">
        <UiSdkTabs
          value={tab}
          onValueChange={(v) => {
            if (v) {
              onTabChange(v as BottomTab);
              if (collapsed) onToggleCollapsed();
            }
          }}
          className="min-w-0 flex-1"
        >
          <UiSdkTabsList className="relative flex h-34 items-center gap-16">
            <UiSdkTabsTab value="environment" className={LINE_TAB_CLASS}>
              <KeyRound className="size-12 shrink-0" />
              <span>Environment</span>
              {active && <span className="text-caption text-secondary">· {active.name}</span>}
            </UiSdkTabsTab>
            <UiSdkTabsTab value="output" className={LINE_TAB_CLASS}>
              <Terminal className="size-12 shrink-0" />
              <span>Output</span>
              {live && <span className="loadtest-pulse size-6 rounded-full bg-[#16a34a]" />}
            </UiSdkTabsTab>
            <UiSdkTabsIndicator className="absolute bottom-0 left-0 h-[2px] bg-action transition-all duration-150" />
          </UiSdkTabsList>
        </UiSdkTabs>

        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onToggleCollapsed}
          aria-label={collapsed ? "Expand panel" : "Collapse panel"}
          title={collapsed ? "Expand panel" : "Collapse panel"}
        >
          {collapsed ? <ChevronUp className="size-14" /> : <ChevronDown className="size-14" />}
        </Button>
      </div>

      {!collapsed && (
        <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
          {tab === "environment" ? (
            <EnvironmentPanel {...environment} />
          ) : (
            <OutputView detail={detail} isSelected={Boolean(selectedRunId)} />
          )}
        </div>
      )}
    </div>
  );
}

function lineStyle(line: string): string {
  if (line.includes("✓") || line.includes("[OK]") || line.includes("passes")) {
    return "text-emerald-400 font-medium";
  }
  if (
    line.includes("✗") ||
    line.includes("FAIL") ||
    line.includes("ERRO") ||
    line.toLowerCase().includes("threshold failed")
  ) {
    return "text-rose-400 font-semibold";
  }
  if (line.includes("WARN") || line.includes("warning")) {
    return "text-amber-400";
  }
  if (
    line.startsWith("running") ||
    line.startsWith("execution:") ||
    line.startsWith("scenarios:") ||
    line.includes("k6.io")
  ) {
    return "text-sky-300 font-medium";
  }
  return "text-slate-300";
}

function OutputView({
  detail,
  isSelected,
}: {
  detail: RunDetailResponse | null;
  isSelected: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);
  const [filter, setFilter] = useState("");
  const [wrap, setWrap] = useState(true);
  const [autoScroll, setAutoScroll] = useState(true);
  const [isScrolledUp, setIsScrolledUp] = useState(false);

  const rawText = [detail?.run.errorMessage, detail?.logTail].filter(Boolean).join("\n\n");
  const live = detail ? isLive(detail.run.state) : false;

  const lines = useMemo(() => {
    if (!rawText) return [];
    return rawText.split(/\r?\n/);
  }, [rawText]);

  const filteredLines = useMemo(() => {
    if (!filter.trim()) return lines;
    const lower = filter.toLowerCase();
    return lines.filter((l) => l.toLowerCase().includes(lower));
  }, [lines, filter]);

  useEffect(() => {
    if (!autoScroll) return;
    const el = containerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [rawText, autoScroll]);

  const onScroll = () => {
    const el = containerRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distance > 35) {
      if (autoScroll) setAutoScroll(false);
      setIsScrolledUp(true);
    } else {
      setIsScrolledUp(false);
    }
  };

  const jumpToBottom = () => {
    const el = containerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
      setAutoScroll(true);
      setIsScrolledUp(false);
    }
  };

  if (!detail) {
    if (isSelected) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-8 text-caption text-secondary">
          <Loader2 className="size-16 animate-spin text-primary" />
          <span>Connecting to live run stream…</span>
        </div>
      );
    }
    return (
      <div className="flex h-full items-center justify-center text-caption text-secondary">
        Select a run to view real-time k6 output.
      </div>
    );
  }

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-[#090d16] text-[#e2e8f0]">
      {/* Terminal Top Control Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-8 border-b border-white/10 bg-[#0d131f] px-10 py-5 text-caption">
        <div className="flex items-center gap-8">
          {live ? (
            <span className="flex items-center gap-5 rounded-full bg-emerald-500/15 px-8 py-2 text-[10px] font-semibold text-emerald-400">
              <span className="loadtest-pulse size-6 rounded-full bg-emerald-500" />
              STREAMING LIVE
            </span>
          ) : detail.run.state === "completed" ? (
            <span className="rounded-full bg-blue-500/15 px-8 py-2 text-[10px] font-semibold text-blue-400">
              FINISHED
            </span>
          ) : (
            <span className="rounded-full bg-rose-500/15 px-8 py-2 text-[10px] font-semibold text-rose-400">
              {detail.run.state.toUpperCase()}
            </span>
          )}

          <span className="text-[11px] text-slate-400">
            {lines.length} lines {filter && `(${filteredLines.length} matched)`}
          </span>
        </div>

        <div className="flex items-center gap-6">
          {/* Quick Filter Search */}
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-6 size-11 text-slate-400" />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter log..."
              className="h-22 w-110 rounded border border-white/10 bg-white/5 pl-20 pr-18 text-[11px] text-slate-200 placeholder:text-slate-500 focus:border-blue-400 focus:outline-none"
            />
            {filter && (
              <button
                type="button"
                onClick={() => setFilter("")}
                className="absolute right-4 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="size-10" />
              </button>
            )}
          </div>

          {/* Toggle Wrap */}
          <Button
            variant="ghost"
            size="xs"
            onClick={() => setWrap((w) => !w)}
            className={cn(
              "h-22 px-6 text-[10px] text-slate-300 hover:bg-white/10 hover:text-white",
              wrap && "bg-white/10 text-white font-medium",
            )}
            title="Toggle word wrap"
          >
            <WrapText className="size-11" /> Wrap
          </Button>

          {/* Auto Scroll Toggle */}
          <Button
            variant="ghost"
            size="xs"
            onClick={() => {
              if (!autoScroll) jumpToBottom();
              else setAutoScroll(false);
            }}
            className={cn(
              "h-22 px-6 text-[10px] text-slate-300 hover:bg-white/10 hover:text-white",
              autoScroll && "bg-emerald-500/20 text-emerald-300 font-medium",
            )}
            title="Auto-scroll on incoming output"
          >
            <ArrowDown className="size-11" /> Auto-scroll
          </Button>

          {/* Copy Button */}
          {rawText && (
            <Button
              variant="outline"
              size="xs"
              className="h-22 border-white/10 bg-white/5 px-8 text-[10px] text-slate-200 hover:bg-white/10 hover:text-white"
              onClick={async () => {
                await navigator.clipboard.writeText(rawText);
                setCopied(true);
                toast.success("Copied output to clipboard");
                window.setTimeout(() => setCopied(false), 1500);
              }}
            >
              {copied ? (
                <>
                  <Check className="size-11 text-emerald-400" /> Copied
                </>
              ) : (
                <>
                  <Copy className="size-11" /> Copy
                </>
              )}
            </Button>
          )}
        </div>
      </div>

      {/* Terminal Output Area */}
      <div
        ref={containerRef}
        onScroll={onScroll}
        className={cn(
          "relative flex-1 overflow-auto px-12 py-10 font-mono text-[11px] leading-relaxed",
          wrap ? "whitespace-pre-wrap break-all" : "whitespace-pre",
        )}
      >
        {filteredLines.length > 0 ? (
          filteredLines.map((line, idx) => (
            <div key={idx} className={cn("hover:bg-white/[0.04]", lineStyle(line))}>
              {line || "\u00A0"}
            </div>
          ))
        ) : (
          <div className="flex h-full items-center justify-center text-slate-500">
            {filter
              ? `No logs matching "${filter}"`
              : live
                ? "Connecting to runner and waiting for initial k6 output…"
                : "No output captured for this run."}
          </div>
        )}

        {/* Floating Jump to Bottom Button */}
        {isScrolledUp && (
          <button
            type="button"
            onClick={jumpToBottom}
            className="absolute bottom-12 right-16 flex items-center gap-5 rounded-full border border-blue-400/40 bg-blue-600/90 px-10 py-4 text-[10px] font-semibold text-white shadow-lg backdrop-blur-sm transition-all hover:bg-blue-500 cursor-pointer"
          >
            <ArrowDown className="size-11" />
            Resume Auto-scroll
          </button>
        )}
      </div>
    </div>
  );
}
