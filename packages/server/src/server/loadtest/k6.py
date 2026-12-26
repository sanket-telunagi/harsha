"""Remote k6 commands and parsing, kept free of I/O so they can be tested directly."""

import re
import shlex
from typing import Any

import msgspec

ENV_NAME = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,127}$")
TREND_STATS = "avg,min,med,max,p(90),p(95),p(99)"
ARCHES = {"x86_64": "amd64", "amd64": "amd64", "aarch64": "arm64", "arm64": "arm64"}

# Reads KEY=value lines from stdin until a blank line, so secrets reach k6's
# environment without touching disk or showing up in `ps`. The run is detached
# with setsid; the wrapper shell records k6's exit code next to its output.
LAUNCHER = """#!/bin/sh
set -u
cd "$(dirname "$0")" || exit 90
while IFS= read -r line; do
  [ -z "$line" ] && break
  export "$line"
done
setsid sh -c '"$@" > k6.log 2>&1 < /dev/null; echo $? > exit_code' launch "$@" \\
  < /dev/null > /dev/null 2>&1 &
pid=$!
ticks=$(cut -d' ' -f22 "/proc/$pid/stat" 2>/dev/null || echo 0)
echo "$pid $ticks"
"""


class Preflight(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    os: str
    arch: str | None
    home: str
    work_dir: str
    work_dir_writable: bool
    k6_path: str | None
    k6_version: str | None
    configured_k6_found: bool
    provisioned_k6_found: bool
    has_downloader: bool
    has_tar: bool
    has_systemd_run: bool
    has_timeout: bool


class Sample(msgspec.Struct, frozen=True, kw_only=True):
    vus: int = 0
    requests: int = 0
    rps: float = 0.0
    failed_rate: float = 0.0
    p50_ms: float | None = None
    p90_ms: float | None = None
    p95_ms: float | None = None
    p99_ms: float | None = None
    data_received: int = 0
    data_sent: int = 0


def sh(script: str) -> str:
    """Run a POSIX sh script whatever the account's login shell is."""
    return "sh -c " + shlex.quote(script)


def expand(path: str, home: str) -> str:
    if path == "~":
        return home
    if path.startswith("~/"):
        return f"{home.rstrip('/')}/{path[2:]}"
    return path


def _path(path: str) -> str:
    """Quote a remote path, keeping a leading ~/ expandable by the shell."""
    if path == "~":
        return '"$HOME"'
    if path.startswith("~/"):
        return '"$HOME"/' + shlex.quote(path[2:])
    return shlex.quote(path)


def provisioned_path(work_dir: str) -> str:
    return f"{work_dir.rstrip('/')}/bin/k6"


def run_dir(work_dir: str, run_id: str) -> str:
    return f"{work_dir.rstrip('/')}/runs/{run_id}"


def download_url(template: str, version: str, arch: str) -> str:
    return template.replace("{version}", version).replace("{arch}", arch)


def preflight_command(k6_path: str, work_dir: str) -> str:
    """One round trip that reports everything the run dialog needs to decide."""
    k6 = _path(k6_path)
    work = _path(work_dir)
    provisioned = _path(provisioned_path(work_dir))
    # Non-interactive SSH has a short PATH, so a global install in ~/go/bin is invisible
    # until the full path is pasted. Search the places k6 is actually installed.
    return sh(f"""
echo "os=$(uname -s)"
echo "arch=$(uname -m)"
echo "home=$HOME"
mkdir -p {work} 2>/dev/null && [ -w {work} ] && echo "writable=1" || echo "writable=0"
export PATH="$PATH:$HOME/bin:$HOME/.local/bin:$HOME/go/bin:/usr/local/bin:/opt/homebrew/bin:/snap/bin"
found=$(command -v {k6} 2>/dev/null || true)
if [ -z "$found" ]; then
  for candidate in "$HOME/go/bin/k6" "$HOME/.local/bin/k6" /usr/local/bin/k6 /usr/bin/k6 /opt/homebrew/bin/k6 /snap/bin/k6; do
    if [ -x "$candidate" ]; then found=$candidate; break; fi
  done
fi
if [ -n "$found" ]; then
  echo "configured=$found"
  echo "configured_version=$("$found" version 2>/dev/null | head -n 1)"
fi
if [ -x {provisioned} ]; then
  echo "provisioned=1"
  echo "provisioned_version=$({provisioned} version 2>/dev/null | head -n 1)"
fi
command -v curl >/dev/null 2>&1 && echo "curl=1"
command -v wget >/dev/null 2>&1 && echo "wget=1"
command -v tar >/dev/null 2>&1 && echo "tar=1"
command -v systemd-run >/dev/null 2>&1 && echo "systemd_run=1"
command -v timeout >/dev/null 2>&1 && echo "timeout=1"
true
""")


def parse_preflight(output: str, work_dir: str) -> Preflight:
    values: dict[str, str] = {}
    for line in output.splitlines():
        key, sep, value = line.partition("=")
        if sep:
            values[key.strip()] = value.strip()
    home = values.get("home") or "~"
    resolved = expand(work_dir, home)
    configured = values.get("configured")
    provisioned = values.get("provisioned") == "1"
    if configured:
        k6_path: str | None = configured
        version = values.get("configured_version") or None
    elif provisioned:
        k6_path = provisioned_path(resolved)
        version = values.get("provisioned_version") or None
    else:
        k6_path = None
        version = None
    return Preflight(
        os=values.get("os", ""),
        arch=ARCHES.get(values.get("arch", "")),
        home=home,
        work_dir=resolved,
        work_dir_writable=values.get("writable") == "1",
        k6_path=k6_path,
        k6_version=version,
        configured_k6_found=bool(configured),
        provisioned_k6_found=provisioned,
        has_downloader=values.get("curl") == "1" or values.get("wget") == "1",
        has_tar=values.get("tar") == "1",
        has_systemd_run=values.get("systemd_run") == "1",
        has_timeout=values.get("timeout") == "1",
    )


def download_command(url: str, work_dir: str) -> str:
    """Fetch a k6 release archive on the runner and install it as work_dir/bin/k6."""
    work = _path(work_dir.rstrip("/"))
    source = shlex.quote(url)
    return sh(f"""
set -e
umask 022
mkdir -p {work}/bin {work}/tmp
tmp=$(mktemp -d {work}/tmp/k6.XXXXXX)
trap "rm -rf \\"$tmp\\"" EXIT
if command -v curl >/dev/null 2>&1; then
  curl -fsSL --max-time 300 -o "$tmp/k6.tgz" {source}
else
  wget -q -T 300 -O "$tmp/k6.tgz" {source}
fi
tar -xzf "$tmp/k6.tgz" -C "$tmp"
found=$(find "$tmp" -type f -name k6 | head -n 1)
[ -n "$found" ] || {{ echo "The archive has no k6 binary." >&2; exit 3; }}
chmod 755 "$found"
mv -f "$found" {work}/bin/k6
{work}/bin/k6 version | head -n 1
""")


def k6_arguments(
    k6_path: str,
    api_port: int,
    *,
    systemd_run: bool,
    memory_max: str | None,
    cpu_quota: str | None,
    deadline_seconds: int | None,
    script: str = "script.js",
    vus: int | None = None,
    duration_seconds: int | None = None,
    iterations: int | None = None,
) -> list[str]:
    """k6 with optional resource limits and a hard stop that holds even if Tester is gone."""
    prefix: list[str] = []
    if systemd_run:
        prefix = ["systemd-run", "--user", "--scope", "--quiet"]
        if memory_max:
            prefix += ["-p", f"MemoryMax={memory_max}"]
        if cpu_quota:
            prefix += ["-p", f"CPUQuota={cpu_quota}"]
        prefix.append("--")
    if deadline_seconds is not None:
        prefix += ["timeout", "--signal=INT", "--kill-after=30", f"{deadline_seconds}s"]
    args = [
        *prefix,
        k6_path,
        "run",
        "--address",
        f"127.0.0.1:{api_port}",
        "--summary-export",
        "summary.json",
        "--summary-trend-stats",
        TREND_STATS,
        "--no-color",
    ]
    if vus is not None:
        args += ["--vus", str(vus)]
    if iterations is not None:
        args += ["--iterations", str(iterations)]
    elif duration_seconds is not None:
        args += ["--duration", f"{duration_seconds}s"]
    args.append(script)
    return args


def launch_command(directory: str, arguments: list[str]) -> str:
    return sh(
        " ".join(
            [
                "sh",
                _path(f"{directory}/launch.sh"),
                *(shlex.quote(a) for a in arguments),
            ]
        )
    )


def env_input(env: dict[str, str]) -> str:
    lines: list[str] = []
    for key, value in env.items():
        if not ENV_NAME.match(key) or any(char in value for char in "\r\n\0"):
            raise ValueError(f"{key} can't be passed to k6.")
        lines.append(f"{key}={value}")
    return "\n".join([*lines, "", ""])


def parse_launch(output: str) -> tuple[int, int]:
    parts = output.strip().split()
    if len(parts) != 2 or not parts[0].isdigit():
        raise ValueError("The runner did not report a process id.")
    return int(parts[0]), int(parts[1]) if parts[1].isdigit() else 0


def _same_process(pid: int, ticks: int) -> str:
    if not ticks:
        return f"kill -0 {pid} 2>/dev/null"
    return f'[ "$(cut -d" " -f22 /proc/{pid}/stat 2>/dev/null)" = "{ticks}" ]'


def alive_command(pid: int, ticks: int) -> str:
    return sh(f"{_same_process(pid, ticks)} && echo alive || echo gone")


def signal_command(pid: int, ticks: int, signal: str) -> str:
    """Signal the run's whole process group, but only if the pid wasn't reused."""
    return sh(
        f"{_same_process(pid, ticks)} && kill -{signal} -- -{pid} 2>/dev/null; true"
    )


def read_log_chunk_command(directory: str, offset: int, max_bytes: int) -> str:
    """Zero-data-loss incremental byte-offset reader compressed with gzip -1."""
    d = _path(directory)
    safe_off = max(0, int(offset))
    safe_len = max(1024, min(int(max_bytes), 4 * 1024 * 1024))
    return sh(f"""
f={d}/k6.log
if [ ! -f "$f" ]; then echo "size=0"; echo "gz="; exit 0; fi
sz=$(wc -c < "$f" 2>/dev/null || echo 0)
sz=$(echo "$sz" | tr -d '[:space:]')
echo "size=$sz"
if [ "$sz" -le {safe_off} ]; then echo "gz="; exit 0; fi
if command -v gzip >/dev/null 2>&1 && command -v base64 >/dev/null 2>&1; then
  echo "enc=gz64"
  tail -c +{safe_off + 1} "$f" | head -c {safe_len} | gzip -1 | base64 | tr -d '\\n'
  echo
elif command -v base64 >/dev/null 2>&1; then
  echo "enc=b64"
  tail -c +{safe_off + 1} "$f" | head -c {safe_len} | base64 | tr -d '\\n'
  echo
else
  echo "enc=raw"
  tail -c +{safe_off + 1} "$f" | head -c {safe_len}
fi
""")


def parse_log_chunk(output: str) -> tuple[int, bytes]:
    """Decode `(remote_file_size, chunk_bytes)` returned by `read_log_chunk_command`."""
    import base64
    import gzip

    size = 0
    enc = "raw"
    lines = output.splitlines()
    idx = 0
    while idx < len(lines):
        line = lines[idx]
        if line.startswith("size="):
            try:
                size = int(line[5:].strip())
            except ValueError:
                size = 0
            idx += 1
        elif line.startswith("enc="):
            enc = line[4:].strip()
            idx += 1
            break
        elif line.startswith("gz="):
            return size, b""
        else:
            break
    payload = "\n".join(lines[idx:]).strip()
    if not payload:
        return size, b""
    if enc == "gz64":
        return size, gzip.decompress(base64.b64decode(payload))
    if enc == "b64":
        return size, base64.b64decode(payload)
    return size, payload.encode("utf-8", errors="replace")


def collect_command(directory: str, log_bytes: int, summary_bytes: int) -> str:
    return sh(
        f"cd {_path(directory)} 2>/dev/null || exit 0\n"
        'echo "exit=$(cat exit_code 2>/dev/null)"\n'
        f"echo ---summary---; head -c {summary_bytes} summary.json 2>/dev/null; echo\n"
        f"echo ---log---; tail -c {log_bytes} k6.log 2>/dev/null; true"
    )


def parse_collect(output: str) -> tuple[int | None, str | None, str]:
    head, _, rest = output.partition("---summary---")
    summary, _, log = rest.partition("---log---")
    exit_code: int | None = None
    for line in head.splitlines():
        if line.startswith("exit="):
            text = line[5:].strip()
            exit_code = int(text) if text.lstrip("-").isdigit() else None
    summary = summary.strip()
    return exit_code, summary or None, log.lstrip("\n")


def cleanup_command(directory: str) -> str:
    return sh(f"rm -rf -- {_path(directory)}")


def prepare_command(directory: str) -> str:
    return sh(f"umask 077 && mkdir -p {_path(directory)}")


def prepare_dirs_command(directory: str, relative: list[str]) -> str:
    """Create `directory` and project subfolders inside it, e.g. `lib` or `data/users`."""
    paths = [
        _path(directory),
        *(_path(f"{directory.rstrip('/')}/{r}") for r in relative),
    ]
    return sh(f"umask 077 && mkdir -p {' '.join(paths)}")


class _MetricAttributes(msgspec.Struct):
    sample: dict[str, Any] = {}


class _Metric(msgspec.Struct):
    id: str
    attributes: _MetricAttributes = msgspec.field(default_factory=_MetricAttributes)


class _MetricsDocument(msgspec.Struct):
    data: list[_Metric] = []


def _number(value: Any) -> float | None:
    return float(value) if isinstance(value, (int, float)) else None


def _pick(sample: dict[str, Any], *keys: str) -> float | None:
    """First non-zero stat, else the first present one. k6 2 omits p(99) and sometimes reports 0 under p(95) while avg is set."""
    seen: float | None = None
    for key in keys:
        value = _number(sample.get(key))
        if value is None:
            continue
        if value:
            return value
        if seen is None:
            seen = value
    return seen


def resolve_executable(name: str, directories: list[str]) -> str | None:
    """Find a bare command in `directories`, or an absolute path that exists.

    On Windows a global install is `k6.exe`. A bare `k6` matches that file.
    """
    from pathlib import Path

    raw = name.strip()
    if not raw:
        return None
    direct = Path(raw)
    if direct.is_absolute() or "/" in raw or "\\" in raw:
        return str(direct) if direct.is_file() else None
    suffixes = ("",) if raw.lower().endswith(".exe") else ("", ".exe")
    for directory in directories:
        if not directory:
            continue
        for suffix in suffixes:
            candidate = Path(directory) / f"{raw}{suffix}"
            if candidate.is_file():
                return str(candidate)
    return None


def parse_metrics(payload: bytes) -> Sample:
    """Read k6's REST API `/v1/metrics` (JSON:API) into one sample."""
    try:
        document = msgspec.json.decode(payload, type=_MetricsDocument)
    except (msgspec.DecodeError, msgspec.ValidationError) as exc:
        raise ValueError("k6 returned metrics that aren't JSON.") from exc
    metrics = {item.id: item.attributes.sample for item in document.data}
    duration = (
        metrics.get("http_req_duration")
        or next(
            (v for k, v in metrics.items() if k.startswith("http_req_duration")), None
        )
        or metrics.get("iteration_duration")
        or next((v for k, v in metrics.items() if "duration" in k), {})
    )
    reqs = metrics.get("http_reqs") or next(
        (v for k, v in metrics.items() if k.startswith("http_reqs")), {}
    )
    failed = metrics.get("http_req_failed") or next(
        (v for k, v in metrics.items() if k.startswith("http_req_failed")), {}
    )
    return Sample(
        vus=int(_number(metrics.get("vus", {}).get("value")) or 0),
        requests=int(_number(reqs.get("count")) or 0),
        rps=_number(reqs.get("rate")) or 0.0,
        failed_rate=_number(failed.get("rate")) or 0.0,
        p50_ms=_pick(duration, "med", "p(50)", "avg"),
        p90_ms=_pick(duration, "p(90)", "p90"),
        p95_ms=_pick(duration, "p(95)", "p95"),
        p99_ms=_pick(duration, "p(99)", "p99", "max", "p(95)", "p95"),
        data_received=int(_number(metrics.get("data_received", {}).get("count")) or 0),
        data_sent=int(_number(metrics.get("data_sent", {}).get("count")) or 0),
    )


def http_get(port: int, path: str) -> bytes:
    return (
        f"GET {path} HTTP/1.0\r\nHost: 127.0.0.1:{port}\r\nAccept: application/json\r\n\r\n"
    ).encode("ascii")


def http_body(raw: bytes) -> tuple[int, bytes]:
    head, _, body = raw.partition(b"\r\n\r\n")
    status_line = head.split(b"\r\n", 1)[0].split()
    status = (
        int(status_line[1]) if len(status_line) > 1 and status_line[1].isdigit() else 0
    )
    return status, body


def fetch_command(port: int, path: str) -> str:
    url = shlex.quote(f"http://127.0.0.1:{port}{path}")
    return sh(
        f"if command -v curl >/dev/null 2>&1; then curl -fsS --max-time 5 {url}; "
        f"else wget -q -T 5 -O - {url}; fi"
    )
