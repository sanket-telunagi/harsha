"""HTTP proxy subsystem for outbound API requests:

- schemas: pure msgspec structs (ProxyRequest, ProxyResponse)
- service: ProxyService routing and network policies
- routes: Litestar HTTP controller route handlers
"""

from server.proxy.routes import proxy_handlers
from server.proxy.schemas import ProxyRequest, ProxyResponse
from server.proxy.service import ProxyService

__all__ = [
    "ProxyRequest",
    "ProxyResponse",
    "ProxyService",
    "proxy_handlers",
]
