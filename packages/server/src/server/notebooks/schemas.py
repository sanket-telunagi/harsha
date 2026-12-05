from __future__ import annotations

from typing import Any, Literal

import msgspec

NotebookVisibility = Literal["private", "team"]
NotebookTeamAccess = Literal["none", "run", "editors_edit", "edit"]
NotebookSharePermission = Literal["run", "edit"]
NotebookMode = Literal["edit", "run"]
NotebookEffectivePermission = Literal["owner", "edit", "run"]
NotebookTemplate = Literal["blank", "connections", "analytics", "tool_app"]


class _Input(msgspec.Struct, rename="camel", forbid_unknown_fields=True, kw_only=True):
    pass


class _Output(msgspec.Struct, rename="camel", kw_only=True):
    pass


class NotebookShareView(_Output):
    id: str
    notebook_id: str
    user_id: str
    email: str
    full_name: str
    permission: NotebookSharePermission
    granted_by: str
    created_at: int
    updated_at: int


class ShareableUserView(_Output):
    id: str
    email: str
    full_name: str
    platform_role: str
    team_role: str | None = None
    in_active_team: bool = False


class NotebookSessionView(_Output):
    notebook_id: str
    mode: NotebookMode
    running: bool
    started_at: int | None = None
    proxy_url: str | None = None


class NotebookSummary(_Output):
    id: str
    owner_user_id: str
    owner_name: str
    owner_email: str
    team_id: str | None
    team_name: str | None
    title: str
    description: str
    visibility: NotebookVisibility
    team_access: NotebookTeamAccess
    default_mode: NotebookMode
    pinned_connection_ids: list[str]
    tags: list[str]
    effective_permission: NotebookEffectivePermission
    can_edit: bool
    can_run: bool
    can_manage: bool
    is_owner: bool
    size_bytes: int
    created_at: int
    updated_at: int
    last_opened_at: int | None = None
    session: NotebookSessionView | None = None
    share_count: int = 0


class NotebookDetail(NotebookSummary):
    source_code: str | None = None
    shares: list[NotebookShareView] = msgspec.field(default_factory=list)


class NotebooksListResponse(_Output):
    notebooks: list[NotebookSummary]


class NotebookResponse(_Output):
    notebook: NotebookDetail


class NotebookSharesResponse(_Output):
    shares: list[NotebookShareView]


class ShareableUsersResponse(_Output):
    users: list[ShareableUserView]


class NotebookSessionResponse(_Output):
    session: NotebookSessionView


class RunNotebookHeadlessRequest(_Input):
    params: dict[str, Any] = msgspec.field(default_factory=dict)


class NotebookHeadlessResponse(_Output):
    success: bool
    error: str | None = None
    stdout: str = ""
    stderr: str = ""
    controls: list[dict[str, Any]] = msgspec.field(default_factory=list)
    blocks: list[dict[str, Any]] = msgspec.field(default_factory=list)
    duration_ms: int = 0


class CreateNotebookRequest(_Input):
    title: str
    description: str = ""
    template: NotebookTemplate = "connections"
    source_code: str | None = None
    visibility: NotebookVisibility = "private"
    team_access: NotebookTeamAccess = "none"
    default_mode: NotebookMode = "edit"
    pinned_connection_ids: list[str] = msgspec.field(default_factory=list)
    tags: list[str] = msgspec.field(default_factory=list)


class UpdateNotebookRequest(_Input):
    title: str | None = None
    description: str | None = None
    source_code: str | None = None
    default_mode: NotebookMode | None = None
    pinned_connection_ids: list[str] | None = None
    tags: list[str] | None = None


class UpdateNotebookSharingRequest(_Input):
    visibility: NotebookVisibility
    team_access: NotebookTeamAccess = "run"


class GrantNotebookShareRequest(_Input):
    user_id_or_email: str
    permission: NotebookSharePermission = "run"


class StartNotebookSessionRequest(_Input):
    mode: NotebookMode | None = None
