"""Custom tool execution: named actions, script scopes, run inputs, and scheduling.

Verifies:
- `execute` calls the named top-level function; unknown actions are a 400.
- A script reaches only the scopes it declares; unknown declared scopes are a 400.
- Run inputs are defaults, then stored values, then call parameters, in `ctx.inputs`.
- Editors see non-secret values only; saving values keeps those not sent.
- The `tools` helper calls platform tools and validates arguments.
- A cron run executes as the job's creator through the same path.
"""

from __future__ import annotations

import time
from typing import Any

import msgspec
from litestar.testing import TestClient
from test_custom_tools import (
    CUSTOM_TOOLS_BASE,
    WEB_HEADERS,
    _as,
    _seed_custom_tools_test_env,
)

from server.app import create_app
from server.scheduler.executors.custom_tool import CustomToolExecutor
from server.scheduler.repository import ScheduledJobRow

SCRIPT = """
async def run(ctx):
    return {"action": "run", "inputs": ctx.inputs}

async def poll(ctx):
    return {"action": "poll", "region": ctx.inputs.get("region")}

async def databases(ctx):
    return await tools.list_databases()

async def profile(ctx):
    me = await tools.whoami()
    return {"email": me["user"]["email"], "names": [t["name"] for t in tools.available()]}

async def bad_arguments(ctx):
    return await tools.whoami(unexpected=1)

def _private_helper():
    return 1
"""


def _create(client: TestClient[Any], **script: Any) -> str:
    res = client.post(
        CUSTOM_TOOLS_BASE,
        headers=WEB_HEADERS,
        json={
            "name": "Execution Probe",
            "visibility": "private",
            "variables": {
                "region": {"type": "string", "defaultValue": "eu"},
                "limit": {"type": "number", "defaultValue": 10},
                "token": {"type": "secret"},
            },
            "variableValues": {"region": "us", "token": "s3cr3t-value"},
            "backendScript": {"runtime": "python", "code": SCRIPT, **script},
        },
    )
    assert res.status_code == 201, res.text
    return res.json()["id"]


def _execute(
    client: TestClient[Any], tool_id: str, action: str, **parameters: Any
) -> Any:
    return client.post(
        f"{CUSTOM_TOOLS_BASE}/{tool_id}/execute",
        headers=WEB_HEADERS,
        json={"action": action, "parameters": parameters},
    )


def test_named_actions_and_unknown_action():
    sessions = _seed_custom_tools_test_env()
    with TestClient(app=create_app()) as client:
        _as(client, sessions, "alice")
        tool_id = _create(client)

        detail = client.get(
            f"{CUSTOM_TOOLS_BASE}/{tool_id}", headers=WEB_HEADERS
        ).json()
        assert detail["actions"] == [
            "run",
            "poll",
            "databases",
            "profile",
            "bad_arguments",
        ]

        polled = _execute(client, tool_id, "poll").json()
        assert polled["success"] is True
        assert polled["result"] == {"action": "poll", "region": "us"}

        missing = _execute(client, tool_id, "drop_everything")
        assert missing.status_code == 400
        assert missing.json()["error"]["code"] == "custom_tools.unknown_action"

        private = _execute(client, tool_id, "_private_helper")
        assert private.status_code == 400


def test_run_inputs_layering_and_secret_handling():
    sessions = _seed_custom_tools_test_env()
    with TestClient(app=create_app()) as client:
        _as(client, sessions, "alice")
        tool_id = _create(client)

        detail = client.get(
            f"{CUSTOM_TOOLS_BASE}/{tool_id}", headers=WEB_HEADERS
        ).json()
        assert detail["variableValues"] == {"region": "us"}
        assert detail["configuredSecrets"] == ["token"]

        inputs = _execute(client, tool_id, "run", limit=5).json()["result"]["inputs"]
        assert inputs == {"region": "us", "limit": 5, "token": "s3cr3t-value"}

        # Saving without the secret keeps it; null removes a value.
        patched = client.patch(
            f"{CUSTOM_TOOLS_BASE}/{tool_id}",
            headers=WEB_HEADERS,
            json={"variableValues": {"region": None}},
        )
        assert patched.status_code == 200
        inputs = _execute(client, tool_id, "run").json()["result"]["inputs"]
        assert inputs == {"region": "eu", "limit": 10, "token": "s3cr3t-value"}

        # A reader with a share sees no stored values at all.
        share = client.post(
            f"{CUSTOM_TOOLS_BASE}/{tool_id}/shares",
            headers=WEB_HEADERS,
            json={"userId": "bob", "permission": "read"},
        )
        assert share.status_code == 201, share.text
        _as(client, sessions, "bob")
        bob_view = client.get(
            f"{CUSTOM_TOOLS_BASE}/{tool_id}", headers=WEB_HEADERS
        ).json()
        assert bob_view["variableValues"] == {}
        assert bob_view["configuredSecrets"] == []


def test_canvas_save_payload_is_accepted():
    """The canvas builder's save request shape round-trips the script and scopes."""
    sessions = _seed_custom_tools_test_env()
    with TestClient(app=create_app()) as client:
        _as(client, sessions, "alice")
        tool_id = _create(client)
        script = {
            "runtime": "python",
            "executionTarget": "server_sandboxed",
            "code": SCRIPT,
            "timeoutSeconds": 10,
            "scopes": ["workbook.private"],
        }
        res = client.patch(
            f"{CUSTOM_TOOLS_BASE}/{tool_id}",
            headers=WEB_HEADERS,
            json={
                "layout": {"id": "root", "type": "container", "containerType": "stack"},
                "backendScript": script,
                "variables": {"region": {"type": "string"}},
                "variableValues": {"region": "ap"},
                "gridColSpan": 2,
                "gridRowSpan": 2,
                "defaultLaunchMode": "glance",
            },
        )
        assert res.status_code == 200, res.text
        assert res.json()["backendScript"]["scopes"] == ["workbook.private"]


def test_script_scopes_limit_platform_tools():
    sessions = _seed_custom_tools_test_env()
    with TestClient(app=create_app()) as client:
        _as(client, sessions, "alice")

        undeclared = _create(client)
        res = _execute(client, undeclared, "databases").json()
        assert res["success"] is False
        assert "auth.forbidden" in res["error"]

        declared = _create(client, scopes=["workbook.private"])
        res = _execute(client, declared, "databases").json()
        assert res["success"] is True, res

        invalid = client.post(
            CUSTOM_TOOLS_BASE,
            headers=WEB_HEADERS,
            json={
                "name": "Bad Scopes",
                "backendScript": {"code": SCRIPT, "scopes": ["root.everything"]},
            },
        )
        assert invalid.status_code == 400
        assert invalid.json()["error"]["code"] == "custom_tools.invalid_scope"


def test_tools_helper_and_argument_validation():
    sessions = _seed_custom_tools_test_env()
    with TestClient(app=create_app()) as client:
        _as(client, sessions, "alice")
        tool_id = _create(client)

        profile = _execute(client, tool_id, "profile").json()
        assert profile["success"] is True, profile
        assert profile["result"]["email"] == "alice@example.com"
        assert "whoami" in profile["result"]["names"]
        assert "query_database" not in profile["result"]["names"]

        bad = _execute(client, tool_id, "bad_arguments").json()
        assert bad["success"] is False
        assert "auth.invalid_request" in bad["error"]


def test_cron_run_executes_as_job_creator():
    sessions = _seed_custom_tools_test_env()
    with TestClient(app=create_app()) as client:
        _as(client, sessions, "alice")
        tool_id = _create(client)
        custom_tools = client.app.state.custom_tools

        now = int(time.time() * 1000)
        job = ScheduledJobRow(
            id="job_exec_probe",
            team_id="team-a",
            name="Poll region",
            description=None,
            subsystem="custom_tool",
            target_id=tool_id,
            config_encrypted=b"",
            cron_expression="*/5 * * * *",
            timezone="UTC",
            one_shot_at=None,
            enabled=1,
            catchup_policy="coalesce",
            concurrency_policy="forbid",
            max_retries=0,
            retry_delay_seconds=60,
            timeout_seconds=30,
            last_run_at=None,
            last_run_status=None,
            next_run_at=None,
            locked_until=None,
            locked_by=None,
            key_version=1,
            created_by="alice",
            created_at=now,
            updated_at=now,
        )
        executor = CustomToolExecutor(lambda: custom_tools)
        # The app's services live on the client's event loop.
        portal = client.blocking_portal

        result = portal.call(executor.execute, job, {"action": "poll"})
        assert result.success is True, result.error_message
        assert result.summary["action"] == "poll"
        assert "'region': 'us'" in result.summary["resultPreview"]

        # Another team's member cannot be the run identity of this job.
        foreign = msgspec.structs.replace(job, created_by="dan")
        result = portal.call(executor.execute, foreign, {"action": "poll"})
        assert result.success is False
