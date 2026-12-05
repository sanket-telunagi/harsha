import base64
import os
import re
import secrets
import time

import pyotp
import segno
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from server.errors import TesterError


def generate_totp_secret() -> bytes:
    # 20 random bytes
    return secrets.token_bytes(20)


def secret_to_base32(secret_bytes: bytes) -> str:
    return base64.b32encode(secret_bytes).decode("ascii").replace("=", "")


def encrypt_secret(secret_bytes: bytes, totp_key: bytes, user_id: str) -> bytes:
    aesgcm = AESGCM(totp_key)
    nonce = os.urandom(12)
    aad = user_id.encode("utf-8")
    ct = aesgcm.encrypt(nonce, secret_bytes, aad)
    return nonce + ct


def decrypt_secret(encrypted_blob: bytes, totp_key: bytes, user_id: str) -> bytes:
    if len(encrypted_blob) < 12 + 16:
        raise ValueError("Invalid encrypted blob length")
    nonce = encrypted_blob[:12]
    ct = encrypted_blob[12:]
    aad = user_id.encode("utf-8")
    aesgcm = AESGCM(totp_key)
    return aesgcm.decrypt(nonce, ct, aad)


def format_setup_key(b32: str) -> str:
    # 4-character chunks
    return " ".join(b32[i : i + 4] for i in range(0, len(b32), 4))


def generate_qr_svg(email: str, b32_secret: str) -> str:
    uri = f"otpauth://totp/tester:{email}?secret={b32_secret}&issuer=tester"
    qr = segno.make(uri, error="m")
    # Scale for the 148px QrFrame (minus padding); omit fixed width/height so CSS can fill the frame.
    return qr.svg_inline(
        scale=4,
        border=2,
        dark="#111111",
        light="#ffffff",
        omitsize=True,
        svgclass="h-full w-full",
    )


def normalize_totp_code(code: str) -> str:
    clean = re.sub(r"\s+", "", code)
    if not (len(clean) == 6 and clean.isdigit()):
        raise TesterError(
            "auth.invalid_request",
            "Enter a 6-digit code.",
            400,
            {"code": "Enter a 6-digit code."},
        )
    return clean


def verify_totp_code(
    secret_bytes: bytes,
    code: str,
    last_used_step: int = 0,
    for_time: int | None = None,
) -> int:
    b32 = secret_to_base32(secret_bytes)
    totp = pyotp.TOTP(b32, interval=30, digits=6)
    t = for_time if for_time is not None else int(time.time())
    current_step = t // 30

    normalized = normalize_totp_code(code)

    # Check -1, 0, +1
    for step_offset in (0, -1, 1):
        step = current_step + step_offset
        if step <= last_used_step:
            continue
        expected = totp.at(step * 30)
        if secrets.compare_digest(normalized, expected):
            return step

    raise TesterError(
        "auth.invalid_credentials",
        "Code was not accepted.",
        401,
        {"code": "Invalid or expired code."},
    )
