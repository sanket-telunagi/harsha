import { del, get, post, put } from "@/api/client";
import type {
  PluginBackendRuntime,
  PluginMarimoMode,
  PluginStatus,
  PluginUiMode,
} from "@/features/plugins/api";

export type IdeTemplate = "esm-python-uv" | "iframe-isolated" | "marimo-notebook" | "blank";
export type IdeTaskName =
  | "validate"
  | "build-ui"
  | "run-file"
  | "test-backend"
  | "test-ui"
  | "git"
  | "shell";

export interface IdeProjectSummary {
  id: string;
  slug: string;
  name: string;
  description: string;
  template: string;
  deployedPluginId: string | null;
  lastBuildStatus: string | null;
  lastBuildAt: number | null;
  createdAt: number;
  updatedAt: number;
  uiMode: PluginUiMode;
  backendRuntime: PluginBackendRuntime;
  previewRunning: boolean;
}

export interface IdeFileEntry {
  path: string;
  name: string;
  size: number;
  updatedAt: number;
  isBinary: boolean;
  content: string | null;
}

export interface IdePreviewStatus {
  projectId: string;
  pluginId: string | null;
  uiMode: PluginUiMode;
  backendRuntime: PluginBackendRuntime;
  status: PluginStatus;
  port?: number | null;
  pid?: number | null;
  lastError?: string | null;
  effectiveUiEntryUrl?: string | null;
  effectiveUiCssUrl?: string | null;
  uiAssetToken?: string | null;
  marimoMode: PluginMarimoMode;
  allowIframeSameOrigin: boolean;
  htmlEntry: string;
}

export interface IdeProjectDetail {
  project: IdeProjectSummary;
  files: IdeFileEntry[];
  preview: IdePreviewStatus;
  shellAllowed: boolean;
}

export interface IdeTaskResult {
  task: string;
  exitCode: number;
  durationMs: number;
  stdout: string;
  stderr: string;
  ok: boolean;
}

export interface IdeDeployResult {
  pluginId: string;
  version: string;
  route: string;
  buildStdout: string;
  buildStderr: string;
  project: IdeProjectSummary;
}

export const ideApi = {
  listProjects: (bootstrap = true) =>
    get<IdeProjectSummary[]>(`/api/ide/projects?bootstrap=${bootstrap ? "true" : "false"}`),

  createProject: (payload: {
    name: string;
    slug?: string;
    description?: string;
    template: IdeTemplate;
  }) => post<IdeProjectDetail>("/api/ide/projects", payload),

  getProject: (projectId: string) =>
    get<IdeProjectDetail>(`/api/ide/projects/${encodeURIComponent(projectId)}`),

  deleteProject: (projectId: string) =>
    del<{ ok: boolean }>(`/api/ide/projects/${encodeURIComponent(projectId)}`),

  writeFile: (projectId: string, path: string, content: string) =>
    put<IdeFileEntry>(`/api/ide/projects/${encodeURIComponent(projectId)}/files`, {
      path,
      content,
    }),

  deleteFile: (projectId: string, path: string) =>
    post<{ ok: boolean }>(`/api/ide/projects/${encodeURIComponent(projectId)}/files/delete`, {
      path,
    }),

  renameFile: (projectId: string, oldPath: string, newPath: string) =>
    post<IdeFileEntry>(`/api/ide/projects/${encodeURIComponent(projectId)}/files/rename`, {
      oldPath,
      newPath,
    }),

  runTask: (
    projectId: string,
    payload: {
      task: IdeTaskName;
      filePath?: string;
      args?: string[];
      command?: string;
    },
  ) => post<IdeTaskResult>(`/api/ide/projects/${encodeURIComponent(projectId)}/tasks`, payload),

  deployProject: (projectId: string) =>
    post<IdeDeployResult>(`/api/ide/projects/${encodeURIComponent(projectId)}/deploy`, {}),

  startPreview: (
    projectId: string,
    options?: { marimoMode?: PluginMarimoMode; rebuildUi?: boolean },
  ) => {
    const params = new URLSearchParams();
    if (options?.marimoMode) params.set("marimo_mode", options.marimoMode);
    if (options?.rebuildUi !== undefined) {
      params.set("rebuild_ui", options.rebuildUi ? "true" : "false");
    }
    const qs = params.toString() ? `?${params.toString()}` : "";
    return post<IdePreviewStatus>(
      `/api/ide/projects/${encodeURIComponent(projectId)}/preview/start${qs}`,
      {},
    );
  },

  stopPreview: (projectId: string) =>
    post<IdePreviewStatus>(`/api/ide/projects/${encodeURIComponent(projectId)}/preview/stop`, {}),
};
