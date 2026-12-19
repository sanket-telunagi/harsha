import os
from typing import Any

import msgspec
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from server.security.keys import derive_key

KEY_VERSION = 1
NONCE_BYTES = 12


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

    def seal(
        self,
        value: Any,
        *,
        table: str,
        row_id: str,
        purpose: str,
        key_version: int = KEY_VERSION,
    ) -> bytes:
        nonce = os.urandom(NONCE_BYTES)
        plaintext = msgspec.msgpack.encode(value)
        aad = self._aad(table, row_id, purpose, key_version)
        return nonce + AESGCM(self._key).encrypt(nonce, plaintext, aad)

    def open[T](
        self,
        blob: bytes,
        kind: type[T],
        *,
        table: str,
        row_id: str,
        purpose: str,
        key_version: int,
    ) -> T:
        if len(blob) < NONCE_BYTES + 16:
            raise ValueError("Encrypted tunnel secret is truncated.")
        aad = self._aad(table, row_id, purpose, key_version)
        try:
            plaintext = AESGCM(self._key).decrypt(
                blob[:NONCE_BYTES], blob[NONCE_BYTES:], aad
            )
        except InvalidTag as exc:
            raise ValueError("Encrypted tunnel secret failed authentication.") from exc
        return msgspec.msgpack.decode(plaintext, type=kind)


def hop_row_id(tunnel_id: str, position: int) -> str:
    return f"{tunnel_id}:{position}"
