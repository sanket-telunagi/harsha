from typing import Any

from litestar import Request, Response, delete, get, patch, post, put

from server.admin.schemas import (
    AdminAccessTokenListResponse,
    AdminAuditListResponse,
    AdminAuthAttemptListResponse,
    AdminCreateTeamRequest,
    AdminCreateUserRequest,
    AdminCreateUserResponse,
    AdminOverviewSummaryResponse,
    AdminReauthRequest,
    AdminResetPasswordResponse,
    AdminRevokeSessionsResponse,
    AdminSessionListResponse,
    AdminTeamDetailResponse,
    AdminTeamListResponse,
    AdminTeamMemberUpsertRequest,
    AdminTeamQueuesResponse,
    AdminUpdateTeamRequest,
    AdminUpdateUserRequest,
    AdminUserDetailResponse,
    AdminUserListResponse,
)
from server.admin.service import AdminService
from server.auth.actor import Actor
from server.auth.guards import (
    require_platform_admin,
    require_session_actor,
    web_client_guard,
)
from server.database.connection import borrow_read_connection
from server.paths import get_db_path


def _svc(request: Request[Any, Any, Any]) -> AdminService:
    return AdminService(request.app.state.db_writer, request.app.state.settings)


def _req_id(request: Request[Any, Any, Any]) -> str:
    return str(request.scope["state"].get("request_id", ""))


def _client_ip(request: Request[Any, Any, Any]) -> str:
    return request.client.host if request.client else "127.0.0.1"


def _actor(request: Request[Any, Any, Any]) -> Actor:
    return request.scope["state"]["actor"]


def _parse_int_opt(val: str | None) -> int | None:
    if val is None or not val.strip():
        return None
    try:
        return int(val.strip())
    except ValueError:
        return None


def _parse_bool_opt(val: str | None) -> bool | None:
    if val is None or not val.strip():
        return None
    low = val.strip().lower()
    if low in ("true", "1", "yes"):
        return True
    if low in ("false", "0", "no"):
        return False
    return None


@get("/api/admin/overview", guards=[require_session_actor, require_platform_admin])
async def admin_overview_endpoint(
    request: Request[Any, Any, Any],
) -> AdminOverviewSummaryResponse:
    with borrow_read_connection(get_db_path()) as conn:
        return _svc(request).get_overview(conn)


@get("/api/admin/users", guards=[require_session_actor, require_platform_admin])
async def admin_list_users_endpoint(
    request: Request[Any, Any, Any],
    page: int = 1,
    pageSize: int = 25,
    q: str = "",
    role: str = "",
    status: str = "",
    sort: str = "created_at_desc",
) -> AdminUserListResponse:
    with borrow_read_connection(get_db_path()) as conn:
        return _svc(request).list_users(
            conn, page=page, page_size=pageSize, q=q, role=role, status=status, sort=sort
        )


@post(
    "/api/admin/users",
    guards=[web_client_guard, require_session_actor, require_platform_admin],
    status_code=201,
)
async def admin_create_user_endpoint(
    request: Request[Any, Any, Any],
    data: AdminCreateUserRequest,
) -> AdminCreateUserResponse:
    return await _svc(request).create_user(
        _actor(request),
        data,
        request_id=_req_id(request),
        client_ip=_client_ip(request),
    )


@get(
    "/api/admin/users/{user_id:str}",
    guards=[require_session_actor, require_platform_admin],
)
async def admin_get_user_endpoint(
    request: Request[Any, Any, Any],
    user_id: str,
) -> AdminUserDetailResponse:
    with borrow_read_connection(get_db_path()) as conn:
        return _svc(request).get_user_detail(conn, user_id)


@patch(
    "/api/admin/users/{user_id:str}",
    guards=[web_client_guard, require_session_actor, require_platform_admin],
)
async def admin_update_user_endpoint(
    request: Request[Any, Any, Any],
    user_id: str,
    data: AdminUpdateUserRequest,
) -> AdminUserDetailResponse:
    return await _svc(request).update_user(
        _actor(request),
        user_id,
        data,
        request_id=_req_id(request),
        client_ip=_client_ip(request),
    )


@post(
    "/api/admin/users/{user_id:str}/reset-mfa",
    guards=[web_client_guard, require_session_actor, require_platform_admin],
    status_code=200,
)
async def admin_reset_user_mfa_endpoint(
    request: Request[Any, Any, Any],
    user_id: str,
    data: AdminReauthRequest,
) -> dict[str, bool]:
    return await _svc(request).reset_user_mfa(
        _actor(request),
        user_id,
        data.current_password,
        request_id=_req_id(request),
        client_ip=_client_ip(request),
    )


@post(
    "/api/admin/users/{user_id:str}/reset-password",
    guards=[web_client_guard, require_session_actor, require_platform_admin],
    status_code=200,
)
async def admin_reset_user_password_endpoint(
    request: Request[Any, Any, Any],
    user_id: str,
) -> AdminResetPasswordResponse:
    return await _svc(request).trigger_password_reset(
        _actor(request),
        user_id,
        request_id=_req_id(request),
        client_ip=_client_ip(request),
    )


@post(
    "/api/admin/users/{user_id:str}/revoke-sessions",
    guards=[web_client_guard, require_session_actor, require_platform_admin],
    status_code=200,
)
async def admin_revoke_user_sessions_endpoint(
    request: Request[Any, Any, Any],
    user_id: str,
) -> AdminRevokeSessionsResponse:
    return await _svc(request).revoke_all_user_sessions(
        _actor(request),
        user_id,
        request_id=_req_id(request),
        client_ip=_client_ip(request),
    )


@get("/api/admin/teams", guards=[require_session_actor, require_platform_admin])
async def admin_list_teams_endpoint(
    request: Request[Any, Any, Any],
    page: int = 1,
    pageSize: int = 25,
    q: str = "",
    status: str = "",
    sort: str = "created_at_desc",
) -> AdminTeamListResponse:
    with borrow_read_connection(get_db_path()) as conn:
        return _svc(request).list_teams(
            conn, page=page, page_size=pageSize, q=q, status=status, sort=sort
        )


@post(
    "/api/admin/teams",
    guards=[web_client_guard, require_session_actor, require_platform_admin],
    status_code=201,
)
async def admin_create_team_endpoint(
    request: Request[Any, Any, Any],
    data: AdminCreateTeamRequest,
) -> AdminTeamDetailResponse:
    return await _svc(request).create_team(
        _actor(request),
        data,
        request_id=_req_id(request),
        client_ip=_client_ip(request),
    )


@get("/api/admin/teams/queues", guards=[require_session_actor, require_platform_admin])
async def admin_team_queues_endpoint(
    request: Request[Any, Any, Any],
) -> AdminTeamQueuesResponse:
    with borrow_read_connection(get_db_path()) as conn:
        return _svc(request).get_team_queues(conn)


@get(
    "/api/admin/teams/{team_id:str}",
    guards=[require_session_actor, require_platform_admin],
)
async def admin_get_team_endpoint(
    request: Request[Any, Any, Any],
    team_id: str,
) -> AdminTeamDetailResponse:
    with borrow_read_connection(get_db_path()) as conn:
        return _svc(request).get_team_detail(conn, team_id)


@patch(
    "/api/admin/teams/{team_id:str}",
    guards=[web_client_guard, require_session_actor, require_platform_admin],
)
async def admin_update_team_endpoint(
    request: Request[Any, Any, Any],
    team_id: str,
    data: AdminUpdateTeamRequest,
) -> AdminTeamDetailResponse:
    return await _svc(request).update_team(
        _actor(request),
        team_id,
        data,
        request_id=_req_id(request),
        client_ip=_client_ip(request),
    )


@put(
    "/api/admin/teams/{team_id:str}/members",
    guards=[web_client_guard, require_session_actor, require_platform_admin],
)
async def admin_upsert_team_member_endpoint(
    request: Request[Any, Any, Any],
    team_id: str,
    data: AdminTeamMemberUpsertRequest,
) -> AdminTeamDetailResponse:
    return await _svc(request).upsert_team_member(
        _actor(request),
        team_id,
        data,
        request_id=_req_id(request),
        client_ip=_client_ip(request),
    )


@delete(
    "/api/admin/teams/{team_id:str}/members/{user_id:str}",
    guards=[web_client_guard, require_session_actor, require_platform_admin],
    status_code=200,
)
async def admin_remove_team_member_endpoint(
    request: Request[Any, Any, Any],
    team_id: str,
    user_id: str,
) -> AdminTeamDetailResponse:
    return await _svc(request).remove_team_member(
        _actor(request),
        team_id,
        user_id,
        request_id=_req_id(request),
        client_ip=_client_ip(request),
    )


@get("/api/admin/sessions", guards=[require_session_actor, require_platform_admin])
async def admin_list_sessions_endpoint(
    request: Request[Any, Any, Any],
    page: int = 1,
    pageSize: int = 25,
    q: str = "",
    userId: str = "",
    includeInactive: str | None = None,
) -> AdminSessionListResponse:
    inc = _parse_bool_opt(includeInactive) or False
    with borrow_read_connection(get_db_path()) as conn:
        return _svc(request).list_sessions(
            conn,
            page=page,
            page_size=pageSize,
            q=q,
            user_id=userId,
            include_inactive=inc,
        )


@delete(
    "/api/admin/sessions/{session_id:str}",
    guards=[web_client_guard, require_session_actor, require_platform_admin],
    status_code=200,
)
async def admin_revoke_session_endpoint(
    request: Request[Any, Any, Any],
    session_id: str,
) -> dict[str, bool]:
    return await _svc(request).revoke_session(
        _actor(request),
        session_id,
        request_id=_req_id(request),
        client_ip=_client_ip(request),
    )


@post(
    "/api/admin/sessions/prune",
    guards=[web_client_guard, require_session_actor, require_platform_admin],
    status_code=200,
)
async def admin_prune_sessions_endpoint(
    request: Request[Any, Any, Any],
) -> AdminRevokeSessionsResponse:
    return await _svc(request).prune_sessions(
        _actor(request),
        request_id=_req_id(request),
        client_ip=_client_ip(request),
    )


@get("/api/admin/tokens", guards=[require_session_actor, require_platform_admin])
async def admin_list_tokens_endpoint(
    request: Request[Any, Any, Any],
    page: int = 1,
    pageSize: int = 25,
    q: str = "",
    userId: str = "",
    includeInactive: str | None = None,
) -> AdminAccessTokenListResponse:
    inc = _parse_bool_opt(includeInactive) or False
    with borrow_read_connection(get_db_path()) as conn:
        return _svc(request).list_tokens(
            conn,
            page=page,
            page_size=pageSize,
            q=q,
            user_id=userId,
            include_inactive=inc,
        )


@delete(
    "/api/admin/tokens/{token_id:str}",
    guards=[web_client_guard, require_session_actor, require_platform_admin],
    status_code=200,
)
async def admin_revoke_token_endpoint(
    request: Request[Any, Any, Any],
    token_id: str,
) -> dict[str, bool]:
    return await _svc(request).revoke_token(
        _actor(request),
        token_id,
        request_id=_req_id(request),
        client_ip=_client_ip(request),
    )


@get("/api/admin/audit", guards=[require_session_actor, require_platform_admin])
async def admin_list_audit_endpoint(
    request: Request[Any, Any, Any],
    page: int = 1,
    pageSize: int = 25,
    q: str = "",
    action: str = "",
    outcome: str = "",
    actorUserId: str = "",
    teamId: str = "",
    since: str | None = None,
    until: str | None = None,
) -> AdminAuditListResponse:
    with borrow_read_connection(get_db_path()) as conn:
        return _svc(request).list_audit_events(
            conn,
            page=page,
            page_size=pageSize,
            q=q,
            action=action,
            outcome=outcome,
            actor_user_id=actorUserId,
            team_id=teamId,
            since=_parse_int_opt(since),
            until=_parse_int_opt(until),
        )


@get("/api/admin/audit/export", guards=[require_session_actor, require_platform_admin])
async def admin_export_audit_endpoint(
    request: Request[Any, Any, Any],
    format: str = "csv",
    q: str = "",
    action: str = "",
    outcome: str = "",
    actorUserId: str = "",
    teamId: str = "",
    since: str | None = None,
    until: str | None = None,
) -> Response[bytes]:
    fmt = "json" if format.lower() == "json" else "csv"
    with borrow_read_connection(get_db_path()) as conn:
        payload, media_type, filename = _svc(request).export_audit_payload(
            conn,
            fmt=fmt,
            q=q,
            action=action,
            outcome=outcome,
            actor_user_id=actorUserId,
            team_id=teamId,
            since=_parse_int_opt(since),
            until=_parse_int_opt(until),
        )
    return Response(
        content=payload,
        media_type=media_type,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Content-Type-Options": "nosniff",
        },
    )


@get(
    "/api/admin/auth-attempts",
    guards=[require_session_actor, require_platform_admin],
)
async def admin_list_auth_attempts_endpoint(
    request: Request[Any, Any, Any],
    page: int = 1,
    pageSize: int = 25,
    q: str = "",
    kind: str = "",
    succeeded: str | None = None,
    since: str | None = None,
    until: str | None = None,
) -> AdminAuthAttemptListResponse:
    with borrow_read_connection(get_db_path()) as conn:
        return _svc(request).list_auth_attempts(
            conn,
            page=page,
            page_size=pageSize,
            q=q,
            kind=kind,
            succeeded=_parse_bool_opt(succeeded),
            since=_parse_int_opt(since),
            until=_parse_int_opt(until),
        )


admin_handlers = [
    admin_overview_endpoint,
    admin_list_users_endpoint,
    admin_create_user_endpoint,
    admin_get_user_endpoint,
    admin_update_user_endpoint,
    admin_reset_user_mfa_endpoint,
    admin_reset_user_password_endpoint,
    admin_revoke_user_sessions_endpoint,
    admin_list_teams_endpoint,
    admin_create_team_endpoint,
    admin_team_queues_endpoint,
    admin_get_team_endpoint,
    admin_update_team_endpoint,
    admin_upsert_team_member_endpoint,
    admin_remove_team_member_endpoint,
    admin_list_sessions_endpoint,
    admin_revoke_session_endpoint,
    admin_prune_sessions_endpoint,
    admin_list_tokens_endpoint,
    admin_revoke_token_endpoint,
    admin_list_audit_endpoint,
    admin_export_audit_endpoint,
    admin_list_auth_attempts_endpoint,
]
