import re
import secrets

import blake3

from server.errors import TesterError

# Crockford-like 32-character alphabet
RECOVERY_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"


def generate_session_token() -> str:
    return secrets.token_urlsafe(32)


def generate_setup_token() -> str:
    return "tst_setup_" + secrets.token_urlsafe(32)


def generate_reset_token() -> str:
    return "tst_reset_" + secrets.token_urlsafe(32)


def generate_access_token() -> str:
    return "tst_at_" + secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    return blake3.blake3(token.encode("utf-8")).hexdigest()


def generate_recovery_codes(count: int = 10) -> list[str]:
    codes: list[str] = []
    for _ in range(count):
        raw = "".join(secrets.choice(RECOVERY_ALPHABET) for _ in range(12))
        formatted = f"{raw[:4]}-{raw[4:8]}-{raw[8:]}"
        codes.append(formatted)
    return codes


def normalize_recovery_code(code: str) -> str:
    cleaned = re.sub(r"[\s\-]", "", code).upper()
    if len(cleaned) != 12 or any(c not in RECOVERY_ALPHABET for c in cleaned):
        raise TesterError(
            "auth.invalid_request",
            "Invalid recovery code format.",
            400,
            {"recoveryCode": "Enter a valid recovery code."},
        )
    return cleaned


def hash_recovery_code(normalized_code: str, recovery_key: bytes) -> str:
    return blake3.blake3(normalized_code.encode("utf-8"), key=recovery_key).hexdigest()
