"""Internal Harsha Plugin Python SDK (bundled under `server.plugins.sdk`).

Provides:
- `PluginActor` and `verify_worker_request()` for any ASGI/FastAPI/Litestar worker.
- `HarshaPluginApp`, a lightweight async HTTP router + server using only Python stdlib
  so private plugins and starter templates run with zero mandatory PyPI dependencies.
"""

from .app import (
    HarshaPluginApp,
    PluginActor,
    PluginRequest,
    PluginResponse,
    actor_from_headers,
    verify_worker_request,
)

__all__ = [
    "HarshaPluginApp",
    "PluginActor",
    "PluginRequest",
    "PluginResponse",
    "actor_from_headers",
    "verify_worker_request",
]
