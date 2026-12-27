import asyncio
import time
from pathlib import Path

import pytest
from litestar.testing import TestClient

from server.app import create_app
from server.auth.actor import Actor
from server.auth.service import AuthService
from server.config import Settings, load_settings
from server.database.connection import open_connection
from server.database.writer import DatabaseWriter
from server.errors import TesterError as DomainError
from server.paths import get_db_path
from server.security.tokens import hash_token

WEB_HEADERS = {
    "origin": "http://127.0.0.1:5173",
    "x-tester-client": "web",
}


def test_web_mutations_require_client_header_origin_and_json() -> None:
    body = {"email": "ada@example.com", "password": "not-a-real-password"}

    with TestClient(app=create_app()) as client:
        missing_client = client.post("/api/auth/sign-in", json=body)
        missing_origin = client.post(
            "/api/auth/sign-in",
            json=body,
            headers={"x-tester-client": "web"},
        )
        wrong_content_type = client.post(
            "/api/auth/sign-in",
            content="not json",
            headers={**WEB_HEADERS, "content-type": "text/plain"},
        )
        accepted_by_guard = client.post(
            "/api/auth/sign-in",
            json=body,
            headers=WEB_HEADERS,
        )

    assert missing_client.status_code == 403
    assert missing_origin.status_code == 403
    assert wrong_content_type.status_code == 415
    assert accepted_by_guard.status_code == 401


def test_request_body_is_limited_to_eight_kib() -> None:
    with TestClient(app=create_app()) as client:
        response = client.post(
            "/api/auth/sign-in",
            content=b'{"padding":"' + b"x" * (9 * 1024) + b'"}',
            headers={**WEB_HEADERS, "content-type": "application/json"},
        )

    assert response.status_code == 413


def _seed_access_token(
    secret: str, scopes: str, session_secret: str | None = None
) -> None:
    now = int(time.time() * 1000)
    conn = open_connection(get_db_path())
    try:
        with conn:
            cursor = conn.cursor()
            cursor.execute(
                """
                INSERT INTO users (
                    id, email, full_name, platform_role, status, created_at, updated_at
                ) VALUES ('user-1', 'ada@example.com', 'Ada', 'admin', 'active', ?, ?)
                """,
                (now, now),
            )
            cursor.execute(
                """
                INSERT INTO teams (
                    id, name, description, status, created_by, created_at
                ) VALUES ('team-1', 'Platform', '', 'active', 'user-1', ?)
                """,
                (now,),
            )
            cursor.execute(
                """
                INSERT INTO team_members (
                    team_id, user_id, role, status, created_at
                ) VALUES ('team-1', 'user-1', 'owner', 'active', ?)
                """,
                (now,),
            )
            cursor.execute(
                """
                INSERT INTO access_tokens (
                    id, user_id, team_id, name, token_hash, token_prefix,
                    scopes, created_at, expires_at, revoked_at
                ) VALUES (
                    'token-1', 'user-1', 'team-1', 'Test token', ?, ?,
                    ?, ?, ?, NULL
                )
                """,
                (
                    hash_token(secret),
                    secret[:12],
                    scopes,
                    now,
                    now + 60_000,
                ),
            )
            if session_secret:
                cursor.execute(
                    """
                    INSERT INTO sessions (
                        id, token_hash, stage, user_id, team_id, mfa_failures,
                        created_at, last_seen_at, expires_at
                    ) VALUES (
                        'session-1', ?, 'full', 'user-1', 'team-1', 0, ?, ?, ?
                    )
                    """,
                    (
                        hash_token(session_secret),
                        now,
                        now,
                        now + 60_000,
                    ),
                )
    finally:
        conn.close()


def test_bearer_cannot_manage_tokens_and_scopes_are_enforced() -> None:
    secret = "tst_at_test-secret-with-enough-entropy"

    with TestClient(app=create_app()) as client:
        _seed_access_token(secret, "mcp.discover")
        bearer = {"authorization": f"Bearer {secret}"}

        me_without_scope = client.get("/api/auth/me", headers=bearer)
        list_tokens = client.get("/api/access-tokens", headers=bearer)
        revoke_token = client.post(
            "/api/access-tokens/token-1/revoke",
            headers=bearer,
        )

    assert me_without_scope.status_code == 403
    assert list_tokens.status_code == 403
    assert revoke_token.status_code == 403


def test_invalid_bearer_never_falls_back_to_valid_cookie() -> None:
    token_secret = "tst_at_valid-access-token-secret"
    session_secret = "valid-browser-session-secret"

    with TestClient(app=create_app()) as client:
        _seed_access_token(token_secret, "auth.me", session_secret)
        response = client.get(
            "/api/auth/me",
            headers={
                "authorization": "Bearer tst_at_invalid",
                "cookie": f"tester_session={session_secret}",
            },
        )

    assert response.status_code == 401


def test_auth_me_scope_allows_bearer_request() -> None:
    secret = "tst_at_token-with-auth-me-scope"

    with TestClient(app=create_app()) as client:
        _seed_access_token(secret, "auth.me")
        response = client.get(
            "/api/auth/me",
            headers={"authorization": f"Bearer {secret}"},
        )

    assert response.status_code == 200
    assert response.json()["credential"] == "access_token"


def test_unknown_access_token_scope_is_rejected(tmp_path: Path) -> None:
    actor = Actor(
        user_id="user-1",
        email="ada@example.com",
        full_name="Ada",
        platform_role="admin",
        team_id="team-1",
        team_role="owner",
        credential="session",
        credential_id="session-1",
        scopes=frozenset({"auth.me"}),
    )
    service = AuthService(DatabaseWriter(tmp_path / "unused.sqlite3"), Settings())

    with pytest.raises(DomainError) as error:
        asyncio.run(
            service.create_access_token(
                actor,
                "Cursor",
                ["unknown.scope"],
                30,
                "request-1",
            )
        )

    assert error.value.code == "auth.invalid_request"


def test_default_config_path_is_loaded(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    data_dir = tmp_path / "settings"
    data_dir.mkdir()
    monkeypatch.setenv("TESTER_DATA_DIR", str(data_dir))
    (data_dir / "tester.toml").write_text(
        'origin = "http://127.0.0.1:9000"\n',
        encoding="utf-8",
    )
    assert load_settings().origin == "http://127.0.0.1:9000"


def test_dev_mode_loopback_origins(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("TESTER_DEV_MODE", "1")
    body = {"email": "ada@example.com", "password": "not-a-real-password"}

    with TestClient(app=create_app()) as client:
        # Loopback origins are accepted in dev mode (passes origin guard, fails auth with 401)
        for origin in (
            "http://localhost:5173",
            "http://localhost:4170",
            "http://127.0.0.1:4170",
        ):
            res = client.post(
                "/api/auth/sign-in",
                json=body,
                headers={"x-tester-client": "web", "origin": origin},
            )
            assert res.status_code == 401

        # Non-loopback untrusted origin is rejected with 403
        bad_origin = client.post(
            "/api/auth/sign-in",
            json=body,
            headers={"x-tester-client": "web", "origin": "http://evil.com"},
        )
        assert bad_origin.status_code == 403
        assert bad_origin.json()["error"]["code"] == "auth.forbidden"


def test_serve_custom_port_allows_bound_origin_without_manual_env(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from server.auth.guards import is_origin_allowed
    from server.cli import _configure_serve_runtime_env

    data_dir = tmp_path / "custom_port"
    data_dir.mkdir()
    monkeypatch.setenv("TESTER_DATA_DIR", str(data_dir))
    for key in (
        "HARSHA_HOST",
        "TESTER_HOST",
        "HARSHA_PORT",
        "TESTER_PORT",
        "HARSHA_ORIGIN",
        "TESTER_ORIGIN",
        "HARSHA_ALLOWED_ORIGINS",
        "TESTER_ALLOWED_ORIGINS",
        "HARSHA_DEV_MODE",
        "TESTER_DEV_MODE",
    ):
        monkeypatch.delenv(key, raising=False)

    initial = load_settings()
    _configure_serve_runtime_env(
        "127.0.0.1",
        8000,
        cli_host="127.0.0.1",
        cli_port=8000,
        settings=initial,
    )

    loaded = load_settings()
    assert loaded.port == 8000
    assert loaded.origin == "http://127.0.0.1:8000"
    assert is_origin_allowed("http://127.0.0.1:8000", loaded)
    assert is_origin_allowed("http://localhost:8000", loaded)
    assert not is_origin_allowed("http://evil.com", loaded)


def test_serve_explicit_origin_env_is_preserved(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from server.auth.guards import is_origin_allowed
    from server.cli import _configure_serve_runtime_env

    data_dir = tmp_path / "explicit_origin"
    data_dir.mkdir()
    monkeypatch.setenv("TESTER_DATA_DIR", str(data_dir))
    monkeypatch.setenv("HARSHA_ORIGIN", "https://tester.corp.internal")
    monkeypatch.delenv("HARSHA_ALLOWED_ORIGINS", raising=False)
    monkeypatch.delenv("TESTER_ALLOWED_ORIGINS", raising=False)

    initial = load_settings()
    _configure_serve_runtime_env(
        "0.0.0.0",
        8000,
        cli_host="0.0.0.0",
        cli_port=8000,
        settings=initial,
    )

    loaded = load_settings()
    assert loaded.origin == "https://tester.corp.internal"
    assert is_origin_allowed("https://tester.corp.internal", loaded)
    assert is_origin_allowed("http://127.0.0.1:8000", loaded)
    assert is_origin_allowed("http://localhost:8000", loaded)


def test_is_origin_allowed_accepts_same_origin_host_and_rejects_cross_origin() -> None:
    from server.auth.guards import is_origin_allowed
    from server.config import Settings

    settings = Settings(origin="http://127.0.0.1:5173", dev_mode=False)
    assert is_origin_allowed("http://localhost:8787", settings, host="localhost:8787")
    assert is_origin_allowed("http://127.0.0.1:8001", settings, host="127.0.0.1:8001")
    assert is_origin_allowed("https://harsha.internal", settings, host="harsha.internal:443")
    assert not is_origin_allowed("http://evil.com", settings, host="localhost:8787")
    assert not is_origin_allowed("null", settings, host="localhost:8787")
    assert not is_origin_allowed("http://localhost:8787", settings, host="127.0.0.1:8787")


def test_is_origin_allowed_normalizes_trailing_slash_case_and_default_port() -> None:
    from server.auth.guards import is_origin_allowed
    from server.config import Settings

    settings = Settings(
        origin="http://10.0.0.5:8787/",
        allowed_origins=["HTTPS://HARSHA.CORP.INTERNAL:443/"],
        dev_mode=False,
    )
    assert is_origin_allowed("http://10.0.0.5:8787", settings)
    assert is_origin_allowed("HTTP://10.0.0.5:8787", settings)
    assert is_origin_allowed("https://harsha.corp.internal", settings)
    assert not is_origin_allowed("http://evil.corp.internal", settings)


def test_serve_preserves_tester_toml_origin_when_host_port_match(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from server.auth.guards import is_origin_allowed
    from server.cli import _configure_serve_runtime_env

    data_dir = tmp_path / "toml_origin"
    data_dir.mkdir()
    (data_dir / "tester.toml").write_text(
        'host = "0.0.0.0"\n'
        "port = 8787\n"
        'origin = "https://harsha.corp.internal"\n'
        'allowed_origins = ["https://harsha.corp.internal"]\n',
        encoding="utf-8",
    )
    monkeypatch.setenv("TESTER_DATA_DIR", str(data_dir))
    for key in (
        "HARSHA_HOST",
        "TESTER_HOST",
        "HARSHA_PORT",
        "TESTER_PORT",
        "HARSHA_ORIGIN",
        "TESTER_ORIGIN",
        "HARSHA_ALLOWED_ORIGINS",
        "TESTER_ALLOWED_ORIGINS",
    ):
        monkeypatch.delenv(key, raising=False)

    initial = load_settings()
    _configure_serve_runtime_env(
        "0.0.0.0",
        8787,
        cli_host="0.0.0.0",
        cli_port=8787,
        settings=initial,
    )
    loaded = load_settings()
    assert loaded.origin == "https://harsha.corp.internal"
    assert is_origin_allowed("https://harsha.corp.internal", loaded)
    assert is_origin_allowed("http://127.0.0.1:8787", loaded)
    assert is_origin_allowed("http://localhost:8787", loaded)
    assert is_origin_allowed("http://[::1]:8787", loaded)


def test_loopback_guard_accepts_ipv4_mapped_loopback_and_explains_ssh_tunnel() -> None:
    from types import SimpleNamespace

    from server.auth.guards import loopback_guard

    def _conn(client_host: str, host_header: str):
        return SimpleNamespace(
            client=(client_host, 54321),
            headers={"host": host_header},
        )

    loopback_guard(_conn("::ffff:127.0.0.1", "127.0.0.1:8787"), None)  # type: ignore[arg-type]
    loopback_guard(_conn("127.0.0.1", "localhost:8787"), None)  # type: ignore[arg-type]

    with pytest.raises(DomainError) as exc_remote:
        loopback_guard(_conn("10.0.0.99", "10.0.0.5:8787"), None)  # type: ignore[arg-type]
    assert exc_remote.value.code == "setup.loopback_only"
    assert "ssh -L" in exc_remote.value.message

    with pytest.raises(DomainError) as exc_host:
        loopback_guard(_conn("127.0.0.1", "10.0.0.5:8787"), None)  # type: ignore[arg-type]
    assert exc_host.value.code == "setup.loopback_only"
    assert "10.0.0.5:8787" in exc_host.value.message


def test_internal_api_url_and_plugin_same_origin_on_custom_host_port() -> None:
    from starlette.datastructures import Headers

    from server.config import internal_api_url
    from server.plugins.routes import _check_proxy_origin

    assert internal_api_url(Settings(host="0.0.0.0", port=9443)) == "http://127.0.0.1:9443"
    assert internal_api_url(Settings(host="::1", port=9443)) == "http://[::1]:9443"
    assert internal_api_url(Settings(host="10.20.30.40", port=9443)) == "http://10.20.30.40:9443"

    class _FakeState:
        settings = Settings(origin="http://localhost:8787", dev_mode=False)

    class _FakeApp:
        state = _FakeState()

    class _FakeRequest:
        method = "POST"
        app = _FakeApp()
        headers = Headers(
            {
                "origin": "http://10.20.30.40:9443",
                "host": "10.20.30.40:9443",
            }
        )

    _check_proxy_origin(_FakeRequest())  # type: ignore[arg-type]

    from server.config import api_url_from_scope, effective_origin

    assert api_url_from_scope(
        {"app": _FakeApp(), "server": ("10.20.30.40", 9555)}
    ) == "http://127.0.0.1:9555"
    assert effective_origin(Settings(host="0.0.0.0", port=9443)) == "http://127.0.0.1:9443"
    assert effective_origin(Settings(host="10.20.30.40", port=9443)) == "http://10.20.30.40:9443"


def test_marimo_metadata_isolated_in_app_data_dir(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from server.custom_tools.marimo_embed import _get_base_config_manager
    from server.paths import get_marimo_dir, marimo_env_vars

    data_dir = tmp_path / "isolated_marimo"
    data_dir.mkdir()
    monkeypatch.setenv("TESTER_DATA_DIR", str(data_dir))
    monkeypatch.delenv("HARSHA_DATA_DIR", raising=False)
    monkeypatch.delenv("HARSHA_MARIMO_DIR", raising=False)
    monkeypatch.delenv("TESTER_MARIMO_DIR", raising=False)

    env = marimo_env_vars()
    marimo_root = get_marimo_dir()
    assert marimo_root == data_dir / "marimo"
    assert env["XDG_CONFIG_HOME"] == str(marimo_root / "config")
    assert env["XDG_CACHE_HOME"] == str(marimo_root / "cache")
    assert env["XDG_STATE_HOME"] == str(marimo_root / "state")

    mgr = _get_base_config_manager()
    cfg_path = Path(mgr.user_config_mgr.get_config_path())
    assert cfg_path == marimo_root / "config" / "marimo" / "marimo.toml"
    assert cfg_path.is_file()

