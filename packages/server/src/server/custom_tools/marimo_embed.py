"""In-process Marimo ASGI embedding and dual storage ('notebook' | 'sqlite').

Supports both:
- Custom Tool notebooks: stored under ``users/<owner_user_id>/tool_notebooks/<tool_id>/app.py``
  (default ``notebook`` mode) or materialized from SQLite (``sqlite`` mode).
- Standalone Marimo Notebooks (``/api/notebooks``): served directly from their
  managed ``.py`` file in either ``edit`` or ``run`` mode.

In-process apps run directly inside the Harsha ASGI server via Marimo's Starlette
``SessionManager`` with zero subprocess startup overhead, while remaining cleanly
isolatable and shut down on server exit or explicit restart.
"""

from __future__ import annotations

import logging
import os
import re
import shutil
import sys
import threading
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Literal, cast

from server.errors import TesterError
from server.paths import get_user_root_dir

logger = logging.getLogger(__name__)

_SAFE_TOOL_ID = re.compile(r"^[A-Za-z0-9_-]{1,80}$")

InProcessMode = Literal["edit", "run"]


def _validate_tool_id(tool_id: str) -> str:
    if not _SAFE_TOOL_ID.match(tool_id):
        raise TesterError("custom_tools.invalid_id", "Invalid custom tool ID.", 400)
    return tool_id


def default_marimo_source(name: str = "Custom Tool") -> str:
    safe_title = name.replace('"', "'").strip() or "Custom Tool"
    return (
        "# /// script\n"
        '# requires-python = ">=3.14"\n'
        '# dependencies = ["marimo"]\n'
        "# ///\n\n"
        "import marimo\n\n"
        '__generated_with = "0.26.1"\n'
        'app = marimo.App(width="medium")\n\n\n'
        "@app.cell\n"
        "def _():\n"
        "    import marimo as mo\n"
        f'    mo.md(f"# {safe_title}\\nBuilt with **marimo** inside Harsha.")\n'
        "    return (mo,)\n\n\n"
        'if __name__ == "__main__":\n'
        "    app.run()\n"
    )


def notebook_file_path(owner_user_id: str, tool_id: str) -> Path:
    tid = _validate_tool_id(tool_id)
    base = get_user_root_dir(owner_user_id) / "tool_notebooks" / tid
    return base / "app.py"


def runtime_file_path(owner_user_id: str, tool_id: str) -> Path:
    tid = _validate_tool_id(tool_id)
    base = get_user_root_dir(owner_user_id) / "runtime" / tid
    return base / "app.py"


def read_tool_notebook_file(owner_user_id: str, tool_id: str) -> str | None:
    path = notebook_file_path(owner_user_id, tool_id)
    if path.is_file():
        return path.read_text(encoding="utf-8")
    return None


def write_tool_notebook_file(owner_user_id: str, tool_id: str, source: str) -> Path:
    path = notebook_file_path(owner_user_id, tool_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(source, encoding="utf-8")
    return path


def remove_tool_notebook_file(owner_user_id: str, tool_id: str) -> None:
    path = notebook_file_path(owner_user_id, tool_id)
    if path.parent.exists():
        shutil.rmtree(path.parent, ignore_errors=True)


def materialize_tool_notebook(
    owner_user_id: str,
    tool_id: str,
    storage_mode: str,
    sqlite_source: str | None,
    tool_name: str,
) -> Path:
    """Return a filesystem `.py` path ready for in-process Marimo ASGI."""
    if storage_mode == "notebook":
        path = notebook_file_path(owner_user_id, tool_id)
        if not path.is_file():
            write_tool_notebook_file(
                owner_user_id,
                tool_id,
                sqlite_source
                if sqlite_source is not None
                else default_marimo_source(tool_name),
            )
        return path

    # storage_mode == 'sqlite': write ephemeral runtime copy
    path = runtime_file_path(owner_user_id, tool_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    content = (
        sqlite_source if sqlite_source is not None else default_marimo_source(tool_name)
    )
    path.write_text(content, encoding="utf-8")
    return path


def cleanup_runtime_notebook(owner_user_id: str, tool_id: str) -> None:
    path = runtime_file_path(owner_user_id, tool_id)
    if path.parent.exists():
        shutil.rmtree(path.parent, ignore_errors=True)


def _ensure_sdk_on_sys_path() -> None:
    """Make the bundled `tester` notebook SDK importable by in-process & spawned kernels."""
    from server.notebooks.packages import ensure_managed_site_packages_on_sys_path

    sdk_dir = str(Path(__file__).resolve().parents[1] / "notebooks" / "sdk")
    if sdk_dir not in sys.path:
        sys.path.insert(0, sdk_dir)
    managed_dir = str(ensure_managed_site_packages_on_sys_path())
    # Also propagate via PYTHONPATH so Marimo's Windows `spawn` edit-mode kernels can `import tester`
    # and access deduplicated managed packages (appended at END to prevent shadowing).
    existing_pp = os.environ.get("PYTHONPATH", "")
    parts = [p for p in existing_pp.split(os.pathsep) if p] if existing_pp else []
    if sdk_dir not in parts:
        parts.insert(0, sdk_dir)
    if managed_dir not in parts:
        parts.append(managed_dir)
    os.environ["PYTHONPATH"] = os.pathsep.join(parts)


_cached_base_config_manager: Any = None
_PROACTOR_DISTRIBUTOR_PATCHED = False


def _install_proactor_connection_distributor_fallback() -> None:
    """Allow Marimo's edit-mode ConnectionDistributor to run on Windows ProactorEventLoop.

    Uvicorn on Windows runs ``ProactorEventLoop``, which does not implement
    ``loop.add_reader()``. Marimo's ``ConnectionDistributor.start()`` calls
    ``add_reader`` directly and raises ``NotImplementedError`` on Windows.
    Falling back to a lightweight polling daemon thread lets in-process Edit mode
    work natively inside Harsha without replacing Harsha's event loop.
    """
    global _PROACTOR_DISTRIBUTOR_PATCHED
    if _PROACTOR_DISTRIBUTOR_PATCHED:
        return
    try:
        from marimo._session.queue import ConnectionDistributor
    except ImportError:
        from marimo._session.extensions.extensions import ConnectionDistributor

    orig_start = ConnectionDistributor.start
    orig_stop = ConnectionDistributor.stop

    def _patched_start(self: Any) -> Any:
        try:
            return orig_start(self)
        except NotImplementedError:
            stop_event = threading.Event()
            self._proactor_stop = stop_event
            self._loop = None

            def _pump() -> None:
                while not stop_event.is_set():
                    try:
                        if self.input_connection.closed:
                            break
                        if self.input_connection.poll(0.02):
                            response = self.input_connection.recv()
                            for consumer in list(self.consumers):
                                consumer(response)
                    except EOFError, OSError, StopIteration:
                        break
                    except Exception:
                        logger.debug(
                            "Error reading Marimo kernel connection", exc_info=True
                        )
                        break

            thread = threading.Thread(
                target=_pump, name="marimo-conn-reader", daemon=True
            )
            self._proactor_thread = thread
            thread.start()
            from marimo._utils.disposable import Disposable

            return Disposable(self.stop)

    def _patched_stop(self: Any) -> None:
        stop_event = getattr(self, "_proactor_stop", None)
        if stop_event is not None:
            stop_event.set()
            self._proactor_stop = None
        orig_stop(self)

    ConnectionDistributor.start = _patched_start  # type: ignore[method-assign]
    ConnectionDistributor.stop = _patched_stop  # type: ignore[method-assign]
    _PROACTOR_DISTRIBUTOR_PATCHED = True


def _get_base_config_manager() -> Any:
    global _cached_base_config_manager
    from server.paths import ensure_marimo_xdg_env, get_marimo_config_home

    ensure_marimo_xdg_env()
    config_file = get_marimo_config_home() / "marimo" / "marimo.toml"
    config_key = str(config_file)
    if (
        isinstance(_cached_base_config_manager, tuple)
        and _cached_base_config_manager[0] == config_key
    ):
        return _cached_base_config_manager[1]

    from marimo._config.manager import (
        EnvVarReader,
        MarimoConfigManager,
        SecurityConfigReader,
        UserConfigStore,
    )

    class _AppScopedUserConfigStore(UserConfigStore):
        """Pin Marimo user config strictly inside Harsha's data dir (never `~/.config/marimo`)."""

        def get_config_path(self) -> str:
            config_file.parent.mkdir(parents=True, exist_ok=True)
            if not config_file.exists():
                config_file.touch()
            return str(config_file)

    mgr = MarimoConfigManager(
        _AppScopedUserConfigStore(create_if_missing=True),
        EnvVarReader(deprecated=True),
        EnvVarReader(),
        SecurityConfigReader(),
    )
    _cached_base_config_manager = (config_key, mgr)
    return mgr


def warmup_marimo_imports() -> None:
    """Pre-import Marimo's ASGI server modules & base config on a background thread.

    Eliminates the ~5-10s cold-import pause on the first in-process notebook open
    without delaying Harsha server startup.
    """
    try:
        from server.paths import ensure_marimo_xdg_env

        ensure_marimo_xdg_env()
        _ensure_sdk_on_sys_path()
        import marimo._server.main  # noqa: F401
        import marimo._server.session_manager  # noqa: F401

        _get_base_config_manager()
    except Exception:
        logger.debug("Optional Marimo background warmup skipped", exc_info=True)


def _build_inprocess_starlette_app(
    file_path: Path,
    *,
    mode: InProcessMode = "run",
    include_code: bool = True,
    show_tracebacks: bool = True,
    port: int | None = None,
    tester_token: str | None = None,
    api_url: str | None = None,
    notebook_id: str | None = None,
) -> Any:
    """Build an in-process Starlette ASGI app for a single Marimo `.py` file.

    Supports both ``run`` (App View) and ``edit`` (full Marimo editor UI).
    """
    from server.paths import ensure_marimo_xdg_env

    ensure_marimo_xdg_env()
    _ensure_sdk_on_sys_path()

    from marimo._config.config import PartialMarimoConfig
    from marimo._dependencies.dependencies import DependencyManager
    from marimo._server.api import lifespans
    from marimo._server.lsp import NoopLspServer
    from marimo._server.main import create_starlette_app
    from marimo._server.registry import LIFESPAN_REGISTRY
    from marimo._server.session_manager import SessionManager
    from marimo._server.tokens import AuthToken
    from marimo._server.workspace import SingleFileWorkspace
    from marimo._session.model import SessionMode
    from marimo._utils.lifespans import Lifespans
    from marimo._utils.marimo_path import MarimoPath

    DependencyManager.zmq.require(
        "for running in-process Marimo notebooks inside Harsha"
    )
    _install_proactor_connection_distributor_fallback()

    session_mode = SessionMode.EDIT if mode == "edit" else SessionMode.RUN
    config_reader = _get_base_config_manager().with_overrides(
        cast(
            PartialMarimoConfig,
            {
                "runtime": {
                    "show_tracebacks": show_tracebacks,
                    "auto_instantiate": True,
                    "on_cell_change": "autorun",
                },
                "server": {
                    "redirect_console_to_browser": True,
                },
            },
        )
    )
    config = config_reader.get_config(hide_secrets=False)

    from server.config import internal_api_host, internal_api_url, load_settings

    settings = load_settings()
    resolved_port = port if port is not None else settings.port
    resolved_host = internal_api_host(settings.host)

    cli_args: dict[str, str] = {}
    if tester_token:
        cli_args["__tester_token__"] = tester_token
    if api_url:
        cli_args["__tester_api_url__"] = api_url.rstrip("/")
    else:
        cli_args["__tester_api_url__"] = internal_api_url(settings, port=resolved_port)
    if notebook_id:
        cli_args["__tester_notebook_id__"] = notebook_id

    session_manager = SessionManager(
        workspace=SingleFileWorkspace.from_path(MarimoPath(str(file_path))),
        mode=session_mode,
        quiet=True,
        include_code=include_code,
        lsp_server=NoopLspServer(),
        config_manager=config_reader,
        cli_args=cli_args,
        argv=None,
        auth_token=AuthToken(""),
        redirect_console_to_browser=True,
        ttl_seconds=1800,
        isolate_apps=config.experimental.isolate_apps,
    )

    sub_app = create_starlette_app(
        server_config=config.server,
        base_url="",
        lifespan=Lifespans(
            [
                lifespans.etc,
                *LIFESPAN_REGISTRY.get_all(),
            ]
        ),
        enable_auth=False,
        allow_origins=("*",),
        skew_protection=False,
    )
    sub_app.state.session_manager = session_manager
    sub_app.state.base_url = ""
    sub_app.state.asset_url = None
    sub_app.state.config_manager = config_reader
    sub_app.state.enable_auth = False
    sub_app.state.html_head = None
    sub_app.state.host = resolved_host
    sub_app.state.port = resolved_port
    sub_app.state.headless = True
    sub_app.state.watch = False
    sub_app.state.skew_protection = False
    # Marimo's Edit-mode WebSocket host bridge (`ensure_host`) reads `state.server.config`
    sub_app.state.server = SimpleNamespace(
        config=SimpleNamespace(host=resolved_host, port=resolved_port)
    )
    return sub_app


def _shutdown_sub_app(sub_app: Any) -> None:
    """Best-effort cleanup of a cached Marimo Starlette app's kernels."""
    import asyncio
    import inspect

    state = getattr(sub_app, "state", None)
    if state is None:
        return
    session_manager = getattr(state, "session_manager", None)
    if session_manager is not None:
        shutdown = getattr(session_manager, "shutdown", None)
        if callable(shutdown):
            try:
                res = shutdown()
                if inspect.isawaitable(res):
                    try:
                        loop = asyncio.get_running_loop()
                        loop.create_task(res)
                    except RuntimeError:
                        if inspect.iscoroutine(res):
                            res.close()
            except Exception:
                logger.debug(
                    "Ignoring error shutting down Marimo SessionManager",
                    exc_info=True,
                )


class MarimoEmbedRegistry:
    """Caches in-process Marimo ASGI sub-apps keyed by `(resource_key, mode, user_id)`."""

    def __init__(self) -> None:
        self._apps: dict[tuple[str, InProcessMode, str], tuple[str, Any]] = {}
        self._lock = threading.Lock()

    def get_cached(
        self,
        resource_key: str,
        mode: InProcessMode,
        user_id: str,
    ) -> Any | None:
        """Fast lock-free lookup for already-mounted sub-apps (used for static assets)."""
        entry = self._apps.get((resource_key, mode, user_id))
        return entry[1] if entry is not None else None

    def get_or_build(
        self,
        resource_key: str,
        file_path: Path,
        *,
        mode: InProcessMode = "run",
        user_id: str = "",
        include_code: bool = True,
        port: int | None = None,
        tester_token: str | None = None,
        api_url: str | None = None,
        notebook_id: str | None = None,
    ) -> Any:
        cache_key = (resource_key, mode, user_id)
        token_tag = tester_token or ""
        mtime = file_path.stat().st_mtime_ns if file_path.is_file() else 0
        # In edit mode, Marimo itself writes to the file on save; keep the live
        # SessionManager alive unless explicitly invalidated/restarted.
        fingerprint = (
            f"{file_path}:{token_tag}"
            if mode == "edit"
            else f"{file_path}:{mtime}:{token_tag}"
        )
        cached = self._apps.get(cache_key)
        if cached is not None and cached[0] == fingerprint:
            return cached[1]

        with self._lock:
            cached = self._apps.get(cache_key)
            if cached is not None and cached[0] == fingerprint:
                return cached[1]

            if cached is not None:
                _shutdown_sub_app(cached[1])

            built = _build_inprocess_starlette_app(
                file_path,
                mode=mode,
                include_code=include_code,
                show_tracebacks=True,
                port=port,
                tester_token=tester_token,
                api_url=api_url,
                notebook_id=notebook_id,
            )
            self._apps[cache_key] = (fingerprint, built)
            logger.info(
                "Mounted in-process marimo app key=%s mode=%s user=%s (%s)",
                resource_key,
                mode,
                user_id or "anon",
                file_path,
            )
            return built

    def invalidate(
        self,
        resource_key: str,
        mode: InProcessMode | None = None,
        user_id: str | None = None,
    ) -> None:
        with self._lock:
            keys = [
                k
                for k in list(self._apps.keys())
                if k[0] == resource_key
                and (mode is None or k[1] == mode)
                and (user_id is None or k[2] == user_id)
            ]
            for k in keys:
                entry = self._apps.pop(k, None)
                if entry is not None:
                    _shutdown_sub_app(entry[1])

    def shutdown_all(self) -> None:
        with self._lock:
            for k in list(self._apps.keys()):
                entry = self._apps.pop(k, None)
                if entry is not None:
                    _shutdown_sub_app(entry[1])


marimo_registry = MarimoEmbedRegistry()
