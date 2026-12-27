"""Tester Notebook SDK for Harsha Marimo notebooks.

Provides zero-secret, RBAC-enforced access to Harsha's entire platform:
- Database connections (`tester.connections`) & SQLite workbooks (`tester.workbooks`)
- Notion-style Tables DB with full RBAC & sharing (`tester.tables`)
- Atomic Sequences (`tester.sequences`) & Generated Datasets (`tester.datasets`)
- API Client & API Studio (`tester.api_client`, `tester.api_studio`)
- Gallery Custom Tools (`tester.custom_tools`) & Marimo Notebooks (`tester.notebooks`)
- Secure, deduplicated package management (`tester.packages`)
- Tunnels, Loadtest, Mail, & MCP Tools (`tester.tunnels`, `tester.loadtest`, `tester.mail`, `tester.tools`)
- Cross-tool interoperability pipelines (`tester.interop`)
- Built-in interactive documentation (`tester.help()`, `tester.docs()`)
"""

from __future__ import annotations

from typing import Any

from ._client import TesterAPIError, configure, request, reset_config
from ._types import (
    CaptureResult,
    ConnectionInfo,
    ExportResult,
    PackageCheckResult,
    PackageInstallResult,
    QueryResult,
    TableColumn,
    TableInfo,
    TableRow,
    TableShare,
)
from .api_client import (
    ApiClientNamespace,
    ApiStudioNamespace,
    api_client,
    api_studio,
)
from .connections import ConnectionClient, ConnectionsNamespace, connections
from .custom_tools import CustomToolsNamespace, custom_tools
from .datasets import DatasetsNamespace, datasets
from .docs import docs, help
from .infra import (
    DownloadsNamespace,
    K8sNamespace,
    KafkaNamespace,
    SshNamespace,
    downloads,
    k8s,
    kafka,
    ssh,
)
from .interop import InteropNamespace, interop
from .notebooks import NotebooksNamespace, notebooks
from .packages import PackagesNamespace, packages
from .platform import (
    LoadtestNamespace,
    MailNamespace,
    ToolsNamespace,
    TunnelsNamespace,
    loadtest,
    mail,
    tools,
    tunnels,
)
from .sequences import SequencesNamespace, sequences
from .tables import TableClient, TablesNamespace, tables
from .workbooks import WorkbooksNamespace, workbooks

__version__ = "2.0.0"


def whoami() -> dict[str, Any]:
    """Return the authenticated caller identity, active team, and scopes."""
    return dict(request("GET", "/api/auth/me") or {})


__all__ = [
    "ApiClientNamespace",
    "ApiStudioNamespace",
    "CaptureResult",
    "ConnectionClient",
    "ConnectionInfo",
    "ConnectionsNamespace",
    "CustomToolsNamespace",
    "DatasetsNamespace",
    "DownloadsNamespace",
    "ExportResult",
    "InteropNamespace",
    "K8sNamespace",
    "KafkaNamespace",
    "LoadtestNamespace",
    "MailNamespace",
    "NotebooksNamespace",
    "PackageCheckResult",
    "PackageInstallResult",
    "PackagesNamespace",
    "QueryResult",
    "SequencesNamespace",
    "SshNamespace",
    "TableClient",
    "TableColumn",
    "TableInfo",
    "TableRow",
    "TableShare",
    "TablesNamespace",
    "TesterAPIError",
    "ToolsNamespace",
    "TunnelsNamespace",
    "WorkbooksNamespace",
    "__version__",
    "api_client",
    "api_studio",
    "configure",
    "connections",
    "custom_tools",
    "datasets",
    "docs",
    "downloads",
    "help",
    "interop",
    "k8s",
    "kafka",
    "loadtest",
    "mail",
    "notebooks",
    "packages",
    "reset_config",
    "sequences",
    "ssh",
    "tables",
    "tools",
    "tunnels",
    "whoami",
    "workbooks",
]
