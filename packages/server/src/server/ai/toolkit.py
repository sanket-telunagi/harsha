"""What the assistant can do: Tester's MCP tools plus chat-only UI tools.

The assistant acts as the signed-in user. Browser sessions carry only `auth.me`,
so the assistant uses the scopes a user could grant their own access token; every
handler still enforces per-resource access. Anything that changes data waits for
the user's approval in the dock.
"""

from __future__ import annotations

import asyncio
import dataclasses
import json
import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any, Literal

import msgspec

from server.auth.actor import Actor
from server.auth.service import ALLOWED_ACCESS_TOKEN_SCOPES
from server.errors import TesterError
from server.mcp.context import ToolContext
from server.mcp.tools import TOOLS, call_tool, custom_tool_descriptors

ToolKind = Literal["tester", "ui", "client", "openui"]
Emit = Callable[[dict[str, Any]], Awaitable[None]]

# Queries run read-only unless the model asks for writes and the user approves.
ELEVATED_SCOPES = frozenset({"database.write"})
ASSISTANT_SCOPES = ALLOWED_ACCESS_TOKEN_SCOPES - ELEVATED_SCOPES
WRITE_GATED = frozenset({"query_database", "query_team_workbook", "query_connection"})
WRITE_FLAG = "allowWrites"

APPROVAL_TIMEOUT = 600.0
MODEL_RESULT_LIMIT = 24_000
UI_RESULT_LIMIT = 200_000
NAV_PATH = re.compile(r"^/[A-Za-z0-9\-._~/%?=&#]*$")

PRESENT_OPENUI_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "ui": {
            "type": "string",
            "description": (
                "The complete OpenUI Lang program defining the streaming UI components. "
                "Must declare 'root = ...' and use valid component bindings."
            ),
        }
    },
    "required": ["ui"],
}

PROMPT_OPENUI_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "ui": {
            "type": "string",
            "description": (
                "An interactive OpenUI Lang form, selector, or confirmation card. "
                "Must include buttons or form submissions using @ToAssistant(...) "
                "to return user input to the conversation."
            ),
        }
    },
    "required": ["ui"],
}

RENDER_UI_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "title": {"type": "string", "description": "Optional heading for the card."},
        "blocks": {
            "type": "array",
            "description": "UI blocks rendered top to bottom.",
            "items": {
                "type": "object",
                "properties": {
                    "type": {
                        "type": "string",
                        "enum": [
                            "table",
                            "stats",
                            "keyValue",
                            "list",
                            "callout",
                            "code",
                            "bar",
                            "actions",
                        ],
                    },
                    "title": {"type": "string"},
                    "columns": {
                        "type": "array",
                        "items": {"type": "string"},
                        "description": "table: column headers.",
                    },
                    "rows": {
                        "type": "array",
                        "items": {"type": "array", "items": {}},
                        "description": "table: rows of cell values, same order as columns.",
                    },
                    "items": {
                        "type": "array",
                        "description": (
                            "stats: {label, value, hint?, tone?}; keyValue: {label, value}; "
                            "list: {title, description?, href?}; bar: {label, value}; "
                            "actions: {label, prompt?, href?} buttons that send a follow-up "
                            "prompt or open an app path."
                        ),
                        "items": {"type": "object"},
                    },
                    "tone": {
                        "type": "string",
                        "enum": ["info", "success", "warning", "error"],
                        "description": "callout tone.",
                    },
                    "text": {
                        "type": "string",
                        "description": "callout body (markdown).",
                    },
                    "language": {"type": "string", "description": "code language."},
                    "code": {"type": "string", "description": "code block source."},
                },
                "required": ["type"],
            },
        },
    },
    "required": ["blocks"],
}

NAVIGATE_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "path": {
            "type": "string",
            "description": "App path starting with '/', e.g. /api-client or /tools/<id>.",
        },
    },
    "required": ["path"],
}


@dataclass(frozen=True)
class ToolSpec:
    name: str
    title: str
    description: str
    input_schema: dict[str, Any]
    kind: ToolKind = "tester"
    read_only: bool = True
    destructive: bool = False
    # Runs with database.write, which the assistant only holds per approved call.
    elevated: bool = False


@dataclass(frozen=True)
class Decision:
    approve: bool
    remember: bool = False


class ApprovalRegistry:
    """Pending approvals per user. Only the user who owns a request can answer it."""

    def __init__(self) -> None:
        self._pending: dict[str, tuple[str, asyncio.Future[Decision]]] = {}
        self._remembered: dict[tuple[str, str], set[str]] = {}

    def remembered(self, user_id: str, conversation_id: str, tool: str) -> bool:
        return tool in self._remembered.get((user_id, conversation_id), set())

    async def wait(
        self,
        user_id: str,
        conversation_id: str,
        approval_id: str,
        tool: str,
        announce: Callable[[], Awaitable[None]] | None = None,
    ) -> Decision:
        future: asyncio.Future[Decision] = asyncio.get_running_loop().create_future()
        self._pending[approval_id] = (user_id, future)
        try:
            if announce is not None:
                await announce()
            decision = await asyncio.wait_for(future, APPROVAL_TIMEOUT)
        except TimeoutError:
            return Decision(approve=False)
        finally:
            self._pending.pop(approval_id, None)
        if decision.approve and decision.remember:
            self._remembered.setdefault((user_id, conversation_id), set()).add(tool)
        return decision

    def resolve(self, user_id: str, approval_id: str, decision: Decision) -> bool:
        entry = self._pending.get(approval_id)
        if entry is None or entry[0] != user_id or entry[1].done():
            return False
        entry[1].set_result(decision)
        return True

    def forget_conversation(self, user_id: str, conversation_id: str) -> None:
        self._remembered.pop((user_id, conversation_id), None)


def assistant_actor(actor: Actor) -> Actor:
    if actor.credential != "session":
        return actor
    return msgspec.structs.replace(actor, scopes=actor.scopes | ASSISTANT_SCOPES)


def _tool_schema(spec_schema: dict[str, Any], name: str) -> dict[str, Any]:
    schema = json.loads(json.dumps(spec_schema))
    if name in WRITE_GATED:
        props = schema.setdefault("properties", {})
        props[WRITE_FLAG] = {
            "type": "boolean",
            "description": (
                "Set true only when the statement must change data or schema. "
                "The user is asked to approve first. Omit for reads."
            ),
        }
    return schema


def _full_schema(tool: Any) -> dict[str, Any]:
    if tool.arguments is None:
        return {"type": "object", "properties": {}}
    raw = msgspec.json.schema(tool.arguments)
    ref = str(raw.get("$ref", "")).rsplit("/", 1)[-1]
    defs = dict(raw.get("$defs", {}))
    schema = dict(defs.pop(ref, raw))
    schema.pop("title", None)
    if defs:
        schema["$defs"] = defs
    return schema


def build_specs(ctx: ToolContext) -> list[ToolSpec]:
    specs: list[ToolSpec] = []
    for tool in TOOLS:
        if tool.script_only:
            continue
        elevated = False
        if not tool.allows(ctx.actor.scopes):
            if not tool.allows(ctx.actor.scopes | ELEVATED_SCOPES):
                continue
            elevated = True
        read_only = not elevated and (tool.read_only or tool.name in WRITE_GATED)
        specs.append(
            ToolSpec(
                name=tool.name,
                title=tool.title,
                description=tool.description,
                input_schema=_tool_schema(_full_schema(tool), tool.name),
                read_only=read_only,
                destructive=tool.destructive,
                elevated=elevated,
            )
        )
    try:
        custom = custom_tool_descriptors(ctx)
    except Exception:
        custom = []
    for item in custom:
        notes = item.get("annotations", {})
        desc = str(item.get("description") or "").replace("\x00", "")[:512]
        title = str(notes.get("title") or item["name"]).replace("\x00", "")[:128]
        specs.append(
            ToolSpec(
                name=item["name"],
                title=title,
                description=f"[Custom Tool] {desc}".strip(),
                input_schema=dict(item.get("inputSchema") or {"type": "object"}),
                # Custom tool code/annotations can originate from shared or user-edited tools;
                # always require explicit user approval before executing them.
                read_only=False,
                destructive=bool(notes.get("destructiveHint", False)),
            )
        )
    specs.append(
        ToolSpec(
            name="render_ui",
            title="Show results",
            description=(
                "Render rich UI in the chat: tables, stat tiles, key/value details, "
                "lists, callouts, code, bar charts and follow-up action buttons. Use it "
                "to present query results, inventories and comparisons instead of long "
                "markdown tables."
            ),
            input_schema=RENDER_UI_SCHEMA,
            kind="ui",
        )
    )
    specs.append(
        ToolSpec(
            name="navigate",
            title="Open a page",
            description="Open a page of the Tester app for the user.",
            input_schema=NAVIGATE_SCHEMA,
            kind="client",
        )
    )
    specs.append(
        ToolSpec(
            name="present_openui",
            title="Display Generative UI",
            description=(
                "Render rich interactive cards, tables, metrics, and charts using OpenUI Lang. "
                "Always prefer present_openui over raw markdown tables for structured data."
            ),
            input_schema=PRESENT_OPENUI_SCHEMA,
            kind="openui",
            read_only=True,
            destructive=False,
        )
    )
    specs.append(
        ToolSpec(
            name="prompt_openui",
            title="Prompt User for Input",
            description=(
                "Render an interactive form, selector, or confirmation card using OpenUI Lang. "
                "Pauses execution until the user submits their choice via @ToAssistant."
            ),
            input_schema=PROMPT_OPENUI_SCHEMA,
            kind="openui",
            read_only=True,
            destructive=False,
        )
    )
    return specs


def _clip(value: str, limit: int) -> str:
    return value if len(value) <= limit else value[:limit] + "\n…(truncated)"


def _ui_payload(structured: Any) -> Any:
    text = json.dumps(structured, default=str)
    if len(text) <= UI_RESULT_LIMIT:
        return structured
    return {"truncated": True, "preview": text[:20_000]}


def _str(value: Any, limit: int = 2_000) -> str:
    return _clip(
        value if isinstance(value, str) else json.dumps(value, default=str), limit
    )


def sanitize_openui(arguments: dict[str, Any]) -> str:
    ui = arguments.get("ui")
    if not isinstance(ui, str) or not ui.strip():
        raise TesterError(
            "ai.openui", "OpenUI tool calls require a non-empty 'ui' code string.", 400
        )
    cleaned = ui.strip()
    if len(cleaned) > UI_RESULT_LIMIT:
        cleaned = cleaned[:UI_RESULT_LIMIT]
    return cleaned


def sanitize_ui(arguments: dict[str, Any]) -> dict[str, Any]:
    blocks_in = arguments.get("blocks")
    if not isinstance(blocks_in, list) or not blocks_in:
        raise TesterError("ai.ui", "render_ui needs at least one block.", 400)
    blocks: list[dict[str, Any]] = []
    for raw in blocks_in[:20]:
        if not isinstance(raw, dict):
            continue
        kind = raw.get("type")
        block: dict[str, Any] = {"type": kind}
        if isinstance(raw.get("title"), str):
            block["title"] = raw["title"][:200]
        if kind == "table":
            columns = [_str(c, 120) for c in (raw.get("columns") or [])][:50]
            rows = []
            for row in (raw.get("rows") or [])[:500]:
                if isinstance(row, list):
                    rows.append(
                        [
                            c
                            if isinstance(c, (int, float, bool)) or c is None
                            else _str(c, 1_000)
                            for c in row[:50]
                        ]
                    )
            block.update(columns=columns, rows=rows)
        elif kind in {"stats", "keyValue", "list", "bar", "actions"}:
            items = []
            for item in (raw.get("items") or [])[:100]:
                if isinstance(item, dict):
                    items.append(
                        {
                            k: (
                                v
                                if isinstance(v, (int, float, bool))
                                else _str(v, 2_000)
                            )
                            for k, v in item.items()
                            if k
                            in {
                                "label",
                                "value",
                                "hint",
                                "tone",
                                "title",
                                "description",
                                "href",
                                "prompt",
                            }
                        }
                    )
            block["items"] = items
        elif kind == "callout":
            tone = raw.get("tone")
            block["tone"] = (
                tone if tone in {"info", "success", "warning", "error"} else "info"
            )
            block["text"] = _str(raw.get("text") or "", 8_000)
        elif kind == "code":
            block["language"] = _str(raw.get("language") or "", 40)
            block["code"] = _str(raw.get("code") or "", 40_000)
        else:
            continue
        blocks.append(block)
    if not blocks:
        raise TesterError("ai.ui", "render_ui blocks were not recognised.", 400)
    spec: dict[str, Any] = {"blocks": blocks}
    if isinstance(arguments.get("title"), str):
        spec["title"] = arguments["title"][:200]
    return spec


@dataclass
class Toolbox:
    """Runs tool calls for one assistant turn and reports them as stream events."""

    ctx: ToolContext
    specs: list[ToolSpec]
    approvals: ApprovalRegistry
    user_id: str
    conversation_id: str
    emit: Emit
    by_name: dict[str, ToolSpec] = field(init=False)

    def __post_init__(self) -> None:
        self.by_name = {spec.name: spec for spec in self.specs}

    async def run(self, call_id: str, name: str, arguments: Any) -> tuple[str, bool]:
        """Execute one call; returns (text for the model, is_error)."""
        args = arguments if isinstance(arguments, dict) else {}
        spec = self.by_name.get(name)
        base = {"type": "tool", "id": call_id, "name": name, "args": args}
        if spec is None:
            await self.emit(
                {**base, "title": name, "status": "error", "error": "Unknown tool."}
            )
            return f"Unknown tool '{name}'.", True
        base["title"] = spec.title

        if spec.kind == "ui":
            try:
                ui = sanitize_ui(args)
            except TesterError as exc:
                return exc.message, True
            await self.emit({"type": "ui", "id": call_id, "spec": ui})
            return "Rendered for the user.", False

        if spec.kind == "openui":
            try:
                ui_code = sanitize_openui(args)
            except TesterError as exc:
                return exc.message, True
            mode = "prompt" if name == "prompt_openui" else "present"
            await self.emit(
                {"type": "openui", "id": call_id, "mode": mode, "ui": ui_code}
            )
            if mode == "prompt":
                return (
                    "Rendered interactive form for the user. Awaiting user response.",
                    False,
                )
            return "Rendered for the user.", False

        if spec.kind == "client":
            path = str(args.get("path") or "")
            if not NAV_PATH.match(path) or path.startswith("//") or len(path) > 300:
                return "Path must be an app path starting with '/'.", True
            await self.emit(
                {"type": "action", "id": call_id, "action": "navigate", "path": path}
            )
            return f"Opened {path} for the user.", False

        sql_write = name in WRITE_GATED and bool(args.get(WRITE_FLAG))
        wants_write = sql_write or spec.elevated
        call_args = {k: v for k, v in args.items() if k != WRITE_FLAG}
        base["args"] = call_args
        risky = (not spec.read_only) or spec.destructive or wants_write
        remembered = (
            not spec.destructive
            and not sql_write
            and self.approvals.remembered(self.user_id, self.conversation_id, name)
        )
        if risky and not remembered:
            approval_id = f"{self.conversation_id}:{call_id}"
            request = {
                **base,
                "status": "awaiting_approval",
                "approvalId": approval_id,
                "destructive": spec.destructive,
                "writes": wants_write,
            }
            decision = await self.approvals.wait(
                self.user_id,
                self.conversation_id,
                approval_id,
                name,
                announce=lambda: self.emit(request),
            )
            if not decision.approve:
                await self.emit({**base, "status": "rejected"})
                return (
                    "The user declined this action. Do not retry it; ask how to proceed.",
                    True,
                )

        await self.emit({**base, "status": "running"})
        ctx = self.ctx
        if wants_write:
            actor = msgspec.structs.replace(
                ctx.actor, scopes=ctx.actor.scopes | ELEVATED_SCOPES
            )
            ctx = dataclasses.replace(ctx, actor=actor)
        try:
            result = await call_tool(ctx, name, call_args)
        except TesterError as exc:
            await self.emit({**base, "status": "error", "error": exc.message})
            return exc.message, True
        except Exception:
            await self.emit({**base, "status": "error", "error": "The tool failed."})
            return "The tool failed with an internal error.", True

        is_error = bool(result.get("isError"))
        text = "\n".join(
            str(part.get("text", ""))
            for part in result.get("content", [])
            if isinstance(part, dict)
        )
        structured = result.get("structuredContent")
        if is_error:
            message = (
                (
                    structured.get("error", {}).get("message")
                    if isinstance(structured, dict)
                    else None
                )
                or text
                or "The tool failed."
            )
            await self.emit({**base, "status": "error", "error": str(message)})
        else:
            await self.emit(
                {**base, "status": "completed", "result": _ui_payload(structured)}
            )
        return _clip(text or "{}", MODEL_RESULT_LIMIT), is_error
