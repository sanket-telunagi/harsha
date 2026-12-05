import re
import time
from typing import Any
from urllib.parse import urlsplit

import apsw
import msgspec
import uuid_utils

from server.api_studio.repository import (
    WorkspaceAcl,
    WorkspaceRow,
    delete_workspace,
    get_secrets,
    get_workspace,
    get_workspace_acl,
    insert_workspace,
    list_visible_workspaces,
    update_workspace_content,
    update_workspace_sharing,
    upsert_secrets,
)
from server.api_studio.schemas import (
    Access,
    CreateWorkspaceRequest,
    Environment,
    EnvironmentVariable,
    SecretValue,
    TeamAccess,
    TunnelRoute,
    UpdateWorkspaceRequest,
    WorkspaceContent,
    WorkspaceDocument,
    WorkspaceOwner,
    WorkspaceResponse,
    WorkspaceSummary,
)
from server.auth.actor import Actor
from server.auth.repository import get_user_team_membership
from server.auth.throttle import record_audit
from server.database.connection import open_connection
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.paths import get_db_path
from server.proxy.service import origin_of
from server.tunnels.vault import KEY_VERSION, TunnelVault

MAX_CONTENT_BYTES = 8 * 1024 * 1024
MAX_DOCUMENTS = 50
MAX_SOURCE_CHARS = 4 * 1024 * 1024
MAX_SCRIPTS_PER_DOCUMENT = 500
MAX_SCRIPT_CHARS = 64 * 1024
MAX_ENVIRONMENTS = 20
MAX_VARIABLES = 200
MAX_VALUE_CHARS = 16 * 1024
MAX_ROUTES = 50
_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_VARIABLE = re.compile(r"^[A-Za-z0-9_.-]{1,128}$")
_COLOR = re.compile(r"^#[0-9a-fA-F]{6}$")
_TABLE = "api_workspaces"
_SECRETS_TABLE = "api_workspace_secrets"
_SEPARATOR = "\x1f"


class _Secrets(msgspec.Struct, frozen=True, kw_only=True):
    values: dict[str, str] = {}


def _now_ms() -> int:
    return int(time.time() * 1000)


def _invalid(message: str, field_name: str) -> TesterError:
    return TesterError(
        "api_studio.invalid_request", message, 400, {field_name: message}
    )


def _not_found() -> TesterError:
    return TesterError("api_studio.not_found", "Workspace not found.", 404)


def _text(raw: str, *, limit: int, field_name: str, label: str) -> str:
    text = raw.strip()
    if not text or len(text) > limit or any(ord(char) < 32 for char in text):
        raise _invalid(
            f"{label} must be 1 to {limit} printable characters.", field_name
        )
    return text


def _secret_key(environment_id: str, key: str) -> str:
    return f"{environment_id}{_SEPARATOR}{key}"


def _check_document(document: WorkspaceDocument, prefix: str) -> WorkspaceDocument:
    if not _ID.match(document.id):
        raise _invalid("Document ids use letters, digits, - and _.", f"{prefix}.id")
    title = _text(
        document.title, limit=120, field_name=f"{prefix}.title", label="Title"
    )
    if len(document.source) > MAX_SOURCE_CHARS:
        raise _invalid("The API description is larger than 4 MB.", f"{prefix}.source")
    source_url = (document.source_url or "").strip() or None
    if source_url is not None:
        try:
            parts = urlsplit(source_url)
        except ValueError as exc:
            raise _invalid("Enter a valid source URL.", f"{prefix}.sourceUrl") from exc
        if (
            len(source_url) > 2048
            or parts.scheme not in ("http", "https")
            or not parts.hostname
        ):
            raise _invalid("Use an http or https source URL.", f"{prefix}.sourceUrl")
    if len(document.scripts) > MAX_SCRIPTS_PER_DOCUMENT:
        raise _invalid(
            f"Use scripts on at most {MAX_SCRIPTS_PER_DOCUMENT} operations.",
            f"{prefix}.scripts",
        )
    scripts = {}
    for key, scripts_for in document.scripts.items():
        if not key or len(key) > 600:
            raise _invalid("Script keys must name one operation.", f"{prefix}.scripts")
        if (
            len(scripts_for.pre_request) > MAX_SCRIPT_CHARS
            or len(scripts_for.post_response) > MAX_SCRIPT_CHARS
        ):
            raise _invalid("Each script must be at most 64 KB.", f"{prefix}.scripts")
        if scripts_for.pre_request.strip() or scripts_for.post_response.strip():
            scripts[key] = scripts_for
    return msgspec.structs.replace(
        document, title=title, source_url=source_url, scripts=scripts
    )


def _check_environment(environment: Environment, prefix: str) -> Environment:
    if not _ID.match(environment.id):
        raise _invalid("Environment ids use letters, digits, - and _.", f"{prefix}.id")
    name = _text(environment.name, limit=60, field_name=f"{prefix}.name", label="Name")
    if environment.color is not None and not _COLOR.match(environment.color):
        raise _invalid("Use a #rrggbb color.", f"{prefix}.color")
    if len(environment.variables) > MAX_VARIABLES:
        raise _invalid(f"Use at most {MAX_VARIABLES} variables.", f"{prefix}.variables")
    seen: set[str] = set()
    for index, variable in enumerate(environment.variables):
        where = f"{prefix}.variables.{index}"
        if not _VARIABLE.match(variable.key):
            raise _invalid(
                "Variable names use letters, digits, ., - and _.", f"{where}.key"
            )
        if variable.key in seen:
            raise _invalid(f"{variable.key} is defined twice.", f"{where}.key")
        seen.add(variable.key)
        if len(variable.value) > MAX_VALUE_CHARS:
            raise _invalid("Variable values must be at most 16 KB.", f"{where}.value")
    return msgspec.structs.replace(environment, name=name)


def normalize_content(content: WorkspaceContent) -> WorkspaceContent:
    if len(content.documents) > MAX_DOCUMENTS:
        raise _invalid(
            f"Use at most {MAX_DOCUMENTS} API descriptions.", "content.documents"
        )
    if len(content.environments) > MAX_ENVIRONMENTS:
        raise _invalid(
            f"Use at most {MAX_ENVIRONMENTS} environments.", "content.environments"
        )
    documents = [
        _check_document(document, f"content.documents.{index}")
        for index, document in enumerate(content.documents)
    ]
    environments = [
        _check_environment(environment, f"content.environments.{index}")
        for index, environment in enumerate(content.environments)
    ]
    if len({document.id for document in documents}) != len(documents):
        raise _invalid("Document ids must be unique.", "content.documents")
    if len({environment.id for environment in environments}) != len(environments):
        raise _invalid("Environment ids must be unique.", "content.environments")
    return WorkspaceContent(
        documents=documents,
        environments=environments,
        routes=_check_routes(content.routes),
        settings=content.settings,
    )


def _check_routes(routes: list[TunnelRoute]) -> list[TunnelRoute]:
    if len(routes) > MAX_ROUTES:
        raise _invalid(f"Use at most {MAX_ROUTES} tunnel routes.", "content.routes")
    checked: list[TunnelRoute] = []
    seen: set[str] = set()
    for index, route in enumerate(routes):
        where = f"content.routes.{index}"
        try:
            origin = origin_of(route.origin)
        except TesterError as exc:
            raise _invalid(
                "Enter an origin like https://api.internal:8443.", f"{where}.origin"
            ) from exc
        if not _ID.match(route.target_id):
            raise _invalid("Choose a tunnel target.", f"{where}.targetId")
        if origin in seen:
            raise _invalid(f"{origin} is routed twice.", f"{where}.origin")
        seen.add(origin)
        checked.append(TunnelRoute(origin=origin, target_id=route.target_id))
    return checked


def split_secrets(content: WorkspaceContent) -> tuple[WorkspaceContent, dict[str, str]]:
    """Blank secret values in shared content and return them for the caller only.

    Empty values are returned too so an update can clear a stored secret.
    """
    secrets: dict[str, str] = {}
    environments: list[Environment] = []
    for environment in content.environments:
        variables: list[EnvironmentVariable] = []
        for variable in environment.variables:
            if variable.secret:
                secrets[_secret_key(environment.id, variable.key)] = variable.value
                variables.append(msgspec.structs.replace(variable, value=""))
            else:
                variables.append(variable)
        environments.append(msgspec.structs.replace(environment, variables=variables))
    return msgspec.structs.replace(content, environments=environments), secrets


def merge_secrets(
    content: WorkspaceContent, secrets: dict[str, str]
) -> WorkspaceContent:
    environments: list[Environment] = []
    for environment in content.environments:
        variables: list[EnvironmentVariable] = [
            msgspec.structs.replace(
                variable,
                value=secrets.get(_secret_key(environment.id, variable.key), ""),
            )
            if variable.secret
            else variable
            for variable in environment.variables
        ]
        environments.append(msgspec.structs.replace(environment, variables=variables))
    return msgspec.structs.replace(content, environments=environments)


def _secret_slots(content: WorkspaceContent) -> set[str]:
    return {
        _secret_key(environment.id, variable.key)
        for environment in content.environments
        for variable in environment.variables
        if variable.secret
    }


class WorkspaceService:
    def __init__(self, writer: DatabaseWriter, vault: TunnelVault) -> None:
        self.writer = writer
        self.vault = vault

    @staticmethod
    def _conn() -> apsw.Connection:
        return open_connection(get_db_path())

    # Encryption

    def _seal_content(self, workspace_id: str, content: WorkspaceContent) -> bytes:
        return self.vault.seal(
            content, table=_TABLE, row_id=workspace_id, purpose="content"
        )

    def _open_content(self, row: WorkspaceRow) -> WorkspaceContent:
        try:
            return self.vault.open(
                row.content_encrypted,
                WorkspaceContent,
                table=_TABLE,
                row_id=row.id,
                purpose="content",
                key_version=row.key_version,
            )
        except (ValueError, msgspec.DecodeError) as exc:
            raise TesterError(
                "api_studio.content_unavailable",
                "This workspace can't be decrypted with the current server key.",
                409,
            ) from exc

    def _seal_secrets(
        self, workspace_id: str, user_id: str, values: dict[str, str]
    ) -> bytes:
        return self.vault.seal(
            _Secrets(values=values),
            table=_SECRETS_TABLE,
            row_id=f"{workspace_id}:{user_id}",
            purpose="secrets",
        )

    def _open_secrets(
        self, conn: apsw.Connection, workspace_id: str, user_id: str
    ) -> dict[str, str]:
        stored = get_secrets(conn, workspace_id, user_id)
        if stored is None:
            return {}
        try:
            return self.vault.open(
                stored[0],
                _Secrets,
                table=_SECRETS_TABLE,
                row_id=f"{workspace_id}:{user_id}",
                purpose="secrets",
                key_version=stored[1],
            ).values
        except (ValueError, msgspec.DecodeError):
            return {}

    # Access

    def access(
        self, conn: apsw.Connection, actor: Actor, workspace_id: str
    ) -> Access | None:
        """The caller's access to a workspace without reading its content."""
        acl = get_workspace_acl(conn, workspace_id) if _ID.match(workspace_id) else None
        if acl is None:
            return None
        found = self._access(conn, actor, acl)
        return found[0] if found else None

    @staticmethod
    def _access(
        conn: apsw.Connection, actor: Actor, row: WorkspaceRow | WorkspaceAcl
    ) -> tuple[Access, bool] | None:
        """The caller's access and whether they may share or delete, or None."""
        if row.owner_user_id == actor.user_id:
            return "owner", True
        if (
            row.team_access == "none"
            or row.team_id is None
            or actor.team_id != row.team_id
        ):
            return None
        role = get_user_team_membership(conn, actor.user_id, row.team_id)
        if role is None:
            return None
        if role == "owner":
            return "write", True
        return row.team_access, False

    def _load(
        self, conn: apsw.Connection, actor: Actor, workspace_id: str
    ) -> tuple[WorkspaceRow, Access, bool]:
        row = get_workspace(conn, workspace_id) if _ID.match(workspace_id) else None
        if row is None:
            raise _not_found()
        access = self._access(conn, actor, row)
        if access is None:
            raise _not_found()
        return row, access[0], access[1]

    @staticmethod
    def _summary(
        row: WorkspaceRow, access: Access, can_manage: bool
    ) -> WorkspaceSummary:
        return WorkspaceSummary(
            id=row.id,
            name=row.name,
            owner=WorkspaceOwner(id=row.owner_user_id, full_name=row.owner_name),
            team_id=row.team_id,
            team_access=row.team_access,
            access=access,
            can_manage=can_manage,
            revision=row.revision,
            size_bytes=row.size_bytes,
            document_count=row.document_count,
            created_at=row.created_at,
            updated_at=row.updated_at,
            updated_by_name=row.updated_by_name,
        )

    @staticmethod
    def _audit(
        conn: apsw.Connection,
        actor: Actor,
        action: str,
        request_id: str,
        details: dict[str, Any],
    ) -> None:
        record_audit(
            conn,
            action,
            "success",
            request_id,
            actor_user_id=actor.user_id,
            team_id=actor.team_id,
            credential=actor.credential,
            details=details,
        )

    def _encode(
        self, workspace_id: str, content: WorkspaceContent
    ) -> tuple[bytes, int]:
        size = len(msgspec.msgpack.encode(content))
        if size > MAX_CONTENT_BYTES:
            raise _invalid("The workspace is larger than 8 MB.", "content")
        return self._seal_content(workspace_id, content), size

    # Operations

    def visible(self, actor: Actor) -> list[WorkspaceSummary]:
        conn = self._conn()
        try:
            result: list[WorkspaceSummary] = []
            for row in list_visible_workspaces(conn, actor.user_id, actor.team_id):
                access = self._access(conn, actor, row)
                if access is not None:
                    result.append(self._summary(row, *access))
            return result
        finally:
            conn.close()

    def get(self, actor: Actor, workspace_id: str) -> WorkspaceResponse:
        conn = self._conn()
        try:
            row, access, can_manage = self._load(conn, actor, workspace_id)
            content = self._open_content(row)
            secrets = self._open_secrets(conn, row.id, actor.user_id)
        finally:
            conn.close()
        return WorkspaceResponse(
            workspace=self._summary(row, access, can_manage),
            content=merge_secrets(content, secrets),
        )

    async def create(
        self, actor: Actor, data: CreateWorkspaceRequest, request_id: str
    ) -> WorkspaceResponse:
        name = _text(data.name, limit=80, field_name="name", label="Name")
        shared, submitted = split_secrets(normalize_content(data.content))
        secrets = {key: value for key, value in submitted.items() if value}
        workspace_id = str(uuid_utils.uuid7())
        sealed, size = self._encode(workspace_id, shared)
        now = _now_ms()

        def write(conn: apsw.Connection) -> WorkspaceRow:
            insert_workspace(
                conn,
                workspace_id=workspace_id,
                owner_user_id=actor.user_id,
                team_id=actor.team_id,
                name=name,
                content_encrypted=sealed,
                key_version=KEY_VERSION,
                size_bytes=size,
                document_count=len(shared.documents),
                now_ms=now,
            )
            if secrets:
                upsert_secrets(
                    conn,
                    workspace_id=workspace_id,
                    user_id=actor.user_id,
                    secrets_encrypted=self._seal_secrets(
                        workspace_id, actor.user_id, secrets
                    ),
                    key_version=KEY_VERSION,
                    now_ms=now,
                )
            self._audit(
                conn,
                actor,
                "api_studio.workspace.create",
                request_id,
                {"workspaceId": workspace_id, "documents": len(shared.documents)},
            )
            row = get_workspace(conn, workspace_id)
            assert row is not None
            return row

        row = await self.writer.execute_write(write)
        return WorkspaceResponse(
            workspace=self._summary(row, "owner", True),
            content=merge_secrets(shared, secrets),
        )

    async def update(
        self,
        actor: Actor,
        workspace_id: str,
        data: UpdateWorkspaceRequest,
        request_id: str,
    ) -> WorkspaceResponse:
        name = _text(data.name, limit=80, field_name="name", label="Name")
        shared, secrets = split_secrets(normalize_content(data.content))
        sealed, size = self._encode(workspace_id, shared)
        slots = _secret_slots(shared)
        now = _now_ms()

        def write(
            conn: apsw.Connection,
        ) -> tuple[WorkspaceRow, Access, bool, dict[str, str]]:
            row, access, can_manage = self._load(conn, actor, workspace_id)
            if access == "read":
                raise TesterError(
                    "auth.forbidden",
                    "You can view this workspace but not edit it.",
                    403,
                )
            if not update_workspace_content(
                conn,
                workspace_id=row.id,
                expected_revision=data.revision,
                name=name,
                content_encrypted=sealed,
                key_version=KEY_VERSION,
                size_bytes=size,
                document_count=len(shared.documents),
                updated_by=actor.user_id,
                now_ms=now,
            ):
                raise TesterError(
                    "api_studio.conflict",
                    "Someone else saved this workspace. Reload it and apply your change again.",
                    409,
                    {"revision": str(row.revision)},
                )
            kept = {
                key: value
                for key, value in self._open_secrets(
                    conn, row.id, actor.user_id
                ).items()
                if key in slots
            }
            for key, value in secrets.items():
                if value:
                    kept[key] = value
                else:
                    kept.pop(key, None)
            upsert_secrets(
                conn,
                workspace_id=row.id,
                user_id=actor.user_id,
                secrets_encrypted=self._seal_secrets(row.id, actor.user_id, kept),
                key_version=KEY_VERSION,
                now_ms=now,
            )
            self._audit(
                conn,
                actor,
                "api_studio.workspace.update",
                request_id,
                {
                    "workspaceId": row.id,
                    "revision": data.revision + 1,
                    "documents": len(shared.documents),
                },
            )
            fresh = get_workspace(conn, row.id)
            assert fresh is not None
            return fresh, access, can_manage, kept

        row, access, can_manage, kept = await self.writer.execute_write(write)
        return WorkspaceResponse(
            workspace=self._summary(row, access, can_manage),
            content=merge_secrets(shared, kept),
        )

    async def save_secrets(
        self,
        actor: Actor,
        workspace_id: str,
        values: list[SecretValue],
    ) -> None:
        if len(values) > MAX_ENVIRONMENTS * MAX_VARIABLES:
            raise _invalid("Too many secret values.", "values")
        for value in values:
            if len(value.value) > MAX_VALUE_CHARS:
                raise _invalid("Secret values must be at most 16 KB.", "values")
        now = _now_ms()

        def write(conn: apsw.Connection) -> None:
            row, _, _ = self._load(conn, actor, workspace_id)
            slots = _secret_slots(self._open_content(row))
            merged = {
                key: value
                for key, value in self._open_secrets(
                    conn, row.id, actor.user_id
                ).items()
                if key in slots
            }
            for item in values:
                key = _secret_key(item.environment_id, item.key)
                if key not in slots:
                    raise _invalid(
                        f"{item.key} is not a secret variable in this workspace.",
                        "values",
                    )
                if item.value:
                    merged[key] = item.value
                else:
                    merged.pop(key, None)
            upsert_secrets(
                conn,
                workspace_id=row.id,
                user_id=actor.user_id,
                secrets_encrypted=self._seal_secrets(row.id, actor.user_id, merged),
                key_version=KEY_VERSION,
                now_ms=now,
            )

        await self.writer.execute_write(write)

    async def share(
        self,
        actor: Actor,
        workspace_id: str,
        team_access: TeamAccess,
        request_id: str,
    ) -> WorkspaceSummary:
        now = _now_ms()

        def write(conn: apsw.Connection) -> WorkspaceSummary:
            row, _, can_manage = self._load(conn, actor, workspace_id)
            if not can_manage:
                raise TesterError(
                    "auth.forbidden",
                    "Only the owner or a team owner can change sharing.",
                    403,
                )
            team_id = row.team_id
            if team_access != "none":
                if actor.team_id is None:
                    raise TesterError(
                        "auth.no_team", "Join a team before sharing a workspace.", 409
                    )
                if row.owner_user_id == actor.user_id:
                    team_id = actor.team_id
            update_workspace_sharing(
                conn,
                workspace_id=row.id,
                team_id=team_id,
                team_access=team_access,
                now_ms=now,
            )
            self._audit(
                conn,
                actor,
                "api_studio.workspace.share",
                request_id,
                {"workspaceId": row.id, "teamId": team_id, "teamAccess": team_access},
            )
            fresh = get_workspace(conn, row.id)
            assert fresh is not None
            access = self._access(conn, actor, fresh)
            if access is None:
                return self._summary(fresh, "read", False)
            return self._summary(fresh, *access)

        return await self.writer.execute_write(write)

    async def delete(self, actor: Actor, workspace_id: str, request_id: str) -> None:
        def write(conn: apsw.Connection) -> None:
            row, _, can_manage = self._load(conn, actor, workspace_id)
            if not can_manage:
                raise TesterError(
                    "auth.forbidden",
                    "Only the owner or a team owner can delete it.",
                    403,
                )
            delete_workspace(conn, row.id)
            self._audit(
                conn,
                actor,
                "api_studio.workspace.delete",
                request_id,
                {"workspaceId": row.id},
            )

        await self.writer.execute_write(write)
