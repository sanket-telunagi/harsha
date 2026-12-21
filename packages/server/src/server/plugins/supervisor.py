from __future__ import annotations

import asyncio
import contextlib
import logging
import os
import secrets
import shutil
import socket
import sys
import time
from collections import deque
from dataclasses import dataclass, field
from pathlib import Path

import httpx
import psutil

from server.config import Settings
from server.errors import TesterError
from server.plugins.models import PluginMarimoMode
from server.plugins.paths import (
    build_pythonpath_entries,
    plugin_runtime_data_dir,
    resolve_plugin_asset,
)
from server.plugins.registry import PluginRecord
from server.security.env import scrubbed_subprocess_env

logger = logging.getLogger(__name__)
_NOTEBOOKS_SDK_DIR = Path(__file__).resolve().parent.parent / "notebooks" / "sdk"


def _free_loopback_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _kill_process_tree(pid: int) -> None:
    try:
        root = psutil.Process(pid)
    except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess):
        return
    children = []
    with contextlib.suppress(psutil.Error):
        children = root.children(recursive=True)
    for child in children:
        with contextlib.suppress(psutil.Error):
            child.terminate()
    with contextlib.suppress(psutil.Error):
        root.terminate()
    _, alive = psutil.wait_procs([root, *children], timeout=3.0)
    for proc in alive:
        with contextlib.suppress(psutil.Error):
            proc.kill()


@dataclass
class PluginWorker:
    plugin_id: str
    port: int
    worker_secret: str
    process: asyncio.subprocess.Process
    started_at: int
    base_path: str = ""
    marimo_mode: PluginMarimoMode | None = None
    last_activity: float = field(default_factory=time.monotonic)
    recent_logs: deque[str] = field(default_factory=lambda: deque(maxlen=80))

    def is_alive(self) -> bool:
        return self.process.returncode is None

    def touch(self) -> None:
        self.last_activity = time.monotonic()

    @property
    def base_url(self) -> str:
        return f"http://127.0.0.1:{self.port}{self.base_path}"


class PluginSupervisor:
    """Manages isolated out-of-tree plugin worker subprocesses."""

    def __init__(self) -> None:
        self._workers: dict[tuple[str, str], PluginWorker] = {}
        self._locks: dict[tuple[str, str], asyncio.Lock] = {}
        self._errors: dict[tuple[str, str], str] = {}
        self._log_tasks: dict[tuple[str, str], list[asyncio.Task[None]]] = {}

    def get_worker(
        self, plugin_id: str, scope_key: str = "global"
    ) -> PluginWorker | None:
        key = (scope_key, plugin_id)
        worker = self._workers.get(key)
        if worker is not None and not worker.is_alive():
            self._workers.pop(key, None)
            self._errors[key] = f"Worker exited with code {worker.process.returncode}"
            return None
        return worker

    def get_error(self, plugin_id: str, scope_key: str = "global") -> str | None:
        return self._errors.get((scope_key, plugin_id))

    async def ensure_worker(
        self,
        record: PluginRecord,
        *,
        settings: Settings,
        api_url: str,
        marimo_mode: PluginMarimoMode | None = None,
        marimo_base_url_override: str | None = None,
        data_dir_override: Path | None = None,
    ) -> PluginWorker:
        if (
            record.manifest.backend.runtime == "none"
            and record.manifest.ui.mode != "marimo"
        ):
            raise TesterError(
                "plugins.no_backend",
                f"Plugin '{record.manifest.id}' does not define a backend worker.",
                400,
            )
        key = (record.worker_scope_key, record.manifest.id)
        lock = self._locks.setdefault(key, asyncio.Lock())
        async with lock:
            existing = self.get_worker(record.manifest.id, record.worker_scope_key)
            if existing is not None:
                if marimo_mode is not None and existing.marimo_mode != marimo_mode:
                    self._workers.pop(key, None)
                    await self._terminate_worker(key, existing)
                else:
                    existing.touch()
                    return existing
            return await self._spawn_worker(
                record,
                settings=settings,
                api_url=api_url,
                marimo_mode=marimo_mode,
                marimo_base_url_override=marimo_base_url_override,
                data_dir_override=data_dir_override,
            )

    async def restart_worker(
        self,
        record: PluginRecord,
        *,
        settings: Settings,
        api_url: str,
        marimo_mode: PluginMarimoMode | None = None,
        marimo_base_url_override: str | None = None,
        data_dir_override: Path | None = None,
    ) -> PluginWorker:
        key = (record.worker_scope_key, record.manifest.id)
        lock = self._locks.setdefault(key, asyncio.Lock())
        async with lock:
            existing = self._workers.pop(key, None)
            if existing is not None:
                await self._terminate_worker(key, existing)
            return await self._spawn_worker(
                record,
                settings=settings,
                api_url=api_url,
                marimo_mode=marimo_mode,
                marimo_base_url_override=marimo_base_url_override,
                data_dir_override=data_dir_override,
            )

    async def stop_worker(self, plugin_id: str, scope_key: str = "global") -> None:
        key = (scope_key, plugin_id)
        lock = self._locks.setdefault(key, asyncio.Lock())
        async with lock:
            worker = self._workers.pop(key, None)
            if worker is not None:
                await self._terminate_worker(key, worker)

    async def close(self) -> None:
        for scope_key, plugin_id in list(self._workers.keys()):
            await self.stop_worker(plugin_id, scope_key)

    def _is_marimo_plugin(self, record: PluginRecord) -> bool:
        return (
            record.manifest.backend.runtime == "marimo"
            or record.manifest.ui.mode == "marimo"
        )

    def _build_command(
        self,
        record: PluginRecord,
        *,
        port: int,
        marimo_mode: PluginMarimoMode,
        settings: Settings,
        marimo_base_url_override: str | None = None,
    ) -> list[str]:
        backend = record.manifest.backend
        if self._is_marimo_plugin(record) and not backend.command:
            nb_path = resolve_plugin_asset(record.root_dir, record.manifest.ui.notebook)
            if not nb_path.is_file():
                raise TesterError(
                    "plugins.notebook_missing",
                    f"Marimo notebook file not found: {nb_path}",
                    404,
                )
            base_url = (
                marimo_base_url_override or f"/api/plugins/{record.manifest.id}/marimo"
            )
            bound_host = (settings.host or "").strip()
            extra_origins: list[str] = [
                settings.origin,
                *settings.allowed_origins,
                f"http://127.0.0.1:{settings.port}",
                f"http://localhost:{settings.port}",
            ]
            if settings.dev_mode:
                web_port = (
                    os.environ.get("HARSHA_WEB_PORT")
                    or os.environ.get("TESTER_WEB_PORT")
                    or "5173"
                ).strip()
                extra_origins.extend(
                    [
                        f"http://127.0.0.1:{web_port}",
                        f"http://localhost:{web_port}",
                    ]
                )
            if bound_host and bound_host not in ("0.0.0.0", "::", "127.0.0.1", "localhost"):
                host_part = (
                    f"[{bound_host}]"
                    if ":" in bound_host and not bound_host.startswith("[")
                    else bound_host
                )
                extra_origins.append(f"http://{host_part}:{settings.port}")
            origins = list(dict.fromkeys(extra_origins))
            marimo_args = [
                "-m",
                "marimo",
                "-q",
                marimo_mode,
                str(nb_path),
                "--host",
                "127.0.0.1",
                "--port",
                str(port),
                "--headless",
                "--base-url",
                base_url,
                "--token",
                "--token-password-file",
                "-",
                "--no-skew-protection",
                "--no-sandbox",
            ]
            for origin in origins:
                if origin:
                    marimo_args.extend(["--allow-origins", origin])
            if marimo_mode == "edit":
                marimo_args.extend(["--watch", "--skip-update-check"])
            if backend.runtime == "uv":
                uv_bin = shutil.which("uv") or "uv"
                return [
                    uv_bin,
                    "run",
                    "--project",
                    str(record.root_dir),
                    "python",
                    *marimo_args,
                ]
            return [sys.executable, *marimo_args]

        cmd = list(backend.command)
        if backend.runtime == "uv":
            if cmd and cmd[0] == "uv":
                return cmd
            uv_bin = shutil.which("uv") or "uv"
            return [uv_bin, "run", "--project", str(record.root_dir), *cmd]
        if backend.runtime == "python":
            if cmd and Path(cmd[0]).name.lower().startswith("python"):
                return [sys.executable, *cmd[1:]]
            return [sys.executable, *cmd]
        return cmd

    async def _drain_stream(
        self,
        plugin_id: str,
        stream: asyncio.StreamReader | None,
        sink: deque[str],
    ) -> None:
        if stream is None:
            return
        try:
            while True:
                line = await stream.readline()
                if not line:
                    break
                text = line.decode("utf-8", errors="replace").rstrip()
                if text:
                    sink.append(text)
                    logger.debug("[plugin:%s] %s", plugin_id, text)
        except Exception:
            pass

    async def _spawn_worker(
        self,
        record: PluginRecord,
        *,
        settings: Settings,
        api_url: str,
        marimo_mode: PluginMarimoMode | None = None,
        marimo_base_url_override: str | None = None,
        data_dir_override: Path | None = None,
    ) -> PluginWorker:
        manifest = record.manifest
        backend = manifest.backend
        plugin_id = manifest.id
        scope_key = record.worker_scope_key
        key = (scope_key, plugin_id)
        is_marimo = self._is_marimo_plugin(record)
        effective_marimo_mode: PluginMarimoMode = marimo_mode or manifest.ui.marimo_mode
        port = _free_loopback_port()
        worker_secret = secrets.token_urlsafe(32)
        working_dir = (record.root_dir / backend.working_dir).resolve()
        if not working_dir.is_relative_to(record.root_dir.resolve()):
            raise TesterError(
                "plugins.invalid_manifest",
                "Plugin workingDir must stay inside the plugin directory.",
                400,
            )
        if data_dir_override is not None:
            data_dir = data_dir_override
            data_dir.mkdir(parents=True, exist_ok=True)
        else:
            data_dir = plugin_runtime_data_dir(
                plugin_id, owner_user_id=record.owner_user_id
            )
        base_path = (
            (marimo_base_url_override or f"/api/plugins/{plugin_id}/marimo")
            if is_marimo
            else ""
        )

        allow_external = backend.inherit_external_libs and (
            record.scope == "global"
            or settings.ide.allow_external_libs_for_user_plugins
        )
        env = scrubbed_subprocess_env()
        pythonpath_entries = build_pythonpath_entries(
            plugin_root=record.root_dir,
            working_dir=working_dir,
            settings=settings,
            inherit_internal_libs=backend.inherit_internal_libs,
            inherit_external_libs=allow_external,
            existing_pythonpath=None,
        )
        if (
            backend.inherit_internal_libs
            and str(_NOTEBOOKS_SDK_DIR) not in pythonpath_entries
        ):
            pythonpath_entries.append(str(_NOTEBOOKS_SDK_DIR))
        env["PYTHONPATH"] = os.pathsep.join(pythonpath_entries)
        env["HARSHA_PLUGIN_ID"] = plugin_id
        env["HARSHA_PLUGIN_DIR"] = str(record.root_dir)
        env["HARSHA_PLUGIN_DATA_DIR"] = str(data_dir)
        env["HARSHA_LISTEN_HOST"] = "127.0.0.1"
        env["HARSHA_LISTEN_PORT"] = str(port)
        env["PORT"] = str(port)
        env["HARSHA_WORKER_SECRET"] = worker_secret
        env["HARSHA_HOST_URL"] = api_url
        env["TESTER_API_URL"] = api_url.rstrip("/")
        env["PYTHONUNBUFFERED"] = "1"
        env["PYTHONIOENCODING"] = "utf-8"
        for k, v in backend.env.items():
            if not k.upper().startswith(("LD_", "DYLD_")) and k.upper() not in {
                "TESTER_DATA_KEY_FILE",
                "HARSHA_DATA_KEY_FILE",
                "PYTHONINSPECT",
                "PYTHONSTARTUP",
            }:
                env[k] = v
        for k, v in record.extra_env.items():
            if not k.upper().startswith(("LD_", "DYLD_")) and k.upper() not in {
                "TESTER_DATA_KEY_FILE",
                "HARSHA_DATA_KEY_FILE",
                "PYTHONINSPECT",
                "PYTHONSTARTUP",
            }:
                env[k] = v

        cmd = self._build_command(
            record,
            port=port,
            marimo_mode=effective_marimo_mode,
            settings=settings,
            marimo_base_url_override=marimo_base_url_override,
        )
        logger.info(
            "Starting plugin worker %s (%s) on 127.0.0.1:%s: %s",
            plugin_id,
            scope_key,
            port,
            cmd,
        )

        try:
            process = await asyncio.create_subprocess_exec(
                *cmd,
                cwd=str(working_dir),
                env=env,
                stdin=asyncio.subprocess.PIPE if is_marimo else None,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            if is_marimo and process.stdin is not None:
                process.stdin.write((worker_secret + "\n").encode("utf-8"))
                await process.stdin.drain()
                if process.stdin.can_write_eof():
                    process.stdin.write_eof()
                process.stdin.close()
        except OSError as exc:
            msg = f"Failed to start plugin '{plugin_id}': {exc}"
            self._errors[key] = msg
            raise TesterError("plugins.start_failed", msg, 502) from exc

        worker = PluginWorker(
            plugin_id=plugin_id,
            port=port,
            worker_secret=worker_secret,
            process=process,
            started_at=int(time.time() * 1000),
            base_path=base_path,
            marimo_mode=effective_marimo_mode if is_marimo else None,
        )
        self._log_tasks[key] = [
            asyncio.create_task(
                self._drain_stream(plugin_id, process.stdout, worker.recent_logs)
            ),
            asyncio.create_task(
                self._drain_stream(plugin_id, process.stderr, worker.recent_logs)
            ),
        ]

        health_url = (
            f"{worker.base_url}/"
            if is_marimo
            else f"{worker.base_url}{backend.health_path}"
        )
        timeout_ms = (
            max(backend.startup_timeout_ms, 45000)
            if is_marimo
            else backend.startup_timeout_ms
        )
        deadline = time.monotonic() + (timeout_ms / 1000.0)
        last_exc: str = ""
        probe_headers = (
            {"authorization": f"Bearer {worker_secret}"}
            if is_marimo
            else {"x-harsha-worker-secret": worker_secret}
        )
        async with httpx.AsyncClient(
            timeout=2.0, trust_env=False, follow_redirects=False
        ) as client:
            while time.monotonic() < deadline:
                if not worker.is_alive():
                    tail = " | ".join(list(worker.recent_logs)[-6:])
                    msg = (
                        f"Plugin '{plugin_id}' exited early (code {process.returncode})"
                        + (f": {tail}" if tail else "")
                    )
                    await self._terminate_worker(key, worker)
                    self._errors[key] = msg
                    raise TesterError("plugins.start_failed", msg, 502)
                try:
                    resp = await client.get(health_url, headers=probe_headers)
                    if resp.status_code < 500:
                        self._workers[key] = worker
                        self._errors.pop(key, None)
                        return worker
                    last_exc = f"HTTP {resp.status_code}"
                except httpx.HTTPError as exc:
                    last_exc = f"{type(exc).__name__}: {exc}"
                await asyncio.sleep(0.1)

        tail = " | ".join(list(worker.recent_logs)[-6:])
        msg = (
            f"Plugin '{plugin_id}' failed healthcheck {health_url} within "
            f"{timeout_ms}ms ({last_exc})" + (f": {tail}" if tail else "")
        )
        await self._terminate_worker(key, worker)
        self._errors[key] = msg
        raise TesterError("plugins.start_timeout", msg, 504)

    async def _terminate_worker(
        self, key: tuple[str, str], worker: PluginWorker
    ) -> None:
        tasks = self._log_tasks.pop(key, [])
        if worker.process.pid and worker.is_alive():
            await asyncio.to_thread(_kill_process_tree, worker.process.pid)
        with contextlib.suppress(Exception):
            await asyncio.wait_for(worker.process.wait(), timeout=2.0)
        for task in tasks:
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await task
