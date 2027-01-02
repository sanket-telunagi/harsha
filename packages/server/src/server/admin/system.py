"""System status, effective source-badged config, and SQLite snapshot manager."""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import platform
import re
import shutil
import sys
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

import apsw
import msgspec

from server.admin.mail_settings import get_smtp_view
from server.auth.repository import get_platform_settings_from_db
from server.backup.attach import snapshot_database
from server.config import Settings
from server.errors import TesterError
from server.paths import get_data_dir, get_db_path
from server.version import get_release_identity

ConfigSource = Literal["ENV", "TOML", "DB", "DEFAULT"]
_SAFE_SNAPSHOT_RE = re.compile(r"^tester-\d{8}-\d{6}(?:-[a-z0-9]+)?\.sqlite3$")


class EffectiveConfigEntry(msgspec.Struct, rename="camel", frozen=True):
    key: str
    category: str
    effective_value: str
    source: ConfigSource
    editable: bool
    is_secret: bool


class StorageSegment(msgspec.Struct, rename="camel", frozen=True):
    id: str
    label: str
    bytes: int


class SystemStatusResponse(msgspec.Struct, rename="camel", frozen=True):
    version: str
    git_sha: str
    build_seq: int
    python_version: str
    platform_label: str
    uptime_seconds: int
    started_at: int
    data_directory: str
    database_path: str
    database_bytes: int
    wal_bytes: int
    logs_db_bytes: int
    snapshots_bytes: int
    disk_total_bytes: int
    disk_free_bytes: int
    memory_rss_bytes: int | None
    supervisor_lock_held: bool
    active_asyncio_tasks: int
    active_tunnel_leases: int
    active_notebooks: int
    active_loadtest_runs: int
    storage_segments: list[StorageSegment]


class SnapshotItem(msgspec.Struct, rename="camel", frozen=True):
    filename: str
    bytes: int
    created_at: int


class SnapshotSettings(msgspec.Struct, rename="camel", frozen=True):
    enabled: bool = False
    interval_hours: int = 24
    max_keep: int = 7


class SnapshotListResponse(msgspec.Struct, rename="camel", frozen=True):
    items: list[SnapshotItem]
    settings: SnapshotSettings
    last_snapshot_at: int | None
    snapshots_dir: str


def _file_size(path: Path) -> int:
    try:
        return path.stat().st_size if path.is_file() else 0
    except OSError:
        return 0


def _dir_size(path: Path) -> int:
    if not path.is_dir():
        return 0
    total = 0
    try:
        for entry in path.iterdir():
            if entry.is_file():
                total += entry.stat().st_size
    except OSError:
        pass
    return total


def _rss_bytes() -> int | None:
    try:
        import psutil  # type: ignore[import-untyped]

        return int(psutil.Process(os.getpid()).memory_info().rss)
    except Exception:
        return None


def get_snapshots_dir() -> Path:
    return get_data_dir() / "backups"


def load_snapshot_settings(conn: apsw.Connection) -> SnapshotSettings:
    try:
        row = conn.execute(
            "SELECT value FROM platform_settings WHERE key = 'backup_snapshot_settings'"
        ).fetchone()
        if row and row[0]:
            parsed = json.loads(str(row[0]))
            if isinstance(parsed, dict):
                return SnapshotSettings(
                    enabled=bool(parsed.get("enabled", False)),
                    interval_hours=max(1, min(168, int(parsed.get("intervalHours", 24)))),
                    max_keep=max(1, min(90, int(parsed.get("maxKeep", 7)))),
                )
    except Exception:
        pass
    return SnapshotSettings()


def save_snapshot_settings(
    conn: apsw.Connection, data: SnapshotSettings
) -> SnapshotSettings:
    safe = SnapshotSettings(
        enabled=bool(data.enabled),
        interval_hours=max(1, min(168, int(data.interval_hours))),
        max_keep=max(1, min(90, int(data.max_keep))),
    )
    now = int(time.time() * 1000)
    conn.execute(
        """
        INSERT INTO platform_settings (key, value, updated_at) VALUES ('backup_snapshot_settings', ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
        """,
        (
            json.dumps(
                {
                    "enabled": safe.enabled,
                    "intervalHours": safe.interval_hours,
                    "maxKeep": safe.max_keep,
                }
            ),
            now,
        ),
    )
    return safe


def list_snapshots() -> tuple[list[SnapshotItem], int | None]:
    sdir = get_snapshots_dir()
    if not sdir.is_dir():
        return [], None
    items: list[SnapshotItem] = []
    for entry in sdir.iterdir():
        if not entry.is_file() or not _SAFE_SNAPSHOT_RE.match(entry.name):
            continue
        try:
            st = entry.stat()
            items.append(
                SnapshotItem(
                    filename=entry.name,
                    bytes=st.st_size,
                    created_at=int(st.st_mtime * 1000),
                )
            )
        except OSError:
            continue
    items.sort(key=lambda x: x.created_at, reverse=True)
    last_at = items[0].created_at if items else None
    return items, last_at


def create_snapshot(*, max_keep: int | None = None) -> SnapshotItem:
    sdir = get_snapshots_dir()
    sdir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(UTC).strftime("%Y%m%d-%H%M%S")
    filename = f"tester-{stamp}.sqlite3"
    dest = sdir / filename
    counter = 1
    while dest.exists():
        filename = f"tester-{stamp}-{counter}.sqlite3"
        dest = sdir / filename
        counter += 1

    snapshot_database(get_db_path(), dest)
    # Quick integrity check on snapshot
    chk = apsw.Connection(str(dest))
    try:
        res = chk.execute("PRAGMA quick_check;").fetchone()
        if not res or str(res[0]).lower() != "ok":
            with contextlib.suppress(OSError):
                dest.unlink()
            raise TesterError(
                "admin.snapshot_corrupt",
                f"Snapshot integrity check failed: {res}",
                500,
            )
    finally:
        chk.close()

    if max_keep is not None and max_keep > 0:
        items, _ = list_snapshots()
        for stale in items[max_keep:]:
            with contextlib.suppress(OSError):
                (sdir / stale.filename).unlink()

    st = dest.stat()
    return SnapshotItem(
        filename=filename, bytes=st.st_size, created_at=int(st.st_mtime * 1000)
    )


def resolve_snapshot_path(filename: str) -> Path:
    if not _SAFE_SNAPSHOT_RE.match(filename):
        raise TesterError("admin.invalid_snapshot", "Invalid snapshot filename.", 400)
    target = (get_snapshots_dir() / filename).resolve()
    root = get_snapshots_dir().resolve()
    if target.parent != root or not target.is_file():
        raise TesterError("admin.snapshot_not_found", "Snapshot not found.", 404)
    return target


def delete_snapshot(filename: str) -> None:
    path = resolve_snapshot_path(filename)
    path.unlink()


def get_system_status(app_state: Any) -> SystemStatusResponse:
    ident = get_release_identity()
    data_dir = get_data_dir()
    db_path = get_db_path()
    db_bytes = _file_size(db_path)
    wal_bytes = _file_size(Path(f"{db_path}-wal"))
    log_store = getattr(app_state, "log_store", None)
    logs_bytes = int(log_store.db_size_bytes()) if log_store is not None else 0
    snaps_bytes = _dir_size(get_snapshots_dir())

    try:
        usage = shutil.disk_usage(data_dir if data_dir.exists() else Path.cwd())
        disk_total = usage.total
        disk_free = usage.free
    except OSError:
        disk_total = 0
        disk_free = 0

    now_ms = int(time.time() * 1000)
    started_at = int(getattr(app_state, "started_at_ms", now_ms))
    uptime_s = max(0, (now_ms - started_at) // 1000)

    try:
        task_count = len(asyncio.all_tasks())
    except RuntimeError:
        task_count = 0

    tunnel_mgr = getattr(app_state, "tunnel_manager", None)
    active_tunnels = 0
    if tunnel_mgr is not None:
        with contextlib.suppress(Exception):
            active_tunnels = len(getattr(tunnel_mgr, "_leases", {}) or {})

    notebooks = getattr(app_state, "notebooks", None)
    active_nbs = 0
    if notebooks is not None:
        with contextlib.suppress(Exception):
            active_nbs = len(getattr(notebooks, "_sessions", {}) or {})

    loadtest = getattr(app_state, "loadtest", None)
    active_lt = 0
    if loadtest is not None:
        with contextlib.suppress(Exception):
            active_lt = len(getattr(loadtest, "_active_runs", {}) or {})

    return SystemStatusResponse(
        version=ident.version,
        git_sha=ident.git_sha,
        build_seq=ident.build_seq,
        python_version=sys.version.split()[0],
        platform_label=f"{platform.system()} {platform.release()} ({platform.machine()})",
        uptime_seconds=uptime_s,
        started_at=started_at,
        data_directory=str(data_dir),
        database_path=str(db_path),
        database_bytes=db_bytes,
        wal_bytes=wal_bytes,
        logs_db_bytes=logs_bytes,
        snapshots_bytes=snaps_bytes,
        disk_total_bytes=disk_total,
        disk_free_bytes=disk_free,
        memory_rss_bytes=_rss_bytes(),
        supervisor_lock_held=getattr(app_state, "tunnel_lock", None) is not None,
        active_asyncio_tasks=task_count,
        active_tunnel_leases=active_tunnels,
        active_notebooks=active_nbs,
        active_loadtest_runs=active_lt,
        storage_segments=[
            StorageSegment(id="main_db", label="Main SQLite DB", bytes=db_bytes),
            StorageSegment(id="wal", label="SQLite WAL", bytes=wal_bytes),
            StorageSegment(id="logs_db", label="Request Logs DB", bytes=logs_bytes),
            StorageSegment(id="snapshots", label="Local Snapshots", bytes=snaps_bytes),
        ],
    )


def get_effective_config(
    conn: apsw.Connection, settings: Settings
) -> list[EffectiveConfigEntry]:
    raw_db = get_platform_settings_from_db(conn)
    smtp = get_smtp_view(conn, settings)

    def _env_or(env_keys: tuple[str, ...], fallback_src: ConfigSource) -> ConfigSource:
        for k in env_keys:
            if os.environ.get(k):
                return "ENV"
        return fallback_src

    entries: list[EffectiveConfigEntry] = [
        EffectiveConfigEntry(
            key="server.host",
            category="Server",
            effective_value=settings.host,
            source=_env_or(("HARSHA_HOST", "TESTER_HOST"), "TOML"),
            editable=False,
            is_secret=False,
        ),
        EffectiveConfigEntry(
            key="server.port",
            category="Server",
            effective_value=str(settings.port),
            source=_env_or(("HARSHA_PORT", "TESTER_PORT"), "TOML"),
            editable=False,
            is_secret=False,
        ),
        EffectiveConfigEntry(
            key="server.origin",
            category="Server",
            effective_value=settings.origin,
            source=_env_or(("HARSHA_ORIGIN", "TESTER_ORIGIN"), "TOML"),
            editable=False,
            is_secret=False,
        ),
        EffectiveConfigEntry(
            key="security.cookie_secure",
            category="Security",
            effective_value=str(settings.cookie_secure).lower(),
            source="TOML",
            editable=False,
            is_secret=False,
        ),
        EffectiveConfigEntry(
            key="security.dev_mode",
            category="Security",
            effective_value=str(settings.dev_mode).lower(),
            source=_env_or(("HARSHA_DEV", "TESTER_DEV"), "TOML"),
            editable=False,
            is_secret=False,
        ),
        EffectiveConfigEntry(
            key="security.mcp_allow_remote",
            category="Security",
            effective_value=str(settings.mcp_allow_remote).lower(),
            source="TOML",
            editable=False,
            is_secret=False,
        ),
        EffectiveConfigEntry(
            key="security.totp_mode",
            category="Security",
            effective_value=raw_db.get("totp_mode", settings.resolved_totp_mode),
            source="DB" if "totp_mode" in raw_db else "TOML",
            editable=True,
            is_secret=False,
        ),
        EffectiveConfigEntry(
            key="policy.allow_personal_workbook",
            category="Policies",
            effective_value=raw_db.get("allow_personal_workbook", "true"),
            source="DB" if "allow_personal_workbook" in raw_db else "DEFAULT",
            editable=True,
            is_secret=False,
        ),
        EffectiveConfigEntry(
            key="policy.allow_create_team",
            category="Policies",
            effective_value=raw_db.get("allow_create_team", "false"),
            source="DB" if "allow_create_team" in raw_db else "DEFAULT",
            editable=True,
            is_secret=False,
        ),
        EffectiveConfigEntry(
            key="policy.allow_api_proxy_private_networks",
            category="Policies",
            effective_value=raw_db.get("allow_api_proxy_private_networks", "false"),
            source="DB" if "allow_api_proxy_private_networks" in raw_db else "DEFAULT",
            editable=True,
            is_secret=False,
        ),
        EffectiveConfigEntry(
            key="policy.allow_custom_tool_mcp",
            category="Policies",
            effective_value=raw_db.get("allow_custom_tool_mcp", "true"),
            source="DB" if "allow_custom_tool_mcp" in raw_db else "DEFAULT",
            editable=True,
            is_secret=False,
        ),
        EffectiveConfigEntry(
            key="policy.max_user_database_size_mb",
            category="Policies",
            effective_value=raw_db.get("max_user_database_size_mb", "unlimited") or "unlimited",
            source="DB" if "max_user_database_size_mb" in raw_db else "DEFAULT",
            editable=True,
            is_secret=False,
        ),
        EffectiveConfigEntry(
            key="mail.host",
            category="Mail",
            effective_value=smtp.host or "(not configured)",
            source=smtp.source,
            editable=not smtp.env_locked,
            is_secret=False,
        ),
        EffectiveConfigEntry(
            key="mail.password",
            category="Mail",
            effective_value="configured (hidden)" if smtp.password_configured else "(not set)",
            source=smtp.source,
            editable=not smtp.env_locked,
            is_secret=True,
        ),
        EffectiveConfigEntry(
            key="storage.data_dir",
            category="Storage",
            effective_value=str(get_data_dir()),
            source=_env_or(("HARSHA_DATA_DIR", "TESTER_DATA_DIR"), "DEFAULT"),
            editable=False,
            is_secret=False,
        ),
        EffectiveConfigEntry(
            key="storage.key_file",
            category="Storage",
            effective_value="configured" if os.environ.get("TESTER_DATA_KEY_FILE") else "OS keyring",
            source="ENV" if os.environ.get("TESTER_DATA_KEY_FILE") else "DEFAULT",
            editable=False,
            is_secret=True,
        ),
        EffectiveConfigEntry(
            key="ide.shell_mode",
            category="IDE",
            effective_value=settings.ide.shell_mode,
            source="TOML",
            editable=False,
            is_secret=False,
        ),
        EffectiveConfigEntry(
            key="ide.max_projects_per_user",
            category="IDE",
            effective_value=str(settings.ide.max_projects_per_user),
            source="TOML",
            editable=False,
            is_secret=False,
        ),
    ]
    return entries
