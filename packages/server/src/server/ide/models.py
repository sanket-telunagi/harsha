from __future__ import annotations

from typing import Literal

import msgspec

from server.plugins.models import (
    PluginBackendRuntime,
    PluginMarimoMode,
    PluginStatus,
    PluginUiMode,
)

IdeTemplate = Literal["esm-python-uv", "iframe-isolated", "marimo-notebook", "blank"]
IdeTaskName = Literal[
    "validate",
    "build-ui",
    "run-file",
    "test-backend",
    "test-ui",
    "git",
    "shell",
]


class IdeProjectSummary(msgspec.Struct, rename="camel", frozen=True):
    id: str
    slug: str
    name: str
    description: str
    template: str
    deployed_plugin_id: str | None
    last_build_status: str | None
    last_build_at: int | None
    created_at: int
    updated_at: int
    ui_mode: PluginUiMode = "esm"
    backend_runtime: PluginBackendRuntime = "python"
    preview_running: bool = False


class IdeFileEntry(msgspec.Struct, rename="camel", frozen=True):
    path: str
    name: str
    size: int
    updated_at: int
    is_binary: bool = False
    content: str | None = None


class IdePreviewStatus(msgspec.Struct, rename="camel", frozen=True):
    project_id: str
    plugin_id: str | None
    ui_mode: PluginUiMode
    backend_runtime: PluginBackendRuntime
    status: PluginStatus
    port: int | None = None
    pid: int | None = None
    last_error: str | None = None
    effective_ui_entry_url: str | None = None
    effective_ui_css_url: str | None = None
    ui_asset_token: str | None = None
    marimo_mode: PluginMarimoMode = "run"
    allow_iframe_same_origin: bool = False
    html_entry: str = "web/dist/index.html"


class IdeProjectDetail(msgspec.Struct, rename="camel", frozen=True):
    project: IdeProjectSummary
    files: list[IdeFileEntry]
    preview: IdePreviewStatus
    shell_allowed: bool


class IdeCreateProjectRequest(msgspec.Struct, rename="camel"):
    name: str
    slug: str | None = None
    description: str = ""
    template: IdeTemplate = "esm-python-uv"


class IdeWriteFileRequest(msgspec.Struct, rename="camel"):
    path: str
    content: str


class IdeDeleteFileRequest(msgspec.Struct, rename="camel"):
    path: str


class IdeRenameFileRequest(msgspec.Struct, rename="camel"):
    old_path: str
    new_path: str


class IdeTaskRequest(msgspec.Struct, rename="camel"):
    task: IdeTaskName
    file_path: str | None = None
    args: list[str] = msgspec.field(default_factory=list)
    command: str | None = None


class IdeTaskResult(msgspec.Struct, rename="camel", frozen=True):
    task: str
    exit_code: int
    duration_ms: int
    stdout: str
    stderr: str
    ok: bool


class IdeDeployResult(msgspec.Struct, rename="camel", frozen=True):
    plugin_id: str
    version: str
    route: str
    build_stdout: str
    build_stderr: str
    project: IdeProjectSummary
