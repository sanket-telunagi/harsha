import { del, get, post, put } from "../../api/client";

export type Connection = "local" | "direct" | "tunnel";
export type RunPolicy = "managers" | "team" | "everyone";
export type TraceMode = "off" | "errors_slow" | "debug";
export type RunState =
  | "starting"
  | "running"
  | "stopping"
  | "completed"
  | "failed"
  | "cancelled"
  | "lost";

export interface RunnerConfig {
  k6Path: string;
  workDir: string;
  k6Version: string;
  downloadUrl: string;
  localBinaryPath: string | null;
  systemdRun: boolean;
  memoryMax: string | null;
  cpuQuota: string | null;
  maxVus: number;
  maxDurationSeconds: number;
}

export interface RunnerView {
  id: string;
  name: string;
  teamId: string | null;
  teamName: string | null;
  connection: Connection;
  host: string | null;
  port: number | null;
  targetId: string | null;
  targetName: string | null;
  username: string;
  authMethod: "password" | "key";
  hostKeyFingerprint: string | null;
  config: RunnerConfig;
  runPolicy: RunPolicy;
  enabled: boolean;
  canManage: boolean;
  canRun: boolean;
  busy: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface CreateRunnerRequest {
  name: string;
  teamId?: string | null;
  connection: Connection;
  host?: string | null;
  port?: number | null;
  targetId?: string | null;
  username?: string;
  authMethod?: "password" | "key";
  password?: string | null;
  privateKey?: string | null;
  passphrase?: string | null;
  hostKey?: string;
  config?: Partial<RunnerConfig>;
  runPolicy?: RunPolicy;
  enabled?: boolean;
}

export interface UpdateRunnerRequest {
  name: string;
  connection: Connection;
  host?: string | null;
  port?: number | null;
  targetId?: string | null;
  username?: string;
  authMethod?: "password" | "key";
  password?: string | null;
  privateKey?: string | null;
  passphrase?: string | null;
  hostKey?: string;
  config?: Partial<RunnerConfig>;
  runPolicy?: RunPolicy;
  enabled?: boolean;
}

export interface PreflightResponse {
  os: string;
  arch: string | null;
  workDir: string;
  workDirWritable: boolean;
  k6Path: string | null;
  k6Version: string | null;
  ready: boolean;
  canDownload: boolean;
  canUpload: boolean;
  downloadUrl: string | null;
  uploadSource: string | null;
  systemdRunAvailable: boolean;
  problems: string[];
}

export interface ProvisionResponse {
  k6Path: string;
  k6Version: string | null;
}

export interface SampleView {
  at: number;
  vus: number;
  requests: number;
  rps: number;
  failedRate: number;
  p50Ms: number | null;
  p90Ms: number | null;
  p95Ms: number | null;
  p99Ms: number | null;
  dataReceived: number;
  dataSent: number;
}

export interface RunView {
  id: string;
  runnerId: string;
  runnerName: string | null;
  workspaceId: string | null;
  name: string;
  state: RunState;
  vus: number;
  durationSeconds: number;
  exitCode: number | null;
  thresholdsFailed: boolean;
  errorMessage: string | null;
  createdBy: string;
  createdByName: string | null;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  latest: SampleView | null;
  canCancel: boolean;
  projectId: string | null;
}

export interface RunDetailResponse {
  run: RunView;
  summary: Record<string, unknown> | null;
  logTail: string | null;
  script: string | null;
}

export interface SamplesResponse {
  state: RunState;
  samples: SampleView[];
}

export interface EnvValue {
  key: string;
  value: string;
}

export interface StartRunRequest {
  runnerId: string;
  name: string;
  script: string;
  vus: number;
  durationSeconds: number;
  env?: EnvValue[];
  workspaceId?: string | null;
  projectId?: string | null;
  environmentId?: string | null;
  entryPath?: string | null;
  traceMode?: TraceMode;
  slowThresholdMs?: number;
}

export interface TraceTimings {
  blockedMs: number;
  connectingMs: number;
  tlsMs: number;
  sendingMs: number;
  waitingMs: number;
  receivingMs: number;
  durationMs: number;
}

export interface TraceEntry {
  seq: number;
  at: number;
  vu: number;
  iteration: number;
  method: string;
  url: string;
  label: string;
  status: number;
  error: string | null;
  slow: boolean;
  failed: boolean;
  reqHeaders: Record<string, string>;
  reqBody: string;
  reqBodyTruncated: boolean;
  resHeaders: Record<string, string>;
  resBody: string;
  resBodyTruncated: boolean;
  bytesSent: number;
  bytesReceived: number;
  timings: TraceTimings;
}

export interface AggregateRow {
  label: string;
  samples: number;
  errors: number;
  errorRate: number;
  rps: number;
  minMs: number | null;
  avgMs: number | null;
  p50Ms: number | null;
  p90Ms: number | null;
  p95Ms: number | null;
  p99Ms: number | null;
  maxMs: number | null;
  bytesReceived: number;
  bytesSent: number;
  source: string;
}

export interface RunTracesResponse {
  traceMode: TraceMode;
  traces: TraceEntry[];
  aggregate: AggregateRow[];
}

export interface ScheduleView {
  id: string;
  teamId: string | null;
  name: string;
  runnerId: string;
  runnerName: string;
  workspaceId: string | null;
  vus: number;
  durationSeconds: number;
  cronExpression: string | null;
  oneShotAt: number | null;
  enabled: boolean;
  createdBy: string | null;
  createdByName: string | null;
  lastRunAt: number | null;
  nextRunAt: number | null;
  createdAt: number;
  canManage: boolean;
}

export interface CreateScheduleRequest {
  name: string;
  runnerId: string;
  script: string;
  vus: number;
  durationSeconds: number;
  cronExpression?: string | null;
  oneShotAt?: number | null;
  workspaceId?: string | null;
  env?: EnvValue[];
  enabled?: boolean;
}

export async function fetchRunners(): Promise<RunnerView[]> {
  const res = await get<{ runners: RunnerView[] }>("/api/loadtest/runners");
  return res.runners;
}

export async function fetchRunner(id: string): Promise<RunnerView> {
  const res = await get<{ runner: RunnerView }>(`/api/loadtest/runners/${id}`);
  return res.runner;
}

export async function createRunner(data: CreateRunnerRequest): Promise<RunnerView> {
  const res = await post<{ runner: RunnerView }>("/api/loadtest/runners", data);
  return res.runner;
}

export async function updateRunner(id: string, data: UpdateRunnerRequest): Promise<RunnerView> {
  const res = await put<{ runner: RunnerView }>(`/api/loadtest/runners/${id}`, data);
  return res.runner;
}

export async function deleteRunner(id: string): Promise<void> {
  await del(`/api/loadtest/runners/${id}`);
}

export async function preflightRunner(id: string): Promise<PreflightResponse> {
  return post<PreflightResponse>(`/api/loadtest/runners/${id}/preflight`);
}

export async function provisionRunner(
  id: string,
  mode: "download" | "upload",
): Promise<ProvisionResponse> {
  return post<ProvisionResponse>(`/api/loadtest/runners/${id}/provision`, { mode });
}

export async function fetchRuns(
  filter: { runnerId?: string; projectId?: string; limit?: number } = {},
): Promise<RunView[]> {
  const params = new URLSearchParams();
  if (filter.runnerId) params.set("runnerId", filter.runnerId);
  if (filter.projectId) params.set("projectId", filter.projectId);
  if (filter.limit) params.set("limit", String(filter.limit));
  const qs = params.toString();
  const res = await get<{ runs: RunView[] }>(`/api/loadtest/runs${qs ? `?${qs}` : ""}`);
  return res.runs;
}

export async function checkRunnerHost(data: {
  connection: Connection;
  host?: string | null;
  port?: number;
  targetId?: string | null;
}): Promise<{ hostKey: string; fingerprint: string }> {
  return post("/api/loadtest/runners/check-host", data);
}

export async function fetchRunDetail(id: string): Promise<RunDetailResponse> {
  return get<RunDetailResponse>(`/api/loadtest/runs/${id}`);
}

export async function fetchSamples(
  id: string,
  after?: number,
  limit = 2000,
): Promise<SamplesResponse> {
  const params = new URLSearchParams();
  if (after !== undefined) params.set("after", String(after));
  if (limit) params.set("limit", String(limit));
  const qs = params.toString();
  return get<SamplesResponse>(`/api/loadtest/runs/${id}/samples${qs ? `?${qs}` : ""}`);
}

export async function fetchRunTraces(id: string): Promise<RunTracesResponse> {
  return get<RunTracesResponse>(`/api/loadtest/runs/${id}/traces`);
}

export async function startRun(data: StartRunRequest): Promise<RunView> {
  const res = await post<{ run: RunView }>("/api/loadtest/runs", data);
  return res.run;
}

export async function cancelRun(id: string): Promise<RunView> {
  const res = await post<{ run: RunView }>(`/api/loadtest/runs/${id}/cancel`);
  return res.run;
}

export async function fetchSchedules(): Promise<ScheduleView[]> {
  const res = await get<{ schedules: ScheduleView[] }>("/api/loadtest/schedules");
  return res.schedules;
}

export async function createSchedule(data: CreateScheduleRequest): Promise<ScheduleView> {
  const res = await post<{ schedule: ScheduleView }>("/api/loadtest/schedules", data);
  return res.schedule;
}

export async function deleteSchedule(id: string): Promise<void> {
  await del(`/api/loadtest/schedules/${id}`);
}

export async function toggleSchedule(id: string, enabled: boolean): Promise<ScheduleView> {
  const res = await post<{ schedule: ScheduleView }>(`/api/loadtest/schedules/${id}/toggle`, {
    enabled,
  });
  return res.schedule;
}

export function getExportHtmlUrl(runId: string): string {
  return `/api/loadtest/runs/${runId}/export-html`;
}

export function getExportJsonUrl(runId: string): string {
  return `/api/loadtest/runs/${runId}/export-json`;
}

export function getExportCsvUrl(runId: string): string {
  return `/api/loadtest/runs/${runId}/export-csv`;
}

// Projects

export type FileKind = "scenario" | "module" | "data";

export interface ProjectView {
  id: string;
  name: string;
  description: string;
  ownerUserId: string;
  ownerName: string | null;
  teamId: string | null;
  shared: boolean;
  defaultRunnerId: string | null;
  canManage: boolean;
  fileCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface ProjectFileView {
  id: string;
  path: string;
  kind: FileKind;
  size: number;
  updatedAt: number;
}

export interface ProjectFileDetail {
  id: string;
  path: string;
  kind: FileKind;
  content: string;
  updatedAt: number;
}

export interface EnvVariableView {
  key: string;
  value: string;
  secret: boolean;
  hasValue: boolean;
}

export interface EnvironmentView {
  id: string;
  name: string;
  variables: EnvVariableView[];
  updatedAt: number;
}

export interface ProjectDetail {
  project: ProjectView;
  files: ProjectFileView[];
  environments: EnvironmentView[];
}

export interface NewFileInput {
  path: string;
  kind: FileKind;
  content?: string;
}

/** A secret with `value: null` keeps the value already stored for its key. */
export interface EnvVariableInput {
  key: string;
  value: string | null;
  secret: boolean;
}

export interface CreateProjectRequest {
  name: string;
  description?: string;
  shared?: boolean;
  files?: NewFileInput[];
  environments?: Array<{ name: string; variables: EnvVariableInput[] }>;
}

const PROJECTS = "/api/loadtest/projects";
const enc = encodeURIComponent;

export const projectsApi = {
  list: async () => (await get<{ projects: ProjectView[] }>(PROJECTS)).projects,
  get: (id: string) => get<ProjectDetail>(`${PROJECTS}/${enc(id)}`),
  create: (data: CreateProjectRequest) => post<ProjectDetail>(PROJECTS, data),
  update: async (
    id: string,
    data: { name: string; description: string; shared: boolean; defaultRunnerId: string | null },
  ) => (await put<{ project: ProjectView }>(`${PROJECTS}/${enc(id)}`, data)).project,
  remove: (id: string) => del<{ ok: boolean }>(`${PROJECTS}/${enc(id)}`),

  file: async (projectId: string, fileId: string) =>
    (await get<{ file: ProjectFileDetail }>(`${PROJECTS}/${enc(projectId)}/files/${enc(fileId)}`))
      .file,
  createFile: async (projectId: string, data: NewFileInput) =>
    (await post<{ file: ProjectFileDetail }>(`${PROJECTS}/${enc(projectId)}/files`, data)).file,
  updateFile: async (
    projectId: string,
    fileId: string,
    data: { path?: string; content?: string },
  ) =>
    (
      await put<{ file: ProjectFileDetail }>(
        `${PROJECTS}/${enc(projectId)}/files/${enc(fileId)}`,
        data,
      )
    ).file,
  deleteFile: (projectId: string, fileId: string) =>
    del<{ ok: boolean }>(`${PROJECTS}/${enc(projectId)}/files/${enc(fileId)}`),

  createEnvironment: async (
    projectId: string,
    data: { name: string; variables: EnvVariableInput[] },
  ) =>
    (
      await post<{ environment: EnvironmentView }>(
        `${PROJECTS}/${enc(projectId)}/environments`,
        data,
      )
    ).environment,
  updateEnvironment: async (
    projectId: string,
    environmentId: string,
    data: { name: string; variables: EnvVariableInput[] },
  ) =>
    (
      await put<{ environment: EnvironmentView }>(
        `${PROJECTS}/${enc(projectId)}/environments/${enc(environmentId)}`,
        data,
      )
    ).environment,
  revealSecret: async (projectId: string, environmentId: string, key: string) =>
    post<{ key: string; value: string }>(
      `${PROJECTS}/${enc(projectId)}/environments/${enc(environmentId)}/secrets/reveal`,
      { key },
    ),
  deleteEnvironment: (projectId: string, environmentId: string) =>
    del<{ ok: boolean }>(`${PROJECTS}/${enc(projectId)}/environments/${enc(environmentId)}`),
};

// Extraction & Customizable Output

export type ExtractSource = "json" | "header" | "cookie" | "status" | "timing" | "regex";
export type ValidateOp =
  | "none"
  | "required"
  | "equals"
  | "contains"
  | "regex"
  | "min"
  | "max"
  | "in_set"
  | "type";
export type TransformOp = "none" | "trim" | "lower" | "upper" | "number" | "boolean" | "mask";
export type OutputFormat = "table" | "json" | "ndjson" | "csv" | "custom_template";
export type SampleMode = "all" | "errors_only" | "per_iteration" | "percent";

export interface ExtractRule {
  name: string;
  source: ExtractSource;
  path: string;
  matchLabel: string;
  matchMethod: string;
  matchStatus: string;
  validateOp: ValidateOp;
  validateValue: string;
  transform: TransformOp;
  required: boolean;
}

export interface ExtractCaps {
  maxRules: number;
  maxRowsPerRun: number;
  maxFieldBytes: number;
  maxRegexLen: number;
  maxChunkBytes: number;
  maxPreviewRows: number;
  flushBatchSize: number;
  sampleMode: SampleMode;
  samplePercent: number;
}

export interface OutputConfig {
  tableName: string;
  createIfMissing: boolean;
  autoAddColumns: boolean;
  upsertBy: string;
  dedupe: boolean;
  includeMetadata: boolean;
  metadataColumns: string[];
  staticFields: Record<string, string>;
  onlyValid: boolean;
  format: OutputFormat;
  customTemplate: string;
  csvDelimiter: string;
  includeHeader: boolean;
}

export interface ExtractConfig {
  enabled: boolean;
  rules: ExtractRule[];
  output: OutputConfig;
  caps: ExtractCaps;
}

export interface ExtractStats {
  extracted: number;
  valid: number;
  invalid: number;
  inserted: number;
  updated: number;
  dropped: number;
  bytesRead: number;
  tableId: string | null;
  tableName: string | null;
  error: string | null;
  lastFlushedAt: number | null;
}

export interface RunExtractedResponse {
  stats: ExtractStats;
  rows: Record<string, unknown>[];
  config: ExtractConfig | null;
  formatted: string | null;
  mimeType: string | null;
  extension: string | null;
}

export const DEFAULT_EXTRACT_CONFIG: ExtractConfig = {
  enabled: false,
  rules: [],
  output: {
    tableName: "",
    createIfMissing: true,
    autoAddColumns: true,
    upsertBy: "",
    dedupe: true,
    includeMetadata: true,
    metadataColumns: ["vu", "iteration", "label", "status", "valid"],
    staticFields: {},
    onlyValid: false,
    format: "table",
    customTemplate: "",
    csvDelimiter: ",",
    includeHeader: true,
  },
  caps: {
    maxRules: 32,
    maxRowsPerRun: 10000,
    maxFieldBytes: 2048,
    maxRegexLen: 160,
    maxChunkBytes: 262144,
    maxPreviewRows: 200,
    flushBatchSize: 100,
    sampleMode: "all",
    samplePercent: 100,
  },
};

export async function getExtractConfig(projectId: string): Promise<ExtractConfig> {
  const res = await get<{ config: ExtractConfig }>(`${PROJECTS}/${enc(projectId)}/extract-config`);
  return res.config;
}

export async function saveExtractConfig(
  projectId: string,
  config: ExtractConfig,
): Promise<ExtractConfig> {
  const res = await put<{ config: ExtractConfig }>(
    `${PROJECTS}/${enc(projectId)}/extract-config`,
    config,
  );
  return res.config;
}

export async function validateExtractConfig(
  config: ExtractConfig,
): Promise<{ valid: boolean; errors: string[]; config: ExtractConfig }> {
  return post("/api/loadtest/extract/validate", config);
}

export async function fetchRunExtracted(
  runId: string,
  format?: OutputFormat,
): Promise<RunExtractedResponse> {
  const qs = format ? `?format=${enc(format)}` : "";
  return get<RunExtractedResponse>(`/api/loadtest/runs/${enc(runId)}/extracted${qs}`);
}

export function getExtractedExportUrl(runId: string, format: OutputFormat): string {
  return `/api/loadtest/runs/${enc(runId)}/extracted/export?format=${enc(format)}`;
}
