import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { AlertTriangle, CheckCircle2, Info, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDuration } from "@/lib/format";
import { apiErrorState } from "../../auth/form";
import {
  adminApi,
  type AdvisorItem,
  type EffectiveConfigEntry,
  formatBytes,
  type ResourcesOverviewResponse,
  type SystemStatusResponse,
} from "../api";
import { AdminCallout, AdminStatCard } from "../components/admin-primitives";
import { SourceBadge } from "../components/source-badge";
import { StorageBreakdownBar } from "../components/storage-breakdown-bar";
import type { AdminListSearch } from "../search";

export function AdminRuntimeScreen() {
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as AdminListSearch;
  const activeTab =
    search.tab === "advisors" || search.tab === "config" || search.tab === "resources"
      ? search.tab
      : "status";

  const [status, setStatus] = useState<SystemStatusResponse | null>(null);
  const [advisors, setAdvisors] = useState<AdvisorItem[]>([]);
  const [config, setConfig] = useState<EffectiveConfigEntry[]>([]);
  const [resources, setResources] = useState<ResourcesOverviewResponse | null>(null);
  const [configFilter, setConfigFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    Promise.all([
      adminApi.getSystemStatus(),
      adminApi.getAdvisors(),
      adminApi.getEffectiveConfig(),
      adminApi.getResources(),
    ])
      .then(([st, adv, cfg, res]) => {
        setStatus(st);
        setAdvisors(adv.items);
        setConfig(cfg.items);
        setResources(res);
      })
      .catch((err: unknown) => {
        setError(apiErrorState(err).formMessage ?? "Failed to load runtime diagnostics.");
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filteredConfig = config.filter((c) => {
    if (!configFilter.trim()) return true;
    const q = configFilter.toLowerCase();
    return c.key.toLowerCase().includes(q) || c.category.toLowerCase().includes(q);
  });

  return (
    <div className="flex flex-col gap-16">
      <div className="flex flex-wrap items-center justify-between gap-10">
        <Tabs
          value={activeTab}
          onValueChange={(val) =>
            void navigate({
              to: "/admin/runtime",
              search: { tab: val === "status" ? undefined : val },
            })
          }
        >
          <TabsList>
            <TabsTrigger value="status">System Status</TabsTrigger>
            <TabsTrigger value="advisors">Security Advisors ({advisors.length})</TabsTrigger>
            <TabsTrigger value="config">Effective Config</TabsTrigger>
            <TabsTrigger value="resources">Resources</TabsTrigger>
          </TabsList>
        </Tabs>

        <Button variant="outline" size="sm" onClick={load} disabled={loading}>
          <RefreshCw className={loading ? "size-13 animate-spin" : "size-13"} />
          Refresh
        </Button>
      </div>

      {error && <AdminCallout variant="error">{error}</AdminCallout>}

      {loading && !status ? (
        <Skeleton className="h-[240px] rounded-lg" />
      ) : (
        <>
          {activeTab === "status" && status && (
            <div className="flex flex-col gap-16">
              <div className="grid grid-cols-1 gap-12 sm:grid-cols-2 lg:grid-cols-4">
                <AdminStatCard
                  label="Version"
                  value={`v${status.version}`}
                  hint={`sha ${status.gitSha.slice(0, 7)} | seq ${status.buildSeq}`}
                />
                <AdminStatCard
                  label="Uptime"
                  value={formatDuration(status.uptimeSeconds * 1000)}
                  hint={`Python ${status.pythonVersion}`}
                />
                <AdminStatCard
                  label="Free Disk"
                  value={formatBytes(status.diskFreeBytes)}
                  hint={`of ${formatBytes(status.diskTotalBytes)}`}
                />
                <AdminStatCard
                  label="Active Tasks"
                  value={status.activeAsyncioTasks}
                  hint={status.memoryRssBytes ? `RSS ${formatBytes(status.memoryRssBytes)}` : status.platformLabel}
                />
              </div>

              <section className="flex flex-col gap-12 rounded-lg border border-line bg-field p-16">
                <h2 className="text-label-strong text-primary">Storage Breakdown</h2>
                <StorageBreakdownBar segments={status.storageSegments} />
              </section>

              <div className="grid grid-cols-1 gap-12 sm:grid-cols-2 lg:grid-cols-4">
                <div className="flex items-center justify-between rounded-lg border border-line bg-field px-14 py-12 text-caption">
                  <span className="text-secondary">Supervisor lock</span>
                  <Badge variant={status.supervisorLockHeld ? "good" : "warn"}>
                    {status.supervisorLockHeld ? "held" : "inactive"}
                  </Badge>
                </div>
                <div className="flex items-center justify-between rounded-lg border border-line bg-field px-14 py-12 text-caption">
                  <span className="text-secondary">Tunnel leases</span>
                  <span className="font-mono text-primary tabular-nums">{status.activeTunnelLeases}</span>
                </div>
                <div className="flex items-center justify-between rounded-lg border border-line bg-field px-14 py-12 text-caption">
                  <span className="text-secondary">Notebook kernels</span>
                  <span className="font-mono text-primary tabular-nums">{status.activeNotebooks}</span>
                </div>
                <div className="flex items-center justify-between rounded-lg border border-line bg-field px-14 py-12 text-caption">
                  <span className="text-secondary">Loadtest runs</span>
                  <span className="font-mono text-primary tabular-nums">{status.activeLoadtestRuns}</span>
                </div>
              </div>
            </div>
          )}

          {activeTab === "advisors" && (
            <div className="flex flex-col gap-10">
              {advisors.length === 0 ? (
                <div className="flex items-center gap-10 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-16 text-body text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="size-16" />
                  <span>All security and configuration advisor checks passed.</span>
                </div>
              ) : (
                advisors.map((a) => (
                  <div
                    key={a.id}
                    className="flex flex-col justify-between gap-12 rounded-lg border border-line bg-field p-16 sm:flex-row sm:items-center"
                  >
                    <div className="flex items-start gap-10">
                      {a.severity === "info" ? (
                        <Info className="mt-2 size-16 shrink-0 text-sky-500" />
                      ) : (
                        <AlertTriangle
                          className={`mt-2 size-16 shrink-0 ${
                            a.severity === "critical" ? "text-line-error" : "text-amber-500"
                          }`}
                        />
                      )}
                      <div className="flex flex-col gap-4">
                        <div className="flex flex-wrap items-center gap-8">
                          <span className="text-label-strong text-primary">{a.title}</span>
                          <Badge
                            variant={
                              a.severity === "critical"
                                ? "bad"
                                : a.severity === "warn"
                                  ? "warn"
                                  : "info"
                            }
                          >
                            {a.severity}
                          </Badge>
                          <Badge variant="outline">{a.category}</Badge>
                        </div>
                        <p className="text-caption text-secondary">{a.description}</p>
                      </div>
                    </div>
                    <Link
                      to={a.remediationPath}
                      className="inline-flex h-28 shrink-0 items-center rounded-md border border-line-strong bg-field px-10 text-label font-medium text-primary hover:bg-subtle"
                    >
                      {a.remediationLabel}
                    </Link>
                  </div>
                ))
              )}
            </div>
          )}

          {activeTab === "config" && (
            <div className="flex flex-col gap-12">
              <Input
                value={configFilter}
                onChange={(e) => setConfigFilter(e.target.value)}
                placeholder="Filter configuration keys…"
                className="h-32 max-w-[320px] px-10 text-label"
              />
              <div className="w-full min-w-0 overflow-hidden rounded-lg border border-line bg-field">
                <Table className="text-caption">
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead className="h-36 px-12">Key</TableHead>
                      <TableHead className="h-36 px-12">Category</TableHead>
                      <TableHead className="h-36 px-12">Effective Value</TableHead>
                      <TableHead className="h-36 px-12">Source</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredConfig.map((row) => (
                      <TableRow key={row.key}>
                        <TableCell className="px-12 py-8 font-mono text-caption text-primary whitespace-nowrap">
                          {row.key}
                        </TableCell>
                        <TableCell className="px-12 py-8 text-caption text-secondary whitespace-nowrap">
                          {row.category}
                        </TableCell>
                        <TableCell className="px-12 py-8 font-mono text-caption text-primary break-all">
                          {row.effectiveValue}
                        </TableCell>
                        <TableCell className="px-12 py-8">
                          <SourceBadge source={row.source} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}

          {activeTab === "resources" && resources && (
            <div className="flex flex-col gap-16">
              <section className="flex flex-col gap-8 rounded-lg border border-line bg-field p-16">
                <h3 className="text-label-strong text-primary">
                  User Database Disk Usage ({resources.quotas.length})
                </h3>
                <div className="divide-y divide-line">
                  {resources.quotas.slice(0, 15).map((q) => (
                    <div key={q.userId} className="flex items-center justify-between py-6 text-caption">
                      <span className="text-primary">
                        {q.fullName} <span className="text-secondary">({q.email})</span>
                      </span>
                      <span className="font-mono text-primary tabular-nums">
                        {formatBytes(q.databaseBytes)}
                      </span>
                    </div>
                  ))}
                </div>
              </section>

              <div className="grid grid-cols-1 gap-14 lg:grid-cols-2">
                <section className="flex flex-col gap-8 rounded-lg border border-line bg-field p-16">
                  <h3 className="text-label-strong text-primary">
                    Loadtest Runners ({resources.runners.length})
                  </h3>
                  {resources.runners.length === 0 ? (
                    <p className="text-caption text-secondary">No runners registered.</p>
                  ) : (
                    <div className="divide-y divide-line">
                      {resources.runners.map((r) => (
                        <div key={r.id} className="flex items-center justify-between py-6 text-caption">
                          <span className="font-medium text-primary">{r.name}</span>
                          <div className="flex items-center gap-6">
                            <Badge variant="outline">{r.mode}</Badge>
                            <Badge variant={r.status === "online" ? "good" : "secondary"}>
                              {r.status}
                            </Badge>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                <section className="flex flex-col gap-8 rounded-lg border border-line bg-field p-16">
                  <h3 className="text-label-strong text-primary">
                    AI Credentials Metadata ({resources.aiCredentials.length})
                  </h3>
                  {resources.aiCredentials.length === 0 ? (
                    <p className="text-caption text-secondary">No AI provider keys stored.</p>
                  ) : (
                    <div className="divide-y divide-line">
                      {resources.aiCredentials.map((c) => (
                        <div key={c.id} className="flex items-center justify-between py-6 text-caption">
                          <span className="text-primary">
                            {c.provider} | <span className="text-secondary">{c.label}</span>
                          </span>
                          <Badge variant="outline">v{c.keyVersion}</Badge>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
