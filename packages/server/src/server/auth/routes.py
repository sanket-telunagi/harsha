from __future__ import annotations

from typing import Any, cast

import msgspec
from litestar import Request, Response, delete, get, post, put
from litestar.params import FromPath

from server.auth.actor import Actor, PendingSession
from server.auth.guards import (
    dev_mode_guard,
    loopback_guard,
    require_actor,
    require_platform_admin,
    require_scope,
    require_session_actor,
    require_session_stage,
    require_team_owner,
    web_client_guard,
)
from server.auth.repository import (
    get_platform_settings_from_db,
    get_user_teams,
    parse_platform_settings,
)
from server.auth.schemas import (
    AcceptInvitationRequest,
    AccessTokenScope,
    AccessTokenScopesResponse,
    AccessTokensListResponse,
    AdminDashboardResponse,
    AdminMcpRunRequest,
    AdminMcpRunResponse,
    AdminMcpToolItem,
    AdminMcpToolsResponse,
    AvailableTeamsResponse,
    CreateAccessTokenRequest,
    CreateAccessTokenResponse,
    CreateInvitationRequest,
    CreateInvitationResponse,
    CreateJoinRequest,
    CreateTeamRequest,
    CreateTeamResponse,
    DevResetResponse,
    InvitationsListResponse,
    InvitationView,
    JoinRequestInfo,
    MeResponse,
    MfaSetupResponse,
    MfaStatusResponse,
    MfaVerifyRequest,
    MfaVerifyResponse,
    PasswordResetConfirmRequest,
    PasswordResetRequest,
    PlatformSettingsResponse,
    RecoveryCodeRequest,
    ReviewJoinRequest,
    SelectTeamRequest,
    SetupAdminRequest,
    SetupAdminResponse,
    SetupAuthenticatorResponse,
    SetupCompleteRequest,
    SetupRecoveryCodesResponse,
    SetupTokenRequest,
    SetupTokenResponse,
    SetupVerifyRequest,
    SignInRequest,
    SignUpRequest,
    StageResponse,
    StatusResponse,
    TeamInfo,
    TeamJoinRequestsResponse,
    TeamsListResponse,
    UpdatePlatformSettingsRequest,
    UserInfo,
    VerifyCodeRequest,
)
from server.auth.service import AuthService
from server.auth.throttle import anonymize_client_ip
from server.database.connection import open_connection
from server.errors import TesterError
from server.paths import get_db_path


def get_client_ip(request: Request[Any, Any, Any]) -> str:
    raw_ip = request.client.host if request.client else "127.0.0.1"
    return anonymize_client_ip(raw_ip)


def get_request_id(request: Request[Any, Any, Any]) -> str:
    return getattr(request.state, "request_id", "0199d7a2-6a8d-7c2a-9d31-0a6f5f0e2d11")


def set_session_cookie(
    response: Response[Any], token: str, max_age: int, secure: bool = False
) -> None:
    response.set_cookie(
        key="tester_session",
        value=token,
        max_age=max_age,
        httponly=True,
        samesite="lax",
        path="/",
        secure=secure,
    )


def clear_session_cookie(response: Response[Any], secure: bool = False) -> None:
    response.delete_cookie(key="tester_session", path="/")


@get("/api/auth/status")
async def get_status(request: Request[Any, Any, Any]) -> Response[StatusResponse]:
    auth_service: AuthService = request.app.state.auth_service
    actor_or_pending = request.scope["state"].get("actor")
    conn = open_connection(get_db_path())
    try:
        status = await auth_service.get_status(actor_or_pending, conn)
        return Response(
            status,
            headers={"Cache-Control": "no-store, no-cache, must-revalidate"},
        )
    finally:
        conn.close()


@post(
    "/api/dev/reset",
    guards=[loopback_guard, web_client_guard, dev_mode_guard],
)
async def dev_reset_endpoint(
    request: Request[Any, Any, Any],
) -> Response[DevResetResponse]:
    auth_service: AuthService = request.app.state.auth_service
    req_id = get_request_id(request)
    setup_token = await auth_service.dev_reset_local_data(req_id)
    resp = Response(DevResetResponse(setup_token=setup_token))
    clear_session_cookie(resp, secure=auth_service.settings.cookie_secure)
    return resp


@post("/api/setup/token", guards=[loopback_guard, web_client_guard])
async def setup_token_endpoint(
    data: SetupTokenRequest, request: Request[Any, Any, Any]
) -> Response[SetupTokenResponse]:
    auth_service: AuthService = request.app.state.auth_service
    ip = get_client_ip(request)
    req_id = get_request_id(request)
    step, session_token = await auth_service.redeem_setup_token(
        data.setup_token, ip, req_id
    )
    resp = Response(SetupTokenResponse(setup_step=step))
    set_session_cookie(
        resp, session_token, max_age=3600, secure=auth_service.settings.cookie_secure
    )
    return resp


@post(
    "/api/setup/administrator",
    guards=[loopback_guard, web_client_guard, require_session_stage("setup")],
)
async def setup_admin_endpoint(
    data: SetupAdminRequest, request: Request[Any, Any, Any]
) -> Response[SetupAdminResponse]:
    auth_service: AuthService = request.app.state.auth_service
    session: PendingSession = request.scope["state"]["actor"]
    ip = get_client_ip(request)
    req_id = get_request_id(request)
    step = await auth_service.setup_administrator(
        session.session_id,
        data.full_name,
        data.email,
        data.password,
        data.password_confirmation,
        req_id,
        ip,
    )
    response = Response(SetupAdminResponse(setup_step=step))
    if step == "ready":
        clear_session_cookie(response, secure=auth_service.settings.cookie_secure)
    return response


@post(
    "/api/setup/authenticator",
    guards=[loopback_guard, web_client_guard, require_session_stage("setup")],
)
async def setup_authenticator_endpoint(
    request: Request[Any, Any, Any],
) -> SetupAuthenticatorResponse:
    auth_service: AuthService = request.app.state.auth_service
    session: PendingSession = request.scope["state"]["actor"]
    if not session.user_id:
        raise TesterError(
            "auth.wrong_stage", "Administrator must be created first.", 409
        )
    qr_svg, setup_key = await auth_service.setup_get_or_create_authenticator(
        session.user_id
    )
    return SetupAuthenticatorResponse(qr_svg=qr_svg, setup_key=setup_key)


@post(
    "/api/setup/authenticator/verify",
    guards=[loopback_guard, web_client_guard, require_session_stage("setup")],
)
async def setup_verify_endpoint(
    data: SetupVerifyRequest, request: Request[Any, Any, Any]
) -> SetupTokenResponse:
    auth_service: AuthService = request.app.state.auth_service
    session: PendingSession = request.scope["state"]["actor"]
    if not session.user_id:
        raise TesterError(
            "auth.wrong_stage", "Administrator must be created first.", 409
        )
    step = await auth_service.setup_verify_authenticator(session.user_id, data.code)
    return SetupTokenResponse(setup_step=step)


@post(
    "/api/setup/recovery-codes",
    guards=[loopback_guard, web_client_guard, require_session_stage("setup")],
)
async def setup_recovery_codes_endpoint(
    request: Request[Any, Any, Any],
) -> SetupRecoveryCodesResponse:
    auth_service: AuthService = request.app.state.auth_service
    session: PendingSession = request.scope["state"]["actor"]
    if not session.user_id:
        raise TesterError(
            "auth.wrong_stage", "Administrator must be created first.", 409
        )
    codes = await auth_service.setup_generate_recovery_codes(session.user_id)
    return SetupRecoveryCodesResponse(codes=codes)


@post(
    "/api/setup/complete",
    guards=[loopback_guard, web_client_guard, require_session_stage("setup")],
)
async def setup_complete_endpoint(
    data: SetupCompleteRequest, request: Request[Any, Any, Any]
) -> Response[dict[str, bool]]:
    auth_service: AuthService = request.app.state.auth_service
    session: PendingSession = request.scope["state"]["actor"]
    if not session.user_id:
        raise TesterError(
            "auth.wrong_stage", "Administrator must be created first.", 409
        )
    req_id = get_request_id(request)
    await auth_service.setup_complete(
        session.session_id, session.user_id, data.saved, req_id
    )
    resp = Response({"ok": True})
    clear_session_cookie(resp, secure=auth_service.settings.cookie_secure)
    return resp


@post("/api/auth/sign-in", guards=[web_client_guard])
async def sign_in_endpoint(
    data: SignInRequest, request: Request[Any, Any, Any]
) -> Response[StageResponse]:
    auth_service: AuthService = request.app.state.auth_service
    ip = get_client_ip(request)
    req_id = get_request_id(request)
    stage, new_cookie, team, next_route = await auth_service.sign_in_password(
        data.email, data.password, ip, req_id
    )
    resp = Response(StageResponse(stage=stage, next=next_route, team=team))  # type: ignore
    max_age = 14 * 24 * 3600 if stage == "full" else 600
    set_session_cookie(
        resp, new_cookie, max_age=max_age, secure=auth_service.settings.cookie_secure
    )
    return resp


@post("/api/auth/verify", guards=[web_client_guard, require_session_stage("mfa")])
async def verify_endpoint(
    data: VerifyCodeRequest, request: Request[Any, Any, Any]
) -> Response[StageResponse]:
    auth_service: AuthService = request.app.state.auth_service
    session: PendingSession = request.scope["state"]["actor"]
    ip = get_client_ip(request)
    req_id = get_request_id(request)
    _stage, new_cookie, team, next_route = await auth_service.verify_mfa_code(
        session.session_id, session.user_id or "", data.code, ip, req_id
    )
    resp = Response(StageResponse(stage="full", next=next_route, team=team))
    set_session_cookie(
        resp,
        new_cookie,
        max_age=14 * 24 * 3600,
        secure=auth_service.settings.cookie_secure,
    )
    return resp


@post(
    "/api/auth/recovery-code", guards=[web_client_guard, require_session_stage("mfa")]
)
async def recovery_code_endpoint(
    data: RecoveryCodeRequest, request: Request[Any, Any, Any]
) -> Response[StageResponse]:
    auth_service: AuthService = request.app.state.auth_service
    session: PendingSession = request.scope["state"]["actor"]
    ip = get_client_ip(request)
    req_id = get_request_id(request)
    _stage, new_cookie, team, next_route, low = await auth_service.verify_recovery_code(
        session.session_id, session.user_id or "", data.recovery_code, ip, req_id
    )
    resp = Response(
        StageResponse(stage="full", next=next_route, team=team, recovery_codes_low=low)
    )
    set_session_cookie(
        resp,
        new_cookie,
        max_age=14 * 24 * 3600,
        secure=auth_service.settings.cookie_secure,
    )
    return resp


@post("/api/auth/sign-out", guards=[web_client_guard])
async def sign_out_endpoint(
    request: Request[Any, Any, Any],
) -> Response[dict[str, bool]]:
    auth_service: AuthService = request.app.state.auth_service
    actor_or_pending = request.scope["state"].get("actor")
    req_id = get_request_id(request)
    if isinstance(actor_or_pending, Actor):
        await auth_service.sign_out(
            actor_or_pending.credential_id, actor_or_pending.user_id, req_id
        )
    elif isinstance(actor_or_pending, PendingSession):
        await auth_service.sign_out(
            actor_or_pending.session_id, actor_or_pending.user_id, req_id
        )
    resp = Response({"ok": True})
    clear_session_cookie(resp, secure=auth_service.settings.cookie_secure)
    return resp


@post("/api/auth/password-reset", guards=[web_client_guard])
async def password_reset_endpoint(
    data: PasswordResetRequest, request: Request[Any, Any, Any]
) -> Response[dict[str, bool]]:
    auth_service: AuthService = request.app.state.auth_service
    ip = get_client_ip(request)
    req_id = get_request_id(request)
    await auth_service.request_password_reset(data.email, ip, req_id)
    return Response({"ok": True}, status_code=202)


@post("/api/auth/password-reset/confirm", guards=[web_client_guard])
async def password_reset_confirm_endpoint(
    data: PasswordResetConfirmRequest, request: Request[Any, Any, Any]
) -> dict[str, bool]:
    auth_service: AuthService = request.app.state.auth_service
    req_id = get_request_id(request)
    await auth_service.confirm_password_reset(
        data.token, data.password, data.password_confirmation, req_id
    )
    return {"ok": True}


@get("/api/admin/dashboard", guards=[require_session_actor, require_platform_admin])
async def admin_dashboard_endpoint(
    request: Request[Any, Any, Any],
) -> AdminDashboardResponse:
    auth_service: AuthService = request.app.state.auth_service
    actor: Actor = request.scope["state"]["actor"]
    conn = open_connection(get_db_path())
    try:
        return await auth_service.get_admin_dashboard(actor, conn)
    finally:
        conn.close()


@get("/api/admin/settings", guards=[require_session_actor, require_platform_admin])
async def get_admin_settings_endpoint(
    request: Request[Any, Any, Any],
) -> PlatformSettingsResponse:
    conn = open_connection(get_db_path())
    try:
        settings = parse_platform_settings(get_platform_settings_from_db(conn))
        return PlatformSettingsResponse(settings=settings)
    finally:
        conn.close()


@put(
    "/api/admin/settings",
    guards=[web_client_guard, require_session_actor, require_platform_admin],
)
async def update_admin_settings_endpoint(
    request: Request[Any, Any, Any], data: UpdatePlatformSettingsRequest
) -> PlatformSettingsResponse:
    auth_service: AuthService = request.app.state.auth_service
    req_id = get_request_id(request)
    actor: Actor = request.scope["state"]["actor"]
    updated = await auth_service.update_platform_settings(actor, data, req_id)
    return PlatformSettingsResponse(settings=updated)


@get("/api/admin/mcp/tools", guards=[require_session_actor, require_platform_admin])
async def admin_mcp_tools_endpoint(
    request: Request[Any, Any, Any],
) -> AdminMcpToolsResponse:
    from server.mcp.tools import PROTOCOL_VERSION, SUPPORTED_VERSIONS, TOOLS

    tool_items = [
        AdminMcpToolItem(
            name=tool.name,
            description=tool.description,
            input_schema=tool.input_schema(),
            scope=tool.scope_label,
        )
        for tool in TOOLS
        if not tool.script_only
    ]
    return AdminMcpToolsResponse(
        protocol_version=PROTOCOL_VERSION,
        supported_versions=sorted(SUPPORTED_VERSIONS),
        server_info={"name": "tester", "version": "0.1.0"},
        tools=tool_items,
    )


@post(
    "/api/admin/mcp/run",
    guards=[web_client_guard, require_session_actor, require_platform_admin],
    status_code=200,
    request_max_body_size=96 * 1024,
)
async def admin_mcp_run_endpoint(
    data: AdminMcpRunRequest,
    request: Request[Any, Any, Any],
) -> AdminMcpRunResponse:
    import time

    from server.auth.service import ALLOWED_ACCESS_TOKEN_SCOPES
    from server.mcp.context import ToolContext
    from server.mcp.protocol import handle_message

    actor: Actor = request.scope["state"]["actor"]
    conn = open_connection(get_db_path())
    try:
        effective_team_id = actor.team_id
        effective_team_role = actor.team_role
        if not effective_team_id:
            user_teams = get_user_teams(conn, actor.user_id)
            if user_teams:
                effective_team_id = user_teams[0]["id"]
                effective_team_role = user_teams[0]["role"]

        effective_scopes = (
            ALLOWED_ACCESS_TOKEN_SCOPES
            if actor.credential == "session"
            else actor.scopes
        )
        test_actor = Actor(
            user_id=actor.user_id,
            email=actor.email,
            full_name=actor.full_name,
            platform_role=actor.platform_role,
            team_id=effective_team_id,
            team_role=effective_team_role,
            credential=actor.credential,
            credential_id=actor.credential_id,
            scopes=effective_scopes,
        )

        if data.message is not None:
            msg = data.message
        elif data.tool:
            msg = {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {
                    "name": data.tool,
                    "arguments": data.arguments if data.arguments is not None else {},
                },
            }
        else:
            raise TesterError(
                "auth.invalid_request", "Either tool or message must be provided.", 400
            )

        start_time = time.perf_counter()
        ctx = ToolContext.from_state(
            request.app.state, test_actor, get_request_id(request)
        )
        reply = await handle_message(ctx, msg)
        duration_ms = round((time.perf_counter() - start_time) * 1000, 2)

        resp: dict[str, Any] = (
            reply if reply is not None else {"jsonrpc": "2.0", "result": None}
        )
        raw_result: object = resp.get("result")
        result = (
            cast(dict[str, Any], raw_result) if isinstance(raw_result, dict) else None
        )
        is_error = False
        structured_content: Any = None
        content: list[dict[str, Any]] | None = None

        if "error" in resp:
            is_error = True
        elif result is not None:
            is_error = bool(result.get("isError", False))
            structured_content = result.get("structuredContent")
            content = result.get("content")

        return AdminMcpRunResponse(
            rpc_response=resp,
            result=result,
            structured_content=structured_content,
            content=content,
            is_error=is_error,
            duration_ms=duration_ms,
        )
    finally:
        conn.close()


@get("/api/teams", guards=[require_actor])
async def list_teams_endpoint(request: Request[Any, Any, Any]) -> TeamsListResponse:
    auth_service: AuthService = request.app.state.auth_service
    actor: Actor = request.scope["state"]["actor"]
    conn = open_connection(get_db_path())
    try:
        teams = await auth_service.list_teams(actor, conn)
        return TeamsListResponse(teams=teams)
    finally:
        conn.close()


@post("/api/teams", guards=[web_client_guard, require_session_actor])
async def create_team_endpoint(
    data: CreateTeamRequest, request: Request[Any, Any, Any]
) -> Response[CreateTeamResponse]:
    auth_service: AuthService = request.app.state.auth_service
    actor: Actor = request.scope["state"]["actor"]
    req_id = get_request_id(request)
    team = await auth_service.create_team(
        actor,
        data.name,
        data.description,
        req_id,
        join_policy=data.join_policy,
        allowed_domains=data.allowed_domains,
    )
    return Response(CreateTeamResponse(team=team), status_code=201)


@post(
    "/api/teams/{team_id:str}/invitations",
    guards=[web_client_guard, require_session_actor, require_team_owner],
)
async def create_team_invitation_endpoint(
    team_id: str,
    data: CreateInvitationRequest,
    request: Request[Any, Any, Any],
) -> Response[CreateInvitationResponse]:
    auth_service: AuthService = request.app.state.auth_service
    actor: Actor = request.scope["state"]["actor"]
    req_id = get_request_id(request)
    inv_data, token = await auth_service.create_team_invitation(
        actor,
        team_id,
        data.email,
        data.role,
        data.expires_in_days,
        req_id,
    )
    view = InvitationView(
        id=inv_data["id"],
        team_id=inv_data["team_id"],
        email=inv_data["email"],
        role=inv_data["role"],
        created_by=inv_data["created_by"],
        expires_at=inv_data["expires_at"],
        used_at=inv_data["used_at"],
        created_at=inv_data["created_at"],
        invite_url=f"/invitations/accept?token={token}",
    )
    return Response(
        CreateInvitationResponse(invitation=view, token=token), status_code=201
    )


@get(
    "/api/teams/{team_id:str}/invitations",
    guards=[require_session_actor, require_team_owner],
)
async def list_team_invitations_endpoint(
    team_id: str,
    request: Request[Any, Any, Any],
) -> InvitationsListResponse:
    auth_service: AuthService = request.app.state.auth_service
    actor: Actor = request.scope["state"]["actor"]
    conn = open_connection(get_db_path())
    try:
        raw_list = await auth_service.list_team_invitations(actor, team_id, conn)
        views = [
            InvitationView(
                id=item["id"],
                team_id=item["team_id"],
                email=item["email"],
                role=item["role"],
                created_by=item["created_by"],
                expires_at=item["expires_at"],
                used_at=item["used_at"],
                created_at=item["created_at"],
            )
            for item in raw_list
        ]
        return InvitationsListResponse(invitations=views)
    finally:
        conn.close()


@delete(
    "/api/teams/{team_id:str}/invitations/{inv_id:str}",
    status_code=200,
    guards=[web_client_guard, require_session_actor, require_team_owner],
)
async def revoke_team_invitation_endpoint(
    team_id: str,
    inv_id: str,
    request: Request[Any, Any, Any],
) -> dict[str, bool]:
    auth_service: AuthService = request.app.state.auth_service
    actor: Actor = request.scope["state"]["actor"]
    req_id = get_request_id(request)
    await auth_service.revoke_team_invitation(actor, team_id, inv_id, req_id)
    return {"ok": True}


@post("/api/invitations/accept", guards=[web_client_guard, require_session_actor])
async def accept_team_invitation_endpoint(
    data: AcceptInvitationRequest,
    request: Request[Any, Any, Any],
) -> dict[str, TeamInfo]:
    auth_service: AuthService = request.app.state.auth_service
    actor: Actor = request.scope["state"]["actor"]
    req_id = get_request_id(request)
    team = await auth_service.accept_team_invitation(actor, data.token, req_id)
    return {"team": team}


@post("/api/session/team", guards=[web_client_guard, require_session_actor])
async def select_team_endpoint(
    data: SelectTeamRequest, request: Request[Any, Any, Any]
) -> dict[str, TeamInfo]:
    auth_service: AuthService = request.app.state.auth_service
    actor: Actor = request.scope["state"]["actor"]
    req_id = get_request_id(request)
    team = await auth_service.select_team(actor, data.team_id, req_id)
    return {"team": team}


@get("/api/auth/me", guards=[require_actor, require_scope("auth.me")])
async def me_endpoint(request: Request[Any, Any, Any]) -> MeResponse:
    actor: Actor = request.scope["state"]["actor"]
    conn = open_connection(get_db_path())
    try:
        teams = get_user_teams(conn, actor.user_id)
        current_team = next(
            (
                TeamInfo(
                    id=t["id"],
                    name=t["name"],
                    description=t["description"],
                    role=t["role"],
                )
                for t in teams
                if t["id"] == actor.team_id
            ),
            None,
        )
        from server.capabilities import effective_capabilities, load_capability_policies

        policies = load_capability_policies(conn)
        return MeResponse(
            user=UserInfo(
                id=actor.user_id,
                email=actor.email,
                full_name=actor.full_name,
                platform_role=actor.platform_role,
            ),
            team=current_team,
            credential=actor.credential,
            scopes=sorted(actor.scopes),
            capabilities=effective_capabilities(actor, policies),
        )
    finally:
        conn.close()


@post("/api/access-tokens", guards=[web_client_guard, require_session_actor])
async def create_access_token_endpoint(
    data: CreateAccessTokenRequest, request: Request[Any, Any, Any]
) -> Response[CreateAccessTokenResponse]:
    auth_service: AuthService = request.app.state.auth_service
    actor: Actor = request.scope["state"]["actor"]
    req_id = get_request_id(request)
    meta, secret = await auth_service.create_access_token(
        actor, data.name, data.scopes, data.expires_in_days, req_id
    )
    return Response(
        CreateAccessTokenResponse(token=meta, secret=secret), status_code=201
    )


@get("/api/access-tokens", guards=[require_session_actor])
async def list_access_tokens_endpoint(
    request: Request[Any, Any, Any],
) -> AccessTokensListResponse:
    auth_service: AuthService = request.app.state.auth_service
    actor: Actor = request.scope["state"]["actor"]
    conn = open_connection(get_db_path())
    try:
        tokens = await auth_service.list_access_tokens(actor, conn)
        return AccessTokensListResponse(tokens=tokens)
    finally:
        conn.close()


@get("/api/access-tokens/scopes", guards=[require_session_actor], sync_to_thread=False)
def access_token_scopes_endpoint() -> AccessTokenScopesResponse:
    from server.auth.service import ACCESS_TOKEN_SCOPES

    return AccessTokenScopesResponse(
        scopes=[
            AccessTokenScope(name=name, description=description)
            for name, description in ACCESS_TOKEN_SCOPES.items()
        ]
    )


@post(
    "/api/access-tokens/{id:str}/revoke",
    guards=[web_client_guard, require_session_actor],
)
async def revoke_access_token_endpoint(
    id: FromPath[str], request: Request[Any, Any, Any]
) -> dict[str, bool]:
    auth_service: AuthService = request.app.state.auth_service
    actor: Actor = request.scope["state"]["actor"]
    req_id = get_request_id(request)
    await auth_service.revoke_access_token(actor, id, req_id)
    return {"ok": True}


@post("/api/auth/sign-up", guards=[web_client_guard])
async def sign_up_endpoint(
    data: SignUpRequest, request: Request[Any, Any, Any]
) -> Response[dict[str, Any]]:
    auth_service: AuthService = request.app.state.auth_service
    ip = get_client_ip(request)
    req_id = get_request_id(request)
    (
        session_token,
        qr_svg,
        setup_key,
        recovery_codes,
        stage,
        team,
        next_route,
    ) = await auth_service.sign_up(
        data.full_name,
        data.email,
        data.password,
        data.password_confirmation,
        ip,
        req_id,
    )
    body: dict[str, Any] = {
        "qrSvg": qr_svg,
        "setupKey": setup_key,
        "recoveryCodes": recovery_codes,
        "stage": stage,
    }
    if next_route is not None:
        body["next"] = next_route
    if team is not None:
        body["team"] = msgspec.to_builtins(team)
    resp = Response(body, status_code=201)
    max_age = 14 * 24 * 3600 if stage == "full" else 600
    set_session_cookie(
        resp,
        session_token,
        max_age=max_age,
        secure=request.app.state.settings.cookie_secure,
    )
    return resp


@get(
    "/api/auth/enrollment",
    guards=[web_client_guard, require_session_stage("mfa")],
)
async def enrollment_endpoint(
    request: Request[Any, Any, Any],
) -> SetupAuthenticatorResponse:
    auth_service: AuthService = request.app.state.auth_service
    session: PendingSession = request.scope["state"]["actor"]
    if not session.user_id:
        raise TesterError("auth.wrong_stage", "Sign-in is incomplete.", 409)
    qr_svg, setup_key = await auth_service.get_pending_enrollment(session.user_id)
    return SetupAuthenticatorResponse(qr_svg=qr_svg, setup_key=setup_key)


@get("/api/teams/available", guards=[require_actor])
async def list_available_teams_endpoint(
    request: Request[Any, Any, Any], search: str = ""
) -> AvailableTeamsResponse:
    auth_service: AuthService = request.app.state.auth_service
    actor: Actor = request.scope["state"]["actor"]
    conn = open_connection(get_db_path())
    try:
        teams = await auth_service.list_available_teams(
            actor, conn, search_query=search
        )
        return AvailableTeamsResponse(teams=teams)
    finally:
        conn.close()


@post("/api/teams/{team_id:str}/join", guards=[web_client_guard, require_session_actor])
async def direct_join_team_endpoint(
    team_id: FromPath[str], request: Request[Any, Any, Any]
) -> dict[str, TeamInfo]:
    auth_service: AuthService = request.app.state.auth_service
    actor: Actor = request.scope["state"]["actor"]
    req_id = get_request_id(request)
    team = await auth_service.direct_join_team(actor, team_id, req_id)
    return {"team": team}


@post(
    "/api/teams/{team_id:str}/join-requests",
    guards=[web_client_guard, require_session_actor],
)
async def create_join_request_endpoint(
    team_id: FromPath[str],
    data: CreateJoinRequest,
    request: Request[Any, Any, Any],
) -> Response[dict[str, JoinRequestInfo]]:
    auth_service: AuthService = request.app.state.auth_service
    actor: Actor = request.scope["state"]["actor"]
    req_id = get_request_id(request)
    info = await auth_service.create_join_request(actor, team_id, data.message, req_id)
    return Response({"request": info}, status_code=201)


@get("/api/teams/{team_id:str}/join-requests", guards=[require_session_actor])
async def list_team_join_requests_endpoint(
    team_id: FromPath[str],
    request: Request[Any, Any, Any],
) -> TeamJoinRequestsResponse:
    auth_service: AuthService = request.app.state.auth_service
    actor: Actor = request.scope["state"]["actor"]
    conn = open_connection(get_db_path())
    try:
        reqs = await auth_service.list_team_join_requests(actor, team_id, conn)
        return TeamJoinRequestsResponse(requests=reqs)
    finally:
        conn.close()


@get("/api/teams/join-requests/mine", guards=[require_session_actor])
async def list_my_join_requests_endpoint(
    request: Request[Any, Any, Any],
) -> TeamJoinRequestsResponse:
    auth_service: AuthService = request.app.state.auth_service
    actor: Actor = request.scope["state"]["actor"]
    conn = open_connection(get_db_path())
    try:
        reqs = await auth_service.list_my_join_requests(actor, conn)
        return TeamJoinRequestsResponse(requests=reqs)
    finally:
        conn.close()


@post(
    "/api/teams/join-requests/{request_id:str}/review",
    guards=[web_client_guard, require_session_actor],
)
async def review_join_request_endpoint(
    request_id: FromPath[str],
    data: ReviewJoinRequest,
    request: Request[Any, Any, Any],
) -> dict[str, JoinRequestInfo]:
    auth_service: AuthService = request.app.state.auth_service
    actor: Actor = request.scope["state"]["actor"]
    req_id = get_request_id(request)
    res = await auth_service.review_join_request(
        actor,
        request_id,
        data.action,
        data.role,
        data.rejection_reason,
        req_id,
    )
    return {"request": res}


@get("/api/auth/mfa/status", guards=[web_client_guard, require_session_actor])
async def mfa_status_endpoint(
    request: Request[Any, Any, Any],
) -> MfaStatusResponse:
    auth_service: AuthService = request.app.state.auth_service
    actor: Actor = request.scope["state"]["actor"]
    return await auth_service.get_user_mfa_status(actor.user_id)


@post("/api/auth/mfa/setup", guards=[web_client_guard, require_session_actor])
async def mfa_setup_endpoint(
    request: Request[Any, Any, Any],
) -> MfaSetupResponse:
    auth_service: AuthService = request.app.state.auth_service
    actor: Actor = request.scope["state"]["actor"]
    current_password: str | None = None
    raw = await request.body()
    if raw and raw.strip():
        try:
            payload = await request.json()
            if isinstance(payload, dict) and isinstance(
                payload.get("currentPassword"), str
            ):
                current_password = payload["currentPassword"]
        except Exception:
            pass
    qr_svg, setup_key = await auth_service.user_mfa_setup(
        actor.user_id, force_new=True, current_password=current_password
    )
    return MfaSetupResponse(qr_svg=qr_svg, setup_key=setup_key)


@post("/api/auth/mfa/verify", guards=[web_client_guard, require_session_actor])
async def mfa_verify_endpoint(
    data: MfaVerifyRequest,
    request: Request[Any, Any, Any],
) -> MfaVerifyResponse:
    auth_service: AuthService = request.app.state.auth_service
    actor: Actor = request.scope["state"]["actor"]
    ip = get_client_ip(request)
    req_id = get_request_id(request)
    codes = await auth_service.user_mfa_verify(
        actor.user_id,
        data.code,
        current_session_id=actor.credential_id,
        client_ip=ip,
        request_id=req_id,
    )
    return MfaVerifyResponse(ok=True, recovery_codes=codes)


@post("/api/auth/mfa/disable", guards=[web_client_guard, require_session_actor])
async def mfa_disable_endpoint(
    request: Request[Any, Any, Any],
) -> Response[dict[str, bool]]:
    auth_service: AuthService = request.app.state.auth_service
    actor: Actor = request.scope["state"]["actor"]
    ip = get_client_ip(request)
    req_id = get_request_id(request)
    current_password: str | None = None
    raw = await request.body()
    if raw and raw.strip():
        try:
            payload = await request.json()
            if isinstance(payload, dict) and isinstance(
                payload.get("currentPassword"), str
            ):
                current_password = payload["currentPassword"]
        except Exception:
            pass
    await auth_service.user_mfa_disable(
        actor.user_id,
        current_password=current_password,
        current_session_id=actor.credential_id,
        client_ip=ip,
        request_id=req_id,
    )
    return Response({"ok": True})


auth_handlers = [
    get_status,
    dev_reset_endpoint,
    admin_dashboard_endpoint,
    get_admin_settings_endpoint,
    update_admin_settings_endpoint,
    admin_mcp_tools_endpoint,
    admin_mcp_run_endpoint,
    setup_token_endpoint,
    setup_admin_endpoint,
    setup_authenticator_endpoint,
    setup_verify_endpoint,
    setup_recovery_codes_endpoint,
    setup_complete_endpoint,
    sign_in_endpoint,
    sign_up_endpoint,
    enrollment_endpoint,
    verify_endpoint,
    recovery_code_endpoint,
    sign_out_endpoint,
    mfa_status_endpoint,
    mfa_setup_endpoint,
    mfa_verify_endpoint,
    mfa_disable_endpoint,
    password_reset_endpoint,
    password_reset_confirm_endpoint,
    list_teams_endpoint,
    list_available_teams_endpoint,
    direct_join_team_endpoint,
    create_join_request_endpoint,
    list_team_join_requests_endpoint,
    list_my_join_requests_endpoint,
    review_join_request_endpoint,
    create_team_invitation_endpoint,
    list_team_invitations_endpoint,
    revoke_team_invitation_endpoint,
    accept_team_invitation_endpoint,
    create_team_endpoint,
    select_team_endpoint,
    me_endpoint,
    create_access_token_endpoint,
    list_access_tokens_endpoint,
    access_token_scopes_endpoint,
    revoke_access_token_endpoint,
]
