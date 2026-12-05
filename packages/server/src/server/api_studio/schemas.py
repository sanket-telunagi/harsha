from typing import Literal

import msgspec

TeamAccess = Literal["none", "read", "write"]
Access = Literal["owner", "write", "read"]
PreRequestFailure = Literal["stop", "send"]


class _Input(
    msgspec.Struct,
    rename="camel",
    forbid_unknown_fields=True,
    kw_only=True,
):
    pass


class EnvironmentVariable(_Input):
    key: str
    value: str = ""
    secret: bool = False
    enabled: bool = True


class Environment(_Input):
    id: str
    name: str
    color: str | None = None
    variables: list[EnvironmentVariable] = msgspec.field(default_factory=list)


class OperationScripts(_Input):
    pre_request: str = ""
    post_response: str = ""


class WorkspaceDocument(_Input):
    id: str
    title: str
    source: str
    source_url: str | None = None
    scripts: dict[str, OperationScripts] = msgspec.field(default_factory=dict)


class TunnelRoute(_Input):
    """Send requests for one origin (scheme://host[:port]) through a tunnel target."""

    origin: str
    target_id: str


class WorkspaceSettings(_Input):
    pre_request_failure: PreRequestFailure = "stop"
    save_history: bool = True
    persist_script_variables: bool = True


class WorkspaceContent(_Input):
    documents: list[WorkspaceDocument] = msgspec.field(default_factory=list)
    environments: list[Environment] = msgspec.field(default_factory=list)
    routes: list[TunnelRoute] = msgspec.field(default_factory=list)
    settings: WorkspaceSettings = msgspec.field(default_factory=WorkspaceSettings)


class SecretValue(_Input):
    environment_id: str
    key: str
    value: str


class CreateWorkspaceRequest(_Input):
    name: str
    content: WorkspaceContent = msgspec.field(default_factory=WorkspaceContent)


class UpdateWorkspaceRequest(_Input):
    name: str
    content: WorkspaceContent
    revision: int


class ShareWorkspaceRequest(_Input):
    team_access: TeamAccess


class SaveSecretsRequest(_Input):
    values: list[SecretValue]


class WorkspaceOwner(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    id: str
    full_name: str


class WorkspaceSummary(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    id: str
    name: str
    owner: WorkspaceOwner
    team_id: str | None
    team_access: TeamAccess
    access: Access
    can_manage: bool
    revision: int
    size_bytes: int
    document_count: int
    created_at: int
    updated_at: int
    updated_by_name: str | None


class WorkspacesResponse(msgspec.Struct, rename="camel", frozen=True):
    workspaces: list[WorkspaceSummary]


class WorkspaceResponse(msgspec.Struct, rename="camel", frozen=True):
    workspace: WorkspaceSummary
    content: WorkspaceContent


class WorkspaceSummaryResponse(msgspec.Struct, rename="camel", frozen=True):
    workspace: WorkspaceSummary


class OkResponse(msgspec.Struct, rename="camel", frozen=True):
    ok: bool = True


class HistoryHeader(msgspec.Struct, frozen=True):
    name: str
    value: str


class HistoryEntry(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    id: str
    workspace_id: str
    operation_key: str | None
    label: str | None
    method: str
    url: str
    status: int | None
    error_code: str | None
    duration_ms: int
    size_bytes: int
    tunnel_target_id: str | None
    created_at: int


class HistoryDetail(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    entry: HistoryEntry
    request_headers: list[HistoryHeader]
    request_body_base64: str | None
    request_body_truncated: bool
    response_headers: list[HistoryHeader]
    response_body_base64: str | None
    response_body_truncated: bool
    error_message: str | None


class HistoryResponse(msgspec.Struct, rename="camel", frozen=True):
    entries: list[HistoryEntry]
