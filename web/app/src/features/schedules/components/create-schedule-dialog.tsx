import {
  Activity,
  Code2,
  Database,
  Gauge,
  Network,
  RotateCcw,
  Send,
  Sliders,
  Terminal,
} from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/sonner";
import { type NotebookSummary, notebooksApi } from "@/features/notebooks/api";
import { createSchedule, updateSchedule } from "../api";
import type {
  CatchupPolicy,
  ConcurrencyPolicy,
  CreateScheduleInput,
  ScheduledJob,
  Subsystem,
} from "../types";
import { CronBuilder } from "./cron-builder";

export interface CreateScheduleDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (job: ScheduledJob) => void;
  jobToEdit?: ScheduledJob | null;
}

const SUBSYSTEMS: {
  id: Subsystem;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  description: string;
}[] = [
  {
    id: "api_client",
    label: "API Client",
    icon: Send,
    description: "HTTP/REST endpoints with status assertions and payloads",
  },
  {
    id: "database",
    label: "Database Query",
    icon: Database,
    description: "Execute SQL/N1QL verification queries on live connections",
  },
  {
    id: "loadtest",
    label: "Load Test",
    icon: Gauge,
    description: "k6 performance and stress test scenario sweeps",
  },
  {
    id: "custom_tool",
    label: "Custom Tool",
    icon: Terminal,
    description: "Sandboxed Python scripts and automation tools",
  },
  {
    id: "tunnel",
    label: "Tunnel Probing",
    icon: Network,
    description: "Tunnel & target keep-alive sweeps and latency probes",
  },
  {
    id: "marimo",
    label: "Marimo Notebook",
    icon: Code2,
    description: "Scheduled reactive notebook runs and report generation",
  },
];

export function CreateScheduleDialog({
  open,
  onOpenChange,
  onSaved,
  jobToEdit,
}: CreateScheduleDialogProps) {
  const isEditing = !!jobToEdit;

  // Basic info
  const [name, setName] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [subsystem, setSubsystem] = React.useState<Subsystem>("api_client");

  // Cadence
  const [isRecurring, setIsRecurring] = React.useState(true);
  const [cronExpression, setCronExpression] = React.useState("0 * * * *");
  const [timezone, setTimezone] = React.useState("UTC");
  const [oneShotAt, setOneShotAt] = React.useState("");

  // Subsystem configs
  const [apiMethod, setApiMethod] = React.useState("GET");
  const [apiUrl, setApiUrl] = React.useState("https://api.example.com/health");
  const [apiExpectedStatus, setApiExpectedStatus] = React.useState("200");
  const [apiBody, setApiBody] = React.useState("");

  const [dbConnectionId, setDbConnectionId] = React.useState("");
  const [dbStatement, setDbStatement] = React.useState("SELECT 1;");
  const [dbReadonly, setDbReadonly] = React.useState(true);

  const [loadRunnerId, setLoadRunnerId] = React.useState("");
  const [loadScript, setLoadScript] = React.useState(
    'import http from "k6/http";\nexport default function () {\n  http.get("https://test.k6.io");\n}',
  );
  const [loadVus, setLoadVus] = React.useState(1);
  const [loadDurationSeconds, setLoadDurationSeconds] = React.useState(10);

  const [toolCode, setToolCode] = React.useState(
    'import sys\nprint("Cron tool automation executing successfully")',
  );

  const [tunnelAction, setTunnelAction] = React.useState("ping");
  const [tunnelTargetId, setTunnelTargetId] = React.useState("");

  const [marimoNotebookId, setMarimoNotebookId] = React.useState("");
  const [marimoPath, setMarimoPath] = React.useState("");
  const [availableNotebooks, setAvailableNotebooks] = React.useState<NotebookSummary[]>([]);

  React.useEffect(() => {
    if (!open || subsystem !== "marimo") return;
    void notebooksApi
      .list()
      .then(setAvailableNotebooks)
      .catch(() => setAvailableNotebooks([]));
  }, [open, subsystem]);

  // Execution policies
  const [catchupPolicy, setCatchupPolicy] = React.useState<CatchupPolicy>("coalesce");
  const [concurrencyPolicy, setConcurrencyPolicy] = React.useState<ConcurrencyPolicy>("forbid");
  const [maxRetries, setMaxRetries] = React.useState(0);
  const [retryDelaySeconds, setRetryDelaySeconds] = React.useState(60);
  const [timeoutSeconds, setTimeoutSeconds] = React.useState(300);

  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [showAdvanced, setShowAdvanced] = React.useState(false);

  // Populate form if editing
  React.useEffect(() => {
    if (jobToEdit) {
      setName(jobToEdit.name);
      setDescription(jobToEdit.description || "");
      setSubsystem(jobToEdit.subsystem);
      setIsRecurring(!!jobToEdit.cronExpression);
      setCronExpression(jobToEdit.cronExpression || "0 * * * *");
      setTimezone(jobToEdit.timezone || "UTC");
      setOneShotAt(
        jobToEdit.oneShotAt
          ? (() => {
              const d = new Date(jobToEdit.oneShotAt);
              const pad = (n: number) => String(n).padStart(2, "0");
              return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
            })()
          : "",
      );
      setCatchupPolicy(jobToEdit.catchupPolicy);
      setConcurrencyPolicy(jobToEdit.concurrencyPolicy);
      setMaxRetries(jobToEdit.maxRetries);
      setRetryDelaySeconds(jobToEdit.retryDelaySeconds);
      setTimeoutSeconds(jobToEdit.timeoutSeconds);

      // Hydrate subsystem config
      const cfg = jobToEdit.config || {};
      if (jobToEdit.subsystem === "api_client") {
        setApiMethod((cfg.method as string) || "GET");
        setApiUrl((cfg.url as string) || "");
        setApiExpectedStatus(cfg.expectedStatus ? String(cfg.expectedStatus) : "200");
        setApiBody((cfg.body as string) || "");
      } else if (jobToEdit.subsystem === "database") {
        setDbConnectionId((cfg.connectionId as string) || "");
        setDbStatement((cfg.statement as string) || "SELECT 1;");
        setDbReadonly(cfg.readonly !== false);
      } else if (jobToEdit.subsystem === "loadtest") {
        setLoadRunnerId((cfg.runnerId as string) || "");
        setLoadScript((cfg.script as string) || "");
        setLoadVus(Number(cfg.vus) || 1);
        setLoadDurationSeconds(Number(cfg.durationSeconds) || 10);
      } else if (jobToEdit.subsystem === "custom_tool") {
        setToolCode((cfg.code as string) || "");
      } else if (jobToEdit.subsystem === "tunnel") {
        setTunnelTargetId((cfg.targetId as string) || "");
        setTunnelAction((cfg.action as string) || "ping");
      } else if (jobToEdit.subsystem === "marimo") {
        setMarimoNotebookId((cfg.notebookId as string) || jobToEdit.targetId || "");
        setMarimoPath((cfg.notebookPath as string) || "");
      }
    } else {
      // Reset defaults
      setName("");
      setDescription("");
      setSubsystem("api_client");
      setIsRecurring(true);
      setCronExpression("0 * * * *");
      setTimezone("UTC");
      setOneShotAt("");
      setApiMethod("GET");
      setApiUrl("https://api.example.com/health");
      setApiExpectedStatus("200");
      setApiBody("");
      setDbConnectionId("");
      setDbStatement("SELECT 1;");
      setDbReadonly(true);
      setLoadRunnerId("");
      setLoadVus(1);
      setLoadDurationSeconds(10);
      setToolCode('import sys\nprint("Cron tool automation executing successfully")');
      setTunnelAction("ping");
      setMarimoNotebookId("");
      setMarimoPath("");
      setCatchupPolicy("coalesce");
      setConcurrencyPolicy("forbid");
      setMaxRetries(0);
      setRetryDelaySeconds(60);
      setTimeoutSeconds(300);
      setShowAdvanced(false);
    }
  }, [jobToEdit, open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      toast.error("Please enter a name for the schedule.");
      return;
    }

    if (isRecurring && !cronExpression.trim()) {
      toast.error("Please provide a valid cron expression.");
      return;
    }

    let oneShotTimestamp: number | undefined;
    if (!isRecurring) {
      if (!oneShotAt) {
        toast.error("Please select a date and time for the one-shot schedule.");
        return;
      }
      oneShotTimestamp = new Date(oneShotAt).getTime();
      if (Number.isNaN(oneShotTimestamp) || oneShotTimestamp <= 0) {
        toast.error("Invalid execution timestamp.");
        return;
      }
    }

    // Assemble subsystem config
    let config: Record<string, unknown> = {};
    if (subsystem === "api_client") {
      if (!apiUrl.trim()) {
        toast.error("API URL is required.");
        return;
      }
      config = {
        method: apiMethod,
        url: apiUrl.trim(),
        expectedStatus: apiExpectedStatus ? parseInt(apiExpectedStatus, 10) : undefined,
        body: apiBody.trim() ? apiBody : undefined,
      };
    } else if (subsystem === "database") {
      if (!dbConnectionId.trim()) {
        toast.error("Connection ID is required.");
        return;
      }
      config = {
        connectionId: dbConnectionId.trim(),
        statement: dbStatement.trim(),
        readonly: dbReadonly,
      };
    } else if (subsystem === "loadtest") {
      if (!loadRunnerId.trim()) {
        toast.error("Runner ID is required.");
        return;
      }
      config = {
        runnerId: loadRunnerId.trim(),
        script: loadScript,
        vus: Number(loadVus),
        durationSeconds: Number(loadDurationSeconds),
      };
    } else if (subsystem === "custom_tool") {
      config = {
        code: toolCode,
      };
    } else if (subsystem === "tunnel") {
      config = {
        targetId: tunnelTargetId.trim() || undefined,
        action: tunnelAction,
      };
    } else if (subsystem === "marimo") {
      if (!marimoNotebookId.trim() && !marimoPath.trim()) {
        toast.error("Select a managed notebook or enter a notebook path.");
        return;
      }
      config = marimoNotebookId.trim()
        ? { notebookId: marimoNotebookId.trim() }
        : { notebookPath: marimoPath.trim() };
    }

    const payload: CreateScheduleInput = {
      name: name.trim(),
      description: description.trim() || undefined,
      subsystem,
      cronExpression: isRecurring ? cronExpression.trim() : undefined,
      timezone: isRecurring ? timezone : "UTC",
      oneShotAt: oneShotTimestamp,
      catchupPolicy,
      concurrencyPolicy,
      maxRetries: Number(maxRetries),
      retryDelaySeconds: Number(retryDelaySeconds),
      timeoutSeconds: Number(timeoutSeconds),
      config,
    };

    setIsSubmitting(true);
    try {
      if (isEditing && jobToEdit) {
        const updated = await updateSchedule(jobToEdit.id, payload);
        toast.success(`Schedule "${updated.name}" updated successfully.`);
        onSaved(updated);
      } else {
        const created = await createSchedule(payload);
        toast.success(`Schedule "${created.name}" created successfully.`);
        onSaved(created);
      }
      onOpenChange(false);
    } catch (err: any) {
      toast.error(err?.message || "Failed to save schedule.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent widthClass="max-w-[760px]" className="p-0 overflow-hidden">
        <form onSubmit={handleSubmit} className="flex flex-col max-h-[85vh]">
          {/* Header */}
          <DialogHeader className="p-20 pb-16">
            <DialogTitle className="text-base font-semibold text-primary">
              {isEditing ? `Edit Schedule: ${jobToEdit.name}` : "Create New Automated Schedule"}
            </DialogTitle>
            <DialogDescription className="text-xs text-secondary mt-2">
              Automate periodic execution for API calls, database health queries, load tests, custom
              tools, tunnels, and notebooks.
            </DialogDescription>
          </DialogHeader>

          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto p-20 space-y-20 divide-y divide-line/40">
            {/* Section 1: Target Subsystem */}
            <div className="space-y-12">
              <label className="text-xs font-semibold uppercase tracking-wider text-secondary">
                1. Target Subsystem
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-8">
                {SUBSYSTEMS.map((sub) => {
                  const Icon = sub.icon;
                  const isSelected = subsystem === sub.id;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => setSubsystem(sub.id)}
                      className={`flex flex-col items-start p-12 rounded-lg border text-left transition-[color,background-color,border-color,opacity,transform] ${
                        isSelected
                          ? "bg-action/10 border-action ring-1 ring-action"
                          : "bg-canvas-subtle/60 border-line hover:border-line-focus hover:bg-subtle/50"
                      }`}
                    >
                      <div className="flex items-center gap-8 mb-4">
                        <div
                          className={`size-26 rounded-md flex items-center justify-center ${
                            isSelected ? "bg-action text-on-action" : "bg-subtle text-secondary"
                          }`}
                        >
                          <Icon className="size-14" />
                        </div>
                        <span className="text-xs font-semibold text-primary">{sub.label}</span>
                      </div>
                      <p className="text-eyebrow text-secondary line-clamp-2 leading-tight">
                        {sub.description}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Section 2: General Identification */}
            <div className="pt-16 space-y-12">
              <label className="text-xs font-semibold uppercase tracking-wider text-secondary">
                2. Job Identification
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-12">
                <div className="space-y-4">
                  <label className="text-xs font-medium text-primary">Job Name *</label>
                  <Input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Daily Production Health Check"
                    className="h-34 text-xs"
                  />
                </div>
                <div className="space-y-4">
                  <label className="text-xs font-medium text-primary">Description (Optional)</label>
                  <Input
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="e.g. Verifies critical checkout endpoints every morning"
                    className="h-34 text-xs"
                  />
                </div>
              </div>
            </div>

            {/* Section 3: Subsystem-Specific Configuration */}
            <div className="pt-16 space-y-12">
              <label className="text-xs font-semibold uppercase tracking-wider text-secondary">
                3. Subsystem Execution Payload
              </label>

              {subsystem === "api_client" && (
                <div className="space-y-12 bg-canvas-subtle/50 border border-line p-12 rounded-lg">
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-8">
                    <div className="space-y-4 sm:col-span-1">
                      <label className="text-eyebrow font-medium text-secondary">Method</label>
                      <select
                        value={apiMethod}
                        onChange={(e) => setApiMethod(e.target.value)}
                        className="w-full h-34 rounded-md border border-line bg-canvas px-8 text-xs font-semibold text-primary"
                      >
                        <option value="GET">GET</option>
                        <option value="POST">POST</option>
                        <option value="PUT">PUT</option>
                        <option value="PATCH">PATCH</option>
                        <option value="DELETE">DELETE</option>
                      </select>
                    </div>
                    <div className="space-y-4 sm:col-span-2">
                      <label className="text-eyebrow font-medium text-secondary">Target URL</label>
                      <Input
                        value={apiUrl}
                        onChange={(e) => setApiUrl(e.target.value)}
                        placeholder="https://api.yourdomain.com/v1/ping"
                        className="h-34 text-xs font-mono"
                      />
                    </div>
                    <div className="space-y-4 sm:col-span-1">
                      <label className="text-eyebrow font-medium text-secondary">Exp. Status</label>
                      <Input
                        value={apiExpectedStatus}
                        onChange={(e) => setApiExpectedStatus(e.target.value)}
                        placeholder="200"
                        className="h-34 text-xs font-mono"
                      />
                    </div>
                  </div>
                  {(apiMethod === "POST" || apiMethod === "PUT" || apiMethod === "PATCH") && (
                    <div className="space-y-4">
                      <label className="text-eyebrow font-medium text-secondary">
                        JSON Body (Optional)
                      </label>
                      <textarea
                        value={apiBody}
                        onChange={(e) => setApiBody(e.target.value)}
                        rows={3}
                        placeholder='{"check": "periodic", "tenant": "prod"}'
                        className="w-full rounded-md border border-line bg-canvas p-8 text-xs font-mono text-primary outline-none focus-visible:outline-2 focus-visible:outline-line-focus"
                      />
                    </div>
                  )}
                </div>
              )}

              {subsystem === "database" && (
                <div className="space-y-12 bg-canvas-subtle/50 border border-line p-12 rounded-lg">
                  <div className="space-y-4">
                    <label className="text-eyebrow font-medium text-secondary">
                      Database Connection ID *
                    </label>
                    <Input
                      required
                      value={dbConnectionId}
                      onChange={(e) => setDbConnectionId(e.target.value)}
                      placeholder="e.g. conn_prod_postgres_01"
                      className="h-34 text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-4">
                    <label className="text-eyebrow font-medium text-secondary">
                      SQL / N1QL Query Statement *
                    </label>
                    <textarea
                      required
                      value={dbStatement}
                      onChange={(e) => setDbStatement(e.target.value)}
                      rows={3}
                      placeholder="SELECT count(*) FROM users WHERE status = 'active';"
                      className="w-full rounded-md border border-line bg-canvas p-8 text-xs font-mono text-primary outline-none focus-visible:outline-2 focus-visible:outline-line-focus"
                    />
                  </div>
                  <div className="flex items-center gap-8">
                    <input
                      type="checkbox"
                      id="db-readonly"
                      checked={dbReadonly}
                      onChange={(e) => setDbReadonly(e.target.checked)}
                      className="rounded border-line text-action focus:ring-action"
                    />
                    <label htmlFor="db-readonly" className="text-xs text-primary cursor-pointer">
                      Enforce Read-Only Transaction (Rollback accidental mutations)
                    </label>
                  </div>
                </div>
              )}

              {subsystem === "loadtest" && (
                <div className="space-y-12 bg-canvas-subtle/50 border border-line p-12 rounded-lg">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-8">
                    <div className="space-y-4">
                      <label className="text-eyebrow font-medium text-secondary">Runner ID *</label>
                      <Input
                        required
                        value={loadRunnerId}
                        onChange={(e) => setLoadRunnerId(e.target.value)}
                        placeholder="e.g. runner-primary"
                        className="h-34 text-xs font-mono"
                      />
                    </div>
                    <div className="space-y-4">
                      <label className="text-eyebrow font-medium text-secondary">
                        Virtual Users (VUs)
                      </label>
                      <Input
                        type="number"
                        min={1}
                        max={1000}
                        value={loadVus}
                        onChange={(e) => setLoadVus(parseInt(e.target.value, 10) || 1)}
                        className="h-34 text-xs"
                      />
                    </div>
                    <div className="space-y-4">
                      <label className="text-eyebrow font-medium text-secondary">
                        Duration (Seconds)
                      </label>
                      <Input
                        type="number"
                        min={1}
                        max={3600}
                        value={loadDurationSeconds}
                        onChange={(e) => setLoadDurationSeconds(parseInt(e.target.value, 10) || 10)}
                        className="h-34 text-xs"
                      />
                    </div>
                  </div>
                  <div className="space-y-4">
                    <label className="text-eyebrow font-medium text-secondary">
                      k6 JavaScript Scenario *
                    </label>
                    <textarea
                      required
                      value={loadScript}
                      onChange={(e) => setLoadScript(e.target.value)}
                      rows={4}
                      className="w-full rounded-md border border-line bg-canvas p-8 text-xs font-mono text-primary outline-none focus-visible:outline-2 focus-visible:outline-line-focus"
                    />
                  </div>
                </div>
              )}

              {subsystem === "custom_tool" && (
                <div className="space-y-12 bg-canvas-subtle/50 border border-line p-12 rounded-lg">
                  <div className="space-y-4">
                    <label className="text-eyebrow font-medium text-secondary">
                      Python Script / Execution Code *
                    </label>
                    <textarea
                      required
                      value={toolCode}
                      onChange={(e) => setToolCode(e.target.value)}
                      rows={5}
                      className="w-full rounded-md border border-line bg-canvas p-8 text-xs font-mono text-primary outline-none focus-visible:outline-2 focus-visible:outline-line-focus"
                    />
                  </div>
                </div>
              )}

              {subsystem === "tunnel" && (
                <div className="space-y-12 bg-canvas-subtle/50 border border-line p-12 rounded-lg">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-8">
                    <div className="space-y-4">
                      <label className="text-eyebrow font-medium text-secondary">
                        Target or Tunnel ID
                      </label>
                      <Input
                        value={tunnelTargetId}
                        onChange={(e) => setTunnelTargetId(e.target.value)}
                        placeholder="e.g. target_internal_vpc"
                        className="h-34 text-xs font-mono"
                      />
                    </div>
                    <div className="space-y-4">
                      <label className="text-eyebrow font-medium text-secondary">
                        Probe Action
                      </label>
                      <select
                        value={tunnelAction}
                        onChange={(e) => setTunnelAction(e.target.value)}
                        className="w-full h-34 rounded-md border border-line bg-canvas px-8 text-xs font-semibold text-primary"
                      >
                        <option value="ping">ping (ICMP / TCP Ping)</option>
                        <option value="keep_alive">keep_alive (Synthetic Heartbeat)</option>
                      </select>
                    </div>
                  </div>
                </div>
              )}

              {subsystem === "marimo" && (
                <div className="space-y-12 bg-canvas-subtle/50 border border-line p-12 rounded-lg">
                  <div className="space-y-4">
                    <label className="text-eyebrow font-medium text-secondary">
                      Managed Marimo Notebook
                    </label>
                    <select
                      value={marimoNotebookId}
                      onChange={(e) => setMarimoNotebookId(e.target.value)}
                      className="w-full h-34 rounded-md border border-line bg-canvas px-8 text-xs font-medium text-primary"
                    >
                      <option value="">— Select a notebook (or specify custom path below) —</option>
                      {availableNotebooks.map((nb) => (
                        <option key={nb.id} value={nb.id}>
                          {nb.title} ({nb.visibility})
                        </option>
                      ))}
                    </select>
                  </div>
                  {!marimoNotebookId && (
                    <div className="space-y-4">
                      <label className="text-eyebrow font-medium text-secondary">
                        Or Custom Notebook Path (.py)
                      </label>
                      <Input
                        value={marimoPath}
                        onChange={(e) => setMarimoPath(e.target.value)}
                        placeholder="notebooks/data_pipeline.py"
                        className="h-34 text-xs font-mono"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Section 4: Cadence & Timing */}
            <div className="pt-16 space-y-12">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold uppercase tracking-wider text-secondary">
                  4. Cadence & Timing
                </label>
                <div className="flex items-center gap-4 bg-subtle/70 p-2 rounded-md">
                  <button
                    type="button"
                    onClick={() => setIsRecurring(true)}
                    className={`px-10 py-4 text-xs font-medium rounded transition-colors ${
                      isRecurring
                        ? "bg-canvas text-primary shadow-xs font-semibold"
                        : "text-secondary hover:text-primary"
                    }`}
                  >
                    Recurring Cron
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsRecurring(false)}
                    className={`px-10 py-4 text-xs font-medium rounded transition-colors ${
                      !isRecurring
                        ? "bg-canvas text-primary shadow-xs font-semibold"
                        : "text-secondary hover:text-primary"
                    }`}
                  >
                    One-Shot Run
                  </button>
                </div>
              </div>

              {isRecurring ? (
                <CronBuilder
                  value={cronExpression}
                  timezone={timezone}
                  onChange={setCronExpression}
                  onTimezoneChange={setTimezone}
                />
              ) : (
                <div className="space-y-4 bg-canvas-subtle/50 border border-line p-12 rounded-lg">
                  <label className="text-xs font-medium text-primary">
                    Execute At (Date & Time)
                  </label>
                  <Input
                    type="datetime-local"
                    value={oneShotAt}
                    onChange={(e) => setOneShotAt(e.target.value)}
                    className="h-34 text-xs"
                  />
                  <p className="text-eyebrow text-secondary">
                    Job will run exactly once at the specified time and will automatically complete.
                  </p>
                </div>
              )}
            </div>

            {/* Section 5: Advanced Execution Policies (Collapsible) */}
            <div className="pt-16 space-y-12">
              <button
                type="button"
                onClick={() => setShowAdvanced(!showAdvanced)}
                className="flex items-center gap-6 text-xs font-semibold text-secondary hover:text-primary transition-colors cursor-pointer"
              >
                <Sliders className="size-13" />
                <span>{showAdvanced ? "Hide" : "Show"} Advanced Execution Policies</span>
              </button>

              {showAdvanced && (
                <div className="space-y-12 bg-canvas-subtle/40 border border-line/70 p-14 rounded-lg">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-12">
                    <div className="space-y-4">
                      <label className="text-eyebrow font-medium text-secondary">
                        Concurrency Policy
                      </label>
                      <select
                        value={concurrencyPolicy}
                        onChange={(e) => setConcurrencyPolicy(e.target.value as ConcurrencyPolicy)}
                        className="w-full h-34 rounded-md border border-line bg-canvas px-8 text-xs text-primary"
                      >
                        <option value="forbid">
                          Forbid (Skip if previous run is still active)
                        </option>
                        <option value="allow">Allow (Allow concurrent executions)</option>
                        <option value="replace">
                          Replace (Cancel running job and start fresh)
                        </option>
                      </select>
                    </div>

                    <div className="space-y-4">
                      <label className="text-eyebrow font-medium text-secondary">
                        Catchup Policy
                      </label>
                      <select
                        value={catchupPolicy}
                        onChange={(e) => setCatchupPolicy(e.target.value as CatchupPolicy)}
                        className="w-full h-34 rounded-md border border-line bg-canvas px-8 text-xs text-primary"
                      >
                        <option value="coalesce">Coalesce (Collapse backlog into 1 run)</option>
                        <option value="skip">Skip (Discard missed intervals)</option>
                        <option value="run_all">Run All (Execute all missed cycles)</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-12 pt-8">
                    <div className="space-y-4">
                      <label className="text-eyebrow font-medium text-secondary">
                        Timeout (Seconds)
                      </label>
                      <Input
                        type="number"
                        min={10}
                        max={86400}
                        value={timeoutSeconds}
                        onChange={(e) => setTimeoutSeconds(parseInt(e.target.value, 10) || 300)}
                        className="h-34 text-xs font-mono"
                      />
                    </div>
                    <div className="space-y-4">
                      <label className="text-eyebrow font-medium text-secondary">Max Retries</label>
                      <Input
                        type="number"
                        min={0}
                        max={10}
                        value={maxRetries}
                        onChange={(e) => setMaxRetries(parseInt(e.target.value, 10) || 0)}
                        className="h-34 text-xs font-mono"
                      />
                    </div>
                    <div className="space-y-4">
                      <label className="text-eyebrow font-medium text-secondary">
                        Retry Delay (Seconds)
                      </label>
                      <Input
                        type="number"
                        min={5}
                        max={3600}
                        value={retryDelaySeconds}
                        onChange={(e) => setRetryDelaySeconds(parseInt(e.target.value, 10) || 60)}
                        className="h-34 text-xs font-mono"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Footer */}
          <DialogFooter className="p-16 border-t border-line/60 bg-canvas flex items-center justify-end gap-8 shrink-0">
            <Button
              variant="outline"
              size="md"
              type="button"
              onClick={() => onOpenChange(false)}
              disabled={isSubmitting}
            >
              Cancel
            </Button>
            <Button variant="default" size="md" type="submit" disabled={isSubmitting}>
              {isSubmitting ? "Saving..." : isEditing ? "Save Changes" : "Create Schedule"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
