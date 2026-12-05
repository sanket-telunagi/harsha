import {
  Activity,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Globe,
  Key,
  Layers,
  Lock,
  Network,
  RefreshCw,
  Server,
  Shield,
  Wifi,
  WifiOff,
  Zap,
} from "lucide-react";
import React, { useEffect, useState } from "react";
import { toast } from "@/components/ui/sonner";
import type { WidgetInstanceNode } from "../ast";
import { WidgetDensityToggle, type WidgetViewDensity } from "./widget-density-toggle";

export interface TunnelNetworkWidgetProps {
  node?: WidgetInstanceNode;
  id?: string;
  density?: WidgetViewDensity;
  onDensityChange?: (d: WidgetViewDensity) => void;
  config?: {
    tunnelName?: string;
    localPort?: number;
    targetHost?: string;
    region?: string;
  };
  emitOutput?: (portName: string, value: any) => void;
}

export function TunnelNetworkWidget({
  node,
  id,
  density: externalDensity,
  onDensityChange,
  config: directConfig,
}: TunnelNetworkWidgetProps) {
  const widgetId = node?.id ?? id ?? "tunnel-network";
  const [internalDensity, setInternalDensity] = useState<WidgetViewDensity>(
    externalDensity ?? "large",
  );
  const activeDensity = externalDensity ?? internalDensity;

  const handleDensityChange = (d: WidgetViewDensity) => {
    setInternalDensity(d);
    onDensityChange?.(d);
  };

  const [isConnected, setIsConnected] = useState(true);
  const [copied, setCopied] = useState(false);
  const [latencyMs, setLatencyMs] = useState(24);
  const [selectedTunnel, setSelectedTunnel] = useState("db-prod-tunnel");

  const [tunnels] = useState([
    {
      id: "db-prod-tunnel",
      name: "PostgreSQL Production",
      localPort: 5433,
      target: "db.internal.cluster:5432",
      hops: 3,
      region: "eu-central-1",
      protocol: "mTLS v1.3",
      uptime: "4d 18h",
    },
    {
      id: "api-internal-gateway",
      name: "Private API Gateway",
      localPort: 9090,
      target: "api-gateway.internal:8080",
      hops: 3,
      region: "us-east-1",
      protocol: "HTTP/2 Wireguard",
      uptime: "12d 4h",
    },
    {
      id: "redis-cluster-cache",
      name: "Redis Cache Cluster",
      localPort: 6380,
      target: "redis-master.cache.prod:6379",
      hops: 2,
      region: "ap-south-1",
      protocol: "TLS Tunnel",
      uptime: "1d 2h",
    },
  ]);

  const active = tunnels.find((t) => t.id === selectedTunnel) ?? tunnels[0]!;

  const handleToggleConnect = () => {
    if (isConnected) {
      setIsConnected(false);
      toast.warning(`Tunnel "${active.name}" disconnected`);
    } else {
      setIsConnected(true);
      setLatencyMs(Math.floor(20 + Math.random() * 10));
      toast.success(`Tunnel "${active.name}" established via ${active.region}`);
    }
  };

  const handleCopyEndpoint = () => {
    void navigator.clipboard.writeText(`127.0.0.1:${active.localPort}`);
    setCopied(true);
    toast.success(`Copied 127.0.0.1:${active.localPort} to clipboard`);
    setTimeout(() => setCopied(false), 2000);
  };

  // ----------------------------------------------------
  // DENSITY: SMALL (Glance Tile ~140-160px)
  // ----------------------------------------------------
  if (activeDensity === "small") {
    return (
      <div
        data-testid={`widget-${widgetId}-small`}
        className="flex flex-col justify-between p-14 rounded-xl border border-border/70 bg-card text-card-foreground shadow-xs min-h-[148px]"
      >
        <div className="flex items-center justify-between gap-8">
          <div className="flex items-center gap-6">
            <div className="size-24 rounded-lg bg-emerald-500/10 text-emerald-500 flex items-center justify-center">
              <Network className="size-13" />
            </div>
            <div>
              <h4 className="font-semibold text-xs text-foreground leading-none">Tunnel Network</h4>
              <p className="text-[10px] text-muted-foreground font-mono mt-2">{active.name}</p>
            </div>
          </div>
          <div className="flex items-center gap-6">
            <span
              className={`size-8 rounded-full ${isConnected ? "bg-emerald-500" : "bg-rose-500"}`}
            />
            <WidgetDensityToggle density={activeDensity} onChange={handleDensityChange} />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-8 py-8 my-4 border-y border-border/50 text-center font-mono">
          <div>
            <div className="text-[10px] text-muted-foreground">Status</div>
            <div
              className={`text-xs font-bold ${isConnected ? "text-emerald-500" : "text-rose-500"}`}
            >
              {isConnected ? "Connected" : "Offline"}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-muted-foreground">Hops</div>
            <div className="text-sm font-bold text-foreground">
              {isConnected ? `${active.hops} hops` : "-"}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-muted-foreground">Latency</div>
            <div className="text-sm font-bold text-foreground">
              {isConnected ? `${latencyMs}ms` : "-"}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-8">
          <span className="text-[10px] font-mono text-muted-foreground truncate max-w-[140px]">
            127.0.0.1:{active.localPort}
          </span>
          <button
            type="button"
            onClick={handleToggleConnect}
            className={`h-26 px-10 rounded-md text-[11px] font-semibold flex items-center gap-4 transition cursor-pointer ${
              isConnected
                ? "bg-muted text-muted-foreground hover:text-foreground"
                : "bg-emerald-600 hover:bg-emerald-700 text-white"
            }`}
          >
            {isConnected ? <WifiOff className="size-11" /> : <Wifi className="size-11" />}
            {isConnected ? "Disconnect" : "Connect"}
          </button>
        </div>
      </div>
    );
  }

  // ----------------------------------------------------
  // DENSITY: EXPANDED (Full Networking Studio Workbench)
  // ----------------------------------------------------
  if (activeDensity === "expanded") {
    return (
      <div
        data-testid={`widget-${widgetId}-expanded`}
        className="flex flex-col border border-border/80 rounded-2xl bg-card text-card-foreground shadow-lg overflow-hidden w-full"
      >
        {/* Top Header */}
        <div className="flex flex-wrap items-center justify-between gap-12 px-20 py-14 border-b border-border/60 bg-muted/30">
          <div className="flex items-center gap-10">
            <div className="size-34 rounded-xl bg-emerald-500/10 text-emerald-500 flex items-center justify-center border border-emerald-500/20">
              <Network className="size-18" />
            </div>
            <div>
              <div className="flex items-center gap-8">
                <h3 className="font-bold text-sm text-foreground">
                  Tunnel & Remote Networking Topology
                </h3>
                <span className="px-6 py-0.5 rounded-full text-[10px] font-mono bg-emerald-500/10 text-emerald-600 border border-emerald-500/20">
                  {isConnected ? "Active Multi-Hop Mesh" : "Standby"}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                End-to-end encrypted micro-tunnel router across private VPCs and hybrid cloud pods
              </p>
            </div>
          </div>

          <div className="flex items-center gap-8">
            <WidgetDensityToggle density={activeDensity} onChange={handleDensityChange} />
            <button
              type="button"
              onClick={handleToggleConnect}
              className={`h-32 px-14 rounded-lg text-xs font-semibold flex items-center gap-6 shadow-xs transition cursor-pointer ${
                isConnected
                  ? "bg-rose-500 hover:bg-rose-600 text-white"
                  : "bg-emerald-600 hover:bg-emerald-700 text-white"
              }`}
            >
              {isConnected ? <WifiOff className="size-13" /> : <Wifi className="size-13" />}
              {isConnected ? "Disconnect Mesh" : "Reconnect Mesh"}
            </button>
          </div>
        </div>

        {/* Multi-Hop Vector Flow Diagram */}
        <div className="p-20 bg-muted/5 border-b border-border/50">
          <h4 className="text-xs font-semibold text-muted-foreground mb-12 flex items-center gap-6">
            <Layers className="size-14 text-emerald-500" />
            <span>Encrypted Hop Route Architecture</span>
          </h4>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-12 items-center">
            {/* Hop 1 */}
            <div className="p-12 rounded-xl bg-card border border-border/70 flex flex-col gap-4">
              <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                <span>Hop 1: Origin</span>
                <span className="text-emerald-500 font-bold">Local</span>
              </div>
              <div className="font-mono text-xs font-bold text-foreground">
                127.0.0.1:{active.localPort}
              </div>
              <span className="text-[10px] text-muted-foreground">Local Proxy Bridge</span>
            </div>

            {/* Hop 2 */}
            <div className="p-12 rounded-xl bg-card border border-border/70 flex flex-col gap-4">
              <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                <span>Hop 2: Ingress</span>
                <span className="text-emerald-500 font-bold">mTLS 1.3</span>
              </div>
              <div className="font-mono text-xs font-bold text-foreground">
                relay.{active.region}.mesh
              </div>
              <span className="text-[10px] text-muted-foreground">Edge Relay Pod</span>
            </div>

            {/* Hop 3 */}
            <div className="p-12 rounded-xl bg-card border border-border/70 flex flex-col gap-4">
              <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                <span>Hop 3: Gateway</span>
                <span className="text-emerald-500 font-bold">VPC Peered</span>
              </div>
              <div className="font-mono text-xs font-bold text-foreground">gw-private-01</div>
              <span className="text-[10px] text-muted-foreground">Kubernetes Ingress</span>
            </div>

            {/* Hop 4 */}
            <div className="p-12 rounded-xl bg-card border border-border/70 flex flex-col gap-4 border-emerald-500/40">
              <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                <span>Hop 4: Target</span>
                <span className="text-emerald-500 font-bold">Final Pod</span>
              </div>
              <div className="font-mono text-xs font-bold text-emerald-500 truncate">
                {active.target}
              </div>
              <span className="text-[10px] text-muted-foreground">Isolated Cluster Node</span>
            </div>
          </div>
        </div>

        {/* Active Tunnels Routing Table */}
        <div className="p-16">
          <div className="flex items-center justify-between mb-10">
            <h4 className="text-xs font-semibold text-foreground">Registered Tunnel Endpoints</h4>
            <span className="text-xs font-mono text-muted-foreground">
              {tunnels.length} Active Tunnels
            </span>
          </div>

          <div className="border border-border/60 rounded-xl overflow-hidden text-xs">
            <table className="w-full text-left font-mono text-[11px]">
              <thead>
                <tr className="border-b border-border/40 text-muted-foreground bg-muted/20">
                  <th className="px-12 py-8">Service Name</th>
                  <th className="px-12 py-8">Local Endpoint</th>
                  <th className="px-12 py-8">Remote Cluster Target</th>
                  <th className="px-12 py-8">Protocol</th>
                  <th className="px-12 py-8">Uptime</th>
                  <th className="px-12 py-8 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {tunnels.map((t) => (
                  <tr
                    key={t.id}
                    className={`border-b border-border/30 hover:bg-muted/30 transition ${
                      selectedTunnel === t.id ? "bg-primary/5 font-semibold" : ""
                    }`}
                  >
                    <td className="px-12 py-8 font-sans font-semibold text-foreground">{t.name}</td>
                    <td className="px-12 py-8 text-primary">127.0.0.1:{t.localPort}</td>
                    <td className="px-12 py-8 text-muted-foreground">{t.target}</td>
                    <td className="px-12 py-8">
                      <span className="px-6 py-1 rounded bg-muted text-[10px]">{t.protocol}</span>
                    </td>
                    <td className="px-12 py-8 text-muted-foreground">{t.uptime}</td>
                    <td className="px-12 py-8 text-right">
                      <button
                        type="button"
                        onClick={() => setSelectedTunnel(t.id)}
                        className="px-8 py-3 rounded text-[10px] bg-muted hover:bg-muted/80 text-foreground transition cursor-pointer"
                      >
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // ----------------------------------------------------
  // DENSITY: LARGE (Standard Working Card 320-480px)
  // ----------------------------------------------------
  return (
    <div
      data-testid={`widget-${widgetId}-large`}
      className="flex flex-col border border-border/80 rounded-2xl bg-card text-card-foreground shadow-xs overflow-hidden w-full max-w-[480px] mx-auto"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-16 py-12 border-b border-border/60 bg-muted/20">
        <div className="flex items-center gap-8">
          <div className="size-28 rounded-lg bg-emerald-500/10 text-emerald-500 flex items-center justify-center">
            <Network className="size-15" />
          </div>
          <div>
            <h3 className="font-semibold text-xs text-foreground">Tunnel & Remote Networking</h3>
            <p className="text-[10px] text-muted-foreground font-mono">
              {isConnected ? `Online (${latencyMs}ms)` : "Disconnected"}
            </p>
          </div>
        </div>

        <WidgetDensityToggle density={activeDensity} onChange={handleDensityChange} />
      </div>

      {/* Main card body */}
      <div className="p-16 flex flex-col gap-12">
        {/* Tunnel Selection Selector */}
        <div>
          <label className="text-[10px] font-semibold text-muted-foreground block mb-4">
            Active Tunnel Connection
          </label>
          <select
            value={selectedTunnel}
            onChange={(e) => setSelectedTunnel(e.target.value)}
            className="w-full h-34 px-10 rounded-md border border-input bg-background font-mono text-xs focus:ring-1 focus:ring-primary outline-none"
          >
            {tunnels.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} (Port {t.localPort})
              </option>
            ))}
          </select>
        </div>

        {/* Hop Flow Breadcrumb */}
        <div className="p-12 rounded-xl bg-muted/30 border border-border/60 flex items-center justify-between text-center font-mono text-[10px]">
          <div className="flex-1">
            <span className="text-muted-foreground block">Local</span>
            <span className="font-bold text-foreground">:{active.localPort}</span>
          </div>
          <ArrowRight className="size-12 text-muted-foreground shrink-0" />
          <div className="flex-1">
            <span className="text-muted-foreground block">Relay</span>
            <span className="font-bold text-emerald-500">{active.region}</span>
          </div>
          <ArrowRight className="size-12 text-muted-foreground shrink-0" />
          <div className="flex-1">
            <span className="text-muted-foreground block">Remote</span>
            <span className="font-bold text-foreground">Cluster Pod</span>
          </div>
        </div>

        {/* Local Endpoint Banner & Copy Button */}
        <div className="flex items-center justify-between p-10 rounded-lg bg-background border border-border font-mono text-xs">
          <div className="flex items-center gap-8 truncate">
            <Shield className="size-14 text-emerald-500 shrink-0" />
            <span className="text-muted-foreground">http://127.0.0.1:{active.localPort}</span>
          </div>
          <button
            type="button"
            onClick={handleCopyEndpoint}
            className="p-5 rounded hover:bg-muted text-muted-foreground hover:text-foreground transition shrink-0 cursor-pointer"
            title="Copy local port"
          >
            {copied ? <Check className="size-13 text-emerald-500" /> : <Copy className="size-13" />}
          </button>
        </div>

        {/* Controls */}
        <div className="flex items-center justify-between gap-8 pt-4">
          <button
            type="button"
            onClick={() => {
              setLatencyMs(Math.floor(18 + Math.random() * 8));
              toast.info(`Ping to ${active.target}: ${latencyMs}ms`);
            }}
            className="px-12 h-32 rounded-md border border-input text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted transition cursor-pointer"
          >
            Ping Test
          </button>

          <button
            type="button"
            onClick={handleToggleConnect}
            className={`flex-1 h-32 px-14 rounded-md text-xs font-semibold flex items-center justify-center gap-6 shadow-xs transition cursor-pointer ${
              isConnected
                ? "bg-rose-500 hover:bg-rose-600 text-white"
                : "bg-emerald-600 hover:bg-emerald-700 text-white"
            }`}
          >
            {isConnected ? <WifiOff className="size-13" /> : <Wifi className="size-13" />}
            {isConnected ? "Disconnect Tunnel" : "Establish Tunnel"}
          </button>
        </div>
      </div>
    </div>
  );
}

export default TunnelNetworkWidget;
