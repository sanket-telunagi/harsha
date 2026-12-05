from __future__ import annotations

from typing import TypedDict

import apsw
import uuid_utils

from server.auth.repository import get_user_team_membership


class WorkbookScriptRow(TypedDict):
    id: str
    title: str
    sqlText: str
    updatedAt: int


class PrivateWorkbookDatabaseRow(TypedDict):
    id: str
    name: str
    created_at: int
    updated_at: int


class PrivateWorkbookScriptRow(TypedDict):
    id: str
    title: str
    sql_text: str
    updated_at: int


def assert_team_member(conn: apsw.Connection, user_id: str, team_id: str) -> None:
    if get_user_team_membership(conn, user_id, team_id) is None:
        raise PermissionError("Not a member of this team.")


def list_scripts(conn: apsw.Connection, team_id: str) -> list[WorkbookScriptRow]:
    cursor = conn.cursor()
    rows = cursor.execute(
        """
        SELECT id, title, sql_text, updated_at
        FROM workbook_scripts
        WHERE team_id = ?
        ORDER BY updated_at DESC
        """,
        (team_id,),
    )
    return [
        {
            "id": row[0],
            "title": row[1],
            "sqlText": row[2],
            "updatedAt": row[3],
        }
        for row in rows
    ]


def upsert_script(
    conn: apsw.Connection,
    *,
    team_id: str,
    owner_user_id: str,
    script_id: str | None,
    title: str,
    sql_text: str,
    now_ms: int,
) -> WorkbookScriptRow:
    sid = script_id or str(uuid_utils.uuid7())
    cursor = conn.cursor()
    existing = cursor.execute(
        "SELECT id FROM workbook_scripts WHERE id = ? AND team_id = ?",
        (sid, team_id),
    ).fetchone()
    if existing:
        cursor.execute(
            """
            UPDATE workbook_scripts
            SET title = ?, sql_text = ?, updated_at = ?
            WHERE id = ? AND team_id = ?
            """,
            (title, sql_text, now_ms, sid, team_id),
        )
    else:
        cursor.execute(
            """
            INSERT INTO workbook_scripts (id, team_id, owner_user_id, title, sql_text, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (sid, team_id, owner_user_id, title, sql_text, now_ms, now_ms),
        )
    return {
        "id": sid,
        "title": title,
        "sqlText": sql_text,
        "updatedAt": now_ms,
    }


def delete_script(conn: apsw.Connection, team_id: str, script_id: str) -> bool:
    cursor = conn.cursor()
    cursor.execute(
        "DELETE FROM workbook_scripts WHERE id = ? AND team_id = ?",
        (script_id, team_id),
    )
    return conn.changes() > 0


def list_private_databases(
    conn: apsw.Connection, owner_user_id: str
) -> list[PrivateWorkbookDatabaseRow]:
    return [
        {
            "id": row[0],
            "name": row[1],
            "created_at": row[2],
            "updated_at": row[3],
        }
        for row in conn.cursor().execute(
            """
            SELECT id, name, created_at, updated_at
            FROM private_workbook_databases
            WHERE owner_user_id = ?
            ORDER BY updated_at DESC, name COLLATE NOCASE
            """,
            (owner_user_id,),
        )
    ]


def get_private_database(
    conn: apsw.Connection, owner_user_id: str, database_id: str
) -> PrivateWorkbookDatabaseRow | None:
    row = (
        conn.cursor()
        .execute(
            """
        SELECT id, name, created_at, updated_at
        FROM private_workbook_databases
        WHERE id = ? AND owner_user_id = ?
        """,
            (database_id, owner_user_id),
        )
        .fetchone()
    )
    if row is None:
        return None
    return {
        "id": row[0],
        "name": row[1],
        "created_at": row[2],
        "updated_at": row[3],
    }


def insert_private_database(
    conn: apsw.Connection,
    *,
    database_id: str,
    owner_user_id: str,
    name: str,
    now_ms: int,
) -> PrivateWorkbookDatabaseRow:
    cursor = conn.cursor()
    duplicate = cursor.execute(
        """
        SELECT 1 FROM private_workbook_databases
        WHERE owner_user_id = ? AND name = ? COLLATE NOCASE
        """,
        (owner_user_id, name),
    ).fetchone()
    if duplicate:
        raise ValueError("You already have a database with this name.")
    cursor.execute(
        """
        INSERT INTO private_workbook_databases
          (id, owner_user_id, name, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?)
        """,
        (database_id, owner_user_id, name, now_ms, now_ms),
    )
    return {"id": database_id, "name": name, "created_at": now_ms, "updated_at": now_ms}


def delete_private_database(
    conn: apsw.Connection, owner_user_id: str, database_id: str
) -> bool:
    cursor = conn.cursor()
    cursor.execute(
        "DELETE FROM private_workbook_scripts WHERE database_id = ? AND owner_user_id = ?",
        (database_id, owner_user_id),
    )
    cursor.execute(
        "DELETE FROM private_workbook_databases WHERE id = ? AND owner_user_id = ?",
        (database_id, owner_user_id),
    )
    return conn.changes() > 0


def list_private_scripts(
    conn: apsw.Connection, owner_user_id: str, database_id: str
) -> list[PrivateWorkbookScriptRow]:
    return [
        {
            "id": row[0],
            "title": row[1],
            "sql_text": row[2],
            "updated_at": row[3],
        }
        for row in conn.cursor().execute(
            """
            SELECT id, title, sql_text, updated_at
            FROM private_workbook_scripts
            WHERE owner_user_id = ? AND database_id = ?
            ORDER BY updated_at DESC
            """,
            (owner_user_id, database_id),
        )
    ]


def upsert_private_script(
    conn: apsw.Connection,
    *,
    owner_user_id: str,
    database_id: str,
    script_id: str | None,
    title: str,
    sql_text: str,
    now_ms: int,
) -> PrivateWorkbookScriptRow | None:
    cursor = conn.cursor()
    if script_id is not None:
        existing = cursor.execute(
            """
            SELECT id FROM private_workbook_scripts
            WHERE id = ? AND owner_user_id = ? AND database_id = ?
            """,
            (script_id, owner_user_id, database_id),
        ).fetchone()
        if existing is None:
            return None
        cursor.execute(
            """
            UPDATE private_workbook_scripts
            SET title = ?, sql_text = ?, updated_at = ?
            WHERE id = ? AND owner_user_id = ? AND database_id = ?
            """,
            (title, sql_text, now_ms, script_id, owner_user_id, database_id),
        )
        saved_id = script_id
    else:
        saved_id = str(uuid_utils.uuid7())
        cursor.execute(
            """
            INSERT INTO private_workbook_scripts
              (id, database_id, owner_user_id, title, sql_text, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (saved_id, database_id, owner_user_id, title, sql_text, now_ms, now_ms),
        )
    return {
        "id": saved_id,
        "title": title,
        "sql_text": sql_text,
        "updated_at": now_ms,
    }
