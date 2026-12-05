from typing import Literal

import msgspec

from server.auth.actor import Actor
from server.errors import TesterError


class ResourceGrant(msgspec.Struct, frozen=True):
    """A future shared resource. Ownership and shares are the only grants."""

    resource_id: str
    team_id: str
    owner_user_id: str
    shared_user_ids: frozenset[str] = frozenset()
    permission: Literal["read", "write"] = "read"


def require_scope(actor: Actor, scope: str) -> None:
    if scope not in actor.scopes:
        raise TesterError("auth.forbidden", "Required scope is missing.", 403)


def can_read_resource(actor: Actor, grant: ResourceGrant) -> bool:
    """True only for the token's team, and only for the owner or a named share."""
    if actor.team_id is None or grant.team_id != actor.team_id:
        return False
    if grant.owner_user_id == actor.user_id:
        return True
    return actor.user_id in grant.shared_user_ids


Visibility = Literal["private", "team", "public"]
TeamAccess = Literal["none", "read", "write"]


def resolve_visibility(
    actor: Actor,
    visibility: str | None,
    team_access: str | None,
) -> tuple[Visibility, str | None, TeamAccess]:
    """Validate and normalize visibility + team_access against the caller's team."""
    raw_vis = visibility or "private"
    if raw_vis not in ("private", "team", "public"):
        raise TesterError(
            "authz.invalid_visibility",
            "Visibility must be 'private', 'team', or 'public'.",
            400,
        )
    vis: Visibility = raw_vis
    if vis == "team":
        if not actor.team_id:
            raise TesterError(
                "authz.team_required",
                "Cannot set team visibility without an active team.",
                400,
            )
        raw_access = team_access or "read"
        if raw_access not in ("none", "read", "write"):
            raise TesterError(
                "authz.invalid_team_access",
                "team_access must be 'none', 'read', or 'write'.",
                400,
            )
        access: TeamAccess = raw_access
        return vis, actor.team_id, access
    return vis, None, "none"


def can_read_shared(
    actor: Actor,
    owner_user_id: str,
    visibility: str,
    team_id: str | None,
    team_access: str,
) -> bool:
    if owner_user_id == actor.user_id:
        return True
    if visibility == "public":
        return True
    return (
        visibility == "team"
        and actor.team_id is not None
        and team_id == actor.team_id
        and team_access in ("read", "write")
    )


def can_write_shared(
    actor: Actor,
    owner_user_id: str,
    visibility: str,
    team_id: str | None,
    team_access: str,
) -> bool:
    if owner_user_id == actor.user_id:
        return True
    return (
        visibility == "team"
        and actor.team_id is not None
        and team_id == actor.team_id
        and team_access == "write"
    )


def can_admin_shared(
    actor: Actor, owner_user_id: str, visibility: str, team_id: str | None
) -> bool:
    if owner_user_id == actor.user_id:
        return True
    return (
        visibility == "team"
        and actor.team_id is not None
        and team_id == actor.team_id
        and actor.team_role == "owner"
    )
