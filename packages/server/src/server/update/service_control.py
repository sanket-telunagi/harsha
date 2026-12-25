"""Service lifecycle adapters with scoped process-tree stop and port/lock verification."""

from __future__ import annotations

import contextlib
import socket
import subprocess
import time
from pathlib import Path
from typing import Literal
from urllib.parse import urlparse

from server.build import _find_locking_processes
from server.tunnels.lock import SupervisorLock
from server.update.logging_utils import UpdateLogger

ServiceMode = Literal["windows-task", "windows-nssm", "systemd", "none"]


def detect_service_mode() -> ServiceMode:
    import sys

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
        service_name: str = "TesterServer",
    ) -> None:
        self.mode = mode
        self.install_dir = install_dir
        self.data_dir = data_dir
        self.ready_url = ready_url
        self.service_name = service_name

    def _ready_host_port(self) -> tuple[str, int]:
        parsed = urlparse(self.ready_url)
        host = parsed.hostname or "127.0.0.1"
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
                f"Stop-ScheduledTask -TaskName '{self.service_name}' -ErrorAction SilentlyContinue",
            ]
            subprocess.run(cmd, capture_output=True, text=True, check=False)
            # Stop-ScheduledTask often leaves child tester.exe/python.exe processes alive.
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
                f"Start-ScheduledTask -TaskName '{self.service_name}'",
            ]
            res = subprocess.run(cmd, capture_output=True, text=True, check=False)
            if res.returncode != 0:
                raise RuntimeError(
                    f"Failed to start ScheduledTask '{self.service_name}': {res.stderr.strip()}"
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
