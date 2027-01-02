import csv
import io
import json
import re
import time
from typing import Any

import apsw
import uuid_utils

from server.admin import repository as repo
from server.admin.schemas import (
    AdminAccessTokenListResponse,
    AdminAuditEventRow,
    AdminAuditListResponse,
    AdminAuthAttemptListResponse,
    AdminCreateTeamRequest,
    AdminCreateUserRequest,
    AdminCreateUserResponse,
    AdminOverviewSummaryResponse,
    AdminResetPasswordResponse,
    AdminRevokeSessionsResponse,
    AdminSessionListResponse,
    AdminTeamDetailResponse,
    AdminTeamListItem,
    AdminTeamListResponse,
    AdminTeamMemberUpsertRequest,
    AdminTeamQueuesResponse,
    AdminUpdateTeamRequest,
    AdminUpdateUserRequest,
    AdminUserDetailResponse,
    AdminUserListResponse,
)
from server.auth.actor import Actor
from server.auth.throttle import record_audit
from server.config import Settings
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.mail import send_password_reset_email
from server.security.passwords import hash_password, validate_password, verify_password
from server.security.tokens import generate_reset_token, hash_token

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _csv_cell(value: Any) -> str:
    text = "" if value is None else str(value)
    # Mitigate CSV formula injection in spreadsheet tools.
    if text and text[0] in ("=", "+", "-", "@", "\t", "\r"):
        return f"'{text}"
    return text


def _verify_admin_password(
    conn: apsw.Connection,
    actor: Actor,
    current_password: str | None,
    settings: Settings,
) -> None:
    if not current_password:
        raise TesterError(
            "admin.reauth_required",
            "Enter your administrator password to confirm this action.",
            403,
            {"currentPassword": "Administrator password is required."},
        )
    row = conn.execute(
        "SELECT password_hash FROM password_credentials WHERE user_id = ?",
        (actor.user_id,),
    ).fetchone()
    if row is None or not verify_password(
        str(row[0]), current_password, settings.argon2
    ):
        raise TesterError(
            "admin.invalid_password",
            "Administrator password is incorrect.",
            403,
            {"currentPassword": "Password is incorrect."},
        )


def _normalize_email(email: str) -> str:
    cleaned = email.strip().lower()
    if not cleaned or not _EMAIL_RE.match(cleaned) or len(cleaned) > 254:
        raise TesterError(
            "admin.invalid_email",
            "Enter a valid email address.",
            400,
            {"email": "Enter a valid email address."},
        )
    return cleaned


def _normalize_full_name(full_name: str) -> str:
    cleaned = full_name.strip()
    if not (1 <= len(cleaned) <= 120):
        raise TesterError(
            "admin.invalid_name",
            "Full name must be between 1 and 120 characters.",
            400,
            {"fullName": "Use 1 to 120 characters."},
        )
    return cleaned


class AdminService:
    def __init__(self, writer: DatabaseWriter, settings: Settings) -> None:
        self._writer = writer
        self._settings = settings

    def get_overview(self, conn: apsw.Connection) -> AdminOverviewSummaryResponse:
        counts = repo.get_overview_counts(conn)
        recent_audit, _, _ = repo.list_audit_events_paginated(
            conn, page=1, page_size=12
        )
        now = int(time.time() * 1000)
        buckets = repo.build_auth_attempt_buckets(
            conn, since=now - 23 * 3_600_000, until=now, bucket_ms=3_600_000
        )
        return AdminOverviewSummaryResponse(
            total_users=counts["total_users"],
            active_users=counts["active_users"],
            disabled_users=counts["disabled_users"],
            admin_users=counts["admin_users"],
            total_teams=counts["total_teams"],
            active_teams=counts["active_teams"],
            pending_join_requests=counts["pending_join_requests"],
            active_sessions=counts["active_sessions"],
            active_tokens=counts["active_tokens"],
            failed_auth_last_day=counts["failed_auth_24h"],
            audit_events_last_day=counts["audit_events_24h"],
            recent_audit=recent_audit,
            auth_buckets=buckets,
        )

    def list_users(
        self,
        conn: apsw.Connection,
        *,
        page: int = 1,
        page_size: int = 25,
        q: str = "",
        role: str = "",
        status: str = "",
        sort: str = "created_at_desc",
    ) -> AdminUserListResponse:
        items, total = repo.list_users_paginated(
            conn, page=page, page_size=page_size, q=q, role=role, status=status, sort=sort
        )
        return AdminUserListResponse(
            items=items, meta=repo.build_page_meta(page, page_size, total)
        )

    def get_user_detail(
        self, conn: apsw.Connection, user_id: str
    ) -> AdminUserDetailResponse:
        user = repo.get_user_item(conn, user_id)
        if user is None:
            raise TesterError("admin.user_not_found", "User not found.", 404)
        teams = repo.get_user_memberships(conn, user_id)
        sessions, _ = repo.list_sessions_paginated(
            conn, page=1, page_size=50, user_id=user_id, include_inactive=False
        )
        tokens, _ = repo.list_tokens_paginated(
            conn, page=1, page_size=50, user_id=user_id, include_inactive=True
        )
        db_bytes = repo.get_user_database_bytes(user_id)
        return AdminUserDetailResponse(
            user=user,
            teams=teams,
            sessions=sessions,
            tokens=tokens,
            database_bytes=db_bytes,
        )

    async def create_user(
        self,
        actor: Actor,
        data: AdminCreateUserRequest,
        *,
        request_id: str,
        client_ip: str | None,
    ) -> AdminCreateUserResponse:
        email = _normalize_email(data.email)
        full_name = _normalize_full_name(data.full_name)
        pw_hash: str | None = None
        if data.password:
            validate_password(data.password, email=email, full_name=full_name)
            pw_hash = hash_password(data.password, self._settings.argon2)

        def _tx(conn: apsw.Connection) -> AdminCreateUserResponse:
            if repo.get_user_by_email(conn, email) is not None:
                raise TesterError(
                    "admin.email_exists",
                    "A user with this email already exists.",
                    409,
                    {"email": "Email is already registered."},
                )
            if data.team_id and repo.get_team_item(conn, data.team_id) is None:
                raise TesterError("admin.team_not_found", "Selected team not found.", 404)

            user_id = str(uuid_utils.uuid7())
            repo.create_user_record(
                conn,
                user_id=user_id,
                email=email,
                full_name=full_name,
                platform_role=data.platform_role,
                password_hash=pw_hash,
                team_id=data.team_id,
                team_role=data.team_role,
            )

            raw_reset: str | None = None
            reset_expires: int | None = None
            if not pw_hash:
                raw_reset = generate_reset_token()
                reset_expires = repo.create_admin_password_reset_token(
                    conn, user_id=user_id, token_hash=hash_token(raw_reset)
                )

            item = repo.get_user_item(conn, user_id)
            assert item is not None
            record_audit(
                conn,
                action="admin.user.create",
                outcome="success",
                request_id=request_id,
                actor_user_id=actor.user_id,
                team_id=data.team_id,
                credential=actor.credential,
                client_ip=client_ip,
                details={
                    "targetType": "user",
                    "targetId": user_id,
                    "after": {
                        "email": email,
                        "fullName": full_name,
                        "platformRole": data.platform_role,
                        "status": "active",
                        "teamId": data.team_id,
                        "passwordMode": "set" if pw_hash else "reset_link",
                    },
                },
            )
            return AdminCreateUserResponse(
                user=item, reset_token=raw_reset, reset_expires_at=reset_expires
            )

        res = await self._writer.execute_write(_tx)
        from server.admin.mail_settings import resolve_mail_settings_from_disk

        mail_cfg = resolve_mail_settings_from_disk(self._settings)
        if res.reset_token and mail_cfg and mail_cfg.host:
            reset_url = (
                f"{self._settings.origin.rstrip('/')}/reset-password/new"
                f"?token={res.reset_token}"
            )
            send_password_reset_email(mail_cfg, email, reset_url)
        return res

    async def update_user(
        self,
        actor: Actor,
        user_id: str,
        data: AdminUpdateUserRequest,
        *,
        request_id: str,
        client_ip: str | None,
    ) -> AdminUserDetailResponse:
        def _tx(conn: apsw.Connection) -> AdminUserDetailResponse:
            current = repo.get_user_item(conn, user_id)
            if current is None:
                raise TesterError("admin.user_not_found", "User not found.", 404)

            next_name = (
                _normalize_full_name(data.full_name)
                if data.full_name is not None
                else current.full_name
            )
            next_role = (
                data.platform_role
                if data.platform_role is not None
                else current.platform_role
            )
            next_status = data.status if data.status is not None else current.status

            role_changed = next_role != current.platform_role
            status_changed = next_status != current.status
            high_risk = role_changed or (status_changed and next_status == "disabled")

            if high_risk:
                _verify_admin_password(
                    conn, actor, data.current_password, self._settings
                )

            if user_id == actor.user_id and (
                next_status == "disabled" or next_role != "admin"
            ):
                raise TesterError(
                    "admin.self_lockout",
                    "You cannot disable or demote your own administrator account.",
                    409,
                )

            loses_active_admin = (
                current.platform_role == "admin"
                and current.status == "active"
                and (next_role != "admin" or next_status != "active")
            )
            if loses_active_admin and repo.count_active_platform_admins(conn) <= 1:
                raise TesterError(
                    "admin.last_admin_protected",
                    "Cannot remove or disable the last active platform administrator.",
                    409,
                )

            revoked_sessions = repo.update_user_record(
                conn,
                user_id,
                full_name=next_name if next_name != current.full_name else None,
                platform_role=next_role if role_changed else None,
                status=data.status if status_changed else None,
            )

            before_diff: dict[str, Any] = {}
            after_diff: dict[str, Any] = {}
            if next_name != current.full_name:
                before_diff["fullName"] = current.full_name
                after_diff["fullName"] = next_name
            if role_changed:
                before_diff["platformRole"] = current.platform_role
                after_diff["platformRole"] = next_role
            if status_changed:
                before_diff["status"] = current.status
                after_diff["status"] = next_status

            record_audit(
                conn,
                action="admin.user.update",
                outcome="success",
                request_id=request_id,
                actor_user_id=actor.user_id,
                credential=actor.credential,
                client_ip=client_ip,
                details={
                    "targetType": "user",
                    "targetId": user_id,
                    "targetEmail": current.email,
                    "before": before_diff,
                    "after": after_diff,
                    "revokedSessions": revoked_sessions,
                },
            )
            return self.get_user_detail(conn, user_id)

        return await self._writer.execute_write(_tx)

    async def reset_user_mfa(
        self,
        actor: Actor,
        user_id: str,
        current_password: str,
        *,
        request_id: str,
        client_ip: str | None,
    ) -> dict[str, bool]:
        def _tx(conn: apsw.Connection) -> dict[str, bool]:
            _verify_admin_password(conn, actor, current_password, self._settings)
            user = repo.get_user_item(conn, user_id)
            if user is None:
                raise TesterError("admin.user_not_found", "User not found.", 404)
            had_mfa = repo.reset_user_mfa_record(conn, user_id)
            record_audit(
                conn,
                action="admin.user.reset_mfa",
                outcome="success",
                request_id=request_id,
                actor_user_id=actor.user_id,
                credential=actor.credential,
                client_ip=client_ip,
                details={
                    "targetType": "user",
                    "targetId": user_id,
                    "targetEmail": user.email,
                    "before": {"mfaEnabled": had_mfa},
                    "after": {"mfaEnabled": False},
                },
            )
            return {"ok": True, "hadMfa": had_mfa}

        return await self._writer.execute_write(_tx)

    async def trigger_password_reset(
        self,
        actor: Actor,
        user_id: str,
        *,
        request_id: str,
        client_ip: str | None,
    ) -> AdminResetPasswordResponse:
        def _tx(conn: apsw.Connection) -> tuple[str, str, int]:
            user = repo.get_user_item(conn, user_id)
            if user is None:
                raise TesterError("admin.user_not_found", "User not found.", 404)
            raw_token = generate_reset_token()
            expires_at = repo.create_admin_password_reset_token(
                conn, user_id=user_id, token_hash=hash_token(raw_token)
            )
            record_audit(
                conn,
                action="admin.user.reset_password",
                outcome="success",
                request_id=request_id,
                actor_user_id=actor.user_id,
                credential=actor.credential,
                client_ip=client_ip,
                details={
                    "targetType": "user",
                    "targetId": user_id,
                    "targetEmail": user.email,
                },
            )
            return user.email, raw_token, expires_at

        from server.admin.mail_settings import resolve_mail_settings_from_disk

        email, raw_token, expires_at = await self._writer.execute_write(_tx)
        emailed = False
        mail_cfg = resolve_mail_settings_from_disk(self._settings)
        if mail_cfg and mail_cfg.host:
            reset_url = (
                f"{self._settings.origin.rstrip('/')}/reset-password/new"
                f"?token={raw_token}"
            )
            send_password_reset_email(mail_cfg, email, reset_url)
            emailed = True
        return AdminResetPasswordResponse(
            reset_token=raw_token, expires_at=expires_at, emailed=emailed
        )

    async def revoke_all_user_sessions(
        self,
        actor: Actor,
        user_id: str,
        *,
        request_id: str,
        client_ip: str | None,
    ) -> AdminRevokeSessionsResponse:
        def _tx(conn: apsw.Connection) -> int:
            user = repo.get_user_item(conn, user_id)
            if user is None:
                raise TesterError("admin.user_not_found", "User not found.", 404)
            count = repo.revoke_user_sessions(conn, user_id)
            record_audit(
                conn,
                action="admin.user.revoke_sessions",
                outcome="success",
                request_id=request_id,
                actor_user_id=actor.user_id,
                credential=actor.credential,
                client_ip=client_ip,
                details={
                    "targetType": "user",
                    "targetId": user_id,
                    "targetEmail": user.email,
                    "revokedCount": count,
                },
            )
            return count

        count = await self._writer.execute_write(_tx)
        return AdminRevokeSessionsResponse(revoked_count=count)

    def list_teams(
        self,
        conn: apsw.Connection,
        *,
        page: int = 1,
        page_size: int = 25,
        q: str = "",
        status: str = "",
        sort: str = "created_at_desc",
    ) -> AdminTeamListResponse:
        items, total = repo.list_teams_paginated(
            conn, page=page, page_size=page_size, q=q, status=status, sort=sort
        )
        return AdminTeamListResponse(
            items=items, meta=repo.build_page_meta(page, page_size, total)
        )

    def get_team_detail(
        self, conn: apsw.Connection, team_id: str
    ) -> AdminTeamDetailResponse:
        team = repo.get_team_item(conn, team_id)
        if team is None:
            raise TesterError("admin.team_not_found", "Team not found.", 404)
        members = repo.get_team_members(conn, team_id)
        return AdminTeamDetailResponse(team=team, members=members)

    async def create_team(
        self,
        actor: Actor,
        data: AdminCreateTeamRequest,
        *,
        request_id: str,
        client_ip: str | None,
    ) -> AdminTeamDetailResponse:
        name = data.name.strip()
        if not (1 <= len(name) <= 80):
            raise TesterError(
                "admin.invalid_team_name",
                "Team name must be between 1 and 80 characters.",
                400,
                {"name": "Use 1 to 80 characters."},
            )
        desc = data.description.strip()[:200]
        owner_id = data.owner_user_id or actor.user_id

        def _tx(conn: apsw.Connection) -> AdminTeamDetailResponse:
            if repo.get_user_item(conn, owner_id) is None:
                raise TesterError("admin.user_not_found", "Owner user not found.", 404)
            dup = conn.execute(
                "SELECT 1 FROM teams WHERE lower(name) = lower(?) AND status = 'active'",
                (name,),
            ).fetchone()
            if dup is not None:
                raise TesterError(
                    "admin.team_exists",
                    "An active team with this name already exists.",
                    409,
                    {"name": "Team name is already in use."},
                )
            team_id = str(uuid_utils.uuid7())
            repo.create_team_record(
                conn,
                team_id=team_id,
                name=name,
                description=desc,
                join_policy=data.join_policy,
                allowed_domains=data.allowed_domains.strip(),
                created_by=actor.user_id,
                owner_user_id=owner_id,
            )
            record_audit(
                conn,
                action="admin.team.create",
                outcome="success",
                request_id=request_id,
                actor_user_id=actor.user_id,
                team_id=team_id,
                credential=actor.credential,
                client_ip=client_ip,
                details={
                    "targetType": "team",
                    "targetId": team_id,
                    "after": {
                        "name": name,
                        "joinPolicy": data.join_policy,
                        "ownerUserId": owner_id,
                    },
                },
            )
            return self.get_team_detail(conn, team_id)

        return await self._writer.execute_write(_tx)

    async def update_team(
        self,
        actor: Actor,
        team_id: str,
        data: AdminUpdateTeamRequest,
        *,
        request_id: str,
        client_ip: str | None,
    ) -> AdminTeamDetailResponse:
        def _tx(conn: apsw.Connection) -> AdminTeamDetailResponse:
            current: AdminTeamListItem | None = repo.get_team_item(conn, team_id)
            if current is None:
                raise TesterError("admin.team_not_found", "Team not found.", 404)

            next_name = data.name.strip() if data.name is not None else current.name
            if not (1 <= len(next_name) <= 80):
                raise TesterError(
                    "admin.invalid_team_name",
                    "Team name must be between 1 and 80 characters.",
                    400,
                )
            next_desc = (
                data.description.strip()[:200]
                if data.description is not None
                else current.description
            )
            next_status = data.status if data.status is not None else current.status
            next_policy = (
                data.join_policy
                if data.join_policy is not None
                else current.join_policy
            )
            next_domains = (
                data.allowed_domains.strip()
                if data.allowed_domains is not None
                else current.allowed_domains
            )

            repo.update_team_record(
                conn,
                team_id,
                name=next_name if next_name != current.name else None,
                description=next_desc if next_desc != current.description else None,
                status=data.status if next_status != current.status else None,
                join_policy=next_policy if next_policy != current.join_policy else None,
                allowed_domains=(
                    next_domains if next_domains != current.allowed_domains else None
                ),
            )

            before_diff: dict[str, Any] = {}
            after_diff: dict[str, Any] = {}
            for key, old_v, new_v in (
                ("name", current.name, next_name),
                ("description", current.description, next_desc),
                ("status", current.status, next_status),
                ("joinPolicy", current.join_policy, next_policy),
                ("allowedDomains", current.allowed_domains, next_domains),
            ):
                if old_v != new_v:
                    before_diff[key] = old_v
                    after_diff[key] = new_v

            record_audit(
                conn,
                action="admin.team.update",
                outcome="success",
                request_id=request_id,
                actor_user_id=actor.user_id,
                team_id=team_id,
                credential=actor.credential,
                client_ip=client_ip,
                details={
                    "targetType": "team",
                    "targetId": team_id,
                    "before": before_diff,
                    "after": after_diff,
                },
            )
            return self.get_team_detail(conn, team_id)

        return await self._writer.execute_write(_tx)

    async def upsert_team_member(
        self,
        actor: Actor,
        team_id: str,
        data: AdminTeamMemberUpsertRequest,
        *,
        request_id: str,
        client_ip: str | None,
    ) -> AdminTeamDetailResponse:
        def _tx(conn: apsw.Connection) -> AdminTeamDetailResponse:
            if repo.get_team_item(conn, team_id) is None:
                raise TesterError("admin.team_not_found", "Team not found.", 404)
            user = repo.get_user_item(conn, data.user_id)
            if user is None:
                raise TesterError("admin.user_not_found", "User not found.", 404)
            repo.upsert_team_member_record(
                conn,
                team_id=team_id,
                user_id=data.user_id,
                role=data.role,
                status=data.status,
            )
            record_audit(
                conn,
                action="admin.team.member.upsert",
                outcome="success",
                request_id=request_id,
                actor_user_id=actor.user_id,
                team_id=team_id,
                credential=actor.credential,
                client_ip=client_ip,
                details={
                    "targetType": "team_member",
                    "targetId": f"{team_id}:{data.user_id}",
                    "targetEmail": user.email,
                    "after": {"role": data.role, "status": data.status},
                },
            )
            return self.get_team_detail(conn, team_id)

        return await self._writer.execute_write(_tx)

    async def remove_team_member(
        self,
        actor: Actor,
        team_id: str,
        user_id: str,
        *,
        request_id: str,
        client_ip: str | None,
    ) -> AdminTeamDetailResponse:
        def _tx(conn: apsw.Connection) -> AdminTeamDetailResponse:
            removed = repo.remove_team_member_record(
                conn, team_id=team_id, user_id=user_id
            )
            if not removed:
                raise TesterError(
                    "admin.member_not_found", "Team membership not found.", 404
                )
            record_audit(
                conn,
                action="admin.team.member.remove",
                outcome="success",
                request_id=request_id,
                actor_user_id=actor.user_id,
                team_id=team_id,
                credential=actor.credential,
                client_ip=client_ip,
                details={"targetType": "team_member", "targetId": f"{team_id}:{user_id}"},
            )
            return self.get_team_detail(conn, team_id)

        return await self._writer.execute_write(_tx)

    def get_team_queues(self, conn: apsw.Connection) -> AdminTeamQueuesResponse:
        jrs, invs = repo.list_team_queues(conn)
        return AdminTeamQueuesResponse(join_requests=jrs, invitations=invs)

    def list_sessions(
        self,
        conn: apsw.Connection,
        *,
        page: int = 1,
        page_size: int = 25,
        q: str = "",
        user_id: str = "",
        include_inactive: bool = False,
    ) -> AdminSessionListResponse:
        items, total = repo.list_sessions_paginated(
            conn,
            page=page,
            page_size=page_size,
            q=q,
            user_id=user_id,
            include_inactive=include_inactive,
        )
        return AdminSessionListResponse(
            items=items, meta=repo.build_page_meta(page, page_size, total)
        )

    async def revoke_session(
        self,
        actor: Actor,
        session_id: str,
        *,
        request_id: str,
        client_ip: str | None,
    ) -> dict[str, bool]:
        def _tx(conn: apsw.Connection) -> dict[str, bool]:
            target_user = repo.revoke_session_by_id(conn, session_id)
            if target_user is None:
                raise TesterError("admin.session_not_found", "Active session not found.", 404)
            record_audit(
                conn,
                action="admin.session.revoke",
                outcome="success",
                request_id=request_id,
                actor_user_id=actor.user_id,
                credential=actor.credential,
                client_ip=client_ip,
                details={
                    "targetType": "session",
                    "targetId": session_id,
                    "targetUserId": target_user,
                },
            )
            return {"ok": True}

        return await self._writer.execute_write(_tx)

    async def prune_sessions(
        self,
        actor: Actor,
        *,
        request_id: str,
        client_ip: str | None,
    ) -> AdminRevokeSessionsResponse:
        def _tx(conn: apsw.Connection) -> int:
            count = repo.prune_expired_sessions(conn)
            record_audit(
                conn,
                action="admin.session.prune",
                outcome="success",
                request_id=request_id,
                actor_user_id=actor.user_id,
                credential=actor.credential,
                client_ip=client_ip,
                details={"prunedCount": count},
            )
            return count

        count = await self._writer.execute_write(_tx)
        return AdminRevokeSessionsResponse(revoked_count=count)

    def list_tokens(
        self,
        conn: apsw.Connection,
        *,
        page: int = 1,
        page_size: int = 25,
        q: str = "",
        user_id: str = "",
        include_inactive: bool = False,
    ) -> AdminAccessTokenListResponse:
        items, total = repo.list_tokens_paginated(
            conn,
            page=page,
            page_size=page_size,
            q=q,
            user_id=user_id,
            include_inactive=include_inactive,
        )
        return AdminAccessTokenListResponse(
            items=items, meta=repo.build_page_meta(page, page_size, total)
        )

    async def revoke_token(
        self,
        actor: Actor,
        token_id: str,
        *,
        request_id: str,
        client_ip: str | None,
    ) -> dict[str, bool]:
        def _tx(conn: apsw.Connection) -> dict[str, bool]:
            res = repo.revoke_token_by_id(conn, token_id)
            if res is None:
                raise TesterError("admin.token_not_found", "Active access token not found.", 404)
            target_user_id, token_name = res
            record_audit(
                conn,
                action="admin.token.revoke",
                outcome="success",
                request_id=request_id,
                actor_user_id=actor.user_id,
                credential=actor.credential,
                client_ip=client_ip,
                details={
                    "targetType": "access_token",
                    "targetId": token_id,
                    "targetUserId": target_user_id,
                    "tokenName": token_name,
                },
            )
            return {"ok": True}

        return await self._writer.execute_write(_tx)

    def list_audit_events(
        self,
        conn: apsw.Connection,
        *,
        page: int = 1,
        page_size: int = 25,
        q: str = "",
        action: str = "",
        outcome: str = "",
        actor_user_id: str = "",
        team_id: str = "",
        since: int | None = None,
        until: int | None = None,
    ) -> AdminAuditListResponse:
        items, total, actions = repo.list_audit_events_paginated(
            conn,
            page=page,
            page_size=page_size,
            q=q,
            action=action,
            outcome=outcome,
            actor_user_id=actor_user_id,
            team_id=team_id,
            since=since,
            until=until,
        )
        return AdminAuditListResponse(
            items=items,
            meta=repo.build_page_meta(page, page_size, total),
            actions=actions,
        )

    def export_audit_payload(
        self,
        conn: apsw.Connection,
        *,
        fmt: str,
        q: str = "",
        action: str = "",
        outcome: str = "",
        actor_user_id: str = "",
        team_id: str = "",
        since: int | None = None,
        until: int | None = None,
    ) -> tuple[bytes, str, str]:
        rows: list[AdminAuditEventRow] = repo.export_audit_events(
            conn,
            q=q,
            action=action,
            outcome=outcome,
            actor_user_id=actor_user_id,
            team_id=team_id,
            since=since,
            until=until,
        )
        if fmt == "json":
            payload = json.dumps(
                [
                    {
                        "id": r.id,
                        "occurredAt": r.occurred_at,
                        "actorUserId": r.actor_user_id,
                        "actorEmail": r.actor_email,
                        "teamId": r.team_id,
                        "teamName": r.team_name,
                        "credential": r.credential,
                        "action": r.action,
                        "outcome": r.outcome,
                        "requestId": r.request_id,
                        "clientIp": r.client_ip,
                        "details": r.details,
                    }
                    for r in rows
                ],
                indent=2,
            ).encode("utf-8")
            return payload, "application/json", "audit-events.json"

        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(
            [
                "id",
                "occurredAt",
                "actorUserId",
                "actorEmail",
                "teamId",
                "teamName",
                "credential",
                "action",
                "outcome",
                "requestId",
                "clientIp",
                "detailsJson",
            ]
        )
        for r in rows:
            writer.writerow(
                [
                    _csv_cell(r.id),
                    r.occurred_at,
                    _csv_cell(r.actor_user_id),
                    _csv_cell(r.actor_email),
                    _csv_cell(r.team_id),
                    _csv_cell(r.team_name),
                    _csv_cell(r.credential),
                    _csv_cell(r.action),
                    _csv_cell(r.outcome),
                    _csv_cell(r.request_id),
                    _csv_cell(r.client_ip),
                    _csv_cell(json.dumps(r.details)),
                ]
            )
        return buf.getvalue().encode("utf-8"), "text/csv; charset=utf-8", "audit-events.csv"

    def list_auth_attempts(
        self,
        conn: apsw.Connection,
        *,
        page: int = 1,
        page_size: int = 25,
        q: str = "",
        kind: str = "",
        succeeded: bool | None = None,
        since: int | None = None,
        until: int | None = None,
    ) -> AdminAuthAttemptListResponse:
        items, total = repo.list_auth_attempts_paginated(
            conn,
            page=page,
            page_size=page_size,
            q=q,
            kind=kind,
            succeeded=succeeded,
            since=since,
            until=until,
        )
        now = int(time.time() * 1000)
        eff_since = since if since is not None else now - 23 * 3_600_000
        eff_until = until if until is not None else now
        span = max(1, eff_until - eff_since)
        bucket_ms = 86_400_000 if span > 4 * 86_400_000 else 3_600_000
        buckets = repo.build_auth_attempt_buckets(
            conn, since=eff_since, until=eff_until, bucket_ms=bucket_ms, kind=kind
        )
        return AdminAuthAttemptListResponse(
            items=items,
            meta=repo.build_page_meta(page, page_size, total),
            buckets=buckets,
        )
