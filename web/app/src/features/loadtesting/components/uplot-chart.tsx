import { useEffect, useMemo, useRef, useState } from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import { useDarkMode } from "../../api-studio/use-dark-mode";
import type { SampleView } from "../api";

export type ChartKind = "traffic" | "latency" | "errors";

export const SERIES_COLORS = {
  rps: "#3b82f6",
  vus: "#a855f7",
  p50: "#10b981",
  p90: "#f59e0b",
  p95: "#f97316",
  p99: "#ef4444",
  errors: "#ef4444",
};

export interface UPlotChartProps {
  samples: SampleView[];
  startedAt?: number | null;
  durationSeconds?: number;
  kind: ChartKind;
  height?: number;
  onHoverSample?: (sample: SampleView | null) => void;
}

const round = (n: number, digits = 1) => Math.round(n * 10 ** digits) / 10 ** digits;

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16) || 0;
  const g = parseInt(clean.slice(2, 4), 16) || 0;
  const b = parseInt(clean.slice(4, 6), 16) || 0;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function makeGradient(colorHex: string, opacityTop: number, opacityBottom = 0.0) {
  return (u: uPlot) => {
    try {
      const ctx = u?.ctx;
      if (!ctx) return hexToRgba(colorHex, opacityTop * 0.4);
      const top = u.bbox?.top ?? 0;
      const height = Math.max(1, u.bbox?.height || 100);
      const grad = ctx.createLinearGradient(0, top, 0, top + height);
      grad.addColorStop(0, hexToRgba(colorHex, opacityTop));
      grad.addColorStop(1, hexToRgba(colorHex, opacityBottom));
      return grad;
    } catch {
      return hexToRgba(colorHex, opacityTop * 0.4);
    }
  };
}

function seriesFor(kind: ChartKind): uPlot.Series[] {
  const elapsed: uPlot.Series = {
    label: "Time",
    value: (_u, v) => (v == null ? "—" : `${v.toFixed(1)}s`),
  };

  if (kind === "traffic") {
    return [
      elapsed,
      {
        label: "Throughput",
        scale: "rps",
        stroke: SERIES_COLORS.rps,
        width: 1.25,
        fill: makeGradient(SERIES_COLORS.rps, 0.3, 0.01),
        points: { show: true, size: 3 },
        value: (_u, v) => (v == null ? "—" : `${round(v, 1)} req/s`),
      },
      {
        label: "Virtual Users",
        scale: "vus",
        stroke: SERIES_COLORS.vus,
        width: 1.25,
        dash: [4, 3],
        fill: makeGradient(SERIES_COLORS.vus, 0.12, 0.01),
        points: { show: true, size: 3 },
        value: (_u, v) => (v == null ? "—" : `${v} VUs`),
      },
    ];
  }

  if (kind === "latency") {
    return [
      elapsed,
      {
        label: "p50",
        scale: "ms",
        stroke: SERIES_COLORS.p50,
        width: 1.25,
        fill: makeGradient(SERIES_COLORS.p50, 0.18, 0.01),
        points: { show: true, size: 3 },
        value: (_u, v) => (v == null ? "—" : `${round(v, 1)} ms`),
      },
      {
        label: "p90",
        scale: "ms",
        stroke: SERIES_COLORS.p90,
        width: 1.25,
        points: { show: true, size: 3 },
        value: (_u, v) => (v == null ? "—" : `${round(v, 1)} ms`),
      },
      {
        label: "p95",
        scale: "ms",
        stroke: SERIES_COLORS.p95,
        width: 1.5,
        fill: makeGradient(SERIES_COLORS.p95, 0.1, 0.01),
        points: { show: true, size: 3 },
        value: (_u, v) => (v == null ? "—" : `${round(v, 1)} ms`),
      },
      {
        label: "p99",
        scale: "ms",
        stroke: SERIES_COLORS.p99,
        width: 1.25,
        dash: [3, 2],
        points: { show: true, size: 3 },
        value: (_u, v) => (v == null ? "—" : `${round(v, 1)} ms`),
      },
    ];
  }

  return [
    elapsed,
    {
      label: "Errors",
      scale: "pct",
      stroke: SERIES_COLORS.errors,
      width: 1.25,
      fill: makeGradient(SERIES_COLORS.errors, 0.35, 0.01),
      points: { show: true, size: 3 },
      value: (_u, v) => (v == null ? "—" : `${round(v, 2)}%`),
    },
  ];
}

function monotonic(times: number[]): number[] {
  const out: number[] = [];
  let last = -Infinity;
  for (const time of times) {
    const next = time <= last ? last + 0.001 : time;
    out.push(next);
    last = next;
  }
  return out;
}

function dataFor(
  kind: ChartKind,
  samples: SampleView[],
  startedAt?: number | null,
): uPlot.AlignedData {
  const base = samples[0]?.at ?? startedAt ?? 0;
  const t = monotonic(samples.map((s) => Math.max(0, (s.at - base) / 1000)));

  if (kind === "traffic") {
    return [t, samples.map((s) => round(s.rps)), samples.map((s) => s.vus)];
  }

  if (kind === "latency") {
    const pick = (f: (s: SampleView) => number | null | undefined, fallbackKey: string) =>
      samples.map((s) => {
        const v = f(s) ?? (s as Record<string, any>)[fallbackKey];
        return v == null ? null : round(v);
      });
    return [
      t,
      pick((s) => s.p50Ms, "p50_ms"),
      pick((s) => s.p90Ms, "p90_ms"),
      pick((s) => s.p95Ms, "p95_ms"),
      pick((s) => s.p99Ms, "p99_ms"),
    ];
  }

  return [t, samples.map((s) => round(s.failedRate * 100, 2))];
}

interface TooltipState {
  visible: boolean;
  left: number;
  top: number;
  timeSec: number;
  items: Array<{ label: string; color: string; value: string }>;
}

export function UPlotChart({
  samples,
  startedAt,
  durationSeconds,
  kind,
  height = 145,
  onHoverSample,
}: UPlotChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const plotRef = useRef<uPlot | null>(null);
  const dark = useDarkMode();
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const samplesRef = useRef(samples);
  samplesRef.current = samples;

  const onHoverRef = useRef(onHoverSample);
  onHoverRef.current = onHoverSample;

  const data = useMemo(() => dataFor(kind, samples, startedAt), [kind, samples, startedAt]);
  const dataRef = useRef(data);
  dataRef.current = data;

  const latestSample = samples[samples.length - 1];
  const activeIdx = hoverIdx != null && hoverIdx < samples.length ? hoverIdx : null;
  const displaySample = activeIdx != null ? samples[activeIdx] : latestSample;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const gridColor = dark ? "rgba(255, 255, 255, 0.05)" : "rgba(0, 0, 0, 0.05)";
    const textColor = dark ? "#94a3b8" : "#64748b";

    const axis = (scale: string, side?: number): uPlot.Axis => ({
      scale,
      side,
      stroke: textColor,
      grid: { stroke: side === 1 ? "transparent" : gridColor, width: 1 },
      ticks: { show: false },
      font: "10px var(--font-mono, 'Geist Mono Variable', ui-monospace, monospace)",
      size: 40,
    });

    const axes: uPlot.Axis[] = [
      {
        ...axis("x", 2),
        values: (_u, ticks) => ticks.map((v) => `${Math.round(v)}s`),
        size: 22,
        space: 45,
      },
    ];

    if (kind === "traffic") {
      axes.push(
        { ...axis("rps", 3), values: (_u, t) => t.map((v) => `${Math.round(v)}/s`), size: 42 },
        { ...axis("vus", 1), values: (_u, t) => t.map((v) => `${Math.round(v)}`), size: 28 },
      );
    } else if (kind === "latency") {
      axes.push({
        ...axis("ms", 3),
        values: (_u, t) => t.map((v) => `${Math.round(v)}ms`),
        size: 46,
      });
    } else {
      axes.push({
        ...axis("pct", 3),
        values: (_u, t) => t.map((v) => `${round(v, 1)}%`),
        size: 38,
      });
    }

    const plot = new uPlot(
      {
        width: Math.max(el.clientWidth || 300, 100),
        height,
        cursor: {
          sync: { key: "loadtest" },
          drag: { x: true, y: false },
          points: { size: 5, width: 1.5 },
          focus: { prox: 25 },
        },
        legend: { show: false },
        scales: {
          x: {
            time: false,
            range: (_u, _min, max) => [0, Math.max(5, max || 0)],
          },
          rps: {
            auto: true,
            range: (_u, _min, max) => [0, Math.max(1, max || 1)],
          },
          vus: {
            auto: true,
            range: (_u, _min, max) => [0, Math.max(1, max || 1)],
          },
          ms: {
            auto: true,
            range: (_u, _min, max) => [0, Math.max(10, max || 10)],
          },
          pct: {
            auto: true,
            range: (_u, _min, max) => [0, Math.max(1, max || 1)],
          },
        },
        axes,
        series: seriesFor(kind),
        hooks: {
          setCursor: [
            (u) => {
              const idx = u.cursor.idx;
              if (idx == null) {
                setTooltip(null);
                setHoverIdx(null);
                onHoverRef.current?.(null);
                return;
              }

              setHoverIdx(idx);
              const currSamples = samplesRef.current;
              if (idx >= 0 && idx < currSamples.length) {
                onHoverRef.current?.(currSamples[idx] ?? null);
              }

              const timeSec = u.data[0]?.[idx] ?? 0;
              const bbox = u.bbox;
              const cursorLeft = (u.cursor.left ?? 0) + bbox.left;
              const cursorTop = u.cursor.top ?? 0;

              const items: Array<{ label: string; color: string; value: string }> = [];
              if (kind === "traffic") {
                const rps = u.data[1]?.[idx];
                const vus = u.data[2]?.[idx];
                if (rps != null) {
                  items.push({
                    label: "Throughput",
                    color: SERIES_COLORS.rps,
                    value: `${round(rps, 1)} req/s`,
                  });
                }
                if (vus != null) {
                  items.push({
                    label: "VUs",
                    color: SERIES_COLORS.vus,
                    value: `${vus} active`,
                  });
                }
              } else if (kind === "latency") {
                const p50 = u.data[1]?.[idx];
                const p90 = u.data[2]?.[idx];
                const p95 = u.data[3]?.[idx];
                const p99 = u.data[4]?.[idx];
                if (p50 != null)
                  items.push({
                    label: "p50",
                    color: SERIES_COLORS.p50,
                    value: `${round(p50, 1)} ms`,
                  });
                if (p90 != null)
                  items.push({
                    label: "p90",
                    color: SERIES_COLORS.p90,
                    value: `${round(p90, 1)} ms`,
                  });
                if (p95 != null)
                  items.push({
                    label: "p95",
                    color: SERIES_COLORS.p95,
                    value: `${round(p95, 1)} ms`,
                  });
                if (p99 != null)
                  items.push({
                    label: "p99",
                    color: SERIES_COLORS.p99,
                    value: `${round(p99, 1)} ms`,
                  });
              } else {
                const errPct = u.data[1]?.[idx];
                if (errPct != null) {
                  items.push({
                    label: "Error Rate",
                    color: SERIES_COLORS.errors,
                    value: `${round(errPct, 2)}%`,
                  });
                }
              }

              setTooltip({
                visible: true,
                left: Math.min(cursorLeft + 12, (el.clientWidth || 320) - 150),
                top: Math.max(6, cursorTop - 10),
                timeSec,
                items,
              });
            },
          ],
        },
      },
      dataRef.current,
      el,
    );

    plotRef.current = plot;

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const width = Math.floor(entry.contentRect.width);
        if (width > 20 && plotRef.current) {
          plotRef.current.setSize({ width, height });
        }
      }
    });
    observer.observe(el);

    const onDblClick = () => {
      plot.setData(dataRef.current.map((c) => c.slice()) as uPlot.AlignedData, true);
    };
    el.addEventListener("dblclick", onDblClick);

    return () => {
      el.removeEventListener("dblclick", onDblClick);
      observer.disconnect();
      plot.destroy();
      plotRef.current = null;
    };
  }, [kind, height, dark]);

  useEffect(() => {
    const plot = plotRef.current;
    if (!plot) return;
    const copy = data.map((column) => column.slice()) as uPlot.AlignedData;
    plot.setData(copy, true);
  }, [data]);

  return (
    <div className="flex w-full flex-col">
      {/* Live reactive legend header with real-time streaming values */}
      <div className="loadtest-legend-bar">
        {kind === "traffic" && (
          <>
            <div className="loadtest-legend-item">
              <span
                className="loadtest-legend-pill"
                style={{ backgroundColor: SERIES_COLORS.rps }}
              />
              <span>Throughput:</span>
              <span className="loadtest-legend-val">
                {displaySample ? `${round(displaySample.rps, 1)} req/s` : "—"}
              </span>
            </div>
            <div className="loadtest-legend-item">
              <span
                className="loadtest-legend-pill"
                style={{ backgroundColor: SERIES_COLORS.vus }}
              />
              <span>VUs:</span>
              <span className="loadtest-legend-val">
                {displaySample ? `${displaySample.vus}` : "—"}
              </span>
            </div>
          </>
        )}

        {kind === "latency" && (
          <>
            <div className="loadtest-legend-item">
              <span
                className="loadtest-legend-pill"
                style={{ backgroundColor: SERIES_COLORS.p50 }}
              />
              <span>p50:</span>
              <span className="loadtest-legend-val">
                {displaySample?.p50Ms != null ? `${round(displaySample.p50Ms, 1)} ms` : "—"}
              </span>
            </div>
            <div className="loadtest-legend-item">
              <span
                className="loadtest-legend-pill"
                style={{ backgroundColor: SERIES_COLORS.p90 }}
              />
              <span>p90:</span>
              <span className="loadtest-legend-val">
                {displaySample?.p90Ms != null ? `${round(displaySample.p90Ms, 1)} ms` : "—"}
              </span>
            </div>
            <div className="loadtest-legend-item">
              <span
                className="loadtest-legend-pill"
                style={{ backgroundColor: SERIES_COLORS.p95 }}
              />
              <span>p95:</span>
              <span className="loadtest-legend-val">
                {displaySample?.p95Ms != null ? `${round(displaySample.p95Ms, 1)} ms` : "—"}
              </span>
            </div>
            <div className="loadtest-legend-item">
              <span
                className="loadtest-legend-pill"
                style={{ backgroundColor: SERIES_COLORS.p99 }}
              />
              <span>p99:</span>
              <span className="loadtest-legend-val">
                {displaySample?.p99Ms != null ? `${round(displaySample.p99Ms, 1)} ms` : "—"}
              </span>
            </div>
          </>
        )}

        {kind === "errors" && (
          <div className="loadtest-legend-item">
            <span
              className="loadtest-legend-pill"
              style={{ backgroundColor: SERIES_COLORS.errors }}
            />
            <span>Errors:</span>
            <span className="loadtest-legend-val">
              {displaySample ? `${round(displaySample.failedRate * 100, 2)}%` : "—"}
            </span>
          </div>
        )}

        {activeIdx != null && (
          <span className="ml-auto text-[10px] text-secondary">
            at +{(data[0]?.[activeIdx] ?? 0).toFixed(1)}s
          </span>
        )}
      </div>

      <div
        ref={containerRef}
        className="loadtest-chart relative w-full min-w-0"
        style={{ minHeight: height }}
        onMouseLeave={() => {
          setTooltip(null);
          setHoverIdx(null);
          onHoverRef.current?.(null);
        }}
      >
        {tooltip && tooltip.visible && (
          <div
            className="loadtest-tooltip"
            style={{
              left: `${tooltip.left}px`,
              top: `${tooltip.top}px`,
            }}
          >
            <div className="flex items-center justify-between gap-8 border-b border-line pb-2 text-[10px] text-secondary">
              <span>Snapshot</span>
              <span className="font-semibold text-primary">+{tooltip.timeSec.toFixed(1)}s</span>
            </div>
            <div className="flex flex-col gap-2 pt-1">
              {tooltip.items.map((item) => (
                <div
                  key={item.label}
                  className="flex items-center justify-between gap-12 text-[11px]"
                >
                  <div className="flex items-center gap-4 text-secondary">
                    <span className="size-6 rounded-full" style={{ backgroundColor: item.color }} />
                    <span>{item.label}</span>
                  </div>
                  <span className="font-semibold text-primary">{item.value}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
