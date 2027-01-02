import { barY, colorLegend, defineChart } from "@tanstack/charts";
import { Chart } from "@tanstack/charts/react";
import { scaleBand } from "@tanstack/charts/scales/band";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { scaleOrdinal } from "@tanstack/charts/scales/ordinal";
import { tooltip } from "@tanstack/charts/tooltip";
import { useMemo } from "react";
import type { AdminSchedulerRunBucket } from "../api";

interface RunRow {
  label: string;
  outcome: "Success" | "Failure" | "Other";
  y1: number;
  y2: number;
}

export function SchedulerOutcomesChart({
  buckets,
  height = 180,
}: {
  buckets: AdminSchedulerRunBucket[];
  height?: number;
}) {
  const rows = useMemo<RunRow[]>(() => {
    const out: RunRow[] = [];
    for (const b of buckets) {
      const label = new Date(b.bucketStart).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      });
      let acc = 0;
      const push = (outcome: RunRow["outcome"], n: number) => {
        if (n <= 0) return;
        out.push({ label, outcome, y1: acc, y2: acc + n });
        acc += n;
      };
      push("Success", b.success);
      push("Failure", b.failure);
      push("Other", b.other);
      if (acc === 0) out.push({ label, outcome: "Success", y1: 0, y2: 0 });
    }
    return out;
  }, [buckets]);

  const total = useMemo(
    () => buckets.reduce((a, b) => a + b.success + b.failure + b.other, 0),
    [buckets],
  );

  const definition = useMemo(
    () =>
      defineChart({
        marks: [barY(rows, { x: "label", y1: "y1", y2: "y2", color: "outcome" })],
        scales: {
          x: { scale: () => scaleBand<string>().padding(0.28) },
          y: { scale: scaleLinear, nice: true, grid: true },
        },
        color: {
          scale: () =>
            scaleOrdinal<string, string>()
              .domain(["Success", "Failure", "Other"])
              .range(["#10b981", "#dc2626", "#71717a"]),
          legend: colorLegend({ label: "Run status" }),
        },
        svgAnimation: true,
        tooltip,
      }),
    [rows],
  );

  if (total === 0) {
    return (
      <div
        style={{ height }}
        className="flex flex-col items-center justify-center rounded-md border border-dashed border-line bg-subtle/30 text-center"
      >
        <span className="text-label text-primary">No scheduler runs in last 24h</span>
        <span className="mt-4 text-caption text-secondary">
          Run history across all teams appears here.
        </span>
      </div>
    );
  }

  return (
    <div style={{ width: "100%", height }} className="min-w-0">
      <Chart
        definition={definition}
        height={height}
        ariaLabel="Scheduler run outcomes over the last 24 hours"
      />
    </div>
  );
}
