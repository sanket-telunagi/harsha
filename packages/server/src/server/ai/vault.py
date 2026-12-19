"""AES-256-GCM storage for a user's AI provider API key."""

from __future__ import annotations

import os

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from server.security.keys import derive_key

NONCE_BYTES = 12
TAG_BYTES = 16
KEY_VERSION = 1
PURPOSE = "ai provider key"


class AIKeyVault:
    def __init__(self, data_key: bytes) -> None:
        self._key = derive_key(data_key, PURPOSE)

    def rotate_key(self, data_key: bytes) -> None:
        self._key = derive_key(data_key, PURPOSE)

    @staticmethod
    def _aad(user_id: str, provider: str, key_version: int) -> bytes:
        return f"ai_credentials:{user_id}:{provider}:key:{key_version}".encode()

    def seal(self, api_key: str, *, user_id: str, provider: str) -> bytes:
        nonce = os.urandom(NONCE_BYTES)
        blob = AESGCM(self._key).encrypt(
            nonce,
            api_key.encode("utf-8"),
            self._aad(user_id, provider, KEY_VERSION),
        )
        return nonce + blob

    def open(
        self,
        blob: bytes,
        *,
        user_id: str,
        provider: str,
        key_version: int = KEY_VERSION,
    ) -> str:
        if len(blob) < NONCE_BYTES + TAG_BYTES:
            raise ValueError("Encrypted AI key is truncated.")
        try:
            plain = AESGCM(self._key).decrypt(
                blob[:NONCE_BYTES],
                blob[NONCE_BYTES:],
                self._aad(user_id, provider, key_version),
            )
        except InvalidTag as exc:
            raise ValueError("Encrypted AI key failed authentication.") from exc
        return plain.decode("utf-8")
