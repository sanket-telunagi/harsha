from typing import Any, cast

import apsw
import msgspec

from server.api_studio.schemas import TeamAccess

_COLUMNS = """
    w.id, w.owner_user_id, o.full_name, w.team_id, w.team_access, w.name,
    w.content_encrypted, w.key_version, w.revision, w.size_bytes, w.document_count,
    w.created_at, w.updated_at, u.full_name
"""
_FROM = """
    FROM api_workspaces w
    JOIN users o ON o.id = w.owner_user_id
    LEFT JOIN users u ON u.id = w.updated_by
"""


class WorkspaceRow(msgspec.Struct, frozen=True, kw_only=True):
    id: str
    owner_user_id: str
    owner_name: str
    team_id: str | None
    team_access: TeamAccess
    name: str
    content_encrypted: bytes
    key_version: int
    revision: int
    size_bytes: int
    document_count: int
    created_at: int
    updated_at: int
    updated_by_name: str | None


def _row(raw: Any) -> WorkspaceRow:
    return WorkspaceRow(
        id=str(raw[0]),
        owner_user_id=str(raw[1]),
        owner_name=str(raw[2]),
        team_id=cast(str | None, raw[3]),
        team_access=cast(TeamAccess, raw[4]),
        name=str(raw[5]),
        content_encrypted=bytes(raw[6]),
        key_version=int(raw[7]),
        revision=int(raw[8]),
        size_bytes=int(raw[9]),
        document_count=int(raw[10]),
        created_at=int(raw[11]),
        updated_at=int(raw[12]),
        updated_by_name=cast(str | None, raw[13]),
    )


def list_visible_workspaces(
    conn: apsw.Connection, user_id: str, team_id: str | None
) -> list[WorkspaceRow]:
    rows = conn.cursor().execute(
        f"""
        SELECT {_COLUMNS} {_FROM}
        WHERE w.owner_user_id = ?
           OR (? IS NOT NULL AND w.team_id = ? AND w.team_access <> 'none')
        ORDER BY w.updated_at DESC
        """,
        (user_id, team_id, team_id),
    )
    return [_row(raw) for raw in rows.fetchall()]


def get_workspace(conn: apsw.Connection, workspace_id: str) -> WorkspaceRow | None:
    raw = (
        conn.cursor()
        .execute(f"SELECT {_COLUMNS} {_FROM} WHERE w.id = ?", (workspace_id,))
        .fetchone()
    )
    return _row(raw) if raw else None


class WorkspaceAcl(msgspec.Struct, frozen=True, kw_only=True):
    id: str
    owner_user_id: str
    team_id: str | None
    team_access: TeamAccess


def get_workspace_acl(conn: apsw.Connection, workspace_id: str) -> WorkspaceAcl | None:
    raw = (
        conn.cursor()
        .execute(
            "SELECT id, owner_user_id, team_id, team_access FROM api_workspaces WHERE id = ?",
            (workspace_id,),
        )
        .fetchone()
    )
    if raw is None:
        return None
    return WorkspaceAcl(
        id=str(raw[0]),
        owner_user_id=str(raw[1]),
        team_id=cast(str | None, raw[2]),
        team_access=cast(TeamAccess, raw[3]),
    )


def insert_workspace(
    conn: apsw.Connection,
    *,
    workspace_id: str,
    owner_user_id: str,
    team_id: str | None,
    name: str,
    content_encrypted: bytes,
    key_version: int,
    size_bytes: int,
    document_count: int,
    now_ms: int,
) -> None:
    conn.cursor().execute(
        """
        INSERT INTO api_workspaces (
            id, owner_user_id, team_id, team_access, name, content_encrypted,
            key_version, revision, size_bytes, document_count, created_at,
            updated_at, updated_by
        ) VALUES (?, ?, ?, 'none', ?, ?, ?, 1, ?, ?, ?, ?, ?)
        """,
        (
            workspace_id,
            owner_user_id,
            team_id,
            name,
            content_encrypted,
            key_version,
            size_bytes,
            document_count,
            now_ms,
            now_ms,
            owner_user_id,
        ),
    )


def update_workspace_content(
    conn: apsw.Connection,
    *,
    workspace_id: str,
    expected_revision: int,
    name: str,
    content_encrypted: bytes,
    key_version: int,
    size_bytes: int,
    document_count: int,
    updated_by: str,
    now_ms: int,
) -> bool:
    cursor = conn.cursor()
    cursor.execute(
        """
        UPDATE api_workspaces
        SET name = ?, content_encrypted = ?, key_version = ?, size_bytes = ?,
            document_count = ?, revision = revision + 1, updated_at = ?, updated_by = ?
        WHERE id = ? AND revision = ?
        """,
        (
            name,
            content_encrypted,
            key_version,
            size_bytes,
            document_count,
            now_ms,
            updated_by,
            workspace_id,
            expected_revision,
        ),
    )
    return conn.changes() > 0


def update_workspace_sharing(
    conn: apsw.Connection,
    *,
    workspace_id: str,
    team_id: str | None,
    team_access: TeamAccess,
    now_ms: int,
) -> None:
    conn.cursor().execute(
        "UPDATE api_workspaces SET team_id = ?, team_access = ?, updated_at = ? WHERE id = ?",
        (team_id, team_access, now_ms, workspace_id),
    )


def delete_workspace(conn: apsw.Connection, workspace_id: str) -> bool:
    conn.cursor().execute("DELETE FROM api_workspaces WHERE id = ?", (workspace_id,))
    return conn.changes() > 0


def get_secrets(
    conn: apsw.Connection, workspace_id: str, user_id: str
) -> tuple[bytes, int] | None:
    raw = (
        conn.cursor()
        .execute(
            "SELECT secrets_encrypted, key_version FROM api_workspace_secrets "
            "WHERE workspace_id = ? AND user_id = ?",
            (workspace_id, user_id),
        )
        .fetchone()
    )
    return (bytes(raw[0]), int(raw[1])) if raw else None


def upsert_secrets(
    conn: apsw.Connection,
    *,
    workspace_id: str,
    user_id: str,
    secrets_encrypted: bytes,
    key_version: int,
    now_ms: int,
) -> None:
    conn.cursor().execute(
        """
        INSERT INTO api_workspace_secrets (
            workspace_id, user_id, secrets_encrypted, key_version, updated_at
        ) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (workspace_id, user_id) DO UPDATE SET
            secrets_encrypted = excluded.secrets_encrypted,
            key_version = excluded.key_version,
            updated_at = excluded.updated_at
        """,
        (workspace_id, user_id, secrets_encrypted, key_version, now_ms),
    )
