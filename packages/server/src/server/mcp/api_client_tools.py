from typing import Annotated

import msgspec

from server.api_client.schemas import (
    AuthConfig,
    BodyType,
    CollectionContent,
    CreateCollectionRequest,
    CreateEnvironmentRequest,
    CreateRequestInput,
    EnvironmentVariable,
    ExecuteRequestInput,
    FolderItem,
    HeaderItem,
    HttpMethod,
    KeyValue,
    ReorderRequestsInput,
    RequestData,
    SaveEnvironmentSecretsRequest,
    SecretValue,
    ShareResourceRequest,
    TeamAccess,
    UpdateCollectionRequest,
    UpdateEnvironmentRequest,
    UpdateRequestInput,
)
from server.mcp.context import ToolContext
from server.mcp.handlers import Arguments, Payload

CollectionId = Annotated[
    str,
    msgspec.Meta(
        min_length=1,
        max_length=64,
        description="Collection id from `list_api_client_collections`.",
    ),
]

RequestId = Annotated[
    str,
    msgspec.Meta(
        min_length=1,
        max_length=64,
        description="Request id from `get_api_client_collection`.",
    ),
]

EnvironmentId = Annotated[
    str,
    msgspec.Meta(
        min_length=1,
        max_length=64,
        description="Environment id from `list_api_client_environments`.",
    ),
]


# --- Collections ---


async def list_api_client_collections(ctx: ToolContext, _: None) -> Payload:
    items = await ctx.require_api_client().list_collections(ctx.actor)
    return {"collections": [msgspec.to_builtins(item) for item in items]}


class CollectionArguments(Arguments, kw_only=True):
    collection_id: CollectionId


async def get_api_client_collection(
    ctx: ToolContext, args: CollectionArguments
) -> Payload:
    detail = await ctx.require_api_client().get_collection_detail(
        ctx.actor, args.collection_id
    )
    return {"collection": msgspec.to_builtins(detail)}


class CreateCollectionArguments(Arguments, kw_only=True):
    name: Annotated[
        str,
        msgspec.Meta(
            min_length=1, max_length=120, description="Collection name (1-120 chars)."
        ),
    ]
    description: (
        Annotated[
            str,
            msgspec.Meta(
                max_length=1000, description="Optional collection description."
            ),
        ]
        | None
    ) = None
    team_access: Annotated[
        TeamAccess,
        msgspec.Meta(
            description="Team sharing access level: 'none' (private), 'read', or 'write'."
        ),
    ] = "none"
    folders: list[FolderItem] = []
    headers: list[HeaderItem] = []
    variables: list[KeyValue] = []
    auth: AuthConfig = AuthConfig()


async def create_api_client_collection(
    ctx: ToolContext, args: CreateCollectionArguments
) -> Payload:
    content = CollectionContent(
        folders=args.folders,
        headers=args.headers,
        variables=args.variables,
        auth=args.auth,
    )
    req = CreateCollectionRequest(
        name=args.name,
        description=args.description,
        team_access=args.team_access,
        content=content,
    )
    detail = await ctx.require_api_client().create_collection(ctx.actor, req)
    return {"collection": msgspec.to_builtins(detail)}


class UpdateCollectionArguments(Arguments, kw_only=True):
    collection_id: CollectionId
    name: Annotated[
        str, msgspec.Meta(min_length=1, max_length=120, description="Collection name.")
    ]
    description: (
        Annotated[
            str, msgspec.Meta(max_length=1000, description="Optional description.")
        ]
        | None
    ) = None
    folders: list[FolderItem] = []
    headers: list[HeaderItem] = []
    variables: list[KeyValue] = []
    auth: AuthConfig = AuthConfig()
    revision: (
        Annotated[
            int,
            msgspec.Meta(
                description="Expected revision for optimistic concurrency. Auto-fetched if omitted."
            ),
        ]
        | None
    ) = None


async def update_api_client_collection(
    ctx: ToolContext, args: UpdateCollectionArguments
) -> Payload:
    service = ctx.require_api_client()
    revision = args.revision
    if revision is None:
        current = await service.get_collection_detail(ctx.actor, args.collection_id)
        revision = current.summary.revision

    content = CollectionContent(
        folders=args.folders,
        headers=args.headers,
        variables=args.variables,
        auth=args.auth,
    )
    req = UpdateCollectionRequest(
        name=args.name,
        description=args.description,
        content=content,
        revision=revision,
    )
    summary = await service.update_collection(ctx.actor, args.collection_id, req)
    return {"collection": msgspec.to_builtins(summary)}


async def delete_api_client_collection(
    ctx: ToolContext, args: CollectionArguments
) -> Payload:
    await ctx.require_api_client().delete_collection(ctx.actor, args.collection_id)
    return {"ok": True}


class ShareCollectionArguments(Arguments, kw_only=True):
    collection_id: CollectionId
    team_access: Annotated[
        TeamAccess,
        msgspec.Meta(
            description="Sharing level with team: 'none', 'read', or 'write'."
        ),
    ]


async def share_api_client_collection(
    ctx: ToolContext, args: ShareCollectionArguments
) -> Payload:
    summary = await ctx.require_api_client().share_collection(
        ctx.actor,
        args.collection_id,
        ShareResourceRequest(team_access=args.team_access),
    )
    return {"collection": msgspec.to_builtins(summary)}


# --- Requests ---


class RequestArguments(Arguments, kw_only=True):
    request_id: RequestId


async def get_api_client_request(ctx: ToolContext, args: RequestArguments) -> Payload:
    detail = await ctx.require_api_client().get_request_detail(
        ctx.actor, args.request_id
    )
    return {"request": msgspec.to_builtins(detail)}


class CreateRequestArguments(Arguments, kw_only=True):
    collection_id: CollectionId
    name: Annotated[
        str, msgspec.Meta(min_length=1, max_length=200, description="Request name.")
    ]
    method: Annotated[
        HttpMethod,
        msgspec.Meta(description="HTTP method (GET, POST, PUT, PATCH, DELETE, etc.)."),
    ] = "GET"
    url: Annotated[
        str, msgspec.Meta(description="Target URL (supports {{variables}}).")
    ] = ""
    folder: (
        Annotated[
            str,
            msgspec.Meta(description="Folder ID inside the collection, or null."),
        ]
        | None
    ) = None
    headers: list[HeaderItem] = []
    params: list[KeyValue] = []
    auth: AuthConfig = AuthConfig()
    body_type: BodyType = "none"
    body_content: str | None = None
    timeout_seconds: float = 30.0
    follow_redirects: bool = True
    tls_verify: bool = True
    tunnel_target_id: str | None = None
    tunnel_id: str | None = None
    pre_request_script: str | None = None
    post_request_script: str | None = None
    sort_order: int = 0


async def create_api_client_request(
    ctx: ToolContext, args: CreateRequestArguments
) -> Payload:
    data = RequestData(
        headers=args.headers,
        params=args.params,
        auth=args.auth,
        body_type=args.body_type,
        body_content=args.body_content,
        timeout_seconds=args.timeout_seconds,
        follow_redirects=args.follow_redirects,
        tls_verify=args.tls_verify,
        tunnel_target_id=args.tunnel_target_id,
        tunnel_id=args.tunnel_id,
        pre_request_script=args.pre_request_script,
        post_request_script=args.post_request_script,
    )
    inp = CreateRequestInput(
        name=args.name,
        method=args.method,
        url=args.url,
        folder=args.folder,
        data=data,
        sort_order=args.sort_order,
    )
    detail = await ctx.require_api_client().create_request(
        ctx.actor, args.collection_id, inp
    )
    return {"request": msgspec.to_builtins(detail)}


class UpdateRequestArguments(Arguments, kw_only=True):
    request_id: RequestId
    name: Annotated[
        str, msgspec.Meta(min_length=1, max_length=200, description="Request name.")
    ]
    method: Annotated[HttpMethod, msgspec.Meta(description="HTTP method.")] = "GET"
    url: Annotated[str, msgspec.Meta(description="Target URL.")]
    folder: Annotated[str, msgspec.Meta(description="Folder ID or null.")] | None = None
    headers: list[HeaderItem] = []
    params: list[KeyValue] = []
    auth: AuthConfig = AuthConfig()
    body_type: BodyType = "none"
    body_content: str | None = None
    timeout_seconds: float = 30.0
    follow_redirects: bool = True
    tls_verify: bool = True
    tunnel_target_id: str | None = None
    tunnel_id: str | None = None
    pre_request_script: str | None = None
    post_request_script: str | None = None
    sort_order: int = 0


async def update_api_client_request(
    ctx: ToolContext, args: UpdateRequestArguments
) -> Payload:
    data = RequestData(
        headers=args.headers,
        params=args.params,
        auth=args.auth,
        body_type=args.body_type,
        body_content=args.body_content,
        timeout_seconds=args.timeout_seconds,
        follow_redirects=args.follow_redirects,
        tls_verify=args.tls_verify,
        tunnel_target_id=args.tunnel_target_id,
        tunnel_id=args.tunnel_id,
        pre_request_script=args.pre_request_script,
        post_request_script=args.post_request_script,
    )
    inp = UpdateRequestInput(
        name=args.name,
        method=args.method,
        url=args.url,
        folder=args.folder,
        data=data,
        sort_order=args.sort_order,
    )
    detail = await ctx.require_api_client().update_request(
        ctx.actor, args.request_id, inp
    )
    return {"request": msgspec.to_builtins(detail)}


async def delete_api_client_request(
    ctx: ToolContext, args: RequestArguments
) -> Payload:
    await ctx.require_api_client().delete_request(ctx.actor, args.request_id)
    return {"ok": True}


class ReorderRequestsArguments(Arguments):
    collection_id: CollectionId
    request_ids: list[str]
    folder: str | None = None
    update_folder: bool = False


async def reorder_api_client_requests(
    ctx: ToolContext, args: ReorderRequestsArguments
) -> Payload:
    detail = await ctx.require_api_client().reorder_requests(
        ctx.actor,
        args.collection_id,
        ReorderRequestsInput(
            request_ids=args.request_ids,
            folder=args.folder,
            update_folder=args.update_folder,
        ),
    )
    return {"collection": msgspec.to_builtins(detail)}


# --- Environments ---


async def list_api_client_environments(ctx: ToolContext, _: None) -> Payload:
    items = await ctx.require_api_client().list_environments(ctx.actor)
    return {"environments": [msgspec.to_builtins(item) for item in items]}


class EnvironmentArguments(Arguments, kw_only=True):
    environment_id: EnvironmentId


async def get_api_client_environment(
    ctx: ToolContext, args: EnvironmentArguments
) -> Payload:
    detail = await ctx.require_api_client().get_environment_detail(
        ctx.actor, args.environment_id
    )
    return {"environment": msgspec.to_builtins(detail)}


class CreateEnvironmentArguments(Arguments, kw_only=True):
    name: Annotated[
        str,
        msgspec.Meta(
            min_length=1, max_length=120, description="Environment name (1-120 chars)."
        ),
    ]
    team_access: Annotated[
        TeamAccess,
        msgspec.Meta(
            description="Team sharing access level: 'none' (private), 'read', or 'write'."
        ),
    ] = "none"
    variables: list[EnvironmentVariable] = []


async def create_api_client_environment(
    ctx: ToolContext, args: CreateEnvironmentArguments
) -> Payload:
    req = CreateEnvironmentRequest(
        name=args.name,
        team_access=args.team_access,
        variables=args.variables,
    )
    detail = await ctx.require_api_client().create_environment(ctx.actor, req)
    return {"environment": msgspec.to_builtins(detail)}


class UpdateEnvironmentArguments(Arguments, kw_only=True):
    environment_id: EnvironmentId
    name: Annotated[
        str, msgspec.Meta(min_length=1, max_length=120, description="Environment name.")
    ]
    variables: list[EnvironmentVariable] | None = None


async def update_api_client_environment(
    ctx: ToolContext, args: UpdateEnvironmentArguments
) -> Payload:
    service = ctx.require_api_client()
    variables = args.variables
    if variables is None:
        current = await service.get_environment_detail(ctx.actor, args.environment_id)
        variables = current.variables
    req = UpdateEnvironmentRequest(
        name=args.name,
        variables=variables,
    )
    detail = await service.update_environment(ctx.actor, args.environment_id, req)
    return {"environment": msgspec.to_builtins(detail)}


async def delete_api_client_environment(
    ctx: ToolContext, args: EnvironmentArguments
) -> Payload:
    await ctx.require_api_client().delete_environment(ctx.actor, args.environment_id)
    return {"ok": True}


class SetEnvironmentSecretsArguments(Arguments, kw_only=True):
    environment_id: EnvironmentId
    values: Annotated[
        list[SecretValue],
        msgspec.Meta(
            description="List of key-value pairs for secret variables to store for this user."
        ),
    ]


async def set_api_client_environment_secrets(
    ctx: ToolContext, args: SetEnvironmentSecretsArguments
) -> Payload:
    req = SaveEnvironmentSecretsRequest(values=args.values)
    detail = await ctx.require_api_client().save_environment_secrets(
        ctx.actor, args.environment_id, req
    )
    return {"environment": msgspec.to_builtins(detail)}


class ShareEnvironmentArguments(Arguments, kw_only=True):
    environment_id: EnvironmentId
    team_access: Annotated[
        TeamAccess,
        msgspec.Meta(
            description="Sharing level with team: 'none', 'read', or 'write'."
        ),
    ]


async def share_api_client_environment(
    ctx: ToolContext, args: ShareEnvironmentArguments
) -> Payload:
    summary = await ctx.require_api_client().share_environment(
        ctx.actor,
        args.environment_id,
        ShareResourceRequest(team_access=args.team_access),
    )
    return {"environment": msgspec.to_builtins(summary)}


# --- Request Execution & Dispatch ---


class SendClientRequestArguments(Arguments, kw_only=True):
    method: Annotated[
        HttpMethod,
        msgspec.Meta(description="HTTP method (GET, POST, PUT, PATCH, DELETE, etc.)."),
    ]
    url: Annotated[
        str, msgspec.Meta(description="URL to request (supports {{variable}} syntax).")
    ]
    headers: list[HeaderItem] = []
    params: list[KeyValue] = []
    auth: AuthConfig = AuthConfig()
    body_type: BodyType = "none"
    body_content: str | None = None
    timeout_seconds: float = 30.0
    follow_redirects: bool = True
    tls_verify: bool = True
    tunnel_target_id: (
        Annotated[
            str,
            msgspec.Meta(
                description="Optional tunnel target ID from `list_targets` to route through."
            ),
        ]
        | None
    ) = None
    environment_id: (
        Annotated[
            str,
            msgspec.Meta(
                description="Environment ID from `list_api_client_environments` for variables."
            ),
        ]
        | None
    ) = None
    collection_id: (
        Annotated[
            str,
            msgspec.Meta(
                description="Collection ID for auth inheritance, default headers, and variables."
            ),
        ]
        | None
    ) = None
    request_id: (
        Annotated[
            str,
            msgspec.Meta(description="Saved request ID to link this execution with."),
        ]
        | None
    ) = None


async def send_api_client_request(
    ctx: ToolContext, args: SendClientRequestArguments
) -> Payload:
    inp = ExecuteRequestInput(
        method=args.method,
        url=args.url,
        headers=args.headers,
        params=args.params,
        auth=args.auth,
        body_type=args.body_type,
        body_content=args.body_content,
        timeout_seconds=args.timeout_seconds,
        follow_redirects=args.follow_redirects,
        tls_verify=args.tls_verify,
        tunnel_target_id=args.tunnel_target_id,
        environment_id=args.environment_id,
        collection_id=args.collection_id,
        request_id=args.request_id,
    )
    result = await ctx.require_api_client().execute(ctx.actor, inp, ctx.request_id)
    return {"response": msgspec.to_builtins(result)}


# --- History ---


class ListHistoryArguments(Arguments, kw_only=True):
    limit: Annotated[
        int,
        msgspec.Meta(ge=1, le=200, description="Max history items to return (1-200)."),
    ] = 50


async def list_api_client_history(
    ctx: ToolContext, args: ListHistoryArguments
) -> Payload:
    entries = await ctx.require_api_client().list_history(ctx.actor, limit=args.limit)
    return {"history": [msgspec.to_builtins(e) for e in entries]}


class HistoryDetailArguments(Arguments, kw_only=True):
    history_id: Annotated[
        str,
        msgspec.Meta(
            min_length=1,
            max_length=64,
            description="History ID from `list_api_client_history`.",
        ),
    ]


async def get_api_client_history_entry(
    ctx: ToolContext, args: HistoryDetailArguments
) -> Payload:
    detail = await ctx.require_api_client().get_history_detail(
        ctx.actor, args.history_id
    )
    return {"detail": msgspec.to_builtins(detail)}


class ClearHistoryArguments(Arguments, kw_only=True):
    history_id: (
        Annotated[
            str,
            msgspec.Meta(
                max_length=64,
                description="Specific history ID to delete, or omit to clear all history.",
            ),
        ]
        | None
    ) = None


async def clear_api_client_history(
    ctx: ToolContext, args: ClearHistoryArguments
) -> Payload:
    await ctx.require_api_client().clear_history(ctx.actor, args.history_id)
    return {"ok": True}
