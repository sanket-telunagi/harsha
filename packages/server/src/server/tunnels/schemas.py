from typing import Literal

import msgspec

AccessLevel = Literal["read", "write"]
AuthMethod = Literal["key", "certificate", "password"]
HostKeyPolicy = Literal["pinned", "ca"]
Protocol = Literal[
    "postgres", "mysql", "mariadb", "oracle", "mssql", "http", "https", "tcp"
]
RequestPolicy = Literal["none", "team", "everyone"]
AutoAccess = Literal["none", "read", "write"]
TlsMode = Literal["disable", "prefer", "require", "verify_full"]


class _Input(msgspec.Struct, rename="camel", forbid_unknown_fields=True, kw_only=True):
    pass


class HopInput(_Input):
    host: str
    username: str
    auth_method: AuthMethod
    port: int = 22
    private_key: str | None = None
    passphrase: str | None = None
    certificate: str | None = None
    password: str | None = None
    host_key_policy: HostKeyPolicy = "pinned"
    host_key: str | None = None


class ConnectionCheckRequest(_Input):
    hops: list[HopInput]
    owner_team_id: str | None = None
    target_host: str | None = None
    target_port: int | None = None


class StoredCheckRequest(_Input):
    target_host: str | None = None
    target_port: int | None = None
    hop_position: int | None = None


class CreateTunnelRequest(_Input):
    name: str
    hops: list[HopInput]
    owner_team_id: str | None = None
    description: str = ""
    keep_warm: bool = False
    max_connections: int = 1
    max_channels: int = 64
    acknowledge_shared_identity: bool = False


class UpdateTunnelRequest(_Input):
    name: str | None = None
    description: str | None = None
    enabled: bool | None = None
    keep_warm: bool | None = None
    max_connections: int | None = None
    max_channels: int | None = None


class HopCredentialRequest(_Input):
    auth_method: AuthMethod
    private_key: str | None = None
    passphrase: str | None = None
    certificate: str | None = None
    password: str | None = None


class HostKeyApproveRequest(_Input):
    host_key: str
    host_key_policy: HostKeyPolicy = "pinned"


class TargetInput(_Input):
    name: str
    protocol: Protocol
    target_host: str
    target_port: int
    description: str = ""
    environment: str = ""
    database_name: str | None = None
    tls_mode: TlsMode = "prefer"
    tls_server_name: str | None = None
    request_policy: RequestPolicy | None = None
    auto_access: AutoAccess = "none"
    allow_bastion_loopback: bool = False
    max_connections: int = 16
    enabled: bool = True


class UpdateTargetRequest(_Input):
    name: str | None = None
    description: str | None = None
    environment: str | None = None
    target_host: str | None = None
    target_port: int | None = None
    database_name: str | None = None
    tls_mode: TlsMode | None = None
    tls_server_name: str | None = None
    request_policy: RequestPolicy | None = None
    auto_access: AutoAccess | None = None
    allow_bastion_loopback: bool | None = None
    max_connections: int | None = None
    enabled: bool | None = None


class TargetCredentialRequest(_Input):
    username: str
    password: str


class ShareRequest(_Input):
    access: AccessLevel
    expires_in_days: int | None = None


class UserGrantRequest(_Input):
    email: str
    access: AccessLevel
    duration_days: int | None = None


class AccessRequestCreate(_Input):
    access: AccessLevel
    reason: str
    duration_days: int = 30


class ReviewRequest(_Input):
    action: Literal["approve", "reject"]
    access: AccessLevel | None = None
    duration_days: int | None = None
    note: str | None = None


class ProbeRequest(_Input):
    access: AccessLevel | None = None


class _Output(msgspec.Struct, rename="camel", kw_only=True):
    pass


class HopCheckView(_Output):
    position: int
    status: str
    connection_ms: int | None = None
    fingerprint: str | None = None
    host_key: str | None = None
    message: str | None = None


class TargetProbeView(_Output):
    status: str
    channel_open_ms: int | None = None
    message: str | None = None


class ConnectionCheckResponse(_Output):
    ok: bool
    hops: list[HopCheckView]
    target: TargetProbeView | None = None


class TunnelStatusView(_Output):
    state: str
    last_error_code: str | None = None
    last_error_message: str | None = None
    connections: int = 0
    channels: int = 0
    leases: int = 0
    connected_at: int | None = None


class HopView(_Output):
    position: int
    host: str
    port: int
    username: str
    auth_method: str
    credential_configured: bool
    public_key_sha256: str | None
    host_key_policy: str
    host_key_fingerprint: str | None
    host_key_approved_at: int
    rotated_at: int


class CredentialView(_Output):
    access: str
    username: str
    rotated_at: int


class ManagedTargetView(_Output):
    id: str
    name: str
    description: str
    environment: str
    protocol: str
    target_host: str
    target_port: int
    database_name: str | None
    tls_mode: str
    tls_server_name: str | None
    request_policy: str
    auto_access: str
    allow_bastion_loopback: bool
    max_connections: int
    enabled: bool
    credentials: list[CredentialView]
    available_access: list[str]
    share_count: int
    grant_count: int
    pending_requests: int


class TunnelView(_Output):
    id: str
    owner_team_id: str | None
    owner_team_name: str | None
    name: str
    description: str
    enabled: bool
    keep_warm: bool
    max_connections: int
    max_channels: int
    created_at: int
    updated_at: int
    hops: list[HopView]
    targets: list[ManagedTargetView]
    status: TunnelStatusView


class TeamOption(_Output):
    id: str
    name: str


class TunnelsResponse(_Output):
    tunnels: list[TunnelView]
    teams: list[TeamOption]
    owned_team_ids: list[str]
    can_create_platform: bool


class TunnelResponse(_Output):
    tunnel: TunnelView


class TargetResponse(_Output):
    target: ManagedTargetView


class BastionHopConfig(_Output):
    position: int
    host: str
    auth_method: str
    permit_open: list[str]
    authorized_keys_line: str | None
    note: str | None = None


class BastionConfigResponse(_Output):
    hops: list[BastionHopConfig]


class AccessRequestView(_Output):
    id: str
    target_id: str
    target_name: str
    environment: str
    tunnel_name: str
    user_id: str
    user_name: str
    user_email: str
    access: str
    duration_days: int
    reason: str
    status: str
    granted_access: str | None
    granted_expires_at: int | None
    review_note: str | None
    created_at: int
    pending_until: int
    reviewed_at: int | None
    reviewer_name: str | None
    current_access: str | None = None


class AccessRequestsResponse(_Output):
    requests: list[AccessRequestView]


class AccessRequestResponse(_Output):
    request: AccessRequestView


class UserTargetView(_Output):
    id: str
    name: str
    description: str
    environment: str
    protocol: str
    tunnel_name: str
    effective_access: str | None
    access_expires_at: int | None
    available_access: list[str]
    can_request: bool
    manageable: bool
    state: str
    pending_request: AccessRequestView | None = None
    last_decision: AccessRequestView | None = None


class UserTargetsResponse(_Output):
    targets: list[UserTargetView]
    pending_reviews: int


class ShareView(_Output):
    team_id: str
    team_name: str
    access: str
    expires_at: int | None
    granted_by_name: str
    created_at: int


class GrantView(_Output):
    user_id: str
    user_name: str
    user_email: str
    access: str
    source: str
    expires_at: int | None
    granted_by_name: str
    created_at: int


class TargetAccessResponse(_Output):
    shares: list[ShareView]
    grants: list[GrantView]


class ProbeResponse(_Output):
    ok: bool
    state: str
    channel_open_ms: int | None = None
    message: str | None = None


class OkResponse(_Output):
    ok: bool = True
