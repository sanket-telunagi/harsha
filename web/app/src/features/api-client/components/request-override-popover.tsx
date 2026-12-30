import { RotateCcw, SlidersHorizontal } from "lucide-react";
import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import {
  UiSdkPopover,
  UiSdkPopoverContent,
  UiSdkPopoverTrigger,
} from "@/components/ui-sdk/popover";
import { cn } from "@/lib/utils";
import type { RequestSummary } from "../api";
import { METHOD_COLORS } from "../model";
import { MAX_REQUEST_RETRIES, type RequestExecutionOverride } from "./collection-runner";

export interface RunnerNumberInputProps {
  value: number | undefined;
  onValueChange: (next: number | undefined) => void;
  min?: number;
  max?: number;
  step?: number;
  allowEmpty?: boolean;
  fallbackValue?: number;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  "aria-label"?: string;
}

/**
 * Controlled numeric input that preserves free cursor/backspace editing
 * while committing valid numeric values immediately and normalizing on blur.
 */
export function RunnerNumberInput({
  value,
  onValueChange,
  min = 0,
  max = Number.MAX_SAFE_INTEGER,
  step = 1,
  allowEmpty = false,
  fallbackValue = 0,
  placeholder,
  disabled = false,
  className,
  "aria-label": ariaLabel,
}: RunnerNumberInputProps) {
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState<string>(() => (value === undefined ? "" : String(value)));

  useEffect(() => {
    if (!focused) {
      setDraft(value === undefined ? "" : String(value));
    }
  }, [value, focused]);

  const clamp = (n: number) => Math.max(min, Math.min(max, Math.floor(n)));

  return (
    <Input
      type="number"
      min={min}
      max={max}
      step={step}
      value={draft}
      placeholder={placeholder}
      disabled={disabled}
      aria-label={ariaLabel}
      className={className}
      onFocus={() => setFocused(true)}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        if (raw.trim() === "") {
          if (allowEmpty) onValueChange(undefined);
          return;
        }
        const parsed = Number(raw);
        if (Number.isFinite(parsed)) {
          onValueChange(clamp(parsed));
        }
      }}
      onBlur={() => {
        setFocused(false);
        const trimmed = draft.trim();
        if (trimmed === "") {
          if (allowEmpty) {
            onValueChange(undefined);
            setDraft("");
          } else {
            const fb = clamp(fallbackValue);
            onValueChange(fb);
            setDraft(String(fb));
          }
          return;
        }
        const parsed = Number(trimmed);
        if (Number.isFinite(parsed)) {
          const clamped = clamp(parsed);
          onValueChange(clamped);
          setDraft(String(clamped));
        } else if (allowEmpty) {
          onValueChange(undefined);
          setDraft("");
        } else {
          const fb = clamp(fallbackValue);
          onValueChange(fb);
          setDraft(String(fb));
        }
      }}
    />
  );
}

export interface RequestOverridePopoverProps {
  request: RequestSummary;
  override?: RequestExecutionOverride;
  globalRetries: number;
  globalDelayMs: number;
  globalRetryDelayMs: number;
  disabled?: boolean;
  popoverContainer?: HTMLElement | null;
  onChange: (requestId: string, patch: RequestExecutionOverride | null) => void;
}

export function RequestOverridePopover({
  request,
  override,
  globalRetries,
  globalDelayMs,
  globalRetryDelayMs,
  disabled = false,
  popoverContainer,
  onChange,
}: RequestOverridePopoverProps) {
  const [open, setOpen] = useState(false);
  const hasOverride =
    override?.retries !== undefined ||
    override?.delayMs !== undefined ||
    override?.retryDelayMs !== undefined;

  const badgeParts: string[] = [];
  if (override?.retries !== undefined) badgeParts.push(`${override.retries}r`);
  if (override?.delayMs !== undefined) {
    badgeParts.push(
      override.delayMs >= 1000
        ? `${Number((override.delayMs / 1000).toFixed(1))}s`
        : `${override.delayMs}ms`,
    );
  }

  return (
    <UiSdkPopover open={open} onOpenChange={setOpen}>
      <UiSdkPopoverTrigger
        type="button"
        disabled={disabled}
        title={hasOverride ? `Custom: ${badgeParts.join(", ")}` : "Set per-request retries & delay"}
        aria-label={`Configure retries and delay for ${request.name}`}
        onClick={(e) => e.stopPropagation()}
        className={cn(
          "inline-flex h-20 shrink-0 items-center gap-4 rounded-control px-5 text-[11px] font-mono transition-[color,background-color,border-color,opacity,transform]",
          hasOverride
            ? "border border-action/30 bg-action/10 text-action"
            : "text-secondary opacity-55 group-hover/row:opacity-100 focus-visible:opacity-100 hover:bg-subtle hover:text-primary",
          open && "opacity-100 bg-subtle text-primary",
          disabled && "pointer-events-none opacity-40",
        )}
      >
        <SlidersHorizontal className="size-10" />
        {badgeParts.length > 0 && <span>{badgeParts.join(" · ")}</span>}
      </UiSdkPopoverTrigger>

      <UiSdkPopoverContent
        align="end"
        side="bottom"
        sideOffset={4}
        container={popoverContainer}
        className="w-248 rounded-panel border border-line bg-canvas p-12 text-caption shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-8 border-b border-line/70 pb-8">
          <div className="flex min-w-0 items-center gap-6">
            <span
              className={cn(
                "shrink-0 font-mono text-[11px] font-semibold",
                METHOD_COLORS[request.method],
              )}
            >
              {request.method}
            </span>
            <span className="truncate font-medium text-primary">{request.name}</span>
          </div>
          {hasOverride && (
            <button
              type="button"
              onClick={() => onChange(request.id, null)}
              className="inline-flex shrink-0 cursor-pointer items-center gap-3 text-[11px] text-secondary hover:text-primary"
            >
              <RotateCcw className="size-10" />
              Reset
            </button>
          )}
        </div>

        <div className="mt-10 space-y-10">
          <div className="space-y-4">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-secondary">Retries on failure</span>
              <span className="font-mono text-[11px] text-secondary/80">
                Global: {globalRetries}
              </span>
            </div>
            <div className="flex items-center gap-6">
              <RunnerNumberInput
                min={0}
                max={MAX_REQUEST_RETRIES}
                allowEmpty
                placeholder={`${globalRetries}`}
                value={override?.retries}
                onValueChange={(next) => onChange(request.id, { retries: next })}
                aria-label={`Retries override for ${request.name}`}
                className="h-26 flex-1 px-8 font-mono text-[11px] tabular-nums"
              />
              <div className="flex items-center gap-3">
                {[0, 1, 2, 3].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() =>
                      onChange(request.id, {
                        retries: override?.retries === preset ? undefined : preset,
                      })
                    }
                    className={cn(
                      "cursor-pointer rounded-control border px-6 py-3 font-mono text-[11px] transition-colors",
                      override?.retries === preset
                        ? "border-action/50 bg-action/10 font-semibold text-action"
                        : "border-line bg-field text-secondary hover:text-primary",
                    )}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-secondary">Delay before request (ms)</span>
              <span className="font-mono text-[11px] text-secondary/80">
                Global: {globalDelayMs}ms
              </span>
            </div>
            <div className="flex items-center gap-6">
              <RunnerNumberInput
                min={0}
                max={120000}
                step={50}
                allowEmpty
                placeholder={`${globalDelayMs}`}
                value={override?.delayMs}
                onValueChange={(next) => onChange(request.id, { delayMs: next })}
                aria-label={`Delay ms override for ${request.name}`}
                className="h-26 flex-1 px-8 font-mono text-[11px] tabular-nums"
              />
              <div className="flex items-center gap-3">
                {[
                  { label: "0", value: 0 },
                  { label: "500", value: 500 },
                  { label: "1s", value: 1000 },
                ].map((preset) => (
                  <button
                    key={preset.value}
                    type="button"
                    onClick={() =>
                      onChange(request.id, {
                        delayMs: override?.delayMs === preset.value ? undefined : preset.value,
                      })
                    }
                    className={cn(
                      "cursor-pointer rounded-control border px-6 py-3 font-mono text-[11px] transition-colors",
                      override?.delayMs === preset.value
                        ? "border-action/50 bg-action/10 font-semibold text-action"
                        : "border-line bg-field text-secondary hover:text-primary",
                    )}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <label className="block space-y-4">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-secondary">Retry backoff wait (ms)</span>
              <span className="font-mono text-[11px] text-secondary/80">
                Global: {globalRetryDelayMs}ms
              </span>
            </div>
            <RunnerNumberInput
              min={0}
              max={60000}
              step={50}
              allowEmpty
              placeholder={`${globalRetryDelayMs}`}
              value={override?.retryDelayMs}
              onValueChange={(next) => onChange(request.id, { retryDelayMs: next })}
              aria-label={`Retry backoff override for ${request.name}`}
              className="h-26 px-8 font-mono text-[11px] tabular-nums"
            />
          </label>
        </div>
      </UiSdkPopoverContent>
    </UiSdkPopover>
  );
}
