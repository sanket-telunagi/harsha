from typing import Literal

import msgspec


class Actor(msgspec.Struct, frozen=True):
    user_id: str
    email: str
    full_name: str
    platform_role: Literal["admin", "member"]
    team_id: str | None
    team_role: Literal["owner", "editor", "member"] | None
    credential: Literal["session", "access_token"]
    credential_id: str
    scopes: frozenset[str]


class PendingSession(msgspec.Struct, frozen=True):
    session_id: str
    stage: Literal["setup", "mfa"]
    user_id: str | None
    team_id: str | None
    mfa_failures: int
