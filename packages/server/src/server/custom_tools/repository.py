"""APSW Database Repository for Custom Tools.

Provides zero-leakage SQL queries and DatabaseWriter write transactions for
custom tools, layout definitions, encrypted variable configurations, and
user sharing permissions.

Zero-Leakage Invariant:
A user may only observe tools they own, tools matching their active team,
tools marked public, or tools explicitly shared with them. All other tools
produce 0 rows on query and return None (HTTP 404) on single-tool lookups.
"""

from __future__ import annotations

import time
from pathlib import Path
from typing import Any, cast

import apsw
import msgspec
import uuid_utils

from server.custom_tools.models import (
    CustomToolRow,
    CustomToolWithAccessRow,
    SharePermission,
    ShareSummary,
    ToolRevisionDetail,
    ToolRevisionSummary,
    ToolVisibility,
)
from server.custom_tools.vault import CustomToolVault
from server.database.connection import open_connection
from server.database.writer import DatabaseWriter
from server.paths import get_db_path

# --- ACL Struct for Quick Access Resolution ---


class CustomToolAcl(msgspec.Struct, frozen=True, kw_only=True):
    """ACL evaluation result for a custom tool."""

    tool_id: str
    owner_user_id: str
    team_id: str | None
    visibility: str
    effective_permission: str  # 'owner', 'edit', 'read', 'none'
    is_owner: bool
    can_edit: bool
    can_read: bool


# --- Row Deserializers ---


def _custom_tool_with_access_row(raw: Any) -> CustomToolWithAccessRow:
    return CustomToolWithAccessRow(
        id=str(raw[0]),
        owner_user_id=str(raw[1]),
        team_id=str(raw[2]) if raw[2] is not None else None,
        name=str(raw[3]),
        icon=str(raw[4]),
        description=str(raw[5]),
        visibility=str(raw[6]),
        layout_json=str(raw[7]),
        backend_script=cast(str | None, raw[8]),
        variables_encrypted=bytes(raw[9]) if raw[9] is not None else None,
        variables_schema_json=str(raw[10]),
        key_version=int(raw[11]),
        created_at=int(raw[12]),
        updated_at=int(raw[13]),
        grid_col_span=int(raw[14]) if len(raw) > 16 else 2,
        grid_row_span=int(raw[15]) if len(raw) > 16 else 2,
        default_launch_mode=str(raw[16]) if len(raw) > 16 else "glance",
        is_owner=bool(raw[17]) if len(raw) > 17 else bool(raw[14]),
        share_permission=cast(str | None, raw[18])
        if len(raw) > 18
        else cast(str | None, raw[15]),
    )


def _custom_tool_row(raw: Any) -> CustomToolRow:
    return CustomToolRow(
        id=str(raw[0]),
        owner_user_id=str(raw[1]),
        team_id=str(raw[2]) if raw[2] is not None else None,
        name=str(raw[3]),
        icon=str(raw[4]),
        description=str(raw[5]),
        visibility=str(raw[6]),
        layout_json=str(raw[7]),
        backend_script=cast(str | None, raw[8]),
        variables_encrypted=bytes(raw[9]) if raw[9] is not None else None,
        variables_schema_json=str(raw[10]),
        key_version=int(raw[11]),
        created_at=int(raw[12]),
        updated_at=int(raw[13]),
        grid_col_span=int(raw[14]) if len(raw) > 14 else 2,
        grid_row_span=int(raw[15]) if len(raw) > 15 else 2,
        default_launch_mode=str(raw[16]) if len(raw) > 16 else "glance",
    )


def _share_summary_row(raw: Any) -> ShareSummary:
    user_id = str(raw[2])
    return ShareSummary(
        id=str(raw[0]) if raw[0] is not None else f"share_{user_id}",
        tool_id=str(raw[1]),
        user_id=user_id,
        granted_to_user_id=user_id,
        permission=cast(SharePermission, raw[3]),
        created_at=int(raw[4]),
        granted_to_user_name=cast(str | None, raw[5]),
        granted_to_user_email=cast(str | None, raw[6]),
    )


# --- Pure Standalone APSW Functions ---

_TOOL_SELECT_COLUMNS = """
    ct.id,
    ct.owner_user_id,
    ct.team_id,
    ct.name,
    ct.icon,
    ct.description,
    ct.visibility,
    ct.layout_json,
    ct.backend_script,
    ct.variables_encrypted,
    ct.variables_schema_json,
    ct.key_version,
    ct.created_at,
    ct.updated_at,
    ct.grid_col_span,
    ct.grid_row_span,
    ct.default_launch_mode,
    (ct.owner_user_id = :user_id) AS is_owner,
    CASE 
        WHEN ct.owner_user_id = :user_id THEN 'owner'
        WHEN s.permission IS NOT NULL THEN s.permission
        WHEN ct.visibility = 'team' AND (:team_id IS NOT NULL AND ct.team_id = :team_id) THEN 'read'
        WHEN ct.visibility = 'public' THEN 'read'
        ELSE NULL
    END AS share_permission
"""

_TOOL_FROM_CLAUSE = """
    FROM custom_tools ct
    LEFT JOIN custom_tool_shares s 
           ON s.tool_id = ct.id AND s.user_id = :user_id
"""

_ZERO_LEAKAGE_WHERE = """
    WHERE (
        ct.owner_user_id = :user_id 
        OR (ct.visibility = 'team' AND :team_id IS NOT NULL AND ct.team_id = :team_id) 
        OR (ct.visibility = 'shared' AND s.user_id = :user_id)
        OR ct.visibility = 'public' 
    )
"""


def list_visible_tools(
    conn: apsw.Connection,
    user_id: str,
    team_id: str | None,
    *,
    visibility: str | None = None,
    search: str | None = None,
    limit: int = 100,
    offset: int = 0,
) -> list[CustomToolWithAccessRow]:
    """List all custom tools visible to a user with strict zero-leakage enforcement.

    Unauthorized tools are completely excluded from result set.
    """
    params: dict[str, Any] = {
        "user_id": user_id,
        "team_id": team_id,
        "limit": limit,
        "offset": offset,
    }

    clauses = [_ZERO_LEAKAGE_WHERE]

    if visibility is not None:
        clauses.append("AND ct.visibility = :visibility")
        params["visibility"] = visibility

    if search:
        clauses.append(
            "AND (ct.name LIKE :search_term OR ct.description LIKE :search_term)"
        )
        params["search_term"] = f"%{search.strip()}%"

    query = f"""
        SELECT {_TOOL_SELECT_COLUMNS}
        {_TOOL_FROM_CLAUSE}
        {" ".join(clauses)}
        ORDER BY ct.updated_at DESC
        LIMIT :limit OFFSET :offset
    """

    cursor = conn.cursor()
    rows = cursor.execute(query, params).fetchall()
    return [_custom_tool_with_access_row(r) for r in rows]


def get_tool_by_id(
    conn: apsw.Connection,
    tool_id: str,
    user_id: str,
    team_id: str | None,
) -> CustomToolWithAccessRow | None:
    """Retrieve a single custom tool by ID if and only if the user is authorized.

    If the tool exists but the caller is not authorized, returns None (zero leakage).
    """
    query = f"""
        SELECT {_TOOL_SELECT_COLUMNS}
        {_TOOL_FROM_CLAUSE}
        {_ZERO_LEAKAGE_WHERE}
          AND ct.id = :tool_id
    """
    cursor = conn.cursor()
    row = cursor.execute(
        query, {"user_id": user_id, "team_id": team_id, "tool_id": tool_id}
    ).fetchone()
    if row is None:
        return None
    return _custom_tool_with_access_row(row)


def get_tool_raw(
    conn: apsw.Connection,
    tool_id: str,
) -> CustomToolRow | None:
    """Retrieve raw custom tool record without user access filter.

    Used by privileged background workers or sandboxes where access has
    already been verified upstream.
    """
    query = """
        SELECT id, owner_user_id, team_id, name, icon, description, visibility,
               layout_json, backend_script, variables_encrypted, variables_schema_json,
               key_version, created_at, updated_at, grid_col_span, grid_row_span, default_launch_mode
        FROM custom_tools
        WHERE id = ?
    """
    cursor = conn.cursor()
    row = cursor.execute(query, (tool_id,)).fetchone()
    if row is None:
        return None
    return _custom_tool_row(row)


def get_tool_acl(
    conn: apsw.Connection,
    tool_id: str,
    user_id: str,
    team_id: str | None,
) -> CustomToolAcl | None:
    """Quickly check user ACL on a tool without fetching heavy layout/variable blobs."""
    query = """
        SELECT ct.id, ct.owner_user_id, ct.team_id, ct.visibility,
               (ct.owner_user_id = :user_id) AS is_owner,
               s.permission AS share_permission
        FROM custom_tools ct
        LEFT JOIN custom_tool_shares s ON s.tool_id = ct.id AND s.user_id = :user_id
        WHERE ct.id = :tool_id
          AND (
            ct.owner_user_id = :user_id
            OR (ct.visibility = 'team' AND :team_id IS NOT NULL AND ct.team_id = :team_id)
            OR (ct.visibility = 'shared' AND s.user_id = :user_id)
            OR ct.visibility = 'public'
          )
    """
    cursor = conn.cursor()
    row = cursor.execute(
        query, {"tool_id": tool_id, "user_id": user_id, "team_id": team_id}
    ).fetchone()
    if row is None:
        return None

    owner_id = str(row[1])
    ct_team_id = str(row[2]) if row[2] is not None else None
    visibility = str(row[3])
    is_owner = bool(row[4])
    share_perm = cast(str | None, row[5])

    if is_owner:
        perm = "owner"
    elif share_perm == "edit":
        perm = "edit"
    elif (
        share_perm == "read"
        or visibility == "team"
        and team_id is not None
        and ct_team_id is not None
        and ct_team_id == team_id
        or visibility == "public"
    ):
        perm = "read"
    else:
        perm = "none"

    return CustomToolAcl(
        tool_id=tool_id,
        owner_user_id=owner_id,
        team_id=ct_team_id,
        visibility=visibility,
        effective_permission=perm,
        is_owner=is_owner,
        can_edit=(perm in ("owner", "edit")),
        can_read=(perm in ("owner", "edit", "read")),
    )


def insert_tool(
    conn: apsw.Connection,
    *,
    tool_id: str,
    owner_user_id: str,
    team_id: str | None,
    name: str,
    icon: str = "wrench",
    description: str = "",
    visibility: str = "private",
    layout_json: str,
    backend_script: str | None = None,
    variables_encrypted: bytes | None = None,
    variables_schema_json: str = "{}",
    key_version: int = 1,
    grid_col_span: int = 2,
    grid_row_span: int = 2,
    default_launch_mode: str = "glance",
    now: int,
) -> None:
    """Insert a new custom tool record into SQLite."""
    conn.cursor().execute(
        """
        INSERT INTO custom_tools (
            id, owner_user_id, team_id, name, icon, description,
            visibility, layout_json, backend_script, variables_encrypted,
            variables_schema_json, key_version, created_at, updated_at,
            grid_col_span, grid_row_span, default_launch_mode
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            tool_id,
            owner_user_id,
            team_id,
            name,
            icon,
            description,
            visibility,
            layout_json,
            backend_script,
            variables_encrypted,
            variables_schema_json,
            key_version,
            now,
            now,
            grid_col_span,
            grid_row_span,
            default_launch_mode,
        ),
    )


def update_tool(
    conn: apsw.Connection,
    *,
    tool_id: str,
    actor_user_id: str,
    name: str | None = None,
    icon: str | None = None,
    description: str | None = None,
    visibility: str | None = None,
    grid_col_span: int | None = None,
    grid_row_span: int | None = None,
    default_launch_mode: str | None = None,
    layout_json: str | None = None,
    backend_script: str | None = None,
    variables_encrypted: bytes | None = None,
    variables_schema_json: str | None = None,
    key_version: int | None = None,
    now: int,
) -> bool:
    """Update custom tool fields, enforcing that only owner or 'edit' grantees can update.

    Changing visibility is strictly restricted to the tool owner.
    """
    cursor = conn.cursor()
    acl_row = cursor.execute(
        """
        SELECT ct.owner_user_id, s.permission
        FROM custom_tools ct
        LEFT JOIN custom_tool_shares s ON s.tool_id = ct.id AND s.user_id = ?
        WHERE ct.id = ?
        """,
        (actor_user_id, tool_id),
    ).fetchone()

    if acl_row is None:
        return False

    is_owner = acl_row[0] == actor_user_id
    share_perm = acl_row[1]

    if not is_owner and share_perm != "edit":
        return False  # Read-only or unauthorized users cannot update

    # Only owners can change visibility
    if visibility is not None and not is_owner:
        return False

    assignments: list[str] = ["updated_at = :now"]
    params: dict[str, Any] = {"now": now, "tool_id": tool_id}

    if name is not None:
        assignments.append("name = :name")
        params["name"] = name
    if icon is not None:
        assignments.append("icon = :icon")
        params["icon"] = icon
    if description is not None:
        assignments.append("description = :description")
        params["description"] = description
    if visibility is not None and is_owner:
        assignments.append("visibility = :visibility")
        params["visibility"] = visibility
    if grid_col_span is not None:
        assignments.append("grid_col_span = :grid_col_span")
        params["grid_col_span"] = grid_col_span
    if grid_row_span is not None:
        assignments.append("grid_row_span = :grid_row_span")
        params["grid_row_span"] = grid_row_span
    if default_launch_mode is not None:
        assignments.append("default_launch_mode = :default_launch_mode")
        params["default_launch_mode"] = default_launch_mode
    if layout_json is not None:
        assignments.append("layout_json = :layout_json")
        params["layout_json"] = layout_json
    if backend_script is not None:
        assignments.append("backend_script = :backend_script")
        params["backend_script"] = backend_script
    if variables_encrypted is not None:
        assignments.append("variables_encrypted = :variables_encrypted")
        params["variables_encrypted"] = variables_encrypted
    if variables_schema_json is not None:
        assignments.append("variables_schema_json = :variables_schema_json")
        params["variables_schema_json"] = variables_schema_json
    if key_version is not None:
        assignments.append("key_version = :key_version")
        params["key_version"] = key_version

    update_sql = f"""
        UPDATE custom_tools
        SET {", ".join(assignments)}
        WHERE id = :tool_id
    """
    cursor.execute(update_sql, params)
    return conn.changes() == 1


def delete_tool(
    conn: apsw.Connection,
    tool_id: str,
    actor_user_id: str,
) -> bool:
    """Delete a custom tool. Strictly restricted to owner_user_id."""
    cursor = conn.cursor()
    cursor.execute(
        "DELETE FROM custom_tools WHERE id = ? AND owner_user_id = ?",
        (tool_id, actor_user_id),
    )
    return conn.changes() == 1


def list_tool_shares(
    conn: apsw.Connection,
    tool_id: str,
    actor_user_id: str,
) -> list[ShareSummary]:
    """List all explicit share grants for a tool. Strictly owner only."""
    cursor = conn.cursor()
    owner_check = cursor.execute(
        "SELECT id FROM custom_tools WHERE id = ? AND owner_user_id = ?",
        (tool_id, actor_user_id),
    ).fetchone()
    if owner_check is None:
        return []

    rows = cursor.execute(
        """
        SELECT s.id, s.tool_id, s.user_id, s.permission, s.created_at,
               u.full_name, u.email
        FROM custom_tool_shares s
        JOIN users u ON u.id = s.user_id
        WHERE s.tool_id = ?
        ORDER BY s.created_at ASC
        """,
        (tool_id,),
    ).fetchall()
    return [_share_summary_row(r) for r in rows]


def grant_tool_share(
    conn: apsw.Connection,
    *,
    share_id: str,
    tool_id: str,
    actor_user_id: str,
    user_id: str,
    permission: str,
    now: int,
) -> ShareSummary:
    """Grant or update access to a tool for a specific user. Owner only."""
    cursor = conn.cursor()
    owner_check = cursor.execute(
        "SELECT id FROM custom_tools WHERE id = ? AND owner_user_id = ?",
        (tool_id, actor_user_id),
    ).fetchone()
    if owner_check is None:
        raise ValueError("Only tool owner can grant shares.")

    if user_id == actor_user_id:
        raise ValueError("Cannot grant share to tool owner.")

    cursor.execute(
        """
        INSERT INTO custom_tool_shares (id, tool_id, user_id, permission, created_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (tool_id, user_id) DO UPDATE SET
            permission = excluded.permission
        """,
        (share_id, tool_id, user_id, permission, now),
    )

    user_info = cursor.execute(
        "SELECT full_name, email FROM users WHERE id = ?", (user_id,)
    ).fetchone()
    user_name = str(user_info[0]) if user_info else None
    user_email = str(user_info[1]) if user_info else None

    return ShareSummary(
        id=share_id,
        tool_id=tool_id,
        user_id=user_id,
        granted_to_user_id=user_id,
        permission=cast(SharePermission, permission),
        created_at=now,
        granted_to_user_name=user_name,
        granted_to_user_email=user_email,
    )


def revoke_tool_share(
    conn: apsw.Connection,
    *,
    tool_id: str,
    actor_user_id: str,
    user_id: str,
) -> bool:
    """Revoke an explicit tool share. Owner only."""
    cursor = conn.cursor()
    owner_check = cursor.execute(
        "SELECT id FROM custom_tools WHERE id = ? AND owner_user_id = ?",
        (tool_id, actor_user_id),
    ).fetchone()
    if owner_check is None:
        return False

    cursor.execute(
        "DELETE FROM custom_tool_shares WHERE tool_id = ? AND user_id = ?",
        (tool_id, user_id),
    )
    return conn.changes() == 1


# --- CustomToolRepository Class with DatabaseWriter ---


class CustomToolRepository:
    """High-level repository for custom tools with single-writer serialization."""

    def __init__(
        self,
        writer: DatabaseWriter,
        db_path: Path | None = None,
        vault: CustomToolVault | None = None,
    ) -> None:
        self._writer = writer
        self._db_path = db_path or get_db_path()
        self._vault = vault

    def _conn(self) -> apsw.Connection:
        """Create a direct reader connection."""
        return open_connection(self._db_path)

    # --- Read Operations (Direct reader connection) ---

    def list_visible(
        self,
        user_id: str,
        team_id: str | None,
        *,
        visibility: str | None = None,
        search: str | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> list[CustomToolWithAccessRow]:
        """List all tools visible to user under zero-leakage security."""
        conn = self._conn()
        try:
            return list_visible_tools(
                conn,
                user_id,
                team_id,
                visibility=visibility,
                search=search,
                limit=limit,
                offset=offset,
            )
        finally:
            conn.close()

    def get_by_id(
        self,
        tool_id: str,
        user_id: str,
        team_id: str | None,
    ) -> CustomToolWithAccessRow | None:
        """Get tool by ID with zero-leakage check (returns None if not authorized)."""
        conn = self._conn()
        try:
            return get_tool_by_id(conn, tool_id, user_id, team_id)
        finally:
            conn.close()

    def get_acl(
        self,
        tool_id: str,
        user_id: str,
        team_id: str | None,
    ) -> CustomToolAcl | None:
        """Evaluate access control rules for a tool."""
        conn = self._conn()
        try:
            return get_tool_acl(conn, tool_id, user_id, team_id)
        finally:
            conn.close()

    def list_shares(
        self,
        tool_id: str,
        actor_user_id: str,
    ) -> list[ShareSummary]:
        """List all shares for a tool (owner only)."""
        conn = self._conn()
        try:
            return list_tool_shares(conn, tool_id, actor_user_id)
        finally:
            conn.close()

    def open_variables(
        self,
        row: CustomToolRow | CustomToolWithAccessRow,
    ) -> dict[str, Any]:
        """Decrypt variables using vault if available."""
        if not self._vault or not row.variables_encrypted:
            return {}
        return self._vault.open_variables(
            row.variables_encrypted,
            tool_id=row.id,
            key_version=row.key_version,
        )

    # --- Write Operations (Serialized via DatabaseWriter) ---

    async def create(
        self,
        *,
        owner_user_id: str,
        team_id: str | None,
        name: str,
        icon: str = "wrench",
        description: str = "",
        visibility: ToolVisibility = "private",
        grid_col_span: int = 2,
        grid_row_span: int = 2,
        default_launch_mode: str = "glance",
        layout_json: str,
        backend_script: str | None = None,
        variables: dict[str, Any] | None = None,
        variables_schema_json: str = "{}",
        key_version: int = 1,
        tool_id: str | None = None,
    ) -> CustomToolWithAccessRow:
        """Create a new custom tool and return its populated row."""
        tid = tool_id or str(uuid_utils.uuid7())
        now = int(time.time() * 1000)

        enc_variables: bytes | None = None
        if variables and self._vault:
            enc_variables = self._vault.seal_variables(
                tid, variables, key_version=key_version
            )

        def _do_create(conn: apsw.Connection) -> None:
            insert_tool(
                conn,
                tool_id=tid,
                owner_user_id=owner_user_id,
                team_id=team_id,
                name=name,
                icon=icon,
                description=description,
                visibility=visibility,
                grid_col_span=grid_col_span,
                grid_row_span=grid_row_span,
                default_launch_mode=default_launch_mode,
                layout_json=layout_json,
                backend_script=backend_script,
                variables_encrypted=enc_variables,
                variables_schema_json=variables_schema_json,
                key_version=key_version,
                now=now,
            )

        await self._writer.execute_write(_do_create)

        created = self.get_by_id(tid, owner_user_id, team_id)
        assert created is not None, "Created tool must be readable by owner"
        return created

    async def update(
        self,
        *,
        tool_id: str,
        actor_user_id: str,
        name: str | None = None,
        icon: str | None = None,
        description: str | None = None,
        visibility: ToolVisibility | None = None,
        grid_col_span: int | None = None,
        grid_row_span: int | None = None,
        default_launch_mode: str | None = None,
        layout_json: str | None = None,
        backend_script: str | None = None,
        variables: dict[str, Any] | None = None,
        variables_schema_json: str | None = None,
        key_version: int | None = None,
    ) -> bool:
        """Update an existing custom tool."""
        now = int(time.time() * 1000)

        enc_variables: bytes | None = None
        if variables is not None and self._vault:
            enc_variables = self._vault.seal_variables(
                tool_id, variables, key_version=key_version or 1
            )

        def _do_update(conn: apsw.Connection) -> bool:
            return update_tool(
                conn,
                tool_id=tool_id,
                actor_user_id=actor_user_id,
                name=name,
                icon=icon,
                description=description,
                visibility=visibility,
                grid_col_span=grid_col_span,
                grid_row_span=grid_row_span,
                default_launch_mode=default_launch_mode,
                layout_json=layout_json,
                backend_script=backend_script,
                variables_encrypted=enc_variables,
                variables_schema_json=variables_schema_json,
                key_version=key_version,
                now=now,
            )

        return await self._writer.execute_write(_do_update)

    async def delete(
        self,
        tool_id: str,
        actor_user_id: str,
    ) -> bool:
        """Delete custom tool (owner only)."""

        def _do_delete(conn: apsw.Connection) -> bool:
            return delete_tool(conn, tool_id, actor_user_id)

        return await self._writer.execute_write(_do_delete)

    async def grant_share(
        self,
        *,
        tool_id: str,
        actor_user_id: str,
        user_id: str,
        permission: SharePermission,
    ) -> ShareSummary:
        """Grant or update access to a tool for a specific user (owner only)."""
        share_id = str(uuid_utils.uuid7())
        now = int(time.time() * 1000)

        def _do_grant(conn: apsw.Connection) -> ShareSummary:
            return grant_tool_share(
                conn,
                share_id=share_id,
                tool_id=tool_id,
                actor_user_id=actor_user_id,
                user_id=user_id,
                permission=permission,
                now=now,
            )

        return await self._writer.execute_write(_do_grant)

    async def revoke_share(
        self,
        *,
        tool_id: str,
        actor_user_id: str,
        user_id: str,
    ) -> bool:
        """Revoke tool share (owner only)."""

        def _do_revoke(conn: apsw.Connection) -> bool:
            return revoke_tool_share(
                conn,
                tool_id=tool_id,
                actor_user_id=actor_user_id,
                user_id=user_id,
            )

        return await self._writer.execute_write(_do_revoke)

    # --- Package provenance ---

    def get_package(self, tool_id: str) -> tuple[str, str] | None:
        """(package_id, package_version) of an installed tool, if it came from a package."""
        conn = self._conn()
        try:
            row = (
                conn.cursor()
                .execute(
                    "SELECT package_id, package_version FROM custom_tool_packages WHERE tool_id = ?",
                    (tool_id,),
                )
                .fetchone()
            )
        finally:
            conn.close()
        return (str(row[0]), str(row[1])) if row else None

    async def record_package(
        self, *, tool_id: str, package_id: str, package_version: str, source: str
    ) -> None:
        now = int(time.time() * 1000)

        def _write(conn: apsw.Connection) -> None:
            conn.cursor().execute(
                """
                INSERT INTO custom_tool_packages
                    (tool_id, package_id, package_version, source, installed_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT (tool_id) DO UPDATE SET
                    package_id = excluded.package_id,
                    package_version = excluded.package_version,
                    source = excluded.source,
                    installed_at = excluded.installed_at
                """,
                (tool_id, package_id, package_version, source, now),
            )

        await self._writer.execute_write(_write)

    # --- Per-tool, per-user storage ---

    def storage_get(self, tool_id: str, user_id: str, key: str) -> str | None:
        conn = self._conn()
        try:
            row = (
                conn.cursor()
                .execute(
                    "SELECT value_json FROM custom_tool_storage "
                    "WHERE tool_id = ? AND user_id = ? AND key = ?",
                    (tool_id, user_id, key),
                )
                .fetchone()
            )
        finally:
            conn.close()
        return str(row[0]) if row else None

    def storage_list(
        self, tool_id: str, user_id: str, prefix: str, limit: int
    ) -> list[tuple[str, int]]:
        conn = self._conn()
        try:
            rows = (
                conn.cursor()
                .execute(
                    "SELECT key, updated_at FROM custom_tool_storage "
                    "WHERE tool_id = ? AND user_id = ? AND substr(key, 1, length(?)) = ? "
                    "ORDER BY key LIMIT ?",
                    (tool_id, user_id, prefix, prefix, limit),
                )
                .fetchall()
            )
        finally:
            conn.close()
        return [(str(r[0]), int(cast(int, r[1]))) for r in rows]

    async def storage_put(
        self, tool_id: str, user_id: str, key: str, value_json: str
    ) -> None:
        now = int(time.time() * 1000)

        def _write(conn: apsw.Connection) -> None:
            conn.cursor().execute(
                """
                INSERT INTO custom_tool_storage (tool_id, user_id, key, value_json, updated_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT (tool_id, user_id, key) DO UPDATE SET
                    value_json = excluded.value_json, updated_at = excluded.updated_at
                """,
                (tool_id, user_id, key, value_json, now),
            )

        await self._writer.execute_write(_write)

    async def storage_delete(self, tool_id: str, user_id: str, key: str) -> bool:
        def _write(conn: apsw.Connection) -> bool:
            conn.cursor().execute(
                "DELETE FROM custom_tool_storage WHERE tool_id = ? AND user_id = ? AND key = ?",
                (tool_id, user_id, key),
            )
            return conn.changes() == 1

        return await self._writer.execute_write(_write)

    # --- Revision History (Version Control & Diff) ---

    async def create_revision(
        self,
        *,
        tool_id: str,
        layout_json: str,
        backend_script: str | None,
        commit_message: str = "",
        created_by: str | None = None,
    ) -> ToolRevisionDetail:
        rev_id = f"rev_{uuid_utils.uuid7().hex}"
        now = int(time.time() * 1000)

        def _write(conn: apsw.Connection) -> int:
            cursor = conn.cursor()
            row = cursor.execute(
                "SELECT COALESCE(MAX(version), 0) FROM custom_tool_revisions WHERE tool_id = ?",
                (tool_id,),
            ).fetchone()
            next_version = int(row[0]) + 1 if row else 1
            cursor.execute(
                """
                INSERT INTO custom_tool_revisions (
                    id, tool_id, version, layout_json, backend_script,
                    commit_message, created_by, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    rev_id,
                    tool_id,
                    next_version,
                    layout_json,
                    backend_script,
                    commit_message[:240],
                    created_by,
                    now,
                ),
            )
            return next_version

        version = await self._writer.execute_write(_write)
        return ToolRevisionDetail(
            id=rev_id,
            tool_id=tool_id,
            version=version,
            layout_json=layout_json,
            backend_script=backend_script,
            commit_message=commit_message[:240],
            created_by=created_by,
            created_at=now,
        )

    def list_revisions(
        self, tool_id: str, *, limit: int = 100
    ) -> list[ToolRevisionSummary]:
        conn = self._conn()
        try:
            rows = (
                conn.cursor()
                .execute(
                    """
                    SELECT id, tool_id, version, commit_message, created_by, created_at
                    FROM custom_tool_revisions
                    WHERE tool_id = ?
                    ORDER BY version DESC
                    LIMIT ?
                    """,
                    (tool_id, limit),
                )
                .fetchall()
            )
        finally:
            conn.close()
        return [
            ToolRevisionSummary(
                id=str(r[0]),
                tool_id=str(r[1]),
                version=int(cast(int, r[2])),
                commit_message=str(r[3] or ""),
                created_by=cast(str | None, r[4]),
                created_at=int(cast(int, r[5])),
            )
            for r in rows
        ]

    def get_revision(self, tool_id: str, revision_ref: str) -> ToolRevisionDetail | None:
        conn = self._conn()
        try:
            cursor = conn.cursor()
            if revision_ref.isdigit():
                row = cursor.execute(
                    """
                    SELECT id, tool_id, version, layout_json, backend_script,
                           commit_message, created_by, created_at
                    FROM custom_tool_revisions
                    WHERE tool_id = ? AND version = ?
                    """,
                    (tool_id, int(revision_ref)),
                ).fetchone()
            else:
                row = cursor.execute(
                    """
                    SELECT id, tool_id, version, layout_json, backend_script,
                           commit_message, created_by, created_at
                    FROM custom_tool_revisions
                    WHERE tool_id = ? AND id = ?
                    """,
                    (tool_id, revision_ref),
                ).fetchone()
        finally:
            conn.close()
        if row is None:
            return None
        return ToolRevisionDetail(
            id=str(row[0]),
            tool_id=str(row[1]),
            version=int(cast(int, row[2])),
            layout_json=str(row[3]),
            backend_script=cast(str | None, row[4]),
            commit_message=str(row[5] or ""),
            created_by=cast(str | None, row[6]),
            created_at=int(cast(int, row[7])),
        )

    # --- Storage Mode ('notebook' | 'sqlite') & Notebook Source ---

    def get_storage_state(self, tool_id: str) -> tuple[str, str | None]:
        conn = self._conn()
        try:
            row = (
                conn.cursor()
                .execute(
                    "SELECT storage_mode, notebook_source FROM custom_tools WHERE id = ?",
                    (tool_id,),
                )
                .fetchone()
            )
        finally:
            conn.close()
        if row is None:
            return "notebook", None
        mode = str(row[0]) if row[0] in ("notebook", "sqlite") else "notebook"
        return mode, cast(str | None, row[1])

    async def set_storage_state(
        self,
        tool_id: str,
        *,
        storage_mode: str,
        notebook_source: str | None,
    ) -> None:
        now = int(time.time() * 1000)

        def _write(conn: apsw.Connection) -> None:
            conn.cursor().execute(
                """
                UPDATE custom_tools
                SET storage_mode = ?, notebook_source = ?, updated_at = ?
                WHERE id = ?
                """,
                (storage_mode, notebook_source, now, tool_id),
            )

        await self._writer.execute_write(_write)
