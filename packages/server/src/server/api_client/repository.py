from typing import Any, cast

import apsw
import msgspec

from server.api_client.schemas import HttpMethod, TeamAccess

_COLLECTION_COLUMNS = """
    c.id, c.owner_user_id, o.full_name, c.team_id, c.team_access, c.name,
    c.description, c.content_encrypted, c.key_version, c.revision,
    c.created_at, c.updated_at, u.full_name,
    (SELECT COUNT(*) FROM api_client_requests r WHERE r.collection_id = c.id) AS req_count
"""
_COLLECTION_FROM = """
    FROM api_client_collections c
    JOIN users o ON o.id = c.owner_user_id
    LEFT JOIN users u ON u.id = c.updated_by
"""


class CollectionRow(msgspec.Struct, frozen=True, kw_only=True):
    id: str
    owner_user_id: str
    owner_name: str
    team_id: str | None
    team_access: TeamAccess
    name: str
    description: str | None
    content_encrypted: bytes
    key_version: int
    revision: int
    created_at: int
    updated_at: int
    updated_by_name: str | None
    request_count: int


def _collection_row(raw: Any) -> CollectionRow:
    return CollectionRow(
        id=str(raw[0]),
        owner_user_id=str(raw[1]),
        owner_name=str(raw[2]),
        team_id=cast(str | None, raw[3]),
        team_access=cast(TeamAccess, raw[4]),
        name=str(raw[5]),
        description=cast(str | None, raw[6]),
        content_encrypted=bytes(raw[7]),
        key_version=int(raw[8]),
        revision=int(raw[9]),
        created_at=int(raw[10]),
        updated_at=int(raw[11]),
        updated_by_name=cast(str | None, raw[12]),
        request_count=int(raw[13]),
    )


def list_visible_collections(
    conn: apsw.Connection, user_id: str, team_id: str | None
) -> list[CollectionRow]:
    rows = conn.cursor().execute(
        f"""
        SELECT {_COLLECTION_COLUMNS} {_COLLECTION_FROM}
        WHERE c.owner_user_id = ?
           OR (? IS NOT NULL AND c.team_id = ? AND c.team_access <> 'none')
        ORDER BY c.updated_at DESC
        """,
        (user_id, team_id, team_id),
    )
    return [_collection_row(raw) for raw in rows.fetchall()]


def get_collection(conn: apsw.Connection, collection_id: str) -> CollectionRow | None:
    raw = (
        conn.cursor()
        .execute(
            f"SELECT {_COLLECTION_COLUMNS} {_COLLECTION_FROM} WHERE c.id = ?",
            (collection_id,),
        )
        .fetchone()
    )
    return _collection_row(raw) if raw else None


class CollectionAcl(msgspec.Struct, frozen=True, kw_only=True):
    id: str
    owner_user_id: str
    team_id: str | None
    team_access: TeamAccess


def get_collection_acl(
    conn: apsw.Connection, collection_id: str
) -> CollectionAcl | None:
    raw = (
        conn.cursor()
        .execute(
            "SELECT id, owner_user_id, team_id, team_access FROM api_client_collections WHERE id = ?",
            (collection_id,),
        )
        .fetchone()
    )
    if raw is None:
        return None
    return CollectionAcl(
        id=str(raw[0]),
        owner_user_id=str(raw[1]),
        team_id=cast(str | None, raw[2]),
        team_access=cast(TeamAccess, raw[3]),
    )


def insert_collection(
    conn: apsw.Connection,
    *,
    collection_id: str,
    owner_user_id: str,
    team_id: str | None,
    team_access: TeamAccess,
    name: str,
    description: str | None,
    content_encrypted: bytes,
    key_version: int,
    now: int,
) -> None:
    conn.cursor().execute(
        """
        INSERT INTO api_client_collections (
          id, owner_user_id, team_id, team_access, name, description,
          content_encrypted, key_version, revision, created_at, updated_at, updated_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
        """,
        (
            collection_id,
            owner_user_id,
            team_id,
            team_access,
            name,
            description,
            content_encrypted,
            key_version,
            now,
            now,
            owner_user_id,
        ),
    )


def update_collection_content(
    conn: apsw.Connection,
    *,
    collection_id: str,
    name: str,
    description: str | None,
    content_encrypted: bytes,
    key_version: int,
    expected_revision: int,
    now: int,
    actor_id: str,
) -> bool:
    cursor = conn.cursor()
    cursor.execute(
        """
        UPDATE api_client_collections
        SET name = ?, description = ?, content_encrypted = ?, key_version = ?,
            revision = revision + 1, updated_at = ?, updated_by = ?
        WHERE id = ? AND revision = ?
        """,
        (
            name,
            description,
            content_encrypted,
            key_version,
            now,
            actor_id,
            collection_id,
            expected_revision,
        ),
    )
    return conn.changes() == 1


def update_collection_meta(
    conn: apsw.Connection,
    *,
    collection_id: str,
    name: str,
    description: str | None,
    expected_revision: int,
    now: int,
    actor_id: str,
) -> bool:
    """Update only collection name/description without touching content_encrypted."""
    conn.cursor().execute(
        """
        UPDATE api_client_collections
        SET name = ?, description = ?, revision = revision + 1,
            updated_at = ?, updated_by = ?
        WHERE id = ? AND revision = ?
        """,
        (name, description, now, actor_id, collection_id, expected_revision),
    )
    return conn.changes() == 1


def update_collection_sharing(
    conn: apsw.Connection,
    *,
    collection_id: str,
    team_id: str | None,
    team_access: TeamAccess,
    now: int,
    actor_id: str,
) -> None:
    conn.cursor().execute(
        """
        UPDATE api_client_collections
        SET team_id = ?, team_access = ?, updated_at = ?, updated_by = ?
        WHERE id = ?
        """,
        (team_id, team_access, now, actor_id, collection_id),
    )


def delete_collection(conn: apsw.Connection, collection_id: str) -> None:
    conn.cursor().execute(
        "DELETE FROM api_client_collections WHERE id = ?", (collection_id,)
    )


# --- REQUESTS ---

_REQUEST_COLUMNS = """
    id, collection_id, owner_user_id, folder, name, method, url,
    data_encrypted, key_version, sort_order, created_at, updated_at,
    body_type, timeout_seconds, follow_redirects, tls_verify,
    route_mode, tunnel_id, tunnel_target_id, body_blob_id, schema_v
"""


class RequestRow(msgspec.Struct, frozen=True, kw_only=True):
    id: str
    collection_id: str
    owner_user_id: str
    folder: str | None
    name: str
    method: HttpMethod
    url: str
    data_encrypted: bytes
    key_version: int
    sort_order: int
    created_at: int
    updated_at: int
    body_type: str = "none"
    timeout_seconds: float = 30.0
    follow_redirects: bool = True
    tls_verify: bool = True
    route_mode: str | None = None
    tunnel_id: str | None = None
    tunnel_target_id: str | None = None
    body_blob_id: str | None = None
    schema_v: int = 1


def _request_row(raw: Any) -> RequestRow:
    return RequestRow(
        id=str(raw[0]),
        collection_id=str(raw[1]),
        owner_user_id=str(raw[2]),
        folder=cast(str | None, raw[3]),
        name=str(raw[4]),
        method=cast(HttpMethod, raw[5]),
        url=str(raw[6]),
        data_encrypted=bytes(raw[7]),
        key_version=int(raw[8]),
        sort_order=int(raw[9]),
        created_at=int(raw[10]),
        updated_at=int(raw[11]),
        body_type=str(raw[12] or "none"),
        timeout_seconds=float(raw[13] if raw[13] is not None else 30.0),
        follow_redirects=bool(raw[14] if raw[14] is not None else 1),
        tls_verify=bool(raw[15] if raw[15] is not None else 1),
        route_mode=cast(str | None, raw[16]),
        tunnel_id=cast(str | None, raw[17]),
        tunnel_target_id=cast(str | None, raw[18]),
        body_blob_id=cast(str | None, raw[19]),
        schema_v=int(raw[20] or 1),
    )


def list_requests_for_collection(
    conn: apsw.Connection, collection_id: str
) -> list[RequestRow]:
    rows = conn.cursor().execute(
        f"SELECT {_REQUEST_COLUMNS} FROM api_client_requests WHERE collection_id = ? ORDER BY sort_order ASC, created_at ASC",
        (collection_id,),
    )
    return [_request_row(raw) for raw in rows.fetchall()]


def get_request(conn: apsw.Connection, request_id: str) -> RequestRow | None:
    raw = (
        conn.cursor()
        .execute(
            f"SELECT {_REQUEST_COLUMNS} FROM api_client_requests WHERE id = ?",
            (request_id,),
        )
        .fetchone()
    )
    return _request_row(raw) if raw else None


def insert_request(
    conn: apsw.Connection,
    *,
    request_id: str,
    collection_id: str,
    owner_user_id: str,
    folder: str | None,
    name: str,
    method: str,
    url: str,
    data_encrypted: bytes,
    key_version: int,
    sort_order: int,
    now: int,
    body_type: str = "none",
    timeout_seconds: float = 30.0,
    follow_redirects: bool = True,
    tls_verify: bool = True,
    route_mode: str | None = None,
    tunnel_id: str | None = None,
    tunnel_target_id: str | None = None,
    body_blob_id: str | None = None,
    schema_v: int = 2,
) -> None:
    conn.cursor().execute(
        """
        INSERT INTO api_client_requests (
          id, collection_id, owner_user_id, folder, name, method, url,
          data_encrypted, key_version, sort_order, created_at, updated_at,
          body_type, timeout_seconds, follow_redirects, tls_verify,
          route_mode, tunnel_id, tunnel_target_id, body_blob_id, schema_v
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            request_id,
            collection_id,
            owner_user_id,
            folder,
            name,
            method,
            url,
            data_encrypted,
            key_version,
            sort_order,
            now,
            now,
            body_type,
            float(timeout_seconds),
            1 if follow_redirects else 0,
            1 if tls_verify else 0,
            route_mode,
            tunnel_id,
            tunnel_target_id,
            body_blob_id,
            schema_v,
        ),
    )


def update_request(
    conn: apsw.Connection,
    *,
    request_id: str,
    folder: str | None,
    name: str,
    method: str,
    url: str,
    data_encrypted: bytes,
    key_version: int,
    sort_order: int,
    now: int,
    body_type: str = "none",
    timeout_seconds: float = 30.0,
    follow_redirects: bool = True,
    tls_verify: bool = True,
    route_mode: str | None = None,
    tunnel_id: str | None = None,
    tunnel_target_id: str | None = None,
    body_blob_id: str | None = None,
    schema_v: int = 2,
) -> None:
    conn.cursor().execute(
        """
        UPDATE api_client_requests
        SET folder = ?, name = ?, method = ?, url = ?, data_encrypted = ?,
            key_version = ?, sort_order = ?, updated_at = ?,
            body_type = ?, timeout_seconds = ?, follow_redirects = ?, tls_verify = ?,
            route_mode = ?, tunnel_id = ?, tunnel_target_id = ?, body_blob_id = ?,
            schema_v = ?
        WHERE id = ?
        """,
        (
            folder,
            name,
            method,
            url,
            data_encrypted,
            key_version,
            sort_order,
            now,
            body_type,
            float(timeout_seconds),
            1 if follow_redirects else 0,
            1 if tls_verify else 0,
            route_mode,
            tunnel_id,
            tunnel_target_id,
            body_blob_id,
            schema_v,
            request_id,
        ),
    )


def update_request_columns(
    conn: apsw.Connection,
    *,
    request_id: str,
    fields: dict[str, Any],
) -> None:
    """Update a validated subset of typed columns on api_client_requests (zero blob rewrite)."""
    allowed = {
        "folder",
        "name",
        "method",
        "url",
        "sort_order",
        "body_type",
        "timeout_seconds",
        "follow_redirects",
        "tls_verify",
        "route_mode",
        "tunnel_id",
        "tunnel_target_id",
        "body_blob_id",
        "data_encrypted",
        "key_version",
        "schema_v",
        "updated_at",
    }
    unknown = set(fields) - allowed
    if unknown:
        raise ValueError(f"Unknown api_client_requests fields: {sorted(unknown)}")
    if not fields:
        return
    assignments = ", ".join(f"{k} = ?" for k in fields)
    conn.cursor().execute(
        f"UPDATE api_client_requests SET {assignments} WHERE id = ?",
        (*fields.values(), request_id),
    )


def delete_request(conn: apsw.Connection, request_id: str) -> None:
    conn.cursor().execute("DELETE FROM api_client_requests WHERE id = ?", (request_id,))


def next_request_sort_order(conn: apsw.Connection, collection_id: str) -> int:
    raw = (
        conn.cursor()
        .execute(
            "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM api_client_requests WHERE collection_id = ?",
            (collection_id,),
        )
        .fetchone()
    )
    return int(raw[0]) if raw else 0


def move_request(
    conn: apsw.Connection,
    *,
    request_id: str,
    collection_id: str,
    folder: str | None,
    sort_order: int,
    now: int,
) -> None:
    conn.cursor().execute(
        """
        UPDATE api_client_requests
        SET collection_id = ?, folder = ?, sort_order = ?, updated_at = ?
        WHERE id = ?
        """,
        (collection_id, folder, sort_order, now, request_id),
    )


def reorder_requests(
    conn: apsw.Connection,
    *,
    collection_id: str,
    request_ids: list[str],
    folder: str | None = None,
    update_folder: bool = False,
    now: int,
) -> None:
    cur = conn.cursor()
    for idx, req_id in enumerate(request_ids):
        if update_folder:
            cur.execute(
                """
                UPDATE api_client_requests
                SET sort_order = ?, folder = ?, updated_at = ?
                WHERE id = ? AND collection_id = ?
                """,
                (idx, folder, now, req_id, collection_id),
            )
        else:
            cur.execute(
                """
                UPDATE api_client_requests
                SET sort_order = ?, updated_at = ?
                WHERE id = ? AND collection_id = ?
                """,
                (idx, now, req_id, collection_id),
            )


# --- ENVIRONMENTS ---

_ENV_COLUMNS = """
    e.id, e.owner_user_id, o.full_name, e.team_id, e.team_access, e.name,
    e.variables_encrypted, e.key_version, e.created_at, e.updated_at
"""
_ENV_FROM = """
    FROM api_client_environments e
    JOIN users o ON o.id = e.owner_user_id
"""


class EnvironmentRow(msgspec.Struct, frozen=True, kw_only=True):
    id: str
    owner_user_id: str
    owner_name: str
    team_id: str | None
    team_access: TeamAccess
    name: str
    variables_encrypted: bytes
    key_version: int
    created_at: int
    updated_at: int


def _env_row(raw: Any) -> EnvironmentRow:
    return EnvironmentRow(
        id=str(raw[0]),
        owner_user_id=str(raw[1]),
        owner_name=str(raw[2]),
        team_id=cast(str | None, raw[3]),
        team_access=cast(TeamAccess, raw[4]),
        name=str(raw[5]),
        variables_encrypted=bytes(raw[6]),
        key_version=int(raw[7]),
        created_at=int(raw[8]),
        updated_at=int(raw[9]),
    )


def list_visible_environments(
    conn: apsw.Connection, user_id: str, team_id: str | None
) -> list[EnvironmentRow]:
    rows = conn.cursor().execute(
        f"""
        SELECT {_ENV_COLUMNS} {_ENV_FROM}
        WHERE e.owner_user_id = ?
           OR (? IS NOT NULL AND e.team_id = ? AND e.team_access <> 'none')
        ORDER BY e.updated_at DESC
        """,
        (user_id, team_id, team_id),
    )
    return [_env_row(raw) for raw in rows.fetchall()]


def get_environment(
    conn: apsw.Connection, environment_id: str
) -> EnvironmentRow | None:
    raw = (
        conn.cursor()
        .execute(
            f"SELECT {_ENV_COLUMNS} {_ENV_FROM} WHERE e.id = ?",
            (environment_id,),
        )
        .fetchone()
    )
    return _env_row(raw) if raw else None


def get_environment_acl(
    conn: apsw.Connection, environment_id: str
) -> CollectionAcl | None:
    raw = (
        conn.cursor()
        .execute(
            "SELECT id, owner_user_id, team_id, team_access FROM api_client_environments WHERE id = ?",
            (environment_id,),
        )
        .fetchone()
    )
    if raw is None:
        return None
    return CollectionAcl(
        id=str(raw[0]),
        owner_user_id=str(raw[1]),
        team_id=cast(str | None, raw[2]),
        team_access=cast(TeamAccess, raw[3]),
    )


def insert_environment(
    conn: apsw.Connection,
    *,
    environment_id: str,
    owner_user_id: str,
    team_id: str | None,
    team_access: TeamAccess,
    name: str,
    variables_encrypted: bytes,
    key_version: int,
    now: int,
) -> None:
    conn.cursor().execute(
        """
        INSERT INTO api_client_environments (
          id, owner_user_id, team_id, team_access, name,
          variables_encrypted, key_version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            environment_id,
            owner_user_id,
            team_id,
            team_access,
            name,
            variables_encrypted,
            key_version,
            now,
            now,
        ),
    )


def update_environment(
    conn: apsw.Connection,
    *,
    environment_id: str,
    name: str,
    variables_encrypted: bytes,
    key_version: int,
    now: int,
) -> None:
    conn.cursor().execute(
        """
        UPDATE api_client_environments
        SET name = ?, variables_encrypted = ?, key_version = ?, updated_at = ?
        WHERE id = ?
        """,
        (name, variables_encrypted, key_version, now, environment_id),
    )


def update_environment_sharing(
    conn: apsw.Connection,
    *,
    environment_id: str,
    team_id: str | None,
    team_access: TeamAccess,
    now: int,
) -> None:
    conn.cursor().execute(
        "UPDATE api_client_environments SET team_id = ?, team_access = ?, updated_at = ? WHERE id = ?",
        (team_id, team_access, now, environment_id),
    )


def delete_environment(conn: apsw.Connection, environment_id: str) -> None:
    conn.cursor().execute(
        "DELETE FROM api_client_environments WHERE id = ?", (environment_id,)
    )


def get_environment_secrets(
    conn: apsw.Connection, environment_id: str, user_id: str
) -> tuple[bytes, int] | None:
    raw = (
        conn.cursor()
        .execute(
            "SELECT secrets_encrypted, key_version FROM api_client_environment_secrets WHERE environment_id = ? AND user_id = ?",
            (environment_id, user_id),
        )
        .fetchone()
    )
    if raw is None:
        return None
    return bytes(raw[0]), int(raw[1])


def upsert_environment_secrets(
    conn: apsw.Connection,
    *,
    environment_id: str,
    user_id: str,
    secrets_encrypted: bytes,
    key_version: int,
    now: int,
) -> None:
    conn.cursor().execute(
        """
        INSERT INTO api_client_environment_secrets (
          environment_id, user_id, secrets_encrypted, key_version, updated_at
        ) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (environment_id, user_id) DO UPDATE SET
          secrets_encrypted = excluded.secrets_encrypted,
          key_version = excluded.key_version,
          updated_at = excluded.updated_at
        """,
        (environment_id, user_id, secrets_encrypted, key_version, now),
    )


# --- HISTORY ---


class HistoryRow(msgspec.Struct, frozen=True, kw_only=True):
    id: str
    user_id: str
    collection_id: str | None
    request_id: str | None
    method: HttpMethod
    url: str
    status: int | None
    duration_ms: int
    size_bytes: int
    error_code: str | None
    detail_encrypted: bytes
    key_version: int
    created_at: int


def insert_history_entry(
    conn: apsw.Connection,
    *,
    history_id: str,
    user_id: str,
    collection_id: str | None,
    request_id: str | None,
    method: str,
    url: str,
    status: int | None,
    duration_ms: int,
    size_bytes: int,
    error_code: str | None,
    detail_encrypted: bytes,
    key_version: int,
    now: int,
) -> None:
    conn.cursor().execute(
        """
        INSERT INTO api_client_history (
          id, user_id, collection_id, request_id, method, url, status,
          duration_ms, size_bytes, error_code, detail_encrypted, key_version, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            history_id,
            user_id,
            collection_id,
            request_id,
            method,
            url,
            status,
            duration_ms,
            size_bytes,
            error_code,
            detail_encrypted,
            key_version,
            now,
        ),
    )


def list_history(
    conn: apsw.Connection, user_id: str, limit: int = 50
) -> list[HistoryRow]:
    rows = conn.cursor().execute(
        """
        SELECT id, user_id, collection_id, request_id, method, url, status,
               duration_ms, size_bytes, error_code, detail_encrypted, key_version, created_at
        FROM api_client_history
        WHERE user_id = ?
        ORDER BY created_at DESC
        LIMIT ?
        """,
        (user_id, limit),
    )
    return [
        HistoryRow(
            id=str(r[0]),
            user_id=str(r[1]),
            collection_id=cast(str | None, r[2]),
            request_id=cast(str | None, r[3]),
            method=cast(HttpMethod, r[4]),
            url=str(r[5]),
            status=cast(int | None, r[6]),
            duration_ms=cast(int, r[7]),
            size_bytes=cast(int, r[8]),
            error_code=cast(str | None, r[9]),
            detail_encrypted=cast(bytes, r[10]),
            key_version=cast(int, r[11]),
            created_at=cast(int, r[12]),
        )
        for r in rows.fetchall()
    ]


def get_history_detail(
    conn: apsw.Connection, history_id: str, user_id: str
) -> HistoryRow | None:
    raw = (
        conn.cursor()
        .execute(
            """
        SELECT id, user_id, collection_id, request_id, method, url, status,
               duration_ms, size_bytes, error_code, detail_encrypted, key_version, created_at
        FROM api_client_history
        WHERE id = ? AND user_id = ?
        """,
            (history_id, user_id),
        )
        .fetchone()
    )
    if not raw:
        return None
    return HistoryRow(
        id=str(raw[0]),
        user_id=str(raw[1]),
        collection_id=cast(str | None, raw[2]),
        request_id=cast(str | None, raw[3]),
        method=cast(HttpMethod, raw[4]),
        url=str(raw[5]),
        status=cast(int | None, raw[6]),
        duration_ms=int(raw[7]),
        size_bytes=int(raw[8]),
        error_code=cast(str | None, raw[9]),
        detail_encrypted=bytes(raw[10]),
        key_version=int(raw[11]),
        created_at=int(raw[12]),
    )


def prune_history(conn: apsw.Connection, user_id: str, keep: int) -> None:
    # Fast amortized check: only run DELETE once user exceeds keep + 25 rows.
    raw = (
        conn.cursor()
        .execute(
            "SELECT COUNT(*) FROM api_client_history WHERE user_id = ?",
            (user_id,),
        )
        .fetchone()
    )
    if raw is None or int(raw[0]) <= keep + 25:
        return
    conn.cursor().execute(
        """
        DELETE FROM api_client_history
        WHERE user_id = ? AND id NOT IN (
          SELECT id FROM api_client_history
          WHERE user_id = ?
          ORDER BY created_at DESC
          LIMIT ?
        )
        """,
        (user_id, user_id, keep),
    )


def clear_history(
    conn: apsw.Connection, user_id: str, history_id: str | None = None
) -> None:
    if history_id:
        conn.cursor().execute(
            "DELETE FROM api_client_history WHERE id = ? AND user_id = ?",
            (history_id, user_id),
        )
    else:
        conn.cursor().execute(
            "DELETE FROM api_client_history WHERE user_id = ?", (user_id,)
        )
