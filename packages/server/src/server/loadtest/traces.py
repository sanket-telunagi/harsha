"""Opt-in k6 HTTP trace capture (View Results Tree) and per-endpoint Aggregate Report.

Design goals:
- Zero overhead and zero script modification when `trace_mode == "off"`.
- User scripts stored in SQLite are NEVER mutated; only the ephemeral uploaded
  run bundle receives the tiny `__harsha_http.js` shim when tracing is enabled.
- Strict safety caps (`MAX_TRACES = 200`, `MAX_BODY_BYTES = 16 KB`) protect RAM,
  disk, SQLite, and browser performance during high-load tests.
- Automatic secret and sensitive-header redaction before storing or returning.
"""

from __future__ import annotations

import json
import math
import posixpath
import re
from typing import Any
from urllib.parse import urlsplit

import msgspec

from server.loadtest.extract import EXTRACT_PREFIX, ExtractConfig, shim_extract_payload

TRACE_PREFIX = "HARSHA_TRACE:"
SHIM_FILENAME = "__harsha_http.js"
MAX_TRACES = 200
MAX_BODY_BYTES = 16 * 1024

SENSITIVE_HEADERS = frozenset(
    {
        "authorization",
        "proxy-authorization",
        "cookie",
        "set-cookie",
        "x-api-key",
        "x-auth-token",
        "x-access-token",
    }
)

_IMPORT_RE = re.compile(
    r"""(from\s+)(["'])k6/http\2""",
)
_TAG_NAME_RE = re.compile(r"\{([^}]*)\}")


class TraceTimings(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    blocked_ms: float = 0.0
    connecting_ms: float = 0.0
    tls_ms: float = 0.0
    sending_ms: float = 0.0
    waiting_ms: float = 0.0
    receiving_ms: float = 0.0
    duration_ms: float = 0.0


class TraceEntry(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    seq: int
    at: int
    vu: int = 0
    iteration: int = 0
    method: str = "GET"
    url: str = ""
    label: str = ""
    status: int = 0
    error: str | None = None
    slow: bool = False
    failed: bool = False
    req_headers: dict[str, str] = {}
    req_body: str = ""
    req_body_truncated: bool = False
    res_headers: dict[str, str] = {}
    res_body: str = ""
    res_body_truncated: bool = False
    bytes_sent: int = 0
    bytes_received: int = 0
    timings: TraceTimings = TraceTimings()


class AggregateRow(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    label: str
    samples: int = 0
    errors: int = 0
    error_rate: float = 0.0
    rps: float = 0.0
    min_ms: float | None = None
    avg_ms: float | None = None
    p50_ms: float | None = None
    p90_ms: float | None = None
    p95_ms: float | None = None
    p99_ms: float | None = None
    max_ms: float | None = None
    bytes_received: int = 0
    bytes_sent: int = 0
    source: str = "summary"


def _build_shim_source(
    trace_mode: str,
    slow_threshold_ms: int,
    extract_payload: dict[str, Any] | None = None,
) -> str:
    """Tiny ESM shim wrapping `k6/http` for opt-in traces and/or zero-loss extraction."""
    mode_js = (
        "debug"
        if trace_mode == "debug"
        else ("errors_slow" if trace_mode == "errors_slow" else "off")
    )
    slow_ms = max(50, min(int(slow_threshold_ms), 600_000))
    extract_json = json.dumps(extract_payload, separators=(",", ":"))
    return f"""import rawHttp from "k6/http";
import exec from "k6/execution";

const __MODE = "{mode_js}";
const __SLOW_MS = {slow_ms};
const __MAX_BODY = {MAX_BODY_BYTES};
const __MAX_PER_VU = {MAX_TRACES};
const __PREFIX = "{TRACE_PREFIX}";
const __EX_PREFIX = "{EXTRACT_PREFIX}";
const __EXTRACT = {extract_json};
let __seq = 0;
let __emitted = 0;
let __exSeq = 0;
let __exEmitted = 0;
const __seenIter = new Set();

function __getPath(obj, rawPath) {{
  if (!obj || !rawPath) return null;
  let p = String(rawPath).trim();
  if (p.startsWith("$.")) p = p.slice(2);
  else if (p.startsWith("$")) p = p.slice(1);
  if (!p) return obj;
  const parts = p.replace(/\\[(\\d+)\\]/g, ".$1").split(".").filter(Boolean);
  let cur = obj;
  for (let i = 0; i < parts.length; i++) {{
    if (cur === null || cur === undefined) return null;
    cur = cur[parts[i]];
  }}
  return cur === undefined ? null : cur;
}}

function __getHeaderCI(headers, name) {{
  if (!headers || !name) return null;
  const target = String(name).toLowerCase();
  for (const k of Object.keys(headers)) {{
    if (k.toLowerCase() === target) {{
      const v = headers[k];
      return Array.isArray(v) ? v.join(", ") : String(v ?? "");
    }}
  }}
  return null;
}}

function __matchStatus(status, expr) {{
  if (!expr) return true;
  const s = String(expr).trim().toLowerCase();
  if (/^\\dxx$/.test(s)) return Math.floor(status / 100) === Number(s[0]);
  if (s.startsWith(">=")) return status >= Number(s.slice(2));
  if (s.startsWith("<=")) return status <= Number(s.slice(2));
  if (s.startsWith(">")) return status > Number(s.slice(1));
  if (s.startsWith("<")) return status < Number(s.slice(1));
  return s.split(",").some((p) => Number(p.trim()) === status);
}}

function __emitExtract(method, label, status, failed, res, vu, iteration) {{
  if (!__EXTRACT || !Array.isArray(__EXTRACT.rules) || __EXTRACT.rules.length === 0) return;
  if (__exEmitted >= __EXTRACT.maxRows) return;
  const sm = __EXTRACT.sampleMode || "all";
  if (sm === "errors_only" && !failed) return;
  if (sm === "percent" && Math.random() * 100 > Number(__EXTRACT.samplePercent || 100)) return;
  if (sm === "per_iteration") {{
    const key = vu + ":" + iteration;
    if (__seenIter.has(key)) return;
    __seenIter.add(key);
    if (__seenIter.size > 4096) __seenIter.clear();
  }}

  const rules = __EXTRACT.rules;
  const values = new Array(rules.length);
  let matchedAny = false;
  let parsedJson = undefined;

  for (let i = 0; i < rules.length; i++) {{
    const r = rules[i];
    if (r.matchMethod && r.matchMethod !== method) {{ values[i] = null; continue; }}
    if (r.matchLabel && label.indexOf(r.matchLabel) < 0) {{ values[i] = null; continue; }}
    if (!__matchStatus(status, r.matchStatus)) {{ values[i] = null; continue; }}
    matchedAny = true;
    let v = null;
    if (r.source === "status") {{
      v = status;
    }} else if (r.source === "timing") {{
      const t = res && res.timings ? res.timings : {{}};
      v = t[r.path] !== undefined ? Number(t[r.path]) : Number(t.duration || 0);
    }} else if (r.source === "header") {{
      v = __getHeaderCI(res && res.headers, r.path);
    }} else if (r.source === "cookie") {{
      const ck = res && res.cookies ? res.cookies[r.path] : null;
      v = Array.isArray(ck) && ck[0] ? String(ck[0].value ?? "") : null;
    }} else if (r.source === "regex") {{
      const b = res && typeof res.body === "string" ? res.body : "";
      v = b.length > __EXTRACT.maxFieldBytes ? b.slice(0, __EXTRACT.maxFieldBytes) : b;
    }} else {{
      if (parsedJson === undefined) {{
        try {{ parsedJson = res && res.body ? JSON.parse(res.body) : null; }} catch {{ parsedJson = null; }}
      }}
      v = __getPath(parsedJson, r.path);
    }}
    if (typeof v === "string" && v.length > __EXTRACT.maxFieldBytes) {{
      v = v.slice(0, __EXTRACT.maxFieldBytes);
    }}
    values[i] = v;
  }}

  if (!matchedAny) return;
  __exEmitted += 1;
  __exSeq += 1;
  try {{
    console.log(__EX_PREFIX + JSON.stringify([__exSeq, vu, iteration, Date.now(), label, status, method, values]));
  }} catch {{}}
}}

function __trunc(val) {{
  if (val === null || val === undefined) return ["", false];
  const s = typeof val === "string" ? val : (() => {{
    try {{ return JSON.stringify(val); }} catch {{ return String(val); }}
  }})();
  if (s.length <= __MAX_BODY) return [s, false];
  return [s.slice(0, __MAX_BODY), true];
}}

function __cleanHeaders(h) {{
  if (!h || typeof h !== "object") return {{}};
  const out = {{}};
  for (const k of Object.keys(h)) {{
    const v = h[k];
    out[k] = Array.isArray(v) ? v.join(", ") : String(v ?? "");
  }}
  return out;
}}

function __label(method, url, params) {{
  if (params && params.tags && params.tags.name) return String(params.tags.name);
  try {{
    const u = String(url || "");
    const idx = u.indexOf("://");
    const pathStart = idx >= 0 ? u.indexOf("/", idx + 3) : u.indexOf("/");
    const rawPath = pathStart >= 0 ? u.slice(pathStart) : u;
    const noQuery = rawPath.split("?")[0] || "/";
    return method + " " + noQuery;
  }} catch {{
    return method + " " + String(url || "");
  }}
}}

function __emit(method, url, body, params, res) {{
  const m = String(method || "GET").toUpperCase();
  const status = res && typeof res.status === "number" ? res.status : 0;
  const err = res && res.error ? String(res.error) : null;
  const failed = status === 0 || status >= 400 || Boolean(err);
  const label = __label(m, url, params);
  let vu = 0;
  let iteration = 0;
  try {{
    vu = exec.vu.idInTest || 0;
    iteration = exec.vu.iterationInScenario || 0;
  }} catch {{}}

  __emitExtract(m, label, status, failed, res, vu, iteration);

  if (__MODE === "off" || __emitted >= __MAX_PER_VU) return;
  const dur = res && res.timings && typeof res.timings.duration === "number" ? res.timings.duration : 0;
  const slow = dur >= __SLOW_MS;
  if (__MODE === "errors_slow" && !failed && !slow) return;

  __emitted += 1;
  __seq += 1;
  const [reqBody, reqTrunc] = __trunc(body);
  const [resBody, resTrunc] = res && res.body !== null && res.body !== undefined
    ? __trunc(res.body)
    : ["[body discarded or empty]", false];

  const timings = res && res.timings ? res.timings : {{}};
  const entry = {{
    seq: __seq,
    at: Date.now(),
    vu,
    iteration,
    method: m,
    url: String((res && res.url) || url || ""),
    label,
    status,
    error: err,
    slow,
    failed,
    reqHeaders: __cleanHeaders(params && params.headers),
    reqBody,
    reqBodyTruncated: reqTrunc,
    resHeaders: __cleanHeaders(res && res.headers),
    resBody,
    resBodyTruncated: resTrunc,
    bytesSent: reqBody.length,
    bytesReceived: resBody.length,
    timings: {{
      blockedMs: Number(timings.blocked || 0),
      connectingMs: Number(timings.connecting || 0),
      tlsMs: Number(timings.tls_handshaking || timings.tlsHandshaking || 0),
      sendingMs: Number(timings.sending || 0),
      waitingMs: Number(timings.waiting || 0),
      receivingMs: Number(timings.receiving || 0),
      durationMs: Number(dur || 0),
    }},
  }};
  try {{
    console.log(__PREFIX + JSON.stringify(entry));
  }} catch {{}}
}}

const http = {{
  get(url, params) {{
    const res = rawHttp.get(url, params);
    __emit("GET", url, null, params, res);
    return res;
  }},
  post(url, body, params) {{
    const res = rawHttp.post(url, body, params);
    __emit("POST", url, body, params, res);
    return res;
  }},
  put(url, body, params) {{
    const res = rawHttp.put(url, body, params);
    __emit("PUT", url, body, params, res);
    return res;
  }},
  patch(url, body, params) {{
    const res = rawHttp.patch(url, body, params);
    __emit("PATCH", url, body, params, res);
    return res;
  }},
  del(url, body, params) {{
    const res = rawHttp.del(url, body, params);
    __emit("DELETE", url, body, params, res);
    return res;
  }},
  head(url, params) {{
    const res = rawHttp.head(url, params);
    __emit("HEAD", url, null, params, res);
    return res;
  }},
  options(url, body, params) {{
    const res = rawHttp.options(url, body, params);
    __emit("OPTIONS", url, body, params, res);
    return res;
  }},
  request(method, url, body, params) {{
    const res = rawHttp.request(method, url, body, params);
    __emit(method, url, body, params, res);
    return res;
  }},
  batch(requests) {{
    const responses = rawHttp.batch(requests);
    if (Array.isArray(requests) && Array.isArray(responses)) {{
      for (let i = 0; i < responses.length; i++) {{
        const req = requests[i];
        const res = responses[i];
        if (Array.isArray(req)) {{
          __emit(req[0], req[1], req[2], req[3], res);
        }} else if (req && typeof req === "object") {{
          __emit(req.method || "GET", req.url, req.body, req.params, res);
        }}
      }}
    }}
    return responses;
  }},
  url: rawHttp.url,
  expectedStatuses: rawHttp.expectedStatuses,
  setResponseCallback: rawHttp.setResponseCallback,
  cookieJar: rawHttp.cookieJar,
  file: rawHttp.file,
}};

export default http;
export const get = http.get;
export const post = http.post;
export const put = http.put;
export const patch = http.patch;
export const del = http.del;
export const head = http.head;
export const options = http.options;
export const request = http.request;
export const batch = http.batch;
export const url = http.url;
export const expectedStatuses = http.expectedStatuses;
export const setResponseCallback = http.setResponseCallback;
export const cookieJar = http.cookieJar;
export const file = http.file;
"""


def instrument_files(
    files: dict[str, str],
    *,
    trace_mode: str,
    slow_threshold_ms: int = 1000,
    extract_config: ExtractConfig | None = None,
) -> dict[str, str]:
    """Return an ephemeral instrumented copy of project files when tracing or extraction is enabled."""
    extract_payload = shim_extract_payload(extract_config)
    tracing = trace_mode in ("errors_slow", "debug")
    if not tracing and extract_payload is None:
        return files
    out: dict[str, str] = {}
    for path, content in files.items():
        if path.lower().endswith((".js", ".mjs")) and "k6/http" in content:
            rel_dir = posixpath.dirname(path)
            rel_shim = (
                posixpath.relpath(SHIM_FILENAME, rel_dir) if rel_dir else SHIM_FILENAME
            )
            if not rel_shim.startswith("."):
                rel_shim = f"./{rel_shim}"
            rewritten = _IMPORT_RE.sub(
                lambda m, target=rel_shim: f'{m.group(1)}"{target}"', content
            )
            out[path] = rewritten
        else:
            out[path] = content
    out[SHIM_FILENAME] = _build_shim_source(
        trace_mode, slow_threshold_ms, extract_payload
    )
    return out


def _redact_str(text: str, secrets: tuple[str, ...]) -> str:
    if not text or not secrets:
        return text
    out = text
    for sec in secrets:
        if sec and sec in out:
            out = out.replace(sec, "[REDACTED]")
    return out


def _redact_headers(
    headers: dict[str, Any], secrets: tuple[str, ...]
) -> dict[str, str]:
    clean: dict[str, str] = {}
    for key, val in headers.items():
        k = str(key)
        if k.lower() in SENSITIVE_HEADERS:
            clean[k] = "[REDACTED]"
        else:
            clean[k] = _redact_str("" if val is None else str(val), secrets)
    return clean


def _to_float(val: Any) -> float:
    return float(val) if isinstance(val, (int, float)) and math.isfinite(val) else 0.0


def _to_int(val: Any) -> int:
    return int(val) if isinstance(val, (int, float)) and math.isfinite(val) else 0


def _to_opt_float(val: Any) -> float | None:
    return float(val) if isinstance(val, (int, float)) and math.isfinite(val) else None


def _percentile(sorted_vals: list[float], pct: float) -> float | None:
    if not sorted_vals:
        return None
    if len(sorted_vals) == 1:
        return sorted_vals[0]
    rank = (pct / 100.0) * (len(sorted_vals) - 1)
    lo = math.floor(rank)
    hi = math.ceil(rank)
    if lo == hi:
        return sorted_vals[lo]
    weight = rank - lo
    return sorted_vals[lo] * (1.0 - weight) + sorted_vals[hi] * weight


def extract_traces_from_log(
    log_text: str | None,
    secrets: tuple[str, ...] = (),
    *,
    limit: int = MAX_TRACES,
) -> tuple[str, list[TraceEntry]]:
    """Strip `HARSHA_TRACE:` lines out of `k6.log`, redact secrets, and return parsed entries."""
    if not log_text:
        return "", []
    clean_lines: list[str] = []
    entries: list[TraceEntry] = []
    for line in log_text.splitlines():
        if EXTRACT_PREFIX in line:
            continue
        idx = line.find(TRACE_PREFIX)
        if idx == -1:
            clean_lines.append(line)
            continue
        raw_json = line[idx + len(TRACE_PREFIX) :].strip()
        try:
            payload = msgspec.json.decode(raw_json, type=dict[str, Any])
        except Exception:
            continue
        raw_t = payload.get("timings")
        t_map = raw_t if isinstance(raw_t, dict) else {}
        req_h = payload.get("reqHeaders")
        res_h = payload.get("resHeaders")
        entry = TraceEntry(
            seq=_to_int(payload.get("seq") or len(entries) + 1),
            at=_to_int(payload.get("at")),
            vu=_to_int(payload.get("vu")),
            iteration=_to_int(payload.get("iteration")),
            method=str(payload.get("method") or "GET").upper(),
            url=_redact_str(str(payload.get("url") or ""), secrets),
            label=_redact_str(str(payload.get("label") or ""), secrets),
            status=_to_int(payload.get("status")),
            error=(
                _redact_str(str(payload.get("error")), secrets)
                if payload.get("error")
                else None
            ),
            slow=bool(payload.get("slow")),
            failed=bool(payload.get("failed")),
            req_headers=_redact_headers(req_h if isinstance(req_h, dict) else {}, secrets),
            req_body=_redact_str(str(payload.get("reqBody") or "")[:MAX_BODY_BYTES], secrets),
            req_body_truncated=bool(payload.get("reqBodyTruncated")),
            res_headers=_redact_headers(res_h if isinstance(res_h, dict) else {}, secrets),
            res_body=_redact_str(str(payload.get("resBody") or "")[:MAX_BODY_BYTES], secrets),
            res_body_truncated=bool(payload.get("resBodyTruncated")),
            bytes_sent=_to_int(payload.get("bytesSent")),
            bytes_received=_to_int(payload.get("bytesReceived")),
            timings=TraceTimings(
                blocked_ms=_to_float(t_map.get("blockedMs")),
                connecting_ms=_to_float(t_map.get("connectingMs")),
                tls_ms=_to_float(t_map.get("tlsMs")),
                sending_ms=_to_float(t_map.get("sendingMs")),
                waiting_ms=_to_float(t_map.get("waitingMs")),
                receiving_ms=_to_float(t_map.get("receivingMs")),
                duration_ms=_to_float(t_map.get("durationMs")),
            ),
        )
        entries.append(entry)
    if len(entries) > limit:
        entries = entries[-limit:]
    return "\n".join(clean_lines), entries


def build_aggregate_from_traces(
    traces: list[TraceEntry], duration_seconds: float
) -> list[AggregateRow]:
    """Group trace entries by endpoint label into a JMeter-style Aggregate Report."""
    if not traces:
        return []
    buckets: dict[str, list[TraceEntry]] = {}
    for item in traces:
        key = item.label or f"{item.method} {urlsplit(item.url).path or '/'}"
        buckets.setdefault(key, []).append(item)

    span = max(0.001, duration_seconds)
    rows: list[AggregateRow] = []
    for label, group in sorted(buckets.items(), key=lambda kv: -len(kv[1])):
        durs = sorted(e.timings.duration_ms for e in group)
        errors = sum(1 for e in group if e.failed)
        count = len(group)
        rows.append(
            AggregateRow(
                label=label,
                samples=count,
                errors=errors,
                error_rate=errors / count if count else 0.0,
                rps=count / span,
                min_ms=durs[0] if durs else None,
                avg_ms=sum(durs) / count if durs else None,
                p50_ms=_percentile(durs, 50),
                p90_ms=_percentile(durs, 90),
                p95_ms=_percentile(durs, 95),
                p99_ms=_percentile(durs, 99),
                max_ms=durs[-1] if durs else None,
                bytes_received=sum(e.bytes_received for e in group),
                bytes_sent=sum(e.bytes_sent for e in group),
                source="trace",
            )
        )
    return rows


def build_aggregate_from_summary(
    summary: dict[str, Any] | None, duration_seconds: float
) -> list[AggregateRow]:
    """Extract overall + tagged submetric rows from k6 `summary.json`."""
    if not isinstance(summary, dict):
        return []
    metrics = summary.get("metrics")
    if not isinstance(metrics, dict):
        return []

    def _vals(metric_name: str) -> dict[str, Any]:
        raw = metrics.get(metric_name)
        if not isinstance(raw, dict):
            return {}
        return raw.get("values") if isinstance(raw.get("values"), dict) else raw

    rows: list[AggregateRow] = []
    overall_dur = _vals("http_req_duration")
    overall_reqs = _vals("http_reqs")
    overall_fail = _vals("http_req_failed")
    data_recv = _vals("data_received")
    data_sent = _vals("data_sent")

    total_count = _to_int(overall_reqs.get("count"))
    if total_count > 0 or overall_dur:
        fail_rate = _to_float(overall_fail.get("rate"))
        fail_count = _to_int(overall_fail.get("passes") or round(total_count * fail_rate))
        rate = _to_float(overall_reqs.get("rate")) or (
            total_count / max(0.001, duration_seconds)
        )
        rows.append(
            AggregateRow(
                label="All HTTP Requests",
                samples=total_count,
                errors=fail_count,
                error_rate=fail_rate,
                rps=rate,
                min_ms=_to_opt_float(overall_dur.get("min")),
                avg_ms=_to_opt_float(overall_dur.get("avg")),
                p50_ms=_to_opt_float(overall_dur.get("med") or overall_dur.get("p(50)")),
                p90_ms=_to_opt_float(overall_dur.get("p(90)")),
                p95_ms=_to_opt_float(overall_dur.get("p(95)")),
                p99_ms=_to_opt_float(overall_dur.get("p(99)")),
                max_ms=_to_opt_float(overall_dur.get("max")),
                bytes_received=_to_int(data_recv.get("count")),
                bytes_sent=_to_int(data_sent.get("count")),
                source="summary",
            )
        )

    # Extract tagged submetrics (e.g. http_req_duration{name:GET /users}, group_duration{...})
    for metric_name, raw_metric in metrics.items():
        if not isinstance(raw_metric, dict):
            continue
        match = _TAG_NAME_RE.search(metric_name)
        if not match:
            continue
        if not (
            metric_name.startswith("http_req_duration{")
            or metric_name.startswith("group_duration{")
        ):
            continue
        tag_expr = match.group(1).strip()
        vals = raw_metric.get("values") if isinstance(raw_metric.get("values"), dict) else raw_metric
        reqs_vals = _vals(f"http_reqs{{{tag_expr}}}")
        fail_vals = _vals(f"http_req_failed{{{tag_expr}}}")
        count = _to_int(reqs_vals.get("count"))
        fail_rate = _to_float(fail_vals.get("rate"))
        rows.append(
            AggregateRow(
                label=tag_expr,
                samples=count,
                errors=_to_int(fail_vals.get("passes") or round(count * fail_rate)),
                error_rate=fail_rate,
                rps=_to_float(reqs_vals.get("rate")),
                min_ms=_to_opt_float(vals.get("min")),
                avg_ms=_to_opt_float(vals.get("avg")),
                p50_ms=_to_opt_float(vals.get("med") or vals.get("p(50)")),
                p90_ms=_to_opt_float(vals.get("p(90)")),
                p95_ms=_to_opt_float(vals.get("p(95)")),
                p99_ms=_to_opt_float(vals.get("p(99)")),
                max_ms=_to_opt_float(vals.get("max")),
                source="summary",
            )
        )

    return rows


def merge_aggregate_rows(
    summary_rows: list[AggregateRow], trace_rows: list[AggregateRow]
) -> list[AggregateRow]:
    """Combine overall summary totals with per-endpoint rows parsed from traces."""
    if not trace_rows:
        return summary_rows
    if not summary_rows:
        return trace_rows
    seen = {r.label for r in trace_rows}
    combined = list(summary_rows[:1]) + list(trace_rows)
    for row in summary_rows[1:]:
        if row.label not in seen:
            combined.append(row)
    return combined
