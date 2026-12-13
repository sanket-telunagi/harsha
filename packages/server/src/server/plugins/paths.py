from __future__ import annotations

import contextlib
import json
import os
from pathlib import Path

from server.config import Settings
from server.errors import TesterError
from server.paths import (
    get_external_lib_dir,
    get_internal_lib_dir,
    get_lib_dir,
    get_plugin_data_dir,
    get_plugin_templates_dir,
    get_plugins_dir,
    get_user_plugin_data_dir,
)
from server.plugins.models import PLUGIN_ID_RE, PluginLinkRecord

LINKS_FILENAME = ".links.json"

_DIR_READMES: dict[str, str] = {
    "internal": (
        "Harsha Internal Library Directory (JMeter-style `lib/internal/`)\n"
        "================================================================\n"
        "Place platform-managed shared Python modules, packages, or .whl/.zip\n"
        "archives here. They are automatically added to PYTHONPATH for all\n"
        "plugin workers with `backend.inheritInternalLibs = true`.\n"
    ),
    "ext": (
        "Harsha Plugin Extensions Directory (JMeter-style `lib/ext/`)\n"
        "=============================================================\n"
        "Place out-of-tree plugin folders (each containing `harsha-plugin.json`)\n"
        "here, or link external private Git repositories with:\n"
        "  uv run harsha plugins link <path-to-private-repo>\n"
    ),
    "external": (
        "Harsha External Shared Libraries Directory (JMeter-style `lib/external/`)\n"
        "=========================================================================\n"
        "Place company-specific proprietary Python SDKs, internal helper modules,\n"
        "or .whl/.zip archives here. They are automatically added to PYTHONPATH for\n"
        "plugin workers with `backend.inheritExternalLibs = true`.\n"
    ),
}


def bundled_sdk_dir() -> Path:
    return Path(__file__).resolve().parent / "sdk"


def ensure_plugin_directories() -> dict[str, Path]:
    lib_dir = get_lib_dir()
    internal_dir = get_internal_lib_dir()
    ext_dir = get_plugins_dir()
    external_dir = get_external_lib_dir()
    data_dir = get_plugin_data_dir()

    for key, path in (
        ("lib", lib_dir),
        ("internal", internal_dir),
        ("ext", ext_dir),
        ("external", external_dir),
        ("plugin_data", data_dir),
    ):
        path.mkdir(parents=True, exist_ok=True)
        readme_text = _DIR_READMES.get(key)
        if readme_text:
            readme_file = path / "README.txt"
            if not readme_file.exists():
                with contextlib.suppress(OSError):
                    readme_file.write_text(readme_text, encoding="utf-8")

    return {
        "lib": lib_dir,
        "internal": internal_dir,
        "ext": ext_dir,
        "external": external_dir,
        "plugin_data": data_dir,
        "templates": get_plugin_templates_dir(),
    }


def validate_plugin_id(plugin_id: str) -> str:
    if not PLUGIN_ID_RE.fullmatch(plugin_id):
        raise TesterError(
            "plugins.invalid_id",
            "Invalid plugin identifier.",
            400,
        )
    return plugin_id


def plugin_runtime_data_dir(plugin_id: str, owner_user_id: str | None = None) -> Path:
    safe_id = validate_plugin_id(plugin_id)
    root = (
        get_user_plugin_data_dir(owner_user_id)
        if owner_user_id
        else get_plugin_data_dir()
    )
    root.mkdir(parents=True, exist_ok=True)
    target = root / safe_id
    target.mkdir(parents=True, exist_ok=True)
    return target


def links_registry_path() -> Path:
    return get_plugins_dir() / LINKS_FILENAME


def read_linked_plugins() -> list[PluginLinkRecord]:
    path = links_registry_path()
    if not path.is_file():
        return []
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return []
    if not isinstance(raw, list):
        return []
    records: list[PluginLinkRecord] = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        pid = str(item.get("id") or "").strip()
        ppath = str(item.get("path") or "").strip()
        if not pid or not ppath:
            continue
        records.append(
            PluginLinkRecord(
                id=pid,
                path=ppath,
                enabled=bool(item.get("enabled", True)),
                dev_ui_url=(
                    str(item["devUiUrl"])
                    if item.get("devUiUrl")
                    else (str(item["dev_ui_url"]) if item.get("dev_ui_url") else None)
                ),
                source="linked",
            )
        )
    return records


def write_linked_plugins(records: list[PluginLinkRecord]) -> None:
    path = links_registry_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = [
        {
            "id": r.id,
            "path": r.path,
            "enabled": r.enabled,
            **({"devUiUrl": r.dev_ui_url} if r.dev_ui_url else {}),
        }
        for r in records
    ]
    path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")


def list_library_entries(directory: Path) -> list[str]:
    """List discoverable modules, packages, wheels, and plugin folders in a directory."""
    if not directory.is_dir():
        return []
    entries: list[str] = []
    try:
        for child in sorted(directory.iterdir(), key=lambda p: p.name.lower()):
            if child.name.startswith(".") or child.name in {
                "__pycache__",
                "README.txt",
            }:
                continue
            if child.is_dir() or child.suffix.lower() in {".py", ".whl", ".zip"}:
                entries.append(child.name)
    except OSError:
        return []
    return entries


def _expand_lib_dir(directory: Path) -> list[str]:
    if not directory.is_dir():
        return []
    paths = [str(directory)]
    try:
        for child in sorted(directory.iterdir(), key=lambda p: p.name.lower()):
            if child.is_file() and child.suffix.lower() in {".whl", ".zip"}:
                paths.append(str(child))
    except OSError:
        pass
    return paths


def build_pythonpath_entries(
    *,
    plugin_root: Path,
    working_dir: Path,
    settings: Settings,
    inherit_internal_libs: bool,
    inherit_external_libs: bool,
    existing_pythonpath: str | None = None,
) -> list[str]:
    entries: list[str] = []
    for candidate in (working_dir, plugin_root):
        s = str(candidate)
        if s not in entries:
            entries.append(s)

    if inherit_internal_libs:
        internal_candidates = [
            bundled_sdk_dir(),
            get_internal_lib_dir(),
            *(Path(p).expanduser() for p in settings.plugins.internal_lib_paths if p),
        ]
        for lib_dir in internal_candidates:
            for item in _expand_lib_dir(lib_dir):
                if item not in entries:
                    entries.append(item)

    if inherit_external_libs:
        external_candidates = [
            get_external_lib_dir(),
            *(Path(p).expanduser() for p in settings.plugins.external_lib_paths if p),
        ]
        for lib_dir in external_candidates:
            for item in _expand_lib_dir(lib_dir):
                if item not in entries:
                    entries.append(item)

    if existing_pythonpath:
        for part in existing_pythonpath.split(os.pathsep):
            if part and part not in entries:
                entries.append(part)

    return entries


def resolve_plugin_asset(plugin_root: Path, relative_path: str) -> Path:
    rel = Path(relative_path)
    if rel.is_absolute() or ".." in rel.parts:
        raise TesterError("plugins.invalid_asset", "Invalid plugin asset path.", 400)
    resolved_root = plugin_root.resolve()
    candidate = (resolved_root / rel).resolve()
    if not candidate.is_relative_to(resolved_root):
        raise TesterError("plugins.invalid_asset", "Plugin asset escapes root.", 403)
    return candidate
