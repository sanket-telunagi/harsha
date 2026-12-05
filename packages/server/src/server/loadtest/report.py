"""Standalone, self-contained HTML report generator for k6 load test results."""

from __future__ import annotations

import html
import json
import time
from typing import Any

from server.loadtest.schemas import RunView, SampleView


def _format_bytes(bytes_count: int | float | None) -> str:
    if not bytes_count or bytes_count <= 0:
        return "0 B"
    b = float(bytes_count)
    if b < 1024:
        return f"{b:.0f} B"
    if b < 1024 * 1024:
        return f"{b / 1024:.1f} KB"
    if b < 1024 * 1024 * 1024:
        return f"{b / (1024 * 1024):.1f} MB"
    return f"{b / (1024 * 1024 * 1024):.2f} GB"


def _format_duration(seconds: int | float | None) -> str:
    if not seconds or seconds <= 0:
        return "0s"
    s = int(seconds)
    if s < 60:
        return f"{s}s"
    if s < 3600:
        return f"{s // 60}m {s % 60}s"
    hours = s // 3600
    rem = s % 3600
    return f"{hours}h {rem // 60}m {rem % 60}s"


def _format_time(ms: int | float | None) -> str:
    if not ms:
        return "—"
    return time.strftime("%Y-%m-%d %H:%M:%S UTC", time.gmtime(ms / 1000))


def _extract_metric_tables(
    summary: dict[str, Any] | None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Parse k6 summary metrics into structured tables for rates/counts and trends."""
    if not summary:
        return [], []

    metrics_raw = summary.get("metrics")
    if not isinstance(metrics_raw, dict):
        return [], []

    trend_rows: list[dict[str, Any]] = []
    other_rows: list[dict[str, Any]] = []

    for name, raw in sorted(metrics_raw.items()):
        if not isinstance(raw, dict):
            continue
        m_type = raw.get("type", "")
        values = raw.get("values", {})
        if not isinstance(values, dict):
            continue

        thresholds = raw.get("thresholds", {})
        thresh_items: list[dict[str, Any]] = []
        if isinstance(thresholds, dict):
            for cond, info in thresholds.items():
                ok = info.get("ok", True) if isinstance(info, dict) else True
                thresh_items.append({"condition": cond, "ok": ok})

        if m_type == "trend" or any(
            k in values for k in ("avg", "med", "p(90)", "p(95)", "max")
        ):

            def _ms(val: Any) -> str:
                if val is None:
                    return "—"
                try:
                    num = float(val)
                    return f"{num:.2f} ms"
                except (ValueError, TypeError):
                    return str(val)

            avg_val = values.get("avg")
            min_val = values.get("min")
            med_val = values.get("med") or values.get("p(50)")
            p90_val = values.get("p(90)")
            p95_val = values.get("p(95)")
            p99_val = values.get("p(99)")
            max_val = values.get("max")

            trend_rows.append(
                {
                    "name": name,
                    "avg": _ms(avg_val),
                    "min": _ms(min_val),
                    "med": _ms(med_val),
                    "p90": _ms(p90_val),
                    "p95": _ms(p95_val),
                    "p99": _ms(p99_val),
                    "max": _ms(max_val),
                    "thresholds": thresh_items,
                }
            )
        else:
            val_str = "—"
            if "rate" in values:
                val_str = f"{float(values['rate']) * 100:.2f}%"
            elif "count" in values and "rate" not in values:
                val_str = f"{int(values['count']):,}"
                if "rate" in values:
                    val_str += f" ({float(values['rate']):.2f}/s)"
            elif "value" in values:
                val_str = f"{float(values['value']):.2f}"
            else:
                val_str = ", ".join(f"{k}={v}" for k, v in values.items())

            other_rows.append(
                {
                    "name": name,
                    "type": m_type or "gauge/counter",
                    "value": val_str,
                    "thresholds": thresh_items,
                }
            )

    return trend_rows, other_rows


def generate_html_report(
    run: RunView,
    summary: dict[str, Any] | None,
    samples: list[SampleView],
    log_tail: str | None,
    script: str | None,
) -> str:
    """Generate a modern, self-contained, interactive HTML report for load tests."""
    run_name = html.escape(run.name)
    runner_name = html.escape(run.runner_name or "Local Machine")
    creator = html.escape(run.created_by_name or run.created_by)

    status_class = (
        "status-success"
        if run.state == "completed" and not run.thresholds_failed
        else "status-error"
        if run.state in ("failed", "lost") or run.thresholds_failed
        else "status-running"
    )
    status_label = run.state.upper()
    if run.thresholds_failed:
        status_label += " (THRESHOLDS FAILED)"

    latest = run.latest
    total_requests = latest.requests if latest else 0
    max_rps = max((s.rps for s in samples), default=latest.rps if latest else 0.0)
    failed_rate = latest.failed_rate if latest else 0.0

    p50_val = latest.p50_ms if latest and latest.p50_ms is not None else None
    p90_val = latest.p90_ms if latest and latest.p90_ms is not None else None
    p95_val = latest.p95_ms if latest and latest.p95_ms is not None else None
    p99_val = latest.p99_ms if latest and latest.p99_ms is not None else None

    if (
        (p95_val is None or p50_val is None)
        and summary
        and isinstance(summary.get("metrics"), dict)
    ):
        dur = summary["metrics"].get("http_req_duration", {}).get("values", {})
        if isinstance(dur, dict):
            p50_val = (
                p50_val if p50_val is not None else dur.get("med") or dur.get("p(50)")
            )
            p90_val = p90_val if p90_val is not None else dur.get("p(90)")
            p95_val = p95_val if p95_val is not None else dur.get("p(95)")
            p99_val = p99_val if p99_val is not None else dur.get("p(99)")

    p50_str = f"{p50_val:.1f}ms" if p50_val is not None else "—"
    p90_str = f"{p90_val:.1f}ms" if p90_val is not None else "—"
    p95_str = f"{p95_val:.1f}ms" if p95_val is not None else "—"
    p99_str = f"{p99_val:.1f}ms" if p99_val is not None else "—"

    data_rcvd = _format_bytes(latest.data_received if latest else 0)
    data_sent = _format_bytes(latest.data_sent if latest else 0)

    boot_ms: float | None = None
    if samples and run.started_at and samples[0].at > run.started_at:
        boot_ms = samples[0].at - run.started_at

    base_t = samples[0].at if samples else (run.started_at or 0)
    samples_clean = [
        {
            "t": round(max(0, (s.at - base_t) / 1000), 2),
            "vus": s.vus,
            "rps": round(s.rps, 1),
            "err": round(s.failed_rate * 100, 2),
            "p50": round(s.p50_ms, 1) if s.p50_ms is not None else None,
            "p90": round(s.p90_ms, 1) if s.p90_ms is not None else None,
            "p95": round(s.p95_ms, 1) if s.p95_ms is not None else None,
            "p99": round(s.p99_ms, 1) if s.p99_ms is not None else None,
        }
        for s in samples
    ]
    samples_json = json.dumps(samples_clean)

    trend_rows, other_rows = _extract_metric_tables(summary)

    script_escaped = (
        html.escape(script) if script else "// No scenario script recorded."
    )
    logs_escaped = html.escape(log_tail) if log_tail else "No console output recorded."
    metrics_json = html.escape(json.dumps(summary, indent=2)) if summary else "{}"

    head_section = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Load Test Report — {run_name}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Geist+Mono:wght@400;500;600&family=Geist:wght@300;400;500;600;700&display=swap" rel="stylesheet">
  <style>
    :root {{
      --bg: #090d16;
      --card: #0f172a;
      --card-inner: #151f32;
      --border: #1e293b;
      --border-subtle: #334155;
      --text: #f8fafc;
      --text-muted: #94a3b8;
      --text-dim: #64748b;
      --primary: #38bdf8;
      --primary-glow: rgba(56, 189, 248, 0.15);
      --success: #22c55e;
      --warning: #f59e0b;
      --danger: #ef4444;
      --purple: #a855f7;
      --font-sans: 'Geist', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      --font-mono: 'Geist Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }}
    * {{ box-sizing: border-box; margin: 0; padding: 0; }}
    body {{
      background: var(--bg);
      color: var(--text);
      font-family: var(--font-sans);
      padding: 2.5rem 1.5rem;
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }}
    .container {{
      max-width: 1200px;
      margin: 0 auto;
      display: flex;
      flex-direction: column;
      gap: 1.75rem;
    }}
    header {{
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      padding-bottom: 1.5rem;
      border-bottom: 1px solid var(--border);
      flex-wrap: wrap;
      gap: 1rem;
    }}
    .title-group h1 {{
      font-size: 1.6rem;
      font-weight: 700;
      letter-spacing: -0.02em;
      color: #fff;
    }}
    .title-meta {{
      margin-top: 0.35rem;
      font-size: 0.825rem;
      color: var(--text-muted);
      display: flex;
      align-items: center;
      gap: 0.5rem;
      flex-wrap: wrap;
    }}
    .badge {{
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
      padding: 0.25rem 0.75rem;
      border-radius: 9999px;
      font-size: 0.75rem;
      font-weight: 600;
      letter-spacing: 0.04em;
      font-family: var(--font-mono);
    }}
    .status-success {{ background: rgba(34, 197, 94, 0.12); color: #4ade80; border: 1px solid rgba(34, 197, 94, 0.3); }}
    .status-error {{ background: rgba(239, 68, 68, 0.12); color: #f87171; border: 1px solid rgba(239, 68, 68, 0.3); }}
    .status-running {{ background: rgba(56, 189, 248, 0.12); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.3); }}

    .grid-kpi {{
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
      gap: 0.85rem;
    }}
    .card {{
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 0.65rem;
      padding: 1rem 1.15rem;
      position: relative;
    }}
    .card-label {{
      font-size: 0.72rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--text-dim);
      margin-bottom: 0.35rem;
    }}
    .card-value {{
      font-size: 1.5rem;
      font-weight: 700;
      font-family: var(--font-sans);
      letter-spacing: -0.02em;
      color: var(--text);
    }}
    .card-sub {{
      font-size: 0.75rem;
      color: var(--text-muted);
      margin-top: 0.25rem;
      font-family: var(--font-mono);
    }}

    .meta-bar {{
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      gap: 0.75rem;
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 0.65rem;
      padding: 0.9rem 1.15rem;
    }}
    .meta-item {{ display: flex; flex-direction: column; gap: 0.15rem; }}
    .meta-key {{ font-size: 0.7rem; color: var(--text-dim); text-transform: uppercase; font-weight: 600; letter-spacing: 0.04em; }}
    .meta-val {{ font-size: 0.85rem; font-weight: 500; font-family: var(--font-mono); color: var(--text-muted); }}

    .chart-panel {{
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 0.65rem;
      padding: 1.25rem;
      display: flex;
      flex-direction: column;
      gap: 1.25rem;
    }}
    .chart-header {{
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.5rem;
    }}
    .chart-title {{
      font-size: 0.9rem;
      font-weight: 600;
      color: #fff;
    }}
    .chart-legend {{
      display: flex;
      align-items: center;
      gap: 1rem;
      font-size: 0.75rem;
      font-family: var(--font-mono);
      color: var(--text-muted);
    }}
    .legend-item {{ display: flex; align-items: center; gap: 0.35rem; }}
    .legend-dot {{ width: 8px; height: 8px; border-radius: 50%; }}
    .chart-box {{
      width: 100%;
      height: 180px;
      position: relative;
    }}
    canvas.chart-canvas {{
      width: 100% !important;
      height: 100% !important;
      display: block;
    }}
    .chart-tooltip {{
      position: absolute;
      pointer-events: none;
      background: rgba(15, 23, 42, 0.95);
      border: 1px solid var(--border-subtle);
      border-radius: 6px;
      padding: 6px 10px;
      font-family: var(--font-mono);
      font-size: 11px;
      color: #fff;
      display: none;
      box-shadow: 0 4px 12px rgba(0,0,0,0.4);
      z-index: 10;
      white-space: nowrap;
    }}

    .table-container {{
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 0.65rem;
      overflow: hidden;
    }}
    .table-header {{
      padding: 0.9rem 1.15rem;
      font-size: 0.9rem;
      font-weight: 600;
      border-bottom: 1px solid var(--border);
      display: flex;
      justify-content: space-between;
      align-items: center;
    }}
    .table-responsive {{
      overflow-x: auto;
    }}
    table.data-table {{
      width: 100%;
      border-collapse: collapse;
      font-size: 0.8rem;
      text-align: left;
    }}
    table.data-table th {{
      background: rgba(255, 255, 255, 0.02);
      color: var(--text-dim);
      font-weight: 600;
      text-transform: uppercase;
      font-size: 0.7rem;
      letter-spacing: 0.05em;
      padding: 0.65rem 1rem;
      border-bottom: 1px solid var(--border);
      white-space: nowrap;
    }}
    table.data-table td {{
      padding: 0.65rem 1rem;
      border-bottom: 1px solid rgba(255, 255, 255, 0.03);
      color: var(--text-muted);
      font-family: var(--font-mono);
      white-space: nowrap;
    }}
    table.data-table tr:hover td {{
      background: rgba(255, 255, 255, 0.02);
      color: var(--text);
    }}
    table.data-table td.col-name {{
      color: var(--text);
      font-weight: 500;
    }}
    .tag-pass {{
      display: inline-block;
      font-size: 10px;
      padding: 1px 6px;
      border-radius: 4px;
      background: rgba(34, 197, 94, 0.15);
      color: #4ade80;
      margin-left: 6px;
    }}
    .tag-fail {{
      display: inline-block;
      font-size: 10px;
      padding: 1px 6px;
      border-radius: 4px;
      background: rgba(239, 68, 68, 0.15);
      color: #f87171;
      margin-left: 6px;
    }}

    details {{
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 0.65rem;
      overflow: hidden;
      transition: border-color 0.15s ease;
    }}
    details[open] {{
      border-color: var(--border-subtle);
    }}
    summary {{
      padding: 0.85rem 1.15rem;
      cursor: pointer;
      font-weight: 600;
      font-size: 0.875rem;
      user-select: none;
      display: flex;
      align-items: center;
      gap: 0.5rem;
      background: rgba(255, 255, 255, 0.015);
    }}
    summary:hover {{
      background: rgba(255, 255, 255, 0.03);
    }}
    .code-container {{
      position: relative;
      background: #060911;
      border-top: 1px solid var(--border);
    }}
    pre {{
      padding: 1.15rem;
      font-family: var(--font-mono);
      font-size: 0.775rem;
      overflow-x: auto;
      line-height: 1.6;
      color: #cbd5e1;
    }}
    code {{
      font-family: var(--font-mono);
    }}

    .hl-kw {{ color: #f472b6; font-weight: 600; }}
    .hl-str {{ color: #a5f3fc; }}
    .hl-num {{ color: #fbbf24; }}
    .hl-comment {{ color: #64748b; font-style: italic; }}
    .hl-func {{ color: #38bdf8; }}
    .hl-key {{ color: #818cf8; }}
    .hl-bool {{ color: #f87171; }}

    footer {{
      margin-top: 2rem;
      padding-top: 1.5rem;
      border-top: 1px solid var(--border);
      text-align: center;
      font-size: 0.75rem;
      color: var(--text-dim);
      font-family: var(--font-mono);
    }}
  </style>
</head>
"""

    trend_html = ""
    if trend_rows:
        t_rows_list = []
        for r in trend_rows:
            thresh_html = (
                "".join(
                    [
                        f"""<span class="tag-{"pass" if t["ok"] else "fail"}">{html.escape(t["condition"])}</span>"""
                        for t in r["thresholds"]
                    ]
                )
                if r["thresholds"]
                else """<span style="color: var(--text-dim);">—</span>"""
            )
            t_rows_list.append(f"""
            <tr>
              <td class="col-name">{html.escape(r["name"])}</td>
              <td>{r["avg"]}</td>
              <td>{r["min"]}</td>
              <td>{r["med"]}</td>
              <td>{r["p90"]}</td>
              <td><strong style="color: #f97316;">{r["p95"]}</strong></td>
              <td>{r["p99"]}</td>
              <td>{r["max"]}</td>
              <td>{thresh_html}</td>
            </tr>
            """)
        t_rows_html = "".join(t_rows_list)
        trend_html = f"""
    <div class="table-container">
      <div class="table-header">
        <span>Latency & Duration Metrics (Response Trends)</span>
        <span style="font-size: 0.75rem; color: var(--text-dim);">{len(trend_rows)} metrics</span>
      </div>
      <div class="table-responsive">
        <table class="data-table">
          <thead>
            <tr>
              <th>Metric Name</th>
              <th>Avg</th>
              <th>Min</th>
              <th>Median (p50)</th>
              <th>p90</th>
              <th>p95</th>
              <th>p99</th>
              <th>Max</th>
              <th>Thresholds</th>
            </tr>
          </thead>
          <tbody>
            {t_rows_html}
          </tbody>
        </table>
      </div>
    </div>
        """

    other_html = ""
    if other_rows:
        o_rows_list = []
        for r in other_rows:
            thresh_html = (
                "".join(
                    [
                        f"""<span class="tag-{"pass" if t["ok"] else "fail"}">{html.escape(t["condition"])}</span>"""
                        for t in r["thresholds"]
                    ]
                )
                if r["thresholds"]
                else """<span style="color: var(--text-dim);">—</span>"""
            )
            o_rows_list.append(f"""
            <tr>
              <td class="col-name">{html.escape(r["name"])}</td>
              <td><span style="color: var(--text-dim);">{html.escape(r["type"])}</span></td>
              <td><strong>{html.escape(r["value"])}</strong></td>
              <td>{thresh_html}</td>
            </tr>
            """)
        o_rows_html = "".join(o_rows_list)
        other_html = f"""
    <div class="table-container">
      <div class="table-header">
        <span>Counter, Rate & Network Metrics</span>
        <span style="font-size: 0.75rem; color: var(--text-dim);">{len(other_rows)} metrics</span>
      </div>
      <div class="table-responsive">
        <table class="data-table">
          <thead>
            <tr>
              <th>Metric Name</th>
              <th>Type</th>
              <th>Value</th>
              <th>Thresholds</th>
            </tr>
          </thead>
          <tbody>
            {o_rows_html}
          </tbody>
        </table>
      </div>
    </div>
        """

    boot_badge = (
        f"<span>&bull;</span><span>Boot overhead: <strong>{boot_ms / 1000:.1f}s</strong></span>"
        if boot_ms is not None
        else ""
    )

    body_section = f"""
<body>
  <div class="container">
    <header>
      <div class="title-group">
        <h1>{run_name}</h1>
        <div class="title-meta">
          <span>Run ID: <code>{run.id}</code></span>
          <span>&bull;</span>
          <span>Runner: <strong>{runner_name}</strong></span>
          <span>&bull;</span>
          <span>Triggered by: <strong>{creator}</strong></span>
          {boot_badge}
        </div>
      </div>
      <div>
        <span class="badge {status_class}">{status_label}</span>
      </div>
    </header>

    <div class="grid-kpi">
      <div class="card">
        <div class="card-label">Throughput (Peak RPS / Total)</div>
        <div class="card-value">{max_rps:.1f} <span style="font-size: 0.85rem; font-weight: normal; color: var(--text-muted);">req/s</span></div>
        <div class="card-sub">{total_requests:,} total requests</div>
      </div>
      <div class="card">
        <div class="card-label">Error Rate</div>
        <div class="card-value" style="color: {"var(--danger)" if failed_rate > 0.01 else "var(--success)"}">{failed_rate * 100:.2f}%</div>
        <div class="card-sub">Failed / total req ratio</div>
      </div>
      <div class="card">
        <div class="card-label">p95 / p50 Latency</div>
        <div class="card-value">{p95_str} <span style="font-size: 0.85rem; font-weight: normal; color: var(--text-muted);">/ {p50_str}</span></div>
        <div class="card-sub">p90: {p90_str} &bull; p99: {p99_str}</div>
      </div>
      <div class="card">
        <div class="card-label">Virtual Users</div>
        <div class="card-value">{run.vus} <span style="font-size: 0.85rem; font-weight: normal; color: var(--text-muted);">VUs</span></div>
        <div class="card-sub">Configured peak load</div>
      </div>
      <div class="card">
        <div class="card-label">Data Transferred</div>
        <div class="card-value">{data_rcvd}</div>
        <div class="card-sub">Sent: {data_sent}</div>
      </div>
    </div>

    <div class="meta-bar">
      <div class="meta-item">
        <span class="meta-key">Started At</span>
        <span class="meta-val">{_format_time(run.started_at)}</span>
      </div>
      <div class="meta-item">
        <span class="meta-key">Finished At</span>
        <span class="meta-val">{_format_time(run.finished_at)}</span>
      </div>
      <div class="meta-item">
        <span class="meta-key">Planned Duration</span>
        <span class="meta-val">{_format_duration(run.duration_seconds)}</span>
      </div>
      <div class="meta-item">
        <span class="meta-key">Metrics Recorded</span>
        <span class="meta-val">{len(samples)} time-series samples</span>
      </div>
    </div>

    <div class="chart-panel" id="panel-timeline-chart">
      <div class="chart-header">
        <span class="chart-title">Throughput & Virtual Users</span>
        <div class="chart-legend">
          <div class="legend-item"><span class="legend-dot" style="background: var(--primary);"></span> Throughput (req/s)</div>
          <div class="legend-item"><span class="legend-dot" style="background: var(--purple);"></span> VUs</div>
        </div>
      </div>
      <div class="chart-box" id="box-traffic">
        <canvas id="chart-traffic" class="chart-canvas"></canvas>
        <div id="tip-traffic" class="chart-tooltip"></div>
      </div>
    </div>

    <div class="chart-panel">
      <div class="chart-header">
        <span class="chart-title">Response Time Percentiles</span>
        <div class="chart-legend">
          <div class="legend-item"><span class="legend-dot" style="background: var(--success);"></span> p50</div>
          <div class="legend-item"><span class="legend-dot" style="background: var(--warning);"></span> p90</div>
          <div class="legend-item"><span class="legend-dot" style="background: #f97316;"></span> p95</div>
          <div class="legend-item"><span class="legend-dot" style="background: var(--danger);"></span> p99</div>
        </div>
      </div>
      <div class="chart-box" id="box-latency">
        <canvas id="chart-latency" class="chart-canvas"></canvas>
        <div id="tip-latency" class="chart-tooltip"></div>
      </div>
    </div>

    {trend_html}
    {other_html}

    <details open>
      <summary>k6 Test Scenario Script</summary>
      <div class="code-container">
        <pre><code id="script-block" class="language-js">{script_escaped}</code></pre>
      </div>
    </details>

    <details>
      <summary>Summary Metrics (k6 JSON Output)</summary>
      <div class="code-container">
        <pre><code id="json-block" class="language-json">{metrics_json}</code></pre>
      </div>
    </details>

    <details>
      <summary>Runner Console Output Logs</summary>
      <div class="code-container">
        <pre><code>{logs_escaped}</code></pre>
      </div>
    </details>

    <footer>
      Generated by tester_rs load engine &bull; Export timestamp: {_format_time(int(time.time() * 1000))}
    </footer>
  </div>
"""

    script_section = f"""
  <script>
    (function highlightCode() {{
      const jsEl = document.getElementById('script-block');
      if (jsEl) {{
        let code = jsEl.textContent;
        code = code.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        code = code.replace(/(\\/\\/.*$)/gm, '<span class="hl-comment">$1</span>');
        code = code.replace(/(\\/\\*[\\s\\S]*?\\*\\/)/gm, '<span class="hl-comment">$1</span>');
        code = code.replace(/("(?:\\\\[\\s\\S]|[^"\\\\])*"|'(?:\\\\[\\s\\S]|[^\\'\\\\])*'|`(?:\\\\[\\s\\S]|[^`\\\\])*`)/g, '<span class="hl-str">$1</span>');
        code = code.replace(/\\b(import|export|default|function|return|const|let|var|if|else|for|while|switch|case|break|try|catch|finally|throw|new|typeof|await|async|from|class)\\b/g, '<span class="hl-kw">$1</span>');
        code = code.replace(/\\b(\\d+(?:\\.\\d+)?)\\b/g, '<span class="hl-num">$1</span>');
        code = code.replace(/\\b(true|false|null|undefined)\\b/g, '<span class="hl-bool">$1</span>');
        jsEl.innerHTML = code;
      }}

      const jsonEl = document.getElementById('json-block');
      if (jsonEl) {{
        let text = jsonEl.textContent;
        text = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        text = text.replace(/("(?:\\\\[\\s\\S]|[^"\\\\])*")(\\s*:)?/g, function(match, p1, p2) {{
          if (p2) {{
            return '<span class="hl-key">' + p1 + '</span>' + p2;
          }} else {{
            return '<span class="hl-str">' + p1 + '</span>';
          }}
        }});
        text = text.replace(/\\b(-?\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)\\b/g, '<span class="hl-num">$1</span>');
        text = text.replace(/\\b(true|false|null)\\b/g, '<span class="hl-bool">$1</span>');
        jsonEl.innerHTML = text;
      }}
    }})();

    const SAMPLES = {samples_json};

    function renderCanvasChart(canvasId, boxId, tipId, seriesConfigs) {{
      const canvas = document.getElementById(canvasId);
      const box = document.getElementById(boxId);
      const tip = document.getElementById(tipId);
      if (!canvas || !box || !SAMPLES || SAMPLES.length === 0) return;

      const dpr = window.devicePixelRatio || 1;
      const rect = box.getBoundingClientRect();
      const w = rect.width || 800;
      const h = rect.height || 180;

      canvas.width = w * dpr;
      canvas.height = h * dpr;
      const ctx = canvas.getContext('2d');
      ctx.scale(dpr, dpr);

      const padL = 45;
      const padR = 20;
      const padT = 15;
      const padB = 25;
      const plotW = w - padL - padR;
      const plotH = h - padT - padB;

      const maxT = SAMPLES[SAMPLES.length - 1].t || 1;
      let maxY = 1;
      seriesConfigs.forEach(sc => {{
        SAMPLES.forEach(s => {{
          const v = s[sc.key];
          if (v != null && v > maxY) maxY = v;
        }});
      }});
      maxY = maxY * 1.15;

      function getX(t) {{
        return padL + (t / maxT) * plotW;
      }}
      function getY(v) {{
        return padT + plotH - (v / maxY) * plotH;
      }}

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
      ctx.lineWidth = 1;
      const gridSteps = 4;
      for (let i = 0; i <= gridSteps; i++) {{
        const gy = padT + (plotH / gridSteps) * i;
        ctx.beginPath();
        ctx.moveTo(padL, gy);
        ctx.lineTo(w - padR, gy);
        ctx.stroke();

        const val = maxY * (1 - i / gridSteps);
        ctx.fillStyle = '#64748b';
        ctx.font = '10px Geist Mono, monospace';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(val >= 100 ? Math.round(val) : val.toFixed(1), padL - 8, gy);
      }}

      const timeSteps = Math.min(6, SAMPLES.length);
      for (let i = 0; i <= timeSteps; i++) {{
        const t = (maxT / timeSteps) * i;
        const gx = getX(t);
        ctx.fillStyle = '#64748b';
        ctx.font = '10px Geist Mono, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(Math.round(t) + 's', gx, padT + plotH + 8);
      }}

      seriesConfigs.forEach(sc => {{
        ctx.save();
        if (sc.fill) {{
          ctx.beginPath();
          let started = false;
          SAMPLES.forEach((s) => {{
            const v = s[sc.key];
            if (v != null) {{
              const px = getX(s.t);
              const py = getY(v);
              if (!started) {{
                ctx.moveTo(px, padT + plotH);
                ctx.lineTo(px, py);
                started = true;
              }} else {{
                ctx.lineTo(px, py);
              }}
            }}
          }});
          if (started) {{
            const lastSample = SAMPLES[SAMPLES.length - 1];
            ctx.lineTo(getX(lastSample.t), padT + plotH);
            ctx.closePath();
            const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
            grad.addColorStop(0, sc.color + '44');
            grad.addColorStop(1, sc.color + '02');
            ctx.fillStyle = grad;
            ctx.fill();
          }}
        }}

        ctx.beginPath();
        let first = true;
        SAMPLES.forEach(s => {{
          const v = s[sc.key];
          if (v != null) {{
            const px = getX(s.t);
            const py = getY(v);
            if (first) {{
              ctx.moveTo(px, py);
              first = false;
            }} else {{
              ctx.lineTo(px, py);
            }}
          }}
        }});
        ctx.strokeStyle = sc.color;
        ctx.lineWidth = sc.width || 1.5;
        if (sc.dash) ctx.setLineDash(sc.dash);
        ctx.stroke();
        ctx.restore();
      }});

      box.onmousemove = function(e) {{
        const bRect = box.getBoundingClientRect();
        const mx = e.clientX - bRect.left;
        if (mx < padL || mx > w - padR) {{
          tip.style.display = 'none';
          return;
        }}
        const relX = (mx - padL) / plotW;
        const targetT = relX * maxT;

        let nearest = SAMPLES[0];
        let minDist = Infinity;
        SAMPLES.forEach(s => {{
          const dist = Math.abs(s.t - targetT);
          if (dist < minDist) {{
            minDist = dist;
            nearest = s;
          }}
        }});

        if (nearest) {{
          tip.style.display = 'block';
          tip.style.left = Math.min(mx + 12, w - 170) + 'px';
          tip.style.top = '10px';
          let htmlStr = '<div style="color:#94a3b8;margin-bottom:4px;border-bottom:1px solid #334155;padding-bottom:2px;">Time: +' + nearest.t + 's</div>';
          seriesConfigs.forEach(sc => {{
            const val = nearest[sc.key];
            if (val != null) {{
              htmlStr += '<div style="display:flex;justify-content:space-between;gap:12px;"><span style="color:' + sc.color + '">' + sc.label + ':</span><strong>' + val + (sc.unit || '') + '</strong></div>';
            }}
          }});
          tip.innerHTML = htmlStr;
        }}
      }};
      box.onmouseleave = function() {{
        tip.style.display = 'none';
      }};
    }}

    function renderAllCharts() {{
      renderCanvasChart('chart-traffic', 'box-traffic', 'tip-traffic', [
        {{ key: 'rps', label: 'Throughput', color: '#38bdf8', fill: true, width: 1.5, unit: ' req/s' }},
        {{ key: 'vus', label: 'Virtual Users', color: '#a855f7', width: 1.5, dash: [4, 3], unit: ' VUs' }}
      ]);

      renderCanvasChart('chart-latency', 'box-latency', 'tip-latency', [
        {{ key: 'p50', label: 'p50', color: '#22c55e', fill: true, width: 1.25, unit: ' ms' }},
        {{ key: 'p90', label: 'p90', color: '#f59e0b', width: 1.25, unit: ' ms' }},
        {{ key: 'p95', label: 'p95', color: '#f97316', width: 1.5, unit: ' ms' }},
        {{ key: 'p99', label: 'p99', color: '#ef4444', width: 1.25, dash: [3, 2], unit: ' ms' }}
      ]);
    }}

    window.addEventListener('resize', renderAllCharts);
    window.addEventListener('DOMContentLoaded', renderAllCharts);
    renderAllCharts();
  </script>
</body>
</html>
"""
    return head_section + body_section + script_section
