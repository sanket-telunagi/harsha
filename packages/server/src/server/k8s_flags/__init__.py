"""Kubernetes ConfigMap Flag Manager subsystem."""

from server.k8s_flags.routes import k8s_flags_handlers
from server.k8s_flags.service import K8sFlagsService

__all__ = [
    "K8sFlagsService",
    "k8s_flags_handlers",
]
