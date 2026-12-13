from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

from server.config import Settings
from server.errors import TesterError
from server.paths import get_plugins_dir, get_user_plugins_dir
from server.plugins.models import (
    PLUGIN_MANIFEST_FILE,
    PluginDiscoveryError,
    PluginManifest,
    load_plugin_manifest,
)
from server.plugins.paths import read_linked_plugins


@dataclass(frozen=True, slots=True)
class PluginRecord:
    manifest: PluginManifest
    root_dir: Path
    source: str
    enabled: bool = True
    dev_ui_url_override: str | None = None
    extra_env: dict[str, str] = field(default_factory=dict)
    scope: Literal["global", "user"] = "global"
    owner_user_id: str | None = None
    scope_key_override: str | None = None

    @property
    def effective_dev_url(self) -> str | None:
        return self.dev_ui_url_override or self.manifest.ui.dev_url

    @property
    def worker_scope_key(self) -> str:
        if self.scope_key_override:
            return self.scope_key_override
        if self.scope == "user" and self.owner_user_id:
            return f"user:{self.owner_user_id}"
        return "global"


class PluginRegistry:
    """Discovers out-of-tree plugins from `lib/ext/`, `search_paths`, and linked repos."""

    def discover(
        self, settings: Settings
    ) -> tuple[dict[str, PluginRecord], list[PluginDiscoveryError]]:
        plugins: dict[str, PluginRecord] = {}
        errors: list[PluginDiscoveryError] = []
        disabled_ids = set(settings.plugins.disabled)

        def register_dir(
            plugin_dir: Path,
            *,
            source: str,
            enabled: bool = True,
            dev_ui_url_override: str | None = None,
            extra_env: dict[str, str] | None = None,
            override_existing: bool = False,
        ) -> None:
            manifest_path = plugin_dir / PLUGIN_MANIFEST_FILE
            if not manifest_path.is_file():
                errors.append(
                    PluginDiscoveryError(
                        path=str(plugin_dir),
                        message=f"Missing {PLUGIN_MANIFEST_FILE}.",
                    )
                )
                return
            try:
                manifest = load_plugin_manifest(manifest_path)
            except TesterError as exc:
                detail = f"{exc.message} ({exc.fields})" if exc.fields else exc.message
                errors.append(
                    PluginDiscoveryError(path=str(manifest_path), message=detail)
                )
                return

            if manifest.id in plugins and not override_existing:
                errors.append(
                    PluginDiscoveryError(
                        path=str(manifest_path),
                        message=(
                            f"Duplicate plugin id '{manifest.id}' ignored "
                            f"(already loaded from {plugins[manifest.id].root_dir})."
                        ),
                    )
                )
                return

            is_enabled = enabled and (manifest.id not in disabled_ids)
            plugins[manifest.id] = PluginRecord(
                manifest=manifest,
                root_dir=plugin_dir.resolve(),
                source=source,
                enabled=is_enabled,
                dev_ui_url_override=dev_ui_url_override,
                extra_env=dict(extra_env or {}),
            )

        # 1. JMeter-style `lib/ext/` directory
        ext_dir = get_plugins_dir()
        if ext_dir.is_dir():
            for child in sorted(ext_dir.iterdir(), key=lambda p: p.name.lower()):
                if not child.is_dir() or child.name.startswith("."):
                    continue
                if (child / PLUGIN_MANIFEST_FILE).is_file():
                    register_dir(child, source="lib/ext")

        # 2. Additional search_paths from tester.toml
        for raw_search in settings.plugins.search_paths:
            if not raw_search.strip():
                continue
            search_dir = Path(raw_search).expanduser()
            if not search_dir.is_dir():
                errors.append(
                    PluginDiscoveryError(
                        path=str(search_dir),
                        message="Configured search_path directory does not exist.",
                    )
                )
                continue
            if (search_dir / PLUGIN_MANIFEST_FILE).is_file():
                register_dir(search_dir, source="search_path")
            else:
                for child in sorted(search_dir.iterdir(), key=lambda p: p.name.lower()):
                    if not child.is_dir() or child.name.startswith("."):
                        continue
                    if (child / PLUGIN_MANIFEST_FILE).is_file():
                        register_dir(child, source="search_path")

        # 3. CLI-linked independent Git repositories (.links.json)
        for link in read_linked_plugins():
            link_dir = Path(link.path).expanduser()
            if not link_dir.is_dir():
                errors.append(
                    PluginDiscoveryError(
                        path=str(link_dir),
                        message=f"Linked plugin '{link.id}' directory does not exist.",
                    )
                )
                continue
            register_dir(
                link_dir,
                source="linked",
                enabled=link.enabled,
                dev_ui_url_override=link.dev_ui_url,
                override_existing=True,
            )

        # 4. Explicit [[plugins.links]] from tester.toml (highest precedence)
        for cfg_link in settings.plugins.links:
            if not cfg_link.path.strip():
                continue
            link_dir = Path(cfg_link.path).expanduser()
            if not link_dir.is_dir():
                errors.append(
                    PluginDiscoveryError(
                        path=str(link_dir),
                        message="Configured tester.toml plugin link does not exist.",
                    )
                )
                continue
            register_dir(
                link_dir,
                source="config",
                enabled=cfg_link.enabled,
                dev_ui_url_override=cfg_link.dev_ui_url,
                extra_env=cfg_link.env,
                override_existing=True,
            )

        return plugins, errors

    def discover_user_plugins(
        self, user_id: str, settings: Settings
    ) -> tuple[dict[str, PluginRecord], list[PluginDiscoveryError]]:
        plugins: dict[str, PluginRecord] = {}
        errors: list[PluginDiscoveryError] = []
        disabled_ids = set(settings.plugins.disabled)
        user_plugins_dir = get_user_plugins_dir(user_id)
        if not user_plugins_dir.is_dir():
            return plugins, errors

        for child in sorted(user_plugins_dir.iterdir(), key=lambda p: p.name.lower()):
            if not child.is_dir() or child.name.startswith("."):
                continue
            manifest_path = child / PLUGIN_MANIFEST_FILE
            if not manifest_path.is_file():
                continue
            try:
                manifest = load_plugin_manifest(manifest_path)
            except TesterError as exc:
                detail = f"{exc.message} ({exc.fields})" if exc.fields else exc.message
                errors.append(
                    PluginDiscoveryError(path=str(manifest_path), message=detail)
                )
                continue
            plugins[manifest.id] = PluginRecord(
                manifest=manifest,
                root_dir=child.resolve(),
                source="user",
                enabled=manifest.id not in disabled_ids,
                scope="user",
                owner_user_id=user_id,
            )

        return plugins, errors
