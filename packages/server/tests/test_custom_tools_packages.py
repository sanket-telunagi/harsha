"""Tool packages, MCP export of custom tool actions, and the platform tools for scripts.

Verifies:
- In-tree `tools/*/tool.json` packages validate, list in the catalog, and install with provenance.
- Imported manifests are checked (unknown keys, action specs); export never leaks stored values.
- Actions marked `mcp` appear on `/mcp` only with `tools.execute` and while the admin allows it.
- `tools.run_tool` needs `tools.execute` and stops at the nesting limit.
- Tool storage is per tool and per user, and the storage tools are not reachable on `/mcp`.
- Run parameters from a reader cannot replace the owner's saved values.
- `send_mail` only reaches members of the caller's team.
"""

from __future__ import annotations

import argparse
from email.message import EmailMessage
from pathlib import Path
from typing import Any

import pytest
import seed
from litestar.testing import TestClient
from test_custom_tools import (
    CUSTOM_TOOLS_BASE,
    WEB_HEADERS,
    _as,
    _seed_custom_tools_test_env,
)

from server.app import create_app
from server.cli import tools_cmd
from server.custom_tools import packages
from server.custom_tools.service import mcp_name
from server.paths import get_data_dir, get_tools_dir

REFERENCE_PACKAGES = {
    "time-converter",
    "sample-health-monitor",
    "k8s-log-viewer",
    "kafka-rest-console",
    "team-mailer",
}

MCP_SCRIPT = """
async def echo(ctx):
    return {"said": ctx.inputs.get("text"), "region": ctx.inputs.get("region")}

async def hidden(ctx):
    return {"hidden": True}
"""


def _manifest(**overrides: Any) -> dict[str, Any]:
    manifest: dict[str, Any] = {
        "id": "probe-tool",
        "version": "1.2.0",
        "name": "Probe Tool",
        "variables": {
            "region": {"type": "string", "defaultValue": "eu"},
            "token": {"type": "secret"},
        },
        "backendScript": {
            "runtime": "python",
            "code": MCP_SCRIPT,
            "actions": [
                {
                    "name": "echo",
                    "description": "Echo the text back.",
                    "inputSchema": {
                        "type": "object",
                        "properties": {"text": {"type": "string"}},
                        "required": ["text"],
                        "additionalProperties": False,
                    },
                    "mcp": True,
                }
            ],
        },
    }
    manifest.update(overrides)
    return manifest


def _import(client: TestClient[Any], manifest: dict[str, Any], **values: Any) -> Any:
    return client.post(
        f"{CUSTOM_TOOLS_BASE}/import",
        headers=WEB_HEADERS,
        json={"manifest": manifest, "variableValues": values},
    )


def _create(client: TestClient[Any], code: str, scopes: list[str] | None = None) -> str:
    res = client.post(
        CUSTOM_TOOLS_BASE,
        headers=WEB_HEADERS,
        json={
            "name": "Script Probe",
            "backendScript": {
                "runtime": "python",
                "code": code,
                "scopes": scopes or [],
            },
        },
    )
    assert res.status_code == 201, res.text
    return res.json()["id"]


def _execute(
    client: TestClient[Any], tool_id: str, action: str = "run", **params: Any
) -> Any:
    res = client.post(
        f"{CUSTOM_TOOLS_BASE}/{tool_id}/execute",
        headers=WEB_HEADERS,
        json={"action": action, "parameters": params},
    )
    assert res.status_code in (200, 201), res.text
    return res.json()


# --- Packages ---------------------------------------------------------------


def test_reference_packages_validate_with_the_cli(tmp_path: Path, capsys: Any) -> None:
    assert set(packages.discover()) >= REFERENCE_PACKAGES
    ok = tools_cmd(
        argparse.Namespace(tools_command="validate", paths=[get_tools_dir()])
    )
    assert ok == 0, capsys.readouterr().out

    bad = tmp_path / "tool.json"
    bad.write_text('{"id": "Bad Id", "name": "x", "surprise": 1}', encoding="utf-8")
    assert tools_cmd(argparse.Namespace(tools_command="validate", paths=[bad])) == 1
    assert "FAIL" in capsys.readouterr().out


def test_catalog_install_records_provenance() -> None:
    sessions = _seed_custom_tools_test_env()
    with TestClient(app=create_app()) as client:
        _as(client, sessions, "alice")
        catalog = client.get(f"{CUSTOM_TOOLS_BASE}/catalog", headers=WEB_HEADERS)
        assert catalog.status_code == 200, catalog.text
        by_id = {p["id"]: p for p in catalog.json()}
        assert set(by_id) >= REFERENCE_PACKAGES
        assert by_id["k8s-log-viewer"]["scopes"] == ["api.client"]
        assert set(by_id["k8s-log-viewer"]["mcpActions"]) == {"list_pods", "tail_logs"}

        installed = client.post(
            f"{CUSTOM_TOOLS_BASE}/catalog/k8s-log-viewer/install", headers=WEB_HEADERS
        )
        assert installed.status_code == 201, installed.text
        detail = client.get(
            f"{CUSTOM_TOOLS_BASE}/{installed.json()['id']}", headers=WEB_HEADERS
        ).json()
        assert detail["packageId"] == "k8s-log-viewer"
        assert detail["packageVersion"] == "1.0.0"
        assert detail["visibility"] == "private"
        assert {"list_pods", "tail_logs", "run"} <= set(detail["actions"])

        missing = client.post(
            f"{CUSTOM_TOOLS_BASE}/catalog/no-such-package/install", headers=WEB_HEADERS
        )
        assert missing.status_code == 404
        assert missing.json()["error"]["code"] == "custom_tools.package_not_found"


def test_import_checks_manifest_and_action_specs() -> None:
    sessions = _seed_custom_tools_test_env()
    with TestClient(app=create_app()) as client:
        _as(client, sessions, "alice")

        unknown_key = _import(client, _manifest(surprise=True))
        assert unknown_key.status_code == 400

        bad_spec = _manifest()
        bad_spec["backendScript"]["actions"][0]["name"] = "not_defined"
        res = _import(client, bad_spec)
        assert res.status_code == 400
        assert res.json()["error"]["code"] == "custom_tools.invalid_script"

        no_description = _manifest()
        del no_description["backendScript"]["actions"][0]["description"]
        res = _import(client, no_description)
        assert res.status_code == 400
        assert res.json()["error"]["code"] == "custom_tools.invalid_script"

        bad_scope = _manifest()
        bad_scope["backendScript"]["scopes"] = ["root.everything"]
        res = _import(client, bad_scope)
        assert res.status_code == 400
        assert res.json()["error"]["code"] == "custom_tools.invalid_scope"


def test_export_round_trips_without_stored_values() -> None:
    sessions = _seed_custom_tools_test_env()
    with TestClient(app=create_app()) as client:
        _as(client, sessions, "alice")
        created = _import(client, _manifest(), region="us", token="s3cr3t")
        assert created.status_code == 201, created.text
        tool_id = created.json()["id"]

        exported = client.get(
            f"{CUSTOM_TOOLS_BASE}/{tool_id}/export", headers=WEB_HEADERS
        )
        assert exported.status_code == 200, exported.text
        manifest = exported.json()
        assert manifest["id"] == "probe-tool"
        assert manifest["version"] == "1.2.0"
        assert "s3cr3t" not in exported.text
        assert "variableValues" not in manifest
        assert manifest["backendScript"]["actions"][0]["mcp"] is True

        again = _import(client, manifest)
        assert again.status_code == 201, again.text
        assert again.json()["id"] != tool_id

        client.post(
            f"{CUSTOM_TOOLS_BASE}/{tool_id}/shares",
            headers=WEB_HEADERS,
            json={"userId": "bob", "permission": "read"},
        )
        _as(client, sessions, "bob")
        denied = client.get(
            f"{CUSTOM_TOOLS_BASE}/{tool_id}/export", headers=WEB_HEADERS
        )
        assert denied.status_code == 403


def test_reader_parameters_cannot_replace_saved_values() -> None:
    sessions = _seed_custom_tools_test_env()
    with TestClient(app=create_app()) as client:
        _as(client, sessions, "alice")
        tool_id = _import(client, _manifest(), region="us").json()["id"]
        own = _execute(client, tool_id, "echo", text="hi", region="ap")
        assert own["result"] == {"said": "hi", "region": "ap"}

        client.post(
            f"{CUSTOM_TOOLS_BASE}/{tool_id}/shares",
            headers=WEB_HEADERS,
            json={"userId": "bob", "permission": "read"},
        )
        _as(client, sessions, "bob")
        reader = _execute(client, tool_id, "echo", text="hi", region="attacker.example")
        assert reader["result"] == {"said": "hi", "region": "us"}


# --- MCP export -------------------------------------------------------------


def test_mcp_export_needs_scope_and_admin_permission() -> None:
    owner = seed.person("ct-mcp@test.local")
    with TestClient(app=create_app()) as client:
        seed.sign_in(client, owner)
        tool_id = _import(client, _manifest(), region="us").json()["id"]
        name = mcp_name(tool_id, "echo")

        exports = client.get(
            f"{CUSTOM_TOOLS_BASE}/mcp-exports", headers=WEB_HEADERS
        ).json()
        assert [e["name"] for e in exports] == [name]

        agent = seed.Mcp(client, seed.token(owner, "mcp.discover tools.execute"))
        listed = {t["name"]: t for t in agent.tools()}
        assert name in listed
        assert mcp_name(tool_id, "hidden") not in listed
        assert listed[name]["inputSchema"]["required"] == ["text"]
        assert not any(n.startswith("tool_storage_") for n in listed)

        assert agent.ok(name, {"text": "hello"})["result"] == {
            "said": "hello",
            "region": "us",
        }
        bad = agent.call(name, {"text": "x", "region": "elsewhere"})
        assert "rpcError" in bad or bad.get("isError") is True

        without = seed.Mcp(client, seed.token(owner, "mcp.discover"))
        assert name not in {t["name"] for t in without.tools()}
        assert "rpcError" in without.call(name, {"text": "x"})

        seed.execute(
            "UPDATE platform_settings SET value = 'false' WHERE key = 'allow_custom_tool_mcp'"
        )
        assert name not in {t["name"] for t in agent.tools()}
        assert "rpcError" in agent.call(name, {"text": "x"})


def test_storage_tools_are_script_only() -> None:
    owner = seed.person("ct-storage-mcp@test.local")
    with TestClient(app=create_app()) as client:
        agent = seed.Mcp(client, seed.token(owner, "mcp.discover auth.me"))
        assert "rpcError" in agent.call("tool_storage_get", {"key": "x"})


# --- Platform tools for scripts ---------------------------------------------

STORAGE_SCRIPT = """
async def put(ctx):
    return await tools.tool_storage_put(key="note", value={"by": ctx.actor.user_id})

async def get(ctx):
    return await tools.tool_storage_get(key="note")

async def keys(ctx):
    return await tools.tool_storage_list(prefix="no")
"""


def test_tool_storage_is_per_tool_and_user() -> None:
    sessions = _seed_custom_tools_test_env()
    with TestClient(app=create_app()) as client:
        _as(client, sessions, "alice")
        tool_id = _create(client, STORAGE_SCRIPT)
        other_tool = _create(client, STORAGE_SCRIPT)

        assert _execute(client, tool_id, "put")["success"] is True
        got = _execute(client, tool_id, "get")["result"]
        assert got == {"key": "note", "value": {"by": "alice"}, "found": True}
        assert [
            k["key"] for k in _execute(client, tool_id, "keys")["result"]["keys"]
        ] == ["note"]
        assert _execute(client, other_tool, "get")["result"]["found"] is False

        client.post(
            f"{CUSTOM_TOOLS_BASE}/{tool_id}/shares",
            headers=WEB_HEADERS,
            json={"userId": "bob", "permission": "read"},
        )
        _as(client, sessions, "bob")
        assert _execute(client, tool_id, "get")["result"]["found"] is False


RUN_TOOL_SCRIPT = """
async def run(ctx):
    return await tools.run_tool(ctx.inputs["target"], "leaf")

async def leaf(ctx):
    return {"leaf": True}

async def recurse(ctx):
    return await tools.run_tool(ctx.tool_id, "recurse")
"""


def test_run_tool_needs_scope_and_stops_at_depth_limit() -> None:
    sessions = _seed_custom_tools_test_env()
    with TestClient(app=create_app()) as client:
        _as(client, sessions, "alice")
        leaf = _create(client, RUN_TOOL_SCRIPT)
        caller = _create(client, RUN_TOOL_SCRIPT, scopes=["tools.execute"])

        nested = _execute(client, caller, target=leaf)
        assert nested["success"] is True, nested
        assert nested["result"] == {"leaf": True}

        undeclared = _execute(client, leaf, target=leaf)
        assert undeclared["success"] is False
        assert "tools.execute" in undeclared["error"]

        looped = _execute(client, caller, "recurse")
        assert looped["success"] is False
        assert "nest at most" in looped["error"]


MAIL_SCRIPT = """
async def run(ctx):
    return await tools.send_mail(to=ctx.inputs["to"], subject="Hi", body="Hello")
"""


class _FakeSmtp:
    sent: list[EmailMessage] = []

    def __init__(self, host: str, port: int, timeout: float) -> None:
        self.host = host

    def __enter__(self) -> _FakeSmtp:
        return self

    def __exit__(self, *exc: object) -> None:
        return None

    def starttls(self) -> None:
        return None

    def login(self, user: str, password: str) -> None:
        return None

    def send_message(self, msg: EmailMessage) -> None:
        _FakeSmtp.sent.append(msg)


def test_send_mail_only_reaches_teammates(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("server.mcp.custom_tool_tools.smtplib.SMTP", _FakeSmtp)
    _FakeSmtp.sent = []
    sessions = _seed_custom_tools_test_env()
    with TestClient(app=create_app()) as client:
        _as(client, sessions, "alice")
        tool_id = _create(client, MAIL_SCRIPT, scopes=["mail.send"])
        unconfigured = _execute(client, tool_id, to=["bob@example.com"])
        assert unconfigured["success"] is False
        assert "mail.unavailable" in unconfigured["error"]

    data_dir = get_data_dir()
    data_dir.mkdir(parents=True, exist_ok=True)
    (data_dir / "tester.toml").write_text(
        '[mail]\nhost = "smtp.test"\nsender = "tester@test"\n', encoding="utf-8"
    )
    with TestClient(app=create_app()) as client:
        _as(client, sessions, "alice")
        sent = _execute(client, tool_id, to=["Bob@example.com"])
        assert sent["success"] is True, sent
        assert sent["result"]["recipients"] == ["bob@example.com"]
        assert _FakeSmtp.sent[-1]["Reply-To"] == "alice@example.com"

        outsider = _execute(client, tool_id, to=["dan@example.com"])
        assert outsider["success"] is False
        assert "mail.recipient_forbidden" in outsider["error"]

        undeclared = _create(client, MAIL_SCRIPT)
        denied = _execute(client, undeclared, to=["bob@example.com"])
        assert denied["success"] is False
        assert "auth.forbidden" in denied["error"]
        assert len(_FakeSmtp.sent) == 1
