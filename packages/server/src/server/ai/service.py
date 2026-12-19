"""In-app assistant: provider keys, private conversations and agent turns."""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import time
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import apsw
import uuid_utils

from server.ai.providers import (
    FALLBACK_MODELS,
    PROVIDERS,
    CursorBridge,
    Message,
    Model,
    ModelCache,
    TurnSinks,
    auto_model,
    list_models,
    run_cursor_turn,
    run_http_turn,
)
from server.ai.toolkit import (
    ApprovalRegistry,
    Decision,
    Toolbox,
    assistant_actor,
    build_specs,
)
from server.ai.vault import AIKeyVault
from server.auth.actor import Actor
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.mcp.context import ToolContext
from server.tunnels.egress import (
    is_blocked_address,
    is_blocked_name,
    validate_target_host,
)

logger = logging.getLogger(__name__)

MAX_PROMPT = 32_000
MAX_CONTEXT = 4_000
MAX_HISTORY = 30
AUTO = "auto"

PAGES = (
    "/workspace (home)",
    "/databases/workbook, /databases/tables (SQL workbooks and connections)",
    "/api-client (HTTP collections, environments, history)",
    "/api-studio (OpenAPI workspaces)",
    "/tunnels (SSH tunnels and routes)",
    "/load-testing",
    "/schedules",
    "/tools, /tools/<toolId>, /tools/<toolId>/edit (custom tools)",
    "/settings, /account",
    "/admin (platform admins only)",
)


def mask_key(api_key: str) -> str:
    if len(api_key) <= 8:
        return "••••"
    return f"{api_key[:4]}…{api_key[-4:]}"


def validate_base_url(
    provider: str, base_url: str | None, *, allow_loopback: bool = True
) -> str | None:
    if provider == "openai_compatible" and not base_url:
        raise TesterError(
            "ai.base_url", "A base URL is required for a compatible endpoint.", 400
        )
    if provider != "openai_compatible" or not base_url:
        return None
    raw = base_url.strip()
    parsed = urlsplit(raw)
    if parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise TesterError(
            "ai.base_url",
            "Base URL must not include credentials, query strings, or fragments.",
            400,
        )
    host = (parsed.hostname or "").lower()
    if not host:
        raise TesterError("ai.base_url", "Enter a valid base URL hostname.", 400)
    try:
        norm = validate_target_host(host, allow_bastion_loopback=allow_loopback)
    except TesterError as exc:
        raise TesterError("ai.base_url", exc.message, 400) from exc
    if is_blocked_name(norm) or is_blocked_address(norm):
        raise TesterError(
            "ai.base_url", "Reserved or metadata endpoints are not allowed.", 400
        )
    local = norm in {"127.0.0.1", "localhost", "::1"}
    if parsed.scheme == "https" or (
        parsed.scheme == "http" and local and allow_loopback
    ):
        return raw.rstrip("/")
    raise TesterError(
        "ai.base_url", "Base URL must be https, or http on localhost.", 400
    )


class PartsRecorder:
    """Folds stream events into the message parts stored with a reply."""

    def __init__(self) -> None:
        self.parts: list[dict[str, Any]] = []

    def apply(self, event: dict[str, Any]) -> None:
        kind = event.get("type")
        if kind in {"text", "reasoning"}:
            delta = str(event.get("delta", ""))
            if self.parts and self.parts[-1]["type"] == kind:
                self.parts[-1]["text"] += delta
            else:
                self.parts.append({"type": kind, "text": delta})
        elif kind == "tool":
            body = {k: v for k, v in event.items() if k != "type"}
            for part in self.parts:
                if part["type"] == "tool" and part.get("id") == body.get("id"):
                    part.update(body)
                    return
            self.parts.append({"type": "tool", **body})
        elif kind in {"ui", "action", "error", "openui"}:
            self.parts.append(dict(event))

    @property
    def text(self) -> str:
        return "".join(p["text"] for p in self.parts if p["type"] == "text").strip()


def history_message(
    role: str, content: str, parts: list[dict[str, Any]] | None
) -> Message:
    if role != "assistant" or not parts:
        return Message(role, content)
    notes: list[str] = []
    for part in parts:
        if part.get("type") == "openui":
            mode = part.get("mode", "present")
            ui_snippet = str(part.get("ui") or "").strip().replace("\n", " ")[:150]
            notes.append(f"- OpenUI {mode}: {ui_snippet}")
            continue
        if part.get("type") != "tool":
            continue
        args = json.dumps(part.get("args", {}), default=str)[:300]
        if part.get("status") == "completed":
            outcome = json.dumps(part.get("result"), default=str)[:1_500]
        else:
            outcome = str(part.get("error") or part.get("status"))
        notes.append(f"- {part.get('name')}({args}) -> {outcome}")
    if not notes:
        return Message(role, content)
    return Message(
        role, f"{content}\n\n[Tool calls in this reply]\n" + "\n".join(notes)
    )


class AIService:
    def __init__(
        self, writer: DatabaseWriter, vault: AIKeyVault, app_state: Any, data_root: Path
    ) -> None:
        self._writer = writer
        self._vault = vault
        self._state = app_state
        self.approvals = ApprovalRegistry()
        self.cursor = CursorBridge(data_root / "ai-cursor")
        self._models = ModelCache()
        self._tasks: set[asyncio.Task[Any]] = set()

    async def close(self) -> None:
        for task in list(self._tasks):
            task.cancel()
        await self.cursor.close()

    # --- providers ------------------------------------------------------------

    async def overview(self, user_id: str) -> dict[str, Any]:
        result = await self._writer.execute_write(lambda conn: _overview(conn, user_id))
        if any(p["id"] == "cursor" and p["configured"] for p in result["providers"]):
            self.cursor.warm()
        return result

    async def save_credential(
        self, user_id: str, *, provider: str, api_key: str, base_url: str | None
    ) -> dict[str, Any]:
        if provider not in PROVIDERS:
            raise TesterError("ai.provider", "Unsupported provider.", 400)
        key = api_key.strip()
        if len(key) < 8 or len(key) > 1024:
            raise TesterError("ai.api_key", "API key length is invalid.", 400)
        url = validate_base_url(
            provider,
            base_url,
            allow_loopback=(
                base_url is not None
                and urlsplit(base_url.strip()).port == 11434
                or bool(
                    getattr(getattr(self._state, "settings", None), "dev_mode", False)
                )
                or self._is_platform_admin(user_id)
            ),
        )
        try:
            models = await list_models(provider, key, url, self.cursor)
        except TesterError as exc:
            # Compatible servers do not always implement /models; only a rejected key is fatal.
            if provider != "openai_compatible" or exc.code == "ai.key_rejected":
                raise
            models = []
        self._models.drop_user(user_id, provider)
        self._models.put((user_id, provider, mask_key(key)), models)
        sealed = self._vault.seal(key, user_id=user_id, provider=provider)
        masked = mask_key(key)
        now = _now()

        def write(conn: apsw.Connection) -> dict[str, Any]:
            with conn:
                conn.execute(
                    """
                    INSERT INTO ai_credentials (
                        id, user_id, provider, base_url, model, key_encrypted,
                        key_version, masked_key, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, 'auto', ?, 1, ?, ?, ?)
                    ON CONFLICT (user_id, provider) DO UPDATE SET
                        base_url = excluded.base_url,
                        key_encrypted = excluded.key_encrypted,
                        masked_key = excluded.masked_key,
                        updated_at = excluded.updated_at
                    """,
                    (
                        str(uuid_utils.uuid7()),
                        user_id,
                        provider,
                        url,
                        sealed,
                        masked,
                        now,
                        now,
                    ),
                )
                _set_active(conn, user_id, provider)
            return _overview(conn, user_id)

        return await self._writer.execute_write(write)

    async def delete_credential(self, user_id: str, provider: str) -> dict[str, Any]:
        self._models.drop_user(user_id, provider)

        def write(conn: apsw.Connection) -> dict[str, Any]:
            with conn:
                conn.execute(
                    "DELETE FROM ai_credentials WHERE user_id = ? AND provider = ?",
                    (user_id, provider),
                )
                active = conn.execute(
                    "SELECT provider FROM ai_preferences WHERE user_id = ?", (user_id,)
                ).fetchone()
                if active and active[0] == provider:
                    other = conn.execute(
                        "SELECT provider FROM ai_credentials WHERE user_id = ? "
                        "ORDER BY updated_at DESC LIMIT 1",
                        (user_id,),
                    ).fetchone()
                    if other:
                        _set_active(conn, user_id, other[0])
                    else:
                        conn.execute(
                            "DELETE FROM ai_preferences WHERE user_id = ?", (user_id,)
                        )
            return _overview(conn, user_id)

        return await self._writer.execute_write(write)

    async def set_preference(
        self, user_id: str, provider: str, model: str
    ) -> dict[str, Any]:
        choice = model.strip() or AUTO
        if len(choice) > 200:
            raise TesterError("ai.model", "Model name is too long.", 400)

        def write(conn: apsw.Connection) -> dict[str, Any]:
            with conn:
                conn.execute(
                    "UPDATE ai_credentials SET model = ? WHERE user_id = ? AND provider = ?",
                    (choice, user_id, provider),
                )
                if conn.changes() == 0:
                    raise TesterError(
                        "ai.not_configured", "Add a key for this provider first.", 409
                    )
                _set_active(conn, user_id, provider)
            return _overview(conn, user_id)

        return await self._writer.execute_write(write)

    async def models(self, user_id: str, provider: str) -> dict[str, Any]:
        cred = await self._credential(user_id, provider)
        models = await self._model_list(user_id, cred)
        return {
            "provider": provider,
            "models": [{"id": m.id, "label": m.label} for m in models],
            "auto": auto_model(provider, models),
            "selected": cred["model"],
        }

    async def _model_list(self, user_id: str, cred: dict[str, Any]) -> list[Model]:
        key = (user_id, cred["provider"], cred["masked_key"])
        cached = self._models.get(key)
        if cached is not None:
            return cached
        try:
            models = await list_models(
                cred["provider"],
                self._open_key(user_id, cred),
                cred["base_url"],
                self.cursor,
            )
        except TesterError:
            if cred["provider"] == "openai_compatible":
                models = []
            else:
                raise
        self._models.put(key, models)
        return models

    async def _credential(self, user_id: str, provider: str | None) -> dict[str, Any]:
        cred = await self._writer.execute_write(
            lambda conn: _load_credential(conn, user_id, provider)
        )
        if cred is None:
            raise TesterError(
                "ai.not_configured", "Add an API key in the assistant settings.", 409
            )
        return cred

    def _open_key(self, user_id: str, cred: dict[str, Any]) -> str:
        try:
            return self._vault.open(
                cred["key_encrypted"],
                user_id=user_id,
                provider=cred["provider"],
                key_version=int(cred.get("key_version") or 1),
            )
        except ValueError as exc:
            raise TesterError(
                "ai.key", "Stored API key could not be decrypted.", 500
            ) from exc

    def _is_platform_admin(self, user_id: str) -> bool:
        from server.database.connection import open_connection
        from server.paths import get_db_path

        conn = open_connection(get_db_path())
        try:
            row = conn.execute(
                "SELECT platform_role FROM users WHERE id = ?", (user_id,)
            ).fetchone()
            return bool(row and str(row[0]) == "admin")
        finally:
            conn.close()

    # --- conversations --------------------------------------------------------

    async def conversations(self, user_id: str) -> list[dict[str, Any]]:
        def read(conn: apsw.Connection) -> list[dict[str, Any]]:
            rows = conn.execute(
                """
                SELECT id, title, provider, model, updated_at FROM ai_conversations
                WHERE user_id = ? ORDER BY updated_at DESC LIMIT 200
                """,
                (user_id,),
            ).fetchall()
            return [
                {
                    "id": r[0],
                    "title": r[1],
                    "provider": r[2],
                    "model": r[3],
                    "updatedAt": r[4],
                }
                for r in rows
            ]

        return await self._writer.execute_write(read)

    async def conversation(self, user_id: str, conversation_id: str) -> dict[str, Any]:
        def read(conn: apsw.Connection) -> dict[str, Any]:
            row = _owned(conn, user_id, conversation_id)
            messages = []
            for msg_id, role, content, parts, created in conn.execute(
                """
                SELECT id, role, content, parts_json, created_at FROM ai_messages
                WHERE conversation_id = ? ORDER BY created_at ASC, id ASC
                """,
                (conversation_id,),
            ):
                messages.append(
                    {
                        "id": msg_id,
                        "role": role,
                        "content": content,
                        "parts": json.loads(parts) if parts else None,
                        "createdAt": created,
                    }
                )
            return {
                "id": row[0],
                "title": row[1],
                "provider": row[2],
                "model": row[3],
                "messages": messages,
            }

        return await self._writer.execute_write(read)

    async def rename(self, user_id: str, conversation_id: str, title: str) -> None:
        clean = title.strip().replace("\n", " ")[:120]
        if not clean:
            raise TesterError("ai.title", "Title is required.", 400)

        def write(conn: apsw.Connection) -> None:
            _owned(conn, user_id, conversation_id)
            conn.execute(
                "UPDATE ai_conversations SET title = ? WHERE id = ?",
                (clean, conversation_id),
            )

        await self._writer.execute_write(write)

    async def delete_conversation(self, user_id: str, conversation_id: str) -> None:
        def write(conn: apsw.Connection) -> None:
            _owned(conn, user_id, conversation_id)
            conn.execute(
                "DELETE FROM ai_conversations WHERE id = ?", (conversation_id,)
            )

        await self._writer.execute_write(write)
        self.approvals.forget_conversation(user_id, conversation_id)

    def answer_approval(
        self, user_id: str, approval_id: str, approve: bool, remember: bool
    ) -> None:
        if not self.approvals.resolve(
            user_id, approval_id, Decision(approve, remember)
        ):
            raise TesterError("ai.approval", "This approval is no longer pending.", 404)

    # --- chat -----------------------------------------------------------------

    async def chat(
        self,
        actor: Actor,
        *,
        prompt: str,
        conversation_id: str | None,
        provider: str | None,
        model: str | None,
        route: str | None,
        page_title: str | None,
        selection: str | None,
    ) -> AsyncIterator[dict[str, Any]]:
        text = prompt.strip()
        if not text or len(text) > MAX_PROMPT:
            raise TesterError("ai.prompt", "Prompt is empty or too long.", 400)
        user_id = actor.user_id
        cred = await self._credential(user_id, provider)
        provider_id = cred["provider"]
        chosen = (model or cred["model"] or AUTO).strip()
        if chosen == AUTO:
            try:
                chosen = (
                    auto_model(provider_id, await self._model_list(user_id, cred)) or ""
                )
            except TesterError:
                chosen = FALLBACK_MODELS.get(provider_id, "")
            if not chosen:
                raise TesterError(
                    "ai.model", "Pick a model for this endpoint in the model menu.", 400
                )
        api_key = self._open_key(user_id, cred)

        conv_id = await self._ensure_conversation(
            user_id, conversation_id, text, provider_id, chosen
        )
        history = await self._writer.execute_write(lambda conn: _history(conn, conv_id))
        user_message_id = await self._writer.execute_write(
            lambda conn: _insert_message(conn, conv_id, "user", text, None)
        )

        queue: asyncio.Queue[dict[str, Any] | None] = asyncio.Queue()
        recorder = PartsRecorder()

        async def emit(event: dict[str, Any]) -> None:
            recorder.apply(event)
            await queue.put(event)

        ctx = ToolContext.from_state(
            self._state, assistant_actor(actor), f"ai-{uuid_utils.uuid7()}"
        )
        specs = build_specs(ctx)
        toolbox = Toolbox(ctx, specs, self.approvals, user_id, conv_id, emit)
        sinks = TurnSinks(
            text=lambda d: emit({"type": "text", "delta": d}),
            reasoning=lambda d: emit({"type": "reasoning", "delta": d}),
            run_tool=toolbox.run,
        )
        system = _system_prompt(actor, route, page_title, selection)

        async def produce() -> None:
            try:
                if provider_id == "cursor":
                    await run_cursor_turn(
                        self.cursor,
                        user_id,
                        api_key,
                        chosen,
                        _flatten_prompt(system, history, text),
                        specs,
                        sinks,
                    )
                else:
                    await run_http_turn(
                        provider_id,
                        api_key,
                        cred["base_url"],
                        chosen,
                        system,
                        [*history, Message("user", text)],
                        specs,
                        sinks,
                    )
            except asyncio.CancelledError:
                await emit({"type": "error", "message": "Stopped."})
                raise
            except TesterError as exc:
                await emit({"type": "error", "message": exc.message})
            except Exception:
                logger.exception("Assistant turn failed")
                await emit(
                    {"type": "error", "message": "The assistant failed unexpectedly."}
                )
            finally:
                parts = recorder.parts
                if parts:
                    with contextlib.suppress(Exception):
                        await self._writer.execute_write(
                            lambda conn: _insert_message(
                                conn, conv_id, "assistant", recorder.text, parts
                            )
                        )
                await queue.put(None)

        task = asyncio.create_task(produce())
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

        yield {
            "type": "start",
            "conversationId": conv_id,
            "userMessageId": user_message_id,
            "provider": provider_id,
            "model": chosen,
        }
        try:
            while True:
                event = await queue.get()
                if event is None:
                    break
                yield event
            yield {"type": "done"}
        finally:
            if not task.done():
                task.cancel()

    async def _ensure_conversation(
        self,
        user_id: str,
        conversation_id: str | None,
        title_source: str,
        provider: str,
        model: str,
    ) -> str:
        def write(conn: apsw.Connection) -> str:
            now = _now()
            if conversation_id:
                _owned(conn, user_id, conversation_id)
                conn.execute(
                    "UPDATE ai_conversations SET updated_at = ?, provider = ?, model = ? "
                    "WHERE id = ?",
                    (now, provider, model, conversation_id),
                )
                return conversation_id
            new_id = str(uuid_utils.uuid7())
            title = title_source.strip().replace("\n", " ")[:80] or "New chat"
            conn.execute(
                """
                INSERT INTO ai_conversations
                    (id, user_id, title, provider, model, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (new_id, user_id, title, provider, model, now, now),
            )
            return new_id

        return await self._writer.execute_write(write)


OPENUI_GRAMMAR_PROMPT = """OpenUI Lang Guidelines:
- For structured data or metrics, invoke present_openui with compact OpenUI Lang code:
  root = Card([header, table, actions])
- Catalog: Card([children]), CardHeader(title, subtitle?), DataTable(columns, rows), Stats([items]), Stat(label, value, tone?), Callout(text, tone?, title?), StatusBadge(label, status?), Actions([buttons]), ActionButton(label, action, variant?), Form(title, [fields], submitLabel?, actionPrompt?).
- Actions: @ToAssistant("message") to resume conversation, @Navigate("/path") to open app route.
- For interactive parameter input or confirmation before actions, invoke prompt_openui with Form(...)."""


def _now() -> int:
    return int(time.time() * 1000)


def _system_prompt(
    actor: Actor, route: str | None, page_title: str | None, selection: str | None
) -> str:
    lines = [
        "You are Tester Assistant, the built-in agent of Tester: a developer workbench for "
        "SQL workbooks and database connections, API Client and API Studio, SSH tunnels, "
        "load testing, schedules and custom tools.",
        f"You act as {actor.full_name} <{actor.email}> with exactly their permissions"
        + (f" in team {actor.team_id}." if actor.team_id else "."),
        "Work like an IDE agent:",
        "- Use tools to look things up and to do the work; chain calls when needed. "
        "Never invent ids, rows or results.",
        "- Reads run immediately. Changes pause for the user's approval in the chat, so call "
        "the tool directly instead of asking for permission in text.",
        "- SQL that changes data or schema needs allowWrites=true.",
        "- Prefer present_openui over raw markdown tables to stream rich generative UI cards, "
        "tabular query results, and status badges using OpenUI Lang (e.g. root = Card([header, table])).",
        "- Use prompt_openui to present interactive forms or confirmation cards that require user choices via @ToAssistant(...).",
        "- Present tables, inventories, metrics and comparisons with render_ui; add an "
        "'actions' block for useful next steps. Keep prose short and use markdown.",
        "- Use navigate to open the relevant page when it helps. Pages: "
        + "; ".join(PAGES),
        "- Never print secrets or API keys.",
        f"Current time: {datetime.now(UTC).isoformat(timespec='seconds')}",
    ]
    page = (route or "").strip()[:300]
    if page:
        title = (page_title or "").strip()[:200]
        lines.append(f"The user is on {page}" + (f" ({title})." if title else "."))
    excerpt = (selection or "").strip()[:MAX_CONTEXT]
    if excerpt:
        lines.append(f"Selected text on the page:\n{excerpt}")
    lines.append(OPENUI_GRAMMAR_PROMPT)
    return "\n".join(lines)


def _flatten_prompt(system: str, history: list[Message], prompt: str) -> str:
    parts = [f"<instructions>\n{system}\n</instructions>"]
    if history:
        convo = "\n\n".join(
            f"{'User' if m.role == 'user' else 'Assistant'}: {m.content}"
            for m in history
        )
        parts.append(f"<conversation>\n{convo}\n</conversation>")
    parts.append(prompt)
    return "\n\n".join(parts)


def _set_active(conn: apsw.Connection, user_id: str, provider: str) -> None:
    conn.execute(
        """
        INSERT INTO ai_preferences (user_id, provider, updated_at) VALUES (?, ?, ?)
        ON CONFLICT (user_id) DO UPDATE SET
            provider = excluded.provider, updated_at = excluded.updated_at
        """,
        (user_id, provider, _now()),
    )


def _overview(conn: apsw.Connection, user_id: str) -> dict[str, Any]:
    saved = {
        row[0]: {"model": row[1], "baseUrl": row[2], "maskedKey": row[3]}
        for row in conn.execute(
            "SELECT provider, model, base_url, masked_key FROM ai_credentials WHERE user_id = ?",
            (user_id,),
        )
    }
    active_row = conn.execute(
        "SELECT provider FROM ai_preferences WHERE user_id = ?", (user_id,)
    ).fetchone()
    active = active_row[0] if active_row and active_row[0] in saved else None
    if active is None and saved:
        active = next(iter(saved))
    return {
        "active": active,
        "providers": [
            {
                "id": pid,
                "label": label,
                "configured": pid in saved,
                **saved.get(pid, {"model": None, "baseUrl": None, "maskedKey": None}),
            }
            for pid, label in PROVIDERS.items()
        ],
    }


def _load_credential(
    conn: apsw.Connection, user_id: str, provider: str | None
) -> dict[str, Any] | None:
    if provider is None:
        active = conn.execute(
            "SELECT provider FROM ai_preferences WHERE user_id = ?", (user_id,)
        ).fetchone()
        provider = active[0] if active else None
    query = (
        "SELECT provider, model, base_url, key_encrypted, masked_key, key_version FROM ai_credentials "
        "WHERE user_id = ?"
    )
    params: tuple[Any, ...] = (user_id,)
    if provider:
        query += " AND provider = ?"
        params = (user_id, provider)
    row = conn.execute(query + " ORDER BY updated_at DESC LIMIT 1", params).fetchone()
    if row is None:
        return None
    return {
        "provider": row[0],
        "model": row[1] or AUTO,
        "base_url": row[2],
        "key_encrypted": bytes(row[3]),
        "masked_key": row[4],
        "key_version": int(row[5] or 1),
    }


def _owned(
    conn: apsw.Connection, user_id: str, conversation_id: str
) -> tuple[Any, ...]:
    row = conn.execute(
        "SELECT id, title, provider, model FROM ai_conversations WHERE id = ? AND user_id = ?",
        (conversation_id, user_id),
    ).fetchone()
    if row is None:
        raise TesterError("ai.conversation", "Conversation was not found.", 404)
    return tuple(row)


def _history(conn: apsw.Connection, conversation_id: str) -> list[Message]:
    rows = conn.execute(
        """
        SELECT role, content, parts_json FROM ai_messages
        WHERE conversation_id = ? ORDER BY created_at DESC, id DESC LIMIT ?
        """,
        (conversation_id, MAX_HISTORY),
    ).fetchall()
    out = []
    for role, content, parts in reversed(rows):
        out.append(
            history_message(
                str(role), str(content), json.loads(str(parts)) if parts else None
            )
        )
    # Providers expect the transcript to start with a user turn.
    while out and out[0].role != "user":
        out.pop(0)
    return out


def _insert_message(
    conn: apsw.Connection,
    conversation_id: str,
    role: str,
    content: str,
    parts: list[dict[str, Any]] | None,
) -> str:
    message_id = str(uuid_utils.uuid7())
    now = _now()
    conn.execute(
        """
        INSERT INTO ai_messages (id, conversation_id, role, content, parts_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (
            message_id,
            conversation_id,
            role,
            content,
            json.dumps(parts, default=str) if parts is not None else None,
            now,
        ),
    )
    conn.execute(
        "UPDATE ai_conversations SET updated_at = ? WHERE id = ?",
        (now, conversation_id),
    )
    return message_id
