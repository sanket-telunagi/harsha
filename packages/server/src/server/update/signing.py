"""Ed25519 signing, verification over exact raw bytes, and rotatable trust bundles."""

from __future__ import annotations

import base64
import json
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import (
    Ed25519PrivateKey,
    Ed25519PublicKey,
)
from cryptography.hazmat.primitives.serialization import (
    Encoding,
    NoEncryption,
    PrivateFormat,
    PublicFormat,
    load_pem_private_key,
)

from server.update import EXIT_SECURITY, UpdateError

TRUST_BUNDLE_FILENAME = "trusted-keys.json"
DEFAULT_OFFLINE_EXPIRY_DAYS = 180


@dataclass(frozen=True)
class TrustedKey:
    key_id: str
    public_key_b64: str
    status: str = "active"
    valid_from: str = ""
    valid_until: str = ""
    role: str = "release"

    def public_key(self) -> Ed25519PublicKey:
        raw = base64.b64decode(self.public_key_b64)
        return Ed25519PublicKey.from_public_bytes(raw)


def generate_keypair(
    private_key_out: Path,
    public_bundle_out: Path | None = None,
    *,
    key_id: str = "harsha-release-2026-01",
    valid_days: int = 365 * 3,
) -> TrustedKey:
    """Generate an Ed25519 release signing keypair (keep private key offline!)."""
    priv = Ed25519PrivateKey.generate()
    pub_raw = priv.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)
    pub_b64 = base64.b64encode(pub_raw).decode("ascii")

    now = datetime.now(UTC)
    valid_until = datetime.fromtimestamp(
        now.timestamp() + valid_days * 86400, tz=UTC
    )
    entry = TrustedKey(
        key_id=key_id,
        public_key_b64=pub_b64,
        status="active",
        valid_from=now.isoformat().replace("+00:00", "Z"),
        valid_until=valid_until.isoformat().replace("+00:00", "Z"),
        role="release",
    )

    private_key_out.parent.mkdir(parents=True, exist_ok=True)
    pem = priv.private_bytes(
        Encoding.PEM, PrivateFormat.PKCS8, NoEncryption()
    )
    private_key_out.write_bytes(pem)
    try:
        import os

        if os.name != "nt":
            os.chmod(private_key_out, 0o600)
    except OSError:
        pass

    if public_bundle_out is not None:
        add_trusted_key(public_bundle_out, entry)

    return entry


def load_trust_bundle(path: Path) -> dict[str, TrustedKey]:
    if not path.is_file():
        return {}
    raw = json.loads(path.read_text(encoding="utf-8"))
    keys_list = raw.get("keys", []) if isinstance(raw, dict) else []
    result: dict[str, TrustedKey] = {}
    for item in keys_list:
        if not isinstance(item, dict):
            continue
        kid = str(item.get("key_id") or "").strip()
        pub_b64 = str(item.get("public_key_b64") or "").strip()
        if not kid or not pub_b64:
            continue
        result[kid] = TrustedKey(
            key_id=kid,
            public_key_b64=pub_b64,
            status=str(item.get("status") or "active"),
            valid_from=str(item.get("valid_from") or ""),
            valid_until=str(item.get("valid_until") or ""),
            role=str(item.get("role") or "release"),
        )
    return result


def save_trust_bundle(path: Path, keys: dict[str, TrustedKey]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "format_version": 1,
        "keys": [asdict(k) for _, k in sorted(keys.items())],
    }
    path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")


def add_trusted_key(bundle_path: Path, key: TrustedKey) -> None:
    existing = load_trust_bundle(bundle_path)
    existing[key.key_id] = key
    save_trust_bundle(bundle_path, existing)


def sign_manifest_bytes(
    manifest_bytes: bytes,
    private_key_path: Path,
    *,
    key_id: str,
) -> bytes:
    """Sign exact raw `manifest.json` bytes with Ed25519 and return JSON signature envelope."""
    pem = private_key_path.read_bytes()
    loaded = load_pem_private_key(pem, password=None)
    if not isinstance(loaded, Ed25519PrivateKey):
        raise UpdateError(
            "Signing key must be an Ed25519 private key.", EXIT_SECURITY
        )
    sig = loaded.sign(manifest_bytes)
    envelope = {
        "alg": "ed25519",
        "key_id": key_id,
        "sig_b64": base64.b64encode(sig).decode("ascii"),
    }
    return (json.dumps(envelope, indent=2, sort_keys=True) + "\n").encode("utf-8")


def _parse_iso(ts: str) -> datetime | None:
    if not ts:
        return None
    cleaned = ts.strip()
    if cleaned.endswith("Z"):
        cleaned = cleaned[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(cleaned)
        return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)
    except ValueError:
        return None


def verify_manifest_signature(
    manifest_bytes: bytes,
    sig_bytes: bytes,
    trust_bundle_path: Path,
    *,
    now: datetime | None = None,
) -> tuple[str, dict[str, Any]]:
    """Verify Ed25519 signature over exact raw `manifest.json` bytes BEFORE parsing payload."""
    if not trust_bundle_path.is_file():
        raise UpdateError(
            f"Trust bundle not found at {trust_bundle_path}. Install trusted-keys.json before applying patches.",
            EXIT_SECURITY,
        )
    keys = load_trust_bundle(trust_bundle_path)
    if not keys:
        raise UpdateError(
            f"Trust bundle {trust_bundle_path} contains no trusted keys.",
            EXIT_SECURITY,
        )

    try:
        envelope = json.loads(sig_bytes.decode("utf-8"))
    except Exception as exc:
        raise UpdateError(
            f"Invalid signature envelope (manifest.sig): {exc}", EXIT_SECURITY
        ) from exc

    if not isinstance(envelope, dict) or envelope.get("alg") != "ed25519":
        raise UpdateError(
            "Unsupported or missing signature algorithm (expected ed25519).",
            EXIT_SECURITY,
        )

    key_id = str(envelope.get("key_id") or "").strip()
    sig_b64 = str(envelope.get("sig_b64") or "").strip()
    if not key_id or not sig_b64:
        raise UpdateError("Signature envelope missing key_id or sig_b64.", EXIT_SECURITY)

    trusted = keys.get(key_id)
    if trusted is None:
        raise UpdateError(
            f"Unknown signing key_id={key_id!r} (not in {trust_bundle_path}).",
            EXIT_SECURITY,
        )
    if trusted.status != "active":
        raise UpdateError(
            f"Signing key {key_id!r} is not active (status={trusted.status}).",
            EXIT_SECURITY,
        )

    ref_time = now or datetime.now(UTC)
    vf = _parse_iso(trusted.valid_from)
    vu = _parse_iso(trusted.valid_until)
    if vf is not None and ref_time < vf:
        raise UpdateError(
            f"Signing key {key_id!r} is not yet valid (valid_from={trusted.valid_from}).",
            EXIT_SECURITY,
        )
    if vu is not None and ref_time > vu:
        raise UpdateError(
            f"Signing key {key_id!r} has expired (valid_until={trusted.valid_until}).",
            EXIT_SECURITY,
        )

    try:
        sig_raw = base64.b64decode(sig_b64, validate=True)
        trusted.public_key().verify(sig_raw, manifest_bytes)
    except (ValueError, InvalidSignature) as exc:
        raise UpdateError(
            f"Ed25519 signature verification failed for key_id={key_id!r}.",
            EXIT_SECURITY,
        ) from exc

    return key_id, envelope
