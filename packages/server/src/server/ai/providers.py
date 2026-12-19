"""Model providers: model catalogs and one streamed agent turn with tool calls."""

from __future__ import annotations

import asyncio
import contextlib
import json
import re
import secrets
import shutil
import ssl
import time
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import httpcore
import httpx

from server.ai.cursor_store import STORE_CONFIG, MemoryAgentStore
from server.ai.toolkit import ToolSpec
from server.errors import TesterError
from server.proxy.transport import (
    EgressBlockedError,
    EgressPolicy,
    GuardedNetworkBackend,
)

PROVIDERS: dict[str, str] = {
    "openai": "OpenAI",
    "anthropic": "Anthropic",
    "cursor": "Cursor",
    "openai_compatible": "OpenAI-compatible",
}
OPENAI_URL = "https://api.openai.com/v1"
ANTHROPIC_URL = "https://api.anthropic.com/v1"
ANTHROPIC_VERSION = "2023-06-01"
MAX_STEPS = 16
MODEL_CACHE_SECONDS = 600.0
FALLBACK_MODELS = {
    "openai": "gpt-4o-mini",
    "anthropic": "claude-3-5-haiku-20241022",
    "cursor": "cursor-small",
}
_OPENAI_SKIP = (
    "embedding",
    "tts",
    "whisper",
    "dall-e",
    "image",
    "realtime",
    "audio",
    "transcribe",
    "moderation",
    "search",
    "instruct",
    "codex",
    "-pro",
    "deep-research",
    "computer-use",
)

TextSink = Callable[[str], Awaitable[None]]
RunTool = Callable[[str, str, Any], Awaitable[tuple[str, bool]]]


@dataclass(frozen=True)
class Model:
    id: str
    label: str


@dataclass
class ToolCall:
    id: str
    name: str
    raw: str = ""

    def arguments(self) -> dict[str, Any]:
        if not self.raw.strip():
            return {}
        try:
            value = json.loads(self.raw)
        except json.JSONDecodeError:
            return {}
        return value if isinstance(value, dict) else {}


@dataclass
class Message:
    """Provider-neutral transcript entry."""

    role: str  # user | assistant | tool
    content: str = ""
    tool_calls: list[ToolCall] = field(default_factory=list)
    tool_call_id: str = ""
    is_error: bool = False


@dataclass
class TurnSinks:
    text: TextSink
    reasoning: TextSink
    run_tool: RunTool


def _rejected(status: int) -> TesterError:
    if status in (401, 403):
        return TesterError(
            "ai.key_rejected", "The provider rejected this API key.", 400
        )
    if status == 404:
        return TesterError("ai.model", "The provider does not offer this model.", 400)
    if status == 429:
        return TesterError(
            "ai.rate_limited", "The provider rate-limited the request.", 429
        )
    return TesterError(
        "ai.upstream", f"The model provider returned HTTP {status}.", 502
    )


def auto_model(provider: str, models: list[Model]) -> str | None:
    ids = [m.id for m in models]
    if not ids:
        return FALLBACK_MODELS.get(provider)
    if provider == "openai":
        # Prioritize lowest-cost models by default (mini, nano, 3.5-turbo)
        minis = [i for i in ids if "mini" in i or "nano" in i or "3.5" in i]
        if minis:
            plain_minis = [
                i for i in minis if re.fullmatch(r"gpt-\d+(?:\.\d+)?-mini", i)
            ]
            if plain_minis:
                return max(plain_minis, key=lambda i: float(i.split("-")[1]))
            for pref in ("gpt-4o-mini", "gpt-4.1-mini", "gpt-3.5-turbo"):
                if pref in minis:
                    return pref
            return minis[0]
        plain = [i for i in ids if re.fullmatch(r"gpt-\d+(?:\.\d+)?", i)]
        if plain:
            # When choosing among standard models, pick smaller/lower generation for economy
            for preferred in ("gpt-4o", "gpt-4.1"):
                if preferred in ids:
                    return preferred
            return min(plain, key=lambda i: float(i.split("-")[1]))
        for preferred in ("gpt-4o", "gpt-4.1"):
            if preferred in ids:
                return preferred
        return ids[0]
    if provider == "anthropic":
        # Prioritize lowest cost: Haiku tier is ~4x cheaper than Sonnet and ~18x cheaper than Opus
        haiku = next((i for i in ids if "haiku" in i), None)
        if haiku:
            return haiku
        sonnet = next((i for i in ids if "sonnet" in i), None)
        if sonnet:
            return sonnet
        return ids[0]
    if provider == "cursor":
        # Prioritize lowest cost: cursor-small or auto
        for pref in ("cursor-small", "auto", "composer-1", "composer-2.5"):
            if pref in ids:
                return pref
        return next((i for i in ids if "small" in i or "auto" in i), ids[0])
    # For openai_compatible, look for lowest cost / smaller parameter models first
    for pref in ("mini", "small", "haiku", "tiny", "1b", "3b", "7b", "8b"):
        matched = next((i for i in ids if pref in i.lower()), None)
        if matched:
            return matched
    return ids[0]


def _guarded_async_client(
    timeout: httpx.Timeout, base_url: str | None = None
) -> httpx.AsyncClient:
    allow_loopback = False
    if base_url:
        parsed = urlsplit(base_url.strip())
        host = (parsed.hostname or "").lower()
        if parsed.scheme == "http" and host in {"127.0.0.1", "localhost", "::1"}:
            allow_loopback = True
    policy = EgressPolicy(allow_private=False, allow_loopback=allow_loopback)
    transport = httpx.AsyncHTTPTransport()
    transport._pool = httpcore.AsyncConnectionPool(  # type: ignore[attr-defined]
        ssl_context=ssl.create_default_context(),
        max_connections=8,
        max_keepalive_connections=4,
        keepalive_expiry=30.0,
        network_backend=GuardedNetworkBackend(policy),
    )
    return httpx.AsyncClient(
        timeout=timeout, transport=transport, follow_redirects=False
    )


async def list_models(
    provider: str, api_key: str, base_url: str | None, cursor: CursorBridge | None
) -> list[Model]:
    if provider == "cursor":
        if cursor is None:
            raise TesterError("ai.unavailable", "Cursor support is not ready.", 503)
        return await cursor.list_models(api_key)
    timeout = httpx.Timeout(20.0, connect=10.0)
    try:
        async with _guarded_async_client(timeout, base_url) as client:
            if provider == "anthropic":
                response = await client.get(
                    f"{ANTHROPIC_URL}/models",
                    params={"limit": 100},
                    headers={
                        "x-api-key": api_key,
                        "anthropic-version": ANTHROPIC_VERSION,
                    },
                )
                if response.status_code >= 400:
                    raise _rejected(response.status_code)
                data = response.json().get("data", [])
                return [
                    Model(str(m["id"]), str(m.get("display_name") or m["id"]))
                    for m in data
                    if isinstance(m, dict) and m.get("id")
                ]
            root = base_url or OPENAI_URL
            response = await client.get(
                f"{root}/models", headers={"authorization": f"Bearer {api_key}"}
            )
            if response.status_code >= 400:
                raise _rejected(response.status_code)
            data = response.json().get("data", [])
            ids = sorted(
                {str(m["id"]) for m in data if isinstance(m, dict) and m.get("id")}
            )
            if provider == "openai":
                ids = [
                    i
                    for i in ids
                    if re.match(r"^(gpt-|o\d|chatgpt-)", i)
                    and not any(skip in i for skip in _OPENAI_SKIP)
                ]
            return [Model(i, i) for i in ids]
    except EgressBlockedError as exc:
        raise TesterError("ai.target_blocked", exc.error.message, 403) from None


class ModelCache:
    def __init__(self) -> None:
        self._entries: dict[tuple[str, str, str], tuple[float, list[Model]]] = {}

    def get(self, key: tuple[str, str, str]) -> list[Model] | None:
        entry = self._entries.get(key)
        if entry is None or time.monotonic() - entry[0] > MODEL_CACHE_SECONDS:
            return None
        return entry[1]

    def put(self, key: tuple[str, str, str], models: list[Model]) -> None:
        self._entries[key] = (time.monotonic(), models)

    def drop_user(self, user_id: str, provider: str) -> None:
        for key in [k for k in self._entries if k[0] == user_id and k[1] == provider]:
            del self._entries[key]


# --- OpenAI chat completions (OpenAI and compatible endpoints) -----------------


def _openai_messages(system: str, messages: list[Message]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = [{"role": "system", "content": system}]
    for msg in messages:
        if msg.role == "tool":
            out.append(
                {
                    "role": "tool",
                    "tool_call_id": msg.tool_call_id,
                    "content": msg.content,
                }
            )
        elif msg.role == "assistant" and msg.tool_calls:
            out.append(
                {
                    "role": "assistant",
                    "content": msg.content or None,
                    "tool_calls": [
                        {
                            "id": call.id,
                            "type": "function",
                            "function": {
                                "name": call.name,
                                "arguments": call.raw or "{}",
                            },
                        }
                        for call in msg.tool_calls
                    ],
                }
            )
        else:
            out.append({"role": msg.role, "content": msg.content})
    return out


def openai_apply_delta(
    payload: dict[str, Any], calls: dict[int, ToolCall]
) -> tuple[str, str]:
    """Fold one streamed chunk into `calls`; returns (text, reasoning) deltas."""
    choices = payload.get("choices")
    if not isinstance(choices, list) or not choices or not isinstance(choices[0], dict):
        return "", ""
    delta = choices[0].get("delta")
    if not isinstance(delta, dict):
        return "", ""
    for raw in delta.get("tool_calls") or []:
        if not isinstance(raw, dict):
            continue
        index = int(raw.get("index", 0))
        call = calls.setdefault(index, ToolCall(id="", name=""))
        if raw.get("id"):
            call.id = str(raw["id"])
        fn = raw.get("function") or {}
        if fn.get("name"):
            call.name += str(fn["name"])
        if fn.get("arguments"):
            call.raw += str(fn["arguments"])
    text = delta.get("content")
    reasoning = delta.get("reasoning_content") or delta.get("reasoning")
    return (
        text if isinstance(text, str) else "",
        reasoning if isinstance(reasoning, str) else "",
    )


async def _openai_step(
    client: httpx.AsyncClient,
    root: str,
    api_key: str,
    model: str,
    system: str,
    messages: list[Message],
    tools: list[ToolSpec],
    sinks: TurnSinks,
) -> Message:
    body: dict[str, Any] = {
        "model": model,
        "stream": True,
        "messages": _openai_messages(system, messages),
    }
    if tools:
        body["tools"] = [
            {
                "type": "function",
                "function": {
                    "name": t.name,
                    "description": t.description[:1024],
                    "parameters": t.input_schema,
                },
            }
            for t in tools
        ]
    headers = {"authorization": f"Bearer {api_key}", "content-type": "application/json"}
    calls: dict[int, ToolCall] = {}
    text: list[str] = []
    async with client.stream(
        "POST", f"{root}/chat/completions", headers=headers, json=body
    ) as response:
        if response.status_code >= 400:
            await response.aread()
            raise _rejected(response.status_code)
        async for payload in _sse(response):
            piece, thought = openai_apply_delta(payload, calls)
            if thought:
                await sinks.reasoning(thought)
            if piece:
                text.append(piece)
                await sinks.text(piece)
    ordered = [calls[i] for i in sorted(calls)]
    for n, call in enumerate(ordered):
        call.id = call.id or f"call_{n}"
    return Message("assistant", "".join(text), [c for c in ordered if c.name])


# --- Anthropic messages ---------------------------------------------------------


def _anthropic_messages(messages: list[Message]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for msg in messages:
        if msg.role == "tool":
            block = {
                "type": "tool_result",
                "tool_use_id": msg.tool_call_id,
                "content": msg.content,
                "is_error": msg.is_error,
            }
            if (
                out
                and out[-1]["role"] == "user"
                and isinstance(out[-1]["content"], list)
            ):
                out[-1]["content"].append(block)
            else:
                out.append({"role": "user", "content": [block]})
        elif msg.role == "assistant":
            content: list[dict[str, Any]] = []
            if msg.content:
                content.append({"type": "text", "text": msg.content})
            for call in msg.tool_calls:
                content.append(
                    {
                        "type": "tool_use",
                        "id": call.id,
                        "name": call.name,
                        "input": call.arguments(),
                    }
                )
            if content:
                out.append({"role": "assistant", "content": content})
        else:
            out.append({"role": "user", "content": msg.content})
    return out


def anthropic_apply_event(
    payload: dict[str, Any], blocks: dict[int, ToolCall | None]
) -> tuple[str, str]:
    kind = payload.get("type")
    index = int(payload.get("index", 0))
    if kind == "content_block_start":
        block = payload.get("content_block") or {}
        if block.get("type") == "tool_use":
            blocks[index] = ToolCall(
                id=str(block.get("id", "")), name=str(block.get("name", ""))
            )
        else:
            blocks[index] = None
        return "", ""
    if kind != "content_block_delta":
        return "", ""
    delta = payload.get("delta") or {}
    dtype = delta.get("type")
    if dtype == "text_delta":
        return str(delta.get("text", "")), ""
    if dtype == "thinking_delta":
        return "", str(delta.get("thinking", ""))
    if dtype == "input_json_delta":
        call = blocks.get(index)
        if call is not None:
            call.raw += str(delta.get("partial_json", ""))
    return "", ""


async def _anthropic_step(
    client: httpx.AsyncClient,
    api_key: str,
    model: str,
    system: str,
    messages: list[Message],
    tools: list[ToolSpec],
    sinks: TurnSinks,
) -> Message:
    body: dict[str, Any] = {
        "model": model,
        "max_tokens": 8192,
        "system": system,
        "messages": _anthropic_messages(messages),
        "stream": True,
    }
    if tools:
        body["tools"] = [
            {
                "name": t.name,
                "description": t.description,
                "input_schema": t.input_schema,
            }
            for t in tools
        ]
    headers = {
        "x-api-key": api_key,
        "anthropic-version": ANTHROPIC_VERSION,
        "content-type": "application/json",
    }
    blocks: dict[int, ToolCall | None] = {}
    text: list[str] = []
    async with client.stream(
        "POST", f"{ANTHROPIC_URL}/messages", headers=headers, json=body
    ) as response:
        if response.status_code >= 400:
            await response.aread()
            raise _rejected(response.status_code)
        async for payload in _sse(response):
            if payload.get("type") == "error":
                message = (payload.get("error") or {}).get(
                    "message"
                ) or "Provider error."
                raise TesterError("ai.upstream", str(message), 502)
            piece, thought = anthropic_apply_event(payload, blocks)
            if thought:
                await sinks.reasoning(thought)
            if piece:
                text.append(piece)
                await sinks.text(piece)
    calls = [blocks[i] for i in sorted(blocks) if blocks[i] is not None]
    return Message("assistant", "".join(text), [c for c in calls if c is not None])


async def _sse(response: httpx.Response) -> AsyncIterator[dict[str, Any]]:
    async for line in response.aiter_lines():
        if not line.startswith("data:"):
            continue
        data = line[5:].strip()
        if not data or data == "[DONE]":
            continue
        try:
            payload = json.loads(data)
        except json.JSONDecodeError:
            continue
        if isinstance(payload, dict):
            yield payload


async def run_http_turn(
    provider: str,
    api_key: str,
    base_url: str | None,
    model: str,
    system: str,
    messages: list[Message],
    tools: list[ToolSpec],
    sinks: TurnSinks,
) -> None:
    """Loop model -> tools -> model until the model answers without tool calls."""
    timeout = httpx.Timeout(120.0, connect=10.0)
    transcript = list(messages)
    try:
        async with _guarded_async_client(timeout, base_url) as client:
            for _ in range(MAX_STEPS):
                if provider == "anthropic":
                    reply = await _anthropic_step(
                        client, api_key, model, system, transcript, tools, sinks
                    )
                else:
                    root = base_url or OPENAI_URL
                    reply = await _openai_step(
                        client, root, api_key, model, system, transcript, tools, sinks
                    )
                transcript.append(reply)
                if not reply.tool_calls:
                    return
                for call in reply.tool_calls:
                    text, is_error = await sinks.run_tool(
                        call.id, call.name, call.arguments()
                    )
                    transcript.append(
                        Message("tool", text, tool_call_id=call.id, is_error=is_error)
                    )
    except EgressBlockedError as exc:
        raise TesterError("ai.target_blocked", exc.error.message, 403) from None
        await sinks.text("\n\n_Stopped after the maximum number of tool steps._")


# --- Cursor (cursor-sdk local agent) -----------------------------------------------


class CursorBridge:
    """One Cursor SDK bridge per server process, launched on first use."""

    def __init__(self, root: Path) -> None:
        self._root = root
        self._client: Any = None
        self._lock = asyncio.Lock()
        self.store = MemoryAgentStore()
        self._warming: asyncio.Task[None] | None = None
        # Flipped off once the host reports it cannot sandbox (e.g. Windows).
        self.sandbox = True

    async def client(self) -> Any:
        async with self._lock:
            if self._client is None:
                try:
                    from cursor_sdk import AsyncClient
                except ImportError as exc:
                    raise TesterError(
                        "ai.unavailable",
                        "Cursor support is not installed (cursor-sdk).",
                        503,
                    ) from exc
                await asyncio.to_thread(self._sweep)
                workspace = self._root / "workspace"
                workspace.mkdir(parents=True, exist_ok=True)
                try:
                    self._client = await AsyncClient.launch_bridge(
                        workspace=str(workspace),
                        state_root=str(self._root / "state"),
                        # First launch can be slow while the bundled node.exe is scanned.
                        timeout=90,
                        allow_api_key_env_fallback=False,
                        local={"store": STORE_CONFIG},
                        store_handler=self.store,
                    )
                except Exception as exc:
                    raise TesterError(
                        "ai.unavailable",
                        f"Could not start the Cursor bridge: {exc}",
                        503,
                    ) from exc
            return self._client

    async def list_models(self, api_key: str) -> list[Model]:
        client = await self.client()
        try:
            models = await client.list_models(api_key=api_key)
        except Exception as exc:
            raise _cursor_error(exc) from exc
        return [Model(str(m.id), str(m.display_name or m.id)) for m in models]

    def workdir(self, user_id: str) -> Path:
        """A fresh empty directory per turn, so purging never touches a concurrent turn."""
        safe = re.sub(r"[^A-Za-z0-9_-]", "_", user_id)
        path = self._root / "users" / safe / secrets.token_hex(8)
        path.mkdir(parents=True, exist_ok=True)
        return path

    @staticmethod
    def _project_dir(path: Path) -> Path:
        slug = re.sub(r"[^A-Za-z0-9]+", "-", str(path)).strip("-")
        return Path.home() / ".cursor" / "projects" / slug

    @classmethod
    def purge(cls, workdir: Path) -> None:
        """Remove the turn's workdir and the transcript Cursor writes for it."""
        shutil.rmtree(cls._project_dir(workdir), ignore_errors=True)
        shutil.rmtree(workdir, ignore_errors=True)

    def _sweep(self) -> None:
        """Before launch, delete transcripts left by earlier runs while nothing holds them."""
        prefix = self._project_dir(self._root).name
        projects = Path.home() / ".cursor" / "projects"
        if projects.is_dir():
            for entry in projects.iterdir():
                if entry.is_dir() and entry.name.startswith(prefix):
                    shutil.rmtree(entry, ignore_errors=True)
        shutil.rmtree(self._root / "users", ignore_errors=True)
        shutil.rmtree(self._root / "state", ignore_errors=True)

    def warm(self) -> None:
        """Start the bridge in the background so the first key check or chat is fast."""
        if self._client is not None or self._warming is not None:
            return

        async def launch() -> None:
            with contextlib.suppress(Exception):
                await self.client()
            self._warming = None

        self._warming = asyncio.get_running_loop().create_task(launch())

    async def close(self) -> None:
        if self._warming is not None:
            self._warming.cancel()
            self._warming = None
        if self._client is not None:
            try:
                await self._client.aclose()
            finally:
                self._client = None


def _sandbox_unsupported(exc: Exception) -> bool:
    return "sandboxing is not supported" in str(exc).lower()


def _cursor_error(exc: Exception) -> TesterError:
    name = type(exc).__name__
    if name in {"AuthenticationError", "PermissionDeniedError"}:
        return TesterError("ai.key_rejected", "Cursor rejected this API key.", 400)
    if name == "RateLimitError":
        return TesterError("ai.rate_limited", "Cursor rate-limited the request.", 429)
    return TesterError("ai.upstream", f"Cursor request failed: {exc}", 502)


async def run_cursor_turn(
    bridge: CursorBridge,
    user_id: str,
    api_key: str,
    model: str,
    prompt: str,
    tools: list[ToolSpec],
    sinks: TurnSinks,
) -> None:
    from cursor_sdk import (
        AgentOptions,
        CustomTool,
        CustomToolContext,
        LocalAgentOptions,
        SandboxOptions,
        SendOptions,
    )

    client = await bridge.client()
    counter = iter(range(1_000_000))

    def make_execute(name: str) -> Callable[[Any, CustomToolContext], Awaitable[Any]]:
        async def execute(args: Any, context: CustomToolContext) -> dict[str, Any]:
            call_id = context.tool_call_id or f"cursor_{next(counter)}"
            text, is_error = await sinks.run_tool(call_id, name, dict(args or {}))
            return {"content": [{"type": "text", "text": text}], "isError": is_error}

        return execute

    custom = {
        t.name: CustomTool(
            execute=make_execute(t.name),
            description=t.description,
            input_schema=t.input_schema,
        )
        for t in tools
    }

    streamed = False

    async def on_delta(update: Any) -> None:
        nonlocal streamed
        kind = getattr(update, "type", "")
        text = getattr(update, "text", "")
        if not text:
            return
        if kind == "text-delta":
            streamed = True
            await sinks.text(text)
        elif kind == "thinking-delta":
            await sinks.reasoning(text)

    async def attempt(sandbox: bool) -> Any:
        workdir = bridge.workdir(user_id)
        agent = None
        try:
            # Only the built-in `mcp` tool, which is how custom tools are invoked; no files,
            # shell or web. setting_sources=[] keeps the host's own MCP servers out, so the agent
            # reaches nothing but Tester. The OS sandbox is defense in depth where available.
            agent = await client.create_agent(
                AgentOptions(
                    model=model,
                    api_key=api_key,
                    name="Tester assistant",
                    local=LocalAgentOptions(
                        cwd=str(workdir),
                        setting_sources=[],
                        sandbox_options=SandboxOptions(enabled=sandbox),
                        store=STORE_CONFIG,
                        custom_tools=custom,
                    ),
                    tools=["mcp"],
                )
            )
            run = await agent.send(prompt, SendOptions(on_delta=on_delta))
            return await run.wait()
        finally:
            # Tester keeps the encrypted transcript; drop Cursor's copy.
            if agent is not None:
                with contextlib.suppress(Exception):
                    await agent.close()
                bridge.store.forget(agent.agent_id)
            bridge.purge(workdir)

    try:
        try:
            result = await attempt(True)
        except Exception as exc:
            if streamed or not _sandbox_unsupported(exc):
                raise
            result = await attempt(False)
    except Exception as exc:
        raise _cursor_error(exc) from exc
    status = str(getattr(result, "status", ""))
    if status.lower() in {"error", "failed", "expired"}:
        message = getattr(result, "error_message", None) or "Cursor run failed."
        raise TesterError("ai.upstream", str(message), 502)
    final = getattr(result, "result", "") or ""
    if not streamed and final:
        await sinks.text(str(final))
