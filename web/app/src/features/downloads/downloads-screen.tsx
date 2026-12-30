import {
  ArrowUp,
  Download,
  File as FileIcon,
  Folder,
  FolderDown,
  Pause,
  Play,
  RefreshCw,
  Settings2,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { AppLayout } from "@/shell/app-layout";
import {
  browseRemote,
  cancelDownload,
  DEFAULT_DOWNLOAD_OPTIONS,
  type DownloadJobView,
  type DownloadOptions,
  deleteDownload,
  type FolderMode,
  fetchRouteTargets,
  getBrowserStreamUrl,
  listDownloadJobs,
  pauseDownload,
  type RemoteBrowseResponse,
  type RemoteSource,
  type RouteTargetOption,
  resumeDownload,
  startDownload,
} from "./api";

function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let val = n;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i += 1;
  }
  return `${val >= 100 || i === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[i]}`;
}

function formatEta(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec) || sec <= 0) return "";
  if (sec < 60) return `${Math.ceil(sec)}s`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ${Math.ceil(sec % 60)}s`;
  return `${Math.floor(sec / 3600)}h ${Math.floor((sec % 3600) / 60)}m`;
}

const INPUT_CLS = "h-28 border-line bg-canvas px-8 font-mono text-[12px] text-primary";

export function DownloadsScreen() {
  const [targets, setTargets] = useState<RouteTargetOption[]>([]);
  const [source, setSource] = useState<RemoteSource>({
    host: "",
    port: 22,
    username: "",
    authMethod: "password",
    password: "",
    tunnelId: "",
  });
  const [remotePath, setRemotePath] = useState(".");
  const [browse, setBrowse] = useState<RemoteBrowseResponse | null>(null);
  const [browsing, setBrowsing] = useState(false);

  const [options, setOptions] = useState<DownloadOptions>(DEFAULT_DOWNLOAD_OPTIONS);
  const [defaultDir, setDefaultDir] = useState("");
  const [showSettings, setShowSettings] = useState(false);

  const [jobs, setJobs] = useState<DownloadJobView[]>([]);

  const loadJobs = useCallback(async () => {
    try {
      const res = await listDownloadJobs();
      setJobs(res.jobs);
      if (res.defaultDir) setDefaultDir(res.defaultDir);
    } catch {
      // Ignore transient load errors
    }
  }, []);

  useEffect(() => {
    void fetchRouteTargets().then(setTargets);
    void loadJobs();
  }, [loadJobs]);

  // Coalesced 4-5 Hz SSE stream (zero UI freezes even during multi-GB transfers).
  useEffect(() => {
    const es = new EventSource("/api/downloads/events");
    es.onmessage = (ev) => {
      try {
        const payload = JSON.parse(ev.data) as { jobs?: DownloadJobView[] };
        if (Array.isArray(payload.jobs)) {
          setJobs(payload.jobs);
        }
      } catch {
        // Ignore malformed frame
      }
    };
    return () => es.close();
  }, []);

  const handleBrowse = async (targetPath?: string) => {
    const nextPath = targetPath ?? remotePath;
    setBrowsing(true);
    try {
      const payload: RemoteSource = {
        ...source,
        tunnelId: source.tunnelId?.trim() || null,
        tunnelTargetId: source.tunnelTargetId?.trim() || null,
      };
      const res = await browseRemote(payload, nextPath);
      setBrowse(res);
      setRemotePath(res.path);
    } catch (err) {
      toast.error("Browse failed", err instanceof Error ? err.message : "SSH connection failed.");
    } finally {
      setBrowsing(false);
    }
  };

  const handleStart = async (path: string, kind: "file" | "dir" | "auto") => {
    try {
      const payload: RemoteSource = {
        ...source,
        tunnelId: source.tunnelId?.trim() || null,
        tunnelTargetId: source.tunnelTargetId?.trim() || null,
      };
      const job = await startDownload(payload, path, kind, options);
      toast.success("Download started", job.name);
      void loadJobs();
    } catch (err) {
      toast.error("Download failed", err instanceof Error ? err.message : "Could not start.");
    }
  };

  const activeCount = jobs.filter((j) => j.state === "running" || j.state === "connecting").length;

  return (
    <AppLayout
      flush
      topBarCenter={
        <span className="text-[12.5px] font-semibold text-primary">Remote Downloads</span>
      }
    >
      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-canvas">
        {/* Top Connection Bar */}
        <div className="flex shrink-0 flex-wrap items-center gap-6 border-b border-line bg-subtle/20 px-12 py-8">
          <Input
            value={source.host}
            onChange={(e) => setSource((p) => ({ ...p, host: e.target.value }))}
            placeholder="Host / IP"
            className={cn(INPUT_CLS, "w-160")}
          />
          <Input
            type="number"
            value={source.port}
            onChange={(e) => setSource((p) => ({ ...p, port: Number(e.target.value) || 22 }))}
            placeholder="22"
            className={cn(INPUT_CLS, "w-68")}
          />
          <Input
            value={source.username}
            onChange={(e) => setSource((p) => ({ ...p, username: e.target.value }))}
            placeholder="Username"
            className={cn(INPUT_CLS, "w-120")}
          />
          <Select
            value={source.authMethod}
            onValueChange={(v) =>
              setSource((p) => ({
                ...p,
                authMethod: v === "key" ? "key" : "password",
              }))
            }
          >
            <SelectTrigger aria-label="Auth method" className="h-28 w-110 bg-field px-8 font-mono text-[12px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="password">Password</SelectItem>
              <SelectItem value="key">Private Key</SelectItem>
            </SelectContent>
          </Select>
          {source.authMethod === "password" ? (
            <Input
              type="password"
              value={source.password ?? ""}
              onChange={(e) => setSource((p) => ({ ...p, password: e.target.value }))}
              placeholder="Password (optional)"
              className={cn(INPUT_CLS, "w-140")}
            />
          ) : (
            <Input
              type="password"
              value={source.passphrase ?? ""}
              onChange={(e) => setSource((p) => ({ ...p, passphrase: e.target.value }))}
              placeholder="Key passphrase (opt)"
              className={cn(INPUT_CLS, "w-140")}
            />
          )}
          <Select
            value={source.tunnelId || "__direct__"}
            onValueChange={(v) =>
              setSource((p) => ({ ...p, tunnelId: v === "__direct__" ? "" : v }))
            }
          >
            <SelectTrigger aria-label="Route" className="h-28 w-160 max-w-220 bg-field px-8 font-mono text-[12px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__direct__">Direct SSH</SelectItem>
              {targets.map((t) => (
                <SelectItem key={t.id} value={t.id}>
                  Via {t.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            size="xs"
            onClick={() => void handleBrowse()}
            disabled={browsing || !source.host || !source.username}
            className="h-28 px-12"
          >
            <RefreshCw className={cn("size-12", browsing && "animate-spin")} />
            Connect
          </Button>
          <button
            type="button"
            aria-pressed={showSettings}
            onClick={() => setShowSettings((s) => !s)}
            className={cn(
              "ml-auto inline-flex h-28 cursor-pointer items-center gap-5 rounded-control border border-line px-10 text-[12px] font-medium transition-colors",
              showSettings
                ? "bg-subtle text-primary"
                : "bg-canvas text-secondary hover:bg-subtle hover:text-primary",
            )}
          >
            <Settings2 className="size-12" /> Settings
          </button>
        </div>

        {/* Private key editor when key auth is selected */}
        {source.authMethod === "key" && (
          <div className="shrink-0 border-b border-line bg-subtle/10 px-12 py-8">
            <label className="mb-3 block text-[11px] uppercase tracking-wider text-secondary">
              SSH Private Key (PEM / OpenSSH)
            </label>
            <textarea
              rows={3}
              value={source.privateKey ?? ""}
              onChange={(e) => setSource((p) => ({ ...p, privateKey: e.target.value }))}
              placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
              className="w-full rounded-control border border-line bg-canvas px-8 py-6 font-mono text-[11px] text-primary outline-none focus:border-line-focus"
            />
          </div>
        )}

        {/* Collapsible Transfer Settings */}
        {showSettings && (
          <div className="grid shrink-0 grid-cols-1 gap-10 border-b border-line bg-subtle/15 px-12 py-10 md:grid-cols-5">
            <div className="md:col-span-2">
              <label className="mb-3 block text-[11px] uppercase tracking-wider text-secondary">
                Local Destination Folder
              </label>
              <Input
                value={options.destinationDir}
                onChange={(e) => setOptions((p) => ({ ...p, destinationDir: e.target.value }))}
                placeholder={defaultDir || "~/Downloads/tester-downloads"}
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className="mb-3 block text-[11px] uppercase tracking-wider text-secondary">
                Parallel Conns (1–4)
              </label>
              <Input
                type="number"
                min={1}
                max={4}
                value={options.maxConnections}
                onChange={(e) =>
                  setOptions((p) => ({ ...p, maxConnections: Number(e.target.value) || 1 }))
                }
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className="mb-3 block text-[11px] uppercase tracking-wider text-secondary">
                Chunk Size (MB)
              </label>
              <Input
                type="number"
                min={1}
                max={64}
                value={options.chunkSizeMb}
                onChange={(e) =>
                  setOptions((p) => ({ ...p, chunkSizeMb: Number(e.target.value) || 16 }))
                }
                className={INPUT_CLS}
              />
            </div>
            <div>
              <label className="mb-3 block text-eyebrow uppercase tracking-[0.05em] text-secondary">
                Folder Mode
              </label>
              <Select
                value={options.folderMode}
                onValueChange={(v) =>
                  setOptions((p) => ({ ...p, folderMode: v as FolderMode }))
                }
              >
                <SelectTrigger className="h-28 w-full bg-field px-8 font-mono text-[12px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto_hybrid">Auto (tar+zstd / SFTP)</SelectItem>
                  <SelectItem value="tar_zstd">Stream tar+zstd</SelectItem>
                  <SelectItem value="sftp">SFTP tree</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <label className="flex cursor-pointer items-center gap-8 text-[12px] text-secondary md:col-span-5">
              <Checkbox
                checked={options.verifyBlake3}
                onCheckedChange={(checked) =>
                  setOptions((p) => ({ ...p, verifyBlake3: checked === true }))
                }
              />
              Verify BLAKE3 checksum on completion (zero-overhead streaming hash)
            </label>
          </div>
        )}

        {/* Split Main Area: Remote Browser + Live Transfer Queue */}
        <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-line overflow-hidden lg:grid-cols-12 lg:divide-x lg:divide-y-0">
          {/* Remote Browser */}
          <div className="flex min-h-0 flex-col overflow-hidden lg:col-span-7">
            <div className="flex h-32 shrink-0 items-center gap-6 border-b border-line bg-canvas px-10">
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={!browse?.parent}
                onClick={() => browse?.parent && void handleBrowse(browse.parent)}
                title="Parent folder"
                aria-label="Parent folder"
              >
                <ArrowUp className="size-13" />
              </Button>
              <Input
                value={remotePath}
                onChange={(e) => setRemotePath(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleBrowse(remotePath);
                }}
                className="h-24 flex-1 border-line bg-canvas px-8 font-mono text-[11px]"
              />
              {browse && (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => void handleStart(browse.path, "dir")}
                  className="h-24 border-line text-[11px]"
                >
                  <FolderDown className="size-12" /> Download folder
                </Button>
              )}
            </div>

            <div className="min-h-0 flex-1 overflow-auto">
              {!browse ? (
                <div className="flex h-full items-center justify-center p-20 text-center text-[12px] text-secondary">
                  Enter an SSH host &amp; credentials (or pick an existing SSH server origin) and
                  click <strong>Connect</strong> to browse remote files.
                </div>
              ) : (
                <table className="w-full border-collapse text-left font-mono text-[12px]">
                  <thead className="sticky top-0 z-10 border-b border-line bg-canvas text-[11px] uppercase tracking-wider text-secondary">
                    <tr>
                      <th className="px-10 py-6 font-medium">Name</th>
                      <th className="px-10 py-6 text-right font-medium">Size</th>
                      <th className="w-90 px-10 py-6 text-right font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {browse.entries.map((entry) => (
                      <tr key={entry.path} className="border-b border-line/60 hover:bg-subtle/30">
                        <td className="px-10 py-5">
                          {entry.kind === "dir" ? (
                            <button
                              type="button"
                              onClick={() => void handleBrowse(entry.path)}
                              className="flex cursor-pointer items-center gap-6 text-primary hover:underline"
                            >
                              <Folder className="size-13 text-sky-500" />
                              <span className="truncate">{entry.name}</span>
                            </button>
                          ) : (
                            <span className="flex items-center gap-6 text-primary">
                              <FileIcon className="size-13 text-secondary" />
                              <span className="truncate">{entry.name}</span>
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-10 py-5 text-right tabular-nums text-secondary">
                          {entry.kind === "dir" ? "—" : formatBytes(entry.size)}
                        </td>
                        <td className="px-10 py-5 text-right">
                          {(entry.kind === "file" || entry.kind === "dir") && (
                            <button
                              type="button"
                              onClick={() =>
                                void handleStart(entry.path, entry.kind === "dir" ? "dir" : "file")
                              }
                              className="inline-flex h-22 cursor-pointer items-center gap-4 rounded-control border border-line bg-canvas px-7 text-[11px] text-primary hover:bg-subtle"
                            >
                              <Download className="size-11" /> Get
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          {/* Live Transfer Queue */}
          <div className="flex min-h-0 flex-col overflow-hidden lg:col-span-5">
            <div className="flex h-32 shrink-0 items-center justify-between border-b border-line bg-canvas px-12">
              <span className="text-[12px] font-semibold text-primary">
                Transfers{" "}
                <span className="ml-4 font-mono text-[11px] font-normal text-secondary">
                  {activeCount > 0 ? `${activeCount} active` : jobs.length}
                </span>
              </span>
            </div>

            <div className="min-h-0 flex-1 divide-y divide-line overflow-auto">
              {jobs.length === 0 ? (
                <div className="flex h-full items-center justify-center p-20 text-center text-[12px] text-secondary">
                  No transfers yet. Multi-GB files use parallel byte-range SFTP with crash-safe{" "}
                  <code>.part.meta</code> resume; folders stream via <code>tar+zstd</code>.
                </div>
              ) : (
                jobs.map((job) => {
                  const pct =
                    job.totalBytes > 0
                      ? Math.min(100, (job.downloadedBytes / job.totalBytes) * 100)
                      : job.state === "completed"
                        ? 100
                        : 0;
                  return (
                    <div key={job.id} className="flex flex-col gap-5 px-12 py-10">
                      <div className="flex items-center justify-between gap-8">
                        <span className="min-w-0 truncate font-mono text-[12px] font-medium text-primary">
                          {job.name}
                        </span>
                        <span className="shrink-0 rounded border border-line bg-subtle/40 px-5 py-1 font-mono text-[11px] text-secondary">
                          {job.modeUsed} · {job.workers}w
                          {job.routedVia && job.routedVia !== "direct" ? ` · ${job.routedVia}` : ""}
                        </span>
                      </div>

                      <div className="h-5 w-full overflow-hidden rounded-full bg-subtle">
                        <div
                          className={cn(
                            "h-full transition-[width] duration-200",
                            job.state === "completed"
                              ? "bg-emerald-500"
                              : job.state === "failed"
                                ? "bg-rose-500"
                                : job.state === "paused"
                                  ? "bg-amber-500"
                                  : "bg-sky-500",
                          )}
                          style={{ width: `${pct}%` }}
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-6 font-mono text-[11px] tabular-nums text-secondary">
                        <span>
                          {job.state} · {formatBytes(job.downloadedBytes)}
                          {job.totalBytes > 0 ? ` / ${formatBytes(job.totalBytes)}` : ""}
                          {job.state === "running" && job.speedBps > 0
                            ? ` · ${formatBytes(job.speedBps)}/s`
                            : ""}
                          {job.etaSeconds ? ` · ETA ${formatEta(job.etaSeconds)}` : ""}
                          {job.resumed ? " · resumed" : ""}
                        </span>

                        <div className="flex items-center gap-3">
                          {(job.state === "running" || job.state === "connecting") && (
                            <Button
                              variant="ghost"
                              size="icon-xs"
                              aria-label="Pause"
                              onClick={() => void pauseDownload(job.id)}
                            >
                              <Pause className="size-12" />
                            </Button>
                          )}
                          {(job.state === "paused" ||
                            job.state === "failed" ||
                            job.state === "cancelled") && (
                            <Button
                              variant="ghost"
                              size="icon-xs"
                              aria-label="Resume"
                              onClick={() => void resumeDownload(job.id)}
                            >
                              <Play className="size-12" />
                            </Button>
                          )}
                          {(job.state === "running" || job.state === "paused") && (
                            <Button
                              variant="ghost"
                              size="icon-xs"
                              aria-label="Cancel"
                              onClick={() => void cancelDownload(job.id)}
                            >
                              <X className="size-12" />
                            </Button>
                          )}
                          {job.state === "completed" && job.kind === "file" && (
                            <a
                              href={getBrowserStreamUrl(job.id)}
                              className="inline-flex size-20 items-center justify-center rounded-md text-secondary transition-colors hover:bg-subtle hover:text-primary"
                              title="Stream to browser"
                              aria-label="Stream to browser"
                            >
                              <Download className="size-12" />
                            </a>
                          )}
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            aria-label="Remove"
                            onClick={() => void deleteDownload(job.id).then(loadJobs)}
                            className="hover:text-destructive"
                          >
                            <Trash2 className="size-12" />
                          </Button>
                        </div>
                      </div>

                      {job.error && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-400">
                          {job.error}
                        </p>
                      )}
                      {job.blake3 && (
                        <p className="truncate font-mono text-[11px] text-secondary/70">
                          blake3: {job.blake3}
                        </p>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </AppLayout>
  );
}
