import { Document, G, Line, Page, Path, StyleSheet, Svg, Text, View } from "@react-pdf/renderer";
import type React from "react";
import type { RunDetailResponse, SampleView } from "./api";

// pdfcn executive palette & styling tokens
const colors = {
  background: "#ffffff",
  foreground: "#0f172a",
  muted: "#64748b",
  border: "#e2e8f0",
  borderLight: "#f1f5f9",
  card: "#ffffff",
  subtle: "#f8fafc",
  primary: "#2563eb",
  success: "#16a34a",
  warning: "#d97706",
  destructive: "#dc2626",
};

const styles = StyleSheet.create({
  page: {
    backgroundColor: colors.background,
    paddingTop: 32,
    paddingBottom: 40,
    paddingHorizontal: 36,
    fontFamily: "Helvetica",
    fontSize: 9,
    color: colors.foreground,
    lineHeight: 1.4,
  },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    borderBottomWidth: 1.5,
    borderBottomColor: colors.border,
    paddingBottom: 14,
    marginBottom: 16,
  },
  titleCol: {
    flex: 1,
  },
  metaCol: {
    alignItems: "flex-end",
  },
  mainTitle: {
    fontSize: 18,
    fontWeight: "bold",
    color: colors.foreground,
    letterSpacing: -0.3,
    marginBottom: 4,
  },
  subTitle: {
    fontSize: 9.5,
    color: colors.muted,
  },
  statusBadge: {
    borderRadius: 4,
    paddingVertical: 3,
    paddingHorizontal: 8,
    marginBottom: 4,
    alignSelf: "flex-end",
  },
  badgeSuccess: {
    backgroundColor: "#dcfce7",
    color: "#15803d",
  },
  badgeFailed: {
    backgroundColor: "#fee2e2",
    color: "#b91c1c",
  },
  badgeRunning: {
    backgroundColor: "#dbeafe",
    color: "#1d4ed8",
  },
  statusText: {
    fontSize: 8,
    fontWeight: "bold",
    textTransform: "uppercase",
  },
  dateText: {
    fontSize: 8,
    color: colors.muted,
  },
  sectionTitle: {
    fontSize: 10.5,
    fontWeight: "bold",
    color: colors.foreground,
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginBottom: 8,
    marginTop: 12,
  },
  // KPI Cards
  kpiGrid: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 16,
  },
  kpiCard: {
    flex: 1,
    backgroundColor: colors.subtle,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 6,
    padding: 10,
  },
  kpiLabel: {
    fontSize: 7.5,
    color: colors.muted,
    textTransform: "uppercase",
    fontWeight: "bold",
    letterSpacing: 0.4,
    marginBottom: 4,
  },
  kpiValue: {
    fontSize: 14,
    fontWeight: "bold",
    color: colors.foreground,
    marginBottom: 2,
  },
  kpiSub: {
    fontSize: 7.5,
    color: colors.muted,
  },
  // Graph Shell
  graphShell: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 6,
    padding: 10,
    marginBottom: 14,
    backgroundColor: colors.card,
  },
  graphHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 8,
  },
  graphTitle: {
    fontSize: 9,
    fontWeight: "bold",
    color: colors.foreground,
  },
  graphLegendRow: {
    flexDirection: "row",
    gap: 10,
    alignItems: "center",
  },
  legendItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  legendDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  legendLabel: {
    fontSize: 7.5,
    color: colors.muted,
  },
  // Table
  tableWrapper: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 6,
    overflow: "hidden",
    marginBottom: 14,
  },
  tableHeader: {
    flexDirection: "row",
    backgroundColor: colors.subtle,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  tableRow: {
    flexDirection: "row",
    borderBottomWidth: 0.5,
    borderBottomColor: colors.borderLight,
    paddingVertical: 5,
    paddingHorizontal: 8,
  },
  tableColHeader: {
    fontSize: 7.5,
    fontWeight: "bold",
    color: colors.muted,
    textTransform: "uppercase",
  },
  tableColCell: {
    fontSize: 8,
    color: colors.foreground,
  },
  tableColNum: {
    fontSize: 8,
    color: colors.foreground,
    textAlign: "right",
  },
  tagOk: {
    backgroundColor: "#dcfce7",
    color: "#15803d",
    paddingVertical: 1,
    paddingHorizontal: 4,
    borderRadius: 3,
    fontSize: 7,
    fontWeight: "bold",
  },
  tagFail: {
    backgroundColor: "#fee2e2",
    color: "#b91c1c",
    paddingVertical: 1,
    paddingHorizontal: 4,
    borderRadius: 3,
    fontSize: 7,
    fontWeight: "bold",
  },
  // Footer
  footer: {
    position: "absolute",
    bottom: 20,
    left: 36,
    right: 36,
    flexDirection: "row",
    justifyContent: "space-between",
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
    paddingTop: 8,
  },
  footerText: {
    fontSize: 7.5,
    color: colors.muted,
  },
});

function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / k ** i).toFixed(1)} ${sizes[i]}`;
}

function formatMs(ms: number | null | undefined): string {
  if (ms == null) return "—";
  if (ms < 1) return `${(ms * 1000).toFixed(0)} µs`;
  if (ms < 1000) return `${ms.toFixed(1)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export interface PdfReportDocumentProps {
  detail: RunDetailResponse;
  samples: SampleView[];
}

export const PdfReportDocument: React.FC<PdfReportDocumentProps> = ({ detail, samples }) => {
  const { run, summary } = detail;
  const isFailed = run.state === "failed" || run.state === "lost" || run.thresholdsFailed;
  const isComplete = run.state === "completed" && !run.thresholdsFailed;

  const totalReqs = run.latest?.requests ?? 0;
  const peakRps = samples.length ? Math.max(...samples.map((s) => s.rps)) : (run.latest?.rps ?? 0);
  const errorRate = run.latest?.failedRate ? run.latest.failedRate * 100 : 0;
  const p95Latency = run.latest?.p95Ms ?? null;
  const p50Latency = run.latest?.p50Ms ?? null;

  // Build SVG sparkline paths for traffic (throughput)
  const svgWidth = 520;
  const svgHeight = 70;
  const padding = 15;
  const usableW = svgWidth - padding * 2;
  const usableH = svgHeight - padding * 2;

  let rpsPath = "";
  let vusPath = "";
  let latP95Path = "";
  let latP50Path = "";

  if (samples.length > 1) {
    const maxR = Math.max(...samples.map((s) => s.rps), 1);
    const maxV = Math.max(...samples.map((s) => s.vus), 1);
    const maxL = Math.max(...samples.map((s) => s.p95Ms ?? 0), 10);

    const step = usableW / (samples.length - 1);

    rpsPath = samples
      .map((s, i) => {
        const x = padding + i * step;
        const y = padding + usableH - (s.rps / maxR) * usableH;
        return `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(" ");

    vusPath = samples
      .map((s, i) => {
        const x = padding + i * step;
        const y = padding + usableH - (s.vus / maxV) * usableH;
        return `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(" ");

    latP95Path = samples
      .map((s, i) => {
        const x = padding + i * step;
        const val = s.p95Ms ?? 0;
        const y = padding + usableH - (val / maxL) * usableH;
        return `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(" ");

    latP50Path = samples
      .map((s, i) => {
        const x = padding + i * step;
        const val = s.p50Ms ?? 0;
        const y = padding + usableH - (val / maxL) * usableH;
        return `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(" ");
  }

  // Parse metrics from summary
  const metrics = (summary?.metrics as Record<string, any>) || {};
  const trendRows: Array<{
    name: string;
    avg: string;
    min: string;
    med: string;
    p95: string;
    max: string;
    ok: boolean;
  }> = [];
  const otherRows: Array<{ name: string; type: string; val: string; ok: boolean }> = [];

  for (const [key, m] of Object.entries(metrics)) {
    if (m && typeof m === "object" && m.values) {
      const v = m.values;
      const pass = m.thresholds ? Object.values(m.thresholds).every((t: any) => t && t.ok) : true;
      if ("avg" in v || "p(95)" in v || "med" in v) {
        trendRows.push({
          name: key,
          avg: formatMs(v.avg),
          min: formatMs(v.min),
          med: formatMs(v.med ?? v["p(50)"]),
          p95: formatMs(v["p(95)"]),
          max: formatMs(v.max),
          ok: pass,
        });
      } else {
        let displayVal = "—";
        if ("rate" in v) displayVal = `${(v.rate * 100).toFixed(2)}%`;
        else if ("count" in v) displayVal = v.count.toLocaleString();
        else if ("value" in v) displayVal = String(v.value);
        otherRows.push({
          name: key,
          type: m.type ?? "metric",
          val: displayVal,
          ok: pass,
        });
      }
    }
  }

  const generatedDate = new Date().toLocaleString("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  });

  return (
    <Document title={`Load Test Report - ${run.name}`}>
      <Page size="A4" style={styles.page}>
        {/* Header */}
        <View style={styles.headerRow}>
          <View style={styles.titleCol}>
            <Text style={styles.mainTitle}>{run.name}</Text>
            <Text style={styles.subTitle}>
              Runner: {run.runnerName || "Local Machine"} · Executed by{" "}
              {run.createdByName || run.createdBy || "Tester"}
            </Text>
          </View>
          <View style={styles.metaCol}>
            <View
              style={[
                styles.statusBadge,
                isComplete
                  ? styles.badgeSuccess
                  : isFailed
                    ? styles.badgeFailed
                    : styles.badgeRunning,
              ]}
            >
              <Text
                style={[
                  styles.statusText,
                  isComplete
                    ? styles.badgeSuccess
                    : isFailed
                      ? styles.badgeFailed
                      : styles.badgeRunning,
                ]}
              >
                {run.state.toUpperCase()} {run.thresholdsFailed ? "· FAILED" : ""}
              </Text>
            </View>
            <Text style={styles.dateText}>Generated: {generatedDate}</Text>
          </View>
        </View>

        {/* KPI Cards */}
        <View style={styles.kpiGrid}>
          <View style={styles.kpiCard}>
            <Text style={styles.kpiLabel}>Total Requests</Text>
            <Text style={styles.kpiValue}>{totalReqs.toLocaleString()}</Text>
            <Text style={styles.kpiSub}>Peak {peakRps.toFixed(1)} req/s</Text>
          </View>
          <View style={styles.kpiCard}>
            <Text style={styles.kpiLabel}>Virtual Users</Text>
            <Text style={styles.kpiValue}>{run.vus}</Text>
            <Text style={styles.kpiSub}>Target concurrency</Text>
          </View>
          <View style={styles.kpiCard}>
            <Text style={styles.kpiLabel}>p95 Latency</Text>
            <Text style={styles.kpiValue}>{formatMs(p95Latency)}</Text>
            <Text style={styles.kpiSub}>p50 {formatMs(p50Latency)}</Text>
          </View>
          <View style={styles.kpiCard}>
            <Text style={styles.kpiLabel}>Error Rate</Text>
            <Text style={[styles.kpiValue, errorRate > 0 ? { color: colors.destructive } : {}]}>
              {errorRate.toFixed(2)}%
            </Text>
            <Text style={styles.kpiSub}>{formatBytes(run.latest?.dataReceived)} rx</Text>
          </View>
        </View>

        {/* Chart 1: Traffic Sparkline */}
        <View style={styles.graphShell}>
          <View style={styles.graphHeader}>
            <Text style={styles.graphTitle}>Throughput (req/s) & Active Concurrency (VUs)</Text>
            <View style={styles.graphLegendRow}>
              <View style={styles.legendItem}>
                <View style={[styles.legendDot, { backgroundColor: colors.primary }]} />
                <Text style={styles.legendLabel}>Throughput</Text>
              </View>
              <View style={styles.legendItem}>
                <View style={[styles.legendDot, { backgroundColor: "#8b5cf6" }]} />
                <Text style={styles.legendLabel}>Virtual Users</Text>
              </View>
            </View>
          </View>
          {samples.length > 1 ? (
            <Svg width={svgWidth} height={svgHeight}>
              <G>
                <Line
                  x1={padding}
                  y1={svgHeight - padding}
                  x2={svgWidth - padding}
                  y2={svgHeight - padding}
                  stroke={colors.border}
                  strokeWidth={1}
                />
                <Line
                  x1={padding}
                  y1={padding}
                  x2={svgWidth - padding}
                  y2={padding}
                  stroke={colors.borderLight}
                  strokeWidth={0.5}
                  strokeDasharray="3 3"
                />
                {rpsPath ? (
                  <Path d={rpsPath} fill="none" stroke={colors.primary} strokeWidth={1.5} />
                ) : null}
                {vusPath ? (
                  <Path
                    d={vusPath}
                    fill="none"
                    stroke="#8b5cf6"
                    strokeWidth={1.5}
                    strokeDasharray="3 3"
                  />
                ) : null}
              </G>
            </Svg>
          ) : (
            <Text style={{ color: colors.muted, fontSize: 8 }}>
              Insufficient samples for time-series visualization.
            </Text>
          )}
        </View>

        {/* Chart 2: Latency Percentiles Sparkline */}
        <View style={styles.graphShell}>
          <View style={styles.graphHeader}>
            <Text style={styles.graphTitle}>Latency Distribution (p95 & p50 Percentiles)</Text>
            <View style={styles.graphLegendRow}>
              <View style={styles.legendItem}>
                <View style={[styles.legendDot, { backgroundColor: "#f97316" }]} />
                <Text style={styles.legendLabel}>p95 latency</Text>
              </View>
              <View style={styles.legendItem}>
                <View style={[styles.legendDot, { backgroundColor: colors.success }]} />
                <Text style={styles.legendLabel}>p50 latency</Text>
              </View>
            </View>
          </View>
          {samples.length > 1 ? (
            <Svg width={svgWidth} height={svgHeight}>
              <G>
                <Line
                  x1={padding}
                  y1={svgHeight - padding}
                  x2={svgWidth - padding}
                  y2={svgHeight - padding}
                  stroke={colors.border}
                  strokeWidth={1}
                />
                <Line
                  x1={padding}
                  y1={padding}
                  x2={svgWidth - padding}
                  y2={padding}
                  stroke={colors.borderLight}
                  strokeWidth={0.5}
                  strokeDasharray="3 3"
                />
                {latP95Path ? (
                  <Path d={latP95Path} fill="none" stroke="#f97316" strokeWidth={1.5} />
                ) : null}
                {latP50Path ? (
                  <Path d={latP50Path} fill="none" stroke={colors.success} strokeWidth={1.5} />
                ) : null}
              </G>
            </Svg>
          ) : (
            <Text style={{ color: colors.muted, fontSize: 8 }}>
              Insufficient samples for time-series visualization.
            </Text>
          )}
        </View>

        {/* Data Table: Response Trends */}
        {trendRows.length > 0 && (
          <View>
            <Text style={styles.sectionTitle}>Response Trends & Latencies</Text>
            <View style={styles.tableWrapper}>
              <View style={styles.tableHeader}>
                <Text style={[styles.tableColHeader, { flex: 2 }]}>Metric</Text>
                <Text style={[styles.tableColHeader, { flex: 1, textAlign: "right" }]}>Avg</Text>
                <Text style={[styles.tableColHeader, { flex: 1, textAlign: "right" }]}>Min</Text>
                <Text style={[styles.tableColHeader, { flex: 1, textAlign: "right" }]}>Median</Text>
                <Text style={[styles.tableColHeader, { flex: 1, textAlign: "right" }]}>p95</Text>
                <Text style={[styles.tableColHeader, { flex: 1, textAlign: "right" }]}>Max</Text>
                <Text style={[styles.tableColHeader, { flex: 1, textAlign: "center" }]}>
                  Status
                </Text>
              </View>
              {trendRows.slice(0, 7).map((r, i) => (
                <View key={i} style={styles.tableRow}>
                  <Text style={[styles.tableColCell, { flex: 2, fontWeight: "bold" }]}>
                    {r.name}
                  </Text>
                  <Text style={[styles.tableColNum, { flex: 1 }]}>{r.avg}</Text>
                  <Text style={[styles.tableColNum, { flex: 1 }]}>{r.min}</Text>
                  <Text style={[styles.tableColNum, { flex: 1 }]}>{r.med}</Text>
                  <Text
                    style={[styles.tableColNum, { flex: 1, color: "#f97316", fontWeight: "bold" }]}
                  >
                    {r.p95}
                  </Text>
                  <Text style={[styles.tableColNum, { flex: 1 }]}>{r.max}</Text>
                  <View style={{ flex: 1, alignItems: "center" }}>
                    <Text style={r.ok ? styles.tagOk : styles.tagFail}>
                      {r.ok ? "PASS" : "FAIL"}
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          </View>
        )}

        {/* Footer */}
        <View style={styles.footer} fixed>
          <Text style={styles.footerText}>Tester Load Performance Engine · pdfcn Powered</Text>
          <Text style={styles.footerText}>Page 1 of 1</Text>
        </View>
      </Page>
    </Document>
  );
};
