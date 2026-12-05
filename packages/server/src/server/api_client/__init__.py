"""API Client subsystem providing 3-tier collections, requests, environments, and execution:

- schemas: pure msgspec structs (CollectionDetail, ExecuteRequestInput, etc.)
- repository: SQLite persistence for collections, requests, environments, history
- service: ApiClientService orchestration and HTTP execution
- routes: Litestar HTTP controller route handlers
"""

from server.api_client.repository import (
    CollectionAcl,
    CollectionRow,
    EnvironmentRow,
    HistoryRow,
    RequestRow,
)
from server.api_client.routes import api_client_handlers
from server.api_client.schemas import (
    CollectionDetail,
    CollectionSummary,
    CreateCollectionRequest,
    CreateEnvironmentRequest,
    CreateRequestInput,
    EnvironmentDetail,
    EnvironmentSummary,
    ExecuteRequestInput,
    ExecuteResponseOutput,
    HistoryDetailOutput,
    HistoryEntrySummary,
    RequestDetail,
    SaveEnvironmentSecretsRequest,
    ShareResourceRequest,
    UpdateCollectionRequest,
    UpdateEnvironmentRequest,
    UpdateRequestInput,
)
from server.api_client.service import ApiClientService

__all__ = [
    "ApiClientService",
    "CollectionAcl",
    "CollectionDetail",
    "CollectionRow",
    "CollectionSummary",
    "CreateCollectionRequest",
    "CreateEnvironmentRequest",
    "CreateRequestInput",
    "EnvironmentDetail",
    "EnvironmentRow",
    "EnvironmentSummary",
    "ExecuteRequestInput",
    "ExecuteResponseOutput",
    "HistoryDetailOutput",
    "HistoryEntrySummary",
    "HistoryRow",
    "RequestDetail",
    "RequestRow",
    "SaveEnvironmentSecretsRequest",
    "ShareResourceRequest",
    "UpdateCollectionRequest",
    "UpdateEnvironmentRequest",
    "UpdateRequestInput",
    "api_client_handlers",
]
