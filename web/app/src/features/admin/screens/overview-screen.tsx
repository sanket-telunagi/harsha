import { Link } from "@tanstack/react-router";
import {
  KeyRound,
  ShieldAlert,
  ShieldCheck,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { apiErrorState } from "../../auth/form";
import {
  adminApi,
  type AdminAuditEventRow,
  type AdminOverviewSummaryResponse,
  type AdvisorItem,
  formatRelativeTime,
} from "../api";
import { AdminCallout, AdminStatCard } from "../components/admin-primitives";
import { AuthAttemptsChart } from "../components/auth-attempts-chart";
import { ADMIN_NAV_ITEMS } from "../nav";

function outcomeVariant(outcome: AdminAuditEventRow["outcome"]): "good" | "warn" | "bad" {
  if (outcome === "success") return "good";
  if (outcome === "denied") return "warn";
  return "bad";
}

export function AdminOverviewScreen() {
  const [data, setData] = useState<AdminOverviewSummaryResponse | null>(null);
  const [advisors, setAdvisors] = useState<AdvisorItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    Promise.all([adminApi.getOverview(), adminApi.getAdvisors()])
      .then(([ov, adv]) => {
        setData(ov);
        setAdvisors(adv.items);
      })
      .catch((err: unknown) => {
        setError(apiErrorState(err).formMessage ?? "Failed to load admin overview.");
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (loading && !data) {
    return (
      <div className="flex flex-col gap-16" aria-busy="true" aria-label="Loading overview">
        <div className="grid grid-cols-1 gap-12 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-[108px] rounded-lg" />
          ))}
        </div>
        <Skeleton className="h-[240px] rounded-lg" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-20">
      {error && <AdminCallout variant="error">{error}</AdminCallout>}

      {data && (
        <>
          {advisors.some((a) => a.severity === "critical" || a.severity === "warn") && (
            <AdminCallout
              variant="warn"
              title={`${advisors.filter((a) => a.severity !== "info").length} security/ops advisor warning(s)`}
              action={
                <Link
                  to="/admin/runtime"
                  search={{ tab: "advisors" }}
                  className="inline-flex h-28 shrink-0 items-center rounded-md border border-line-strong bg-field px-10 text-caption font-medium text-primary hover:bg-subtle"
                >
                  Review Advisors →
                </Link>
              }
            >
              {advisors.find((a) => a.severity !== "info")?.title}
            </AdminCallout>
          )}

          <div className="grid grid-cols-1 gap-12 sm:grid-cols-2 lg:grid-cols-4">
            <AdminStatCard
              label="Accounts"
              value={data.totalUsers}
              hint={`${data.activeUsers} active · ${data.adminUsers} admin${data.adminUsers === 1 ? "" : "s"}${data.disabledUsers ? ` · ${data.disabledUsers} disabled` : ""}`}
              to="/admin/users"
            />
            <AdminStatCard
              label="Teams"
              value={data.activeTeams}
              hint={`${data.totalTeams} total · ${data.pendingJoinRequests} pending request${data.pendingJoinRequests === 1 ? "" : "s"}`}
              to="/admin/teams"
            />
            <AdminStatCard
              label="Active Sessions"
              value={data.activeSessions}
              hint={`${data.activeTokens} active PAT${data.activeTokens === 1 ? "" : "s"}`}
              to="/admin/sessions"
            />
            <AdminStatCard
              label="Failed Auth (24h)"
              value={data.failedAuthLastDay}
              hint={`${data.auditEventsLastDay} audit events recorded (24h)`}
              to="/admin/auth-events"
              warn={data.failedAuthLastDay >= 5}
            />
          </div>

          <div className="grid grid-cols-1 gap-16 lg:grid-cols-12">
            <section className="flex flex-col gap-12 rounded-lg border border-line bg-field p-16 lg:col-span-7">
              <div className="flex items-center justify-between gap-8">
                <div>
                  <h2 className="text-label-strong text-primary">Auth Activity (Last 24 Hours)</h2>
                  <p className="text-caption text-secondary">
                    Succeeded vs failed sign-in, MFA, setup, and reset attempts.
                  </p>
                </div>
                <Link
                  to="/admin/auth-events"
                  className="text-caption font-medium text-secondary hover:text-primary"
                >
                  View all →
                </Link>
              </div>
              <AuthAttemptsChart buckets={data.authBuckets} height={210} />
            </section>

            <section className="flex flex-col gap-12 rounded-lg border border-line bg-field p-16 lg:col-span-5">
              <div className="flex items-center justify-between gap-8">
                <div>
                  <h2 className="text-label-strong text-primary">Recent Audit Events</h2>
                  <p className="text-caption text-secondary">Latest security & admin mutations.</p>
                </div>
                <Link
                  to="/admin/audit"
                  className="text-caption font-medium text-secondary hover:text-primary"
                >
                  Explorer →
                </Link>
              </div>

              {data.recentAudit.length === 0 ? (
                <div className="flex flex-1 items-center justify-center rounded-md border border-dashed border-line py-32 text-caption text-secondary">
                  No audit events recorded yet.
                </div>
              ) : (
                <ul className="flex flex-col divide-y divide-line">
                  {data.recentAudit.slice(0, 7).map((ev) => (
                    <li key={ev.id} className="flex items-start justify-between gap-10 py-8">
                      <div className="flex min-w-0 flex-col gap-2">
                        <span className="truncate font-mono text-caption font-medium text-primary">
                          {ev.action}
                        </span>
                        <span className="truncate text-[11px] text-secondary">
                          {ev.actorEmail ?? ev.actorUserId ?? "system"} ·{" "}
                          {formatRelativeTime(ev.occurredAt)}
                        </span>
                      </div>
                      <Badge variant={outcomeVariant(ev.outcome)}>{ev.outcome}</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <section className="flex flex-col gap-12">
            <h2 className="text-label-strong text-primary">Quick Navigation</h2>
            <div className="grid grid-cols-1 gap-10 sm:grid-cols-2 lg:grid-cols-3">
              {ADMIN_NAV_ITEMS.filter((item) => item.id !== "overview").map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.id}
                    to={item.path}
                    className="flex items-start gap-12 rounded-lg border border-line bg-field p-14 transition-colors hover:border-line-strong hover:bg-subtle/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus"
                  >
                    <div className="flex size-30 shrink-0 items-center justify-center rounded-md border border-line bg-subtle text-primary">
                      <Icon className="size-15" strokeWidth={1.75} />
                    </div>
                    <div className="flex min-w-0 flex-col gap-2">
                      <span className="text-label-strong text-primary">{item.label}</span>
                      <span className="line-clamp-2 text-caption text-secondary">
                        {item.description}
                      </span>
                    </div>
                  </Link>
                );
              })}
            </div>
          </section>

          <div className="grid grid-cols-1 gap-10 sm:grid-cols-3">
            <div className="flex items-center gap-10 rounded-lg border border-line bg-field px-14 py-10 text-caption text-secondary">
              <ShieldCheck className="size-15 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>Human-session guard active on all admin APIs</span>
            </div>
            <div className="flex items-center gap-10 rounded-lg border border-line bg-field px-14 py-10 text-caption text-secondary">
              <KeyRound className="size-15 text-secondary shrink-0" />
              <span>Password re-auth required for role, disable & MFA reset</span>
            </div>
            <div className="flex items-center gap-10 rounded-lg border border-line bg-field px-14 py-10 text-caption text-secondary">
              {data.failedAuthLastDay >= 5 ? (
                <ShieldAlert className="size-15 text-line-error shrink-0" />
              ) : (
                <Users className="size-15 text-secondary shrink-0" />
              )}
              <span>
                {data.failedAuthLastDay >= 5
                  ? `${data.failedAuthLastDay} failed logins in 24h — review Auth Attempts`
                  : "Auth failure rate looks normal"}
              </span>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
