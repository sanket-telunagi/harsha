import os
import secrets
import tempfile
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
    new_key = secrets.token_bytes(32)
    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent)
    )
    tmp_path = Path(tmp_name)
    try:
        os.write(fd, new_key)
        os.close(fd)
        fd = -1
        if os.name != "nt":
            os.chmod(tmp_path, 0o600)
        os.replace(tmp_path, path)
    finally:
        if fd >= 0:
            os.close(fd)
        if tmp_path.exists():
            tmp_path.unlink()
    if path.exists():
        return _validate_data_key(path.read_bytes(), str(path))
    return new_key


def inspect_data_key() -> tuple[bool, str]:
    """Read-only check for an existing valid 32-byte data key (never writes)."""
    env_file = os.environ.get("TESTER_DATA_KEY_FILE")
    if env_file:
        path = Path(env_file)
        if not path.exists():
            return False, f"Not created yet ({path})"
        _validate_data_key(path.read_bytes(), str(path))
        return True, f"Loaded from {path} (32 bytes)"

    try:
        stored = keyring.get_password(SERVICE_NAME, ENTRY_NAME)
    except KeyringError as error:
        raise RuntimeError(
            "The operating-system keyring is unavailable. Set "
            "TESTER_DATA_KEY_FILE to a service-account-only file."
        ) from error

    if not stored:
        return False, "Not created yet (OS keyring entry absent)"
    try:
        _validate_data_key(bytes.fromhex(stored), "The Tester keyring entry")
    except ValueError as error:
        raise RuntimeError("The Tester keyring entry is not valid hex") from error
    return True, "Loaded from OS keyring (32 bytes)"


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
