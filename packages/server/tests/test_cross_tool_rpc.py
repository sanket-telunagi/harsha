"""Tests for Cross-Tool Invocation SDK, RBAC Gateway, and Script Sandbox (Milestone 5).

Verifies:
- ToolContext.call_tool() internal programmatic RPC dispatching
- Caller Actor identity continuity and RBAC scope validation
- Recursion depth limit safeguards (max depth 5)
- Cross-tool structured audit event logging
- Sandbox runner script execution with async/sync routines, timeouts, and error handling
"""

from __future__ import annotations

import asyncio
import time
from dataclasses import dataclass

import pytest

from server.auth.actor import Actor
from server.database.connection import open_connection
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.mcp.context import ToolContext
from server.paths import get_db_path
from server.sandbox.runner import execute_script


def now_ms() -> int:
    return int(time.time() * 1000)


@dataclass(frozen=True)
class MockPerson:
    user_id: str
    email: str
    session: str
    team_id: str


def _make_actor(
    person: MockPerson,
    scopes: frozenset[str] = frozenset({"auth.me", "mcp.discover"}),
) -> Actor:
    return Actor(
        user_id=person.user_id,
        email=person.email,
        full_name="Mock User",
        platform_role="member",
        team_id=person.team_id,
        team_role="member",
        credential="session",
        credential_id=person.session,
        scopes=scopes,
    )


class TestCrossToolRpcSdk:
    """Milestone 5: Cross-Tool Invocation SDK & Gateway Tests."""

    def test_call_tool_dispatch_success(self) -> None:
        """Call whoami tool programmatically via ctx.call_tool()."""
        user = MockPerson(
            user_id="usr_m5_001",
            email="m5_caller@example.com",
            session="sess_m5_001",
            team_id="team_m5_001",
        )
        actor = _make_actor(user, scopes=frozenset({"auth.me", "mcp.discover"}))
        ctx = ToolContext(actor=actor, request_id="req_m5_call")

        res = asyncio.run(ctx.call_tool("whoami"))
        assert res is not None
        assert res["user"]["id"] == user.user_id
        assert res["user"]["email"] == user.email

    def test_call_tool_scope_enforcement_forbidden(self) -> None:
        """Calling a tool requiring scopes absent from the caller's token raises 403 Forbidden."""
        user = MockPerson(
            user_id="usr_m5_002",
            email="m5_restricted@example.com",
            session="sess_m5_002",
            team_id="team_m5_002",
        )
        # Actor has only auth.me, lacks tunnel.use required by list_targets
        actor = _make_actor(user, scopes=frozenset({"auth.me"}))
        ctx = ToolContext(actor=actor, request_id="req_m5_forbidden")

        with pytest.raises(TesterError) as exc_info:
            asyncio.run(ctx.call_tool("list_targets"))

        assert exc_info.value.status_code == 403
        assert "auth.forbidden" in exc_info.value.code

    def test_call_tool_unknown_tool_not_found(self) -> None:
        """Calling a non-existent tool raises 404."""
        user = MockPerson(
            user_id="usr_m5_003",
            email="m5_404@example.com",
            session="sess_m5_003",
            team_id="team_m5_003",
        )
        actor = _make_actor(user)
        ctx = ToolContext(actor=actor, request_id="req_m5_404")

        with pytest.raises(TesterError) as exc_info:
            asyncio.run(ctx.call_tool("nonexistent_tool_xyz"))

        assert exc_info.value.status_code == 404
        assert "mcp.tool_not_found" in exc_info.value.code

    def test_call_tool_recursion_depth_limit(self) -> None:
        """Cross-tool calls exceeding depth limit of 5 are rejected with 400 error."""
        user = MockPerson(
            user_id="usr_m5_004",
            email="m5_recurse@example.com",
            session="sess_m5_004",
            team_id="team_m5_004",
        )
        actor = _make_actor(user)
        ctx = ToolContext(actor=actor, request_id="req_m5_recurse")
        ctx.call_depth = 5

        with pytest.raises(TesterError) as exc_info:
            asyncio.run(ctx.call_tool("whoami"))

        assert exc_info.value.status_code == 400
        assert "mcp.recursion_limit" in exc_info.value.code

    def test_cross_tool_audit_logging(self) -> None:
        """Calling a tool records structured audit records in audit_events."""
        db_path = get_db_path()
        user = MockPerson(
            user_id="usr_m5_audit",
            email="m5_audit@example.com",
            session="sess_m5_audit",
            team_id="team_m5_audit",
        )
        actor = _make_actor(user, scopes=frozenset({"auth.me", "mcp.discover"}))

        async def _test() -> None:
            writer = DatabaseWriter(db_path)
            await writer.start()
            ctx = ToolContext(actor=actor, request_id="req_m5_audit", writer=writer)
            try:
                res = await ctx.call_tool("whoami", action="get_profile")
                assert res is not None
                await asyncio.sleep(0.1)
            finally:
                await writer.stop()

        asyncio.run(_test())

        conn = open_connection(db_path)
        try:
            rows = list(
                conn.cursor().execute(
                    "SELECT action, outcome, actor_user_id FROM audit_events WHERE request_id = ?",
                    ("req_m5_audit",),
                )
            )
            assert len(rows) >= 1
            assert rows[0][0] == "tool_invoke:whoami:get_profile"
            assert rows[0][1] == "success"
            assert rows[0][2] == user.user_id
        finally:
            conn.close()

    def test_sandbox_script_runner_async(self) -> None:
        """Sandbox runner correctly executes async run(ctx) with cross-tool invocation."""
        user = MockPerson(
            user_id="usr_m5_sandbox",
            email="m5_sandbox@example.com",
            session="sess_m5_sandbox",
            team_id="team_m5_sandbox",
        )
        actor = _make_actor(user, scopes=frozenset({"auth.me", "mcp.discover"}))
        ctx = ToolContext(actor=actor, request_id="req_sandbox_1")

        script = """
async def run(ctx):
    # Call whoami programmatically
    identity = await ctx.call_tool("whoami")
    return {
        "status": "ok",
        "email": identity["user"]["email"],
        "calculated": 40 + 2,
    }
"""
        result = asyncio.run(execute_script(script, ctx))
        assert result.success is True
        assert result.result["status"] == "ok"
        assert result.result["email"] == "m5_sandbox@example.com"
        assert result.result["calculated"] == 42
        assert result.execution_time_ms >= 0

    def test_sandbox_script_runner_syntax_error(self) -> None:
        """Sandbox runner catches syntax errors cleanly without throwing unhandled exceptions."""
        user = MockPerson(
            user_id="usr_m5_err",
            email="m5_err@example.com",
            session="sess_m5_err",
            team_id="team_m5_err",
        )
        ctx = ToolContext(actor=_make_actor(user), request_id="req_err")
        script = "def broken_code( : invalid syntax"

        result = asyncio.run(execute_script(script, ctx))
        assert result.success is False
        assert "SyntaxError" in (result.error or "")

    def test_sandbox_script_runner_timeout(self) -> None:
        """Sandbox runner terminates infinite loops exceeding timeout cap."""
        user = MockPerson(
            user_id="usr_m5_loop",
            email="m5_loop@example.com",
            session="sess_m5_loop",
            team_id="team_m5_loop",
        )
        ctx = ToolContext(actor=_make_actor(user), request_id="req_timeout")
        script = """
async def run(ctx):
    await asyncio.sleep(2.0)
    return "done"
"""
        result = asyncio.run(execute_script(script, ctx, timeout_seconds=0.1))
        assert result.success is False
        assert "timed out" in (result.error or "")
