import { del, get, patch, post, put } from "@/api/client";
import type { ContainerInstanceNode } from "./ast";

export type ToolVisibility = "private" | "shared" | "team" | "public";
export type SharePermission = "read" | "edit";
export type ExecutionTarget = "client_wasm" | "server_sandboxed";
export type DefaultLaunchMode = "glance" | "modal" | "new_tab";

export interface BackendScriptConfig {
  runtime: "python" | "typescript";
  executionTarget?: ExecutionTarget;
  execution_target?: ExecutionTarget;
  code: string;
  timeoutSeconds: number;
  /** Platform scopes the script may use through `tools.*` and `ctx.call_tool`. */
  scopes?: string[];
  /** Metadata per action: form schema and MCP exposure. */
  actions?: ActionSpec[];
}

export interface ActionSpec {
  name: string;
  title?: string;
  description?: string;
  /** JSON Schema (type "object") of the action's parameters. */
  inputSchema?: JsonSchema;
  readOnly?: boolean;
  destructive?: boolean;
  /** Expose as an MCP tool to callers with the `tools.execute` scope. */
  mcp?: boolean;
}

export interface JsonSchema {
  type?: string;
  title?: string;
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  enum?: unknown[];
  default?: unknown;
  items?: JsonSchema;
  additionalProperties?: boolean;
}

/** `tool.json`: a portable tool definition. */
export interface ToolManifest {
  $schema?: string;
  id: string;
  version: string;
  name: string;
  description?: string;
  icon?: string;
  gridColSpan?: number;
  gridRowSpan?: number;
  defaultLaunchMode?: DefaultLaunchMode;
  layout?: ContainerInstanceNode;
  backendScript?: BackendScriptConfig | null;
  variables?: Record<string, any>;
}

export interface PackageSummary {
  id: string;
  version: string;
  name: string;
  description: string;
  icon: string;
  source: string;
  scopes: string[];
  actions: string[];
  mcpActions: string[];
  variables: Record<string, any>;
}

export interface McpExport {
  name: string;
  toolId: string;
  toolName: string;
  action: string;
  description: string;
  readOnly: boolean;
  destructive: boolean;
  inputSchema: JsonSchema;
}

export interface ScriptScope {
  name: string;
  description: string;
}

export interface CustomToolSummary {
  id: string;
  name: string;
  description: string;
  icon: string;
  visibility: ToolVisibility;
  // Primary camelCase matching backend msgspec rename="camel"
  gridColSpan?: number;
  gridRowSpan?: number;
  defaultLaunchMode?: DefaultLaunchMode;
  canEdit?: boolean;
  isOwner?: boolean;
  ownerUserId?: string;
  teamId?: string;
  createdAt?: number | string;
  updatedAt?: number | string;
  sharePermission?: SharePermission | null;
  // Dual-compatibility aliases
  grid_col_span?: number;
  grid_row_span?: number;
  default_launch_mode?: DefaultLaunchMode;
  can_edit?: boolean;
  is_owner?: boolean;
  owner_user_id?: string;
  team_id?: string;
  created_at?: number | string;
  updated_at?: number | string;
  share_permission?: SharePermission | null;
}

export interface CustomToolDetail {
  id: string;
  name: string;
  description: string;
  icon: string;
  visibility: ToolVisibility;
  layout: ContainerInstanceNode;
  gridColSpan?: number;
  gridRowSpan?: number;
  defaultLaunchMode?: DefaultLaunchMode;
  variables: Record<string, any>;
  /** Stored values of non-secret variables; sent to editors only. */
  variableValues?: Record<string, any>;
  /** Secret variables that have a stored value. */
  configuredSecrets?: string[];
  /** Top-level functions of the saved backend script that `execute` can call. */
  actions?: string[];
  packageId?: string | null;
  packageVersion?: string | null;
  backendScript?: BackendScriptConfig | null;
  canEdit?: boolean;
  isOwner?: boolean;
  ownerUserId?: string;
  teamId?: string;
  createdAt?: number | string;
  updatedAt?: number | string;
  sharePermission?: SharePermission | null;
  shares?: ShareSummary[];
  // Dual-compatibility aliases
  grid_col_span?: number;
  grid_row_span?: number;
  default_launch_mode?: DefaultLaunchMode;
  backend_script?: BackendScriptConfig | null;
  can_edit?: boolean;
  is_owner?: boolean;
  owner_user_id?: string;
  team_id?: string;
  created_at?: number | string;
  updated_at?: number | string;
  share_permission?: SharePermission | null;
}

export interface CreateCustomToolRequest {
  name: string;
  description?: string;
  icon?: string;
  visibility?: ToolVisibility;
  gridColSpan?: number;
  gridRowSpan?: number;
  defaultLaunchMode?: DefaultLaunchMode;
  grid_col_span?: number;
  grid_row_span?: number;
  default_launch_mode?: DefaultLaunchMode;
  layout?: ContainerInstanceNode;
  variables?: Record<string, any>;
  variableValues?: Record<string, any>;
  backendScript?: BackendScriptConfig;
  backend_script?: BackendScriptConfig;
}

export interface UpdateCustomToolRequest {
  name?: string;
  description?: string;
  icon?: string;
  visibility?: ToolVisibility;
  gridColSpan?: number;
  gridRowSpan?: number;
  defaultLaunchMode?: DefaultLaunchMode;
  grid_col_span?: number;
  grid_row_span?: number;
  default_launch_mode?: DefaultLaunchMode;
  layout?: ContainerInstanceNode;
  variables?: Record<string, any>;
  variableValues?: Record<string, any>;
  backendScript?: BackendScriptConfig;
  backend_script?: BackendScriptConfig;
}

export interface ShareSummary {
  tool_id: string;
  user_id: string;
  user_email: string;
  user_full_name: string;
  permission: SharePermission;
  created_at: string;
}

export interface CreateShareRequest {
  user_id: string;
  permission: SharePermission;
}

export interface ExecuteCustomToolResponse {
  success: boolean;
  result?: any;
  error?: string | null;
  logs?: string[];
  execution_time_ms: number;
  duration_ms?: number;
}

export async function fetchCustomTools(params?: {
  visibility?: string;
  search?: string;
  limit?: number;
  offset?: number;
}): Promise<CustomToolSummary[]> {
  const query = new URLSearchParams();
  if (params?.visibility) query.set("visibility", params.visibility);
  if (params?.search) query.set("search", params.search);
  if (params?.limit !== undefined) query.set("limit", String(params.limit));
  if (params?.offset !== undefined) query.set("offset", String(params.offset));

  const qs = query.toString();
  return get<CustomToolSummary[]>(`/api/custom-tools${qs ? `?${qs}` : ""}`);
}

export async function fetchCustomTool(toolId: string): Promise<CustomToolDetail> {
  return get<CustomToolDetail>(`/api/custom-tools/${toolId}`);
}

export async function createCustomTool(data: CreateCustomToolRequest): Promise<CustomToolDetail> {
  return post<CustomToolDetail>("/api/custom-tools", data);
}

export async function updateCustomTool(
  toolId: string,
  data: UpdateCustomToolRequest,
): Promise<CustomToolDetail> {
  return patch<CustomToolDetail>(`/api/custom-tools/${toolId}`, data);
}

export async function deleteCustomTool(toolId: string): Promise<void> {
  return del<void>(`/api/custom-tools/${toolId}`);
}

export interface ToolRevisionSummary {
  id: string;
  toolId: string;
  version: number;
  commitMessage: string;
  createdBy?: string | null;
  createdAt: number;
}

export interface ToolDiffResponse {
  toolId: string;
  fromVersion: number;
  toVersion: number;
  fromLayoutJson: string;
  toLayoutJson: string;
  fromBackendScript: string;
  toBackendScript: string;
  layoutDiff: string;
  scriptDiff: string;
}

export async function fetchToolShares(toolId: string): Promise<ShareSummary[]> {
  return get<ShareSummary[]>(`/api/custom-tools/${toolId}/shares`);
}

export async function fetchToolRevisions(toolId: string): Promise<ToolRevisionSummary[]> {
  return get<ToolRevisionSummary[]>(`/api/custom-tools/${toolId}/revisions`);
}

export async function fetchToolDiff(
  toolId: string,
  fromRef: string,
  toRef: string,
): Promise<ToolDiffResponse> {
  const qs = new URLSearchParams({ from: fromRef, to: toRef }).toString();
  return get<ToolDiffResponse>(`/api/custom-tools/${toolId}/diff?${qs}`);
}

export type ToolStorageMode = "notebook" | "sqlite";

export interface ToolNotebookResponse {
  toolId: string;
  storageMode: ToolStorageMode;
  source: string;
  mountUrl: string;
}

export async function fetchToolNotebook(toolId: string): Promise<ToolNotebookResponse> {
  return get<ToolNotebookResponse>(`/api/custom-tools/${toolId}/notebook`);
}

export async function saveToolNotebook(
  toolId: string,
  source: string,
  commitMessage = "Updated marimo notebook",
): Promise<ToolNotebookResponse> {
  return put<ToolNotebookResponse>(`/api/custom-tools/${toolId}/notebook`, {
    source,
    commitMessage,
  });
}

export async function setToolStorageMode(
  toolId: string,
  storageMode: ToolStorageMode,
): Promise<ToolNotebookResponse> {
  return post<ToolNotebookResponse>(`/api/custom-tools/${toolId}/storage-mode`, {
    storageMode,
  });
}

export async function restoreToolRevision(
  toolId: string,
  revisionRef: string,
): Promise<CustomToolDetail> {
  return post<CustomToolDetail>(`/api/custom-tools/${toolId}/revisions/${revisionRef}/restore`);
}

export async function grantToolShare(
  toolId: string,
  data: CreateShareRequest,
): Promise<ShareSummary> {
  return post<ShareSummary>(`/api/custom-tools/${toolId}/shares`, data);
}

export async function revokeToolShare(toolId: string, userId: string): Promise<void> {
  return del<void>(`/api/custom-tools/${toolId}/shares/${userId}`);
}

export async function fetchScriptScopes(): Promise<ScriptScope[]> {
  const res = await get<{ scopes: ScriptScope[] }>("/api/access-tokens/scopes");
  return res.scopes;
}

export async function fetchToolCatalog(): Promise<PackageSummary[]> {
  return get<PackageSummary[]>("/api/custom-tools/catalog");
}

export async function installToolPackage(packageId: string): Promise<CustomToolDetail> {
  return post<CustomToolDetail>(`/api/custom-tools/catalog/${packageId}/install`, {});
}

export async function importToolManifest(
  manifest: ToolManifest,
  variableValues: Record<string, any> = {},
): Promise<CustomToolDetail> {
  return post<CustomToolDetail>("/api/custom-tools/import", { manifest, variableValues });
}

export async function exportCustomTool(toolId: string): Promise<ToolManifest> {
  return get<ToolManifest>(`/api/custom-tools/${toolId}/export`);
}

export async function fetchMcpExports(): Promise<McpExport[]> {
  return get<McpExport[]>("/api/custom-tools/mcp-exports");
}

export async function executeCustomTool(
  toolId: string,
  action = "run",
  parameters: Record<string, any> = {},
): Promise<ExecuteCustomToolResponse> {
  return post<ExecuteCustomToolResponse>(`/api/custom-tools/${toolId}/execute`, {
    action,
    parameters,
  });
}

export function findMarimoWidgetNode(node: any): { notebookId?: string; mode?: string } | null {
  if (!node || typeof node !== "object") return null;
  if (node.type === "widget" && node.widgetId === "core.marimo-app") {
    return {
      notebookId: typeof node.config?.notebookId === "string" ? node.config.notebookId.trim() : "",
      mode: node.config?.mode === "edit" ? "edit" : "run",
    };
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      const found = findMarimoWidgetNode(child);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Resolve the URL to open when launching a Custom Tool in a new browser tab.
 * Marimo tools open directly with their full Marimo UI (in-process by default),
 * and callers can override whether to open in `"edit"` or `"run"` mode.
 */
export function resolveToolNewTabUrl(
  toolId: string,
  tool?: CustomToolDetail | null,
  modeOverride?: "edit" | "run",
): string {
  const marimoWidget = tool?.layout ? findMarimoWidgetNode(tool.layout) : null;
  if (marimoWidget) {
    const mode = modeOverride ?? (marimoWidget.mode === "edit" ? "edit" : "run");
    if (marimoWidget.notebookId) {
      return `/api/marimo/notebooks/${encodeURIComponent(marimoWidget.notebookId)}/${mode}/`;
    }
    return `/api/marimo/tools/${encodeURIComponent(toolId)}/${mode}/`;
  }
  return `/tools/${toolId}?standalone=1`;
}
