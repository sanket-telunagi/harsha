"""Cryptographic primitives and vault column specs for backup, rekey, and attach."""

from __future__ import annotations

import os
import secrets
import struct
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Any

from argon2.low_level import Type, hash_secret_raw
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from server.errors import TesterError
from server.security.keys import derive_key

MIN_PASSPHRASE_LENGTH = 12
MAX_PASSPHRASE_LENGTH = 256

_BUNDLE_MAGIC = b"TSTRBND1"
_KEY_MAGIC = b"TSTRKEY1"
_HEADER_FMT = struct.Struct(">8sBBIIII16s12s")
# header fields: magic(8), version(1), kdf_id(1), time_cost(4), mem_kib(4), parallelism(4), reserved(4), salt(16), nonce(12)
_FORMAT_VERSION = 1
_KDF_ARGON2ID = 1

_ARGON2_TIME_COST = 3
_ARGON2_MEMORY_KIB = 65536  # 64 MiB
_ARGON2_PARALLELISM = 1
_KEY_LEN = 32

NONCE_BYTES = 12
TAG_BYTES = 16


def validate_passphrase(passphrase: str, field_name: str = "passphrase") -> None:
    if not passphrase or len(passphrase) < MIN_PASSPHRASE_LENGTH:
        raise TesterError(
            "backup.weak_passphrase",
            f"Passphrase must be at least {MIN_PASSPHRASE_LENGTH} characters.",
            400,
            {field_name: f"Use at least {MIN_PASSPHRASE_LENGTH} characters."},
        )
    if len(passphrase) > MAX_PASSPHRASE_LENGTH:
        raise TesterError(
            "backup.weak_passphrase",
            f"Passphrase must be at most {MAX_PASSPHRASE_LENGTH} characters.",
            400,
            {field_name: "Passphrase is too long."},
        )


def _derive_kdf_key(
    passphrase: str,
    salt: bytes,
    *,
    time_cost: int,
    memory_kib: int,
    parallelism: int,
) -> bytes:
    if time_cost < 1 or time_cost > 6 or memory_kib < 8192 or memory_kib > 131072:
        raise TesterError(
            "backup.invalid_format", "Unsupported KDF parameters in archive.", 400
        )
    if parallelism < 1 or parallelism > 4:
        raise TesterError(
            "backup.invalid_format", "Unsupported KDF parallelism in archive.", 400
        )
    return hash_secret_raw(
        secret=passphrase.encode("utf-8"),
        salt=salt,
        time_cost=time_cost,
        memory_cost=memory_kib,
        parallelism=parallelism,
        hash_len=_KEY_LEN,
        type=Type.ID,
    )


def _encrypt_envelope(magic: bytes, plaintext: bytes, passphrase: str) -> bytes:
    validate_passphrase(passphrase)
    salt = secrets.token_bytes(16)
    nonce = os.urandom(NONCE_BYTES)
    key = _derive_kdf_key(
        passphrase,
        salt,
        time_cost=_ARGON2_TIME_COST,
        memory_kib=_ARGON2_MEMORY_KIB,
        parallelism=_ARGON2_PARALLELISM,
    )
    header = _HEADER_FMT.pack(
        magic,
        _FORMAT_VERSION,
        _KDF_ARGON2ID,
        _ARGON2_TIME_COST,
        _ARGON2_MEMORY_KIB,
        _ARGON2_PARALLELISM,
        0,
        salt,
        nonce,
    )
    ciphertext = AESGCM(key).encrypt(nonce, plaintext, header)
    return header + ciphertext


def _decrypt_envelope(expected_magic: bytes, payload: bytes, passphrase: str) -> bytes:
    if not passphrase:
        raise TesterError(
            "backup.invalid_passphrase",
            "Enter the passphrase to unlock this archive.",
            400,
            {"passphrase": "Enter the passphrase."},
        )
    if len(payload) < _HEADER_FMT.size + TAG_BYTES:
        raise TesterError(
            "backup.invalid_format",
            "The file is truncated or not a valid Tester archive.",
            400,
        )
    header = payload[: _HEADER_FMT.size]
    magic, version, kdf_id, t_cost, mem_kib, parallel, _reserved, salt, nonce = (
        _HEADER_FMT.unpack(header)
    )
    if magic != expected_magic or version != _FORMAT_VERSION or kdf_id != _KDF_ARGON2ID:
        raise TesterError(
            "backup.invalid_format",
            "Unrecognized archive header or unsupported version.",
            400,
        )
    key = _derive_kdf_key(
        passphrase,
        salt,
        time_cost=t_cost,
        memory_kib=mem_kib,
        parallelism=parallel,
    )
    try:
        return AESGCM(key).decrypt(nonce, payload[_HEADER_FMT.size :], header)
    except InvalidTag as exc:
        raise TesterError(
            "backup.decrypt_failed",
            "Could not decrypt archive — wrong passphrase or corrupted file.",
            400,
            {"passphrase": "Wrong passphrase or corrupted file."},
        ) from exc


def encrypt_bytes_with_passphrase(plaintext: bytes, passphrase: str) -> bytes:
    return _encrypt_envelope(_BUNDLE_MAGIC, plaintext, passphrase)


def decrypt_bytes_with_passphrase(payload: bytes, passphrase: str) -> bytes:
    return _decrypt_envelope(_BUNDLE_MAGIC, payload, passphrase)


def wrap_data_key(data_key: bytes, passphrase: str) -> bytes:
    if len(data_key) != _KEY_LEN:
        raise ValueError("Data key must be exactly 32 bytes.")
    return _encrypt_envelope(_KEY_MAGIC, data_key, passphrase)


def unwrap_data_key(payload: bytes, passphrase: str) -> bytes:
    key = _decrypt_envelope(_KEY_MAGIC, payload, passphrase)
    if len(key) != _KEY_LEN:
        raise TesterError(
            "backup.invalid_format", "Wrapped data key has invalid length.", 400
        )
    return key


def unseal_raw(blob: bytes, derived_key: bytes, aad: bytes) -> bytes:
    if len(blob) < NONCE_BYTES + TAG_BYTES:
        raise ValueError("Encrypted blob is truncated.")
    return AESGCM(derived_key).decrypt(blob[:NONCE_BYTES], blob[NONCE_BYTES:], aad)


def seal_raw(plaintext: bytes, derived_key: bytes, aad: bytes) -> bytes:
    nonce = os.urandom(NONCE_BYTES)
    return nonce + AESGCM(derived_key).encrypt(nonce, plaintext, aad)


@dataclass(frozen=True)
class EncryptedColumnSpec:
    """Describes one encrypted BLOB column and how its derived key and AAD are constructed."""

    table: str
    pk_cols: tuple[str, ...]
    blob_col: str
    vault_purpose: str
    aad_builder: Callable[[Mapping[str, Any]], bytes]
    key_version_col: str | None = "key_version"
    fixed_key_version: int = 1


def _std_aad(
    aad_table: str,
    aad_purpose: str,
    row_id_fn: Callable[[Mapping[str, Any]], str],
    fixed_kv: int | None = None,
) -> Callable[[Mapping[str, Any]], bytes]:
    def build(row: Mapping[str, Any]) -> bytes:
        kv = fixed_kv if fixed_kv is not None else int(row.get("key_version") or 1)
        return f"{aad_table}:{row_id_fn(row)}:{aad_purpose}:{kv}".encode()

    return build


def _id_str(col: str = "id") -> Callable[[Mapping[str, Any]], str]:
    return lambda row: str(row[col])


VAULT_SPECS: tuple[EncryptedColumnSpec, ...] = (
    EncryptedColumnSpec(
        table="totp_credentials",
        pk_cols=("user_id",),
        blob_col="secret_encrypted",
        vault_purpose="totp secret encryption",
        aad_builder=lambda r: str(r["user_id"]).encode("utf-8"),
    ),
    EncryptedColumnSpec(
        table="workbook_connections",
        pk_cols=("id",),
        blob_col="secret_encrypted",
        vault_purpose="workbook connection secret encryption",
        aad_builder=_std_aad("workbook_connections", "couchbase_password", _id_str()),
    ),
    EncryptedColumnSpec(
        table="workbook_connections",
        pk_cols=("id",),
        blob_col="config_encrypted",
        vault_purpose="workbook connection secret encryption",
        aad_builder=_std_aad("workbook_connections", "config", _id_str(), fixed_kv=1),
        key_version_col=None,
    ),
    EncryptedColumnSpec(
        table="workbook_connection_scripts",
        pk_cols=("id",),
        blob_col="sql_text_encrypted",
        vault_purpose="workbook connection secret encryption",
        aad_builder=_std_aad(
            "workbook_connection_scripts", "script", _id_str(), fixed_kv=1
        ),
        key_version_col=None,
    ),
    EncryptedColumnSpec(
        table="tunnel_hops",
        pk_cols=("tunnel_id", "position"),
        blob_col="secret_encrypted",
        vault_purpose="tunnel secret encryption",
        aad_builder=_std_aad(
            "tunnel_hops",
            "hop_credential",
            lambda r: f"{r['tunnel_id']}:{r['position']}",
        ),
    ),
    EncryptedColumnSpec(
        table="tunnel_target_credentials",
        pk_cols=("target_id", "access"),
        blob_col="secret_encrypted",
        vault_purpose="tunnel secret encryption",
        aad_builder=_std_aad(
            "tunnel_target_credentials",
            "target_credential",
            lambda r: f"{r['target_id']}:{r['access']}",
        ),
    ),
    EncryptedColumnSpec(
        table="api_workspaces",
        pk_cols=("id",),
        blob_col="content_encrypted",
        vault_purpose="api studio workspace encryption",
        aad_builder=_std_aad("api_workspaces", "content", _id_str()),
    ),
    EncryptedColumnSpec(
        table="api_workspace_secrets",
        pk_cols=("workspace_id", "user_id"),
        blob_col="secrets_encrypted",
        vault_purpose="api studio workspace encryption",
        aad_builder=_std_aad(
            "api_workspace_secrets",
            "secrets",
            lambda r: f"{r['workspace_id']}:{r['user_id']}",
        ),
    ),
    EncryptedColumnSpec(
        table="api_request_history",
        pk_cols=("id",),
        blob_col="summary_encrypted",
        vault_purpose="api studio history encryption",
        aad_builder=_std_aad("api_request_history", "summary", _id_str()),
    ),
    EncryptedColumnSpec(
        table="api_request_history",
        pk_cols=("id",),
        blob_col="detail_encrypted",
        vault_purpose="api studio history encryption",
        aad_builder=_std_aad("api_request_history", "detail", _id_str()),
    ),
    EncryptedColumnSpec(
        table="api_client_collections",
        pk_cols=("id",),
        blob_col="content_encrypted",
        vault_purpose="api client vault encryption",
        aad_builder=_std_aad("api_client_collections", "content", _id_str()),
    ),
    EncryptedColumnSpec(
        table="api_client_requests",
        pk_cols=("id",),
        blob_col="data_encrypted",
        vault_purpose="api client vault encryption",
        aad_builder=_std_aad("api_client_requests", "data", _id_str()),
    ),
    EncryptedColumnSpec(
        table="api_client_environments",
        pk_cols=("id",),
        blob_col="variables_encrypted",
        vault_purpose="api client vault encryption",
        aad_builder=_std_aad("api_client_environments", "vars", _id_str()),
    ),
    EncryptedColumnSpec(
        table="api_client_environment_secrets",
        pk_cols=("environment_id", "user_id"),
        blob_col="secrets_encrypted",
        vault_purpose="api client vault encryption",
        aad_builder=_std_aad(
            "api_client_environment_secrets",
            "secrets",
            lambda r: f"{r['environment_id']}:{r['user_id']}",
        ),
    ),
    EncryptedColumnSpec(
        table="api_client_history",
        pk_cols=("id",),
        blob_col="detail_encrypted",
        vault_purpose="api client vault encryption",
        aad_builder=_std_aad("api_client_history", "detail", _id_str()),
    ),
    EncryptedColumnSpec(
        table="loadtest_runners",
        pk_cols=("id",),
        blob_col="secret_encrypted",
        vault_purpose="load test runner encryption",
        aad_builder=_std_aad("loadtest_runners", "credential", _id_str()),
    ),
    EncryptedColumnSpec(
        table="loadtest_runs",
        pk_cols=("id",),
        blob_col="script_encrypted",
        vault_purpose="load test runner encryption",
        aad_builder=_std_aad("loadtest_runs", "script", _id_str()),
    ),
    EncryptedColumnSpec(
        table="loadtest_schedules",
        pk_cols=("id",),
        blob_col="script_encrypted",
        vault_purpose="load test runner encryption",
        aad_builder=_std_aad("loadtest_schedules", "script", _id_str()),
    ),
    EncryptedColumnSpec(
        table="loadtest_environments",
        pk_cols=("id",),
        blob_col="secrets_encrypted",
        vault_purpose="load test runner encryption",
        aad_builder=_std_aad("loadtest_environments", "secrets", _id_str()),
    ),
    EncryptedColumnSpec(
        table="custom_tools",
        pk_cols=("id",),
        blob_col="variables_encrypted",
        vault_purpose="custom tool variable encryption",
        aad_builder=_std_aad("custom_tools", "variables", _id_str()),
    ),
    EncryptedColumnSpec(
        table="ai_credentials",
        pk_cols=("id",),
        blob_col="key_encrypted",
        vault_purpose="ai provider key",
        aad_builder=lambda r: (
            f"ai_credentials:{r['user_id']}:{r['provider']}:key:{int(r.get('key_version') or 1)}"
        ).encode(),
    ),
    EncryptedColumnSpec(
        table="scheduled_jobs",
        pk_cols=("id",),
        blob_col="config_encrypted",
        vault_purpose="scheduler configuration encryption",
        aad_builder=_std_aad("scheduled_jobs", "config", _id_str()),
    ),
    EncryptedColumnSpec(
        table="job_alerts",
        pk_cols=("id",),
        blob_col="secret_encrypted",
        vault_purpose="scheduler configuration encryption",
        aad_builder=_std_aad("job_alerts", "secret", _id_str(), fixed_kv=1),
        key_version_col=None,
    ),
    EncryptedColumnSpec(
        table="smtp_settings",
        pk_cols=("id",),
        blob_col="password_encrypted",
        vault_purpose="smtp password encryption",
        aad_builder=_std_aad("smtp_settings", "password", _id_str()),
    ),
)

SPECS_BY_TABLE: dict[str, tuple[EncryptedColumnSpec, ...]] = {}
for _spec in VAULT_SPECS:
    SPECS_BY_TABLE.setdefault(_spec.table, ())
    SPECS_BY_TABLE[_spec.table] = (*SPECS_BY_TABLE[_spec.table], _spec)


def derived_keys_map(data_key: bytes) -> dict[str, bytes]:
    purposes = {spec.vault_purpose for spec in VAULT_SPECS}
    return {p: derive_key(data_key, p) for p in purposes}
