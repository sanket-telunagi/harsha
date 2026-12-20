"""Marimo Notebooks namespace (notebook-to-notebook interoperability & sharing)."""

from __future__ import annotations

import builtins
from typing import Any

from ._client import request


class NotebooksNamespace:
    """List, inspect, share, and headlessly execute other Marimo notebooks with caller RBAC."""

    def list(
        self, *, scope: str | None = None, search: str | None = None
    ) -> builtins.list[dict[str, Any]]:
        params: dict[str, Any] = {}
        if scope:
            params["scope"] = scope
        if search:
            params["search"] = search
        data = request("GET", "/api/notebooks", params=params or None)
        return list((data or {}).get("notebooks", []))

    def get(self, notebook_id: str) -> dict[str, Any]:
        data = request("GET", f"/api/notebooks/{notebook_id}")
        return dict((data or {}).get("notebook", {}))

    def create(
        self,
        title: str,
        *,
        description: str = "",
        template: str = "blank",
        source_code: str | None = None,
        visibility: str = "private",
        team_access: str = "none",
        tags: builtins.list[str] | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "title": title,
            "description": description,
            "template": template,
            "visibility": visibility,
            "teamAccess": team_access,
            "tags": tags or [],
        }
        if source_code is not None:
            payload["sourceCode"] = source_code
        data = request("POST", "/api/notebooks", json=payload)
        return dict((data or {}).get("notebook", {}))

    def export(self, notebook_id: str) -> str:
        return str(
            request("GET", f"/api/notebooks/{notebook_id}/export", expect_json=False)
        )

    def dependencies(self, notebook_id: str) -> dict[str, Any]:
        """Inspect PEP 723 dependencies declared by a notebook against the managed store."""
        return dict(request("GET", f"/api/notebooks/{notebook_id}/dependencies") or {})

    def run_headless(
        self, notebook_id: str, *, params: dict[str, Any] | None = None
    ) -> dict[str, Any]:
        """Execute another Marimo notebook headlessly and return its structured controls & blocks."""
        return dict(
            request(
                "POST",
                f"/api/notebooks/{notebook_id}/headless-run",
                json={"params": params or {}},
                timeout=60.0,
            )
            or {}
        )

    def list_shares(self, notebook_id: str) -> builtins.list[dict[str, Any]]:
        data = request("GET", f"/api/notebooks/{notebook_id}/shares")
        return list((data or {}).get("shares", []))

    def grant_share(
        self, notebook_id: str, user_id_or_email: str, permission: str = "run"
    ) -> builtins.list[dict[str, Any]]:
        data = request(
            "POST",
            f"/api/notebooks/{notebook_id}/shares",
            json={"userIdOrEmail": user_id_or_email, "permission": permission},
        )
        return list((data or {}).get("shares", []))

    def revoke_share(
        self, notebook_id: str, user_id: str
    ) -> builtins.list[dict[str, Any]]:
        data = request("DELETE", f"/api/notebooks/{notebook_id}/shares/{user_id}")
        return list((data or {}).get("shares", []))


notebooks = NotebooksNamespace()
