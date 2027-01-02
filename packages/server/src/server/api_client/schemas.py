from typing import Literal

import msgspec

type TeamAccess = Literal["none", "read", "write"]
type Access = Literal["owner", "write", "read"]
type HttpMethod = Literal["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]
type BodyType = Literal[
    "none", "json", "form-data", "x-www-form-urlencoded", "raw", "binary"
]


class KeyValue(msgspec.Struct, frozen=True, kw_only=True):
    key: str
    value: str
    enabled: bool = True
    description: str | None = None


class HeaderItem(msgspec.Struct, frozen=True, kw_only=True):
    name: str
    value: str
    enabled: bool = True


class AuthConfig(msgspec.Struct, frozen=True, kw_only=True):
    type: Literal["none", "inherit", "bearer", "basic", "api_key"] = "none"
    token: str | None = None
    username: str | None = None
    password: str | None = None
    key: str | None = None
    value: str | None = None
    add_to: Literal["header", "query"] = "header"


type RouteMode = Literal["inherit", "direct", "tunnel", "target"]


class RouteConfig(msgspec.Struct, frozen=True, kw_only=True):
    mode: Literal["direct", "tunnel", "target"] = "direct"
    tunnel_id: str | None = None
    tunnel_target_id: str | None = None


class RequestData(msgspec.Struct, frozen=True, kw_only=True):
    headers: list[HeaderItem] = []
    params: list[KeyValue] = []
    auth: AuthConfig = AuthConfig()
    body_type: BodyType = "none"
    body_content: str | None = None
    timeout_seconds: float = 30.0
    follow_redirects: bool = True
    tls_verify: bool = True
    route_mode: RouteMode | None = None
    tunnel_target_id: str | None = None
    tunnel_id: str | None = None
    pre_request_script: str | None = None
    post_request_script: str | None = None


class RequestSummary(msgspec.Struct, frozen=True, kw_only=True):
    id: str
    collection_id: str
    owner_user_id: str
    folder: str | None
    name: str
    method: HttpMethod
    url: str
    body_type: BodyType
    sort_order: int
    created_at: int
    updated_at: int


class RequestDetail(msgspec.Struct, frozen=True, kw_only=True):
    summary: RequestSummary
    data: RequestData


class FolderItem(msgspec.Struct, frozen=True, kw_only=True):
    id: str
    name: str
    parent_id: str | None = None


class CollectionContent(msgspec.Struct, frozen=True, kw_only=True):
    folders: list[FolderItem] = []
    auth: AuthConfig = AuthConfig()
    headers: list[HeaderItem] = []
    variables: list[KeyValue] = []
    route: RouteConfig = RouteConfig()


class CollectionOwner(msgspec.Struct, frozen=True, kw_only=True):
    id: str
    full_name: str


class CollectionSummary(msgspec.Struct, frozen=True, kw_only=True):
    id: str
    name: str
    description: str | None
    owner: CollectionOwner
    team_id: str | None
    team_access: TeamAccess
    access: Access
    can_manage: bool = True
    revision: int
    request_count: int
    created_at: int
    updated_at: int
    updated_by_name: str | None


class CollectionDetail(msgspec.Struct, frozen=True, kw_only=True):
    summary: CollectionSummary
    content: CollectionContent
    requests: list[RequestSummary]


class CreateCollectionRequest(msgspec.Struct, frozen=True, kw_only=True):
    name: str
    description: str | None = None
    team_id: str | None = None
    team_access: TeamAccess = "none"
    content: CollectionContent = CollectionContent()


class UpdateCollectionRequest(msgspec.Struct, frozen=True, kw_only=True):
    name: str
    description: str | None = None
    content: CollectionContent
    revision: int


class PatchCollectionRequest(msgspec.Struct, frozen=True, kw_only=True):
    revision: int
    name: str | msgspec.UnsetType = msgspec.UNSET
    description: str | None | msgspec.UnsetType = msgspec.UNSET
    folders: list[FolderItem] | msgspec.UnsetType = msgspec.UNSET
    auth: AuthConfig | msgspec.UnsetType = msgspec.UNSET
    headers: list[HeaderItem] | msgspec.UnsetType = msgspec.UNSET
    variables: list[KeyValue] | msgspec.UnsetType = msgspec.UNSET
    route: RouteConfig | msgspec.UnsetType = msgspec.UNSET


class CreateRequestInput(msgspec.Struct, frozen=True, kw_only=True):
    name: str
    method: HttpMethod = "GET"
    url: str = ""
    folder: str | None = None
    data: RequestData = RequestData()
    sort_order: int = 0


class UpdateRequestInput(msgspec.Struct, frozen=True, kw_only=True):
    name: str
    method: HttpMethod
    url: str
    folder: str | None = None
    data: RequestData
    sort_order: int = 0
    expected_updated_at: int | None = None


class PatchRequestInput(msgspec.Struct, frozen=True, kw_only=True):
    name: str | msgspec.UnsetType = msgspec.UNSET
    method: HttpMethod | msgspec.UnsetType = msgspec.UNSET
    url: str | msgspec.UnsetType = msgspec.UNSET
    folder: str | None | msgspec.UnsetType = msgspec.UNSET
    sort_order: int | msgspec.UnsetType = msgspec.UNSET
    timeout_seconds: float | msgspec.UnsetType = msgspec.UNSET
    follow_redirects: bool | msgspec.UnsetType = msgspec.UNSET
    tls_verify: bool | msgspec.UnsetType = msgspec.UNSET
    route_mode: RouteMode | None | msgspec.UnsetType = msgspec.UNSET
    tunnel_id: str | None | msgspec.UnsetType = msgspec.UNSET
    tunnel_target_id: str | None | msgspec.UnsetType = msgspec.UNSET
    headers: list[HeaderItem] | msgspec.UnsetType = msgspec.UNSET
    params: list[KeyValue] | msgspec.UnsetType = msgspec.UNSET
    auth: AuthConfig | msgspec.UnsetType = msgspec.UNSET
    body_type: BodyType | msgspec.UnsetType = msgspec.UNSET
    body_content: str | None | msgspec.UnsetType = msgspec.UNSET
    pre_request_script: str | None | msgspec.UnsetType = msgspec.UNSET
    post_request_script: str | None | msgspec.UnsetType = msgspec.UNSET
    expected_updated_at: int | None = None
    include_data: bool = True


class ImportCollectionRequest(msgspec.Struct, frozen=True, kw_only=True):
    name: str
    description: str | None = None
    team_access: TeamAccess = "none"
    content: CollectionContent = CollectionContent()
    requests: list[CreateRequestInput] = []


class ReorderRequestsInput(msgspec.Struct, frozen=True, kw_only=True):
    request_ids: list[str]
    folder: str | None = None
    update_folder: bool = False


class DuplicateRequestInput(msgspec.Struct, frozen=True, kw_only=True):
    target_collection_id: str | None = None
    folder: str | None = None
    name: str | None = None
    sort_order: int | None = None


class MoveRequestInput(msgspec.Struct, frozen=True, kw_only=True):
    target_collection_id: str
    folder: str | None = None
    sort_order: int | None = None


class DuplicateCollectionInput(msgspec.Struct, frozen=True, kw_only=True):
    name: str | None = None


class EnvironmentVariable(msgspec.Struct, frozen=True, kw_only=True):
    key: str
    value: str
    secret: bool = False
    enabled: bool = True


class SecretValue(msgspec.Struct, frozen=True, kw_only=True):
    key: str
    value: str


class EnvironmentSummary(msgspec.Struct, frozen=True, kw_only=True):
    id: str
    name: str
    owner: CollectionOwner
    team_id: str | None
    team_access: TeamAccess
    access: Access
    can_manage: bool
    variable_count: int
    created_at: int
    updated_at: int


class EnvironmentDetail(msgspec.Struct, frozen=True, kw_only=True):
    summary: EnvironmentSummary
    variables: list[EnvironmentVariable]


class CreateEnvironmentRequest(msgspec.Struct, frozen=True, kw_only=True):
    name: str
    team_id: str | None = None
    team_access: TeamAccess = "none"
    variables: list[EnvironmentVariable] = []


class UpdateEnvironmentRequest(msgspec.Struct, frozen=True, kw_only=True):
    name: str
    variables: list[EnvironmentVariable]


class SaveEnvironmentSecretsRequest(msgspec.Struct, frozen=True, kw_only=True):
    values: list[SecretValue]


class ShareResourceRequest(msgspec.Struct, frozen=True, kw_only=True):
    team_access: TeamAccess


# Request Execution & Dispatch


class ExecuteRequestInput(msgspec.Struct, frozen=True, kw_only=True):
    method: HttpMethod
    url: str
    headers: list[HeaderItem] = []
    params: list[KeyValue] = []
    auth: AuthConfig = AuthConfig()
    body_type: BodyType = "none"
    body_content: str | None = None
    timeout_seconds: float = 30.0
    follow_redirects: bool = True
    tls_verify: bool = True
    route_mode: RouteMode | None = None
    tunnel_target_id: str | None = None
    tunnel_id: str | None = None
    environment_id: str | None = None
    collection_id: str | None = None
    request_id: str | None = None
    # Values set by the pre-request script; they override collection and environment values.
    variables: dict[str, str] = {}
    # Keys explicitly unset by scripts so DB collection/environment fallbacks don't resurrect them.
    unset_variables: list[str] = []


class ResponseHeader(msgspec.Struct, frozen=True, kw_only=True):
    name: str
    value: str


class ExecuteResponseOutput(msgspec.Struct, frozen=True, kw_only=True):
    """`status` is 0 when no HTTP response arrived; `error_code`/`error_message` say why.

    Text bodies come back in `body`; non-UTF-8 bodies set `is_binary` and use `body_base64`.
    """

    status: int
    status_text: str
    headers: list[ResponseHeader]
    body: str
    body_base64: str
    is_binary: bool = False
    url: str
    redirected: bool = False
    duration_ms: int
    size_bytes: int
    history_id: str | None = None
    error_code: str | None = None
    error_message: str | None = None


class HistoryEntrySummary(msgspec.Struct, frozen=True, kw_only=True):
    id: str
    method: HttpMethod
    url: str
    status: int | None
    duration_ms: int
    size_bytes: int
    error_code: str | None
    created_at: int


class HistoryDetailOutput(msgspec.Struct, frozen=True, kw_only=True):
    entry: HistoryEntrySummary
    request_headers: list[ResponseHeader]
    request_body: str | None
    response_headers: list[ResponseHeader]
    response_body: str | None
    error_message: str | None = None
