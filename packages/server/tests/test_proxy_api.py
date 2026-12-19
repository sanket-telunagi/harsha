import base64
import gzip
import json
import threading
import time
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlsplit

import pytest
import uuid_utils
from litestar.testing import TestClient

from server.app import create_app
from server.database.connection import open_connection
from server.database.migrate import run_migrations
from server.paths import get_data_dir, get_db_path
from server.proxy.service import MAX_RESPONSE_BYTES, ProxyService
from server.proxy.transport import EgressPolicy
from server.security.tokens import hash_token

WEB_HEADERS = {
    "origin": "http://127.0.0.1:5173",
    "x-tester-client": "web",
    "content-type": "application/json",
}
PROXY = "/api/api-studio/proxy"
BINARY = bytes(range(256))


class _Handler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:
        pass

    def _send(self, status: int, body: bytes, headers: list[tuple[str, str]]) -> None:
        self.send_response(status)
        for name, value in headers:
            self.send_header(name, value)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _route(self) -> None:
        parts = urlsplit(self.path)
        query = {key: values[0] for key, values in parse_qs(parts.query).items()}
        length = int(self.headers.get("content-length") or 0)
        body = self.rfile.read(length) if length else b""
        if parts.path == "/echo":
            payload = {
                "method": self.command,
                "path": self.path,
                "headers": [[k.lower(), v] for k, v in self.headers.items()],
                "body": base64.b64encode(body).decode(),
            }
            self._send(
                200,
                json.dumps(payload).encode(),
                [("Content-Type", "application/json")],
            )
        elif parts.path == "/binary":
            self._send(200, BINARY, [("Content-Type", "application/octet-stream")])
        elif parts.path == "/gzip":
            self._send(
                200,
                gzip.compress(b'{"ok":true}'),
                [("Content-Type", "application/json"), ("Content-Encoding", "gzip")],
            )
        elif parts.path == "/bomb":
            self._send(
                200,
                gzip.compress(b"\0" * (MAX_RESPONSE_BYTES + 1024)),
                [("Content-Encoding", "gzip")],
            )
        elif parts.path == "/big":
            self._send(200, b"x" * (MAX_RESPONSE_BYTES + 1), [])
        elif parts.path == "/cookies":
            self._send(204, b"", [("Set-Cookie", "a=1"), ("Set-Cookie", "b=2")])
        elif parts.path == "/login-redirect":
            self._send(
                302,
                b"",
                [
                    ("Set-Cookie", "sid=auth123; Path=/; HttpOnly"),
                    ("Set-Cookie", "temp=drop; Path=/; Max-Age=0"),
                    ("Location", "/echo"),
                ],
            )
        elif parts.path == "/redirect":
            self._send(int(query.get("code", "302")), b"", [("Location", query["to"])])
        elif parts.path == "/loop":
            self._send(302, b"", [("Location", "/loop")])
        elif parts.path == "/slow":
            time.sleep(3)
            self._send(200, b"late", [])
        else:
            self._send(404, b"missing", [])

    do_GET = _route
    do_POST = _route
    do_PUT = _route
    do_DELETE = _route
    do_HEAD = _route


@pytest.fixture
def upstream() -> Iterator[str]:
    server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_address[1]}"
    finally:
        server.shutdown()
        server.server_close()


def _dev_mode(enabled: bool) -> None:
    data_dir: Path = get_data_dir()
    data_dir.mkdir(parents=True, exist_ok=True)
    (data_dir / "tester.toml").write_text(
        f"devMode = {'true' if enabled else 'false'}\n", encoding="utf-8"
    )


def _seed_person(email: str = "test@example.com") -> str:
    user_id = str(uuid_utils.uuid7())
    session = "tst_sess_" + str(uuid_utils.uuid7()).replace("-", "")
    now = int(time.time() * 1000)
    conn = open_connection(get_db_path())
    run_migrations(conn)
    try:
        with conn:
            cursor = conn.cursor()
            cursor.execute(
                "INSERT OR IGNORE INTO installation (id, created_at, initialized_at) "
                "VALUES (1, ?, ?)",
                (now, now),
            )
            cursor.execute(
                "INSERT INTO users (id, email, full_name, platform_role, status, "
                "created_at, updated_at) VALUES (?, ?, ?, 'member', 'active', ?, ?)",
                (user_id, email, "Test User", now, now),
            )
            cursor.execute(
                "INSERT INTO sessions (id, token_hash, stage, user_id, team_id, "
                "mfa_failures, created_at, last_seen_at, expires_at) "
                "VALUES (?, ?, 'full', ?, NULL, 0, ?, ?, ?)",
                (
                    str(uuid_utils.uuid7()),
                    hash_token(session),
                    user_id,
                    now,
                    now,
                    now + 86_400_000,
                ),
            )
    finally:
        conn.close()
    return session


def _seed_token(secret: str, scopes: str) -> None:
    now = int(time.time() * 1000)
    conn = open_connection(get_db_path())
    run_migrations(conn)
    try:
        with conn:
            cursor = conn.cursor()
            cursor.execute(
                "INSERT INTO users (id, email, full_name, platform_role, status, "
                "created_at, updated_at) VALUES ('token-user', 'tok@example.com', 'Tok', "
                "'member', 'active', ?, ?)",
                (now, now),
            )
            cursor.execute(
                "INSERT INTO teams (id, name, description, status, created_by, created_at) "
                "VALUES ('token-team', 'Team', '', 'active', 'token-user', ?)",
                (now,),
            )
            cursor.execute(
                "INSERT INTO team_members (team_id, user_id, role, status, created_at) "
                "VALUES ('token-team', 'token-user', 'owner', 'active', ?)",
                (now,),
            )
            cursor.execute(
                "INSERT INTO access_tokens (id, user_id, team_id, name, token_hash, "
                "token_prefix, scopes, created_at, expires_at, revoked_at) VALUES "
                "('token-1', 'token-user', 'token-team', 'Test', ?, ?, ?, ?, ?, NULL)",
                (hash_token(secret), secret[:12], scopes, now, now + 60_000),
            )
    finally:
        conn.close()


def _client(session: str) -> TestClient[Any]:
    return TestClient(create_app(), cookies={"tester_session": session})


def _send(client: TestClient[Any], url: str, **extra: Any) -> Any:
    return client.post(PROXY, json={"url": url, **extra}, headers=WEB_HEADERS)


def _set_policy(client: TestClient[Any], policy: EgressPolicy) -> ProxyService:
    service: ProxyService = client.app.state.proxy
    service.policy = lambda: policy  # type: ignore[method-assign]
    return service


def _fake_dns(client: TestClient[Any], table: dict[str, list[str]]) -> None:
    service: ProxyService = client.app.state.proxy

    async def resolver(host: str, port: int) -> list[str]:
        return table[host]

    service._resolver = resolver
    service._pools.clear()


# Access control


def test_proxy_requires_authentication() -> None:
    with TestClient(create_app()) as client:
        res = _send(client, "https://example.com/")
    assert res.status_code == 401


def test_proxy_requires_web_client_headers_for_sessions() -> None:
    session = _seed_person()
    with _client(session) as client:
        res = client.post(PROXY, json={"url": "https://example.com/"})
    assert res.status_code == 403


def test_bearer_token_needs_api_client_scope(upstream: str) -> None:
    _dev_mode(True)
    secret = "tst_at_proxy-token-with-enough-entropy"
    with TestClient(create_app()) as client:
        _seed_token(secret, "auth.me")
        res = client.post(
            PROXY,
            json={"url": f"{upstream}/echo"},
            headers={"authorization": f"Bearer {secret}"},
        )
    assert res.status_code == 403


def test_bearer_token_with_scope_can_proxy(upstream: str) -> None:
    _dev_mode(True)
    secret = "tst_at_proxy-token-with-enough-entropy"
    with TestClient(create_app()) as client:
        _seed_token(secret, "api.client")
        res = client.post(
            PROXY,
            json={"url": f"{upstream}/echo"},
            headers={"authorization": f"Bearer {secret}"},
        )
    assert res.status_code == 200, res.text


def test_old_v1_route_is_gone() -> None:
    session = _seed_person()
    with _client(session) as client:
        res = client.post(
            "/api/v1/proxy", json={"url": "https://example.com/"}, headers=WEB_HEADERS
        )
    assert res.status_code in (404, 405)


# Input validation


@pytest.mark.parametrize(
    ("url", "code"),
    [
        ("ftp://example.com/file", "proxy.invalid_scheme"),
        ("file:///etc/passwd", "proxy.invalid_scheme"),
        ("gopher://example.com/", "proxy.invalid_scheme"),
        ("http://user:pass@example.com/", "proxy.invalid_request"),
        ("http://exa mple.com/", "proxy.invalid_request"),
        ("http://0x7f000001/", "proxy.invalid_request"),
        ("http://2130706433/", "proxy.invalid_request"),
        ("http://127.1/", "proxy.invalid_request"),
        ("http://example.com:99999/", "proxy.invalid_request"),
        ("http:///nohost", "proxy.invalid_request"),
    ],
)
def test_rejects_malformed_urls(url: str, code: str) -> None:
    session = _seed_person()
    with _client(session) as client:
        res = _send(client, url)
    assert res.status_code == 400, res.text
    assert res.json()["error"]["code"] == code


def test_rejects_unknown_fields_methods_headers_and_timeouts() -> None:
    session = _seed_person()
    with _client(session) as client:
        unknown = _send(client, "https://example.com/", surprise=True)
        method = _send(client, "https://example.com/", method="TRACE")
        header = _send(
            client,
            "https://example.com/",
            headers=[{"name": "X-Bad", "value": "a\r\nInjected: 1"}],
        )
        name = _send(
            client, "https://example.com/", headers=[{"name": "Bad Name", "value": "x"}]
        )
        timeout = _send(client, "https://example.com/", timeoutSeconds=600)
        body = _send(client, "https://example.com/", method="POST", bodyBase64="@@@")
    assert unknown.status_code == 400
    assert method.json()["error"]["fields"] == {
        "method": method.json()["error"]["message"]
    }
    assert header.status_code == 400
    assert name.status_code == 400
    assert timeout.json()["error"]["fields"].keys() == {"timeoutSeconds"}
    assert body.json()["error"]["fields"].keys() == {"bodyBase64"}


# Egress policy


@pytest.mark.parametrize(
    "url",
    [
        "http://169.254.169.254/latest/meta-data/",
        "http://[::ffff:169.254.169.254]/",
        "http://[64:ff9b::a9fe:a9fe]/",
        "http://[fe80::1]/",
        "http://metadata.google.internal/",
        "http://0.0.0.0/",
        "http://224.0.0.1/",
    ],
)
def test_reserved_targets_are_always_blocked(url: str) -> None:
    _dev_mode(True)
    session = _seed_person()
    with _client(session) as client:
        res = _send(client, url)
    assert res.status_code == 403, res.text
    assert res.json()["error"]["code"] == "proxy.target_blocked"


@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1:8787/api/dev/reset",
        "http://localhost/",
        "http://app.localhost/",
        "http://[::1]/",
        "http://[::ffff:127.0.0.1]/",
        "http://[2002:7f00:1::]/",
    ],
)
def test_loopback_is_blocked_outside_dev_mode(url: str) -> None:
    _dev_mode(False)
    session = _seed_person()
    with _client(session) as client:
        res = _send(client, url)
    assert res.status_code == 403, res.text
    assert res.json()["error"]["code"] == "proxy.target_blocked"


@pytest.mark.parametrize(
    "url",
    [
        "http://10.1.2.3/",
        "http://192.168.1.1/",
        "http://172.16.0.9/",
        "http://[fd00::1]/",
    ],
)
def test_private_networks_need_the_platform_setting(url: str) -> None:
    _dev_mode(False)
    session = _seed_person()
    with _client(session) as client:
        res = _send(client, url)
        assert (
            client.get("/api/api-studio/policy").json()["allowPrivateNetworks"] is False
        )
    assert res.status_code == 403
    assert res.json()["error"]["code"] == "proxy.target_blocked"


def test_private_setting_is_read_from_platform_settings() -> None:
    _dev_mode(False)
    session = _seed_person()
    conn = open_connection(get_db_path())
    try:
        with conn:
            conn.cursor().execute(
                "INSERT OR REPLACE INTO platform_settings (key, value, updated_at) "
                "VALUES ('allow_api_proxy_private_networks', 'true', 0)"
            )
    finally:
        conn.close()
    with _client(session) as client:
        policy = client.get("/api/api-studio/policy").json()
    assert policy["allowPrivateNetworks"] is True
    assert policy["allowLoopback"] is False


def test_names_resolving_to_internal_addresses_are_blocked_at_connect() -> None:
    _dev_mode(False)
    session = _seed_person()
    with _client(session) as client:
        _fake_dns(
            client,
            {
                "rebind.example": ["127.0.0.1"],
                "mixed.example": ["93.184.216.34", "10.0.0.5"],
                "meta.example": ["169.254.169.254"],
            },
        )
        rebind = _send(client, "http://rebind.example/")
        mixed = _send(client, "http://mixed.example/")
        meta = _send(client, "http://meta.example/")
    for res in (rebind, mixed, meta):
        assert res.status_code == 403, res.text
        assert res.json()["error"]["code"] == "proxy.target_blocked"


def test_redirects_are_revalidated(upstream: str) -> None:
    _dev_mode(True)
    session = _seed_person()
    with _client(session) as client:
        meta = _send(client, f"{upstream}/redirect?to=http://169.254.169.254/")
        _set_policy(client, EgressPolicy(allow_private=False, allow_loopback=True))
        private = _send(client, f"{upstream}/redirect?to=http://10.0.0.1/")
    assert meta.status_code == 403
    assert meta.json()["error"]["code"] == "proxy.target_blocked"
    assert private.status_code == 403


def test_redirect_to_internal_name_is_blocked_at_connect(upstream: str) -> None:
    _dev_mode(True)
    session = _seed_person()
    with _client(session) as client:
        _set_policy(client, EgressPolicy(allow_private=False, allow_loopback=True))
        _fake_dns(
            client, {"127.0.0.1": ["127.0.0.1"], "internal.example": ["10.9.9.9"]}
        )
        res = _send(client, f"{upstream}/redirect?to=http://internal.example/")
    assert res.status_code == 403
    assert res.json()["error"]["code"] == "proxy.target_blocked"


# Relay behaviour


def test_relays_method_headers_and_binary_body(upstream: str) -> None:
    _dev_mode(True)
    session = _seed_person()
    with _client(session) as client:
        res = _send(
            client,
            f"{upstream}/echo?x=1",
            method="put",
            headers=[
                {"name": "X-One", "value": "1"},
                {"name": "Host", "value": "evil.example"},
                {"name": "Content-Length", "value": "999"},
            ],
            bodyBase64=base64.b64encode(BINARY).decode(),
        )
    assert res.status_code == 200, res.text
    data = res.json()
    assert data["status"] == 200
    assert data["statusText"] == "OK"
    echoed = json.loads(base64.b64decode(data["bodyBase64"]))
    headers = dict(echoed["headers"])
    assert echoed["method"] == "PUT"
    assert echoed["path"] == "/echo?x=1"
    assert headers["x-one"] == "1"
    assert headers["host"].startswith("127.0.0.1")
    assert headers["content-length"] == "256"
    assert headers["user-agent"] == "Tester-API-Client"
    assert base64.b64decode(echoed["body"]) == BINARY


def test_returns_binary_and_decodes_gzip(upstream: str) -> None:
    _dev_mode(True)
    session = _seed_person()
    with _client(session) as client:
        binary = _send(client, f"{upstream}/binary").json()
        zipped = _send(client, f"{upstream}/gzip").json()
    assert base64.b64decode(binary["bodyBase64"]) == BINARY
    assert binary["sizeBytes"] == 256
    assert base64.b64decode(zipped["bodyBase64"]) == b'{"ok":true}'
    names = {header["name"].lower() for header in zipped["headers"]}
    assert "content-encoding" not in names
    assert "content-length" not in names


def test_preserves_repeated_headers(upstream: str) -> None:
    _dev_mode(True)
    session = _seed_person()
    with _client(session) as client:
        data = _send(client, f"{upstream}/cookies").json()
    cookies = [h["value"] for h in data["headers"] if h["name"].lower() == "set-cookie"]
    assert data["status"] == 204
    assert cookies == ["a=1", "b=2"]


def test_follows_redirects_and_reports_final_url(upstream: str) -> None:
    _dev_mode(True)
    session = _seed_person()
    with _client(session) as client:
        followed = _send(
            client,
            f"{upstream}/redirect?to=/echo&code=303",
            method="POST",
            bodyBase64="aGk=",
        ).json()
        manual = _send(
            client, f"{upstream}/redirect?to=/echo", followRedirects=False
        ).json()
        looped = _send(client, f"{upstream}/loop")
    assert followed["redirected"] is True
    assert followed["url"].endswith("/echo")
    assert json.loads(base64.b64decode(followed["bodyBase64"]))["method"] == "GET"
    assert manual["status"] == 302
    assert manual["redirected"] is False
    assert looped.json()["error"]["code"] == "proxy.too_many_redirects"


def test_cross_origin_redirect_drops_credentials(upstream: str) -> None:
    _dev_mode(True)
    session = _seed_person()
    other = upstream.replace("127.0.0.1", "localhost")
    with _client(session) as client:
        data = _send(
            client,
            f"{upstream}/redirect?to={other}/echo&code=307",
            headers=[
                {"name": "Authorization", "value": "Bearer PLACEHOLDER"},
                {"name": "Cookie", "value": "PLACEHOLDER"},
                {"name": "X-Keep", "value": "yes"},
            ],
        ).json()
    headers = dict(json.loads(base64.b64decode(data["bodyBase64"]))["headers"])
    assert "authorization" not in headers
    assert "cookie" not in headers
    assert headers["x-keep"] == "yes"


def test_caps_response_size_and_decompression(upstream: str) -> None:
    _dev_mode(True)
    session = _seed_person()
    with _client(session) as client:
        big = _send(client, f"{upstream}/big")
        bomb = _send(client, f"{upstream}/bomb")
    assert big.status_code == 502
    assert big.json()["error"]["code"] == "proxy.response_too_large"
    assert bomb.json()["error"]["code"] == "proxy.response_too_large"


def test_times_out(upstream: str) -> None:
    _dev_mode(True)
    session = _seed_person()
    with _client(session) as client:
        res = _send(client, f"{upstream}/slow", timeoutSeconds=1)
    assert res.status_code == 504
    assert res.json()["error"]["code"] == "proxy.timeout"


def test_unreachable_target_is_a_clean_error() -> None:
    _dev_mode(True)
    session = _seed_person()
    with _client(session) as client:
        res = _send(client, "http://127.0.0.1:1/")
    assert res.status_code == 502
    assert res.json()["error"]["code"] == "proxy.unreachable"


def test_audit_never_records_path_query_or_headers(upstream: str) -> None:
    _dev_mode(True)
    session = _seed_person()
    with _client(session) as client:
        _send(
            client,
            f"{upstream}/echo?api_key=PLACEHOLDER_VALUE",
            headers=[{"name": "Authorization", "value": "Bearer PLACEHOLDER_VALUE"}],
        )
    conn = open_connection(get_db_path())
    try:
        rows = (
            conn.cursor()
            .execute(
                "SELECT details_json FROM audit_events WHERE action = 'api.proxy.request'"
            )
            .fetchall()
        )
    finally:
        conn.close()
    assert len(rows) == 1
    raw_details = str(rows[0][0])
    details = json.loads(raw_details)
    assert "PLACEHOLDER_VALUE" not in raw_details
    assert details["host"] == "127.0.0.1"
    assert details["status"] == 200


def test_redirect_forwards_set_cookie_and_exposes_intermediate_cookies(
    upstream: str,
) -> None:
    _dev_mode(True)
    session = _seed_person()
    with _client(session) as client:
        data = _send(
            client,
            f"{upstream}/login-redirect",
            method="POST",
            headers=[{"name": "Cookie", "value": "temp=old; keep=1"}],
            bodyBase64="dT1h",
        ).json()
    assert data["status"] == 200
    assert data["redirected"] is True
    echoed = json.loads(base64.b64decode(data["bodyBase64"]))
    sent_headers = dict(echoed["headers"])
    assert sent_headers["cookie"] == "keep=1; sid=auth123"
    returned_set_cookies = [
        h["value"] for h in data["headers"] if h["name"].lower() == "set-cookie"
    ]
    assert any(v.startswith("sid=auth123") for v in returned_set_cookies)
