from typing import Any

import apsw
import msgspec
import uuid_utils

from server.connections.schemas import (
    CouchbaseConfig,
    Engine,
    MariadbConfig,
    MssqlConfig,
    MysqlConfig,
    OracleConfig,
    PostgresConfig,
)

AnyConfig = (
    CouchbaseConfig
    | PostgresConfig
    | OracleConfig
    | MysqlConfig
    | MariadbConfig
    | MssqlConfig
)
SEALED_CONFIG = "{}"
"""Stored in the plaintext `config` column once the config lives in `config_encrypted`."""


class ConnectionRow(msgspec.Struct, frozen=True, kw_only=True):
    id: str
    owner_user_id: str
    engine: Engine
    name: str
    config: AnyConfig
    secret_encrypted: bytes
    key_version: int
    created_at: int
    updated_at: int
    config_encrypted: bytes
    team_id: str | None = None
    visibility: str = "private"
    team_access: str = "none"


class StoredConnection(msgspec.Struct, frozen=True, kw_only=True):
    """A row as stored. `config_text` is plaintext JSON only for rows not yet sealed."""

    id: str
    owner_user_id: str
    engine: Engine
    name: str
    config_text: str
    secret_encrypted: bytes
    key_version: int
    created_at: int
    updated_at: int
    config_encrypted: bytes | None
    team_id: str | None = None
    visibility: str = "private"
    team_access: str = "none"


class ConnectionScriptRow(msgspec.Struct, frozen=True, kw_only=True):
    id: str
    title: str
    sql_text: str
    updated_at: int
    sql_text_encrypted: bytes | None = None


_SELECT_COLUMNS = (
    "id, owner_user_id, engine, name, config, secret_encrypted, key_version, "
    "created_at, updated_at, config_encrypted, team_id, visibility, team_access"
)
_INSERT_COLUMNS = (
    "id, owner_user_id, engine, name, config, secret_encrypted, key_version, "
    "created_at, updated_at, config_encrypted, team_id, visibility, team_access"
)


def _stored(values: Any) -> StoredConnection:
    return StoredConnection(
        id=values[0],
        owner_user_id=values[1],
        engine=values[2],
        name=values[3],
        config_text=values[4],
        secret_encrypted=values[5],
        key_version=values[6],
        created_at=values[7],
        updated_at=values[8],
        config_encrypted=values[9],
        team_id=values[10] if len(values) > 10 else None,
        visibility=values[11] if len(values) > 11 and values[11] else "private",
        team_access=values[12] if len(values) > 12 and values[12] else "none",
    )


def _script(values: Any) -> ConnectionScriptRow:
    return ConnectionScriptRow(
        id=values[0],
        title=values[1],
        sql_text=values[2],
        updated_at=values[3],
        sql_text_encrypted=values[4],
    )


def decode_config(text: str, engine: Engine = "couchbase") -> AnyConfig:
    if engine == "postgres":
        return msgspec.json.decode(text, type=PostgresConfig)
    if engine == "oracle":
        return msgspec.json.decode(text, type=OracleConfig)
    if engine == "mysql":
        return msgspec.json.decode(text, type=MysqlConfig)
    if engine == "mariadb":
        return msgspec.json.decode(text, type=MariadbConfig)
    if engine == "mssql":
        return msgspec.json.decode(text, type=MssqlConfig)
    return msgspec.json.decode(text, type=CouchbaseConfig)


def list_connections(
    conn: apsw.Connection, owner_user_id: str, team_id: str | None = None
) -> list[StoredConnection]:
    if team_id:
        query = f"""
            SELECT {_SELECT_COLUMNS} FROM workbook_connections
            WHERE owner_user_id = ?
               OR (team_id = ? AND visibility = 'team' AND team_access != 'none')
            ORDER BY updated_at DESC, name COLLATE NOCASE
        """
        params = (owner_user_id, team_id)
    else:
        query = f"""
            SELECT {_SELECT_COLUMNS} FROM workbook_connections
            WHERE owner_user_id = ?
            ORDER BY updated_at DESC, name COLLATE NOCASE
        """
        params = (owner_user_id,)
    return [_stored(values) for values in conn.cursor().execute(query, params)]


def get_connection(
    conn: apsw.Connection,
    owner_user_id: str,
    connection_id: str,
    team_id: str | None = None,
) -> StoredConnection | None:
    if team_id:
        query = f"""
            SELECT {_SELECT_COLUMNS} FROM workbook_connections
            WHERE id = ? AND (
                owner_user_id = ?
                OR (team_id = ? AND visibility = 'team' AND team_access != 'none')
            )
        """
        params = (connection_id, owner_user_id, team_id)
    else:
        query = f"SELECT {_SELECT_COLUMNS} FROM workbook_connections WHERE id = ? AND owner_user_id = ?"
        params = (connection_id, owner_user_id)

    values = conn.cursor().execute(query, params).fetchone()
    return _stored(values) if values else None


def get_connection_by_id(
    conn: apsw.Connection, connection_id: str
) -> StoredConnection | None:
    query = f"SELECT {_SELECT_COLUMNS} FROM workbook_connections WHERE id = ?"
    values = conn.cursor().execute(query, (connection_id,)).fetchone()
    return _stored(values) if values else None


def update_connection_sharing(
    conn: apsw.Connection,
    connection_id: str,
    team_id: str | None,
    visibility: str,
    team_access: str,
    now_ms: int,
) -> None:
    conn.cursor().execute(
        """
        UPDATE workbook_connections
        SET team_id = ?, visibility = ?, team_access = ?, updated_at = ?
        WHERE id = ?
        """,
        (team_id, visibility, team_access, now_ms, connection_id),
    )


def name_taken(
    conn: apsw.Connection, owner_user_id: str, name: str, exclude_id: str | None
) -> bool:
    row = (
        conn.cursor()
        .execute(
            """
            SELECT 1 FROM workbook_connections
            WHERE owner_user_id = ? AND name = ? COLLATE NOCASE AND id <> ?
            UNION ALL
            SELECT 1 FROM private_workbook_databases
            WHERE owner_user_id = ? AND name = ? COLLATE NOCASE
            LIMIT 1
            """,
            (owner_user_id, name, exclude_id or "", owner_user_id, name),
        )
        .fetchone()
    )
    return row is not None


def insert_connection(conn: apsw.Connection, row: ConnectionRow) -> None:
    conn.cursor().execute(
        f"INSERT INTO workbook_connections ({_INSERT_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (
            row.id,
            row.owner_user_id,
            row.engine,
            row.name,
            SEALED_CONFIG,
            row.secret_encrypted,
            row.key_version,
            row.created_at,
            row.updated_at,
            row.config_encrypted,
            row.team_id,
            row.visibility,
            row.team_access,
        ),
    )


def update_connection(conn: apsw.Connection, row: ConnectionRow) -> None:
    conn.cursor().execute(
        """
        UPDATE workbook_connections
        SET name = ?, config = ?, secret_encrypted = ?, key_version = ?, updated_at = ?,
            config_encrypted = ?
        WHERE id = ?
        """,
        (
            row.name,
            SEALED_CONFIG,
            row.secret_encrypted,
            row.key_version,
            row.updated_at,
            row.config_encrypted,
            row.id,
        ),
    )


def delete_connection(
    conn: apsw.Connection, connection_id: str, owner_user_id: str | None = None
) -> bool:
    if owner_user_id is not None:
        conn.cursor().execute(
            "DELETE FROM workbook_connections WHERE id = ? AND owner_user_id = ?",
            (connection_id, owner_user_id),
        )
    else:
        conn.cursor().execute(
            "DELETE FROM workbook_connections WHERE id = ?",
            (connection_id,),
        )
    return conn.changes() > 0


def list_connection_scripts(
    conn: apsw.Connection, owner_user_id: str, connection_id: str
) -> list[ConnectionScriptRow]:
    return [
        _script(values)
        for values in conn.cursor().execute(
            """
            SELECT id, title, sql_text, updated_at, sql_text_encrypted
            FROM workbook_connection_scripts
            WHERE owner_user_id = ? AND connection_id = ?
            ORDER BY updated_at DESC
            """,
            (owner_user_id, connection_id),
        )
    ]


def upsert_connection_script(
    conn: apsw.Connection,
    *,
    owner_user_id: str,
    connection_id: str,
    script_id: str | None,
    title: str,
    sql_text: str,
    now_ms: int,
    sql_text_encrypted: bytes,
    generated_id: str | None = None,
) -> ConnectionScriptRow | None:
    cursor = conn.cursor()
    if script_id is not None:
        cursor.execute(
            """
            UPDATE workbook_connection_scripts
            SET title = ?, sql_text = '', sql_text_encrypted = ?, updated_at = ?
            WHERE id = ? AND owner_user_id = ? AND connection_id = ?
            """,
            (
                title,
                sql_text_encrypted,
                now_ms,
                script_id,
                owner_user_id,
                connection_id,
            ),
        )
        if conn.changes() == 0:
            return None
        saved_id = script_id
    else:
        saved_id = generated_id or str(uuid_utils.uuid7())
        cursor.execute(
            """
            INSERT INTO workbook_connection_scripts
              (id, connection_id, owner_user_id, title, sql_text, sql_text_encrypted,
               created_at, updated_at)
            VALUES (?, ?, ?, ?, '', ?, ?, ?)
            """,
            (
                saved_id,
                connection_id,
                owner_user_id,
                title,
                sql_text_encrypted,
                now_ms,
                now_ms,
            ),
        )
    return ConnectionScriptRow(
        id=saved_id,
        title=title,
        sql_text=sql_text,
        updated_at=now_ms,
        sql_text_encrypted=sql_text_encrypted,
    )


def unsealed_connections(conn: apsw.Connection) -> list[tuple[str, str, bytes | None]]:
    """Rows that still carry a plaintext config: `(id, config, config_encrypted)`."""
    return [
        (values[0], values[1], values[2])
        for values in conn.cursor().execute(
            "SELECT id, config, config_encrypted FROM workbook_connections "
            "WHERE config <> ? OR config_encrypted IS NULL",
            (SEALED_CONFIG,),
        )
    ]


def unsealed_scripts(conn: apsw.Connection) -> list[tuple[str, str, bytes | None]]:
    """Scripts that still carry plaintext SQL: `(id, sql_text, sql_text_encrypted)`."""
    return [
        (values[0], values[1], values[2])
        for values in conn.cursor().execute(
            "SELECT id, sql_text, sql_text_encrypted FROM workbook_connection_scripts "
            "WHERE sql_text <> '' OR sql_text_encrypted IS NULL"
        )
    ]


def seal_connection_config(
    conn: apsw.Connection, connection_id: str, sealed: bytes
) -> None:
    conn.cursor().execute(
        "UPDATE workbook_connections SET config = ?, config_encrypted = ? WHERE id = ?",
        (SEALED_CONFIG, sealed, connection_id),
    )


def seal_script_text(conn: apsw.Connection, script_id: str, sealed: bytes) -> None:
    conn.cursor().execute(
        "UPDATE workbook_connection_scripts SET sql_text = '', sql_text_encrypted = ? "
        "WHERE id = ?",
        (sealed, script_id),
    )
