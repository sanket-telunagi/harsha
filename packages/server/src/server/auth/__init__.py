"""Authentication and authorization subsystem.

Provides 3-tier architecture:
- schemas: domain structs (UserInfo, TeamInfo, PlatformPolicySettings)
- repository: SQLite user/session/team persistence
- service: AuthService business logic, credentials, MFA
- routes: Litestar HTTP route controllers
"""

from server.auth.actor import Actor, PendingSession
from server.auth.guards import (
    loopback_guard,
    require_actor,
    require_session_actor,
    web_client_guard,
)
from server.auth.routes import auth_handlers
from server.auth.schemas import (
    PlatformPolicySettings,
    StatusResponse,
    TeamInfo,
    UserInfo,
)
from server.auth.service import AuthService

__all__ = [
    "Actor",
    "AuthService",
    "PendingSession",
    "PlatformPolicySettings",
    "StatusResponse",
    "TeamInfo",
    "UserInfo",
    "auth_handlers",
    "loopback_guard",
    "require_actor",
    "require_session_actor",
    "web_client_guard",
]
