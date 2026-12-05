import base64
import time
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import apsw
import msgspec
import uuid_utils

from server.api_studio.schemas import HistoryDetail, HistoryEntry, HistoryHeader
from server.api_studio.service import WorkspaceService
from server.auth.actor import Actor
from server.database.connection import open_connection
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.paths import get_db_path
from server.proxy.schemas import ExchangeRecord
from server.tunnels.vault import KEY_VERSION, TunnelVault

MAX_ENTRIES = 200
MAX_STORED_BODY = 256 * 1024
REDACTED = "[redacted]"
_TABLE = "api_request_history"
_SENSITIVE_HEADERS = frozenset(
    {
        "authorization",
        "proxy-authorization",
        "cookie",
        "set-cookie",
        "x-api-key",
        "api-key",
        "x-auth-token",
        "x-csrf-token",
    }
)
_SENSITIVE_PARAMS = frozenset(
    {
        "access_token",
        "api_key",
        "apikey",
        "client_secret",
        "code",
        "key",
        "password",
        "refresh_token",
        "secret",
        "sig",
        "signature",
        "token",
    }
)


class _Summary(msgspec.Struct, frozen=True, kw_only=True):
    url: str
    label: str | None


class _Detail(msgspec.Struct, frozen=True, kw_only=True):
    request_headers: list[tuple[str, str]]
    request_body: bytes | None
    request_truncated: bool
    response_headers: list[tuple[str, str]]
    response_body: bytes | None
    response_truncated: bool
    error_message: str | None


def redact_headers(headers: list[tuple[str, str]]) -> list[tuple[str, str]]:
    return [
        (name, REDACTED if name.lower() in _SENSITIVE_HEADERS else value)
        for name, value in headers
    ]


def redact_url(url: str) -> str:
    parts = urlsplit(url)
    if not parts.query:
        return url
    pairs = [
        (key, REDACTED if key.lower() in _SENSITIVE_PARAMS else value)
        for key, value in parse_qsl(parts.query, keep_blank_values=True)
    ]
    return urlunsplit(parts._replace(query=urlencode(pairs, safe="[]")))


def _clip(body: bytes | None) -> tuple[bytes | None, bool]:
    if body is None:
        return None, False
    if len(body) > MAX_STORED_BODY:
        return body[:MAX_STORED_BODY], True
    return body, False


def _b64(body: bytes | None) -> str | None:
    return None if body is None else base64.b64encode(body).decode("ascii")


class HistoryService:
    """Each user's own request history per API Studio workspace.

    History is private: team members sharing a workspace never see each other's
    entries. Credentials are redacted before storage and rows are encrypted.
    """

    def __init__(
        self, writer: DatabaseWriter, vault: TunnelVault, workspaces: WorkspaceService
    ) -> None:
        self.writer = writer
        self.vault = vault
        self.workspaces = workspaces

    @staticmethod
    def _conn() -> apsw.Connection:
        return open_connection(get_db_path())

    def _seal(self, entry_id: str, purpose: str, value: msgspec.Struct) -> bytes:
        return self.vault.seal(value, table=_TABLE, row_id=entry_id, purpose=purpose)

    def _open[T: msgspec.Struct](
        self, entry_id: str, purpose: str, blob: bytes, kind: type[T], key_version: int
    ) -> T | None:
        try:
            return self.vault.open(
                blob,
                kind,
                table=_TABLE,
                row_id=entry_id,
                purpose=purpose,
                key_version=key_version,
            )
        except ValueError:
            return None

    def _require(self, conn: apsw.Connection, actor: Actor, workspace_id: str) -> None:
        if self.workspaces.access(conn, actor, workspace_id) is None:
            raise TesterError("api_studio.not_found", "Workspace not found.", 404)

    async def record(self, actor: Actor, record: ExchangeRecord) -> str | None:
        entry_id = str(uuid_utils.uuid7())
        request_body, request_truncated = _clip(record.request_body)
        response_body, response_truncated = _clip(record.response_body)
        summary = self._seal(
            entry_id,
            "summary",
            _Summary(url=redact_url(record.url), label=record.label),
        )
        detail = self._seal(
            entry_id,
            "detail",
            _Detail(
                request_headers=redact_headers(record.request_headers),
                request_body=request_body,
                request_truncated=request_truncated,
                response_headers=redact_headers(record.response_headers),
                response_body=response_body,
                response_truncated=response_truncated,
                error_message=record.error_message,
            ),
        )
        now = int(time.time() * 1000)

        def write(conn: apsw.Connection) -> str | None:
            if self.workspaces.access(conn, actor, record.workspace_id) is None:
                return None
            cursor = conn.cursor()
            cursor.execute(
                """
                INSERT INTO api_request_history (
                    id, user_id, workspace_id, operation_key, method, status, error_code,
                    duration_ms, size_bytes, tunnel_target_id, summary_encrypted,
                    detail_encrypted, key_version, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    entry_id,
                    actor.user_id,
                    record.workspace_id,
                    record.operation_key,
                    record.method,
                    record.status,
                    record.error_code,
                    record.duration_ms,
                    len(record.response_body or b""),
                    record.tunnel_target_id,
                    summary,
                    detail,
                    KEY_VERSION,
                    now,
                ),
            )
            cursor.execute(
                """
                DELETE FROM api_request_history
                WHERE user_id = ? AND workspace_id = ? AND id NOT IN (
                    SELECT id FROM api_request_history
                    WHERE user_id = ? AND workspace_id = ?
                    ORDER BY created_at DESC, id DESC LIMIT ?
                )
                """,
                (
                    actor.user_id,
                    record.workspace_id,
                    actor.user_id,
                    record.workspace_id,
                    MAX_ENTRIES,
                ),
            )
            return entry_id

        return await self.writer.execute_write(write)

    def _entry(self, raw: Any) -> HistoryEntry:
        summary = self._open(
            str(raw[0]), "summary", bytes(raw[10]), _Summary, int(raw[11])
        )
        return HistoryEntry(
            id=str(raw[0]),
            workspace_id=str(raw[1]),
            operation_key=raw[2],
            label=summary.label if summary else None,
            method=str(raw[3]),
            url=summary.url if summary else "",
            status=raw[4],
            error_code=raw[5],
            duration_ms=int(raw[6]),
            size_bytes=int(raw[7]),
            tunnel_target_id=raw[8],
            created_at=int(raw[9]),
        )

    _COLUMNS = (
        "id, workspace_id, operation_key, method, status, error_code, duration_ms, "
        "size_bytes, tunnel_target_id, created_at, summary_encrypted, key_version"
    )

    def entries(
        self,
        actor: Actor,
        workspace_id: str,
        *,
        operation_key: str | None = None,
        limit: int = 50,
    ) -> list[HistoryEntry]:
        limit = max(1, min(limit, MAX_ENTRIES))
        conn = self._conn()
        try:
            self._require(conn, actor, workspace_id)
            rows = (
                conn.cursor()
                .execute(
                    f"""
                SELECT {self._COLUMNS} FROM api_request_history
                WHERE user_id = ? AND workspace_id = ? AND (? IS NULL OR operation_key = ?)
                ORDER BY created_at DESC, id DESC LIMIT ?
                """,
                    (actor.user_id, workspace_id, operation_key, operation_key, limit),
                )
                .fetchall()
            )
            return [self._entry(raw) for raw in rows]
        finally:
            conn.close()

    def get(self, actor: Actor, workspace_id: str, entry_id: str) -> HistoryDetail:
        conn = self._conn()
        try:
            self._require(conn, actor, workspace_id)
            raw = (
                conn.cursor()
                .execute(
                    f"""
                SELECT {self._COLUMNS}, detail_encrypted FROM api_request_history
                WHERE id = ? AND user_id = ? AND workspace_id = ?
                """,
                    (entry_id, actor.user_id, workspace_id),
                )
                .fetchone()
            )
        finally:
            conn.close()
        if raw is None:
            raise TesterError(
                "api_studio.history_not_found", "History entry not found.", 404
            )
        detail = self._open(entry_id, "detail", bytes(raw[12]), _Detail, int(raw[11]))
        if detail is None:
            raise TesterError(
                "api_studio.content_unavailable",
                "This history entry can't be decrypted with the current server key.",
                409,
            )
        return HistoryDetail(
            entry=self._entry(raw),
            request_headers=[
                HistoryHeader(name, value) for name, value in detail.request_headers
            ],
            request_body_base64=_b64(detail.request_body),
            request_body_truncated=detail.request_truncated,
            response_headers=[
                HistoryHeader(name, value) for name, value in detail.response_headers
            ],
            response_body_base64=_b64(detail.response_body),
            response_body_truncated=detail.response_truncated,
            error_message=detail.error_message,
        )

    async def clear(
        self, actor: Actor, workspace_id: str, entry_id: str | None = None
    ) -> int:
        def write(conn: apsw.Connection) -> int:
            self._require(conn, actor, workspace_id)
            conn.cursor().execute(
                """
                DELETE FROM api_request_history
                WHERE user_id = ? AND workspace_id = ? AND (? IS NULL OR id = ?)
                """,
                (actor.user_id, workspace_id, entry_id, entry_id),
            )
            return conn.changes()

        return await self.writer.execute_write(write)
