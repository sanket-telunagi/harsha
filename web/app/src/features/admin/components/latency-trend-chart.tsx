import { barY, colorLegend, defineChart } from "@tanstack/charts";
import { Chart } from "@tanstack/charts/react";
import { scaleBand } from "@tanstack/charts/scales/band";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { scaleOrdinal } from "@tanstack/charts/scales/ordinal";
import { tooltip } from "@tanstack/charts/tooltip";
import { useMemo } from "react";
import type { RequestLogStatsBucket } from "../api";

interface BarRow {
  label: string;
  cls: "2xx" | "3xx" | "4xx" | "5xx";
  y1: number;
  y2: number;
}

function fmtLabel(ms: number): string {
  const d = new Date(ms);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
}

export function RequestsTimelineChart({
  buckets,
  height = 200,
}: {
  buckets: RequestLogStatsBucket[];
  height?: number;
}) {
  const rows = useMemo<BarRow[]>(() => {
    const out: BarRow[] = [];
    for (const b of buckets) {
      const label = fmtLabel(b.bucketStart);
      let acc = 0;
      const push = (cls: BarRow["cls"], n: number) => {
        if (n <= 0) return;
        out.push({ label, cls, y1: acc, y2: acc + n });
        acc += n;
      };
      push("2xx", b.s2xx);
      push("3xx", b.s3xx);
      push("4xx", b.s4xx);
      push("5xx", b.s5xx);
      if (acc === 0) {
        out.push({ label, cls: "2xx", y1: 0, y2: 0 });
      }
    }
    return out;
  }, [buckets]);

  const total = useMemo(
    () => buckets.reduce((a, b) => a + b.s2xx + b.s3xx + b.s4xx + b.s5xx, 0),
    [buckets],
  );

  const definition = useMemo(
    () =>
      defineChart({
        marks: [barY(rows, { x: "label", y1: "y1", y2: "y2", color: "cls" })],
        scales: {
          x: { scale: () => scaleBand<string>().padding(0.26) },
          y: { scale: scaleLinear, nice: true, grid: true },
        },
        color: {
          scale: () =>
            scaleOrdinal<string, string>()
              .domain(["2xx", "3xx", "4xx", "5xx"])
              .range(["#10b981", "#0ea5e9", "#f59e0b", "#dc2626"]),
          legend: colorLegend({ label: "Status" }),
        },
        svgAnimation: true,
        tooltip,
      }),
    [rows],
  );

  if (buckets.length === 0 || total === 0) {
    return (
      <div
        style={{ height }}
        className="flex flex-col items-center justify-center rounded-md border border-dashed border-line bg-subtle/30 text-center"
      >
        <span className="text-label text-primary">No HTTP traffic in window</span>
        <span className="mt-4 text-caption text-secondary">
          API and MCP requests are logged into logs.sqlite3 automatically.
        </span>
      </div>
    );
  }

  return (
    <div style={{ width: "100%", height }} className="min-w-0">
      <Chart
        definition={definition}
        height={height}
        ariaLabel="HTTP requests over time stacked by status class"
      />
    </div>
  );
}
