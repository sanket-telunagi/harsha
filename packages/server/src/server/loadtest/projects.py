import re
import time
from typing import Any, cast

import apsw
import msgspec
import uuid_utils

from server.auth.actor import Actor
from server.auth.throttle import record_audit
from server.database.connection import open_connection
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.loadtest import k6
from server.loadtest.schemas import (
    CreateProjectRequest,
    EnvironmentView,
    EnvVariableInput,
    EnvVariableView,
    FileKind,
    NewEnvironmentInput,
    NewFileInput,
    ProjectDetailResponse,
    ProjectFileDetail,
    ProjectFileView,
    ProjectView,
    SaveEnvironmentRequest,
    UpdateFileRequest,
    UpdateProjectRequest,
)
from server.paths import get_db_path
from server.tunnels.vault import KEY_VERSION, TunnelVault

MAX_FILES = 200
MAX_ENVIRONMENTS = 20
MAX_VARIABLES = 100
MAX_SCRIPT_BYTES = 1024 * 1024
MAX_DATA_BYTES = 5 * 1024 * 1024
MAX_BUNDLE_BYTES = 25 * 1024 * 1024
MAX_VALUE = 16 * 1024
_ENVIRONMENTS = "loadtest_environments"
_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_SEGMENT = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$")
_EXTENSIONS: dict[FileKind, tuple[str, ...]] = {
    "scenario": (".js", ".mjs", ".ts"),
    "module": (".js", ".mjs", ".ts", ".json"),
    "data": (".csv", ".json", ".txt", ".tsv"),
}

STARTER_SCENARIO = """import http from "k6/http";
import { check, sleep } from "k6";

export const options = {
  discardResponseBodies: true,
  thresholds: {
    http_req_failed: ["rate<0.01"],
    http_req_duration: ["p(95)<500"],
  },
};

const BASE_URL = __ENV.BASE_URL || "https://quickpizza.grafana.com";

export default function () {
  const res = http.get(`${BASE_URL}/`, { tags: { name: "GET /" } });
  check(res, { "status is 200": (r) => r.status === 200 });
  sleep(1);
}
"""


class _Secrets(msgspec.Struct, frozen=True):
    values: dict[str, str]


class _Variable(msgspec.Struct, frozen=True):
    key: str
    value: str
    secret: bool


def _now_ms() -> int:
    return int(time.time() * 1000)


def _invalid(message: str, field_name: str) -> TesterError:
    return TesterError("loadtest.invalid_request", message, 400, {field_name: message})


def _not_found(what: str = "Project") -> TesterError:
    return TesterError("loadtest.not_found", f"{what} not found.", 404)


def _name(raw: str, *, limit: int, field_name: str) -> str:
    text = raw.strip()
    if not text or len(text) > limit or any(ord(char) < 32 for char in text):
        raise _invalid(f"Use 1 to {limit} printable characters.", field_name)
    return text


def check_path(raw: str, kind: FileKind, field_name: str = "path") -> str:
    path = raw.strip().strip("/")
    segments = path.split("/")
    if (
        not path
        or len(path) > 200
        or len(segments) > 6
        or not all(_SEGMENT.match(segment) for segment in segments)
    ):
        raise _invalid(
            "Paths use letters, digits, '.', '_' and '-', separated by '/'.", field_name
        )
    if not path.lower().endswith(_EXTENSIONS[kind]):
        raise _invalid(
            f"A {kind} file ends with {', '.join(_EXTENSIONS[kind])}.", field_name
        )
    return path


def _check_content(content: str, kind: FileKind, field_name: str = "content") -> str:
    limit = MAX_DATA_BYTES if kind == "data" else MAX_SCRIPT_BYTES
    if len(content.encode()) > limit:
        raise _invalid(f"Files are limited to {limit // (1024 * 1024)} MB.", field_name)
    return content


class ProjectRow(msgspec.Struct, frozen=True, kw_only=True):
    id: str
    owner_user_id: str
    owner_name: str | None
    team_id: str | None
    name: str
    description: str
    default_runner_id: str | None
    file_count: int
    created_at: int
    updated_at: int


_PROJECT_SELECT = """
    SELECT p.id, p.owner_user_id, u.full_name, p.team_id, p.name, p.description,
           p.default_runner_id,
           (SELECT count(*) FROM loadtest_files f WHERE f.project_id = p.id),
           p.created_at, p.updated_at
    FROM loadtest_projects p
    LEFT JOIN users u ON u.id = p.owner_user_id
"""


def _project(raw: Any) -> ProjectRow:
    return ProjectRow(
        id=str(raw[0]),
        owner_user_id=str(raw[1]),
        owner_name=cast(str | None, raw[2]),
        team_id=cast(str | None, raw[3]),
        name=str(raw[4]),
        description=str(raw[5]),
        default_runner_id=cast(str | None, raw[6]),
        file_count=int(raw[7]),
        created_at=int(raw[8]),
        updated_at=int(raw[9]),
    )


class EnvironmentRow(msgspec.Struct, frozen=True, kw_only=True):
    id: str
    project_id: str
    name: str
    variables: list[_Variable]
    secrets_encrypted: bytes
    key_version: int
    updated_at: int


def _environment(raw: Any) -> EnvironmentRow:
    return EnvironmentRow(
        id=str(raw[0]),
        project_id=str(raw[1]),
        name=str(raw[2]),
        variables=msgspec.json.decode(str(raw[3]), type=list[_Variable]),
        secrets_encrypted=bytes(raw[4]),
        key_version=int(raw[5]),
        updated_at=int(raw[6]),
    )


_ENVIRONMENT_SELECT = """
    SELECT id, project_id, name, variables_json, secrets_encrypted, key_version, updated_at
    FROM loadtest_environments
"""


class LoadTestProjects:
    """Load test projects: files, environments and the secrets those hold.

    A project is private to its owner unless shared with the owner's team; anyone
    who can see a project can edit its files and environments.
    """

    def __init__(self, writer: DatabaseWriter, vault: TunnelVault) -> None:
        self.writer = writer
        self.vault = vault

    @staticmethod
    def _conn() -> apsw.Connection:
        return open_connection(get_db_path())

    # Access

    @staticmethod
    def _visible(actor: Actor, row: ProjectRow) -> bool:
        return row.owner_user_id == actor.user_id or (
            row.team_id is not None and row.team_id == actor.team_id
        )

    @staticmethod
    def _can_manage(actor: Actor, row: ProjectRow) -> bool:
        return row.owner_user_id == actor.user_id or actor.platform_role == "admin"

    def _row(self, conn: apsw.Connection, actor: Actor, project_id: str) -> ProjectRow:
        raw = (
            conn.cursor()
            .execute(f"{_PROJECT_SELECT} WHERE p.id = ?", (project_id,))
            .fetchone()
            if _ID.match(project_id)
            else None
        )
        row = _project(raw) if raw else None
        if row is None or not self._visible(actor, row):
            raise _not_found()
        return row

    def _view(self, actor: Actor, row: ProjectRow) -> ProjectView:
        return ProjectView(
            id=row.id,
            name=row.name,
            description=row.description,
            owner_user_id=row.owner_user_id,
            owner_name=row.owner_name,
            team_id=row.team_id,
            shared=row.team_id is not None,
            default_runner_id=row.default_runner_id,
            can_manage=self._can_manage(actor, row),
            file_count=row.file_count,
            created_at=row.created_at,
            updated_at=row.updated_at,
        )

    def visible_project(self, actor: Actor, project_id: str) -> None:
        conn = self._conn()
        try:
            self._row(conn, actor, project_id)
        finally:
            conn.close()

    # Secrets

    def _seal(self, environment_id: str, values: dict[str, str]) -> bytes:
        return self.vault.seal(
            _Secrets(values),
            table=_ENVIRONMENTS,
            row_id=environment_id,
            purpose="secrets",
        )

    def _open(self, row: EnvironmentRow) -> dict[str, str]:
        try:
            return self.vault.open(
                row.secrets_encrypted,
                _Secrets,
                table=_ENVIRONMENTS,
                row_id=row.id,
                purpose="secrets",
                key_version=row.key_version,
            ).values
        except ValueError as exc:
            raise TesterError(
                "loadtest.secret_unavailable",
                f"The secrets in {row.name} can't be decrypted. Enter them again.",
                409,
            ) from exc

    @staticmethod
    def _environment_view(
        row: EnvironmentRow, secrets: dict[str, str]
    ) -> EnvironmentView:
        return EnvironmentView(
            id=row.id,
            name=row.name,
            variables=[
                EnvVariableView(
                    key=item.key,
                    value="" if item.secret else item.value,
                    secret=item.secret,
                    has_value=bool(secrets.get(item.key))
                    if item.secret
                    else bool(item.value),
                )
                for item in row.variables
            ],
            updated_at=row.updated_at,
        )

    @staticmethod
    def _check_variables(
        items: list[EnvVariableInput], previous: dict[str, str]
    ) -> tuple[list[_Variable], dict[str, str]]:
        if len(items) > MAX_VARIABLES:
            raise _invalid(f"Use at most {MAX_VARIABLES} variables.", "variables")
        variables: list[_Variable] = []
        secrets: dict[str, str] = {}
        seen: set[str] = set()
        for index, item in enumerate(items):
            key = item.key.strip()
            if not k6.ENV_NAME.match(key):
                raise _invalid(
                    "Names start with a letter or _ and use letters, digits and _.",
                    f"variables.{index}.key",
                )
            if key in seen:
                raise _invalid(f"{key} is defined twice.", f"variables.{index}.key")
            seen.add(key)
            value = item.value
            if value is None:
                # Preserve the stored encrypted value when keeping a secret OR when
                # promoting a saved secret back to plain text without re-typing it.
                value = previous.get(key, "")
            value = value or ""
            if len(value) > MAX_VALUE or any(c in value for c in "\r\n\0"):
                raise _invalid(
                    "Values must be one line of at most 16 KB.",
                    f"variables.{index}.value",
                )
            if item.secret:
                secrets[key] = value
                variables.append(_Variable(key, "", True))
            else:
                variables.append(_Variable(key, value, False))
        return variables, secrets

    # Projects

    def projects(self, actor: Actor) -> list[ProjectView]:
        conn = self._conn()
        try:
            rows = conn.cursor().execute(
                f"""{_PROJECT_SELECT}
                WHERE p.owner_user_id = ? OR (p.team_id IS NOT NULL AND p.team_id = ?)
                ORDER BY p.updated_at DESC
                """,
                (actor.user_id, actor.team_id),
            )
            return [self._view(actor, _project(raw)) for raw in rows.fetchall()]
        finally:
            conn.close()

    def project(self, actor: Actor, project_id: str) -> ProjectDetailResponse:
        conn = self._conn()
        try:
            row = self._row(conn, actor, project_id)
            files = [
                ProjectFileView(
                    id=str(raw[0]),
                    path=str(raw[1]),
                    kind=cast(FileKind, raw[2]),
                    size=int(cast(int, raw[3])),
                    updated_at=int(cast(int, raw[4])),
                )
                for raw in conn.cursor()
                .execute(
                    """
                    SELECT id, path, kind, length(CAST(content AS BLOB)), updated_at
                    FROM loadtest_files WHERE project_id = ? ORDER BY path
                    """,
                    (row.id,),
                )
                .fetchall()
            ]
            environments = [
                _environment(raw)
                for raw in conn.cursor()
                .execute(
                    f"{_ENVIRONMENT_SELECT} WHERE project_id = ? ORDER BY created_at",
                    (row.id,),
                )
                .fetchall()
            ]
        finally:
            conn.close()
        return ProjectDetailResponse(
            project=self._view(actor, row),
            files=files,
            environments=[
                self._environment_view(env, self._open(env)) for env in environments
            ],
        )

    async def create_project(
        self, actor: Actor, data: CreateProjectRequest, request_id: str
    ) -> ProjectDetailResponse:
        name = _name(data.name, limit=120, field_name="name")
        description = data.description.strip()
        if len(description) > 2000:
            raise _invalid(
                "Descriptions are limited to 2000 characters.", "description"
            )
        if data.shared and actor.team_id is None:
            raise _invalid("Join a team to share projects.", "shared")
        files: list[NewFileInput] = list(data.files) or [
            NewFileInput(
                path="scenarios/smoke.js", kind="scenario", content=STARTER_SCENARIO
            )
        ]
        if len(files) > MAX_FILES:
            raise _invalid(f"Projects hold at most {MAX_FILES} files.", "files")
        checked: list[tuple[str, FileKind, str]] = []
        paths: set[str] = set()
        for index, item in enumerate(files):
            path = check_path(item.path, item.kind, f"files.{index}.path")
            if path in paths:
                raise _invalid(f"{path} is listed twice.", f"files.{index}.path")
            paths.add(path)
            checked.append(
                (
                    path,
                    item.kind,
                    _check_content(item.content, item.kind, f"files.{index}.content"),
                )
            )
        environments = list(data.environments) or [
            NewEnvironmentInput(
                name="Default",
                variables=[
                    EnvVariableInput(
                        key="BASE_URL", value="https://quickpizza.grafana.com"
                    )
                ],
            )
        ]
        if len(environments) > MAX_ENVIRONMENTS:
            raise _invalid(
                f"Projects hold at most {MAX_ENVIRONMENTS} environments.",
                "environments",
            )
        prepared: list[tuple[str, str, list[_Variable], dict[str, str]]] = []
        names: set[str] = set()
        for index, env in enumerate(environments):
            env_name = _name(
                env.name, limit=64, field_name=f"environments.{index}.name"
            )
            if env_name.lower() in names:
                raise _invalid(
                    f"{env_name} is listed twice.", f"environments.{index}.name"
                )
            names.add(env_name.lower())
            variables, secrets = self._check_variables(env.variables, {})
            prepared.append((str(uuid_utils.uuid7()), env_name, variables, secrets))

        project_id = str(uuid_utils.uuid7())
        now = _now_ms()

        def write(conn: apsw.Connection) -> None:
            cursor = conn.cursor()
            cursor.execute(
                """
                INSERT INTO loadtest_projects (
                    id, owner_user_id, team_id, name, description, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    project_id,
                    actor.user_id,
                    actor.team_id if data.shared else None,
                    name,
                    description,
                    now,
                    now,
                ),
            )
            for path, kind, content in checked:
                cursor.execute(
                    """
                    INSERT INTO loadtest_files (
                        id, project_id, path, kind, content, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        str(uuid_utils.uuid7()),
                        project_id,
                        path,
                        kind,
                        content,
                        now,
                        now,
                    ),
                )
            for env_id, env_name, variables, secrets in prepared:
                self._insert_environment(
                    conn, env_id, project_id, env_name, variables, secrets, now
                )
            self._audit(
                conn,
                actor,
                "loadtest.project.create",
                request_id,
                {"projectId": project_id, "files": len(checked)},
            )

        await self.writer.execute_write(write)
        return self.project(actor, project_id)

    async def update_project(
        self, actor: Actor, project_id: str, data: UpdateProjectRequest, request_id: str
    ) -> ProjectView:
        name = _name(data.name, limit=120, field_name="name")
        description = data.description.strip()
        if len(description) > 2000:
            raise _invalid(
                "Descriptions are limited to 2000 characters.", "description"
            )
        if data.default_runner_id is not None and not _ID.match(data.default_runner_id):
            raise _invalid("Unknown runner.", "defaultRunnerId")

        def write(conn: apsw.Connection) -> None:
            row = self._row(conn, actor, project_id)
            team_id = row.team_id
            if data.shared != (row.team_id is not None):
                if not self._can_manage(actor, row):
                    raise TesterError(
                        "auth.forbidden",
                        "Only the project's owner can change sharing.",
                        403,
                    )
                if data.shared and actor.team_id is None:
                    raise _invalid("Join a team to share projects.", "shared")
                team_id = actor.team_id if data.shared else None
            runner_id = data.default_runner_id
            if (
                runner_id is not None
                and conn.cursor()
                .execute("SELECT 1 FROM loadtest_runners WHERE id = ?", (runner_id,))
                .fetchone()
                is None
            ):
                raise _invalid("Unknown runner.", "defaultRunnerId")
            conn.cursor().execute(
                """
                UPDATE loadtest_projects
                SET name = ?, description = ?, team_id = ?, default_runner_id = ?,
                    updated_at = ?
                WHERE id = ?
                """,
                (name, description, team_id, runner_id, _now_ms(), row.id),
            )
            self._audit(
                conn,
                actor,
                "loadtest.project.update",
                request_id,
                {"projectId": row.id},
            )

        await self.writer.execute_write(write)
        conn = self._conn()
        try:
            return self._view(actor, self._row(conn, actor, project_id))
        finally:
            conn.close()

    async def delete_project(
        self, actor: Actor, project_id: str, request_id: str
    ) -> None:
        def write(conn: apsw.Connection) -> None:
            row = self._row(conn, actor, project_id)
            if not self._can_manage(actor, row):
                raise TesterError(
                    "auth.forbidden", "Only the project's owner can delete it.", 403
                )
            conn.cursor().execute(
                "DELETE FROM loadtest_projects WHERE id = ?", (row.id,)
            )
            self._audit(
                conn,
                actor,
                "loadtest.project.delete",
                request_id,
                {"projectId": row.id},
            )

        await self.writer.execute_write(write)

    @staticmethod
    def _touch(conn: apsw.Connection, project_id: str, now: int) -> None:
        conn.cursor().execute(
            "UPDATE loadtest_projects SET updated_at = ? WHERE id = ?",
            (now, project_id),
        )

    # Files

    @staticmethod
    def _file(
        conn: apsw.Connection, project_id: str, file_id: str
    ) -> ProjectFileDetail:
        raw = (
            conn.cursor()
            .execute(
                """
                SELECT id, path, kind, content, updated_at FROM loadtest_files
                WHERE id = ? AND project_id = ?
                """,
                (file_id, project_id),
            )
            .fetchone()
            if _ID.match(file_id)
            else None
        )
        if raw is None:
            raise _not_found("File")
        return ProjectFileDetail(
            id=str(raw[0]),
            path=str(raw[1]),
            kind=cast(FileKind, raw[2]),
            content=str(raw[3]),
            updated_at=int(raw[4]),
        )

    def file(self, actor: Actor, project_id: str, file_id: str) -> ProjectFileDetail:
        conn = self._conn()
        try:
            row = self._row(conn, actor, project_id)
            return self._file(conn, row.id, file_id)
        finally:
            conn.close()

    async def create_file(
        self, actor: Actor, project_id: str, data: NewFileInput, request_id: str
    ) -> ProjectFileDetail:
        path = check_path(data.path, data.kind)
        content = _check_content(data.content, data.kind)
        file_id = str(uuid_utils.uuid7())
        now = _now_ms()

        def write(conn: apsw.Connection) -> None:
            row = self._row(conn, actor, project_id)
            cursor = conn.cursor()
            if row.file_count >= MAX_FILES:
                raise _invalid(f"Projects hold at most {MAX_FILES} files.", "path")
            if cursor.execute(
                "SELECT 1 FROM loadtest_files WHERE project_id = ? AND path = ?",
                (row.id, path),
            ).fetchone():
                raise TesterError(
                    "loadtest.file_exists",
                    f"{path} already exists.",
                    409,
                    {"path": path},
                )
            cursor.execute(
                """
                INSERT INTO loadtest_files (
                    id, project_id, path, kind, content, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (file_id, row.id, path, data.kind, content, now, now),
            )
            self._touch(conn, row.id, now)

        await self.writer.execute_write(write)
        return self.file(actor, project_id, file_id)

    async def update_file(
        self,
        actor: Actor,
        project_id: str,
        file_id: str,
        data: UpdateFileRequest,
        request_id: str,
    ) -> ProjectFileDetail:
        now = _now_ms()

        def write(conn: apsw.Connection) -> None:
            row = self._row(conn, actor, project_id)
            current = self._file(conn, row.id, file_id)
            path = current.path
            if data.path is not None:
                path = check_path(data.path, current.kind)
                if (
                    path != current.path
                    and conn.cursor()
                    .execute(
                        "SELECT 1 FROM loadtest_files WHERE project_id = ? AND path = ?",
                        (row.id, path),
                    )
                    .fetchone()
                ):
                    raise TesterError(
                        "loadtest.file_exists",
                        f"{path} already exists.",
                        409,
                        {"path": path},
                    )
            content = (
                current.content
                if data.content is None
                else _check_content(data.content, current.kind)
            )
            conn.cursor().execute(
                """
                UPDATE loadtest_files SET path = ?, content = ?, updated_at = ?
                WHERE id = ?
                """,
                (path, content, now, current.id),
            )
            self._touch(conn, row.id, now)

        await self.writer.execute_write(write)
        return self.file(actor, project_id, file_id)

    async def delete_file(
        self, actor: Actor, project_id: str, file_id: str, request_id: str
    ) -> None:
        def write(conn: apsw.Connection) -> None:
            row = self._row(conn, actor, project_id)
            current = self._file(conn, row.id, file_id)
            conn.cursor().execute(
                "DELETE FROM loadtest_files WHERE id = ?", (current.id,)
            )
            self._touch(conn, row.id, _now_ms())

        await self.writer.execute_write(write)

    # Environments

    def _insert_environment(
        self,
        conn: apsw.Connection,
        env_id: str,
        project_id: str,
        name: str,
        variables: list[_Variable],
        secrets: dict[str, str],
        now: int,
    ) -> None:
        conn.cursor().execute(
            """
            INSERT INTO loadtest_environments (
                id, project_id, name, variables_json, secrets_encrypted, key_version,
                created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                env_id,
                project_id,
                name,
                msgspec.json.encode(variables).decode(),
                self._seal(env_id, secrets),
                KEY_VERSION,
                now,
                now,
            ),
        )

    @staticmethod
    def _environment_row(
        conn: apsw.Connection, project_id: str, environment_id: str
    ) -> EnvironmentRow:
        raw = (
            conn.cursor()
            .execute(
                f"{_ENVIRONMENT_SELECT} WHERE id = ? AND project_id = ?",
                (environment_id, project_id),
            )
            .fetchone()
            if _ID.match(environment_id)
            else None
        )
        if raw is None:
            raise _not_found("Environment")
        return _environment(raw)

    @staticmethod
    def _name_taken(
        conn: apsw.Connection, project_id: str, name: str, except_id: str | None
    ) -> bool:
        return (
            conn.cursor()
            .execute(
                """
                SELECT 1 FROM loadtest_environments
                WHERE project_id = ? AND lower(name) = lower(?) AND id IS NOT ?
                """,
                (project_id, name, except_id),
            )
            .fetchone()
            is not None
        )

    async def create_environment(
        self,
        actor: Actor,
        project_id: str,
        data: SaveEnvironmentRequest,
        request_id: str,
    ) -> EnvironmentView:
        name = _name(data.name, limit=64, field_name="name")
        variables, secrets = self._check_variables(data.variables, {})
        env_id = str(uuid_utils.uuid7())
        now = _now_ms()

        def write(conn: apsw.Connection) -> None:
            row = self._row(conn, actor, project_id)
            count = (
                conn.cursor()
                .execute(
                    "SELECT count(*) FROM loadtest_environments WHERE project_id = ?",
                    (row.id,),
                )
                .fetchone()
            )
            if count and int(count[0]) >= MAX_ENVIRONMENTS:
                raise _invalid(
                    f"Projects hold at most {MAX_ENVIRONMENTS} environments.", "name"
                )
            if self._name_taken(conn, row.id, name, None):
                raise _invalid(f"{name} already exists.", "name")
            self._insert_environment(
                conn, env_id, row.id, name, variables, secrets, now
            )
            self._touch(conn, row.id, now)
            self._audit(
                conn,
                actor,
                "loadtest.environment.create",
                request_id,
                {
                    "projectId": row.id,
                    "environmentId": env_id,
                    "names": sorted(item.key for item in variables),
                },
            )

        await self.writer.execute_write(write)
        return self._environment_view(
            self._environment_row_fresh(project_id, env_id), secrets
        )

    def _environment_row_fresh(
        self, project_id: str, environment_id: str
    ) -> EnvironmentRow:
        conn = self._conn()
        try:
            return self._environment_row(conn, project_id, environment_id)
        finally:
            conn.close()

    async def update_environment(
        self,
        actor: Actor,
        project_id: str,
        environment_id: str,
        data: SaveEnvironmentRequest,
        request_id: str,
    ) -> EnvironmentView:
        name = _name(data.name, limit=64, field_name="name")
        now = _now_ms()

        def write(conn: apsw.Connection) -> dict[str, str]:
            row = self._row(conn, actor, project_id)
            current = self._environment_row(conn, row.id, environment_id)
            variables, secrets = self._check_variables(
                data.variables, self._open(current)
            )
            if self._name_taken(conn, row.id, name, current.id):
                raise _invalid(f"{name} already exists.", "name")
            conn.cursor().execute(
                """
                UPDATE loadtest_environments
                SET name = ?, variables_json = ?, secrets_encrypted = ?, key_version = ?,
                    updated_at = ?
                WHERE id = ?
                """,
                (
                    name,
                    msgspec.json.encode(variables).decode(),
                    self._seal(current.id, secrets),
                    KEY_VERSION,
                    now,
                    current.id,
                ),
            )
            self._touch(conn, row.id, now)
            self._audit(
                conn,
                actor,
                "loadtest.environment.update",
                request_id,
                {
                    "projectId": row.id,
                    "environmentId": current.id,
                    "names": sorted(item.key for item in variables),
                },
            )
            return secrets

        secrets = await self.writer.execute_write(write)
        return self._environment_view(
            self._environment_row_fresh(project_id, environment_id), secrets
        )

    async def delete_environment(
        self, actor: Actor, project_id: str, environment_id: str, request_id: str
    ) -> None:
        def write(conn: apsw.Connection) -> None:
            row = self._row(conn, actor, project_id)
            current = self._environment_row(conn, row.id, environment_id)
            conn.cursor().execute(
                "DELETE FROM loadtest_environments WHERE id = ?", (current.id,)
            )
            self._touch(conn, row.id, _now_ms())

        await self.writer.execute_write(write)

    def bundle(self, actor: Actor, project_id: str) -> dict[str, str]:
        """Every file in the project by path, for uploading next to a run's entry script."""
        conn = self._conn()
        try:
            row = self._row(conn, actor, project_id)
            files = {
                str(raw[0]): str(raw[1])
                for raw in conn.cursor()
                .execute(
                    "SELECT path, content FROM loadtest_files WHERE project_id = ?",
                    (row.id,),
                )
                .fetchall()
            }
        finally:
            conn.close()
        if sum(len(content.encode()) for content in files.values()) > MAX_BUNDLE_BYTES:
            raise _invalid(
                f"The project's files add up to more than {MAX_BUNDLE_BYTES // (1024 * 1024)} MB.",
                "projectId",
            )
        return files

    def resolve_environment(
        self, actor: Actor, project_id: str, environment_id: str
    ) -> dict[str, str]:
        """Every variable in the environment, with secrets decrypted, for a run's stdin."""
        conn = self._conn()
        try:
            row = self._row(conn, actor, project_id)
            env = self._environment_row(conn, row.id, environment_id)
        finally:
            conn.close()
        secrets = self._open(env)
        return {
            item.key: secrets.get(item.key, "") if item.secret else item.value
            for item in env.variables
        }

    def secret_values(
        self, actor: Actor, project_id: str, environment_id: str
    ) -> tuple[str, ...]:
        """Decrypted secret values for in-memory log redaction (never persisted)."""
        conn = self._conn()
        try:
            row = self._row(conn, actor, project_id)
            env = self._environment_row(conn, row.id, environment_id)
        finally:
            conn.close()
        secrets = self._open(env)
        return tuple(
            sorted(
                {val for val in secrets.values() if isinstance(val, str) and len(val) >= 4},
                key=len,
                reverse=True,
            )
        )

    async def reveal_secret(
        self,
        actor: Actor,
        project_id: str,
        environment_id: str,
        key: str,
        request_id: str,
    ) -> tuple[str, str]:
        """Decrypt and return a single secret value for an authorized browser session, with audit."""
        clean_key = key.strip()
        if not k6.ENV_NAME.match(clean_key):
            raise _invalid("Invalid variable name.", "key")

        def read_and_audit(conn: apsw.Connection) -> tuple[str, str]:
            row = self._row(conn, actor, project_id)
            env = self._environment_row(conn, row.id, environment_id)
            target = next((item for item in env.variables if item.key == clean_key), None)
            if target is None:
                raise _not_found("Variable")
            if not target.secret:
                raise _invalid("This variable is not marked as secret.", "key")
            secrets = self._open(env)
            value = secrets.get(clean_key, "")
            self._audit(
                conn,
                actor,
                "loadtest.environment.secret.reveal",
                request_id,
                {
                    "projectId": row.id,
                    "environmentId": env.id,
                    "key": clean_key,
                },
            )
            return clean_key, value

        return await self.writer.execute_write(read_and_audit)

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
