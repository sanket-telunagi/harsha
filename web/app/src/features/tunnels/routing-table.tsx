import { Link } from "@tanstack/react-router";
import {
  columnSizingFeature,
  columnVisibilityFeature,
  tableFeatures,
  useTable,
  type ColumnDef,
} from "@tanstack/react-table";
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Layers,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Shield,
  SlidersHorizontal,
  Square,
  Users,
  X,
} from "lucide-react";
import * as React from "react";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { UiSdkModal } from "@/components/ui-sdk/dialog";
import {
  UiSdkSelect,
  UiSdkSelectContent,
  UiSdkSelectItem,
  UiSdkSelectTrigger,
  UiSdkSelectValue,
} from "@/components/ui-sdk/select";
import {
  type ConnectionCheckResponse,
  errorText,
  type ManagedTarget,
  PROTOCOL_LABEL,
  type Tunnel,
  type TunnelsResponse,
  tunnelsApi,
} from "./api";
import { Action, EmptyState, StateBadge } from "./controls";
import { HopChainView } from "./hop-chain-view";
import { AccessDialog } from "./target-editor";
import {
  appendRttSample,
  getRttSparklinePoints,
  getRttSummary,
  RTT_HISTORY_LIMIT,
} from "./rtt-history";

const routingTableFeatures = tableFeatures({
  columnSizingFeature,
  columnVisibilityFeature,
});

const routingColumns = [
  { id: "tunnel", header: "Tunnel & State", accessorFn: (tunnel: Tunnel) => tunnel.name },
  { id: "hops", header: "SSH Hop Chain", accessorFn: (tunnel: Tunnel) => tunnel.hops.length },
  { id: "targets", header: "Reachable Targets", accessorFn: (tunnel: Tunnel) => tunnel.targets.length },
  {
    id: "pool",
    header: "Connection Pool",
    accessorFn: (tunnel: Tunnel) => tunnel.status.connections,
  },
  { id: "rtt", header: "Channel-open latency", accessorFn: (tunnel: Tunnel) => tunnel.id },
  { id: "actions", header: "Actions", accessorFn: (tunnel: Tunnel) => tunnel.id },
] satisfies ColumnDef<typeof routingTableFeatures, Tunnel>[];

const DEFAULT_PROBE_INTERVAL_SECONDS = 2;
const DEFAULT_HOP_PROBE_INTERVAL_SECONDS = 5;
const MAX_PROBE_INTERVAL_SECONDS = 60;

type ProbeSource = "target" | "hop";

interface ProbeSettings {
  source: ProbeSource;
  targetId: string;
  hopPosition: number;
  intervalSeconds: number;
  maxSamples: number;
}

function defaultProbeSettings(tunnel: Tunnel): ProbeSettings {
  const enabledTargets = tunnel.targets.filter((target) => target.enabled);
  const source: ProbeSource = enabledTargets.length > 0 ? "target" : "hop";
  return {
    source,
    targetId: enabledTargets[0]?.id ?? "",
    hopPosition: tunnel.hops[0]?.position ?? 0,
    intervalSeconds:
      source === "hop" ? DEFAULT_HOP_PROBE_INTERVAL_SECONDS : DEFAULT_PROBE_INTERVAL_SECONDS,
    maxSamples: RTT_HISTORY_LIMIT,
  };
}

interface ActiveMonitor {
  tunnelId: string;
  sampleKey: string;
  measurementLabel: string;
  sampleCount: number;
  maxSamples: number;
  stopping: boolean;
}

interface MonitorRun {
  id: number;
  tunnelId: string;
  source: ProbeSource;
  targetId?: string;
  hopPosition?: number;
  sampleKey: string;
  measurementLabel: string;
  sampleCount: number;
  cancelled: boolean;
  inFlight: boolean;
  timer: number | null;
  resumeTimer: (() => void) | null;
}

function RttSparkline({ label, samples }: { label: string; samples: number[] }) {
  const latest = samples[samples.length - 1];
  if (latest === undefined) {
    return (
      <div className="flex h-40 items-center text-caption text-secondary">
        Start a monitor to collect latency samples
      </div>
    );
  }

  const summary = getRttSummary(samples);
  const points = getRttSparklinePoints(samples, 160, 40);
  const latestPoint = points.split(" ").at(-1)?.split(",");
  const chartId = React.useId().replaceAll(":", "");
  const latencyTone =
    latest < 100
      ? "text-emerald-600 dark:text-emerald-400"
      : latest < 300
        ? "text-amber-600 dark:text-amber-400"
        : "text-rose-600 dark:text-rose-400";

  return (
    <div className="flex min-w-[220px] flex-col gap-5">
      <div className="flex items-center gap-10">
        <svg
          viewBox="0 0 160 40"
          role="img"
          aria-label={`${label} latency: current ${latest} milliseconds, ${samples.length} samples`}
          className={`h-40 w-132 shrink-0 overflow-visible ${latencyTone}`}
        >
          <defs>
            <linearGradient id={`latency-${chartId}`} x1="0" x2="1" y1="0" y2="0">
              <stop offset="0%" stopColor="#10b981" />
              <stop offset="50%" stopColor="#f59e0b" />
              <stop offset="100%" stopColor="#f43f5e" />
            </linearGradient>
          </defs>
          {samples.length > 1 ? (
            <polyline
              fill="none"
              stroke={`url(#latency-${chartId})`}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="2.5"
              points={points}
            />
          ) : (
            <circle cx="80" cy="20" r="3" fill="currentColor" />
          )}
          {samples.length > 1 && latestPoint && (
            <circle cx={latestPoint[0]} cy={latestPoint[1]} r="3" fill="currentColor" />
          )}
        </svg>
        <span className="flex flex-col whitespace-nowrap">
          <span className={`font-mono text-label-strong tabular-nums ${latencyTone}`}>
            {latest} ms
          </span>
          <span className="font-mono text-[11px] text-secondary">{samples.length} samples</span>
        </span>
      </div>
      <div className="grid grid-cols-3 gap-4 border-t border-border/50 pt-4">
        {[
          { title: "Current", value: summary.current },
          { title: "Avg", value: summary.average },
          { title: "Expected (P95)", value: summary.expectedP95 },
        ].map(({ title, value }) => (
          <div key={title} className="flex min-w-0 flex-col">
            <span className="truncate text-[11px] text-secondary">{title}</span>
            <span className="font-mono text-[11px] font-medium tabular-nums text-primary">
              {value === null ? "—" : `${Math.round(value)} ms`}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function RoutingTable({
  data,
  onChanged,
  onAddTunnel,
  onManageTunnel,
  onAddTarget,
}: {
  data: TunnelsResponse;
  onChanged: () => void;
  onAddTunnel: () => void;
  onManageTunnel: (tunnel: Tunnel) => void;
  onAddTarget: (tunnel: Tunnel) => void;
}) {
  const [filter, setFilter] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [checkResults, setCheckResults] = useState<Record<string, ConnectionCheckResponse>>({});
  const [checkErrors, setCheckErrors] = useState<Record<string, string>>({});
  const [probeSettings, setProbeSettings] = useState<Record<string, ProbeSettings>>({});
  const [settingsTunnel, setSettingsTunnel] = useState<Tunnel | null>(null);
  const [activeMonitor, setActiveMonitor] = useState<ActiveMonitor | null>(null);
  const [rttHistory, setRttHistory] = useState<Record<string, number[]>>({});
  const [rttErrors, setRttErrors] = useState<Record<string, string>>({});
  const [shareTarget, setShareTarget] = useState<{ tunnel: Tunnel; target: ManagedTarget } | null>(
    null,
  );
  const monitorRef = useRef<MonitorRun | null>(null);
  const monitorIdRef = useRef(0);
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const run = monitorRef.current;
      if (!run) return;
      run.cancelled = true;
      const timer = run.timer;
      if (timer !== null) {
        window.clearTimeout(timer);
        run.timer = null;
        run.resumeTimer?.();
        run.resumeTimer = null;
      }
    };
  }, []);

  const filtered = React.useMemo(() => {
    if (!filter.trim()) return data.tunnels;
    const q = filter.toLowerCase();
    return data.tunnels.filter(
      (tunnel) =>
        tunnel.name.toLowerCase().includes(q) ||
        tunnel.description.toLowerCase().includes(q) ||
        Boolean(tunnel.ownerTeamName?.toLowerCase().includes(q)) ||
        tunnel.hops.some(
          (hop) => hop.host.toLowerCase().includes(q) || hop.username.toLowerCase().includes(q),
        ) ||
        tunnel.targets.some(
          (target) =>
            target.name.toLowerCase().includes(q) ||
            target.targetHost.toLowerCase().includes(q),
        ),
    );
  }, [data.tunnels, filter]);

  const table = useTable<typeof routingTableFeatures, Tunnel>({
    features: routingTableFeatures,
    columns: routingColumns,
    data: filtered,
    getRowId: (tunnel) => tunnel.id,
  });

  const getSettings = (tunnel: Tunnel): ProbeSettings => {
    const defaults = defaultProbeSettings(tunnel);
    const saved = probeSettings[tunnel.id] ?? defaults;
    const enabledTargets = tunnel.targets.filter((target) => target.enabled);
    const source: ProbeSource =
      saved.source === "target" && enabledTargets.length === 0 ? "hop" : saved.source;
    const selectedHopExists = tunnel.hops.some((hop) => hop.position === saved.hopPosition);
    return {
      source,
      targetId: enabledTargets.some((target) => target.id === saved.targetId)
        ? saved.targetId
        : (enabledTargets[0]?.id ?? ""),
      hopPosition: selectedHopExists ? saved.hopPosition : (tunnel.hops[0]?.position ?? 0),
      intervalSeconds: Math.min(
        MAX_PROBE_INTERVAL_SECONDS,
        Math.max(
          source === "hop" ? DEFAULT_HOP_PROBE_INTERVAL_SECONDS : 1,
          Math.floor(saved.intervalSeconds),
        ),
      ),
      maxSamples: Math.min(RTT_HISTORY_LIMIT, Math.max(1, Math.floor(saved.maxSamples))),
    };
  };

  const openProbeSettings = (tunnel: Tunnel) => {
    setProbeSettings((previous) => {
      if (previous[tunnel.id]) return previous;
      return { ...previous, [tunnel.id]: defaultProbeSettings(tunnel) };
    });
    setSettingsTunnel(tunnel);
  };

  const updateProbeSettings = (tunnel: Tunnel, patch: Partial<ProbeSettings>) => {
    setProbeSettings((previous) => {
      const current = previous[tunnel.id] ?? defaultProbeSettings(tunnel);
      const next = { ...current, ...patch };
      if (patch.source === "hop" && current.source !== "hop") {
        next.intervalSeconds = Math.max(
          DEFAULT_HOP_PROBE_INTERVAL_SECONDS,
          next.intervalSeconds,
        );
      }
      return { ...previous, [tunnel.id]: next };
    });
  };

  const startMonitor = (tunnel: Tunnel) => {
    if (monitorRef.current) return;

    const settings = getSettings(tunnel);
    const target = tunnel.targets.find(
      (candidate) => candidate.enabled && candidate.id === settings.targetId,
    );
    const hop = tunnel.hops.find((candidate) => candidate.position === settings.hopPosition);
    if ((settings.source === "target" && !target) || (settings.source === "hop" && !hop)) {
      setRttErrors((previous) => ({
        ...previous,
        [tunnel.id]:
          settings.source === "target"
            ? "Choose an enabled target in monitor settings first."
            : "Choose an SSH hop in monitor settings first.",
      }));
      return;
    }

    const sampleKey =
      settings.source === "target"
        ? `target:${target?.id}`
        : `hop:${tunnel.id}:${settings.hopPosition}`;
    const measurementLabel =
      settings.source === "target"
        ? target?.name ?? "Target"
        : `SSH route to hop ${settings.hopPosition}: ${hop?.host ?? "SSH hop"}`;
    const run: MonitorRun = {
      id: ++monitorIdRef.current,
      tunnelId: tunnel.id,
      source: settings.source,
      targetId: target?.id,
      hopPosition: settings.source === "hop" ? settings.hopPosition : undefined,
      sampleKey,
      measurementLabel,
      sampleCount: 0,
      cancelled: false,
      inFlight: false,
      timer: null,
      resumeTimer: null,
    };
    monitorRef.current = run;
    setActiveMonitor({
      tunnelId: tunnel.id,
      sampleKey,
      measurementLabel,
      sampleCount: 0,
      maxSamples: settings.maxSamples,
      stopping: false,
    });
    setRttHistory((previous) => ({ ...previous, [sampleKey]: [] }));
    setRttErrors((previous) => {
      const next = { ...previous };
      delete next[tunnel.id];
      return next;
    });
    void runMonitor(run, settings);
  };

  const runMonitor = async (run: MonitorRun, settings: ProbeSettings) => {
    try {
      while (!run.cancelled && run.sampleCount < settings.maxSamples) {
        run.inFlight = true;
        let sampleMs: number | null = null;
        let failureMessage: string | null = null;
        try {
          if (run.source === "target") {
            const result = await tunnelsApi.probe(run.targetId ?? "");
            sampleMs = result.channelOpenMs;
            if (!result.ok || sampleMs === null) {
              failureMessage = result.message ?? "The target could not be reached.";
            }
          } else {
            const result = await tunnelsApi.checkStored(run.tunnelId, {
              hopPosition: run.hopPosition,
            });
            const hopResult = result.hops.find(
              (candidate) => candidate.position === run.hopPosition,
            );
            sampleMs =
              hopResult?.status === "ok"
                ? result.hops.reduce(
                    (total, candidate) => total + (candidate.connectionMs ?? 0),
                    0,
                  )
                : null;
            if (!result.ok || hopResult?.status !== "ok" || sampleMs === null) {
              failureMessage =
                hopResult?.message ?? "The selected SSH hop could not be reached.";
            }
          }
        } catch (err) {
          if (!run.cancelled) {
            setRttErrors((previous) => ({
              ...previous,
              [run.tunnelId]: errorText(err, "Live monitor failed."),
            }));
          }
          break;
        } finally {
          run.inFlight = false;
        }

        if (run.cancelled) break;
        if (sampleMs === null) {
          setRttErrors((previous) => ({
            ...previous,
            [run.tunnelId]: failureMessage ?? "The selected endpoint could not be reached.",
          }));
          break;
        }

        run.sampleCount += 1;
        setRttHistory((previous) => ({
          ...previous,
          [run.sampleKey]: appendRttSample(
            previous[run.sampleKey] ?? [],
            sampleMs,
            settings.maxSamples,
          ),
        }));
        setActiveMonitor((previous) =>
          previous?.tunnelId === run.tunnelId
            ? { ...previous, sampleCount: run.sampleCount }
            : previous,
        );

        if (run.sampleCount >= settings.maxSamples || run.cancelled) break;
        await new Promise<void>((resolve) => {
          run.resumeTimer = resolve;
          run.timer = window.setTimeout(() => {
            run.timer = null;
            run.resumeTimer = null;
            resolve();
          }, settings.intervalSeconds * 1000);
        });
      }
    } finally {
      if (monitorRef.current === run) {
        monitorRef.current = null;
        if (mountedRef.current) setActiveMonitor(null);
      }
    }
  };

  const stopMonitor = () => {
    const run = monitorRef.current;
    if (!run) return;
    run.cancelled = true;
    const timer = run.timer;
    if (timer !== null) {
      window.clearTimeout(timer);
      run.timer = null;
      run.resumeTimer?.();
      run.resumeTimer = null;
    }
    if (!run.inFlight) {
      monitorRef.current = null;
      setActiveMonitor(null);
    } else {
      setActiveMonitor((previous) =>
        previous ? { ...previous, stopping: true } : previous,
      );
    }
  };

  const checkTunnel = async (tunnelId: string) => {
    setCheckingId(tunnelId);
    setCheckErrors((prev) => {
      const next = { ...prev };
      delete next[tunnelId];
      return next;
    });
    try {
      const res = await tunnelsApi.checkStored(tunnelId);
      setCheckResults((prev) => ({ ...prev, [tunnelId]: res }));
      onChanged();
    } catch (err) {
      setCheckErrors((prev) => ({
        ...prev,
        [tunnelId]: errorText(err, "Connection check failed"),
      }));
    } finally {
      setCheckingId(null);
    }
  };

  const toggleExpand = (id: string) => {
    setExpandedId((curr) => (curr === id ? null : id));
  };

  return (
    <div className="flex min-w-0 flex-col gap-10">
      <div className="flex flex-wrap items-center justify-between gap-8">
        <div className="relative min-w-[220px] max-w-md flex-1">
          <Search
            aria-hidden="true"
            className="absolute left-10 top-1/2 size-14 -translate-y-1/2 text-secondary"
          />
          <Input
            aria-label="Filter tunnels, routes, or targets"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter tunnels, routes, or targets"
            className="h-32 pl-30"
          />
        </div>
        <div className="flex items-center gap-8 text-caption text-secondary">
          <span>{filtered.length} {filtered.length === 1 ? "route" : "routes"}</span>
          <Button variant="ghost" size="sm" onClick={onChanged} aria-label="Refresh routes">
            <RefreshCw aria-hidden="true" className="size-13" />
            Refresh
          </Button>
        </div>
      </div>

      {data.tunnels.length === 0 ? (
        <EmptyState title="No tunnels configured">
          <p className="mb-14">
            Connect through an SSH jump host to reach internal databases and private web services in
            other networks.
          </p>
          <Action tone="primary" onPress={onAddTunnel}>
            <Plus aria-hidden="true" className="size-14" /> Set up your first tunnel
          </Action>
        </EmptyState>
      ) : (
        <Table
          containerProps={{
            role: "region",
            tabIndex: 0,
            "aria-labelledby": "tunnel-routing-caption",
            className:
              "max-h-[min(72dvh,780px)] rounded-xl border border-border/80 bg-card shadow-sm",
          }}
          className="min-w-[900px] border-collapse"
        >
          <caption id="tunnel-routing-caption" className="sr-only">
            Tunnel routes and live latency monitors
          </caption>
            <TableHeader className="sticky top-0 z-10 bg-subtle border-b border-line">
              <TableRow className="border-b border-border/80 hover:bg-transparent">
                <TableHead scope="col" className="h-34 w-36 px-8 py-6">
                  <span className="sr-only">Details</span>
                </TableHead>
                <TableHead
                  scope="col"
                  className="h-34 px-10 py-6 text-[11px] font-medium text-secondary"
                >
                  Tunnel
                </TableHead>
                <TableHead
                  scope="col"
                  className="h-34 px-10 py-6 text-[11px] font-medium text-secondary"
                >
                  Route
                </TableHead>
                <TableHead
                  scope="col"
                  className="h-34 px-10 py-6 text-[11px] font-medium text-secondary"
                >
                  Targets
                </TableHead>
                <TableHead
                  scope="col"
                  className="h-34 px-10 py-6 text-[11px] font-medium text-secondary"
                >
                  Capacity
                </TableHead>
                <TableHead
                  scope="col"
                  className="h-34 px-10 py-6 text-[11px] font-medium text-secondary"
                >
                  Live latency
                </TableHead>
                <TableHead
                  scope="col"
                  className="h-34 px-10 py-6 text-right text-[11px] font-medium text-secondary"
                >
                  Manage
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {table.getRowModel().rows.map((tableRow) => {
                const tunnel = tableRow.original;
                const isExpanded = expandedId === tunnel.id;
                const status = tunnel.status;
                const checkRes = checkResults[tunnel.id];
                const checkErr = checkErrors[tunnel.id];
                const isChecking = checkingId === tunnel.id;
                const tunnelProbeSettings = getSettings(tunnel);
                const isMonitoring = activeMonitor?.tunnelId === tunnel.id;
                const selectedTarget = tunnel.targets.find(
                  (target) =>
                    target.enabled && target.id === tunnelProbeSettings.targetId,
                );
                const selectedHop = tunnel.hops.find(
                  (hop) => hop.position === tunnelProbeSettings.hopPosition,
                );
                const selectedSampleKey =
                  tunnelProbeSettings.source === "target"
                    ? `target:${selectedTarget?.id}`
                    : `hop:${tunnel.id}:${tunnelProbeSettings.hopPosition}`;
                const sampleKey = isMonitoring
                  ? activeMonitor.sampleKey
                  : selectedSampleKey;
                const measurementLabel = isMonitoring
                  ? activeMonitor.measurementLabel
                  : tunnelProbeSettings.source === "target"
                    ? selectedTarget?.name ?? "Target"
                    : selectedHop
                      ? `SSH route to hop ${selectedHop.position}: ${selectedHop.host}`
                      : "SSH hop";
                const hasSelectedEndpoint =
                  tunnelProbeSettings.source === "target"
                    ? selectedTarget !== undefined
                    : selectedHop !== undefined;
                const rttSamples = rttHistory[sampleKey] ?? [];
                const rttError = rttErrors[tunnel.id];

                return (
                  <React.Fragment key={tableRow.id}>
                    <TableRow
                      className={`group cursor-pointer border-b border-border/70 transition-colors duration-150 ease-out hover:bg-accent/35 motion-reduce:transition-none ${
                        activeMonitor?.tunnelId === tunnel.id
                          ? "bg-emerald-500/[0.04]"
                          : ""
                      }`}
                      onClick={() => toggleExpand(tunnel.id)}
                    >
                      {/* Expand Chevron */}
                      <TableCell
                        className="w-36 pr-0"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleExpand(tunnel.id);
                        }}
                      >
                        <button
                          type="button"
                          aria-label={`${isExpanded ? "Collapse" : "Expand"} ${tunnel.name} details`}
                          aria-expanded={isExpanded}
                          className="flex size-24 items-center justify-center rounded text-secondary transition-transform group-hover:text-primary"
                        >
                          {isExpanded ? (
                            <ChevronDown className="size-16" />
                          ) : (
                            <ChevronRight className="size-16" />
                          )}
                        </button>
                      </TableCell>

                      {/* Tunnel & State */}
                      <TableCell className="min-w-[170px] font-medium">
                        <div className="flex flex-col gap-4">
                          <div className="flex items-center gap-8">
                            <span className="font-semibold text-primary">{tunnel.name}</span>
                            <StateBadge state={status.state} />
                          </div>
                          <span className="text-[11px] text-secondary">
                            {tunnel.keepWarm ? "Warm connection" : "On-demand connection"}
                          </span>
                        </div>
                      </TableCell>

                      {/* Hop Chain */}
                      <TableCell>
                        <HopChainView hops={tunnel.hops} interactive={false} />
                      </TableCell>

                      {/* Reachable Targets */}
                      <TableCell className="max-w-[230px]">
                        <div className="flex flex-wrap items-center gap-6">
                          {tunnel.targets.length === 0 ? (
                            <span className="text-caption text-secondary italic">
                              No targets yet
                            </span>
                          ) : (
                            tunnel.targets.slice(0, 2).map((tgt) => (
                              <Badge
                                key={tgt.id}
                                variant={
                                  tgt.protocol === "http" || tgt.protocol === "https"
                                    ? "cyan"
                                    : tgt.protocol === "tcp"
                                      ? "sage"
                                      : "amber"
                                }
                                className="max-w-full truncate font-mono text-[11px]"
                              >
                                {tgt.name}
                              </Badge>
                            ))
                          )}
                          {tunnel.targets.length > 2 && (
                            <Badge variant="outline" className="text-[11px]">
                              +{tunnel.targets.length - 2} more
                            </Badge>
                          )}
                        </div>
                      </TableCell>

                      {/* Connection Pool */}
                      <TableCell>
                        <div className="flex min-w-[110px] flex-col gap-5">
                          <span className="flex items-center gap-5 font-mono text-caption text-primary">
                            <Layers aria-hidden="true" className="size-12 text-cyan-600" />
                            {status.connections}/{tunnel.maxConnections} conns
                          </span>
                          <span className="font-mono text-[11px] text-secondary">
                            {status.channels} channels · {status.leases} leases
                          </span>
                        </div>
                      </TableCell>

                      {/* Channel RTT */}
                      <TableCell
                        className="min-w-[260px]"
                        onClick={(event) => event.stopPropagation()}
                      >
                        {hasSelectedEndpoint || isMonitoring ? (
                          <div className="flex flex-col gap-3">
                            <RttSparkline label={measurementLabel} samples={rttSamples} />
                            <span className="flex items-center gap-5 text-[11px] text-secondary">
                              <span
                                className={`size-6 rounded-full ${
                                  isMonitoring && !activeMonitor.stopping
                                    ? "motion-safe:animate-pulse motion-reduce:animate-none bg-emerald-500"
                                    : "bg-slate-400"
                                }`}
                              />
                              <span className="max-w-[200px] truncate">{measurementLabel}</span>
                              {isMonitoring && (
                                <span className="font-mono tabular-nums">
                                  {activeMonitor.sampleCount}/{activeMonitor.maxSamples}
                                  {activeMonitor.stopping ? " · stopping" : " · live"}
                                </span>
                              )}
                            </span>
                            {rttError && (
                              <span role="alert" className="max-w-180 text-[11px] text-error">
                                {rttError}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-caption text-secondary">
                            Add a target or configure an SSH hop
                          </span>
                        )}
                      </TableCell>

                      {/* Actions */}
                      <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-6">
                          <Button
                            size="sm"
                            variant={isMonitoring ? "destructive" : "run"}
                            disabled={
                              (activeMonitor !== null && !isMonitoring) ||
                              (!isMonitoring && !hasSelectedEndpoint) ||
                              activeMonitor?.stopping
                            }
                            onClick={() => (isMonitoring ? stopMonitor() : startMonitor(tunnel))}
                            aria-label={
                              isMonitoring
                                ? `Stop live monitor for ${tunnel.name}`
                                : `Start live monitor for ${tunnel.name}`
                            }
                          >
                            {isMonitoring ? (
                              <>
                                <Square aria-hidden="true" className="size-12 fill-current" />
                                {activeMonitor.stopping ? "Stopping…" : "Stop"}
                              </>
                            ) : (
                              <>
                                <Activity aria-hidden="true" className="size-14" />
                                Start live monitor
                              </>
                            )}
                          </Button>
                          <Button
                            variant="outline"
                            size="icon-sm"
                            aria-label={`Configure live monitor for ${tunnel.name}`}
                            title="Monitor settings"
                            onClick={() => openProbeSettings(tunnel)}
                          >
                            <SlidersHorizontal aria-hidden="true" />
                          </Button>
                          <Action small tone="secondary" onPress={() => onManageTunnel(tunnel)}>
                            <Settings className="size-13" /> Manage
                          </Action>
                        </div>
                      </TableCell>
                    </TableRow>

                    {/* Expanded Detail Row */}
                    {isExpanded && (
                      <TableRow className="border-b border-border/70 bg-muted/20 hover:bg-muted/20">
                        <TableCell colSpan={7} className="p-0">
                          <div className="flex w-full min-w-0 flex-col divide-y divide-border/70">
                            {/* Probe result or error alert if any */}
                            <div className="flex flex-wrap items-center justify-between gap-8 px-16 py-10">
                              <p className="text-caption text-secondary">
                                Target mode measures channel-open latency. Hop mode measures
                                authenticated SSH connection setup for the selected hop, not ICMP
                                round-trip time.
                              </p>
                              <Action
                                small
                                tone="ghost"
                                disabled={isChecking}
                                onPress={() => void checkTunnel(tunnel.id)}
                              >
                                <Shield className="size-13" />
                                {isChecking ? "Verifying…" : "Verify SSH route"}
                              </Action>
                            </div>
                            {checkErr && (
                              <div className="mx-16 my-8 border-l-2 border-error bg-error/5 px-10 py-8 text-caption text-error">
                                {checkErr}
                              </div>
                            )}
                            {checkRes && (
                              <div className="flex flex-wrap items-center gap-12 border-l-2 border-emerald-500 bg-emerald-500/5 px-16 py-10 text-caption text-emerald-800 dark:text-emerald-300">
                                <CheckCircle2 className="size-15 shrink-0" />
                                <span>
                                  Hop chain verified successfully.
                                  {checkRes.target
                                    ? ` Reached test target in ${checkRes.target.channelOpenMs ?? 0} ms.`
                                    : " All SSH jump hosts authenticated and ready."}
                                </span>
                              </div>
                            )}

                            {/* Hop Details */}
                            <section className="min-w-0 px-16 py-12">
                              <h4 className="mb-8 text-label-strong text-primary">
                                SSH Jump Host Routing Details
                              </h4>
                              <div className="flex w-full min-w-0 flex-col divide-y divide-border/60 md:flex-row md:divide-x md:divide-y-0">
                                {tunnel.hops.map((hop) => (
                                  <div
                                    key={hop.position}
                                    className="flex min-w-0 flex-1 flex-col justify-center gap-4 py-8 md:px-12 md:first:pl-0 md:last:pr-0"
                                  >
                                    <div className="flex items-center justify-between">
                                      <span className="font-semibold text-primary">
                                        Hop {hop.position}
                                      </span>
                                      <Badge variant="outline" className="text-[11px]">
                                        {hop.authMethod}
                                      </Badge>
                                    </div>
                                    <span className="truncate font-mono text-caption text-primary">
                                      {hop.username}@{hop.host}:{hop.port}
                                    </span>
                                    <span className="truncate text-[11px] text-secondary">
                                      Host key:{" "}
                                      {hop.hostKeyFingerprint
                                        ? hop.hostKeyFingerprint.slice(0, 24) + "…"
                                        : "Approved"}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </section>

                            {/* Reachable Targets List */}
                            <section className="min-w-0 px-16 py-12">
                              <div className="mb-8 flex flex-wrap items-center justify-between gap-8">
                                <h4 className="text-label-strong text-primary">
                                  Reachable Targets behind this Jump Host Network (
                                  {tunnel.targets.length})
                                </h4>
                                <Action small tone="primary" onPress={() => onAddTarget(tunnel)}>
                                  <Plus className="size-13" /> Add Target URL
                                </Action>
                              </div>

                              {tunnel.targets.length === 0 ? (
                                <p className="border-t border-border/60 py-10 text-caption text-secondary">
                                  No internal targets mapped yet. Add a target URL or database host
                                  reachable from this jump host.
                                </p>
                              ) : (
                                <div className="w-full divide-y divide-border/60 border-y border-border/60">
                                  {tunnel.targets.map((tgt) => (
                                    <div
                                      key={tgt.id}
                                      className="flex flex-wrap items-center justify-between gap-x-16 gap-y-8 py-10"
                                    >
                                      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-8 gap-y-4">
                                        <span className="font-semibold text-primary">{tgt.name}</span>
                                        {tgt.environment && (
                                          <Badge variant="outline">{tgt.environment}</Badge>
                                        )}
                                        <Badge variant="secondary">
                                          {PROTOCOL_LABEL[tgt.protocol]}
                                        </Badge>
                                        <span className="truncate font-mono text-caption text-secondary">
                                          {tgt.targetHost}:{tgt.targetPort}
                                          {tgt.databaseName ? ` / ${tgt.databaseName}` : ""}
                                        </span>
                                        {tgt.description && (
                                          <span className="min-w-0 truncate text-caption text-secondary">
                                            {tgt.description}
                                          </span>
                                        )}
                                        <span className="text-[11px] text-secondary">
                                          {tgt.requestPolicy} · {tgt.shareCount} shares
                                        </span>
                                      </div>
                                      <div className="flex shrink-0 items-center gap-10">
                                        {(tgt.protocol === "http" || tgt.protocol === "https") && (
                                          <Link
                                            to="/databases/workbook"
                                            className="font-medium text-action hover:underline"
                                          >
                                            Query in Workbook →
                                          </Link>
                                        )}
                                        <Action
                                          small
                                          tone="secondary"
                                          onPress={() => setShareTarget({ tunnel, target: tgt })}
                                        >
                                          <Users className="size-13" /> Share
                                        </Action>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </section>
                          </div>
                        </TableCell>
                      </TableRow>
                    )}
                  </React.Fragment>
                );
              })}
            </TableBody>
        </Table>
      )}

      {shareTarget && (
        <AccessDialog
          tunnel={shareTarget.tunnel}
          target={
            shareTarget.tunnel.targets.find((t) => t.id === shareTarget.target.id) ??
            shareTarget.target
          }
          teams={data.teams}
          onClose={() => setShareTarget(null)}
          onChanged={onChanged}
        />
      )}

      {settingsTunnel && (
        <ProbeSettingsDialog
          tunnel={settingsTunnel}
          settings={getSettings(settingsTunnel)}
          onSettingsChange={(patch) => updateProbeSettings(settingsTunnel, patch)}
          onClose={() => setSettingsTunnel(null)}
        />
      )}
    </div>
  );
}

function ProbeSettingsDialog({
  tunnel,
  settings,
  onSettingsChange,
  onClose,
}: {
  tunnel: Tunnel;
  settings: ProbeSettings;
  onSettingsChange: (patch: Partial<ProbeSettings>) => void;
  onClose: () => void;
}) {
  const enabledTargets = tunnel.targets.filter((target) => target.enabled);
  const minimumInterval =
    settings.source === "hop" ? DEFAULT_HOP_PROBE_INTERVAL_SECONDS : 1;

  return (
    <UiSdkModal
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`Live monitor settings for ${tunnel.name}`}
      description="Choose what to measure and configure the sampling budget."
      className="!max-w-[460px] !h-auto"
      modalTestId="tunnel-monitor-settings"
    >
      <div className="flex items-start justify-between gap-12 border-b border-border/80 px-16 py-12">
        <div className="flex min-w-0 items-center gap-10">
          <div className="flex size-30 shrink-0 items-center justify-center rounded-lg border border-cyan-500/25 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300">
            <SlidersHorizontal aria-hidden="true" className="size-15" />
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-foreground">Live monitor settings</h2>
            <p className="mt-2 truncate text-xs text-muted-foreground">{tunnel.name}</p>
          </div>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Close monitor settings" onClick={onClose}>
          <X aria-hidden="true" />
        </Button>
      </div>

      <div className="flex flex-col gap-16 p-16">
        <div className="flex flex-col gap-6">
          <Label htmlFor={`monitor-source-${tunnel.id}`}>Measurement</Label>
          <UiSdkSelect
            value={settings.source}
            onValueChange={(value) => {
              if (value !== "target" && value !== "hop") return;
              onSettingsChange({
                source: value,
                intervalSeconds:
                  value === "hop"
                    ? Math.max(DEFAULT_HOP_PROBE_INTERVAL_SECONDS, settings.intervalSeconds)
                    : settings.intervalSeconds,
              });
            }}
          >
            <UiSdkSelectTrigger id={`monitor-source-${tunnel.id}`} aria-label="Measurement">
              <UiSdkSelectValue />
            </UiSdkSelectTrigger>
            <UiSdkSelectContent>
              <UiSdkSelectItem value="target" disabled={enabledTargets.length === 0}>
                Target channel-open latency
              </UiSdkSelectItem>
              <UiSdkSelectItem value="hop" disabled={tunnel.hops.length === 0}>
                SSH hop connection setup
              </UiSdkSelectItem>
            </UiSdkSelectContent>
          </UiSdkSelect>
          <p className="text-xs text-muted-foreground">
            {settings.source === "target"
              ? "Measures how long the selected target channel takes to open."
              : "Measures cumulative authenticated SSH setup time to the selected hop, not ICMP RTT."}
          </p>
        </div>

        {settings.source === "target" ? (
          <div className="flex flex-col gap-6">
            <Label htmlFor={`monitor-target-${tunnel.id}`}>Target</Label>
            <UiSdkSelect
              value={settings.targetId}
              onValueChange={(targetId) => onSettingsChange({ targetId })}
              disabled={enabledTargets.length === 0}
            >
              <UiSdkSelectTrigger id={`monitor-target-${tunnel.id}`} aria-label="Probe target">
                <UiSdkSelectValue placeholder="Choose an enabled target" />
              </UiSdkSelectTrigger>
              <UiSdkSelectContent>
                {enabledTargets.map((target) => (
                  <UiSdkSelectItem key={target.id} value={target.id}>
                    {target.name} · {target.targetHost}:{target.targetPort}
                  </UiSdkSelectItem>
                ))}
              </UiSdkSelectContent>
            </UiSdkSelect>
            {enabledTargets.length === 0 && (
              <p className="text-xs text-amber-700 dark:text-amber-300">
                No enabled targets. Select SSH hop mode to monitor this tunnel without a target.
              </p>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-6">
            <Label htmlFor={`monitor-hop-${tunnel.id}`}>SSH hop to measure</Label>
            <UiSdkSelect
              value={settings.hopPosition ? String(settings.hopPosition) : ""}
              onValueChange={(value) => {
                const hopPosition = Number(value);
                if (Number.isSafeInteger(hopPosition)) onSettingsChange({ hopPosition });
              }}
              disabled={tunnel.hops.length === 0}
            >
              <UiSdkSelectTrigger id={`monitor-hop-${tunnel.id}`} aria-label="SSH hop to measure">
                <UiSdkSelectValue placeholder="Choose a configured SSH hop" />
              </UiSdkSelectTrigger>
              <UiSdkSelectContent>
                {tunnel.hops.map((hop) => (
                  <UiSdkSelectItem key={hop.position} value={String(hop.position)}>
                    Hop {hop.position} · {hop.username}@{hop.host}:{hop.port}
                  </UiSdkSelectItem>
                ))}
              </UiSdkSelectContent>
            </UiSdkSelect>
            <p className="text-[11px] text-muted-foreground">
              Connects only the SSH route ending at this hop. The displayed value is the cumulative
              authenticated setup time for that route prefix.
            </p>
          </div>
        )}

        <div className="grid grid-cols-2 gap-12">
          <div className="flex flex-col gap-6">
            <Label htmlFor={`monitor-interval-${tunnel.id}`}>Delay between probes (seconds)</Label>
            <Input
              id={`monitor-interval-${tunnel.id}`}
              type="number"
              min={minimumInterval}
              max={MAX_PROBE_INTERVAL_SECONDS}
              step={1}
              value={settings.intervalSeconds}
              onChange={(event) => {
                const value = Number(event.currentTarget.value);
                if (Number.isFinite(value)) {
                  onSettingsChange({
                    intervalSeconds: Math.min(
                      MAX_PROBE_INTERVAL_SECONDS,
                      Math.max(minimumInterval, Math.floor(value)),
                    ),
                  });
                }
              }}
            />
            <span className="text-[11px] text-muted-foreground">
              {minimumInterval}–{MAX_PROBE_INTERVAL_SECONDS} seconds after each sample
            </span>
          </div>
          <div className="flex flex-col gap-6">
            <Label htmlFor={`monitor-samples-${tunnel.id}`}>Sample limit</Label>
            <Input
              id={`monitor-samples-${tunnel.id}`}
              type="number"
              min={1}
              max={RTT_HISTORY_LIMIT}
              step={1}
              value={settings.maxSamples}
              onChange={(event) => {
                const value = Number(event.currentTarget.value);
                if (Number.isFinite(value)) {
                  onSettingsChange({
                    maxSamples: Math.min(RTT_HISTORY_LIMIT, Math.max(1, Math.floor(value))),
                  });
                }
              }}
            />
            <span className="text-[11px] text-muted-foreground">1–300 samples</span>
          </div>
        </div>

        <p className="rounded-lg border border-cyan-500/20 bg-cyan-500/[0.06] px-10 py-8 text-xs leading-relaxed text-secondary">
          Probes run one at a time and stop at the sample limit. Settings apply to the next run;
          Expected latency is the nearest-rank P95 of collected samples. Hop checks establish a fresh
          authenticated SSH connection and are throttled to at least 5 seconds between samples.
        </p>
      </div>

      <div className="flex justify-end border-t border-border/80 bg-muted/30 px-16 py-10">
        <Button variant="secondary" size="sm" onClick={onClose}>
          Done
        </Button>
      </div>
    </UiSdkModal>
  );
}
