import { AlertCircle, Calendar, CheckCircle2, Clock } from "lucide-react";
import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { validateCron } from "../api";
import type { ValidateCronResult } from "../types";

export interface CronBuilderProps {
  value: string;
  timezone: string;
  onChange: (value: string) => void;
  onTimezoneChange: (timezone: string) => void;
  className?: string;
}

const PRESETS = [
  { label: "Every 5m", cron: "*/5 * * * *", desc: "Every 5 minutes" },
  { label: "Every 15m", cron: "*/15 * * * *", desc: "Every 15 minutes" },
  { label: "Hourly", cron: "0 * * * *", desc: "Top of every hour" },
  { label: "Daily (09:00)", cron: "0 9 * * *", desc: "Every day at 09:00" },
  { label: "Daily (00:00)", cron: "0 0 * * *", desc: "Every midnight" },
  { label: "Weekdays (09:00)", cron: "0 9 * * 1-5", desc: "Mon-Fri at 09:00" },
  { label: "Weekly (Mon)", cron: "0 0 * * 1", desc: "Every Monday 00:00" },
];

const TIMEZONES = [
  { value: "UTC", label: "UTC (Coordinated Universal Time)" },
  { value: "America/New_York", label: "America/New_York (Eastern)" },
  { value: "America/Chicago", label: "America/Chicago (Central)" },
  { value: "America/Denver", label: "America/Denver (Mountain)" },
  { value: "America/Los_Angeles", label: "America/Los_Angeles (Pacific)" },
  { value: "Europe/London", label: "Europe/London (GMT/BST)" },
  { value: "Europe/Berlin", label: "Europe/Berlin (CET/CEST)" },
  { value: "Asia/Kolkata", label: "Asia/Kolkata (IST)" },
  { value: "Asia/Singapore", label: "Asia/Singapore (SGT)" },
  { value: "Asia/Tokyo", label: "Asia/Tokyo (JST)" },
  { value: "Australia/Sydney", label: "Australia/Sydney (AEST/AEDT)" },
];

export function CronBuilder({
  value,
  timezone,
  onChange,
  onTimezoneChange,
  className,
}: CronBuilderProps) {
  const [validation, setValidation] = React.useState<ValidateCronResult | null>(null);
  const [isValidating, setIsValidating] = React.useState(false);

  // Debounced server validation
  React.useEffect(() => {
    if (!value || !value.trim()) {
      setValidation(null);
      return;
    }

    const timer = setTimeout(async () => {
      setIsValidating(true);
      try {
        const result = await validateCron(value.trim(), timezone);
        setValidation(result);
      } catch {
        setValidation({
          valid: false,
          error: "Failed to validate expression with scheduler service.",
          nextRuns: [],
        });
      } finally {
        setIsValidating(false);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [value, timezone]);

  const formatTimestamp = (ts: number): string => {
    try {
      return new Intl.DateTimeFormat("en-US", {
        timeZone: timezone || "UTC",
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(ts * 1000));
    } catch {
      return new Date(ts * 1000).toISOString();
    }
  };

  return (
    <div className={`space-y-12 ${className || ""}`}>
      {/* Quick Presets */}
      <div className="space-y-6">
        <label className="text-xs font-semibold uppercase tracking-wider text-secondary">
          Cadence Presets
        </label>
        <div className="flex flex-wrap gap-6">
          {PRESETS.map((preset) => {
            const isSelected = value.trim() === preset.cron;
            return (
              <button
                key={preset.cron}
                type="button"
                onClick={() => onChange(preset.cron)}
                className={`inline-flex items-center px-10 py-5 rounded-md text-xs font-medium transition-colors border ${
                  isSelected
                    ? "bg-action text-on-action border-action font-semibold shadow-xs"
                    : "bg-subtle/50 text-secondary border-line hover:bg-subtle hover:text-primary"
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Cron Expression & Timezone Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-12">
        <div className="sm:col-span-2 space-y-4">
          <label className="text-xs font-semibold uppercase tracking-wider text-secondary flex items-center justify-between">
            <span>Cron Expression (min hr dom mon dow)</span>
            {value && validation && (
              <span className="flex items-center gap-4 text-eyebrow">
                {validation.valid ? (
                  <span className="text-[#047857] flex items-center gap-3">
                    <CheckCircle2 className="size-12" /> Valid
                  </span>
                ) : (
                  <span className="text-[#B42318] flex items-center gap-3">
                    <AlertCircle className="size-12" /> Invalid
                  </span>
                )}
              </span>
            )}
          </label>
          <div className="relative">
            <Input
              type="text"
              value={value}
              onChange={(e) => onChange(e.target.value)}
              placeholder="*/5 * * * *"
              className="font-mono text-sm tracking-widest pl-32 h-36"
            />
            <Clock className="size-14 text-secondary absolute left-10 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>
        </div>

        <div className="space-y-4">
          <label className="text-xs font-semibold uppercase tracking-wider text-secondary">
            Timezone
          </label>
          <select
            value={timezone}
            onChange={(e) => onTimezoneChange(e.target.value)}
            className="w-full h-36 rounded-md border border-line bg-canvas px-10 text-xs text-primary focus-visible:outline-2 focus-visible:outline-line-focus cursor-pointer"
          >
            {TIMEZONES.map((tz) => (
              <option key={tz.value} value={tz.value}>
                {tz.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Human Readable Explanation */}
      {validation?.explanation && (
        <div className="rounded-md border border-line/70 bg-canvas-subtle p-10 flex items-start gap-8 text-xs text-secondary">
          <Clock className="size-14 text-action shrink-0 mt-2" />
          <div>
            <span className="font-semibold text-primary">Schedule: </span>
            <span>{validation.explanation}</span>
            <span className="text-muted-foreground ml-4">({timezone})</span>
          </div>
        </div>
      )}

      {/* Validation Error Banner */}
      {validation && !validation.valid && validation.error && (
        <div className="rounded-md border border-[#B42318]/30 bg-[#B42318]/10 p-10 flex items-start gap-8 text-xs text-[#B42318]">
          <AlertCircle className="size-14 shrink-0 mt-2" />
          <span>{validation.error}</span>
        </div>
      )}

      {/* Preview Next 5 Executions */}
      {validation?.valid && validation.nextRuns && validation.nextRuns.length > 0 && (
        <div className="space-y-6 pt-4 border-t border-line/40">
          <label className="text-xs font-semibold uppercase tracking-wider text-secondary flex items-center gap-6">
            <Calendar className="size-12" /> Next 5 Projected Executions
          </label>
          <div className="flex flex-wrap gap-6">
            {validation.nextRuns.map((ts, idx) => (
              <Badge key={ts} variant="secondary" className="font-mono text-eyebrow px-8 py-3">
                <span className="text-secondary/70 mr-4 font-sans font-bold">#{idx + 1}</span>
                {formatTimestamp(ts)}
              </Badge>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
