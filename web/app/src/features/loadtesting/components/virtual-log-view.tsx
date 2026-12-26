import {
  ArrowDown,
  Check,
  Copy,
  Loader2,
  Pause,
  Play,
  Search,
  Terminal,
  WrapText,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import type { RunDetailResponse } from "../api";
import { isLive } from "./run-status";

type LevelFilter = "all" | "err" | "warn" | "ok";

const ROW_HEIGHT = 19;
const OVERSCAN = 18;

function classifyLine(line: string): LevelFilter {
  if (
    line.includes("✗") ||
    line.includes("FAIL") ||
    line.includes("ERRO") ||
    line.toLowerCase().includes("threshold failed")
  ) {
    return "err";
  }
  if (line.includes("WARN") || line.includes("warning")) return "warn";
  if (line.includes("✓") || line.includes("[OK]") || line.includes("passes")) return "ok";
  return "all";
}

function lineClass(line: string): string {
  const level = classifyLine(line);
  if (level === "err") return "text-rose-300 font-medium";
  if (level === "warn") return "text-amber-300";
  if (level === "ok") return "text-emerald-300";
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

export interface VirtualLogViewProps {
  detail: RunDetailResponse | null;
  isSelected: boolean;
}

/**
 * Windowed terminal log viewer engineered for long-running k6 tests.
 * When wrap is disabled it strictly virtualizes visible rows so 10,000+ lines
 * remain silky smooth with minimal DOM overhead.
 */
export function VirtualLogView({ detail, isSelected }: VirtualLogViewProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [filter, setFilter] = useState("");
  const [level, setLevel] = useState<LevelFilter>("all");
  const [wrap, setWrap] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const [paused, setPaused] = useState(false);
  const [copied, setCopied] = useState(false);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(320);

  const liveRawText = [detail?.run.errorMessage, detail?.logTail].filter(Boolean).join("\n\n");
  const [frozenText, setFrozenText] = useState(liveRawText);
  const rawText = paused ? frozenText : liveRawText;
  const live = detail ? isLive(detail.run.state) : false;

  useEffect(() => {
    if (!paused) setFrozenText(liveRawText);
  }, [liveRawText, paused]);

  const lines = useMemo(() => (rawText ? rawText.split(/\r?\n/) : []), [rawText]);

  const filteredLines = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q && level === "all") return lines;
    return lines.filter((line) => {
      if (level !== "all" && classifyLine(line) !== level) return false;
      if (q && !line.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [lines, filter, level]);

  const counts = useMemo(() => {
    let err = 0;
    let warn = 0;
    let ok = 0;
    for (const line of lines) {
      const c = classifyLine(line);
      if (c === "err") err++;
      else if (c === "warn") warn++;
      else if (c === "ok") ok++;
    }
    return { err, warn, ok };
  }, [lines]);

  // Track viewport height for virtualization.
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setViewportHeight(entry.contentRect.height || 320);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Auto-scroll to latest line.
  useEffect(() => {
    if (!autoScroll || paused) return;
    const el = scrollerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
      setScrollTop(el.scrollTop);
    }
  }, [filteredLines.length, autoScroll, paused]);

  const onScroll = () => {
    const el = scrollerRef.current;
    if (!el) return;
    setScrollTop(el.scrollTop);
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distance > 36 && autoScroll) {
      setAutoScroll(false);
    }
  };

  const jumpToBottom = () => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    setScrollTop(el.scrollTop);
    setAutoScroll(true);
  };

  if (!detail) {
    if (isSelected) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-8 text-caption text-secondary">
          <Loader2 className="size-16 animate-spin text-primary" />
          <span>Connecting to live run output…</span>
        </div>
      );
    }
    return (
      <div className="flex h-full flex-col items-center justify-center gap-6 p-24 text-center text-caption text-secondary">
        <Terminal className="size-18 text-secondary/50" />
        <span>Select or start a run to view live k6 output.</span>
      </div>
    );
  }

  const totalHeight = filteredLines.length * ROW_HEIGHT;
  const startIdx = wrap ? 0 : Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const endIdx = wrap
    ? filteredLines.length
    : Math.min(
        filteredLines.length,
        Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN,
      );
  const visibleSlice = filteredLines.slice(startIdx, endIdx);

  return (
    <div className="loadtest-terminal relative flex h-full min-h-0 flex-col bg-[#0b101b] text-[#e2e8f0]">
      {/* Control strip */}
      <div className="flex shrink-0 flex-wrap items-center gap-6 border-b border-white/10 bg-[#0f1624] px-10 py-6 text-caption">
        <div className="flex items-center gap-6">
          {live ? (
            <span className="inline-flex items-center gap-5 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-8 py-2 text-[10px] font-semibold text-emerald-300">
              <span className="loadtest-pulse size-6 rounded-full bg-emerald-400" />
              {paused ? "PAUSED" : "LIVE"}
            </span>
          ) : (
            <span className="rounded-full border border-white/15 bg-white/5 px-8 py-2 text-[10px] font-semibold uppercase text-slate-300">
              {detail.run.state}
            </span>
          )}
          <span className="font-mono text-[10.5px] tabular-nums text-slate-400">
            {filteredLines.length.toLocaleString()} / {lines.length.toLocaleString()}
          </span>
        </div>

        {/* Severity pills */}
        <div className="flex items-center gap-3" role="group" aria-label="Filter log level">
          {(
            [
              { id: "all", label: "All", count: lines.length },
              { id: "err", label: "Err", count: counts.err },
              { id: "warn", label: "Warn", count: counts.warn },
              { id: "ok", label: "OK", count: counts.ok },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={level === item.id}
              onClick={() => setLevel(item.id)}
              className={cn(
                "cursor-pointer rounded border px-6 py-2 font-mono text-[10px] transition-colors",
                level === item.id
                  ? item.id === "err"
                    ? "border-rose-500/40 bg-rose-500/20 text-rose-200"
                    : item.id === "warn"
                      ? "border-amber-500/40 bg-amber-500/20 text-amber-200"
                      : item.id === "ok"
                        ? "border-emerald-500/40 bg-emerald-500/20 text-emerald-200"
                        : "border-sky-500/40 bg-sky-500/20 text-sky-200"
                  : "border-transparent text-slate-400 hover:bg-white/5 hover:text-slate-200",
              )}
            >
              {item.label}
              {item.count > 0 && item.id !== "all" ? ` ${item.count}` : ""}
            </button>
          ))}
        </div>

        <div className="ml-auto flex items-center gap-4">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-6 size-11 text-slate-400" />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter…"
              aria-label="Filter output log"
              className="h-22 w-120 rounded border border-white/15 bg-white/5 pl-20 pr-18 text-[11px] text-slate-200 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
            />
            {filter && (
              <button
                type="button"
                aria-label="Clear filter"
                onClick={() => setFilter("")}
                className="absolute right-4 cursor-pointer text-slate-400 hover:text-white"
              >
                <X className="size-10" />
              </button>
            )}
          </div>

          {live && (
            <Button
              variant="ghost"
              size="xs"
              aria-label={paused ? "Resume live log stream" : "Pause live log stream"}
              onClick={() => setPaused((p) => !p)}
              className="h-22 border border-white/10 px-6 text-[10px] text-slate-300 hover:bg-white/10 hover:text-white"
            >
              {paused ? <Play className="size-10" /> : <Pause className="size-10" />}
              {paused ? "Resume" : "Pause"}
            </Button>
          )}

          <button
            type="button"
            aria-pressed={wrap}
            onClick={() => setWrap((w) => !w)}
            title="Toggle word wrap"
            className={cn(
              "inline-flex h-22 cursor-pointer items-center gap-4 rounded border px-6 text-[10px] transition-colors",
              wrap
                ? "border-white/20 bg-white/12 text-white"
                : "border-transparent text-slate-400 hover:bg-white/8 hover:text-slate-200",
            )}
          >
            <WrapText className="size-11" /> Wrap
          </button>

          <button
            type="button"
            aria-pressed={autoScroll}
            onClick={() => {
              if (!autoScroll) jumpToBottom();
              else setAutoScroll(false);
            }}
            title="Follow newest output"
            className={cn(
              "inline-flex h-22 cursor-pointer items-center gap-4 rounded border px-6 text-[10px] transition-colors",
              autoScroll
                ? "border-emerald-500/35 bg-emerald-500/18 text-emerald-200"
                : "border-transparent text-slate-400 hover:bg-white/8 hover:text-slate-200",
            )}
          >
            <ArrowDown className="size-11" /> Follow
          </button>

          {rawText && (
            <Button
              variant="outline"
              size="xs"
              className="h-22 border-white/15 bg-white/5 px-8 text-[10px] text-slate-200 hover:bg-white/10 hover:text-white"
              onClick={async () => {
                await navigator.clipboard.writeText(rawText);
                setCopied(true);
                toast.success("Copied output to clipboard");
                window.setTimeout(() => setCopied(false), 1400);
              }}
            >
              {copied ? (
                <Check className="size-11 text-emerald-400" />
              ) : (
                <Copy className="size-11" />
              )}
              {copied ? "Copied" : "Copy"}
            </Button>
          )}
        </div>
      </div>

      {/* Scrollable log area */}
      <div
        ref={scrollerRef}
        onScroll={onScroll}
        className={cn(
          "relative min-h-0 flex-1 overflow-auto font-mono text-[11px]",
          wrap ? "px-12 py-8 whitespace-pre-wrap break-all leading-[19px]" : "whitespace-pre",
        )}
      >
        {filteredLines.length === 0 ? (
          <div className="flex h-full items-center justify-center p-24 text-slate-500">
            {filter || level !== "all"
              ? "No log lines match the active filter."
              : live
                ? "Waiting for k6 output from runner…"
                : "No output captured for this run."}
          </div>
        ) : wrap ? (
          filteredLines.map((line, i) => (
            <div key={i} className={cn("hover:bg-white/[0.04]", lineClass(line))}>
              {line || "\u00A0"}
            </div>
          ))
        ) : (
          <div className="relative w-full" style={{ height: `${totalHeight}px` }}>
            <div
              className="absolute left-0 right-0 px-12"
              style={{ transform: `translateY(${startIdx * ROW_HEIGHT}px)` }}
            >
              {visibleSlice.map((line, offset) => {
                const idx = startIdx + offset;
                return (
                  <div
                    key={idx}
                    style={{ height: `${ROW_HEIGHT}px`, lineHeight: `${ROW_HEIGHT}px` }}
                    className={cn("flex gap-10 hover:bg-white/[0.04]", lineClass(line))}
                  >
                    <span className="w-36 shrink-0 select-none text-right text-[10px] tabular-nums text-slate-600">
                      {idx + 1}
                    </span>
                    <span className="min-w-0 flex-1">{line || "\u00A0"}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {!autoScroll && filteredLines.length > 0 && (
        <button
          type="button"
          onClick={jumpToBottom}
          className="absolute bottom-12 right-16 flex cursor-pointer items-center gap-5 rounded-full border border-sky-400/40 bg-sky-600/90 px-10 py-4 text-[10px] font-semibold text-white shadow-lg backdrop-blur-xs transition-colors hover:bg-sky-500"
        >
          <ArrowDown className="size-11" />
          Jump to latest
        </button>
      )}
    </div>
  );
}
