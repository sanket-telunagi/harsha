import type { AuthStatus } from "./status";

export type SetupStep = "token" | "administrator" | "authenticator" | "recovery-codes" | "ready";

export type AuthStage = "setup" | "mfa" | "full";

export type AuthNext =
  | "workspace"
  | "create-team"
  | "pending"
  | "choose-team"
  | "account"
  | "workbook"
  | "teams";

export interface UserInfo {
  id: string;
  email: string;
  fullName: string;
  platformRole: "admin" | "member";
}

export interface TeamInfo {
  id: string;
  name: string;
  role: "owner" | "member";
  description?: string;
}

export interface SetupTokenResponse {
  setupStep: string;
}

export interface SetupAuthenticatorResponse {
  qrSvg: string;
  setupKey: string;
}

export interface SetupRecoveryCodesResponse {
  codes: string[];
}

export interface StageResponse {
  stage: "mfa" | "full";
  next?: string;
  team?: TeamInfo;
  recoveryCodesLow?: boolean;
}

export interface TeamsListResponse {
  teams: TeamInfo[];
}

export interface AdminUserCounts {
  total: number;
  active: number;
  disabled: number;
  administrators: number;
}

export interface AdminUserRow {
  id: string;
  email: string;
  fullName: string;
  platformRole: "admin" | "member";
  status: "setup" | "active" | "disabled";
}

export interface AdminTeamRow {
  id: string;
  name: string;
  description: string;
  status: "active" | "archived";
  memberCount: number;
}

export interface AdminDashboardResponse {
  dataDirectory: string;
  databasePath: string;
  initializedAt: number | null;
  userCounts: AdminUserCounts;
  teams: AdminTeamRow[];
  users: AdminUserRow[];
}

export interface CreateTeamResponse {
  team: TeamInfo;
}

export interface DevResetResponse {
  setupToken: string;
}

export interface SignUpResponse {
  qrSvg: string;
  setupKey: string;
  recoveryCodes: string[];
  stage?: "mfa" | "full";
  next?: AuthNext;
  team?: TeamInfo;
}

export interface SetupAdminResponse {
  setupStep: SetupStep;
}

export interface AvailableTeamRow {
  id: string;
  name: string;
  description: string;
  ownerName: string;
  joinPolicy: "open" | "request";
  allowedDomains: string;
  canDirectJoin: boolean;
  requestStatus: "none" | "pending" | "approved" | "rejected";
  requestId?: string;
}

export interface AvailableTeamsResponse {
  teams: AvailableTeamRow[];
}

export interface JoinRequestInfo {
  id: string;
  teamId: string;
  teamName: string;
  userId: string;
  userName: string;
  userEmail: string;
  status: "pending" | "approved" | "rejected" | "canceled";
  message: string;
  role: "owner" | "member";
  createdAt: number;
  reviewedAt?: number;
}

export interface TeamJoinRequestsResponse {
  requests: JoinRequestInfo[];
}

export interface AdminMcpToolItem {
  name: string;
  description: string;
  inputSchema: {
    type: string;
    properties?: Record<string, unknown>;
    additionalProperties?: boolean;
    required?: string[];
  };
  scope: string;
}

export interface AdminMcpToolsResponse {
  protocolVersion: string;
  supportedVersions: string[];
  serverInfo: {
    name: string;
    version: string;
  };
  tools: AdminMcpToolItem[];
}

export interface AdminMcpRunRequest {
  tool?: string;
  arguments?: Record<string, unknown>;
  message?: Record<string, unknown>;
}

export interface AdminMcpRunResponse {
  rpcResponse: Record<string, unknown>;
  result?: {
    content?: Array<{ type: string; text: string }>;
    structuredContent?: unknown;
    isError?: boolean;
  };
  structuredContent?: unknown;
  content?: Array<{ type: string; text: string }>;
  isError: boolean;
  durationMs: number;
}

export interface PlatformSettings {
  allowPersonalWorkbook: boolean;
  allowCreateTeam: boolean;
  defaultLandingPage: "account" | "workbook" | "teams";
  allowApiProxyPrivateNetworks: boolean;
  allowCustomToolMcp?: boolean;
  maxUserDatabaseSizeMb?: number | null;
  totpMode?: "all" | "admin" | "off";
}

export interface PlatformSettingsResponse {
  settings: PlatformSettings;
}

export interface UpdatePlatformSettingsRequest {
  allowPersonalWorkbook?: boolean;
  allowCreateTeam?: boolean;
  defaultLandingPage?: "account" | "workbook" | "teams";
  allowApiProxyPrivateNetworks?: boolean;
  allowCustomToolMcp?: boolean;
  maxUserDatabaseSizeMb?: number | null;
  totpMode?: "all" | "admin" | "off";
}

export interface MfaStatusResponse {
  configured: boolean;
  confirmedAt?: number | null;
  totpMode: "all" | "admin" | "off" | string;
  totpDisabled: boolean;
}

export interface MfaSetupResponse {
  qrSvg: string;
  setupKey: string;
}

export interface MfaVerifyResponse {
  ok: boolean;
  recoveryCodes: string[];
}

export type CapabilityMode = "all" | "admin" | "disabled";
export type CapabilityRiskTier = "low" | "medium" | "high";

export interface CapabilityItem {
  key: string;
  label: string;
  description: string;
  risk: CapabilityRiskTier;
  mode: CapabilityMode;
  prefixes: string[];
}

export interface CapabilitiesResponse {
  capabilities: CapabilityItem[];
}

export interface UpdateCapabilitiesRequest {
  modes: Record<string, CapabilityMode>;
}

export type { AuthStatus };
