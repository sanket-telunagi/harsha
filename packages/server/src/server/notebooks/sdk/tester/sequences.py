"""Atomic sequence generators namespace for the Tester Notebook SDK."""

from __future__ import annotations

import builtins
from typing import Any

from ._client import request


class SequencesNamespace:
    """Create, allocate, and reset atomic ID/number sequences with caller RBAC."""

    def list(self) -> builtins.list[dict[str, Any]]:
        data = request("GET", "/api/sequences")
        return list(data or [])

    def create(
        self,
        name: str,
        *,
        prefix: str = "",
        suffix: str = "",
        format_template: str | None = None,
        start_value: int = 1,
        step: int = 1,
        padding: int = 0,
        description: str = "",
        visibility: str = "private",
        team_access: str = "none",
    ) -> dict[str, Any]:
        template = (
            format_template
            if format_template is not None
            else f"{prefix}{{value}}{suffix}"
        )
        payload: dict[str, Any] = {
            "name": name,
            "description": description,
            "visibility": visibility,
            "team_access": team_access,
            "min_value": start_value,
            "increment_by": step,
            "zero_pad": padding,
            "format_template": template,
        }
        return dict(request("POST", "/api/sequences", json=payload))

    def next(self, name: str, *, count: int = 1) -> Any:
        """Allocate one (or a batch of `count`) atomic sequence value(s)."""
        return request(
            "POST",
            f"/api/sequences/{name}/next",
            params={"count": count},
        )

    def reset(self, seq_id: str) -> dict[str, Any]:
        return dict(request("POST", f"/api/sequences/{seq_id}/reset"))

    def delete(self, seq_id: str) -> None:
        request("DELETE", f"/api/sequences/{seq_id}")


sequences = SequencesNamespace()
