"""Admin-only HTTP endpoints for encrypted backup export/import, key export, and key rotation."""

from __future__ import annotations

import base64
import binascii
import contextlib
import os
import secrets
import time
from typing import Any

import anyio.to_thread
import apsw
import msgspec
from litestar import Request, get, post

from server.auth.actor import Actor
from server.auth.guards import (
    require_platform_admin,
    require_session_actor,
    web_client_guard,
)
from server.auth.throttle import record_audit
from server.backup.bundle import (
    ConflictPolicy,
    ImportMode,
    export_bundle,
    import_bundle,
)
from server.backup.crypto import wrap_data_key
from server.backup.rekey import (
    rekey_database_and_persist,
    verify_data_key,
)
from server.database.connection import open_connection
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.paths import get_data_dir, get_db_path
from server.security.keys import get_or_create_data_key
from server.security.passwords import verify_password

ADMIN_READ_GUARDS = [require_session_actor, require_platform_admin]
ADMIN_WRITE_GUARDS = [web_client_guard, require_session_actor, require_platform_admin]
BACKUP_BODY_LIMIT = 128 * 1024 * 1024


class ExportBundleRequest(msgspec.Struct, rename="camel", kw_only=True):
    admin_password: str
    passphrase: str
    scopes: list[str] = msgspec.field(default_factory=lambda: ["all"])
    include_history: bool = False
    include_files: bool = False


class ExportBundleResponse(msgspec.Struct, rename="camel", frozen=True):
    bundle_base64: str
    filename: str
    counts: dict[str, int]


class ImportPreviewRequest(msgspec.Struct, rename="camel", kw_only=True):
    passphrase: str
    bundle_base64: str
    mode: ImportMode = "merge"
    conflict: ConflictPolicy = "skip"


class ImportExecuteRequest(msgspec.Struct, rename="camel", kw_only=True):
    admin_password: str
    passphrase: str
    bundle_base64: str
    mode: ImportMode = "merge"
    conflict: ConflictPolicy = "skip"


class ImportReportResponse(msgspec.Struct, rename="camel", frozen=True):
    dry_run: bool
    mode: ImportMode
    conflict: ConflictPolicy
    scopes: list[str]
    schema_version: int
    created_at: int
    counts: dict[str, int]
    inserted: dict[str, int]
    updated: dict[str, int]
    skipped: dict[str, int]
    files_written: int
    warnings: list[str]


class KeyExportRequest(msgspec.Struct, rename="camel", kw_only=True):
    admin_password: str
    passphrase: str


class KeyExportResponse(msgspec.Struct, rename="camel", frozen=True):
    key_base64: str
    filename: str


class RekeyRequest(msgspec.Struct, rename="camel", kw_only=True):
    admin_password: str


class RekeyResponse(msgspec.Struct, rename="camel", frozen=True):
    reencrypted_rows: int
    tables_updated: int
    invalidated_recovery_codes: int
    key_storage: str


class BackupStatusResponse(msgspec.Struct, rename="camel", frozen=True):
    database_path: str
    data_directory: str
    database_bytes: int
    schema_version: int
    key_storage: str
    vault_healthy: bool
    counts: dict[str, int]


def _ctx(request: Request[Any, Any, Any]) -> tuple[Actor, DatabaseWriter, str]:
    state = request.scope["state"]
    writer = getattr(request.app.state, "db_writer", None)
    if not isinstance(writer, DatabaseWriter):
        raise TesterError("backup.unavailable", "Database writer is not ready.", 503)
    return state["actor"], writer, state["request_id"]


def _verify_admin_password(
    conn: apsw.Connection, actor: Actor, password: str, request: Request[Any, Any, Any]
) -> None:
    if not password:
        raise TesterError(
            "auth.invalid_credentials",
            "Enter your current administrator password to confirm.",
            401,
            {"adminPassword": "Enter your administrator password."},
        )
    row = conn.execute(
        "SELECT password_hash FROM password_credentials WHERE user_id = ?",
        (actor.user_id,),
    ).fetchone()
    settings = getattr(request.app.state, "settings", None)
    argon2_cfg = getattr(settings, "argon2", None)
    if not row or not verify_password(str(row[0]), password, argon2_cfg):
        raise TesterError(
            "auth.invalid_credentials",
            "Administrator password is incorrect.",
            401,
            {"adminPassword": "Administrator password is incorrect."},
        )


def _decode_bundle_b64(raw: str) -> bytes:
    if not raw:
        raise TesterError(
            "backup.invalid_format",
            "Select a .testerbundle file to import.",
            400,
            {"bundleBase64": "Select a bundle file."},
        )
    try:
        return base64.b64decode(raw, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise TesterError(
            "backup.invalid_format",
            "Uploaded bundle is not valid base64.",
            400,
            {"bundleBase64": "Invalid bundle encoding."},
        ) from exc


def _refresh_app_vaults(app: Any, new_key: bytes) -> None:
    state = app.state
    auth_svc = getattr(state, "auth_service", None)
    if auth_svc is not None and hasattr(auth_svc, "rotate_data_key"):
        auth_svc.rotate_data_key(new_key)

    for attr in (
        "connections",
        "api_workspaces",
        "api_history",
        "api_client",
        "tunnel_manager",
        "tunnels",
        "loadtest",
        "scheduler",
    ):
        svc = getattr(state, attr, None)
        vault = getattr(svc, "vault", None) if svc is not None else None
        if vault is not None and hasattr(vault, "rotate_key"):
            vault.rotate_key(new_key)

    custom_tools = getattr(state, "custom_tools", None)
    if custom_tools is not None:
        ct_vault = getattr(custom_tools, "vault", None)
        if ct_vault is not None and hasattr(ct_vault, "rotate_key"):
            ct_vault.rotate_key(new_key)

    ai_svc = getattr(state, "ai", None)
    if ai_svc is not None:
        ai_vault = getattr(ai_svc, "_vault", None)
        if ai_vault is not None and hasattr(ai_vault, "rotate_key"):
            ai_vault.rotate_key(new_key)


async def _audit(
    writer: DatabaseWriter,
    actor: Actor,
    action: str,
    request_id: str,
    details: dict[str, Any],
) -> None:
    def _write(conn: apsw.Connection) -> None:
        record_audit(
            conn,
            action=action,
            outcome="success",
            request_id=request_id,
            actor_user_id=actor.user_id,
            team_id=actor.team_id,
            credential=actor.credential,
            details=details,
        )

    with contextlib.suppress(Exception):
        await writer.execute_write(_write)


@get("/api/admin/backup/status", guards=ADMIN_READ_GUARDS)
async def backup_status(request: Request[Any, Any, Any]) -> BackupStatusResponse:
    _ctx(request)
    db_path = get_db_path()
    data_dir = get_data_dir()
    db_bytes = db_path.stat().st_size if db_path.is_file() else 0
    key_storage = "key_file" if os.environ.get("TESTER_DATA_KEY_FILE") else "keyring"
    data_key = get_or_create_data_key()

    conn = open_connection(db_path)
    try:
        ver_row = conn.execute(
            "SELECT COALESCE(MAX(version), 0) FROM schema_migrations"
        ).fetchone()
        schema_version = int(ver_row[0]) if ver_row else 0
        check = verify_data_key(conn, data_key)
        count_tables = (
            "users",
            "teams",
            "tunnels",
            "tunnel_targets",
            "workbook_connections",
            "api_client_collections",
            "api_client_environments",
            "api_workspaces",
            "user_tables",
            "sequences",
            "scheduled_jobs",
            "custom_tools",
        )
        counts: dict[str, int] = {}
        for tbl in count_tables:
            exists = conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?", (tbl,)
            ).fetchone()
            if exists:
                row = conn.execute(f'SELECT COUNT(*) FROM "{tbl}"').fetchone()
                counts[tbl] = int(row[0]) if row else 0
    finally:
        conn.close()

    return BackupStatusResponse(
        database_path=str(db_path),
        data_directory=str(data_dir),
        database_bytes=db_bytes,
        schema_version=schema_version,
        key_storage=key_storage,
        vault_healthy=check.ok,
        counts=counts,
    )


@post(
    "/api/admin/backup/export",
    guards=ADMIN_WRITE_GUARDS,
    status_code=200,
    request_max_body_size=BACKUP_BODY_LIMIT,
)
async def export_backup_route(
    request: Request[Any, Any, Any], data: ExportBundleRequest
) -> ExportBundleResponse:
    actor, writer, req_id = _ctx(request)

    def _run_export() -> tuple[bytes, dict[str, int]]:
        data_key = get_or_create_data_key()
        conn = open_connection(get_db_path())
        try:
            _verify_admin_password(conn, actor, data.admin_password, request)
            return export_bundle(
                conn,
                data_key,
                data.passphrase,
                scopes=data.scopes,
                include_history=data.include_history,
                include_files=data.include_files,
            )
        finally:
            conn.close()

    bundle_bytes, counts = await anyio.to_thread.run_sync(_run_export)

    await _audit(
        writer,
        actor,
        "backup.export",
        req_id,
        {
            "scopes": data.scopes,
            "includeHistory": data.include_history,
            "includeFiles": data.include_files,
            "totalItems": sum(counts.values()),
        },
    )
    stamp = time.strftime("%Y%m%d-%H%M%S", time.gmtime())
    return ExportBundleResponse(
        bundle_base64=base64.b64encode(bundle_bytes).decode("ascii"),
        filename=f"tester-backup-{stamp}.testerbundle",
        counts=counts,
    )


@post(
    "/api/admin/backup/import/preview",
    guards=ADMIN_WRITE_GUARDS,
    status_code=200,
    request_max_body_size=BACKUP_BODY_LIMIT,
)
async def preview_import_route(
    request: Request[Any, Any, Any], data: ImportPreviewRequest
) -> ImportReportResponse:
    actor, _, _ = _ctx(request)
    payload = _decode_bundle_b64(data.bundle_base64)

    def _run_preview() -> Any:
        data_key = get_or_create_data_key()
        conn = open_connection(get_db_path())
        try:
            return import_bundle(
                conn,
                data_key,
                payload,
                data.passphrase,
                mode=data.mode,
                conflict=data.conflict,
                dry_run=True,
                fallback_user_id=actor.user_id,
                fallback_team_id=actor.team_id,
            )
        finally:
            conn.close()

    report = await anyio.to_thread.run_sync(_run_preview)

    return ImportReportResponse(
        dry_run=report.dry_run,
        mode=report.mode,
        conflict=report.conflict,
        scopes=report.scopes,
        schema_version=report.schema_version,
        created_at=report.created_at,
        counts=report.counts,
        inserted=report.inserted,
        updated=report.updated,
        skipped=report.skipped,
        files_written=report.files_written,
        warnings=report.warnings,
    )


@post(
    "/api/admin/backup/import",
    guards=ADMIN_WRITE_GUARDS,
    status_code=200,
    request_max_body_size=BACKUP_BODY_LIMIT,
)
async def execute_import_route(
    request: Request[Any, Any, Any], data: ImportExecuteRequest
) -> ImportReportResponse:
    actor, writer, req_id = _ctx(request)
    payload = _decode_bundle_b64(data.bundle_base64)

    conn_check = open_connection(get_db_path())
    try:
        _verify_admin_password(conn_check, actor, data.admin_password, request)
    finally:
        conn_check.close()

    def _run_import(conn: apsw.Connection):
        data_key = get_or_create_data_key()
        return import_bundle(
            conn,
            data_key,
            payload,
            data.passphrase,
            mode=data.mode,
            conflict=data.conflict,
            dry_run=False,
            fallback_user_id=actor.user_id,
            fallback_team_id=actor.team_id,
        )

    report = await writer.execute_write(_run_import)
    await _audit(
        writer,
        actor,
        "backup.import",
        req_id,
        {
            "mode": report.mode,
            "conflict": report.conflict,
            "scopes": report.scopes,
            "inserted": sum(report.inserted.values()),
            "updated": sum(report.updated.values()),
            "skipped": sum(report.skipped.values()),
            "filesWritten": report.files_written,
        },
    )
    return ImportReportResponse(
        dry_run=report.dry_run,
        mode=report.mode,
        conflict=report.conflict,
        scopes=report.scopes,
        schema_version=report.schema_version,
        created_at=report.created_at,
        counts=report.counts,
        inserted=report.inserted,
        updated=report.updated,
        skipped=report.skipped,
        files_written=report.files_written,
        warnings=report.warnings,
    )


@post("/api/admin/backup/key-export", guards=ADMIN_WRITE_GUARDS, status_code=200)
async def export_key_route(
    request: Request[Any, Any, Any], data: KeyExportRequest
) -> KeyExportResponse:
    actor, writer, req_id = _ctx(request)

    def _verify_and_wrap() -> bytes:
        conn = open_connection(get_db_path())
        try:
            _verify_admin_password(conn, actor, data.admin_password, request)
        finally:
            conn.close()
        return wrap_data_key(get_or_create_data_key(), data.passphrase)

    wrapped = await anyio.to_thread.run_sync(_verify_and_wrap)
    await _audit(writer, actor, "backup.key_export", req_id, {})
    return KeyExportResponse(
        key_base64=base64.b64encode(wrapped).decode("ascii"),
        filename="tester-data-key.testerkey",
    )


@post("/api/admin/backup/rekey", guards=ADMIN_WRITE_GUARDS, status_code=200)
async def rekey_route(
    request: Request[Any, Any, Any], data: RekeyRequest
) -> RekeyResponse:
    actor, writer, req_id = _ctx(request)
    conn_check = open_connection(get_db_path())
    try:
        _verify_admin_password(conn_check, actor, data.admin_password, request)
    finally:
        conn_check.close()

    new_key = secrets.token_bytes(32)

    def _run_rekey(conn: apsw.Connection):
        old_key = get_or_create_data_key()
        return rekey_database_and_persist(conn, old_key, new_key)

    summary, storage = await writer.execute_write(_run_rekey)
    _refresh_app_vaults(request.app, new_key)

    await _audit(
        writer,
        actor,
        "backup.rekey",
        req_id,
        {
            "reencryptedRows": summary.reencrypted_rows,
            "tablesUpdated": summary.tables_updated,
            "invalidatedRecoveryCodes": summary.invalidated_recovery_codes,
            "keyStorage": storage,
        },
    )
    return RekeyResponse(
        reencrypted_rows=summary.reencrypted_rows,
        tables_updated=summary.tables_updated,
        invalidated_recovery_codes=summary.invalidated_recovery_codes,
        key_storage=storage,
    )


backup_handlers = [
    backup_status,
    export_backup_route,
    preview_import_route,
    execute_import_route,
    export_key_route,
    rekey_route,
]
