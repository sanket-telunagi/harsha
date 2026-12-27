import json
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import asyncssh
import pytest
import seed
from litestar.testing import TestClient

from server.api_studio import openapi
from server.app import create_app
from server.paths import get_data_dir

SECRET = "PLACEHOLDER_SECRET"
READ = "mcp.discover api.client"
WRITE = "mcp.discover api.client api.write"

SPEC = """
openapi: 3.0.3
info:
  title: Orders
servers:
  - url: http://127.0.0.1:{port}
paths:
  /orders/{{id}}:
    parameters:
      - $ref: '#/components/parameters/Id'
    get:
      summary: Get an order
      operationId: getOrder
      tags: [orders]
      x-pre-request: "pm.environment.set('seen', '1')"
      responses:
        200:
          description: The order
          content:
            application/json:
              schema:
                $ref: '#/components/schemas/Order'
  /health:
    get:
      summary: Health
      responses:
        200: {{description: ok}}
components:
  parameters:
    Id: {{name: id, in: path, required: true, schema: {{type: string}}}}
  schemas:
    Order: {{type: object, properties: {{id: {{type: string}}}}}}
"""


class _Echo(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:
        pass

    def do_GET(self) -> None:
        payload = json.dumps(
            {"path": self.path, "authorization": self.headers.get("authorization")}
        ).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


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


def _names(mcp: seed.Mcp) -> set[str]:
    return {tool["name"] for tool in mcp.tools()}


def test_tools_follow_token_scopes() -> None:
    owner = seed.person("mcp-api-scopes@test.local")
    with TestClient(app=create_app()) as client:
        read = _names(seed.Mcp(client, seed.token(owner, READ)))
        assert {"list_api_workspaces", "send_api_request", "list_api_history"} <= read
        assert not read & {
            "save_api_document",
            "set_api_variables",
            "clear_api_history",
        }
        assert not any(name.startswith("list_loadtest") for name in read)

        write = _names(seed.Mcp(client, seed.token(owner, WRITE)))
        assert {"create_api_workspace", "set_api_route", "share_api_workspace"} <= write

        loadtest = _names(
            seed.Mcp(client, seed.token(owner, "mcp.discover loadtest.read"))
        )
        assert loadtest == {
            "list_loadtest_runners",
            "list_loadtest_runs",
            "get_loadtest_run",
            "get_loadtest_metrics",
            "get_loadtest_project",
            "list_loadtest_projects",
            "get_loadtest_project_file",
            "get_loadtest_run_traces",
            "get_loadtest_run_extracted",
            "get_loadtest_extract_config",
            "get_loadtest_aggregate_report",
            "list_loadtest_environments",
            "list_loadtest_schedules",
        }

        denied = seed.Mcp(client, seed.token(owner, READ)).fails(
            "create_api_workspace", {"name": "Nope"}
        )
        assert denied["code"] == "auth.forbidden"


def test_workspace_requests_variables_and_history(echo: int) -> None:
    _dev_mode()
    owner = seed.person("mcp-api-owner@test.local")
    with TestClient(app=create_app()) as client:
        mcp = seed.Mcp(client, seed.token(owner, WRITE))
        created = mcp.ok(
            "create_api_workspace",
            {"name": "Orders", "documents": [{"source": SPEC.format(port=echo)}]},
        )
        workspace_id = created["workspace"]["id"]
        document = created["documents"][0]
        assert document["title"] == "Orders"
        assert document["operationCount"] == 2
        assert document["scriptedOperations"] == ["get /orders/{id}"]
        assert document["servers"] == [f"http://127.0.0.1:{echo}"]

        listed = mcp.ok("list_api_workspaces")["workspaces"]
        assert [w["id"] for w in listed] == [workspace_id]

        operations = mcp.ok(
            "list_api_operations", {"workspaceId": workspace_id, "search": "order"}
        )["operations"]
        assert [(o["key"], o["operationId"]) for o in operations] == [
            ("get /orders/{id}", "getOrder")
        ]
        described = mcp.ok(
            "describe_api_operation",
            {
                "workspaceId": workspace_id,
                "documentId": document["id"],
                "operationKey": "get /orders/{id}",
            },
        )
        assert described["method"] == "GET"
        assert "200" in described["operation"]["responses"]
        assert set(described["components"]) == {
            "#/components/parameters/Id",
            "#/components/schemas/Order",
        }
        assert described["scripts"]["preRequest"].startswith("pm.environment")

        environment = mcp.ok(
            "set_api_variables",
            {
                "workspaceId": workspace_id,
                "environmentName": "Local",
                "variables": [
                    {"key": "base", "value": f"http://127.0.0.1:{echo}"},
                    {"key": "token", "value": SECRET, "secret": True},
                ],
            },
        )["environment"]
        values = {
            v["key"]: (v["value"], v["hasValue"]) for v in environment["variables"]
        }
        assert values == {
            "base": (f"http://127.0.0.1:{echo}", True),
            "token": (None, True),
        }

        fetched = mcp.call("get_api_workspace", {"workspaceId": workspace_id})
        assert SECRET not in json.dumps(fetched)
        assert SECRET.encode() not in b"".join(
            bytes(row[0])
            for row in seed.rows("SELECT content_encrypted FROM api_workspaces")
        )

        sent = mcp.ok(
            "send_api_request",
            {
                "workspaceId": workspace_id,
                "environmentId": environment["id"],
                "url": "{{base}}/orders/7?x={{missing}}",
                "headers": [{"name": "Authorization", "value": "Bearer {{token}}"}],
                "operationKey": "get /orders/{id}",
            },
        )
        assert sent["status"] == 200
        assert sent["bodyEncoding"] == "text"
        echoed = json.loads(sent["body"])
        assert echoed["authorization"] == f"Bearer {SECRET}"
        assert echoed["path"].startswith("/orders/7")
        assert sent["unresolvedVariables"] == ["missing"]
        assert sent["historyId"]

        entries = mcp.ok(
            "list_api_history",
            {"workspaceId": workspace_id, "operationKey": "get /orders/{id}"},
        )["entries"]
        assert [e["id"] for e in entries] == [sent["historyId"]]
        entry = mcp.ok(
            "get_api_history_entry",
            {"workspaceId": workspace_id, "entryId": sent["historyId"]},
        )
        headers = {h["name"].lower(): h["value"] for h in entry["request"]["headers"]}
        assert headers["authorization"] == "[redacted]"

        settings = mcp.ok(
            "update_api_settings", {"workspaceId": workspace_id, "saveHistory": False}
        )["settings"]
        assert settings["saveHistory"] is False
        quiet = mcp.ok(
            "send_api_request",
            {"workspaceId": workspace_id, "url": f"http://127.0.0.1:{echo}/health"},
        )
        assert quiet["historyId"] is None

        assert (
            mcp.ok("clear_api_history", {"workspaceId": workspace_id})["removed"] == 1
        )

        replaced = mcp.ok(
            "save_api_document",
            {
                "workspaceId": workspace_id,
                "documentId": document["id"],
                "source": '{"openapi": "3.1.0", "info": {"title": "Orders v2"}, "paths": {}}',
            },
        )
        assert replaced["documents"][0]["title"] == "Orders v2"
        assert replaced["documents"][0]["scriptedOperations"] == ["get /orders/{id}"]
        bad = mcp.fails(
            "save_api_document", {"workspaceId": workspace_id, "source": "just: text"}
        )
        assert bad["code"] == "api_studio.invalid_request"
        removed = mcp.ok(
            "remove_api_document",
            {"workspaceId": workspace_id, "documentId": document["id"]},
        )
        assert removed["documents"] == []


def test_workspace_access_is_checked_per_user_and_team() -> None:
    owner = seed.person("mcp-api-share@test.local")
    member = seed.person("mcp-api-member@test.local", with_team=False)
    stranger = seed.person("mcp-api-stranger@test.local")
    assert owner.team_id is not None
    seed.member(owner.team_id, member.user_id)
    with TestClient(app=create_app()) as client:
        mine = seed.Mcp(client, seed.token(owner, WRITE))
        workspace_id = mine.ok("create_api_workspace", {"name": "Shared"})["workspace"][
            "id"
        ]

        theirs = seed.Mcp(client, seed.token(member, WRITE, team_id=owner.team_id))
        assert theirs.ok("list_api_workspaces")["workspaces"] == []
        hidden = theirs.fails("get_api_workspace", {"workspaceId": workspace_id})
        assert hidden["code"] == "api_studio.not_found"

        shared = mine.ok(
            "share_api_workspace", {"workspaceId": workspace_id, "teamAccess": "read"}
        )
        assert shared["workspace"]["teamAccess"] == "read"
        assert [
            w["access"] for w in theirs.ok("list_api_workspaces")["workspaces"]
        ] == ["read"]
        readonly = theirs.fails(
            "set_api_variables",
            {"workspaceId": workspace_id, "environmentName": "Mine", "variables": []},
        )
        assert readonly["code"] == "auth.forbidden"
        assert (
            theirs.fails(
                "share_api_workspace",
                {"workspaceId": workspace_id, "teamAccess": "write"},
            )["code"]
            == "auth.forbidden"
        )
        assert (
            theirs.ok("list_api_history", {"workspaceId": workspace_id})["entries"]
            == []
        )

        outsider = seed.Mcp(client, seed.token(stranger, WRITE))
        assert outsider.fails("list_api_history", {"workspaceId": workspace_id})[
            "code"
        ] == ("api_studio.not_found")


def test_tunnel_routes_need_tunnel_scopes() -> None:
    owner = seed.person("mcp-api-route@test.local")
    with TestClient(app=create_app()) as client:
        mcp = seed.Mcp(client, seed.token(owner, WRITE))
        workspace_id = mcp.ok("create_api_workspace", {"name": "Routed"})["workspace"][
            "id"
        ]
        routes = mcp.ok(
            "set_api_route",
            {
                "workspaceId": workspace_id,
                "origin": "https://API.internal:443/v1",
                "targetId": "target-1",
            },
        )["routes"]
        assert routes == [{"origin": "https://api.internal", "targetId": "target-1"}]
        blocked = mcp.fails(
            "send_api_request",
            {"workspaceId": workspace_id, "url": "https://api.internal/orders"},
        )
        assert blocked["code"] == "auth.forbidden"
        cleared = mcp.ok(
            "set_api_route",
            {"workspaceId": workspace_id, "origin": "https://api.internal"},
        )
        assert cleared["routes"] == []


def test_loadtest_tools_read_what_the_user_may_see() -> None:
    admin = seed.person("mcp-lt-admin@test.local", platform_role="admin")
    member = seed.person("mcp-lt-member@test.local")
    host_key = asyncssh.generate_private_key("ssh-ed25519").export_public_key().decode()
    with TestClient(app=create_app()) as client:
        seed.sign_in(client, admin)
        created = client.post(
            "/api/loadtest/runners",
            json={
                "name": "Managers only",
                "connection": "direct",
                "host": "10.0.0.9",
                "username": "k6",
                "authMethod": "password",
                "password": "PLACEHOLDER_VALUE",
                "hostKey": host_key,
                "runPolicy": "managers",
            },
            headers=seed.WEB_HEADERS,
        )
        assert created.status_code == 201, created.text
        client.cookies.clear()

        scopes = "mcp.discover loadtest.read"
        as_admin = seed.Mcp(client, seed.token(admin, scopes))
        runners = as_admin.ok("list_loadtest_runners")["runners"]
        assert [(r["name"], r["canManage"]) for r in runners] == [
            ("Managers only", True)
        ]
        assert "PLACEHOLDER_VALUE" not in json.dumps(runners)
        assert as_admin.ok("list_loadtest_runs") == {"runs": []}
        assert as_admin.fails("get_loadtest_run", {"runId": "missing"})["code"] == (
            "loadtest.not_found"
        )
        assert as_admin.fails("get_loadtest_metrics", {"runId": "missing"})["code"] == (
            "loadtest.not_found"
        )

        as_member = seed.Mcp(client, seed.token(member, scopes))
        assert as_member.ok("list_loadtest_runners") == {"runners": []}


def test_yaml_sources_are_bounded() -> None:
    anchors = "\n".join(f"a{i}: &a{i} [1]" for i in range(120))
    aliases = "\n".join(f"b{i}: *a{i}" for i in range(120))
    with pytest.raises(ValueError, match="aliases"):
        openapi.parse_source(f"{anchors}\n{aliases}\n")
    with pytest.raises(ValueError, match="JSON or YAML object"):
        openapi.parse_source("- a list")
    parsed = openapi.parse_source(
        "openapi: 3.0.0\npaths: {}\nwhen: 2024-01-01\n200: ok\n"
    )
    assert parsed["when"] == "2024-01-01" and parsed["200"] == "ok"
