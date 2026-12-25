import base64
import binascii
import contextlib
import logging
import re
import secrets
import time
from collections.abc import Callable
from typing import Any, Literal
from urllib.parse import urlencode, urlsplit, urlunsplit

import apsw
import msgspec
import uuid_utils

from server.api_client.repository import (
    CollectionAcl,
    EnvironmentRow,
    clear_history,
    delete_collection,
    delete_environment,
    delete_request,
    get_collection,
    get_collection_acl,
    get_environment,
    get_environment_acl,
    get_environment_secrets,
    get_history_detail,
    get_request,
    insert_collection,
    insert_environment,
    insert_history_entry,
    insert_request,
    list_history,
    list_requests_for_collection,
    list_visible_collections,
    list_visible_environments,
    move_request,
    next_request_sort_order,
    prune_history,
    reorder_requests,
    update_collection_content,
    update_collection_sharing,
    update_environment,
    update_environment_sharing,
    update_request,
    upsert_environment_secrets,
)
from server.api_client.schemas import (
    Access,
    AuthConfig,
    CollectionContent,
    CollectionDetail,
    CollectionOwner,
    CollectionSummary,
    CreateCollectionRequest,
    CreateEnvironmentRequest,
    CreateRequestInput,
    DuplicateCollectionInput,
    DuplicateRequestInput,
    EnvironmentDetail,
    EnvironmentSummary,
    EnvironmentVariable,
    ExecuteRequestInput,
    ExecuteResponseOutput,
    HeaderItem,
    HistoryDetailOutput,
    HistoryEntrySummary,
    KeyValue,
    MoveRequestInput,
    ReorderRequestsInput,
    RequestData,
    RequestDetail,
    RequestSummary,
    ResponseHeader,
    SaveEnvironmentSecretsRequest,
    ShareResourceRequest,
    TeamAccess,
    UpdateCollectionRequest,
    UpdateEnvironmentRequest,
    UpdateRequestInput,
)
from server.auth.actor import Actor
from server.auth.repository import get_user_team_membership
from server.database.connection import open_connection
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.paths import get_db_path
from server.proxy.schemas import ProxyHeader, ProxyRequest, ProxyResponse
from server.proxy.service import MAX_TIMEOUT_SECONDS, ProxyService
from server.tunnels.vault import KEY_VERSION, TunnelVault

logger = logging.getLogger(__name__)

MAX_HISTORY_PER_USER = 500
HISTORY_BODY_CHARS = 512 * 1024

_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_VAR_PATTERN = re.compile(r"\{\{\s*(\$?[A-Za-z0-9_.-]+)\s*\}\}")
_SEQ_PATTERN = re.compile(
    r"\{\{\s*\$seq\(\s*['\"]?([A-Za-z_][A-Za-z0-9_.-]*)['\"]?\s*\)\s*\}\}"
)
_DYNAMIC_VARIABLES: dict[str, Callable[[], str]] = {
    "$timestamp": lambda: str(int(time.time())),
    "$isoTimestamp": lambda: time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    "$guid": lambda: str(uuid_utils.uuid4()),
    "$randomInt": lambda: str(secrets.randbelow(1001)),
}
_TABLE_COLLECTION = "api_client_collections"
_TABLE_REQUEST = "api_client_requests"
_TABLE_ENV = "api_client_environments"
_TABLE_ENV_SECRETS = "api_client_environment_secrets"
_TABLE_HISTORY = "api_client_history"


class _SecretStore(msgspec.Struct, frozen=True, kw_only=True):
    values: dict[str, str] = {}


class _HistoryDetailStore(msgspec.Struct, frozen=True, kw_only=True):
    request_headers: list[tuple[str, str]] = []
    request_body: str | None = None
    response_headers: list[tuple[str, str]] = []
    response_body: str | None = None
    error_message: str | None = None


def _now_ms() -> int:
    return int(time.time() * 1000)


def _err(message: str, field_name: str = "general") -> TesterError:
    return TesterError(
        "api_client.invalid_request", message, 400, {field_name: message}
    )


def _not_found(entity: str = "Resource") -> TesterError:
    return TesterError("api_client.not_found", f"{entity} not found.", 404)


_SCRIPT_VAR_KEY = re.compile(r"^[A-Za-z0-9_.-]{1,128}$")
_SCRIPT_VAR_LIMIT = 200
_SCRIPT_VAR_CHARS = 16 * 1024


def _script_variables(raw: dict[str, str]) -> dict[str, str]:
    """Same limits the script sandbox enforces, re-checked because the browser is untrusted."""
    if len(raw) > _SCRIPT_VAR_LIMIT:
        raise _err(
            f"Scripts can set at most {_SCRIPT_VAR_LIMIT} variables.", "variables"
        )
    for key, value in raw.items():
        if not _SCRIPT_VAR_KEY.match(key):
            raise _err(
                "Script variable names may only use letters, digits, '_', '.' and '-'.",
                "variables",
            )
        if len(value) > _SCRIPT_VAR_CHARS:
            raise _err(f"Script variable {key} is larger than 16 KB.", "variables")
    return raw


_ENV_VAR_LIMIT = 1000
_ENV_KEY_CHARS = 256
_ENV_VALUE_CHARS = 64 * 1024


def _check_environment_variables(variables: list[EnvironmentVariable]) -> None:
    if len(variables) > _ENV_VAR_LIMIT:
        raise _err(
            f"An environment can hold at most {_ENV_VAR_LIMIT} variables.", "variables"
        )
    for v in variables:
        if len(v.key) > _ENV_KEY_CHARS:
            raise _err(
                f"Variable names can be at most {_ENV_KEY_CHARS} characters.",
                "variables",
            )
        if len(v.value) > _ENV_VALUE_CHARS:
            raise _err(f"Variable {v.key[:40]} is larger than 64 KB.", "variables")


def _forbidden() -> TesterError:
    return TesterError(
        "api_client.forbidden", "You don't have permission to perform this action.", 403
    )


def _substitute(text: str, variables: dict[str, str]) -> str:
    if not text or "{{" not in text:
        return text

    def _replace(match: re.Match[str]) -> str:
        name = match.group(1)
        if name in variables:
            return variables[name]
        dynamic = _DYNAMIC_VARIABLES.get(name)
        return dynamic() if dynamic else match.group(0)

    return _VAR_PATTERN.sub(_replace, text)


class _FormRow(msgspec.Struct, frozen=True, kw_only=True):
    key: str
    value: str = ""
    enabled: bool = True
    description: str | None = None
    type: Literal["text", "file"] = "text"
    src: str | None = None
    content_type: str | None = None
    file_data: str | None = None


class _BinaryMeta(msgspec.Struct, frozen=True, kw_only=True):
    filename: str = ""
    mime_type: str = ""
    size: int = 0
    src: str | None = None
    data_base64: str = ""
    base64: str = ""


def _form_rows(raw: str | None) -> list[_FormRow] | None:
    """Form bodies are stored as a JSON list of key/value rows; None means legacy raw text."""
    if not raw:
        return []
    try:
        items = msgspec.json.decode(raw, type=list[_FormRow])
    except msgspec.DecodeError:
        return None
    return [item for item in items if item.enabled and item.key]


def _form_pairs(raw: str | None) -> list[tuple[str, str]] | None:
    rows = _form_rows(raw)
    if rows is None:
        return None
    return [(row.key, row.src or row.value if row.type == "file" else row.value) for row in rows]


def _sanitize_header_param(value: str) -> str:
    return value.replace("\r", "").replace("\n", "").replace('"', "%22")


def _multipart(
    rows: list[_FormRow], boundary: str, sub: Callable[[str], str]
) -> bytes:
    out = bytearray()
    for row in rows:
        name = _sanitize_header_param(row.key)
        if row.type == "file":
            if not row.file_data:
                raise _err(
                    f'Attach a file for form field "{row.key}" before sending.', "body"
                )
            try:
                file_bytes = base64.b64decode(row.file_data, validate=True)
            except (binascii.Error, ValueError) as exc:
                raise _err(
                    f'The file attached to "{row.key}" is not valid base64.', "body"
                ) from exc
            raw_name = (row.src or row.value or "file").split("/")[-1].split("\\")[-1]
            filename = _sanitize_header_param(raw_name or "file")
            ctype = (row.content_type or "").replace("\r", "").replace("\n", "").strip()
            ctype = ctype or "application/octet-stream"
            out += (
                f'--{boundary}\r\n'
                f'Content-Disposition: form-data; name="{name}"; filename="{filename}"\r\n'
                f"Content-Type: {ctype}\r\n\r\n"
            ).encode()
            out += file_bytes + b"\r\n"
        else:
            header = f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n'
            if row.content_type:
                ctype = row.content_type.replace("\r", "").replace("\n", "").strip()
                if ctype:
                    header += f"Content-Type: {ctype}\r\n"
            out += (header + "\r\n").encode()
            out += sub(row.value).encode() + b"\r\n"
    out += f"--{boundary}--\r\n".encode()
    return bytes(out)


def _binary_payload(raw: str) -> tuple[bytes, str]:
    """Decode either raw base64 or Postman-compatible binary metadata JSON."""
    stripped = raw.lstrip()
    if stripped.startswith("{"):
        try:
            meta = msgspec.json.decode(stripped, type=_BinaryMeta)
        except msgspec.DecodeError:
            meta = None
        if meta is not None:
            b64 = meta.data_base64 or meta.base64
            if not b64:
                label = meta.filename or meta.src or "binary body"
                raise _err(f'Attach the local file for "{label}" before sending.', "body")
            try:
                payload = base64.b64decode(b64, validate=True)
            except (binascii.Error, ValueError) as exc:
                raise _err("The binary body is not valid base64.", "body") from exc
            ctype = (meta.mime_type or "").strip() or "application/octet-stream"
            return payload, ctype
    try:
        return base64.b64decode(raw, validate=True), "application/octet-stream"
    except (binascii.Error, ValueError) as exc:
        raise _err("The binary body is not valid base64.", "body") from exc


def _as_text(payload: bytes, content_type: str | None = None) -> str | None:
    if b"\0" in payload[:8192]:
        return None
    if content_type:
        m = re.search(
            r'charset\s*=\s*["\']?([A-Za-z0-9_.-]+)', content_type, re.IGNORECASE
        )
        if m:
            with contextlib.suppress(LookupError, UnicodeDecodeError):
                return payload.decode(m.group(1))
    try:
        return payload.decode("utf-8")
    except UnicodeDecodeError:
        ct = (content_type or "").lower()
        if any(
            token in ct
            for token in (
                "text/",
                "html",
                "xml",
                "json",
                "javascript",
                "ecmascript",
                "x-www-form-urlencoded",
            )
        ):
            return payload.decode("latin-1")
        return None


class ApiClientService:
    def __init__(
        self,
        writer: DatabaseWriter,
        vault: TunnelVault,
        proxy_service: ProxyService | None = None,
        sequence_service: Any | None = None,
    ) -> None:
        self.writer = writer
        self.vault = vault
        self.proxy_service = proxy_service
        self.sequence_service = sequence_service

    @staticmethod
    def _conn() -> apsw.Connection:
        return open_connection(get_db_path())

    async def close(self) -> None:
        """Outbound connections belong to the proxy service, which closes its own pools."""

    # --- RBAC RESOLUTION ---

    @staticmethod
    def _evaluate_access(
        conn: apsw.Connection,
        actor: Actor,
        owner_user_id: str,
        team_id: str | None,
        team_access: TeamAccess,
    ) -> tuple[Access, bool] | None:
        if owner_user_id == actor.user_id:
            return "owner", True
        if team_access == "none" or team_id is None or actor.team_id != team_id:
            return None
        role = get_user_team_membership(conn, actor.user_id, team_id)
        if role is None:
            return None
        if role == "owner":
            return "write", True
        return team_access, False

    def _collection_access(
        self, conn: apsw.Connection, actor: Actor, collection_id: str
    ) -> tuple[CollectionAcl, Access, bool]:
        if not _ID_RE.match(collection_id):
            raise _not_found("Collection")
        acl = get_collection_acl(conn, collection_id)
        if acl is None:
            raise _not_found("Collection")
        eval_result = self._evaluate_access(
            conn, actor, acl.owner_user_id, acl.team_id, acl.team_access
        )
        if eval_result is None:
            raise _not_found("Collection")
        return acl, eval_result[0], eval_result[1]

    def _environment_access(
        self, conn: apsw.Connection, actor: Actor, environment_id: str
    ) -> tuple[CollectionAcl, Access, bool]:
        if not _ID_RE.match(environment_id):
            raise _not_found("Environment")
        acl = get_environment_acl(conn, environment_id)
        if acl is None:
            raise _not_found("Environment")
        eval_result = self._evaluate_access(
            conn, actor, acl.owner_user_id, acl.team_id, acl.team_access
        )
        if eval_result is None:
            raise _not_found("Environment")
        return acl, eval_result[0], eval_result[1]

    # --- COLLECTIONS ---

    async def list_collections(self, actor: Actor) -> list[CollectionSummary]:
        conn = self._conn()
        try:
            rows = list_visible_collections(conn, actor.user_id, actor.team_id)
            summaries: list[CollectionSummary] = []
            for r in rows:
                access_info = self._evaluate_access(
                    conn, actor, r.owner_user_id, r.team_id, r.team_access
                )
                if access_info is not None:
                    access, can_manage = access_info
                    summaries.append(
                        CollectionSummary(
                            id=r.id,
                            name=r.name,
                            description=r.description,
                            owner=CollectionOwner(
                                id=r.owner_user_id, full_name=r.owner_name
                            ),
                            team_id=r.team_id,
                            team_access=r.team_access,
                            access=access,
                            can_manage=can_manage,
                            revision=r.revision,
                            request_count=r.request_count,
                            created_at=r.created_at,
                            updated_at=r.updated_at,
                            updated_by_name=r.updated_by_name,
                        )
                    )
            return summaries
        finally:
            conn.close()

    async def get_collection_detail(
        self, actor: Actor, collection_id: str
    ) -> CollectionDetail:
        conn = self._conn()
        try:
            row = get_collection(conn, collection_id)
            if not row:
                raise _not_found("Collection")
            access_info = self._evaluate_access(
                conn, actor, row.owner_user_id, row.team_id, row.team_access
            )
            if not access_info:
                raise _not_found("Collection")
            access, can_manage = access_info

            content = self.vault.open(
                row.content_encrypted,
                CollectionContent,
                table=_TABLE_COLLECTION,
                row_id=row.id,
                purpose="content",
                key_version=row.key_version,
            )

            req_rows = list_requests_for_collection(conn, collection_id)
            req_summaries = [
                RequestSummary(
                    id=rq.id,
                    collection_id=rq.collection_id,
                    owner_user_id=rq.owner_user_id,
                    folder=rq.folder,
                    name=rq.name,
                    method=rq.method,
                    url=rq.url,
                    body_type="json",
                    sort_order=rq.sort_order,
                    created_at=rq.created_at,
                    updated_at=rq.updated_at,
                )
                for rq in req_rows
            ]

            summary = CollectionSummary(
                id=row.id,
                name=row.name,
                description=row.description,
                owner=CollectionOwner(id=row.owner_user_id, full_name=row.owner_name),
                team_id=row.team_id,
                team_access=row.team_access,
                access=access,
                can_manage=can_manage,
                revision=row.revision,
                request_count=row.request_count,
                created_at=row.created_at,
                updated_at=row.updated_at,
                updated_by_name=row.updated_by_name,
            )

            return CollectionDetail(
                summary=summary, content=content, requests=req_summaries
            )
        finally:
            conn.close()

    async def create_collection(
        self, actor: Actor, req: CreateCollectionRequest
    ) -> CollectionDetail:
        name = req.name.strip()
        if not name or len(name) > 120:
            raise _err("Name must be 1 to 120 characters.", "name")
        team_id = actor.team_id if req.team_access != "none" else None
        now = _now_ms()
        collection_id = f"col_{uuid_utils.uuid7()}"

        sealed_content = self.vault.seal(
            req.content,
            table=_TABLE_COLLECTION,
            row_id=collection_id,
            purpose="content",
        )

        def _action(conn: apsw.Connection) -> None:
            insert_collection(
                conn,
                collection_id=collection_id,
                owner_user_id=actor.user_id,
                team_id=team_id,
                team_access=req.team_access,
                name=name,
                description=req.description.strip() if req.description else None,
                content_encrypted=sealed_content,
                key_version=KEY_VERSION,
                now=now,
            )

        await self.writer.execute_write(_action)
        return await self.get_collection_detail(actor, collection_id)

    async def update_collection(
        self, actor: Actor, collection_id: str, req: UpdateCollectionRequest
    ) -> CollectionDetail:
        conn = self._conn()
        try:
            _, access, _ = self._collection_access(conn, actor, collection_id)
            if access == "read":
                raise _forbidden()
        finally:
            conn.close()

        name = req.name.strip()
        if not name or len(name) > 120:
            raise _err("Name must be 1 to 120 characters.", "name")
        now = _now_ms()

        sealed_content = self.vault.seal(
            req.content,
            table=_TABLE_COLLECTION,
            row_id=collection_id,
            purpose="content",
        )

        def _action(conn: apsw.Connection) -> bool:
            return update_collection_content(
                conn,
                collection_id=collection_id,
                name=name,
                description=req.description.strip() if req.description else None,
                content_encrypted=sealed_content,
                key_version=KEY_VERSION,
                expected_revision=req.revision,
                now=now,
                actor_id=actor.user_id,
            )

        success = await self.writer.execute_write(_action)
        if not success:
            raise TesterError(
                "api_client.conflict",
                "Collection was modified concurrently. Please refresh.",
                409,
            )
        return await self.get_collection_detail(actor, collection_id)

    async def share_collection(
        self, actor: Actor, collection_id: str, req: ShareResourceRequest
    ) -> CollectionSummary:
        conn = self._conn()
        try:
            acl, _, can_manage = self._collection_access(conn, actor, collection_id)
            if not can_manage:
                raise _forbidden()
            team_id = acl.team_id
            if req.team_access != "none":
                if actor.team_id is None:
                    raise TesterError(
                        "auth.no_team", "Join a team before sharing a collection.", 409
                    )
                if acl.owner_user_id == actor.user_id:
                    team_id = actor.team_id
            else:
                team_id = None
        finally:
            conn.close()

        now = _now_ms()

        def _action(conn: apsw.Connection) -> None:
            update_collection_sharing(
                conn,
                collection_id=collection_id,
                team_id=team_id,
                team_access=req.team_access,
                now=now,
                actor_id=actor.user_id,
            )

        await self.writer.execute_write(_action)
        detail = await self.get_collection_detail(actor, collection_id)
        return detail.summary

    async def delete_collection(self, actor: Actor, collection_id: str) -> None:
        conn = self._conn()
        try:
            _, _, can_manage = self._collection_access(conn, actor, collection_id)
            if not can_manage:
                raise _forbidden()
        finally:
            conn.close()

        def _action(conn: apsw.Connection) -> None:
            delete_collection(conn, collection_id)

        await self.writer.execute_write(_action)

    # --- REQUESTS ---

    async def get_request_detail(self, actor: Actor, request_id: str) -> RequestDetail:
        conn = self._conn()
        try:
            req_row = get_request(conn, request_id)
            if not req_row:
                raise _not_found("Request")
            self._collection_access(conn, actor, req_row.collection_id)

            data = self.vault.open(
                req_row.data_encrypted,
                RequestData,
                table=_TABLE_REQUEST,
                row_id=req_row.id,
                purpose="data",
                key_version=req_row.key_version,
            )

            summary = RequestSummary(
                id=req_row.id,
                collection_id=req_row.collection_id,
                owner_user_id=req_row.owner_user_id,
                folder=req_row.folder,
                name=req_row.name,
                method=req_row.method,
                url=req_row.url,
                body_type=data.body_type,
                sort_order=req_row.sort_order,
                created_at=req_row.created_at,
                updated_at=req_row.updated_at,
            )
            return RequestDetail(summary=summary, data=data)
        finally:
            conn.close()

    async def create_request(
        self, actor: Actor, collection_id: str, inp: CreateRequestInput
    ) -> RequestDetail:
        conn = self._conn()
        try:
            _, access, _ = self._collection_access(conn, actor, collection_id)
            if access == "read":
                raise _forbidden()
        finally:
            conn.close()

        name = inp.name.strip()
        if not name or len(name) > 200:
            raise _err("Request name must be 1 to 200 characters.", "name")
        request_id = f"req_{uuid_utils.uuid7()}"
        now = _now_ms()

        sealed_data = self.vault.seal(
            inp.data,
            table=_TABLE_REQUEST,
            row_id=request_id,
            purpose="data",
        )

        def _action(conn: apsw.Connection) -> None:
            insert_request(
                conn,
                request_id=request_id,
                collection_id=collection_id,
                owner_user_id=actor.user_id,
                folder=inp.folder,
                name=name,
                method=inp.method,
                url=inp.url.strip(),
                data_encrypted=sealed_data,
                key_version=KEY_VERSION,
                sort_order=inp.sort_order,
                now=now,
            )

        await self.writer.execute_write(_action)
        return await self.get_request_detail(actor, request_id)

    async def update_request(
        self, actor: Actor, request_id: str, inp: UpdateRequestInput
    ) -> RequestDetail:
        conn = self._conn()
        try:
            existing = get_request(conn, request_id)
            if not existing:
                raise _not_found("Request")
            _, access, _ = self._collection_access(conn, actor, existing.collection_id)
            if access == "read":
                raise _forbidden()
            if (
                inp.expected_updated_at is not None
                and existing.updated_at != inp.expected_updated_at
            ):
                raise TesterError(
                    "api_client.conflict",
                    "This request was updated in another tab or by another user. Reload the latest version or overwrite.",
                    409,
                )
        finally:
            conn.close()

        name = inp.name.strip()
        if not name or len(name) > 200:
            raise _err("Request name must be 1 to 200 characters.", "name")
        now = _now_ms()

        sealed_data = self.vault.seal(
            inp.data,
            table=_TABLE_REQUEST,
            row_id=request_id,
            purpose="data",
        )

        def _action(conn: apsw.Connection) -> None:
            update_request(
                conn,
                request_id=request_id,
                folder=inp.folder,
                name=name,
                method=inp.method,
                url=inp.url.strip(),
                data_encrypted=sealed_data,
                key_version=KEY_VERSION,
                sort_order=inp.sort_order,
                now=now,
            )

        await self.writer.execute_write(_action)
        return await self.get_request_detail(actor, request_id)

    async def delete_request(self, actor: Actor, request_id: str) -> None:
        conn = self._conn()
        try:
            existing = get_request(conn, request_id)
            if not existing:
                raise _not_found("Request")
            _, access, _ = self._collection_access(conn, actor, existing.collection_id)
            if access == "read":
                raise _forbidden()
        finally:
            conn.close()

        def _action(conn: apsw.Connection) -> None:
            delete_request(conn, request_id)

        await self.writer.execute_write(_action)

    async def reorder_requests(
        self, actor: Actor, collection_id: str, inp: ReorderRequestsInput
    ) -> CollectionDetail:
        conn = self._conn()
        try:
            _, access, _ = self._collection_access(conn, actor, collection_id)
            if access == "read":
                raise _forbidden()
        finally:
            conn.close()

        now = _now_ms()

        def _action(c: apsw.Connection) -> None:
            reorder_requests(
                c,
                collection_id=collection_id,
                request_ids=inp.request_ids,
                folder=inp.folder,
                update_folder=inp.update_folder,
                now=now,
            )

        await self.writer.execute_write(_action)
        detail = await self.get_collection_detail(actor, collection_id)
        if not detail:
            raise _not_found("Collection")
        return detail

    async def duplicate_collection(
        self, actor: Actor, collection_id: str, inp: DuplicateCollectionInput
    ) -> CollectionDetail:
        """Clone a collection, its folders/settings, and all requests in one write transaction."""
        conn = self._conn()
        try:
            row = get_collection(conn, collection_id) if _ID_RE.match(collection_id) else None
            if not row:
                raise _not_found("Collection")
            if (
                self._evaluate_access(
                    conn, actor, row.owner_user_id, row.team_id, row.team_access
                )
                is None
            ):
                raise _not_found("Collection")
            content = self.vault.open(
                row.content_encrypted,
                CollectionContent,
                table=_TABLE_COLLECTION,
                row_id=row.id,
                purpose="content",
                key_version=row.key_version,
            )
            req_rows = list_requests_for_collection(conn, collection_id)
            decoded_requests: list[tuple[Any, RequestData]] = [
                (
                    rq,
                    self.vault.open(
                        rq.data_encrypted,
                        RequestData,
                        table=_TABLE_REQUEST,
                        row_id=rq.id,
                        purpose="data",
                        key_version=rq.key_version,
                    ),
                )
                for rq in req_rows
            ]
        finally:
            conn.close()

        name = (inp.name or f"{row.name} copy").strip()
        if not name or len(name) > 120:
            raise _err("Name must be 1 to 120 characters.", "name")

        new_collection_id = f"col_{uuid_utils.uuid7()}"
        now = _now_ms()
        sealed_content = self.vault.seal(
            content,
            table=_TABLE_COLLECTION,
            row_id=new_collection_id,
            purpose="content",
        )
        new_requests: list[tuple[str, Any, bytes]] = []
        for rq, req_data in decoded_requests:
            new_req_id = f"req_{uuid_utils.uuid7()}"
            sealed_req = self.vault.seal(
                req_data,
                table=_TABLE_REQUEST,
                row_id=new_req_id,
                purpose="data",
            )
            new_requests.append((new_req_id, rq, sealed_req))

        def _action(c: apsw.Connection) -> None:
            insert_collection(
                c,
                collection_id=new_collection_id,
                owner_user_id=actor.user_id,
                team_id=None,
                team_access="none",
                name=name,
                description=row.description,
                content_encrypted=sealed_content,
                key_version=KEY_VERSION,
                now=now,
            )
            for new_req_id, rq, sealed_req in new_requests:
                insert_request(
                    c,
                    request_id=new_req_id,
                    collection_id=new_collection_id,
                    owner_user_id=actor.user_id,
                    folder=rq.folder,
                    name=rq.name,
                    method=rq.method,
                    url=rq.url,
                    data_encrypted=sealed_req,
                    key_version=KEY_VERSION,
                    sort_order=rq.sort_order,
                    now=now,
                )

        await self.writer.execute_write(_action)
        return await self.get_collection_detail(actor, new_collection_id)

    async def duplicate_request(
        self, actor: Actor, request_id: str, inp: DuplicateRequestInput
    ) -> RequestDetail:
        """Clone a request into the same or another writable collection in one round trip."""
        if not _ID_RE.match(request_id):
            raise _not_found("Request")
        conn = self._conn()
        try:
            src = get_request(conn, request_id)
            if not src:
                raise _not_found("Request")
            self._collection_access(conn, actor, src.collection_id)

            same_collection = (
                inp.target_collection_id is None
                or inp.target_collection_id == src.collection_id
            )
            target_col_id = inp.target_collection_id or src.collection_id
            _, target_access, _ = self._collection_access(conn, actor, target_col_id)
            if target_access == "read":
                raise _forbidden()

            target_folder = (
                src.folder
                if inp.target_collection_id is None and inp.folder is None
                else inp.folder
            )
            if target_folder:
                col_row = get_collection(conn, target_col_id)
                if col_row:
                    col_content = self.vault.open(
                        col_row.content_encrypted,
                        CollectionContent,
                        table=_TABLE_COLLECTION,
                        row_id=col_row.id,
                        purpose="content",
                        key_version=col_row.key_version,
                    )
                    if not any(f.id == target_folder for f in col_content.folders):
                        target_folder = None

            sort_order = (
                inp.sort_order
                if inp.sort_order is not None
                else (
                    src.sort_order + 1
                    if same_collection
                    else next_request_sort_order(conn, target_col_id)
                )
            )
            data = self.vault.open(
                src.data_encrypted,
                RequestData,
                table=_TABLE_REQUEST,
                row_id=src.id,
                purpose="data",
                key_version=src.key_version,
            )
        finally:
            conn.close()

        default_name = f"{src.name} copy" if same_collection else src.name
        name = (inp.name if inp.name is not None else default_name).strip()
        if not name or len(name) > 200:
            raise _err("Request name must be 1 to 200 characters.", "name")

        new_request_id = f"req_{uuid_utils.uuid7()}"
        now = _now_ms()
        sealed_data = self.vault.seal(
            data,
            table=_TABLE_REQUEST,
            row_id=new_request_id,
            purpose="data",
        )

        def _action(c: apsw.Connection) -> None:
            insert_request(
                c,
                request_id=new_request_id,
                collection_id=target_col_id,
                owner_user_id=actor.user_id,
                folder=target_folder,
                name=name,
                method=src.method,
                url=src.url,
                data_encrypted=sealed_data,
                key_version=KEY_VERSION,
                sort_order=sort_order,
                now=now,
            )

        await self.writer.execute_write(_action)
        return RequestDetail(
            summary=RequestSummary(
                id=new_request_id,
                collection_id=target_col_id,
                owner_user_id=actor.user_id,
                folder=target_folder,
                name=name,
                method=src.method,
                url=src.url,
                body_type=data.body_type,
                sort_order=sort_order,
                created_at=now,
                updated_at=now,
            ),
            data=data,
        )

    async def move_request(
        self, actor: Actor, request_id: str, inp: MoveRequestInput
    ) -> RequestDetail:
        """Move a request to another collection/folder in a single SQL update."""
        if not _ID_RE.match(request_id):
            raise _not_found("Request")
        conn = self._conn()
        try:
            src = get_request(conn, request_id)
            if not src:
                raise _not_found("Request")
            _, src_access, _ = self._collection_access(conn, actor, src.collection_id)
            if src_access == "read":
                raise _forbidden()
            _, target_access, _ = self._collection_access(
                conn, actor, inp.target_collection_id
            )
            if target_access == "read":
                raise _forbidden()

            target_folder = inp.folder or None
            if target_folder:
                col_row = get_collection(conn, inp.target_collection_id)
                if col_row:
                    col_content = self.vault.open(
                        col_row.content_encrypted,
                        CollectionContent,
                        table=_TABLE_COLLECTION,
                        row_id=col_row.id,
                        purpose="content",
                        key_version=col_row.key_version,
                    )
                    if not any(f.id == target_folder for f in col_content.folders):
                        target_folder = None

            sort_order = (
                inp.sort_order
                if inp.sort_order is not None
                else next_request_sort_order(conn, inp.target_collection_id)
            )
        finally:
            conn.close()

        now = _now_ms()

        def _action(c: apsw.Connection) -> None:
            move_request(
                c,
                request_id=request_id,
                collection_id=inp.target_collection_id,
                folder=target_folder,
                sort_order=sort_order,
                now=now,
            )

        await self.writer.execute_write(_action)
        return await self.get_request_detail(actor, request_id)

    # --- ENVIRONMENTS ---

    async def list_environments(self, actor: Actor) -> list[EnvironmentSummary]:
        conn = self._conn()
        try:
            rows = list_visible_environments(conn, actor.user_id, actor.team_id)
            summaries: list[EnvironmentSummary] = []
            for r in rows:
                access_info = self._evaluate_access(
                    conn, actor, r.owner_user_id, r.team_id, r.team_access
                )
                if access_info:
                    access, can_manage = access_info
                    vars_list = self.vault.open(
                        r.variables_encrypted,
                        list[EnvironmentVariable],
                        table=_TABLE_ENV,
                        row_id=r.id,
                        purpose="vars",
                        key_version=r.key_version,
                    )
                    summaries.append(
                        EnvironmentSummary(
                            id=r.id,
                            name=r.name,
                            owner=CollectionOwner(
                                id=r.owner_user_id, full_name=r.owner_name
                            ),
                            team_id=r.team_id,
                            team_access=r.team_access,
                            access=access,
                            can_manage=can_manage,
                            variable_count=len(vars_list),
                            created_at=r.created_at,
                            updated_at=r.updated_at,
                        )
                    )
            return summaries
        finally:
            conn.close()

    def _user_secrets(
        self, conn: apsw.Connection, env_id: str, user_id: str
    ) -> dict[str, str]:
        blob = get_environment_secrets(conn, env_id, user_id)
        if not blob:
            return {}
        with contextlib.suppress(Exception):
            return dict(
                self.vault.open(
                    blob[0],
                    _SecretStore,
                    table=_TABLE_ENV_SECRETS,
                    row_id=f"{env_id}:{user_id}",
                    purpose="secrets",
                    key_version=blob[1],
                ).values
            )
        return {}

    def _merged_variables(
        self, conn: apsw.Connection, actor: Actor, row: EnvironmentRow
    ) -> list[EnvironmentVariable]:
        """Shared values plus this user's own secret values; other people's secrets never load."""
        stored = self.vault.open(
            row.variables_encrypted,
            list[EnvironmentVariable],
            table=_TABLE_ENV,
            row_id=row.id,
            purpose="vars",
            key_version=row.key_version,
        )
        if not any(v.secret for v in stored):
            return stored
        user_secrets = self._user_secrets(conn, row.id, actor.user_id)
        return [
            msgspec.structs.replace(v, value=user_secrets.get(v.key, ""))
            if v.secret
            else v
            for v in stored
        ]

    async def get_environment_detail(
        self, actor: Actor, env_id: str
    ) -> EnvironmentDetail:
        conn = self._conn()
        try:
            row = get_environment(conn, env_id)
            if not row:
                raise _not_found("Environment")
            access_info = self._evaluate_access(
                conn, actor, row.owner_user_id, row.team_id, row.team_access
            )
            if not access_info:
                raise _not_found("Environment")
            access, can_manage = access_info
            merged_vars = self._merged_variables(conn, actor, row)

            summary = EnvironmentSummary(
                id=row.id,
                name=row.name,
                owner=CollectionOwner(id=row.owner_user_id, full_name=row.owner_name),
                team_id=row.team_id,
                team_access=row.team_access,
                access=access,
                can_manage=can_manage,
                variable_count=len(merged_vars),
                created_at=row.created_at,
                updated_at=row.updated_at,
            )
            return EnvironmentDetail(summary=summary, variables=merged_vars)
        finally:
            conn.close()

    async def create_environment(
        self, actor: Actor, req: CreateEnvironmentRequest
    ) -> EnvironmentDetail:
        name = req.name.strip()
        if not name or len(name) > 80:
            raise _err("Name must be 1 to 80 characters.", "name")
        _check_environment_variables(req.variables)
        env_id = f"env_{uuid_utils.uuid7()}"
        now = _now_ms()
        team_id = actor.team_id if req.team_access != "none" else None

        # Split secret variables for separate encryption
        public_vars: list[EnvironmentVariable] = []
        secret_values: dict[str, str] = {}
        for v in req.variables:
            if v.secret:
                secret_values[v.key] = v.value
                public_vars.append(msgspec.structs.replace(v, value=""))
            else:
                public_vars.append(v)

        sealed_vars = self.vault.seal(
            public_vars, table=_TABLE_ENV, row_id=env_id, purpose="vars"
        )
        sealed_secrets = self.vault.seal(
            _SecretStore(values=secret_values),
            table=_TABLE_ENV_SECRETS,
            row_id=f"{env_id}:{actor.user_id}",
            purpose="secrets",
        )

        def _action(conn: apsw.Connection) -> None:
            insert_environment(
                conn,
                environment_id=env_id,
                owner_user_id=actor.user_id,
                team_id=team_id,
                team_access=req.team_access,
                name=name,
                variables_encrypted=sealed_vars,
                key_version=KEY_VERSION,
                now=now,
            )
            if secret_values:
                upsert_environment_secrets(
                    conn,
                    environment_id=env_id,
                    user_id=actor.user_id,
                    secrets_encrypted=sealed_secrets,
                    key_version=KEY_VERSION,
                    now=now,
                )

        await self.writer.execute_write(_action)
        return await self.get_environment_detail(actor, env_id)

    async def update_environment(
        self, actor: Actor, env_id: str, req: UpdateEnvironmentRequest
    ) -> EnvironmentDetail:
        conn = self._conn()
        try:
            _, access, _ = self._environment_access(conn, actor, env_id)
            if access == "read":
                raise _forbidden()
        finally:
            conn.close()

        name = req.name.strip()
        if not name or len(name) > 80:
            raise _err("Name must be 1 to 80 characters.", "name")
        _check_environment_variables(req.variables)
        now = _now_ms()

        public_vars: list[EnvironmentVariable] = []
        secret_values: dict[str, str] = {}
        for v in req.variables:
            if v.secret:
                if v.value:  # only update if non-empty
                    secret_values[v.key] = v.value
                public_vars.append(msgspec.structs.replace(v, value=""))
            else:
                public_vars.append(v)

        sealed_vars = self.vault.seal(
            public_vars, table=_TABLE_ENV, row_id=env_id, purpose="vars"
        )

        def _action(conn: apsw.Connection) -> None:
            update_environment(
                conn,
                environment_id=env_id,
                name=name,
                variables_encrypted=sealed_vars,
                key_version=KEY_VERSION,
                now=now,
            )
            if secret_values:
                self._store_secrets(conn, env_id, actor.user_id, secret_values, now)

        await self.writer.execute_write(_action)
        return await self.get_environment_detail(actor, env_id)

    def _store_secrets(
        self,
        conn: apsw.Connection,
        env_id: str,
        user_id: str,
        values: dict[str, str],
        now: int,
    ) -> None:
        current = self._user_secrets(conn, env_id, user_id)
        current.update(values)
        sealed = self.vault.seal(
            _SecretStore(values=current),
            table=_TABLE_ENV_SECRETS,
            row_id=f"{env_id}:{user_id}",
            purpose="secrets",
        )
        upsert_environment_secrets(
            conn,
            environment_id=env_id,
            user_id=user_id,
            secrets_encrypted=sealed,
            key_version=KEY_VERSION,
            now=now,
        )

    async def save_environment_secrets(
        self, actor: Actor, env_id: str, req: SaveEnvironmentSecretsRequest
    ) -> EnvironmentDetail:
        """Any member who can read an environment keeps their own private secret values."""
        conn = self._conn()
        try:
            self._environment_access(conn, actor, env_id)
            row = get_environment(conn, env_id)
            if row is None:
                raise _not_found("Environment")
            stored: list[EnvironmentVariable] = self.vault.open(
                row.variables_encrypted,
                list[EnvironmentVariable],
                table=_TABLE_ENV,
                row_id=row.id,
                purpose="vars",
                key_version=row.key_version,
            )
            secret_keys = {v.key for v in stored if v.secret}
        finally:
            conn.close()
        values = {
            item.key: item.value for item in req.values if item.key in secret_keys
        }
        if values:
            now = _now_ms()

            def _action(conn: apsw.Connection) -> None:
                self._store_secrets(conn, env_id, actor.user_id, values, now)

            await self.writer.execute_write(_action)
        return await self.get_environment_detail(actor, env_id)

    async def share_environment(
        self, actor: Actor, env_id: str, req: ShareResourceRequest
    ) -> EnvironmentSummary:
        conn = self._conn()
        try:
            acl, _, can_manage = self._environment_access(conn, actor, env_id)
            if not can_manage:
                raise _forbidden()
            team_id = acl.team_id
            if req.team_access != "none":
                if actor.team_id is None:
                    raise TesterError(
                        "auth.no_team",
                        "Join a team before sharing an environment.",
                        409,
                    )
                if acl.owner_user_id == actor.user_id:
                    team_id = actor.team_id
            else:
                team_id = None
        finally:
            conn.close()
        now = _now_ms()

        def _action(conn: apsw.Connection) -> None:
            update_environment_sharing(
                conn,
                environment_id=env_id,
                team_id=team_id,
                team_access=req.team_access,
                now=now,
            )

        await self.writer.execute_write(_action)
        return (await self.get_environment_detail(actor, env_id)).summary

    async def delete_environment(self, actor: Actor, env_id: str) -> None:
        conn = self._conn()
        try:
            _, _, can_manage = self._environment_access(conn, actor, env_id)
            if not can_manage:
                raise _forbidden()
        finally:
            conn.close()

        def _action(conn: apsw.Connection) -> None:
            delete_environment(conn, env_id)

        await self.writer.execute_write(_action)

    # --- EXECUTION & DISPATCH ENGINE ---

    def _send_context(
        self, actor: Actor, inp: ExecuteRequestInput
    ) -> tuple[dict[str, str], CollectionContent | None, str | None, str | None]:
        """Variables, collection defaults and history links, loaded once per send."""
        variables: dict[str, str] = {}
        content: CollectionContent | None = None
        collection_id: str | None = None
        request_id: str | None = None
        conn = self._conn()
        try:
            if inp.collection_id:
                row = (
                    get_collection(conn, inp.collection_id)
                    if _ID_RE.match(inp.collection_id)
                    else None
                )
                if (
                    row is None
                    or self._evaluate_access(
                        conn, actor, row.owner_user_id, row.team_id, row.team_access
                    )
                    is None
                ):
                    raise _not_found("Collection")
                content = self.vault.open(
                    row.content_encrypted,
                    CollectionContent,
                    table=_TABLE_COLLECTION,
                    row_id=row.id,
                    purpose="content",
                    key_version=row.key_version,
                )
                collection_id = row.id
                for v in content.variables:
                    if v.enabled and v.key:
                        variables[v.key] = v.value
                if inp.request_id:
                    if not _ID_RE.match(inp.request_id):
                        raise _not_found("Request")
                    saved = get_request(conn, inp.request_id)
                    if saved is None:
                        raise _not_found("Request")
                    if saved.collection_id != row.id:
                        raise TesterError(
                            "api_client.invalid_request",
                            "The request does not belong to the specified collection.",
                            400,
                        )
                    request_id = saved.id
            elif inp.request_id:
                if not _ID_RE.match(inp.request_id):
                    raise _not_found("Request")
                saved = get_request(conn, inp.request_id)
                if saved is None:
                    raise _not_found("Request")
                row = get_collection(conn, saved.collection_id)
                if (
                    row is None
                    or self._evaluate_access(
                        conn, actor, row.owner_user_id, row.team_id, row.team_access
                    )
                    is None
                ):
                    raise _not_found("Request")
                collection_id = row.id
                request_id = saved.id
                content = self.vault.open(
                    row.content_encrypted,
                    CollectionContent,
                    table=_TABLE_COLLECTION,
                    row_id=row.id,
                    purpose="content",
                    key_version=row.key_version,
                )
                for v in content.variables:
                    if v.enabled and v.key:
                        variables[v.key] = v.value
            if inp.environment_id:
                env = (
                    get_environment(conn, inp.environment_id)
                    if _ID_RE.match(inp.environment_id)
                    else None
                )
                if (
                    env is None
                    or self._evaluate_access(
                        conn, actor, env.owner_user_id, env.team_id, env.team_access
                    )
                    is None
                ):
                    raise _not_found("Environment")
                for v in self._merged_variables(conn, actor, env):
                    if v.enabled and v.key:
                        variables[v.key] = v.value
        finally:
            conn.close()
        for key in inp.unset_variables:
            variables.pop(key, None)
        variables.update(_script_variables(inp.variables))
        return variables, content, collection_id, request_id

    async def _resolve_sequences_in_text(
        self, text: str, actor: Actor | None = None
    ) -> str:
        if not text or "$seq(" not in text or self.sequence_service is None:
            return text
        matches = list(_SEQ_PATTERN.finditer(text))
        if not matches:
            return text
        out: list[str] = []
        last = 0
        for m in matches:
            out.append(text[last : m.start()])
            seq_name = m.group(1)
            allocated = await self.sequence_service.next_values(
                seq_name, count=1, actor=actor
            )
            out.append(allocated[0].formatted if allocated else m.group(0))
            last = m.end()
        out.append(text[last:])
        return "".join(out)

    async def _resolve_sequences(
        self, inp: ExecuteRequestInput, actor: Actor | None = None
    ) -> ExecuteRequestInput:
        if self.sequence_service is None:
            return inp
        new_url = await self._resolve_sequences_in_text(inp.url, actor=actor)
        new_headers = [
            HeaderItem(
                name=h.name,
                value=await self._resolve_sequences_in_text(h.value, actor=actor)
                if h.enabled
                else h.value,
                enabled=h.enabled,
            )
            for h in inp.headers
        ]
        new_params = [
            KeyValue(
                key=p.key,
                value=await self._resolve_sequences_in_text(p.value, actor=actor)
                if p.enabled
                else p.value,
                enabled=p.enabled,
                description=p.description,
            )
            for p in inp.params
        ]
        auth = inp.auth
        new_auth = AuthConfig(
            type=auth.type,
            token=await self._resolve_sequences_in_text(auth.token, actor=actor)
            if auth.token
            else auth.token,
            username=await self._resolve_sequences_in_text(auth.username, actor=actor)
            if auth.username
            else auth.username,
            password=await self._resolve_sequences_in_text(auth.password, actor=actor)
            if auth.password
            else auth.password,
            key=auth.key,
            value=await self._resolve_sequences_in_text(auth.value, actor=actor)
            if auth.value
            else auth.value,
            add_to=auth.add_to,
        )
        new_body = (
            await self._resolve_sequences_in_text(inp.body_content, actor=actor)
            if inp.body_content
            else inp.body_content
        )
        return msgspec.structs.replace(
            inp,
            url=new_url,
            headers=new_headers,
            params=new_params,
            auth=new_auth,
            body_content=new_body,
        )

    async def _resolve_sequences_in_context(
        self,
        actor: Actor,
        inp: ExecuteRequestInput,
        variables: dict[str, str],
        content: CollectionContent | None,
    ) -> tuple[ExecuteRequestInput, dict[str, str], CollectionContent | None]:
        if self.sequence_service is None:
            return inp, variables, content

        resolved_vars: dict[str, str] = {}
        for k, v in variables.items():
            resolved_vars[k] = (
                await self._resolve_sequences_in_text(v, actor=actor)
                if "$seq(" in v
                else v
            )

        resolved_inp = await self._resolve_sequences(inp, actor=actor)
        resolved_content = content
        if content is not None and any(
            h.enabled and "$seq(" in h.value for h in content.headers
        ):
            resolved_headers = [
                HeaderItem(
                    name=h.name,
                    value=await self._resolve_sequences_in_text(h.value, actor=actor)
                    if h.enabled
                    else h.value,
                    enabled=h.enabled,
                )
                for h in content.headers
            ]
            resolved_content = msgspec.structs.replace(
                content, headers=resolved_headers
            )
        return resolved_inp, resolved_vars, resolved_content

    def _build_relay(
        self,
        inp: ExecuteRequestInput,
        variables: dict[str, str],
        content: CollectionContent | None,
    ) -> tuple[ProxyRequest, list[ProxyHeader], bytes | None]:
        def sub(text: str) -> str:
            return _substitute(text, variables)

        url = sub(inp.url.strip())
        if not url:
            raise _err("Enter a URL.", "url")
        if "://" not in url:
            url = f"https://{url}"

        auth = inp.auth
        if auth.type == "inherit":
            inherited = content.auth if content is not None else AuthConfig()
            auth = inherited if inherited.type != "inherit" else AuthConfig()

        params = [(p.key, sub(p.value)) for p in inp.params if p.enabled and p.key]
        if auth.type == "api_key" and auth.key and auth.add_to == "query":
            params.append((auth.key, sub(auth.value or "")))
        if params:
            try:
                parts = urlsplit(url)
            except ValueError as exc:
                raise _err("Enter a valid URL.", "url") from exc
            query = "&".join(part for part in (parts.query, urlencode(params)) if part)
            url = urlunsplit(
                (parts.scheme, parts.netloc, parts.path, query, parts.fragment)
            )

        headers = [
            ProxyHeader(name=h.name.strip(), value=sub(h.value))
            for h in inp.headers
            if h.enabled and h.name.strip()
        ]
        own = {h.name.lower() for h in headers}
        if content is not None:
            inherited_headers = [
                ProxyHeader(name=h.name.strip(), value=sub(h.value))
                for h in content.headers
                if h.enabled and h.name.strip() and h.name.strip().lower() not in own
            ]
            headers = [*inherited_headers, *headers]

        def set_header(name: str, value: str) -> None:
            nonlocal headers
            lower = name.lower()
            headers = [h for h in headers if h.name.lower() != lower]
            headers.append(ProxyHeader(name=name, value=value))

        if auth.type == "bearer" and auth.token:
            set_header("Authorization", f"Bearer {sub(auth.token)}")
        elif auth.type == "basic" and (auth.username or auth.password):
            creds = f"{sub(auth.username or '')}:{sub(auth.password or '')}"
            set_header(
                "Authorization",
                "Basic " + base64.b64encode(creds.encode()).decode("ascii"),
            )
        elif auth.type == "api_key" and auth.key and auth.add_to == "header":
            set_header(auth.key.strip(), sub(auth.value or ""))

        body: bytes | None = None
        content_type: str | None = None
        raw = inp.body_content
        if inp.body_type in ("json", "raw") and raw:
            body = sub(raw).encode()
            if inp.body_type == "json":
                content_type = "application/json"
        elif inp.body_type == "x-www-form-urlencoded":
            pairs = _form_pairs(raw)
            if pairs is None:
                body = sub(raw or "").encode() or None
            elif pairs:
                body = urlencode([(sub(k), sub(v)) for k, v in pairs]).encode()
            content_type = "application/x-www-form-urlencoded"
        elif inp.body_type == "form-data":
            rows = _form_rows(raw) or []
            if rows:
                boundary = f"----TesterFormBoundary{uuid_utils.uuid4().hex}"
                body = _multipart(rows, boundary, sub)
                set_header("Content-Type", f"multipart/form-data; boundary={boundary}")
        elif inp.body_type == "binary" and raw:
            body, content_type = _binary_payload(raw)
        if (
            body
            and content_type
            and not any(h.name.lower() == "content-type" for h in headers)
        ):
            headers.append(ProxyHeader(name="Content-Type", value=content_type))

        tunnel_target_id: str | None = inp.tunnel_target_id or None
        tunnel_id: str | None = inp.tunnel_id or None
        if not tunnel_target_id and not tunnel_id:
            if inp.route_mode != "direct" and content is not None:
                if content.route.mode == "target" and content.route.tunnel_target_id:
                    tunnel_target_id = content.route.tunnel_target_id
                elif content.route.mode == "tunnel" and content.route.tunnel_id:
                    tunnel_id = content.route.tunnel_id

        relay = ProxyRequest(
            url=url,
            method=inp.method,
            headers=headers,
            body_base64=base64.b64encode(body).decode("ascii") if body else None,
            timeout_seconds=min(
                max(inp.timeout_seconds or 30.0, 1.0), float(MAX_TIMEOUT_SECONDS)
            ),
            follow_redirects=inp.follow_redirects,
            tls_verify=inp.tls_verify,
            tunnel_target_id=tunnel_target_id,
            tunnel_id=tunnel_id,
        )
        return relay, headers, body

    async def execute(
        self, actor: Actor, inp: ExecuteRequestInput, request_id: str
    ) -> ExecuteResponseOutput:
        """Resolve variables and inherited defaults, then send through the guarded proxy.

        The proxy owns egress policy, tunnels, redirects, size caps and decompression.
        Input mistakes (400) and back-pressure (429) raise; transport failures come back
        as a status-0 result so they show in the response pane and in history.
        """
        proxy = self.proxy_service
        if proxy is None:
            raise TesterError(
                "api_client.unavailable", "The request relay is not running.", 503
            )
        variables, content, collection_id, saved_request_id = self._send_context(
            actor, inp
        )
        inp, variables, content = await self._resolve_sequences_in_context(
            actor, inp, variables, content
        )
        relay, sent_headers, sent_body = self._build_relay(inp, variables, content)

        started = time.perf_counter()
        result: ProxyResponse | None = None
        error: TesterError | None = None
        try:
            result = await proxy.relay(actor, relay, request_id)
        except TesterError as exc:
            if exc.status_code in (400, 429):
                raise
            error = exc
        duration_ms = (
            result.duration_ms
            if result
            else int((time.perf_counter() - started) * 1000)
        )

        payload = base64.b64decode(result.body_base64) if result else b""
        response_headers = (
            [ResponseHeader(name=h.name, value=h.value) for h in result.headers]
            if result
            else []
        )
        resp_ct = next(
            (h.value for h in response_headers if h.name.lower() == "content-type"),
            None,
        )
        text = _as_text(payload, resp_ct) if payload else ""
        is_binary = text is None
        final_url = result.url if result else relay.url

        new_history_id = f"hist_{uuid_utils.uuid7()}"
        detail = _HistoryDetailStore(
            request_headers=[(h.name, h.value) for h in sent_headers],
            request_body=sent_body.decode("utf-8", "replace")[:HISTORY_BODY_CHARS]
            if sent_body
            else None,
            response_headers=[(h.name, h.value) for h in response_headers],
            response_body=(
                None
                if result is None
                else f"[Binary data: {len(payload)} bytes]"
                if is_binary
                else (text or "")[:HISTORY_BODY_CHARS]
            ),
            error_message=error.message if error else None,
        )
        sealed = self.vault.seal(
            detail, table=_TABLE_HISTORY, row_id=new_history_id, purpose="detail"
        )
        now = _now_ms()

        def _record(conn: apsw.Connection) -> None:
            insert_history_entry(
                conn,
                history_id=new_history_id,
                user_id=actor.user_id,
                collection_id=collection_id,
                request_id=saved_request_id,
                method=inp.method,
                url=final_url,
                status=result.status if result else None,
                duration_ms=duration_ms,
                size_bytes=len(payload),
                error_code=error.code if error else None,
                detail_encrypted=sealed,
                key_version=KEY_VERSION,
                now=now,
            )
            prune_history(conn, actor.user_id, MAX_HISTORY_PER_USER)

        history_id: str | None = new_history_id
        try:
            await self.writer.execute_write(_record)
        except Exception:
            logger.exception("Could not save API client history")
            history_id = None

        return ExecuteResponseOutput(
            status=result.status if result else 0,
            status_text=result.status_text if result else "",
            headers=response_headers,
            body="" if is_binary else (text or ""),
            body_base64=result.body_base64 if result and is_binary else "",
            is_binary=is_binary,
            url=final_url,
            redirected=result.redirected if result else False,
            duration_ms=duration_ms,
            size_bytes=len(payload),
            history_id=history_id,
            error_code=error.code if error else None,
            error_message=error.message if error else None,
        )

    # --- HISTORY MANAGEMENT ---

    async def list_history(
        self, actor: Actor, limit: int = 50
    ) -> list[HistoryEntrySummary]:
        conn = self._conn()
        try:
            rows = list_history(conn, actor.user_id, limit=min(max(limit, 1), 200))
            return [
                HistoryEntrySummary(
                    id=r.id,
                    method=r.method,
                    url=r.url,
                    status=r.status,
                    duration_ms=r.duration_ms,
                    size_bytes=r.size_bytes,
                    error_code=r.error_code,
                    created_at=r.created_at,
                )
                for r in rows
            ]
        finally:
            conn.close()

    async def get_history_detail(
        self, actor: Actor, history_id: str
    ) -> HistoryDetailOutput:
        conn = self._conn()
        try:
            row = get_history_detail(conn, history_id, actor.user_id)
            if not row:
                raise _not_found("History entry")

            detail_store = self.vault.open(
                row.detail_encrypted,
                _HistoryDetailStore,
                table=_TABLE_HISTORY,
                row_id=row.id,
                purpose="detail",
                key_version=row.key_version,
            )

            entry_summary = HistoryEntrySummary(
                id=row.id,
                method=row.method,
                url=row.url,
                status=row.status,
                duration_ms=row.duration_ms,
                size_bytes=row.size_bytes,
                error_code=row.error_code,
                created_at=row.created_at,
            )

            return HistoryDetailOutput(
                entry=entry_summary,
                request_headers=[
                    ResponseHeader(name=k, value=v)
                    for k, v in detail_store.request_headers
                ],
                request_body=detail_store.request_body,
                response_headers=[
                    ResponseHeader(name=k, value=v)
                    for k, v in detail_store.response_headers
                ],
                response_body=detail_store.response_body,
                error_message=detail_store.error_message,
            )
        finally:
            conn.close()

    async def clear_history(self, actor: Actor, history_id: str | None = None) -> None:
        def _action(conn: apsw.Connection) -> None:
            clear_history(conn, actor.user_id, history_id)

        await self.writer.execute_write(_action)
