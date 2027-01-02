import { useCallback, useEffect, useState } from "react";
import { get } from "@/api/client";
import {
  adminApi,
  type AdminOverviewSummaryResponse,
  type AdvisorItem,
} from "@/features/admin/api";
import { apiClient, type CollectionSummary, type HistoryEntry } from "@/features/api-client/api";
import type { WorkspaceSummary } from "@/features/api-studio/api";
import type { JoinRequestInfo, TeamJoinRequestsResponse } from "@/features/auth";
import type { PrivateWorkbookDatabasesResponse, StorageQuotaInfo } from "@/features/databases/api";
import { listDownloadJobs, type DownloadJobView } from "@/features/downloads/api";
import type { IdeProjectSummary } from "@/features/ide/api";
import { fetchRuns, type RunView } from "@/features/loadtesting/api";
import type { NotebookSummary } from "@/features/notebooks/api";
import { fetchAllRuns, fetchSchedules } from "@/features/schedules/api";
import type { JobRun, ScheduledJob } from "@/features/schedules/types";
import type { SequenceSpec } from "@/features/tables/sequences-api";
import type { ServerTableSpec } from "@/features/tables/tables-api";
import { fetchCustomTools } from "@/features/tools/api";
import type { UserTargetsResponse } from "@/features/tunnels/api";
import type { WorkspaceShellUserData } from "@/shell/app-layout";
import { readRecentItems, type RecentWorkspaceItem, type WorkspaceItemKind } from "./recents";

export interface AttentionItem {
  id: string;
  severity: "critical" | "warn" | "info";
  kind: "join-requests" | "tunnels" | "loadtest" | "schedule" | "sequence" | "advisor";
  title: string;
  subtitle: string;
  href: string;
}

export interface PulseItem {
  id: string;
  kind: "api" | "loadtest" | "schedule" | "download";
  title: string;
  subtitle: string;
  status?: string;
  badgeVariant?: "good" | "warn" | "bad" | "info" | "secondary";
  active?: boolean;
  href: string;
  at: number;
}

export interface WorkspaceOverviewData {
  counts: {
    databases: number;
    connections: number;
    tables: number;
    datasets: number;
    sequences: number;
    notebooks: number;
    collections: number;
    requests: number;
    studioWorkspaces: number;
    loadtestRuns: number;
    schedules: number;
    tools: number;
    ideProjects: number;
    activeDownloads: number;
    tunnelsTotal: number;
    tunnelsReady: number;
    tunnelsFailed: number;
    pendingReviews: number;
  };
  storage: StorageQuotaInfo | null;
  recents: RecentWorkspaceItem[];
  pulse: PulseItem[];
  attention: AttentionItem[];
  joinRequests: JoinRequestInfo[];
  adminOverview: AdminOverviewSummaryResponse | null;
  adminAdvisors: AdvisorItem[];
  totalArtifacts: number;
}

const EMPTY_DATA: WorkspaceOverviewData = {
  counts: {
    databases: 0,
    connections: 0,
    tables: 0,
    datasets: 0,
    sequences: 0,
    notebooks: 0,
    collections: 0,
    requests: 0,
    studioWorkspaces: 0,
    loadtestRuns: 0,
    schedules: 0,
    tools: 0,
    ideProjects: 0,
    activeDownloads: 0,
    tunnelsTotal: 0,
    tunnelsReady: 0,
    tunnelsFailed: 0,
    pendingReviews: 0,
  },
  storage: null,
  recents: [],
  pulse: [],
  attention: [],
  joinRequests: [],
  adminOverview: null,
  adminAdvisors: [],
  totalArtifacts: 0,
};

function toMs(val?: number | string | null): number {
  if (typeof val === "number" && Number.isFinite(val)) {
    return val < 10_000_000_000 ? val * 1000 : val;
  }
  if (typeof val === "string") {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function settledValue<T>(result: PromiseSettledResult<T> | undefined): T | null {
  return result && result.status === "fulfilled" ? result.value : null;
}

export function useWorkspaceData(
  userData: WorkspaceShellUserData | null,
  hasCap: (cap: string) => boolean,
  activeTeamId?: string | null,
) {
  const [data, setData] = useState<WorkspaceOverviewData>(EMPTY_DATA);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(
    async (isManual = false) => {
      if (!userData) return;
      if (isManual) setRefreshing(true);
      else setLoading(true);

      const isAdmin = userData.platformRole === "admin";
      const teamId = activeTeamId ?? userData.team?.id ?? null;
      const canReviewRequests =
        Boolean(teamId) && (userData.team?.role === "owner" || isAdmin);
      const teamQs = teamId ? `?team=${encodeURIComponent(teamId)}` : "";

      const tasks: Record<string, Promise<unknown>> = {};

      if (hasCap("workbook")) {
        tasks.databases = get<PrivateWorkbookDatabasesResponse>("/api/workbook/databases");
      }
      if (hasCap("tables")) {
        tasks.tables = get<ServerTableSpec[]>("/api/tables?include_rows=false");
      }
      if (hasCap("datasets")) {
        tasks.datasets = get<Array<{ id: string }>>("/api/datasets");
      }
      if (hasCap("sequences")) {
        tasks.sequences = get<SequenceSpec[]>("/api/sequences");
      }
      if (hasCap("notebooks")) {
        tasks.notebooks = get<{ notebooks: NotebookSummary[] }>("/api/notebooks");
      }
      if (hasCap("api_client")) {
        tasks.collections = apiClient.listCollections();
        tasks.history = apiClient.listHistory(8);
        tasks.studio = get<{ workspaces: WorkspaceSummary[] }>("/api/api-studio/workspaces");
      }
      if (hasCap("loadtest")) {
        tasks.loadtestRuns = fetchRuns({ limit: 6 });
      }
      if (hasCap("scheduler")) {
        tasks.schedules = fetchSchedules();
        tasks.scheduleRuns = fetchAllRuns(8);
      }
      if (hasCap("tools")) {
        tasks.tools = fetchCustomTools({ limit: 6 });
      }
      if (hasCap("ide")) {
        tasks.ide = get<IdeProjectSummary[]>("/api/ide/projects?bootstrap=false");
      }
      if (hasCap("downloads")) {
        tasks.downloads = listDownloadJobs();
      }
      if (hasCap("tunnels")) {
        tasks.targets = get<UserTargetsResponse>("/api/targets");
      }
      if (canReviewRequests && teamId) {
        tasks.joinRequests = get<TeamJoinRequestsResponse>(
          `/api/teams/${encodeURIComponent(teamId)}/join-requests`,
        );
      }
      if (isAdmin) {
        tasks.adminOverview = adminApi.getOverview();
        tasks.adminAdvisors = adminApi.getAdvisors();
      }

      const keys = Object.keys(tasks);
      const settled = await Promise.allSettled(Object.values(tasks));
      const map: Record<string, PromiseSettledResult<unknown>> = {};
      keys.forEach((k, idx) => {
        map[k] = settled[idx]!;
      });

      const dbRes = settledValue(map.databases) as PrivateWorkbookDatabasesResponse | null;
      const tablesRes = (settledValue(map.tables) as ServerTableSpec[] | null) ?? [];
      const datasetsRes = (settledValue(map.datasets) as Array<{ id: string }> | null) ?? [];
      const sequencesRes = (settledValue(map.sequences) as SequenceSpec[] | null) ?? [];
      const notebooksRes =
        (settledValue(map.notebooks) as { notebooks: NotebookSummary[] } | null)?.notebooks ?? [];
      const collectionsRes = (settledValue(map.collections) as CollectionSummary[] | null) ?? [];
      const historyRes = (settledValue(map.history) as HistoryEntry[] | null) ?? [];
      const studioRes =
        (settledValue(map.studio) as { workspaces: WorkspaceSummary[] } | null)?.workspaces ?? [];
      const loadtestRunsRes = (settledValue(map.loadtestRuns) as RunView[] | null) ?? [];
      const schedulesRes = (settledValue(map.schedules) as ScheduledJob[] | null) ?? [];
      const scheduleRunsRes = (settledValue(map.scheduleRuns) as JobRun[] | null) ?? [];
      const toolsRes = (settledValue(map.tools) as Array<{
        id: string;
        name: string;
        description?: string;
        updatedAt?: number | string;
        updated_at?: number | string;
      }> | null) ?? [];
      const ideRes = (settledValue(map.ide) as IdeProjectSummary[] | null) ?? [];
      const downloadsRes =
        (settledValue(map.downloads) as { jobs: DownloadJobView[] } | null)?.jobs ?? [];
      const targetsRes = settledValue(map.targets) as UserTargetsResponse | null;
      const joinReqRes = settledValue(map.joinRequests) as TeamJoinRequestsResponse | null;
      const adminOverview = settledValue(map.adminOverview) as AdminOverviewSummaryResponse | null;
      const adminAdvisors =
        (settledValue(map.adminAdvisors) as { items: AdvisorItem[] } | null)?.items ?? [];

      const dbs = dbRes?.databases ?? [];
      const connections = dbs.filter((d) => d.isConnection);
      const userDatabases = dbs.filter((d) => !d.isConnection);
      const pendingJoinRequests = (joinReqRes?.requests ?? []).filter(
        (r) => r.status === "pending",
      );

      const allTargets = targetsRes?.targets ?? [];
      const readyTunnels = allTargets.filter((t) => {
        const st = String(t.state ?? "");
        return st === "ready" || st === "connected" || st === "active" || st === "online";
      }).length;
      const failedTunnels = allTargets.filter((t) => {
        const st = String(t.state ?? "");
        return st === "failed" || st === "error" || st === "degraded";
      }).length;

      const activeDownloads = downloadsRes.filter(
        (j) => j.state === "running" || j.state === "queued" || j.state === "connecting",
      );

      // Build unified recents (server items + localStorage recents)
      const serverRecents: RecentWorkspaceItem[] = [];
      for (const db of dbs.slice(0, 6)) {
        serverRecents.push({
          id: db.id,
          kind: "database",
          title: db.name,
          subtitle: db.isConnection ? db.engine || "Connection" : "SQLite workbook",
          href: `/databases/workbook${teamQs}${teamQs ? "&" : "?"}${db.isConnection ? "connection" : "database"}=${encodeURIComponent(db.id)}`,
          scope: "private",
          updatedAt: toMs(db.updatedAt || db.createdAt),
        });
      }
      for (const tbl of tablesRes.slice(0, 6)) {
        const anyTbl = tbl as unknown as Record<string, unknown>;
        serverRecents.push({
          id: String(anyTbl.id ?? ""),
          kind: "table",
          title: String(anyTbl.name ?? "Untitled table"),
          subtitle: "Data table",
          href: `/databases/tables${teamQs}`,
          scope: "team",
          updatedAt: toMs((anyTbl.updated_at ?? anyTbl.updatedAt ?? anyTbl.created_at) as number | string | undefined),
        });
      }
      for (const nb of notebooksRes.slice(0, 5)) {
        const anyNb = nb as unknown as Record<string, unknown>;
        serverRecents.push({
          id: String(anyNb.id ?? ""),
          kind: "notebook",
          title: String(anyNb.title ?? anyNb.name ?? "Notebook"),
          subtitle: "Notebook",
          href: `/notebooks${teamQs}${teamQs ? "&" : "?"}notebook=${encodeURIComponent(String(anyNb.id ?? ""))}`,
          scope: "private",
          updatedAt: toMs((anyNb.updatedAt ?? anyNb.updated_at) as number | string | undefined),
        });
      }
      for (const col of collectionsRes.slice(0, 6)) {
        serverRecents.push({
          id: col.id,
          kind: "collection",
          title: col.name,
          subtitle: `${col.request_count ?? 0} request${col.request_count === 1 ? "" : "s"}`,
          href: `/api-client${teamQs}`,
          scope: "team",
          updatedAt: toMs(col.updated_at),
        });
      }
      for (const ws of studioRes.slice(0, 4)) {
        const anyWs = ws as unknown as Record<string, unknown>;
        serverRecents.push({
          id: String(anyWs.id ?? ""),
          kind: "studio",
          title: String(anyWs.name ?? "API Studio workspace"),
          subtitle: "API Studio",
          href: `/api-studio${teamQs}${teamQs ? "&" : "?"}workspace=${encodeURIComponent(String(anyWs.id ?? ""))}`,
          scope: "team",
          updatedAt: toMs((anyWs.updatedAt ?? anyWs.updated_at) as number | string | undefined),
        });
      }
      for (const tool of toolsRes.slice(0, 5)) {
        serverRecents.push({
          id: tool.id,
          kind: "tool",
          title: tool.name,
          subtitle: "Custom tool",
          href: `/tools${teamQs}`,
          scope: "team",
          updatedAt: toMs(tool.updatedAt ?? tool.updated_at),
        });
      }
      for (const proj of ideRes.slice(0, 4)) {
        const anyProj = proj as unknown as Record<string, unknown>;
        serverRecents.push({
          id: String(anyProj.id ?? ""),
          kind: "ide",
          title: String(anyProj.name ?? "IDE project"),
          subtitle: "Plugin IDE",
          href: `/ide${teamQs}`,
          scope: "private",
          updatedAt: toMs((anyProj.updatedAt ?? anyProj.updated_at) as number | string | undefined),
        });
      }

      const localRecents = readRecentItems();
      const mergedMap = new Map<string, RecentWorkspaceItem>();
      for (const item of [...localRecents, ...serverRecents]) {
        if (!item.id) continue;
        const key = `${item.kind}:${item.id}` as `${WorkspaceItemKind}:${string}`;
        const existing = mergedMap.get(key);
        if (!existing || item.updatedAt > existing.updatedAt) {
          mergedMap.set(key, item);
        }
      }
      const recents = [...mergedMap.values()]
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 12);

      // Build activity pulse
      const pulse: PulseItem[] = [];
      for (const h of historyRes.slice(0, 5)) {
        const code = h.status ?? 0;
        const ok = code >= 200 && code < 400;
        pulse.push({
          id: `api:${h.id}`,
          kind: "api",
          title: `${h.method} ${h.url}`,
          subtitle: `${code || "ERR"}${h.duration_ms ? ` · ${h.duration_ms}ms` : ""}`,
          status: String(code || "ERR"),
          badgeVariant: code >= 500 || code === 0 ? "bad" : ok ? "good" : "warn",
          href: `/api-client${teamQs}`,
          at: toMs(h.created_at),
        });
      }
      for (const run of loadtestRunsRes.slice(0, 4)) {
        const anyRun = run as unknown as Record<string, unknown>;
        const state = String(anyRun.state ?? anyRun.status ?? "unknown");
        const isRunning = state === "running" || state === "queued" || state === "starting";
        const isBad = state === "failed" || state === "error" || state === "lost";
        pulse.push({
          id: `lt:${String(anyRun.id)}`,
          kind: "loadtest",
          title: String(anyRun.name ?? anyRun.scenarioName ?? "Load test run"),
          subtitle: `Load test · ${state}`,
          status: state,
          badgeVariant: isRunning ? "info" : isBad ? "bad" : "good",
          active: isRunning,
          href: `/load-testing${teamQs}`,
          at: toMs((anyRun.startedAt ?? anyRun.createdAt) as number | string | undefined),
        });
      }
      for (const sr of scheduleRunsRes.slice(0, 4)) {
        const anySr = sr as unknown as Record<string, unknown>;
        const status = String(anySr.status ?? "unknown");
        const isRunning = status === "running" || status === "queued";
        const isBad = status === "failed" || status === "error";
        pulse.push({
          id: `sch:${String(anySr.id)}`,
          kind: "schedule",
          title: String(anySr.jobName ?? anySr.job_name ?? anySr.scheduleId ?? "Scheduled job"),
          subtitle: `Schedule · ${status}`,
          status,
          badgeVariant: isRunning ? "info" : isBad ? "bad" : "good",
          active: isRunning,
          href: `/schedules${teamQs}`,
          at: toMs((anySr.startedAt ?? anySr.started_at ?? anySr.createdAt) as number | string | undefined),
        });
      }
      for (const dl of activeDownloads.slice(0, 3)) {
        const pct = dl.totalBytes > 0 ? Math.round((dl.downloadedBytes / dl.totalBytes) * 100) : 0;
        pulse.push({
          id: `dl:${dl.id}`,
          kind: "download",
          title: dl.name,
          subtitle: `Download · ${dl.state} (${pct}%)`,
          status: `${pct}%`,
          badgeVariant: "info",
          active: dl.state === "running",
          href: `/downloads${teamQs}`,
          at: toMs(dl.startedAt ?? dl.createdAt),
        });
      }
      pulse.sort((a, b) => b.at - a.at);

      // Build attention strip
      const attention: AttentionItem[] = [];
      if (pendingJoinRequests.length > 0) {
        attention.push({
          id: "join-requests",
          severity: "info",
          kind: "join-requests",
          title: `${pendingJoinRequests.length} pending team join request${pendingJoinRequests.length === 1 ? "" : "s"}`,
          subtitle: "Review below to grant or decline team access.",
          href: "#join-requests",
        });
      }
      const pendingReviews = targetsRes?.pendingReviews ?? 0;
      if (pendingReviews > 0) {
        attention.push({
          id: "tunnel-reviews",
          severity: "warn",
          kind: "tunnels",
          title: `${pendingReviews} tunnel access review${pendingReviews === 1 ? "" : "s"} waiting`,
          subtitle: "Open SSH Tunnels to review pending target requests.",
          href: `/tunnels${teamQs}`,
        });
      }
      const failedRuns = loadtestRunsRes.filter((r) => {
        const st = String((r as unknown as Record<string, unknown>).state ?? "");
        return st === "failed" || st === "lost" || st === "error";
      });
      if (failedRuns.length > 0) {
        attention.push({
          id: "failed-loadtests",
          severity: "critical",
          kind: "loadtest",
          title: `${failedRuns.length} recent load test run${failedRuns.length === 1 ? "" : "s"} failed`,
          subtitle: "Inspect runner logs and error traces.",
          href: `/load-testing${teamQs}`,
        });
      }
      const failedSchedules = scheduleRunsRes.filter((r) => {
        const st = String((r as unknown as Record<string, unknown>).status ?? "");
        return st === "failed" || st === "error";
      });
      if (failedSchedules.length > 0) {
        attention.push({
          id: "failed-schedules",
          severity: "warn",
          kind: "schedule",
          title: `${failedSchedules.length} recent scheduled run${failedSchedules.length === 1 ? "" : "s"} errored`,
          subtitle: "Check cron run history for failure details.",
          href: `/schedules${teamQs}`,
        });
      }
      const exhaustedSeqs = sequencesRes.filter((s) => {
        const anySeq = s as unknown as Record<string, unknown>;
        return anySeq.near_exhaustion === true || anySeq.exhausted === true;
      });
      if (exhaustedSeqs.length > 0) {
        attention.push({
          id: "exhausted-sequences",
          severity: "warn",
          kind: "sequence",
          title: `${exhaustedSeqs.length} sequence${exhaustedSeqs.length === 1 ? "" : "s"} near exhaustion`,
          subtitle: "Review or reset sequence ranges in Tables.",
          href: `/databases/tables${teamQs}`,
        });
      }
      const warnAdvisors = adminAdvisors.filter(
        (a) => a.severity === "critical" || a.severity === "warn",
      );
      if (isAdmin && warnAdvisors.length > 0) {
        attention.push({
          id: "admin-advisors",
          severity: warnAdvisors.some((a) => a.severity === "critical") ? "critical" : "warn",
          kind: "advisor",
          title: `${warnAdvisors.length} platform advisor warning${warnAdvisors.length === 1 ? "" : "s"}`,
          subtitle: warnAdvisors[0]!.title,
          href: "/admin/runtime?tab=advisors",
        });
      }

      const requestsCount = collectionsRes.reduce((sum, c) => sum + (c.request_count ?? 0), 0);
      const totalArtifacts =
        dbs.length +
        tablesRes.length +
        datasetsRes.length +
        notebooksRes.length +
        collectionsRes.length +
        studioRes.length +
        loadtestRunsRes.length +
        schedulesRes.length +
        toolsRes.length +
        ideRes.length;

      setData({
        counts: {
          databases: userDatabases.length,
          connections: connections.length,
          tables: tablesRes.length,
          datasets: datasetsRes.length,
          sequences: sequencesRes.length,
          notebooks: notebooksRes.length,
          collections: collectionsRes.length,
          requests: requestsCount,
          studioWorkspaces: studioRes.length,
          loadtestRuns: loadtestRunsRes.length,
          schedules: schedulesRes.length,
          tools: toolsRes.length,
          ideProjects: ideRes.length,
          activeDownloads: activeDownloads.length,
          tunnelsTotal: allTargets.length,
          tunnelsReady: readyTunnels,
          tunnelsFailed: failedTunnels,
          pendingReviews,
        },
        storage: dbRes?.storage ?? null,
        recents,
        pulse: pulse.slice(0, 8),
        attention,
        joinRequests: pendingJoinRequests,
        adminOverview,
        adminAdvisors,
        totalArtifacts,
      });

      setLoading(false);
      setRefreshing(false);
    },
    [userData, hasCap, activeTeamId],
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  return { data, loading, refreshing, refresh: () => void load(true) };
}
