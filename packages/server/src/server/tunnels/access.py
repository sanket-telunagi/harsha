import time
from typing import Literal

import apsw
import msgspec

from server.auth.actor import Actor
from server.errors import TesterError
from server.tunnels.repository import (
    ACCESS_RANK,
    Access,
    TargetRow,
    available_access,
    get_target,
    pending_request_for,
    target_credentials,
    team_membership_role,
    team_share,
    user_grant,
)

Consumer = Literal[
    "probe", "database", "http", "mcp", "loadtest", "ssh", "tcp", "download"
]


class Principal(msgspec.Struct, frozen=True, kw_only=True):
    user_id: str
    platform_role: str
    team_id: str | None
    credential: Literal["session", "access_token"]
    credential_id: str
    scopes: frozenset[str]

    @classmethod
    def from_actor(cls, actor: Actor) -> "Principal":
        return cls(
            user_id=actor.user_id,
            platform_role=actor.platform_role,
            team_id=actor.team_id,
            credential=actor.credential,
            credential_id=actor.credential_id,
            scopes=actor.scopes,
        )


def now_ms() -> int:
    return int(time.time() * 1000)


def is_manager(
    conn: apsw.Connection, user_id: str, platform_role: str, owner_team_id: str | None
) -> bool:
    if platform_role == "admin":
        return True
    if owner_team_id is None:
        return False
    return team_membership_role(conn, user_id, owner_team_id) == "owner"


def can_request(conn: apsw.Connection, user_id: str, target: TargetRow) -> bool:
    if not target.usable:
        return False
    if target.request_policy == "everyone":
        return True
    if target.request_policy == "team" and target.owner_team_id is not None:
        return team_membership_role(conn, user_id, target.owner_team_id) is not None
    return False


def effective_access(
    conn: apsw.Connection, principal: Principal, target: TargetRow, now: int
) -> tuple[Access | None, int | None]:
    """The highest access the principal holds, and when the source expires."""
    best: Access | None = None
    expires_at: int | None = None

    def consider(level: str, expiry: int | None) -> None:
        nonlocal best, expires_at
        if level == "none":
            return
        if best is None or ACCESS_RANK[level] > ACCESS_RANK[best]:
            best = "write" if level == "write" else "read"
            expires_at = expiry

    if is_manager(
        conn, principal.user_id, principal.platform_role, target.owner_team_id
    ):
        consider("write", None)
    grant = user_grant(conn, target.id, principal.user_id, now)
    if grant is not None:
        consider(*grant)
    if principal.team_id is not None:
        member = team_membership_role(conn, principal.user_id, principal.team_id)
        if member is not None:
            share = team_share(conn, target.id, principal.team_id, now)
            if share is not None:
                consider(*share)
            if principal.team_id == target.owner_team_id:
                consider(target.auto_access, None)
    return best, expires_at


def consumer_scopes(consumer: Consumer, protocol: str, access: Access) -> set[str]:
    scopes = {"tunnel.use"}
    if consumer == "database":
        scopes.add("database.write" if access == "write" else "database.query")
    elif consumer == "http":
        scopes.add("http.request")
    return scopes


def has_consumer_scopes(
    scopes: frozenset[str], consumer: Consumer, protocol: str, access: Access
) -> bool:
    required = consumer_scopes(consumer, protocol, access)
    if consumer == "database" and access == "read" and "database.write" in scopes:
        required.discard("database.query")
        required.add("database.write")
    return required <= scopes


def target_levels(conn: apsw.Connection, target: TargetRow) -> list[Access]:
    return available_access(target.protocol, set(target_credentials(conn, target.id)))


def authorize_use(
    conn: apsw.Connection,
    principal: Principal,
    target_id: str,
    access: Access,
    consumer: Consumer,
) -> TargetRow:
    target = get_target(conn, target_id)
    if principal.credential == "access_token" and not has_consumer_scopes(
        principal.scopes, consumer, target.protocol if target else "", access
    ):
        raise TesterError("auth.forbidden", "Required scope is missing.", 403)
    now = now_ms()
    if target is None:
        raise TesterError("tunnel.not_found", "Target not found.", 404)
    level, _expires = effective_access(conn, principal, target, now)
    if level is None:
        if principal.credential == "session" and can_request(
            conn, principal.user_id, target
        ):
            pending = pending_request_for(conn, target.id, principal.user_id, now)
            fields = {"requestable": "true"}
            if pending is not None:
                fields["pendingRequestId"] = pending["id"]
            raise TesterError(
                "tunnel.access_required",
                "Request access to this target before using it.",
                403,
                fields,
            )
        if principal.credential == "access_token" and can_request(
            conn, principal.user_id, target
        ):
            raise TesterError(
                "tunnel.access_required",
                "This target needs access. Request it in Tester from a browser.",
                403,
            )
        raise TesterError("tunnel.not_found", "Target not found.", 404)
    if not target.usable:
        raise TesterError("tunnel.disabled", "This target is disabled.", 409)
    if ACCESS_RANK[access] > ACCESS_RANK[level]:
        raise TesterError(
            "tunnel.access_insufficient",
            f"Your access to this target is {level}.",
            403,
        )
    if access not in target_levels(conn, target):
        raise TesterError(
            "tunnel.access_unavailable",
            f"This target has no {access} credential configured.",
            409,
        )
    return target
