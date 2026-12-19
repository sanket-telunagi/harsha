"""Database key verification and atomic vault re-keying across all encrypted tables."""

from __future__ import annotations

import contextlib
import os
import secrets
import tempfile
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import apsw
import keyring
from cryptography.exceptions import InvalidTag
from keyring.errors import KeyringError

from server.backup.crypto import (
    VAULT_SPECS,
    EncryptedColumnSpec,
    derived_keys_map,
    seal_raw,
    unseal_raw,
)
from server.errors import TesterError
from server.security.keys import ENTRY_NAME, SERVICE_NAME


@dataclass(frozen=True)
class KeyCheckResult:
    verified_rows: int
    failed_rows: int
    tables_checked: int

    @property
    def ok(self) -> bool:
        return self.failed_rows == 0


@dataclass(frozen=True)
class RekeySummary:
    reencrypted_rows: int
    tables_updated: int
    invalidated_recovery_codes: int


def _table_exists(conn: apsw.Connection, table: str) -> bool:
    row = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?", (table,)
    ).fetchone()
    return row is not None


def _table_columns(conn: apsw.Connection, table: str) -> set[str]:
    return {str(r[1]) for r in conn.execute(f'PRAGMA table_info("{table}")').fetchall()}


def _select_rows_for_spec(
    conn: apsw.Connection, spec: EncryptedColumnSpec
) -> list[dict[str, Any]]:
    if not _table_exists(conn, spec.table):
        return []
    available = _table_columns(conn, spec.table)
    needed: list[str] = [*spec.pk_cols, spec.blob_col]
    if (
        spec.key_version_col
        and spec.key_version_col in available
        and spec.key_version_col not in needed
    ):
        needed.append(spec.key_version_col)
    if (
        spec.table == "ai_credentials"
        and "provider" in available
        and "provider" not in needed
    ):
        needed.append("provider")
    cols_sql = ", ".join(f'"{c}"' for c in needed)
    cursor = conn.execute(
        f'SELECT {cols_sql} FROM "{spec.table}" WHERE "{spec.blob_col}" IS NOT NULL'
    )
    rows: list[dict[str, Any]] = []
    for raw in cursor.fetchall():
        rows.append(dict(zip(needed, raw, strict=True)))
    return rows


def verify_data_key(conn: apsw.Connection, data_key: bytes) -> KeyCheckResult:
    """Verify whether `data_key` can authenticate all encrypted rows in `conn`."""
    if len(data_key) != 32:
        raise TesterError("backup.invalid_key", "Data key must be 32 bytes.", 400)
    keys = derived_keys_map(data_key)
    verified = 0
    failed = 0
    tables: set[str] = set()
    for spec in VAULT_SPECS:
        rows = _select_rows_for_spec(conn, spec)
        if not rows:
            continue
        tables.add(spec.table)
        k = keys[spec.vault_purpose]
        for row in rows:
            blob = bytes(row[spec.blob_col])
            aad = spec.aad_builder(row)
            try:
                unseal_raw(blob, k, aad)
                verified += 1
            except (InvalidTag, ValueError):
                failed += 1
    return KeyCheckResult(
        verified_rows=verified, failed_rows=failed, tables_checked=len(tables)
    )


def rekey_database(
    conn: apsw.Connection, old_data_key: bytes, new_data_key: bytes
) -> RekeySummary:
    """Atomically decrypt every encrypted vault column with `old_data_key` and re-seal with `new_data_key`."""
    if len(old_data_key) != 32 or len(new_data_key) != 32:
        raise TesterError("backup.invalid_key", "Data keys must be 32 bytes.", 400)

    old_keys = derived_keys_map(old_data_key)
    new_keys = derived_keys_map(new_data_key)
    same_key = secrets.compare_digest(old_data_key, new_data_key)

    conn.execute("PRAGMA secure_delete = ON")
    reencrypted = 0
    updated_tables: set[str] = set()
    invalidated_recovery = 0

    with conn:
        for spec in VAULT_SPECS:
            rows = _select_rows_for_spec(conn, spec)
            if not rows:
                continue
            old_k = old_keys[spec.vault_purpose]
            new_k = new_keys[spec.vault_purpose]
            where_sql = " AND ".join(f'"{c}" = ?' for c in spec.pk_cols)
            update_sql = (
                f'UPDATE "{spec.table}" SET "{spec.blob_col}" = ? WHERE {where_sql}'
            )
            for row in rows:
                blob = bytes(row[spec.blob_col])
                aad = spec.aad_builder(row)
                try:
                    plaintext = unseal_raw(blob, old_k, aad)
                except (InvalidTag, ValueError) as exc:
                    raise TesterError(
                        "backup.key_mismatch",
                        f"Could not decrypt existing secrets in {spec.table}; the provided key does not match this database.",
                        400,
                    ) from exc
                new_blob = seal_raw(plaintext, new_k, aad)
                pk_vals = [row[c] for c in spec.pk_cols]
                conn.execute(update_sql, (new_blob, *pk_vals))
                reencrypted += 1
                updated_tables.add(spec.table)

        if not same_key and _table_exists(conn, "recovery_codes"):
            cnt_row = conn.execute(
                "SELECT COUNT(*) FROM recovery_codes WHERE used_at IS NULL"
            ).fetchone()
            invalidated_recovery = int(cnt_row[0]) if cnt_row else 0
            conn.execute("DELETE FROM recovery_codes")

    with contextlib.suppress(apsw.Error):
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")

    return RekeySummary(
        reencrypted_rows=reencrypted,
        tables_updated=len(updated_tables),
        invalidated_recovery_codes=invalidated_recovery,
    )


def set_active_data_key(new_key: bytes) -> str:
    """Persist `new_key` into TESTER_DATA_KEY_FILE (if configured) or the OS keyring."""
    if len(new_key) != 32:
        raise TesterError("backup.invalid_key", "Data key must be 32 bytes.", 400)
    env_file = os.environ.get("TESTER_DATA_KEY_FILE")
    if env_file:
        path = Path(env_file)
        path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp_name = tempfile.mkstemp(
            prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent)
        )
        tmp = Path(tmp_name)
        try:
            os.write(fd, new_key)
            os.close(fd)
            fd = -1
            if os.name != "nt":
                with contextlib.suppress(OSError):
                    os.chmod(tmp, 0o600)
            os.replace(tmp, path)
        finally:
            if fd >= 0:
                with contextlib.suppress(OSError):
                    os.close(fd)
            if tmp.exists():
                with contextlib.suppress(OSError):
                    tmp.unlink()
        if os.name != "nt":
            with contextlib.suppress(OSError):
                os.chmod(path, 0o600)
        return "key_file"

    try:
        keyring.set_password(SERVICE_NAME, ENTRY_NAME, new_key.hex())
        return "keyring"
    except KeyringError as exc:
        raise TesterError(
            "backup.keyring_unavailable",
            "Could not write the new data key to the OS keyring. Configure TESTER_DATA_KEY_FILE.",
            500,
        ) from exc


def rekey_database_and_persist(
    conn: apsw.Connection,
    old_data_key: bytes,
    new_data_key: bytes,
    persist_fn: Callable[[bytes], str] = set_active_data_key,
) -> tuple[RekeySummary, str]:
    """Re-key the DB and persist `new_data_key`, rolling back DB changes if persistence fails."""
    summary = rekey_database(conn, old_data_key, new_data_key)
    try:
        storage = persist_fn(new_data_key)
    except Exception:
        with contextlib.suppress(Exception):
            rekey_database(conn, new_data_key, old_data_key)
        raise
    return summary, storage
