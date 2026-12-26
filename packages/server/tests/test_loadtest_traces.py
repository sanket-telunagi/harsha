import json

from server.loadtest.traces import (
    SHIM_FILENAME,
    TRACE_PREFIX,
    build_aggregate_from_summary,
    build_aggregate_from_traces,
    extract_traces_from_log,
    instrument_files,
    merge_aggregate_rows,
)


def test_instrument_files_noop_when_off() -> None:
    files = {"scenarios/smoke.js": 'import http from "k6/http";\n'}
    assert instrument_files(files, trace_mode="off") is files


def test_instrument_files_rewrites_nested_imports() -> None:
    files = {
        "scenarios/api/smoke.js": 'import http from "k6/http";\nexport default () => http.get("https://example.com");',
        "data/users.csv": "id\n1\n",
    }
    inst = instrument_files(files, trace_mode="errors_slow", slow_threshold_ms=500)
    assert SHIM_FILENAME in inst
    assert '"../../__harsha_http.js"' in inst["scenarios/api/smoke.js"]
    assert inst["data/users.csv"] == "id\n1\n"
    assert "__SLOW_MS = 500" in inst[SHIM_FILENAME]


def test_extract_traces_strips_markers_and_redacts_secrets() -> None:
    raw = {
        "seq": 1,
        "at": 1000,
        "vu": 1,
        "iteration": 0,
        "method": "POST",
        "url": "https://api.test/login?key=supersecret123",
        "label": "POST /login",
        "status": 500,
        "error": "boom supersecret123",
        "failed": True,
        "slow": False,
        "reqHeaders": {"Authorization": "Bearer abc", "Content-Type": "application/json"},
        "reqBody": '{"token":"supersecret123"}',
        "resHeaders": {"Set-Cookie": "sid=xyz", "Content-Type": "application/json"},
        "resBody": '{"error":"bad supersecret123"}',
        "bytesSent": 26,
        "bytesReceived": 30,
        "timings": {"waitingMs": 120.5, "durationMs": 150.0},
    }
    log = f"hello line\n{TRACE_PREFIX}{json.dumps(raw)}\nbye line"
    clean, entries = extract_traces_from_log(log, ("supersecret123",))
    assert clean == "hello line\nbye line"
    assert len(entries) == 1
    e = entries[0]
    assert e.req_headers["Authorization"] == "[REDACTED]"
    assert e.res_headers["Set-Cookie"] == "[REDACTED]"
    assert "supersecret123" not in e.url
    assert "supersecret123" not in e.req_body
    assert "supersecret123" not in e.res_body
    assert "supersecret123" not in (e.error or "")


def test_aggregate_from_traces_and_summary_merge() -> None:
    _, entries = extract_traces_from_log(
        "\n".join(
            [
                f"{TRACE_PREFIX}{json.dumps({'seq': 1, 'at': 1, 'label': 'GET /a', 'method': 'GET', 'url': 'https://x/a', 'status': 200, 'failed': False, 'timings': {'durationMs': 100}})}",
                f"{TRACE_PREFIX}{json.dumps({'seq': 2, 'at': 2, 'label': 'GET /a', 'method': 'GET', 'url': 'https://x/a', 'status': 500, 'failed': True, 'timings': {'durationMs': 300}})}",
            ]
        )
    )
    trace_rows = build_aggregate_from_traces(entries, 10.0)
    assert len(trace_rows) == 1
    assert trace_rows[0].samples == 2
    assert trace_rows[0].errors == 1
    assert trace_rows[0].p50_ms == 200.0

    summary = {
        "metrics": {
            "http_reqs": {"values": {"count": 20, "rate": 2.0}},
            "http_req_duration": {"values": {"min": 10, "avg": 80, "med": 70, "p(90)": 150, "p(95)": 180, "p(99)": 250, "max": 300}},
            "http_req_failed": {"values": {"rate": 0.05, "passes": 1}},
            "http_req_duration{name:GET /b}": {"values": {"min": 5, "avg": 15, "p(95)": 25, "max": 40}},
            "http_reqs{name:GET /b}": {"values": {"count": 5, "rate": 0.5}},
        }
    }
    summary_rows = build_aggregate_from_summary(summary, 10.0)
    merged = merge_aggregate_rows(summary_rows, trace_rows)
    labels = [r.label for r in merged]
    assert labels[0] == "All HTTP Requests"
    assert "GET /a" in labels
    assert "name:GET /b" in labels
