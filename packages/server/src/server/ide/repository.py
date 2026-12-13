from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import apsw

from server.database.connection import open_connection
from server.database.writer import DatabaseWriter
from server.paths import get_db_path


@dataclass(frozen=True, slots=True)
class IdeProjectRow:
    id: str
    owner_user_id: str
    slug: str
    name: str
    description: str
    template: str
    deployed_plugin_id: str | None
    last_build_status: str | None
    last_build_at: int | None
    created_at: int
    updated_at: int


def _row_to_model(row: tuple[Any, ...]) -> IdeProjectRow:
    return IdeProjectRow(
        id=str(row[0]),
        owner_user_id=str(row[1]),
        slug=str(row[2]),
        name=str(row[3]),
        description=str(row[4]),
        template=str(row[5]),
        deployed_plugin_id=str(row[6]) if row[6] is not None else None,
        last_build_status=str(row[7]) if row[7] is not None else None,
        last_build_at=int(row[8]) if row[8] is not None else None,
        created_at=int(row[9]),
        updated_at=int(row[10]),
    )


_SELECT_COLS = """
    id, owner_user_id, slug, name, description, template,
    deployed_plugin_id, last_build_status, last_build_at, created_at, updated_at
"""


class IdeRepository:
    def __init__(self, writer: DatabaseWriter) -> None:
        self._writer = writer

    def list_projects(self, owner_user_id: str) -> list[IdeProjectRow]:
        conn = open_connection(get_db_path())
        try:
            cur = conn.cursor()
            cur.execute(
                f"SELECT {_SELECT_COLS} FROM ide_projects "
                "WHERE owner_user_id = ? ORDER BY updated_at DESC",
                (owner_user_id,),
            )
            return [_row_to_model(r) for r in cur.fetchall()]
        finally:
            conn.close()

    def count_projects(self, owner_user_id: str) -> int:
        conn = open_connection(get_db_path())
        try:
            cur = conn.cursor()
            cur.execute(
                "SELECT COUNT(*) FROM ide_projects WHERE owner_user_id = ?",
                (owner_user_id,),
            )
            row = cur.fetchone()
            return int(row[0]) if row else 0
        finally:
            conn.close()

    def get_project(self, owner_user_id: str, project_id: str) -> IdeProjectRow | None:
        conn = open_connection(get_db_path())
        try:
            cur = conn.cursor()
            cur.execute(
                f"SELECT {_SELECT_COLS} FROM ide_projects "
                "WHERE id = ? AND owner_user_id = ?",
                (project_id, owner_user_id),
            )
            row = cur.fetchone()
            return _row_to_model(row) if row else None
        finally:
            conn.close()

    def get_project_by_slug(
        self, owner_user_id: str, slug: str
    ) -> IdeProjectRow | None:
        conn = open_connection(get_db_path())
        try:
            cur = conn.cursor()
            cur.execute(
                f"SELECT {_SELECT_COLS} FROM ide_projects "
                "WHERE owner_user_id = ? AND slug = ?",
                (owner_user_id, slug),
            )
            row = cur.fetchone()
            return _row_to_model(row) if row else None
        finally:
            conn.close()

    async def create_project(self, project: IdeProjectRow) -> None:
        def _insert(conn: apsw.Connection) -> None:
            c = conn.cursor()
            c.execute(
                """
                INSERT INTO ide_projects (
                    id, owner_user_id, slug, name, description, template,
                    deployed_plugin_id, last_build_status, last_build_at,
                    created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    project.id,
                    project.owner_user_id,
                    project.slug,
                    project.name,
                    project.description,
                    project.template,
                    project.deployed_plugin_id,
                    project.last_build_status,
                    project.last_build_at,
                    project.created_at,
                    project.updated_at,
                ),
            )

        await self._writer.execute_write(_insert)

    async def touch_updated(
        self, owner_user_id: str, project_id: str, now: int
    ) -> None:
        def _update(conn: apsw.Connection) -> None:
            c = conn.cursor()
            c.execute(
                "UPDATE ide_projects SET updated_at = ? WHERE id = ? AND owner_user_id = ?",
                (now, project_id, owner_user_id),
            )

        await self._writer.execute_write(_update)

    async def update_build_state(
        self,
        owner_user_id: str,
        project_id: str,
        status: str,
        now: int,
    ) -> None:
        def _update(conn: apsw.Connection) -> None:
            c = conn.cursor()
            c.execute(
                """
                UPDATE ide_projects
                SET last_build_status = ?, last_build_at = ?, updated_at = ?
                WHERE id = ? AND owner_user_id = ?
                """,
                (status, now, now, project_id, owner_user_id),
            )

        await self._writer.execute_write(_update)

    async def update_deployed_plugin(
        self,
        owner_user_id: str,
        project_id: str,
        plugin_id: str,
        now: int,
    ) -> None:
        def _update(conn: apsw.Connection) -> None:
            c = conn.cursor()
            c.execute(
                """
                UPDATE ide_projects
                SET deployed_plugin_id = ?, last_build_status = 'ok', last_build_at = ?, updated_at = ?
                WHERE id = ? AND owner_user_id = ?
                """,
                (plugin_id, now, now, project_id, owner_user_id),
            )

        await self._writer.execute_write(_update)

    async def delete_project(self, owner_user_id: str, project_id: str) -> None:
        def _delete(conn: apsw.Connection) -> None:
            c = conn.cursor()
            c.execute(
                "DELETE FROM ide_projects WHERE id = ? AND owner_user_id = ?",
                (project_id, owner_user_id),
            )

        await self._writer.execute_write(_delete)
