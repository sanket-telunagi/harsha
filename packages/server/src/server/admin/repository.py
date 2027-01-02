import json
import math
import time
from typing import Any, Literal, cast

import apsw
import uuid_utils

from server.admin.schemas import (
    AdminAccessTokenRow,
    AdminAuditEventRow,
    AdminAuthAttemptRow,
    AdminAuthAttemptSummaryBucket,
    AdminInvitationQueueRow,
    AdminJoinRequestQueueRow,
    AdminSessionRow,
    AdminTeamListItem,
    AdminTeamMemberRow,
    AdminUserListItem,
    AdminUserTeamMembership,
    AuditOutcome,
    AuthAttemptKind,
    PageMeta,
    PlatformRole,
    TeamRole,
    TeamStatus,
    UserStatus,
)

MAX_PAGE_SIZE = 200
MAX_EXPORT_ROWS = 100_000


def build_page_meta(page: int, page_size: int, total: int) -> PageMeta:
    safe_size = max(1, min(page_size, MAX_PAGE_SIZE))
    safe_page = max(1, page)
    total_pages = max(1, math.ceil(total / safe_size)) if total > 0 else 1
    return PageMeta(
        page=safe_page,
        page_size=safe_size,
        total=total,
        total_pages=total_pages,
    )


def _now_ms() -> int:
    return int(time.time() * 1000)


def _safe_json_dict(raw: str | None) -> dict[str, Any]:
    if not raw:
        return {}
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, dict) else {"value": parsed}
    except Exception:
        return {"raw": raw}


def _safe_json_list(raw: str | None) -> list[str]:
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, list):
            return [str(x) for x in parsed]
    except Exception:
        pass
    return [p.strip() for p in raw.split(",") if p.strip()]


def _user_row_to_item(row: tuple[Any, ...]) -> AdminUserListItem:
    return AdminUserListItem(
        id=str(row[0]),
        email=str(row[1]),
        full_name=str(row[2]),
        platform_role=cast(PlatformRole, str(row[3])),
        status=cast(UserStatus, str(row[4])),
        mfa_enabled=bool(row[5]),
        team_count=int(row[6] or 0),
        active_session_count=int(row[7] or 0),
        last_seen_at=int(row[8]) if row[8] is not None else None,
        created_at=int(row[9]),
        updated_at=int(row[10]),
    )


def _user_select_sql(now_ms: int) -> str:
    return f"""
        SELECT
            u.id,
            u.email,
            u.full_name,
            u.platform_role,
            u.status,
            EXISTS(
                SELECT 1 FROM totp_credentials tc
                WHERE tc.user_id = u.id AND tc.confirmed_at IS NOT NULL
            ) AS mfa_enabled,
            (
                SELECT COUNT(*) FROM team_members tm
                WHERE tm.user_id = u.id AND tm.status = 'active'
            ) AS team_count,
            (
                SELECT COUNT(*) FROM sessions s
                WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > {now_ms}
            ) AS active_session_count,
            (
                SELECT MAX(s.last_seen_at) FROM sessions s
                WHERE s.user_id = u.id
            ) AS last_seen_at,
            u.created_at,
            u.updated_at
        FROM users u
    """


def list_users_paginated(
    conn: apsw.Connection,
    *,
    page: int = 1,
    page_size: int = 25,
    q: str = "",
    role: str = "",
    status: str = "",
    sort: str = "created_at_desc",
) -> tuple[list[AdminUserListItem], int]:
    now = _now_ms()
    clauses: list[str] = []
    params: list[Any] = []

    if q.strip():
        like = f"%{q.strip()}%"
        clauses.append("(u.email LIKE ? OR u.full_name LIKE ? OR u.id LIKE ?)")
        params.extend([like, like, like])
    if role in ("admin", "member"):
        clauses.append("u.platform_role = ?")
        params.append(role)
    if status in ("setup", "active", "disabled"):
        clauses.append("u.status = ?")
        params.append(status)

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    order_map = {
        "created_at_desc": "u.created_at DESC",
        "created_at_asc": "u.created_at ASC",
        "email_asc": "u.email COLLATE NOCASE ASC",
        "email_desc": "u.email COLLATE NOCASE DESC",
        "name_asc": "u.full_name COLLATE NOCASE ASC",
        "name_desc": "u.full_name COLLATE NOCASE DESC",
        "status_asc": "u.status ASC, u.email COLLATE NOCASE ASC",
        "last_seen_desc": "last_seen_at DESC NULLS LAST, u.created_at DESC",
    }
    order_sql = order_map.get(sort, "u.created_at DESC")

    count_row = conn.execute(
        f"SELECT COUNT(*) FROM users u {where_sql}",
        params,
    ).fetchone()
    total = int(count_row[0]) if count_row else 0

    safe_size = max(1, min(page_size, MAX_PAGE_SIZE))
    offset = (max(1, page) - 1) * safe_size
    sql = f"{_user_select_sql(now)} {where_sql} ORDER BY {order_sql} LIMIT ? OFFSET ?"
    rows = conn.execute(sql, [*params, safe_size, offset]).fetchall()
    return [_user_row_to_item(r) for r in rows], total


def get_user_item(conn: apsw.Connection, user_id: str) -> AdminUserListItem | None:
    now = _now_ms()
    row = conn.execute(
        f"{_user_select_sql(now)} WHERE u.id = ?",
        (user_id,),
    ).fetchone()
    return _user_row_to_item(row) if row else None


def get_user_by_email(conn: apsw.Connection, email: str) -> tuple[str, str] | None:
    row = conn.execute(
        "SELECT id, email FROM users WHERE lower(email) = lower(?)",
        (email,),
    ).fetchone()
    return (str(row[0]), str(row[1])) if row else None


def count_active_platform_admins(conn: apsw.Connection) -> int:
    row = conn.execute(
        "SELECT COUNT(*) FROM users WHERE platform_role = 'admin' AND status = 'active'"
    ).fetchone()
    return int(row[0]) if row else 0


def get_user_memberships(
    conn: apsw.Connection, user_id: str
) -> list[AdminUserTeamMembership]:
    rows = conn.execute(
        """
        SELECT t.id, t.name, t.status, tm.role, tm.status, tm.created_at
        FROM team_members tm
        JOIN teams t ON t.id = tm.team_id
        WHERE tm.user_id = ?
        ORDER BY t.name COLLATE NOCASE ASC
        """,
        (user_id,),
    ).fetchall()
    return [
        AdminUserTeamMembership(
            team_id=str(r[0]),
            team_name=str(r[1]),
            team_status=cast(TeamStatus, str(r[2])),
            role=cast(TeamRole, str(r[3])),
            status=cast(Literal["active", "suspended"], str(r[4])),
            joined_at=int(r[5]),
        )
        for r in rows
    ]


def create_user_record(
    conn: apsw.Connection,
    *,
    user_id: str,
    email: str,
    full_name: str,
    platform_role: PlatformRole,
    password_hash: str | None,
    team_id: str | None = None,
    team_role: TeamRole = "member",
) -> None:
    now = _now_ms()
    conn.execute(
        """
        INSERT INTO users (id, email, full_name, platform_role, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'active', ?, ?)
        """,
        (user_id, email, full_name, platform_role, now, now),
    )
    if password_hash:
        conn.execute(
            """
            INSERT INTO password_credentials (user_id, password_hash, changed_at)
            VALUES (?, ?, ?)
            """,
            (user_id, password_hash, now),
        )
    if team_id:
        conn.execute(
            """
            INSERT OR IGNORE INTO team_members (team_id, user_id, role, status, created_at)
            VALUES (?, ?, ?, 'active', ?)
            """,
            (team_id, user_id, team_role, now),
        )


def update_user_record(
    conn: apsw.Connection,
    user_id: str,
    *,
    full_name: str | None = None,
    platform_role: PlatformRole | None = None,
    status: Literal["active", "disabled"] | None = None,
) -> int:
    now = _now_ms()
    updates: list[str] = ["updated_at = ?"]
    params: list[Any] = [now]
    if full_name is not None:
        updates.append("full_name = ?")
        params.append(full_name)
    if platform_role is not None:
        updates.append("platform_role = ?")
        params.append(platform_role)
    if status is not None:
        updates.append("status = ?")
        params.append(status)
    params.append(user_id)
    conn.execute(
        f"UPDATE users SET {', '.join(updates)} WHERE id = ?",
        params,
    )
    revoked = 0
    if status == "disabled":
        revoked = revoke_user_sessions(conn, user_id)
    return revoked


def reset_user_mfa_record(conn: apsw.Connection, user_id: str) -> bool:
    totp_row = conn.execute(
        "SELECT 1 FROM totp_credentials WHERE user_id = ?", (user_id,)
    ).fetchone()
    conn.execute("DELETE FROM totp_credentials WHERE user_id = ?", (user_id,))
    conn.execute("DELETE FROM recovery_codes WHERE user_id = ?", (user_id,))
    return totp_row is not None


def create_admin_password_reset_token(
    conn: apsw.Connection,
    *,
    user_id: str,
    token_hash: str,
    ttl_ms: int = 24 * 60 * 60 * 1000,
) -> int:
    now = _now_ms()
    expires_at = now + ttl_ms
    conn.execute(
        """
        INSERT INTO password_reset_tokens (id, user_id, token_hash, issued_by, created_at, expires_at)
        VALUES (?, ?, ?, 'cli', ?, ?)
        """,
        (str(uuid_utils.uuid7()), user_id, token_hash, now, expires_at),
    )
    return expires_at


def _team_row_to_item(row: tuple[Any, ...]) -> AdminTeamListItem:
    return AdminTeamListItem(
        id=str(row[0]),
        name=str(row[1]),
        description=str(row[2] or ""),
        status=cast(TeamStatus, str(row[3])),
        join_policy=str(row[4] or "request"),
        allowed_domains=str(row[5] or ""),
        member_count=int(row[6] or 0),
        pending_request_count=int(row[7] or 0),
        active_invite_count=int(row[8] or 0),
        created_by=str(row[9]),
        created_by_email=str(row[10]) if row[10] is not None else None,
        created_at=int(row[11]),
    )


def _team_select_sql() -> str:
    now_iso = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    return f"""
        SELECT
            t.id,
            t.name,
            t.description,
            t.status,
            t.join_policy,
            t.allowed_domains,
            (SELECT COUNT(*) FROM team_members tm WHERE tm.team_id = t.id) AS member_count,
            (
                SELECT COUNT(*) FROM team_join_requests jr
                WHERE jr.team_id = t.id AND jr.status = 'pending'
            ) AS pending_request_count,
            (
                SELECT COUNT(*) FROM team_invitations inv
                WHERE inv.team_id = t.id AND inv.used_at IS NULL AND inv.expires_at > '{now_iso}'
            ) AS active_invite_count,
            t.created_by,
            u.email AS created_by_email,
            t.created_at
        FROM teams t
        LEFT JOIN users u ON u.id = t.created_by
    """


def list_teams_paginated(
    conn: apsw.Connection,
    *,
    page: int = 1,
    page_size: int = 25,
    q: str = "",
    status: str = "",
    sort: str = "created_at_desc",
) -> tuple[list[AdminTeamListItem], int]:
    clauses: list[str] = []
    params: list[Any] = []
    if q.strip():
        like = f"%{q.strip()}%"
        clauses.append("(t.name LIKE ? OR t.description LIKE ? OR t.id LIKE ?)")
        params.extend([like, like, like])
    if status in ("active", "archived"):
        clauses.append("t.status = ?")
        params.append(status)

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    order_map = {
        "created_at_desc": "t.created_at DESC",
        "created_at_asc": "t.created_at ASC",
        "name_asc": "t.name COLLATE NOCASE ASC",
        "name_desc": "t.name COLLATE NOCASE DESC",
        "members_desc": "member_count DESC, t.name COLLATE NOCASE ASC",
    }
    order_sql = order_map.get(sort, "t.created_at DESC")

    count_row = conn.execute(
        f"SELECT COUNT(*) FROM teams t {where_sql}", params
    ).fetchone()
    total = int(count_row[0]) if count_row else 0

    safe_size = max(1, min(page_size, MAX_PAGE_SIZE))
    offset = (max(1, page) - 1) * safe_size
    rows = conn.execute(
        f"{_team_select_sql()} {where_sql} ORDER BY {order_sql} LIMIT ? OFFSET ?",
        [*params, safe_size, offset],
    ).fetchall()
    return [_team_row_to_item(r) for r in rows], total


def get_team_item(conn: apsw.Connection, team_id: str) -> AdminTeamListItem | None:
    row = conn.execute(
        f"{_team_select_sql()} WHERE t.id = ?",
        (team_id,),
    ).fetchone()
    return _team_row_to_item(row) if row else None


def get_team_members(conn: apsw.Connection, team_id: str) -> list[AdminTeamMemberRow]:
    rows = conn.execute(
        """
        SELECT u.id, u.email, u.full_name, u.status, tm.role, tm.status, tm.created_at
        FROM team_members tm
        JOIN users u ON u.id = tm.user_id
        WHERE tm.team_id = ?
        ORDER BY
            CASE tm.role WHEN 'owner' THEN 0 WHEN 'editor' THEN 1 ELSE 2 END,
            u.email COLLATE NOCASE ASC
        """,
        (team_id,),
    ).fetchall()
    return [
        AdminTeamMemberRow(
            user_id=str(r[0]),
            email=str(r[1]),
            full_name=str(r[2]),
            user_status=cast(UserStatus, str(r[3])),
            role=cast(TeamRole, str(r[4])),
            status=cast(Literal["active", "suspended"], str(r[5])),
            joined_at=int(r[6]),
        )
        for r in rows
    ]


def create_team_record(
    conn: apsw.Connection,
    *,
    team_id: str,
    name: str,
    description: str,
    join_policy: str,
    allowed_domains: str,
    created_by: str,
    owner_user_id: str | None = None,
) -> None:
    now = _now_ms()
    conn.execute(
        """
        INSERT INTO teams (id, name, description, status, join_policy, allowed_domains, created_by, created_at)
        VALUES (?, ?, ?, 'active', ?, ?, ?, ?)
        """,
        (team_id, name, description, join_policy, allowed_domains, created_by, now),
    )
    if owner_user_id:
        conn.execute(
            """
            INSERT OR IGNORE INTO team_members (team_id, user_id, role, status, created_at)
            VALUES (?, ?, 'owner', 'active', ?)
            """,
            (team_id, owner_user_id, now),
        )


def update_team_record(
    conn: apsw.Connection,
    team_id: str,
    *,
    name: str | None = None,
    description: str | None = None,
    status: TeamStatus | None = None,
    join_policy: str | None = None,
    allowed_domains: str | None = None,
) -> None:
    updates: list[str] = []
    params: list[Any] = []
    if name is not None:
        updates.append("name = ?")
        params.append(name)
    if description is not None:
        updates.append("description = ?")
        params.append(description)
    if status is not None:
        updates.append("status = ?")
        params.append(status)
    if join_policy is not None:
        updates.append("join_policy = ?")
        params.append(join_policy)
    if allowed_domains is not None:
        updates.append("allowed_domains = ?")
        params.append(allowed_domains)
    if not updates:
        return
    params.append(team_id)
    conn.execute(f"UPDATE teams SET {', '.join(updates)} WHERE id = ?", params)


def upsert_team_member_record(
    conn: apsw.Connection,
    *,
    team_id: str,
    user_id: str,
    role: TeamRole,
    status: Literal["active", "suspended"],
) -> None:
    now = _now_ms()
    conn.execute(
        """
        INSERT INTO team_members (team_id, user_id, role, status, created_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(team_id, user_id) DO UPDATE SET
            role = excluded.role,
            status = excluded.status
        """,
        (team_id, user_id, role, status, now),
    )


def remove_team_member_record(
    conn: apsw.Connection, *, team_id: str, user_id: str
) -> bool:
    before = conn.execute(
        "SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ?",
        (team_id, user_id),
    ).fetchone()
    if before is None:
        return False
    conn.execute(
        "DELETE FROM team_members WHERE team_id = ? AND user_id = ?",
        (team_id, user_id),
    )
    return True


def list_team_queues(
    conn: apsw.Connection,
) -> tuple[list[AdminJoinRequestQueueRow], list[AdminInvitationQueueRow]]:
    jr_rows = conn.execute(
        """
        SELECT
            jr.id, jr.team_id, t.name, jr.user_id, u.email, u.full_name,
            jr.status, jr.role, jr.message, jr.created_at, jr.reviewed_at
        FROM team_join_requests jr
        JOIN teams t ON t.id = jr.team_id
        JOIN users u ON u.id = jr.user_id
        ORDER BY
            CASE jr.status WHEN 'pending' THEN 0 ELSE 1 END,
            jr.created_at DESC
        LIMIT 200
        """
    ).fetchall()
    join_requests = [
        AdminJoinRequestQueueRow(
            id=str(r[0]),
            team_id=str(r[1]),
            team_name=str(r[2]),
            user_id=str(r[3]),
            user_email=str(r[4]),
            user_name=str(r[5]),
            status=cast(
                Literal["pending", "approved", "rejected", "canceled"], str(r[6])
            ),
            role=cast(Literal["owner", "member"], str(r[7])),
            message=str(r[8] or ""),
            created_at=int(r[9]),
            reviewed_at=int(r[10]) if r[10] is not None else None,
        )
        for r in jr_rows
    ]

    inv_rows = conn.execute(
        """
        SELECT
            inv.id, inv.team_id, t.name, inv.email, inv.role,
            inv.created_by, u.email, inv.created_at, inv.expires_at, inv.used_at
        FROM team_invitations inv
        JOIN teams t ON t.id = inv.team_id
        LEFT JOIN users u ON u.id = inv.created_by
        ORDER BY
            CASE WHEN inv.used_at IS NULL THEN 0 ELSE 1 END,
            inv.created_at DESC
        LIMIT 200
        """
    ).fetchall()
    invitations = [
        AdminInvitationQueueRow(
            id=str(r[0]),
            team_id=str(r[1]),
            team_name=str(r[2]),
            email=str(r[3]) if r[3] is not None else None,
            role=cast(TeamRole, str(r[4])),
            created_by=str(r[5]),
            created_by_email=str(r[6]) if r[6] is not None else None,
            created_at=str(r[7]),
            expires_at=str(r[8]),
            used_at=str(r[9]) if r[9] is not None else None,
        )
        for r in inv_rows
    ]
    return join_requests, invitations


def _session_row_to_model(row: tuple[Any, ...]) -> AdminSessionRow:
    return AdminSessionRow(
        id=str(row[0]),
        user_id=str(row[1]) if row[1] is not None else None,
        user_email=str(row[2]) if row[2] is not None else None,
        user_name=str(row[3]) if row[3] is not None else None,
        team_id=str(row[4]) if row[4] is not None else None,
        team_name=str(row[5]) if row[5] is not None else None,
        stage=cast(Literal["setup", "mfa", "full"], str(row[6])),
        user_agent=str(row[7]) if row[7] is not None else None,
        client_ip=str(row[8]) if row[8] is not None else None,
        created_at=int(row[9]),
        last_seen_at=int(row[10]),
        expires_at=int(row[11]),
        revoked_at=int(row[12]) if row[12] is not None else None,
    )


def list_sessions_paginated(
    conn: apsw.Connection,
    *,
    page: int = 1,
    page_size: int = 25,
    q: str = "",
    user_id: str = "",
    include_inactive: bool = False,
) -> tuple[list[AdminSessionRow], int]:
    now = _now_ms()
    clauses: list[str] = []
    params: list[Any] = []
    if not include_inactive:
        clauses.append("s.revoked_at IS NULL AND s.expires_at > ?")
        params.append(now)
    if user_id.strip():
        clauses.append("s.user_id = ?")
        params.append(user_id.strip())
    if q.strip():
        like = f"%{q.strip()}%"
        clauses.append(
            "(u.email LIKE ? OR u.full_name LIKE ? OR s.client_ip LIKE ? OR s.user_agent LIKE ? OR s.id LIKE ?)"
        )
        params.extend([like, like, like, like, like])
    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""

    count_row = conn.execute(
        f"SELECT COUNT(*) FROM sessions s LEFT JOIN users u ON u.id = s.user_id {where_sql}",
        params,
    ).fetchone()
    total = int(count_row[0]) if count_row else 0

    safe_size = max(1, min(page_size, MAX_PAGE_SIZE))
    offset = (max(1, page) - 1) * safe_size
    rows = conn.execute(
        f"""
        SELECT
            s.id, s.user_id, u.email, u.full_name, s.team_id, t.name,
            s.stage, s.user_agent, s.client_ip,
            s.created_at, s.last_seen_at, s.expires_at, s.revoked_at
        FROM sessions s
        LEFT JOIN users u ON u.id = s.user_id
        LEFT JOIN teams t ON t.id = s.team_id
        {where_sql}
        ORDER BY s.last_seen_at DESC
        LIMIT ? OFFSET ?
        """,
        [*params, safe_size, offset],
    ).fetchall()
    return [_session_row_to_model(r) for r in rows], total


def revoke_session_by_id(conn: apsw.Connection, session_id: str) -> str | None:
    row = conn.execute(
        "SELECT user_id FROM sessions WHERE id = ? AND revoked_at IS NULL",
        (session_id,),
    ).fetchone()
    if row is None:
        return None
    now = _now_ms()
    conn.execute("UPDATE sessions SET revoked_at = ? WHERE id = ?", (now, session_id))
    return str(row[0]) if row[0] is not None else ""


def revoke_user_sessions(conn: apsw.Connection, user_id: str) -> int:
    now = _now_ms()
    row = conn.execute(
        "SELECT COUNT(*) FROM sessions WHERE user_id = ? AND revoked_at IS NULL",
        (user_id,),
    ).fetchone()
    count = int(row[0]) if row else 0
    if count > 0:
        conn.execute(
            "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
            (now, user_id),
        )
    return count


def prune_expired_sessions(conn: apsw.Connection) -> int:
    now = _now_ms()
    row = conn.execute(
        "SELECT COUNT(*) FROM sessions WHERE expires_at <= ? OR (revoked_at IS NOT NULL AND revoked_at < ?)",
        (now, now - 7 * 86_400_000),
    ).fetchone()
    count = int(row[0]) if row else 0
    if count > 0:
        conn.execute(
            "DELETE FROM sessions WHERE expires_at <= ? OR (revoked_at IS NOT NULL AND revoked_at < ?)",
            (now, now - 7 * 86_400_000),
        )
    return count


def list_tokens_paginated(
    conn: apsw.Connection,
    *,
    page: int = 1,
    page_size: int = 25,
    q: str = "",
    user_id: str = "",
    include_inactive: bool = False,
) -> tuple[list[AdminAccessTokenRow], int]:
    now = _now_ms()
    clauses: list[str] = []
    params: list[Any] = []
    if not include_inactive:
        clauses.append("at.revoked_at IS NULL AND at.expires_at > ?")
        params.append(now)
    if user_id.strip():
        clauses.append("at.user_id = ?")
        params.append(user_id.strip())
    if q.strip():
        like = f"%{q.strip()}%"
        clauses.append(
            "(at.name LIKE ? OR at.token_prefix LIKE ? OR u.email LIKE ? OR t.name LIKE ?)"
        )
        params.extend([like, like, like, like])
    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""

    count_row = conn.execute(
        f"""
        SELECT COUNT(*)
        FROM access_tokens at
        JOIN users u ON u.id = at.user_id
        JOIN teams t ON t.id = at.team_id
        {where_sql}
        """,
        params,
    ).fetchone()
    total = int(count_row[0]) if count_row else 0

    safe_size = max(1, min(page_size, MAX_PAGE_SIZE))
    offset = (max(1, page) - 1) * safe_size
    rows = conn.execute(
        f"""
        SELECT
            at.id, at.user_id, u.email, u.full_name, at.team_id, t.name,
            at.name, at.token_prefix, at.scopes,
            at.created_at, at.last_used_at, at.expires_at, at.revoked_at
        FROM access_tokens at
        JOIN users u ON u.id = at.user_id
        JOIN teams t ON t.id = at.team_id
        {where_sql}
        ORDER BY at.created_at DESC
        LIMIT ? OFFSET ?
        """,
        [*params, safe_size, offset],
    ).fetchall()
    return [
        AdminAccessTokenRow(
            id=str(r[0]),
            user_id=str(r[1]),
            user_email=str(r[2]),
            user_name=str(r[3]),
            team_id=str(r[4]),
            team_name=str(r[5]),
            name=str(r[6]),
            token_prefix=str(r[7]),
            scopes=_safe_json_list(str(r[8]) if r[8] is not None else None),
            created_at=int(r[9]),
            last_used_at=int(r[10]) if r[10] is not None else None,
            expires_at=int(r[11]),
            revoked_at=int(r[12]) if r[12] is not None else None,
        )
        for r in rows
    ], total


def revoke_token_by_id(conn: apsw.Connection, token_id: str) -> tuple[str, str] | None:
    row = conn.execute(
        "SELECT user_id, name FROM access_tokens WHERE id = ? AND revoked_at IS NULL",
        (token_id,),
    ).fetchone()
    if row is None:
        return None
    conn.execute(
        "UPDATE access_tokens SET revoked_at = ? WHERE id = ?",
        (_now_ms(), token_id),
    )
    return str(row[0]), str(row[1])


def _audit_row_to_model(row: tuple[Any, ...]) -> AdminAuditEventRow:
    return AdminAuditEventRow(
        id=str(row[0]),
        occurred_at=int(row[1]),
        actor_user_id=str(row[2]) if row[2] is not None else None,
        actor_email=str(row[3]) if row[3] is not None else None,
        team_id=str(row[4]) if row[4] is not None else None,
        team_name=str(row[5]) if row[5] is not None else None,
        credential=str(row[6]) if row[6] is not None else None,
        action=str(row[7]),
        outcome=cast(AuditOutcome, str(row[8])),
        request_id=str(row[9]),
        client_ip=str(row[10]) if row[10] is not None else None,
        details=_safe_json_dict(str(row[11]) if row[11] is not None else None),
    )


def _audit_filters(
    *,
    q: str = "",
    action: str = "",
    outcome: str = "",
    actor_user_id: str = "",
    team_id: str = "",
    since: int | None = None,
    until: int | None = None,
) -> tuple[str, list[Any]]:
    clauses: list[str] = []
    params: list[Any] = []
    if q.strip():
        like = f"%{q.strip()}%"
        clauses.append(
            "(ae.action LIKE ? OR ae.request_id LIKE ? OR u.email LIKE ? OR ae.details_json LIKE ? OR ae.client_ip LIKE ?)"
        )
        params.extend([like, like, like, like, like])
    if action.strip():
        clauses.append("ae.action = ?")
        params.append(action.strip())
    if outcome in ("success", "denied", "error"):
        clauses.append("ae.outcome = ?")
        params.append(outcome)
    if actor_user_id.strip():
        clauses.append("ae.actor_user_id = ?")
        params.append(actor_user_id.strip())
    if team_id.strip():
        clauses.append("ae.team_id = ?")
        params.append(team_id.strip())
    if since is not None:
        clauses.append("ae.occurred_at >= ?")
        params.append(since)
    if until is not None:
        clauses.append("ae.occurred_at <= ?")
        params.append(until)
    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    return where_sql, params


def list_audit_events_paginated(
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
) -> tuple[list[AdminAuditEventRow], int, list[str]]:
    where_sql, params = _audit_filters(
        q=q,
        action=action,
        outcome=outcome,
        actor_user_id=actor_user_id,
        team_id=team_id,
        since=since,
        until=until,
    )
    count_row = conn.execute(
        f"SELECT COUNT(*) FROM audit_events ae LEFT JOIN users u ON u.id = ae.actor_user_id {where_sql}",
        params,
    ).fetchone()
    total = int(count_row[0]) if count_row else 0

    safe_size = max(1, min(page_size, MAX_PAGE_SIZE))
    offset = (max(1, page) - 1) * safe_size
    rows = conn.execute(
        f"""
        SELECT
            ae.id, ae.occurred_at, ae.actor_user_id, u.email, ae.team_id, t.name,
            ae.credential, ae.action, ae.outcome, ae.request_id, ae.client_ip, ae.details_json
        FROM audit_events ae
        LEFT JOIN users u ON u.id = ae.actor_user_id
        LEFT JOIN teams t ON t.id = ae.team_id
        {where_sql}
        ORDER BY ae.occurred_at DESC
        LIMIT ? OFFSET ?
        """,
        [*params, safe_size, offset],
    ).fetchall()

    action_rows = conn.execute(
        "SELECT DISTINCT action FROM audit_events ORDER BY action ASC LIMIT 200"
    ).fetchall()
    return (
        [_audit_row_to_model(r) for r in rows],
        total,
        [str(r[0]) for r in action_rows],
    )


def export_audit_events(
    conn: apsw.Connection,
    *,
    q: str = "",
    action: str = "",
    outcome: str = "",
    actor_user_id: str = "",
    team_id: str = "",
    since: int | None = None,
    until: int | None = None,
    limit: int = MAX_EXPORT_ROWS,
) -> list[AdminAuditEventRow]:
    where_sql, params = _audit_filters(
        q=q,
        action=action,
        outcome=outcome,
        actor_user_id=actor_user_id,
        team_id=team_id,
        since=since,
        until=until,
    )
    safe_limit = max(1, min(limit, MAX_EXPORT_ROWS))
    rows = conn.execute(
        f"""
        SELECT
            ae.id, ae.occurred_at, ae.actor_user_id, u.email, ae.team_id, t.name,
            ae.credential, ae.action, ae.outcome, ae.request_id, ae.client_ip, ae.details_json
        FROM audit_events ae
        LEFT JOIN users u ON u.id = ae.actor_user_id
        LEFT JOIN teams t ON t.id = ae.team_id
        {where_sql}
        ORDER BY ae.occurred_at DESC
        LIMIT ?
        """,
        [*params, safe_limit],
    ).fetchall()
    return [_audit_row_to_model(r) for r in rows]


def build_auth_attempt_buckets(
    conn: apsw.Connection,
    *,
    since: int,
    until: int,
    bucket_ms: int = 3_600_000,
    kind: str = "",
) -> list[AdminAuthAttemptSummaryBucket]:
    clauses = ["attempted_at >= ?", "attempted_at <= ?"]
    params: list[Any] = [since, until]
    if kind in ("setup", "sign_in", "mfa", "reset"):
        clauses.append("kind = ?")
        params.append(kind)
    rows = conn.execute(
        f"""
        SELECT
            (attempted_at / ?) * ? AS bucket_start,
            SUM(CASE WHEN succeeded = 1 THEN 1 ELSE 0 END) AS ok_cnt,
            SUM(CASE WHEN succeeded = 0 THEN 1 ELSE 0 END) AS fail_cnt
        FROM auth_attempts
        WHERE {' AND '.join(clauses)}
        GROUP BY bucket_start
        ORDER BY bucket_start ASC
        """,
        [bucket_ms, bucket_ms, *params],
    ).fetchall()
    by_bucket: dict[int, tuple[int, int]] = {
        int(r[0]): (int(r[1] or 0), int(r[2] or 0)) for r in rows
    }
    first_b = (since // bucket_ms) * bucket_ms
    last_b = (until // bucket_ms) * bucket_ms
    result: list[AdminAuthAttemptSummaryBucket] = []
    cur = first_b
    steps = 0
    while cur <= last_b and steps < 200:
        ok_cnt, fail_cnt = by_bucket.get(cur, (0, 0))
        result.append(
            AdminAuthAttemptSummaryBucket(
                bucket_start=cur, succeeded=ok_cnt, failed=fail_cnt
            )
        )
        cur += bucket_ms
        steps += 1
    return result


def list_auth_attempts_paginated(
    conn: apsw.Connection,
    *,
    page: int = 1,
    page_size: int = 25,
    q: str = "",
    kind: str = "",
    succeeded: bool | None = None,
    since: int | None = None,
    until: int | None = None,
) -> tuple[list[AdminAuthAttemptRow], int]:
    clauses: list[str] = []
    params: list[Any] = []
    if q.strip():
        like = f"%{q.strip()}%"
        clauses.append("(subject LIKE ? OR client_ip LIKE ?)")
        params.extend([like, like])
    if kind in ("setup", "sign_in", "mfa", "reset"):
        clauses.append("kind = ?")
        params.append(kind)
    if succeeded is not None:
        clauses.append("succeeded = ?")
        params.append(1 if succeeded else 0)
    if since is not None:
        clauses.append("attempted_at >= ?")
        params.append(since)
    if until is not None:
        clauses.append("attempted_at <= ?")
        params.append(until)
    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""

    count_row = conn.execute(
        f"SELECT COUNT(*) FROM auth_attempts {where_sql}", params
    ).fetchone()
    total = int(count_row[0]) if count_row else 0

    safe_size = max(1, min(page_size, MAX_PAGE_SIZE))
    offset = (max(1, page) - 1) * safe_size
    rows = conn.execute(
        f"""
        SELECT id, kind, subject, client_ip, succeeded, attempted_at
        FROM auth_attempts
        {where_sql}
        ORDER BY attempted_at DESC
        LIMIT ? OFFSET ?
        """,
        [*params, safe_size, offset],
    ).fetchall()
    return [
        AdminAuthAttemptRow(
            id=int(r[0]),
            kind=cast(AuthAttemptKind, str(r[1])),
            subject=str(r[2]),
            client_ip=str(r[3]),
            succeeded=bool(r[4]),
            attempted_at=int(r[5]),
        )
        for r in rows
    ], total


def get_overview_counts(conn: apsw.Connection) -> dict[str, int]:
    now = _now_ms()
    day_ago = now - 86_400_000

    def _int(sql: str, params: tuple[Any, ...] = ()) -> int:
        row = conn.execute(sql, params).fetchone()
        return int(row[0] or 0) if row else 0

    return {
        "total_users": _int("SELECT COUNT(*) FROM users"),
        "active_users": _int("SELECT COUNT(*) FROM users WHERE status = 'active'"),
        "disabled_users": _int("SELECT COUNT(*) FROM users WHERE status = 'disabled'"),
        "admin_users": _int(
            "SELECT COUNT(*) FROM users WHERE platform_role = 'admin' AND status = 'active'"
        ),
        "total_teams": _int("SELECT COUNT(*) FROM teams"),
        "active_teams": _int("SELECT COUNT(*) FROM teams WHERE status = 'active'"),
        "pending_join_requests": _int(
            "SELECT COUNT(*) FROM team_join_requests WHERE status = 'pending'"
        ),
        "active_sessions": _int(
            "SELECT COUNT(*) FROM sessions WHERE revoked_at IS NULL AND expires_at > ?",
            (now,),
        ),
        "active_tokens": _int(
            "SELECT COUNT(*) FROM access_tokens WHERE revoked_at IS NULL AND expires_at > ?",
            (now,),
        ),
        "failed_auth_24h": _int(
            "SELECT COUNT(*) FROM auth_attempts WHERE succeeded = 0 AND attempted_at >= ?",
            (day_ago,),
        ),
        "audit_events_24h": _int(
            "SELECT COUNT(*) FROM audit_events WHERE occurred_at >= ?",
            (day_ago,),
        ),
    }


def get_user_database_bytes(user_id: str) -> int:
    """Best-effort size sum of a user's personal SQLite workbook files if present."""
    from server.paths import get_data_dir

    user_dir = get_data_dir() / "users" / user_id
    if not user_dir.is_dir():
        return 0
    total = 0
    try:
        for entry in user_dir.rglob("*"):
            if entry.is_file():
                total += entry.stat().st_size
    except OSError:
        return total
    return total
