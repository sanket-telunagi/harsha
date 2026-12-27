from typing import Any, cast
from urllib.parse import urlsplit

from litestar.connection import ASGIConnection
from litestar.handlers.base import BaseRouteHandler
from litestar.types import HTTPScope

from server.auth.actor import Actor, PendingSession
from server.config import Settings
from server.errors import TesterError


def _request_actor(
    connection: ASGIConnection[Any, Any, Any, Any],
) -> Actor | PendingSession | None:
    return connection.scope["state"].get("actor")


def _normalize_authority(host: str, scheme: str) -> str:
    cleaned = host.strip().lower()
    if not cleaned:
        return ""
    parsed = urlsplit(f"{scheme}://{cleaned}")
    hostname = parsed.hostname or ""
    if not hostname:
        return ""
    port = parsed.port
    host_part = f"[{hostname}]" if ":" in hostname else hostname
    if (
        port is None
        or (scheme == "http" and port == 80)
        or (scheme == "https" and port == 443)
    ):
        return host_part
    return f"{host_part}:{port}"


def _normalize_origin(origin: str | None) -> str:
    if not origin:
        return ""
    cleaned = origin.strip()
    if not cleaned or cleaned.lower() == "null":
        return ""
    parsed = urlsplit(cleaned)
    scheme = parsed.scheme.lower()
    if scheme not in ("http", "https") or not parsed.hostname:
        return ""
    authority = _normalize_authority(parsed.netloc, scheme)
    if not authority:
        return ""
    return f"{scheme}://{authority}"


def is_origin_allowed(
    origin: str | None,
    settings: Settings,
    *,
    host: str | None = None,
) -> bool:
    norm_origin = _normalize_origin(origin)
    if not norm_origin:
        return False
    if norm_origin == _normalize_origin(settings.origin):
        return True
    if any(norm_origin == _normalize_origin(o) for o in settings.allowed_origins):
        return True

    parsed = urlsplit(norm_origin)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return False

    # Same-origin request: browser Origin authority matches the request Host header.
    if host:
        origin_authority = _normalize_authority(parsed.netloc, parsed.scheme)
        request_authority = _normalize_authority(host, parsed.scheme)
        if origin_authority and origin_authority == request_authority:
            return True

    return bool(
        settings.dev_mode and parsed.hostname in ("127.0.0.1", "localhost", "::1")
    )


def web_client_guard(
    connection: ASGIConnection[Any, Any, Any, Any], _: BaseRouteHandler
) -> None:
    auth_header = connection.headers.get("authorization")
    if auth_header and auth_header.strip().lower().startswith("bearer "):
        return

    method = cast(HTTPScope, connection.scope)["method"]
    if method in ("POST", "PUT", "PATCH", "DELETE"):
        if connection.headers.get("x-tester-client") != "web":
            raise TesterError("auth.forbidden", "Missing web client header.", 403)

        content_type = connection.headers.get("content-type", "")
        media_type = content_type.partition(";")[0].strip().lower()
        if media_type != "application/json":
            raise TesterError(
                "auth.invalid_request",
                "Requests must use application/json.",
                415,
            )

        settings: Settings = connection.app.state.settings
        origin = connection.headers.get("origin")
        host = connection.headers.get("host")
        if not is_origin_allowed(origin, settings, host=host):
            if not origin:
                msg = "Missing request Origin header."
            else:
                msg = (
                    f"Request origin '{origin}' is not allowed. "
                    f"Add it to allowed_origins in tester.toml or open {settings.origin}."
                )
            raise TesterError("auth.forbidden", msg, 403)


def dev_mode_guard(
    connection: ASGIConnection[Any, Any, Any, Any], _: BaseRouteHandler
) -> None:
    settings: Settings = connection.app.state.settings
    if not settings.dev_mode:
        raise TesterError(
            "auth.forbidden",
            "This endpoint is available only in development mode.",
            403,
        )


def loopback_guard(
    connection: ASGIConnection[Any, Any, Any, Any], _: BaseRouteHandler
) -> None:
    if connection.headers.get("x-forwarded-for") or connection.headers.get("forwarded"):
        raise TesterError(
            "setup.loopback_only",
            "Forwarded requests are not allowed on loopback endpoints.",
            403,
        )

    client_host = connection.client[0] if connection.client else ""
    if client_host not in (
        "127.0.0.1",
        "::1",
        "::ffff:127.0.0.1",
        "localhost",
        "testclient",
    ):
        raise TesterError(
            "setup.loopback_only",
            "Setup is allowed only from loopback (127.0.0.1 / localhost). "
            "On a remote server, open /setup on the server itself or use an SSH tunnel "
            "(ssh -L <port>:127.0.0.1:<port> user@server).",
            403,
        )

    host = connection.headers.get("host", "")
    hostname = urlsplit(f"//{host}").hostname
    if hostname not in ("127.0.0.1", "::1", "localhost", "testserver.local"):
        raise TesterError(
            "setup.loopback_only",
            f"Setup requires a loopback Host header (got '{host}'). "
            "Open http://127.0.0.1:<port>/setup or http://localhost:<port>/setup "
            "on the server (or via an SSH tunnel).",
            403,
        )


def require_actor(
    connection: ASGIConnection[Any, Any, Any, Any], _: BaseRouteHandler
) -> None:
    actor = _request_actor(connection)
    if not isinstance(actor, Actor):
        raise TesterError("auth.unauthenticated", "Authentication required.", 401)


def require_team_context(
    connection: ASGIConnection[Any, Any, Any, Any], _: BaseRouteHandler
) -> None:
    actor = _request_actor(connection)
    if not isinstance(actor, Actor):
        raise TesterError("auth.unauthenticated", "Authentication required.", 401)
    if actor.team_id is None:
        raise TesterError(
            "auth.no_team",
            "Select a team before continuing.",
            409,
        )


def require_platform_admin(
    connection: ASGIConnection[Any, Any, Any, Any], _: BaseRouteHandler
) -> None:
    actor = _request_actor(connection)
    if not isinstance(actor, Actor):
        raise TesterError("auth.unauthenticated", "Authentication required.", 401)
    if actor.platform_role != "admin":
        raise TesterError(
            "auth.forbidden",
            "Platform administrator access is required.",
            403,
        )


def require_team_owner(
    connection: ASGIConnection[Any, Any, Any, Any], _: BaseRouteHandler
) -> None:
    actor = _request_actor(connection)
    if not isinstance(actor, Actor):
        raise TesterError("auth.unauthenticated", "Authentication required.", 401)
    if actor.team_role != "owner":
        raise TesterError("auth.forbidden", "Team owner role is required.", 403)


def require_team_editor_or_above(
    connection: ASGIConnection[Any, Any, Any, Any], _: BaseRouteHandler
) -> None:
    actor = _request_actor(connection)
    if not isinstance(actor, Actor):
        raise TesterError("auth.unauthenticated", "Authentication required.", 401)
    if actor.team_role not in ("owner", "editor"):
        raise TesterError(
            "auth.forbidden", "Team editor or owner role is required.", 403
        )


def require_session_actor(
    connection: ASGIConnection[Any, Any, Any, Any], _: BaseRouteHandler
) -> None:
    actor = _request_actor(connection)
    if not isinstance(actor, Actor):
        raise TesterError("auth.unauthenticated", "Authentication required.", 401)
    if actor.credential != "session":
        raise TesterError(
            "auth.forbidden",
            "A browser session is required for token management.",
            403,
        )


def require_scope(scope: str):
    def guard(
        connection: ASGIConnection[Any, Any, Any, Any], _: BaseRouteHandler
    ) -> None:
        actor = _request_actor(connection)
        if not isinstance(actor, Actor):
            raise TesterError("auth.unauthenticated", "Authentication required.", 401)
        if scope not in actor.scopes:
            raise TesterError("auth.forbidden", "Required scope is missing.", 403)

    return guard


def require_token_scope(*scopes: str):
    """Allow full browser sessions; require all listed scopes for token credentials."""
    needed = frozenset(scopes)

    def guard(
        connection: ASGIConnection[Any, Any, Any, Any], _: BaseRouteHandler
    ) -> None:
        actor = _request_actor(connection)
        if not isinstance(actor, Actor):
            raise TesterError("auth.unauthenticated", "Authentication required.", 401)
        if actor.credential == "session":
            return
        if "*" in actor.scopes:
            return
        missing = needed - actor.scopes
        if missing:
            raise TesterError(
                "auth.forbidden",
                f"Required token scope missing: {', '.join(sorted(missing))}.",
                403,
            )

    return guard


def require_session_stage(expected_stage: str):
    def guard(
        connection: ASGIConnection[Any, Any, Any, Any], _: BaseRouteHandler
    ) -> None:
        pending = _request_actor(connection)
        if expected_stage == "full":
            if not isinstance(pending, Actor):
                raise TesterError(
                    "auth.wrong_stage", f"Requires stage {expected_stage}.", 409
                )
        elif isinstance(pending, PendingSession):
            if pending.stage != expected_stage:
                raise TesterError(
                    "auth.wrong_stage", f"Requires stage {expected_stage}.", 409
                )
        else:
            raise TesterError(
                "auth.wrong_stage", f"Requires stage {expected_stage}.", 409
            )

    return guard
