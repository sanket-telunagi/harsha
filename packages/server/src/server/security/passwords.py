import gzip
from pathlib import Path

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError, VerifyMismatchError

from server.config import Argon2Settings
from server.errors import TesterError

_common_passwords_cache: frozenset[str] | None = None


def load_common_passwords() -> frozenset[str]:
    global _common_passwords_cache
    if _common_passwords_cache is not None:
        return _common_passwords_cache
    p = Path(__file__).parent / "data" / "common-passwords.txt.gz"
    if not p.exists():
        _common_passwords_cache = frozenset()
        return _common_passwords_cache
    with gzip.open(p, "rt", encoding="utf-8") as f:
        _common_passwords_cache = frozenset(
            line.strip().lower() for line in f if line.strip()
        )
    return _common_passwords_cache


def get_hasher(settings: Argon2Settings | None = None) -> PasswordHasher:
    s = settings or Argon2Settings()
    return PasswordHasher(
        time_cost=s.time_cost,
        memory_cost=s.memory_cost_kib,
        parallelism=s.parallelism,
    )


def validate_password(
    password: str,
    email: str = "",
    full_name: str = "",
) -> None:
    if len(password) < 12:
        raise TesterError(
            "auth.invalid_request",
            "Password must be at least 12 characters.",
            400,
            {"password": "Use at least 12 characters."},
        )
    if len(password) > 200:
        raise TesterError(
            "auth.invalid_request",
            "Password must be at most 200 characters.",
            400,
            {"password": "Password is too long."},
        )

    p_lower = password.lower()
    if p_lower == "tester":
        raise TesterError(
            "auth.invalid_request",
            "Password is too easily guessed.",
            400,
            {"password": "Password is too easily guessed."},
        )

    if email:
        email_clean = email.lower().strip()
        local_part = email_clean.split("@")[0] if "@" in email_clean else ""
        if p_lower == email_clean or (local_part and p_lower == local_part):
            raise TesterError(
                "auth.invalid_request",
                "Password cannot match your email.",
                400,
                {"password": "Password cannot match your email."},
            )

    if full_name:
        fn_clean = full_name.lower().strip()
        if fn_clean and p_lower == fn_clean:
            raise TesterError(
                "auth.invalid_request",
                "Password cannot match your name.",
                400,
                {"password": "Password cannot match your name."},
            )

    common = load_common_passwords()
    if p_lower in common:
        raise TesterError(
            "auth.invalid_request",
            "This password is known to be compromised.",
            400,
            {"password": "This password has appeared in data breaches."},
        )


def hash_password(password: str, settings: Argon2Settings | None = None) -> str:
    hasher = get_hasher(settings)
    return hasher.hash(password)


def verify_password(
    password_hash: str, password: str, settings: Argon2Settings | None = None
) -> bool:
    hasher = get_hasher(settings)
    try:
        return hasher.verify(password_hash, password)
    except (VerifyMismatchError, VerificationError):
        return False


# Precomputed dummy hash for timing protection against unknown emails
DUMMY_HASH = hash_password("dummy_password_for_constant_timing_check")


def verify_dummy_password(password: str) -> None:
    verify_password(DUMMY_HASH, password)
