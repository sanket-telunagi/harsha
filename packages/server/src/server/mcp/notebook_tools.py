from typing import Annotated, Literal

import msgspec

from server.mcp.context import ToolContext
from server.mcp.handlers import Arguments, Payload

MAX_NOTEBOOK_SOURCE_CHARS = 100_000
NotebookVisibility = Literal["private", "team"]
NotebookTeamAccess = Literal["none", "run", "editors_edit", "edit"]
NotebookSharePermission = Literal["run", "edit"]
NotebookMode = Literal["edit", "run"]
NotebookTemplate = Literal["blank", "connections", "analytics", "tool_app"]
NotebookId = Annotated[
    str,
    msgspec.Meta(
        min_length=1,
        max_length=64,
        description="Notebook id from `list_notebooks`.",
    ),
]


def _notebook_view(notebook: object) -> dict[str, object]:
    result = msgspec.to_builtins(notebook)
    if not isinstance(result, dict):
        raise TypeError("Notebook service returned an invalid response.")
    source = result.get("sourceCode")
    if isinstance(source, str) and len(source) > MAX_NOTEBOOK_SOURCE_CHARS:
        result["sourceCode"] = source[:MAX_NOTEBOOK_SOURCE_CHARS]
        result["sourceCodeTruncated"] = True
    return result


class ListNotebooksArguments(Arguments):
    scope: Annotated[str, msgspec.Meta(max_length=32)] | None = None
    search: Annotated[str, msgspec.Meta(max_length=200)] | None = None
    limit: Annotated[int, msgspec.Meta(ge=1, le=500)] = 100


async def list_notebooks(ctx: ToolContext, args: ListNotebooksArguments) -> Payload:
    notebooks = ctx.require_notebooks().list_notebooks(
        ctx.actor, scope=args.scope, search=args.search
    )
    return {
        "notebooks": [msgspec.to_builtins(item) for item in notebooks[: args.limit]],
        "truncated": len(notebooks) > args.limit,
    }


class NotebookArguments(Arguments):
    notebook_id: NotebookId


async def get_notebook(ctx: ToolContext, args: NotebookArguments) -> Payload:
    notebook = ctx.require_notebooks().get_notebook(ctx.actor, args.notebook_id)
    return {"notebook": _notebook_view(notebook)}


class CreateNotebookArguments(Arguments):
    title: Annotated[str, msgspec.Meta(min_length=1, max_length=120)]
    description: Annotated[str, msgspec.Meta(max_length=500)] = ""
    template: NotebookTemplate = "connections"
    source_code: Annotated[str, msgspec.Meta(max_length=2_000_000)] | None = None
    visibility: NotebookVisibility = "private"
    team_access: NotebookTeamAccess = "none"
    default_mode: NotebookMode = "edit"
    pinned_connection_ids: Annotated[list[str], msgspec.Meta(max_length=100)] = []
    tags: Annotated[list[str], msgspec.Meta(max_length=100)] = []


async def create_notebook(ctx: ToolContext, args: CreateNotebookArguments) -> Payload:
    from server.notebooks.schemas import CreateNotebookRequest

    notebook = await ctx.require_notebooks().create_notebook(
        ctx.actor,
        CreateNotebookRequest(
            title=args.title,
            description=args.description,
            template=args.template,
            source_code=args.source_code,
            visibility=args.visibility,
            team_access=args.team_access,
            default_mode=args.default_mode,
            pinned_connection_ids=args.pinned_connection_ids,
            tags=args.tags,
        ),
        ctx.request_id,
    )
    return {"notebook": _notebook_view(notebook)}


class UpdateNotebookArguments(Arguments):
    notebook_id: NotebookId
    title: Annotated[str, msgspec.Meta(min_length=1, max_length=120)] | None = None
    description: Annotated[str, msgspec.Meta(max_length=500)] | None = None
    source_code: Annotated[str, msgspec.Meta(max_length=2_000_000)] | None = None
    default_mode: NotebookMode | None = None
    pinned_connection_ids: Annotated[list[str], msgspec.Meta(max_length=100)] | None = (
        None
    )
    tags: Annotated[list[str], msgspec.Meta(max_length=100)] | None = None


async def update_notebook(ctx: ToolContext, args: UpdateNotebookArguments) -> Payload:
    from server.notebooks.schemas import UpdateNotebookRequest

    notebook = await ctx.require_notebooks().update_notebook(
        ctx.actor,
        args.notebook_id,
        UpdateNotebookRequest(
            title=args.title,
            description=args.description,
            source_code=args.source_code,
            default_mode=args.default_mode,
            pinned_connection_ids=args.pinned_connection_ids,
            tags=args.tags,
        ),
        ctx.request_id,
    )
    return {"notebook": _notebook_view(notebook)}


async def delete_notebook(ctx: ToolContext, args: NotebookArguments) -> Payload:
    await ctx.require_notebooks().delete_notebook(
        ctx.actor, args.notebook_id, ctx.request_id
    )
    return {"ok": True, "notebookId": args.notebook_id}


async def export_notebook(ctx: ToolContext, args: NotebookArguments) -> Payload:
    filename, source = ctx.require_notebooks().export_notebook_source(
        ctx.actor, args.notebook_id
    )
    return {
        "filename": filename,
        "sourceCode": source[:MAX_NOTEBOOK_SOURCE_CHARS],
        "truncated": len(source) > MAX_NOTEBOOK_SOURCE_CHARS,
    }


class UpdateNotebookSharingArguments(Arguments):
    notebook_id: NotebookId
    visibility: NotebookVisibility
    team_access: NotebookTeamAccess = "run"


async def update_notebook_sharing(
    ctx: ToolContext, args: UpdateNotebookSharingArguments
) -> Payload:
    from server.notebooks.schemas import UpdateNotebookSharingRequest

    notebook = await ctx.require_notebooks().update_sharing(
        ctx.actor,
        args.notebook_id,
        UpdateNotebookSharingRequest(
            visibility=args.visibility, team_access=args.team_access
        ),
        ctx.request_id,
    )
    return {"notebook": _notebook_view(notebook)}


async def list_notebook_shares(ctx: ToolContext, args: NotebookArguments) -> Payload:
    shares = ctx.require_notebooks().list_shares(ctx.actor, args.notebook_id)
    return {"shares": [msgspec.to_builtins(item) for item in shares]}


class GrantNotebookShareArguments(Arguments):
    notebook_id: NotebookId
    user_id_or_email: Annotated[str, msgspec.Meta(min_length=1, max_length=320)]
    permission: NotebookSharePermission = "run"


async def grant_notebook_share(
    ctx: ToolContext, args: GrantNotebookShareArguments
) -> Payload:
    from server.notebooks.schemas import GrantNotebookShareRequest

    shares = await ctx.require_notebooks().grant_share(
        ctx.actor,
        args.notebook_id,
        GrantNotebookShareRequest(
            user_id_or_email=args.user_id_or_email,
            permission=args.permission,
        ),
        ctx.request_id,
    )
    return {"shares": [msgspec.to_builtins(item) for item in shares]}


class RevokeNotebookShareArguments(Arguments):
    notebook_id: NotebookId
    user_id: Annotated[str, msgspec.Meta(min_length=1, max_length=64)]


async def revoke_notebook_share(
    ctx: ToolContext, args: RevokeNotebookShareArguments
) -> Payload:
    shares = await ctx.require_notebooks().revoke_share(
        ctx.actor, args.notebook_id, args.user_id, ctx.request_id
    )
    return {"shares": [msgspec.to_builtins(item) for item in shares]}
