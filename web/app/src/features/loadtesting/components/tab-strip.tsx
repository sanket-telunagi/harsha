import {
  ChevronLeft,
  ChevronRight,
  FileCode2,
  FolderPlus,
  Globe,
  Plus,
  Settings2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  UiSdkMenu,
  UiSdkMenuContent,
  UiSdkMenuItem,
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
  UiSdkTooltip,
  UiSdkTooltipContent,
  UiSdkTooltipTrigger,
} from "@/components/ui-sdk/tooltip";
import { cn } from "@/lib/utils";
import type { EnvironmentView, FileKind } from "../api";
import type { Buffer } from "./editor-group-view";

export interface LoadTestTabStripProps {
  buffers: Buffer[];
  activeId: string | null;
  environments: EnvironmentView[];
  activeEnvId: string | null;
  runningFileId?: string | null;
  canCreateFile: boolean;
  onSelectEnvironment: (id: string | null) => void;
  onManageEnvironments: () => void;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onNewFile: (kind: FileKind) => void;
}

const KIND_BADGE: Record<FileKind, { label: string; color: string }> = {
  scenario: { label: "K6", color: "text-[#2563eb] dark:text-[#60a5fa]" },
  module: { label: "MOD", color: "text-[#7c3aed] dark:text-[#a78bfa]" },
  data: { label: "DATA", color: "text-[#059669] dark:text-[#34d399]" },
};

export function LoadTestTabStrip({
  buffers,
  activeId,
  environments,
  activeEnvId,
  runningFileId,
  canCreateFile,
  onSelectEnvironment,
  onManageEnvironments,
  onSelect,
  onClose,
  onNewFile,
}: LoadTestTabStripProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const wheelTargetRef = useRef<number | null>(null);
  const wheelRafRef = useRef<number | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const [indicator, setIndicator] = useState<{ left: number; width: number }>({
    left: 0,
    width: 0,
  });

  const envItems = useMemo(
    () => [
      { value: "__none", label: "No environment" },
      ...environments.map((e) => ({ value: e.id, label: e.name })),
    ],
    [environments],
  );

  const checkScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  const updateIndicator = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const activeEl = el.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!activeEl) {
      setIndicator((prev) => (prev.width === 0 ? prev : { left: 0, width: 0 }));
      return;
    }
    const next = { left: activeEl.offsetLeft, width: activeEl.offsetWidth };
    setIndicator((prev) => (prev.left === next.left && prev.width === next.width ? prev : next));
  }, []);

  useLayoutEffect(() => {
    updateIndicator();
  }, [activeId, buffers, updateIndicator]);

  useEffect(() => {
    checkScroll();
    updateIndicator();
    const el = scrollRef.current;
    const ro =
      el && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            checkScroll();
            updateIndicator();
          })
        : null;
    if (el && ro) ro.observe(el);
    window.addEventListener("resize", checkScroll);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", checkScroll);
    };
  }, [checkScroll, updateIndicator, buffers]);

  useEffect(() => {
    return () => {
      if (wheelRafRef.current !== null) cancelAnimationFrame(wheelRafRef.current);
    };
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const activeEl = el.querySelector<HTMLElement>('[aria-selected="true"]');
    if (activeEl) {
      activeEl.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
    }
    const timer = window.setTimeout(checkScroll, 220);
    return () => window.clearTimeout(timer);
  }, [activeId, checkScroll]);

  const handleWheel = (e: React.WheelEvent) => {
    const el = scrollRef.current;
    if (!el) return;
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (delta === 0) return;
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    if (maxScroll === 0) return;
    e.preventDefault();

    const base = wheelTargetRef.current ?? el.scrollLeft;
    wheelTargetRef.current = Math.max(0, Math.min(maxScroll, base + delta));

    if (wheelRafRef.current !== null) return;
    const step = () => {
      const node = scrollRef.current;
      const target = wheelTargetRef.current;
      if (!node || target === null) {
        wheelRafRef.current = null;
        return;
      }
      const diff = target - node.scrollLeft;
      if (Math.abs(diff) <= 0.75) {
        node.scrollLeft = target;
        wheelTargetRef.current = null;
        wheelRafRef.current = null;
        checkScroll();
        return;
      }
      node.scrollLeft += diff * 0.24;
      checkScroll();
      wheelRafRef.current = requestAnimationFrame(step);
    };
    wheelRafRef.current = requestAnimationFrame(step);
  };

  const scrollBy = (offset: number) => {
    const el = scrollRef.current;
    if (!el) return;
    wheelTargetRef.current = null;
    if (wheelRafRef.current !== null) {
      cancelAnimationFrame(wheelRafRef.current);
      wheelRafRef.current = null;
    }
    el.scrollBy({ left: offset, behavior: "smooth" });
    window.setTimeout(checkScroll, 240);
  };

  return (
    <div className="relative flex h-34 shrink-0 items-center border-b border-line bg-subtle/30 overflow-hidden select-none">
      <div className="relative flex h-full min-w-0 flex-1 items-stretch overflow-hidden">
        <button
          type="button"
          onClick={() => scrollBy(-180)}
          aria-hidden={!canScrollLeft}
          tabIndex={canScrollLeft ? 0 : -1}
          className={cn(
            "absolute left-0 top-0 bottom-0 z-10 flex w-26 cursor-pointer items-center justify-start pl-4 bg-gradient-to-r from-canvas via-canvas/95 to-transparent text-secondary transition-[color,background-color,border-color,opacity,transform] duration-200 ease-out hover:text-primary",
            canScrollLeft
              ? "translate-x-0 opacity-100"
              : "-translate-x-4 pointer-events-none opacity-0",
          )}
          title="Scroll tabs left"
        >
          <ChevronLeft className="size-13" />
        </button>

        <div
          ref={scrollRef}
          onScroll={checkScroll}
          onWheel={handleWheel}
          role="tablist"
          aria-label="Open files"
          className="relative flex h-full min-w-0 flex-1 items-stretch overflow-x-auto no-scrollbar"
        >
          {buffers.length === 0 ? (
            <div className="flex items-center px-12 text-caption text-secondary">
              No open scenario tabs — pick a file from the right explorer or create one
            </div>
          ) : (
            buffers.map((b) => {
              const selected = b.id === activeId;
              const dirty = b.content !== b.saved;
              const name = b.path.split("/").pop() ?? b.path;
              const badge = KIND_BADGE[b.kind];
              const isRunning = runningFileId === b.id;

              return (
                <div
                  key={b.id}
                  role="tab"
                  tabIndex={0}
                  aria-selected={selected}
                  onClick={() => onSelect(b.id)}
                  onKeyDown={(e) => e.key === "Enter" && onSelect(b.id)}
                  onAuxClick={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      onClose(b.id);
                    }
                  }}
                  className={cn(
                    "group relative flex max-w-220 min-w-110 shrink-0 cursor-pointer select-none items-center gap-6 border-r border-line px-10 text-caption transition-[background-color,color] duration-200 ease-out",
                    selected
                      ? "bg-canvas text-primary font-medium"
                      : "text-secondary hover:bg-canvas/50 hover:text-primary",
                  )}
                  title={b.path}
                >
                  <span
                    className={cn(
                      "shrink-0 font-mono text-[11px] font-semibold transition-opacity duration-200",
                      badge.color,
                      selected ? "opacity-100" : "opacity-80 group-hover:opacity-100",
                    )}
                  >
                    {badge.label}
                  </span>
                  <span className="truncate flex-1 font-sans">{name}</span>
                  {isRunning && (
                    <span
                      className="loadtest-pulse size-6 shrink-0 rounded-full bg-emerald-500"
                      title="Running"
                    />
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onClose(b.id);
                    }}
                    className="relative flex size-18 shrink-0 items-center justify-center rounded-control hover:bg-subtle hover:text-primary text-secondary transition-[color,background-color,border-color,opacity,transform] duration-150 ease-out cursor-pointer"
                    title={`Close ${name}`}
                    aria-label={`Close ${name}`}
                  >
                    {dirty && (
                      <span className="absolute size-6 rounded-full bg-secondary transition-transform duration-150 group-hover:scale-0" />
                    )}
                    <X
                      className={cn(
                        "size-12 transition-[color,background-color,border-color,opacity,transform] duration-150 ease-out",
                        dirty
                          ? "scale-75 opacity-0 group-hover:scale-100 group-hover:opacity-100"
                          : "opacity-0 group-hover:opacity-100",
                        selected && !dirty && "opacity-100",
                      )}
                    />
                  </button>
                </div>
              );
            })
          )}

          <span
            aria-hidden
            className="pointer-events-none absolute bottom-0 left-0 z-10 h-[2px] bg-primary transition-[transform,width,opacity] duration-220 ease-[cubic-bezier(0.22,1,0.36,1)]"
            style={{
              transform: `translateX(${indicator.left}px)`,
              width: indicator.width,
              opacity: indicator.width > 0 ? 1 : 0,
            }}
          />
        </div>

        <button
          type="button"
          onClick={() => scrollBy(180)}
          aria-hidden={!canScrollRight}
          tabIndex={canScrollRight ? 0 : -1}
          className={cn(
            "absolute right-0 top-0 bottom-0 z-10 flex w-26 cursor-pointer items-center justify-end pr-4 bg-gradient-to-l from-canvas via-canvas/95 to-transparent text-secondary transition-[color,background-color,border-color,opacity,transform] duration-200 ease-out hover:text-primary",
            canScrollRight
              ? "translate-x-0 opacity-100"
              : "translate-x-4 pointer-events-none opacity-0",
          )}
          title="Scroll tabs right"
        >
          <ChevronRight className="size-13" />
        </button>
      </div>

      <div className="flex h-full shrink-0 items-center bg-subtle/20">
        <UiSdkSelect
          value={activeEnvId ?? "__none"}
          items={envItems}
          onValueChange={(v) => onSelectEnvironment(v === "__none" ? null : v)}
        >
          <UiSdkSelectTrigger
            variant="flush"
            aria-label="Active environment"
            title="Select active environment"
            className="w-auto max-w-170 border-l border-line px-10 whitespace-nowrap hover:bg-canvas/70 data-[open]:bg-canvas"
          >
            <Globe
              className={cn(
                "size-12 shrink-0",
                activeEnvId ? "text-[#047857] dark:text-emerald-400" : "text-secondary",
              )}
            />
            <UiSdkSelectValue
              placeholder="No environment"
              className={cn(
                "whitespace-nowrap text-caption font-medium",
                activeEnvId ? "text-primary" : "text-secondary",
              )}
            />
          </UiSdkSelectTrigger>
          <UiSdkSelectContent align="end" side="bottom" sideOffset={6} className="w-220">
            <UiSdkSelectItem value="__none" label="No environment" className="text-caption">
              No environment
            </UiSdkSelectItem>
            {environments.map((e) => (
              <UiSdkSelectItem key={e.id} value={e.id} label={e.name} className="text-caption">
                {e.name}
              </UiSdkSelectItem>
            ))}
          </UiSdkSelectContent>
        </UiSdkSelect>

        <UiSdkTooltip>
          <UiSdkTooltipTrigger
            aria-label="Manage environments"
            onClick={onManageEnvironments}
            className="flex h-full w-32 shrink-0 cursor-pointer items-center justify-center border-l border-line text-secondary transition-colors hover:bg-canvas/70 hover:text-primary"
          >
            <Settings2 className="size-13" />
          </UiSdkTooltipTrigger>
          <UiSdkTooltipContent side="bottom" sideOffset={6}>
            Edit environment variables &amp; secrets
          </UiSdkTooltipContent>
        </UiSdkTooltip>

        <UiSdkMenu>
          <UiSdkMenuTrigger
            disabled={!canCreateFile}
            aria-label="New file"
            title="New scenario, module, or test data"
            className="flex h-full w-34 shrink-0 cursor-pointer items-center justify-center border-l border-line text-secondary transition-colors hover:bg-canvas hover:text-primary disabled:pointer-events-none disabled:opacity-40"
          >
            <Plus className="size-13" />
          </UiSdkMenuTrigger>
          <UiSdkMenuContent align="end" side="bottom" sideOffset={6} className="w-190">
            <UiSdkMenuItem onSelect={() => onNewFile("scenario")}>
              <FileCode2 className="size-13 text-[#3b82f6]" />
              <span>New scenario</span>
            </UiSdkMenuItem>
            <UiSdkMenuSeparator />
            <UiSdkMenuItem onSelect={() => onNewFile("module")}>
              <FolderPlus className="size-13 text-[#8b5cf6]" />
              <span>New module</span>
            </UiSdkMenuItem>
            <UiSdkMenuItem onSelect={() => onNewFile("data")}>
              <FolderPlus className="size-13 text-[#10b981]" />
              <span>New test data</span>
            </UiSdkMenuItem>
          </UiSdkMenuContent>
        </UiSdkMenu>
      </div>
    </div>
  );
}
