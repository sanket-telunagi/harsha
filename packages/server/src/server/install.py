"""Interactive, atomic, hardened installer (`tester install`) for portable & service deployments."""

from __future__ import annotations

import argparse
import concurrent.futures
import contextlib
import ctypes
import getpass
import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal, TextIO

from server.backup.attach import attach_database, snapshot_database
from server.backup.crypto import unwrap_data_key
from server.config import load_settings, normalize_totp_mode
from server.errors import TesterError
from server.uninstall import (
    DEFAULT_LINUX_UNIT,
    DEFAULT_WINDOWS_TASK,
    FIREWALL_RULE_PREFIX,
    CommandRunner,
    PromptFn,
    _default_runner,
    _exec,
    _format_bytes,
    _is_source_repo,
    _Logger,
    _path_size,
    _ps_quote,
    _remove_path,
)
from server.version import __version__

InstallMode = Literal["service", "portable"]
MANIFEST_FILENAME = "install-manifest.json"
MANIFEST_VERSION = 1

_BUNDLE_ENTRIES = (
    "app",
    "config",
    "scripts",
    "harsha.exe",
    "harsha.cmd",
    "tester.exe",
    "tester.cmd",
    "release-info.json",
    "trusted-keys.json",
    "manifest.json",
)


@dataclass
class InstallOptions:
    source_dir: Path | None = None
    install_dir: Path | None = None
    data_dir: Path | None = None
    mode: InstallMode | None = None
    host: str | None = None
    port: int | None = None
    origin: str | None = None
    totp_mode: str | None = None
    task_name: str | None = None
    firewall: bool | None = None
    backup_db: bool = False
    attach_db: Path | None = None
    attach_key_file: Path | None = None
    keep_attach_key: bool = False
    copy_mode: bool = False
    skip_start: bool = False
    skip_setup: bool = False
    ready_timeout: float = 30.0
    verbose: bool = False
    dry_run: bool = False
    yes: bool = False


@dataclass
class InstallReport:
    mode: InstallMode = "service"
    install_dir: Path | None = None
    data_dir: Path | None = None
    key_file: Path | None = None
    config_file: Path | None = None
    manifest_file: Path | None = None
    backup_path: Path | None = None
    attached_db: Path | None = None
    firewall_rule: str | None = None
    service_registered: str | None = None
    healthy: bool = False
    rolled_back: bool = False
    warnings: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)
    commands_run: list[str] = field(default_factory=list)


AdminChecker = Callable[[], bool]
PortChecker = Callable[[str, int], bool]
ReadyChecker = Callable[[str, float, _Logger], bool]


def _default_is_admin() -> bool:
    if os.name == "nt":
        try:
            return bool(ctypes.windll.shell32.IsUserAnAdmin())
        except Exception:
            return False
    return os.geteuid() == 0


def _default_port_available(host: str, port: int) -> bool:
    bind_host = "127.0.0.1" if host in ("", "0.0.0.0") else ("::1" if host == "::" else host)
    family = socket.AF_INET6 if ":" in bind_host and "." not in bind_host else socket.AF_INET
    with socket.socket(family, socket.SOCK_STREAM) as sock:
        try:
            sock.bind((bind_host, port))
            return True
        except OSError:
            return False


def _default_ready_checker(url: str, timeout_s: float, log: _Logger) -> bool:
    deadline = time.monotonic() + max(1.0, timeout_s)
    attempt = 0
    while time.monotonic() < deadline:
        attempt += 1
        try:
            with urllib.request.urlopen(url, timeout=3.0) as resp:
                if 200 <= resp.status < 300:
                    log.detail(f"  [ready] {url} -> HTTP {resp.status} (attempt {attempt})")
                    return True
                log.detail(f"  [ready] {url} -> HTTP {resp.status} (waiting...)")
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            log.detail(f"  [ready] {url} attempt {attempt}: {exc}")
        time.sleep(0.5)
    return False


def _detect_source_dir() -> Path | None:
    pkg = Path(__file__).resolve()
    if len(pkg.parents) >= 6 and pkg.parents[4].name == "app":
        candidate = pkg.parents[5]
        if (candidate / "app").is_dir():
            return candidate
    cwd = Path.cwd().resolve()
    if (cwd / "app").is_dir() and not _is_source_repo(cwd):
        return cwd
    return None


def _default_install_dir_for_os() -> Path:
    if os.name == "nt":
        return Path(r"C:\TesterApp")
    return Path("/opt/tester")


def _default_data_dir_for_os() -> Path:
    if os.name == "nt":
        return Path(r"C:\TesterData")
    return Path("/var/lib/tester/data")


def _url_host_for(bind_host: str) -> str:
    if bind_host in ("0.0.0.0", "::", ""):
        return "localhost"
    if ":" in bind_host and not bind_host.startswith("["):
        return f"[{bind_host}]"
    return bind_host


def _probe_host_for(bind_host: str) -> str:
    if bind_host in ("0.0.0.0", ""):
        return "127.0.0.1"
    if bind_host == "::":
        return "[::1]"
    if ":" in bind_host and not bind_host.startswith("["):
        return f"[{bind_host}]"
    return bind_host


def _allowed_origins_for(bind_host: str, port: int, primary_origin: str) -> list[str]:
    origins = [primary_origin]
    if bind_host in ("0.0.0.0", "::", "", "127.0.0.1", "localhost", "::1"):
        for extra in (
            f"http://localhost:{port}",
            f"http://127.0.0.1:{port}",
            f"http://[::1]:{port}",
        ):
            if extra not in origins:
                origins.append(extra)
    else:
        url_host = _url_host_for(bind_host)
        extra = f"http://{url_host}:{port}"
        if extra not in origins:
            origins.append(extra)
    return origins


def _render_toml(
    template_text: str,
    *,
    host: str,
    port: int,
    origin: str,
    totp_mode: str,
) -> str:
    def _upsert_top_level(text: str, pattern: str, line: str) -> str:
        updated, count = re.subn(pattern, line, text)
        if count:
            return updated
        # Insert missing top-level TOML keys before the first [section] header.
        section_match = re.search(r"(?m)^\[", text)
        if section_match:
            prefix = text[: section_match.start()].rstrip()
            suffix = text[section_match.start() :]
            return (f"{prefix}\n{line}\n\n" if prefix else f"{line}\n\n") + suffix
        return (text.rstrip() + f"\n{line}\n") if text.strip() else f"{line}\n"

    origins_toml = "[" + ", ".join(f'"{o}"' for o in _allowed_origins_for(host, port, origin)) + "]"
    text = _upsert_top_level(template_text, r"(?m)^host\s*=.*$", f'host = "{host}"')
    text = _upsert_top_level(text, r"(?m)^port\s*=.*$", f"port = {port}")
    text = _upsert_top_level(text, r"(?m)^origin\s*=.*$", f'origin = "{origin}"')
    text = _upsert_top_level(
        text,
        r"""(?m)^allowed_origins\s*=\s*\[(?:"[^"]*"|'[^']*'|#[^\r\n]*|[^\]"'#])*\]""",
        f"allowed_origins = {origins_toml}",
    )
    text = _upsert_top_level(text, r"(?m)^totp_mode\s*=.*$", f'totp_mode = "{totp_mode}"')
    return text


def _default_toml_template() -> str:
    return (
        'host = "0.0.0.0"\n'
        "port = 8787\n"
        'origin = "http://localhost:8787"\n'
        'allowed_origins = ["http://localhost:8787", "http://127.0.0.1:8787"]\n'
        "cookie_secure = false\n"
        "dev_mode = false\n"
        'totp_mode = "all"\n'
    )


def _read_bundle_version(source_dir: Path) -> str:
    info_path = source_dir / "release-info.json"
    if info_path.is_file():
        with contextlib.suppress(Exception):
            data = json.loads(info_path.read_text(encoding="utf-8"))
            if isinstance(data, dict) and data.get("version"):
                return str(data["version"])
    return __version__


def _write_key_file(key_path: Path, *, dry_run: bool, log: _Logger) -> bool:
    """Create a 32-byte key if missing. Returns True if newly created."""
    if key_path.is_file():
        log.info(f"  Existing data-key retained: {key_path}")
        return False
    if dry_run:
        log.info(f"  [DRY RUN] Would generate 32-byte data-key at {key_path}")
        return True
    key_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = key_path.with_name(f".{key_path.name}.tmp")
    raw = secrets.token_bytes(32)
    flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, "O_BINARY", 0)
    fd = os.open(str(tmp), flags, 0o600)
    try:
        os.write(fd, raw)
    finally:
        os.close(fd)
    os.replace(tmp, key_path)
    log.info(f"  Generated 32-byte secret data-key: {key_path}")
    return True


def _harden_acls(
    data_dir: Path,
    key_path: Path,
    *,
    mode: InstallMode,
    dry_run: bool,
    log: _Logger,
    report: InstallReport,
    runner: CommandRunner,
) -> None:
    if os.name == "nt":
        # Use locale-independent well-known SIDs: SYSTEM (*S-1-5-18), Administrators (*S-1-5-32-544).
        if mode == "service":
            grants_dir = ["*S-1-5-18:(OI)(CI)F", "*S-1-5-32-544:(OI)(CI)F"]
            grants_key = ["*S-1-5-18:F", "*S-1-5-32-544:F"]
        else:
            user = os.environ.get("USERNAME") or ""
            grants_dir = [f"{user}:(OI)(CI)F"] if user else []
            grants_key = [f"{user}:F"] if user else []

        if grants_dir:
            cmd_dir = ["icacls", str(data_dir), "/inheritance:r", "/grant:r", *grants_dir]
            res = _exec(cmd_dir, log=log, report=report, dry_run=dry_run, runner=runner, allow_fail=True)  # type: ignore[arg-type]
            if res.returncode != 0:
                report.warnings.append(f"Could not tighten ACL on {data_dir}: {res.stderr or res.stdout}")
        if grants_key and (dry_run or key_path.is_file()):
            cmd_key = ["icacls", str(key_path), "/inheritance:r", "/grant:r", *grants_key]
            res = _exec(cmd_key, log=log, report=report, dry_run=dry_run, runner=runner, allow_fail=True)  # type: ignore[arg-type]
            if res.returncode != 0:
                report.warnings.append(f"Could not tighten ACL on {key_path}: {res.stderr or res.stdout}")
        return

    if dry_run:
        log.info(f"  [DRY RUN] $ chmod 700 {data_dir} && chmod 600 {key_path}")
        return
    with contextlib.suppress(OSError):
        os.chmod(data_dir, 0o700)
    if key_path.is_file():
        with contextlib.suppress(OSError):
            os.chmod(key_path, 0o600)


def _check_disk_space(target: Path, required_bytes: int) -> tuple[bool, int]:
    probe = target
    while not probe.exists() and probe.parent != probe:
        probe = probe.parent
    try:
        free = shutil.disk_usage(probe).free
        return free >= required_bytes, free
    except OSError:
        return True, -1


def _check_writable(target: Path) -> bool:
    probe = target
    while not probe.exists() and probe.parent != probe:
        probe = probe.parent
    test_file = probe / f".tester-write-probe-{os.getpid()}"
    try:
        test_file.write_text("ok", encoding="utf-8")
        test_file.unlink()
        return True
    except OSError:
        return False


def _tail_file(path: Path, lines: int = 30) -> str:
    if not path.is_file():
        return ""
    try:
        content = path.read_text(encoding="utf-8", errors="replace").splitlines()
        return "\n".join(content[-lines:])
    except OSError:
        return ""


def _enable_windows_vt() -> None:
    if os.name != "nt":
        return
    with contextlib.suppress(Exception):
        kernel32 = ctypes.windll.kernel32
        handle = kernel32.GetStdHandle(-11)  # STD_OUTPUT_HANDLE
        mode = ctypes.c_uint32()
        if kernel32.GetConsoleMode(handle, ctypes.byref(mode)):
            kernel32.SetConsoleMode(handle, mode.value | 0x0004)


class _ProgressUI:
    """Compact uv-style progress bar, spinner, and status renderer (zero external deps)."""

    def __init__(self, stream: TextIO) -> None:
        self.stream = stream
        self.is_tty = bool(getattr(stream, "isatty", lambda: False)())
        self.use_color = self.is_tty and not os.environ.get("NO_COLOR")
        enc = (getattr(stream, "encoding", "") or "").lower()
        self.use_unicode = "utf" in enc
        if self.use_color:
            _enable_windows_vt()
        self._frames = (
            ("⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏")
            if self.use_unicode
            else ("|", "/", "-", "\\")
        )
        self._ok = "✓" if self.use_unicode else "OK"
        self._warn = "!"
        self._err = "✗" if self.use_unicode else "X"
        self._full = "█" if self.use_unicode else "="
        self._empty = "░" if self.use_unicode else "-"
        self._last_draw = 0.0
        self._frame_idx = 0

    def _c(self, code: str, text: str) -> str:
        if not self.use_color:
            return text
        return f"\x1b[{code}m{text}\x1b[0m"

    def _clear_line(self) -> None:
        if self.is_tty:
            self.stream.write("\r\x1b[2K")

    def progress(
        self,
        label: str,
        done: int,
        total: int,
        *,
        elapsed: float,
        extra: str = "",
        force: bool = False,
    ) -> None:
        if not self.is_tty or total <= 0:
            return
        now = time.monotonic()
        if not force and (now - self._last_draw) < 0.06:
            return
        self._last_draw = now
        frame = self._frames[self._frame_idx % len(self._frames)]
        self._frame_idx += 1
        frac = min(1.0, done / total)
        width = 20
        filled = int(frac * width)
        bar = self._full * filled + self._empty * (width - filled)
        pct = int(frac * 100)
        suffix = f"  {self._c('2', extra)}" if extra else ""
        line = (
            f"\r\x1b[2K  {self._c('36', frame)} {label} "
            f"[{bar}] {pct:3d}% ({done:,}/{total:,}) "
            f"{self._c('2', f'{elapsed:.1f}s')}{suffix}"
        )
        self.stream.write(line)
        self.stream.flush()

    def clear_progress(self) -> None:
        if self.is_tty:
            self._clear_line()
            self.stream.flush()

    def spinner_run(self, label: str, fn: Callable[[], Any]) -> Any:
        if not self.is_tty:
            return fn()
        result: dict[str, Any] = {}
        err: dict[str, BaseException] = {}
        done = threading.Event()
        t0 = time.perf_counter()

        def _worker() -> None:
            try:
                result["value"] = fn()
            except BaseException as exc:
                err["exc"] = exc
            finally:
                done.set()

        th = threading.Thread(target=_worker, daemon=True)
        th.start()
        idx = 0
        while not done.wait(0.08):
            frame = self._frames[idx % len(self._frames)]
            idx += 1
            elapsed = time.perf_counter() - t0
            self.stream.write(
                f"\r\x1b[2K  {self._c('36', frame)} {label} {self._c('2', f'{elapsed:.1f}s')}"
            )
            self.stream.flush()
        th.join()
        self.clear_progress()
        if "exc" in err:
            raise err["exc"]
        return result.get("value")

    def done(self, msg: str, *, elapsed: float | None = None, detail: str = "") -> None:
        self.clear_progress()
        parts = [f"  {self._c('32', self._ok)} {msg}"]
        if detail:
            parts.append(self._c("2", detail))
        if elapsed is not None:
            parts.append(self._c("2", f"({elapsed:.2f}s)"))
        print("  ".join(parts), file=self.stream, flush=True)

    def warn(self, msg: str) -> None:
        self.clear_progress()
        print(f"  {self._c('33', self._warn)} {msg}", file=self.stream, flush=True)

    def fail(self, msg: str) -> None:
        self.clear_progress()
        print(f"  {self._c('31', self._err)} {msg}", file=self.stream, flush=True)


def _same_filesystem(a: Path, b: Path) -> bool:
    try:
        pa = a
        while not pa.exists() and pa.parent != pa:
            pa = pa.parent
        pb = b
        while not pb.exists() and pb.parent != pb:
            pb = pb.parent
        return os.stat(pa).st_dev == os.stat(pb).st_dev
    except OSError:
        return False


def _link_or_copy(src: Path, dst: Path, *, prefer_link: bool) -> bool:
    """Hardlink when possible (zero-copy, instant), otherwise copy bytes. Returns True if linked."""
    if prefer_link:
        try:
            if dst.exists():
                dst.unlink()
            os.link(src, dst)
            return True
        except OSError:
            pass
    shutil.copy2(src, dst)
    return False


def _rename_with_retry(
    src: Path,
    dst: Path,
    *,
    retries: int = 10,
    ui: _ProgressUI | None = None,
) -> None:
    """Same-volume rename with retry for transient Windows Defender / Indexer locks.

    Never falls back to shutil.move()'s silent single-threaded copytree+rmtree on 15k files.
    """
    last_exc: OSError | None = None
    for attempt in range(retries):
        try:
            os.rename(str(src), str(dst))
            return
        except OSError as exc:
            last_exc = exc
            if attempt == 0 and ui is not None:
                ui.warn(f"Waiting for file lock releasing '{src.name}' ({exc.strerror or exc})...")
            time.sleep(0.25 * (attempt + 1))
    raise RuntimeError(
        f"Could not move '{src}' -> '{dst}' after {retries} attempts (file locked?): {last_exc}"
    ) from last_exc


def _copy_entry(
    src: Path,
    dst: Path,
    *,
    prefer_link: bool = True,
    ui: _ProgressUI | None = None,
    label: str = "Staging",
) -> tuple[int, str]:
    """Stage a single file or directory tree. Returns `(file_count, method)`."""
    if not src.is_dir():
        dst.parent.mkdir(parents=True, exist_ok=True)
        # On Windows, copy tiny single files directly; on POSIX hardlink when allowed.
        linked = _link_or_copy(src, dst, prefer_link=(prefer_link and os.name != "nt"))
        return 1, ("hardlink" if linked else "copy")

    # On Windows, measured benchmarks show multi-threaded robocopy /MT:32 (~8s for 15.4k files)
    # beats Python os.link (~42s) under NTFS + Defender, so prefer robocopy there.
    if os.name == "nt":
        robocopy = shutil.which("robocopy")
        if robocopy:
            dst.mkdir(parents=True, exist_ok=True)

            def _run_robocopy() -> subprocess.CompletedProcess[str]:
                return subprocess.run(
                    [
                        robocopy,
                        str(src),
                        str(dst),
                        "/E",
                        "/MT:32",
                        "/R:1",
                        "/W:1",
                        "/NFL",
                        "/NDL",
                        "/NJH",
                        "/NJS",
                        "/NP",
                    ],
                    capture_output=True,
                    text=True,
                    check=False,
                )

            if ui is not None:
                res = ui.spinner_run(f"{label} (robocopy /MT:32)", _run_robocopy)
            else:
                res = _run_robocopy()
            if res.returncode < 8:
                return 0, "robocopy /MT:32"
            raise RuntimeError(
                f"robocopy failed (exit {res.returncode}) copying '{src}' -> '{dst}': "
                f"{(res.stderr or res.stdout).strip()}"
            )

    can_hardlink = prefer_link and _same_filesystem(src, dst)

    # POSIX same-filesystem hardlink (uv-style, sub-second) OR portable parallel copy with live progress bar.
    pairs: list[tuple[Path, Path]] = []
    dirs: list[Path] = [dst]
    for root, dirnames, filenames in os.walk(src):
        rel = Path(root).relative_to(src)
        target_root = dst / rel
        for d in dirnames:
            dirs.append(target_root / d)
        for fname in filenames:
            pairs.append((Path(root) / fname, target_root / fname))
    for d in dirs:
        d.mkdir(parents=True, exist_ok=True)

    total = len(pairs)
    if total == 0:
        return 0, ("hardlink" if can_hardlink else "copy")

    method = "hardlink" if can_hardlink else "copy"
    workers = min(16, max(4, (os.cpu_count() or 4) * 2))
    done_count = 0
    linked_count = 0
    lock = threading.Lock()
    t0 = time.perf_counter()

    def _work(item: tuple[Path, Path]) -> bool:
        return _link_or_copy(item[0], item[1], prefer_link=can_hardlink)

    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        futs = [pool.submit(_work, item) for item in pairs]
        for fut in concurrent.futures.as_completed(futs):
            was_linked = fut.result()
            with lock:
                done_count += 1
                if was_linked:
                    linked_count += 1
                if ui is not None:
                    ui.progress(
                        label,
                        done_count,
                        total,
                        elapsed=time.perf_counter() - t0,
                        extra=method,
                        force=(done_count == total),
                    )
    if ui is not None:
        ui.clear_progress()
    if can_hardlink and linked_count < total:
        method = f"hardlink+{total - linked_count} copy"
    return total, method


def _stage_and_swap(
    source_dir: Path,
    install_dir: Path,
    *,
    dry_run: bool,
    copy_mode: bool = False,
    log: _Logger,
    ui: _ProgressUI | None = None,
    report: InstallReport,
) -> tuple[Path | None, list[str]]:
    """Stage bundle into `.staging-<ts>` (hardlink-first like uv), validate, and swap into `install_dir`.

    Avoids PowerShell `Copy-Item app app` nesting bugs and returns (prev_dir, swapped_names)
    so the caller can roll back cleanly if startup/readiness fails.
    """
    present = [name for name in _BUNDLE_ENTRIES if (source_dir / name).exists()]
    if not present:
        raise RuntimeError(f"Source directory '{source_dir}' contains no Tester bundle files.")

    if source_dir.resolve() == install_dir.resolve():
        log.info(f"  Using in-place portable bundle: {install_dir}")
        return None, []

    prefer_link = not copy_mode and _same_filesystem(source_dir, install_dir)
    if dry_run:
        strategy = "hardlink (same drive)" if prefer_link else "copy (robocopy /MT:32)"
        log.info(f"  [DRY RUN] Stage & swap {present} from {source_dir} -> {install_dir} [{strategy}]")
        return None, present

    stamp = f"{int(time.time())}-{os.getpid()}"
    staging = install_dir / f".staging-{stamp}"
    prev_dir = install_dir / f".prev-{stamp}"
    install_dir.mkdir(parents=True, exist_ok=True)

    try:
        staging.mkdir(parents=True, exist_ok=True)
        for name in present:
            src = source_dir / name
            dst = staging / name
            t0 = time.perf_counter()
            if log.verbose:
                log.detail(f"  staging {name} ({_format_bytes(_path_size(src))})...")
            count, method = _copy_entry(
                src,
                dst,
                prefer_link=not copy_mode,
                ui=ui,
                label=f"Staging {name}",
            )
            elapsed = time.perf_counter() - t0
            detail = f"{count:,} files, {method}" if count else method
            if ui is not None:
                ui.done(f"Staged {name}", detail=detail, elapsed=elapsed)
            else:
                log.info(f"  Staged {name} ({detail}) in {elapsed:.2f}s")

        # Validate staged payload before touching the live install.
        if (staging / "app").is_dir() and not (staging / "app" / "dist" / "index.html").is_file():
            raise RuntimeError("Staged bundle is missing app/dist/index.html.")
        has_runtime = (
            (staging / "app" / "runtime" / "python.exe").is_file()
            or (staging / "app" / "runtime" / "bin" / "python3").is_file()
            or (staging / "app" / "wheel").is_dir()
            or (staging / "harsha.exe").is_file()
            or (staging / "tester.exe").is_file()
        )
        if not has_runtime:
            raise RuntimeError("Staged bundle is missing a Python runtime, wheel, or harsha.exe/tester.exe.")

        swapped: list[str] = []
        moved_prev = False
        try:
            t_swap = time.perf_counter()
            for name in present:
                live = install_dir / name
                staged = staging / name
                if live.exists():
                    prev_dir.mkdir(parents=True, exist_ok=True)
                    _rename_with_retry(live, prev_dir / name, ui=ui)
                    moved_prev = True
                _rename_with_retry(staged, live, ui=ui)
                swapped.append(name)
            if ui is not None:
                ui.done(
                    f"Swapped {len(swapped)} bundle entries into {install_dir}",
                    elapsed=time.perf_counter() - t_swap,
                )
        except Exception:
            _rollback_swap(install_dir, prev_dir if moved_prev else None, swapped, log=log)
            raise
        return (prev_dir if moved_prev else None), swapped
    finally:
        if staging.exists():
            with contextlib.suppress(OSError):
                _remove_path(staging)


def _rollback_swap(
    install_dir: Path,
    prev_dir: Path | None,
    swapped: list[str],
    *,
    log: _Logger,
) -> None:
    log.info("  Rolling back installation swap...")
    for name in reversed(swapped):
        live = install_dir / name
        with contextlib.suppress(OSError):
            _remove_path(live)
        if prev_dir is not None:
            saved = prev_dir / name
            if saved.exists():
                with contextlib.suppress(OSError):
                    shutil.move(str(saved), str(live))
    if prev_dir is not None and prev_dir.exists():
        with contextlib.suppress(OSError):
            _remove_path(prev_dir)


def _stop_existing_for_upgrade(
    *,
    task_name: str,
    install_dir: Path,
    data_dir: Path,
    mode: InstallMode,
    dry_run: bool,
    log: _Logger,
    report: InstallReport,
    runner: CommandRunner,
) -> None:
    if mode == "service":
        if os.name == "nt":
            q = _exec(
                ["schtasks", "/Query", "/TN", task_name],
                log=log,
                report=report,  # type: ignore[arg-type]
                dry_run=dry_run,
                runner=runner,
                allow_fail=True,
            )
            if q.returncode == 0:
                _exec(
                    [
                        "powershell",
                        "-NoProfile",
                        "-Command",
                        f"Stop-ScheduledTask -TaskName {_ps_quote(task_name)} -ErrorAction SilentlyContinue",
                    ],
                    log=log,
                    report=report,  # type: ignore[arg-type]
                    dry_run=dry_run,
                    runner=runner,
                    allow_fail=True,
                )
        else:
            unit = task_name if task_name.endswith(".service") else f"{task_name}.service"
            systemctl = shutil.which("systemctl")
            if systemctl:
                _exec(
                    [systemctl, "stop", unit],
                    log=log,
                    report=report,  # type: ignore[arg-type]
                    dry_run=dry_run,
                    runner=runner,
                    allow_fail=True,
                )

    # Stop stray processes locking install_dir/data_dir (excluding current PID & ancestors).
    try:
        import psutil
    except ImportError:
        return
    if dry_run:
        log.detail("  [DRY RUN] Would stop any active Tester processes locking install/data dir.")
        return

    skip = {os.getpid()}
    with contextlib.suppress(Exception):
        for p in psutil.Process(os.getpid()).parents():
            skip.add(p.pid)
    kernel_names = {
        "system",
        "system idle process",
        "registry",
        "memcompression",
        "secure system",
        "smss.exe",
        "csrss.exe",
    }
    install_norm = os.path.normcase(str(install_dir.resolve())).rstrip("\\/") + os.sep
    data_norm = os.path.normcase(str(data_dir.resolve())).rstrip("\\/")
    targets = []
    for proc in psutil.process_iter(["pid", "name", "exe", "cmdline"]):
        if proc.pid in skip or proc.pid <= 4:
            continue
        try:
            name = proc.info.get("name") or ""
            if name.lower() in kernel_names:
                continue
            exe = proc.info.get("exe") or ""
            # Only trust real absolute paths — Windows kernel pseudo-processes (e.g. PID 148 "Registry")
            # return bare names that os.path.abspath() would falsely resolve under cwd/install_dir.
            exe_norm = os.path.normcase(os.path.normpath(exe)) if os.path.isabs(exe) else ""
            cmd_str = " ".join(str(a) for a in (proc.info.get("cmdline") or []) if a)
            cmd_norm = os.path.normcase(cmd_str)
            if (
                (exe_norm and exe_norm.startswith(install_norm))
                or (install_norm.rstrip(os.sep) in cmd_norm)
                or (data_norm in cmd_norm and ("server.cli" in cmd_norm or "granian" in cmd_norm))
            ):
                targets.append(proc)
        except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess, OSError):
            continue
    signaled = []
    for proc in targets:
        log.info(f"  Stopping running process PID {proc.pid} ({proc.name()})")
        try:
            proc.terminate()
            signaled.append(proc)
        except psutil.NoSuchProcess:
            continue
        except psutil.Error as exc:
            report.warnings.append(f"Could not terminate PID {proc.pid}: {exc}")
    if signaled:
        alive = []
        for proc in signaled:
            try:
                proc.wait(timeout=5)
            except psutil.TimeoutExpired:
                alive.append(proc)
            except psutil.Error as exc:
                if not isinstance(exc, psutil.NoSuchProcess):
                    report.warnings.append(f"Could not wait for PID {proc.pid}: {exc}")
        for proc in alive:
            with contextlib.suppress(psutil.Error):
                proc.kill()
        for proc in alive:
            with contextlib.suppress(psutil.Error):
                proc.wait(timeout=3)


def _write_windows_helpers(
    install_dir: Path,
    data_dir: Path,
    key_path: Path,
    *,
    host: str,
    port: int,
    origin: str,
    dry_run: bool,
    log: _Logger,
) -> Path:
    runner_script = install_dir / "run-server.ps1"
    admin_script = install_dir / "setup-admin.ps1"
    # Do NOT pass --host/--port so <data_dir>\tester.toml is the single source of truth after install.
    runner_text = f"""$env:TESTER_DATA_DIR = "{data_dir}"
$env:TESTER_DATA_KEY_FILE = "{key_path}"
$env:PYTHONUNBUFFERED = "1"
Set-Location "{install_dir}"
if (Test-Path "{install_dir}\\harsha.exe") {{
    & "{install_dir}\\harsha.exe" serve --dir "{data_dir}" *>> "{data_dir}\\logs\\server.log"
}} elseif (Test-Path "{install_dir}\\tester.exe") {{
    & "{install_dir}\\tester.exe" serve --dir "{data_dir}" *>> "{data_dir}\\logs\\server.log"
}} else {{
    $env:TESTER_STATIC_DIR = "{install_dir}\\app\\dist"
    & "{install_dir}\\app\\runtime\\python.exe" -m server.cli serve --dir "{data_dir}" *>> "{data_dir}\\logs\\server.log"
}}
"""
    admin_text = f"""$env:TESTER_DATA_DIR = "{data_dir}"
$env:TESTER_DATA_KEY_FILE = "{key_path}"
$port = {port}
$cfgPath = "{data_dir}\\tester.toml"
if (Test-Path $cfgPath) {{
    $cfgText = Get-Content $cfgPath -Raw
    if ($cfgText -match '(?m)^port\\s*=\\s*(\\d+)') {{ $port = [int]$matches[1] }}
}}
if (Test-Path "{install_dir}\\harsha.exe") {{
    & "{install_dir}\\harsha.exe" setup --dir "{data_dir}"
}} elseif (Test-Path "{install_dir}\\tester.exe") {{
    & "{install_dir}\\tester.exe" setup --dir "{data_dir}"
}} else {{
    & "{install_dir}\\app\\runtime\\python.exe" -m server.cli setup --dir "{data_dir}"
}}
Write-Host "`nOpen locally on this server: http://127.0.0.1:$port/setup (or http://localhost:$port/setup)" -ForegroundColor Green
Write-Host "Remote server? Forward the port via SSH: ssh -L $port`:127.0.0.1:$port <user>@<server>" -ForegroundColor Yellow
"""
    if dry_run:
        log.info(f"  [DRY RUN] Would write {runner_script} and {admin_script}")
        return runner_script
    runner_script.write_text(runner_text, encoding="utf-8")
    admin_script.write_text(admin_text, encoding="utf-8")
    return runner_script


def _configure_windows_firewall(
    port: int,
    *,
    dry_run: bool,
    log: _Logger,
    report: InstallReport,
    runner: CommandRunner,
) -> str:
    rule_name = f"{FIREWALL_RULE_PREFIX}{port})"
    # Remove any stale Tester rule on old ports before creating the current rule.
    ps_script = (
        f"Get-NetFirewallRule -DisplayName {_ps_quote(FIREWALL_RULE_PREFIX + '*)')} "
        "-ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue; "
        f"New-NetFirewallRule -DisplayName {_ps_quote(rule_name)} "
        f"-Direction Inbound -LocalPort {port} -Protocol TCP -Action Allow | Out-Null"
    )
    res = _exec(
        ["powershell", "-NoProfile", "-Command", ps_script],
        log=log,
        report=report,  # type: ignore[arg-type]
        dry_run=dry_run,
        runner=runner,
        allow_fail=True,
    )
    if res.returncode == 0:
        report.firewall_rule = rule_name
        log.info(f"  Configured firewall rule: {rule_name}")
    else:
        report.warnings.append(f"Firewall rule setup failed: {res.stderr or res.stdout}")
    return rule_name


def _register_windows_task(
    task_name: str,
    runner_script: Path,
    *,
    start: bool,
    dry_run: bool,
    log: _Logger,
    report: InstallReport,
    runner: CommandRunner,
) -> bool:
    ps_arg = f'-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{runner_script}"'
    ps_script = (
        f"Unregister-ScheduledTask -TaskName {_ps_quote(task_name)} -Confirm:$false -ErrorAction SilentlyContinue; "
        f"$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument {_ps_quote(ps_arg)}; "
        "$trigger = New-ScheduledTaskTrigger -AtStartup; "
        "$principal = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\\SYSTEM' -LogonType ServiceAccount -RunLevel Highest; "
        "$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries "
        "-StartWhenAvailable -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) "
        "-ExecutionTimeLimit (New-TimeSpan -Days 0); "
        f"Register-ScheduledTask -TaskName {_ps_quote(task_name)} -Action $action -Trigger $trigger "
        "-Principal $principal -Settings $settings -Description 'Tester Standalone Web & MCP Application Server' -Force | Out-Null"
    )
    if start:
        ps_script += f"; Start-ScheduledTask -TaskName {_ps_quote(task_name)}"
    res = _exec(
        ["powershell", "-NoProfile", "-Command", ps_script],
        log=log,
        report=report,  # type: ignore[arg-type]
        dry_run=dry_run,
        runner=runner,
    )
    if res.returncode == 0:
        report.service_registered = f"scheduled-task:{task_name}"
        log.info(f"  Registered Windows scheduled task: {task_name}")
        return True
    report.errors.append(f"Failed to register scheduled task '{task_name}': {res.stderr or res.stdout}")
    return False


def _register_linux_systemd(
    unit_name: str,
    install_dir: Path,
    data_dir: Path,
    key_path: Path,
    *,
    host: str,
    port: int,
    start: bool,
    dry_run: bool,
    log: _Logger,
    report: InstallReport,
    runner: CommandRunner,
) -> bool:
    unit = unit_name if unit_name.endswith(".service") else f"{unit_name}.service"
    unit_path = Path("/etc/systemd/system") / unit
    py_exe = install_dir / "app" / "runtime" / "bin" / "python3"
    if not py_exe.is_file():
        py_exe = install_dir / ".venv" / "bin" / "python"
    unit_text = (
        "[Unit]\n"
        "Description=Tester Application Server\n"
        "After=network.target\n\n"
        "[Service]\n"
        "Type=simple\n"
        f"WorkingDirectory={install_dir}\n"
        f'Environment="TESTER_DATA_DIR={data_dir}"\n'
        f'Environment="TESTER_DATA_KEY_FILE={key_path}"\n'
        f'Environment="TESTER_STATIC_DIR={install_dir / "app" / "dist"}"\n'
        'Environment="PYTHONUNBUFFERED=1"\n'
        f"ExecStart={py_exe} -m server.cli serve --dir {data_dir}\n"
        "Restart=on-failure\n"
        "RestartSec=3\n\n"
        "[Install]\n"
        "WantedBy=multi-user.target\n"
    )
    if dry_run:
        log.info(f"  [DRY RUN] Would write {unit_path} and run systemctl daemon-reload / enable")
        report.service_registered = f"systemd:{unit}"
        return True
    try:
        unit_path.write_text(unit_text, encoding="utf-8")
    except OSError as exc:
        report.errors.append(f"Failed to write {unit_path}: {exc}")
        return False
    _exec(["systemctl", "daemon-reload"], log=log, report=report, dry_run=dry_run, runner=runner)  # type: ignore[arg-type]
    en_cmd = ["systemctl", "enable", "--now" if start else unit]
    if start:
        en_cmd.append(unit)
    res = _exec(en_cmd, log=log, report=report, dry_run=dry_run, runner=runner)  # type: ignore[arg-type]
    if res.returncode == 0:
        report.service_registered = f"systemd:{unit}"
        return True
    report.errors.append(f"Failed to enable {unit}: {res.stderr or res.stdout}")
    return False


def _gather_options_interactive(
    opts: UninstallOrInstallOpts,
    *,
    source_dir: Path,
    log: _Logger,
    ask: PromptFn,
    is_tty: bool,
) -> tuple[InstallMode, Path, Path, str, int, str, str, str, bool, bool, Path | None, Path | None, bool]:
    """Resolve install parameters interactively when TTY and flags are omitted."""
    interactive = is_tty and not opts.yes and not opts.dry_run

    def _ask_str(label: str, default: str, override: str | None) -> str:
        if override is not None:
            return override
        if not interactive:
            return default
        raw = ask(f"{label} [{default}]: ").strip()
        return raw or default

    def _ask_bool(label: str, default: bool, override: bool | None) -> bool:
        if override is not None:
            return override
        if not interactive:
            return default
        hint = "Y/n" if default else "y/N"
        raw = ask(f"{label} [{hint}]: ").strip().lower()
        if not raw:
            return default
        return raw in ("y", "yes")

    # Mode
    mode: InstallMode
    if opts.mode is not None:
        mode = opts.mode
    elif interactive:
        log.info("Select installation mode:")
        log.info("  [1] Persistent service (Task Scheduler / systemd + optional firewall) [Admin]")
        log.info("  [2] Portable folder only (no service, no firewall, no Admin required)")
        choice = ask("Mode [1-2] (default: 1): ").strip() or "1"
        mode = "portable" if choice == "2" else "service"
    else:
        mode = "service"

    default_install = source_dir if mode == "portable" else _default_install_dir_for_os()
    install_dir = (
        opts.install_dir.resolve()
        if opts.install_dir is not None
        else Path(_ask_str("Install directory", str(default_install), None)).expanduser().resolve()
    )
    default_data = (install_dir / "data") if mode == "portable" else _default_data_dir_for_os()
    data_dir = (
        opts.data_dir.resolve()
        if opts.data_dir is not None
        else Path(_ask_str("Data directory", str(default_data), None)).expanduser().resolve()
    )

    attach_db = opts.attach_db.expanduser().resolve() if opts.attach_db is not None else None
    attach_key_file = (
        opts.attach_key_file.expanduser().resolve()
        if opts.attach_key_file is not None
        else None
    )
    keep_attach_key = opts.keep_attach_key

    # If chosen DataDir has no DB yet, offer attaching a standalone DB or switching to an existing DataDir.
    if interactive and attach_db is None and not (data_dir / "tester.sqlite3").is_file():
        log.info(f"No existing database found in {data_dir}.")
        log.info("  [1] Start fresh (create new database on first run)")
        log.info("  [2] Attach an existing tester.sqlite3 file")
        log.info("  [3] Point to a different existing data directory")
        init_choice = ask("Database setup [1-3] (default: 1): ").strip() or "1"
        if init_choice == "2":
            raw_db = ask("Existing tester.sqlite3 path: ").strip()
            if not raw_db:
                raise ValueError("Database path cannot be empty when attaching.")
            attach_db = Path(raw_db).expanduser().resolve()
            raw_key = ask(
                "Key file path (raw data-key or .testerkey; blank to auto-detect): "
            ).strip()
            if raw_key:
                attach_key_file = Path(raw_key).expanduser().resolve()
            keep_attach_key = _ask_bool(
                "Keep source key instead of re-keying into the target key?",
                False,
                None,
            )
        elif init_choice == "3":
            raw_dir = ask("Existing data directory path: ").strip()
            if raw_dir:
                data_dir = Path(raw_dir).expanduser().resolve()

    existing_cfg = None
    existing_toml = data_dir / "tester.toml"
    if existing_toml.is_file():
        with contextlib.suppress(Exception):
            existing_cfg = load_settings(existing_toml)

    default_host = existing_cfg.host if existing_cfg is not None else "0.0.0.0"
    default_port = str(existing_cfg.port) if existing_cfg is not None else "8787"
    bind_host = _ask_str("Bind host (127.0.0.1 for local, 0.0.0.0 for LAN)", default_host, opts.host)
    port_raw = _ask_str("TCP port", default_port, str(opts.port) if opts.port is not None else None)
    try:
        port = int(port_raw)
        if not (1 <= port <= 65535):
            raise ValueError
    except ValueError as exc:
        raise ValueError(f"Invalid TCP port '{port_raw}'. Must be 1-65535.") from exc

    if (
        existing_cfg is not None
        and existing_cfg.host == bind_host
        and existing_cfg.port == port
        and existing_cfg.origin
    ):
        default_origin = existing_cfg.origin
    else:
        default_origin = f"http://{_url_host_for(bind_host)}:{port}"
    origin = _ask_str("Primary HTTP origin", default_origin, opts.origin)
    default_totp = existing_cfg.resolved_totp_mode if existing_cfg is not None else "all"
    totp_raw = _ask_str("TOTP mode (all/admin/off)", default_totp, opts.totp_mode)
    totp_mode = normalize_totp_mode(totp_raw)

    default_task = DEFAULT_WINDOWS_TASK if os.name == "nt" else DEFAULT_LINUX_UNIT
    task_name = _ask_str("Task / service name", default_task, opts.task_name) if mode == "service" else default_task
    firewall = (
        _ask_bool(f"Create Windows Firewall rule for TCP port {port}?", True, opts.firewall)
        if (os.name == "nt" and mode == "service")
        else False
    )
    backup_db = opts.backup_db
    db_path = data_dir / "tester.sqlite3"
    if not backup_db and interactive and db_path.is_file():
        backup_db = _ask_bool(
            f"Existing database found at {db_path}. Take a WAL-safe backup first?",
            True,
            None,
        )

    return (
        mode,
        install_dir,
        data_dir,
        bind_host,
        port,
        origin,
        totp_mode,
        task_name,
        firewall,
        backup_db,
        attach_db,
        attach_key_file,
        keep_attach_key,
    )


UninstallOrInstallOpts = InstallOptions


def read_install_manifest(install_dir: Path) -> dict[str, object] | None:
    path = install_dir / MANIFEST_FILENAME
    if not path.is_file():
        return None
    try:
        raw = json.loads(path.read_text(encoding="utf-8-sig"))
        return raw if isinstance(raw, dict) else None
    except Exception:
        return None


def _write_install_manifest(
    install_dir: Path,
    *,
    mode: InstallMode,
    data_dir: Path,
    key_file: Path,
    host: str,
    port: int,
    origin: str,
    task_name: str,
    firewall_rule: str | None,
    version: str,
    dry_run: bool,
    log: _Logger,
) -> Path:
    manifest_path = install_dir / MANIFEST_FILENAME
    payload = {
        "manifest_version": MANIFEST_VERSION,
        "mode": mode,
        "version": version,
        "install_dir": str(install_dir),
        "data_dir": str(data_dir),
        "key_file": str(key_file),
        "host": host,
        "port": port,
        "origin": origin,
        "task_name": task_name if mode == "service" else None,
        "service_name": task_name if mode == "service" else None,
        "firewall_rule": firewall_rule,
        "installed_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    if dry_run:
        log.info(f"  [DRY RUN] Would write {manifest_path}")
        return manifest_path
    manifest_path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    log.info(f"  Wrote install manifest: {manifest_path}")
    return manifest_path


def _resolve_attach_key(
    attach_db: Path,
    attach_key_file: Path | None,
    *,
    secret_prompt_fn: PromptFn,
    log: _Logger,
) -> bytes | None:
    key_file = attach_key_file
    if key_file is None:
        sibling = attach_db.parent / "data-key"
        if sibling.is_file():
            key_file = sibling
            log.info(f"  Auto-detected sibling key file: {key_file}")
    if key_file is None:
        return None
    raw = key_file.read_bytes()
    if len(raw) == 32:
        return raw
    pw = secret_prompt_fn("Source key file passphrase: ")
    return unwrap_data_key(raw, pw)


def run_install(
    opts: InstallOptions,
    *,
    runner: CommandRunner | None = None,
    prompt_fn: PromptFn | None = None,
    secret_prompt_fn: PromptFn | None = None,
    is_admin_fn: AdminChecker | None = None,
    port_checker: PortChecker | None = None,
    ready_checker: ReadyChecker | None = None,
    stream: TextIO | None = None,
    is_tty: bool | None = None,
) -> tuple[int, InstallReport]:
    out = stream or sys.stdout
    cmd_runner = runner or _default_runner
    ask = prompt_fn or input
    ask_secret = secret_prompt_fn or getpass.getpass
    check_admin = is_admin_fn or _default_is_admin
    check_port = port_checker or _default_port_available
    check_ready = ready_checker or _default_ready_checker
    tty = sys.stdin.isatty() if is_tty is None else is_tty
    log = _Logger(verbose=opts.verbose, stream=out)
    ui = _ProgressUI(out)
    t_install_start = time.perf_counter()
    report = InstallReport()

    source_dir = (opts.source_dir.resolve() if opts.source_dir else _detect_source_dir())
    if source_dir is None or not source_dir.is_dir():
        msg = "Could not detect the extracted Tester bundle directory. Pass --source-dir <path>."
        report.errors.append(msg)
        log.info(f"ERROR: {msg}")
        return 1, report

    try:
        (
            mode,
            install_dir,
            data_dir,
            bind_host,
            port,
            origin,
            totp_mode,
            task_name,
            firewall,
            backup_db,
            attach_db,
            attach_key_file,
            keep_attach_key,
        ) = _gather_options_interactive(opts, source_dir=source_dir, log=log, ask=ask, is_tty=tty)
    except ValueError as exc:
        report.errors.append(str(exc))
        log.info(f"ERROR: {exc}")
        return 1, report

    report.mode = mode
    report.install_dir = install_dir
    report.data_dir = data_dir
    version = _read_bundle_version(source_dir)

    log.info("==========================================================")
    log.info(f"  Tester Installer v{version} ({mode})" + (" [DRY RUN]" if opts.dry_run else ""))
    log.info("==========================================================")
    log.info(f"  Source bundle:     {source_dir}")
    log.info(f"  Install directory: {install_dir}")
    log.info(f"  Data directory:    {data_dir}")
    log.info(f"  Listen address:    {bind_host}:{port} ({origin})")
    log.info(f"  TOTP mode:         {totp_mode}")
    if mode == "service":
        log.info(f"  Task/service:      {task_name}")

    # Preflight checks
    log.info("[1/7] Running preflight checks...")
    if _is_source_repo(install_dir):
        msg = f"Refusing to install over source repository '{install_dir}'."
        report.errors.append(msg)
        log.info(f"  ERROR: {msg}")
        return 1, report
    if mode == "service" and not opts.dry_run and not check_admin():
        msg = "Service installation requires Administrator / root privileges. Re-run elevated or choose --mode portable."
        report.errors.append(msg)
        log.info(f"  ERROR: {msg}")
        return 1, report

    # Skip full 15,000-file walk on dry-run; check conservative minimum free space without
    # re-walking the entire tree twice on Windows.
    needed_bytes = 900 * 1024 * 1024
    ok_disk, free_bytes = _check_disk_space(install_dir, needed_bytes)
    if free_bytes >= 0:
        log.detail(
            f"  Disk check: free={_format_bytes(free_bytes)}, recommended={_format_bytes(needed_bytes)}"
        )
    if not ok_disk and not opts.dry_run:
        msg = f"Insufficient disk space at '{install_dir}': {_format_bytes(free_bytes)} free, need ~{_format_bytes(needed_bytes)}."
        report.errors.append(msg)
        log.info(f"  ERROR: {msg}")
        return 1, report
    if not opts.dry_run and not _check_writable(install_dir):
        msg = f"Install directory is not writable: {install_dir}"
        report.errors.append(msg)
        log.info(f"  ERROR: {msg}")
        return 1, report

    # Stop existing service/processes before staging swap & port check.
    log.info("[2/7] Stopping any existing Tester instance...")
    _stop_existing_for_upgrade(
        task_name=task_name,
        install_dir=install_dir,
        data_dir=data_dir,
        mode=mode,
        dry_run=opts.dry_run,
        log=log,
        report=report,
        runner=cmd_runner,
    )

    if not opts.dry_run and not check_port(bind_host, port):
        msg = f"TCP port {port} on {bind_host} is already in use by another process. Choose a free --port."
        report.errors.append(msg)
        log.info(f"  ERROR: {msg}")
        return 1, report
    log.detail(f"  Port {bind_host}:{port} is available.")

    # Optional DB backup before touching data/install
    db_path = data_dir / "tester.sqlite3"
    key_path = data_dir / "data-key"
    if backup_db and db_path.is_file():
        stamp = time.strftime("%Y%m%d-%H%M%S")
        backup_dest = data_dir / "backups" / f"pre-install-{stamp}.sqlite3"
        if opts.dry_run:
            log.info(f"  [DRY RUN] Would back up {db_path} -> {backup_dest}")
        else:
            log.info(f"  Backing up existing database -> {backup_dest}")
            saved = snapshot_database(db_path, backup_dest)
            report.backup_path = saved
            if key_path.is_file():
                key_bak = saved.with_name(f"data-key-{stamp}")
                shutil.copy2(key_path, key_bak)
                if os.name != "nt":
                    with contextlib.suppress(OSError):
                        os.chmod(key_bak, 0o600)

    # Atomic staging & swap
    log.info("[3/7] Staging and installing application files...")
    try:
        prev_dir, swapped = _stage_and_swap(
            source_dir,
            install_dir,
            dry_run=opts.dry_run,
            copy_mode=opts.copy_mode,
            log=log,
            ui=ui,
            report=report,
        )
    except Exception as exc:
        report.errors.append(f"File staging/swap failed: {exc}")
        ui.fail(f"Staging failed: {exc}")
        return 1, report

    # Directories, key, optional DB attach, ACLs, config
    log.info("[4/7] Configuring data directory, vault key, ACLs, and tester.toml...")
    if not opts.dry_run:
        for sub in (data_dir, data_dir / "logs", data_dir / "workbooks"):
            sub.mkdir(parents=True, exist_ok=True)
    _write_key_file(key_path, dry_run=opts.dry_run, log=log)
    report.key_file = key_path

    if attach_db is not None:
        if opts.dry_run:
            log.info(f"  [DRY RUN] Would attach database {attach_db} -> {db_path}")
        else:
            prev_key_env = os.environ.get("TESTER_DATA_KEY_FILE")
            prev_data_env = os.environ.get("TESTER_DATA_DIR")
            prev_harsha_env = os.environ.get("HARSHA_DATA_DIR")
            os.environ["TESTER_DATA_KEY_FILE"] = str(key_path)
            os.environ["TESTER_DATA_DIR"] = str(data_dir)
            os.environ["HARSHA_DATA_DIR"] = str(data_dir)
            try:
                src_key = _resolve_attach_key(
                    attach_db,
                    attach_key_file,
                    secret_prompt_fn=ask_secret,
                    log=log,
                )
                res = attach_database(
                    attach_db,
                    target_db_path=db_path,
                    source_key=src_key,
                    rekey=not keep_attach_key,
                    force=True,
                )
                report.attached_db = res.target_db_path
                if res.backup_path is not None:
                    report.backup_path = res.backup_path
                log.info(
                    f"  Attached database: {attach_db} -> {res.target_db_path} "
                    f"(migrations={res.migrations_applied}, rekeyed={res.rekeyed})"
                )
            except (TesterError, OSError, ValueError) as exc:
                msg = f"Failed to attach database '{attach_db}': {exc}"
                report.errors.append(msg)
                log.info(f"  ERROR: {msg}")
                if swapped:
                    _rollback_swap(install_dir, prev_dir, swapped, log=log)
                    report.rolled_back = True
                return 1, report
            finally:
                for k, prev in (
                    ("TESTER_DATA_KEY_FILE", prev_key_env),
                    ("TESTER_DATA_DIR", prev_data_env),
                    ("HARSHA_DATA_DIR", prev_harsha_env),
                ):
                    if prev is None:
                        os.environ.pop(k, None)
                    else:
                        os.environ[k] = prev

    _harden_acls(
        data_dir,
        key_path,
        mode=mode,
        dry_run=opts.dry_run,
        log=log,
        report=report,
        runner=cmd_runner,
    )

    config_path = data_dir / "tester.toml"
    report.config_file = config_path
    if config_path.is_file():
        try:
            existing_settings = load_settings(config_path)
        except Exception as exc:
            msg = f"Existing configuration is invalid and cannot be loaded: {exc}"
            report.errors.append(msg)
            log.info(f"  ERROR: {msg}")
            if swapped:
                _rollback_swap(install_dir, prev_dir, swapped, log=log)
                report.rolled_back = True
            return 1, report

        explicit_override = any(
            v is not None for v in (opts.host, opts.port, opts.origin, opts.totp_mode)
        )
        changed = (
            existing_settings.host != bind_host
            or existing_settings.port != port
            or existing_settings.origin != origin
            or existing_settings.resolved_totp_mode != totp_mode
        )
        if explicit_override and changed:
            raw_existing = config_path.read_text(encoding="utf-8")
            updated_text = _render_toml(
                raw_existing,
                host=bind_host,
                port=port,
                origin=origin,
                totp_mode=totp_mode,
            )
            if opts.dry_run:
                log.info(
                    f"  [DRY RUN] Would update {config_path} "
                    f"(host={bind_host}, port={port}, origin={origin}, totp_mode={totp_mode})"
                )
            else:
                config_path.write_text(updated_text, encoding="utf-8")
                log.info(
                    f"  Updated configuration: {config_path} "
                    f"(host={bind_host}, port={port}, origin={origin}, totp_mode={totp_mode})"
                )
        else:
            log.info(f"  Existing configuration retained: {config_path}")
            if not explicit_override:
                bind_host = existing_settings.host
                port = existing_settings.port
                origin = existing_settings.origin
                totp_mode = existing_settings.resolved_totp_mode
    else:
        tmpl_file = install_dir / "config" / "tester.toml.template"
        tmpl_text = (
            tmpl_file.read_text(encoding="utf-8")
            if tmpl_file.is_file()
            else _default_toml_template()
        )
        rendered = _render_toml(tmpl_text, host=bind_host, port=port, origin=origin, totp_mode=totp_mode)
        if opts.dry_run:
            log.info(f"  [DRY RUN] Would write {config_path}")
        else:
            config_path.write_text(rendered, encoding="utf-8")
            log.info(f"  Created configuration: {config_path}")

    # Firewall + service registration
    firewall_rule: str | None = None
    if mode == "service":
        log.info("[5/7] Configuring firewall and background service...")
        if os.name == "nt":
            if firewall:
                firewall_rule = _configure_windows_firewall(
                    port, dry_run=opts.dry_run, log=log, report=report, runner=cmd_runner
                )
            runner_script = _write_windows_helpers(
                install_dir,
                data_dir,
                key_path,
                host=bind_host,
                port=port,
                origin=origin,
                dry_run=opts.dry_run,
                log=log,
            )
            ok_svc = _register_windows_task(
                task_name,
                runner_script,
                start=not opts.skip_start,
                dry_run=opts.dry_run,
                log=log,
                report=report,
                runner=cmd_runner,
            )
        else:
            ok_svc = _register_linux_systemd(
                task_name,
                install_dir,
                data_dir,
                key_path,
                host=bind_host,
                port=port,
                start=not opts.skip_start,
                dry_run=opts.dry_run,
                log=log,
                report=report,
                runner=cmd_runner,
            )
        if not ok_svc:
            if swapped:
                _rollback_swap(install_dir, prev_dir, swapped, log=log)
                report.rolled_back = True
            return 1, report
    else:
        log.info("[5/7] Portable mode: skipping service registration and firewall changes.")

    # Readiness verification + rollback on failure
    if mode == "service" and not opts.skip_start:
        log.info("[6/7] Verifying server readiness (/api/ready)...")
        ready_url = f"http://{_probe_host_for(bind_host)}:{port}/api/ready"
        t_ready = time.perf_counter()
        if opts.dry_run:
            log.info(f"  [DRY RUN] Would poll {ready_url} (timeout={opts.ready_timeout:.0f}s)")
            report.healthy = True
        elif ui.spinner_run(
            f"Waiting for {ready_url}",
            lambda: check_ready(ready_url, opts.ready_timeout, log),
        ):
            report.healthy = True
            ui.done(f"Server is healthy: {ready_url}", elapsed=time.perf_counter() - t_ready)
        else:
            tail = _tail_file(data_dir / "logs" / "server.log", lines=30)
            msg = f"Server did not become ready at {ready_url} within {opts.ready_timeout:.0f}s."
            report.errors.append(msg)
            ui.fail(msg)
            if tail:
                log.info("  Last lines of server.log:\n" + tail)
            if swapped and prev_dir is not None:
                _rollback_swap(install_dir, prev_dir, swapped, log=log)
                report.rolled_back = True
            return 1, report
    else:
        log.info("[6/7] Readiness check skipped.")

    # Write manifest and remove old backup swap dir
    log.info("[7/7] Writing install manifest and cleaning staging artifacts...")
    manifest_path = _write_install_manifest(
        install_dir,
        mode=mode,
        data_dir=data_dir,
        key_file=key_path,
        host=bind_host,
        port=port,
        origin=origin,
        task_name=task_name,
        firewall_rule=firewall_rule,
        version=version,
        dry_run=opts.dry_run,
        log=log,
    )
    report.manifest_file = manifest_path
    if prev_dir is not None and prev_dir.exists() and not opts.dry_run:
        with contextlib.suppress(OSError):
            _remove_path(prev_dir)

    log.info("")
    total_elapsed = time.perf_counter() - t_install_start
    cli_exe = install_dir / ("harsha.exe" if os.name == "nt" else "harsha")
    if not cli_exe.exists():
        cli_exe = install_dir / ("tester.exe" if os.name == "nt" else "tester")
    if opts.dry_run:
        log.info(f"Dry run complete in {total_elapsed:.2f}s. No changes were made.")
    elif mode == "portable":
        ui.done(f"Portable installation ready in {total_elapsed:.2f}s")
        log.info(f"  Start server: {cli_exe} serve")
        log.info(f"  Setup admin:  {cli_exe} setup")
        log.info(f"  Setup URL:    http://127.0.0.1:{port}/setup (loopback-only; SSH tunnel if remote)")
        log.info(f"  Doctor:       {cli_exe} doctor")
        log.info(f"  Uninstall:    {cli_exe} uninstall -v")
    else:
        ui.done(f"Installed Harsha v{version} in {total_elapsed:.2f}s")
        log.info(f"  URL:         {origin}")
        log.info(f"  Setup admin: {cli_exe} setup")
        log.info(f"  Setup URL:   http://127.0.0.1:{port}/setup (loopback-only; SSH tunnel if remote)")
        log.info(f"  Doctor:      {cli_exe} doctor")
        log.info(f"  Uninstall:   {cli_exe} uninstall -v")
    if report.warnings:
        log.info("Warnings:")
        for w in report.warnings:
            log.info(f"  [!] {w}")
    return 0, report


def add_install_subparser(
    commands: argparse._SubParsersAction[argparse.ArgumentParser],
) -> None:
    p = commands.add_parser(
        "install",
        help="Interactive, atomic, hardened installer for Tester (service or portable folder)",
    )
    p.add_argument("--source-dir", type=Path, default=None, help="Extracted Tester bundle directory")
    p.add_argument("--install-dir", type=Path, default=None, help="Target application install directory")
    p.add_argument("--dir", "--data-dir", dest="data_dir", type=Path, default=argparse.SUPPRESS, help="Data directory for DB, logs, and config")
    p.add_argument("--mode", choices=["service", "portable"], default=None, help="Install as background service or portable folder only")
    p.add_argument("--host", type=str, default=argparse.SUPPRESS, help="Bind host (e.g. 127.0.0.1 or 0.0.0.0)")
    p.add_argument("--port", type=int, default=argparse.SUPPRESS, help="TCP port (default: 8787)")
    p.add_argument("--origin", type=str, default=None, help="Primary HTTP origin URL")
    p.add_argument(
        "--totp",
        choices=["all", "admin", "off", "enabled", "disabled", "admin-only"],
        default=None,
        help="TOTP mode for authenticator app OTP",
    )
    p.add_argument("--task-name", "--service-name", dest="task_name", type=str, default=None, help="Scheduled task or systemd service name")
    fw = p.add_mutually_exclusive_group()
    fw.add_argument("--firewall", dest="firewall", action="store_true", default=None, help="Create inbound Windows Firewall rule")
    fw.add_argument("--no-firewall", dest="firewall", action="store_false", default=None, help="Do not modify Windows Firewall")
    p.add_argument("--backup-db", action="store_true", help="Take a WAL-safe DB snapshot before upgrading")
    p.add_argument("--attach-db", type=Path, default=None, help="Attach an existing tester.sqlite3 into the target data directory")
    p.add_argument("--attach-key-file", type=Path, default=None, help="Raw 32-byte data-key or passphrase-wrapped .testerkey for --attach-db")
    p.add_argument("--keep-attach-key", action="store_true", help="Reuse the attached DB's key instead of re-keying into the target key")
    p.add_argument("--copy", dest="copy_mode", action="store_true", help="Force full file copy instead of fast same-drive hardlinks")
    p.add_argument("--skip-start", action="store_true", help="Register service without starting it")
    p.add_argument("--skip-setup", action="store_true", help="Skip optional admin setup token prompt")
    p.add_argument("--ready-timeout", type=float, default=30.0, help="Seconds to wait for /api/ready")
    p.add_argument("--dry-run", action="store_true", help="Preview installation steps without making changes")
    p.add_argument("-y", "--yes", action="store_true", help="Accept defaults non-interactively")
    p.add_argument("-v", "--verbose", action="store_true", default=argparse.SUPPRESS, help="Print every command executed and detailed status")


def install_cmd(args: argparse.Namespace) -> int:
    data_dir_arg = getattr(args, "data_dir", None)
    opts = InstallOptions(
        source_dir=args.source_dir,
        install_dir=args.install_dir,
        data_dir=Path(data_dir_arg) if data_dir_arg else None,
        mode=args.mode,
        host=getattr(args, "host", None),
        port=getattr(args, "port", None),
        origin=args.origin,
        totp_mode=args.totp,
        task_name=args.task_name,
        firewall=args.firewall,
        backup_db=bool(args.backup_db),
        attach_db=args.attach_db,
        attach_key_file=args.attach_key_file,
        keep_attach_key=bool(args.keep_attach_key),
        copy_mode=bool(args.copy_mode),
        skip_start=bool(args.skip_start),
        skip_setup=bool(args.skip_setup),
        ready_timeout=float(args.ready_timeout),
        verbose=bool(getattr(args, "verbose", False)),
        dry_run=bool(args.dry_run),
        yes=bool(args.yes),
    )
    code, _ = run_install(opts)
    return code
