import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Clock,
  Code2,
  Database,
  Edit2,
  ExternalLink,
  Flame,
  Gauge,
  History,
  MoreVertical,
  Network,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  Terminal,
  Trash2,
  XCircle,
} from "lucide-react";
import * as React from "react";
import { useServerChanges } from "@/api/live-sync";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/sonner";
import { Switch } from "@/components/ui/switch";
import { formatRelativeTime } from "@/lib/format";
import { AppLayout } from "../../shell/app-layout";
import { deleteSchedule, fetchSchedules, toggleSchedule, triggerSchedule } from "./api";
import { CreateScheduleDialog } from "./components/create-schedule-dialog";
import { RunHistoryDrawer } from "./components/run-history-drawer";
import type { RunStatus, ScheduledJob, Subsystem } from "./types";

const SUBSYSTEM_TABS: {
  id: Subsystem | "all";
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: "all", label: "All Subsystems", icon: Clock },
  { id: "api_client", label: "API Client", icon: Send },
  { id: "database", label: "Database", icon: Database },
  { id: "loadtest", label: "Load Tests", icon: Gauge },
  { id: "custom_tool", label: "Custom Tools", icon: Terminal },
  { id: "tunnel", label: "Tunnels", icon: Network },
  { id: "marimo", label: "Notebooks", icon: Code2 },
];

const statusBadgeVariant = (status: RunStatus | null): BadgeProps["variant"] => {
  if (!status) return "secondary";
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

const subsystemIcon = (subsystem: Subsystem) => {
  switch (subsystem) {
    case "api_client":
      return <Send className="size-13 text-action" />;
    case "database":
      return <Database className="size-13 text-[#047857]" />;
    case "loadtest":
      return <Gauge className="size-13 text-[#6d28d9]" />;
    case "custom_tool":
      return <Terminal className="size-13 text-[#d29922]" />;
    case "tunnel":
      return <Network className="size-13 text-[#0284c7]" />;
    case "marimo":
      return <Code2 className="size-13 text-[#e11d48]" />;
    default:
      return <Clock className="size-13 text-secondary" />;
  }
};

function formatRelative(timestampMs: number | null): string {
  if (timestampMs === null || timestampMs === undefined) return "Never";
  return formatRelativeTime(timestampMs);
}

export function SchedulesScreen() {
  const [activeTab, setActiveTab] = React.useState<Subsystem | "all">("all");
  const [search, setSearch] = React.useState("");
  const [jobs, setJobs] = React.useState<ScheduledJob[]>([]);
  const [isLoading, setIsLoading] = React.useState(true);

  // Modals & Drawers
  const [isCreateOpen, setIsCreateOpen] = React.useState(false);
  const [jobToEdit, setJobToEdit] = React.useState<ScheduledJob | null>(null);
  const [historyJob, setHistoryJob] = React.useState<ScheduledJob | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<ScheduledJob | null>(null);
  const [triggeringJobId, setTriggeringJobId] = React.useState<string | null>(null);

  const loadJobs = React.useCallback(async () => {
    setIsLoading(true);
    try {
      const data = await fetchSchedules(activeTab === "all" ? undefined : activeTab);
      setJobs(data);
    } catch {
      toast.error("Failed to load scheduled jobs.");
    } finally {
      setIsLoading(false);
    }
  }, [activeTab]);

  useServerChanges(["schedules"], () => void loadJobs());

  React.useEffect(() => {
    loadJobs();
  }, [loadJobs]);

  const handleToggle = async (job: ScheduledJob) => {
    const nextState = !job.enabled;
    try {
      const updated = await toggleSchedule(job.id, nextState);
      setJobs((prev) => prev.map((j) => (j.id === updated.id ? updated : j)));
      toast.success(`Schedule "${job.name}" is now ${nextState ? "active" : "paused"}.`);
    } catch {
      toast.error("Failed to toggle schedule state.");
    }
  };

  const handleTrigger = async (job: ScheduledJob) => {
    setTriggeringJobId(job.id);
    try {
      const res = await triggerSchedule(job.id);
      toast.success(`Triggered execution for "${job.name}" (Run ID #${res.runId.slice(0, 8)}).`);
      loadJobs();
    } catch (err: any) {
      toast.error(err?.message || "Failed to trigger schedule.");
    } finally {
      setTriggeringJobId(null);
    }
  };

  const handleDelete = (job: ScheduledJob) => {
    setDeleteTarget(job);
  };

  const executeDelete = async (job: ScheduledJob) => {
    try {
      await deleteSchedule(job.id);
      setJobs((prev) => prev.filter((j) => j.id !== job.id));
      toast.success(`Schedule "${job.name}" deleted.`);
    } catch {
      toast.error("Failed to delete schedule.");
    }
  };

  const filteredJobs = React.useMemo(() => {
    let result = jobs;
    if (activeTab !== "all") {
      result = result.filter((j) => j.subsystem === activeTab);
    }
    if (search.trim()) {
      const term = search.toLowerCase();
      result = result.filter(
        (j) =>
          j.name.toLowerCase().includes(term) ||
          (j.description && j.description.toLowerCase().includes(term)) ||
          (j.cronExpression && j.cronExpression.toLowerCase().includes(term)),
      );
    }
    return result;
  }, [jobs, activeTab, search]);

  // Metric counts
  const enabledCount = jobs.filter((j) => j.enabled).length;
  const nextJob = jobs
    .filter((j) => j.enabled && j.nextRunAt)
    .sort((a, b) => (a.nextRunAt || 0) - (b.nextRunAt || 0))[0];

  return (
    <AppLayout>
      <div className="space-y-20">
        {/* Top Header Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-12 pb-16 border-b border-line">
          <div>
            <div className="flex items-center gap-8">
              <h1 className="text-xl font-bold text-primary tracking-tight">Schedules & Crons</h1>
              <Badge variant="secondary" className="font-mono text-eyebrow">
                SQLite WAL Engine
              </Badge>
            </div>
            <p className="text-xs text-secondary mt-2">
              Automate periodic execution, health sweeps, synthetic traffic, and background jobs
              with zero secrets stored in plaintext.
            </p>
          </div>

          <div className="flex items-center gap-8">
            <Button
              variant="outline"
              size="sm"
              onClick={loadJobs}
              disabled={isLoading}
              title="Refresh schedules"
            >
              <RefreshCw className={`size-13 ${isLoading ? "animate-spin" : ""}`} />
              Refresh
            </Button>
            <Button
              variant="default"
              size="sm"
              onClick={() => {
                setJobToEdit(null);
                setIsCreateOpen(true);
              }}
            >
              <Plus className="size-14" />
              New Schedule
            </Button>
          </div>
        </div>

        {/* Metrics Row */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-12">
          <div className="p-16 rounded-xl border border-line bg-canvas-subtle/40 space-y-4">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-secondary">
              <span>Active Schedules</span>
              <Clock className="size-14 text-action" />
            </div>
            <div className="text-2xl font-bold text-primary font-mono">
              {enabledCount}{" "}
              <span className="text-xs font-normal text-secondary">/ {jobs.length} total</span>
            </div>
          </div>

          <div className="p-16 rounded-xl border border-line bg-canvas-subtle/40 space-y-4">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-secondary">
              <span>Next Upcoming Run</span>
              <Calendar className="size-14 text-[#047857]" />
            </div>
            <div className="text-sm font-semibold text-primary font-mono truncate">
              {nextJob ? (
                <span className="flex items-center gap-6">
                  <Badge variant="good" className="text-eyebrow">
                    {formatRelative(nextJob.nextRunAt)}
                  </Badge>
                  <span className="truncate text-secondary font-sans font-medium text-xs">
                    {nextJob.name}
                  </span>
                </span>
              ) : (
                <span className="text-secondary text-xs font-sans">None scheduled</span>
              )}
            </div>
          </div>

          <div className="p-16 rounded-xl border border-line bg-canvas-subtle/40 space-y-4">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-secondary">
              <span>Execution Security</span>
              <Badge variant="outline" className="text-[11px]">
                Vault Sealed
              </Badge>
            </div>
            <div className="text-xs text-secondary leading-snug">
              Configs sealed with{" "}
              <span className="text-primary font-semibold">TunnelVault AES-256-GCM</span>.
              Credentials never leak into logs.
            </div>
          </div>
        </div>

        {/* Tabs & Search Filter Strip */}
        <div className="space-y-12">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-12 border-b border-line pb-8">
            {/* Horizontal Subsystem Tabs */}
            <div className="flex items-center gap-4 overflow-x-auto no-scrollbar">
              {SUBSYSTEM_TABS.map((tab) => {
                const Icon = tab.icon;
                const isSelected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`inline-flex items-center gap-6 px-12 py-6 rounded-md text-xs font-medium transition-colors shrink-0 ${
                      isSelected
                        ? "bg-action text-on-action font-semibold shadow-xs"
                        : "text-secondary hover:text-primary hover:bg-subtle"
                    }`}
                  >
                    <Icon className="size-13" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Search Input */}
            <div className="relative w-full sm:w-64 shrink-0">
              <Input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search schedules or crons..."
                className="h-32 text-xs pl-28"
              />
              <Search className="size-13 text-secondary absolute left-8 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>
          </div>
        </div>

        {/* Schedules Data Table */}
        <div className="rounded-xl border border-line bg-canvas overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-line bg-canvas-subtle/60 text-secondary font-semibold uppercase tracking-wider text-[11px]">
                  <th className="py-10 px-14 w-40 text-center">Active</th>
                  <th className="py-10 px-14">Schedule & Subsystem</th>
                  <th className="py-10 px-14">Cadence</th>
                  <th className="py-10 px-14">Last Run</th>
                  <th className="py-10 px-14">Next Run</th>
                  <th className="py-10 px-14 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60">
                {isLoading ? (
                  Array.from({ length: 5 }).map((_, i) => (
                    <tr key={`skeleton-${i}`} aria-hidden="true">
                      <td className="py-12 px-14"><Skeleton className="h-12 w-3/4" /></td>
                      <td className="py-12 px-14"><Skeleton className="h-12 w-2/3" /></td>
                      <td className="py-12 px-14"><Skeleton className="h-12 w-1/2" /></td>
                      <td className="py-12 px-14"><Skeleton className="h-12 w-1/2" /></td>
                      <td className="py-12 px-14"><Skeleton className="h-12 w-1/2" /></td>
                      <td className="py-12 px-14"><Skeleton className="ml-auto h-12 w-48" /></td>
                    </tr>
                  ))
                ) : filteredJobs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-40 text-center text-secondary">
                      <Clock className="size-28 mx-auto mb-8 text-secondary/40" />
                      <p className="font-semibold text-primary">No schedules found</p>
                      <p className="text-eyebrow text-secondary mt-2">
                        {search
                          ? "Try adjusting your search criteria."
                          : "Create your first automated schedule to get started."}
                      </p>
                      {!search && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="mt-12"
                          onClick={() => {
                            setJobToEdit(null);
                            setIsCreateOpen(true);
                          }}
                        >
                          <Plus className="size-13" /> Create Schedule
                        </Button>
                      )}
                    </td>
                  </tr>
                ) : (
                  filteredJobs.map((job) => (
                    <tr key={job.id} className="hover:bg-subtle/30 transition-colors group">
                      {/* Active Toggle Switch */}
                      <td className="py-12 px-14 text-center align-middle">
                        <Switch
                          checked={job.enabled}
                          onCheckedChange={() => handleToggle(job)}
                          aria-label={`Toggle ${job.name}`}
                        />
                      </td>

                      {/* Name & Subsystem */}
                      <td className="py-12 px-14 align-middle">
                        <div className="flex items-start gap-10">
                          <div className="size-28 rounded-md bg-canvas-subtle border border-line flex items-center justify-center shrink-0 mt-2">
                            {subsystemIcon(job.subsystem)}
                          </div>
                          <div>
                            <div className="font-semibold text-primary hover:text-action transition-colors flex items-center gap-6">
                              <span>{job.name}</span>
                              <Badge
                                variant="outline"
                                className="text-[11px] uppercase font-mono px-5 py-1"
                              >
                                {job.subsystem}
                              </Badge>
                            </div>
                            {job.description && (
                              <p className="text-secondary text-eyebrow line-clamp-1 mt-1">
                                {job.description}
                              </p>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* Cadence */}
                      <td className="py-12 px-14 align-middle">
                        {job.cronExpression ? (
                          <div className="space-y-2">
                            <span className="font-mono font-semibold text-primary bg-subtle px-6 py-2 rounded border border-line/60">
                              {job.cronExpression}
                            </span>
                            <div className="text-[11px] text-secondary">
                              Timezone: <span className="font-mono">{job.timezone}</span>
                            </div>
                          </div>
                        ) : job.oneShotAt ? (
                          <div className="space-y-2">
                            <Badge variant="secondary">One-Shot</Badge>
                            <div className="text-[11px] text-secondary font-mono">
                              {new Date(job.oneShotAt).toLocaleString()}
                            </div>
                          </div>
                        ) : (
                          <span className="text-secondary text-eyebrow">Manual only</span>
                        )}
                      </td>

                      {/* Last Run */}
                      <td className="py-12 px-14 align-middle">
                        {job.lastRunAt ? (
                          <div className="space-y-2">
                            <Badge
                              variant={statusBadgeVariant(job.lastRunStatus)}
                              className="text-[11px] py-1 px-6 capitalize"
                            >
                              {job.lastRunStatus || "Unknown"}
                            </Badge>
                            <div className="text-[11px] text-secondary">
                              {formatRelative(job.lastRunAt)}
                            </div>
                          </div>
                        ) : (
                          <span className="text-secondary text-eyebrow">No runs yet</span>
                        )}
                      </td>

                      {/* Next Run */}
                      <td className="py-12 px-14 align-middle font-mono">
                        {job.enabled && job.nextRunAt ? (
                          <div className="space-y-2">
                            <div className="font-semibold text-primary">
                              {formatRelative(job.nextRunAt)}
                            </div>
                            <div className="text-[11px] text-secondary font-normal">
                              {new Date(job.nextRunAt).toLocaleTimeString([], {
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </div>
                          </div>
                        ) : (
                          <span className="text-secondary text-eyebrow">--</span>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="py-12 px-14 text-right align-middle">
                        <div className="flex items-center justify-end gap-6">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            onClick={() => handleTrigger(job)}
                            disabled={triggeringJobId === job.id}
                            title="Run Now"
                            className="text-action hover:text-action-hover hover:bg-action/10"
                          >
                            <Play
                              className={`size-13 ${triggeringJobId === job.id ? "animate-pulse" : ""}`}
                            />
                          </Button>

                          <Button
                            variant="ghost"
                            size="icon-sm"
                            onClick={() => setHistoryJob(job)}
                            title="Execution Logs & Runs"
                            className="text-secondary hover:text-primary"
                          >
                            <Terminal className="size-13" />
                          </Button>

                          <Button
                            variant="ghost"
                            size="icon-sm"
                            onClick={() => {
                              setJobToEdit(job);
                              setIsCreateOpen(true);
                            }}
                            title="Edit Schedule"
                            className="text-secondary hover:text-primary"
                          >
                            <Edit2 className="size-13" />
                          </Button>

                          <Button
                            variant="ghost"
                            size="icon-sm"
                            onClick={() => handleDelete(job)}
                            title="Delete Schedule"
                            className="text-[#B42318] hover:bg-[#B42318]/10"
                          >
                            <Trash2 className="size-13" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Dialogs & Drawers */}
        <CreateScheduleDialog
          open={isCreateOpen}
          onOpenChange={setIsCreateOpen}
          onSaved={() => {
            loadJobs();
          }}
          jobToEdit={jobToEdit}
        />

        <RunHistoryDrawer
          job={historyJob}
          open={!!historyJob}
          onOpenChange={(isOpen) => {
            if (!isOpen) setHistoryJob(null);
          }}
        />

        <ConfirmDialog
          open={deleteTarget !== null}
          onOpenChange={(open) => {
            if (!open) setDeleteTarget(null);
          }}
          title={deleteTarget ? `Delete schedule "${deleteTarget.name}"?` : "Delete schedule?"}
          description="This action cannot be undone."
          confirmLabel="Delete"
          destructive
          onConfirm={() => {
            if (deleteTarget) void executeDelete(deleteTarget);
          }}
        />
      </div>
    </AppLayout>
  );
}

export default SchedulesScreen;
