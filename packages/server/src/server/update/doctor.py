"""Self-diagnosis (`tester update doctor`) for installed releases, trust keys, DB, and live HTTP."""

from __future__ import annotations

import contextlib
import json
import os
import re
import shutil
import tempfile
import urllib.error
import urllib.request
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

import apsw

from server.backup.rekey import verify_data_key
from server.config import internal_api_url, load_settings
from server.format import format_bytes
from server.paths import get_data_dir
from server.security.keys import get_or_create_data_key
from server.tunnels.lock import SupervisorLock
from server.update.manifest import scan_tree_blake3
from server.update.signing import TRUST_BUNDLE_FILENAME, load_trust_bundle
from server.update.state import (
    CURRENT_MIRROR_FILENAME,
    load_release_state,
    resolve_release_dir,
)

Severity = Literal["ok", "warn", "error"]

_LAYER_DIRS: tuple[tuple[str, str], ...] = (
    ("frontend", "app/dist"),
    ("backend", "app/runtime/Lib/site-packages"),
    ("tools", "app/tools"),
    ("plugin_templates", "app/plugin-templates"),
)

_EXPIRY_WARN_DAYS = 30
_MIN_FREE_BYTES = 512 * 1024 * 1024


@dataclass(frozen=True)
class DoctorCheck:
    name: str
    status: Severity
    message: str
    hint: str = ""


@dataclass
class DoctorReport:
    install_dir: str
    data_dir: str
    checks: list[DoctorCheck] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return not any(c.status == "error" for c in self.checks)

    @property
    def warnings(self) -> list[DoctorCheck]:
        return [c for c in self.checks if c.status == "warn"]

    @property
    def errors(self) -> list[DoctorCheck]:
        return [c for c in self.checks if c.status == "error"]

    def to_dict(self) -> dict[str, Any]:
        return {
            "install_dir": self.install_dir,
            "data_dir": self.data_dir,
            "ok": self.ok,
            "error_count": len(self.errors),
            "warning_count": len(self.warnings),
            "checks": [asdict(c) for c in self.checks],
        }


def _parse_iso_utc(raw: str) -> datetime | None:
    if not raw:
        return None
    cleaned = raw.strip()
    if cleaned.endswith("Z"):
        cleaned = cleaned[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(cleaned)
        return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)
    except ValueError:
        return None


def collect_status_warnings(install_dir: Path) -> list[str]:
    """Quick, cheap warnings for `tester update status` (no tree hashing or network calls)."""
    warnings: list[str] = []
    state = load_release_state(install_dir)

    if state.pending:
        warnings.append(
            f"Release {state.pending!r} is still pending promotion (boot_attempts={state.boot_attempts}/{state.max_boot_attempts})."
        )
    if state.active:
        rel_dir = resolve_release_dir(install_dir, state.active)
        if not (rel_dir / "app").is_dir():
            warnings.append(f"Active release directory is missing: {rel_dir / 'app'}")
    if state.previous:
        prev_dir = resolve_release_dir(install_dir, state.previous)
        if not (prev_dir / "app").is_dir():
            warnings.append(f"Previous rollback directory is missing: {prev_dir / 'app'}")

    mirror = install_dir / CURRENT_MIRROR_FILENAME
    if state.active and mirror.is_file():
        mirror_val = mirror.read_text(encoding="utf-8").strip()
        if mirror_val != state.active:
            warnings.append(
                f"current.txt ({mirror_val!r}) disagrees with release-state.json ({state.active!r})."
            )

    releases_root = install_dir / "releases"
    if releases_root.is_dir():
        staging = sorted(
            d.name
            for d in releases_root.iterdir()
            if d.is_dir() and d.name.startswith(".staging-")
        )
        if staging:
            warnings.append(f"Leftover staging directories found: {', '.join(staging)}")

    old_launchers = sorted(
        p.name
        for pattern in ("tester.exe.*.old", "harsha.exe.*.old")
        for p in install_dir.glob(pattern)
    )
    if old_launchers:
        warnings.append(
            f"Leftover launcher backups found (swept on next launcher start): {', '.join(old_launchers)}"
        )

    trust_path = install_dir / TRUST_BUNDLE_FILENAME
    if not trust_path.is_file():
        warnings.append(f"Missing trust bundle: {trust_path}")
    else:
        keys = load_trust_bundle(trust_path)
        active_keys = [k for k in keys.values() if k.status == "active"]
        if not active_keys:
            warnings.append("No active signing keys found in trusted-keys.json.")
        else:
            now = datetime.now(UTC)
            for key in active_keys:
                vu = _parse_iso_utc(key.valid_until)
                if vu is None:
                    continue
                remaining_days = (vu - now).total_seconds() / 86400
                if remaining_days < 0:
                    warnings.append(
                        f"Signing key {key.key_id!r} expired on {key.valid_until}."
                    )
                elif remaining_days <= _EXPIRY_WARN_DAYS:
                    warnings.append(
                        f"Signing key {key.key_id!r} expires in {int(remaining_days)} day(s) ({key.valid_until})."
                    )
    return warnings


def verify_release_tree_hashes(
    release_dir: Path,
    manifest: dict[str, Any],
) -> tuple[list[str], list[str], list[str]]:
    """Verify files in `release_dir` against `manifest.json` BLAKE3 hashes.

    Returns `(missing, mismatched, stray_pth)`.
    """
    missing: list[str] = []
    mismatched: list[str] = []
    stray_pth: list[str] = []

    for layer, rel_base in _LAYER_DIRS:
        expected_map = manifest.get(layer) or {}
        if not isinstance(expected_map, dict) or not expected_map:
            continue
        root = release_dir / rel_base
        if layer == "backend":
            scan_root = root / "server"
            prefix = "server/"
        else:
            scan_root = root
            prefix = ""

        actual_inv = scan_tree_blake3(scan_root) if scan_root.is_dir() else {}
        actual_keyed = {f"{prefix}{k}": v for k, v in actual_inv.items()}

        for rel, exp_meta in sorted(expected_map.items()):
            act_meta = actual_keyed.get(rel)
            if act_meta is None:
                missing.append(f"{rel_base}/{rel}")
            elif act_meta.get("blake3") != exp_meta.get("blake3"):
                mismatched.append(f"{rel_base}/{rel}")

        if layer == "backend" and root.is_dir():
            for pth in sorted(root.glob("*.pth")):
                stray_pth.append(f"{rel_base}/{pth.name}")

    return missing, mismatched, stray_pth


def _format_uptime(seconds: float) -> str:
    total = max(0, int(seconds))
    days, rem = divmod(total, 86400)
    hours, rem = divmod(rem, 3600)
    mins, secs = divmod(rem, 60)
    parts: list[str] = []
    if days:
        parts.append(f"{days}d")
    if hours or days:
        parts.append(f"{hours}h")
    if mins or hours or days:
        parts.append(f"{mins}m")
    parts.append(f"{secs}s")
    return " ".join(parts)


def _check_server_runtime(install_dir: Path) -> DoctorCheck:
    """Report running server process uptime/CPU/RAM plus host CPU & memory usage."""
    try:
        import psutil
    except ImportError:
        return DoctorCheck(
            name="server_runtime",
            status="warn",
            message="psutil not installed; skipping CPU/memory/uptime diagnostics.",
        )

    sys_cpu = psutil.cpu_percent(interval=0.1)
    vm = psutil.virtual_memory()
    sys_summary = (
        f"Host CPU={sys_cpu:.1f}%, RAM={format_bytes(vm.used)}/{format_bytes(vm.total)} ({vm.percent:.1f}%)"
    )

    resolved_prefix = os.path.normcase(str(install_dir.resolve())).rstrip("\\/") + os.sep
    server_procs: list[tuple[int, str, float, int, float]] = []
    now = datetime.now(UTC).timestamp()
    for proc in psutil.process_iter(["pid", "name", "exe", "cmdline", "create_time"]):
        if proc.pid <= 4:
            continue
        try:
            exe = proc.info.get("exe") or ""
            exe_norm = os.path.normcase(os.path.normpath(exe)) if os.path.isabs(exe) else ""
            cmdline = " ".join(proc.info.get("cmdline") or [])
            cmd_norm = os.path.normcase(cmdline)
            in_install = exe_norm.startswith(resolved_prefix) or (resolved_prefix in cmd_norm)
            is_server = any(tok in cmd_norm for tok in ("server.app", "granian", "uvicorn", "serve"))
            if in_install and is_server:
                rss = int(proc.memory_info().rss)
                uptime = now - float(proc.info.get("create_time") or now)
                cpu = proc.cpu_percent(interval=0.0)
                server_procs.append((proc.pid, str(proc.info.get("name") or ""), uptime, rss, cpu))
        except (psutil.NoSuchProcess, psutil.AccessDenied, OSError):
            continue

    if not server_procs:
        return DoctorCheck(
            name="server_runtime",
            status="ok",
            message=f"No active server process under {install_dir}. {sys_summary}",
        )

    total_rss = sum(p[3] for p in server_procs)
    max_uptime = max(p[2] for p in server_procs)
    total_cpu = sum(p[4] for p in server_procs)
    pids = ", ".join(str(p[0]) for p in server_procs[:5])
    return DoctorCheck(
        name="server_runtime",
        status="ok",
        message=(
            f"Server PID(s)=[{pids}], uptime={_format_uptime(max_uptime)}, "
            f"CPU={total_cpu:.1f}%, RSS={format_bytes(total_rss)} | {sys_summary}"
        ),
    )


def _probe_hardlink_support(install_dir: Path) -> DoctorCheck:
    probe_dir = install_dir / "releases" if (install_dir / "releases").is_dir() else install_dir
    if not probe_dir.is_dir():
        return DoctorCheck(
            name="hardlink_support",
            status="warn",
            message=f"Install directory does not exist yet: {probe_dir}",
        )
    src_fd, src_name = tempfile.mkstemp(prefix=".hl-src-", dir=str(probe_dir))
    src = Path(src_name)
    dst = src.with_name(src.name.replace(".hl-src-", ".hl-dst-"))
    try:
        os.write(src_fd, b"probe")
        os.close(src_fd)
        os.link(src, dst)
        same_ino = os.stat(src).st_ino == os.stat(dst).st_ino
        if same_ino:
            return DoctorCheck(
                name="hardlink_support",
                status="ok",
                message=f"Hardlinks supported on {probe_dir} (zero-copy staging ready).",
            )
        return DoctorCheck(
            name="hardlink_support",
            status="warn",
            message="os.link succeeded but inode differed; staging may copy instead of hardlink.",
        )
    except OSError as exc:
        return DoctorCheck(
            name="hardlink_support",
            status="warn",
            message=f"Hardlinks unavailable on {probe_dir}: {exc}",
            hint="Use an NTFS (Windows) or ext4/XFS (Linux) volume for zero-copy staging.",
        )
    finally:
        for p in (dst, src):
            if p.exists():
                with contextlib.suppress(OSError):
                    p.unlink()


def _resolve_base_url(data_dir: Path, ready_url: str | None) -> str:
    if ready_url:
        if ready_url.endswith("/api/ready"):
            return ready_url[: -len("/api/ready")]
        return ready_url.rstrip("/")
    cfg = data_dir / "tester.toml"
    settings = load_settings(cfg) if cfg.is_file() else load_settings()
    return internal_api_url(settings).rstrip("/")


def _http_get_text(url: str, timeout: float = 3.0) -> tuple[int, str]:
    req = urllib.request.Request(url, method="GET")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.status, resp.read().decode("utf-8", errors="replace")


def check_live_http_smoke(
    base_url: str,
    *,
    expected_version: str = "",
    expected_seq: int = 0,
) -> list[DoctorCheck]:
    """Verify `/api/ready` identity AND `GET /` serves HTML (catches stale static dir)."""
    checks: list[DoctorCheck] = []
    ready_url = f"{base_url}/api/ready"
    try:
        status, body_text = _http_get_text(ready_url)
        body = json.loads(body_text)
        got_ver = str(body.get("version") or "")
        got_seq = int(body.get("build_seq") or 0)
        if status != 200 or body.get("status") != "ready":
            checks.append(
                DoctorCheck(
                    name="live_ready",
                    status="error",
                    message=f"{ready_url} returned HTTP {status} status={body.get('status')!r}",
                )
            )
        elif expected_version and got_ver != expected_version:
            checks.append(
                DoctorCheck(
                    name="live_ready",
                    status="error",
                    message=f"Version mismatch: live={got_ver}, expected={expected_version}",
                    hint="A stale process may still be bound to the port; stop all processes under InstallDir and restart.",
                )
            )
        elif expected_seq > 0 and got_seq != expected_seq:
            checks.append(
                DoctorCheck(
                    name="live_ready",
                    status="error",
                    message=f"build_seq mismatch: live={got_seq}, expected={expected_seq}",
                )
            )
        else:
            checks.append(
                DoctorCheck(
                    name="live_ready",
                    status="ok",
                    message=f"{ready_url} ready (version={got_ver}, seq={got_seq}).",
                )
            )
    except urllib.error.HTTPError as exc:
        checks.append(
            DoctorCheck(
                name="live_ready",
                status="error",
                message=f"{ready_url} returned HTTP {exc.code}",
            )
        )
    except Exception as exc:
        checks.append(
            DoctorCheck(
                name="live_ready",
                status="warn",
                message=f"Server not reachable at {ready_url} ({exc}).",
                hint="Start the server to run live HTTP smoke checks.",
            )
        )
        return checks

    root_url = f"{base_url}/"
    try:
        status, html_text = _http_get_text(root_url)
        if status == 200 and "<html" in html_text.lower():
            checks.append(
                DoctorCheck(
                    name="live_frontend",
                    status="ok",
                    message=f"{root_url} returned HTTP 200 HTML ({len(html_text)} bytes).",
                )
            )
        else:
            checks.append(
                DoctorCheck(
                    name="live_frontend",
                    status="error",
                    message=f"{root_url} returned HTTP {status} without valid HTML.",
                    hint="Check TESTER_STATIC_DIR or app/dist/index.html.",
                )
            )
    except Exception as exc:
        checks.append(
            DoctorCheck(
                name="live_frontend",
                status="error",
                message=f"Failed fetching {root_url}: {exc}",
                hint="Ensure app/dist/index.html exists and is readable.",
            )
        )
    return checks


def run_update_doctor(
    install_dir: Path,
    *,
    data_dir: Path | None = None,
    verify_files: bool = False,
    check_live: bool = True,
    ready_url: str | None = None,
) -> DoctorReport:
    """Run a comprehensive self-diagnosis against an installed Tester deployment."""
    resolved_install = install_dir.resolve()
    resolved_data = (data_dir or get_data_dir()).resolve()
    report = DoctorReport(
        install_dir=str(resolved_install),
        data_dir=str(resolved_data),
    )

    # 1. Release state & directories
    state = load_release_state(resolved_install)
    active_manifest: dict[str, Any] | None = None
    active_rel_dir: Path | None = None
    if state.active:
        active_rel_dir = resolve_release_dir(resolved_install, state.active)
        if (active_rel_dir / "app").is_dir():
            report.checks.append(
                DoctorCheck(
                    name="active_release",
                    status="ok",
                    message=f"Active release {state.active} (seq={state.highest_seen_seq}) present.",
                )
            )
        else:
            report.checks.append(
                DoctorCheck(
                    name="active_release",
                    status="error",
                    message=f"Active release directory missing: {active_rel_dir / 'app'}",
                    hint="Run `tester update rollback` or restore the release directory.",
                )
            )
        manifest_path = active_rel_dir / "manifest.json"
        if manifest_path.is_file():
            try:
                loaded_manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
                if not isinstance(loaded_manifest, dict):
                    raise ValueError("manifest.json must be a JSON object")
                active_manifest = loaded_manifest
                report.checks.append(
                    DoctorCheck(
                        name="active_manifest",
                        status="ok",
                        message=f"manifest.json loaded (schema_version={loaded_manifest.get('schema_version', 0)}).",
                    )
                )
            except ValueError as exc:
                report.checks.append(
                    DoctorCheck(
                        name="active_manifest",
                        status="error",
                        message=f"Corrupt active manifest.json: {exc}",
                    )
                )
        else:
            report.checks.append(
                DoctorCheck(
                    name="active_manifest",
                    status="warn",
                    message=f"No manifest.json found in {active_rel_dir}.",
                )
            )
    elif (resolved_install / "app").is_dir():
        report.checks.append(
            DoctorCheck(
                name="active_release",
                status="warn",
                message="Legacy flat app/ layout detected (no release-state.json).",
                hint="Apply a signed .tpatch or re-install with versioned layout to enable atomic rollbacks.",
            )
        )
    else:
        report.checks.append(
            DoctorCheck(
                name="active_release",
                status="error",
                message=f"No active release or app/ directory found under {resolved_install}.",
            )
        )

    if state.pending:
        report.checks.append(
            DoctorCheck(
                name="pending_state",
                status="warn",
                message=f"Release {state.pending} is stuck in pending state (boot_attempts={state.boot_attempts}/{state.max_boot_attempts}).",
                hint="Inspect update-logs/ and either finish verification or run `tester update rollback`.",
            )
        )

    if state.previous:
        prev_dir = resolve_release_dir(resolved_install, state.previous)
        if (prev_dir / "app").is_dir():
            report.checks.append(
                DoctorCheck(
                    name="rollback_target",
                    status="ok",
                    message=f"Previous rollback release {state.previous} is intact.",
                )
            )
        else:
            report.checks.append(
                DoctorCheck(
                    name="rollback_target",
                    status="error",
                    message=f"Previous rollback release missing: {prev_dir / 'app'}",
                )
            )

    # 2. current.txt mirror consistency
    mirror = resolved_install / CURRENT_MIRROR_FILENAME
    if state.active and mirror.is_file():
        mirror_val = mirror.read_text(encoding="utf-8").strip()
        if mirror_val != state.active:
            report.checks.append(
                DoctorCheck(
                    name="current_mirror",
                    status="warn",
                    message=f"current.txt ({mirror_val!r}) does not match release-state.json ({state.active!r}).",
                    hint="release-state.json is authoritative; next apply/rollback will resync current.txt.",
                )
            )

    # 3. Stray staging dirs & launcher backups
    releases_root = resolved_install / "releases"
    if releases_root.is_dir():
        staging = sorted(
            d.name
            for d in releases_root.iterdir()
            if d.is_dir() and d.name.startswith(".staging-")
        )
        if staging:
            report.checks.append(
                DoctorCheck(
                    name="stray_staging",
                    status="warn",
                    message=f"Leftover staging dirs: {', '.join(staging)}",
                    hint="Safe to delete once no update is running.",
                )
            )
    old_launchers = sorted(
        p.name
        for pattern in ("tester.exe.*.old", "harsha.exe.*.old")
        for p in resolved_install.glob(pattern)
    )
    if old_launchers:
        report.checks.append(
            DoctorCheck(
                name="launcher_backups",
                status="warn",
                message=f"Old launcher backups present: {', '.join(old_launchers)}",
                hint="Swept automatically on next harsha.exe/tester.exe startup.",
            )
        )

    # 4. Static dir override trap check
    run_ps1 = resolved_install / "run-server.ps1"
    if run_ps1.is_file() and (
        (resolved_install / "harsha.exe").is_file()
        or (resolved_install / "tester.exe").is_file()
    ):
        text = run_ps1.read_text(encoding="utf-8", errors="ignore")
        before_else = text.split("} else {", 1)[0]
        if re.search(r"TESTER_STATIC_DIR", before_else):
            report.checks.append(
                DoctorCheck(
                    name="static_dir_script",
                    status="error",
                    message="run-server.ps1 sets TESTER_STATIC_DIR unconditionally alongside launcher exe.",
                    hint="Remove TESTER_STATIC_DIR from the launcher branch so launcher.go resolves it from release-state.json.",
                )
            )
        else:
            report.checks.append(
                DoctorCheck(
                    name="static_dir_script",
                    status="ok",
                    message="run-server.ps1 delegates TESTER_STATIC_DIR to launcher.go.",
                )
            )

    # 5. Trust bundle & key expiry
    trust_path = resolved_install / TRUST_BUNDLE_FILENAME
    if not trust_path.is_file():
        report.checks.append(
            DoctorCheck(
                name="trust_bundle",
                status="error",
                message=f"Missing {trust_path}",
                hint="Install trusted-keys.json before applying signed .tpatch updates.",
            )
        )
    else:
        keys = load_trust_bundle(trust_path)
        active_keys = [k for k in keys.values() if k.status == "active"]
        if not active_keys:
            report.checks.append(
                DoctorCheck(
                    name="trust_bundle",
                    status="error",
                    message="No active Ed25519 keys in trusted-keys.json.",
                )
            )
        else:
            now = datetime.now(UTC)
            key_issue = False
            for k in active_keys:
                vu = _parse_iso_utc(k.valid_until)
                if vu is not None:
                    days = (vu - now).total_seconds() / 86400
                    if days < 0:
                        key_issue = True
                        report.checks.append(
                            DoctorCheck(
                                name=f"trust_key:{k.key_id}",
                                status="error",
                                message=f"Signing key {k.key_id!r} expired on {k.valid_until}.",
                                hint="Rotate key via `tester update trust`.",
                            )
                        )
                    elif days <= _EXPIRY_WARN_DAYS:
                        key_issue = True
                        report.checks.append(
                            DoctorCheck(
                                name=f"trust_key:{k.key_id}",
                                status="warn",
                                message=f"Signing key {k.key_id!r} expires in {int(days)} day(s).",
                                hint="Plan key rotation before expiry.",
                            )
                        )
            if not key_issue:
                report.checks.append(
                    DoctorCheck(
                        name="trust_bundle",
                        status="ok",
                        message=f"{len(active_keys)} active trusted key(s) valid.",
                    )
                )

    # 6. Updater lock, disk space, and hardlink support
    lock_path = resolved_install / "update.lock"
    if lock_path.exists():
        probe = SupervisorLock(lock_path)
        if probe.acquire():
            probe.release()
            report.checks.append(
                DoctorCheck(name="update_lock", status="ok", message="update.lock is free.")
            )
        else:
            report.checks.append(
                DoctorCheck(
                    name="update_lock",
                    status="warn",
                    message="update.lock is currently held by another process.",
                )
            )
    if resolved_install.is_dir():
        free = shutil.disk_usage(resolved_install).free
        report.checks.append(
            DoctorCheck(
                name="disk_space",
                status="ok" if free >= _MIN_FREE_BYTES else "warn",
                message=f"Free disk space: {format_bytes(free)}.",
                hint="" if free >= _MIN_FREE_BYTES else "Free space is low (< 512 MB); prune old releases or backups.",
            )
        )
    report.checks.append(_probe_hardlink_support(resolved_install))

    # 7. Deep file integrity verification against manifest.json (opt-in)
    if verify_files and active_rel_dir is not None and active_manifest is not None:
        missing, mismatched, stray_pth = verify_release_tree_hashes(
            active_rel_dir, active_manifest
        )
        if not missing and not mismatched and not stray_pth:
            report.checks.append(
                DoctorCheck(
                    name="file_integrity",
                    status="ok",
                    message="All manifested release files match BLAKE3 hashes; no stray .pth files found.",
                )
            )
        else:
            parts: list[str] = []
            if missing:
                parts.append(f"missing={len(missing)} ({missing[:3]})")
            if mismatched:
                parts.append(f"modified={len(mismatched)} ({mismatched[:3]})")
            if stray_pth:
                parts.append(f"stray_pth={len(stray_pth)} ({stray_pth[:3]})")
            report.checks.append(
                DoctorCheck(
                    name="file_integrity",
                    status="error",
                    message="Release integrity check failed: " + ", ".join(parts),
                    hint="Re-apply a signed cumulative patch or roll back to a clean release.",
                )
            )

    # 8. Database integrity, schema version & vault key check
    db_path = resolved_data / "tester.sqlite3"
    if not db_path.is_file():
        report.checks.append(
            DoctorCheck(
                name="database",
                status="warn",
                message=f"Database not yet created at {db_path}.",
            )
        )
    else:
        try:
            conn = apsw.Connection(str(db_path), flags=apsw.SQLITE_OPEN_READONLY)
            try:
                qc = conn.execute("PRAGMA quick_check;").fetchone()
                if qc and str(qc[0]).lower() == "ok":
                    report.checks.append(
                        DoctorCheck(
                            name="database_integrity",
                            status="ok",
                            message="SQLite PRAGMA quick_check passed.",
                        )
                    )
                else:
                    report.checks.append(
                        DoctorCheck(
                            name="database_integrity",
                            status="error",
                            message=f"SQLite quick_check failed: {qc}",
                            hint="Restore from latest verified backup in <DataDir>/backups/.",
                        )
                    )

                has_mig = conn.execute(
                    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='schema_migrations'"
                ).fetchone()
                db_schema = 0
                if has_mig:
                    row = conn.execute(
                        "SELECT COALESCE(MAX(version), 0) FROM schema_migrations"
                    ).fetchone()
                    db_schema = int(row[0]) if row else 0

                expected_schema = (
                    int(active_manifest.get("schema_version") or 0)
                    if active_manifest
                    else 0
                )
                if expected_schema > 0 and db_schema < expected_schema:
                    report.checks.append(
                        DoctorCheck(
                            name="schema_version",
                            status="warn",
                            message=f"DB schema_version={db_schema} is behind release schema_version={expected_schema}.",
                            hint="Pending migrations will apply on next server startup.",
                        )
                    )
                elif expected_schema > 0 and db_schema > expected_schema:
                    report.checks.append(
                        DoctorCheck(
                            name="schema_version",
                            status="error",
                            message=f"DB schema_version={db_schema} is ahead of release schema_version={expected_schema}.",
                            hint="Roll forward or restore a matching database snapshot.",
                        )
                    )
                else:
                    report.checks.append(
                        DoctorCheck(
                            name="schema_version",
                            status="ok",
                            message=f"DB schema_version={db_schema} matches active release.",
                        )
                    )

                try:
                    data_key = get_or_create_data_key()
                    vk = verify_data_key(conn, data_key)
                    if vk.ok:
                        report.checks.append(
                            DoctorCheck(
                                name="vault_key",
                                status="ok",
                                message=f"Data key decrypts vault rows cleanly (verified={vk.verified_rows}).",
                            )
                        )
                    else:
                        report.checks.append(
                            DoctorCheck(
                                name="vault_key",
                                status="error",
                                message=f"Vault decryption mismatch (failed={vk.failed_rows}/{vk.verified_rows + vk.failed_rows}).",
                                hint="Verify TESTER_DATA_KEY_FILE points to the matching 32-byte data-key.",
                            )
                        )
                except Exception as exc:
                    report.checks.append(
                        DoctorCheck(
                            name="vault_key",
                            status="warn",
                            message=f"Could not verify vault data key: {exc}",
                        )
                    )
            finally:
                conn.close()
        except Exception as exc:
            report.checks.append(
                DoctorCheck(
                    name="database_integrity",
                    status="error",
                    message=f"Could not open database at {db_path}: {exc}",
                )
            )

    # 8b. Manifest version & server runtime (uptime / CPU / memory)
    if active_manifest is not None:
        m_ver = str(active_manifest.get("version") or "unknown")
        m_sha = str(active_manifest.get("git_sha") or "unknown")
        m_seq = int(active_manifest.get("build_seq") or 0)
        m_schema = int(active_manifest.get("schema_version") or 0)
        report.checks.append(
            DoctorCheck(
                name="manifest_version",
                status="ok",
                message=f"version={m_ver}, git_sha={m_sha}, build_seq={m_seq}, schema_version={m_schema}",
            )
        )
    report.checks.append(_check_server_runtime(resolved_install))

    # 9. Live HTTP smoke checks
    if check_live:
        expected_ver = (
            str(active_manifest.get("version") or state.active)
            if active_manifest
            else state.active
        )
        expected_seq = (
            int(active_manifest.get("build_seq") or 0)
            if active_manifest
            else 0
        )
        base_url = _resolve_base_url(resolved_data, ready_url)
        report.checks.extend(
            check_live_http_smoke(
                base_url,
                expected_version=expected_ver,
                expected_seq=expected_seq,
            )
        )

    return report
