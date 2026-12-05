import { del, get, post, put } from "../../api/client";

export type TeamAccess = "none" | "read" | "write";
export type WorkspaceAccess = "owner" | "write" | "read";

export interface EnvironmentVariable {
  key: string;
  value: string;
  secret: boolean;
  enabled: boolean;
}

export interface Environment {
  id: string;
  name: string;
  color: string | null;
  variables: EnvironmentVariable[];
}

export interface OperationScripts {
  preRequest: string;
  postResponse: string;
}

export interface WorkspaceDocument {
  id: string;
  title: string;
  source: string;
  sourceUrl: string | null;
  /** Keyed by `"<method> <path>"`, lower-case method, e.g. `"get /pets/{id}"`. */
  scripts: Record<string, OperationScripts>;
}

/** Requests to `origin` (scheme://host[:port]) go through this http/https tunnel target. */
export interface TunnelRoute {
  origin: string;
  targetId: string;
}

export type PreRequestFailure = "stop" | "send";

export interface WorkspaceSettings {
  preRequestFailure: PreRequestFailure;
  saveHistory: boolean;
  persistScriptVariables: boolean;
}

export interface WorkspaceContent {
  documents: WorkspaceDocument[];
  environments: Environment[];
  routes: TunnelRoute[];
  settings: WorkspaceSettings;
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  owner: { id: string; fullName: string };
  teamId: string | null;
  teamAccess: TeamAccess;
  access: WorkspaceAccess;
  canManage: boolean;
  revision: number;
  sizeBytes: number;
  documentCount: number;
  createdAt: number;
  updatedAt: number;
  updatedByName: string | null;
}

export interface WorkspaceResponse {
  workspace: WorkspaceSummary;
  content: WorkspaceContent;
}

export interface ProxyHeader {
  name: string;
  value: string;
}

export interface ProxyRequest {
  url: string;
  method: string;
  headers: ProxyHeader[];
  bodyBase64: string | null;
  timeoutSeconds?: number;
  followRedirects?: boolean;
  tlsVerify?: boolean;
  tunnelTargetId?: string | null;
  tunnelId?: string | null;
  /** Set to record the exchange in this workspace's history. */
  workspaceId?: string | null;
  operationKey?: string | null;
  operationLabel?: string | null;
}

export interface ProxyResponse {
  status: number;
  statusText: string;
  headers: ProxyHeader[];
  bodyBase64: string;
  url: string;
  redirected: boolean;
  durationMs: number;
  sizeBytes: number;
  tunnelTargetId: string | null;
  tunnelId?: string | null;
  historyId: string | null;
}

export interface HistoryEntry {
  id: string;
  workspaceId: string;
  operationKey: string | null;
  label: string | null;
  method: string;
  url: string;
  status: number | null;
  errorCode: string | null;
  durationMs: number;
  sizeBytes: number;
  tunnelTargetId: string | null;
  createdAt: number;
}

export interface HistoryDetail {
  entry: HistoryEntry;
  requestHeaders: { name: string; value: string }[];
  requestBodyBase64: string | null;
  requestBodyTruncated: boolean;
  responseHeaders: { name: string; value: string }[];
  responseBodyBase64: string | null;
  responseBodyTruncated: boolean;
  errorMessage: string | null;
}

export interface ProxyPolicy {
  allowPrivateNetworks: boolean;
  allowLoopback: boolean;
  maxRequestBytes: number;
  maxResponseBytes: number;
  maxTimeoutSeconds: number;
}

const BASE = "/api/api-studio";
export const PROXY_ENDPOINT = `${BASE}/proxy`;

const workspacePath = (id: string) => `${BASE}/workspaces/${encodeURIComponent(id)}`;

export const defaultSettings = (): WorkspaceSettings => ({
  preRequestFailure: "stop",
  saveHistory: true,
  persistScriptVariables: true,
});

export const emptyContent = (): WorkspaceContent => ({
  documents: [],
  environments: [],
  routes: [],
  settings: defaultSettings(),
});

export function listWorkspaces(): Promise<{ workspaces: WorkspaceSummary[] }> {
  return get(`${BASE}/workspaces`);
}

export function loadWorkspace(id: string): Promise<WorkspaceResponse> {
  return get(workspacePath(id));
}

export function createWorkspace(
  name: string,
  content: WorkspaceContent,
): Promise<WorkspaceResponse> {
  return post(`${BASE}/workspaces`, { name, content });
}

export function saveWorkspace(
  id: string,
  name: string,
  content: WorkspaceContent,
  revision: number,
): Promise<WorkspaceResponse> {
  return put(workspacePath(id), { name, content, revision });
}

export function saveWorkspaceSecrets(
  id: string,
  values: { environmentId: string; key: string; value: string }[],
): Promise<{ ok: boolean }> {
  return put(`${workspacePath(id)}/secrets`, { values });
}

export function shareWorkspace(
  id: string,
  teamAccess: TeamAccess,
): Promise<{ workspace: WorkspaceSummary }> {
  return put(`${workspacePath(id)}/sharing`, { teamAccess });
}

export function deleteWorkspace(id: string): Promise<{ ok: boolean }> {
  return del(workspacePath(id));
}

export function loadProxyPolicy(): Promise<ProxyPolicy> {
  return get(`${BASE}/policy`);
}

export function listHistory(
  workspaceId: string,
  operationKey: string | null,
  limit = 100,
): Promise<{ entries: HistoryEntry[] }> {
  const query = new URLSearchParams({ limit: String(limit) });
  if (operationKey) query.set("operationKey", operationKey);
  return get(`${workspacePath(workspaceId)}/history?${query}`);
}

export function loadHistoryEntry(workspaceId: string, entryId: string): Promise<HistoryDetail> {
  return get(`${workspacePath(workspaceId)}/history/${encodeURIComponent(entryId)}`);
}

export function clearHistory(
  workspaceId: string,
  entryId: string | null = null,
): Promise<{ ok: boolean }> {
  const suffix = entryId ? `/${encodeURIComponent(entryId)}` : "";
  return del(`${workspacePath(workspaceId)}/history${suffix}`);
}
