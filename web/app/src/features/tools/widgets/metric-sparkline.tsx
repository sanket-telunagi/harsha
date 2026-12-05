import { Activity, ChevronDown, TrendingUp } from "lucide-react";
import React, { useMemo, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { WidgetInstanceNode } from "../ast";
import { useWidgetBinding } from "../engine/state";

export interface MetricSparklineWidgetProps {
  node: WidgetInstanceNode;
}

export function MetricSparklineWidget({ node }: MetricSparklineWidgetProps) {
  const resolvedInputs = useWidgetBinding(node.id, node.inputBindings, node.config);

  const initialMetric = String(resolvedInputs.metricKey ?? node.config?.metricKey ?? "cpu");
  const [metricKey, setMetricKey] = useState(initialMetric);
  const [timeWindow, setTimeWindow] = useState("5m");

  // Generate deterministic synthetic metric curve points
  const dataPoints = useMemo(() => {
    const points: number[] = [];
    const count = 30;
    const baseValue = metricKey === "memory" ? 64 : metricKey === "latency" ? 45 : 32;
    for (let i = 0; i < count; i++) {
      const noise = Math.sin(i * 0.4) * 12 + Math.cos(i * 0.7) * 8;
      points.push(Math.max(5, Math.min(98, Math.round(baseValue + noise))));
    }
    return points;
  }, [metricKey, timeWindow]);

  const minVal = Math.min(...dataPoints);
  const maxVal = Math.max(...dataPoints);
  const currentVal = dataPoints[dataPoints.length - 1] ?? 0;
  const avgVal = Math.round(dataPoints.reduce((acc, v) => acc + v, 0) / dataPoints.length);

  // SVG coordinate transformation
  const svgWidth = 280;
  const svgHeight = 64;
  const range = maxVal - minVal || 1;
  const pathD = useMemo(() => {
    return dataPoints
      .map((val, idx) => {
        const x = (idx / (dataPoints.length - 1)) * svgWidth;
        const y = svgHeight - ((val - minVal) / range) * (svgHeight - 12) - 6;
        return `${idx === 0 ? "M" : "L"} ${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
  }, [dataPoints, minVal, range]);

  const areaD = useMemo(() => {
    if (!pathD) return "";
    return `${pathD} L ${svgWidth},${svgHeight} L 0,${svgHeight} Z`;
  }, [pathD]);

  const getUnit = () => {
    if (metricKey === "cpu" || metricKey === "memory") return "%";
    if (metricKey === "latency") return " ms";
    return " rps";
  };

  const getLabel = () => {
    if (node.title) return node.title;
    if (metricKey === "cpu") return "CPU Utilization";
    if (metricKey === "memory") return "Memory Usage";
    if (metricKey === "latency") return "Request Latency";
    return "System Metrics";
  };

  return (
    <div
      data-testid={`widget-${node.id}`}
      className="flex flex-col border border-border/80 rounded-lg bg-card text-card-foreground shadow-sm overflow-hidden"
    >
      <div className="flex items-center justify-between px-16 py-12 border-b border-border/60 bg-muted/30">
        <div className="flex items-center gap-8">
          <Activity className="size-16 text-primary" />
          <span className="font-semibold text-sm">{getLabel()}</span>
        </div>
        <div className="flex items-center gap-6">
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <button
                  type="button"
                  className="h-28 px-8 text-xs font-mono rounded border border-border bg-background hover:bg-muted/40 transition flex items-center gap-4 cursor-pointer"
                >
                  <span>{timeWindow}</span>
                  <ChevronDown className="size-11 text-muted-foreground" />
                </button>
              }
            />
            <DropdownMenuContent
              align="end"
              className="w-28 bg-card border border-border shadow-xl"
            >
              <DropdownMenuGroup>
                <DropdownMenuLabel>Time Window</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuRadioGroup value={timeWindow} onValueChange={setTimeWindow}>
                  {["1m", "5m", "15m", "1h"].map((tw) => (
                    <DropdownMenuRadioItem key={tw} value={tw} closeOnClick>
                      <span className="font-mono text-xs">{tw}</span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <div className="p-16 flex flex-col gap-12">
        <div className="flex items-baseline justify-between">
          <div className="flex items-baseline gap-6">
            <span className="text-2xl font-bold font-mono tracking-tight text-foreground">
              {currentVal}
            </span>
            <span className="text-xs text-muted-foreground font-mono">{getUnit()}</span>
          </div>
          <div className="flex items-center gap-12 text-xs text-muted-foreground font-mono">
            <span>
              min: {minVal}
              {getUnit()}
            </span>
            <span>
              avg: {avgVal}
              {getUnit()}
            </span>
            <span>
              max: {maxVal}
              {getUnit()}
            </span>
          </div>
        </div>

        <div className="relative w-full h-64 overflow-hidden rounded bg-muted/20">
          <svg
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            className="w-full h-full overflow-visible"
            preserveAspectRatio="none"
          >
            <defs>
              <linearGradient id={`grad-${node.id}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--primary)" stopOpacity="0.3" />
                <stop offset="100%" stopColor="var(--primary)" stopOpacity="0.0" />
              </linearGradient>
            </defs>
            <path d={areaD} fill={`url(#grad-${node.id})`} />
            <path
              d={pathD}
              fill="none"
              stroke="var(--primary)"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>
      </div>
    </div>
  );
}

export default MetricSparklineWidget;
