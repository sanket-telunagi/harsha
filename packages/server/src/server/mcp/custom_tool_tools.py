"""Platform tools that exist for custom tools: management, per-tool storage, and team mail."""

from __future__ import annotations

import asyncio
import smtplib
from email.message import EmailMessage
from typing import Annotated, Any

import apsw
import msgspec

from server.custom_tools.models import (
    BackendScriptConfig,
    ContainerInstanceNode,
    CreateCustomToolRequest,
    DefaultLaunchMode,
    ToolVisibility,
    UpdateCustomToolRequest,
    VariableDefinition,
)
from server.errors import TesterError
from server.mcp.context import ToolContext
from server.mcp.handlers import Arguments, Payload

StorageKey = Annotated[
    str, msgspec.Meta(min_length=1, max_length=200, description="Storage key.")
]

MAX_MAIL_RECIPIENTS = 20


# --- Per-tool storage ---


class StorageKeyArguments(Arguments, kw_only=True):
    key: StorageKey


class StoragePutArguments(Arguments, kw_only=True):
    key: StorageKey
    value: Annotated[Any, msgspec.Meta(description="Any JSON value, up to 1 MiB.")]


class StorageListArguments(Arguments, kw_only=True):
    prefix: Annotated[str, msgspec.Meta(max_length=200, description="Key prefix.")] = ""
    limit: Annotated[int, msgspec.Meta(ge=1, le=500)] = 100


async def tool_storage_get(ctx: ToolContext, args: StorageKeyArguments) -> Payload:
    value = ctx.require_custom_tools().storage_get(
        ctx.require_tool_id(), ctx.actor.user_id, args.key
    )
    return {"key": args.key, "value": value, "found": value is not None}


async def tool_storage_put(ctx: ToolContext, args: StoragePutArguments) -> Payload:
    await ctx.require_custom_tools().storage_put(
        ctx.require_tool_id(), ctx.actor.user_id, args.key, args.value
    )
    return {"key": args.key, "stored": True}


async def tool_storage_list(ctx: ToolContext, args: StorageListArguments) -> Payload:
    rows = ctx.require_custom_tools().repo.storage_list(
        ctx.require_tool_id(), ctx.actor.user_id, args.prefix, args.limit
    )
    return {"keys": [{"key": key, "updatedAt": updated} for key, updated in rows]}


async def tool_storage_delete(ctx: ToolContext, args: StorageKeyArguments) -> Payload:
    deleted = await ctx.require_custom_tools().repo.storage_delete(
        ctx.require_tool_id(), ctx.actor.user_id, args.key
    )
    return {"key": args.key, "deleted": deleted}


# --- Mail ---


class SendMailArguments(Arguments, kw_only=True):
    to: Annotated[
        list[str],
        msgspec.Meta(
            min_length=1,
            max_length=MAX_MAIL_RECIPIENTS,
            description="Recipient emails. Each must be an active member of your team.",
        ),
    ]
    subject: Annotated[str, msgspec.Meta(min_length=1, max_length=200)]
    body: Annotated[
        str, msgspec.Meta(max_length=100_000, description="Plain-text body.")
    ]


def _team_member_emails(conn: apsw.Connection, team_id: str) -> set[str]:
    rows = (
        conn.cursor()
        .execute(
            """
        SELECT lower(u.email) FROM team_members tm
        JOIN users u ON u.id = tm.user_id
        WHERE tm.team_id = ? AND tm.status = 'active' AND u.status = 'active'
        """,
            (team_id,),
        )
        .fetchall()
    )
    return {str(r[0]) for r in rows}


async def send_mail(ctx: ToolContext, args: SendMailArguments) -> Payload:
    settings = ctx.mail_settings
    if settings is None or not settings.host:
        raise TesterError(
            "mail.unavailable", "The platform mail server is not configured.", 503
        )
    team_id = ctx.actor.team_id
    if team_id is None:
        raise TesterError("auth.no_team", "Select a team before sending mail.", 409)
    recipients = sorted({address.strip().lower() for address in args.to})
    members = ctx.read(lambda conn: _team_member_emails(conn, team_id))
    outside = [address for address in recipients if address not in members]
    if outside:
        raise TesterError(
            "mail.recipient_forbidden",
            f"Recipients must be active members of your team: {', '.join(outside)}.",
            403,
        )

    msg = EmailMessage()
    msg["Subject"] = args.subject
    msg["From"] = settings.sender or "noreply@tester.local"
    msg["To"] = ", ".join(recipients)
    msg["Reply-To"] = ctx.actor.email
    msg.set_content(args.body)

    def deliver() -> None:
        with smtplib.SMTP(settings.host, settings.port, timeout=10) as server:
            if settings.tls:
                server.starttls()
            if settings.username and settings.password:
                server.login(settings.username, settings.password)
            server.send_message(msg)

    try:
        await asyncio.to_thread(deliver)
    except (OSError, smtplib.SMTPException) as exc:
        raise TesterError(
            "mail.delivery_failed", f"Mail delivery failed: {exc}", 502
        ) from exc
    return {"sent": True, "recipients": recipients}


# --- Custom Tools Management ---


class CreateCustomToolArguments(Arguments, kw_only=True):
    name: Annotated[
        str,
        msgspec.Meta(
            min_length=1,
            max_length=120,
            description="Name of the custom tool (1-120 characters).",
        ),
    ]
    description: Annotated[
        str,
        msgspec.Meta(
            max_length=500, description="Short summary of what this tool does."
        ),
    ] = ""
    icon: Annotated[
        str,
        msgspec.Meta(
            max_length=50,
            description="Lucide icon name (e.g. 'wrench', 'cpu', 'clock', 'globe').",
        ),
    ] = "wrench"
    visibility: Annotated[
        ToolVisibility,
        msgspec.Meta(
            description="Tool visibility level: 'private', 'team', 'shared', or 'public'."
        ),
    ] = "private"
    grid_col_span: Annotated[
        int,
        msgspec.Meta(
            ge=1, le=12, description="Bento grid column span in gallery (1-12)."
        ),
    ] = 2
    grid_row_span: Annotated[
        int,
        msgspec.Meta(ge=1, le=12, description="Bento grid row span in gallery (1-12)."),
    ] = 2
    default_launch_mode: Annotated[
        DefaultLaunchMode,
        msgspec.Meta(description="Launch mode: 'glance', 'modal', or 'new_tab'."),
    ] = "glance"
    layout: Annotated[
        ContainerInstanceNode | None,
        msgspec.Meta(
            description="Root container layout AST with widgets and nested containers."
        ),
    ] = None
    backend_script: Annotated[
        BackendScriptConfig | None,
        msgspec.Meta(
            description="Optional Python orchestration script configuration with actions."
        ),
    ] = None
    variables: Annotated[
        dict[str, VariableDefinition],
        msgspec.Meta(
            description="Variable schema definitions mapping variable name to metadata."
        ),
    ] = {}
    variable_values: Annotated[
        dict[str, Any],
        msgspec.Meta(
            description="Initial values for variables (secrets are encrypted in vault)."
        ),
    ] = {}


class ListCustomToolsArguments(Arguments, kw_only=True):
    visibility: (
        Annotated[
            ToolVisibility,
            msgspec.Meta(
                description="Filter by visibility: 'private', 'team', 'shared', or 'public'."
            ),
        ]
        | None
    ) = None
    search: str | None = None
    limit: Annotated[
        int,
        msgspec.Meta(
            ge=1, le=500, description="Maximum number of tools to return (1-500)."
        ),
    ] = 50
    offset: Annotated[
        int,
        msgspec.Meta(ge=0, description="Pagination offset."),
    ] = 0


class GetCustomToolArguments(Arguments, kw_only=True):
    tool_id: Annotated[
        str,
        msgspec.Meta(
            min_length=1, max_length=64, description="Custom tool ID (e.g. 'tool_...')."
        ),
    ]


class UpdateCustomToolArguments(Arguments, kw_only=True):
    tool_id: Annotated[
        str,
        msgspec.Meta(
            min_length=1, max_length=64, description="Custom tool ID to update."
        ),
    ]
    name: (
        Annotated[
            str,
            msgspec.Meta(min_length=1, max_length=120, description="New tool name."),
        ]
        | None
    ) = None
    description: (
        Annotated[
            str,
            msgspec.Meta(max_length=500, description="New description."),
        ]
        | None
    ) = None
    icon: (
        Annotated[
            str,
            msgspec.Meta(max_length=50, description="New Lucide icon name."),
        ]
        | None
    ) = None
    visibility: (
        Annotated[
            ToolVisibility,
            msgspec.Meta(
                description="New visibility: 'private', 'team', 'shared', or 'public'."
            ),
        ]
        | None
    ) = None
    grid_col_span: (
        Annotated[
            int,
            msgspec.Meta(ge=1, le=12, description="Bento grid column span (1-12)."),
        ]
        | None
    ) = None
    grid_row_span: (
        Annotated[
            int,
            msgspec.Meta(ge=1, le=12, description="Bento grid row span (1-12)."),
        ]
        | None
    ) = None
    default_launch_mode: (
        Annotated[
            DefaultLaunchMode,
            msgspec.Meta(description="Launch mode: 'glance', 'modal', or 'new_tab'."),
        ]
        | None
    ) = None
    layout: Annotated[
        ContainerInstanceNode | None,
        msgspec.Meta(description="Updated layout AST."),
    ] = None
    backend_script: Annotated[
        BackendScriptConfig | None,
        msgspec.Meta(description="Updated backend script configuration."),
    ] = None
    variables: Annotated[
        dict[str, VariableDefinition] | None,
        msgspec.Meta(description="Updated variable definitions schema."),
    ] = None
    variable_values: Annotated[
        dict[str, Any] | None,
        msgspec.Meta(description="Updated variable values."),
    ] = None


class DeleteCustomToolArguments(Arguments, kw_only=True):
    tool_id: Annotated[
        str,
        msgspec.Meta(
            min_length=1, max_length=64, description="Custom tool ID to delete."
        ),
    ]


class RunCustomToolArguments(Arguments, kw_only=True):
    tool_id: Annotated[
        str,
        msgspec.Meta(
            min_length=1, max_length=64, description="Custom tool ID to execute."
        ),
    ]
    action: Annotated[
        str,
        msgspec.Meta(
            min_length=1,
            max_length=120,
            description="Action function name in backend script (default: 'run').",
        ),
    ] = "run"
    parameters: Annotated[
        dict[str, Any],
        msgspec.Meta(
            description="Parameters / arguments passed to the action function."
        ),
    ] = {}


async def create_custom_tool(
    ctx: ToolContext, args: CreateCustomToolArguments
) -> Payload:
    service = ctx.require_custom_tools()
    req = CreateCustomToolRequest(
        name=args.name,
        description=args.description,
        icon=args.icon,
        visibility=args.visibility,
        grid_col_span=args.grid_col_span,
        grid_row_span=args.grid_row_span,
        default_launch_mode=args.default_launch_mode,
        layout=args.layout,
        backend_script=args.backend_script,
        variables=args.variables,
        variable_values=args.variable_values,
    )
    detail = await service.create_tool(ctx.actor, req, ctx.request_id)
    return {"tool": msgspec.to_builtins(detail)}


async def list_custom_tools(
    ctx: ToolContext, args: ListCustomToolsArguments
) -> Payload:
    service = ctx.require_custom_tools()
    tools = await service.list_tools(
        ctx.actor,
        visibility=args.visibility,
        search=args.search,
        limit=args.limit,
        offset=args.offset,
    )
    return {"tools": [msgspec.to_builtins(t) for t in tools]}


async def get_custom_tool(ctx: ToolContext, args: GetCustomToolArguments) -> Payload:
    service = ctx.require_custom_tools()
    detail = await service.get_tool(ctx.actor, args.tool_id)
    return {"tool": msgspec.to_builtins(detail)}


async def update_custom_tool(
    ctx: ToolContext, args: UpdateCustomToolArguments
) -> Payload:
    service = ctx.require_custom_tools()
    req = UpdateCustomToolRequest(
        name=args.name,
        description=args.description,
        icon=args.icon,
        visibility=args.visibility,
        grid_col_span=args.grid_col_span,
        grid_row_span=args.grid_row_span,
        default_launch_mode=args.default_launch_mode,
        layout=args.layout,
        backend_script=args.backend_script,
        variables=args.variables,
        variable_values=args.variable_values,
    )
    detail = await service.update_tool(ctx.actor, args.tool_id, req, ctx.request_id)
    return {"tool": msgspec.to_builtins(detail)}


async def delete_custom_tool(
    ctx: ToolContext, args: DeleteCustomToolArguments
) -> Payload:
    service = ctx.require_custom_tools()
    await service.delete_tool(ctx.actor, args.tool_id, ctx.request_id)
    return {"toolId": args.tool_id, "deleted": True}


async def run_custom_tool(ctx: ToolContext, args: RunCustomToolArguments) -> Payload:
    service = ctx.require_custom_tools()
    res = await service.execute_tool(
        actor=ctx.actor,
        tool_id=args.tool_id,
        action=args.action,
        parameters=args.parameters,
        request_id=ctx.request_id,
        depth=ctx.run_depth + 1,
    )
    return res
