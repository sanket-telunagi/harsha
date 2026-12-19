"""Encrypted backup, export/import, key rotation, and DB attach utilities."""

from server.backup.attach import attach_database, snapshot_database
from server.backup.bundle import (
    ALL_SCOPES,
    BundleImportReport,
    export_bundle,
    import_bundle,
    inspect_bundle,
)
from server.backup.crypto import (
    MIN_PASSPHRASE_LENGTH,
    decrypt_bytes_with_passphrase,
    encrypt_bytes_with_passphrase,
    unwrap_data_key,
    wrap_data_key,
)
from server.backup.rekey import (
    KeyCheckResult,
    RekeySummary,
    rekey_database,
    set_active_data_key,
    verify_data_key,
)

__all__ = [
    "ALL_SCOPES",
    "MIN_PASSPHRASE_LENGTH",
    "BundleImportReport",
    "KeyCheckResult",
    "RekeySummary",
    "attach_database",
    "decrypt_bytes_with_passphrase",
    "encrypt_bytes_with_passphrase",
    "export_bundle",
    "import_bundle",
    "inspect_bundle",
    "rekey_database",
    "set_active_data_key",
    "snapshot_database",
    "unwrap_data_key",
    "verify_data_key",
    "wrap_data_key",
]
