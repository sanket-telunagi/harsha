import { del, get, post } from "@/api/client";

export type FolderMode = "auto_hybrid" | "tar_zstd" | "sftp";
export type JobState =
  | "queued"
  | "connecting"
  | "running"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled";

export interface RemoteSource {
  host: string;
  port: number;
  username: string;
  authMethod: "password" | "key";
  password?: string;
  privateKey?: string;
  passphrase?: string;
  hostKey?: string;
  tunnelId?: string | null;
  tunnelTargetId?: string | null;
  label?: string;
}

export interface RemoteEntry {
  name: string;
  path: string;
  kind: "file" | "dir" | "symlink" | "other";
  size: number;
  mtimeNs: number;
  mode: number;
}

export interface RemoteBrowseResponse {
  path: string;
  parent: string | null;
  entries: RemoteEntry[];
  routedVia: string;
}

export interface DownloadOptions {
  destinationDir: string;
  chunkSizeMb: number;
  maxConnections: number;
  folderMode: FolderMode;
  hybridLargeMb: number;
  verifyBlake3: boolean;
  followSymlinks: boolean;
}

export interface DownloadJobView {
  id: string;
  name: string;
  remotePath: string;
  localPath: string;
  kind: "file" | "dir";
  state: JobState;
  modeUsed: string;
  routedVia: string;
  sourceHost: string;
  totalBytes: number;
  downloadedBytes: number;
  speedBps: number;
  etaSeconds: number | null;
  filesTotal: number;
  filesDone: number;
  chunksTotal: number;
  chunksDone: number;
  workers: number;
  resumed: boolean;
  blake3: string | null;
  error: string | null;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
}

export interface RouteTargetOption {
  /** Normalized route id (`tunnel:<id>` or `target:<id>`) */
  id: string;
  label: string;
  kind: "tunnel" | "target";
  host?: string;
  port?: number;
}

export const DEFAULT_DOWNLOAD_OPTIONS: DownloadOptions = {
  destinationDir: "",
  chunkSizeMb: 16,
  maxConnections: 4,
  folderMode: "auto_hybrid",
  hybridLargeMb: 16,
  verifyBlake3: true,
  followSymlinks: false,
};

interface BackendRouteTarget {
  id: string;
  name?: string;
  tunnelId?: string | null;
  tunnelName?: string | null;
  targetHost?: string | null;
  targetPort?: number | null;
}

interface BackendTunnelItem {
  id: string;
  name: string;
  state?: string;
}

export async function fetchRouteTargets(): Promise<RouteTargetOption[]> {
  const options: RouteTargetOption[] = [];
  const seen = new Set<string>();

  const [tunnelsRes, targetsRes] = await Promise.allSettled([
    get<{ tunnels?: BackendTunnelItem[] }>("/api/tunnels"),
    get<{ targets?: BackendRouteTarget[] }>("/api/workbook/connections/route-targets"),
  ]);

  if (tunnelsRes.status === "fulfilled") {
    for (const t of tunnelsRes.value.tunnels ?? []) {
      const id = `tunnel:${t.id}`;
      if (seen.has(id)) continue;
      seen.add(id);
      options.push({
        id,
        label: `Origin: ${t.name}`,
        kind: "tunnel",
      });
    }
  }

  if (targetsRes.status === "fulfilled") {
    for (const tgt of targetsRes.value.targets ?? []) {
      const rawId =
        tgt.id.startsWith("target:") || tgt.id.startsWith("tunnel:") ? tgt.id : `target:${tgt.id}`;
      if (seen.has(rawId)) continue;
      seen.add(rawId);
      const via = tgt.tunnelName ? ` (${tgt.tunnelName})` : "";
      options.push({
        id: rawId,
        label: `${tgt.name ?? tgt.id}${via}`,
        kind: rawId.startsWith("tunnel:") ? "tunnel" : "target",
        host: tgt.targetHost ?? undefined,
        port: tgt.targetPort ?? undefined,
      });
      if (tgt.tunnelId) {
        const originId = `tunnel:${tgt.tunnelId}`;
        if (!seen.has(originId)) {
          seen.add(originId);
          options.push({
            id: originId,
            label: `Origin: ${tgt.tunnelName ?? tgt.tunnelId}`,
            kind: "tunnel",
          });
        }
      }
    }
  }

  return options;
}

export async function browseRemote(
  source: RemoteSource,
  path: string,
): Promise<RemoteBrowseResponse> {
  return post<RemoteBrowseResponse>("/api/downloads/browse", { source, path });
}

export async function listDownloadJobs(): Promise<{
  jobs: DownloadJobView[];
  defaultDir: string;
}> {
  return get<{ jobs: DownloadJobView[]; defaultDir: string }>("/api/downloads/jobs");
}

export async function startDownload(
  source: RemoteSource,
  remotePath: string,
  kind: "file" | "dir" | "auto",
  options: DownloadOptions,
): Promise<DownloadJobView> {
  const res = await post<{ job: DownloadJobView }>("/api/downloads/jobs", {
    source,
    remotePath,
    kind,
    options,
  });
  return res.job;
}

export async function pauseDownload(jobId: string): Promise<DownloadJobView> {
  const res = await post<{ job: DownloadJobView }>(`/api/downloads/jobs/${jobId}/pause`);
  return res.job;
}

export async function resumeDownload(jobId: string): Promise<DownloadJobView> {
  const res = await post<{ job: DownloadJobView }>(`/api/downloads/jobs/${jobId}/resume`);
  return res.job;
}

export async function cancelDownload(jobId: string): Promise<DownloadJobView> {
  const res = await post<{ job: DownloadJobView }>(`/api/downloads/jobs/${jobId}/cancel`);
  return res.job;
}

export async function deleteDownload(jobId: string): Promise<void> {
  await del(`/api/downloads/jobs/${jobId}`);
}

export function getBrowserStreamUrl(jobId: string): string {
  return `/api/downloads/jobs/${encodeURIComponent(jobId)}/stream`;
}
