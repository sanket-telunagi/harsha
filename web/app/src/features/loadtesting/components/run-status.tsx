import { Badge, type BadgeProps } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { RunState, RunView } from "../api";

const STATE: Record<RunState, { label: string; variant: NonNullable<BadgeProps["variant"]> }> = {
  starting: { label: "Starting", variant: "info" },
  running: { label: "Running", variant: "good" },
  stopping: { label: "Stopping", variant: "warn" },
  completed: { label: "Passed", variant: "good" },
  failed: { label: "Failed", variant: "bad" },
  cancelled: { label: "Cancelled", variant: "secondary" },
  lost: { label: "Lost", variant: "bad" },
};

export const isLive = (state: RunState) =>
  state === "starting" || state === "running" || state === "stopping";

export function runOutcome(run: RunView): {
  label: string;
  variant: NonNullable<BadgeProps["variant"]>;
} {
  if (run.state === "completed" && run.thresholdsFailed) {
    return { label: "Thresholds failed", variant: "bad" };
  }
  return STATE[run.state];
}

export function RunStateBadge({ run, className }: { run: RunView; className?: string }) {
  const { label, variant } = runOutcome(run);
  return (
    <Badge variant={variant} className={cn("shrink-0", className)}>
      {isLive(run.state) && (
        <span className="loadtest-pulse size-6 rounded-full bg-[currentColor]" />
      )}
      {label}
    </Badge>
  );
}

export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function formatWhen(ms: number): string {
  const diff = Date.now() - ms;
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}
