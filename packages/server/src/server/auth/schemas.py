from typing import Any, Literal

import msgspec


class UserInfo(msgspec.Struct, rename="camel"):
    id: str
    email: str
    full_name: str
    platform_role: Literal["admin", "member"]


class TeamInfo(msgspec.Struct, rename="camel"):
    id: str
    name: str
    role: Literal["owner", "editor", "member"]
    description: str = ""


class StatusResponse(msgspec.Struct, rename="camel"):
    initialized: bool
    setup_step: (
        Literal["token", "administrator", "authenticator", "recovery-codes", "ready"]
        | None
    )
    stage: Literal["setup", "mfa", "full"] | None
    user: UserInfo | dict[str, str] | None = None
    team: TeamInfo | None = None
    next: (
        Literal[
            "workspace",
            "create-team",
            "pending",
            "choose-team",
            "account",
            "workbook",
            "teams",
        ]
        | None
    ) = None
    password_reset: Literal["email", "administrator"] = "administrator"
    totp_disabled: bool = False
    totp_mode: str = "all"
    dev_mode: bool = False
    allow_personal_workbook: bool = True
    allow_create_team: bool = False
    default_landing_page: str = "account"
    installation_epoch: str = "uninitialized"


class PlatformPolicySettings(msgspec.Struct, rename="camel"):
    allow_personal_workbook: bool = True
    allow_create_team: bool = False
    default_landing_page: Literal["account", "workbook", "teams"] = "account"
    allow_api_proxy_private_networks: bool = False
    max_user_database_size_mb: int | None = None
    totp_mode: Literal["all", "admin", "off"] = "all"
    allow_custom_tool_mcp: bool = True


class UpdatePlatformSettingsRequest(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True
):
    allow_personal_workbook: bool | None = None
    allow_create_team: bool | None = None
    default_landing_page: Literal["account", "workbook", "teams"] | None = None
    allow_api_proxy_private_networks: bool | None = None
    max_user_database_size_mb: int | None = None
    totp_mode: Literal["all", "admin", "off"] | None = None
    allow_custom_tool_mcp: bool | None = None


class MfaStatusResponse(msgspec.Struct, rename="camel"):
    configured: bool
    confirmed_at: int | None
    totp_mode: str
    totp_disabled: bool


class MfaSetupResponse(msgspec.Struct, rename="camel"):
    qr_svg: str
    setup_key: str


class MfaVerifyRequest(msgspec.Struct, rename="camel", forbid_unknown_fields=True):
    code: str


class MfaVerifyResponse(msgspec.Struct, rename="camel"):
    ok: bool
    recovery_codes: list[str]


class PlatformSettingsResponse(msgspec.Struct, rename="camel"):
    settings: PlatformPolicySettings


class DevResetResponse(msgspec.Struct, rename="camel"):
    setup_token: str


class SetupTokenRequest(msgspec.Struct, rename="camel", forbid_unknown_fields=True):
    setup_token: str


class SetupTokenResponse(msgspec.Struct, rename="camel"):
    setup_step: str


class SetupAdminRequest(msgspec.Struct, rename="camel", forbid_unknown_fields=True):
    full_name: str
    email: str
    password: str
    password_confirmation: str


class SetupAdminResponse(msgspec.Struct, rename="camel"):
    setup_step: str


class SetupAuthenticatorResponse(msgspec.Struct, rename="camel"):
    qr_svg: str
    setup_key: str


class SetupVerifyRequest(msgspec.Struct, rename="camel", forbid_unknown_fields=True):
    code: str


class SetupRecoveryCodesResponse(msgspec.Struct, rename="camel"):
    codes: list[str]


class SetupCompleteRequest(msgspec.Struct, rename="camel", forbid_unknown_fields=True):
    saved: bool


class SignInRequest(msgspec.Struct, rename="camel", forbid_unknown_fields=True):
    email: str
    password: str


class StageResponse(msgspec.Struct, rename="camel"):
    stage: Literal["mfa", "full"]
    next: str | None = None
    team: TeamInfo | None = None
    recovery_codes_low: bool | None = None


class VerifyCodeRequest(msgspec.Struct, rename="camel", forbid_unknown_fields=True):
    code: str


class RecoveryCodeRequest(msgspec.Struct, rename="camel", forbid_unknown_fields=True):
    recovery_code: str


class PasswordResetRequest(msgspec.Struct, rename="camel", forbid_unknown_fields=True):
    email: str


class PasswordResetConfirmRequest(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True
):
    token: str
    password: str
    password_confirmation: str


class CreateTeamRequest(msgspec.Struct, rename="camel", forbid_unknown_fields=True):
    name: str
    description: str = ""
    join_policy: Literal["open", "request", "invite_only"] = "request"
    allowed_domains: str = ""


class SelectTeamRequest(msgspec.Struct, rename="camel", forbid_unknown_fields=True):
    team_id: str


class TeamsListResponse(msgspec.Struct, rename="camel"):
    teams: list[TeamInfo]


class CreateTeamResponse(msgspec.Struct, rename="camel"):
    team: TeamInfo


class MeResponse(msgspec.Struct, rename="camel"):
    user: UserInfo
    team: TeamInfo | None
    credential: Literal["session", "access_token"]
    scopes: list[str]
    capabilities: list[str] = msgspec.field(default_factory=list)


class CreateAccessTokenRequest(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True
):
    name: str
    scopes: list[str]
    expires_in_days: int


class CreateAccessTokenResponse(msgspec.Struct, rename="camel"):
    token: dict[str, Any]
    secret: str


class AccessTokenListItem(msgspec.Struct, rename="camel"):
    id: str
    name: str
    token_prefix: str
    scopes: list[str]
    created_at: int
    expires_at: int
    last_used_at: int | None = None


class AccessTokensListResponse(msgspec.Struct, rename="camel"):
    tokens: list[AccessTokenListItem]


class AccessTokenScope(msgspec.Struct, rename="camel"):
    name: str
    description: str


class AccessTokenScopesResponse(msgspec.Struct, rename="camel"):
    scopes: list[AccessTokenScope]


class AdminUserCounts(msgspec.Struct, rename="camel"):
    total: int
    active: int
    disabled: int
    administrators: int


class AdminUserRow(msgspec.Struct, rename="camel"):
    id: str
    email: str
    full_name: str
    platform_role: Literal["admin", "member"]
    status: Literal["setup", "active", "disabled"]


class AdminTeamRow(msgspec.Struct, rename="camel"):
    id: str
    name: str
    description: str
    status: Literal["active", "archived"]
    member_count: int


class AdminDashboardResponse(msgspec.Struct, rename="camel"):
    data_directory: str
    database_path: str
    initialized_at: int | None
    user_counts: AdminUserCounts
    teams: list[AdminTeamRow]
    users: list[AdminUserRow]


class SignUpRequest(msgspec.Struct, rename="camel", forbid_unknown_fields=True):
    full_name: str
    email: str
    password: str
    password_confirmation: str


class SignUpResponse(msgspec.Struct, rename="camel"):
    setup_step: str = "authenticator"


class AvailableTeamRow(msgspec.Struct, rename="camel"):
    id: str
    name: str
    description: str
    owner_name: str
    join_policy: Literal["open", "request"]
    allowed_domains: str = ""
    can_direct_join: bool = False
    request_status: Literal["none", "pending", "approved", "rejected"] = "none"
    request_id: str | None = None


class DirectJoinResponse(msgspec.Struct, rename="camel"):
    team: TeamInfo


class AvailableTeamsResponse(msgspec.Struct, rename="camel"):
    teams: list[AvailableTeamRow]


class CreateJoinRequest(msgspec.Struct, rename="camel", forbid_unknown_fields=True):
    message: str = ""


class JoinRequestInfo(msgspec.Struct, rename="camel"):
    id: str
    team_id: str
    team_name: str
    user_id: str
    user_name: str
    user_email: str
    status: Literal["pending", "approved", "rejected", "canceled"]
    message: str
    role: Literal["owner", "member"]
    created_at: int
    reviewed_at: int | None = None


class TeamJoinRequestsResponse(msgspec.Struct, rename="camel"):
    requests: list[JoinRequestInfo]


class ReviewJoinRequest(msgspec.Struct, rename="camel", forbid_unknown_fields=True):
    action: Literal["approve", "reject"]
    role: Literal["owner", "editor", "member"] = "member"
    rejection_reason: str = ""


class InvitationView(msgspec.Struct, rename="camel"):
    id: str
    team_id: str
    email: str | None
    role: Literal["owner", "editor", "member"]
    created_by: str
    expires_at: str
    used_at: str | None
    created_at: str
    invite_url: str | None = None


class CreateInvitationRequest(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True
):
    email: str | None = None
    role: Literal["owner", "editor", "member"] = "member"
    expires_in_days: int = 7


class CreateInvitationResponse(msgspec.Struct, rename="camel"):
    invitation: InvitationView
    token: str


class AcceptInvitationRequest(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True
):
    token: str


class InvitationsListResponse(msgspec.Struct, rename="camel"):
    invitations: list[InvitationView]


class AdminMcpToolItem(msgspec.Struct, rename="camel"):
    name: str
    description: str
    input_schema: dict[str, Any]
    scope: str


class AdminMcpToolsResponse(msgspec.Struct, rename="camel"):
    protocol_version: str
    supported_versions: list[str]
    server_info: dict[str, str]
    tools: list[AdminMcpToolItem]


class AdminMcpRunRequest(msgspec.Struct, rename="camel", forbid_unknown_fields=False):
    tool: str | None = None
    arguments: dict[str, Any] | None = None
    message: dict[str, Any] | None = None


class AdminMcpRunResponse(msgspec.Struct, rename="camel"):
    rpc_response: dict[str, Any]
    result: dict[str, Any] | None = None
    structured_content: Any | None = None
    content: list[dict[str, Any]] | None = None
    is_error: bool = False
    duration_ms: float = 0.0
