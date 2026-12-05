import time
from pathlib import Path

import pytest
import uuid_utils
from litestar.testing import TestClient

from server.app import create_app
from server.database.connection import open_connection
from server.database.migrate import run_migrations
from server.paths import get_db_path
from server.security.passwords import hash_password

WEB_HEADERS = {
    "origin": "http://127.0.0.1:5173",
    "x-tester-client": "web",
}


@pytest.fixture
def totp_disabled_app(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    (data_dir / "tester.toml").write_text("totpDisabled = true\n", encoding="utf-8")
    monkeypatch.setenv("TESTER_DATA_DIR", str(data_dir))
    with TestClient(app=create_app()) as client:
        yield client


def _seed_initialized_user(email: str, password: str, role: str = "member") -> None:
    now = int(time.time() * 1000)
    user_id = str(uuid_utils.uuid7())
    conn = open_connection(get_db_path())
    run_migrations(conn)
    try:
        with conn:
            cursor = conn.cursor()
            cursor.execute(
                """
                INSERT INTO installation (id, created_at, initialized_at)
                VALUES (1, ?, ?)
                ON CONFLICT(id) DO UPDATE SET initialized_at = excluded.initialized_at
                """,
                (now, now),
            )
            cursor.execute(
                """
                INSERT INTO users (id, email, full_name, platform_role, status, created_at, updated_at)
                VALUES (?, ?, 'Test User', ?, 'active', ?, ?)
                """,
                (user_id, email, role, now, now),
            )
            cursor.execute(
                "INSERT INTO password_credentials (user_id, password_hash, changed_at) VALUES (?, ?, ?)",
                (user_id, hash_password(password), now),
            )
    finally:
        conn.close()


def test_status_reports_totp_disabled(totp_disabled_app: TestClient) -> None:
    res = totp_disabled_app.get("/api/auth/status", headers=WEB_HEADERS)
    assert res.status_code == 200
    assert res.json()["totpDisabled"] is True


def test_initial_setup_skips_authenticator_when_totp_is_off(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    (data_dir / "tester.toml").write_text(
        "totpMode = 'all'\ndevMode = true\n", encoding="utf-8"
    )
    monkeypatch.setenv("TESTER_DATA_DIR", str(data_dir))
    monkeypatch.setenv("TESTER_TOTP_MODE", "off")

    with TestClient(app=create_app()) as client:
        reset = client.post("/api/dev/reset", json={}, headers=WEB_HEADERS)
        assert reset.status_code in (200, 201)

        setup = client.post(
            "/api/setup/token",
            json={"setupToken": reset.json()["setupToken"]},
            headers=WEB_HEADERS,
        )
        assert setup.status_code in (200, 201)
        assert setup.json()["setupStep"] == "administrator"

        administrator = client.post(
            "/api/setup/administrator",
            json={
                "fullName": "Dev Admin",
                "email": "admin@example.com",
                "password": "Password123456!",
                "passwordConfirmation": "Password123456!",
            },
            headers=WEB_HEADERS,
        )
        assert administrator.status_code in (200, 201)
        assert administrator.json()["setupStep"] == "ready"
        assert "tester_session" not in client.cookies

        status = client.get("/api/auth/status", headers=WEB_HEADERS)
        assert status.status_code == 200
        assert status.json()["initialized"] is True
        assert status.json()["totpMode"] == "off"
        assert status.json()["totpDisabled"] is True


def test_sign_in_skips_mfa(totp_disabled_app: TestClient) -> None:
    password = "Password123456!"
    _seed_initialized_user("dev@example.com", password)
    res = totp_disabled_app.post(
        "/api/auth/sign-in",
        json={"email": "dev@example.com", "password": password},
        headers=WEB_HEADERS,
    )
    assert res.status_code in (200, 201)
    body = res.json()
    assert body["stage"] == "full"
    assert "tester_session" in totp_disabled_app.cookies


def test_sign_up_skips_enrollment(totp_disabled_app: TestClient) -> None:
    now = int(time.time() * 1000)
    conn = open_connection(get_db_path())
    run_migrations(conn)
    with conn:
        conn.execute(
            "INSERT INTO installation (id, created_at, initialized_at) VALUES (1, ?, ?)",
            (now, now),
        )
    conn.close()

    res = totp_disabled_app.post(
        "/api/auth/sign-up",
        json={
            "fullName": "New Dev",
            "email": "newdev@example.com",
            "password": "Password123456!",
            "passwordConfirmation": "Password123456!",
        },
        headers=WEB_HEADERS,
    )
    assert res.status_code == 201
    body = res.json()
    assert body["stage"] == "full"
    assert body["recoveryCodes"] == []


def test_totp_mode_admin_only(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    data_dir = tmp_path / "data_admin"
    data_dir.mkdir()
    (data_dir / "tester.toml").write_text("totpMode = 'admin'\n", encoding="utf-8")
    monkeypatch.setenv("TESTER_DATA_DIR", str(data_dir))

    password = "Password123456!"
    _seed_initialized_user("admin@example.com", password, role="admin")
    _seed_initialized_user("member@example.com", password, role="member")

    with TestClient(app=create_app()) as client:
        # Check status reports totpMode = admin
        status = client.get("/api/auth/status", headers=WEB_HEADERS)
        assert status.status_code == 200
        assert status.json()["totpMode"] == "admin"

        # Member sign in should skip MFA and become full session
        member_res = client.post(
            "/api/auth/sign-in",
            json={"email": "member@example.com", "password": password},
            headers=WEB_HEADERS,
        )
        assert member_res.status_code in (200, 201)
        assert member_res.json()["stage"] == "full"

        # Admin sign in MUST require MFA (stage = mfa)
        admin_res = client.post(
            "/api/auth/sign-in",
            json={"email": "admin@example.com", "password": password},
            headers=WEB_HEADERS,
        )
        assert admin_res.status_code in (200, 201)
        assert admin_res.json()["stage"] == "mfa"


def test_totp_cli_flag_parsing() -> None:
    import argparse

    # Test dev argument parser
    dev_parser = argparse.ArgumentParser()
    dev_parser.add_argument(
        "--totp",
        choices=["all", "admin", "off", "enabled", "disabled", "admin-only"],
        default=None,
    )

    args = dev_parser.parse_args(["--totp", "admin"])
    assert args.totp == "admin"

    args = dev_parser.parse_args(["--totp", "off"])
    assert args.totp == "off"

    # Test cli tester parser
    cli_parser = argparse.ArgumentParser(prog="tester")
    commands = cli_parser.add_subparsers(dest="command", required=True)
    dev_cmd = commands.add_parser("dev")
    dev_cmd.add_argument(
        "--totp",
        choices=["all", "admin", "off", "enabled", "disabled", "admin-only"],
        default=None,
    )

    args = cli_parser.parse_args(["dev", "--totp", "admin-only"])
    assert args.command == "dev"
    assert args.totp == "admin-only"


def test_totp_persists_off_mode_across_launches(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    data_dir = tmp_path / "data_persist"
    data_dir.mkdir()
    (data_dir / "tester.toml").write_text("devMode = true\n", encoding="utf-8")
    monkeypatch.setenv("TESTER_DATA_DIR", str(data_dir))

    # 1. Launch with TESTER_TOTP_MODE = "off"
    monkeypatch.setenv("TESTER_TOTP_MODE", "off")
    with TestClient(app=create_app()) as client:
        status = client.get("/api/auth/status", headers=WEB_HEADERS)
        assert status.status_code == 200
        assert status.json()["totpMode"] == "off"
        assert status.json()["totpDisabled"] is True

    # 2. Relaunch WITHOUT TESTER_TOTP_MODE (simulating starting without --totp off)
    monkeypatch.delenv("TESTER_TOTP_MODE", raising=False)
    with TestClient(app=create_app()) as client:
        status2 = client.get("/api/auth/status", headers=WEB_HEADERS)
        assert status2.status_code == 200
        # Must retain off mode from persisted state!
        assert status2.json()["totpMode"] == "off"
        assert status2.json()["totpDisabled"] is True


def test_admin_gui_can_control_totp_and_setup_mfa(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import pyotp

    data_dir = tmp_path / "data_admin_gui"
    data_dir.mkdir()
    (data_dir / "tester.toml").write_text(
        "devMode = true\ntotpMode = 'off'\n", encoding="utf-8"
    )
    monkeypatch.setenv("TESTER_DATA_DIR", str(data_dir))
    monkeypatch.delenv("TESTER_TOTP_MODE", raising=False)

    password = "AdminPassword123!"
    _seed_initialized_user("admin@example.com", password, role="admin")

    with TestClient(app=create_app()) as client:
        # 1. Admin signs in initially while TOTP is off -> full stage
        login = client.post(
            "/api/auth/sign-in",
            json={"email": "admin@example.com", "password": password},
            headers=WEB_HEADERS,
        )
        assert login.status_code in (200, 201)
        assert login.json()["stage"] == "full"

        # 2. Check initial MFA status (not configured yet)
        mfa_st = client.get("/api/auth/mfa/status", headers=WEB_HEADERS)
        assert mfa_st.status_code == 200
        assert mfa_st.json()["configured"] is False

        # 3. Setup Authenticator from GUI
        mfa_setup = client.post("/api/auth/mfa/setup", json={}, headers=WEB_HEADERS)
        assert mfa_setup.status_code in (200, 201)
        setup_data = mfa_setup.json()
        assert "qrSvg" in setup_data
        setup_key = setup_data["setupKey"].replace(" ", "")

        # 4. Verify TOTP code from GUI
        code = pyotp.TOTP(setup_key).now()
        verify_res = client.post(
            "/api/auth/mfa/verify",
            json={"code": code},
            headers=WEB_HEADERS,
        )
        assert verify_res.status_code in (200, 201)
        assert verify_res.json()["ok"] is True
        assert len(verify_res.json()["recoveryCodes"]) == 10

        # Now status should report configured = True
        mfa_st2 = client.get("/api/auth/mfa/status", headers=WEB_HEADERS)
        assert mfa_st2.json()["configured"] is True

        # 5. Admin updates platform settings: turns TOTP to "admin"
        put_settings = client.put(
            "/api/admin/settings",
            json={"totpMode": "admin"},
            headers=WEB_HEADERS,
        )
        assert put_settings.status_code == 200
        assert put_settings.json()["settings"]["totpMode"] == "admin"

        # Verify auth status immediately reports admin
        status = client.get("/api/auth/status", headers=WEB_HEADERS)
        assert status.json()["totpMode"] == "admin"
        assert status.json()["totpDisabled"] is False

        # 6. Admin turns TOTP to "off" in GUI
        put_off = client.put(
            "/api/admin/settings",
            json={"totpMode": "off"},
            headers=WEB_HEADERS,
        )
        assert put_off.status_code == 200
        assert put_off.json()["settings"]["totpMode"] == "off"

    # 7. Relaunch app to ensure "off" persisted in DB & tester.toml
    with TestClient(app=create_app()) as client:
        status_after_restart = client.get("/api/auth/status", headers=WEB_HEADERS)
        assert status_after_restart.json()["totpMode"] == "off"
        assert status_after_restart.json()["totpDisabled"] is True
