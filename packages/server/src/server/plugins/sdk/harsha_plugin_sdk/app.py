from __future__ import annotations

import asyncio
import contextlib
import hmac
import inspect
import json
import os
import re
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass
from http import HTTPStatus
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlsplit


@dataclass(frozen=True, slots=True)
class PluginActor:
    user_id: str
    email: str
    team_id: str | None
    team_role: str | None
    platform_role: str
    scopes: tuple[str, ...]
    request_id: str


def _get_header(headers: Mapping[str, str], name: str) -> str:
    lower = name.lower()
    for key, value in headers.items():
        if key.lower() == lower:
            return value
    return ""


def verify_worker_request(
    headers: Mapping[str, str],
    *,
    expected_secret: str | None = None,
) -> PluginActor:
    """Verify `X-Harsha-Worker-Secret` and parse host-injected `Actor` headers."""
    secret = (
        expected_secret
        if expected_secret is not None
        else os.environ.get("HARSHA_WORKER_SECRET", "")
    )
    provided = _get_header(headers, "x-harsha-worker-secret")
    if secret and not hmac.compare_digest(provided, secret):
        raise PermissionError("Invalid or missing X-Harsha-Worker-Secret.")
    actor = actor_from_headers(headers)
    if actor is None:
        raise PermissionError("Missing X-Harsha-User-Id context.")
    return actor


def actor_from_headers(headers: Mapping[str, str]) -> PluginActor | None:
    user_id = _get_header(headers, "x-harsha-user-id").strip()
    if not user_id:
        return None
    scopes_raw = _get_header(headers, "x-harsha-scopes").strip()
    scopes = tuple(s for s in scopes_raw.split(",") if s) if scopes_raw else ()
    team_id = _get_header(headers, "x-harsha-team-id").strip() or None
    team_role = _get_header(headers, "x-harsha-team-role").strip() or None
    return PluginActor(
        user_id=user_id,
        email=_get_header(headers, "x-harsha-user-email").strip(),
        team_id=team_id,
        team_role=team_role,
        platform_role=_get_header(headers, "x-harsha-platform-role").strip() or "user",
        scopes=scopes,
        request_id=_get_header(headers, "x-harsha-request-id").strip(),
    )


@dataclass(frozen=True, slots=True)
class PluginRequest:
    method: str
    path: str
    query: dict[str, list[str]]
    headers: dict[str, str]
    body: bytes
    path_params: dict[str, str]
    actor: PluginActor | None

    def json(self) -> Any:
        if not self.body:
            return {}
        return json.loads(self.body.decode("utf-8"))

    def text(self) -> str:
        return self.body.decode("utf-8", errors="replace")

    def query_param(self, key: str, default: str | None = None) -> str | None:
        values = self.query.get(key)
        return values[0] if values else default


@dataclass(frozen=True, slots=True)
class PluginResponse:
    status: int = 200
    body: bytes = b""
    content_type: str = "application/json; charset=utf-8"
    headers: dict[str, str] | None = None

    @classmethod
    def json(cls, data: Any, status: int = 200) -> PluginResponse:
        return cls(
            status=status,
            body=json.dumps(data, ensure_ascii=False).encode("utf-8"),
            content_type="application/json; charset=utf-8",
        )

    @classmethod
    def text(cls, data: str, status: int = 200) -> PluginResponse:
        return cls(
            status=status,
            body=data.encode("utf-8"),
            content_type="text/plain; charset=utf-8",
        )


RouteHandler = Callable[[PluginRequest], Any | Awaitable[Any]]


@dataclass(frozen=True, slots=True)
class _Route:
    method: str
    pattern: re.Pattern[str]
    handler: RouteHandler
    public: bool


def _compile_route_pattern(path: str) -> re.Pattern[str]:
    escaped = []
    pos = 0
    for match in re.finditer(r"\{([a-zA-Z_][a-zA-Z0-9_]*)\}", path):
        escaped.append(re.escape(path[pos : match.start()]))
        escaped.append(f"(?P<{match.group(1)}>[^/]+)")
        pos = match.end()
    escaped.append(re.escape(path[pos:]))
    return re.compile("^" + "".join(escaped) + "$")


class HarshaPluginApp:
    """Zero-dependency async HTTP worker server for Harsha Python plugins."""

    def __init__(self, *, name: str = "harsha-plugin", version: str = "0.1.0") -> None:
        self.name = name
        self.version = version
        self._routes: list[_Route] = []
        self.data_dir = Path(os.environ.get("HARSHA_PLUGIN_DATA_DIR", ".")).resolve()
        self.plugin_dir = Path(os.environ.get("HARSHA_PLUGIN_DIR", ".")).resolve()
        self.plugin_id = os.environ.get("HARSHA_PLUGIN_ID", name)

        @self.get("/health", public=True)
        async def _default_health(_: PluginRequest) -> dict[str, Any]:
            return {
                "status": "ok",
                "pluginId": self.plugin_id,
                "name": self.name,
                "version": self.version,
            }

    def route(
        self, method: str, path: str, *, public: bool = False
    ) -> Callable[[RouteHandler], RouteHandler]:
        pattern = _compile_route_pattern(path)

        def decorator(fn: RouteHandler) -> RouteHandler:
            self._routes.append(
                _Route(
                    method=method.upper(),
                    pattern=pattern,
                    handler=fn,
                    public=public,
                )
            )
            return fn

        return decorator

    def get(
        self, path: str, *, public: bool = False
    ) -> Callable[[RouteHandler], RouteHandler]:
        return self.route("GET", path, public=public)

    def post(
        self, path: str, *, public: bool = False
    ) -> Callable[[RouteHandler], RouteHandler]:
        return self.route("POST", path, public=public)

    def put(
        self, path: str, *, public: bool = False
    ) -> Callable[[RouteHandler], RouteHandler]:
        return self.route("PUT", path, public=public)

    def patch(
        self, path: str, *, public: bool = False
    ) -> Callable[[RouteHandler], RouteHandler]:
        return self.route("PATCH", path, public=public)

    def delete(
        self, path: str, *, public: bool = False
    ) -> Callable[[RouteHandler], RouteHandler]:
        return self.route("DELETE", path, public=public)

    async def dispatch(
        self,
        *,
        method: str,
        raw_target: str,
        headers: dict[str, str],
        body: bytes,
        expected_secret: str | None = None,
    ) -> PluginResponse:
        parsed = urlsplit(raw_target)
        path = parsed.path or "/"
        query = parse_qs(parsed.query, keep_blank_values=True)
        upper_method = method.upper()

        matched: tuple[_Route, dict[str, str]] | None = None
        path_matched_other_method = False
        # Search in reverse so user-registered routes override defaults like /health
        for route in reversed(self._routes):
            m = route.pattern.fullmatch(path)
            if m:
                if route.method == upper_method:
                    matched = (route, m.groupdict())
                    break
                path_matched_other_method = True

        if matched is None:
            if path_matched_other_method:
                return PluginResponse.json(
                    {
                        "error": {
                            "code": "method_not_allowed",
                            "message": f"{upper_method} not allowed on {path}",
                        }
                    },
                    status=405,
                )
            return PluginResponse.json(
                {
                    "error": {
                        "code": "not_found",
                        "message": f"Unknown plugin route: {path}",
                    }
                },
                status=404,
            )

        route, path_params = matched
        actor: PluginActor | None = None
        if not route.public:
            try:
                actor = verify_worker_request(headers, expected_secret=expected_secret)
            except PermissionError as exc:
                return PluginResponse.json(
                    {"error": {"code": "unauthorized", "message": str(exc)}},
                    status=401,
                )

        req = PluginRequest(
            method=upper_method,
            path=path,
            query=query,
            headers=headers,
            body=body,
            path_params=path_params,
            actor=actor,
        )
        try:
            result = route.handler(req)
            if inspect.isawaitable(result):
                result = await result
            if isinstance(result, PluginResponse):
                return result
            if isinstance(result, str):
                return PluginResponse.text(result)
            if isinstance(result, bytes):
                return PluginResponse(
                    status=200,
                    body=result,
                    content_type="application/octet-stream",
                )
            return PluginResponse.json(result)
        except Exception as exc:
            return PluginResponse.json(
                {"error": {"code": "plugin_error", "message": str(exc)}},
                status=500,
            )

    async def _handle_connection(
        self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter
    ) -> None:
        try:
            request_line_raw = await asyncio.wait_for(reader.readline(), timeout=30.0)
            if not request_line_raw:
                return
            parts = request_line_raw.decode("latin1").strip().split(" ")
            if len(parts) < 2:
                return
            method, raw_target = parts[0], parts[1]

            headers: dict[str, str] = {}
            while True:
                line_raw = await asyncio.wait_for(reader.readline(), timeout=30.0)
                if not line_raw or line_raw in (b"\r\n", b"\n"):
                    break
                line = line_raw.decode("latin1").rstrip("\r\n")
                if ":" in line:
                    k, v = line.split(":", 1)
                    headers[k.strip().lower()] = v.strip()

            content_length = 0
            if "content-length" in headers:
                try:
                    content_length = max(0, int(headers["content-length"]))
                except ValueError:
                    content_length = 0
            body = (
                await asyncio.wait_for(reader.readexactly(content_length), timeout=60.0)
                if content_length > 0
                else b""
            )

            resp = await self.dispatch(
                method=method,
                raw_target=raw_target,
                headers=headers,
                body=body,
            )
            try:
                phrase = HTTPStatus(resp.status).phrase
            except ValueError:
                phrase = "OK"
            resp_headers = {
                "Content-Type": resp.content_type,
                "Content-Length": str(len(resp.body)),
                "Connection": "close",
                **(resp.headers or {}),
            }
            head = (
                f"HTTP/1.1 {resp.status} {phrase}\r\n"
                + "".join(f"{k}: {v}\r\n" for k, v in resp_headers.items())
                + "\r\n"
            )
            writer.write(head.encode("latin1") + resp.body)
            await writer.drain()
        except Exception:
            pass
        finally:
            writer.close()
            with contextlib.suppress(Exception):
                await writer.wait_closed()

    async def serve_async(
        self,
        *,
        host: str | None = None,
        port: int | None = None,
    ) -> None:
        bind_host = host or os.environ.get("HARSHA_LISTEN_HOST", "127.0.0.1")
        bind_port = (
            port
            if port is not None
            else int(
                os.environ.get("HARSHA_LISTEN_PORT") or os.environ.get("PORT") or "8000"
            )
        )
        server = await asyncio.start_server(
            self._handle_connection, bind_host, bind_port
        )
        async with server:
            await server.serve_forever()

    def run(self, *, host: str | None = None, port: int | None = None) -> None:
        with contextlib.suppress(KeyboardInterrupt):
            asyncio.run(self.serve_async(host=host, port=port))
