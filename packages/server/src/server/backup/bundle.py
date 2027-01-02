"""Encrypted portable export/import bundle (.testerbundle) with RBAC & vault re-sealing."""

from __future__ import annotations

import contextlib
import io
import json
import os
import posixpath
import re
import stat
import tempfile
import time
import zipfile
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

import apsw
import msgspec
import uuid_utils
from cryptography.exceptions import InvalidTag

from server.backup.crypto import (
    SPECS_BY_TABLE,
    decrypt_bytes_with_passphrase,
    derived_keys_map,
    encrypt_bytes_with_passphrase,
    seal_raw,
    unseal_raw,
)
from server.database.migrate import run_migrations
from server.errors import TesterError
from server.paths import get_data_dir

BundleScope = Literal[
    "rbac",
    "tunnels",
    "connections",
    "api_client",
    "api_studio",
    "tables",
    "automation",
    "extensions",
    "files",
]

ALL_SCOPES: tuple[BundleScope, ...] = (
    "rbac",
    "tunnels",
    "connections",
    "api_client",
    "api_studio",
    "tables",
    "automation",
    "extensions",
    "files",
)

LOGICAL_SCOPES: tuple[BundleScope, ...] = (
    "rbac",
    "tunnels",
    "connections",
    "api_client",
    "api_studio",
    "tables",
    "automation",
    "extensions",
)

ImportMode = Literal["merge", "replace"]
ConflictPolicy = Literal["skip", "overwrite", "rename"]

_FORMAT_VERSION = 1
_MAX_BUNDLE_FILES = 20_000
_MAX_UNCOMPRESSED_BYTES = 512 * 1024 * 1024
_CHUNK_SIZE = 65_536
_FILE_DIRS = ("notebooks", "users", "lib/ext", "plugin_data")
_SAFE_ID = re.compile(r"^[A-Za-z0-9._-]{1,128}$")
_VALID_ROLES = frozenset({"admin", "member"})
_VALID_USER_STATUS = frozenset({"active", "disabled", "suspended"})

# Ordered parent -> child per scope. Never includes ephemeral sessions/tokens/attempts.
SCOPE_TABLES: dict[str, tuple[str, ...]] = {
    "rbac": (
        "platform_settings",
        "smtp_settings",
        "users",
        "password_credentials",
        "totp_credentials",
        "teams",
        "team_members",
        "team_join_requests",
        "team_invitations",
    ),
    "tunnels": (
        "tunnels",
        "tunnel_hops",
        "tunnel_targets",
        "tunnel_target_credentials",
        "tunnel_target_shares",
        "tunnel_access_requests",
        "tunnel_target_user_grants",
    ),
    "connections": (
        "workbook_connections",
        "workbook_connection_scripts",
        "workbook_scripts",
        "private_workbook_databases",
        "private_workbook_scripts",
    ),
    "api_client": (
        "api_client_collections",
        "api_client_requests",
        "api_client_environments",
        "api_client_environment_secrets",
    ),
    "api_client_history": ("api_client_history",),
    "api_studio": (
        "api_workspaces",
        "api_workspace_secrets",
    ),
    "api_studio_history": ("api_request_history",),
    "tables": (
        "sequences",
        "user_tables",
        "user_table_rows",
        "generated_datasets",
    ),
    "automation": (
        "loadtest_runners",
        "loadtest_projects",
        "loadtest_files",
        "loadtest_environments",
        "loadtest_schedules",
        "scheduled_jobs",
        "job_alerts",
    ),
    "automation_history": (
        "loadtest_runs",
        "loadtest_samples",
        "job_runs",
        "job_run_logs",
    ),
    "extensions": (
        "custom_tools",
        "custom_tool_shares",
        "custom_tool_packages",
        "custom_tool_storage",
        "marimo_notebooks",
        "marimo_notebook_shares",
        "ide_projects",
        "email_templates",
        "ai_credentials",
        "ai_preferences",
        "ai_conversations",
        "ai_messages",
    ),
}

# Tables where `rename` conflict mode generates a new UUID and renames the label column.
_RENAME_LABEL_COL: dict[str, str] = {
    "tunnels": "name",
    "tunnel_targets": "name",
    "workbook_connections": "name",
    "workbook_connection_scripts": "title",
    "workbook_scripts": "title",
    "private_workbook_databases": "name",
    "private_workbook_scripts": "title",
    "api_client_collections": "name",
    "api_client_environments": "name",
    "api_workspaces": "name",
    "sequences": "name",
    "user_tables": "name",
    "loadtest_runners": "name",
    "loadtest_projects": "name",
    "loadtest_schedules": "name",
    "scheduled_jobs": "name",
    "custom_tools": "name",
    "marimo_notebooks": "title",
    "ide_projects": "name",
    "email_templates": "name",
}


@dataclass(frozen=True)
class BundleImportReport:
    dry_run: bool
    mode: ImportMode
    conflict: ConflictPolicy
    scopes: list[str]
    schema_version: int
    created_at: int
    counts: dict[str, int]
    inserted: dict[str, int] = field(default_factory=dict)
    updated: dict[str, int] = field(default_factory=dict)
    skipped: dict[str, int] = field(default_factory=dict)
    files_written: int = 0
    warnings: list[str] = field(default_factory=list)


def normalize_scopes(scopes: Iterable[str] | None) -> list[BundleScope]:
    raw = [s.strip().lower() for s in (scopes or []) if s and s.strip()]
    if not raw or "all" in raw:
        return list(LOGICAL_SCOPES)
    valid = set(ALL_SCOPES)
    selected: list[BundleScope] = []
    for item in raw:
        if item not in valid:
            raise TesterError(
                "backup.invalid_scope",
                f"Unknown export scope: {item}",
                400,
                {"scopes": f"Unsupported scope {item!r}."},
            )
        if item not in selected:
            selected.append(item)  # type: ignore[arg-type]
    return selected


def _table_exists(conn: apsw.Connection, table: str) -> bool:
    return (
        conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?", (table,)
        ).fetchone()
        is not None
    )


def _table_columns(conn: apsw.Connection, table: str) -> list[str]:
    return [str(r[1]) for r in conn.execute(f'PRAGMA table_info("{table}")').fetchall()]


def _table_pk_cols(conn: apsw.Connection, table: str) -> list[str]:
    pks = [
        (int(r[5]), str(r[1]))
        for r in conn.execute(f'PRAGMA table_info("{table}")').fetchall()
        if int(r[5]) > 0
    ]
    pks.sort(key=lambda item: item[0])
    return [col for _, col in pks]


def _schema_version(conn: apsw.Connection) -> int:
    if not _table_exists(conn, "schema_migrations"):
        return 0
    row = conn.execute(
        "SELECT COALESCE(MAX(version), 0) FROM schema_migrations"
    ).fetchone()
    return int(row[0]) if row else 0


def _export_table_rows(
    conn: apsw.Connection,
    table: str,
    keys_map: Mapping[str, bytes],
) -> list[dict[str, Any]]:
    if not _table_exists(conn, table):
        return []
    cols = _table_columns(conn, table)
    specs = SPECS_BY_TABLE.get(table, ())
    spec_by_col = {s.blob_col: s for s in specs}

    cols_sql = ", ".join(f'"{c}"' for c in cols)
    raw_rows = conn.execute(f'SELECT {cols_sql} FROM "{table}"').fetchall()
    exported: list[dict[str, Any]] = []
    for raw in raw_rows:
        row_dict: dict[str, Any] = {}
        decrypted: dict[str, bytes] = {}
        for col, val in zip(cols, raw, strict=True):
            if col in spec_by_col:
                if val is not None:
                    spec = spec_by_col[col]
                    aad = spec.aad_builder(dict(zip(cols, raw, strict=True)))
                    try:
                        if not isinstance(val, (bytes, bytearray, memoryview)):
                            raise ValueError("Expected encrypted byte blob.")
                        decrypted[col] = unseal_raw(
                            bytes(val), keys_map[spec.vault_purpose], aad
                        )
                    except (InvalidTag, ValueError) as exc:
                        raise TesterError(
                            "backup.key_mismatch",
                            f"Could not decrypt {table}.{col}; current data key does not match the database.",
                            500,
                        ) from exc
                row_dict[col] = None
            elif isinstance(val, memoryview):
                row_dict[col] = bytes(val)
            else:
                row_dict[col] = val
        exported.append({"cols": row_dict, "decrypted": decrypted})
    return exported


def _collect_data_files(data_dir: Path) -> list[tuple[str, bytes]]:
    collected: list[tuple[str, bytes]] = []
    total_bytes = 0
    for rel_root in _FILE_DIRS:
        base = data_dir / rel_root
        if not base.is_dir():
            continue
        for root, dirs, files in os.walk(base, followlinks=False):
            # Never follow symlinks or descend into __pycache__
            dirs[:] = [
                d
                for d in sorted(dirs)
                if d != "__pycache__" and not (Path(root) / d).is_symlink()
            ]
            for fname in sorted(files):
                fpath = Path(root) / fname
                if fpath.is_symlink() or not fpath.is_file():
                    continue
                rel = fpath.relative_to(data_dir).as_posix()
                data = fpath.read_bytes()
                total_bytes += len(data)
                if (
                    len(collected) >= _MAX_BUNDLE_FILES
                    or total_bytes > _MAX_UNCOMPRESSED_BYTES
                ):
                    raise TesterError(
                        "backup.too_large",
                        "Workspace files exceed maximum bundle size limit (512 MB / 20,000 files).",
                        413,
                    )
                collected.append((rel, data))
    return collected


def export_bundle(
    conn: apsw.Connection,
    data_key: bytes,
    passphrase: str,
    *,
    scopes: Iterable[str] | None = None,
    include_history: bool = False,
    include_files: bool = False,
    data_dir: Path | None = None,
) -> tuple[bytes, dict[str, int]]:
    """Export selected scopes from `conn` into an Argon2id + AES-256-GCM encrypted bundle."""
    if len(data_key) != 32:
        raise TesterError("backup.invalid_key", "Data key must be 32 bytes.", 500)

    selected_scopes = normalize_scopes(scopes)
    if include_files and "files" not in selected_scopes:
        selected_scopes.append("files")

    table_groups: list[str] = []
    for s in selected_scopes:
        if s == "files":
            continue
        table_groups.append(s)
        if include_history and f"{s}_history" in SCOPE_TABLES:
            table_groups.append(f"{s}_history")

    keys_map = derived_keys_map(data_key)
    tables_payload: dict[str, list[dict[str, Any]]] = {}
    counts: dict[str, int] = {}
    for group in table_groups:
        for table in SCOPE_TABLES[group]:
            rows = _export_table_rows(conn, table, keys_map)
            tables_payload[table] = rows
            counts[table] = len(rows)

    files_list: list[tuple[str, bytes]] = []
    if "files" in selected_scopes:
        files_list = _collect_data_files(data_dir or get_data_dir())
        counts["_files"] = len(files_list)

    manifest = {
        "format_version": _FORMAT_VERSION,
        "created_at": int(time.time() * 1000),
        "schema_version": _schema_version(conn),
        "scopes": selected_scopes,
        "include_history": include_history,
        "counts": counts,
    }

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("manifest.json", json.dumps(manifest, indent=2).encode("utf-8"))
        zf.writestr("data.msgpack", msgspec.msgpack.encode(tables_payload))
        for rel, content in files_list:
            zf.writestr(f"files/{rel}", content)

    encrypted = encrypt_bytes_with_passphrase(buf.getvalue(), passphrase)
    return encrypted, counts


def _validate_zip_member(info: zipfile.ZipInfo) -> str:
    # Reject symlinks via external_attr unix mode bits
    mode = (info.external_attr >> 16) & 0o170000
    if mode == stat.S_IFLNK:
        raise TesterError("backup.unsafe_archive", "Bundle contains symlinks.", 400)
    raw = info.filename.replace("\\", "/")
    if not raw or raw.startswith("/") or "\x00" in raw or ":" in raw.split("/", 1)[0]:
        raise TesterError(
            "backup.unsafe_archive", f"Invalid archive path: {info.filename}", 400
        )
    norm = posixpath.normpath(raw)
    if norm == ".." or norm.startswith("../") or norm.startswith("/"):
        raise TesterError(
            "backup.unsafe_archive", f"Path traversal in archive: {info.filename}", 400
        )
    return norm


def _read_zip_member_limited(
    zf: zipfile.ZipFile, info: zipfile.ZipInfo, remaining_budget: int
) -> bytes:
    buf = bytearray()
    with zf.open(info, "r") as handle:
        while True:
            chunk = handle.read(_CHUNK_SIZE)
            if not chunk:
                break
            if len(buf) + len(chunk) > remaining_budget:
                raise TesterError(
                    "backup.unsafe_archive",
                    "Bundle exceeds 512 MB uncompressed limit.",
                    400,
                )
            buf.extend(chunk)
    return bytes(buf)


def _unpack_bundle(
    encrypted_bytes: bytes, passphrase: str
) -> tuple[dict[str, Any], dict[str, list[dict[str, Any]]], list[tuple[str, bytes]]]:
    zip_bytes = decrypt_bytes_with_passphrase(encrypted_bytes, passphrase)
    try:
        zf = zipfile.ZipFile(io.BytesIO(zip_bytes), "r")
    except zipfile.BadZipFile as exc:
        raise TesterError(
            "backup.invalid_format", "Decrypted payload is not a valid archive.", 400
        ) from exc

    with zf:
        infos = zf.infolist()
        if len(infos) > _MAX_BUNDLE_FILES:
            raise TesterError(
                "backup.unsafe_archive", "Bundle exceeds maximum file count.", 400
            )
        total_uncompressed = 0
        files: list[tuple[str, bytes]] = []
        manifest_bytes: bytes | None = None
        data_bytes: bytes | None = None

        for info in infos:
            if info.is_dir():
                continue
            norm = _validate_zip_member(info)
            remaining = _MAX_UNCOMPRESSED_BYTES - total_uncompressed
            if remaining < 0:
                raise TesterError(
                    "backup.unsafe_archive",
                    "Bundle exceeds 512 MB uncompressed limit.",
                    400,
                )
            content = _read_zip_member_limited(zf, info, remaining)
            total_uncompressed += len(content)
            if norm == "manifest.json":
                manifest_bytes = content
            elif norm == "data.msgpack":
                data_bytes = content
            elif norm.startswith("files/"):
                rel = norm[len("files/") :]
                if not any(rel == d or rel.startswith(f"{d}/") for d in _FILE_DIRS):
                    raise TesterError(
                        "backup.unsafe_archive",
                        f"Unexpected file directory in bundle: {rel}",
                        400,
                    )
                files.append((rel, content))

        if manifest_bytes is None or data_bytes is None:
            raise TesterError(
                "backup.invalid_format", "Bundle is missing manifest or data.", 400
            )
        try:
            manifest = json.loads(manifest_bytes.decode("utf-8"))
            tables_payload = msgspec.msgpack.decode(
                data_bytes, type=dict[str, list[dict[str, Any]]]
            )
        except Exception as exc:
            raise TesterError(
                "backup.invalid_format", "Bundle metadata is corrupt.", 400
            ) from exc

        if not isinstance(manifest, dict) or not isinstance(tables_payload, dict):
            raise TesterError(
                "backup.invalid_format", "Bundle structure is invalid.", 400
            )
        for tbl_name, entries in tables_payload.items():
            if not isinstance(tbl_name, str) or not isinstance(entries, list):
                raise TesterError(
                    "backup.invalid_format", "Bundle table entries are invalid.", 400
                )
            for entry in entries:
                if not isinstance(entry, dict) or not isinstance(
                    entry.get("cols"), dict
                ):
                    raise TesterError(
                        "backup.invalid_format", "Bundle row format is invalid.", 400
                    )
                dec_obj = entry.get("decrypted")
                if dec_obj is not None and not isinstance(dec_obj, dict):
                    raise TesterError(
                        "backup.invalid_format", "Bundle secret map is invalid.", 400
                    )
        try:
            fmt_ver = int(manifest.get("format_version") or 0)
        except (TypeError, ValueError) as exc:
            raise TesterError(
                "backup.invalid_format", "Bundle format version is invalid.", 400
            ) from exc
        if fmt_ver > _FORMAT_VERSION:
            raise TesterError(
                "backup.unsupported_version",
                "This bundle was created by a newer version of Tester.",
                400,
            )
        return manifest, tables_payload, files


def inspect_bundle(encrypted_bytes: bytes, passphrase: str) -> dict[str, Any]:
    """Decrypt and validate a `.testerbundle` and return its non-secret manifest."""
    manifest, _, _ = _unpack_bundle(encrypted_bytes, passphrase)
    return {
        "format_version": int(manifest.get("format_version") or 1),
        "created_at": int(manifest.get("created_at") or 0),
        "schema_version": int(manifest.get("schema_version") or 0),
        "scopes": list(manifest.get("scopes") or []),
        "include_history": bool(manifest.get("include_history", False)),
        "counts": dict(manifest.get("counts") or {}),
    }


def _remap_nested_refs(
    obj: Any,
    tunnel_map: Mapping[str, str],
    target_map: Mapping[str, str],
) -> Any:
    if isinstance(obj, dict):
        out: dict[Any, Any] = {}
        for k, v in obj.items():
            if (
                k in ("tunnel_id", "tunnelId")
                and isinstance(v, str)
                and v in tunnel_map
            ):
                out[k] = tunnel_map[v]
            elif (
                k in ("tunnel_target_id", "tunnelTargetId", "target_id", "targetId")
                and isinstance(v, str)
                and v in target_map
            ):
                out[k] = target_map[v]
            else:
                out[k] = _remap_nested_refs(v, tunnel_map, target_map)
        return out
    if isinstance(obj, list):
        return [_remap_nested_refs(item, tunnel_map, target_map) for item in obj]
    return obj


def _reseal_row_blobs(
    table: str,
    cols: dict[str, Any],
    decrypted: Mapping[str, bytes],
    keys_map: Mapping[str, bytes],
    tunnel_map: Mapping[str, str],
    target_map: Mapping[str, str],
) -> None:
    specs = SPECS_BY_TABLE.get(table, ())
    if not specs:
        return
    need_nested_remap = table in (
        "workbook_connections",
        "api_client_requests",
        "scheduled_jobs",
    ) and (
        any(k != v for k, v in tunnel_map.items())
        or any(k != v for k, v in target_map.items())
    )
    for spec in specs:
        pt = decrypted.get(spec.blob_col)
        if pt is None:
            # Never carry forward unverified ciphertext bytes when plaintext is absent
            cols[spec.blob_col] = None
            continue
        raw_pt = bytes(pt)
        if need_nested_remap and spec.blob_col in (
            "config_encrypted",
            "data_encrypted",
        ):
            remapped_bytes: bytes | None = None
            try:
                decoded = msgspec.msgpack.decode(raw_pt)
                if isinstance(decoded, (dict, list)):
                    remapped_bytes = msgspec.msgpack.encode(
                        _remap_nested_refs(decoded, tunnel_map, target_map)
                    )
            except Exception:
                try:
                    decoded_json = json.loads(raw_pt.decode("utf-8"))
                    if isinstance(decoded_json, (dict, list)):
                        remapped_bytes = json.dumps(
                            _remap_nested_refs(decoded_json, tunnel_map, target_map)
                        ).encode("utf-8")
                except Exception:
                    remapped_bytes = None
            if remapped_bytes is not None:
                raw_pt = remapped_bytes
        aad = spec.aad_builder(cols)
        cols[spec.blob_col] = seal_raw(raw_pt, keys_map[spec.vault_purpose], aad)


def _insert_or_upsert(
    conn: apsw.Connection,
    table: str,
    cols: Mapping[str, Any],
    target_cols: list[str],
    *,
    pk_cols: list[str] | None = None,
    replace_existing: bool = False,
) -> None:
    filtered_cols = [c for c in target_cols if c in cols]
    if replace_existing:
        keys = [c for c in (pk_cols or []) if c in cols]
        if keys:
            update_cols = [c for c in filtered_cols if c not in keys]
            if not update_cols:
                return
            set_sql = ", ".join(f'"{c}" = ?' for c in update_cols)
            where_sql = " AND ".join(f'"{c}" = ?' for c in keys)
            vals = [cols[c] for c in update_cols] + [cols[c] for c in keys]
            conn.execute(f'UPDATE "{table}" SET {set_sql} WHERE {where_sql}', vals)
            return
    col_sql = ", ".join(f'"{c}"' for c in filtered_cols)
    placeholders = ", ".join("?" for _ in filtered_cols)
    vals = [cols[c] for c in filtered_cols]
    conn.execute(f'INSERT INTO "{table}" ({col_sql}) VALUES ({placeholders})', vals)


def _revoke_user_tokens(conn: apsw.Connection, user_id: str) -> None:
    for tbl in ("sessions", "access_tokens"):
        if _table_exists(conn, tbl):
            conn.execute(f'DELETE FROM "{tbl}" WHERE user_id = ?', (user_id,))


def _unique_label(conn: apsw.Connection, table: str, col: str, base: str) -> str:
    candidate = f"{base} (imported)"
    idx = 2
    while (
        conn.execute(
            f'SELECT 1 FROM "{table}" WHERE "{col}" = ?', (candidate,)
        ).fetchone()
        is not None
    ):
        candidate = f"{base} (imported {idx})"
        idx += 1
    return candidate


def _ensure_no_symlinks_under(root: Path, dest: Path) -> None:
    cur = dest
    while cur != root and cur != cur.parent:
        if cur.is_symlink():
            raise TesterError(
                "backup.unsafe_archive",
                f"Refusing to follow symlink inside data directory: {cur}",
                400,
            )
        cur = cur.parent


def _atomic_write_file(dest: Path, content: bytes) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{dest.name}.", suffix=".tmp", dir=str(dest.parent)
    )
    tmp = Path(tmp_name)
    try:
        os.write(fd, content)
        os.close(fd)
        fd = -1
        if os.name != "nt":
            with contextlib.suppress(OSError):
                os.chmod(tmp, 0o600)
        os.replace(tmp, dest)
    finally:
        if fd >= 0:
            with contextlib.suppress(OSError):
                os.close(fd)
        if tmp.exists():
            with contextlib.suppress(OSError):
                tmp.unlink()
    if os.name != "nt":
        with contextlib.suppress(OSError):
            os.chmod(dest, 0o600)


def import_bundle(
    conn: apsw.Connection,
    data_key: bytes,
    encrypted_bytes: bytes,
    passphrase: str,
    *,
    mode: ImportMode = "merge",
    conflict: ConflictPolicy = "skip",
    dry_run: bool = False,
    fallback_user_id: str | None = None,
    fallback_team_id: str | None = None,
    data_dir: Path | None = None,
) -> BundleImportReport:
    """Import an encrypted `.testerbundle` into `conn` with RBAC/ID mapping and vault re-sealing."""
    if len(data_key) != 32:
        raise TesterError("backup.invalid_key", "Data key must be 32 bytes.", 500)

    manifest, tables_payload, files = _unpack_bundle(encrypted_bytes, passphrase)
    run_migrations(conn)

    scopes = [str(s) for s in (manifest.get("scopes") or [])]
    counts = {str(k): int(v) for k, v in (manifest.get("counts") or {}).items()}
    inserted: dict[str, int] = {}
    updated: dict[str, int] = {}
    skipped: dict[str, int] = {}
    warnings: list[str] = []

    if mode == "replace" and "users" in tables_payload:
        rbac_users = tables_payload.get("users") or []
        has_admin = any(
            (u.get("cols") or {}).get("platform_role") == "admin"
            and (u.get("cols") or {}).get("status") == "active"
            for u in rbac_users
        )
        if not has_admin:
            raise TesterError(
                "backup.invalid_rbac",
                "Cannot replace installation RBAC with a bundle that has no active admin user.",
                400,
            )

    existing_users_by_email: dict[str, str] = {
        str(r[1]).lower(): str(r[0])
        for r in conn.execute("SELECT id, email FROM users").fetchall()
    }
    existing_user_ids: set[str] = set(existing_users_by_email.values())
    existing_teams_by_name: dict[str, str] = {
        str(r[1]).lower(): str(r[0])
        for r in conn.execute("SELECT id, name FROM teams").fetchall()
    }
    existing_team_ids: set[str] = set(existing_teams_by_name.values())

    if mode == "replace":
        if not fallback_user_id:
            first_admin = conn.execute(
                "SELECT id FROM users WHERE platform_role='admin' AND status='active' LIMIT 1"
            ).fetchone()
            fallback_user_id = str(first_admin[0]) if first_admin else None
    elif not fallback_user_id:
        first_user = conn.execute(
            "SELECT id FROM users WHERE status='active' ORDER BY platform_role='admin' DESC LIMIT 1"
        ).fetchone()
        fallback_user_id = str(first_user[0]) if first_user else None

    keys_map = derived_keys_map(data_key)
    user_map: dict[str, str] = {}
    team_map: dict[str, str] = {}
    skipped_team_ids: set[str] = set()
    id_maps: dict[str, dict[str, str]] = {}

    def map_user(uid: str | None) -> str | None:
        if not uid:
            return None
        if uid in user_map:
            return user_map[uid]
        if uid in existing_user_ids:
            return uid
        return fallback_user_id

    def map_team(tid: str | None) -> str | None:
        if not tid:
            return None
        if tid in team_map:
            return team_map[tid]
        if tid in existing_team_ids:
            return tid
        return fallback_team_id

    def bump(bucket: dict[str, int], table: str) -> None:
        bucket[table] = bucket.get(table, 0) + 1

    # Stage work inside a savepoint/transaction; roll back automatically on dry_run!
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("BEGIN IMMEDIATE;")
    try:
        if mode == "replace":
            # Delete in reverse dependency order. If users are being replaced, clear all dependent tables too.
            replacing_users = "users" in tables_payload
            all_ordered: list[str] = []
            for group in (
                "rbac",
                "tunnels",
                "connections",
                "api_client",
                "api_client_history",
                "api_studio",
                "api_studio_history",
                "tables",
                "automation",
                "automation_history",
                "extensions",
            ):
                all_ordered.extend(SCOPE_TABLES[group])
            for table in reversed(all_ordered):
                if (replacing_users or table in tables_payload) and _table_exists(
                    conn, table
                ):
                    if table == "users":
                        # Clear ephemeral auth tables first so FK deletes succeed cleanly
                        for ephem in (
                            "sessions",
                            "access_tokens",
                            "recovery_codes",
                            "password_reset_tokens",
                            "setup_tokens",
                            "auth_attempts",
                        ):
                            if _table_exists(conn, ephem):
                                conn.execute(f'DELETE FROM "{ephem}"')
                    conn.execute(f'DELETE FROM "{table}"')
            existing_users_by_email.clear()
            existing_user_ids.clear()
            existing_teams_by_name.clear()
            existing_team_ids.clear()

        # 1. RBAC: platform_settings, users, password_credentials, totp_credentials, teams, team_members
        if "platform_settings" in tables_payload and _table_exists(
            conn, "platform_settings"
        ):
            tcols = _table_columns(conn, "platform_settings")
            pk_cols = _table_pk_cols(conn, "platform_settings") or ["key"]
            for entry in tables_payload["platform_settings"]:
                cols = dict(entry["cols"])
                key = cols.get("key")
                exists = (
                    conn.execute(
                        "SELECT 1 FROM platform_settings WHERE key = ?", (key,)
                    ).fetchone()
                    is not None
                )
                if exists and conflict == "skip" and mode == "merge":
                    bump(skipped, "platform_settings")
                    continue
                _insert_or_upsert(
                    conn,
                    "platform_settings",
                    cols,
                    tcols,
                    pk_cols=pk_cols,
                    replace_existing=exists,
                )
                bump(updated if exists else inserted, "platform_settings")

        if "users" in tables_payload and _table_exists(conn, "users"):
            tcols = _table_columns(conn, "users")
            for entry in tables_payload["users"]:
                cols = dict(entry["cols"])
                old_uid = str(cols.get("id") or "")
                if not _SAFE_ID.fullmatch(old_uid):
                    raise TesterError(
                        "backup.invalid_format",
                        "Bundle contains an invalid user identifier.",
                        400,
                    )
                role = str(cols.get("platform_role") or "member")
                u_status = str(cols.get("status") or "active")
                if role not in _VALID_ROLES or u_status not in _VALID_USER_STATUS:
                    raise TesterError(
                        "backup.invalid_rbac",
                        "Bundle contains an invalid user role or status.",
                        400,
                    )
                email_l = str(cols["email"]).lower()
                existing_uid = existing_users_by_email.get(email_l)
                if existing_uid and mode == "merge":
                    user_map[old_uid] = existing_uid
                    if conflict == "overwrite":
                        cols["id"] = existing_uid
                        conn.execute(
                            "UPDATE users SET full_name = ?, platform_role = ?, status = ?, updated_at = ? WHERE id = ?",
                            (
                                cols["full_name"],
                                role,
                                u_status,
                                cols["updated_at"],
                                existing_uid,
                            ),
                        )
                        _revoke_user_tokens(conn, existing_uid)
                        bump(updated, "users")
                    else:
                        bump(skipped, "users")
                    continue
                new_uid = (
                    old_uid
                    if old_uid not in existing_user_ids
                    else str(uuid_utils.uuid7())
                )
                cols["id"] = new_uid
                user_map[old_uid] = new_uid
                existing_users_by_email[email_l] = new_uid
                existing_user_ids.add(new_uid)
                _insert_or_upsert(conn, "users", cols, tcols)
                bump(inserted, "users")

        if "password_credentials" in tables_payload and _table_exists(
            conn, "password_credentials"
        ):
            tcols = _table_columns(conn, "password_credentials")
            pk_cols = _table_pk_cols(conn, "password_credentials") or ["user_id"]
            for entry in tables_payload["password_credentials"]:
                cols = dict(entry["cols"])
                old_uid = str(cols["user_id"])
                new_uid = user_map.get(old_uid, old_uid)
                if new_uid not in existing_user_ids:
                    continue
                cols["user_id"] = new_uid
                exists = (
                    conn.execute(
                        "SELECT 1 FROM password_credentials WHERE user_id = ?",
                        (new_uid,),
                    ).fetchone()
                    is not None
                )
                if exists and conflict != "overwrite" and mode == "merge":
                    bump(skipped, "password_credentials")
                    continue
                _insert_or_upsert(
                    conn,
                    "password_credentials",
                    cols,
                    tcols,
                    pk_cols=pk_cols,
                    replace_existing=exists,
                )
                if exists:
                    _revoke_user_tokens(conn, new_uid)
                bump(updated if exists else inserted, "password_credentials")

        if "totp_credentials" in tables_payload and _table_exists(
            conn, "totp_credentials"
        ):
            tcols = _table_columns(conn, "totp_credentials")
            pk_cols = _table_pk_cols(conn, "totp_credentials") or ["user_id"]
            for entry in tables_payload["totp_credentials"]:
                cols = dict(entry["cols"])
                dec = entry.get("decrypted") or {}
                old_uid = str(cols["user_id"])
                new_uid = user_map.get(old_uid, old_uid)
                if new_uid not in existing_user_ids:
                    continue
                cols["user_id"] = new_uid
                exists = (
                    conn.execute(
                        "SELECT 1 FROM totp_credentials WHERE user_id = ?", (new_uid,)
                    ).fetchone()
                    is not None
                )
                if exists and conflict != "overwrite" and mode == "merge":
                    bump(skipped, "totp_credentials")
                    continue
                _reseal_row_blobs("totp_credentials", cols, dec, keys_map, {}, {})
                if cols.get("secret_encrypted") is None:
                    raise TesterError(
                        "backup.invalid_format",
                        "Bundle is missing decrypted TOTP secret.",
                        400,
                    )
                _insert_or_upsert(
                    conn,
                    "totp_credentials",
                    cols,
                    tcols,
                    pk_cols=pk_cols,
                    replace_existing=exists,
                )
                if exists:
                    _revoke_user_tokens(conn, new_uid)
                bump(updated if exists else inserted, "totp_credentials")

        if "teams" in tables_payload and _table_exists(conn, "teams"):
            tcols = _table_columns(conn, "teams")
            for entry in tables_payload["teams"]:
                cols = dict(entry["cols"])
                old_tid = str(cols["id"])
                tname_l = str(cols["name"]).lower()
                cols["created_by"] = (
                    map_user(cols.get("created_by")) or fallback_user_id
                )
                if not cols["created_by"]:
                    warnings.append(
                        f"Skipped team {cols['name']!r}: no valid owner user."
                    )
                    bump(skipped, "teams")
                    continue
                existing_tid = existing_teams_by_name.get(tname_l)
                if not existing_tid and old_tid in existing_team_ids:
                    existing_tid = old_tid
                if existing_tid and mode == "merge":
                    if conflict == "skip":
                        team_map[old_tid] = existing_tid
                        skipped_team_ids.add(existing_tid)
                        bump(skipped, "teams")
                        continue
                    if conflict == "overwrite":
                        team_map[old_tid] = existing_tid
                        conn.execute(
                            "UPDATE teams SET description = ?, status = ?, join_policy = ?, allowed_domains = ? WHERE id = ?",
                            (
                                cols.get("description", ""),
                                cols.get("status", "active"),
                                cols.get("join_policy", "invite_only"),
                                cols.get("allowed_domains", ""),
                                existing_tid,
                            ),
                        )
                        bump(updated, "teams")
                        continue
                    # rename
                    new_tid = str(uuid_utils.uuid7())
                    cols["id"] = new_tid
                    cols["name"] = _unique_label(
                        conn, "teams", "name", str(cols["name"])
                    )
                    team_map[old_tid] = new_tid
                    existing_team_ids.add(new_tid)
                    existing_teams_by_name[str(cols["name"]).lower()] = new_tid
                    _insert_or_upsert(conn, "teams", cols, tcols)
                    bump(inserted, "teams")
                    continue
                team_map[old_tid] = old_tid
                existing_team_ids.add(old_tid)
                existing_teams_by_name[tname_l] = old_tid
                _insert_or_upsert(conn, "teams", cols, tcols)
                bump(inserted, "teams")

        if "team_members" in tables_payload and _table_exists(conn, "team_members"):
            tcols = _table_columns(conn, "team_members")
            pk_cols = _table_pk_cols(conn, "team_members") or ["team_id", "user_id"]
            for entry in tables_payload["team_members"]:
                cols = dict(entry["cols"])
                tid = map_team(cols.get("team_id"))
                uid = map_user(cols.get("user_id"))
                if not tid or not uid or tid in skipped_team_ids:
                    bump(skipped, "team_members")
                    continue
                cols["team_id"] = tid
                cols["user_id"] = uid
                exists = (
                    conn.execute(
                        "SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ?",
                        (tid, uid),
                    ).fetchone()
                    is not None
                )
                if exists and conflict != "overwrite" and mode == "merge":
                    bump(skipped, "team_members")
                    continue
                _insert_or_upsert(
                    conn,
                    "team_members",
                    cols,
                    tcols,
                    pk_cols=pk_cols,
                    replace_existing=exists,
                )
                bump(updated if exists else inserted, "team_members")

        for extra_rbac in ("team_join_requests", "team_invitations"):
            if extra_rbac in tables_payload and _table_exists(conn, extra_rbac):
                tcols = _table_columns(conn, extra_rbac)
                pk_cols = _table_pk_cols(conn, extra_rbac) or ["id"]
                for entry in tables_payload[extra_rbac]:
                    cols = dict(entry["cols"])
                    tid = map_team(cols.get("team_id"))
                    if not tid or tid in skipped_team_ids:
                        bump(skipped, extra_rbac)
                        continue
                    cols["team_id"] = tid
                    if "user_id" in cols:
                        uid = map_user(cols.get("user_id"))
                        if not uid:
                            bump(skipped, extra_rbac)
                            continue
                        cols["user_id"] = uid
                    for ucol in ("created_by", "reviewed_by"):
                        if ucol in cols and cols[ucol] is not None:
                            cols[ucol] = map_user(str(cols[ucol])) or fallback_user_id
                    if extra_rbac == "team_invitations" and not cols.get("created_by"):
                        bump(skipped, extra_rbac)
                        continue
                    exists = (
                        conn.execute(
                            f'SELECT 1 FROM "{extra_rbac}" WHERE id = ?',
                            (cols.get("id"),),
                        ).fetchone()
                        is not None
                    )
                    if exists and conflict != "overwrite" and mode == "merge":
                        bump(skipped, extra_rbac)
                        continue
                    _insert_or_upsert(
                        conn,
                        extra_rbac,
                        cols,
                        tcols,
                        pk_cols=pk_cols,
                        replace_existing=exists,
                    )
                    bump(updated if exists else inserted, extra_rbac)

        # 2. Generic helper for primary & dependent resource tables
        existing_tunnel_ids: set[str] = (
            {str(r[0]) for r in conn.execute("SELECT id FROM tunnels").fetchall()}
            if _table_exists(conn, "tunnels")
            else set()
        )
        existing_target_ids: set[str] = (
            {
                str(r[0])
                for r in conn.execute("SELECT id FROM tunnel_targets").fetchall()
            }
            if _table_exists(conn, "tunnel_targets")
            else set()
        )
        existing_conn_ids: set[str] = (
            {
                str(r[0])
                for r in conn.execute("SELECT id FROM workbook_connections").fetchall()
            }
            if _table_exists(conn, "workbook_connections")
            else set()
        )

        tunnel_map = id_maps.setdefault("tunnels", {})
        target_map = id_maps.setdefault("tunnel_targets", {})

        def remap_fk_fields(table: str, cols: dict[str, Any]) -> bool:
            for ucol in (
                "owner_user_id",
                "user_id",
                "created_by",
                "updated_by",
                "granted_by",
                "reviewed_by",
                "host_key_approved_by",
            ):
                if ucol in cols and cols[ucol] is not None:
                    mapped = map_user(str(cols[ucol]))
                    if mapped is None and ucol in (
                        "owner_user_id",
                        "user_id",
                        "created_by",
                    ):
                        return False
                    cols[ucol] = mapped

            for tcol in ("team_id", "owner_team_id"):
                if tcol in cols and cols[tcol] is not None:
                    mapped_t = map_team(str(cols[tcol]))
                    cols[tcol] = mapped_t
                    if mapped_t is None and "team_access" in cols:
                        cols["team_access"] = "none"
                    if (
                        mapped_t is None
                        and "visibility" in cols
                        and cols["visibility"] == "team"
                    ):
                        cols["visibility"] = "private"

            if (
                table != "tunnels"
                and "tunnel_id" in cols
                and cols["tunnel_id"] is not None
            ):
                old_tun = str(cols["tunnel_id"])
                mapped_tun = tunnel_map.get(old_tun, old_tun)
                if (
                    mapped_tun not in existing_tunnel_ids
                    and mapped_tun not in tunnel_map.values()
                ):
                    if table == "tunnel_targets":
                        return False
                    cols["tunnel_id"] = None
                else:
                    cols["tunnel_id"] = mapped_tun

            for tgt_col in ("tunnel_target_id", "target_id"):
                if (
                    table != "tunnel_targets"
                    and tgt_col in cols
                    and cols[tgt_col] is not None
                    and table
                    in (
                        "tunnel_target_credentials",
                        "tunnel_target_shares",
                        "tunnel_access_requests",
                        "tunnel_target_user_grants",
                        "api_request_history",
                        "loadtest_runners",
                        "loadtest_runs",
                        "scheduled_jobs",
                    )
                ):
                    old_tgt = str(cols[tgt_col])
                    mapped_tgt = target_map.get(old_tgt, old_tgt)
                    if (
                        mapped_tgt not in existing_target_ids
                        and mapped_tgt not in target_map.values()
                    ):
                        if table in (
                            "tunnel_target_credentials",
                            "tunnel_target_shares",
                            "tunnel_access_requests",
                            "tunnel_target_user_grants",
                        ):
                            return False
                        cols[tgt_col] = None
                    else:
                        cols[tgt_col] = mapped_tgt

            # Remap other parent IDs
            fk_parents = {
                "workbook_connection_scripts": (
                    "connection_id",
                    "workbook_connections",
                ),
                "private_workbook_scripts": (
                    "database_id",
                    "private_workbook_databases",
                ),
                "api_client_requests": ("collection_id", "api_client_collections"),
                "api_client_environment_secrets": (
                    "environment_id",
                    "api_client_environments",
                ),
                "api_client_history": ("collection_id", "api_client_collections"),
                "api_workspace_secrets": ("workspace_id", "api_workspaces"),
                "api_request_history": ("workspace_id", "api_workspaces"),
                "user_table_rows": ("table_id", "user_tables"),
                "loadtest_files": ("project_id", "loadtest_projects"),
                "loadtest_environments": ("project_id", "loadtest_projects"),
                "loadtest_schedules": ("runner_id", "loadtest_runners"),
                "loadtest_runs": ("runner_id", "loadtest_runners"),
                "loadtest_samples": ("run_id", "loadtest_runs"),
                "job_alerts": ("job_id", "scheduled_jobs"),
                "job_runs": ("job_id", "scheduled_jobs"),
                "job_run_logs": ("run_id", "job_runs"),
                "custom_tool_shares": ("tool_id", "custom_tools"),
                "custom_tool_packages": ("tool_id", "custom_tools"),
                "custom_tool_storage": ("tool_id", "custom_tools"),
                "marimo_notebook_shares": ("notebook_id", "marimo_notebooks"),
                "ai_messages": ("conversation_id", "ai_conversations"),
            }
            if table in fk_parents:
                fk_col, parent_table = fk_parents[table]
                if cols.get(fk_col) is not None:
                    pmap = id_maps.get(parent_table, {})
                    cols[fk_col] = pmap.get(str(cols[fk_col]), cols[fk_col])
            if table == "api_client_history" and cols.get("request_id") is not None:
                rmap = id_maps.get("api_client_requests", {})
                cols["request_id"] = rmap.get(
                    str(cols["request_id"]), cols["request_id"]
                )
            if table == "sequences" and cols.get("pool_connection_id") is not None:
                cmap = id_maps.get("workbook_connections", {})
                old_c = str(cols["pool_connection_id"])
                mapped_c = cmap.get(old_c, old_c)
                if mapped_c not in existing_conn_ids and mapped_c not in cmap.values():
                    cols["pool_connection_id"] = None
                else:
                    cols["pool_connection_id"] = mapped_c
            return True

        ordered_groups = (
            "tunnels",
            "connections",
            "api_client",
            "api_client_history",
            "api_studio",
            "api_studio_history",
            "tables",
            "automation",
            "automation_history",
            "extensions",
        )
        for group in ordered_groups:
            for table in SCOPE_TABLES[group]:
                if table not in tables_payload or not _table_exists(conn, table):
                    continue
                tcols = _table_columns(conn, table)
                pk_cols = _table_pk_cols(conn, table)
                has_id = "id" in tcols
                table_map = id_maps.setdefault(table, {})
                for entry in tables_payload[table]:
                    cols = dict(entry["cols"])
                    dec = entry.get("decrypted") or {}
                    if not remap_fk_fields(table, cols):
                        bump(skipped, table)
                        continue

                    if has_id and cols.get("id") is not None:
                        old_id = str(cols["id"])
                        exists = (
                            conn.execute(
                                f'SELECT 1 FROM "{table}" WHERE id = ?', (old_id,)
                            ).fetchone()
                            is not None
                        )
                        if exists and mode == "merge":
                            if conflict == "skip":
                                table_map[old_id] = old_id
                                bump(skipped, table)
                                continue
                            if conflict == "rename" and table in _RENAME_LABEL_COL:
                                new_id = str(uuid_utils.uuid7())
                                cols["id"] = new_id
                                label_col = _RENAME_LABEL_COL[table]
                                if label_col in cols and cols[label_col]:
                                    cols[label_col] = _unique_label(
                                        conn, table, label_col, str(cols[label_col])
                                    )
                                if "slug" in cols and cols["slug"]:
                                    cols["slug"] = f"{cols['slug']}-{new_id[:8]}"
                                table_map[old_id] = new_id
                                if table == "tunnels":
                                    existing_tunnel_ids.add(new_id)
                                elif table == "tunnel_targets":
                                    existing_target_ids.add(new_id)
                                elif table == "workbook_connections":
                                    existing_conn_ids.add(new_id)
                                _reseal_row_blobs(
                                    table, cols, dec, keys_map, tunnel_map, target_map
                                )
                                _insert_or_upsert(conn, table, cols, tcols)
                                bump(inserted, table)
                                continue
                            # overwrite
                            table_map[old_id] = old_id
                            _reseal_row_blobs(
                                table, cols, dec, keys_map, tunnel_map, target_map
                            )
                            _insert_or_upsert(
                                conn,
                                table,
                                cols,
                                tcols,
                                pk_cols=pk_cols or ["id"],
                                replace_existing=True,
                            )
                            bump(updated, table)
                            continue

                        table_map[old_id] = old_id
                        if table == "tunnels":
                            existing_tunnel_ids.add(old_id)
                        elif table == "tunnel_targets":
                            existing_target_ids.add(old_id)
                        elif table == "workbook_connections":
                            existing_conn_ids.add(old_id)
                        _reseal_row_blobs(
                            table, cols, dec, keys_map, tunnel_map, target_map
                        )
                        _insert_or_upsert(conn, table, cols, tcols)
                        bump(inserted, table)
                    else:
                        # Composite primary key tables (hops, credentials, shares, grants, env secrets, samples)
                        _reseal_row_blobs(
                            table, cols, dec, keys_map, tunnel_map, target_map
                        )
                        if (conflict == "overwrite" or mode == "replace") and pk_cols:
                            where_pk = " AND ".join(f'"{c}" = ?' for c in pk_cols)
                            row_exists = (
                                all(c in cols for c in pk_cols)
                                and conn.execute(
                                    f'SELECT 1 FROM "{table}" WHERE {where_pk}',
                                    [cols[c] for c in pk_cols],
                                ).fetchone()
                                is not None
                            )
                            _insert_or_upsert(
                                conn,
                                table,
                                cols,
                                tcols,
                                pk_cols=pk_cols,
                                replace_existing=row_exists,
                            )
                            bump(updated if row_exists else inserted, table)
                        else:
                            try:
                                _insert_or_upsert(conn, table, cols, tcols)
                                bump(inserted, table)
                            except apsw.ConstraintError:
                                bump(skipped, table)

        if _table_exists(conn, "installation"):
            has_admin_row = (
                _table_exists(conn, "users")
                and conn.execute(
                    "SELECT 1 FROM users WHERE platform_role='admin' AND status='active' LIMIT 1"
                ).fetchone()
                is not None
            )
            if mode == "replace" or has_admin_row:
                now_ts = int(time.time() * 1000)
                conn.execute(
                    "INSERT INTO installation (id, created_at, initialized_at) VALUES (1, ?, ?) "
                    "ON CONFLICT(id) DO UPDATE SET initialized_at = COALESCE(installation.initialized_at, excluded.initialized_at)",
                    (now_ts, now_ts),
                )

        files_written = 0
        if files and not dry_run:
            target_dir = (data_dir or get_data_dir()).resolve()
            for rel, content in files:
                # Remap users/<old_uid>/... -> users/<new_uid>/... if user ID changed
                parts = rel.split("/")
                if len(parts) >= 3 and parts[0] == "users" and parts[1] in user_map:
                    mapped_uid = user_map[parts[1]]
                    if not _SAFE_ID.fullmatch(mapped_uid):
                        raise TesterError(
                            "backup.unsafe_archive",
                            f"Refusing unsafe remapped user directory: {rel}",
                            400,
                        )
                    parts[1] = mapped_uid
                    rel = "/".join(parts)
                if not any(rel == d or rel.startswith(f"{d}/") for d in _FILE_DIRS):
                    raise TesterError(
                        "backup.unsafe_archive",
                        f"Refusing file outside allowed data subdirectories: {rel}",
                        400,
                    )
                dest = (target_dir / rel).resolve()
                try:
                    dest.relative_to(target_dir)
                except ValueError as exc:
                    raise TesterError(
                        "backup.unsafe_archive",
                        f"Refusing to write outside data directory: {rel}",
                        400,
                    ) from exc
                _ensure_no_symlinks_under(target_dir, dest)
                if dest.exists() and conflict == "skip" and mode == "merge":
                    continue
                _atomic_write_file(dest, content)
                files_written += 1
        elif files and dry_run:
            files_written = len(files)

        if dry_run:
            conn.execute("ROLLBACK;")
        else:
            conn.execute("COMMIT;")
    except Exception:
        with contextlib.suppress(apsw.Error):
            conn.execute("ROLLBACK;")
        raise

    return BundleImportReport(
        dry_run=dry_run,
        mode=mode,
        conflict=conflict,
        scopes=scopes,
        schema_version=int(manifest.get("schema_version") or 0),
        created_at=int(manifest.get("created_at") or 0),
        counts=counts,
        inserted=inserted,
        updated=updated,
        skipped=skipped,
        files_written=files_written,
        warnings=warnings,
    )
