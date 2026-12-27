import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Flame,
  Loader2,
  RefreshCw,
  Search,
  Terminal,
  XCircle,
} from "lucide-react";
import * as React from "react";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { toast } from "@/components/ui/sonner";
import { cancelScheduleRun, fetchRunLogs, fetchScheduleRuns } from "../api";
import type { JobRun, JobRunLog, LogLevel, RunStatus, ScheduledJob } from "../types";

export interface RunHistoryDrawerProps {
  job: ScheduledJob | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const statusBadgeVariant = (status: RunStatus): BadgeProps["variant"] => {
  switch (status) {
    case "success":
      return "good";
    case "failure":
    case "timeout":
      return "bad";
    case "running":
      return "info";
    case "misfired":
    case "cancelled":
      return "warn";
    case "pending":
    default:
      return "secondary";
  }
};

const statusIcon = (status: RunStatus) => {
  switch (status) {
    case "success":
      return <CheckCircle2 className="size-13 text-[#047857]" />;
    case "failure":
    case "timeout":
      return <XCircle className="size-13 text-[#B42318]" />;
    case "running":
      return <Loader2 className="size-13 text-[#1d4ed8] animate-spin" />;
    case "misfired":
    case "cancelled":
      return <AlertCircle className="size-13 text-[#92400e]" />;
    default:
      return <Clock className="size-13 text-secondary" />;
  }
};

const logLevelVariant = (level: LogLevel): BadgeProps["variant"] => {
  switch (level) {
    case "ERROR":
    case "STDERR":
      return "bad";
    case "WARN":
      return "warn";
    case "INFO":
      return "info";
    case "DEBUG":
    default:
      return "secondary";
  }
};

export function RunHistoryDrawer({ job, open, onOpenChange }: RunHistoryDrawerProps) {
  const [runs, setRuns] = React.useState<JobRun[]>([]);
  const [selectedRun, setSelectedRun] = React.useState<JobRun | null>(null);
  const [logs, setLogs] = React.useState<JobRunLog[]>([]);
  const [isLoadingRuns, setIsLoadingRuns] = React.useState(false);
  const [isLoadingLogs, setIsLoadingLogs] = React.useState(false);
  const [isCancellingRun, setIsCancellingRun] = React.useState(false);
  const [logFilter, setLogFilter] = React.useState("");

  const loadRuns = React.useCallback(async () => {
    if (!job) return;
    setIsLoadingRuns(true);
    try {
      const data = await fetchScheduleRuns(job.id, 50);
      setRuns(data);
      setSelectedRun((prev) => {
        if (!prev) return data[0] ?? null;
        return data.find((r) => r.id === prev.id) ?? data[0] ?? null;
      });
    } catch {
      toast.error("Failed to load run history.");
    } finally {
      setIsLoadingRuns(false);
    }
  }, [job]);

  const handleCancelRun = async (runId: string) => {
    setIsCancellingRun(true);
    try {
      const updated = await cancelScheduleRun(runId);
      setRuns((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      setSelectedRun((prev) => (prev?.id === updated.id ? updated : prev));
      toast.success(`Cancelled run #${runId.slice(0, 8)}.`);
      await loadLogs(runId);
    } catch (err: any) {
      toast.error(err?.message || "Failed to cancel run.");
    } finally {
      setIsCancellingRun(false);
    }
  };

  const loadLogs = React.useCallback(async (runId: string) => {
    setIsLoadingLogs(true);
    try {
      const data = await fetchRunLogs(runId, 1000);
      setLogs(data);
    } catch {
      toast.error("Failed to load run logs.");
    } finally {
      setIsLoadingLogs(false);
    }
  }, []);

  React.useEffect(() => {
    if (open && job) {
      loadRuns();
    } else {
      setRuns([]);
      setSelectedRun(null);
      setLogs([]);
    }
  }, [open, job, loadRuns]);

  React.useEffect(() => {
    if (selectedRun) {
      loadLogs(selectedRun.id);
    } else {
      setLogs([]);
    }
  }, [selectedRun, loadLogs]);

  const handleCopyLogs = () => {
    if (!logs.length) return;
    const text = logs
      .map((l) => `[${new Date(l.timestamp).toISOString()}] [${l.level}] #${l.seq} ${l.message}`)
      .join("\n");
    navigator.clipboard.writeText(text);
    toast.success("Execution logs copied to clipboard.");
  };

  const filteredLogs = React.useMemo(() => {
    if (!logFilter.trim()) return logs;
    const term = logFilter.toLowerCase();
    return logs.filter(
      (l) => l.message.toLowerCase().includes(term) || l.level.toLowerCase().includes(term),
    );
  }, [logs, logFilter]);

  const formatDuration = (ms: number | null): string => {
    if (ms === null || ms === undefined) return "--";
    if (ms < 1000) return `${ms}ms`;
    return `${(ms / 1000).toFixed(2)}s`;
  };

  const formatTimestamp = (tsMs: number | null): string => {
    if (!tsMs) return "--";
    return new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).format(new Date(tsMs));
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full sm:max-w-3xl p-0 flex flex-col h-full bg-canvas border-l border-line"
      >
        {/* Header */}
        <SheetHeader className="p-20 pb-16 border-b border-line shrink-0 bg-canvas-subtle/30">
          <div className="flex items-center justify-between">
            <div>
              <div className="flex items-center gap-8">
                <SheetTitle className="text-base font-semibold text-primary">
                  Execution History & Telemetry
                </SheetTitle>
                {job && (
                  <Badge variant="outline" className="font-mono text-eyebrow uppercase">
                    {job.subsystem}
                  </Badge>
                )}
              </div>
              <SheetDescription className="text-xs text-secondary mt-2">
                {job?.name} &bull; Timezone: {job?.timezone}
              </SheetDescription>
            </div>
            <div className="flex items-center gap-6">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  loadRuns();
                  if (selectedRun) loadLogs(selectedRun.id);
                }}
                disabled={isLoadingRuns || isLoadingLogs}
                title="Refresh history"
              >
                <RefreshCw
                  className={`size-13 ${isLoadingRuns || isLoadingLogs ? "animate-spin" : ""}`}
                />
                Refresh
              </Button>
            </div>
          </div>
        </SheetHeader>

        {/* Content Body: Split View (Runs List on Left / Logs on Right) */}
        <div className="flex-1 flex flex-col sm:flex-row overflow-hidden divide-y sm:divide-y-0 sm:divide-x divide-line">
          {/* Left Column: Runs list */}
          <div className="w-full sm:w-[280px] shrink-0 flex flex-col bg-canvas">
            <div className="p-10 border-b border-line/60 flex items-center justify-between bg-canvas-subtle/20">
              <span className="text-xs font-semibold uppercase tracking-wider text-secondary">
                Runs ({runs.length})
              </span>
              {isLoadingRuns && <Loader2 className="size-13 text-secondary animate-spin" />}
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-line/40">
              {runs.length === 0 && !isLoadingRuns ? (
                <div className="p-24 text-center text-xs text-secondary">
                  No executions recorded yet.
                </div>
              ) : (
                runs.map((run) => {
                  const isSelected = selectedRun?.id === run.id;
                  return (
                    <button
                      key={run.id}
                      type="button"
                      onClick={() => setSelectedRun(run)}
                      className={`w-full text-left p-12 transition-colors flex flex-col gap-4 ${
                        isSelected
                          ? "bg-action/10 border-l-3 border-l-action"
                          : "hover:bg-subtle/50"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-eyebrow font-mono text-secondary">
                          #{run.id.slice(0, 8)}
                        </span>
                        <Badge
                          variant={statusBadgeVariant(run.status)}
                          className="text-[10px] py-1 px-5"
                        >
                          <span className="flex items-center gap-3">
                            {statusIcon(run.status)}
                            {run.status}
                          </span>
                        </Badge>
                      </div>

                      <div className="flex items-center justify-between text-xs text-primary font-medium">
                        <span>{formatTimestamp(run.startedAt || run.scheduledAt)}</span>
                        <span className="font-mono text-secondary text-eyebrow">
                          {formatDuration(run.durationMs)}
                        </span>
                      </div>

                      <div className="flex items-center gap-4 text-eyebrow text-secondary">
                        <span className="capitalize">{run.triggerType} trigger</span>
                        {run.attempt > 1 && <span>&bull; retry #{run.attempt}</span>}
                      </div>

                      {run.errorMessage && (
                        <p className="text-[11px] text-[#B42318] line-clamp-1 truncate mt-2 font-mono">
                          {run.errorMessage}
                        </p>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Column: Execution Telemetry & Logs */}
          <div className="flex-1 flex flex-col bg-canvas-subtle/10 overflow-hidden">
            {selectedRun ? (
              <>
                {/* Run Metadata Strip */}
                <div className="p-12 border-b border-line bg-canvas shrink-0 space-y-8">
                  <div className="flex flex-wrap items-center justify-between gap-8">
                    <div className="flex items-center gap-8">
                      <span className="font-mono text-xs font-semibold text-primary">
                        Run ID: {selectedRun.id}
                      </span>
                      <Badge variant={statusBadgeVariant(selectedRun.status)}>
                        {selectedRun.status}
                      </Badge>
                      <Badge variant="outline">{selectedRun.triggerType}</Badge>
                    </div>

                    <div className="flex items-center gap-6">
                      {(selectedRun.status === "running" || selectedRun.status === "pending") && (
                        <Button
                          variant="outline"
                          size="xs"
                          onClick={() => handleCancelRun(selectedRun.id)}
                          disabled={isCancellingRun}
                          className="text-[#B42318] border-[#B42318]/40 hover:bg-[#B42318]/10"
                          title="Cancel running job"
                        >
                          <XCircle className="size-12" />
                          {isCancellingRun ? "Cancelling..." : "Cancel Run"}
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={handleCopyLogs}
                        disabled={!logs.length}
                        title="Copy logs to clipboard"
                      >
                        <Copy className="size-12" /> Copy Logs
                      </Button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-8 text-xs pt-4 border-t border-line/40">
                    <div>
                      <div className="text-eyebrow text-secondary">Scheduled</div>
                      <div className="font-mono text-primary">
                        {formatTimestamp(selectedRun.scheduledAt)}
                      </div>
                    </div>
                    <div>
                      <div className="text-eyebrow text-secondary">Started</div>
                      <div className="font-mono text-primary">
                        {formatTimestamp(selectedRun.startedAt)}
                      </div>
                    </div>
                    <div>
                      <div className="text-eyebrow text-secondary">Duration</div>
                      <div className="font-mono text-primary">
                        {formatDuration(selectedRun.durationMs)}
                      </div>
                    </div>
                    <div>
                      <div className="text-eyebrow text-secondary">Exit Code</div>
                      <div className="font-mono text-primary">
                        {selectedRun.exitCode !== null ? selectedRun.exitCode : "--"}
                      </div>
                    </div>
                  </div>

                  {selectedRun.errorMessage && (
                    <div className="rounded-md border border-[#B42318]/30 bg-[#B42318]/10 p-8 text-xs text-[#B42318] flex items-start gap-6 font-mono">
                      <AlertCircle className="size-14 shrink-0 mt-2" />
                      <div>
                        <div className="font-bold">Execution Failed</div>
                        <div className="whitespace-pre-wrap">{selectedRun.errorMessage}</div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Filter Bar */}
                <div className="p-8 border-b border-line bg-canvas flex items-center gap-8 shrink-0">
                  <div className="relative flex-1">
                    <Input
                      type="text"
                      value={logFilter}
                      onChange={(e) => setLogFilter(e.target.value)}
                      placeholder="Filter console log output..."
                      className="h-28 text-xs pl-26 font-mono"
                    />
                    <Search className="size-12 text-secondary absolute left-8 top-1/2 -translate-y-1/2 pointer-events-none" />
                  </div>
                  <span className="text-eyebrow text-secondary font-mono shrink-0">
                    {filteredLogs.length} / {logs.length} events
                  </span>
                </div>

                {/* Monospace Log Viewer */}
                <div className="flex-1 overflow-y-auto p-12 font-mono text-xs space-y-4 bg-[#0d1117] text-[#e6edf3] select-text">
                  {isLoadingLogs ? (
                    <div className="flex items-center justify-center p-24 text-secondary gap-8">
                      <Loader2 className="size-14 animate-spin" />
                      <span>Streaming execution logs...</span>
                    </div>
                  ) : filteredLogs.length === 0 ? (
                    <div className="p-24 text-center text-[#8b949e]">
                      {logs.length === 0
                        ? "No console output recorded for this run."
                        : "No logs matched your filter."}
                    </div>
                  ) : (
                    filteredLogs.map((log) => (
                      <div
                        key={log.id}
                        className="flex items-start gap-8 leading-relaxed hover:bg-[#161b22] px-6 py-2 rounded"
                      >
                        <span className="text-[#6e7681] text-eyebrow shrink-0 w-32 select-none">
                          #{log.seq}
                        </span>
                        <span className="text-[#8b949e] text-eyebrow shrink-0 select-none">
                          {new Date(log.timestamp).toISOString().slice(11, 23)}
                        </span>
                        <span
                          className={`text-eyebrow font-bold px-4 py-1 rounded shrink-0 ${
                            log.level === "ERROR" || log.level === "STDERR"
                              ? "bg-[#f85149]/20 text-[#f85149]"
                              : log.level === "WARN"
                                ? "bg-[#d29922]/20 text-[#d29922]"
                                : log.level === "INFO"
                                  ? "bg-[#58a6ff]/20 text-[#58a6ff]"
                                  : "text-[#8b949e]"
                          }`}
                        >
                          {log.level}
                        </span>
                        <span className="text-[#f0f6fc] break-all whitespace-pre-wrap flex-1">
                          {log.message}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center p-24 text-center text-secondary">
                <Terminal className="size-32 text-secondary/40 mb-10" />
                <p className="text-xs">Select an execution run on the left to inspect logs.</p>
              </div>
            )}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
