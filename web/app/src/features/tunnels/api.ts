import { del, get, patch, post, put } from "@/api/client";

export type AccessLevel = "read" | "write";
export type AuthMethod = "key" | "certificate" | "password";
export type HostKeyPolicy = "pinned" | "ca";
export type TargetProtocol =
  | "postgres"
  | "mysql"
  | "mariadb"
  | "oracle"
  | "mssql"
  | "http"
  | "https"
  | "tcp";
export type RequestPolicy = "none" | "team" | "everyone";
export type AutoAccess = "none" | AccessLevel;
export type TlsMode = "disable" | "prefer" | "require" | "verify_full";
export type TunnelState = "disabled" | "idle" | "connecting" | "ready" | "reconnecting" | "failed";
export type RequestStatus = "pending" | "approved" | "rejected" | "canceled" | "expired";

export interface HopInput {
  host: string;
  port: number;
  username: string;
  authMethod: AuthMethod;
  privateKey?: string | null;
  passphrase?: string | null;
  certificate?: string | null;
  password?: string | null;
  hostKeyPolicy?: HostKeyPolicy;
  hostKey?: string | null;
}

export interface HopCheck {
  position: number;
  connectionMs: number | null;
  status:
    | "ok"
    | "host_key_unverified"
    | "host_key_mismatch"
    | "auth_failed"
    | "unreachable"
    | "credential_invalid"
    | "invalid_host_key"
    | "not_tested"
    | "error";
  fingerprint: string | null;
  hostKey: string | null;
  message: string | null;
}

export interface TargetProbe {
  status: "ok" | "unreachable";
  channelOpenMs: number | null;
  message: string | null;
}

export interface ConnectionCheckResponse {
  ok: boolean;
  hops: HopCheck[];
  target: TargetProbe | null;
}

export interface TunnelStatus {
  state: TunnelState;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  connections: number;
  channels: number;
  leases: number;
  connectedAt: number | null;
}

export interface HopView {
  position: number;
  host: string;
  port: number;
  username: string;
  authMethod: AuthMethod;
  credentialConfigured: boolean;
  publicKeySha256: string | null;
  hostKeyPolicy: HostKeyPolicy;
  hostKeyFingerprint: string | null;
  hostKeyApprovedAt: number;
  rotatedAt: number;
}

export interface CredentialView {
  access: AccessLevel;
  username: string;
  rotatedAt: number;
}

export interface ManagedTarget {
  id: string;
  name: string;
  description: string;
  environment: string;
  protocol: TargetProtocol;
  targetHost: string;
  targetPort: number;
  databaseName: string | null;
  tlsMode: TlsMode;
  tlsServerName: string | null;
  requestPolicy: RequestPolicy;
  autoAccess: AutoAccess;
  allowBastionLoopback: boolean;
  maxConnections: number;
  enabled: boolean;
  credentials: CredentialView[];
  availableAccess: AccessLevel[];
  shareCount: number;
  grantCount: number;
  pendingRequests: number;
}

export interface Tunnel {
  id: string;
  ownerTeamId: string | null;
  ownerTeamName: string | null;
  name: string;
  description: string;
  enabled: boolean;
  keepWarm: boolean;
  maxConnections: number;
  maxChannels: number;
  createdAt: number;
  updatedAt: number;
  hops: HopView[];
  targets: ManagedTarget[];
  status: TunnelStatus;
}

export interface TeamOption {
  id: string;
  name: string;
}

export interface TunnelsResponse {
  tunnels: Tunnel[];
  teams: TeamOption[];
  ownedTeamIds: string[];
  canCreatePlatform: boolean;
}

export interface BastionHopConfig {
  position: number;
  host: string;
  authMethod: AuthMethod;
  permitOpen: string[];
  authorizedKeysLine: string | null;
  note: string | null;
}

export interface AccessRequest {
  id: string;
  targetId: string;
  targetName: string;
  environment: string;
  tunnelName: string;
  userId: string;
  userName: string;
  userEmail: string;
  access: AccessLevel;
  durationDays: number;
  reason: string;
  status: RequestStatus;
  grantedAccess: AccessLevel | null;
  grantedExpiresAt: number | null;
  reviewNote: string | null;
  createdAt: number;
  pendingUntil: number;
  reviewedAt: number | null;
  reviewerName: string | null;
  currentAccess: AccessLevel | null;
}

export interface UserTarget {
  id: string;
  name: string;
  description: string;
  environment: string;
  protocol: TargetProtocol;
  tunnelName: string;
  effectiveAccess: AccessLevel | null;
  accessExpiresAt: number | null;
  availableAccess: AccessLevel[];
  canRequest: boolean;
  manageable: boolean;
  state: TunnelState;
  pendingRequest: AccessRequest | null;
  lastDecision: AccessRequest | null;
}

export interface UserTargetsResponse {
  targets: UserTarget[];
  pendingReviews: number;
}

export interface ShareView {
  teamId: string;
  teamName: string;
  access: AccessLevel;
  expiresAt: number | null;
  grantedByName: string;
  createdAt: number;
}

export interface GrantView {
  userId: string;
  userName: string;
  userEmail: string;
  access: AccessLevel;
  source: "request" | "direct";
  expiresAt: number | null;
  grantedByName: string;
  createdAt: number;
}

export interface TargetAccessResponse {
  shares: ShareView[];
  grants: GrantView[];
}

export interface ProbeResponse {
  ok: boolean;
  state: TunnelState;
  channelOpenMs: number | null;
  message: string | null;
}

export interface CreateTunnelInput {
  ownerTeamId: string | null;
  name: string;
  description: string;
  keepWarm: boolean;
  maxConnections: number;
  maxChannels: number;
  hops: HopInput[];
  acknowledgeSharedIdentity: boolean;
}

export interface TargetInput {
  name: string;
  description: string;
  environment: string;
  protocol: TargetProtocol;
  targetHost: string;
  targetPort: number;
  databaseName: string | null;
  tlsMode: TlsMode;
  tlsServerName: string | null;
  requestPolicy: RequestPolicy;
  autoAccess: AutoAccess;
  allowBastionLoopback: boolean;
  maxConnections: number;
  enabled: boolean;
}

const enc = encodeURIComponent;

export const tunnelsApi = {
  userTargets: () => get<UserTargetsResponse>("/api/targets"),
  probe: (targetId: string, access?: AccessLevel) =>
    post<ProbeResponse>(`/api/tunnel-targets/${enc(targetId)}/probe`, access ? { access } : {}),

  requestAccess: (
    targetId: string,
    body: { access: AccessLevel; durationDays: number; reason: string },
  ) =>
    post<{ request: AccessRequest }>(`/api/tunnel-targets/${enc(targetId)}/access-requests`, body),
  cancelRequest: (requestId: string) =>
    del<{ ok: boolean }>(`/api/tunnel-access-requests/${enc(requestId)}`),
  reviewQueue: (status: RequestStatus) =>
    get<{ requests: AccessRequest[] }>(`/api/tunnel-access-requests?status=${enc(status)}`),
  review: (
    requestId: string,
    body: {
      action: "approve" | "reject";
      access?: AccessLevel;
      durationDays?: number;
      note?: string;
    },
  ) =>
    post<{ request: AccessRequest }>(`/api/tunnel-access-requests/${enc(requestId)}/review`, body),

  list: () => get<TunnelsResponse>("/api/tunnels"),
  check: (body: {
    ownerTeamId: string | null;
    hops: HopInput[];
    targetHost?: string | null;
    targetPort?: number | null;
  }) => post<ConnectionCheckResponse>("/api/tunnels/check", body),
  create: (body: CreateTunnelInput) => post<{ tunnel: Tunnel }>("/api/tunnels", body),
  update: (
    tunnelId: string,
    body: Partial<
      Pick<
        Tunnel,
        "name" | "description" | "enabled" | "keepWarm" | "maxConnections" | "maxChannels"
      >
    >,
  ) => patch<{ tunnel: Tunnel }>(`/api/tunnels/${enc(tunnelId)}`, body),
  remove: (tunnelId: string) => del<{ ok: boolean }>(`/api/tunnels/${enc(tunnelId)}`),
  checkStored: (
    tunnelId: string,
    body: { targetHost?: string; targetPort?: number; hopPosition?: number } = {},
  ) =>
    post<ConnectionCheckResponse>(`/api/tunnels/${enc(tunnelId)}/check`, body),
  retry: (tunnelId: string) => post<{ tunnel: Tunnel }>(`/api/tunnels/${enc(tunnelId)}/retry`, {}),
  bastionConfig: (tunnelId: string) =>
    get<{ hops: BastionHopConfig[] }>(`/api/tunnels/${enc(tunnelId)}/bastion-config`),
  replaceHopCredential: (
    tunnelId: string,
    position: number,
    body: Pick<HopInput, "authMethod" | "privateKey" | "passphrase" | "certificate" | "password">,
  ) => put<{ tunnel: Tunnel }>(`/api/tunnels/${enc(tunnelId)}/hops/${position}/credential`, body),
  approveHostKey: (
    tunnelId: string,
    position: number,
    body: { hostKey: string; hostKeyPolicy: HostKeyPolicy },
  ) => post<{ tunnel: Tunnel }>(`/api/tunnels/${enc(tunnelId)}/hops/${position}/host-key`, body),

  createTarget: (tunnelId: string, body: TargetInput) =>
    post<{ target: ManagedTarget }>(`/api/tunnels/${enc(tunnelId)}/targets`, body),
  updateTarget: (targetId: string, body: Partial<Omit<TargetInput, "protocol">>) =>
    patch<{ target: ManagedTarget }>(`/api/tunnel-targets/${enc(targetId)}`, body),
  removeTarget: (targetId: string) => del<{ ok: boolean }>(`/api/tunnel-targets/${enc(targetId)}`),
  setCredential: (
    targetId: string,
    access: AccessLevel,
    body: { username: string; password: string },
  ) =>
    put<{ target: ManagedTarget }>(
      `/api/tunnel-targets/${enc(targetId)}/credentials/${access}`,
      body,
    ),
  removeCredential: (targetId: string, access: AccessLevel) =>
    del<{ target: ManagedTarget }>(`/api/tunnel-targets/${enc(targetId)}/credentials/${access}`),
  targetAccess: (targetId: string) =>
    get<TargetAccessResponse>(`/api/tunnel-targets/${enc(targetId)}/access`),
  share: (
    targetId: string,
    teamId: string,
    body: { access: AccessLevel; expiresInDays?: number },
  ) =>
    put<TargetAccessResponse>(`/api/tunnel-targets/${enc(targetId)}/shares/${enc(teamId)}`, body),
  unshare: (targetId: string, teamId: string) =>
    del<TargetAccessResponse>(`/api/tunnel-targets/${enc(targetId)}/shares/${enc(teamId)}`),
  grant: (targetId: string, body: { email: string; access: AccessLevel; durationDays?: number }) =>
    post<TargetAccessResponse>(`/api/tunnel-targets/${enc(targetId)}/user-grants`, body),
  revoke: (targetId: string, userId: string) =>
    del<TargetAccessResponse>(`/api/tunnel-targets/${enc(targetId)}/user-grants/${enc(userId)}`),
};

export function errorText(error: unknown, fallback = "Something went wrong."): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function formatDate(ms: number | null): string {
  if (ms === null) return "No expiry";
  return new Date(ms).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export const PROTOCOL_LABEL: Record<TargetProtocol, string> = {
  postgres: "PostgreSQL",
  mysql: "MySQL",
  mariadb: "MariaDB",
  oracle: "Oracle DB",
  mssql: "SQL Server",
  http: "HTTP",
  https: "HTTPS",
  tcp: "TCP",
};

export const DEFAULT_PORT: Record<TargetProtocol, number> = {
  postgres: 5432,
  mysql: 3306,
  mariadb: 3306,
  oracle: 1521,
  mssql: 1433,
  http: 80,
  https: 443,
  tcp: 22,
};
