import { colorLegend, defineChart, lineY } from "@tanstack/charts";
import { Chart } from "@tanstack/charts/react";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { scaleOrdinal } from "@tanstack/charts/scales/ordinal";
import { scalePoint } from "@tanstack/charts/scales/point";
import { tooltip } from "@tanstack/charts/tooltip";
import { useMemo } from "react";
import type { RequestLogStatsBucket } from "../api";

interface LatencyRow {
  label: string;
  series: "p50" | "p95" | "p99";
  ms: number;
}

function fmtLabel(ms: number): string {
  const d = new Date(ms);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
}

export function LatencyTrendChart({
  buckets,
  height = 200,
}: {
  buckets: RequestLogStatsBucket[];
  height?: number;
}) {
  const rows = useMemo<LatencyRow[]>(() => {
    const out: LatencyRow[] = [];
    for (const b of buckets) {
      const label = fmtLabel(b.bucketStart);
      out.push({ label, series: "p50", ms: b.p50Ms });
      out.push({ label, series: "p95", ms: b.p95Ms });
      out.push({ label, series: "p99", ms: b.p99Ms });
    }
    return out;
  }, [buckets]);

  const hasData = useMemo(() => buckets.some((b) => b.p99Ms > 0), [buckets]);

  const definition = useMemo(
    () =>
      defineChart({
        marks: [lineY(rows, { x: "label", y: "ms", z: "series", color: "series" })],
        scales: {
          x: { scale: () => scalePoint<string>().padding(0.2) },
          y: { scale: scaleLinear, nice: true, grid: true, axis: { label: "ms" } },
        },
        color: {
          scale: () =>
            scaleOrdinal<string, string>()
              .domain(["p50", "p95", "p99"])
              .range(["#10b981", "#f59e0b", "#dc2626"]),
          legend: colorLegend({ label: "Percentile" }),
        },
        svgAnimation: true,
        tooltip,
      }),
    [rows],
  );

  if (!hasData) {
    return (
      <div
        style={{ height }}
        className="flex flex-col items-center justify-center rounded-md border border-dashed border-line bg-subtle/30 text-center"
      >
        <span className="text-label text-primary">No latency samples yet</span>
        <span className="mt-4 text-caption text-secondary">
          p50 / p95 / p99 timings populate as requests are recorded.
        </span>
      </div>
    );
  }

  return (
    <div style={{ width: "100%", height }} className="min-w-0">
      <Chart
        definition={definition}
        height={height}
        ariaLabel="Request latency percentiles p50, p95, and p99 in milliseconds"
      />
    </div>
  );
}
