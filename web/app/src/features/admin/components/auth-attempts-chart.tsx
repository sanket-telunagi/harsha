import { barY, colorLegend, defineChart } from "@tanstack/charts";
import { Chart } from "@tanstack/charts/react";
import { scaleBand } from "@tanstack/charts/scales/band";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { scaleOrdinal } from "@tanstack/charts/scales/ordinal";
import { tooltip } from "@tanstack/charts/tooltip";
import { useMemo } from "react";
import type { AdminAuthAttemptBucket } from "../api";

interface AuthChartRow {
  label: string;
  bucketStart: number;
  outcome: "Succeeded" | "Failed";
  y1: number;
  y2: number;
  count: number;
}

function formatHourLabel(ms: number): string {
  const d = new Date(ms);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
}

export function AuthAttemptsChart({
  buckets,
  height = 200,
}: {
  buckets: AdminAuthAttemptBucket[];
  height?: number;
}) {
  const rows = useMemo<AuthChartRow[]>(() => {
    const out: AuthChartRow[] = [];
    for (const b of buckets) {
      const label = formatHourLabel(b.bucketStart);
      if (b.succeeded > 0 || b.failed === 0) {
        out.push({
          label,
          bucketStart: b.bucketStart,
          outcome: "Succeeded",
          y1: 0,
          y2: b.succeeded,
          count: b.succeeded,
        });
      }
      if (b.failed > 0) {
        out.push({
          label,
          bucketStart: b.bucketStart,
          outcome: "Failed",
          y1: b.succeeded,
          y2: b.succeeded + b.failed,
          count: b.failed,
        });
      }
    }
    return out;
  }, [buckets]);

  const totalCount = useMemo(
    () => buckets.reduce((acc, b) => acc + b.succeeded + b.failed, 0),
    [buckets],
  );

  const definition = useMemo(
    () =>
      defineChart({
        marks: [
          barY(rows, {
            x: "label",
            y1: "y1",
            y2: "y2",
            color: "outcome",
          }),
        ],
        scales: {
          x: {
            scale: () => scaleBand<string>().padding(0.28),
          },
          y: {
            scale: scaleLinear,
            nice: true,
            grid: true,
          },
        },
        color: {
          scale: () =>
            scaleOrdinal<string, string>()
              .domain(["Succeeded", "Failed"])
              .range(["#10b981", "#dc2626"]),
          legend: colorLegend({ label: "Outcome" }),
        },
        svgAnimation: true,
        tooltip,
      }),
    [rows],
  );

  if (buckets.length === 0 || totalCount === 0) {
    return (
      <div
        style={{ height }}
        className="flex flex-col items-center justify-center rounded-md border border-dashed border-line bg-subtle/30 text-center"
      >
        <span className="text-label text-primary">No auth attempts in window</span>
        <span className="mt-4 text-caption text-secondary">
          Sign-in, MFA, setup, and reset activity will appear here.
        </span>
      </div>
    );
  }

  return (
    <div style={{ width: "100%", height }} className="min-w-0">
      <Chart
        definition={definition}
        height={height}
        ariaLabel="Authentication attempts over time stacked by succeeded and failed outcomes"
      />
    </div>
  );
}
