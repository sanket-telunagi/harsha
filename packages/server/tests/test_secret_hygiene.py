import logging
from typing import Any

import httpx
import pytest
from couchbase_lab import USERNAME, FakeCouchbase
from litestar.testing import TestClient
from seed import (
    ALL_SCOPES,
    WEB_HEADERS,
    Mcp,
    person,
    rows,
    sign_in,
    target,
    token,
    tunnel,
)
from ssh_lab import SshLab

from server.app import create_app
from server.paths import get_data_dir

MARK = "SENTINEL"
HOP_PASSWORD = f"hop-{MARK}-7f3a"
HOP_WRONG = f"hop-{MARK}-wrong"
DB_PASSWORD = f"db-{MARK}-91c2"
CB_PASSWORD = f"cb-{MARK}-55d0"
CB_WRONG = f"cb-{MARK}-wrong"


def _config(route: dict[str, Any]) -> dict[str, Any]:
    return {
        "username": USERNAME,
        "query": {"routes": [route]},
        "analytics": {"routes": [route]},
        "bucket": "travel-sample",
    }


def test_secrets_never_appear_in_responses_logs_audit_or_files(
    ssh_lab: SshLab, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG)
    fake = FakeCouchbase(ssh_lab, password=CB_PASSWORD)
    admin = person("vault@secret.test", platform_role="admin")
    bearer = token(admin, ALL_SCOPES)
    seen: list[str] = []

    def keep(response: httpx.Response) -> None:
        response.read()
        seen.append(
            f"{response.request.method} {response.request.url}\n{response.text}"
        )

    with TestClient(app=create_app()) as client:
        client.event_hooks["response"] = [keep]
        sign_in(client, admin)

        tunnel_id = tunnel(client, ssh_lab, [fake.port], hop_password=HOP_PASSWORD)
        stray = ssh_lab.bastion(password=HOP_PASSWORD)
        wrong = client.post(
            "/api/tunnels/check",
            json={
                "hops": [
                    {
                        "host": "127.0.0.1",
                        "port": stray.port,
                        "username": "tunnel",
                        "authMethod": "password",
                        "password": HOP_WRONG,
                        "hostKey": stray.host_key_line,
                    }
                ]
            },
            headers=WEB_HEADERS,
        )
        assert wrong.json()["hops"][0]["status"] == "auth_failed"
        replaced = client.put(
            f"/api/tunnels/{tunnel_id}/hops/1/credential",
            json={"authMethod": "password", "password": HOP_PASSWORD},
            headers=WEB_HEADERS,
        )
        assert replaced.status_code == 200, replaced.text

        database_id = target(
            client, tunnel_id, 5432, name="Orders", protocol="postgres"
        )
        credential = client.put(
            f"/api/tunnel-targets/{database_id}/credentials/read",
            json={"username": "reader", "password": DB_PASSWORD},
            headers=WEB_HEADERS,
        )
        assert credential.status_code == 200, credential.text

        cluster_id = target(client, tunnel_id, fake.port)
        route = {"kind": "tunnel", "targetId": cluster_id}
        failed_test = client.post(
            "/api/workbook/connections/test",
            json={"couchbase": _config(route), "password": CB_WRONG},
            headers=WEB_HEADERS,
        )
        assert failed_test.status_code == 200, failed_test.text
        assert failed_test.json()["ok"] is False

        created = client.post(
            "/api/workbook/connections",
            json={"name": "Vault", "couchbase": _config(route), "password": CB_WRONG},
            headers=WEB_HEADERS,
        )
        connection_id = created.json()["connection"]["id"]
        rejected = client.post(
            f"/api/workbook/connections/{connection_id}/query",
            json={"statement": "SELECT 1"},
            headers=WEB_HEADERS,
        )
        assert rejected.json()["error"]["code"] == "connection.auth_failed"
        updated = client.put(
            f"/api/workbook/connections/{connection_id}",
            json={
                "name": "Vault",
                "couchbase": _config(route),
                "password": CB_PASSWORD,
            },
            headers=WEB_HEADERS,
        )
        assert updated.status_code == 200, updated.text
        queried = client.post(
            f"/api/workbook/connections/{connection_id}/query",
            json={"statement": "SELECT * FROM airline"},
            headers=WEB_HEADERS,
        )
        assert queried.status_code == 200, queried.text

        for path in (
            "/api/tunnels",
            f"/api/tunnels/{tunnel_id}",
            f"/api/tunnels/{tunnel_id}/status",
            f"/api/tunnels/{tunnel_id}/bastion-config",
            f"/api/tunnel-targets/{database_id}/access",
            "/api/targets",
            "/api/workbook/connections",
            f"/api/workbook/connections/{connection_id}",
            "/api/admin/mcp/tools",
        ):
            assert client.get(path).status_code == 200, path

        client.cookies.clear()
        mcp = Mcp(client, bearer)
        for name, arguments in (
            ("list_targets", None),
            ("list_connections", None),
            ("test_connection", {"connectionId": connection_id}),
            ("describe_connection", {"connectionId": connection_id}),
            (
                "query_connection",
                {"connectionId": connection_id, "statement": "SELECT 1"},
            ),
            ("probe_target", {"targetId": cluster_id}),
        ):
            mcp.ok(name, arguments)

    requests = [text.split("\n", 1)[0] for text in seen]
    for fragment in (
        "POST http://testserver.local/api/tunnels/check",
        "/hops/1/credential",
        "/credentials/read",
        "POST http://testserver.local/api/workbook/connections/test",
        f"PUT http://testserver.local/api/workbook/connections/{connection_id}",
        f"/api/workbook/connections/{connection_id}/query",
        "/bastion-config",
    ):
        assert any(fragment in line for line in requests), (fragment, requests)
    assert sum(line.endswith("/mcp") for line in requests) == 6
    leaks = [text for text in seen if MARK in text]
    assert leaks == []

    logged = [caplog.text]
    for record in caplog.records:
        logged.append(record.getMessage())
        if record.exc_text:
            logged.append(record.exc_text)
    assert not [line for line in logged if MARK in line or bearer in line]

    audit = rows("SELECT action, details_json FROM audit_events")
    assert {action for action, _ in audit} >= {
        "tunnel.create",
        "workbook.connection.create",
        "workbook.connection.query",
        "mcp.tool.call",
    }
    assert not [details for _, details in audit if MARK in details]

    scanned = 0
    for path in get_data_dir().rglob("*"):
        if path.is_file():
            data = path.read_bytes()
            scanned += 1
            assert MARK.encode() not in data, path
            assert bearer.encode() not in data, path
    assert scanned >= 1
