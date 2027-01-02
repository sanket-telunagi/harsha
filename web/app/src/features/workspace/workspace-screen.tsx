import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CalendarClock,
  Check,
  CheckCircle2,
  Circle,
  Code2,
  Database,
  Download,
  Gauge,
  Globe,
  Inbox,
  KeyRound,
  Layers,
  type LucideIcon,
  RefreshCw,
  Route,
  Search,
  Send,
  Shield,
  Sparkles,
  TableProperties,
  Wrench,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { post } from "@/api/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Kbd } from "@/components/ui/kbd";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/sonner";
import { StatusDot } from "@/components/ui/status-dot";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { apiErrorState } from "@/features/auth/form";
import { cn } from "@/lib/utils";
import { AppLayout, useWorkspaceShell } from "@/shell/app-layout";
import {
  readOnboardingDismissed,
  type RecentWorkspaceItem,
  setOnboardingDismissed,
  type WorkspaceItemKind,
} from "./recents";
import { useWorkspaceData, type AttentionItem, type PulseItem } from "./use-workspace-data";

function formatRelative(ms: number): string {
  if (!ms) return "Recently";
  const diff = Math.max(0, Date.now() - ms);
  const s = Math.floor(diff / 1000);
  if (s < 60) return "Just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d}d ago`;
  return new Date(ms).toLocaleDateString();
}

const KIND_ICON: Record<WorkspaceItemKind, LucideIcon> = {
  database: Database,
  table: TableProperties,
  dataset: Layers,
  notebook: BookOpen,
  collection: Send,
  studio: Globe,
  loadtest: Gauge,
  schedule: CalendarClock,
  tool: Wrench,
  ide: Code2,
  tunnel: Route,
  download: Download,
};

const KIND_CATEGORY: Record<WorkspaceItemKind, "data" | "api" | "automation"> = {
  database: "data",
  table: "data",
  dataset: "data",
  notebook: "data",
  collection: "api",
  studio: "api",
  loadtest: "automation",
  schedule: "automation",
  tool: "automation",
  ide: "automation",
  tunnel: "automation",
  download: "automation",
};

function StatCard({
  label,
  value,
  hint,
  href,
  warn = false,
  icon: Icon,
}: {
  label: string;
  value: string | number;
  hint?: string;
  href: string;
  warn?: boolean;
  icon: LucideIcon;
}) {
  const display = typeof value === "number" ? value.toLocaleString() : value;
  return (
    <Link
      to={href}
      className={cn(
        "group flex flex-col gap-6 rounded-lg border border-line bg-field p-16 transition-colors",
        "hover:border-line-strong hover:bg-subtle/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus",
      )}
    >
      <div className="flex items-center justify-between gap-8">
        <span className="flex items-center gap-6 text-caption font-medium text-secondary">
          <Icon className="size-14 text-placeholder" strokeWidth={1.75} />
          <span className="truncate">{label}</span>
        </span>
        <ArrowRight className="size-13 shrink-0 text-placeholder transition-transform group-hover:translate-x-2 group-hover:text-primary" />
      </div>
      <span
        className={cn(
          "text-heading font-semibold leading-tight tracking-[-0.02em] tabular-nums",
          warn ? "text-line-error" : "text-primary",
        )}
      >
        {display}
      </span>
      {hint && <span className="truncate text-caption text-secondary tabular-nums">{hint}</span>}
    </Link>
  );
}

function AttentionRow({ item }: { item: AttentionItem }) {
  const isCritical = item.severity === "critical";
  const isWarn = item.severity === "warn";
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-10 rounded-lg border px-14 py-10",
        isCritical
          ? "border-line-error/40 bg-line-error/5"
          : isWarn
            ? "border-amber-500/35 bg-amber-500/5"
            : "border-line bg-field",
      )}
    >
      <div className="flex min-w-0 items-start gap-10">
        {isCritical || isWarn ? (
          <AlertTriangle
            className={cn(
              "mt-2 size-15 shrink-0",
              isCritical ? "text-line-error" : "text-amber-600 dark:text-amber-400",
            )}
          />
        ) : (
          <Inbox className="mt-2 size-15 shrink-0 text-secondary" />
        )}
        <div className="flex min-w-0 flex-col gap-1">
          <span className="truncate text-label font-medium text-primary">{item.title}</span>
          <span className="truncate text-caption text-secondary">{item.subtitle}</span>
        </div>
      </div>
      {item.href.startsWith("#") ? (
        <a
          href={item.href}
          className="inline-flex h-26 shrink-0 items-center rounded-md border border-line-strong bg-field px-10 text-caption font-medium text-primary transition-colors hover:bg-subtle"
        >
          Review
        </a>
      ) : (
        <Link
          to={item.href}
          className="inline-flex h-26 shrink-0 items-center gap-4 rounded-md border border-line-strong bg-field px-10 text-caption font-medium text-primary transition-colors hover:bg-subtle"
        >
          Open <ArrowRight className="size-12" />
        </Link>
      )}
    </div>
  );
}

function PulseRow({ item }: { item: PulseItem }) {
  return (
    <Link
      to={item.href}
      className="flex items-center justify-between gap-10 px-14 py-10 transition-colors hover:bg-subtle/60"
    >
      <div className="flex min-w-0 items-center gap-10">
        <StatusDot
          variant={
            item.badgeVariant === "bad"
              ? "danger"
              : item.badgeVariant === "warn"
                ? "warning"
                : item.badgeVariant === "info"
                  ? "info"
                  : "success"
          }
          pulse={item.active}
        />
        <div className="flex min-w-0 flex-col gap-1">
          <span
            className={cn(
              "truncate text-label text-primary",
              item.kind === "api" && "font-mono text-caption",
            )}
          >
            {item.title}
          </span>
          <span className="truncate text-caption text-secondary tabular-nums">
            {item.subtitle}
          </span>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-8">
        {item.status && (
          <Badge variant={item.badgeVariant ?? "secondary"} size="sm" className="font-mono">
            {item.status}
          </Badge>
        )}
        <span className="hidden text-caption text-placeholder tabular-nums sm:inline">
          {formatRelative(item.at)}
        </span>
      </div>
    </Link>
  );
}

function WorkspaceBody({ activeTeamId }: { activeTeamId?: string | null }) {
  const navigate = useNavigate();
  const shell = useWorkspaceShell();
  const userData = shell?.userData ?? null;
  const hasCap = shell?.hasCap ?? (() => true);
  const { data, loading, refreshing, refresh } = useWorkspaceData(userData, hasCap, activeTeamId);

  const [recentTab, setRecentTab] = useState("all");
  const [showQuickStart, setShowQuickStart] = useState(false);
  const [checklistDismissed, setChecklistDismissed] = useState(readOnboardingDismissed);
  const [reviewingId, setReviewingId] = useState<string | null>(null);

  const isMac =
    typeof window !== "undefined" && navigator.platform.toUpperCase().indexOf("MAC") >= 0;
  const modKey = isMac ? "⌘" : "Ctrl";

  const isAdmin = userData?.platformRole === "admin";
  const effectiveTeamId = activeTeamId ?? userData?.team?.id ?? null;
  const teamQs = effectiveTeamId ? `?team=${encodeURIComponent(effectiveTeamId)}` : "";
  const firstName = userData?.fullName?.split(" ")[0] || userData?.email?.split("@")[0] || "there";

  const handleReview = (requestId: string, action: "approve" | "reject") => {
    setReviewingId(requestId);
    void post(`/api/teams/join-requests/${encodeURIComponent(requestId)}/review`, {
      action,
      role: "member",
    })
      .then(() => {
        toast.success(action === "approve" ? "Member approved" : "Request declined");
        refresh();
        shell?.refreshShell();
      })
      .catch((error: unknown) => {
        toast.error("Could not review request", {
          description: apiErrorState(error).formMessage ?? "Please try again.",
        });
      })
      .finally(() => setReviewingId(null));
  };

  const quickStartCards = useMemo(() => {
    const cards: Array<{
      id: string;
      title: string;
      description: string;
      href: string;
      icon: LucideIcon;
      tag?: string;
    }> = [];
    if (hasCap("workbook")) {
      cards.push({
        id: "sample-db",
        title: "Explore sample SQLite workbook",
        description: "Launch a pre-seeded database with sample tables and queries.",
        href: `/databases/workbook${teamQs}${teamQs ? "&" : "?"}exampleSeed=1`,
        icon: Database,
        tag: "1-click start",
      });
    }
    if (hasCap("api_client")) {
      cards.push({
        id: "api-client",
        title: "Send your first API request",
        description: "Inspect responses, headers, timing, and save collections.",
        href: `/api-client${teamQs}`,
        icon: Send,
      });
    }
    if (hasCap("tunnels")) {
      cards.push({
        id: "tunnels",
        title: "Configure an SSH tunnel",
        description: "Route database and HTTP traffic securely through bastions.",
        href: `/tunnels${teamQs}`,
        icon: Route,
      });
    }
    if (hasCap("tools")) {
      cards.push({
        id: "tools",
        title: "Build a custom tool or notebook",
        description: "Create internal dashboards, scripts, and MCP-ready actions.",
        href: `/tools${teamQs}`,
        icon: Wrench,
      });
    } else if (hasCap("tables")) {
      cards.push({
        id: "tables",
        title: "Create a structured table",
        description: "Organize test data, views, and sequences with typed columns.",
        href: `/databases/tables${teamQs}`,
        icon: TableProperties,
      });
    }
    return cards.slice(0, 4);
  }, [hasCap, teamQs]);

  const checklistSteps = useMemo(
    () => [
      {
        id: "db",
        label: "Create or connect a database",
        done: data.counts.databases > 0 || data.counts.connections > 0,
        href: `/databases/workbook${teamQs}${teamQs ? "&" : "?"}exampleSeed=1`,
        visible: hasCap("workbook"),
      },
      {
        id: "api",
        label: "Save an API collection or request",
        done: data.counts.collections > 0 || data.counts.studioWorkspaces > 0,
        href: `/api-client${teamQs}`,
        visible: hasCap("api_client"),
      },
      {
        id: "tunnel",
        label: "Add an SSH tunnel target",
        done: data.counts.tunnelsTotal > 0,
        href: `/tunnels${teamQs}`,
        visible: hasCap("tunnels"),
      },
      {
        id: "team",
        label: userData?.team ? "Set up workspace shortcuts & theme" : "Create or join a team",
        done: Boolean(userData?.team),
        href: userData?.team ? "/settings" : "/teams/new",
        visible: true,
      },
    ].filter((s) => s.visible),
    [data.counts, hasCap, teamQs, userData?.team],
  );

  const filteredRecents = useMemo(() => {
    if (recentTab === "all") return data.recents;
    return data.recents.filter((item) => KIND_CATEGORY[item.kind] === recentTab);
  }, [data.recents, recentTab]);

  const directoryGroups = useMemo(
    () =>
      [
        {
          label: "Data & notebooks",
          items: [
            hasCap("workbook") && {
              label: "Workbook",
              href: `/databases/workbook${teamQs}`,
              icon: BookOpen,
            },
            hasCap("tables") && {
              label: "Tables",
              href: `/databases/tables${teamQs}`,
              icon: TableProperties,
            },
            hasCap("notebooks") && {
              label: "Notebooks",
              href: `/notebooks${teamQs}`,
              icon: Layers,
            },
          ].filter(Boolean) as Array<{ label: string; href: string; icon: LucideIcon }>,
        },
        {
          label: "API & testing",
          items: [
            hasCap("api_client") && {
              label: "API Client",
              href: `/api-client${teamQs}`,
              icon: Send,
            },
            hasCap("api_client") && {
              label: "API Studio",
              href: `/api-studio${teamQs}`,
              icon: Globe,
            },
            hasCap("loadtest") && {
              label: "Load Testing",
              href: `/load-testing${teamQs}`,
              icon: Gauge,
            },
          ].filter(Boolean) as Array<{ label: string; href: string; icon: LucideIcon }>,
        },
        {
          label: "Automation & infra",
          items: [
            hasCap("tunnels") && {
              label: "SSH Tunnels",
              href: `/tunnels${teamQs}`,
              icon: Route,
            },
            hasCap("scheduler") && {
              label: "Schedules",
              href: `/schedules${teamQs}`,
              icon: CalendarClock,
            },
            hasCap("tools") && {
              label: "Custom Tools",
              href: `/tools${teamQs}`,
              icon: Wrench,
            },
            hasCap("downloads") && {
              label: "Downloads",
              href: `/downloads${teamQs}`,
              icon: Download,
            },
          ].filter(Boolean) as Array<{ label: string; href: string; icon: LucideIcon }>,
        },
      ].filter((g) => g.items.length > 0),
    [hasCap, teamQs],
  );

  if (loading && !userData) {
    return (
      <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-16" aria-busy="true">
        <Skeleton className="h-48 w-[320px] rounded-lg" />
        <div className="grid grid-cols-1 gap-12 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-[108px] rounded-lg" />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-16 lg:grid-cols-12">
          <Skeleton className="h-[280px] rounded-lg lg:col-span-7" />
          <Skeleton className="h-[280px] rounded-lg lg:col-span-5" />
        </div>
      </div>
    );
  }

  const isEmptyState = !loading && (data.totalArtifacts === 0 || showQuickStart);
  const completedSteps = checklistSteps.filter((s) => s.done).length;
  const storageHint = data.storage
    ? `${data.storage.usedMb.toFixed(1)} MB used${data.storage.quotaMb ? ` / ${data.storage.quotaMb} MB` : ""}`
    : `${data.counts.tables} table${data.counts.tables === 1 ? "" : "s"} · ${data.counts.notebooks} notebook${data.counts.notebooks === 1 ? "" : "s"}`;

  return (
    <div className="mx-auto flex w-full max-w-[1120px] flex-col gap-20">
      {/* Header Row */}
      <div className="flex flex-wrap items-end justify-between gap-12">
        <div className="flex min-w-0 flex-col gap-4">
          <h1 className="truncate text-heading font-semibold tracking-[-0.02em] text-primary">
            {data.totalArtifacts === 0 ? `Welcome, ${firstName}` : userData?.team?.name || "Workspace"}
          </h1>
          <p className="text-body text-secondary">
            {data.totalArtifacts === 0
              ? "Pick a quick start below or press search to jump straight into any tool."
              : `Signed in as ${userData?.email ?? "your account"}${userData?.team ? ` · ${userData.team.role}` : isAdmin ? " · Solo admin mode" : ""}.`}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-8">
          <Button
            variant="outline"
            size="sm"
            onClick={() => shell?.openSearch()}
            className="gap-8"
          >
            <Search className="size-14 text-secondary" />
            <span>Jump to…</span>
            <Kbd>{modKey}K</Kbd>
          </Button>
          {data.totalArtifacts > 0 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowQuickStart((v) => !v)}
            >
              {showQuickStart ? "Show overview" : "Quick start"}
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={refresh}
            disabled={refreshing}
            aria-label="Refresh workspace"
          >
            <RefreshCw className={cn("size-14", refreshing && "animate-spin")} />
            <span className="hidden sm:inline">Refresh</span>
          </Button>
        </div>
      </div>

      {/* Attention Strip */}
      {data.attention.length > 0 && (
        <div className="flex flex-col gap-8">
          {data.attention.map((item) => (
            <AttentionRow key={item.id} item={item} />
          ))}
        </div>
      )}

      {/* Pending Join Requests (inline review for owners/admins) */}
      {data.joinRequests.length > 0 && (
        <section
          id="join-requests"
          className="flex flex-col overflow-hidden rounded-lg border border-line bg-field"
        >
          <div className="flex items-center justify-between gap-10 border-b border-line px-16 py-12">
            <div className="flex items-center gap-8">
              <Inbox className="size-15 text-primary" />
              <h2 className="text-label-strong font-semibold text-primary">
                Pending join requests
              </h2>
              <Badge variant="info" size="sm">
                {data.joinRequests.length}
              </Badge>
            </div>
          </div>
          <div className="divide-y divide-line">
            {data.joinRequests.map((req) => (
              <div
                key={req.id}
                className="flex flex-wrap items-center justify-between gap-12 px-16 py-12"
              >
                <div className="flex min-w-0 flex-col gap-2">
                  <span className="truncate text-label font-medium text-primary">
                    {req.userName}{" "}
                    <span className="font-normal text-secondary">({req.userEmail})</span>
                  </span>
                  {req.message && (
                    <span className="truncate text-caption text-secondary">
                      &ldquo;{req.message}&rdquo;
                    </span>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-8">
                  <Button
                    size="sm"
                    variant="default"
                    disabled={reviewingId === req.id}
                    onClick={() => handleReview(req.id, "approve")}
                  >
                    Approve as member
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={reviewingId === req.id}
                    onClick={() => handleReview(req.id, "reject")}
                  >
                    Decline
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {loading ? (
        <div className="flex flex-col gap-16" aria-busy="true">
          <div className="grid grid-cols-1 gap-12 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-[108px] rounded-lg" />
            ))}
          </div>
          <div className="grid grid-cols-1 gap-16 lg:grid-cols-12">
            <Skeleton className="h-[260px] rounded-lg lg:col-span-7" />
            <Skeleton className="h-[260px] rounded-lg lg:col-span-5" />
          </div>
        </div>
      ) : isEmptyState ? (
        /* ── STATE A: New User / Quick Start ── */
        <div className="flex flex-col gap-20">
          <div className="grid grid-cols-1 gap-12 sm:grid-cols-2 lg:grid-cols-4">
            {quickStartCards.map((card) => {
              const Icon = card.icon;
              return (
                <Link
                  key={card.id}
                  to={card.href}
                  className="group flex flex-col justify-between gap-12 rounded-lg border border-line bg-field p-16 transition-colors hover:border-line-strong hover:bg-subtle/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus"
                >
                  <div className="flex items-start justify-between gap-8">
                    <div className="flex size-32 shrink-0 items-center justify-center rounded-md border border-line bg-subtle text-primary">
                      <Icon className="size-16" strokeWidth={1.75} />
                    </div>
                    {card.tag && (
                      <Badge variant="info" size="sm">
                        {card.tag}
                      </Badge>
                    )}
                  </div>
                  <div className="flex flex-col gap-4">
                    <span className="text-label-strong font-semibold text-primary group-hover:underline">
                      {card.title}
                    </span>
                    <span className="text-caption text-secondary leading-relaxed">
                      {card.description}
                    </span>
                  </div>
                </Link>
              );
            })}
          </div>

          {!checklistDismissed && checklistSteps.length > 0 && (
            <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-field">
              <div className="flex items-center justify-between gap-10 border-b border-line px-16 py-12">
                <div className="flex items-center gap-8">
                  <h2 className="text-label-strong font-semibold text-primary">Getting started</h2>
                  <Badge variant="secondary" size="sm">
                    {completedSteps}/{checklistSteps.length}
                  </Badge>
                </div>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Dismiss getting started checklist"
                  onClick={() => {
                    setChecklistDismissed(true);
                    setOnboardingDismissed(true);
                  }}
                >
                  <X className="size-14" />
                </Button>
              </div>
              <div className="divide-y divide-line">
                {checklistSteps.map((step) => (
                  <Link
                    key={step.id}
                    to={step.href}
                    className="flex items-center justify-between gap-12 px-16 py-10 transition-colors hover:bg-subtle/60"
                  >
                    <span className="flex items-center gap-10 text-label text-primary">
                      {step.done ? (
                        <CheckCircle2 className="size-16 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <Circle className="size-16 shrink-0 text-placeholder" />
                      )}
                      <span className={cn(step.done && "text-secondary line-through")}>
                        {step.label}
                      </span>
                    </span>
                    {!step.done && <ArrowRight className="size-14 shrink-0 text-placeholder" />}
                  </Link>
                ))}
              </div>
            </section>
          )}

          {directoryGroups.length > 0 && (
            <div className="grid grid-cols-1 gap-16 sm:grid-cols-3">
              {directoryGroups.map((group) => (
                <section
                  key={group.label}
                  className="flex flex-col gap-8 rounded-lg border border-line bg-field p-14"
                >
                  <h3 className="text-caption font-medium text-secondary">{group.label}</h3>
                  <div className="flex flex-col gap-2">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      return (
                        <Link
                          key={item.href}
                          to={item.href}
                          className="flex h-30 items-center justify-between rounded-md px-8 text-label text-primary transition-colors hover:bg-subtle"
                        >
                          <span className="flex items-center gap-8 truncate">
                            <Icon className="size-14 shrink-0 text-secondary" />
                            <span className="truncate">{item.label}</span>
                          </span>
                          <ArrowRight className="size-12 shrink-0 text-placeholder" />
                        </Link>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      ) : (
        /* ── STATE B: Returning Active User Overview ── */
        <div className="flex flex-col gap-20">
          {/* 4-Column Snapshot KPI Strip */}
          <div className="grid grid-cols-1 gap-12 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Databases & connections"
              value={data.counts.databases + data.counts.connections}
              hint={storageHint}
              href={`/databases/workbook${teamQs}`}
              icon={Database}
            />
            <StatCard
              label="API Client"
              value={data.counts.collections}
              hint={`${data.counts.requests} saved request${data.counts.requests === 1 ? "" : "s"} · ${data.counts.studioWorkspaces} studio`}
              href={`/api-client${teamQs}`}
              icon={Send}
            />
            <StatCard
              label="Runs & schedules"
              value={data.counts.loadtestRuns + data.counts.schedules}
              hint={`${data.counts.loadtestRuns} load run${data.counts.loadtestRuns === 1 ? "" : "s"} · ${data.counts.schedules} cron${data.counts.schedules === 1 ? "" : "s"}`}
              href={`/schedules${teamQs}`}
              icon={CalendarClock}
            />
            <StatCard
              label="Tunnels & downloads"
              value={data.counts.tunnelsTotal}
              hint={`${data.counts.tunnelsReady} ready · ${data.counts.activeDownloads} active dl${data.counts.tunnelsFailed > 0 ? ` · ${data.counts.tunnelsFailed} failed` : ""}`}
              href={`/tunnels${teamQs}`}
              warn={data.counts.tunnelsFailed > 0}
              icon={Route}
            />
          </div>

          {/* 7/5 Split Grid */}
          <div className="grid grid-cols-1 gap-16 lg:grid-cols-12">
            {/* Left: Continue Working */}
            <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-field lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-10 border-b border-line px-16 py-10">
                <h2 className="text-label-strong font-semibold text-primary">Continue working</h2>
                <Tabs value={recentTab} onValueChange={setRecentTab}>
                  <TabsList variant="default" className="h-28">
                    <TabsTrigger value="all" className="px-8 text-caption">
                      All
                    </TabsTrigger>
                    <TabsTrigger value="data" className="px-8 text-caption">
                      Data
                    </TabsTrigger>
                    <TabsTrigger value="api" className="px-8 text-caption">
                      API
                    </TabsTrigger>
                    <TabsTrigger value="automation" className="px-8 text-caption">
                      Ops
                    </TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>
              {filteredRecents.length === 0 ? (
                <div className="p-16">
                  <EmptyState
                    icon={<Layers />}
                    title="No recent items in this category"
                    description="Open any database, collection, table, or tool to see it here."
                    action={
                      <Button variant="outline" size="sm" onClick={() => setRecentTab("all")}>
                        Show all items
                      </Button>
                    }
                  />
                </div>
              ) : (
                <div className="divide-y divide-line">
                  {filteredRecents.map((item) => {
                    const Icon = KIND_ICON[item.kind];
                    return (
                      <Link
                        key={`${item.kind}:${item.id}`}
                        to={item.href}
                        className="flex items-center justify-between gap-12 px-16 py-10 transition-colors hover:bg-subtle/60"
                      >
                        <div className="flex min-w-0 items-center gap-10">
                          <div className="flex size-28 shrink-0 items-center justify-center rounded-md border border-line bg-subtle text-secondary">
                            <Icon className="size-14" strokeWidth={1.75} />
                          </div>
                          <div className="flex min-w-0 flex-col gap-1">
                            <span className="truncate text-label font-medium text-primary">
                              {item.title}
                            </span>
                            <span className="truncate text-caption text-secondary">
                              {item.subtitle}
                            </span>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-8">
                          {item.scope && (
                            <Badge variant="outline" size="sm" className="hidden sm:inline-flex">
                              {item.scope === "team" ? "Team" : "Private"}
                            </Badge>
                          )}
                          <span className="text-caption text-placeholder tabular-nums">
                            {formatRelative(item.updatedAt)}
                          </span>
                        </div>
                      </Link>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Right: Activity & System Pulse + Admin Pulse */}
            <div className="flex flex-col gap-16 lg:col-span-5">
              <section className="flex flex-col overflow-hidden rounded-lg border border-line bg-field">
                <div className="flex items-center justify-between gap-8 border-b border-line px-16 py-12">
                  <div className="flex items-center gap-8">
                    <Activity className="size-15 text-secondary" />
                    <h2 className="text-label-strong font-semibold text-primary">
                      Activity &amp; pulse
                    </h2>
                  </div>
                  <span className="text-caption text-secondary tabular-nums">
                    {data.pulse.length} recent
                  </span>
                </div>
                {data.pulse.length === 0 ? (
                  <div className="p-16">
                    <p className="text-caption text-secondary">
                      No recent API requests, load test runs, or scheduled executions yet.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-line">
                    {data.pulse.map((item) => (
                      <PulseRow key={item.id} item={item} />
                    ))}
                  </div>
                )}
              </section>

              {isAdmin && data.adminOverview && (
                <section className="flex flex-col gap-12 rounded-lg border border-line bg-field p-16">
                  <div className="flex items-center justify-between gap-8">
                    <div className="flex items-center gap-8">
                      <Shield className="size-15 text-primary" />
                      <h2 className="text-label-strong font-semibold text-primary">
                        Platform admin
                      </h2>
                    </div>
                    <Link
                      to="/admin"
                      className="inline-flex items-center gap-4 text-caption font-medium text-secondary hover:text-primary"
                    >
                      Console <ArrowRight className="size-12" />
                    </Link>
                  </div>
                  <div className="grid grid-cols-3 gap-8">
                    <div className="rounded-md border border-line bg-subtle/40 px-10 py-8">
                      <span className="block text-caption text-secondary">Users</span>
                      <span className="text-label-strong font-semibold text-primary tabular-nums">
                        {data.adminOverview.activeUsers}
                      </span>
                    </div>
                    <div className="rounded-md border border-line bg-subtle/40 px-10 py-8">
                      <span className="block text-caption text-secondary">Sessions</span>
                      <span className="text-label-strong font-semibold text-primary tabular-nums">
                        {data.adminOverview.activeSessions}
                      </span>
                    </div>
                    <div className="rounded-md border border-line bg-subtle/40 px-10 py-8">
                      <span className="block text-caption text-secondary">Auth fail</span>
                      <span
                        className={cn(
                          "text-label-strong font-semibold tabular-nums",
                          data.adminOverview.failedAuthLastDay >= 5
                            ? "text-line-error"
                            : "text-primary",
                        )}
                      >
                        {data.adminOverview.failedAuthLastDay}
                      </span>
                    </div>
                  </div>
                </section>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Footer Quick Shortcuts */}
      <div className="flex flex-wrap items-center justify-between gap-12 border-t border-line pt-14 text-caption text-secondary">
        <div className="flex flex-wrap items-center gap-16">
          <button
            type="button"
            onClick={() => shell?.openSearch()}
            className="inline-flex cursor-pointer items-center gap-6 hover:text-primary"
          >
            <Kbd>{modKey}K</Kbd>
            <span>Command palette</span>
          </button>
          <span className="inline-flex items-center gap-6">
            <Kbd>{modKey}B</Kbd>
            <span>Toggle sidebar</span>
          </span>
          <button
            type="button"
            onClick={() => shell?.openAssistant()}
            className="inline-flex cursor-pointer items-center gap-6 hover:text-primary"
          >
            <Kbd>{modKey}J</Kbd>
            <span>AI assistant</span>
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-8">
          <Button variant="ghost" size="xs" onClick={() => void navigate({ to: "/settings" })}>
            <Sparkles className="size-13" /> Settings
          </Button>
          {!userData?.team && (
            <Button variant="outline" size="xs" onClick={() => void navigate({ to: "/teams/new" })}>
              <KeyRound className="size-13" /> Create a team
            </Button>
          )}
          {isAdmin && (
            <Button variant="outline" size="xs" onClick={() => void navigate({ to: "/admin" })}>
              <Shield className="size-13" /> Admin console
            </Button>
          )}
          {data.totalArtifacts > 0 && completedSteps < checklistSteps.length && (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => {
                setChecklistDismissed(false);
                setOnboardingDismissed(false);
                setShowQuickStart(true);
              }}
            >
              <Check className="size-13" /> Checklist ({completedSteps}/{checklistSteps.length})
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

export function WorkspaceScreen() {
  const search = useSearch({ strict: false }) as { team?: string };
  const activeTeamId = typeof search.team === "string" ? search.team : null;

  const topBarCenter = (
    <div className="flex min-w-0 items-baseline gap-8">
      <h1 className="truncate text-label-strong font-semibold tracking-[-0.01em] text-primary">
        Home
      </h1>
      <p className="hidden truncate text-caption text-secondary md:block">
        Workspace overview, recent work, and quick actions.
      </p>
    </div>
  );

  return (
    <AppLayout wide activeTeamId={activeTeamId} topBarCenter={topBarCenter}>
      <WorkspaceBody activeTeamId={activeTeamId} />
    </AppLayout>
  );
}
