"""Scoped, deduplicated, zstd-compressed, AES-256-GCM encrypted blob store.

Security guarantees:
- Blob IDs are HMAC-SHA256(index_key, owner_scope || 0x00 || plaintext) so
  deduplication works inside a single owner scope with zero cross-user oracle.
- Every blob is encrypted with AEAD bound to AAD `blob:<owner_scope>:<blob_id>:v1`.
- Strict 64-hex ID validation + resolved parent check prevent path traversal.
- Atomic write via temp file + os.replace with 0o600 perms on POSIX.
"""

from __future__ import annotations

import contextlib
import hashlib
import hmac
import os
import re
import tempfile
import time
from pathlib import Path

import apsw

from server.paths import get_data_dir
from server.security.keys import derive_key
from server.tunnels.vault import DEFAULT_MAX_DECOMPRESSED_BYTES, TunnelVault

_BLOB_ID_RE = re.compile(r"^[0-9a-f]{64}$")
_SAFE_SCOPE_RE = re.compile(r"^[A-Za-z0-9_:-]{1,128}$")
DEFAULT_BLOB_MIN_BYTES = 4096
DEFAULT_GC_GRACE_SECONDS = 300


def _validate_blob_id(blob_id: str) -> str:
    if not _BLOB_ID_RE.match(blob_id):
        raise ValueError("Invalid blob ID format.")
    return blob_id


def _validate_scope(owner_scope: str) -> str:
    if not _SAFE_SCOPE_RE.match(owner_scope):
        raise ValueError("Invalid blob owner scope.")
    return owner_scope


class ScopedBlobStore:
    """Thread-safe content-addressed encrypted blob store scoped per owner."""

    def __init__(self, data_key: bytes, *, root_dir: Path | None = None) -> None:
        self._index_key = derive_key(data_key, "blob content index")
        self._vault = TunnelVault(data_key, "scoped blob encryption")
        self._root_dir = root_dir

    def rotate_key(self, data_key: bytes) -> None:
        self._index_key = derive_key(data_key, "blob content index")
        self._vault.rotate_key(data_key)

    @property
    def root_dir(self) -> Path:
        base = self._root_dir if self._root_dir is not None else (get_data_dir() / "blobs")
        return base

    def compute_id(self, owner_scope: str, plaintext: bytes) -> str:
        scope = _validate_scope(owner_scope)
        mac = hmac.new(self._index_key, digestmod=hashlib.sha256)
        mac.update(scope.encode("utf-8"))
        mac.update(b"\x00")
        mac.update(plaintext)
        return mac.hexdigest()

    @staticmethod
    def _aad(owner_scope: str, blob_id: str) -> bytes:
        return f"blob:{owner_scope}:{blob_id}:v1".encode("utf-8")

    def _blob_path(self, blob_id: str) -> Path:
        safe_id = _validate_blob_id(blob_id)
        root = self.root_dir.resolve()
        subdir = (root / safe_id[:2]).resolve()
        if subdir.parent != root:
            raise ValueError("Blob subdirectory escaped root.")
        target = (subdir / f"{safe_id}.enc").resolve()
        if target.parent != subdir:
            raise ValueError("Blob path escaped subdirectory.")
        return target

    def put(self, owner_scope: str, plaintext: bytes) -> tuple[str, int]:
        """Store `plaintext` scoped to `owner_scope`. Returns `(blob_id, stored_bytes)`."""
        scope = _validate_scope(owner_scope)
        blob_id = self.compute_id(scope, plaintext)
        path = self._blob_path(blob_id)
        if path.is_file():
            try:
                return blob_id, path.stat().st_size
            except OSError:
                pass

        sealed = self._vault.seal_bytes(
            plaintext,
            aad=self._aad(scope, blob_id),
            compress=True,
        )
        path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp_name = tempfile.mkstemp(
            prefix=f".{blob_id[:12]}.", suffix=".tmp", dir=str(path.parent)
        )
        tmp = Path(tmp_name)
        try:
            os.write(fd, sealed)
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
        return blob_id, len(sealed)

    def get(
        self,
        owner_scope: str,
        blob_id: str,
        *,
        max_decompressed_bytes: int = DEFAULT_MAX_DECOMPRESSED_BYTES,
    ) -> bytes:
        scope = _validate_scope(owner_scope)
        path = self._blob_path(blob_id)
        sealed = path.read_bytes()
        return self._vault.open_bytes(
            sealed,
            aad=self._aad(scope, blob_id),
            max_decompressed_bytes=max_decompressed_bytes,
        )

    def exists(self, blob_id: str) -> bool:
        try:
            return self._blob_path(blob_id).is_file()
        except ValueError:
            return False

    def delete_unreferenced(
        self,
        conn: apsw.Connection,
        *,
        grace_seconds: int = DEFAULT_GC_GRACE_SECONDS,
    ) -> int:
        """Delete blob files on disk that have zero rows in `blob_refs` and exceed grace age."""
        root = self.root_dir
        if not root.is_dir():
            return 0
        referenced = {
            str(r[0]) for r in conn.execute("SELECT DISTINCT blob_id FROM blob_refs").fetchall()
        }
        cutoff = time.time() - max(0, grace_seconds)
        deleted = 0
        for p in root.glob("*/*.enc"):
            blob_id = p.stem
            if not _BLOB_ID_RE.match(blob_id) or blob_id in referenced:
                continue
            try:
                if p.stat().st_mtime > cutoff:
                    continue
                p.unlink(missing_ok=True)
                deleted += 1
            except OSError:
                continue
        return deleted


def add_blob_ref(
    conn: apsw.Connection,
    *,
    blob_id: str,
    owner_scope: str,
    ref_type: str,
    ref_id: str,
    now_ms: int | None = None,
) -> None:
    _validate_blob_id(blob_id)
    _validate_scope(owner_scope)
    ts = now_ms if now_ms is not None else int(time.time() * 1000)
    conn.execute(
        """
        INSERT OR IGNORE INTO blob_refs (blob_id, owner_scope, ref_type, ref_id, created_at)
        VALUES (?, ?, ?, ?, ?)
        """,
        (blob_id, owner_scope, ref_type, ref_id, ts),
    )


def remove_blob_ref(
    conn: apsw.Connection,
    *,
    ref_type: str,
    ref_id: str,
) -> None:
    conn.execute(
        "DELETE FROM blob_refs WHERE ref_type = ? AND ref_id = ?",
        (ref_type, ref_id),
    )
