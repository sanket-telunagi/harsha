export type Subsystem =
  | "api_client"
  | "database"
  | "loadtest"
  | "custom_tool"
  | "tunnel"
  | "marimo";

export type CatchupPolicy = "coalesce" | "skip" | "run_all";
export type ConcurrencyPolicy = "allow" | "forbid" | "replace";
export type TriggerType = "cron" | "manual" | "webhook" | "retry";
export type RunStatus =
  | "pending"
  | "running"
  | "success"
  | "failure"
  | "timeout"
  | "cancelled"
  | "misfired";

export type LogLevel = "DEBUG" | "INFO" | "WARN" | "ERROR" | "STDOUT" | "STDERR";

export interface ScheduledJob {
  id: string;
  teamId: string | null;
  name: string;
  description: string | null;
  subsystem: Subsystem;
  targetId: string | null;
  cronExpression: string | null;
  timezone: string;
  oneShotAt: number | null;
  enabled: boolean;
  catchupPolicy: CatchupPolicy;
  concurrencyPolicy: ConcurrencyPolicy;
  maxRetries: number;
  retryDelaySeconds: number;
  timeoutSeconds: number;
  lastRunAt: number | null;
  lastRunStatus: RunStatus | null;
  nextRunAt: number | null;
  createdBy: string | null;
  createdAt: number;
  updatedAt: number;
  config: Record<string, unknown>;
  canManage: boolean;
  webhookEnabled?: boolean;
}

export interface JobRun {
  id: string;
  jobId: string;
  teamId: string | null;
  subsystem: Subsystem;
  triggerType: TriggerType;
  status: RunStatus;
  attempt: number;
  workerId: string | null;
  scheduledAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  durationMs: number | null;
  exitCode: number | null;
  summaryJson: string | null;
  errorMessage: string | null;
  errorStack: string | null;
  createdAt: number;
}

export interface JobRunLog {
  id: number;
  runId: string;
  seq: number;
  timestamp: number;
  level: LogLevel;
  message: string;
}

export interface ValidateCronResult {
  valid: boolean;
  error?: string | null;
  explanation?: string | null;
  nextRuns: number[];
}

export interface CreateScheduleInput {
  name: string;
  subsystem: Subsystem;
  description?: string;
  targetId?: string;
  cronExpression?: string;
  timezone?: string;
  oneShotAt?: number;
  enabled?: boolean;
  catchupPolicy?: CatchupPolicy;
  concurrencyPolicy?: ConcurrencyPolicy;
  maxRetries?: number;
  retryDelaySeconds?: number;
  timeoutSeconds?: number;
  config?: Record<string, unknown>;
}
