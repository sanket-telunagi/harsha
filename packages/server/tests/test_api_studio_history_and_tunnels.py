import base64
import json
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import pytest
import seed
from litestar.testing import TestClient
from ssh_lab import SshLab

import server.api_studio.history as history_module
from server.app import create_app
from server.paths import get_data_dir

PROXY = "/api/api-studio/proxy"
WORKSPACES = "/api/api-studio/workspaces"


class _Echo(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:
        pass

    def _reply(self) -> None:
        length = int(self.headers.get("content-length") or 0)
        body = self.rfile.read(length) if length else b""
        if self.path.startswith("/away"):
            self.send_response(302)
            self.send_header("Location", "http://example.invalid/elsewhere")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        payload = json.dumps(
            {
                "path": self.path,
                "authorization": self.headers.get("authorization"),
                "body": body.decode(),
            }
        ).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Set-Cookie", "session=PLACEHOLDER_VALUE")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    do_GET = _reply
    do_POST = _reply


@pytest.fixture
def echo() -> Iterator[int]:
    server = ThreadingHTTPServer(("127.0.0.1", 0), _Echo)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield server.server_address[1]
    finally:
        server.shutdown()
        server.server_close()


def _dev_mode() -> None:
    data_dir = get_data_dir()
    data_dir.mkdir(parents=True, exist_ok=True)
    (data_dir / "tester.toml").write_text("devMode = true\n", encoding="utf-8")


def _workspace(client: TestClient[Any], content: dict[str, Any] | None = None) -> str:
    created = client.post(
        WORKSPACES,
        json={"name": "Orders", "content": content or {}},
        headers=seed.WEB_HEADERS,
    )
    assert created.status_code == 201, created.text
    return created.json()["workspace"]["id"]


def _send(client: TestClient[Any], **body: Any) -> Any:
    return client.post(PROXY, json=body, headers=seed.WEB_HEADERS)


# History


def test_history_is_private_redacted_and_capped(
    echo: int, monkeypatch: pytest.MonkeyPatch
) -> None:
    _dev_mode()
    owner = seed.person("hist-owner@test.local")
    other = seed.person("hist-other@test.local")
    with TestClient(app=create_app()) as client:
        seed.sign_in(client, owner)
        workspace_id = _workspace(client)
        sent = _send(
            client,
            url=f"http://127.0.0.1:{echo}/orders?token=PLACEHOLDER&page=2",
            method="POST",
            headers=[{"name": "Authorization", "value": "Bearer PLACEHOLDER"}],
            bodyBase64=base64.b64encode(b'{"qty":1}').decode(),
            workspaceId=workspace_id,
            operationKey="POST /orders",
            operationLabel="Create order",
        )
        assert sent.status_code == 200, sent.text
        history_id = sent.json()["historyId"]
        assert history_id

        listed = client.get(f"{WORKSPACES}/{workspace_id}/history").json()["entries"]
        assert [(e["id"], e["method"], e["status"], e["label"]) for e in listed] == [
            (history_id, "POST", 200, "Create order")
        ]
        assert "token=[redacted]" in listed[0]["url"]
        assert "page=2" in listed[0]["url"]

        detail = client.get(f"{WORKSPACES}/{workspace_id}/history/{history_id}").json()
        request_headers = {
            h["name"].lower(): h["value"] for h in detail["requestHeaders"]
        }
        assert request_headers["authorization"] == "[redacted]"
        response_headers = {
            h["name"].lower(): h["value"] for h in detail["responseHeaders"]
        }
        assert response_headers["set-cookie"] == "[redacted]"
        assert base64.b64decode(detail["requestBodyBase64"]) == b'{"qty":1}'
        assert json.loads(base64.b64decode(detail["responseBodyBase64"]))[
            "path"
        ].startswith("/orders")

        filtered = client.get(
            f"{WORKSPACES}/{workspace_id}/history?operationKey=GET%20/other"
        ).json()["entries"]
        assert filtered == []

        failed = _send(
            client,
            url="http://127.0.0.1:1/",
            timeoutSeconds=2,
            workspaceId=workspace_id,
        )
        assert failed.status_code in (502, 504)
        latest = client.get(f"{WORKSPACES}/{workspace_id}/history").json()["entries"][0]
        assert latest["status"] is None
        assert latest["errorCode"] == failed.json()["error"]["code"]

        monkeypatch.setattr(history_module, "MAX_ENTRIES", 2)
        for _ in range(3):
            assert (
                _send(
                    client, url=f"http://127.0.0.1:{echo}/n", workspaceId=workspace_id
                ).status_code
                == 200
            )
        assert (
            len(client.get(f"{WORKSPACES}/{workspace_id}/history").json()["entries"])
            == 2
        )

        seed.sign_in(client, other)
        assert client.get(f"{WORKSPACES}/{workspace_id}/history").status_code == 404
        stranger = _send(
            client, url=f"http://127.0.0.1:{echo}/n", workspaceId=workspace_id
        )
        assert stranger.status_code == 200
        assert stranger.json()["historyId"] is None

        seed.sign_in(client, owner)
        cleared = client.delete(
            f"{WORKSPACES}/{workspace_id}/history", headers=seed.WEB_HEADERS
        )
        assert cleared.status_code == 200
        assert (
            client.get(f"{WORKSPACES}/{workspace_id}/history").json()["entries"] == []
        )


def test_history_is_not_stored_in_plaintext(echo: int) -> None:
    _dev_mode()
    owner = seed.person("hist-plain@test.local")
    with TestClient(app=create_app()) as client:
        seed.sign_in(client, owner)
        workspace_id = _workspace(client)
        assert (
            _send(
                client,
                url=f"http://127.0.0.1:{echo}/very-private-path",
                workspaceId=workspace_id,
            ).status_code
            == 200
        )
    stored = seed.rows(
        "SELECT summary_encrypted, detail_encrypted FROM api_request_history"
    )
    assert len(stored) == 1
    assert all(b"very-private-path" not in bytes(blob) for blob in stored[0])


# Tunnel routes


def test_proxy_sends_through_an_http_tunnel_target(ssh_lab: SshLab, echo: int) -> None:
    admin = seed.person("route-admin@test.local", platform_role="admin")
    with TestClient(app=create_app()) as client:
        seed.sign_in(client, admin)
        target_id = seed.http_tunnel_target(client, ssh_lab, echo)

        sent = _send(
            client,
            url=f"http://127.0.0.1:{echo}/through?x=1",
            headers=[{"name": "Authorization", "value": "Bearer PLACEHOLDER"}],
            tunnelTargetId=target_id,
        )
        assert sent.status_code == 200, sent.text
        body = sent.json()
        assert body["tunnelTargetId"] == target_id
        assert (
            json.loads(base64.b64decode(body["bodyBase64"]))["path"] == "/through?x=1"
        )

        mismatch = _send(
            client, url=f"http://127.0.0.1:{echo + 1}/", tunnelTargetId=target_id
        )
        assert mismatch.status_code == 400
        assert mismatch.json()["error"]["code"] == "proxy.tunnel_mismatch"

        away = _send(
            client, url=f"http://127.0.0.1:{echo}/away", tunnelTargetId=target_id
        )
        assert away.status_code == 200, away.text
        assert away.json()["status"] == 302
        assert away.json()["redirected"] is False

        unknown = _send(client, url=f"http://127.0.0.1:{echo}/", tunnelTargetId="nope")
        assert unknown.status_code == 404

        narrow = seed.token(admin, "api.client")
        denied = client.post(
            PROXY,
            json={"url": f"http://127.0.0.1:{echo}/", "tunnelTargetId": target_id},
            headers={"authorization": f"Bearer {narrow}"},
        )
        assert denied.status_code == 403

        wide = seed.token(admin, "api.client tunnel.use http.request")
        allowed = client.post(
            PROXY,
            json={"url": f"http://127.0.0.1:{echo}/", "tunnelTargetId": target_id},
            headers={"authorization": f"Bearer {wide}"},
        )
        assert allowed.status_code == 200, allowed.text


def test_workspace_routes_and_settings_are_validated_and_kept() -> None:
    owner = seed.person("route-owner@test.local")
    with TestClient(app=create_app()) as client:
        seed.sign_in(client, owner)
        workspace_id = _workspace(
            client,
            {
                "routes": [
                    {"origin": "HTTPS://Api.Internal:443/v1", "targetId": "t-1"}
                ],
                "settings": {"preRequestFailure": "send", "saveHistory": False},
            },
        )
        content = client.get(f"{WORKSPACES}/{workspace_id}").json()["content"]
        assert content["routes"] == [
            {"origin": "https://api.internal", "targetId": "t-1"}
        ]
        assert content["settings"] == {
            "preRequestFailure": "send",
            "saveHistory": False,
            "persistScriptVariables": True,
        }

        bad = client.post(
            WORKSPACES,
            json={
                "name": "Bad",
                "content": {
                    "routes": [
                        {"origin": "https://a.example", "targetId": "t-1"},
                        {"origin": "https://A.example/", "targetId": "t-2"},
                    ]
                },
            },
            headers=seed.WEB_HEADERS,
        )
        assert bad.status_code == 400
        assert "content.routes.1.origin" in bad.json()["error"]["fields"]


def test_api_write_scope_guards_workspace_changes() -> None:
    owner = seed.person("scope-owner@test.local")
    reader = seed.token(owner, "api.client")
    writer = seed.token(owner, "api.client api.write")
    with TestClient(app=create_app()) as client:
        create = {"name": "Via token", "content": {}}
        denied = client.post(
            WORKSPACES, json=create, headers={"authorization": f"Bearer {reader}"}
        )
        assert denied.status_code == 403
        made = client.post(
            WORKSPACES, json=create, headers={"authorization": f"Bearer {writer}"}
        )
        assert made.status_code == 201, made.text
        listed = client.get(WORKSPACES, headers={"authorization": f"Bearer {reader}"})
        assert listed.status_code == 200
        assert [w["name"] for w in listed.json()["workspaces"]] == ["Via token"]
