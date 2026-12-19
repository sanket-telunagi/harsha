"""AES-256-GCM Cryptographic Vault for Custom Tools.

Provides authenticated encryption for sensitive custom tool variables, configuration,
and tokens using keys derived via BLAKE3 (derive_key(data_key, "custom tool variable encryption")) and
row-bound Additional Authenticated Data (AAD) formatted as 'custom_tools:{tool_id}:variables:{key_version}'.
"""

from __future__ import annotations

import os
from typing import Any, TypeVar

import msgspec
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from server.security.keys import derive_key

DEFAULT_KEY_VERSION: int = 1
NONCE_BYTES: int = 12
TAG_BYTES: int = 16
DEFAULT_PURPOSE: str = "custom tool variable encryption"
TABLE_NAME: str = "custom_tools"

T = TypeVar("T")


class CustomToolVault:
    """Cryptographic vault for custom tool variables and sensitive secrets.

    Encrypted blobs follow the envelope:
    [12-byte random nonce] + [AES-256-GCM ciphertext + 16-byte authentication tag]
    Total minimum length: 28 bytes.

    AAD binds ciphertext to table name, row ID (tool_id), purpose, and key version:
    AAD = b'custom_tools:{tool_id}:variables:{key_version}'
    """

    def __init__(
        self,
        data_key: bytes,
        purpose: str = DEFAULT_PURPOSE,
    ) -> None:
        """Initialize vault with derived AES-256-GCM key.

        Args:
            data_key: 32-byte master data key.
            purpose: Domain separation purpose string.
        """
        self._purpose = purpose
        self._key = derive_key(data_key, purpose)

    def rotate_key(self, data_key: bytes) -> None:
        self._key = derive_key(data_key, self._purpose)

    @staticmethod
    def _aad(table: str, row_id: str, purpose: str, key_version: int) -> bytes:
        return f"{table}:{row_id}:{purpose}:{key_version}".encode()

    @classmethod
    def build_aad(cls, tool_id: str, key_version: int = DEFAULT_KEY_VERSION) -> bytes:
        """Construct row-bound AAD: 'custom_tools:{tool_id}:variables:{key_version}'.

        Binding table, tool_id, purpose, and key_version into the AEAD AAD prevents:
        1. Ciphertext transplantation across different custom tools.
        2. Ciphertext transplantation across tables or scopes.
        3. Key version downgrade or mismatch attacks.
        """
        return cls._aad(TABLE_NAME, tool_id, "variables", key_version)

    def seal(
        self,
        value: Any,
        *,
        tool_id: str,
        key_version: int = DEFAULT_KEY_VERSION,
    ) -> bytes:
        """Encrypt any serializable value (dict or msgspec.Struct) for a tool.

        Args:
            value: Python dict or serializable object containing sensitive variables.
            tool_id: Tool identifier bound in AAD.
            key_version: Key version integer bound in AAD.

        Returns:
            bytes: 12-byte nonce prepended to AES-256-GCM ciphertext + 16-byte tag.
        """
        nonce = os.urandom(NONCE_BYTES)
        plaintext = msgspec.msgpack.encode(value)
        aad = self.build_aad(tool_id, key_version)
        ciphertext = AESGCM(self._key).encrypt(nonce, plaintext, aad)
        return nonce + ciphertext

    def open(
        self,
        blob: bytes,
        *,
        tool_id: str,
        key_version: int = DEFAULT_KEY_VERSION,
    ) -> dict[str, Any]:
        """Decrypt and unpack an encrypted custom tool variable blob.

        Args:
            blob: Encrypted bytes containing nonce + ciphertext + auth tag.
            tool_id: Tool identifier expected in AAD.
            key_version: Key version expected in AAD.

        Returns:
            Decrypted and deserialized dictionary of variables.

        Raises:
            ValueError: If blob is truncated (< 28 bytes) or fails authentication.
        """
        if len(blob) < NONCE_BYTES + TAG_BYTES:
            raise ValueError("Encrypted custom tool variable secret is truncated.")

        nonce = blob[:NONCE_BYTES]
        ciphertext = blob[NONCE_BYTES:]
        aad = self.build_aad(tool_id, key_version)

        try:
            plaintext = AESGCM(self._key).decrypt(nonce, ciphertext, aad)
        except InvalidTag as exc:
            raise ValueError(
                "Encrypted custom tool variable secret failed authentication."
            ) from exc
        try:
            return msgspec.msgpack.decode(plaintext, type=dict[str, Any])
        except msgspec.ValidationError as exc:
            raise ValueError(
                "Encrypted custom tool variable secret must decode to a mapping."
            ) from exc

    def seal_variables(
        self,
        tool_id: str,
        variables: dict[str, Any] | None,
        key_version: int = DEFAULT_KEY_VERSION,
    ) -> bytes | None:
        """Convenience helper for encrypting variables dictionary.

        Returns None if variables is None.
        """
        if variables is None:
            return None
        return self.seal(variables, tool_id=tool_id, key_version=key_version)

    def open_variables(
        self,
        blob: bytes | None,
        tool_id: str,
        key_version: int = DEFAULT_KEY_VERSION,
    ) -> dict[str, Any]:
        """Convenience helper for decrypting variables dictionary.

        Returns empty dict if blob is None or empty.
        """
        if not blob:
            return {}
        return self.open(blob, tool_id=tool_id, key_version=key_version)

    def reencrypt(
        self,
        blob: bytes,
        *,
        tool_id: str,
        current_key_version: int,
        new_key_version: int,
        target_vault: CustomToolVault | None = None,
    ) -> bytes:
        """Re-encrypt ciphertext for a new key version or new vault instance.

        Enables seamless secret key rotation without exposing plaintext to caller.
        """
        decrypted = self.open(blob, tool_id=tool_id, key_version=current_key_version)
        dest_vault = target_vault or self
        return dest_vault.seal(decrypted, tool_id=tool_id, key_version=new_key_version)
