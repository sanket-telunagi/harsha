import os
import struct
from compression import zstd
from typing import Any

import msgspec
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from server.security.keys import derive_key

KEY_VERSION = 1
NONCE_BYTES = 12

# 0xC1 is permanently reserved/unused in the MessagePack specification, so this
# magic header can never collide with any legacy msgpack-encoded plaintext.
_ZSTD_MAGIC = b"\xc1Z1"
_ZSTD_HEADER = struct.Struct("<3sI")
_ZSTD_MIN_BYTES = 256
DEFAULT_MAX_DECOMPRESSED_BYTES = 16 * 1024 * 1024


def _compression_enabled() -> bool:
    return os.environ.get("HARSHA_VAULT_COMPRESS", "1").strip().lower() not in (
        "0",
        "false",
        "no",
        "off",
    )


def pack_payload(plaintext: bytes, *, compress: bool) -> bytes:
    """Optionally compress plaintext with zstd using an unambiguous 0xC1Z1 envelope."""
    if not compress or len(plaintext) < _ZSTD_MIN_BYTES or not _compression_enabled():
        return plaintext
    compressed = zstd.compress(plaintext, level=3)
    envelope = _ZSTD_HEADER.pack(_ZSTD_MAGIC, len(plaintext)) + compressed
    return envelope if len(envelope) < len(plaintext) else plaintext


def unpack_payload(
    plaintext: bytes, *, max_decompressed_bytes: int = DEFAULT_MAX_DECOMPRESSED_BYTES
) -> bytes:
    """Unpack a 0xC1Z1 zstd envelope with strict bomb protection, or return legacy raw bytes."""
    if not plaintext.startswith(_ZSTD_MAGIC):
        return plaintext
    if len(plaintext) < _ZSTD_HEADER.size:
        raise ValueError("Compressed vault payload header is truncated.")
    _, expected_len = _ZSTD_HEADER.unpack_from(plaintext, 0)
    if expected_len > max_decompressed_bytes:
        raise ValueError(
            f"Compressed vault payload exceeds limit ({expected_len} > {max_decompressed_bytes} bytes)."
        )
    out = zstd.decompress(plaintext[_ZSTD_HEADER.size :])
    if len(out) != expected_len:
        raise ValueError("Compressed vault payload length mismatch.")
    return out


class HopSecret(msgspec.Struct, frozen=True, kw_only=True):
    private_key: str | None = None
    passphrase: str | None = None
    certificate: str | None = None
    password: str | None = None


class TargetSecret(msgspec.Struct, frozen=True, kw_only=True):
    password: str


class TunnelVault:
    def __init__(
        self, data_key: bytes, purpose: str = "tunnel secret encryption"
    ) -> None:
        self._purpose = purpose
        self._key = derive_key(data_key, purpose)

    def rotate_key(self, data_key: bytes) -> None:
        self._key = derive_key(data_key, self._purpose)

    @staticmethod
    def _aad(table: str, row_id: str, purpose: str, key_version: int) -> bytes:
        return f"{table}:{row_id}:{purpose}:{key_version}".encode()

    def seal_bytes(
        self,
        plaintext: bytes,
        *,
        aad: bytes,
        compress: bool = False,
    ) -> bytes:
        nonce = os.urandom(NONCE_BYTES)
        packed = pack_payload(plaintext, compress=compress)
        return nonce + AESGCM(self._key).encrypt(nonce, packed, aad)

    def open_bytes(
        self,
        blob: bytes,
        *,
        aad: bytes,
        max_decompressed_bytes: int = DEFAULT_MAX_DECOMPRESSED_BYTES,
    ) -> bytes:
        if len(blob) < NONCE_BYTES + 16:
            raise ValueError("Encrypted tunnel secret is truncated.")
        try:
            packed = AESGCM(self._key).decrypt(
                blob[:NONCE_BYTES], blob[NONCE_BYTES:], aad
            )
        except InvalidTag as exc:
            raise ValueError("Encrypted tunnel secret failed authentication.") from exc
        return unpack_payload(packed, max_decompressed_bytes=max_decompressed_bytes)

    def seal(
        self,
        value: Any,
        *,
        table: str,
        row_id: str,
        purpose: str,
        key_version: int = KEY_VERSION,
        compress: bool = False,
    ) -> bytes:
        plaintext = msgspec.msgpack.encode(value)
        aad = self._aad(table, row_id, purpose, key_version)
        return self.seal_bytes(plaintext, aad=aad, compress=compress)

    def open[T](
        self,
        blob: bytes,
        kind: type[T],
        *,
        table: str,
        row_id: str,
        purpose: str,
        key_version: int,
        max_decompressed_bytes: int = DEFAULT_MAX_DECOMPRESSED_BYTES,
    ) -> T:
        aad = self._aad(table, row_id, purpose, key_version)
        plaintext = self.open_bytes(
            blob, aad=aad, max_decompressed_bytes=max_decompressed_bytes
        )
        return msgspec.msgpack.decode(plaintext, type=kind)


def hop_row_id(tunnel_id: str, position: int) -> str:
    return f"{tunnel_id}:{position}"
