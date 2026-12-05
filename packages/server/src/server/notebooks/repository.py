from __future__ import annotations

import json
from typing import Any, cast

import apsw
import msgspec

from server.auth.actor import Actor
from server.notebooks.schemas import (
    NotebookEffectivePermission,
    NotebookMode,
    NotebookSharePermission,
    NotebookShareView,
    NotebookTeamAccess,
    NotebookVisibility,
    ShareableUserView,
)


class NotebookRow(msgspec.Struct, frozen=True, kw_only=True):
    id: str
    owner_user_id: str
    owner_name: str
    owner_email: str
    team_id: str | None
    team_name: str | None
    title: str
    description: str
    visibility: NotebookVisibility
    team_access: NotebookTeamAccess
    default_mode: NotebookMode
    pinned_connection_ids: list[str]
    tags: list[str]
    created_at: int
    updated_at: int
    last_opened_at: int | None
    direct_share_permission: NotebookSharePermission | None = None
    share_count: int = 0


def _decode_str_list(raw: str | None) -> list[str]:
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, list):
            return [
                str(item) for item in parsed if isinstance(item, str) and item.strip()
            ]
    except Exception:
        pass
    return []


def _notebook_row(raw: Any) -> NotebookRow:
    return NotebookRow(
        id=str(raw[0]),
        owner_user_id=str(raw[1]),
        owner_name=str(raw[2] or ""),
        owner_email=str(raw[3] or ""),
        team_id=cast(str | None, raw[4]),
        team_name=cast(str | None, raw[5]),
        title=str(raw[6]),
        description=str(raw[7] or ""),
        visibility=cast(NotebookVisibility, raw[8] or "private"),
        team_access=cast(NotebookTeamAccess, raw[9] or "none"),
        default_mode=cast(NotebookMode, raw[10] or "edit"),
        pinned_connection_ids=_decode_str_list(cast(str | None, raw[11])),
        tags=_decode_str_list(cast(str | None, raw[12])),
        created_at=int(raw[13]),
        updated_at=int(raw[14]),
        last_opened_at=int(raw[15]) if raw[15] is not None else None,
        direct_share_permission=cast(NotebookSharePermission | None, raw[16]),
        share_count=int(raw[17] or 0),
    )


def _share_view(raw: Any) -> NotebookShareView:
    return NotebookShareView(
        id=str(raw[0]),
        notebook_id=str(raw[1]),
        user_id=str(raw[2]),
        email=str(raw[3]),
        full_name=str(raw[4]),
        permission=cast(NotebookSharePermission, raw[5]),
        granted_by=str(raw[6]),
        created_at=int(raw[7]),
        updated_at=int(raw[8]),
    )


_BASE_SELECT = """
    SELECT
        nb.id,
        nb.owner_user_id,
        u.full_name,
        u.email,
        nb.team_id,
        t.name,
        nb.title,
        nb.description,
        nb.visibility,
        nb.team_access,
        nb.default_mode,
        nb.pinned_connection_ids,
        nb.tags_json,
        nb.created_at,
        nb.updated_at,
        nb.last_opened_at,
        s.permission AS direct_share_permission,
        (SELECT COUNT(*) FROM marimo_notebook_shares sc WHERE sc.notebook_id = nb.id) AS share_count
    FROM marimo_notebooks nb
    JOIN users u ON u.id = nb.owner_user_id
    LEFT JOIN teams t ON t.id = nb.team_id
    LEFT JOIN marimo_notebook_shares s
           ON s.notebook_id = nb.id AND s.user_id = :user_id
"""

_ZERO_LEAKAGE_WHERE = """
    WHERE (
        nb.owner_user_id = :user_id
        OR s.user_id = :user_id
        OR (
            nb.visibility = 'team'
            AND nb.team_access != 'none'
            AND :team_id IS NOT NULL
            AND nb.team_id = :team_id
        )
    )
"""


def resolve_effective_permission(
    actor: Actor,
    row: NotebookRow,
) -> NotebookEffectivePermission | None:
    if actor.platform_role == "admin" or row.owner_user_id == actor.user_id:
        return "owner"

    team_perm: NotebookSharePermission | None = None
    if (
        row.visibility == "team"
        and row.team_id is not None
        and actor.team_id == row.team_id
    ):
        if row.team_access == "edit":
            team_perm = "edit"
        elif row.team_access == "editors_edit":
            team_perm = "edit" if actor.team_role in ("owner", "editor") else "run"
        elif row.team_access == "run":
            team_perm = "run"

    # Team owners can always co-edit/manage notebooks shared with their team.
    if (
        row.visibility == "team"
        and row.team_id is not None
        and actor.team_id == row.team_id
        and actor.team_role == "owner"
        and row.team_access != "none"
    ):
        team_perm = "edit"

    direct_perm = row.direct_share_permission
    if direct_perm == "edit" or team_perm == "edit":
        return "edit"
    if direct_perm == "run" or team_perm == "run":
        return "run"
    return None


def can_manage_notebook(actor: Actor, row: NotebookRow) -> bool:
    if actor.platform_role == "admin" or row.owner_user_id == actor.user_id:
        return True
    return (
        row.visibility == "team"
        and row.team_id is not None
        and actor.team_id == row.team_id
        and actor.team_role == "owner"
        and row.team_access != "none"
    )


def list_notebooks(
    conn: apsw.Connection,
    actor: Actor,
    *,
    scope: str | None = None,
    search: str | None = None,
) -> list[NotebookRow]:
    params: dict[str, Any] = {
        "user_id": actor.user_id,
        "team_id": actor.team_id,
    }
    where = "WHERE 1 = 1" if actor.platform_role == "admin" else _ZERO_LEAKAGE_WHERE

    if scope == "mine":
        where += " AND nb.owner_user_id = :user_id"
    elif scope == "shared":
        where += " AND nb.owner_user_id != :user_id AND s.user_id = :user_id"
    elif scope == "team":
        where += (
            " AND nb.visibility = 'team' AND nb.team_access != 'none'"
            " AND :team_id IS NOT NULL AND nb.team_id = :team_id"
        )

    if search and search.strip():
        where += " AND (nb.title LIKE :q OR nb.description LIKE :q)"
        params["q"] = f"%{search.strip()}%"

    query = f"""
        {_BASE_SELECT}
        {where}
        ORDER BY COALESCE(nb.last_opened_at, nb.updated_at) DESC, nb.updated_at DESC
    """
    return [_notebook_row(r) for r in conn.cursor().execute(query, params)]


def get_notebook(
    conn: apsw.Connection, actor: Actor, notebook_id: str
) -> NotebookRow | None:
    params = {
        "notebook_id": notebook_id,
        "user_id": actor.user_id,
        "team_id": actor.team_id,
    }
    if actor.platform_role == "admin":
        where = "WHERE nb.id = :notebook_id"
    else:
        where = _ZERO_LEAKAGE_WHERE + " AND nb.id = :notebook_id"
    row = conn.cursor().execute(f"{_BASE_SELECT} {where}", params).fetchone()
    return _notebook_row(row) if row else None


def get_notebook_raw(conn: apsw.Connection, notebook_id: str) -> NotebookRow | None:
    row = (
        conn.cursor()
        .execute(
            f"{_BASE_SELECT} WHERE nb.id = :notebook_id",
            {"notebook_id": notebook_id, "user_id": ""},
        )
        .fetchone()
    )
    return _notebook_row(row) if row else None


def insert_notebook(
    conn: apsw.Connection,
    *,
    notebook_id: str,
    owner_user_id: str,
    team_id: str | None,
    title: str,
    description: str,
    visibility: NotebookVisibility,
    team_access: NotebookTeamAccess,
    default_mode: NotebookMode,
    pinned_connection_ids: list[str],
    tags: list[str],
    now_ms: int,
) -> None:
    conn.cursor().execute(
        """
        INSERT INTO marimo_notebooks (
            id, owner_user_id, team_id, title, description,
            visibility, team_access, default_mode,
            pinned_connection_ids, tags_json, created_at, updated_at, last_opened_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            notebook_id,
            owner_user_id,
            team_id,
            title,
            description,
            visibility,
            team_access,
            default_mode,
            json.dumps(pinned_connection_ids),
            json.dumps(tags),
            now_ms,
            now_ms,
            now_ms,
        ),
    )


def update_notebook_metadata(
    conn: apsw.Connection,
    notebook_id: str,
    *,
    title: str | None = None,
    description: str | None = None,
    default_mode: NotebookMode | None = None,
    pinned_connection_ids: list[str] | None = None,
    tags: list[str] | None = None,
    now_ms: int,
) -> None:
    sets: list[str] = ["updated_at = ?"]
    params: list[Any] = [now_ms]
    if title is not None:
        sets.append("title = ?")
        params.append(title)
    if description is not None:
        sets.append("description = ?")
        params.append(description)
    if default_mode is not None:
        sets.append("default_mode = ?")
        params.append(default_mode)
    if pinned_connection_ids is not None:
        sets.append("pinned_connection_ids = ?")
        params.append(json.dumps(pinned_connection_ids))
    if tags is not None:
        sets.append("tags_json = ?")
        params.append(json.dumps(tags))
    params.append(notebook_id)
    conn.cursor().execute(
        f"UPDATE marimo_notebooks SET {', '.join(sets)} WHERE id = ?",
        tuple(params),
    )


def touch_notebook_opened(conn: apsw.Connection, notebook_id: str, now_ms: int) -> None:
    conn.cursor().execute(
        "UPDATE marimo_notebooks SET last_opened_at = ? WHERE id = ?",
        (now_ms, notebook_id),
    )


def touch_notebook_updated(
    conn: apsw.Connection, notebook_id: str, now_ms: int
) -> None:
    conn.cursor().execute(
        "UPDATE marimo_notebooks SET updated_at = ? WHERE id = ?",
        (now_ms, notebook_id),
    )


def update_notebook_sharing(
    conn: apsw.Connection,
    *,
    notebook_id: str,
    team_id: str | None,
    visibility: NotebookVisibility,
    team_access: NotebookTeamAccess,
    now_ms: int,
) -> None:
    conn.cursor().execute(
        """
        UPDATE marimo_notebooks
        SET team_id = ?, visibility = ?, team_access = ?, updated_at = ?
        WHERE id = ?
        """,
        (team_id, visibility, team_access, now_ms, notebook_id),
    )


def delete_notebook(conn: apsw.Connection, notebook_id: str) -> bool:
    conn.cursor().execute("DELETE FROM marimo_notebooks WHERE id = ?", (notebook_id,))
    return conn.changes() > 0


def list_notebook_shares(
    conn: apsw.Connection, notebook_id: str
) -> list[NotebookShareView]:
    rows = conn.cursor().execute(
        """
        SELECT s.id, s.notebook_id, s.user_id, u.email, u.full_name,
               s.permission, s.granted_by, s.created_at, s.updated_at
        FROM marimo_notebook_shares s
        JOIN users u ON u.id = s.user_id
        WHERE s.notebook_id = ?
        ORDER BY s.updated_at DESC, u.full_name COLLATE NOCASE
        """,
        (notebook_id,),
    )
    return [_share_view(r) for r in rows]


def upsert_notebook_share(
    conn: apsw.Connection,
    *,
    share_id: str,
    notebook_id: str,
    user_id: str,
    permission: NotebookSharePermission,
    granted_by: str,
    now_ms: int,
) -> None:
    conn.cursor().execute(
        """
        INSERT INTO marimo_notebook_shares (
            id, notebook_id, user_id, permission, granted_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(notebook_id, user_id) DO UPDATE SET
            permission = excluded.permission,
            granted_by = excluded.granted_by,
            updated_at = excluded.updated_at
        """,
        (share_id, notebook_id, user_id, permission, granted_by, now_ms, now_ms),
    )


def delete_notebook_share(
    conn: apsw.Connection, notebook_id: str, user_id: str
) -> bool:
    conn.cursor().execute(
        "DELETE FROM marimo_notebook_shares WHERE notebook_id = ? AND user_id = ?",
        (notebook_id, user_id),
    )
    return conn.changes() > 0


def find_active_user_by_id_or_email(
    conn: apsw.Connection, identifier: str
) -> dict[str, Any] | None:
    cleaned = identifier.strip()
    if not cleaned:
        return None
    row = (
        conn.cursor()
        .execute(
            """
            SELECT id, email, full_name, platform_role
            FROM users
            WHERE status = 'active' AND (id = ? OR email = ? COLLATE NOCASE)
            LIMIT 1
            """,
            (cleaned, cleaned),
        )
        .fetchone()
    )
    if not row:
        return None
    return {
        "id": str(row[0]),
        "email": str(row[1]),
        "full_name": str(row[2]),
        "platform_role": str(row[3]),
    }


def list_shareable_users(
    conn: apsw.Connection,
    actor: Actor,
    *,
    query: str = "",
    limit: int = 25,
) -> list[ShareableUserView]:
    params: dict[str, Any] = {
        "self_id": actor.user_id,
        "team_id": actor.team_id,
        "limit": max(1, min(limit, 50)),
    }
    filter_sql = ""
    if query.strip():
        filter_sql = "AND (u.email LIKE :q OR u.full_name LIKE :q)"
        params["q"] = f"%{query.strip()}%"

    rows = conn.cursor().execute(
        f"""
        SELECT
            u.id,
            u.email,
            u.full_name,
            u.platform_role,
            tm.role AS team_role,
            CASE WHEN tm.user_id IS NOT NULL THEN 1 ELSE 0 END AS in_team
        FROM users u
        LEFT JOIN team_members tm
               ON tm.user_id = u.id
              AND tm.team_id = :team_id
              AND tm.status = 'active'
        WHERE u.status = 'active'
          AND u.id != :self_id
          {filter_sql}
        ORDER BY in_team DESC, u.full_name COLLATE NOCASE ASC
        LIMIT :limit
        """,
        params,
    )
    return [
        ShareableUserView(
            id=str(r[0]),
            email=str(r[1]),
            full_name=str(r[2]),
            platform_role=str(r[3]),
            team_role=cast(str | None, r[4]),
            in_active_team=bool(r[5]),
        )
        for r in rows
    ]
