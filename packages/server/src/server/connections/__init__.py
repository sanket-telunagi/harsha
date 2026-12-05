"""Database and external service connections subsystem.

Provides 3-tier architecture:
- schemas: pure msgspec structs (ConnectionView, ConnectionResponse, etc.)
- repository: SQLite persistence for connection records and metadata
- service: ConnectionService orchestration, drivers, health checks
- routes: Litestar HTTP controller route handlers
"""

from server.connections.repository import (
    ConnectionRow,
    delete_connection,
    get_connection,
    insert_connection,
    list_connections,
    update_connection,
)
from server.connections.routes import connection_handlers
from server.connections.schemas import (
    CancelQueryRequest,
    ConnectionQueryRequest,
    ConnectionQueryResponse,
    ConnectionResponse,
    ConnectionsResponse,
    ConnectionTestResponse,
    ConnectionView,
    CreateConnectionRequest,
    OkResponse,
    RouteTargetsResponse,
    TestConnectionRequest,
    UpdateConnectionRequest,
)
from server.connections.service import ConnectionService

__all__ = [
    "CancelQueryRequest",
    "ConnectionQueryRequest",
    "ConnectionQueryResponse",
    "ConnectionResponse",
    "ConnectionRow",
    "ConnectionService",
    "ConnectionTestResponse",
    "ConnectionView",
    "ConnectionsResponse",
    "CreateConnectionRequest",
    "OkResponse",
    "RouteTargetsResponse",
    "TestConnectionRequest",
    "UpdateConnectionRequest",
    "connection_handlers",
    "delete_connection",
    "get_connection",
    "insert_connection",
    "list_connections",
    "update_connection",
]
