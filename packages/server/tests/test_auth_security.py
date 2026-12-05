import pytest
from litestar.testing import TestClient

from server.app import create_app
from server.errors import TesterError as DomainError
from server.security.passwords import hash_password, validate_password, verify_password
from server.security.tokens import generate_recovery_codes, normalize_recovery_code
from server.security.totp import generate_totp_secret, verify_totp_code


def test_password_security():
    # Passwords shorter than 12 chars rejected
    with pytest.raises(DomainError):
        validate_password("short")

    # Passwords matching common compromised list (>= 12 chars) rejected
    with pytest.raises(DomainError):
        validate_password("qwerty123456")

    # Passwords matching 'tester' or user details rejected
    with pytest.raises(DomainError):
        validate_password("tester")
    with pytest.raises(DomainError):
        validate_password("ada@example.com", email="ada@example.com")

    # Valid strong password hashes and verifies with Argon2id
    valid = "Correct-Horse-Battery-Staple-2026!"
    validate_password(valid)
    h = hash_password(valid)
    assert h.startswith("$argon2id$")
    assert verify_password(h, valid)
    assert not verify_password(h, "wrong-password")


def test_recovery_code_security():
    codes = generate_recovery_codes(10)
    assert len(codes) == 10
    for code in codes:
        clean = normalize_recovery_code(code)
        assert len(clean) == 12


def test_totp_security():
    secret = generate_totp_secret()
    import pyotp

    from server.security.totp import secret_to_base32

    b32 = secret_to_base32(secret)
    totp = pyotp.TOTP(b32, interval=30, digits=6)
    code = totp.now()
    step = verify_totp_code(secret, code)
    assert step > 0

    # Replay protection: cannot verify same step twice
    with pytest.raises(DomainError):
        verify_totp_code(secret, code, last_used_step=step)


def test_status_endpoint():
    with TestClient(app=create_app()) as client:
        res = client.get("/api/auth/status")
        assert res.status_code == 200
        data = res.json()
        assert "initialized" in data
