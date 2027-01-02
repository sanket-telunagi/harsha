import { del, get, patch, post, put } from "@/api/client";
import type {
  AdminDashboardResponse,
  AdminMcpRunRequest,
  AdminMcpRunResponse,
  AdminMcpToolsResponse,
  PlatformSettingsResponse,
  UpdatePlatformSettingsRequest,
} from "../auth/api";

export type PlatformRole = "admin" | "member";
export type UserStatus = "setup" | "active" | "disabled";
export type TeamStatus = "active" | "archived";
export type TeamRole = "owner" | "editor" | "member";
export type TeamJoinPolicy = "open" | "request" | "invite_only";
export type AuditOutcome = "success" | "denied" | "error";
export type AuthAttemptKind = "setup" | "sign_in" | "mfa" | "reset";

export interface PageMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface AdminUserListItem {
  id: string;
  email: string;
  fullName: string;
  platformRole: PlatformRole;
  status: UserStatus;
  mfaEnabled: boolean;
  teamCount: number;
  activeSessionCount: number;
  lastSeenAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface AdminUserListResponse {
  items: AdminUserListItem[];
  meta: PageMeta;
}

export interface AdminUserTeamMembership {
  teamId: string;
  teamName: string;
  teamStatus: TeamStatus;
  role: TeamRole;
  status: "active" | "suspended";
  joinedAt: number;
}

export interface AdminSessionRow {
  id: string;
  userId: string | null;
  userEmail: string | null;
  userName: string | null;
  teamId: string | null;
  teamName: string | null;
  stage: "setup" | "mfa" | "full";
  userAgent: string | null;
  clientIp: string | null;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
  revokedAt: number | null;
}

export interface AdminSessionListResponse {
  items: AdminSessionRow[];
  meta: PageMeta;
}

export interface AdminAccessTokenRow {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  teamId: string;
  teamName: string;
  name: string;
  tokenPrefix: string;
  scopes: string[];
  createdAt: number;
  lastUsedAt: number | null;
  expiresAt: number;
  revokedAt: number | null;
}

export interface AdminAccessTokenListResponse {
  items: AdminAccessTokenRow[];
  meta: PageMeta;
}

export interface AdminUserDetailResponse {
  user: AdminUserListItem;
  teams: AdminUserTeamMembership[];
  sessions: AdminSessionRow[];
  tokens: AdminAccessTokenRow[];
  databaseBytes: number;
}

export interface AdminCreateUserRequest {
  email: string;
  fullName: string;
  platformRole?: PlatformRole;
  password?: string;
  teamId?: string;
  teamRole?: TeamRole;
}

export interface AdminCreateUserResponse {
  user: AdminUserListItem;
  resetToken: string | null;
  resetExpiresAt: number | null;
}

export interface AdminUpdateUserRequest {
  fullName?: string;
  platformRole?: PlatformRole;
  status?: "active" | "disabled";
  currentPassword?: string;
}

export interface AdminResetPasswordResponse {
  resetToken: string;
  expiresAt: number;
  emailed: boolean;
}

export interface AdminRevokeSessionsResponse {
  revokedCount: number;
}

export interface AdminTeamListItem {
  id: string;
  name: string;
  description: string;
  status: TeamStatus;
  joinPolicy: string;
  allowedDomains: string;
  memberCount: number;
  pendingRequestCount: number;
  activeInviteCount: number;
  createdBy: string;
  createdByEmail: string | null;
  createdAt: number;
}

export interface AdminTeamListResponse {
  items: AdminTeamListItem[];
  meta: PageMeta;
}

export interface AdminTeamMemberRow {
  userId: string;
  email: string;
  fullName: string;
  userStatus: UserStatus;
  role: TeamRole;
  status: "active" | "suspended";
  joinedAt: number;
}

export interface AdminTeamDetailResponse {
  team: AdminTeamListItem;
  members: AdminTeamMemberRow[];
}

export interface AdminCreateTeamRequest {
  name: string;
  description?: string;
  joinPolicy?: TeamJoinPolicy;
  allowedDomains?: string;
  ownerUserId?: string;
}

export interface AdminUpdateTeamRequest {
  name?: string;
  description?: string;
  status?: TeamStatus;
  joinPolicy?: TeamJoinPolicy;
  allowedDomains?: string;
}

export interface AdminTeamMemberUpsertRequest {
  userId: string;
  role: TeamRole;
  status?: "active" | "suspended";
}

export interface AdminJoinRequestQueueRow {
  id: string;
  teamId: string;
  teamName: string;
  userId: string;
  userEmail: string;
  userName: string;
  status: "pending" | "approved" | "rejected" | "canceled";
  role: "owner" | "member";
  message: string;
  createdAt: number;
  reviewedAt: number | null;
}

export interface AdminInvitationQueueRow {
  id: string;
  teamId: string;
  teamName: string;
  email: string | null;
  role: TeamRole;
  createdBy: string;
  createdByEmail: string | null;
  createdAt: string;
  expiresAt: string;
  usedAt: string | null;
}

export interface AdminTeamQueuesResponse {
  joinRequests: AdminJoinRequestQueueRow[];
  invitations: AdminInvitationQueueRow[];
}

export interface AdminAuditEventRow {
  id: string;
  occurredAt: number;
  actorUserId: string | null;
  actorEmail: string | null;
  teamId: string | null;
  teamName: string | null;
  credential: string | null;
  action: string;
  outcome: AuditOutcome;
  requestId: string;
  clientIp: string | null;
  details: Record<string, unknown>;
}

export interface AdminAuditListResponse {
  items: AdminAuditEventRow[];
  meta: PageMeta;
  actions: string[];
}

export interface AdminAuthAttemptRow {
  id: number;
  kind: AuthAttemptKind;
  subject: string;
  clientIp: string;
  succeeded: boolean;
  attemptedAt: number;
}

export interface AdminAuthAttemptBucket {
  bucketStart: number;
  succeeded: number;
  failed: number;
}

export interface AdminAuthAttemptListResponse {
  items: AdminAuthAttemptRow[];
  meta: PageMeta;
  buckets: AdminAuthAttemptBucket[];
}

export interface AdminOverviewSummaryResponse {
  totalUsers: number;
  activeUsers: number;
  disabledUsers: number;
  adminUsers: number;
  totalTeams: number;
  activeTeams: number;
  pendingJoinRequests: number;
  activeSessions: number;
  activeTokens: number;
  failedAuthLastDay: number;
  auditEventsLastDay: number;
  recentAudit: AdminAuditEventRow[];
  authBuckets: AdminAuthAttemptBucket[];
}

function buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    sp.set(k, String(v));
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : "";
}

export const adminApi = {
  getOverview: () => get<AdminOverviewSummaryResponse>("/api/admin/overview"),
  getDashboard: () => get<AdminDashboardResponse>("/api/admin/dashboard"),
  getSettings: () => get<PlatformSettingsResponse>("/api/admin/settings"),
  updateSettings: (body: UpdatePlatformSettingsRequest) =>
    put<PlatformSettingsResponse>("/api/admin/settings", body),

  // Users
  listUsers: (params: {
    page?: number;
    pageSize?: number;
    q?: string;
    role?: string;
    status?: string;
    sort?: string;
  }) => get<AdminUserListResponse>(`/api/admin/users${buildQuery(params)}`),
  getUser: (userId: string) =>
    get<AdminUserDetailResponse>(`/api/admin/users/${encodeURIComponent(userId)}`),
  createUser: (body: AdminCreateUserRequest) =>
    post<AdminCreateUserResponse>("/api/admin/users", body),
  updateUser: (userId: string, body: AdminUpdateUserRequest) =>
    patch<AdminUserDetailResponse>(`/api/admin/users/${encodeURIComponent(userId)}`, body),
  resetUserMfa: (userId: string, currentPassword: string) =>
    post<{ ok: boolean; hadMfa: boolean }>(
      `/api/admin/users/${encodeURIComponent(userId)}/reset-mfa`,
      { currentPassword },
    ),
  resetUserPassword: (userId: string) =>
    post<AdminResetPasswordResponse>(
      `/api/admin/users/${encodeURIComponent(userId)}/reset-password`,
    ),
  revokeUserSessions: (userId: string) =>
    post<AdminRevokeSessionsResponse>(
      `/api/admin/users/${encodeURIComponent(userId)}/revoke-sessions`,
    ),

  // Teams
  listTeams: (params: {
    page?: number;
    pageSize?: number;
    q?: string;
    status?: string;
    sort?: string;
  }) => get<AdminTeamListResponse>(`/api/admin/teams${buildQuery(params)}`),
  getTeam: (teamId: string) =>
    get<AdminTeamDetailResponse>(`/api/admin/teams/${encodeURIComponent(teamId)}`),
  createTeam: (body: AdminCreateTeamRequest) =>
    post<AdminTeamDetailResponse>("/api/admin/teams", body),
  updateTeam: (teamId: string, body: AdminUpdateTeamRequest) =>
    patch<AdminTeamDetailResponse>(`/api/admin/teams/${encodeURIComponent(teamId)}`, body),
  upsertTeamMember: (teamId: string, body: AdminTeamMemberUpsertRequest) =>
    put<AdminTeamDetailResponse>(
      `/api/admin/teams/${encodeURIComponent(teamId)}/members`,
      body,
    ),
  removeTeamMember: (teamId: string, userId: string) =>
    del<AdminTeamDetailResponse>(
      `/api/admin/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(userId)}`,
    ),
  getTeamQueues: () => get<AdminTeamQueuesResponse>("/api/admin/teams/queues"),

  // Sessions & PATs
  listSessions: (params: {
    page?: number;
    pageSize?: number;
    q?: string;
    userId?: string;
    includeInactive?: boolean;
  }) => get<AdminSessionListResponse>(`/api/admin/sessions${buildQuery(params)}`),
  revokeSession: (sessionId: string) =>
    del<{ ok: boolean }>(`/api/admin/sessions/${encodeURIComponent(sessionId)}`),
  pruneSessions: () => post<AdminRevokeSessionsResponse>("/api/admin/sessions/prune"),
  listTokens: (params: {
    page?: number;
    pageSize?: number;
    q?: string;
    userId?: string;
    includeInactive?: boolean;
  }) => get<AdminAccessTokenListResponse>(`/api/admin/tokens${buildQuery(params)}`),
  revokeToken: (tokenId: string) =>
    del<{ ok: boolean }>(`/api/admin/tokens/${encodeURIComponent(tokenId)}`),

  // Audit & Auth Attempts
  listAudit: (params: {
    page?: number;
    pageSize?: number;
    q?: string;
    action?: string;
    outcome?: string;
    actorUserId?: string;
    teamId?: string;
    since?: number;
    until?: number;
  }) => get<AdminAuditListResponse>(`/api/admin/audit${buildQuery(params)}`),
  auditExportUrl: (
    format: "csv" | "json",
    params: {
      q?: string;
      action?: string;
      outcome?: string;
      actorUserId?: string;
      teamId?: string;
      since?: number;
      until?: number;
    },
  ) => `/api/admin/audit/export${buildQuery({ format, ...params })}`,
  listAuthAttempts: (params: {
    page?: number;
    pageSize?: number;
    q?: string;
    kind?: string;
    succeeded?: string;
    since?: number;
    until?: number;
  }) => get<AdminAuthAttemptListResponse>(`/api/admin/auth-attempts${buildQuery(params)}`),

  // MCP
  listMcpTools: () => get<AdminMcpToolsResponse>("/api/admin/mcp/tools"),
  runMcp: (body: AdminMcpRunRequest) => post<AdminMcpRunResponse>("/api/admin/mcp/run", body),

  // Phase 2: Request Logs
  listLogs: (params: {
    page?: number;
    pageSize?: number;
    q?: string;
    status?: string;
    method?: string;
    level?: string;
    since?: number;
    until?: number;
  }) => get<RequestLogListResponse>(`/api/admin/logs${buildQuery(params)}`),
  getLogStats: (params: {
    since?: number;
    until?: number;
    status?: string;
    method?: string;
    level?: string;
    q?: string;
  }) => get<{ buckets: RequestLogStatsBucket[] }>(`/api/admin/logs/stats${buildQuery(params)}`),
  getLogSettings: () => get<LogSettings>("/api/admin/logs/settings"),
  updateLogSettings: (body: LogSettings) => put<LogSettings>("/api/admin/logs/settings", body),
  truncateLogs: (currentPassword: string) =>
    post<{ removed: number }>("/api/admin/logs/truncate", { currentPassword }),

  // Phase 2: System, Advisors & Config
  getSystemStatus: () => get<SystemStatusResponse>("/api/admin/system/status"),
  getAdvisors: () => get<{ items: AdvisorItem[] }>("/api/admin/system/advisors"),
  getEffectiveConfig: () => get<{ items: EffectiveConfigEntry[] }>("/api/admin/system/config"),

  // Phase 2: Scheduler & Maintenance
  getSchedulerJobs: () => get<AdminSchedulerJobsResponse>("/api/admin/scheduler/jobs"),
  getSchedulerRuns: (params: {
    page?: number;
    pageSize?: number;
    status?: string;
    q?: string;
  }) => get<AdminSchedulerRunsResponse>(`/api/admin/scheduler/runs${buildQuery(params)}`),
  runMaintenanceTask: (taskId: string) =>
    post<Record<string, unknown>>(
      `/api/admin/scheduler/maintenance/${encodeURIComponent(taskId)}/run`,
    ),

  // Phase 2: SMTP Option B
  getMail: () => get<AdminSmtpView>("/api/admin/mail"),
  updateMail: (body: UpdateAdminSmtpRequest) => put<AdminSmtpView>("/api/admin/mail", body),
  clearMailOverride: () => del<AdminSmtpView>("/api/admin/mail/override"),
  testMail: (toEmail: string) =>
    post<{ ok: boolean; message: string }>("/api/admin/mail/test", { toEmail }),

  // Phase 2: Automatic SQLite Snapshots
  listSnapshots: () => get<SnapshotListResponse>("/api/admin/backup/snapshots"),
  createSnapshot: () => post<SnapshotItem>("/api/admin/backup/snapshots"),
  updateSnapshotSettings: (body: SnapshotSettings) =>
    put<SnapshotSettings>("/api/admin/backup/snapshots/settings", body),
  deleteSnapshot: (filename: string) =>
    del<{ ok: boolean }>(`/api/admin/backup/snapshots/${encodeURIComponent(filename)}`),

  // Phase 3: Updates, Doctor & Resources
  getUpdatesStatus: () => get<UpdatesStatusResponse>("/api/admin/updates"),
  runDoctor: () => post<DoctorReportResponse>("/api/admin/updates/doctor"),
  getResources: () => get<ResourcesOverviewResponse>("/api/admin/resources"),
};

export interface RequestLogEntry {
  id?: number;
  occurredAt: number;
  requestId: string;
  method: string;
  path: string;
  querySanitized: string;
  status: number;
  durationMs: number;
  level: "info" | "warn" | "error";
  userId: string | null;
  teamId: string | null;
  credential: string | null;
  clientIp: string | null;
  userAgent: string | null;
  errorCode: string | null;
}

export interface RequestLogListResponse {
  items: RequestLogEntry[];
  meta: PageMeta;
  dbSizeBytes: number;
}

export interface RequestLogStatsBucket {
  bucketStart: number;
  s2xx: number;
  s3xx: number;
  s4xx: number;
  s5xx: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
}

export interface LogSettings {
  maxDays: number;
  minLevel: "info" | "warn" | "error";
  logIp: boolean;
  logAuthId: boolean;
}

export interface AdvisorItem {
  id: string;
  severity: "critical" | "warn" | "info";
  category: string;
  title: string;
  description: string;
  remediationPath: string;
  remediationLabel: string;
}

export interface EffectiveConfigEntry {
  key: string;
  category: string;
  effectiveValue: string;
  source: "ENV" | "TOML" | "DB" | "DEFAULT";
  editable: boolean;
  isSecret: boolean;
}

export interface StorageSegment {
  id: string;
  label: string;
  bytes: number;
}

export interface SystemStatusResponse {
  version: string;
  gitSha: string;
  buildSeq: number;
  pythonVersion: string;
  platformLabel: string;
  uptimeSeconds: number;
  startedAt: number;
  dataDirectory: string;
  databasePath: string;
  databaseBytes: number;
  walBytes: number;
  logsDbBytes: number;
  snapshotsBytes: number;
  diskTotalBytes: number;
  diskFreeBytes: number;
  memoryRssBytes: number | null;
  supervisorLockHeld: boolean;
  activeAsyncioTasks: number;
  activeTunnelLeases: number;
  activeNotebooks: number;
  activeLoadtestRuns: number;
  storageSegments: StorageSegment[];
}

export interface AdminSchedulerJobRow {
  id: string;
  teamId: string | null;
  teamName: string | null;
  name: string;
  subsystem: string;
  cronExpression: string | null;
  timezone: string;
  enabled: boolean;
  lastRunAt: number | null;
  lastRunStatus: string | null;
  nextRunAt: number | null;
  lockedBy: string | null;
}

export interface AdminMaintenanceTaskRow {
  id: string;
  label: string;
  description: string;
  scheduleHint: string;
}

export interface AdminSchedulerJobsResponse {
  jobs: AdminSchedulerJobRow[];
  maintenance: AdminMaintenanceTaskRow[];
}

export interface AdminSchedulerRunRow {
  id: string;
  jobId: string;
  jobName: string | null;
  teamId: string | null;
  subsystem: string;
  triggerType: string;
  status: string;
  attempt: number;
  workerId: string | null;
  startedAt: number | null;
  finishedAt: number | null;
  durationMs: number | null;
  errorMessage: string | null;
  createdAt: number;
}

export interface AdminSchedulerRunBucket {
  bucketStart: number;
  success: number;
  failure: number;
  other: number;
}

export interface AdminSchedulerRunsResponse {
  items: AdminSchedulerRunRow[];
  meta: PageMeta;
  buckets: AdminSchedulerRunBucket[];
}

export interface AdminSmtpView {
  enabled: boolean;
  host: string;
  port: number;
  username: string;
  passwordConfigured: boolean;
  sender: string;
  tls: boolean;
  source: "ENV" | "DB" | "TOML" | "DEFAULT";
  dbOverrideActive: boolean;
  envLocked: boolean;
  hasTomlFallback: boolean;
  updatedAt: number | null;
  updatedBy: string | null;
}

export interface UpdateAdminSmtpRequest {
  enabled: boolean;
  host: string;
  port: number;
  username: string;
  password?: string;
  clearPassword?: boolean;
  sender: string;
  tls: boolean;
}

export interface SnapshotItem {
  filename: string;
  bytes: number;
  createdAt: number;
}

export interface SnapshotSettings {
  enabled: boolean;
  intervalHours: number;
  maxKeep: number;
}

export interface SnapshotListResponse {
  items: SnapshotItem[];
  settings: SnapshotSettings;
  lastSnapshotAt: number | null;
  snapshotsDir: string;
}

export interface UpdatesStatusResponse {
  version: string;
  gitSha: string;
  buildSeq: number;
  installDir: string | null;
  activeRelease: string;
  previousRelease: string;
  lastKnownGood: string;
  pendingRelease: string | null;
  bootAttempts: number;
  maxBootAttempts: number;
  highestSeenSeq: number;
  lastUpdateResult: string;
  updatedAt: string;
  warnings: string[];
  trustedKeys: Array<{ keyId: string; expiresAt: string; revoked: boolean }>;
}

export interface DoctorCheckView {
  name: string;
  status: "ok" | "warn" | "error";
  message: string;
  hint: string;
}

export interface DoctorReportResponse {
  ok: boolean;
  installDir: string | null;
  errorCount: number;
  warningCount: number;
  checks: DoctorCheckView[];
}

export interface ResourcesOverviewResponse {
  activeTunnelsCount: number;
  runners: Array<{
    id: string;
    name: string;
    mode: string;
    status: string;
    teamId: string | null;
    lastSeenAt: number | null;
  }>;
  plugins: Array<{
    id: string;
    name: string;
    version: string;
    enabled: boolean;
    source: string;
  }>;
  quotas: Array<{
    userId: string;
    email: string;
    fullName: string;
    databaseBytes: number;
  }>;
  aiCredentials: Array<{
    id: string;
    userId: string;
    provider: string;
    label: string;
    keyVersion: number;
    createdAt: number;
  }>;
}

export function formatRelativeTime(ms: number | null | undefined): string {
  if (!ms) return "Never";
  const diff = Date.now() - ms;
  const abs = Math.abs(diff);
  const future = diff < 0;
  if (abs < 60_000) return future ? "in <1m" : "just now";
  const mins = Math.floor(abs / 60_000);
  if (mins < 60) return future ? `in ${mins}m` : `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return future ? `in ${hrs}h` : `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return future ? `in ${days}d` : `${days}d ago`;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}
