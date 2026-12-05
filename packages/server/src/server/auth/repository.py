import re
import time
from typing import Any, Literal, cast

import apsw

from server.auth.actor import Actor, PendingSession
from server.errors import TesterError


def normalize_email(email: str) -> str:
    cleaned = email.strip()
    if "@" not in cleaned:
        raise TesterError(
            "auth.invalid_request",
            "Enter a valid email address.",
            400,
            {"email": "Enter a valid email address."},
        )
    parts = cleaned.split("@")
    if len(parts) != 2:
        raise TesterError(
            "auth.invalid_request",
            "Enter a valid email address.",
            400,
            {"email": "Enter a valid email address."},
        )
    local, domain = parts[0], parts[1]
    if not local or not domain or "." not in domain or len(cleaned) > 254:
        raise TesterError(
            "auth.invalid_request",
            "Enter a valid email address.",
            400,
            {"email": "Enter a valid email address."},
        )
    return f"{local}@{domain.lower()}"


def normalize_name(name: str) -> str:
    cleaned = re.sub(r"\s+", " ", name.strip())
    if not (1 <= len(cleaned) <= 120) or any(ord(c) < 32 for c in cleaned):
        raise TesterError(
            "auth.invalid_request",
            "Enter your full name.",
            400,
            {"fullName": "Enter your full name."},
        )
    return cleaned


def get_installation(conn: apsw.Connection) -> tuple[int, int | None] | None:
    cursor = conn.cursor()
    cursor.execute("SELECT created_at, initialized_at FROM installation WHERE id = 1")
    row = cursor.fetchone()
    if not row:
        return None
    return (row[0], row[1])


def ensure_installation(conn: apsw.Connection) -> tuple[int, int | None]:
    row = get_installation(conn)
    if row:
        return row
    now = int(time.time() * 1000)
    cursor = conn.cursor()
    cursor.execute(
        "INSERT INTO installation (id, created_at, initialized_at) VALUES (1, ?, NULL)",
        (now,),
    )
    return (now, None)


def get_session_by_hash(
    conn: apsw.Connection, token_hash: str
) -> dict[str, Any] | None:
    cursor = conn.cursor()
    cursor.execute(
        """
        SELECT id, stage, user_id, team_id, mfa_failures, expires_at, revoked_at, last_seen_at
        FROM sessions WHERE token_hash = ?
        """,
        (token_hash,),
    )
    row = cursor.fetchone()
    if not row:
        return None
    now = int(time.time() * 1000)
    expires_at = row[5]
    revoked_at = row[6]
    if revoked_at is not None or now > expires_at:
        return None
    return {
        "id": row[0],
        "stage": row[1],
        "user_id": row[2],
        "team_id": row[3],
        "mfa_failures": row[4],
        "expires_at": expires_at,
        "revoked_at": revoked_at,
        "last_seen_at": row[7],
    }


def update_session_last_seen(
    conn: apsw.Connection, session_id: str, last_seen: int
) -> None:
    now = int(time.time() * 1000)
    if now - last_seen > 5 * 60 * 1000:  # 5 minutes
        conn.cursor().execute(
            "UPDATE sessions SET last_seen_at = ? WHERE id = ?", (now, session_id)
        )


def update_access_token_last_used(conn: apsw.Connection, token_id: str) -> None:
    now = int(time.time() * 1000)
    cutoff = now - 5 * 60 * 1000
    conn.cursor().execute(
        """
        UPDATE access_tokens
        SET last_used_at = ?
        WHERE id = ? AND (last_used_at IS NULL OR last_used_at < ?)
        """,
        (now, token_id, cutoff),
    )


def get_user_by_id(conn: apsw.Connection, user_id: str) -> dict[str, Any] | None:
    cursor = conn.cursor()
    cursor.execute(
        "SELECT id, email, full_name, platform_role, status FROM users WHERE id = ?",
        (user_id,),
    )
    row = cursor.fetchone()
    if not row:
        return None
    return {
        "id": row[0],
        "email": row[1],
        "full_name": row[2],
        "platform_role": row[3],
        "status": row[4],
    }


def get_user_by_email(conn: apsw.Connection, email: str) -> dict[str, Any] | None:
    cursor = conn.cursor()
    cursor.execute(
        "SELECT id, email, full_name, platform_role, status FROM users WHERE email = ? COLLATE NOCASE",
        (email,),
    )
    row = cursor.fetchone()
    if not row:
        return None
    return {
        "id": row[0],
        "email": row[1],
        "full_name": row[2],
        "platform_role": row[3],
        "status": row[4],
    }


def get_team_by_id(conn: apsw.Connection, team_id: str) -> dict[str, Any] | None:
    cursor = conn.cursor()
    cursor.execute(
        "SELECT id, name, description, status FROM teams WHERE id = ?", (team_id,)
    )
    row = cursor.fetchone()
    if not row:
        return None
    return {"id": row[0], "name": row[1], "description": row[2], "status": row[3]}


def get_user_team_membership(
    conn: apsw.Connection, user_id: str, team_id: str
) -> Literal["owner", "editor", "member"] | None:
    cursor = conn.cursor()
    cursor.execute(
        "SELECT role FROM team_members WHERE user_id = ? AND team_id = ? AND status = 'active'",
        (user_id, team_id),
    )
    row = cursor.fetchone()
    if not row or row[0] not in ("owner", "editor", "member"):
        return None
    return cast(Literal["owner", "editor", "member"], row[0])


def get_user_teams(conn: apsw.Connection, user_id: str) -> list[dict[str, Any]]:
    cursor = conn.cursor()
    cursor.execute(
        """
        SELECT t.id, t.name, t.description, tm.role
        FROM teams t
        JOIN team_members tm ON tm.team_id = t.id
        WHERE tm.user_id = ? AND tm.status = 'active' AND t.status = 'active'
        ORDER BY t.name ASC
        """,
        (user_id,),
    )
    return [
        {"id": r[0], "name": r[1], "description": r[2], "role": r[3]}
        for r in cursor.fetchall()
    ]


def resolve_actor_from_session(
    conn: apsw.Connection, session_data: dict[str, Any]
) -> Actor | PendingSession:
    stage = session_data["stage"]
    if stage in ("setup", "mfa"):
        return PendingSession(
            session_id=session_data["id"],
            stage=stage,
            user_id=session_data["user_id"],
            team_id=session_data["team_id"],
            mfa_failures=session_data["mfa_failures"],
        )

    user_id = session_data["user_id"]
    user = get_user_by_id(conn, user_id)
    if not user or user["status"] != "active":
        raise TesterError("auth.unauthenticated", "User is not active.", 401)

    team_id = session_data["team_id"]
    team_role = None
    if team_id:
        team_role = get_user_team_membership(conn, user_id, team_id)
        if not team_role:
            team_id = None

    return Actor(
        user_id=user["id"],
        email=user["email"],
        full_name=user["full_name"],
        platform_role=user["platform_role"],
        team_id=team_id,
        team_role=team_role,
        credential="session",
        credential_id=session_data["id"],
        scopes=frozenset({"auth.me"}),
    )


def resolve_actor_from_access_token(conn: apsw.Connection, token_hash: str) -> Actor:
    cursor = conn.cursor()
    cursor.execute(
        """
        SELECT a.id, a.user_id, a.team_id, a.scopes, a.expires_at, a.revoked_at,
               u.email, u.full_name, u.platform_role, u.status as user_status,
               tm.role as team_role
        FROM access_tokens a
        JOIN users u ON u.id = a.user_id
        JOIN teams t ON t.id = a.team_id AND t.status = 'active'
        JOIN team_members tm
          ON tm.team_id = a.team_id
         AND tm.user_id = a.user_id
         AND tm.status = 'active'
        WHERE a.token_hash = ?
        """,
        (token_hash,),
    )
    row = cursor.fetchone()
    if not row:
        raise TesterError("auth.invalid_credentials", "Invalid access token.", 401)

    now = int(time.time() * 1000)
    (
        a_id,
        u_id,
        t_id,
        scopes_str,
        exp_at,
        rev_at,
        email,
        full_name,
        p_role,
        u_status,
        team_role,
    ) = row
    if rev_at is not None or now > exp_at or u_status != "active":
        raise TesterError(
            "auth.invalid_credentials",
            "Access token is revoked, expired, or invalid.",
            401,
        )

    return Actor(
        user_id=u_id,
        email=email,
        full_name=full_name,
        platform_role=p_role,
        team_id=t_id,
        team_role=team_role,
        credential="access_token",
        credential_id=a_id,
        scopes=frozenset(scopes_str.split()),
    )


def get_available_teams_for_user(
    conn: apsw.Connection,
    user_id: str,
    search_query: str = "",
    user_email: str = "",
) -> list[dict[str, Any]]:
    cursor = conn.cursor()
    query = """
        SELECT t.id, t.name, t.description, u.full_name as owner_name,
               jr.status as req_status, jr.id as req_id,
               COALESCE(t.join_policy, 'request') as policy,
               COALESCE(t.allowed_domains, '') as domains
        FROM teams t
        LEFT JOIN users u ON u.id = t.created_by
        LEFT JOIN team_join_requests jr
          ON jr.team_id = t.id
         AND jr.user_id = ?
         AND jr.status IN ('pending', 'approved', 'rejected')
        WHERE t.status = 'active'
          AND (t.join_policy IS NULL OR t.join_policy != 'invite_only')
          AND t.id NOT IN (
              SELECT tm.team_id FROM team_members tm WHERE tm.user_id = ? AND tm.status = 'active'
          )
    """
    params: list[Any] = [user_id, user_id]
    if search_query.strip():
        query += " AND (t.name LIKE ? OR t.description LIKE ?)"
        pattern = f"%{search_query.strip()}%"
        params.extend([pattern, pattern])

    query += " ORDER BY t.name ASC"
    cursor.execute(query, tuple(params))

    user_domain = user_email.split("@")[1].lower() if "@" in user_email else ""

    results: list[dict[str, Any]] = []
    for row in cursor.fetchall():
        policy = row[6] or "request"
        allowed_domains_str = str(row[7] or "")
        allowed_list = [
            d.strip().lower() for d in allowed_domains_str.split(",") if d.strip()
        ]

        can_direct = False
        if policy == "open" and (not allowed_list or user_domain in allowed_list):
            can_direct = True

        results.append(
            {
                "id": row[0],
                "name": row[1],
                "description": row[2] or "",
                "owner_name": row[3] or "Administrator",
                "request_status": row[4] or "none",
                "request_id": row[5],
                "join_policy": policy,
                "allowed_domains": allowed_domains_str,
                "can_direct_join": can_direct,
            }
        )
    return results


def get_team_join_requests_from_db(
    conn: apsw.Connection, team_id: str | None = None
) -> list[dict[str, Any]]:
    cursor = conn.cursor()
    if team_id:
        cursor.execute(
            """
            SELECT jr.id, jr.team_id, t.name as team_name, jr.user_id,
                   u.full_name, u.email, jr.status, jr.message, jr.role,
                   jr.created_at, jr.reviewed_at
            FROM team_join_requests jr
            JOIN teams t ON t.id = jr.team_id
            JOIN users u ON u.id = jr.user_id
            WHERE jr.team_id = ?
            ORDER BY jr.created_at DESC
            """,
            (team_id,),
        )
    else:
        cursor.execute(
            """
            SELECT jr.id, jr.team_id, t.name as team_name, jr.user_id,
                   u.full_name, u.email, jr.status, jr.message, jr.role,
                   jr.created_at, jr.reviewed_at
            FROM team_join_requests jr
            JOIN teams t ON t.id = jr.team_id
            JOIN users u ON u.id = jr.user_id
            ORDER BY jr.created_at DESC
            """
        )
    results: list[dict[str, Any]] = []
    for row in cursor.fetchall():
        results.append(
            {
                "id": row[0],
                "team_id": row[1],
                "team_name": row[2],
                "user_id": row[3],
                "user_name": row[4],
                "user_email": row[5],
                "status": row[6],
                "message": row[7],
                "role": row[8],
                "created_at": row[9],
                "reviewed_at": row[10],
            }
        )
    return results


def get_user_join_requests_from_db(
    conn: apsw.Connection, user_id: str
) -> list[dict[str, Any]]:
    cursor = conn.cursor()
    cursor.execute(
        """
        SELECT jr.id, jr.team_id, t.name as team_name, jr.user_id,
               u.full_name, u.email, jr.status, jr.message, jr.role,
               jr.created_at, jr.reviewed_at
        FROM team_join_requests jr
        JOIN teams t ON t.id = jr.team_id
        JOIN users u ON u.id = jr.user_id
        WHERE jr.user_id = ?
        ORDER BY jr.created_at DESC
        """,
        (user_id,),
    )
    results: list[dict[str, Any]] = []
    for row in cursor.fetchall():
        results.append(
            {
                "id": row[0],
                "team_id": row[1],
                "team_name": row[2],
                "user_id": row[3],
                "user_name": row[4],
                "user_email": row[5],
                "status": row[6],
                "message": row[7],
                "role": row[8],
                "created_at": row[9],
                "reviewed_at": row[10],
            }
        )
    return results


def get_platform_settings_from_db(conn: apsw.Connection) -> dict[str, str]:
    cursor = conn.cursor()
    try:
        cursor.execute("SELECT key, value FROM platform_settings")
        return {str(r[0]): str(r[1]) for r in cursor.fetchall()}
    except apsw.SQLError:
        return {}


def update_platform_setting_in_db(
    conn: apsw.Connection, key: str, value: str, now: int
) -> None:
    cursor = conn.cursor()
    cursor.execute(
        """
        INSERT INTO platform_settings (key, value, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
        """,
        (key, value, now),
    )


def parse_platform_settings(raw: dict[str, str]) -> Any:
    from server.auth.schemas import PlatformPolicySettings

    landing = raw.get("default_landing_page", "account")
    default_landing: Literal["account", "workbook", "teams"] = (
        landing if landing in ("account", "workbook", "teams") else "account"
    )
    raw_quota = raw.get("max_user_database_size_mb")
    max_user_quota: int | None = None
    if raw_quota is not None and raw_quota.strip():
        try:
            val = int(raw_quota.strip())
            if val > 0:
                max_user_quota = val
        except ValueError:
            pass

    from server.config import normalize_totp_mode

    raw_totp = raw.get("totp_mode")
    totp_mode = normalize_totp_mode(raw_totp) if raw_totp else "all"

    return PlatformPolicySettings(
        allow_personal_workbook=raw.get("allow_personal_workbook", "true").lower()
        == "true",
        allow_create_team=raw.get("allow_create_team", "false").lower() == "true",
        default_landing_page=default_landing,
        allow_api_proxy_private_networks=raw.get(
            "allow_api_proxy_private_networks", "false"
        ).lower()
        == "true",
        max_user_database_size_mb=max_user_quota,
        totp_mode=totp_mode,
        allow_custom_tool_mcp=raw.get("allow_custom_tool_mcp", "true").lower()
        == "true",
    )
