"""Service lifecycle adapters with scoped process-tree stop and port/lock verification."""

from __future__ import annotations

import contextlib
import json
import socket
import subprocess
import sys
import time
from pathlib import Path
from typing import Literal
from urllib.parse import urlparse

from server.build import _find_locking_processes
from server.paths import get_data_dir
from server.tunnels.lock import SupervisorLock
from server.update.logging_utils import UpdateLogger

ServiceMode = Literal["windows-task", "windows-nssm", "systemd", "none"]
DEFAULT_WINDOWS_TASK = "TesterServer"
DEFAULT_LINUX_UNIT = "tester-server.service"


def _ps_single_quote(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def _read_install_manifest(install_dir: Path) -> dict[str, object] | None:
    manifest_path = install_dir / "install-manifest.json"
    if not manifest_path.is_file():
        return None
    try:
        raw = json.loads(manifest_path.read_text(encoding="utf-8-sig"))
        return raw if isinstance(raw, dict) else None
    except (OSError, ValueError):
        return None


def _normalize_systemd_unit(name: str) -> str:
    cleaned = name.strip()
    if cleaned and not cleaned.endswith(".service"):
        return f"{cleaned}.service"
    return cleaned


def discover_windows_task(install_dir: Path) -> str | None:
    """Best-effort discovery of a Scheduled Task whose action references `install_dir`."""
    if sys.platform != "win32":
        return None
    needle = _ps_single_quote(str(install_dir.resolve()).rstrip("\\/").lower())
    ps = (
        f"$needle = {needle}; "
        "Get-ScheduledTask -ErrorAction SilentlyContinue | "
        "ForEach-Object { "
        "  $t = $_; "
        "  foreach ($a in $t.Actions) { "
        "    $exec = ($a.Execute | Out-String).Trim().ToLower(); "
        "    $args = ($a.Arguments | Out-String).Trim().ToLower(); "
        "    $wd = ($a.WorkingDirectory | Out-String).Trim().ToLower(); "
        "    if (($exec -and $exec.Contains($needle)) -or ($args -and $args.Contains($needle)) -or ($wd -and $wd.Contains($needle))) { "
        "      $t.TaskName; break "
        "    } "
        "  } "
        "} | Select-Object -First 1"
    )
    try:
        res = subprocess.run(
            ["powershell.exe", "-NoProfile", "-Command", ps],
            capture_output=True,
            text=True,
            check=False,
            timeout=10,
        )
        found = (res.stdout or "").strip()
        if res.returncode == 0 and found:
            return found.splitlines()[0].strip() or None
    except (OSError, subprocess.TimeoutExpired):
        return None
    return None


def resolve_service_config(
    install_dir: Path,
    *,
    data_dir: Path | None = None,
    service_mode: ServiceMode | None = None,
    service_name: str | None = None,
) -> tuple[ServiceMode, str, Path]:
    """Resolve effective `(mode, service_name, data_dir)` dynamically from manifest/OS.

    Precedence:
      1. Explicit CLI/function arguments
      2. `<install_dir>/install-manifest.json` (`mode`, `task_name`/`service_name`, `data_dir`)
      3. OS discovery (Windows Scheduled Task matching `install_dir`)
      4. Platform defaults
    """
    resolved_install = install_dir.resolve()
    manifest = _read_install_manifest(resolved_install) or {}

    if data_dir is not None:
        resolved_data = data_dir.resolve()
    elif isinstance(manifest.get("data_dir"), str) and manifest["data_dir"].strip():
        resolved_data = Path(manifest["data_dir"]).resolve()
    else:
        resolved_data = get_data_dir().resolve()

    manifest_mode = str(manifest.get("mode") or "").strip().lower()
    if service_mode is not None:
        mode = service_mode
    elif manifest_mode == "portable":
        mode = "none"
    else:
        mode = detect_service_mode()

    explicit_name = (service_name or "").strip()
    manifest_name = ""
    for key in ("task_name", "service_name"):
        val = manifest.get(key)
        if isinstance(val, str) and val.strip():
            manifest_name = val.strip()
            break

    if explicit_name:
        resolved_name = explicit_name
    elif manifest_name:
        resolved_name = manifest_name
    elif mode == "windows-task":
        discovered = discover_windows_task(resolved_install)
        resolved_name = discovered or DEFAULT_WINDOWS_TASK
    elif mode == "systemd":
        resolved_name = DEFAULT_LINUX_UNIT
    else:
        resolved_name = ""

    if mode == "systemd" and resolved_name:
        resolved_name = _normalize_systemd_unit(resolved_name)

    return mode, resolved_name, resolved_data


def detect_service_mode() -> ServiceMode:
    if sys.platform == "win32":
        return "windows-task"
    return "systemd"


def _is_port_open(host: str, port: int, timeout: float = 0.25) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def _is_lock_free(lock_path: Path) -> bool:
    if not lock_path.exists():
        return True
    probe = SupervisorLock(lock_path)
    if probe.acquire():
        probe.release()
        return True
    return False


def _terminate_scoped_processes(
    install_dir: Path, logger: UpdateLogger, *, timeout: float = 8.0
) -> list[int]:
    """Terminate lingering processes executing from or mapping files inside `install_dir`."""
    try:
        import psutil
    except ImportError:
        return []

    my_pid = __import__("os").getpid()
    # Don't kill ourselves or our parent CLI launcher.
    protected: set[int] = {my_pid}
    with contextlib.suppress(psutil.Error):
        parent = psutil.Process(my_pid).parent()
        if parent is not None:
            protected.add(parent.pid)

    locking = [
        (pid, name, path)
        for pid, name, path in _find_locking_processes(install_dir)
        if pid not in protected
    ]
    if not locking:
        return []

    stopped_pids: list[int] = []
    procs: list[psutil.Process] = []
    for pid, name, _ in locking:
        logger.detail("STOP", f"terminating lingering process PID {pid} ({name})")
        try:
            proc = psutil.Process(pid)
            proc.terminate()
            procs.append(proc)
            stopped_pids.append(pid)
        except psutil.Error:
            continue

    if procs:
        _, alive = psutil.wait_procs(procs, timeout=timeout)
        for proc in alive:
            logger.detail("STOP", f"force-killing stubborn process PID {proc.pid}")
            with contextlib.suppress(psutil.Error):
                proc.kill()
        if alive:
            psutil.wait_procs(alive, timeout=3.0)
    return stopped_pids


class ServiceController:
    """Stop/start/verify the Tester service across Windows Task Scheduler, NSSM, or systemd."""

    def __init__(
        self,
        *,
        mode: ServiceMode,
        install_dir: Path,
        data_dir: Path,
        ready_url: str,
        service_name: str | None = None,
    ) -> None:
        self.mode = mode
        self.install_dir = install_dir
        self.data_dir = data_dir
        self.ready_url = ready_url
        default_name = DEFAULT_LINUX_UNIT if mode == "systemd" else DEFAULT_WINDOWS_TASK
        self.service_name = (service_name or "").strip() or default_name

    def _ready_host_port(self) -> tuple[str, int]:
        parsed = urlparse(self.ready_url)
        host = parsed.hostname or "127.0.0.1"
        if host == "0.0.0.0":
            host = "127.0.0.1"
        elif host == "::":
            host = "::1"
        port = parsed.port or (443 if parsed.scheme == "https" else 80)
        return host, port

    def stop(self, logger: UpdateLogger, *, timeout: float = 15.0) -> None:
        if self.mode == "none":
            logger.detail("STOP", "service-mode=none (skipping automatic stop)")
            return

        if self.mode == "windows-task":
            cmd = [
                "powershell.exe",
                "-NoProfile",
                "-Command",
                f"Stop-ScheduledTask -TaskName {_ps_single_quote(self.service_name)} -ErrorAction SilentlyContinue",
            ]
            subprocess.run(cmd, capture_output=True, text=True, check=False)
            # Stop-ScheduledTask often leaves child harsha.exe/tester.exe/python.exe processes alive.
            _terminate_scoped_processes(self.install_dir, logger, timeout=timeout / 2)
        elif self.mode == "windows-nssm":
            subprocess.run(
                ["nssm", "stop", self.service_name],
                capture_output=True,
                text=True,
                check=False,
            )
            _terminate_scoped_processes(self.install_dir, logger, timeout=timeout / 2)
        elif self.mode == "systemd":
            subprocess.run(
                ["systemctl", "stop", self.service_name],
                capture_output=True,
                text=True,
                check=False,
            )

        host, port = self._ready_host_port()
        lock_path = self.data_dir / "tunnels.lock"
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            port_open = _is_port_open(host, port)
            lock_free = _is_lock_free(lock_path)
            if not port_open and lock_free:
                logger.detail(
                    "VERIFY",
                    f"tunnels.lock released; TCP {host}:{port} closed",
                )
                return
            time.sleep(0.25)

        if self.mode in ("windows-task", "windows-nssm"):
            _terminate_scoped_processes(self.install_dir, logger, timeout=4.0)

        port_open = _is_port_open(host, port)
        lock_free = _is_lock_free(lock_path)
        if port_open or not lock_free:
            raise RuntimeError(
                f"Service '{self.service_name}' did not fully stop "
                f"(port_open={port_open}, tunnels_lock_free={lock_free})."
            )
        logger.detail(
            "VERIFY", f"tunnels.lock released; TCP {host}:{port} closed"
        )

    def start(self, logger: UpdateLogger) -> None:
        if self.mode == "none":
            logger.detail("START", "service-mode=none (skipping automatic start)")
            return

        if self.mode == "windows-task":
            cmd = [
                "powershell.exe",
                "-NoProfile",
                "-Command",
                f"Start-ScheduledTask -TaskName {_ps_single_quote(self.service_name)}",
            ]
            res = subprocess.run(cmd, capture_output=True, text=True, check=False)
            if res.returncode != 0:
                stderr = res.stderr.strip()
                hint = ""
                if "cannot find" in stderr.lower() or "0x80070002" in stderr.lower():
                    hint = (
                        f" Hint: pass --service-name <actual-task-name>, set 'task_name' in "
                        f"{self.install_dir / 'install-manifest.json'}, or use --no-restart."
                    )
                raise RuntimeError(
                    f"Failed to start ScheduledTask '{self.service_name}': {stderr}{hint}"
                )
            logger.detail("START", f"ScheduledTask '{self.service_name}' -> started")
        elif self.mode == "windows-nssm":
            res = subprocess.run(
                ["nssm", "start", self.service_name],
                capture_output=True,
                text=True,
                check=False,
            )
            if res.returncode != 0:
                raise RuntimeError(
                    f"Failed to start NSSM service '{self.service_name}': {res.stderr.strip()}"
                )
            logger.detail("START", f"NSSM service '{self.service_name}' -> started")
        elif self.mode == "systemd":
            res = subprocess.run(
                ["systemctl", "start", self.service_name],
                capture_output=True,
                text=True,
                check=False,
            )
            if res.returncode != 0:
                raise RuntimeError(
                    f"Failed to start systemd unit '{self.service_name}': {res.stderr.strip()}"
                )
            logger.detail("START", f"systemd unit '{self.service_name}' -> started")
