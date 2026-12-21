from __future__ import annotations

import hashlib
import hmac
import logging
import secrets
import time
from pathlib import Path

from server.auth.actor import Actor
from server.config import Settings, internal_api_url, load_settings
from server.errors import TesterError
from server.paths import (
    get_data_dir,
    get_external_lib_dir,
    get_internal_lib_dir,
    get_lib_dir,
    get_plugin_data_dir,
    get_plugin_templates_dir,
    get_plugins_dir,
)
from server.plugins.models import (
    LibraryDirectoryInfo,
    PluginDetail,
    PluginDirectoriesInfo,
    PluginDiscoveryError,
    PluginMarimoMode,
    PluginStatus,
    PluginSummary,
    team_role_rank,
)
from server.plugins.paths import (
    bundled_sdk_dir,
    ensure_plugin_directories,
    list_library_entries,
    read_linked_plugins,
)
from server.plugins.registry import PluginRecord, PluginRegistry
from server.plugins.supervisor import PluginSupervisor, PluginWorker

logger = logging.getLogger(__name__)


class PluginService:
    """Coordinates JMeter-style library directories, plugin discovery, RBAC, and workers."""

    def __init__(
        self,
        settings: Settings | None = None,
        *,
        api_url: str | None = None,
    ) -> None:
        self._settings = settings or load_settings()
        self._api_url = api_url or internal_api_url(self._settings)
        self._registry = PluginRegistry()
        self._supervisor = PluginSupervisor()
        self._plugins: dict[str, PluginRecord] = {}
        self._user_plugins: dict[str, dict[str, PluginRecord]] = {}
        self._errors: list[PluginDiscoveryError] = []
        self._ui_hmac_key = secrets.token_bytes(32)

    @property
    def supervisor(self) -> PluginSupervisor:
        return self._supervisor

    @property
    def settings(self) -> Settings:
        return self._settings

    async def start(self) -> None:
        ensure_plugin_directories()
        self._plugins, self._errors = self._registry.discover(self._settings)
        for err in self._errors:
            logger.warning("Plugin discovery warning (%s): %s", err.path, err.message)

        for plugin in self._plugins.values():
            if (
                plugin.enabled
                and plugin.manifest.backend.runtime != "none"
                and not plugin.manifest.backend.lazy_start
            ):
                try:
                    await self._supervisor.ensure_worker(
                        plugin, settings=self._settings, api_url=self._api_url
                    )
                except TesterError as exc:
                    logger.error(
                        "Failed eager startup for plugin %s: %s",
                        plugin.manifest.id,
                        exc.message,
                    )

    async def close(self) -> None:
        await self._supervisor.close()

    async def reload(self, *, refresh_settings: bool = True) -> list[PluginSummary]:
        if refresh_settings:
            self._settings = load_settings()
        ensure_plugin_directories()
        new_plugins, new_errors = self._registry.discover(self._settings)

        for old_id, old_rec in self._plugins.items():
            new_rec = new_plugins.get(old_id)
            if (
                new_rec is None
                or not new_rec.enabled
                or new_rec.root_dir != old_rec.root_dir
                or new_rec.manifest.backend != old_rec.manifest.backend
            ):
                await self._supervisor.stop_worker(old_id, "global")

        self._plugins = new_plugins
        self._errors = new_errors
        for uid in list(self._user_plugins.keys()):
            await self.reload_user_plugins(uid)
        return [self._to_summary(rec) for rec in self._plugins.values()]

    async def reload_user_plugins(self, user_id: str) -> list[PluginSummary]:
        new_user, _ = self._registry.discover_user_plugins(user_id, self._settings)
        old_user = self._user_plugins.get(user_id, {})
        scope_key = f"user:{user_id}"
        for old_id, old_rec in old_user.items():
            new_rec = new_user.get(old_id)
            if (
                new_rec is None
                or not new_rec.enabled
                or new_rec.root_dir != old_rec.root_dir
                or new_rec.manifest.backend != old_rec.manifest.backend
                or new_rec.manifest.version != old_rec.manifest.version
            ):
                await self._supervisor.stop_worker(old_id, scope_key)
        self._user_plugins[user_id] = new_user
        return [self._to_summary(rec) for rec in new_user.values()]

    def _get_user_plugins(self, user_id: str) -> dict[str, PluginRecord]:
        cached = self._user_plugins.get(user_id)
        if cached is not None:
            return cached
        discovered, _ = self._registry.discover_user_plugins(user_id, self._settings)
        self._user_plugins[user_id] = discovered
        return discovered

    def can_access(self, actor: Actor, record: PluginRecord) -> bool:
        if not record.enabled:
            return False
        if record.scope == "user":
            return record.owner_user_id == actor.user_id
        access = record.manifest.access
        if actor.platform_role == "admin":
            return True
        if (
            access.allowed_users
            and actor.user_id not in access.allowed_users
            and actor.email not in access.allowed_users
        ):
            return False
        if access.allowed_teams and (
            actor.team_id is None or actor.team_id not in access.allowed_teams
        ):
            return False
        if access.visibility == "admin":
            return False
        if access.visibility == "team":
            if actor.team_id is None:
                return False
            return team_role_rank(actor.team_role) >= team_role_rank(
                access.min_team_role
            )
        return True

    def get_record(self, actor: Actor, plugin_id: str) -> PluginRecord:
        user_rec = self._get_user_plugins(actor.user_id).get(plugin_id)
        if user_rec is not None and self.can_access(actor, user_rec):
            return user_rec
        record = self._plugins.get(plugin_id)
        if record is None or not self.can_access(actor, record):
            raise TesterError(
                "plugins.not_found", f"Plugin '{plugin_id}' not found.", 404
            )
        return record

    def list_visible(self, actor: Actor) -> list[PluginSummary]:
        merged: dict[str, PluginRecord] = {
            pid: rec
            for pid, rec in self._plugins.items()
            if self.can_access(actor, rec)
        }
        for pid, rec in self._get_user_plugins(actor.user_id).items():
            if self.can_access(actor, rec):
                merged[pid] = rec
        out = [self._to_summary(rec) for rec in merged.values()]
        out.sort(key=lambda p: (0 if p.scope == "user" else 1, p.name.lower()))
        return out

    def issue_ui_asset_token(
        self, actor: Actor, plugin_id: str, ttl_seconds: int = 3600
    ) -> str:
        exp = int(time.time()) + ttl_seconds
        payload = f"{plugin_id}:{actor.user_id}:{exp}"
        sig = hmac.new(
            self._ui_hmac_key, payload.encode("utf-8"), hashlib.sha256
        ).hexdigest()
        return f"{actor.user_id}.{exp}.{sig}"

    def verify_ui_asset_token(self, token: str, plugin_id: str) -> PluginRecord | None:
        parts = token.split(".")
        if len(parts) != 3:
            return None
        user_id, exp_raw, sig = parts
        try:
            exp = int(exp_raw)
        except ValueError:
            return None
        if exp < int(time.time()):
            return None
        payload = f"{plugin_id}:{user_id}:{exp}"
        expected = hmac.new(
            self._ui_hmac_key, payload.encode("utf-8"), hashlib.sha256
        ).hexdigest()
        if not hmac.compare_digest(sig, expected):
            return None
        user_rec = self._get_user_plugins(user_id).get(plugin_id)
        if user_rec is not None and user_rec.enabled:
            return user_rec
        record = self._plugins.get(plugin_id)
        if record is None or not record.enabled:
            return None
        return record

    def get_detail(self, actor: Actor, plugin_id: str) -> PluginDetail:
        rec = self.get_record(actor, plugin_id)
        worker = self._supervisor.get_worker(plugin_id, rec.worker_scope_key)
        status = self._status_for(rec, worker)
        manifest = rec.manifest

        ui_entry_url: str | None = None
        ui_css_url: str | None = None
        if manifest.ui.mode == "esm":
            ui_entry_url = (
                rec.effective_dev_url
                or f"/api/plugins/{manifest.id}/ui/{manifest.ui.entry}?v={manifest.version}"
            )
            if manifest.ui.css:
                ui_css_url = f"/api/plugins/{manifest.id}/ui/{manifest.ui.css}?v={manifest.version}"
        elif manifest.ui.mode == "iframe":
            ui_entry_url = (
                rec.effective_dev_url
                or f"/api/plugins/{manifest.id}/ui/{manifest.ui.html}?v={manifest.version}"
            )
        elif manifest.ui.mode == "marimo":
            ui_entry_url = f"/api/plugins/{manifest.id}/marimo/"

        return PluginDetail(
            id=manifest.id,
            name=manifest.name,
            version=manifest.version,
            description=manifest.description,
            icon=manifest.icon,
            category=manifest.category,
            author=manifest.author,
            source=rec.source,
            root_dir=str(rec.root_dir),
            enabled=rec.enabled,
            ui=manifest.ui,
            backend_runtime=manifest.backend.runtime,
            health_path=manifest.backend.health_path,
            lazy_start=manifest.backend.lazy_start,
            inherit_internal_libs=manifest.backend.inherit_internal_libs,
            inherit_external_libs=manifest.backend.inherit_external_libs,
            capabilities=manifest.capabilities,
            access=manifest.access,
            status=status,
            port=worker.port if worker else None,
            pid=worker.process.pid if worker else None,
            last_error=self._supervisor.get_error(manifest.id, rec.worker_scope_key),
            effective_ui_entry_url=ui_entry_url,
            effective_ui_css_url=ui_css_url,
            ui_asset_token=self.issue_ui_asset_token(actor, manifest.id),
            scope=rec.scope,
            owner_user_id=rec.owner_user_id,
        )

    async def ensure_worker(
        self,
        actor: Actor,
        plugin_id: str,
        *,
        api_url: str | None = None,
        marimo_mode: PluginMarimoMode | None = None,
    ) -> tuple[PluginRecord, PluginWorker]:
        record = self.get_record(actor, plugin_id)
        worker = await self._supervisor.ensure_worker(
            record,
            settings=self._settings,
            api_url=api_url or self._api_url,
            marimo_mode=marimo_mode,
        )
        return record, worker

    async def restart_plugin(
        self,
        actor: Actor,
        plugin_id: str,
        *,
        api_url: str | None = None,
        marimo_mode: PluginMarimoMode | None = None,
    ) -> PluginDetail:
        record = self.get_record(actor, plugin_id)
        if (
            record.manifest.backend.runtime != "none"
            or record.manifest.ui.mode == "marimo"
        ):
            await self._supervisor.restart_worker(
                record,
                settings=self._settings,
                api_url=api_url or self._api_url,
                marimo_mode=marimo_mode,
            )
        return self.get_detail(actor, plugin_id)

    async def stop_plugin(self, actor: Actor, plugin_id: str) -> PluginDetail:
        record = self.get_record(actor, plugin_id)
        await self._supervisor.stop_worker(plugin_id, record.worker_scope_key)
        return self.get_detail(actor, plugin_id)

    def directories_info(self) -> PluginDirectoriesInfo:
        internal_dir = get_internal_lib_dir()
        ext_dir = get_plugins_dir()
        external_dir = get_external_lib_dir()
        plugin_data_dir = get_plugin_data_dir()
        templates_dir = get_plugin_templates_dir()
        sdk_dir = bundled_sdk_dir()

        directories = [
            LibraryDirectoryInfo(
                role="bundled-sdk",
                label="Core Plugin SDK (Bundled)",
                path=str(sdk_dir),
                exists=sdk_dir.is_dir(),
                entries=list_library_entries(sdk_dir),
                description="Built-in `harsha_plugin_sdk` added to worker PYTHONPATH.",
            ),
            LibraryDirectoryInfo(
                role="internal",
                label="Internal Libraries (lib/internal)",
                path=str(internal_dir),
                exists=internal_dir.is_dir(),
                entries=list_library_entries(internal_dir),
                description="Platform-managed shared modules and wheels for internal plugins.",
            ),
            LibraryDirectoryInfo(
                role="ext",
                label="Out-of-Tree Plugins (lib/ext)",
                path=str(ext_dir),
                exists=ext_dir.is_dir(),
                entries=list_library_entries(ext_dir),
                description="Installed plugin directories (`harsha-plugin.json`), outside tester_rs Git.",
            ),
            LibraryDirectoryInfo(
                role="external",
                label="External Libraries (lib/external)",
                path=str(external_dir),
                exists=external_dir.is_dir(),
                entries=list_library_entries(external_dir),
                description="Proprietary company SDKs, shared wheels, and custom Python modules.",
            ),
            LibraryDirectoryInfo(
                role="plugin-data",
                label="Plugin Runtime Data (plugin_data)",
                path=str(plugin_data_dir),
                exists=plugin_data_dir.is_dir(),
                entries=list_library_entries(plugin_data_dir),
                description="Mutable per-plugin state directories (`HARSHA_PLUGIN_DATA_DIR`).",
            ),
            LibraryDirectoryInfo(
                role="templates",
                label="Starter Templates (plugin-templates)",
                path=str(templates_dir),
                exists=templates_dir.is_dir(),
                entries=list_library_entries(templates_dir),
                description="Starter plugin scaffolds for `harsha plugins init`.",
            ),
        ]

        for extra_idx, raw_path in enumerate(
            self._settings.plugins.external_lib_paths, start=1
        ):
            p = Path(raw_path).expanduser()
            directories.append(
                LibraryDirectoryInfo(
                    role="external-extra",
                    label=f"Configured External Lib #{extra_idx}",
                    path=str(p),
                    exists=p.is_dir(),
                    entries=list_library_entries(p),
                    description="Extra external library path from `tester.toml` (`plugins.external_lib_paths`).",
                )
            )

        return PluginDirectoriesInfo(
            data_dir=str(get_data_dir()),
            lib_dir=str(get_lib_dir()),
            directories=directories,
            search_paths=list(self._settings.plugins.search_paths),
            linked_plugins=read_linked_plugins(),
            errors=list(self._errors),
        )

    def _status_for(
        self, rec: PluginRecord, worker: PluginWorker | None
    ) -> PluginStatus:
        if not rec.enabled:
            return "disabled"
        if rec.manifest.backend.runtime == "none":
            return "ui-only"
        if worker is not None:
            return "running"
        if self._supervisor.get_error(rec.manifest.id, rec.worker_scope_key):
            return "error"
        return "stopped"

    def _to_summary(self, rec: PluginRecord) -> PluginSummary:
        worker = self._supervisor.get_worker(rec.manifest.id, rec.worker_scope_key)
        m = rec.manifest
        return PluginSummary(
            id=m.id,
            name=m.name,
            version=m.version,
            description=m.description,
            icon=m.icon,
            category=m.category,
            author=m.author,
            source=rec.source,
            root_dir=str(rec.root_dir),
            enabled=rec.enabled,
            ui_mode=m.ui.mode,
            launch_mode=m.ui.launch_mode,
            backend_runtime=m.backend.runtime,
            status=self._status_for(rec, worker),
            port=worker.port if worker else None,
            pid=worker.process.pid if worker else None,
            last_error=self._supervisor.get_error(m.id, rec.worker_scope_key),
            has_dev_url=bool(rec.effective_dev_url),
            capabilities=list(m.capabilities),
            scope=rec.scope,
            owner_user_id=rec.owner_user_id,
        )
