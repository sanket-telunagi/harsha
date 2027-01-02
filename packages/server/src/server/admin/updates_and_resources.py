"""Phase 3: Air-gapped update status/doctor inspection and read-only resource governance."""

from __future__ import annotations

import contextlib
from pathlib import Path
from typing import Any

import apsw
import msgspec

from server.paths import get_data_dir
from server.update.doctor import DoctorCheck, collect_status_warnings
from server.update.signing import TRUST_BUNDLE_FILENAME, load_trust_bundle
from server.update.state import load_release_state
from server.version import get_release_identity


class TrustedKeySummary(msgspec.Struct, rename="camel", frozen=True):
    key_id: str
    expires_at: str
    revoked: bool


class UpdatesStatusResponse(msgspec.Struct, rename="camel", frozen=True):
    version: str
    git_sha: str
    build_seq: int
    install_dir: str | None
    active_release: str
    previous_release: str
    last_known_good: str
    pending_release: str | None
    boot_attempts: int
    max_boot_attempts: int
    highest_seen_seq: int
    last_update_result: str
    updated_at: str
    warnings: list[str]
    trusted_keys: list[TrustedKeySummary]


class DoctorCheckView(msgspec.Struct, rename="camel", frozen=True):
    name: str
    status: str
    message: str
    hint: str


class DoctorReportResponse(msgspec.Struct, rename="camel", frozen=True):
    ok: bool
    install_dir: str | None
    error_count: int
    warning_count: int
    checks: list[DoctorCheckView]


class ResourceRunnerItem(msgspec.Struct, rename="camel", frozen=True):
    id: str
    name: str
    mode: str
    status: str
    team_id: str | None
    last_seen_at: int | None


class ResourcePluginItem(msgspec.Struct, rename="camel", frozen=True):
    id: str
    name: str
    version: str
    enabled: bool
    source: str


class ResourceQuotaItem(msgspec.Struct, rename="camel", frozen=True):
    user_id: str
    email: str
    full_name: str
    database_bytes: int


class ResourceAiCredentialItem(msgspec.Struct, rename="camel", frozen=True):
    id: str
    user_id: str
    provider: str
    label: str
    key_version: int
    created_at: int


class ResourcesOverviewResponse(msgspec.Struct, rename="camel", frozen=True):
    active_tunnels_count: int
    runners: list[ResourceRunnerItem]
    plugins: list[ResourcePluginItem]
    quotas: list[ResourceQuotaItem]
    ai_credentials: list[ResourceAiCredentialItem]


def _detect_install_dir() -> Path | None:
    from server.paths import _install_root_candidates  # type: ignore[attr-defined]

    candidates: list[Path] = _install_root_candidates()
    for c in candidates:
        if (c / "release-state.json").is_file() or (c / "releases").is_dir():
            return c
    return candidates[0] if candidates else None


def get_updates_status() -> UpdatesStatusResponse:
    ident = get_release_identity()
    install_dir = _detect_install_dir()
    if install_dir is None or not install_dir.exists():
        return UpdatesStatusResponse(
            version=ident.version,
            git_sha=ident.git_sha,
            build_seq=ident.build_seq,
            install_dir=None,
            active_release="",
            previous_release="",
            last_known_good="",
            pending_release=None,
            boot_attempts=0,
            max_boot_attempts=2,
            highest_seen_seq=ident.build_seq,
            last_update_result="",
            updated_at="",
            warnings=[],
            trusted_keys=[],
        )

    state = load_release_state(install_dir)
    warnings = collect_status_warnings(install_dir)
    keys: list[TrustedKeySummary] = []
    bundle_path = install_dir / TRUST_BUNDLE_FILENAME
    if bundle_path.is_file():
        with contextlib.suppress(Exception):
            bundle = load_trust_bundle(bundle_path)
            raw_keys = getattr(bundle, "keys", []) or []
            for k in raw_keys:
                keys.append(
                    TrustedKeySummary(
                        key_id=str(getattr(k, "key_id", getattr(k, "id", "unknown"))),
                        expires_at=str(getattr(k, "expires_at", "")),
                        revoked=bool(getattr(k, "revoked", False)),
                    )
                )

    return UpdatesStatusResponse(
        version=ident.version,
        git_sha=ident.git_sha,
        build_seq=ident.build_seq,
        install_dir=str(install_dir),
        active_release=state.active,
        previous_release=state.previous,
        last_known_good=state.last_known_good,
        pending_release=state.pending,
        boot_attempts=state.boot_attempts,
        max_boot_attempts=state.max_boot_attempts,
        highest_seen_seq=state.highest_seen_seq,
        last_update_result=state.last_update_result,
        updated_at=state.updated_at,
        warnings=warnings,
        trusted_keys=keys,
    )


def run_in_app_doctor() -> DoctorReportResponse:
    """Run fast, safe self-diagnosis checks without spawning external processes."""
    install_dir = _detect_install_dir()
    data_dir = get_data_dir()
    checks: list[DoctorCheck] = []

    if install_dir is not None and install_dir.exists():
        from server.update.doctor import diagnose_install

        try:
            report = diagnose_install(
                install_dir=install_dir,
                data_dir=data_dir,
                check_live=False,
                verify_hashes=False,
            )
            return DoctorReportResponse(
                ok=report.ok,
                install_dir=str(install_dir),
                error_count=len(report.errors),
                warning_count=len(report.warnings),
                checks=[
                    DoctorCheckView(
                        name=c.name, status=c.status, message=c.message, hint=c.hint
                    )
                    for c in report.checks
                ],
            )
        except Exception as exc:
            checks.append(
                DoctorCheck(
                    name="diagnose_install",
                    status="warn",
                    message=f"Could not run full installer diagnosis: {exc}",
                )
            )
    else:
        checks.append(
            DoctorCheck(
                name="install_layout",
                status="ok",
                message="Running from source/dev layout (no portable release-state.json detected).",
            )
        )

    # Always run safe DB + disk + vault checks
    import shutil

    from server.backup.rekey import verify_data_key
    from server.database.connection import open_connection
    from server.paths import get_db_path
    from server.security.keys import get_or_create_data_key

    try:
        free = shutil.disk_usage(data_dir if data_dir.exists() else Path.cwd()).free
        checks.append(
            DoctorCheck(
                name="disk_space",
                status="ok" if free >= 512 * 1024 * 1024 else "warn",
                message=f"Free disk space: {free // (1024 * 1024)} MiB",
            )
        )
    except OSError as exc:
        checks.append(DoctorCheck(name="disk_space", status="warn", message=str(exc)))

    conn = open_connection(get_db_path())
    try:
        res = conn.execute("PRAGMA quick_check;").fetchone()
        ok_db = bool(res and str(res[0]).lower() == "ok")
        checks.append(
            DoctorCheck(
                name="database_integrity",
                status="ok" if ok_db else "error",
                message=f"PRAGMA quick_check: {res[0] if res else 'unknown'}",
            )
        )
        vk = verify_data_key(conn, get_or_create_data_key())
        checks.append(
            DoctorCheck(
                name="vault_key",
                status="ok" if vk.ok else "error",
                message=f"Verified {vk.verified_rows} encrypted row(s) across {vk.tables_checked} table(s); failed={vk.failed_rows}.",
            )
        )
    except Exception as exc:
        checks.append(
            DoctorCheck(name="vault_key", status="error", message=f"Vault check failed: {exc}")
        )
    finally:
        conn.close()

    errors = sum(1 for c in checks if c.status == "error")
    warnings = sum(1 for c in checks if c.status == "warn")
    return DoctorReportResponse(
        ok=errors == 0,
        install_dir=str(install_dir) if install_dir else None,
        error_count=errors,
        warning_count=warnings,
        checks=[
            DoctorCheckView(name=c.name, status=c.status, message=c.message, hint=c.hint)
            for c in checks
        ],
    )


def _table_exists(conn: apsw.Connection, name: str) -> bool:
    return (
        conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?", (name,)
        ).fetchone()
        is not None
    )


def _table_cols(conn: apsw.Connection, name: str) -> set[str]:
    return {str(r[1]) for r in conn.execute(f'PRAGMA table_info("{name}")').fetchall()}


def get_resources_overview(
    conn: apsw.Connection, app_state: Any
) -> ResourcesOverviewResponse:
    tunnel_mgr = getattr(app_state, "tunnel_manager", None)
    active_tunnels = 0
    if tunnel_mgr is not None:
        with contextlib.suppress(Exception):
            active_tunnels = len(getattr(tunnel_mgr, "_leases", {}) or {})

    runners: list[ResourceRunnerItem] = []
    if _table_exists(conn, "loadtest_runners"):
        cols = _table_cols(conn, "loadtest_runners")
        mode_expr = "mode" if "mode" in cols else "'remote'"
        status_expr = "status" if "status" in cols else "'unknown'"
        seen_expr = "last_seen_at" if "last_seen_at" in cols else "NULL"
        team_expr = "team_id" if "team_id" in cols else "NULL"
        with contextlib.suppress(apsw.Error):
            for r in conn.execute(
                f"SELECT id, name, {mode_expr}, {status_expr}, {team_expr}, {seen_expr} FROM loadtest_runners LIMIT 100"
            ).fetchall():
                runners.append(
                    ResourceRunnerItem(
                        id=str(r[0]),
                        name=str(r[1]),
                        mode=str(r[2] or "remote"),
                        status=str(r[3] or "unknown"),
                        team_id=str(r[4]) if r[4] is not None else None,
                        last_seen_at=int(r[5]) if r[5] is not None else None,
                    )
                )

    plugins_out: list[ResourcePluginItem] = []
    plugin_svc = getattr(app_state, "plugins", None)
    if plugin_svc is not None:
        with contextlib.suppress(Exception):
            listed = getattr(plugin_svc, "_plugins", {}) or {}
            iterable = listed.values() if isinstance(listed, dict) else listed
            for p in iterable:
                plugins_out.append(
                    ResourcePluginItem(
                        id=str(getattr(p, "id", getattr(p, "name", "unknown"))),
                        name=str(getattr(p, "name", getattr(p, "id", "unknown"))),
                        version=str(getattr(p, "version", "0.0.0")),
                        enabled=bool(getattr(p, "enabled", True)),
                        source=str(getattr(p, "source", "local")),
                    )
                )

    quotas: list[ResourceQuotaItem] = []
    from server.admin.repository import get_user_database_bytes

    for u in conn.execute(
        "SELECT id, email, full_name FROM users ORDER BY email COLLATE NOCASE ASC LIMIT 100"
    ).fetchall():
        uid = str(u[0])
        quotas.append(
            ResourceQuotaItem(
                user_id=uid,
                email=str(u[1]),
                full_name=str(u[2]),
                database_bytes=get_user_database_bytes(uid),
            )
        )
    quotas.sort(key=lambda x: x.database_bytes, reverse=True)

    ai_creds: list[ResourceAiCredentialItem] = []
    if _table_exists(conn, "ai_credentials"):
        cols = _table_cols(conn, "ai_credentials")
        label_expr = "label" if "label" in cols else "provider"
        kv_expr = "key_version" if "key_version" in cols else "1"
        ca_expr = "created_at" if "created_at" in cols else "0"
        with contextlib.suppress(apsw.Error):
            for r in conn.execute(
                f"SELECT id, user_id, provider, {label_expr}, {kv_expr}, {ca_expr} FROM ai_credentials ORDER BY {ca_expr} DESC LIMIT 100"
            ).fetchall():
                ai_creds.append(
                    ResourceAiCredentialItem(
                        id=str(r[0]),
                        user_id=str(r[1]),
                        provider=str(r[2]),
                        label=str(r[3] or r[2]),
                        key_version=int(r[4] or 1),
                        created_at=int(r[5] or 0),
                    )
                )

    return ResourcesOverviewResponse(
        active_tunnels_count=active_tunnels,
        runners=runners,
        plugins=plugins_out,
        quotas=quotas[:50],
        ai_credentials=ai_creds,
    )
