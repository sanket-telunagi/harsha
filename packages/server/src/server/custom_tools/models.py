"""Data models and schemas for custom tools, AST layouts, variables, and sharing.

All wire structs serialize to and deserialize from camelCase JSON matching
frontend TypeScript AST and API contracts, adhering to project msgspec conventions.
"""

from __future__ import annotations

from typing import Annotated, Any, Literal

import msgspec

# --- Literals & Type Aliases ---

ToolVisibility = Literal["private", "shared", "team", "public"]
SharePermission = Literal["read", "edit"]
ContainerType = Literal["stack", "grid", "tabs", "split"]
StackDirection = Literal["horizontal", "vertical"]
StackAlign = Literal["stretch", "start", "center", "end"]
TabPlacement = Literal["top", "bottom", "left"]
ScriptRuntime = Literal["python", "typescript"]
ExecutionTarget = Literal["client_wasm", "server_sandboxed"]
DefaultLaunchMode = Literal["glance", "modal", "new_tab"]
StorageMode = Literal["notebook", "sqlite"]
VariableType = Literal["string", "secret", "number", "boolean"]


# --- Layout AST Nodes ---


class LayoutNode(msgspec.Struct, tag_field="type", rename="camel", kw_only=True):
    """Base tagged polymorphic layout AST node.

    The discriminator field 'type' allows msgspec to uniquely identify and
    deserialize WidgetInstanceNode ('widget') vs ContainerInstanceNode ('container').
    """

    id: str


class WidgetInstanceNode(LayoutNode, tag="widget"):
    """Leaf node representing an embedded widget instance."""

    widget_id: str
    title: str | None = None
    config: dict[str, Any] = {}
    input_bindings: dict[str, str] = {}
    output_bindings: dict[str, str] = {}


class ContainerProps(msgspec.Struct, rename="camel", kw_only=True):
    """Typed container properties helper for Stack, Grid, Tabs, and Split."""

    direction: StackDirection | None = None
    gap: int | None = None
    align: StackAlign | None = None
    columns: int | None = None
    row_gap: int | None = None
    default_tab: str | None = None
    tab_placement: TabPlacement | None = None
    ratio: list[float] | None = None
    min_sizes: list[float] | None = None


class ContainerInstanceNode(LayoutNode, tag="container"):
    """Composite node representing a recursive layout container."""

    container_type: ContainerType = "stack"
    title: str | None = None
    props: dict[str, Any] = {}
    children: list[WidgetInstanceNode | ContainerInstanceNode] = []


# --- Backend Script Configuration ---


class ActionSpec(
    msgspec.Struct, rename="camel", kw_only=True, forbid_unknown_fields=True
):
    """Metadata for one script action: what it does and whether agents may call it."""

    name: str
    title: str = ""
    description: str = ""
    # JSON Schema of the action's parameters; shown as a form and sent to agents.
    input_schema: dict[str, Any] = {}
    read_only: bool = True
    destructive: bool = False
    # Expose this action as an MCP tool to callers with the `tools.execute` scope.
    mcp: bool = False


class BackendScriptConfig(msgspec.Struct, rename="camel", kw_only=True):
    """Optional backend orchestration script configuration."""

    runtime: ScriptRuntime = "python"
    execution_target: ExecutionTarget = "server_sandboxed"
    code: str = ""
    timeout_seconds: float = 30.0
    # Platform scopes the script may use through `ctx.call_tool`. A run gets
    # these scopes intersected with what the caller's credential allows.
    scopes: list[str] = []
    actions: list[ActionSpec] = []


# --- Variables & Secret Vault ---


class VariableDefinition(msgspec.Struct, rename="camel", kw_only=True):
    """Metadata schema definition for a custom tool parameter."""

    type: VariableType = "string"
    default_value: Any = None
    description: str | None = None
    required: bool = False


# --- Tool Sharing Models ---


class ShareSummary(msgspec.Struct, rename="camel", kw_only=True):
    """Representation of an explicit share grant."""

    id: str
    tool_id: str
    user_id: str
    permission: SharePermission
    created_at: int
    granted_to_user_id: str = ""
    granted_to_user_name: str | None = None
    granted_to_user_email: str | None = None


class CreateShareRequest(
    msgspec.Struct, rename="camel", forbid_unknown_fields=False, kw_only=True
):
    """Input payload to grant or update user access to a custom tool."""

    granted_to_user_id: str = ""
    user_id: str = ""
    permission: SharePermission = "read"

    @property
    def target_user_id(self) -> str:
        return self.granted_to_user_id or self.user_id


# --- API Responses (Summaries & Details) ---


class CustomToolSummary(msgspec.Struct, rename="camel", kw_only=True):
    """Summary representation for custom tools in gallery listings."""

    id: str
    name: str
    icon: str
    description: str
    visibility: ToolVisibility
    owner_user_id: str
    team_id: str | None = None
    grid_col_span: int = 2
    grid_row_span: int = 2
    default_launch_mode: DefaultLaunchMode = "glance"
    can_edit: bool = False
    is_owner: bool = False
    share_permission: SharePermission | None = None
    created_at: int
    updated_at: int


class CustomToolDetail(msgspec.Struct, rename="camel", kw_only=True):
    """Detailed custom tool representation including layout AST and variable schemas."""

    id: str
    name: str
    icon: str
    description: str
    visibility: ToolVisibility
    owner_user_id: str
    team_id: str | None = None
    layout: ContainerInstanceNode
    grid_col_span: int = 2
    grid_row_span: int = 2
    default_launch_mode: DefaultLaunchMode = "glance"
    backend_script: BackendScriptConfig | None = None
    variables: dict[str, VariableDefinition] = {}
    # Stored values of non-secret variables; returned to editors only.
    variable_values: dict[str, Any] = {}
    # Names of stored secret values. Secret values never leave the server.
    configured_secrets: list[str] = []
    # Top-level functions in the backend script that `execute` can call.
    actions: list[str] = []
    # Catalog package this tool was installed from, if any.
    package_id: str | None = None
    package_version: str | None = None
    can_edit: bool = False
    is_owner: bool = False
    share_permission: SharePermission | None = None
    created_at: int
    updated_at: int
    shares: list[ShareSummary] = []


# --- API Request Inputs (Create / Update) ---


class CreateCustomToolRequest(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True, kw_only=True
):
    """Request payload to create a new custom tool."""

    name: str
    icon: str = "wrench"
    description: str = ""
    visibility: ToolVisibility = "private"
    grid_col_span: int = 2
    grid_row_span: int = 2
    default_launch_mode: DefaultLaunchMode = "glance"
    layout: ContainerInstanceNode | None = None
    backend_script: BackendScriptConfig | None = None
    variables: dict[str, VariableDefinition] = {}
    variable_values: dict[str, Any] = {}


class UpdateCustomToolRequest(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True, kw_only=True
):
    """Request payload to update an existing custom tool."""

    name: str | None = None
    icon: str | None = None
    description: str | None = None
    visibility: ToolVisibility | None = None
    grid_col_span: int | None = None
    grid_row_span: int | None = None
    default_launch_mode: DefaultLaunchMode | None = None
    layout: ContainerInstanceNode | None = None
    backend_script: BackendScriptConfig | None = None
    variables: dict[str, VariableDefinition] | None = None
    variable_values: dict[str, Any] | None = None
    commit_message: str = ""


class ToolRevisionSummary(msgspec.Struct, rename="camel", kw_only=True):
    """Metadata summary for a saved custom tool revision."""

    id: str
    tool_id: str
    version: int
    commit_message: str = ""
    created_by: str | None = None
    created_at: int


class ToolRevisionDetail(msgspec.Struct, rename="camel", kw_only=True):
    """Full snapshot of a saved custom tool revision."""

    id: str
    tool_id: str
    version: int
    layout_json: str
    backend_script: str | None = None
    commit_message: str = ""
    created_by: str | None = None
    created_at: int


class ToolDiffResponse(msgspec.Struct, rename="camel", kw_only=True):
    """Side-by-side comparison payload between two tool revisions."""

    tool_id: str
    from_version: int
    to_version: int
    from_layout_json: str
    to_layout_json: str
    from_backend_script: str
    to_backend_script: str
    layout_diff: str
    script_diff: str


# --- Tool Packages (manifest, catalog, import/export) ---

PACKAGE_ID_PATTERN = r"^[a-z0-9][a-z0-9-]{1,62}$"
VERSION_PATTERN = r"^\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$"
MANIFEST_SCHEMA_URL = "https://tester.dev/schemas/tool-manifest.v1.json"


class ToolManifest(
    msgspec.Struct, rename="camel", kw_only=True, forbid_unknown_fields=True
):
    """`tool.json`: the portable definition of a tool (no owner, values, or shares)."""

    schema: str = msgspec.field(default=MANIFEST_SCHEMA_URL, name="$schema")
    id: Annotated[str, msgspec.Meta(pattern=PACKAGE_ID_PATTERN)]
    version: Annotated[str, msgspec.Meta(pattern=VERSION_PATTERN)] = "1.0.0"
    name: Annotated[str, msgspec.Meta(min_length=1, max_length=120)]
    description: Annotated[str, msgspec.Meta(max_length=500)] = ""
    icon: str = "wrench"
    grid_col_span: int = 2
    grid_row_span: int = 2
    default_launch_mode: DefaultLaunchMode = "glance"
    layout: ContainerInstanceNode | None = None
    backend_script: BackendScriptConfig | None = None
    variables: dict[str, VariableDefinition] = {}


class PackageSummary(msgspec.Struct, rename="camel", kw_only=True):
    """A catalog entry, with what installing it would let the tool do."""

    id: str
    version: str
    name: str
    description: str
    icon: str
    source: str
    scopes: list[str] = []
    actions: list[str] = []
    mcp_actions: list[str] = []
    variables: dict[str, VariableDefinition] = {}


class ImportToolRequest(
    msgspec.Struct, rename="camel", kw_only=True, forbid_unknown_fields=True
):
    manifest: ToolManifest
    variable_values: dict[str, Any] = {}


class McpExport(msgspec.Struct, rename="camel", kw_only=True):
    """One custom tool action as agents see it on `/mcp`."""

    name: str
    tool_id: str
    tool_name: str
    action: str
    description: str
    read_only: bool
    destructive: bool
    input_schema: dict[str, Any]


# --- Cross-Tool Invocation Models (Phase 5) ---


class RunCustomToolRequest(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True, kw_only=True
):
    """Request payload to invoke a custom tool orchestration script."""

    action: str = "run"
    payload: dict[str, Any] = {}
    variables_override: dict[str, Any] = {}


class RunCustomToolResponse(msgspec.Struct, rename="camel", kw_only=True):
    """Response payload from custom tool script execution."""

    success: bool
    result: Any = None
    error: str | None = None
    logs: list[str] = []
    duration_ms: int = 0


class ToolNotebookResponse(msgspec.Struct, rename="camel", kw_only=True):
    """Marimo notebook source and active storage mode for a custom tool."""

    tool_id: str
    storage_mode: StorageMode
    source: str
    mount_url: str


class UpdateToolNotebookRequest(msgspec.Struct, rename="camel", kw_only=True):
    source: str
    commit_message: str = "Updated marimo notebook"


class SetStorageModeRequest(msgspec.Struct, rename="camel", kw_only=True):
    storage_mode: StorageMode


# --- Database Row Representations (APSW internal mappings) ---


class CustomToolRow(msgspec.Struct, frozen=True, kw_only=True):
    """Exact 1-to-1 mapping of custom_tools SQLite table row."""

    id: str
    owner_user_id: str
    team_id: str | None = None
    name: str
    icon: str
    description: str
    visibility: str
    layout_json: str
    backend_script: str | None
    variables_encrypted: bytes | None
    variables_schema_json: str
    key_version: int
    created_at: int
    updated_at: int
    grid_col_span: int = 2
    grid_row_span: int = 2
    default_launch_mode: str = "glance"


class CustomToolShareRow(msgspec.Struct, frozen=True, kw_only=True):
    """Exact 1-to-1 mapping of custom_tool_shares SQLite table row."""

    id: str | None
    tool_id: str
    user_id: str
    permission: str
    created_at: int


class CustomToolWithAccessRow(msgspec.Struct, frozen=True, kw_only=True):
    """Extended row returned by zero-leakage gallery queries."""

    id: str
    owner_user_id: str
    team_id: str | None = None
    name: str
    icon: str
    description: str
    visibility: str
    layout_json: str
    backend_script: str | None
    variables_encrypted: bytes | None
    variables_schema_json: str
    key_version: int
    created_at: int
    updated_at: int
    grid_col_span: int = 2
    grid_row_span: int = 2
    default_launch_mode: str = "glance"
    is_owner: bool
    share_permission: str | None
