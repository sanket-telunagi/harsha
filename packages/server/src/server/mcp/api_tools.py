"""MCP tools for API Studio (workspaces, requests, history) and load-test results."""

import base64
import re
from collections.abc import Callable
from typing import Annotated, Any, Literal

import msgspec
import uuid_utils

from server.api_studio import openapi
from server.api_studio.schemas import (
    CreateWorkspaceRequest,
    Environment,
    EnvironmentVariable,
    PreRequestFailure,
    TeamAccess,
    TunnelRoute,
    UpdateWorkspaceRequest,
    WorkspaceContent,
    WorkspaceDocument,
    WorkspaceResponse,
    WorkspaceSettings,
)
from server.errors import TesterError
from server.mcp.context import ToolContext
from server.mcp.handlers import Arguments, Payload
from server.proxy.schemas import ProxyHeader, ProxyRequest
from server.proxy.service import origin_of

MAX_TEXT_CHARS = 100_000
MAX_BINARY_BYTES = 64 * 1024
MAX_OPERATIONS = 1000
_VARIABLE = re.compile(r"\{\{\s*([A-Za-z0-9_.-]{1,128})\s*\}\}")

WorkspaceId = Annotated[
    str,
    msgspec.Meta(
        min_length=1, max_length=64, description="Id from `list_api_workspaces`."
    ),
]
DocumentId = Annotated[
    str,
    msgspec.Meta(
        min_length=1, max_length=64, description="Document id from `get_api_workspace`."
    ),
]
OperationKey = Annotated[
    str,
    msgspec.Meta(
        min_length=3,
        max_length=600,
        description="Operation key from `list_api_operations`, like `get /orders/{id}`.",
    ),
]
RunId = Annotated[
    str,
    msgspec.Meta(
        min_length=1, max_length=64, description="Id from `list_loadtest_runs`."
    ),
]


def _invalid(message: str, field_name: str) -> TesterError:
    return TesterError(
        "api_studio.invalid_request", message, 400, {field_name: message}
    )


def _body(raw: bytes) -> dict[str, Any]:
    """A body as text when it is UTF-8, otherwise as base64, clipped for the model."""
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        clipped = raw[:MAX_BINARY_BYTES]
        return {
            "body": base64.b64encode(clipped).decode("ascii"),
            "bodyEncoding": "base64",
            "bodyTruncated": len(raw) > len(clipped),
        }
    return {
        "body": text[:MAX_TEXT_CHARS],
        "bodyEncoding": "text",
        "bodyTruncated": len(text) > MAX_TEXT_CHARS,
    }


def _environment_view(environment: Environment) -> dict[str, Any]:
    return {
        "id": environment.id,
        "name": environment.name,
        "variables": [
            {
                "key": variable.key,
                "value": None if variable.secret else variable.value,
                "secret": variable.secret,
                "hasValue": bool(variable.value),
                "enabled": variable.enabled,
            }
            for variable in environment.variables
        ],
    }


def _document_view(document: WorkspaceDocument) -> dict[str, Any]:
    view: dict[str, Any] = {
        "id": document.id,
        "title": document.title,
        "sourceUrl": document.source_url,
        "scriptedOperations": sorted(document.scripts),
    }
    try:
        doc = openapi.parse_source(document.source)
    except ValueError as exc:
        view["error"] = str(exc)
        return view
    view["specVersion"] = openapi.spec_version(doc)
    view["servers"] = openapi.servers(doc)
    view["operationCount"] = len(openapi.operations(doc))
    return view


def _workspace_view(response: WorkspaceResponse) -> dict[str, Any]:
    content = response.content
    return {
        "workspace": msgspec.to_builtins(response.workspace),
        "documents": [_document_view(document) for document in content.documents],
        "environments": [
            _environment_view(environment) for environment in content.environments
        ],
        "routes": msgspec.to_builtins(content.routes),
        "settings": msgspec.to_builtins(content.settings),
    }


def _document(content: WorkspaceContent, document_id: str) -> WorkspaceDocument:
    for document in content.documents:
        if document.id == document_id:
            return document
    raise TesterError(
        "api_studio.not_found", "Document not found in this workspace.", 404
    )


def _parsed(document: WorkspaceDocument) -> dict[str, Any]:
    try:
        return openapi.parse_source(document.source)
    except ValueError as exc:
        raise _invalid(str(exc), "documentId") from exc


async def _change(
    ctx: ToolContext,
    workspace_id: str,
    change: Callable[[WorkspaceContent], WorkspaceContent],
    *,
    name: str | None = None,
) -> WorkspaceResponse:
    """Apply one change on top of the latest revision, like a browser save."""
    service = ctx.require_workspaces()
    current = service.get(ctx.actor, workspace_id)
    if current.workspace.access == "read":
        raise TesterError(
            "auth.forbidden", "You can view this workspace but not edit it.", 403
        )
    return await service.update(
        ctx.actor,
        workspace_id,
        UpdateWorkspaceRequest(
            name=name or current.workspace.name,
            content=change(current.content),
            revision=current.workspace.revision,
        ),
        ctx.request_id,
    )


# Workspaces


class WorkspaceArguments(Arguments, kw_only=True):
    workspace_id: WorkspaceId


async def list_api_workspaces(ctx: ToolContext, _: None) -> Payload:
    return {"workspaces": ctx.require_workspaces().visible(ctx.actor)}


async def get_api_workspace(ctx: ToolContext, args: WorkspaceArguments) -> Payload:
    return _workspace_view(ctx.require_workspaces().get(ctx.actor, args.workspace_id))


class ListOperationsArguments(Arguments, kw_only=True):
    workspace_id: WorkspaceId
    document_id: (
        Annotated[
            str, msgspec.Meta(max_length=64, description="Limit to one document.")
        ]
        | None
    ) = None
    search: (
        Annotated[
            str,
            msgspec.Meta(
                max_length=200,
                description="Case-insensitive match on path, summary, operation id or tag.",
            ),
        ]
        | None
    ) = None


async def list_api_operations(
    ctx: ToolContext, args: ListOperationsArguments
) -> Payload:
    content = ctx.require_workspaces().get(ctx.actor, args.workspace_id).content
    documents = (
        [_document(content, args.document_id)]
        if args.document_id
        else content.documents
    )
    needle = (args.search or "").strip().lower()
    found: list[dict[str, Any]] = []
    problems: list[dict[str, str]] = []
    for document in documents:
        try:
            doc = openapi.parse_source(document.source)
        except ValueError as exc:
            problems.append({"documentId": document.id, "error": str(exc)})
            continue
        for operation in openapi.operations(doc):
            haystack = " ".join(
                [
                    operation["path"],
                    operation["summary"],
                    operation["operationId"] or "",
                    *operation["tags"],
                ]
            ).lower()
            if needle and needle not in haystack:
                continue
            found.append({"documentId": document.id, **operation})
    return {
        "operations": found[:MAX_OPERATIONS],
        "truncated": len(found) > MAX_OPERATIONS,
        "problems": problems,
    }


class DescribeOperationArguments(Arguments, kw_only=True):
    workspace_id: WorkspaceId
    document_id: DocumentId
    operation_key: OperationKey


async def describe_api_operation(
    ctx: ToolContext, args: DescribeOperationArguments
) -> Payload:
    content = ctx.require_workspaces().get(ctx.actor, args.workspace_id).content
    document = _document(content, args.document_id)
    doc = _parsed(document)
    located = openapi.find_operation(doc, args.operation_key)
    if located is None:
        raise TesterError(
            "api_studio.not_found", "Operation not found in this document.", 404
        )
    method, path, operation, path_item = located
    scripts = document.scripts.get(openapi.operation_key(method, path))
    return {
        "key": openapi.operation_key(method, path),
        "method": method,
        "path": path,
        "servers": openapi.servers(doc),
        "pathParameters": path_item.get("parameters", []),
        "operation": operation,
        "components": openapi.referenced_components(
            doc, [operation, path_item.get("parameters")]
        ),
        "scripts": msgspec.to_builtins(scripts) if scripts else None,
    }


class NewDocument(Arguments, kw_only=True):
    source: Annotated[
        str,
        msgspec.Meta(
            min_length=1, description="OpenAPI or Swagger source, JSON or YAML."
        ),
    ]
    title: (
        Annotated[
            str, msgspec.Meta(max_length=120, description="Defaults to `info.title`.")
        ]
        | None
    ) = None
    source_url: (
        Annotated[
            str,
            msgspec.Meta(max_length=2048, description="Where the source came from."),
        ]
        | None
    ) = None


def _new_document(
    data: NewDocument, document_id: str, previous: WorkspaceDocument | None
) -> WorkspaceDocument:
    try:
        doc = openapi.parse_source(data.source)
    except ValueError as exc:
        raise _invalid(str(exc), "source") from exc
    if openapi.spec_version(doc) is None:
        raise _invalid("The document has no `openapi` or `swagger` version.", "source")
    scripts = dict(previous.scripts) if previous else {}
    scripts.update(openapi.extract_scripts(doc))
    return WorkspaceDocument(
        id=document_id,
        title=(data.title or "").strip() or openapi.document_title(doc, "API"),
        source=data.source,
        source_url=data.source_url,
        scripts=scripts,
    )


class CreateWorkspaceArguments(Arguments, kw_only=True):
    name: Annotated[str, msgspec.Meta(min_length=1, max_length=80)]
    documents: Annotated[
        list[NewDocument],
        msgspec.Meta(max_length=10, description="API descriptions to import."),
    ] = []


async def create_api_workspace(
    ctx: ToolContext, args: CreateWorkspaceArguments
) -> Payload:
    documents = [
        _new_document(document, str(uuid_utils.uuid7()), None)
        for document in args.documents
    ]
    created = await ctx.require_workspaces().create(
        ctx.actor,
        CreateWorkspaceRequest(
            name=args.name, content=WorkspaceContent(documents=documents)
        ),
        ctx.request_id,
    )
    return _workspace_view(created)


class SaveDocumentArguments(NewDocument, kw_only=True):
    workspace_id: WorkspaceId
    document_id: (
        Annotated[
            str,
            msgspec.Meta(
                max_length=64, description="Document to replace. Omit to add one."
            ),
        ]
        | None
    ) = None


async def save_api_document(ctx: ToolContext, args: SaveDocumentArguments) -> Payload:
    saved: dict[str, str] = {}

    def change(content: WorkspaceContent) -> WorkspaceContent:
        documents = list(content.documents)
        if args.document_id is None:
            document = _new_document(args, str(uuid_utils.uuid7()), None)
            documents.append(document)
        else:
            previous = _document(content, args.document_id)
            document = _new_document(args, previous.id, previous)
            documents = [document if d.id == previous.id else d for d in documents]
        saved["id"] = document.id
        return msgspec.structs.replace(content, documents=documents)

    result = await _change(ctx, args.workspace_id, change)
    return {"documentId": saved["id"], **_workspace_view(result)}


class DocumentArguments(Arguments, kw_only=True):
    workspace_id: WorkspaceId
    document_id: DocumentId


async def remove_api_document(ctx: ToolContext, args: DocumentArguments) -> Payload:
    def change(content: WorkspaceContent) -> WorkspaceContent:
        _document(content, args.document_id)
        return msgspec.structs.replace(
            content,
            documents=[d for d in content.documents if d.id != args.document_id],
        )

    return _workspace_view(await _change(ctx, args.workspace_id, change))


class VariableInput(Arguments, kw_only=True):
    key: Annotated[str, msgspec.Meta(min_length=1, max_length=128)]
    value: Annotated[str, msgspec.Meta(max_length=16 * 1024)] = ""
    secret: Annotated[
        bool,
        msgspec.Meta(
            description="Secret values are stored for this user only and never returned."
        ),
    ] = False
    enabled: bool = True


class SetVariablesArguments(Arguments, kw_only=True):
    workspace_id: WorkspaceId
    environment_id: (
        Annotated[
            str, msgspec.Meta(max_length=64, description="Environment to change.")
        ]
        | None
    ) = None
    environment_name: (
        Annotated[
            str,
            msgspec.Meta(
                max_length=60,
                description="Find the environment by name, or create it when no id is given.",
            ),
        ]
        | None
    ) = None
    variables: Annotated[list[VariableInput], msgspec.Meta(max_length=200)] = []
    remove: Annotated[
        list[str], msgspec.Meta(max_length=200, description="Variable keys to delete.")
    ] = []


async def set_api_variables(ctx: ToolContext, args: SetVariablesArguments) -> Payload:
    if args.environment_id is None and not (args.environment_name or "").strip():
        raise _invalid("Give an environment id or name.", "environmentId")
    changed: dict[str, Environment] = {}

    def change(content: WorkspaceContent) -> WorkspaceContent:
        environments = list(content.environments)
        index = next(
            (
                i
                for i, env in enumerate(environments)
                if (args.environment_id is not None and env.id == args.environment_id)
                or (
                    args.environment_id is None
                    and env.name.casefold()
                    == (args.environment_name or "").strip().casefold()
                )
            ),
            None,
        )
        if index is None:
            if args.environment_id is not None:
                raise TesterError("api_studio.not_found", "Environment not found.", 404)
            environments.append(
                Environment(
                    id=str(uuid_utils.uuid7()),
                    name=(args.environment_name or "").strip(),
                )
            )
            index = len(environments) - 1
        environment = environments[index]
        variables = {variable.key: variable for variable in environment.variables}
        for key in args.remove:
            variables.pop(key, None)
        for item in args.variables:
            variables[item.key] = EnvironmentVariable(
                key=item.key, value=item.value, secret=item.secret, enabled=item.enabled
            )
        environment = msgspec.structs.replace(
            environment, variables=list(variables.values())
        )
        environments[index] = environment
        changed["environment"] = environment
        return msgspec.structs.replace(content, environments=environments)

    result = await _change(ctx, args.workspace_id, change)
    environment = next(
        env
        for env in result.content.environments
        if env.id == changed["environment"].id
    )
    return {"environment": _environment_view(environment)}


class SetRouteArguments(Arguments, kw_only=True):
    workspace_id: WorkspaceId
    origin: Annotated[
        str,
        msgspec.Meta(
            min_length=1,
            max_length=2048,
            description="Origin like https://api.internal:8443.",
        ),
    ]
    target_id: (
        Annotated[
            str,
            msgspec.Meta(
                max_length=64,
                description="http or https tunnel target from `list_targets`. Omit to remove.",
            ),
        ]
        | None
    ) = None


async def set_api_route(ctx: ToolContext, args: SetRouteArguments) -> Payload:
    try:
        origin = origin_of(args.origin)
    except TesterError as exc:
        raise _invalid(
            "Enter an origin like https://api.internal:8443.", "origin"
        ) from exc

    def change(content: WorkspaceContent) -> WorkspaceContent:
        routes = [route for route in content.routes if route.origin != origin]
        if args.target_id:
            routes.append(TunnelRoute(origin=origin, target_id=args.target_id))
        return msgspec.structs.replace(content, routes=routes)

    result = await _change(ctx, args.workspace_id, change)
    return {"routes": msgspec.to_builtins(result.content.routes)}


class SettingsArguments(Arguments, kw_only=True):
    workspace_id: WorkspaceId
    pre_request_failure: Annotated[
        PreRequestFailure | None,
        msgspec.Meta(
            description="`stop` cancels a send when its pre-request script fails."
        ),
    ] = None
    save_history: bool | None = None
    persist_script_variables: bool | None = None


async def update_api_settings(ctx: ToolContext, args: SettingsArguments) -> Payload:
    def change(content: WorkspaceContent) -> WorkspaceContent:
        current = content.settings
        settings = WorkspaceSettings(
            pre_request_failure=args.pre_request_failure or current.pre_request_failure,
            save_history=current.save_history
            if args.save_history is None
            else args.save_history,
            persist_script_variables=current.persist_script_variables
            if args.persist_script_variables is None
            else args.persist_script_variables,
        )
        return msgspec.structs.replace(content, settings=settings)

    result = await _change(ctx, args.workspace_id, change)
    return {"settings": msgspec.to_builtins(result.content.settings)}


class ShareArguments(Arguments, kw_only=True):
    workspace_id: WorkspaceId
    team_access: Annotated[
        TeamAccess,
        msgspec.Meta(
            description="What members of the token's team may do: none, read or write."
        ),
    ]


async def share_api_workspace(ctx: ToolContext, args: ShareArguments) -> Payload:
    summary = await ctx.require_workspaces().share(
        ctx.actor, args.workspace_id, args.team_access, ctx.request_id
    )
    return {"workspace": summary}


# Requests


class HeaderInput(Arguments, kw_only=True):
    name: Annotated[str, msgspec.Meta(min_length=1, max_length=256)]
    value: Annotated[str, msgspec.Meta(max_length=16 * 1024)] = ""


class SendRequestArguments(Arguments, kw_only=True):
    url: Annotated[
        str,
        msgspec.Meta(
            min_length=1, max_length=8192, description="May use {{variables}}."
        ),
    ]
    method: Annotated[str, msgspec.Meta(min_length=1, max_length=16)] = "GET"
    headers: Annotated[list[HeaderInput], msgspec.Meta(max_length=100)] = []
    body: (
        Annotated[str, msgspec.Meta(description="Text body. May use {{variables}}.")]
        | None
    ) = None
    body_base64: (
        Annotated[str, msgspec.Meta(description="Binary body; used instead of `body`.")]
        | None
    ) = None
    workspace_id: (
        Annotated[
            str,
            msgspec.Meta(
                max_length=64,
                description="Workspace whose environment, tunnel routes and history to use.",
            ),
        ]
        | None
    ) = None
    environment_id: (
        Annotated[
            str,
            msgspec.Meta(
                max_length=64, description="Environment for {{variable}} substitution."
            ),
        ]
        | None
    ) = None
    operation_key: (
        Annotated[
            str,
            msgspec.Meta(
                max_length=600, description="Files the call under an operation."
            ),
        ]
        | None
    ) = None
    tunnel_target_id: (
        Annotated[
            str,
            msgspec.Meta(
                max_length=64,
                description="Send through this http/https tunnel target. Defaults to the "
                "workspace route for the URL's origin.",
            ),
        ]
        | None
    ) = None
    use_routes: Annotated[
        bool, msgspec.Meta(description="Apply the workspace's tunnel routes.")
    ] = True
    timeout_seconds: Annotated[float, msgspec.Meta(gt=0, le=300)] = 30.0
    follow_redirects: bool = True
    tls_verify: bool = True


def _substitute(text: str, values: dict[str, str], missing: set[str]) -> str:
    def swap(match: re.Match[str]) -> str:
        name = match.group(1)
        if name in values:
            return values[name]
        missing.add(name)
        return match.group(0)

    return _VARIABLE.sub(swap, text)


async def send_api_request(ctx: ToolContext, args: SendRequestArguments) -> Payload:
    values: dict[str, str] = {}
    content: WorkspaceContent | None = None
    if args.workspace_id:
        content = ctx.require_workspaces().get(ctx.actor, args.workspace_id).content
        if args.environment_id:
            environment = next(
                (env for env in content.environments if env.id == args.environment_id),
                None,
            )
            if environment is None:
                raise TesterError("api_studio.not_found", "Environment not found.", 404)
            values = {v.key: v.value for v in environment.variables if v.enabled}
    elif args.environment_id:
        raise _invalid("Pass the workspace that holds the environment.", "workspaceId")

    missing: set[str] = set()
    url = _substitute(args.url, values, missing)
    headers = [
        ProxyHeader(name=header.name, value=_substitute(header.value, values, missing))
        for header in args.headers
    ]
    body_base64 = args.body_base64
    if body_base64 is None and args.body is not None:
        text = _substitute(args.body, values, missing)
        body_base64 = base64.b64encode(text.encode("utf-8")).decode("ascii")

    tunnel_target_id = args.tunnel_target_id
    if tunnel_target_id is None and content is not None and args.use_routes:
        try:
            origin = origin_of(url)
        except TesterError:
            origin = None
        tunnel_target_id = next(
            (route.target_id for route in content.routes if route.origin == origin),
            None,
        )

    record = content is not None and content.settings.save_history
    result = await ctx.require_proxy().relay(
        ctx.actor,
        ProxyRequest(
            url=url,
            method=args.method,
            headers=headers,
            body_base64=body_base64,
            timeout_seconds=args.timeout_seconds,
            follow_redirects=args.follow_redirects,
            tls_verify=args.tls_verify,
            tunnel_target_id=tunnel_target_id,
            workspace_id=args.workspace_id if record else None,
            operation_key=args.operation_key,
            operation_label="MCP",
        ),
        ctx.request_id,
    )
    return {
        "status": result.status,
        "statusText": result.status_text,
        "url": result.url,
        "redirected": result.redirected,
        "durationMs": result.duration_ms,
        "sizeBytes": result.size_bytes,
        "headers": [{"name": h.name, "value": h.value} for h in result.headers],
        **_body(base64.b64decode(result.body_base64)),
        "tunnelTargetId": result.tunnel_target_id,
        "historyId": result.history_id,
        "unresolvedVariables": sorted(missing),
    }


async def describe_api_proxy_policy(ctx: ToolContext, _: None) -> Payload:
    return ctx.require_proxy().describe()


# History


class HistoryArguments(Arguments, kw_only=True):
    workspace_id: WorkspaceId
    operation_key: Annotated[str, msgspec.Meta(max_length=600)] | None = None
    limit: Annotated[int, msgspec.Meta(ge=1, le=200)] = 50


async def list_api_history(ctx: ToolContext, args: HistoryArguments) -> Payload:
    entries = ctx.require_history().entries(
        ctx.actor, args.workspace_id, operation_key=args.operation_key, limit=args.limit
    )
    return {"entries": entries}


class HistoryEntryArguments(Arguments, kw_only=True):
    workspace_id: WorkspaceId
    entry_id: Annotated[
        str,
        msgspec.Meta(
            min_length=1, max_length=64, description="Id from `list_api_history`."
        ),
    ]


def _history_body(encoded: str | None) -> dict[str, Any]:
    if encoded is None:
        return {"body": None, "bodyEncoding": "text", "bodyTruncated": False}
    return _body(base64.b64decode(encoded))


async def get_api_history_entry(
    ctx: ToolContext, args: HistoryEntryArguments
) -> Payload:
    detail = ctx.require_history().get(ctx.actor, args.workspace_id, args.entry_id)
    request = _history_body(detail.request_body_base64)
    response = _history_body(detail.response_body_base64)
    return {
        "entry": detail.entry,
        "errorMessage": detail.error_message,
        "request": {
            "headers": [
                {"name": h.name, "value": h.value} for h in detail.request_headers
            ],
            **request,
            "storedTruncated": detail.request_body_truncated,
        },
        "response": {
            "headers": [
                {"name": h.name, "value": h.value} for h in detail.response_headers
            ],
            **response,
            "storedTruncated": detail.response_body_truncated,
        },
    }


class ClearHistoryArguments(Arguments, kw_only=True):
    workspace_id: WorkspaceId
    entry_id: (
        Annotated[
            str,
            msgspec.Meta(max_length=64, description="One entry. Omit to clear all."),
        ]
        | None
    ) = None


async def clear_api_history(ctx: ToolContext, args: ClearHistoryArguments) -> Payload:
    removed = await ctx.require_history().clear(
        ctx.actor, args.workspace_id, args.entry_id
    )
    return {"removed": removed}


# Load tests


async def list_loadtest_runners(ctx: ToolContext, _: None) -> Payload:
    return {"runners": ctx.require_loadtest().runners(ctx.actor)}


class RunsArguments(Arguments, kw_only=True):
    runner_id: (
        Annotated[
            str,
            msgspec.Meta(max_length=64, description="Id from `list_loadtest_runners`."),
        ]
        | None
    ) = None
    limit: Annotated[int, msgspec.Meta(ge=1, le=200)] = 50


async def list_loadtest_runs(ctx: ToolContext, args: RunsArguments) -> Payload:
    runs = ctx.require_loadtest().runs(
        ctx.actor, runner_id=args.runner_id, limit=args.limit
    )
    return {"runs": runs}


class RunArguments(Arguments, kw_only=True):
    run_id: RunId


async def get_loadtest_run(ctx: ToolContext, args: RunArguments) -> Payload:
    return ctx.require_loadtest().run_detail(ctx.actor, args.run_id)


class MetricsArguments(Arguments, kw_only=True):
    run_id: RunId
    after: Annotated[
        int | None,
        msgspec.Meta(description="Only samples after this time (ms since epoch)."),
    ] = None
    limit: Annotated[int, msgspec.Meta(ge=1, le=5000)] = 1000


async def get_loadtest_metrics(ctx: ToolContext, args: MetricsArguments) -> Payload:
    return ctx.require_loadtest().samples(
        ctx.actor, args.run_id, after=args.after, limit=args.limit
    )


# Load test projects

ProjectId = Annotated[
    str,
    msgspec.Meta(
        min_length=1,
        max_length=64,
        description="Project id from `list_loadtest_projects`.",
    ),
]
FileId = Annotated[
    str,
    msgspec.Meta(
        min_length=1, max_length=64, description="File id from `get_loadtest_project`."
    ),
]


async def list_loadtest_projects(ctx: ToolContext, _: None) -> Payload:
    projects = ctx.require_loadtest().projects.projects(ctx.actor)
    return {"projects": [msgspec.to_builtins(p) for p in projects]}


class ProjectArguments(Arguments, kw_only=True):
    project_id: ProjectId


async def get_loadtest_project(ctx: ToolContext, args: ProjectArguments) -> Payload:
    detail = ctx.require_loadtest().projects.project(ctx.actor, args.project_id)
    return msgspec.to_builtins(detail)


class CreateProjectArguments(Arguments, kw_only=True):
    name: Annotated[
        str, msgspec.Meta(min_length=1, max_length=64, description="Project name.")
    ]
    description: (
        Annotated[
            str, msgspec.Meta(max_length=500, description="Optional description.")
        ]
        | None
    ) = None
    shared: bool = False
    team_access: Annotated[
        TeamAccess,
        msgspec.Meta(
            description="Team sharing access level ('none', 'read', 'write')."
        ),
    ] = "none"
    initial_file: (
        Annotated[
            str,
            msgspec.Meta(description="Initial script path like 'scenarios/smoke.js'."),
        ]
        | None
    ) = None
    initial_content: (
        Annotated[str, msgspec.Meta(description="Initial script content.")] | None
    ) = None


async def create_loadtest_project(
    ctx: ToolContext, args: CreateProjectArguments
) -> Payload:
    from server.loadtest.schemas import CreateProjectRequest, NewFileInput

    files: list[NewFileInput] = []
    if args.initial_file:
        files.append(
            NewFileInput(
                path=args.initial_file,
                kind="scenario",
                content=args.initial_content or "",
            )
        )
    is_shared = args.shared or (args.team_access in ("read", "write"))
    req = CreateProjectRequest(
        name=args.name,
        description=args.description or "",
        shared=is_shared,
        files=files,
    )
    detail = await ctx.require_loadtest().projects.create_project(
        ctx.actor, req, ctx.request_id
    )
    return msgspec.to_builtins(detail)


class UpdateProjectArguments(Arguments, kw_only=True):
    project_id: ProjectId
    name: (
        Annotated[
            str,
            msgspec.Meta(min_length=1, max_length=64, description="New project name."),
        ]
        | None
    ) = None
    description: (
        Annotated[str, msgspec.Meta(max_length=500, description="New description.")]
        | None
    ) = None


async def update_loadtest_project(
    ctx: ToolContext, args: UpdateProjectArguments
) -> Payload:
    from server.loadtest.schemas import UpdateProjectRequest

    projects = ctx.require_loadtest().projects
    current = projects.project(ctx.actor, args.project_id)
    name = args.name if args.name is not None else current.project.name
    description = (
        args.description
        if args.description is not None
        else current.project.description
    )
    req = UpdateProjectRequest(
        name=name,
        description=description,
        shared=current.project.shared,
        default_runner_id=current.project.default_runner_id,
    )
    view = await projects.update_project(
        ctx.actor, args.project_id, req, ctx.request_id
    )
    return {"project": msgspec.to_builtins(view)}


async def delete_loadtest_project(ctx: ToolContext, args: ProjectArguments) -> Payload:
    await ctx.require_loadtest().projects.delete_project(
        ctx.actor, args.project_id, ctx.request_id
    )
    return {"ok": True}


class ProjectFileArguments(Arguments, kw_only=True):
    project_id: ProjectId
    file_id: FileId


async def get_loadtest_project_file(
    ctx: ToolContext, args: ProjectFileArguments
) -> Payload:
    file_detail = ctx.require_loadtest().projects.file(
        ctx.actor, args.project_id, args.file_id
    )
    return {"file": msgspec.to_builtins(file_detail)}


class SaveProjectFileArguments(Arguments, kw_only=True):
    project_id: ProjectId
    path: Annotated[
        str,
        msgspec.Meta(
            min_length=1,
            max_length=256,
            description="File path relative to project root.",
        ),
    ]
    kind: Annotated[
        Literal["scenario", "module", "data"],
        msgspec.Meta(description="File kind: scenario, module, or data."),
    ] = "scenario"
    content: Annotated[str, msgspec.Meta(description="File text content.")] = ""
    file_id: (
        Annotated[
            str,
            msgspec.Meta(
                description="File ID if updating an existing file; omit to create."
            ),
        ]
        | None
    ) = None


async def save_loadtest_project_file(
    ctx: ToolContext, args: SaveProjectFileArguments
) -> Payload:
    from server.loadtest.schemas import NewFileInput, UpdateFileRequest

    projects = ctx.require_loadtest().projects
    if args.file_id:
        file_detail = await projects.update_file(
            ctx.actor,
            args.project_id,
            args.file_id,
            UpdateFileRequest(path=args.path, content=args.content),
            ctx.request_id,
        )
    else:
        file_detail = await projects.create_file(
            ctx.actor,
            args.project_id,
            NewFileInput(path=args.path, kind=args.kind, content=args.content),
            ctx.request_id,
        )
    return {"file": msgspec.to_builtins(file_detail)}


async def delete_loadtest_project_file(
    ctx: ToolContext, args: ProjectFileArguments
) -> Payload:
    await ctx.require_loadtest().projects.delete_file(
        ctx.actor, args.project_id, args.file_id, ctx.request_id
    )
    return {"ok": True}


# Load test traces, aggregate report, run control, environments & schedules


async def get_loadtest_run_traces(ctx: ToolContext, args: RunArguments) -> Payload:
    return msgspec.to_builtins(
        ctx.require_loadtest().run_traces(ctx.actor, args.run_id)
    )


class RunExtractedArguments(msgspec.Struct, forbid_unknown_fields=True, kw_only=True):
    run_id: str
    format: str | None = None


class SaveExtractConfigArguments(msgspec.Struct, forbid_unknown_fields=True, kw_only=True):
    project_id: str
    config: dict[str, Any]


async def get_loadtest_run_extracted(
    ctx: ToolContext, args: RunExtractedArguments
) -> Payload:
    fmt = args.format if args.format in ("table", "json", "ndjson", "csv", "custom_template") else None
    return msgspec.to_builtins(
        ctx.require_loadtest().run_extracted(ctx.actor, args.run_id, fmt=fmt)  # type: ignore[arg-type]
    )


async def get_loadtest_extract_config(
    ctx: ToolContext, args: ProjectArguments
) -> Payload:
    return msgspec.to_builtins(
        {
            "config": ctx.require_loadtest().get_project_extract_config(
                ctx.actor, args.project_id
            )
        }
    )


async def save_loadtest_extract_config(
    ctx: ToolContext, args: SaveExtractConfigArguments
) -> Payload:
    from server.loadtest.extract import ExtractConfig

    cfg = msgspec.convert(args.config, type=ExtractConfig)
    saved = await ctx.require_loadtest().save_project_extract_config(
        ctx.actor, args.project_id, cfg, ctx.request_id
    )
    return msgspec.to_builtins({"config": saved})


async def get_loadtest_aggregate_report(
    ctx: ToolContext, args: RunArguments
) -> Payload:
    res = ctx.require_loadtest().run_traces(ctx.actor, args.run_id)
    return {
        "runId": args.run_id,
        "traceMode": res.trace_mode,
        "aggregate": res.aggregate,
    }


class StartLoadtestRunArguments(Arguments, kw_only=True):
    runner_id: str
    name: str
    script: str
    vus: Annotated[int, msgspec.Meta(ge=1, le=100_000)] = 1
    duration_seconds: Annotated[int, msgspec.Meta(ge=1, le=604_800)] = 30
    project_id: str | None = None
    environment_id: str | None = None
    entry_path: str | None = None
    trace_mode: str = "off"
    slow_threshold_ms: Annotated[int, msgspec.Meta(ge=50, le=600_000)] = 1000


async def start_loadtest_run(
    ctx: ToolContext, args: StartLoadtestRunArguments
) -> Payload:
    from typing import Literal, cast

    from server.loadtest.schemas import StartRunRequest, TraceMode

    mode: TraceMode = (
        cast(Literal["off", "errors_slow", "debug"], args.trace_mode)
        if args.trace_mode in ("off", "errors_slow", "debug")
        else "off"
    )
    run = await ctx.require_loadtest().start_run(
        ctx.actor,
        StartRunRequest(
            runner_id=args.runner_id,
            name=args.name,
            script=args.script,
            vus=args.vus,
            duration_seconds=args.duration_seconds,
            project_id=args.project_id,
            environment_id=args.environment_id,
            entry_path=args.entry_path,
            trace_mode=mode,
            slow_threshold_ms=args.slow_threshold_ms,
        ),
        ctx.request_id,
    )
    return {"run": msgspec.to_builtins(run)}


async def cancel_loadtest_run(ctx: ToolContext, args: RunArguments) -> Payload:
    run = await ctx.require_loadtest().cancel(ctx.actor, args.run_id, ctx.request_id)
    return {"run": msgspec.to_builtins(run)}


async def list_loadtest_environments(
    ctx: ToolContext, args: ProjectArguments
) -> Payload:
    detail = ctx.require_loadtest().projects.project(ctx.actor, args.project_id)
    return {"environments": msgspec.to_builtins(detail.environments)}


class SaveLoadtestEnvironmentArguments(Arguments, kw_only=True):
    project_id: ProjectId
    name: str
    environment_id: str | None = None
    variables: list[dict[str, Any]] = []


async def save_loadtest_environment(
    ctx: ToolContext, args: SaveLoadtestEnvironmentArguments
) -> Payload:
    from server.loadtest.schemas import EnvVariableInput, SaveEnvironmentRequest

    var_inputs = [
        EnvVariableInput(
            key=str(item.get("key", "")),
            value=(
                None
                if item.get("value") is None
                else str(item.get("value"))
            ),
            secret=bool(item.get("secret", False)),
        )
        for item in args.variables
    ]
    req = SaveEnvironmentRequest(name=args.name, variables=var_inputs)
    projects = ctx.require_loadtest().projects
    if args.environment_id:
        env = await projects.update_environment(
            ctx.actor, args.project_id, args.environment_id, req, ctx.request_id
        )
    else:
        env = await projects.create_environment(
            ctx.actor, args.project_id, req, ctx.request_id
        )
    return {"environment": msgspec.to_builtins(env)}


class DeleteLoadtestEnvironmentArguments(Arguments, kw_only=True):
    project_id: ProjectId
    environment_id: str


async def delete_loadtest_environment(
    ctx: ToolContext, args: DeleteLoadtestEnvironmentArguments
) -> Payload:
    await ctx.require_loadtest().projects.delete_environment(
        ctx.actor, args.project_id, args.environment_id, ctx.request_id
    )
    return {"ok": True}


async def list_loadtest_schedules(ctx: ToolContext, _: None) -> Payload:
    schedules = ctx.require_loadtest().schedules(ctx.actor)
    return {"schedules": msgspec.to_builtins(schedules)}
