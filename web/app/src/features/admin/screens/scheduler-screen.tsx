import { useNavigate, useSearch } from "@tanstack/react-router";
import { Play } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/sonner";
import { apiErrorState } from "../../auth/form";
import {
  adminApi,
  type AdminSchedulerJobRow,
  type AdminSchedulerJobsResponse,
  type AdminSchedulerRunRow,
  type AdminSchedulerRunsResponse,
  formatRelativeTime,
} from "../api";
import { type AdminColumn, AdminDataTable, DataTableToolbar } from "../components/data-table";
import { SchedulerOutcomesChart } from "../components/scheduler-outcomes-chart";
import type { AdminListSearch } from "../search";

export function AdminSchedulerScreen() {
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as AdminListSearch;
  const activeTab =
    search.tab === "maintenance" || search.tab === "runs" ? search.tab : "jobs";
  const page = search.page ?? 1;
  const pageSize = search.pageSize ?? 25;
  const q = search.q ?? "";
  const status = search.status ?? "";

  const [jobsData, setJobsData] = useState<AdminSchedulerJobsResponse | null>(null);
  const [runsData, setRunsData] = useState<AdminSchedulerRunsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [runningTask, setRunningTask] = useState<string | null>(null);

  const updateSearch = useCallback(
    (patch: Partial<AdminListSearch>) => {
      void navigate({ to: "/admin/scheduler", search: { ...search, ...patch } });
    },
    [navigate, search],
  );

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    if (activeTab === "runs") {
      adminApi
        .getSchedulerRuns({ page, pageSize, q, status })
        .then(setRunsData)
        .catch((err: unknown) =>
          setError(apiErrorState(err).formMessage ?? "Failed to load scheduler runs."),
        )
        .finally(() => setLoading(false));
    } else {
      adminApi
        .getSchedulerJobs()
        .then(setJobsData)
        .catch((err: unknown) =>
          setError(apiErrorState(err).formMessage ?? "Failed to load scheduler jobs."),
        )
        .finally(() => setLoading(false));
    }
  }, [activeTab, page, pageSize, q, status]);

  useEffect(() => {
    load();
  }, [load]);

  const handleRunMaintenance = async (taskId: string) => {
    setRunningTask(taskId);
    try {
      const res = await adminApi.runMaintenanceTask(taskId);
      toast.success(`Completed ${taskId}: ${JSON.stringify(res)}`);
      load();
    } catch (err: unknown) {
      toast.error(apiErrorState(err).formMessage ?? `Failed running ${taskId}.`);
    } finally {
      setRunningTask(null);
    }
  };

  const jobColumns: AdminColumn<AdminSchedulerJobRow>[] = [
    {
      id: "name",
      header: "Job",
      cell: (r) => (
        <div className="flex flex-col">
          <span className="text-label-strong text-primary">{r.name}</span>
          <span className="font-mono text-[11px] text-secondary">{r.subsystem}</span>
        </div>
      ),
    },
    {
      id: "team",
      header: "Team",
      className: "text-caption text-secondary",
      cell: (r) => r.teamName ?? r.teamId ?? "Personal / Global",
    },
    {
      id: "cron",
      header: "Schedule",
      className: "font-mono text-[11px] text-primary",
      cell: (r) => (r.cronExpression ? `${r.cronExpression} (${r.timezone})` : "one-shot"),
    },
    {
      id: "state",
      header: "Enabled",
      cell: (r) => (
        <Badge variant={r.enabled ? "good" : "secondary"}>{r.enabled ? "enabled" : "paused"}</Badge>
      ),
    },
    {
      id: "last",
      header: "Last Run",
      className: "text-caption text-secondary tabular-nums whitespace-nowrap",
      cell: (r) =>
        r.lastRunStatus ? (
          <div className="flex items-center gap-6">
            <Badge
              variant={
                r.lastRunStatus === "success"
                  ? "good"
                  : r.lastRunStatus === "running"
                    ? "info"
                    : "bad"
              }
            >
              {r.lastRunStatus}
            </Badge>
            <span>{formatRelativeTime(r.lastRunAt)}</span>
          </div>
        ) : (
          "Never"
        ),
    },
    {
      id: "worker",
      header: "Lock",
      className: "font-mono text-[11px] text-secondary",
      cell: (r) => r.lockedBy ?? "—",
    },
  ];

  const runColumns: AdminColumn<AdminSchedulerRunRow>[] = [
    {
      id: "job",
      header: "Job",
      cell: (r) => (
        <div className="flex flex-col">
          <span className="text-label text-primary">{r.jobName ?? r.jobId}</span>
          <span className="font-mono text-[11px] text-secondary">{r.subsystem}</span>
        </div>
      ),
    },
    {
      id: "status",
      header: "Status",
      cell: (r) => (
        <Badge
          variant={
            r.status === "success" ? "good" : r.status === "running" ? "info" : "bad"
          }
        >
          {r.status}
        </Badge>
      ),
    },
    {
      id: "trigger",
      header: "Trigger",
      cell: (r) => <Badge variant="outline">{r.triggerType}</Badge>,
    },
    {
      id: "attempt",
      header: "Attempt",
      className: "tabular-nums text-caption text-secondary",
      cell: (r) => `#${r.attempt}`,
    },
    {
      id: "duration",
      header: "Duration",
      className: "font-mono text-caption text-secondary tabular-nums",
      cell: (r) => (r.durationMs !== null ? `${r.durationMs} ms` : "—"),
    },
    {
      id: "when",
      header: "Created",
      className: "text-caption text-secondary tabular-nums whitespace-nowrap",
      cell: (r) => formatRelativeTime(r.createdAt),
    },
  ];

  return (
    <div className="flex flex-col gap-16">
      <Tabs
        value={activeTab}
        onValueChange={(val) =>
          updateSearch({ tab: val === "jobs" ? undefined : val, page: undefined })
        }
      >
        <TabsList>
          <TabsTrigger value="jobs">All Team Schedules</TabsTrigger>
          <TabsTrigger value="maintenance">Maintenance Crons</TabsTrigger>
          <TabsTrigger value="runs">Run History</TabsTrigger>
        </TabsList>
      </Tabs>

      {activeTab === "jobs" && (
        <AdminDataTable
          rows={jobsData?.jobs ?? []}
          columns={jobColumns}
          getRowId={(r) => r.id}
          loading={loading}
          error={error}
          emptyTitle="No scheduled jobs across teams"
        />
      )}

      {activeTab === "maintenance" && (
        <div className="grid grid-cols-1 gap-12 md:grid-cols-2">
          {(jobsData?.maintenance ?? []).map((task) => (
            <div
              key={task.id}
              className="flex flex-col justify-between gap-12 rounded-lg border border-line bg-field p-16"
            >
              <div className="flex flex-col gap-4">
                <div className="flex items-center justify-between gap-8">
                  <span className="text-label-strong text-primary">{task.label}</span>
                  <Badge variant="secondary">{task.scheduleHint}</Badge>
                </div>
                <p className="text-caption text-secondary">{task.description}</p>
              </div>
              <div className="flex justify-end">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={runningTask === task.id}
                  onClick={() => void handleRunMaintenance(task.id)}
                >
                  <Play className="size-13" />
                  {runningTask === task.id ? "Running…" : "Run now"}
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {activeTab === "runs" && (
        <>
          <section className="flex flex-col gap-8 rounded-lg border border-line bg-field p-14">
            <h2 className="text-label-strong text-primary">Scheduler Outcomes (24h)</h2>
            <SchedulerOutcomesChart buckets={runsData?.buckets ?? []} height={180} />
          </section>

          <DataTableToolbar
            filters={[
              {
                id: "status",
                label: "Status",
                value: status,
                options: ["success", "failure", "timeout", "running", "cancelled"].map((s) => ({
                  label: s,
                  value: s,
                })),
                onChange: (val) => updateSearch({ status: val || undefined, page: undefined }),
              },
            ]}
            hasActiveFilters={Boolean(status)}
            onResetFilters={() => updateSearch({ status: undefined, page: undefined })}
            onRefresh={load}
            refreshing={loading}
          />

          <AdminDataTable
            rows={runsData?.items ?? []}
            columns={runColumns}
            getRowId={(r) => r.id}
            loading={loading}
            error={error}
            meta={runsData?.meta}
            onPageChange={(p) => updateSearch({ page: p > 1 ? p : undefined })}
            onPageSizeChange={(ps) =>
              updateSearch({ pageSize: ps !== 25 ? ps : undefined, page: undefined })
            }
            emptyTitle="No scheduler runs recorded"
          />
        </>
      )}
    </div>
  );
}
