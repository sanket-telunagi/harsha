"""Streamable HTTP, version negotiation, session, CORS, and schema tests for /mcp."""

from __future__ import annotations

import json
from typing import Any

from litestar.testing import TestClient
from seed import ALL_SCOPES, person, token

from server.app import create_app
from server.mcp.spec import (
    PARSE_ERROR,
    PROTOCOL_HEADER,
    PROTOCOL_VERSION,
    SESSION_HEADER,
    SESSION_NOT_FOUND,
    SUPPORTED_VERSIONS,
)
from server.mcp.tools import TOOLS
from server.paths import get_data_dir


def _collect_refs(node: Any) -> list[str]:
    refs: list[str] = []
    if isinstance(node, dict):
        if "$ref" in node and isinstance(node["$ref"], str):
            refs.append(node["$ref"])
        for val in node.values():
            refs.extend(_collect_refs(val))
    elif isinstance(node, list):
        for item in node:
            refs.extend(_collect_refs(item))
    return refs


def test_all_mcp_tool_schemas_are_self_contained() -> None:
    mcp_tools = [tool for tool in TOOLS if not tool.script_only]
    assert mcp_tools
    for tool in mcp_tools:
        schema = tool.input_schema()
        assert schema["type"] == "object", tool.name
        assert schema["additionalProperties"] is False, tool.name
        assert "title" not in schema, tool.name
        defs = schema.get("$defs", {})
        for ref in _collect_refs(schema):
            assert ref.startswith("#/$defs/"), (tool.name, ref)
            target = ref.removeprefix("#/$defs/")
            assert target in defs, f"{tool.name} has dangling $ref {ref}"

    for name in (
        "create_api_workspace",
        "send_api_request",
        "create_api_client_request",
    ):
        tool = next(item for item in TOOLS if item.name == name)
        schema = tool.input_schema()
        assert "$defs" not in schema, name
        assert _collect_refs(schema) == [], name

    # Recursive custom-tool layout trees keep only the self-referencing definition.
    for name in ("create_custom_tool", "update_custom_tool"):
        tool = next(item for item in TOOLS if item.name == name)
        schema = tool.input_schema()
        assert list(schema.get("$defs", {}).keys()) == ["ContainerInstanceNode"], name


def test_protocol_version_negotiation_and_session_lifecycle() -> None:
    ada = person("cursor-session@mcp.test")
    eve = person("cursor-other@mcp.test")
    with TestClient(app=create_app()) as client:
        ada_token = token(ada, ALL_SCOPES)
        eve_token = token(eve, ALL_SCOPES)
        ada_headers = {"authorization": f"Bearer {ada_token}"}
        eve_headers = {"authorization": f"Bearer {eve_token}"}

        # Every supported version is echoed back verbatim.
        for version in sorted(SUPPORTED_VERSIONS):
            resp = client.post(
                "/mcp",
                headers=ada_headers,
                json={
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "initialize",
                    "params": {
                        "protocolVersion": version,
                        "capabilities": {},
                        "clientInfo": {"name": "cursor", "version": "1.0.0"},
                    },
                },
            )
            assert resp.status_code == 200, resp.text
            assert resp.json()["result"]["protocolVersion"] == version
            assert resp.headers[PROTOCOL_HEADER] == version
            assert resp.headers.get(SESSION_HEADER)

        # Newer/unknown client protocolVersion negotiates down cleanly instead of failing.
        future = client.post(
            "/mcp",
            headers=ada_headers,
            json={
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": "2026-07-28",
                    "capabilities": {},
                    "clientInfo": {"name": "cursor", "version": "2.0.0"},
                },
            },
        )
        assert future.status_code == 200, future.text
        assert future.json()["result"]["protocolVersion"] == PROTOCOL_VERSION
        session_id = future.headers[SESSION_HEADER]
        assert session_id and all(33 <= ord(ch) <= 126 for ch in session_id)

        session_headers = {
            **ada_headers,
            SESSION_HEADER: session_id,
            PROTOCOL_HEADER: "2026-07-28",
        }

        # notifications/initialized returns 202 with no body.
        inited = client.post(
            "/mcp",
            headers=session_headers,
            json={"jsonrpc": "2.0", "method": "notifications/initialized"},
        )
        assert inited.status_code == 202
        assert inited.content == b""

        # Subsequent request with valid session works.
        ping = client.post(
            "/mcp",
            headers=session_headers,
            json={"jsonrpc": "2.0", "id": 2, "method": "ping"},
        )
        assert ping.status_code == 200
        assert ping.json()["result"] == {}
        assert ping.headers[SESSION_HEADER] == session_id

        # Foreign token cannot hijack Ada's session.
        hijack = client.post(
            "/mcp",
            headers={**eve_headers, SESSION_HEADER: session_id},
            json={"jsonrpc": "2.0", "id": 3, "method": "ping"},
        )
        assert hijack.status_code == 404
        assert hijack.json()["error"]["code"] == SESSION_NOT_FOUND

        # Non-string protocolVersion returns invalid params.
        bad_ver = client.post(
            "/mcp",
            headers=ada_headers,
            json={
                "jsonrpc": "2.0",
                "id": 4,
                "method": "initialize",
                "params": {"protocolVersion": 123},
            },
        )
        assert bad_ver.status_code == 200
        assert bad_ver.json()["error"]["code"] == -32602

        # DELETE without session id returns 400; with session id closes it (204).
        assert client.delete("/mcp", headers=ada_headers).status_code == 400
        assert (
            client.delete(
                "/mcp", headers={**eve_headers, SESSION_HEADER: session_id}
            ).status_code
            == 404
        )
        closed = client.delete("/mcp", headers=session_headers)
        assert closed.status_code == 204
        after_close = client.post(
            "/mcp",
            headers=session_headers,
            json={"jsonrpc": "2.0", "id": 5, "method": "ping"},
        )
        assert after_close.status_code == 404


def test_remote_proxy_origin_cors_auth_and_trailing_slash() -> None:
    ada = person("cursor-remote@mcp.test")
    with TestClient(app=create_app()) as client:
        secret = token(ada, ALL_SCOPES)
        # Missing token returns 401 with WWW-Authenticate challenge.
        unauth = client.post(
            "/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "ping"}
        )
        assert unauth.status_code == 401
        assert "Bearer" in unauth.headers.get("www-authenticate", "")

        # Invalid bearer token returns 401 with WWW-Authenticate challenge.
        bad_auth = client.post(
            "/mcp",
            headers={"authorization": "Bearer not-valid"},
            json={"jsonrpc": "2.0", "id": 1, "method": "ping"},
        )
        assert bad_auth.status_code == 401
        assert "Bearer" in bad_auth.headers.get("www-authenticate", "")

        # Remote / reverse-proxied Cursor request (no Origin header, extra whitespace) works.
        proxied = client.post(
            "/mcp/",
            headers={
                "authorization": f"Bearer   {secret}  ",
                "host": "harsha.internal.corp:8787",
                "x-forwarded-for": "10.20.30.40",
            },
            json={"jsonrpc": "2.0", "id": 1, "method": "ping"},
        )
        assert proxied.status_code == 200, proxied.text
        assert proxied.json()["result"] == {}

        # Disallowed browser Origins are rejected (DNS rebinding guard).
        evil = client.post(
            "/mcp",
            headers={
                "authorization": f"Bearer {secret}",
                "origin": "https://evil.example",
            },
            json={"jsonrpc": "2.0", "id": 1, "method": "ping"},
        )
        assert evil.status_code == 403

        null_origin = client.post(
            "/mcp",
            headers={"authorization": f"Bearer {secret}", "origin": "null"},
            json={"jsonrpc": "2.0", "id": 1, "method": "ping"},
        )
        assert null_origin.status_code == 403

        # OPTIONS preflight allows MCP headers for valid origins and rejects evil ones.
        preflight = client.options("/mcp", headers={"origin": "http://127.0.0.1:5173"})
        assert preflight.status_code == 204
        assert "Mcp-Session-Id" in preflight.headers["access-control-allow-headers"]
        assert "MCP-Protocol-Version" in preflight.headers["access-control-expose-headers"]
        assert (
            client.options("/mcp/", headers={"origin": "https://evil.example"}).status_code
            == 403
        )


def test_parse_errors_batches_accept_headers_and_sse_get() -> None:
    ada = person("cursor-http@mcp.test")
    with TestClient(app=create_app()) as client:
        headers = {"authorization": f"Bearer {token(ada, ALL_SCOPES)}"}

        # Malformed JSON returns JSON-RPC -32700 Parse error.
        bad_json = client.post(
            "/mcp",
            headers={**headers, "content-type": "application/json"},
            content=b"{not json",
        )
        assert bad_json.status_code == 400
        assert bad_json.json()["error"]["code"] == PARSE_ERROR

        # Invalid MCP-Protocol-Version header is rejected cleanly.
        bad_header = client.post(
            "/mcp",
            headers={**headers, PROTOCOL_HEADER: "bogus"},
            json={"jsonrpc": "2.0", "id": 1, "method": "ping"},
        )
        assert bad_header.status_code == 400

        # Empty batch returns -32600; mixed batch returns responses and issues session id.
        empty_batch = client.post("/mcp", headers=headers, json=[])
        assert empty_batch.status_code == 200
        assert empty_batch.json()["error"]["code"] == -32600

        batch = client.post(
            "/mcp",
            headers=headers,
            json=[
                {
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "initialize",
                    "params": {"protocolVersion": "2025-03-26"},
                },
                {"jsonrpc": "2.0", "method": "notifications/initialized"},
                {"jsonrpc": "2.0", "id": 2, "method": "ping"},
            ],
        )
        assert batch.status_code == 200
        assert batch.headers.get(SESSION_HEADER)
        replies = batch.json()
        assert [item["id"] for item in replies] == [1, 2]

        # Notification-only batch returns 202 empty body.
        notify_batch = client.post(
            "/mcp",
            headers=headers,
            json=[{"jsonrpc": "2.0", "method": "notifications/initialized"}],
        )
        assert notify_batch.status_code == 202
        assert notify_batch.content == b""

        # Accept: text/event-stream returns a single SSE message event.
        sse_post = client.post(
            "/mcp",
            headers={**headers, "accept": "text/event-stream"},
            json={"jsonrpc": "2.0", "id": 9, "method": "ping"},
        )
        assert sse_post.status_code == 200
        assert sse_post.headers["content-type"].startswith("text/event-stream")
        lines = [line for line in sse_post.text.splitlines() if line]
        assert lines[0] == "event: message"
        assert json.loads(lines[1].removeprefix("data: "))["id"] == 9

        # Unsupported Accept returns 406 on both POST and GET.
        assert (
            client.post(
                "/mcp",
                headers={**headers, "accept": "text/xml"},
                json={"jsonrpc": "2.0", "id": 1, "method": "ping"},
            ).status_code
            == 406
        )
        assert (
            client.get("/mcp", headers={**headers, "accept": "application/json"}).status_code
            == 406
        )
        assert client.get("/mcp").status_code == 401
        assert (
            client.get("/mcp", headers={**headers, SESSION_HEADER: "missing"}).status_code
            == 404
        )


def test_mcp_allow_remote_false_restores_loopback_guard() -> None:
    data_dir = get_data_dir()
    data_dir.mkdir(parents=True, exist_ok=True)
    config_path = data_dir / "tester.toml"
    previous = config_path.read_text(encoding="utf-8") if config_path.exists() else None
    config_path.write_text("mcp_allow_remote = false\n", encoding="utf-8")
    try:
        ada = person("cursor-local-only@mcp.test")
        with TestClient(app=create_app()) as client:
            headers = {
                "authorization": f"Bearer {token(ada, ALL_SCOPES)}",
                "x-forwarded-for": "10.0.0.5",
            }
            blocked = client.post(
                "/mcp",
                headers=headers,
                json={"jsonrpc": "2.0", "id": 1, "method": "ping"},
            )
            assert blocked.status_code == 403
            assert blocked.json()["error"]["code"] == "setup.loopback_only"
    finally:
        if previous is None:
            config_path.unlink(missing_ok=True)
        else:
            config_path.write_text(previous, encoding="utf-8")
