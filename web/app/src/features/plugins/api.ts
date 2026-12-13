import { get, post } from "@/api/client";

export type PluginUiMode = "esm" | "iframe" | "marimo" | "none";
export type PluginLaunchMode = "page" | "modal" | "new_tab";
export type PluginBackendRuntime = "uv" | "python" | "marimo" | "custom" | "none";
export type PluginMarimoMode = "run" | "edit";
export type PluginStatus = "disabled" | "stopped" | "starting" | "running" | "error" | "ui-only";
export type PluginScope = "global" | "user";

export interface ExternalPluginSummary {
  id: string;
  name: string;
  version: string;
  description: string;
  icon: string;
  category: string;
  author: string;
  source: string;
  rootDir: string;
  enabled: boolean;
  uiMode: PluginUiMode;
  launchMode: PluginLaunchMode;
  backendRuntime: PluginBackendRuntime;
  status: PluginStatus;
  port?: number | null;
  pid?: number | null;
  lastError?: string | null;
  hasDevUrl?: boolean;
  capabilities: string[];
  scope?: PluginScope;
  ownerUserId?: string | null;
}

export interface ExternalPluginDetail {
  id: string;
  name: string;
  version: string;
  description: string;
  icon: string;
  category: string;
  author: string;
  source: string;
  rootDir: string;
  enabled: boolean;
  ui: {
    mode: PluginUiMode;
    entry: string;
    css?: string | null;
    html: string;
    notebook?: string;
    marimoMode?: PluginMarimoMode;
    devUrl?: string | null;
    launchMode: PluginLaunchMode;
    allowIframeSameOrigin: boolean;
  };
  backendRuntime: PluginBackendRuntime;
  healthPath: string;
  lazyStart: boolean;
  inheritInternalLibs: boolean;
  inheritExternalLibs: boolean;
  capabilities: string[];
  access: {
    visibility: "authenticated" | "team" | "admin";
    minTeamRole: "viewer" | "member" | "editor" | "owner";
    allowedTeams: string[];
    allowedUsers: string[];
  };
  status: PluginStatus;
  port?: number | null;
  pid?: number | null;
  lastError?: string | null;
  effectiveUiEntryUrl?: string | null;
  effectiveUiCssUrl?: string | null;
  uiAssetToken?: string | null;
  scope?: PluginScope;
  ownerUserId?: string | null;
}

export interface LibraryDirectoryInfo {
  role: string;
  label: string;
  path: string;
  exists: boolean;
  entries: string[];
  description: string;
}

export interface PluginLinkRecord {
  id: string;
  path: string;
  enabled: boolean;
  devUiUrl?: string | null;
  source: string;
}

export interface PluginDiscoveryError {
  path: string;
  message: string;
}

export interface PluginDirectoriesInfo {
  dataDir: string;
  libDir: string;
  directories: LibraryDirectoryInfo[];
  searchPaths: string[];
  linkedPlugins: PluginLinkRecord[];
  errors: PluginDiscoveryError[];
}

export async function fetchExternalPlugins(): Promise<ExternalPluginSummary[]> {
  return get<ExternalPluginSummary[]>("/api/plugins");
}

export async function fetchExternalPlugin(pluginId: string): Promise<ExternalPluginDetail> {
  return get<ExternalPluginDetail>(`/api/plugins/${encodeURIComponent(pluginId)}`);
}

export async function fetchPluginDirectories(): Promise<PluginDirectoriesInfo> {
  return get<PluginDirectoriesInfo>("/api/plugins/directories");
}

export async function reloadExternalPlugins(): Promise<ExternalPluginSummary[]> {
  return post<ExternalPluginSummary[]>("/api/plugins/reload", {});
}

export async function startExternalPlugin(
  pluginId: string,
  marimoMode?: PluginMarimoMode,
): Promise<ExternalPluginDetail> {
  const qs = marimoMode ? `?marimo_mode=${encodeURIComponent(marimoMode)}` : "";
  return post<ExternalPluginDetail>(`/api/plugins/${encodeURIComponent(pluginId)}/start${qs}`, {});
}

export async function restartExternalPlugin(
  pluginId: string,
  marimoMode?: PluginMarimoMode,
): Promise<ExternalPluginDetail> {
  const qs = marimoMode ? `?marimo_mode=${encodeURIComponent(marimoMode)}` : "";
  return post<ExternalPluginDetail>(
    `/api/plugins/${encodeURIComponent(pluginId)}/restart${qs}`,
    {},
  );
}

export async function stopExternalPlugin(pluginId: string): Promise<ExternalPluginDetail> {
  return post<ExternalPluginDetail>(`/api/plugins/${encodeURIComponent(pluginId)}/stop`, {});
}
