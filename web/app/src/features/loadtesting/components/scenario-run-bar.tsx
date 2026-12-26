import {
  AlertTriangle,
  CalendarClock,
  ChevronDown,
  Copy,
  FileCode2,
  Loader2,
  Pencil,
  Play,
  Plus,
  Save,
  Server,
  SlidersHorizontal,
  Square,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  UiSdkMenu,
  UiSdkMenuContent,
  UiSdkMenuItem,
  UiSdkMenuSeparator,
  UiSdkMenuTrigger,
} from "@/components/ui-sdk/menu";
import {
  UiSdkPopover,
  UiSdkPopoverContent,
  UiSdkPopoverTrigger,
} from "@/components/ui-sdk/popover";
import {
  UiSdkSelect,
  UiSdkSelectContent,
  UiSdkSelectGroup,
  UiSdkSelectGroupLabel,
  UiSdkSelectItem,
  UiSdkSelectSeparator,
  UiSdkSelectTrigger,
  UiSdkSelectValue,
} from "@/components/ui-sdk/select";
import {
  UiSdkTooltip,
  UiSdkTooltipContent,
  UiSdkTooltipTrigger,
} from "@/components/ui-sdk/tooltip";
import { cn } from "@/lib/utils";
import type { FileKind, ProjectFileView, RunnerView } from "../api";
import type { LoadProfile } from "../k6-options";
import type { Buffer, SaveState } from "./editor-group-view";

export interface ScenarioRunBarProps {
  files: ProjectFileView[];
  activeBuffer: Buffer | null;
  saveState: SaveState;
  runners: RunnerView[];
  runnerId: string;
  profile: LoadProfile;
  customLimit: { vus: number; durationSeconds: number } | null;
  launching: boolean;
  launchLive: boolean;
  launchError: string | null;
  problems: string[];
  onSelectFile: (file: ProjectFileView) => void;
  onSelectRunner: (id: string) => void;
  onOpenRunners: () => void;
  onFollowScriptLimit: () => void;
  onApplyLimit: (limit: { vus: number; durationSeconds: number }) => void;
  onSave: () => void;
  onRenameActive: () => void;
  onDuplicateActive: () => void;
  onNewFile: (kind: FileKind) => void;
  onRun: () => void;
  onStop: () => void;
  onSchedule: () => void;
  onDismissLaunchError: () => void;
}

const KIND_STYLE: Record<FileKind, { short: string; cls: string }> = {
  scenario: { short: "K6", cls: "text-[#2563eb] dark:text-[#60a5fa]" },
  module: { short: "MOD", cls: "text-[#7c3aed] dark:text-[#a78bfa]" },
  data: { short: "DATA", cls: "text-[#059669] dark:text-[#34d399]" },
};

export function ScenarioRunBar({
  files,
  activeBuffer,
  saveState,
  runners,
  runnerId,
  profile,
  customLimit,
  launching,
  launchLive,
  launchError,
  problems,
  onSelectFile,
  onSelectRunner,
  onOpenRunners,
  onFollowScriptLimit,
  onApplyLimit,
  onSave,
  onRenameActive,
  onDuplicateActive,
  onNewFile,
  onRun,
  onStop,
  onSchedule,
  onDismissLaunchError,
}: ScenarioRunBarProps) {
  const isDirty = Boolean(activeBuffer && activeBuffer.content !== activeBuffer.saved);
  const canRun = activeBuffer?.kind === "scenario";

  const fileItems = useMemo(() => files.map((f) => ({ value: f.id, label: f.path })), [files]);

  const groupedFiles = useMemo(() => {
    const scenarios = files.filter((f) => f.kind === "scenario");
    const modules = files.filter((f) => f.kind === "module");
    const data = files.filter((f) => f.kind === "data");
    return [
      { label: "Scenarios", items: scenarios },
      { label: "Modules", items: modules },
      { label: "Test Data", items: data },
    ].filter((g) => g.items.length > 0);
  }, [files]);

  const runnerItems = useMemo(
    () => [
      ...runners.map((item) => ({
        value: item.id,
        label: item.enabled ? item.name : `${item.name} (disabled)`,
      })),
      { value: "__manage_runners__", label: "Configure Runners..." },
    ],
    [runners],
  );

  const activeKind = activeBuffer ? KIND_STYLE[activeBuffer.kind] : null;
  const activeRunner = runners.find((r) => r.id === runnerId) ?? null;

  return (
    <div className="w-full shrink-0 bg-canvas">
      <div className="@container/toolbar relative z-10 flex w-full min-w-0 shrink-0 flex-nowrap items-center gap-6 border-b border-line bg-canvas px-10 py-6">
        {/* Left/Center Pill: Kind Badge + File Selector + Load Profile + Save Status */}
        <div className="relative z-10 flex h-36 min-w-0 flex-1 items-center rounded-md border border-line bg-field transition-colors focus-within:border-line-focus">
          <div
            className={cn(
              "flex h-full min-w-[64px] shrink-0 items-center justify-center border-r border-line px-10 font-mono text-[12px] font-semibold leading-none",
              activeKind ? activeKind.cls : "text-secondary",
            )}
          >
            {activeKind ? activeKind.short : "FILE"}
          </div>

          <div className="flex h-full min-w-0 flex-1 items-center">
            <UiSdkSelect
              value={activeBuffer?.id ?? null}
              items={fileItems}
              onValueChange={(id) => {
                const found = files.find((f) => f.id === id);
                if (found) onSelectFile(found);
              }}
            >
              <UiSdkSelectTrigger
                variant="flush"
                aria-label="Active file"
                className="h-full w-full min-w-0 rounded-none px-10 font-mono text-[12.5px] text-primary hover:bg-subtle/40"
              >
                <UiSdkSelectValue
                  placeholder="Select a scenario or file…"
                  className="font-mono text-[12.5px]"
                />
              </UiSdkSelectTrigger>
              <UiSdkSelectContent align="start" side="bottom" sideOffset={6} className="w-320">
                {groupedFiles.length === 0 ? (
                  <div className="px-10 py-6 text-caption text-secondary">
                    No files in this project yet.
                  </div>
                ) : (
                  groupedFiles.map((group, idx) => (
                    <UiSdkSelectGroup key={group.label}>
                      {idx > 0 && <UiSdkSelectSeparator />}
                      <UiSdkSelectGroupLabel>{group.label}</UiSdkSelectGroupLabel>
                      {group.items.map((file) => (
                        <UiSdkSelectItem
                          key={file.id}
                          value={file.id}
                          label={file.path}
                          className="font-mono text-caption"
                        >
                          <span className="truncate">{file.path}</span>
                        </UiSdkSelectItem>
                      ))}
                    </UiSdkSelectGroup>
                  ))
                )}
              </UiSdkSelectContent>
            </UiSdkSelect>
          </div>

          {activeBuffer && (
            <div className="hidden h-full shrink-0 items-center gap-6 border-l border-line px-10 text-caption text-secondary @[720px]/toolbar:flex">
              <span
                className={cn(
                  "inline-flex items-center gap-4 font-mono text-[11px]",
                  saveState === "error" ? "text-destructive" : "text-secondary",
                )}
              >
                {saveState === "saving" && <Loader2 className="size-11 animate-spin" />}
                {saveState === "saving"
                  ? "Saving…"
                  : saveState === "error"
                    ? "Save failed"
                    : isDirty
                      ? "Unsaved"
                      : "Saved"}
              </span>
            </div>
          )}
        </div>

        {/* Right Controls: Runner + Load Cap + Save Split + Run/Stop Split */}
        <div className="flex shrink-0 items-center gap-6">
          {/* Runner Selector (like Route/Tunnel selector in API Client) */}
          <div className="flex h-36 min-w-0 max-w-180 items-center rounded-md border border-line bg-canvas transition-colors">
            <UiSdkSelect
              value={runnerId || null}
              items={runnerItems}
              onValueChange={(value) => {
                if (value === "__manage_runners__") {
                  onOpenRunners();
                  return;
                }
                onSelectRunner(value);
              }}
            >
              <UiSdkSelectTrigger
                variant="flush"
                aria-label="Runner"
                className={cn(
                  "h-full w-auto max-w-180 gap-6 rounded-md px-10 text-[12px] font-medium leading-none hover:bg-subtle/60",
                  activeRunner ? "text-primary" : "text-secondary",
                )}
              >
                <span className="flex min-w-0 items-center gap-5 truncate">
                  <Server
                    className={cn(
                      "size-14 shrink-0",
                      activeRunner?.enabled
                        ? "text-[#047857] dark:text-emerald-400"
                        : "text-secondary",
                    )}
                  />
                  <span className="hidden truncate leading-none @[760px]/toolbar:inline">
                    {activeRunner ? activeRunner.name : "Select runner"}
                  </span>
                </span>
              </UiSdkSelectTrigger>
              <UiSdkSelectContent align="end" side="bottom" sideOffset={6} className="w-240">
                {runners.length === 0 ? (
                  <div className="px-10 py-6 text-caption text-secondary">
                    No runners configured yet.
                  </div>
                ) : (
                  runners.map((r) => (
                    <UiSdkSelectItem
                      key={r.id}
                      value={r.id}
                      label={r.enabled ? r.name : `${r.name} (disabled)`}
                      className="text-caption"
                    >
                      <div className="flex min-w-0 items-center gap-8">
                        <span
                          className={cn(
                            "size-6 shrink-0 rounded-full",
                            r.enabled ? "bg-emerald-500" : "bg-secondary/40",
                          )}
                        />
                        <span className="truncate font-medium text-primary">{r.name}</span>
                        <span className="ml-auto font-mono text-[10px] text-secondary">
                          {r.connection}
                        </span>
                      </div>
                    </UiSdkSelectItem>
                  ))
                )}
                <UiSdkSelectSeparator />
                <UiSdkSelectItem
                  value="__manage_runners__"
                  label="Configure Runners..."
                  className="cursor-pointer text-caption font-medium text-secondary hover:text-primary"
                >
                  <div className="flex items-center gap-8 py-1">
                    <Plus className="size-13 text-secondary" />
                    <span>Configure Runners...</span>
                  </div>
                </UiSdkSelectItem>
              </UiSdkSelectContent>
            </UiSdkSelect>
          </div>

          {/* Load Cap / VU & Hard-stop Popover */}
          <LimitPopover
            summary={profile.summary}
            custom={customLimit !== null}
            initial={profile}
            onFollowScript={onFollowScriptLimit}
            onApply={onApplyLimit}
          />

          {/* Save Split Button */}
          <UiSdkMenu>
            <div className="inline-flex h-36 shrink-0 items-center overflow-hidden rounded-md border border-line bg-canvas text-primary transition-colors">
              <button
                type="button"
                onClick={onSave}
                disabled={!activeBuffer || !isDirty}
                aria-label="Save file"
                className="inline-flex h-full cursor-pointer items-center justify-center gap-6 rounded-none px-10 text-[12px] font-medium leading-none text-primary transition-colors hover:bg-subtle/70 active:bg-subtle disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Save className="size-14 text-secondary" />
                <span className="hidden leading-none @[760px]/toolbar:inline">Save</span>
              </button>
              <UiSdkMenuTrigger
                aria-label="File actions"
                className="inline-flex h-full w-24 shrink-0 items-center justify-center border-l border-line text-secondary transition-colors hover:bg-subtle/70 hover:text-primary"
              >
                <ChevronDown className="size-13" />
              </UiSdkMenuTrigger>
            </div>
            <UiSdkMenuContent align="end" sideOffset={6} className="w-190">
              <UiSdkMenuItem onSelect={onSave} disabled={!activeBuffer || !isDirty}>
                <Save className="size-14 text-secondary" />
                <span>Save</span>
                <span className="ml-auto text-eyebrow text-secondary">Ctrl+S</span>
              </UiSdkMenuItem>
              <UiSdkMenuItem onSelect={onRenameActive} disabled={!activeBuffer}>
                <Pencil className="size-14 text-secondary" />
                <span>Rename / Move</span>
              </UiSdkMenuItem>
              <UiSdkMenuItem onSelect={onDuplicateActive} disabled={!activeBuffer}>
                <Copy className="size-14 text-secondary" />
                <span>Duplicate File</span>
              </UiSdkMenuItem>
              <UiSdkMenuSeparator />
              <UiSdkMenuItem onSelect={() => onNewFile("scenario")}>
                <FileCode2 className="size-14 text-[#3b82f6]" />
                <span>New Scenario…</span>
              </UiSdkMenuItem>
            </UiSdkMenuContent>
          </UiSdkMenu>

          {/* Primary Run / Stop Split Button */}
          {launchLive ? (
            <Button
              type="button"
              variant="destructive"
              onClick={onStop}
              aria-label="Stop load test"
              className="h-36 shrink-0 gap-6 rounded-md border border-destructive/30 px-12 text-[12px] font-semibold leading-none @[760px]/toolbar:min-w-88"
            >
              <Square className="size-12 fill-current" />
              <span className="hidden leading-none @[760px]/toolbar:inline">Stop</span>
            </Button>
          ) : (
            <UiSdkMenu>
              <div className="btn-gloss-primary inline-flex h-36 shrink-0 items-center overflow-hidden rounded-md text-on-action shadow-xs">
                <button
                  type="button"
                  aria-label="Run scenario"
                  onClick={onRun}
                  disabled={launching || !canRun}
                  className="inline-flex h-full cursor-pointer items-center justify-center gap-6 rounded-none px-12 text-[12px] font-semibold leading-none text-on-action transition-colors hover:bg-black/10 active:bg-black/20 disabled:cursor-not-allowed disabled:opacity-50 @[760px]/toolbar:min-w-72"
                >
                  {launching ? (
                    <Loader2 className="size-13 animate-spin" />
                  ) : (
                    <Play className="size-13" />
                  )}
                  <span className="hidden leading-none @[760px]/toolbar:inline">
                    {launching ? "Starting" : "Run"}
                  </span>
                </button>
                <UiSdkMenuTrigger
                  aria-label="Run options"
                  className="inline-flex h-full w-24 shrink-0 items-center justify-center border-l border-on-action/25 text-on-action transition-colors hover:bg-black/10 hover:text-on-action active:bg-black/20 data-[popup-open]:bg-black/15"
                >
                  <ChevronDown className="size-13" />
                </UiSdkMenuTrigger>
              </div>
              <UiSdkMenuContent align="end" sideOffset={6} className="w-200">
                <UiSdkMenuItem onSelect={onRun} disabled={launching || !canRun}>
                  <Play className="size-14 text-emerald-500" />
                  <span>Run Scenario</span>
                  <span className="ml-auto text-eyebrow text-secondary">Ctrl+↵</span>
                </UiSdkMenuItem>
                <UiSdkMenuItem onSelect={onSchedule} disabled={!canRun || !runnerId}>
                  <CalendarClock className="size-14 text-secondary" />
                  <span>Schedule Recurring…</span>
                </UiSdkMenuItem>
              </UiSdkMenuContent>
            </UiSdkMenu>
          )}
        </div>
      </div>

      {launchError && (
        <div className="flex items-center gap-8 border-b border-line bg-[#B42318]/8 px-12 py-5 text-caption text-[#B42318] dark:text-rose-400">
          <AlertTriangle className="size-13 shrink-0" />
          <span className="flex-1">{launchError}</span>
          <button
            type="button"
            onClick={onDismissLaunchError}
            className="flex size-18 items-center justify-center rounded-control hover:bg-black/5 cursor-pointer"
            aria-label="Dismiss error"
          >
            <X className="size-12" />
          </button>
        </div>
      )}

      {!launchError && problems.length > 0 && (
        <div className="flex items-center gap-8 border-b border-line bg-[#f59e0b]/8 px-12 py-4 text-caption text-[#92400e] dark:text-[#fbbf24]">
          <AlertTriangle className="size-12 shrink-0" />
          <span className="truncate">{problems[0]}</span>
        </div>
      )}
    </div>
  );
}

function LimitPopover({
  summary,
  custom,
  initial,
  onFollowScript,
  onApply,
}: {
  summary: string;
  custom: boolean;
  initial: { vus: number; durationSeconds: number };
  onFollowScript: () => void;
  onApply: (value: { vus: number; durationSeconds: number }) => void;
}) {
  const [open, setOpen] = useState(false);
  const [vus, setVus] = useState(String(initial.vus));
  const [seconds, setSeconds] = useState(String(initial.durationSeconds));

  useEffect(() => {
    if (!custom) {
      setVus(String(initial.vus));
      setSeconds(String(initial.durationSeconds));
    }
  }, [custom, initial.vus, initial.durationSeconds]);

  return (
    <UiSdkPopover open={open} onOpenChange={setOpen}>
      <UiSdkTooltip delay={380}>
        <UiSdkTooltipTrigger
          render={
            <UiSdkPopoverTrigger
              className={cn(
                "hidden h-36 max-w-220 items-center gap-6 rounded-md border border-line bg-canvas px-10 text-[12px] font-medium transition-colors hover:bg-subtle/60 md:flex",
                custom ? "text-primary font-semibold" : "text-secondary",
              )}
              aria-label="Configure VU cap and hard-stop duration"
            >
              <SlidersHorizontal className="size-13 shrink-0 text-secondary" />
              <span className="truncate">{custom ? summary : `Script · ${summary}`}</span>
            </UiSdkPopoverTrigger>
          }
        />
        <UiSdkTooltipContent side="bottom">
          Configure VU cap &amp; hard-stop duration
        </UiSdkTooltipContent>
      </UiSdkTooltip>
      <UiSdkPopoverContent align="end" className="w-280 border border-line">
        <div className="flex flex-col gap-10">
          <p className="text-caption text-secondary">
            k6 follows the script. A cap only limits the runner and sets when Tester stops the run.
          </p>
          <Button
            variant={!custom ? "secondary" : "outline"}
            size="xs"
            onClick={() => {
              onFollowScript();
              setOpen(false);
            }}
            className="justify-start"
          >
            Follow the script
          </Button>
          <div className="flex flex-col gap-8 border-t border-line pt-8">
            <label className="flex items-center justify-between gap-8 text-caption text-secondary">
              VU cap
              <Input
                value={vus}
                onChange={(e) => setVus(e.target.value)}
                className="h-26 w-84 border-line text-caption font-mono"
                inputMode="numeric"
              />
            </label>
            <label className="flex items-center justify-between gap-8 text-caption text-secondary">
              Hard stop (seconds)
              <Input
                value={seconds}
                onChange={(e) => setSeconds(e.target.value)}
                className="h-26 w-84 border-line text-caption font-mono"
                inputMode="numeric"
              />
            </label>
            <Button
              size="xs"
              onClick={() => {
                onApply({
                  vus: Math.max(1, Math.round(Number(vus) || initial.vus)),
                  durationSeconds: Math.max(
                    1,
                    Math.round(Number(seconds) || initial.durationSeconds),
                  ),
                });
                setOpen(false);
              }}
            >
              Use this cap
            </Button>
          </div>
        </div>
      </UiSdkPopoverContent>
    </UiSdkPopover>
  );
}
