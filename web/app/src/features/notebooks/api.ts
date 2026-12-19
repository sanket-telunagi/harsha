import { del, get, patch, post, put } from "@/api/client";

export type NotebookVisibility = "private" | "team";
export type NotebookTeamAccess = "none" | "run" | "editors_edit" | "edit";
export type NotebookSharePermission = "run" | "edit";
export type NotebookMode = "edit" | "run";
export type NotebookRuntimeMode = "inprocess" | "external";
export type NotebookEffectivePermission = "owner" | "edit" | "run";
export type NotebookTemplate = "blank" | "connections" | "analytics" | "tool_app";

export interface NotebookShare {
  id: string;
  notebookId: string;
  userId: string;
  email: string;
  fullName: string;
  permission: NotebookSharePermission;
  grantedBy: string;
  createdAt: number;
  updatedAt: number;
}

export interface ShareableUser {
  id: string;
  email: string;
  fullName: string;
  platformRole: string;
  teamRole?: string | null;
  inActiveTeam: boolean;
}

export interface NotebookSession {
  notebookId: string;
  mode: NotebookMode;
  running: boolean;
  startedAt?: number | null;
  proxyUrl?: string | null;
}

export interface NotebookSummary {
  id: string;
  ownerUserId: string;
  ownerName: string;
  ownerEmail: string;
  teamId: string | null;
  teamName: string | null;
  title: string;
  description: string;
  visibility: NotebookVisibility;
  teamAccess: NotebookTeamAccess;
  defaultMode: NotebookMode;
  pinnedConnectionIds: string[];
  tags: string[];
  effectivePermission: NotebookEffectivePermission;
  canEdit: boolean;
  canRun: boolean;
  canManage: boolean;
  isOwner: boolean;
  sizeBytes: number;
  createdAt: number;
  updatedAt: number;
  lastOpenedAt?: number | null;
  session?: NotebookSession | null;
  shareCount: number;
}

export interface NotebookDetail extends NotebookSummary {
  sourceCode?: string | null;
  shares: NotebookShare[];
}

export interface MarimoControlSpec {
  id: string;
  key: string;
  kind: "slider" | "number" | "text" | "textarea" | "select" | "boolean" | "form";
  label: string;
  value?: unknown;
  min?: number | null;
  max?: number | null;
  step?: number | null;
  placeholder?: string;
  rows?: number;
  options?: string[];
  submitLabel?: string;
  submitted?: boolean;
  fields?: MarimoControlSpec[];
}

export type MarimoOutputBlock =
  | { type: "stat"; label: string; value: string; caption?: string }
  | { type: "callout"; kind: string; text: string }
  | { type: "markdown"; text: string }
  | { type: "text"; text: string }
  | { type: "json"; data: unknown }
  | { type: "table"; rows: Record<string, unknown>[]; totalRows?: number }
  | { type: "tabs"; tabs: Array<{ label: string; blocks: MarimoOutputBlock[] }> };

export interface NotebookHeadlessResult {
  success: boolean;
  error?: string | null;
  stdout: string;
  stderr: string;
  controls: MarimoControlSpec[];
  blocks: MarimoOutputBlock[];
  durationMs: number;
}

export interface CreateNotebookInput {
  title: string;
  description?: string;
  template?: NotebookTemplate;
  sourceCode?: string;
  visibility?: NotebookVisibility;
  teamAccess?: NotebookTeamAccess;
  defaultMode?: NotebookMode;
  pinnedConnectionIds?: string[];
  tags?: string[];
}

export interface UpdateNotebookInput {
  title?: string;
  description?: string;
  sourceCode?: string;
  defaultMode?: NotebookMode;
  pinnedConnectionIds?: string[];
  tags?: string[];
}

export const notebooksApi = {
  list: async (params?: { scope?: string; search?: string }): Promise<NotebookSummary[]> => {
    const qs = new URLSearchParams();
    if (params?.scope && params.scope !== "all") qs.set("scope", params.scope);
    if (params?.search?.trim()) qs.set("search", params.search.trim());
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    const res = await get<{ notebooks: NotebookSummary[] }>(`/api/notebooks${suffix}`);
    return res.notebooks;
  },

  get: async (id: string): Promise<NotebookDetail> => {
    const res = await get<{ notebook: NotebookDetail }>(`/api/notebooks/${id}`);
    return res.notebook;
  },

  create: async (input: CreateNotebookInput): Promise<NotebookDetail> => {
    const res = await post<{ notebook: NotebookDetail }>("/api/notebooks", input);
    return res.notebook;
  },

  update: async (id: string, input: UpdateNotebookInput): Promise<NotebookDetail> => {
    const res = await patch<{ notebook: NotebookDetail }>(`/api/notebooks/${id}`, input);
    return res.notebook;
  },

  remove: async (id: string): Promise<void> => {
    await del<{ ok: boolean }>(`/api/notebooks/${id}`);
  },

  exportUrl: (id: string): string => `/api/notebooks/${id}/export`,

  searchShareUsers: async (query = ""): Promise<ShareableUser[]> => {
    const qs = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : "";
    const res = await get<{ users: ShareableUser[] }>(`/api/notebooks/share-users${qs}`);
    return res.users;
  },

  updateSharing: async (
    id: string,
    visibility: NotebookVisibility,
    teamAccess: NotebookTeamAccess,
  ): Promise<NotebookDetail> => {
    const res = await put<{ notebook: NotebookDetail }>(`/api/notebooks/${id}/sharing`, {
      visibility,
      teamAccess,
    });
    return res.notebook;
  },

  listShares: async (id: string): Promise<NotebookShare[]> => {
    const res = await get<{ shares: NotebookShare[] }>(`/api/notebooks/${id}/shares`);
    return res.shares;
  },

  grantShare: async (
    id: string,
    userIdOrEmail: string,
    permission: NotebookSharePermission,
  ): Promise<NotebookShare[]> => {
    const res = await post<{ shares: NotebookShare[] }>(`/api/notebooks/${id}/shares`, {
      userIdOrEmail,
      permission,
    });
    return res.shares;
  },

  revokeShare: async (id: string, userId: string): Promise<NotebookShare[]> => {
    const res = await del<{ shares: NotebookShare[] }>(`/api/notebooks/${id}/shares/${userId}`);
    return res.shares;
  },

  startSession: async (id: string, mode?: NotebookMode): Promise<NotebookSession> => {
    const res = await post<{ session: NotebookSession }>(
      `/api/notebooks/${id}/session/start`,
      mode ? { mode } : {},
    );
    return res.session;
  },

  stopSession: async (id: string): Promise<void> => {
    await post<{ ok: boolean }>(`/api/notebooks/${id}/session/stop`, {});
  },

  restartSession: async (id: string, mode?: NotebookMode): Promise<NotebookSession> => {
    const res = await post<{ session: NotebookSession }>(
      `/api/notebooks/${id}/session/restart`,
      mode ? { mode } : {},
    );
    return res.session;
  },

  inprocessUrl: (id: string, mode: NotebookMode = "edit"): string =>
    `/api/marimo/notebooks/${id}/${mode}/`,

  externalProxyUrl: (id: string, mode: NotebookMode = "edit"): string =>
    `/api/notebooks/${id}/proxy/${mode}/`,

  restartInprocess: async (id: string, mode?: NotebookMode): Promise<void> => {
    await post<{ ok: boolean }>(
      `/api/notebooks/${id}/inprocess/restart`,
      mode ? { mode } : {},
    );
  },

  runHeadless: async (
    id: string,
    params: Record<string, unknown> = {},
  ): Promise<NotebookHeadlessResult> => {
    return post<NotebookHeadlessResult>(`/api/notebooks/${id}/headless-run`, { params });
  },
};
