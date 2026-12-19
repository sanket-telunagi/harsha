from typing import Any, Literal, cast

import apsw
import msgspec

Access = Literal["read", "write"]
ACCESS_RANK: dict[str, int] = {"none": 0, "read": 1, "write": 2}


class TunnelRow(msgspec.Struct, frozen=True, kw_only=True):
    id: str
    owner_team_id: str | None
    owner_team_name: str | None
    owner_team_status: str | None
    name: str
    description: str
    enabled: bool
    keep_warm: bool
    max_connections: int
    max_channels: int
    created_by: str
    created_at: int
    updated_at: int


class HopRow(msgspec.Struct, frozen=True, kw_only=True):
    tunnel_id: str
    position: int
    host: str
    port: int
    username: str
    auth_method: str
    secret_encrypted: bytes
    key_version: int
    public_key_sha256: str | None
    host_key_policy: str
    host_key: str
    host_key_approved_by: str
    host_key_approved_at: int
    rotated_at: int


class TargetRow(msgspec.Struct, frozen=True, kw_only=True):
    id: str
    tunnel_id: str
    tunnel_name: str
    tunnel_enabled: bool
    owner_team_id: str | None
    owner_team_status: str | None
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
    allow_expose_local: bool
    max_connections: int
    enabled: bool
    created_at: int
    updated_at: int

    @property
    def usable(self) -> bool:
        return (
            self.enabled
            and self.tunnel_enabled
            and (self.owner_team_id is None or self.owner_team_status == "active")
        )


_TUNNEL_COLUMNS = """
  t.id, t.owner_team_id, tm.name, tm.status, t.name, t.description, t.enabled,
  t.keep_warm, t.max_connections, t.max_channels, t.created_by, t.created_at,
  t.updated_at
"""

_TARGET_COLUMNS = """
  g.id, g.tunnel_id, t.name, t.enabled, t.owner_team_id, tm.status, g.name,
  g.description, g.environment, g.protocol, g.target_host, g.target_port,
  g.database_name, g.tls_mode, g.tls_server_name, g.request_policy,
  g.auto_access, g.allow_bastion_loopback, g.allow_expose_local,
  g.max_connections, g.enabled, g.created_at, g.updated_at
"""

_TARGET_FROM = """
  FROM tunnel_targets g
  JOIN tunnels t ON t.id = g.tunnel_id AND t.deleted_at IS NULL
  LEFT JOIN teams tm ON tm.id = t.owner_team_id
"""


def _tunnel(row: Any) -> TunnelRow:
    return TunnelRow(
        id=row[0],
        owner_team_id=row[1],
        owner_team_name=row[2],
        owner_team_status=row[3],
        name=row[4],
        description=row[5],
        enabled=bool(row[6]),
        keep_warm=bool(row[7]),
        max_connections=row[8],
        max_channels=row[9],
        created_by=row[10],
        created_at=row[11],
        updated_at=row[12],
    )


def _target(row: Any) -> TargetRow:
    return TargetRow(
        id=row[0],
        tunnel_id=row[1],
        tunnel_name=row[2],
        tunnel_enabled=bool(row[3]),
        owner_team_id=row[4],
        owner_team_status=row[5],
        name=row[6],
        description=row[7],
        environment=row[8],
        protocol=row[9],
        target_host=row[10],
        target_port=row[11],
        database_name=row[12],
        tls_mode=row[13],
        tls_server_name=row[14],
        request_policy=row[15],
        auto_access=row[16],
        allow_bastion_loopback=bool(row[17]),
        allow_expose_local=bool(row[18]),
        max_connections=row[19],
        enabled=bool(row[20]),
        created_at=row[21],
        updated_at=row[22],
    )


def get_tunnel(conn: apsw.Connection, tunnel_id: str) -> TunnelRow | None:
    row = (
        conn.cursor()
        .execute(
            f"""
            SELECT {_TUNNEL_COLUMNS}
            FROM tunnels t LEFT JOIN teams tm ON tm.id = t.owner_team_id
            WHERE t.id = ? AND t.deleted_at IS NULL
            """,
            (tunnel_id,),
        )
        .fetchone()
    )
    return _tunnel(row) if row else None


def list_tunnels(
    conn: apsw.Connection,
    *,
    owner_team_ids: list[str] | None,
    user_id: str | None = None,
) -> list[TunnelRow]:
    """All tunnels when owner_team_ids is None, else tunnels owned by those teams or created by user."""
    sql = f"""
        SELECT {_TUNNEL_COLUMNS}
        FROM tunnels t LEFT JOIN teams tm ON tm.id = t.owner_team_id
        WHERE t.deleted_at IS NULL
    """
    params: list[Any] = []
    if owner_team_ids is not None:
        clauses = []
        if owner_team_ids:
            clauses.append(
                f"t.owner_team_id IN ({','.join('?' for _ in owner_team_ids)})"
            )
            params.extend(owner_team_ids)
        if user_id:
            clauses.append("(t.owner_team_id IS NULL AND t.created_by = ?)")
            params.append(user_id)
        if not clauses:
            return []
        sql += f" AND ({' OR '.join(clauses)})"
    sql += " ORDER BY t.name COLLATE NOCASE"
    return [_tunnel(row) for row in conn.cursor().execute(sql, params)]


def list_keep_warm_tunnel_ids(conn: apsw.Connection) -> list[str]:
    return [
        row[0]
        for row in conn.cursor().execute(
            """
            SELECT t.id FROM tunnels t LEFT JOIN teams tm ON tm.id = t.owner_team_id
            WHERE t.deleted_at IS NULL AND t.enabled = 1 AND t.keep_warm = 1
              AND (t.owner_team_id IS NULL OR tm.status = 'active')
            """
        )
    ]


def get_hops(conn: apsw.Connection, tunnel_id: str) -> list[HopRow]:
    return [
        HopRow(
            tunnel_id=row[0],
            position=row[1],
            host=row[2],
            port=row[3],
            username=row[4],
            auth_method=row[5],
            secret_encrypted=bytes(row[6]),
            key_version=row[7],
            public_key_sha256=row[8],
            host_key_policy=row[9],
            host_key=row[10],
            host_key_approved_by=row[11],
            host_key_approved_at=row[12],
            rotated_at=row[13],
        )
        for row in conn.cursor().execute(
            """
            SELECT tunnel_id, position, host, port, username, auth_method,
                   secret_encrypted, key_version, public_key_sha256,
                   host_key_policy, host_key, host_key_approved_by,
                   host_key_approved_at, rotated_at
            FROM tunnel_hops WHERE tunnel_id = ? ORDER BY position
            """,
            (tunnel_id,),
        )
    ]


def get_target(conn: apsw.Connection, target_id: str) -> TargetRow | None:
    row = (
        conn.cursor()
        .execute(
            f"SELECT {_TARGET_COLUMNS} {_TARGET_FROM} WHERE g.id = ? AND g.deleted_at IS NULL",
            (target_id,),
        )
        .fetchone()
    )
    return _target(row) if row else None


def list_targets_for_tunnel(conn: apsw.Connection, tunnel_id: str) -> list[TargetRow]:
    return [
        _target(row)
        for row in conn.cursor().execute(
            f"""
            SELECT {_TARGET_COLUMNS} {_TARGET_FROM}
            WHERE g.tunnel_id = ? AND g.deleted_at IS NULL
            ORDER BY g.name COLLATE NOCASE
            """,
            (tunnel_id,),
        )
    ]


def list_all_targets(conn: apsw.Connection) -> list[TargetRow]:
    return [
        _target(row)
        for row in conn.cursor().execute(
            f"""
            SELECT {_TARGET_COLUMNS} {_TARGET_FROM}
            WHERE g.deleted_at IS NULL
            ORDER BY t.name COLLATE NOCASE, g.name COLLATE NOCASE
            """
        )
    ]


def target_credentials(
    conn: apsw.Connection, target_id: str
) -> dict[str, dict[str, Any]]:
    return {
        row[0]: {
            "username": row[1],
            "secret_encrypted": bytes(row[2]),
            "key_version": row[3],
            "rotated_at": row[4],
        }
        for row in conn.cursor().execute(
            """
            SELECT access, username, secret_encrypted, key_version, rotated_at
            FROM tunnel_target_credentials WHERE target_id = ?
            """,
            (target_id,),
        )
    }


def available_access(protocol: str, credential_levels: set[str]) -> list[Access]:
    if protocol in ("postgres", "mysql", "mariadb", "oracle", "mssql"):
        levels: tuple[Access, ...] = ("read", "write")
        matched: list[Access] = [
            level for level in levels if level in credential_levels
        ]
        if matched:
            return matched
        # When no specific credentials are vaulted on this database target, allow
        # direct TCP forwarding with read/write access so client-provided credentials authenticate
        all_levels: list[Access] = ["read", "write"]
        return all_levels
    if protocol == "tcp":
        write_level: list[Access] = ["write"]
        return write_level
    default_levels: list[Access] = ["read", "write"]
    return default_levels


def team_membership_role(
    conn: apsw.Connection, user_id: str, team_id: str
) -> str | None:
    row = (
        conn.cursor()
        .execute(
            """
            SELECT tm.role FROM team_members tm JOIN teams t ON t.id = tm.team_id
            WHERE tm.user_id = ? AND tm.team_id = ? AND tm.status = 'active'
              AND t.status = 'active'
            """,
            (user_id, team_id),
        )
        .fetchone()
    )
    return cast(str, row[0]) if row else None


def owned_team_ids(conn: apsw.Connection, user_id: str) -> list[str]:
    return [
        row[0]
        for row in conn.cursor().execute(
            """
            SELECT tm.team_id FROM team_members tm JOIN teams t ON t.id = tm.team_id
            WHERE tm.user_id = ? AND tm.role = 'owner' AND tm.status = 'active'
              AND t.status = 'active'
            """,
            (user_id,),
        )
    ]


def member_team_ids(conn: apsw.Connection, user_id: str) -> list[str]:
    return [
        row[0]
        for row in conn.cursor().execute(
            """
            SELECT tm.team_id FROM team_members tm JOIN teams t ON t.id = tm.team_id
            WHERE tm.user_id = ? AND tm.status = 'active' AND t.status = 'active'
            """,
            (user_id,),
        )
    ]


def user_grant(
    conn: apsw.Connection, target_id: str, user_id: str, now: int
) -> tuple[str, int | None] | None:
    row = (
        conn.cursor()
        .execute(
            """
            SELECT access, expires_at FROM tunnel_target_user_grants
            WHERE target_id = ? AND user_id = ? AND (expires_at IS NULL OR expires_at > ?)
            """,
            (target_id, user_id, now),
        )
        .fetchone()
    )
    return (cast(str, row[0]), cast(int | None, row[1])) if row else None


def team_share(
    conn: apsw.Connection, target_id: str, team_id: str, now: int
) -> tuple[str, int | None] | None:
    row = (
        conn.cursor()
        .execute(
            """
            SELECT access, expires_at FROM tunnel_target_shares
            WHERE target_id = ? AND team_id = ? AND (expires_at IS NULL OR expires_at > ?)
            """,
            (target_id, team_id, now),
        )
        .fetchone()
    )
    return (cast(str, row[0]), cast(int | None, row[1])) if row else None


_REQUEST_COLUMNS = """
  r.id, r.target_id, g.name, g.environment, t.name, r.user_id, u.full_name,
  u.email, r.access, r.duration_seconds, r.reason, r.status, r.granted_access,
  r.granted_expires_at, r.review_note, r.created_at, r.pending_until,
  r.reviewed_at, rv.full_name, t.owner_team_id
"""

_REQUEST_FROM = """
  FROM tunnel_access_requests r
  JOIN tunnel_targets g ON g.id = r.target_id
  JOIN tunnels t ON t.id = g.tunnel_id
  JOIN users u ON u.id = r.user_id
  LEFT JOIN users rv ON rv.id = r.reviewed_by
"""


def _request(row: Any) -> dict[str, Any]:
    return {
        "id": row[0],
        "target_id": row[1],
        "target_name": row[2],
        "environment": row[3],
        "tunnel_name": row[4],
        "user_id": row[5],
        "user_name": row[6],
        "user_email": row[7],
        "access": row[8],
        "duration_seconds": row[9],
        "reason": row[10],
        "status": row[11],
        "granted_access": row[12],
        "granted_expires_at": row[13],
        "review_note": row[14],
        "created_at": row[15],
        "pending_until": row[16],
        "reviewed_at": row[17],
        "reviewer_name": row[18],
        "owner_team_id": row[19],
    }


def get_access_request(conn: apsw.Connection, request_id: str) -> dict[str, Any] | None:
    row = (
        conn.cursor()
        .execute(
            f"SELECT {_REQUEST_COLUMNS} {_REQUEST_FROM} WHERE r.id = ?", (request_id,)
        )
        .fetchone()
    )
    return _request(row) if row else None


def list_user_requests(conn: apsw.Connection, user_id: str) -> list[dict[str, Any]]:
    return [
        _request(row)
        for row in conn.cursor().execute(
            f"""
            SELECT {_REQUEST_COLUMNS} {_REQUEST_FROM}
            WHERE r.user_id = ? AND g.deleted_at IS NULL
            ORDER BY r.created_at DESC LIMIT 100
            """,
            (user_id,),
        )
    ]


def pending_request_for(
    conn: apsw.Connection, target_id: str, user_id: str, now: int
) -> dict[str, Any] | None:
    row = (
        conn.cursor()
        .execute(
            f"""
            SELECT {_REQUEST_COLUMNS} {_REQUEST_FROM}
            WHERE r.target_id = ? AND r.user_id = ? AND r.status = 'pending'
              AND r.pending_until > ?
            """,
            (target_id, user_id, now),
        )
        .fetchone()
    )
    return _request(row) if row else None


def list_reviewable_requests(
    conn: apsw.Connection,
    *,
    status: str,
    owner_team_ids: list[str] | None,
    now: int,
) -> list[dict[str, Any]]:
    """Every request when owner_team_ids is None, else requests for those teams' tunnels."""
    sql = f"""
        SELECT {_REQUEST_COLUMNS} {_REQUEST_FROM}
        WHERE g.deleted_at IS NULL AND t.deleted_at IS NULL AND r.status = ?
    """
    params: list[Any] = [status]
    if status == "pending":
        sql += " AND r.pending_until > ?"
        params.append(now)
    if owner_team_ids is not None:
        if not owner_team_ids:
            return []
        sql += f" AND t.owner_team_id IN ({','.join('?' for _ in owner_team_ids)})"
        params.extend(owner_team_ids)
    sql += " ORDER BY r.created_at ASC LIMIT 200"
    return [_request(row) for row in conn.cursor().execute(sql, params)]


def list_shares(conn: apsw.Connection, target_id: str) -> list[dict[str, Any]]:
    return [
        {
            "team_id": row[0],
            "team_name": row[1],
            "access": row[2],
            "expires_at": row[3],
            "granted_by_name": row[4],
            "created_at": row[5],
        }
        for row in conn.cursor().execute(
            """
            SELECT s.team_id, tm.name, s.access, s.expires_at, u.full_name, s.created_at
            FROM tunnel_target_shares s
            JOIN teams tm ON tm.id = s.team_id
            JOIN users u ON u.id = s.granted_by
            WHERE s.target_id = ?
            ORDER BY tm.name COLLATE NOCASE
            """,
            (target_id,),
        )
    ]


def list_user_grants(conn: apsw.Connection, target_id: str) -> list[dict[str, Any]]:
    return [
        {
            "user_id": row[0],
            "user_name": row[1],
            "user_email": row[2],
            "access": row[3],
            "source": row[4],
            "expires_at": row[5],
            "granted_by_name": row[6],
            "created_at": row[7],
        }
        for row in conn.cursor().execute(
            """
            SELECT g.user_id, u.full_name, u.email, g.access, g.source, g.expires_at,
                   gb.full_name, g.created_at
            FROM tunnel_target_user_grants g
            JOIN users u ON u.id = g.user_id
            JOIN users gb ON gb.id = g.granted_by
            WHERE g.target_id = ?
            ORDER BY u.full_name COLLATE NOCASE
            """,
            (target_id,),
        )
    ]


def approver_emails(conn: apsw.Connection, owner_team_id: str | None) -> list[str]:
    emails = {
        row[0]
        for row in conn.cursor().execute(
            "SELECT email FROM users WHERE platform_role = 'admin' AND status = 'active'"
        )
    }
    if owner_team_id is not None:
        emails.update(
            row[0]
            for row in conn.cursor().execute(
                """
                SELECT u.email FROM users u JOIN team_members tm ON tm.user_id = u.id
                WHERE tm.team_id = ? AND tm.role = 'owner' AND tm.status = 'active'
                  AND u.status = 'active'
                """,
                (owner_team_id,),
            )
        )
    return sorted(emails)
