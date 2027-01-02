from typing import Any, Literal

import msgspec

PlatformRole = Literal["admin", "member"]
UserStatus = Literal["setup", "active", "disabled"]
TeamStatus = Literal["active", "archived"]
TeamRole = Literal["owner", "editor", "member"]
TeamJoinPolicy = Literal["open", "request", "invite_only"]
AuditOutcome = Literal["success", "denied", "error"]
AuthAttemptKind = Literal["setup", "sign_in", "mfa", "reset"]


class PageMeta(msgspec.Struct, rename="camel", frozen=True):
    page: int
    page_size: int
    total: int
    total_pages: int


class AdminUserListItem(msgspec.Struct, rename="camel", frozen=True):
    id: str
    email: str
    full_name: str
    platform_role: PlatformRole
    status: UserStatus
    mfa_enabled: bool
    team_count: int
    active_session_count: int
    last_seen_at: int | None
    created_at: int
    updated_at: int


class AdminUserListResponse(msgspec.Struct, rename="camel", frozen=True):
    items: list[AdminUserListItem]
    meta: PageMeta


class AdminUserTeamMembership(msgspec.Struct, rename="camel", frozen=True):
    team_id: str
    team_name: str
    team_status: TeamStatus
    role: TeamRole
    status: Literal["active", "suspended"]
    joined_at: int


class AdminSessionRow(msgspec.Struct, rename="camel", frozen=True):
    id: str
    user_id: str | None
    user_email: str | None
    user_name: str | None
    team_id: str | None
    team_name: str | None
    stage: Literal["setup", "mfa", "full"]
    user_agent: str | None
    client_ip: str | None
    created_at: int
    last_seen_at: int
    expires_at: int
    revoked_at: int | None


class AdminSessionListResponse(msgspec.Struct, rename="camel", frozen=True):
    items: list[AdminSessionRow]
    meta: PageMeta


class AdminAccessTokenRow(msgspec.Struct, rename="camel", frozen=True):
    id: str
    user_id: str
    user_email: str
    user_name: str
    team_id: str
    team_name: str
    name: str
    token_prefix: str
    scopes: list[str]
    created_at: int
    last_used_at: int | None
    expires_at: int
    revoked_at: int | None


class AdminAccessTokenListResponse(msgspec.Struct, rename="camel", frozen=True):
    items: list[AdminAccessTokenRow]
    meta: PageMeta


class AdminUserDetailResponse(msgspec.Struct, rename="camel", frozen=True):
    user: AdminUserListItem
    teams: list[AdminUserTeamMembership]
    sessions: list[AdminSessionRow]
    tokens: list[AdminAccessTokenRow]
    database_bytes: int


class AdminCreateUserRequest(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True
):
    email: str
    full_name: str
    platform_role: PlatformRole = "member"
    password: str | None = None
    team_id: str | None = None
    team_role: TeamRole = "member"


class AdminCreateUserResponse(msgspec.Struct, rename="camel", frozen=True):
    user: AdminUserListItem
    reset_token: str | None = None
    reset_expires_at: int | None = None


class AdminUpdateUserRequest(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True
):
    full_name: str | None = None
    platform_role: PlatformRole | None = None
    status: Literal["active", "disabled"] | None = None
    current_password: str | None = None


class AdminReauthRequest(msgspec.Struct, rename="camel", forbid_unknown_fields=True):
    current_password: str


class AdminResetPasswordResponse(msgspec.Struct, rename="camel", frozen=True):
    reset_token: str
    expires_at: int
    emailed: bool


class AdminRevokeSessionsResponse(msgspec.Struct, rename="camel", frozen=True):
    revoked_count: int


class AdminTeamListItem(msgspec.Struct, rename="camel", frozen=True):
    id: str
    name: str
    description: str
    status: TeamStatus
    join_policy: str
    allowed_domains: str
    member_count: int
    pending_request_count: int
    active_invite_count: int
    created_by: str
    created_by_email: str | None
    created_at: int


class AdminTeamListResponse(msgspec.Struct, rename="camel", frozen=True):
    items: list[AdminTeamListItem]
    meta: PageMeta


class AdminTeamMemberRow(msgspec.Struct, rename="camel", frozen=True):
    user_id: str
    email: str
    full_name: str
    user_status: UserStatus
    role: TeamRole
    status: Literal["active", "suspended"]
    joined_at: int


class AdminTeamDetailResponse(msgspec.Struct, rename="camel", frozen=True):
    team: AdminTeamListItem
    members: list[AdminTeamMemberRow]


class AdminCreateTeamRequest(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True
):
    name: str
    description: str = ""
    join_policy: TeamJoinPolicy = "request"
    allowed_domains: str = ""
    owner_user_id: str | None = None


class AdminUpdateTeamRequest(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True
):
    name: str | None = None
    description: str | None = None
    status: TeamStatus | None = None
    join_policy: TeamJoinPolicy | None = None
    allowed_domains: str | None = None


class AdminTeamMemberUpsertRequest(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True
):
    user_id: str
    role: TeamRole = "member"
    status: Literal["active", "suspended"] = "active"


class AdminJoinRequestQueueRow(msgspec.Struct, rename="camel", frozen=True):
    id: str
    team_id: str
    team_name: str
    user_id: str
    user_email: str
    user_name: str
    status: Literal["pending", "approved", "rejected", "canceled"]
    role: Literal["owner", "member"]
    message: str
    created_at: int
    reviewed_at: int | None


class AdminInvitationQueueRow(msgspec.Struct, rename="camel", frozen=True):
    id: str
    team_id: str
    team_name: str
    email: str | None
    role: TeamRole
    created_by: str
    created_by_email: str | None
    created_at: str
    expires_at: str
    used_at: str | None


class AdminTeamQueuesResponse(msgspec.Struct, rename="camel", frozen=True):
    join_requests: list[AdminJoinRequestQueueRow]
    invitations: list[AdminInvitationQueueRow]


class AdminAuditEventRow(msgspec.Struct, rename="camel", frozen=True):
    id: str
    occurred_at: int
    actor_user_id: str | None
    actor_email: str | None
    team_id: str | None
    team_name: str | None
    credential: str | None
    action: str
    outcome: AuditOutcome
    request_id: str
    client_ip: str | None
    details: dict[str, Any]


class AdminAuditListResponse(msgspec.Struct, rename="camel", frozen=True):
    items: list[AdminAuditEventRow]
    meta: PageMeta
    actions: list[str]


class AdminAuthAttemptRow(msgspec.Struct, rename="camel", frozen=True):
    id: int
    kind: AuthAttemptKind
    subject: str
    client_ip: str
    succeeded: bool
    attempted_at: int


class AdminAuthAttemptSummaryBucket(msgspec.Struct, rename="camel", frozen=True):
    bucket_start: int
    succeeded: int
    failed: int


class AdminAuthAttemptListResponse(msgspec.Struct, rename="camel", frozen=True):
    items: list[AdminAuthAttemptRow]
    meta: PageMeta
    buckets: list[AdminAuthAttemptSummaryBucket]


class AdminOverviewSummaryResponse(msgspec.Struct, rename="camel", frozen=True):
    total_users: int
    active_users: int
    disabled_users: int
    admin_users: int
    total_teams: int
    active_teams: int
    pending_join_requests: int
    active_sessions: int
    active_tokens: int
    failed_auth_last_day: int
    audit_events_last_day: int
    recent_audit: list[AdminAuditEventRow]
    auth_buckets: list[AdminAuthAttemptSummaryBucket]
