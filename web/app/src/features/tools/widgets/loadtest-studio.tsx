import {
  Activity,
  AlertCircle,
  BarChart3,
  CheckCircle2,
  Clock,
  Gauge,
  Pause,
  Play,
  RotateCcw,
  Server,
  Sliders,
  TrendingUp,
  Users,
  Zap,
} from "lucide-react";
import React, { useEffect, useMemo, useState } from "react";
import { toast } from "@/components/ui/sonner";
import type { WidgetInstanceNode } from "../ast";
import { useEmitOutput, useWidgetBinding } from "../engine/state";
import { WidgetDensityToggle, type WidgetViewDensity } from "./widget-density-toggle";

export interface LoadtestStudioWidgetProps {
  node?: WidgetInstanceNode;
  id?: string;
  density?: WidgetViewDensity;
  onDensityChange?: (d: WidgetViewDensity) => void;
  config?: {
    targetUrl?: string;
    targetVUs?: number;
    durationSec?: number;
    scenario?: string;
  };
  emitOutput?: (portName: string, value: any) => void;
}

export function LoadtestStudioWidget({
  node,
  id,
  density: externalDensity,
  onDensityChange,
  config: directConfig,
  emitOutput: directEmit,
}: LoadtestStudioWidgetProps) {
  const widgetId = node?.id ?? id ?? "loadtest-studio";
  const [internalDensity, setInternalDensity] = useState<WidgetViewDensity>(
    externalDensity ?? "large",
  );
  const activeDensity = externalDensity ?? internalDensity;

  const handleDensityChange = (d: WidgetViewDensity) => {
    setInternalDensity(d);
    onDensityChange?.(d);
  };

  const [targetUrl, setTargetUrl] = useState<string>(() =>
    String(
      node?.config?.targetUrl ?? directConfig?.targetUrl ?? "https://api.internal/v1/checkout",
    ),
  );
  const [targetVUs, setTargetVUs] = useState<number>(() =>
    Number(node?.config?.targetVUs ?? directConfig?.targetVUs ?? 100),
  );
  const [durationSec, setDurationSec] = useState<number>(() =>
    Number(node?.config?.durationSec ?? directConfig?.durationSec ?? 60),
  );
  const [isRunning, setIsRunning] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  // Live simulation telemetry state
  const [currentRps, setCurrentRps] = useState(0);
  const [p95Latency, setP95Latency] = useState(18);
  const [errorRate, setErrorRate] = useState(0);
  const [totalRequests, setTotalRequests] = useState(0);

  // History sparkline points
  const [history, setHistory] = useState<number[]>([120, 240, 480, 720, 850, 840, 860]);

  // Simulation timer
  useEffect(() => {
    let interval: any = null;
    if (isRunning) {
      interval = setInterval(() => {
        setElapsedSec((prev) => {
          if (prev >= durationSec) {
            setIsRunning(false);
            toast.success(`Load test completed (${durationSec}s run)`);
            return durationSec;
          }
          return prev + 1;
        });

        // Simulate fluctuating metrics
        const rps = Math.floor(targetVUs * (8 + Math.random() * 2));
        setCurrentRps(rps);
        setP95Latency(Math.floor(16 + Math.random() * 8));
        setErrorRate(Number((Math.random() * 0.1).toFixed(2)));
        setTotalRequests((prev) => prev + rps);
        setHistory((prev) => [...prev.slice(-14), rps]);
      }, 1000);
    } else {
      setCurrentRps(0);
    }
    return () => clearInterval(interval);
  }, [isRunning, durationSec, targetVUs]);

  const handleStartStop = () => {
    if (isRunning) {
      setIsRunning(false);
      toast.info("Load test stopped");
    } else {
      setElapsedSec(0);
      setTotalRequests(0);
      setIsRunning(true);
      toast.success(`Started load test with ${targetVUs} VUs`);
    }
  };

  const handleReset = () => {
    setIsRunning(false);
    setElapsedSec(0);
    setTotalRequests(0);
    setCurrentRps(0);
    toast.info("Metrics reset");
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
            <div className="size-24 rounded-lg bg-orange-500/10 text-orange-500 flex items-center justify-center">
              <Zap className="size-13" />
            </div>
            <div>
              <h4 className="font-semibold text-xs text-foreground leading-none">Load Tester</h4>
              <p className="text-[11px] text-muted-foreground font-mono mt-2">
                {isRunning ? `${targetVUs} VUs active` : "Standby"}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-6">
            <span
              className={`size-8 rounded-full ${
                isRunning ? "bg-emerald-500 animate-ping" : "bg-muted-foreground/40"
              }`}
            />
            <WidgetDensityToggle density={activeDensity} onChange={handleDensityChange} />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-8 py-8 my-4 border-y border-border/50 text-center font-mono">
          <div>
            <div className="text-[11px] text-muted-foreground">RPS</div>
            <div className="text-sm font-bold text-foreground">{isRunning ? currentRps : "0"}</div>
          </div>
          <div>
            <div className="text-[11px] text-muted-foreground">p95</div>
            <div className="text-sm font-bold text-foreground">{p95Latency}ms</div>
          </div>
          <div>
            <div className="text-[11px] text-muted-foreground">Errors</div>
            <div className="text-sm font-bold text-emerald-500">{errorRate}%</div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-8">
          <span className="text-[11px] font-mono text-muted-foreground truncate max-w-[140px]">
            {targetUrl.replace("https://", "")}
          </span>
          <button
            type="button"
            onClick={handleStartStop}
            className={`h-26 px-10 rounded-md text-[11px] font-semibold flex items-center gap-4 transition cursor-pointer ${
              isRunning
                ? "bg-rose-500 hover:bg-rose-600 text-white"
                : "bg-primary hover:bg-primary/90 text-primary-foreground"
            }`}
          >
            {isRunning ? <Pause className="size-11" /> : <Play className="size-11 fill-current" />}
            {isRunning ? "Stop" : "Run Test"}
          </button>
        </div>
      </div>
    );
  }

  // ----------------------------------------------------
  // DENSITY: EXPANDED (Full Studio Workbench)
  // ----------------------------------------------------
  if (activeDensity === "expanded") {
    const maxVal = Math.max(...history, 1000);
    return (
      <div
        data-testid={`widget-${widgetId}-expanded`}
        className="flex flex-col border border-border/80 rounded-2xl bg-card text-card-foreground shadow-lg overflow-hidden w-full"
      >
        {/* Expanded Top Navigation Bar */}
        <div className="flex flex-wrap items-center justify-between gap-12 px-20 py-14 border-b border-border/60 bg-muted/30">
          <div className="flex items-center gap-10">
            <div className="size-34 rounded-xl bg-orange-500/10 text-orange-500 flex items-center justify-center border border-orange-500/20">
              <Zap className="size-18" />
            </div>
            <div>
              <div className="flex items-center gap-8">
                <h3 className="font-bold text-sm text-foreground">
                  Distributed Load Testing Studio
                </h3>
                <span className="px-6 py-0.5 rounded-full text-[11px] font-mono bg-orange-500/10 text-orange-600 border border-orange-500/20">
                  Cluster Mode (3 Workers)
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                High-concurrency synthetic load generator with real-time percentile telemetry
              </p>
            </div>
          </div>

          <div className="flex items-center gap-8">
            <WidgetDensityToggle density={activeDensity} onChange={handleDensityChange} />
            <button
              type="button"
              onClick={handleReset}
              className="p-6 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground transition cursor-pointer"
              title="Reset metrics"
            >
              <RotateCcw className="size-14" />
            </button>
            <button
              type="button"
              onClick={handleStartStop}
              className={`h-32 px-14 rounded-lg text-xs font-semibold flex items-center gap-6 shadow-xs transition cursor-pointer ${
                isRunning
                  ? "bg-rose-500 hover:bg-rose-600 text-white"
                  : "bg-primary hover:bg-primary/90 text-primary-foreground"
              }`}
            >
              {isRunning ? (
                <Pause className="size-13" />
              ) : (
                <Play className="size-13 fill-current" />
              )}
              {isRunning ? `Stop (${elapsedSec}s / ${durationSec}s)` : "Launch Load Test"}
            </button>
          </div>
        </div>

        {/* Studio Controls Header */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-12 p-16 border-b border-border/50 bg-muted/10 text-xs">
          <div>
            <label className="text-[11px] font-semibold text-muted-foreground block mb-4">
              Target HTTP / gRPC Endpoint
            </label>
            <input
              type="text"
              value={targetUrl}
              onChange={(e) => setTargetUrl(e.target.value)}
              className="w-full h-32 px-10 rounded-md border border-input bg-background font-mono text-xs focus:ring-1 focus:ring-primary outline-none"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-4">
              <label className="text-[11px] font-semibold text-muted-foreground">
                Concurrent Virtual Users (VUs)
              </label>
              <span className="font-mono font-bold text-foreground">{targetVUs} VUs</span>
            </div>
            <input
              type="range"
              min="10"
              max="1000"
              step="10"
              value={targetVUs}
              disabled={isRunning}
              onChange={(e) => setTargetVUs(Number(e.target.value))}
              className="w-full accent-primary cursor-pointer"
            />
          </div>

          <div>
            <label className="text-[11px] font-semibold text-muted-foreground block mb-4">
              Test Duration
            </label>
            <div className="flex items-center gap-6">
              {[30, 60, 300, 600].map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setDurationSec(sec)}
                  className={`flex-1 h-32 rounded-md font-mono text-xs border transition cursor-pointer ${
                    durationSec === sec
                      ? "bg-primary text-primary-foreground border-primary font-bold"
                      : "bg-background border-input text-muted-foreground hover:bg-muted"
                  }`}
                >
                  {sec >= 60 ? `${sec / 60}m` : `${sec}s`}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Live Gauges / Metrics Rail */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-12 p-16 border-b border-border/50">
          <div className="p-12 rounded-xl bg-card border border-border/60">
            <span className="text-[11px] text-muted-foreground">Throughput (RPS)</span>
            <div className="text-xl font-bold font-mono text-foreground mt-2">
              {isRunning ? currentRps.toLocaleString() : "0"}{" "}
              <span className="text-xs text-muted-foreground">req/s</span>
            </div>
          </div>

          <div className="p-12 rounded-xl bg-card border border-border/60">
            <span className="text-[11px] text-muted-foreground">p95 / p99 Latency</span>
            <div className="text-xl font-bold font-mono text-foreground mt-2">
              {p95Latency}ms{" "}
              <span className="text-xs text-muted-foreground">/ {p95Latency + 12}ms</span>
            </div>
          </div>

          <div className="p-12 rounded-xl bg-card border border-border/60">
            <span className="text-[11px] text-muted-foreground">Total Requests</span>
            <div className="text-xl font-bold font-mono text-foreground mt-2">
              {totalRequests.toLocaleString()}
            </div>
          </div>

          <div className="p-12 rounded-xl bg-card border border-border/60">
            <span className="text-[11px] text-muted-foreground">Error Rate</span>
            <div className="text-xl font-bold font-mono text-emerald-500 mt-2">{errorRate}%</div>
          </div>
        </div>

        {/* Real-time SVG Throughput Sparkline Curve */}
        <div className="p-20 bg-muted/5 flex flex-col gap-10">
          <div className="flex items-center justify-between text-xs">
            <div className="flex items-center gap-6 font-semibold text-foreground">
              <TrendingUp className="size-14 text-orange-500" />
              <span>Real-Time Throughput Curve</span>
            </div>
            <span className="font-mono text-muted-foreground text-[11px]">
              Peak: {Math.max(...history)} RPS
            </span>
          </div>

          <div className="h-96 w-full flex items-end gap-6 pt-10 border-b border-border/60">
            {history.map((val, idx) => {
              const heightPct = Math.max(10, Math.min(100, Math.round((val / maxVal) * 90)));
              return (
                <div
                  key={idx}
                  style={{ height: `${heightPct}%` }}
                  className="flex-1 bg-gradient-to-t from-orange-500/30 to-orange-500 rounded-t-sm transition-[color,background-color,border-color,opacity,transform] duration-300 relative group"
                >
                  <div className="opacity-0 group-hover:opacity-100 absolute -top-24 left-1/2 -translate-x-1/2 bg-popover text-popover-foreground text-[11px] font-mono px-4 py-1 rounded shadow pointer-events-none whitespace-nowrap">
                    {val} RPS
                  </div>
                </div>
              );
            })}
          </div>

          {/* Worker Node Cluster Status Table */}
          <div className="mt-8 border border-border/60 rounded-xl overflow-hidden text-xs">
            <div className="px-14 py-8 bg-muted/40 font-semibold text-muted-foreground border-b border-border/60">
              Distributed Worker Nodes
            </div>
            <table className="w-full text-left font-mono text-[11px]">
              <thead>
                <tr className="border-b border-border/40 text-muted-foreground bg-muted/10">
                  <th className="px-12 py-6">Worker ID</th>
                  <th className="px-12 py-6">Region</th>
                  <th className="px-12 py-6">Allocated VUs</th>
                  <th className="px-12 py-6">Node CPU</th>
                  <th className="px-12 py-6">State</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-border/30">
                  <td className="px-12 py-6">worker-us-east-1a</td>
                  <td className="px-12 py-6">N. Virginia (AWS)</td>
                  <td className="px-12 py-6">{Math.round(targetVUs * 0.4)} VUs</td>
                  <td className="px-12 py-6">28%</td>
                  <td className="px-12 py-6 text-emerald-500 font-bold">● Active</td>
                </tr>
                <tr className="border-b border-border/30">
                  <td className="px-12 py-6">worker-eu-west-1b</td>
                  <td className="px-12 py-6">Frankfurt (GCP)</td>
                  <td className="px-12 py-6">{Math.round(targetVUs * 0.35)} VUs</td>
                  <td className="px-12 py-6">22%</td>
                  <td className="px-12 py-6 text-emerald-500 font-bold">● Active</td>
                </tr>
                <tr>
                  <td className="px-12 py-6">worker-ap-south-1</td>
                  <td className="px-12 py-6">Mumbai (Edge)</td>
                  <td className="px-12 py-6">{Math.round(targetVUs * 0.25)} VUs</td>
                  <td className="px-12 py-6">19%</td>
                  <td className="px-12 py-6 text-emerald-500 font-bold">● Active</td>
                </tr>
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
          <div className="size-28 rounded-lg bg-orange-500/10 text-orange-500 flex items-center justify-center">
            <Zap className="size-15" />
          </div>
          <div>
            <h3 className="font-semibold text-xs text-foreground">Distributed Load Tester</h3>
            <p className="text-[11px] text-muted-foreground font-mono">
              {isRunning ? `Running: ${elapsedSec}s / ${durationSec}s` : "Ready to run"}
            </p>
          </div>
        </div>

        <WidgetDensityToggle density={activeDensity} onChange={handleDensityChange} />
      </div>

      {/* Target input & VU selector */}
      <div className="p-16 flex flex-col gap-12">
        <div>
          <label className="text-[11px] font-semibold text-muted-foreground block mb-4">
            Endpoint URL
          </label>
          <input
            type="text"
            value={targetUrl}
            onChange={(e) => setTargetUrl(e.target.value)}
            className="w-full h-32 px-10 rounded-md border border-input bg-background/60 font-mono text-xs focus:ring-1 focus:ring-primary outline-none"
          />
        </div>

        <div>
          <div className="flex items-center justify-between text-[11px] mb-4">
            <span className="text-muted-foreground">Virtual Users (VUs)</span>
            <span className="font-mono font-bold text-foreground">{targetVUs} VUs</span>
          </div>
          <input
            type="range"
            min="10"
            max="500"
            step="10"
            value={targetVUs}
            disabled={isRunning}
            onChange={(e) => setTargetVUs(Number(e.target.value))}
            className="w-full accent-primary cursor-pointer"
          />
        </div>

        {/* Live Gauges */}
        <div className="grid grid-cols-3 gap-8 py-10 px-12 rounded-xl bg-muted/20 border border-border/60 text-center font-mono">
          <div>
            <div className="text-[11px] text-muted-foreground">RPS</div>
            <div className="text-base font-bold text-foreground">
              {isRunning ? currentRps : "0"}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-muted-foreground">p95 Latency</div>
            <div className="text-base font-bold text-foreground">{p95Latency}ms</div>
          </div>
          <div>
            <div className="text-[11px] text-muted-foreground">Errors</div>
            <div className="text-base font-bold text-emerald-500">{errorRate}%</div>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center justify-between gap-8 pt-4">
          <button
            type="button"
            onClick={handleReset}
            className="px-10 h-32 rounded-md border border-input text-xs text-muted-foreground hover:text-foreground hover:bg-muted transition cursor-pointer"
          >
            Reset
          </button>
          <button
            type="button"
            onClick={handleStartStop}
            className={`flex-1 h-32 px-14 rounded-md text-xs font-semibold flex items-center justify-center gap-6 shadow-xs transition cursor-pointer ${
              isRunning
                ? "bg-rose-500 hover:bg-rose-600 text-white"
                : "bg-primary hover:bg-primary/90 text-primary-foreground"
            }`}
          >
            {isRunning ? <Pause className="size-13" /> : <Play className="size-13 fill-current" />}
            {isRunning ? `Stop Run (${elapsedSec}s)` : `Run Test with ${targetVUs} VUs`}
          </button>
        </div>
      </div>
    </div>
  );
}

export default LoadtestStudioWidget;
