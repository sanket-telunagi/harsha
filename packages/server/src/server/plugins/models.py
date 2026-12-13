from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, Literal

import msgspec

from server.errors import TesterError

PLUGIN_MANIFEST_FILE = "harsha-plugin.json"
PLUGIN_ID_RE = re.compile(r"^[a-z][a-z0-9-]{1,62}$")

PluginUiMode = Literal["esm", "iframe", "marimo", "none"]
PluginLaunchMode = Literal["page", "modal", "new_tab"]
PluginBackendRuntime = Literal["uv", "python", "marimo", "custom", "none"]
PluginMarimoMode = Literal["run", "edit"]
PluginVisibility = Literal["authenticated", "team", "admin"]
PluginTeamRole = Literal["viewer", "member", "editor", "owner"]
PluginStatus = Literal["disabled", "stopped", "starting", "running", "error", "ui-only"]
PluginScope = Literal["global", "user"]

_TEAM_ROLE_ORDER: dict[str, int] = {
    "viewer": 0,
    "member": 1,
    "editor": 2,
    "owner": 3,
}


def team_role_rank(role: str | None) -> int:
    if not role:
        return -1
    return _TEAM_ROLE_ORDER.get(role.lower(), -1)


class PluginUiConfig(msgspec.Struct, rename="camel", forbid_unknown_fields=True):
    mode: PluginUiMode = "esm"
    entry: str = "web/dist/index.js"
    css: str | None = None
    html: str = "web/dist/index.html"
    notebook: str = "app.py"
    marimo_mode: PluginMarimoMode = "run"
    dev_url: str | None = None
    launch_mode: PluginLaunchMode = "page"
    allow_iframe_same_origin: bool = False


class PluginBackendConfig(msgspec.Struct, rename="camel", forbid_unknown_fields=True):
    runtime: PluginBackendRuntime = "none"
    command: list[str] = msgspec.field(default_factory=list)
    working_dir: str = "."
    health_path: str = "/health"
    startup_timeout_ms: int = 15000
    request_timeout_ms: int = 60000
    lazy_start: bool = True
    inherit_internal_libs: bool = True
    inherit_external_libs: bool = True
    env: dict[str, str] = msgspec.field(default_factory=dict)


class PluginAccessConfig(msgspec.Struct, rename="camel", forbid_unknown_fields=True):
    visibility: PluginVisibility = "authenticated"
    min_team_role: PluginTeamRole = "viewer"
    allowed_teams: list[str] = msgspec.field(default_factory=list)
    allowed_users: list[str] = msgspec.field(default_factory=list)


class PluginManifest(msgspec.Struct, rename="camel", forbid_unknown_fields=True):
    id: str
    name: str
    version: str = "0.1.0"
    description: str = ""
    icon: str = "puzzle"
    category: str = "Internal"
    author: str = ""
    ui: PluginUiConfig = msgspec.field(default_factory=PluginUiConfig)
    backend: PluginBackendConfig = msgspec.field(default_factory=PluginBackendConfig)
    capabilities: list[str] = msgspec.field(default_factory=list)
    access: PluginAccessConfig = msgspec.field(default_factory=PluginAccessConfig)
    mcp_proxy_path: str | None = None
    schema: str | None = msgspec.field(name="$schema", default=None)


class PluginLinkRecord(msgspec.Struct, rename="camel", frozen=True):
    id: str
    path: str
    enabled: bool = True
    dev_ui_url: str | None = None
    source: str = "linked"


class PluginDiscoveryError(msgspec.Struct, rename="camel", frozen=True):
    path: str
    message: str


class PluginSummary(msgspec.Struct, rename="camel", frozen=True):
    id: str
    name: str
    version: str
    description: str
    icon: str
    category: str
    author: str
    source: str
    root_dir: str
    enabled: bool
    ui_mode: PluginUiMode
    launch_mode: PluginLaunchMode
    backend_runtime: PluginBackendRuntime
    status: PluginStatus
    port: int | None = None
    pid: int | None = None
    last_error: str | None = None
    has_dev_url: bool = False
    capabilities: list[str] = msgspec.field(default_factory=list)
    scope: PluginScope = "global"
    owner_user_id: str | None = None


class PluginDetail(msgspec.Struct, rename="camel", frozen=True):
    id: str
    name: str
    version: str
    description: str
    icon: str
    category: str
    author: str
    source: str
    root_dir: str
    enabled: bool
    ui: PluginUiConfig
    backend_runtime: PluginBackendRuntime
    health_path: str
    lazy_start: bool
    inherit_internal_libs: bool
    inherit_external_libs: bool
    capabilities: list[str]
    access: PluginAccessConfig
    status: PluginStatus
    port: int | None = None
    pid: int | None = None
    last_error: str | None = None
    effective_ui_entry_url: str | None = None
    effective_ui_css_url: str | None = None
    ui_asset_token: str | None = None
    scope: PluginScope = "global"
    owner_user_id: str | None = None


class LibraryDirectoryInfo(msgspec.Struct, rename="camel", frozen=True):
    role: str
    label: str
    path: str
    exists: bool
    entries: list[str]
    description: str


class PluginDirectoriesInfo(msgspec.Struct, rename="camel", frozen=True):
    data_dir: str
    lib_dir: str
    directories: list[LibraryDirectoryInfo]
    search_paths: list[str]
    linked_plugins: list[PluginLinkRecord]
    errors: list[PluginDiscoveryError]


def _validate_rel_path(value: str | None, field: str, fields: dict[str, str]) -> None:
    if not value:
        return
    p = Path(value)
    if p.is_absolute() or ".." in p.parts:
        fields[field] = (
            "Must be a relative path inside the plugin directory without '..'."
        )


def validate_manifest(manifest: PluginManifest) -> None:
    fields: dict[str, str] = {}
    if not PLUGIN_ID_RE.fullmatch(manifest.id):
        fields["id"] = (
            "Plugin id must match ^[a-z][a-z0-9-]{1,62}$ (lowercase letters, digits, dashes)."
        )
    if not manifest.name.strip():
        fields["name"] = "Plugin name cannot be empty."
    if not manifest.version.strip():
        fields["version"] = "Plugin version cannot be empty."

    _validate_rel_path(manifest.ui.entry, "ui.entry", fields)
    _validate_rel_path(manifest.ui.css, "ui.css", fields)
    _validate_rel_path(manifest.ui.html, "ui.html", fields)
    _validate_rel_path(manifest.ui.notebook, "ui.notebook", fields)
    _validate_rel_path(manifest.backend.working_dir, "backend.workingDir", fields)

    if manifest.ui.dev_url and not (
        manifest.ui.dev_url.startswith("http://127.0.0.1:")
        or manifest.ui.dev_url.startswith("http://localhost:")
        or manifest.ui.dev_url.startswith("https://")
    ):
        fields["ui.devUrl"] = (
            "devUrl must target http://127.0.0.1:<port>, http://localhost:<port>, or https://."
        )

    if manifest.backend.runtime != "none":
        is_marimo = manifest.backend.runtime == "marimo" or manifest.ui.mode == "marimo"
        if not is_marimo and not manifest.backend.command:
            fields["backend.command"] = (
                "backend.command is required when backend.runtime is not 'none' or 'marimo'."
            )
        if is_marimo and not manifest.ui.notebook.strip():
            fields["ui.notebook"] = "ui.notebook is required for Marimo plugins."
        if not manifest.backend.health_path.startswith("/"):
            fields["backend.healthPath"] = "healthPath must start with '/'."
        if manifest.backend.startup_timeout_ms < 500:
            fields["backend.startupTimeoutMs"] = "Must be at least 500 ms."
        if manifest.backend.request_timeout_ms < 500:
            fields["backend.requestTimeoutMs"] = "Must be at least 500 ms."

    if fields:
        raise TesterError(
            "plugins.invalid_manifest",
            "Plugin manifest failed validation.",
            422,
            fields=fields,
        )


def load_plugin_manifest(path: Path) -> PluginManifest:
    try:
        raw_text = path.read_text(encoding="utf-8")
        raw_obj = json.loads(raw_text)
    except FileNotFoundError as exc:
        raise TesterError(
            "plugins.manifest_missing",
            f"Plugin manifest not found: {path}",
            404,
        ) from exc
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise TesterError(
            "plugins.invalid_manifest",
            f"Could not parse {path.name}: {exc}",
            422,
        ) from exc

    if not isinstance(raw_obj, dict):
        raise TesterError(
            "plugins.invalid_manifest",
            f"{path.name} must be a JSON object.",
            422,
        )

    try:
        manifest = msgspec.convert(raw_obj, PluginManifest)
    except msgspec.ValidationError as exc:
        raise TesterError(
            "plugins.invalid_manifest",
            f"Invalid {path.name}: {exc}",
            422,
        ) from exc

    validate_manifest(manifest)
    return manifest


def plugin_manifest_schema() -> dict[str, Any]:
    schema = msgspec.json.schema(PluginManifest)
    schema["$schema"] = "https://json-schema.org/draft/2020-12/schema"
    schema["title"] = "Harsha Out-of-Tree Plugin Manifest (v1)"
    return schema
