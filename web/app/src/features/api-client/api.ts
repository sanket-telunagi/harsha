import { del, get, patch, post, put } from "../../api/client";

export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];
export type BodyType = "none" | "json" | "form-data" | "x-www-form-urlencoded" | "raw" | "binary";
export type AuthType = "none" | "inherit" | "bearer" | "basic" | "api_key";
export type TeamAccess = "none" | "read" | "write";
export type Access = "owner" | "write" | "read";

export interface KeyValue {
  key: string;
  value: string;
  enabled: boolean;
  description?: string | null;
  type?: "text" | "file";
  src?: string | null;
  content_type?: string | null;
  file_data?: string | null;
}

export interface HeaderItem {
  name: string;
  value: string;
  enabled: boolean;
}

export interface AuthConfig {
  type: AuthType;
  token?: string | null;
  username?: string | null;
  password?: string | null;
  key?: string | null;
  value?: string | null;
  add_to?: "header" | "query";
}

export type RouteMode = "inherit" | "direct" | "tunnel" | "target";

export interface RouteConfig {
  mode: "direct" | "tunnel" | "target";
  tunnel_id?: string | null;
  tunnel_target_id?: string | null;
}

export interface RequestData {
  headers: HeaderItem[];
  params: KeyValue[];
  auth: AuthConfig;
  body_type: BodyType;
  body_content: string | null;
  timeout_seconds: number;
  follow_redirects: boolean;
  tls_verify: boolean;
  route_mode?: RouteMode | null;
  tunnel_target_id: string | null;
  tunnel_id: string | null;
  pre_request_script?: string | null;
  post_request_script?: string | null;
}

export interface RequestSummary {
  id: string;
  collection_id: string;
  owner_user_id: string;
  folder: string | null;
  name: string;
  method: HttpMethod;
  url: string;
  sort_order: number;
  created_at: number;
  updated_at: number;
}

export interface RequestDetail {
  summary: RequestSummary;
  data: RequestData;
}

export interface FolderItem {
  id: string;
  name: string;
  parent_id?: string | null;
}

export interface CollectionContent {
  folders: FolderItem[];
  auth: AuthConfig;
  headers: HeaderItem[];
  variables: KeyValue[];
  route?: RouteConfig;
}

export interface Owner {
  id: string;
  full_name: string;
}

export interface CollectionSummary {
  id: string;
  name: string;
  description: string | null;
  owner: Owner;
  team_id: string | null;
  team_access: TeamAccess;
  access: Access;
  can_manage: boolean;
  revision: number;
  request_count: number;
  created_at: number;
  updated_at: number;
  updated_by_name: string | null;
}

export interface CollectionDetail {
  summary: CollectionSummary;
  content: CollectionContent;
  requests: RequestSummary[];
}

export interface EnvironmentVariable {
  key: string;
  value: string;
  secret: boolean;
  enabled: boolean;
}

export interface EnvironmentSummary {
  id: string;
  name: string;
  owner: Owner;
  team_id: string | null;
  team_access: TeamAccess;
  access: Access;
  can_manage: boolean;
  variable_count: number;
  created_at: number;
  updated_at: number;
}

export interface EnvironmentDetail {
  summary: EnvironmentSummary;
  variables: EnvironmentVariable[];
}

export interface ResponseHeader {
  name: string;
  value: string;
}

export interface ExecuteInput {
  method: HttpMethod;
  url: string;
  headers: HeaderItem[];
  params: KeyValue[];
  auth: AuthConfig;
  body_type: BodyType;
  body_content: string | null;
  timeout_seconds: number;
  follow_redirects: boolean;
  tls_verify: boolean;
  route_mode?: RouteMode | null;
  tunnel_target_id: string | null;
  tunnel_id: string | null;
  environment_id: string | null;
  collection_id: string | null;
  request_id: string | null;
  /** Pre-request script and session values; they take precedence over collection and environment values. */
  variables?: Record<string, string>;
  /** Keys explicitly unset by scripts so server DB environments do not re-inject them. */
  unset_variables?: string[];
}

/** `status` is 0 when no HTTP response arrived; `error_code` and `error_message` explain why. */
export interface ExecuteResponse {
  status: number;
  status_text: string;
  headers: ResponseHeader[];
  body: string;
  body_base64: string;
  is_binary: boolean;
  url: string;
  redirected: boolean;
  duration_ms: number;
  size_bytes: number;
  history_id: string | null;
  error_code: string | null;
  error_message: string | null;
}

export interface HistoryEntry {
  id: string;
  method: HttpMethod;
  url: string;
  status: number | null;
  duration_ms: number;
  size_bytes: number;
  error_code: string | null;
  created_at: number;
}

export interface HistoryDetail {
  entry: HistoryEntry;
  request_headers: ResponseHeader[];
  request_body: string | null;
  response_headers: ResponseHeader[];
  response_body: string | null;
  error_message: string | null;
}

const BASE = "/api/api-client";
const enc = encodeURIComponent;

export const apiClient = {
  listCollections: () => get<CollectionSummary[]>(`${BASE}/collections`),
  getCollection: (id: string) => get<CollectionDetail>(`${BASE}/collections/${enc(id)}`),
  createCollection: (body: {
    name: string;
    description?: string | null;
    content?: CollectionContent;
  }) => post<CollectionDetail>(`${BASE}/collections`, body),
  updateCollection: (
    id: string,
    body: {
      name: string;
      description: string | null;
      content: CollectionContent;
      revision: number;
    },
  ) => put<CollectionDetail>(`${BASE}/collections/${enc(id)}`, body),
  patchCollection: (
    id: string,
    body: {
      revision: number;
      name?: string;
      description?: string | null;
      folders?: FolderItem[];
      auth?: AuthConfig;
      headers?: HeaderItem[];
      variables?: KeyValue[];
      route?: RouteConfig;
    },
  ) => patch<CollectionSummary>(`${BASE}/collections/${enc(id)}`, body),
  importCollection: (body: {
    name: string;
    description?: string | null;
    content?: CollectionContent;
    requests: {
      name: string;
      method: HttpMethod;
      url: string;
      folder: string | null;
      data: RequestData;
      sort_order?: number;
    }[];
  }) => post<CollectionDetail>(`${BASE}/collections/import`, body),
  shareCollection: (id: string, team_access: TeamAccess) =>
    put<CollectionSummary>(`${BASE}/collections/${enc(id)}/sharing`, { team_access }),
  duplicateCollection: (id: string, body?: { name?: string | null }) =>
    post<CollectionDetail>(`${BASE}/collections/${enc(id)}/duplicate`, body ?? {}),
  deleteCollection: (id: string) => del<{ ok: boolean }>(`${BASE}/collections/${enc(id)}`),
  reorderRequests: (
    collectionId: string,
    requestIds: string[],
    folder?: string | null,
    updateFolder = false,
  ) =>
    put<CollectionDetail>(`${BASE}/collections/${enc(collectionId)}/reorder-requests`, {
      request_ids: requestIds,
      folder,
      update_folder: updateFolder,
    }),

  getRequest: (id: string) => get<RequestDetail>(`${BASE}/requests/${enc(id)}`),
  createRequest: (
    collectionId: string,
    body: {
      name: string;
      method: HttpMethod;
      url: string;
      folder: string | null;
      data: RequestData;
      sort_order?: number;
    },
  ) => post<RequestDetail>(`${BASE}/collections/${enc(collectionId)}/requests`, body),
  updateRequest: (
    id: string,
    body: {
      name: string;
      method: HttpMethod;
      url: string;
      folder: string | null;
      data: RequestData;
      sort_order: number;
      expected_updated_at?: number;
    },
  ) => put<RequestDetail>(`${BASE}/requests/${enc(id)}`, body),
  patchRequest: (
    id: string,
    body: Partial<{
      name: string;
      method: HttpMethod;
      url: string;
      folder: string | null;
      sort_order: number;
      timeout_seconds: number;
      follow_redirects: boolean;
      tls_verify: boolean;
      route_mode: RouteMode | null;
      tunnel_id: string | null;
      tunnel_target_id: string | null;
      headers: HeaderItem[];
      params: KeyValue[];
      auth: AuthConfig;
      body_type: BodyType;
      body_content: string | null;
      pre_request_script: string | null;
      post_request_script: string | null;
      expected_updated_at: number;
      include_data: boolean;
    }>,
  ) => patch<RequestDetail | RequestSummary>(`${BASE}/requests/${enc(id)}`, body),
  duplicateRequest: (
    id: string,
    body?: {
      target_collection_id?: string | null;
      folder?: string | null;
      name?: string | null;
      sort_order?: number | null;
    },
  ) => post<RequestDetail>(`${BASE}/requests/${enc(id)}/duplicate`, body ?? {}),
  moveRequest: (
    id: string,
    body: {
      target_collection_id: string;
      folder?: string | null;
      sort_order?: number | null;
    },
  ) => post<RequestDetail>(`${BASE}/requests/${enc(id)}/move`, body),
  deleteRequest: (id: string) => del<{ ok: boolean }>(`${BASE}/requests/${enc(id)}`),

  listEnvironments: () => get<EnvironmentSummary[]>(`${BASE}/environments`),
  getEnvironment: (id: string) => get<EnvironmentDetail>(`${BASE}/environments/${enc(id)}`),
  createEnvironment: (body: { name: string; variables: EnvironmentVariable[] }) =>
    post<EnvironmentDetail>(`${BASE}/environments`, body),
  updateEnvironment: (id: string, body: { name: string; variables: EnvironmentVariable[] }) =>
    put<EnvironmentDetail>(`${BASE}/environments/${enc(id)}`, body),
  shareEnvironment: (id: string, team_access: TeamAccess) =>
    put<EnvironmentSummary>(`${BASE}/environments/${enc(id)}/sharing`, { team_access }),
  saveEnvironmentSecrets: (id: string, values: { key: string; value: string }[]) =>
    put<EnvironmentDetail>(`${BASE}/environments/${enc(id)}/secrets`, { values }),
  deleteEnvironment: (id: string) => del<{ ok: boolean }>(`${BASE}/environments/${enc(id)}`),

  send: (body: ExecuteInput, signal?: AbortSignal) =>
    post<ExecuteResponse>(`${BASE}/send`, body, { signal }),

  listHistory: (limit = 100) => get<HistoryEntry[]>(`${BASE}/history?limit=${limit}`),
  getHistory: (id: string) => get<HistoryDetail>(`${BASE}/history/${enc(id)}`),
  deleteHistory: (id: string) => del<{ ok: boolean }>(`${BASE}/history/${enc(id)}`),
  clearHistory: () => del<{ ok: boolean }>(`${BASE}/history`),
};
