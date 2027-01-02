import os
import sys
from pathlib import Path
from typing import Any, cast

import platformdirs


def get_bundle_dir() -> Path:
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPATH"):
        return Path(cast(Any, sys)._MEIPATH)
    return Path(__file__).resolve().parent.parent.parent.parent


def _install_root_candidates() -> list[Path]:
    """Return candidate installation roots (`<install>`) for portable and patched layouts."""
    candidates: list[Path] = []
    portable_app = _portable_app_dir()
    if portable_app is not None:
        release_root = portable_app.parent
        candidates.append(release_root)
        # Patched release layout: <install>/releases/<id>/app -> <install> is release_root.parents[1].
        if len(release_root.parents) >= 2 and release_root.parent.name == "releases":
            candidates.append(release_root.parents[1])
    if getattr(sys, "frozen", False):
        candidates.append(Path(sys.executable).resolve().parent)
    return candidates


def find_install_manifest_path() -> Path | None:
    """Return the path to `install-manifest.json` from the active portable/installed root if present."""
    for root in _install_root_candidates():
        manifest_path = root / "install-manifest.json"
        if manifest_path.is_file():
            return manifest_path
    return None


def read_install_manifest() -> dict[str, Any] | None:
    """Load `install-manifest.json` from the active portable/installed root if present."""
    import json

    for root in _install_root_candidates():
        manifest_path = root / "install-manifest.json"
        if manifest_path.is_file():
            try:
                raw = json.loads(manifest_path.read_text(encoding="utf-8-sig"))
                if isinstance(raw, dict):
                    return raw
            except (OSError, ValueError):
                continue
    return None


def get_data_dir() -> Path:
    override = os.environ.get("HARSHA_DATA_DIR") or os.environ.get("TESTER_DATA_DIR")
    if override:
        return Path(override)
    if getattr(sys, "frozen", False):
        portable_data = Path(sys.executable).resolve().parent / "data"
        if portable_data.is_dir():
            return portable_data
    manifest = read_install_manifest()
    if manifest is not None and isinstance(manifest.get("data_dir"), str) and manifest["data_dir"].strip():
        return Path(manifest["data_dir"])
    for root in _install_root_candidates():
        portable_data = root / "data"
        if portable_data.is_dir():
            return portable_data
    tester_dir = Path(platformdirs.user_data_dir("Tester", appauthor=False))
    if tester_dir.is_dir():
        return tester_dir
    legacy_dir = Path(platformdirs.user_data_dir("Harsha", appauthor=False))
    if legacy_dir.is_dir():
        return legacy_dir
    return tester_dir


def get_db_path() -> Path:
    override = os.environ.get("HARSHA_DB_PATH") or os.environ.get("TESTER_DB_PATH")
    if override:
        return Path(override)
    return get_data_dir() / "tester.sqlite3"


def get_config_path() -> Path:
    override = os.environ.get("HARSHA_CONFIG_FILE") or os.environ.get(
        "TESTER_CONFIG_FILE"
    )
    if override:
        return Path(override)
    return get_data_dir() / "tester.toml"


def _portable_app_dir() -> Path | None:
    """Return `<release>/app` when executing from a portable runtime (`app/runtime/python.exe`)."""
    pkg_path = Path(__file__).resolve()
    # .../app/runtime/Lib/site-packages/server/paths.py -> parents[4] is `app`
    if len(pkg_path.parents) >= 5:
        candidate = pkg_path.parents[4]
        if candidate.name == "app" and (candidate / "runtime").is_dir():
            return candidate
    return None


def get_tools_dir() -> Path:
    """Directory of in-tree tool packages (`<package>/tool.json`)."""
    override = os.environ.get("HARSHA_TOOLS_DIR") or os.environ.get("TESTER_TOOLS_DIR")
    if override:
        return Path(override)
    if getattr(sys, "frozen", False):
        return get_bundle_dir() / "tools"
    portable_app = _portable_app_dir()
    if portable_app is not None and (portable_app / "tools").is_dir():
        return portable_app / "tools"
    return Path(__file__).resolve().parents[4] / "tools"


def get_log_dir() -> Path:
    override = os.environ.get("HARSHA_LOG_DIR") or os.environ.get("TESTER_LOG_DIR")
    if override:
        return Path(override)
    return get_data_dir() / "logs"


def get_log_path() -> Path:
    return get_log_dir() / "tester.log"


def get_notebooks_dir() -> Path:
    override = os.environ.get("HARSHA_NOTEBOOKS_DIR") or os.environ.get(
        "TESTER_NOTEBOOKS_DIR"
    )
    if override:
        return Path(override)
    return get_data_dir() / "notebooks"


def get_marimo_dir() -> Path:
    """App-managed directory for Marimo config, cache, and state (never `~/.config/marimo`)."""
    override = os.environ.get("HARSHA_MARIMO_DIR") or os.environ.get(
        "TESTER_MARIMO_DIR"
    )
    if override:
        return Path(override)
    return get_data_dir() / "marimo"


def get_marimo_config_home() -> Path:
    return get_marimo_dir() / "config"


def get_marimo_cache_home() -> Path:
    return get_marimo_dir() / "cache"


def get_marimo_state_home() -> Path:
    return get_marimo_dir() / "state"


def marimo_env_vars() -> dict[str, str]:
    """Ensure app-scoped XDG dirs exist and return env vars isolating Marimo metadata."""
    config_home = get_marimo_config_home()
    cache_home = get_marimo_cache_home()
    state_home = get_marimo_state_home()
    for d in (config_home / "marimo", cache_home / "marimo", state_home / "marimo"):
        d.mkdir(parents=True, exist_ok=True)
    config_file = config_home / "marimo" / "marimo.toml"
    if not config_file.exists():
        config_file.touch()
    return {
        "XDG_CONFIG_HOME": str(config_home),
        "XDG_CACHE_HOME": str(cache_home),
        "XDG_STATE_HOME": str(state_home),
    }


def ensure_marimo_xdg_env() -> dict[str, str]:
    """Apply app-scoped XDG env vars to the current process before Marimo reads config."""
    env_vars = marimo_env_vars()
    changed = any(os.environ.get(k) != v for k, v in env_vars.items())
    os.environ.update(env_vars)
    if changed:
        mod = sys.modules.get("marimo._config.utils")
        if mod is not None:
            getter = getattr(mod, "get_user_config_path", None)
            cache_clear = getattr(getter, "cache_clear", None)
            if callable(cache_clear):
                cache_clear()
    return env_vars


def get_lib_dir() -> Path:
    """Root JMeter-style library directory (`internal/`, `ext/`, `external/`)."""
    override = os.environ.get("HARSHA_LIB_DIR") or os.environ.get("TESTER_LIB_DIR")
    if override:
        return Path(override)
    return get_data_dir() / "lib"


def get_internal_lib_dir() -> Path:
    """Internal platform-managed shared Python libraries (`lib/internal/`)."""
    override = os.environ.get("HARSHA_INTERNAL_LIB_DIR") or os.environ.get(
        "TESTER_INTERNAL_LIB_DIR"
    )
    if override:
        return Path(override)
    return get_lib_dir() / "internal"


def get_plugins_dir() -> Path:
    """Out-of-tree custom plugin packages (`lib/ext/<plugin-id>/harsha-plugin.json`)."""
    override = os.environ.get("HARSHA_PLUGINS_DIR") or os.environ.get(
        "TESTER_PLUGINS_DIR"
    )
    if override:
        return Path(override)
    return get_lib_dir() / "ext"


def get_external_lib_dir() -> Path:
    """External / proprietary shared Python libraries (`lib/external/`)."""
    override = os.environ.get("HARSHA_EXTERNAL_LIB_DIR") or os.environ.get(
        "TESTER_EXTERNAL_LIB_DIR"
    )
    if override:
        return Path(override)
    return get_lib_dir() / "external"


def get_managed_packages_dir() -> Path:
    """Deduplicated managed site-packages directory for Marimo notebooks (`lib/managed/site-packages`)."""
    override = os.environ.get("HARSHA_MANAGED_PACKAGES_DIR") or os.environ.get(
        "TESTER_MANAGED_PACKAGES_DIR"
    )
    if override:
        return Path(override)
    return get_lib_dir() / "managed" / "site-packages"


def get_managed_uv_cache_dir() -> Path:
    """Content-addressed uv cache shared across managed notebook package installs."""
    override = os.environ.get("HARSHA_MANAGED_UV_CACHE_DIR") or os.environ.get(
        "TESTER_MANAGED_UV_CACHE_DIR"
    )
    if override:
        return Path(override)
    return get_lib_dir() / "managed" / "uv-cache"


def get_plugin_data_dir() -> Path:
    """Mutable per-plugin runtime storage (`plugin_data/<plugin-id>/`)."""
    override = os.environ.get("HARSHA_PLUGIN_DATA_DIR") or os.environ.get(
        "TESTER_PLUGIN_DATA_DIR"
    )
    if override:
        return Path(override)
    return get_data_dir() / "plugin_data"


def get_plugin_templates_dir() -> Path:
    """Directory of starter plugin templates (`plugin-templates/`)."""
    override = os.environ.get("HARSHA_PLUGIN_TEMPLATES_DIR") or os.environ.get(
        "TESTER_PLUGIN_TEMPLATES_DIR"
    )
    if override:
        return Path(override)
    if getattr(sys, "frozen", False):
        return get_bundle_dir() / "plugin-templates"
    portable_app = _portable_app_dir()
    if portable_app is not None and (portable_app / "plugin-templates").is_dir():
        return portable_app / "plugin-templates"
    return Path(__file__).resolve().parents[4] / "plugin-templates"


def get_users_dir() -> Path:
    """Root directory for strictly per-user private workspaces and plugins."""
    override = os.environ.get("HARSHA_USERS_DIR") or os.environ.get("TESTER_USERS_DIR")
    if override:
        return Path(override)
    return get_data_dir() / "users"


def get_user_root_dir(user_id: str) -> Path:
    if (
        not user_id
        or "/" in user_id
        or "\\" in user_id
        or "\x00" in user_id
        or user_id in (".", "..")
    ):
        raise ValueError("Invalid user_id for directory path resolution.")
    users_root = get_users_dir().resolve()
    target = (users_root / user_id).resolve()
    if target.parent != users_root:
        raise ValueError("User directory escaped the configured users root.")
    return get_users_dir() / user_id


def get_user_ide_projects_dir(user_id: str) -> Path:
    return get_user_root_dir(user_id) / "ide_projects"


def get_user_plugins_dir(user_id: str) -> Path:
    return get_user_root_dir(user_id) / "plugins"


def get_user_plugin_data_dir(user_id: str) -> Path:
    return get_user_root_dir(user_id) / "plugin_data"


def get_user_ide_preview_data_dir(user_id: str) -> Path:
    return get_user_root_dir(user_id) / "ide_preview_data"


def resolve_static_dir() -> Path | None:
    """Locate the built frontend `dist/` directory without importing the Litestar app."""
    override = os.environ.get("TESTER_STATIC_DIR")
    if override:
        path = Path(override)
        if path.is_dir() and (path / "index.html").is_file():
            return path
    bundle_dist = get_bundle_dir() / "web" / "app" / "dist"
    if bundle_dist.is_dir() and (bundle_dist / "index.html").is_file():
        return bundle_dist
    repo_root = Path(__file__).resolve().parents[4]
    repo_dist = repo_root / "web" / "app" / "dist"
    if repo_dist.is_dir() and (repo_dist / "index.html").is_file():
        return repo_dist
    cwd_dist = Path.cwd() / "web" / "app" / "dist"
    if cwd_dist.is_dir() and (cwd_dist / "index.html").is_file():
        return cwd_dist
    data_dist = get_data_dir() / "dist"
    if data_dist.is_dir() and (data_dist / "index.html").is_file():
        return data_dist
    return None
