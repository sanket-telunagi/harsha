"""Secure, deduplicated Python package management namespace for the Tester SDK."""

from __future__ import annotations

import builtins
import importlib
import sys
from typing import Any

from ._client import request
from ._types import PackageCheckResult, PackageInstallResult


class PackagesNamespace:
    """Check and securely install shared Python libraries for Marimo notebooks.

    All installs flow through Harsha's centralized Managed Package Store
    (`<data_dir>/lib/managed/site-packages`), enforcing PEP 508 validation,
    binary-only wheels by default, protected-package isolation, RBAC policy,
    and uv hardlink deduplication.
    """

    def list(self) -> dict[str, Any]:
        """List installed managed packages and the active platform policy."""
        return dict(request("GET", "/api/notebooks/packages") or {})

    def policy(self) -> dict[str, Any]:
        """Return the active notebook package installation policy."""
        return dict(request("GET", "/api/notebooks/packages/policy") or {})

    def check(self, *specs: str) -> builtins.list[PackageCheckResult]:
        """Check whether package specs are installed (host/managed), missing, or blocked."""
        data = request(
            "POST",
            "/api/notebooks/packages/check",
            json={"packages": list(specs)},
        )
        return [
            PackageCheckResult(
                spec=str(item["spec"]),
                name=str(item["name"]),
                status=str(item["status"]),
                installed_version=item.get("installedVersion"),
                allowed=bool(item.get("allowed", False)),
                reason=item.get("reason"),
            )
            for item in (data or {}).get("results", [])
        ]

    def install(self, *specs: str, upgrade: bool = False) -> PackageInstallResult:
        """Install one or more PEP 508 packages into Harsha's shared managed store."""
        data = request(
            "POST",
            "/api/notebooks/packages/install",
            json={"packages": list(specs), "upgrade": upgrade},
            timeout=130.0,
        )
        managed_dir = str((data or {}).get("managedDir") or "")
        if managed_dir and managed_dir not in sys.path:
            sys.path.append(managed_dir)
        importlib.invalidate_caches()
        return PackageInstallResult(
            installed=list((data or {}).get("installed") or []),
            already_satisfied=list((data or {}).get("alreadySatisfied") or []),
            managed_dir=managed_dir,
        )

    def ensure(self, *specs: str) -> PackageInstallResult:
        """Ensure packages are available; installs only missing allowed packages without duplication."""
        return self.install(*specs, upgrade=False)

    def uninstall(self, package_name: str) -> dict[str, Any]:
        """Uninstall a package from the shared managed store (platform admin only)."""
        return dict(request("DELETE", f"/api/notebooks/packages/{package_name}") or {})


packages = PackagesNamespace()
