"""SSH and encrypted network tunnels subsystem providing 3-tier architecture:

- schemas: pure msgspec structs (TunnelResponse, CreateTunnelRequest, etc.)
- repository: SQLite persistence for tunnels, targets, and leases
- service: TunnelService supervision, egress, vault, and leases
- routes: Litestar HTTP controller route handlers
"""

from server.tunnels.repository import (
    Access,
    HopRow,
    TargetRow,
    TunnelRow,
    get_target,
    get_tunnel,
    list_all_targets,
    list_tunnels,
)
from server.tunnels.routes import tunnel_handlers
from server.tunnels.schemas import (
    AccessRequestResponse,
    CreateTunnelRequest,
    TargetResponse,
    TunnelResponse,
    TunnelsResponse,
    TunnelStatusView,
    UpdateTunnelRequest,
)
from server.tunnels.service import TunnelService

__all__ = [
    "Access",
    "AccessRequestResponse",
    "CreateTunnelRequest",
    "HopRow",
    "TargetResponse",
    "TargetRow",
    "TunnelResponse",
    "TunnelRow",
    "TunnelService",
    "TunnelStatusView",
    "TunnelsResponse",
    "UpdateTunnelRequest",
    "get_target",
    "get_tunnel",
    "list_all_targets",
    "list_tunnels",
    "tunnel_handlers",
]
