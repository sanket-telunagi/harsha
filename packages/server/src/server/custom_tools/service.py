"""Custom Tools Service Layer.

Orchestrates business logic, RBAC rules, variable encryption,
and audit logging across custom tool repositories and cryptographic vaults.
"""

from __future__ import annotations

import contextlib
import difflib
import json
import logging
import re
from typing import Any, cast

import apsw
import msgspec
import uuid_utils

from server.auth.actor import Actor
from server.auth.repository import get_user_by_id, get_user_team_membership
from server.auth.service import ALLOWED_ACCESS_TOKEN_SCOPES
from server.auth.throttle import record_audit
from server.custom_tools import marimo_embed, packages
from server.custom_tools.models import (
    BackendScriptConfig,
    ContainerInstanceNode,
    CreateCustomToolRequest,
    CreateShareRequest,
    CustomToolDetail,
    CustomToolSummary,
    DefaultLaunchMode,
    McpExport,
    PackageSummary,
    SharePermission,
    ShareSummary,
    StorageMode,
    ToolDiffResponse,
    ToolManifest,
    ToolNotebookResponse,
    ToolRevisionDetail,
    ToolRevisionSummary,
    ToolVisibility,
    UpdateCustomToolRequest,
    VariableDefinition,
)
from server.custom_tools.repository import CustomToolRepository
from server.custom_tools.validation import validate_script as _validate_script
from server.custom_tools.vault import CustomToolVault
from server.database.connection import open_connection
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.paths import get_db_path
from server.sandbox.runner import list_actions

logger = logging.getLogger(__name__)

# Every run may read the caller's own profile, whatever the script declares.
BASE_SCRIPT_SCOPES = frozenset({"auth.me"})
# Nested tool runs (`tools.run_tool`) stop at this depth.
MAX_RUN_DEPTH = 5
MCP_NAME_PREFIX = "ct_"


def mcp_name(tool_id: str, action: str) -> str:
    """Stable MCP tool name for one custom tool action (MCP allows 64 chars)."""
    return f"{MCP_NAME_PREFIX}{tool_id[-12:]}_{action}"[:64]


def _slug(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:62]
    return slug if len(slug) >= 2 else "custom-tool"


def _custom_tool_mcp_allowed() -> bool:
    conn = open_connection(get_db_path())
    try:
        row = (
            conn.cursor()
            .execute(
                "SELECT value FROM platform_settings WHERE key = 'allow_custom_tool_mcp'"
            )
            .fetchone()
        )
    except apsw.SQLError:
        row = None
    finally:
        conn.close()
    return row is None or str(row[0]).lower() == "true"


def _check_arguments(schema: dict[str, Any], arguments: dict[str, Any]) -> None:
    """The structural part of an action's input schema: required and unknown keys."""
    missing = [k for k in schema.get("required", []) if k not in arguments]
    if missing:
        raise TesterError(
            "auth.invalid_request",
            f"Missing required arguments: {', '.join(missing)}.",
            400,
        )
    if schema.get("additionalProperties") is False:
        unknown = sorted(set(arguments) - set(schema.get("properties", {})))
        if unknown:
            raise TesterError(
                "auth.invalid_request", f"Unknown arguments: {', '.join(unknown)}.", 400
            )


def _is_public(definitions: dict[str, VariableDefinition], name: str) -> bool:
    # A value without a definition is treated as a secret.
    definition = definitions.get(name)
    return definition is not None and definition.type != "secret"


def _public_values(
    definitions: dict[str, VariableDefinition], values: dict[str, Any]
) -> dict[str, Any]:
    return {k: v for k, v in values.items() if _is_public(definitions, k)}


def _secret_names(
    definitions: dict[str, VariableDefinition], values: dict[str, Any]
) -> list[str]:
    return sorted(k for k in values if not _is_public(definitions, k))


def run_inputs(
    definitions: dict[str, VariableDefinition],
    stored: dict[str, Any],
    parameters: dict[str, Any] | None,
) -> dict[str, Any]:
    """Defaults, overlaid with stored values, overlaid with call parameters."""
    defaults = {
        name: d.default_value
        for name, d in definitions.items()
        if d.default_value is not None
    }
    return {**defaults, **stored, **(parameters or {})}


def script_actor(actor: Actor, script: BackendScriptConfig) -> Actor:
    """The identity a script runs as: the caller, limited to the declared scopes.

    A browser session may use every scope it could grant to an access token; an
    access token keeps its own scopes. Data access inside each platform tool is
    still the caller's own rows and grants.
    """
    allowed = (
        ALLOWED_ACCESS_TOKEN_SCOPES if actor.credential == "session" else actor.scopes
    )
    scopes = (frozenset(script.scopes) | BASE_SCRIPT_SCOPES) & allowed
    return msgspec.structs.replace(actor, scopes=scopes)


def member_actor(user_id: str, team_id: str | None, credential_id: str) -> Actor:
    """Rebuild an active user's identity in a team, for runs without a request."""
    conn = open_connection(get_db_path())
    try:
        user = get_user_by_id(conn, user_id)
        if not user or user["status"] != "active":
            raise TesterError(
                "auth.forbidden", "The job owner is not an active user.", 403
            )
        team_role = (
            get_user_team_membership(conn, user_id, team_id) if team_id else None
        )
        if team_id and not team_role:
            raise TesterError(
                "auth.forbidden",
                "The job owner is no longer a member of the team.",
                403,
            )
    finally:
        conn.close()
    return Actor(
        user_id=user["id"],
        email=user["email"],
        full_name=user["full_name"],
        platform_role=user["platform_role"],
        team_id=team_id,
        team_role=team_role,  # type: ignore[arg-type]
        credential="session",
        credential_id=credential_id,
        scopes=BASE_SCRIPT_SCOPES,
    )


class CustomToolsService:
    """Service layer managing custom tools, permissions, encryption, and audit logs."""

    def __init__(
        self,
        writer: DatabaseWriter,
        repo: CustomToolRepository,
        vault: CustomToolVault,
    ) -> None:
        self.writer = writer
        self.repo = repo
        self.vault = vault
        # Litestar app state, so runs without a request (scheduler) still reach
        # tunnels, connections, and the API proxy.
        self.app_state: Any = None

    async def _audit(
        self,
        actor: Actor,
        action: str,
        request_id: str,
        details: dict[str, Any] | None = None,
    ) -> None:
        """Record structured audit event asynchronously without failing the request."""

        def _write(conn: apsw.Connection) -> None:
            record_audit(
                conn,
                action=action,
                outcome="success",
                request_id=request_id,
                actor_user_id=actor.user_id,
                team_id=actor.team_id,
                credential=actor.credential,
                details=details,
            )

        with contextlib.suppress(Exception):
            await self.writer.execute_write(_write)

    async def list_tools(
        self,
        actor: Actor,
        *,
        visibility: str | None = None,
        search: str | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> list[CustomToolSummary]:
        """List custom tools visible to the authenticated actor under zero-leakage RBAC."""
        rows = self.repo.list_visible(
            user_id=actor.user_id,
            team_id=actor.team_id,
            visibility=visibility,
            search=search,
            limit=limit,
            offset=offset,
        )

        summaries: list[CustomToolSummary] = []
        for row in rows:
            is_owner = row.is_owner
            can_edit = (
                is_owner
                or (row.share_permission == "edit")
                or (row.visibility == "team" and actor.team_role == "owner")
            )
            summaries.append(
                CustomToolSummary(
                    id=row.id,
                    name=row.name,
                    icon=row.icon,
                    description=row.description,
                    visibility=cast(ToolVisibility, row.visibility),
                    owner_user_id=row.owner_user_id,
                    team_id=row.team_id,
                    grid_col_span=getattr(row, "grid_col_span", 2),
                    grid_row_span=getattr(row, "grid_row_span", 2),
                    default_launch_mode=cast(
                        DefaultLaunchMode, getattr(row, "default_launch_mode", "glance")
                    ),
                    can_edit=can_edit,
                    is_owner=is_owner,
                    share_permission=cast(SharePermission | None, row.share_permission),
                    created_at=row.created_at,
                    updated_at=row.updated_at,
                )
            )
        return summaries

    async def create_tool(
        self,
        actor: Actor,
        data: CreateCustomToolRequest,
        request_id: str,
    ) -> CustomToolDetail:
        """Create a new custom tool with encrypted variables and layout AST."""
        name = data.name.strip()
        if not (1 <= len(name) <= 120):
            raise TesterError(
                "custom_tools.invalid_name",
                "Tool name must be between 1 and 120 characters.",
                400,
            )

        if data.visibility not in ("private", "shared", "team", "public"):
            raise TesterError(
                "custom_tools.invalid_visibility",
                "Invalid tool visibility. Must be 'private', 'shared', 'team', or 'public'.",
                400,
            )

        if data.visibility == "team" and actor.team_id is None:
            raise TesterError(
                "auth.no_team",
                "Select a team before creating team-visible custom tools.",
                409,
            )

        _validate_script(data.backend_script)
        tool_id = f"tool_{uuid_utils.uuid7().hex}"

        layout = data.layout
        if layout is None:
            layout = ContainerInstanceNode(
                id=f"root_{uuid_utils.uuid7().hex[:8]}",
                container_type="stack",
                props={"direction": "vertical", "gap": 16},
                children=[],
            )

        layout_json = msgspec.json.encode(layout).decode("utf-8")
        backend_script_str = (
            msgspec.json.encode(data.backend_script).decode("utf-8")
            if data.backend_script
            else None
        )
        variables_schema_json = msgspec.json.encode(data.variables).decode("utf-8")

        variables_to_encrypt = data.variable_values if data.variable_values else None

        created_row = await self.repo.create(
            tool_id=tool_id,
            owner_user_id=actor.user_id,
            team_id=actor.team_id if data.visibility == "team" else actor.team_id,
            name=name,
            icon=data.icon or "wrench",
            description=data.description or "",
            visibility=data.visibility,
            grid_col_span=data.grid_col_span,
            grid_row_span=data.grid_row_span,
            default_launch_mode=data.default_launch_mode,
            layout_json=layout_json,
            backend_script=backend_script_str,
            variables=variables_to_encrypt,
            variables_schema_json=variables_schema_json,
            key_version=1,
        )

        await self.repo.create_revision(
            tool_id=tool_id,
            layout_json=layout_json,
            backend_script=backend_script_str,
            commit_message="Initial version",
            created_by=actor.user_id,
        )

        await self._audit(
            actor,
            "custom_tools.created",
            request_id,
            {"tool_id": tool_id, "name": name, "visibility": data.visibility},
        )

        return CustomToolDetail(
            id=created_row.id,
            name=created_row.name,
            icon=created_row.icon,
            description=created_row.description,
            visibility=cast(ToolVisibility, created_row.visibility),
            owner_user_id=created_row.owner_user_id,
            team_id=created_row.team_id,
            layout=layout,
            grid_col_span=created_row.grid_col_span,
            grid_row_span=created_row.grid_row_span,
            default_launch_mode=cast(
                DefaultLaunchMode, created_row.default_launch_mode
            ),
            backend_script=data.backend_script,
            variables=data.variables,
            variable_values=_public_values(data.variables, data.variable_values),
            configured_secrets=_secret_names(data.variables, data.variable_values),
            actions=list_actions(data.backend_script.code)
            if data.backend_script
            else [],
            can_edit=True,
            is_owner=True,
            share_permission=None,
            created_at=created_row.created_at,
            updated_at=created_row.updated_at,
            shares=[],
        )

    def _stored_values(self, row: Any) -> dict[str, Any]:
        try:
            return self.repo.open_variables(row)
        except ValueError:
            logger.warning("Variables of custom tool %s failed to decrypt", row.id)
            return {}

    async def get_tool(
        self,
        actor: Actor,
        tool_id: str,
    ) -> CustomToolDetail:
        """Get custom tool detail with zero-leakage authorization and decrypted variables."""
        row = self.repo.get_by_id(tool_id, actor.user_id, actor.team_id)
        if row is None:
            raise TesterError(
                "custom_tools.not_found",
                f"Custom tool '{tool_id}' not found.",
                404,
            )

        is_owner = row.is_owner
        can_edit = is_owner or (row.share_permission == "edit")

        layout = msgspec.json.decode(
            row.layout_json.encode("utf-8"),
            type=ContainerInstanceNode,
        )
        backend_script = (
            msgspec.json.decode(
                row.backend_script.encode("utf-8"),
                type=BackendScriptConfig,
            )
            if row.backend_script
            else None
        )
        variables_schema = msgspec.json.decode(
            row.variables_schema_json.encode("utf-8"),
            type=dict[str, VariableDefinition],
        )

        shares = self.repo.list_shares(tool_id, actor.user_id) if is_owner else []
        stored = self._stored_values(row) if can_edit else {}
        package = self.repo.get_package(tool_id)

        return CustomToolDetail(
            id=row.id,
            name=row.name,
            icon=row.icon,
            description=row.description,
            visibility=cast(ToolVisibility, row.visibility),
            owner_user_id=row.owner_user_id,
            team_id=row.team_id,
            layout=layout,
            grid_col_span=row.grid_col_span,
            grid_row_span=row.grid_row_span,
            default_launch_mode=cast(DefaultLaunchMode, row.default_launch_mode),
            backend_script=backend_script,
            variables=variables_schema,
            variable_values=_public_values(variables_schema, stored),
            configured_secrets=_secret_names(variables_schema, stored),
            actions=list_actions(backend_script.code) if backend_script else [],
            package_id=package[0] if package else None,
            package_version=package[1] if package else None,
            can_edit=can_edit,
            is_owner=is_owner,
            share_permission=cast(SharePermission | None, row.share_permission),
            created_at=row.created_at,
            updated_at=row.updated_at,
            shares=shares,
        )

    async def update_tool(
        self,
        actor: Actor,
        tool_id: str,
        data: UpdateCustomToolRequest,
        request_id: str,
    ) -> CustomToolDetail:
        """Update custom tool properties, layout AST, or variable configurations."""
        row = self.repo.get_by_id(tool_id, actor.user_id, actor.team_id)
        if row is None:
            raise TesterError(
                "custom_tools.not_found",
                f"Custom tool '{tool_id}' not found.",
                404,
            )

        is_owner = row.is_owner
        can_edit = is_owner or (row.share_permission == "edit")

        if not can_edit:
            raise TesterError(
                "auth.forbidden",
                "You do not have permission to edit this tool.",
                403,
            )

        if (
            data.visibility is not None
            and data.visibility != row.visibility
            and not is_owner
        ):
            raise TesterError(
                "auth.forbidden",
                "Only the tool owner can change tool visibility.",
                403,
            )

        if data.visibility == "team" and row.team_id is None:
            raise TesterError(
                "auth.no_team",
                "Assign this tool to a team before setting team visibility.",
                409,
            )

        stored_existing = self._stored_values(row)
        if data.backend_script is not None and not is_owner and stored_existing:
            raise TesterError(
                "auth.forbidden",
                "Only the tool owner can modify backend scripts when stored values are configured.",
                403,
            )

        name = data.name.strip() if data.name is not None else None
        if name is not None and not (1 <= len(name) <= 120):
            raise TesterError(
                "custom_tools.invalid_name",
                "Tool name must be between 1 and 120 characters.",
                400,
            )

        layout_json = (
            msgspec.json.encode(data.layout).decode("utf-8")
            if data.layout is not None
            else None
        )
        backend_script_str = (
            msgspec.json.encode(data.backend_script).decode("utf-8")
            if data.backend_script is not None
            else None
        )
        variables_schema_json = (
            msgspec.json.encode(data.variables).decode("utf-8")
            if data.variables is not None
            else None
        )
        _validate_script(data.backend_script)

        # Values not sent are kept, so an editor that never saw a secret cannot
        # erase it. Sending null removes a value.
        merged_values: dict[str, Any] | None = None
        if data.variable_values is not None:
            merged_values = {**self._stored_values(row), **data.variable_values}
            merged_values = {k: v for k, v in merged_values.items() if v is not None}

        success = await self.repo.update(
            tool_id=tool_id,
            actor_user_id=actor.user_id,
            name=name,
            icon=data.icon,
            description=data.description,
            visibility=data.visibility,
            grid_col_span=data.grid_col_span,
            grid_row_span=data.grid_row_span,
            default_launch_mode=data.default_launch_mode,
            layout_json=layout_json,
            backend_script=backend_script_str,
            variables=merged_values,
            variables_schema_json=variables_schema_json,
        )

        if not success:
            raise TesterError(
                "custom_tools.update_failed",
                "Failed to update custom tool.",
                500,
            )

        next_layout = layout_json if layout_json is not None else row.layout_json
        next_script = (
            backend_script_str
            if backend_script_str is not None
            else row.backend_script
        )
        if next_layout != row.layout_json or next_script != row.backend_script:
            await self.repo.create_revision(
                tool_id=tool_id,
                layout_json=next_layout,
                backend_script=next_script,
                commit_message=data.commit_message.strip() or "Updated tool",
                created_by=actor.user_id,
            )

        await self._audit(
            actor,
            "custom_tools.updated",
            request_id,
            {"tool_id": tool_id},
        )

        return await self.get_tool(actor, tool_id)

    # --- Version Control & Diff ---

    @staticmethod
    def _pretty_json(raw: str | None) -> str:
        if not raw:
            return ""
        try:
            return json.dumps(json.loads(raw), indent=2, sort_keys=True)
        except Exception:
            return raw

    @staticmethod
    def _script_code_text(raw: str | None) -> str:
        if not raw:
            return ""
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, dict) and isinstance(parsed.get("code"), str):
                return parsed["code"]
            return json.dumps(parsed, indent=2, sort_keys=True)
        except Exception:
            return raw

    async def list_revisions(
        self, actor: Actor, tool_id: str
    ) -> list[ToolRevisionSummary]:
        row = self.repo.get_by_id(tool_id, actor.user_id, actor.team_id)
        if row is None:
            raise TesterError(
                "custom_tools.not_found", f"Custom tool '{tool_id}' not found.", 404
            )
        return self.repo.list_revisions(tool_id)

    async def get_revision(
        self, actor: Actor, tool_id: str, revision_ref: str
    ) -> ToolRevisionDetail:
        row = self.repo.get_by_id(tool_id, actor.user_id, actor.team_id)
        if row is None:
            raise TesterError(
                "custom_tools.not_found", f"Custom tool '{tool_id}' not found.", 404
            )
        rev = self.repo.get_revision(tool_id, revision_ref)
        if rev is None:
            raise TesterError(
                "custom_tools.revision_not_found",
                f"Revision '{revision_ref}' not found.",
                404,
            )
        return rev

    async def diff_revisions(
        self,
        actor: Actor,
        tool_id: str,
        from_ref: str,
        to_ref: str,
    ) -> ToolDiffResponse:
        row = self.repo.get_by_id(tool_id, actor.user_id, actor.team_id)
        if row is None:
            raise TesterError(
                "custom_tools.not_found", f"Custom tool '{tool_id}' not found.", 404
            )
        from_rev = self.repo.get_revision(tool_id, from_ref)
        to_rev = self.repo.get_revision(tool_id, to_ref)
        if from_rev is None or to_rev is None:
            raise TesterError(
                "custom_tools.revision_not_found",
                "One or both requested revisions were not found.",
                404,
            )
        from_layout = self._pretty_json(from_rev.layout_json)
        to_layout = self._pretty_json(to_rev.layout_json)
        from_script = self._script_code_text(from_rev.backend_script)
        to_script = self._script_code_text(to_rev.backend_script)
        layout_diff = "\n".join(
            difflib.unified_diff(
                from_layout.splitlines(),
                to_layout.splitlines(),
                fromfile=f"v{from_rev.version}/layout.json",
                tofile=f"v{to_rev.version}/layout.json",
                lineterm="",
            )
        )
        script_diff = "\n".join(
            difflib.unified_diff(
                from_script.splitlines(),
                to_script.splitlines(),
                fromfile=f"v{from_rev.version}/script.py",
                tofile=f"v{to_rev.version}/script.py",
                lineterm="",
            )
        )
        return ToolDiffResponse(
            tool_id=tool_id,
            from_version=from_rev.version,
            to_version=to_rev.version,
            from_layout_json=from_layout,
            to_layout_json=to_layout,
            from_backend_script=from_script,
            to_backend_script=to_script,
            layout_diff=layout_diff,
            script_diff=script_diff,
        )

    async def restore_revision(
        self,
        actor: Actor,
        tool_id: str,
        revision_ref: str,
        request_id: str,
    ) -> CustomToolDetail:
        row = self.repo.get_by_id(tool_id, actor.user_id, actor.team_id)
        if row is None:
            raise TesterError(
                "custom_tools.not_found", f"Custom tool '{tool_id}' not found.", 404
            )
        if not (row.is_owner or row.share_permission == "edit"):
            raise TesterError(
                "auth.forbidden",
                "You do not have permission to restore revisions for this tool.",
                403,
            )
        rev = self.repo.get_revision(tool_id, revision_ref)
        if rev is None:
            raise TesterError(
                "custom_tools.revision_not_found",
                f"Revision '{revision_ref}' not found.",
                404,
            )
        parsed_layout = msgspec.json.decode(
            rev.layout_json.encode("utf-8"), type=ContainerInstanceNode
        )
        parsed_script = (
            msgspec.json.decode(
                rev.backend_script.encode("utf-8"), type=BackendScriptConfig
            )
            if rev.backend_script
            else None
        )
        return await self.update_tool(
            actor,
            tool_id,
            UpdateCustomToolRequest(
                layout=parsed_layout,
                backend_script=parsed_script,
                commit_message=f"Restored from v{rev.version}",
            ),
            request_id,
        )

    # --- Marimo Notebook Storage Toggle ('notebook' default | 'sqlite') ---

    async def get_notebook(
        self, actor: Actor, tool_id: str
    ) -> ToolNotebookResponse:
        row = self.repo.get_by_id(tool_id, actor.user_id, actor.team_id)
        if row is None:
            raise TesterError(
                "custom_tools.not_found", f"Custom tool '{tool_id}' not found.", 404
            )
        mode, sqlite_src = self.repo.get_storage_state(tool_id)
        if mode == "notebook":
            disk_src = marimo_embed.read_tool_notebook_file(row.owner_user_id, tool_id)
            source = (
                disk_src
                if disk_src is not None
                else marimo_embed.default_marimo_source(row.name)
            )
            if disk_src is None:
                marimo_embed.write_tool_notebook_file(
                    row.owner_user_id, tool_id, source
                )
        else:
            source = (
                sqlite_src
                if sqlite_src is not None
                else marimo_embed.default_marimo_source(row.name)
            )
        return ToolNotebookResponse(
            tool_id=tool_id,
            storage_mode=cast(StorageMode, mode),
            source=source,
            mount_url=f"/api/marimo/{tool_id}/",
        )

    async def save_notebook(
        self,
        actor: Actor,
        tool_id: str,
        source: str,
        commit_message: str,
        request_id: str,
    ) -> ToolNotebookResponse:
        row = self.repo.get_by_id(tool_id, actor.user_id, actor.team_id)
        if row is None:
            raise TesterError(
                "custom_tools.not_found", f"Custom tool '{tool_id}' not found.", 404
            )
        if not (row.is_owner or row.share_permission == "edit"):
            raise TesterError(
                "auth.forbidden",
                "You do not have permission to edit this tool notebook.",
                403,
            )
        mode, _ = self.repo.get_storage_state(tool_id)
        if mode == "notebook":
            marimo_embed.write_tool_notebook_file(row.owner_user_id, tool_id, source)
        else:
            await self.repo.set_storage_state(
                tool_id, storage_mode="sqlite", notebook_source=source
            )
        marimo_embed.marimo_registry.invalidate(f"tool:{tool_id}")
        script_snapshot = json.dumps({"runtime": "python", "code": source})
        await self.repo.create_revision(
            tool_id=tool_id,
            layout_json=row.layout_json,
            backend_script=script_snapshot,
            commit_message=commit_message.strip() or "Updated marimo notebook",
            created_by=actor.user_id,
        )
        await self._audit(
            actor,
            "custom_tools.notebook_saved",
            request_id,
            {"tool_id": tool_id, "storage_mode": mode, "bytes": len(source)},
        )
        return ToolNotebookResponse(
            tool_id=tool_id,
            storage_mode=cast(StorageMode, mode),
            source=source,
            mount_url=f"/api/marimo/{tool_id}/",
        )

    async def set_storage_mode(
        self,
        actor: Actor,
        tool_id: str,
        target_mode: StorageMode,
        request_id: str,
    ) -> ToolNotebookResponse:
        row = self.repo.get_by_id(tool_id, actor.user_id, actor.team_id)
        if row is None:
            raise TesterError(
                "custom_tools.not_found", f"Custom tool '{tool_id}' not found.", 404
            )
        if not row.is_owner:
            raise TesterError(
                "auth.forbidden",
                "Only the tool owner can change where the notebook is stored.",
                403,
            )
        current_mode, sqlite_src = self.repo.get_storage_state(tool_id)
        if current_mode == target_mode:
            return await self.get_notebook(actor, tool_id)

        if current_mode == "notebook":
            source = (
                marimo_embed.read_tool_notebook_file(row.owner_user_id, tool_id)
                or sqlite_src
                or marimo_embed.default_marimo_source(row.name)
            )
        else:
            source = sqlite_src or marimo_embed.default_marimo_source(row.name)

        if target_mode == "sqlite":
            await self.repo.set_storage_state(
                tool_id, storage_mode="sqlite", notebook_source=source
            )
            marimo_embed.remove_tool_notebook_file(row.owner_user_id, tool_id)
        else:
            marimo_embed.write_tool_notebook_file(row.owner_user_id, tool_id, source)
            await self.repo.set_storage_state(
                tool_id, storage_mode="notebook", notebook_source=None
            )
            marimo_embed.cleanup_runtime_notebook(row.owner_user_id, tool_id)

        marimo_embed.marimo_registry.invalidate(f"tool:{tool_id}")
        await self._audit(
            actor,
            "custom_tools.storage_mode_changed",
            request_id,
            {"tool_id": tool_id, "from": current_mode, "to": target_mode},
        )
        return ToolNotebookResponse(
            tool_id=tool_id,
            storage_mode=target_mode,
            source=source,
            mount_url=f"/api/marimo/{tool_id}/",
        )

    def get_marimo_asgi_app(
        self,
        actor: Actor,
        tool_id: str,
        *,
        mode: marimo_embed.InProcessMode = "run",
        port: int | None = None,
        api_url: str | None = None,
    ) -> Any:
        """Authorize caller and return the in-process marimo ASGI app for `tool_id`."""
        row = self.repo.get_by_id(tool_id, actor.user_id, actor.team_id)
        if row is None:
            raise TesterError(
                "custom_tools.not_found", f"Custom tool '{tool_id}' not found.", 404
            )
        if mode == "edit" and not (row.is_owner or row.share_permission == "edit"):
            raise TesterError(
                "auth.forbidden",
                "You do not have permission to edit this tool notebook.",
                403,
            )
        mode_storage, sqlite_src = self.repo.get_storage_state(tool_id)
        path = marimo_embed.materialize_tool_notebook(
            row.owner_user_id,
            tool_id,
            mode_storage,
            sqlite_src,
            row.name,
        )
        tester_token: str | None = None
        nb_svc = getattr(self.app_state, "notebooks", None) if self.app_state is not None else None
        if nb_svc is not None and hasattr(nb_svc, "_ensure_inprocess_token"):
            tester_token = nb_svc._ensure_inprocess_token(f"tool:{tool_id}", actor)
        from server.config import Settings, internal_api_url, load_settings

        app_settings = (
            getattr(self.app_state, "settings", None)
            if self.app_state is not None
            else None
        )
        resolved_settings = (
            app_settings if isinstance(app_settings, Settings) else load_settings()
        )
        resolved_port = port if port is not None else resolved_settings.port
        resolved_api_url = api_url or internal_api_url(
            resolved_settings, port=resolved_port
        )
        return marimo_embed.marimo_registry.get_or_build(
            f"tool:{tool_id}",
            path,
            mode=mode,
            user_id=actor.user_id,
            include_code=True,
            port=resolved_port,
            tester_token=tester_token,
            api_url=resolved_api_url,
            notebook_id=tool_id,
        )

    async def delete_tool(
        self,
        actor: Actor,
        tool_id: str,
        request_id: str,
    ) -> None:
        """Delete custom tool. Strictly restricted to owner."""
        row = self.repo.get_by_id(tool_id, actor.user_id, actor.team_id)
        if row is None:
            raise TesterError(
                "custom_tools.not_found",
                f"Custom tool '{tool_id}' not found.",
                404,
            )

        if row.owner_user_id != actor.user_id:
            raise TesterError(
                "auth.forbidden",
                "Only the tool owner can delete this tool.",
                403,
            )

        success = await self.repo.delete(tool_id, actor.user_id)
        if not success:
            raise TesterError(
                "custom_tools.delete_failed",
                "Failed to delete custom tool.",
                500,
            )

        await self._audit(
            actor,
            "custom_tools.deleted",
            request_id,
            {"tool_id": tool_id},
        )

    async def list_shares(
        self,
        actor: Actor,
        tool_id: str,
    ) -> list[ShareSummary]:
        """List active user shares for a tool. Restricted to owner."""
        row = self.repo.get_by_id(tool_id, actor.user_id, actor.team_id)
        if row is None:
            raise TesterError(
                "custom_tools.not_found",
                f"Custom tool '{tool_id}' not found.",
                404,
            )

        if row.owner_user_id != actor.user_id:
            raise TesterError(
                "auth.forbidden",
                "Only the tool owner can view tool shares.",
                403,
            )

        return self.repo.list_shares(tool_id, actor.user_id)

    async def grant_share(
        self,
        actor: Actor,
        tool_id: str,
        data: CreateShareRequest,
        request_id: str,
    ) -> ShareSummary:
        """Grant or update user share on a custom tool. Restricted to owner."""
        row = self.repo.get_by_id(tool_id, actor.user_id, actor.team_id)
        if row is None:
            raise TesterError(
                "custom_tools.not_found",
                f"Custom tool '{tool_id}' not found.",
                404,
            )

        if row.owner_user_id != actor.user_id:
            raise TesterError(
                "auth.forbidden",
                "Only the tool owner can manage tool shares.",
                403,
            )

        if data.permission not in ("read", "edit"):
            raise TesterError(
                "custom_tools.invalid_permission",
                "Share permission must be 'read' or 'edit'.",
                400,
            )

        target_user = data.target_user_id
        if not target_user:
            raise TesterError(
                "custom_tools.invalid_user",
                "Must specify target user ID for share grant.",
                400,
            )

        if target_user == actor.user_id:
            raise TesterError(
                "custom_tools.invalid_share",
                "Cannot share a tool with yourself.",
                400,
            )

        share = await self.repo.grant_share(
            tool_id=tool_id,
            actor_user_id=actor.user_id,
            user_id=target_user,
            permission=data.permission,
        )

        # If tool visibility was private, transition to shared
        if row.visibility == "private":
            await self.repo.update(
                tool_id=tool_id,
                actor_user_id=actor.user_id,
                visibility="shared",
            )

        await self._audit(
            actor,
            "custom_tools.share_granted",
            request_id,
            {
                "tool_id": tool_id,
                "granted_to_user_id": target_user,
                "permission": data.permission,
            },
        )

        return share

    async def revoke_share(
        self,
        actor: Actor,
        tool_id: str,
        user_id: str,
        request_id: str,
    ) -> None:
        """Revoke user share on a custom tool. Restricted to owner."""
        row = self.repo.get_by_id(tool_id, actor.user_id, actor.team_id)
        if row is None:
            raise TesterError(
                "custom_tools.not_found",
                f"Custom tool '{tool_id}' not found.",
                404,
            )

        if row.owner_user_id != actor.user_id:
            raise TesterError(
                "auth.forbidden",
                "Only the tool owner can revoke tool shares.",
                403,
            )

        success = await self.repo.revoke_share(
            tool_id=tool_id,
            actor_user_id=actor.user_id,
            user_id=user_id,
        )

        if not success:
            raise TesterError(
                "custom_tools.share_not_found",
                "Share grant not found or already revoked.",
                404,
            )

        await self._audit(
            actor,
            "custom_tools.share_revoked",
            request_id,
            {"tool_id": tool_id, "revoked_user_id": user_id},
        )

    async def execute_tool(
        self,
        actor: Actor,
        tool_id: str,
        request_id: str,
        action: str = "run",
        parameters: dict[str, Any] | None = None,
        state: Any = None,
        depth: int = 0,
    ) -> dict[str, Any]:
        """Run one action of a tool's backend script as the caller.

        The caller's identity is kept and limited to the script's declared
        scopes. Inputs are variable defaults, then stored values, then
        `parameters`. Only editors' parameters may replace stored values.
        `depth` counts nested `tools.run_tool` calls.
        """
        if depth >= MAX_RUN_DEPTH:
            raise TesterError(
                "mcp.recursion_limit",
                f"Custom tools may nest at most {MAX_RUN_DEPTH} levels deep.",
                400,
            )
        row = self.repo.get_by_id(tool_id, actor.user_id, actor.team_id)
        if row is None:
            raise TesterError(
                "custom_tools.not_found",
                f"Custom tool '{tool_id}' not found.",
                404,
            )
        script = (
            msgspec.json.decode(
                row.backend_script.encode("utf-8"), type=BackendScriptConfig
            )
            if row.backend_script
            else None
        )
        if script is None or not script.code.strip():
            raise TesterError(
                "custom_tools.no_script",
                f"Custom tool '{tool_id}' does not have an orchestration script.",
                400,
            )
        actions = list_actions(script.code)
        if action != "run" and action not in actions:
            raise TesterError(
                "custom_tools.unknown_action",
                f"Action '{action}' is not defined. Available actions: "
                f"{', '.join(actions) or 'none'}.",
                400,
            )

        from server.mcp.context import ToolContext
        from server.sandbox.runner import execute_script

        run_as = script_actor(actor, script)
        state = state if state is not None else self.app_state
        if state is not None:
            ctx = ToolContext.from_state(state, run_as, request_id)
        else:
            ctx = ToolContext(actor=run_as, request_id=request_id, writer=self.writer)
        ctx.tool_id = tool_id
        ctx.custom_tools = self
        ctx.run_depth = depth

        definitions = msgspec.json.decode(
            row.variables_schema_json.encode("utf-8"),
            type=dict[str, VariableDefinition],
        )
        stored = self._stored_values(row)
        can_edit = row.is_owner or row.share_permission == "edit"
        if not can_edit and parameters:
            # Otherwise a reader could point the owner's saved secrets at another host.
            parameters = {k: v for k, v in parameters.items() if k not in stored}
        inputs = run_inputs(definitions, stored, parameters)
        res = await execute_script(
            code=script.code,
            ctx=ctx,
            timeout_seconds=float(script.timeout_seconds or 30.0),
            variables=inputs,
            action=action,
        )
        await self._audit(
            actor,
            "custom_tools.action",
            request_id,
            {
                "tool_id": tool_id,
                "action": action,
                "success": res.success,
                "duration_ms": int(res.execution_time_ms),
            },
        )
        return res.to_dict()

    # --- Packages: catalog, install, import, export ---

    def list_catalog(self) -> list[PackageSummary]:
        return [
            packages.summarize(p.manifest, "in-tree")
            for p in packages.discover().values()
        ]

    async def install_package(
        self, actor: Actor, package_id: str, request_id: str
    ) -> CustomToolDetail:
        loaded = packages.discover().get(package_id)
        if loaded is None:
            raise TesterError(
                "custom_tools.package_not_found",
                f"Package '{package_id}' not found.",
                404,
            )
        return await self.import_manifest(
            actor, loaded.manifest, request_id, source="in-tree"
        )

    async def import_manifest(
        self,
        actor: Actor,
        manifest: ToolManifest,
        request_id: str,
        *,
        variable_values: dict[str, Any] | None = None,
        source: str = "import",
    ) -> CustomToolDetail:
        """Create a private tool from a manifest and remember which package it came from."""
        detail = await self.create_tool(
            actor,
            CreateCustomToolRequest(
                name=manifest.name,
                icon=manifest.icon,
                description=manifest.description,
                grid_col_span=manifest.grid_col_span,
                grid_row_span=manifest.grid_row_span,
                default_launch_mode=manifest.default_launch_mode,
                layout=manifest.layout,
                backend_script=manifest.backend_script,
                variables=manifest.variables,
                variable_values=variable_values or {},
            ),
            request_id,
        )
        await self.repo.record_package(
            tool_id=detail.id,
            package_id=manifest.id,
            package_version=manifest.version,
            source=source,
        )
        await self._audit(
            actor,
            "custom_tools.package_installed",
            request_id,
            {
                "tool_id": detail.id,
                "package_id": manifest.id,
                "version": manifest.version,
                "source": source,
            },
        )
        return msgspec.structs.replace(
            detail, package_id=manifest.id, package_version=manifest.version
        )

    async def export_tool(self, actor: Actor, tool_id: str) -> ToolManifest:
        """The tool as a portable manifest: definitions and defaults, never stored values."""
        detail = await self.get_tool(actor, tool_id)
        if not detail.can_edit:
            raise TesterError("auth.forbidden", "Only editors can export a tool.", 403)
        return ToolManifest(
            id=detail.package_id or _slug(detail.name),
            version=detail.package_version or "1.0.0",
            name=detail.name,
            description=detail.description,
            icon=detail.icon,
            grid_col_span=detail.grid_col_span,
            grid_row_span=detail.grid_row_span,
            default_launch_mode=detail.default_launch_mode,
            layout=detail.layout,
            backend_script=detail.backend_script,
            variables=detail.variables,
        )

    # --- MCP export ---

    def mcp_exports(self, actor: Actor) -> list[McpExport]:
        """Actions of tools the actor can see whose owners exposed them to MCP."""
        if not _custom_tool_mcp_allowed():
            return []
        exports: list[McpExport] = []
        for row in self.repo.list_visible(actor.user_id, actor.team_id, limit=500):
            if not row.backend_script:
                continue
            try:
                script = msgspec.json.decode(
                    row.backend_script.encode("utf-8"), type=BackendScriptConfig
                )
            except msgspec.ValidationError:
                continue
            for spec in script.actions:
                if not spec.mcp:
                    continue
                exports.append(
                    McpExport(
                        name=mcp_name(row.id, spec.name),
                        tool_id=row.id,
                        tool_name=row.name,
                        action=spec.name,
                        description=f"{row.name}: {spec.description}",
                        read_only=spec.read_only,
                        destructive=spec.destructive,
                        input_schema=spec.input_schema
                        or {"type": "object", "properties": {}},
                    )
                )
        return exports

    async def call_mcp_export(
        self,
        actor: Actor,
        name: str,
        arguments: dict[str, Any],
        request_id: str,
        state: Any = None,
    ) -> dict[str, Any] | None:
        """Run the action behind an MCP name. None when no visible export has that name."""
        export = next((e for e in self.mcp_exports(actor) if e.name == name), None)
        if export is None:
            return None
        _check_arguments(export.input_schema, arguments)
        return await self.execute_tool(
            actor,
            export.tool_id,
            request_id,
            action=export.action,
            parameters=arguments,
            state=state,
        )

    # --- Per-tool storage (used by the tool_storage_* platform tools) ---

    def storage_get(self, tool_id: str, user_id: str, key: str) -> Any:
        raw = self.repo.storage_get(tool_id, user_id, key)
        return json.loads(raw) if raw is not None else None

    async def storage_put(
        self, tool_id: str, user_id: str, key: str, value: Any
    ) -> None:
        encoded = json.dumps(value)
        if len(encoded) > 1024 * 1024:
            raise TesterError(
                "custom_tools.storage_too_large",
                "Stored values are limited to 1 MiB.",
                400,
            )
        await self.repo.storage_put(tool_id, user_id, key, encoded)

    async def close(self) -> None:
        """Cleanup any service resources on server shutdown."""
        pass
