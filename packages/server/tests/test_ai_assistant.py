"""In-app assistant: key vault, provider stream parsing, tools, approvals and privacy."""

from __future__ import annotations

import asyncio
import json
import secrets
from typing import Any

import pytest
from litestar.testing import TestClient
from test_custom_tools import WEB_HEADERS, _as, _seed_custom_tools_test_env

from server.ai import service as ai_service
from server.ai.cursor_store import MemoryAgentStore
from server.ai.providers import (
    Model,
    ToolCall,
    _sandbox_unsupported,
    anthropic_apply_event,
    auto_model,
    openai_apply_delta,
)
from server.ai.service import (
    PartsRecorder,
    history_message,
    mask_key,
    validate_base_url,
)
from server.ai.toolkit import (
    PRESENT_OPENUI_SCHEMA,
    PROMPT_OPENUI_SCHEMA,
    WRITE_FLAG,
    ApprovalRegistry,
    Decision,
    Toolbox,
    ToolSpec,
    assistant_actor,
    build_specs,
    sanitize_openui,
    sanitize_ui,
)
from server.ai.vault import AIKeyVault
from server.app import create_app
from server.auth.actor import Actor
from server.errors import TesterError as ToolError
from server.mcp.context import ToolContext


def _actor(scopes: frozenset[str] = frozenset({"auth.me"})) -> Actor:
    return Actor(
        user_id="user-1",
        email="u@example.com",
        full_name="User One",
        platform_role="member",
        team_id="team-1",
        team_role="owner",
        credential="session",
        credential_id="sess-1",
        scopes=scopes,
    )


def _events(body: str) -> list[dict[str, Any]]:
    return [
        json.loads(line[5:].strip())
        for line in body.splitlines()
        if line.startswith("data:")
    ]


def test_ai_key_round_trip() -> None:
    vault = AIKeyVault(secrets.token_bytes(32))
    sealed = vault.seal("sk-test-secret-value", user_id="user-1", provider="cursor")
    assert (
        vault.open(sealed, user_id="user-1", provider="cursor")
        == "sk-test-secret-value"
    )
    with pytest.raises(ValueError):
        vault.open(sealed, user_id="user-2", provider="cursor")
    with pytest.raises(ValueError):
        vault.open(sealed, user_id="user-1", provider="openai")


def test_cursor_memory_store_round_trip_and_forget() -> None:
    from cursor_sdk._local_store import is_local_agent_store_handler

    store = MemoryAgentStore()
    assert is_local_agent_store_handler(store)
    for agent_id in ("agent-a", "agent-b"):
        store.agents.create({"agent": {"agentId": agent_id, "status": "idle"}})
        store.runs.create({"run": {"runId": f"run-{agent_id}", "agentId": agent_id}})
        store.run_events.append({"runId": f"run-{agent_id}", "eventType": "x"})
        store.checkpoints.create(
            {"agentId": agent_id, "blobId": "blob", "data": "ZGF0YQ=="}
        )
    store.agents.update({"agent": {"agentId": "agent-a", "status": "running"}})
    assert store.agents.get({"agentId": "agent-a"})["status"] == "running"
    assert store.checkpoints.get({"agentId": "agent-a", "blobId": "blob"}) == {
        "found": True,
        "data": "ZGF0YQ==",
    }
    assert store.checkpoints.get({"agentId": "agent-a", "blobId": "nope"}) == {
        "found": False
    }
    assert len(store.run_events.list({"runId": "run-agent-a"})["items"]) == 1

    store.forget("agent-a")
    assert store.agents.get({"agentId": "agent-a"}) is None
    assert store.runs.get({"runId": "run-agent-a"}) is None
    assert store.run_events.list({"runId": "run-agent-a"}) == {"items": []}
    assert store.checkpoints.get({"agentId": "agent-a", "blobId": "blob"}) == {
        "found": False
    }
    assert store.agents.get({"agentId": "agent-b"}) is not None
    assert store.checkpoints.get({"agentId": "agent-b", "blobId": "blob"})["found"]


def test_cursor_sandbox_error_detection() -> None:
    unsupported = RuntimeError(
        "invalid_argument: Local SDK sandboxing was requested, but sandboxing is not "
        "supported in this environment."
    )
    assert _sandbox_unsupported(unsupported)
    assert not _sandbox_unsupported(RuntimeError("Cursor rejected this API key."))


def test_openai_stream_accumulates_tool_calls() -> None:
    calls: dict[int, ToolCall] = {}
    assert openai_apply_delta({"choices": [{"delta": {"content": "Hi"}}]}, calls) == (
        "Hi",
        "",
    )
    openai_apply_delta(
        {
            "choices": [
                {
                    "delta": {
                        "tool_calls": [
                            {
                                "index": 0,
                                "id": "call_1",
                                "function": {"name": "who", "arguments": '{"a"'},
                            }
                        ]
                    }
                }
            ]
        },
        calls,
    )
    openai_apply_delta(
        {
            "choices": [
                {
                    "delta": {
                        "tool_calls": [{"index": 0, "function": {"arguments": ": 1}"}}]
                    }
                }
            ]
        },
        calls,
    )
    assert calls[0].id == "call_1"
    assert calls[0].name == "who"
    assert calls[0].arguments() == {"a": 1}


def test_anthropic_stream_accumulates_tool_use() -> None:
    blocks: dict[int, ToolCall | None] = {}
    anthropic_apply_event(
        {"type": "content_block_start", "index": 0, "content_block": {"type": "text"}},
        blocks,
    )
    assert anthropic_apply_event(
        {
            "type": "content_block_delta",
            "index": 0,
            "delta": {"type": "text_delta", "text": "Yo"},
        },
        blocks,
    ) == ("Yo", "")
    anthropic_apply_event(
        {
            "type": "content_block_start",
            "index": 1,
            "content_block": {"type": "tool_use", "id": "tu_1", "name": "whoami"},
        },
        blocks,
    )
    anthropic_apply_event(
        {
            "type": "content_block_delta",
            "index": 1,
            "delta": {"type": "input_json_delta", "partial_json": '{"x": "y"}'},
        },
        blocks,
    )
    call = blocks[1]
    assert call is not None and call.name == "whoami" and call.arguments() == {"x": "y"}


def test_auto_model_picks_per_provider() -> None:
    openai = [Model(i, i) for i in ("gpt-4o", "gpt-5", "gpt-5.1", "gpt-5.1-mini", "o3")]
    # Lowest cost mini model is prioritized by default
    assert auto_model("openai", openai) == "gpt-5.1-mini"
    anthropic = [Model("claude-opus-4-5", "Opus"), Model("claude-sonnet-4-5", "Sonnet")]
    assert auto_model("anthropic", anthropic) == "claude-sonnet-4-5"
    anthropic_haiku = [
        Model("claude-opus-4-5", "Opus"),
        Model("claude-sonnet-4-5", "Sonnet"),
        Model("claude-3-5-haiku", "Haiku"),
    ]
    # Lowest cost haiku model is prioritized when available
    assert auto_model("anthropic", anthropic_haiku) == "claude-3-5-haiku"
    cursor = [Model("gpt-5", "GPT-5"), Model("composer-2.5", "Composer")]
    assert auto_model("cursor", cursor) == "composer-2.5"
    cursor_small = [Model("composer-2.5", "Composer"), Model("cursor-small", "Small")]
    assert auto_model("cursor", cursor_small) == "cursor-small"
    assert auto_model("cursor", []) == "cursor-small"
    assert auto_model("openai_compatible", []) is None


def test_base_url_rules() -> None:
    with pytest.raises(ToolError):
        validate_base_url("openai_compatible", "http://example.com/v1")
    with pytest.raises(ToolError):
        validate_base_url("openai_compatible", None)
    assert validate_base_url("openai_compatible", "http://127.0.0.1:11434/v1/") == (
        "http://127.0.0.1:11434/v1"
    )
    assert validate_base_url("openai", "https://evil.example/v1") is None


def test_mask_key_hides_middle() -> None:
    assert mask_key("sk-ant-api03-secret") == "sk-a…cret"


def test_parts_recorder_and_history_summary() -> None:
    rec = PartsRecorder()
    rec.apply({"type": "text", "delta": "Hel"})
    rec.apply({"type": "text", "delta": "lo"})
    rec.apply({"type": "tool", "id": "t1", "name": "whoami", "status": "running"})
    rec.apply({"type": "tool", "id": "t1", "status": "completed", "result": {"ok": 1}})
    rec.apply({"type": "ui", "id": "u1", "spec": {"blocks": []}})
    rec.apply(
        {"type": "openui", "id": "o1", "mode": "present", "ui": "root = Card([])"}
    )
    assert rec.text == "Hello"
    assert [p["type"] for p in rec.parts] == ["text", "tool", "ui", "openui"]
    assert rec.parts[1]["status"] == "completed"
    msg = history_message("assistant", rec.text, rec.parts)
    assert "whoami" in msg.content and '"ok": 1' in msg.content
    assert "OpenUI present" in msg.content


def test_system_prompt_includes_openui() -> None:
    prompt = ai_service._system_prompt(_actor(), "/tools", "Custom Tools", None)
    assert "present_openui" in prompt
    assert "prompt_openui" in prompt


def test_sanitize_ui_limits_and_rejects() -> None:
    spec = sanitize_ui(
        {
            "title": "Rows",
            "blocks": [
                {
                    "type": "table",
                    "columns": ["a"],
                    "rows": [[1], [None], ["x" * 5000]],
                },
                {"type": "callout", "tone": "loud", "text": "hi"},
                {"type": "script", "code": "alert(1)"},
            ],
        }
    )
    assert [b["type"] for b in spec["blocks"]] == ["table", "callout"]
    assert spec["blocks"][1]["tone"] == "info"
    assert len(spec["blocks"][0]["rows"][2][0]) < 5000
    with pytest.raises(ToolError):
        sanitize_ui({"blocks": [{"type": "script"}]})


def test_assistant_specs_gate_sql_writes() -> None:
    actor = assistant_actor(_actor())
    assert "database.query" in actor.scopes
    assert "database.write" not in actor.scopes
    specs = {s.name: s for s in build_specs(ToolContext(actor=actor, request_id="r"))}
    assert WRITE_FLAG in specs["query_database"].input_schema["properties"]
    assert specs["query_database"].read_only
    assert not specs["create_database"].read_only
    assert specs["create_database"].elevated
    assert not specs["query_database"].elevated
    assert specs["render_ui"].kind == "ui"
    assert specs["navigate"].kind == "client"
    assert specs["present_openui"].kind == "openui"
    assert specs["present_openui"].read_only is True
    assert "ui" in specs["present_openui"].input_schema["properties"]
    assert specs["prompt_openui"].kind == "openui"
    assert specs["prompt_openui"].read_only is True
    assert "ui" in specs["prompt_openui"].input_schema["properties"]
    assert "tool_storage_put" not in specs


def test_sanitize_openui_validates_ui_string() -> None:
    cleaned = sanitize_openui({"ui": "  root = Card([header])  \n"})
    assert cleaned == "root = Card([header])"
    with pytest.raises(ToolError):
        sanitize_openui({})
    with pytest.raises(ToolError):
        sanitize_openui({"ui": "   "})
    with pytest.raises(ToolError):
        sanitize_openui({"ui": 123})


def test_toolbox_executes_openui_tools() -> None:
    async def scenario() -> None:
        events: list[dict[str, Any]] = []

        async def emit(ev: dict[str, Any]) -> None:
            events.append(ev)

        present_spec = ToolSpec(
            "present_openui", "Present UI", "", PRESENT_OPENUI_SCHEMA, kind="openui"
        )
        prompt_spec = ToolSpec(
            "prompt_openui", "Prompt UI", "", PROMPT_OPENUI_SCHEMA, kind="openui"
        )
        box = Toolbox(
            ToolContext(actor=_actor(), request_id="r"),
            [present_spec, prompt_spec],
            ApprovalRegistry(),
            "user-1",
            "conv-1",
            emit,
        )

        msg, err = await box.run("c1", "present_openui", {"ui": "root = Card([])"})
        assert not err
        assert msg == "Rendered for the user."
        assert events[-1] == {
            "type": "openui",
            "id": "c1",
            "mode": "present",
            "ui": "root = Card([])",
        }

        msg2, err2 = await box.run("c2", "prompt_openui", {"ui": "root = Form([])"})
        assert not err2
        assert "Awaiting user response" in msg2
        assert events[-1] == {
            "type": "openui",
            "id": "c2",
            "mode": "prompt",
            "ui": "root = Form([])",
        }

    asyncio.run(scenario())


def test_approval_registry_is_per_user() -> None:
    async def scenario() -> None:
        reg = ApprovalRegistry()
        waiter = asyncio.create_task(reg.wait("u1", "c1", "c1:a", "create_database"))
        await asyncio.sleep(0)
        assert not reg.resolve("u2", "c1:a", Decision(True))
        assert reg.resolve("u1", "c1:a", Decision(True, remember=True))
        assert (await waiter).approve
        assert reg.remembered("u1", "c1", "create_database")
        assert not reg.remembered("u2", "c1", "create_database")

    asyncio.run(scenario())


def test_toolbox_rejected_write_never_runs() -> None:
    async def scenario() -> None:
        events: list[dict[str, Any]] = []
        reg = ApprovalRegistry()

        async def emit(event: dict[str, Any]) -> None:
            events.append(event)
            if event.get("status") == "awaiting_approval":
                reg.resolve("user-1", event["approvalId"], Decision(False))

        spec = ToolSpec(
            "create_database", "Create", "", {"type": "object"}, read_only=False
        )
        box = Toolbox(
            ToolContext(actor=_actor(), request_id="r"),
            [spec],
            reg,
            "user-1",
            "conv-1",
            emit,
        )
        text, is_error = await box.run("call-1", "create_database", {"name": "x"})
        assert is_error and "declined" in text
        assert [e["status"] for e in events] == ["awaiting_approval", "rejected"]

    asyncio.run(scenario())


def test_ai_routes_require_auth() -> None:
    with TestClient(app=create_app()) as client:
        assert client.get("/api/ai/providers").status_code == 401
        assert client.get("/api/ai/conversations").status_code == 401


def test_chat_flow_is_private_and_records_parts(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def fake_models(*_: Any, **__: Any) -> list[Model]:
        return [
            Model("gpt-5", "GPT-5"),
            Model("gpt-4o", "GPT-4o"),
            Model("gpt-4o-mini", "GPT-4o Mini"),
        ]

    seen: dict[str, Any] = {}

    async def fake_turn(
        provider, api_key, base_url, model, system, messages, tools, sinks
    ):
        seen.update(
            provider=provider, key=api_key, model=model, tools={t.name for t in tools}
        )
        await sinks.text("Checking. ")
        await sinks.run_tool("c1", "whoami", {})
        await sinks.run_tool(
            "c2", "render_ui", {"blocks": [{"type": "code", "code": "x"}]}
        )
        await sinks.run_tool("c3", "navigate", {"path": "/api-client"})
        await sinks.text("Done.")

    monkeypatch.setattr(ai_service, "list_models", fake_models)
    monkeypatch.setattr(ai_service, "run_http_turn", fake_turn)

    sessions = _seed_custom_tools_test_env()
    with TestClient(app=create_app()) as client:
        _as(client, sessions, "alice")
        empty = client.get("/api/ai/providers").json()
        assert empty["active"] is None

        missing = client.post(
            "/api/ai/chat", headers=WEB_HEADERS, json={"prompt": "hi"}
        )
        assert _events(missing.text)[0]["code"] == "ai.not_configured"

        saved = client.put(
            "/api/ai/providers/openai",
            headers=WEB_HEADERS,
            json={"apiKey": "sk-test-1234567890"},
        )
        assert saved.status_code == 200, saved.text
        overview = saved.json()
        assert overview["active"] == "openai"
        openai = next(p for p in overview["providers"] if p["id"] == "openai")
        assert openai["maskedKey"] == "sk-t…7890" and openai["model"] == "auto"
        assert "sk-test-1234567890" not in saved.text

        models = client.get("/api/ai/providers/openai/models").json()
        assert models["auto"] == "gpt-4o-mini"

        stream = client.post(
            "/api/ai/chat",
            headers=WEB_HEADERS,
            json={"prompt": "who am I?", "route": "/workspace"},
        )
        events = _events(stream.text)
        assert events[0]["type"] == "start" and events[0]["model"] == "gpt-4o-mini"
        assert events[-1] == {"type": "done"}
        kinds = [e["type"] for e in events]
        assert "ui" in kinds and "action" in kinds
        statuses = [e["status"] for e in events if e["type"] == "tool"]
        assert statuses == ["running", "completed"]
        assert seen["key"] == "sk-test-1234567890"
        assert {"whoami", "query_database", "render_ui", "navigate"} <= seen["tools"]

        conv_id = events[0]["conversationId"]
        listed = client.get("/api/ai/conversations").json()["conversations"]
        assert [c["id"] for c in listed] == [conv_id]
        detail = client.get(f"/api/ai/conversations/{conv_id}").json()
        assert [m["role"] for m in detail["messages"]] == ["user", "assistant"]
        assistant = detail["messages"][1]
        assert assistant["content"] == "Checking. Done."
        assert [p["type"] for p in assistant["parts"]] == [
            "text",
            "tool",
            "ui",
            "action",
            "text",
        ]

        _as(client, sessions, "bob")
        assert client.get(f"/api/ai/conversations/{conv_id}").status_code == 404
        assert client.get("/api/ai/conversations").json()["conversations"] == []
        stolen = client.delete(f"/api/ai/conversations/{conv_id}", headers=WEB_HEADERS)
        assert stolen.status_code == 404
        hijack = client.post(
            "/api/ai/chat",
            headers=WEB_HEADERS,
            json={"prompt": "hi", "conversationId": conv_id},
        )
        assert _events(hijack.text)[0]["code"] == "ai.not_configured"

        _as(client, sessions, "alice")
        renamed = client.patch(
            f"/api/ai/conversations/{conv_id}",
            headers=WEB_HEADERS,
            json={"title": "Me"},
        )
        assert renamed.status_code == 200
        pref = client.put(
            "/api/ai/preference",
            headers=WEB_HEADERS,
            json={"provider": "openai", "model": "gpt-4o"},
        )
        assert (
            next(p for p in pref.json()["providers"] if p["id"] == "openai")["model"]
            == "gpt-4o"
        )
        bad_pref = client.put(
            "/api/ai/preference",
            headers=WEB_HEADERS,
            json={"provider": "anthropic", "model": "auto"},
        )
        assert bad_pref.status_code == 409
        gone = client.delete(f"/api/ai/conversations/{conv_id}", headers=WEB_HEADERS)
        assert gone.status_code == 200
        assert client.get("/api/ai/conversations").json()["conversations"] == []
        removed = client.delete("/api/ai/providers/openai", headers=WEB_HEADERS)
        assert removed.json()["active"] is None
