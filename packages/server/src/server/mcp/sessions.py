"""In-memory session store for the MCP Streamable HTTP transport."""

from __future__ import annotations

import secrets
import time
from collections import OrderedDict
from dataclasses import dataclass, field
from typing import Any

from server.auth.actor import Actor
from server.mcp.spec import PROTOCOL_VERSION

DEFAULT_SESSION_TTL_SECONDS = 24 * 60 * 60
DEFAULT_MAX_SESSIONS = 1024


@dataclass
class McpSession:
    session_id: str
    credential_id: str
    user_id: str
    team_id: str | None
    protocol_version: str = PROTOCOL_VERSION
    initialized: bool = False
    created_at: float = field(default_factory=time.monotonic)
    last_seen_at: float = field(default_factory=time.monotonic)
    closed: bool = False

    def touch(self) -> None:
        self.last_seen_at = time.monotonic()


class McpSessionStore:
    """Bounded, credential-bound store of active Streamable HTTP MCP sessions."""

    def __init__(
        self,
        *,
        ttl_seconds: float = DEFAULT_SESSION_TTL_SECONDS,
        max_sessions: int = DEFAULT_MAX_SESSIONS,
    ) -> None:
        self._ttl_seconds = ttl_seconds
        self._max_sessions = max_sessions
        self._sessions: OrderedDict[str, McpSession] = OrderedDict()

    def _prune(self, now: float) -> None:
        expired = [
            sid
            for sid, session in self._sessions.items()
            if session.closed or (now - session.last_seen_at) > self._ttl_seconds
        ]
        for sid in expired:
            del self._sessions[sid]
        while len(self._sessions) >= self._max_sessions:
            _, evicted = self._sessions.popitem(last=False)
            evicted.closed = True

    def create(self, actor: Actor, protocol_version: str) -> McpSession:
        now = time.monotonic()
        self._prune(now)
        # token_urlsafe produces strictly printable ASCII (0x21-0x7E) per MCP spec.
        session_id = secrets.token_urlsafe(32)
        session = McpSession(
            session_id=session_id,
            credential_id=actor.credential_id,
            user_id=actor.user_id,
            team_id=actor.team_id,
            protocol_version=protocol_version,
            created_at=now,
            last_seen_at=now,
        )
        self._sessions[session_id] = session
        return session

    def get(self, session_id: str, actor: Actor) -> McpSession | None:
        session = self._sessions.get(session_id)
        if session is None or session.closed:
            return None
        now = time.monotonic()
        if (now - session.last_seen_at) > self._ttl_seconds:
            session.closed = True
            self._sessions.pop(session_id, None)
            return None
        # Prevent cross-token session hijacking; treat foreign sessions as not found.
        if session.credential_id != actor.credential_id:
            return None
        session.touch()
        self._sessions.move_to_end(session_id)
        return session

    def mark_initialized(self, session_id: str, actor: Actor) -> None:
        session = self.get(session_id, actor)
        if session is not None:
            session.initialized = True

    def close(self, session_id: str, actor: Actor) -> bool:
        session = self._sessions.get(session_id)
        if session is None or session.closed:
            return False
        if session.credential_id != actor.credential_id:
            return False
        session.closed = True
        self._sessions.pop(session_id, None)
        return True

    def clear(self) -> None:
        for session in self._sessions.values():
            session.closed = True
        self._sessions.clear()


_DEFAULT_STORE = McpSessionStore()


def get_session_store(state: Any) -> McpSessionStore:
    store = getattr(state, "mcp_sessions", None)
    if isinstance(store, McpSessionStore):
        return store
    return _DEFAULT_STORE
