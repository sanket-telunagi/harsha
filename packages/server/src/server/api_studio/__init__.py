"""API Studio subsystem providing 3-tier workspace management, OpenAPI parsing, and history:

- schemas: pure msgspec structs (WorkspaceResponse, CreateWorkspaceRequest, etc.)
- repository: SQLite persistence for workspaces and request history
- service: WorkspaceService and HistoryService orchestration
- routes: Litestar HTTP controller route handlers
"""

from server.api_studio.history import HistoryService
from server.api_studio.routes import workspace_handlers
from server.api_studio.schemas import (
    CreateWorkspaceRequest,
    HistoryDetail,
    HistoryResponse,
    OkResponse,
    SaveSecretsRequest,
    ShareWorkspaceRequest,
    UpdateWorkspaceRequest,
    WorkspaceResponse,
    WorkspacesResponse,
    WorkspaceSummaryResponse,
)
from server.api_studio.service import WorkspaceService

__all__ = [
    "CreateWorkspaceRequest",
    "HistoryDetail",
    "HistoryResponse",
    "HistoryService",
    "OkResponse",
    "SaveSecretsRequest",
    "ShareWorkspaceRequest",
    "UpdateWorkspaceRequest",
    "WorkspaceResponse",
    "WorkspaceService",
    "WorkspaceSummaryResponse",
    "WorkspacesResponse",
    "workspace_handlers",
]
