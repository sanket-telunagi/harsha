import { del, get, patch, post } from "../../api/client";
import type {
  CreateScheduleInput,
  JobRun,
  JobRunLog,
  ScheduledJob,
  Subsystem,
  ValidateCronResult,
} from "./types";

export async function fetchSchedules(subsystem?: Subsystem): Promise<ScheduledJob[]> {
  const query = subsystem ? `?subsystem=${encodeURIComponent(subsystem)}` : "";
  return get<ScheduledJob[]>(`/api/schedules${query}`);
}

export async function getSchedule(id: string): Promise<ScheduledJob> {
  return get<ScheduledJob>(`/api/schedules/${encodeURIComponent(id)}`);
}

export async function createSchedule(input: CreateScheduleInput): Promise<ScheduledJob> {
  return post<ScheduledJob>("/api/schedules", input);
}

export async function updateSchedule(
  id: string,
  input: Partial<CreateScheduleInput>,
): Promise<ScheduledJob> {
  return patch<ScheduledJob>(`/api/schedules/${encodeURIComponent(id)}`, input);
}

export async function deleteSchedule(id: string): Promise<void> {
  return del<void>(`/api/schedules/${encodeURIComponent(id)}`);
}

export async function toggleSchedule(id: string, enabled: boolean): Promise<ScheduledJob> {
  return post<ScheduledJob>(`/api/schedules/${encodeURIComponent(id)}/toggle`, { enabled });
}

export async function triggerSchedule(
  id: string,
): Promise<{ runId: string; status: string; scheduledAt: number }> {
  return post<{ runId: string; status: string; scheduledAt: number }>(
    `/api/schedules/${encodeURIComponent(id)}/trigger`,
    {},
  );
}

export async function fetchScheduleRuns(jobId: string, limit = 50): Promise<JobRun[]> {
  return get<JobRun[]>(
    `/api/schedules/${encodeURIComponent(jobId)}/runs?limit=${encodeURIComponent(limit)}`,
  );
}

export async function fetchAllRuns(limit = 50): Promise<JobRun[]> {
  return get<JobRun[]>(`/api/schedules/runs?limit=${encodeURIComponent(limit)}`);
}

export async function fetchRunDetail(runId: string): Promise<JobRun> {
  return get<JobRun>(`/api/schedules/runs/${encodeURIComponent(runId)}`);
}

export async function fetchRunLogs(runId: string, limit = 1000): Promise<JobRunLog[]> {
  return get<JobRunLog[]>(
    `/api/schedules/runs/${encodeURIComponent(runId)}/logs?limit=${encodeURIComponent(limit)}`,
  );
}

export async function cancelScheduleRun(runId: string): Promise<JobRun> {
  return post<JobRun>(`/api/schedules/runs/${encodeURIComponent(runId)}/cancel`, {});
}

export async function rotateScheduleWebhook(
  id: string,
): Promise<{ webhookToken: string; webhookEnabled: boolean; webhookPath: string }> {
  return post<{ webhookToken: string; webhookEnabled: boolean; webhookPath: string }>(
    `/api/schedules/${encodeURIComponent(id)}/webhook/rotate`,
    {},
  );
}

export async function disableScheduleWebhook(id: string): Promise<void> {
  return del<void>(`/api/schedules/${encodeURIComponent(id)}/webhook`);
}

export async function validateCron(
  cronExpression: string,
  timezone = "UTC",
): Promise<ValidateCronResult> {
  return post<ValidateCronResult>("/api/schedules/validate-cron", {
    cronExpression,
    timezone,
  });
}
