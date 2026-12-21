from __future__ import annotations

import asyncio
import json
import logging
import os
import sys
import time
from pathlib import Path
from typing import Any

import apsw
import uuid_utils

from server.auth.actor import Actor
from server.auth.throttle import record_audit
from server.database.connection import open_connection
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.notebooks.packages import (
    NotebookPackageService,
    PackageCheckResponse,
    ensure_managed_site_packages_on_sys_path,
    parse_pep723_dependencies,
)
from server.notebooks.paths import (
    get_notebook_file_size_bytes,
    notebook_file_path,
    notebook_workspace_dir,
    remove_notebook_storage,
    validate_notebook_id,
)
from server.notebooks.repository import (
    NotebookRow,
    can_manage_notebook,
    delete_notebook,
    delete_notebook_share,
    find_active_user_by_id_or_email,
    get_notebook,
    insert_notebook,
    list_notebook_shares,
    list_notebooks,
    list_shareable_users,
    resolve_effective_permission,
    touch_notebook_opened,
    touch_notebook_updated,
    update_notebook_metadata,
    update_notebook_sharing,
    upsert_notebook_share,
)
from server.notebooks.schemas import (
    CreateNotebookRequest,
    GrantNotebookShareRequest,
    NotebookDetail,
    NotebookEffectivePermission,
    NotebookHeadlessResponse,
    NotebookMode,
    NotebookSessionView,
    NotebookShareView,
    NotebookSummary,
    NotebookTeamAccess,
    NotebookVisibility,
    ShareableUserView,
    UpdateNotebookRequest,
    UpdateNotebookSharingRequest,
)
from server.notebooks.supervisor import MarimoSession, MarimoSupervisor, sdk_pythonpath
from server.notebooks.templates import render_notebook_template
from server.paths import get_db_path

logger = logging.getLogger(__name__)
_SERVER_SRC_DIR = str(Path(__file__).resolve().parents[2])

MAX_TITLE_CHARS = 120
MAX_DESCRIPTION_CHARS = 500
MAX_SOURCE_BYTES = 2 * 1024 * 1024


def _now_ms() -> int:
    return int(time.time() * 1000)


def _clean_title(raw: str) -> str:
    title = " ".join(raw.strip().split())
    if not (1 <= len(title) <= MAX_TITLE_CHARS) or any(ord(c) < 32 for c in title):
        raise TesterError(
            "notebook.invalid_request",
            f"Notebook title must be between 1 and {MAX_TITLE_CHARS} characters.",
            400,
            {"title": "Enter a valid notebook title."},
        )
    return title


def _clean_description(raw: str) -> str:
    desc = raw.strip()
    if len(desc) > MAX_DESCRIPTION_CHARS:
        raise TesterError(
            "notebook.invalid_request",
            f"Description must be at most {MAX_DESCRIPTION_CHARS} characters.",
            400,
            {"description": f"Use at most {MAX_DESCRIPTION_CHARS} characters."},
        )
    return desc


def _clean_list(items: list[str], *, limit: int = 20) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for item in items:
        val = item.strip()
        if not val or val in seen:
            continue
        seen.add(val)
        out.append(val[:120])
        if len(out) >= limit:
            break
    return out


class NotebookService:
    """Manages Marimo notebook metadata, storage, MS-style sharing RBAC, and sessions."""

    def __init__(self, writer: DatabaseWriter) -> None:
        self.writer = writer
        self.supervisor = MarimoSupervisor()
        self.packages = NotebookPackageService(writer)
        self._inprocess_tokens: dict[tuple[str, str], str] = {}

    def start(self) -> None:
        self.supervisor.start()

    async def close(self) -> None:
        for tok in list(self._inprocess_tokens.values()):
            self.supervisor.revoke_ephemeral_token(tok)
        self._inprocess_tokens.clear()
        await self.supervisor.close()

    def _conn(self) -> apsw.Connection:
        return open_connection(get_db_path())

    def resolve_kernel_token(self, token: str, conn: Any = None) -> Actor | None:
        return self.supervisor.resolve_token(token, conn=conn)

    def _session_view(
        self, notebook_id: str, user_id: str
    ) -> NotebookSessionView | None:
        sess = self.supervisor.get_session(notebook_id, user_id)
        if sess is None:
            return None
        return NotebookSessionView(
            notebook_id=notebook_id,
            mode=sess.mode,
            running=True,
            started_at=sess.started_at,
            proxy_url=f"{sess.base_url}/",
        )

    def _to_summary(self, actor: Actor, row: NotebookRow) -> NotebookSummary | None:
        perm = resolve_effective_permission(actor, row)
        if perm is None:
            return None
        can_edit = perm in ("owner", "edit")
        can_run = perm in ("owner", "edit", "run")
        can_manage = can_manage_notebook(actor, row)
        return NotebookSummary(
            id=row.id,
            owner_user_id=row.owner_user_id,
            owner_name=row.owner_name,
            owner_email=row.owner_email,
            team_id=row.team_id,
            team_name=row.team_name,
            title=row.title,
            description=row.description,
            visibility=row.visibility,
            team_access=row.team_access,
            default_mode=row.default_mode,
            pinned_connection_ids=row.pinned_connection_ids,
            tags=row.tags,
            effective_permission=perm,
            can_edit=can_edit,
            can_run=can_run,
            can_manage=can_manage,
            is_owner=row.owner_user_id == actor.user_id,
            size_bytes=get_notebook_file_size_bytes(row.id),
            created_at=row.created_at,
            updated_at=row.updated_at,
            last_opened_at=row.last_opened_at,
            session=self._session_view(row.id, actor.user_id),
            share_count=row.share_count,
        )

    def _require_access(
        self,
        actor: Actor,
        notebook_id: str,
        *,
        require_edit: bool = False,
        require_manage: bool = False,
    ) -> tuple[NotebookRow, NotebookEffectivePermission]:
        try:
            validate_notebook_id(notebook_id)
        except ValueError as exc:
            raise TesterError("notebook.not_found", "Notebook not found.", 404) from exc

        conn = self._conn()
        try:
            row = get_notebook(conn, actor, notebook_id)
        finally:
            conn.close()

        if row is None:
            raise TesterError("notebook.not_found", "Notebook not found.", 404)
        perm = resolve_effective_permission(actor, row)
        if perm is None:
            raise TesterError("notebook.not_found", "Notebook not found.", 404)

        if require_manage and not can_manage_notebook(actor, row):
            raise TesterError(
                "auth.forbidden",
                "Only the notebook owner or team owner can manage sharing and deletion.",
                403,
            )
        if require_edit and perm not in ("owner", "edit"):
            raise TesterError(
                "auth.forbidden",
                "You only have permission to run this notebook, not edit its code.",
                403,
            )
        return row, perm

    def list_notebooks(
        self,
        actor: Actor,
        *,
        scope: str | None = None,
        search: str | None = None,
    ) -> list[NotebookSummary]:
        conn = self._conn()
        try:
            rows = list_notebooks(conn, actor, scope=scope, search=search)
        finally:
            conn.close()
        out: list[NotebookSummary] = []
        for row in rows:
            summary = self._to_summary(actor, row)
            if summary is not None:
                out.append(summary)
        return out

    def get_notebook(self, actor: Actor, notebook_id: str) -> NotebookDetail:
        row, perm = self._require_access(actor, notebook_id)
        can_edit = perm in ("owner", "edit")
        can_manage = can_manage_notebook(actor, row)

        source_code: str | None = None
        if can_edit:
            nb_path = notebook_file_path(row.id)
            if nb_path.is_file():
                source_code = nb_path.read_text(encoding="utf-8")

        shares: list[NotebookShareView] = []
        if can_manage:
            conn = self._conn()
            try:
                shares = list_notebook_shares(conn, row.id)
            finally:
                conn.close()

        summary = self._to_summary(actor, row)
        assert summary is not None
        return NotebookDetail(
            id=summary.id,
            owner_user_id=summary.owner_user_id,
            owner_name=summary.owner_name,
            owner_email=summary.owner_email,
            team_id=summary.team_id,
            team_name=summary.team_name,
            title=summary.title,
            description=summary.description,
            visibility=summary.visibility,
            team_access=summary.team_access,
            default_mode=summary.default_mode,
            pinned_connection_ids=summary.pinned_connection_ids,
            tags=summary.tags,
            effective_permission=summary.effective_permission,
            can_edit=summary.can_edit,
            can_run=summary.can_run,
            can_manage=summary.can_manage,
            is_owner=summary.is_owner,
            size_bytes=summary.size_bytes,
            created_at=summary.created_at,
            updated_at=summary.updated_at,
            last_opened_at=summary.last_opened_at,
            session=summary.session,
            share_count=summary.share_count,
            source_code=source_code,
            shares=shares,
        )

    async def create_notebook(
        self, actor: Actor, data: CreateNotebookRequest, request_id: str
    ) -> NotebookDetail:
        title = _clean_title(data.title)
        description = _clean_description(data.description)
        pinned = _clean_list(data.pinned_connection_ids)
        tags = _clean_list(data.tags)

        visibility: NotebookVisibility = data.visibility
        team_access: NotebookTeamAccess = data.team_access
        if visibility == "team":
            if actor.team_id is None:
                raise TesterError(
                    "auth.no_team",
                    "Select a team before sharing a notebook with a team.",
                    409,
                )
            if team_access == "none":
                team_access = "run"
        else:
            team_access = "none"

        notebook_id = str(uuid_utils.uuid7())
        now = _now_ms()
        source = (
            data.source_code
            if data.source_code is not None
            else render_notebook_template(
                data.template,
                title=title,
                pinned_connection_ids=pinned,
            )
        )
        if len(source.encode("utf-8")) > MAX_SOURCE_BYTES:
            raise TesterError(
                "notebook.invalid_request",
                "Notebook source code exceeds the 2 MB limit.",
                400,
            )

        nb_path = notebook_file_path(notebook_id)
        nb_path.write_text(source, encoding="utf-8")

        def write(conn: apsw.Connection) -> None:
            insert_notebook(
                conn,
                notebook_id=notebook_id,
                owner_user_id=actor.user_id,
                team_id=actor.team_id,
                title=title,
                description=description,
                visibility=visibility,
                team_access=team_access,
                default_mode=data.default_mode,
                pinned_connection_ids=pinned,
                tags=tags,
                now_ms=now,
            )
            record_audit(
                conn,
                "notebook.create",
                "success",
                request_id,
                actor_user_id=actor.user_id,
                team_id=actor.team_id,
                credential=actor.credential,
                details={
                    "notebookId": notebook_id,
                    "title": title,
                    "visibility": visibility,
                    "teamAccess": team_access,
                },
            )

        try:
            await self.writer.execute_write(write)
        except Exception:
            remove_notebook_storage(notebook_id)
            raise

        return self.get_notebook(actor, notebook_id)

    async def update_notebook(
        self,
        actor: Actor,
        notebook_id: str,
        data: UpdateNotebookRequest,
        request_id: str,
    ) -> NotebookDetail:
        self._require_access(actor, notebook_id, require_edit=True)
        title = _clean_title(data.title) if data.title is not None else None
        description = (
            _clean_description(data.description)
            if data.description is not None
            else None
        )
        pinned = (
            _clean_list(data.pinned_connection_ids)
            if data.pinned_connection_ids is not None
            else None
        )
        tags = _clean_list(data.tags) if data.tags is not None else None

        if data.source_code is not None:
            if len(data.source_code.encode("utf-8")) > MAX_SOURCE_BYTES:
                raise TesterError(
                    "notebook.invalid_request",
                    "Notebook source code exceeds the 2 MB limit.",
                    400,
                )
            notebook_file_path(notebook_id).write_text(
                data.source_code, encoding="utf-8"
            )
            from server.custom_tools.marimo_embed import marimo_registry

            marimo_registry.invalidate(f"notebook:{notebook_id}")

        now = _now_ms()

        def write(conn: apsw.Connection) -> None:
            update_notebook_metadata(
                conn,
                notebook_id,
                title=title,
                description=description,
                default_mode=data.default_mode,
                pinned_connection_ids=pinned,
                tags=tags,
                now_ms=now,
            )
            record_audit(
                conn,
                "notebook.update",
                "success",
                request_id,
                actor_user_id=actor.user_id,
                team_id=actor.team_id,
                credential=actor.credential,
                details={
                    "notebookId": notebook_id,
                    "sourceUpdated": data.source_code is not None,
                },
            )

        await self.writer.execute_write(write)
        return self.get_notebook(actor, notebook_id)

    async def delete_notebook(
        self, actor: Actor, notebook_id: str, request_id: str
    ) -> None:
        self._require_access(actor, notebook_id, require_manage=True)
        await self.supervisor.stop_notebook_sessions(notebook_id)
        from server.custom_tools.marimo_embed import marimo_registry

        marimo_registry.invalidate(f"notebook:{notebook_id}")
        self._revoke_inprocess_tokens(notebook_id)

        def write(conn: apsw.Connection) -> bool:
            removed = delete_notebook(conn, notebook_id)
            if removed:
                record_audit(
                    conn,
                    "notebook.delete",
                    "success",
                    request_id,
                    actor_user_id=actor.user_id,
                    team_id=actor.team_id,
                    credential=actor.credential,
                    details={"notebookId": notebook_id},
                )
            return removed

        if not await self.writer.execute_write(write):
            raise TesterError("notebook.not_found", "Notebook not found.", 404)
        remove_notebook_storage(notebook_id)

    def export_notebook_source(self, actor: Actor, notebook_id: str) -> tuple[str, str]:
        row, _ = self._require_access(actor, notebook_id, require_edit=True)
        nb_file = notebook_file_path(notebook_id)
        if not nb_file.is_file():
            raise TesterError("notebook.not_found", "Notebook file missing.", 404)
        safe_slug = (
            "".join(
                c if c.isalnum() or c in ("-", "_") else "_" for c in row.title.lower()
            ).strip("_")
            or "notebook"
        )
        return f"{safe_slug}.py", nb_file.read_text(encoding="utf-8")

    # --- MS-Style Sharing & Access Control ---

    async def update_sharing(
        self,
        actor: Actor,
        notebook_id: str,
        data: UpdateNotebookSharingRequest,
        request_id: str,
    ) -> NotebookDetail:
        row, _ = self._require_access(actor, notebook_id, require_manage=True)
        if data.visibility == "team":
            target_team_id = row.team_id or actor.team_id
            if not target_team_id:
                raise TesterError(
                    "auth.no_team",
                    "Select a team before sharing a notebook with a team.",
                    409,
                )
            team_access: NotebookTeamAccess = (
                "run" if data.team_access == "none" else data.team_access
            )
        else:
            target_team_id = row.team_id
            team_access = "none"

        now = _now_ms()

        def write(conn: apsw.Connection) -> None:
            update_notebook_sharing(
                conn,
                notebook_id=notebook_id,
                team_id=target_team_id,
                visibility=data.visibility,
                team_access=team_access,
                now_ms=now,
            )
            record_audit(
                conn,
                "notebook.share.general",
                "success",
                request_id,
                actor_user_id=actor.user_id,
                team_id=actor.team_id,
                credential=actor.credential,
                details={
                    "notebookId": notebook_id,
                    "visibility": data.visibility,
                    "teamAccess": team_access,
                    "teamId": target_team_id,
                },
            )

        await self.writer.execute_write(write)
        return self.get_notebook(actor, notebook_id)

    def list_shares(self, actor: Actor, notebook_id: str) -> list[NotebookShareView]:
        self._require_access(actor, notebook_id, require_manage=True)
        conn = self._conn()
        try:
            return list_notebook_shares(conn, notebook_id)
        finally:
            conn.close()

    def search_shareable_users(
        self, actor: Actor, query: str = ""
    ) -> list[ShareableUserView]:
        conn = self._conn()
        try:
            return list_shareable_users(conn, actor, query=query)
        finally:
            conn.close()

    async def grant_share(
        self,
        actor: Actor,
        notebook_id: str,
        data: GrantNotebookShareRequest,
        request_id: str,
    ) -> list[NotebookShareView]:
        row, _ = self._require_access(actor, notebook_id, require_manage=True)
        conn = self._conn()
        try:
            target = find_active_user_by_id_or_email(conn, data.user_id_or_email)
        finally:
            conn.close()

        if target is None:
            raise TesterError(
                "notebook.user_not_found",
                "No active user found with that email or user ID.",
                404,
                {"userIdOrEmail": "No active user found."},
            )
        if target["id"] == row.owner_user_id:
            raise TesterError(
                "notebook.invalid_share",
                "The notebook owner already has full control.",
                400,
            )

        share_id = str(uuid_utils.uuid7())
        now = _now_ms()

        def write(conn: apsw.Connection) -> None:
            upsert_notebook_share(
                conn,
                share_id=share_id,
                notebook_id=notebook_id,
                user_id=target["id"],
                permission=data.permission,
                granted_by=actor.user_id,
                now_ms=now,
            )
            touch_notebook_updated(conn, notebook_id, now)
            record_audit(
                conn,
                "notebook.share.grant",
                "success",
                request_id,
                actor_user_id=actor.user_id,
                team_id=actor.team_id,
                credential=actor.credential,
                details={
                    "notebookId": notebook_id,
                    "targetUserId": target["id"],
                    "permission": data.permission,
                },
            )

        await self.writer.execute_write(write)
        return self.list_shares(actor, notebook_id)

    async def revoke_share(
        self,
        actor: Actor,
        notebook_id: str,
        user_id: str,
        request_id: str,
    ) -> list[NotebookShareView]:
        self._require_access(actor, notebook_id, require_manage=True)
        await self.supervisor.stop_session(notebook_id, user_id)
        from server.custom_tools.marimo_embed import marimo_registry

        marimo_registry.invalidate(f"notebook:{notebook_id}", user_id=user_id)
        self._revoke_inprocess_tokens(notebook_id, user_id=user_id)
        now = _now_ms()

        def write(conn: apsw.Connection) -> bool:
            removed = delete_notebook_share(conn, notebook_id, user_id)
            if removed:
                touch_notebook_updated(conn, notebook_id, now)
                record_audit(
                    conn,
                    "notebook.share.revoke",
                    "success",
                    request_id,
                    actor_user_id=actor.user_id,
                    team_id=actor.team_id,
                    credential=actor.credential,
                    details={
                        "notebookId": notebook_id,
                        "targetUserId": user_id,
                    },
                )
            return removed

        if not await self.writer.execute_write(write):
            raise TesterError("notebook.share_not_found", "Share grant not found.", 404)
        return self.list_shares(actor, notebook_id)

    # --- Runtime Sessions & Proxy Helpers ---

    def _effective_mode(
        self,
        requested: NotebookMode | None,
        perm: NotebookEffectivePermission,
        default_mode: NotebookMode,
    ) -> NotebookMode:
        can_edit = perm in ("owner", "edit")
        if requested is not None:
            if requested == "edit" and not can_edit:
                raise TesterError(
                    "auth.forbidden",
                    "You only have run permission on this notebook. Switch to Run mode.",
                    403,
                )
            return requested
        if default_mode == "edit" and can_edit:
            return "edit"
        return "run"

    async def start_session(
        self,
        actor: Actor,
        notebook_id: str,
        *,
        mode: NotebookMode | None,
        api_url: str,
        allow_origins: tuple[str, ...],
        request_id: str,
    ) -> NotebookSessionView:
        row, perm = self._require_access(actor, notebook_id)
        chosen_mode = self._effective_mode(mode, perm, row.default_mode)
        sess = await self.supervisor.ensure_session(
            notebook_id=notebook_id,
            actor=actor,
            mode=chosen_mode,
            api_url=api_url,
            allow_origins=allow_origins,
        )
        now = _now_ms()
        await self.writer.execute_write(
            lambda conn: touch_notebook_opened(conn, notebook_id, now)
        )
        await self.writer.execute_write(
            lambda conn: record_audit(
                conn,
                "notebook.session.start",
                "success",
                request_id,
                actor_user_id=actor.user_id,
                team_id=actor.team_id,
                credential=actor.credential,
                details={"notebookId": notebook_id, "mode": chosen_mode},
            )
        )
        return NotebookSessionView(
            notebook_id=notebook_id,
            mode=sess.mode,
            running=True,
            started_at=sess.started_at,
            proxy_url=f"{sess.base_url}/",
        )

    async def stop_session(
        self, actor: Actor, notebook_id: str, request_id: str
    ) -> None:
        self._require_access(actor, notebook_id)
        stopped = await self.supervisor.stop_session(notebook_id, actor.user_id)
        if stopped:
            await self.writer.execute_write(
                lambda conn: record_audit(
                    conn,
                    "notebook.session.stop",
                    "success",
                    request_id,
                    actor_user_id=actor.user_id,
                    team_id=actor.team_id,
                    credential=actor.credential,
                    details={"notebookId": notebook_id},
                )
            )

    def ensure_proxy_session(
        self, actor: Actor, notebook_id: str, mode: NotebookMode
    ) -> MarimoSession:
        self._require_access(actor, notebook_id, require_edit=(mode == "edit"))
        sess = self.supervisor.get_session(notebook_id, actor.user_id)
        if sess is None or sess.mode != mode:
            raise TesterError(
                "notebook.session_not_running",
                "Notebook runtime session is not running.",
                409,
            )
        sess.touch()
        return sess

    def _ensure_inprocess_token(self, notebook_id: str, actor: Actor) -> str:
        key = (notebook_id, actor.user_id)
        existing = self._inprocess_tokens.get(key)
        if existing and self.supervisor.resolve_token(existing) is not None:
            return existing
        token = self.supervisor.register_ephemeral_token(actor)
        self._inprocess_tokens[key] = token
        return token

    def _revoke_inprocess_tokens(
        self, notebook_id: str, user_id: str | None = None
    ) -> None:
        keys = [
            k
            for k in list(self._inprocess_tokens.keys())
            if k[0] == notebook_id and (user_id is None or k[1] == user_id)
        ]
        for k in keys:
            tok = self._inprocess_tokens.pop(k, None)
            if tok:
                self.supervisor.revoke_ephemeral_token(tok)

    def get_inprocess_asgi_app(
        self,
        actor: Actor,
        notebook_id: str,
        mode: NotebookMode,
        *,
        port: int | None = None,
        api_url: str | None = None,
    ) -> Any:
        """Authorize caller and return an in-process Marimo ASGI app for `notebook_id`."""
        self._require_access(actor, notebook_id, require_edit=(mode == "edit"))
        nb_file = notebook_file_path(notebook_id)
        if not nb_file.is_file():
            raise TesterError("notebook.not_found", "Notebook file missing.", 404)
        from server.config import internal_api_url, load_settings
        from server.custom_tools.marimo_embed import marimo_registry

        settings = load_settings()
        resolved_port = port if port is not None else settings.port
        resolved_api_url = api_url or internal_api_url(settings, port=resolved_port)
        token = self._ensure_inprocess_token(notebook_id, actor)
        return marimo_registry.get_or_build(
            f"notebook:{notebook_id}",
            nb_file,
            mode=mode,
            user_id=actor.user_id,
            include_code=True,
            port=resolved_port,
            tester_token=token,
            api_url=resolved_api_url,
            notebook_id=notebook_id,
        )

    def restart_inprocess(
        self,
        actor: Actor,
        notebook_id: str,
        mode: NotebookMode | None = None,
    ) -> None:
        """Invalidate the cached in-process Marimo ASGI app so the next request boots fresh."""
        self._require_access(actor, notebook_id, require_edit=(mode == "edit"))
        from server.custom_tools.marimo_embed import marimo_registry

        marimo_registry.invalidate(
            f"notebook:{notebook_id}", mode=mode, user_id=actor.user_id
        )
        self._revoke_inprocess_tokens(notebook_id, user_id=actor.user_id)

    def check_notebook_dependencies(
        self, actor: Actor, notebook_id: str
    ) -> PackageCheckResponse:
        """Inspect PEP 723 dependencies declared in a notebook against the managed package store."""
        row, _ = self._require_access(actor, notebook_id)
        nb_file = notebook_file_path(row.id)
        if not nb_file.is_file():
            raise TesterError("notebook.not_found", "Notebook file missing.", 404)
        deps = parse_pep723_dependencies(nb_file.read_text(encoding="utf-8"))
        return self.packages.check_packages(actor, deps)

    def verify_run_access_for_scheduler(
        self, actor: Actor, notebook_id: str
    ) -> tuple[NotebookRow, str]:
        row, _ = self._require_access(actor, notebook_id)
        nb_file = notebook_file_path(notebook_id)
        if not nb_file.is_file():
            raise TesterError("notebook.not_found", "Notebook file missing.", 404)
        token = self.supervisor.register_ephemeral_token(actor)
        return row, token

    async def run_headless(
        self,
        actor: Actor,
        notebook_id: str,
        *,
        params: dict[str, Any],
        api_url: str,
        request_id: str,
    ) -> NotebookHeadlessResponse:
        """Execute a Marimo notebook headlessly in an isolated subprocess and return native UI blocks."""
        row, _ = self._require_access(actor, notebook_id)
        nb_file = notebook_file_path(row.id)
        if not nb_file.is_file():
            raise TesterError("notebook.not_found", "Notebook file missing.", 404)

        token = self.supervisor.register_ephemeral_token(actor)
        started = time.perf_counter()
        try:
            env = dict(os.environ)
            sdk_dir = str(sdk_pythonpath())
            server_src_dir = _SERVER_SRC_DIR
            managed_dir = str(ensure_managed_site_packages_on_sys_path())
            prev_pp = env.get("PYTHONPATH", "")
            parts = [sdk_dir, server_src_dir]
            if prev_pp:
                parts.append(prev_pp)
            if managed_dir not in parts:
                parts.append(managed_dir)
            env["PYTHONPATH"] = os.pathsep.join(parts)
            env["TESTER_API_URL"] = api_url.rstrip("/")
            env["TESTER_TOKEN"] = token
            env["TESTER_NOTEBOOK_ID"] = row.id
            env["PYTHONIOENCODING"] = "utf-8"
            from server.paths import marimo_env_vars

            env.update(marimo_env_vars())

            proc = await asyncio.create_subprocess_exec(
                sys.executable,
                "-m",
                "server.notebooks.headless",
                cwd=str(notebook_workspace_dir(row.id)),
                env=env,
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            payload_bytes = json.dumps(
                {"notebookPath": str(nb_file), "params": params}
            ).encode("utf-8")
            try:
                stdout, stderr = await asyncio.wait_for(
                    proc.communicate(payload_bytes), timeout=45.0
                )
            except TimeoutError:
                proc.kill()
                await proc.wait()
                return NotebookHeadlessResponse(
                    success=False,
                    error="Notebook execution timed out after 45s.",
                    duration_ms=int((time.perf_counter() - started) * 1000),
                )

            duration_ms = int((time.perf_counter() - started) * 1000)
            out_text = stdout.decode("utf-8", errors="replace").strip()
            err_text = stderr.decode("utf-8", errors="replace").strip()
            if proc.returncode != 0 or not out_text:
                return NotebookHeadlessResponse(
                    success=False,
                    error=err_text
                    or f"Headless runner exited with code {proc.returncode}.",
                    stderr=err_text,
                    duration_ms=duration_ms,
                )

            parsed = json.loads(out_text)
            await self.writer.execute_write(
                lambda conn: record_audit(
                    conn,
                    "notebook.headless.run",
                    "success" if parsed.get("success") else "error",
                    request_id,
                    actor_user_id=actor.user_id,
                    team_id=actor.team_id,
                    credential=actor.credential,
                    details={"notebookId": row.id, "durationMs": duration_ms},
                )
            )
            return NotebookHeadlessResponse(
                success=bool(parsed.get("success", False)),
                error=parsed.get("error"),
                stdout=str(parsed.get("stdout") or ""),
                stderr=str(parsed.get("stderr") or err_text),
                controls=list(parsed.get("controls") or []),
                blocks=list(parsed.get("blocks") or []),
                duration_ms=duration_ms,
            )
        finally:
            self.supervisor.revoke_ephemeral_token(token)
