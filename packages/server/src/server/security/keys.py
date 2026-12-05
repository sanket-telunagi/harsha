import os
import secrets
from pathlib import Path

import blake3
import keyring
from keyring.errors import KeyringError

SERVICE_NAME = "tester"
ENTRY_NAME = "data-key"


def _validate_data_key(key: bytes, source: str) -> bytes:
    if len(key) != 32:
        raise RuntimeError(f"{source} must contain exactly 32 bytes")
    return key


def _read_or_create_key_file(path: Path) -> bytes:
    if path.exists():
        return _validate_data_key(path.read_bytes(), str(path))

    path.parent.mkdir(parents=True, exist_ok=True)
    if os.name == "nt":
        path.write_bytes(secrets.token_bytes(32))
    else:
        descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(descriptor, "wb") as file:
            file.write(secrets.token_bytes(32))
    return _validate_data_key(path.read_bytes(), str(path))


def get_or_create_data_key() -> bytes:
    env_file = os.environ.get("TESTER_DATA_KEY_FILE")
    if env_file:
        return _read_or_create_key_file(Path(env_file))

    try:
        stored = keyring.get_password(SERVICE_NAME, ENTRY_NAME)
        if stored:
            try:
                return _validate_data_key(
                    bytes.fromhex(stored), "The Tester keyring entry"
                )
            except ValueError as error:
                raise RuntimeError(
                    "The Tester keyring entry is not valid hex"
                ) from error
        new_key = secrets.token_bytes(32)
        keyring.set_password(SERVICE_NAME, ENTRY_NAME, new_key.hex())
        return new_key
    except KeyringError as error:
        raise RuntimeError(
            "The operating-system keyring is unavailable. Set "
            "TESTER_DATA_KEY_FILE to a service-account-only file."
        ) from error


def derive_key(data_key: bytes, purpose: str) -> bytes:
    return blake3.blake3(data_key, derive_key_context=f"tester 2026 {purpose}").digest()
