import base64
import binascii
import contextlib
import email.utils
import http
import ipaddress
import logging
import re
import ssl
import time
import zlib
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any
from urllib.parse import urljoin, urlsplit, urlunsplit

import apsw
import httpcore
import msgspec

from server.auth.actor import Actor
from server.auth.repository import get_platform_settings_from_db
from server.auth.throttle import record_audit
from server.config import Settings
from server.connections.transport import TunnelConnectError, TunnelNetworkBackend
from server.database.connection import open_connection
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.paths import get_db_path
from server.proxy.schemas import (
    ExchangeRecord,
    ProxyHeader,
    ProxyPolicyResponse,
    ProxyRequest,
    ProxyResponse,
)
from server.proxy.transport import (
    EgressBlockedError,
    EgressPolicy,
    GuardedNetworkBackend,
    Resolver,
    blocked,
    resolve_host,
)
from server.tunnels.access import Principal
from server.tunnels.egress import is_blocked_name, is_loopback_name, normalize_host
from server.tunnels.leases import TunnelManager

logger = logging.getLogger(__name__)

HistoryRecorder = Callable[[Actor, ExchangeRecord], Awaitable[str | None]]
ManagerGetter = Callable[[], TunnelManager | None]

PRIVATE_NETWORKS_SETTING = "allow_api_proxy_private_networks"
METHODS = frozenset({"GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"})
MAX_URL_CHARS = 8192
MAX_HEADERS = 100
MAX_HEADER_BYTES = 64 * 1024
MAX_REQUEST_BYTES = 8 * 1024 * 1024
MAX_RESPONSE_BYTES = 10 * 1024 * 1024
MAX_TIMEOUT_SECONDS = 120
MAX_REDIRECTS = 10
MAX_PER_USER = 50
MAX_IN_FLIGHT = 256
CONNECT_TIMEOUT_SECONDS = 10.0
KEEPALIVE_SECONDS = 30.0
USER_AGENT = "Tester-API-Client"
ACCEPT_ENCODING = "gzip, deflate"

# Request headers the proxy owns, mirroring the headers a browser won't let a page set.
_DROPPED_REQUEST = frozenset(
    {
        "accept-encoding",
        "connection",
        "content-length",
        "expect",
        "host",
        "keep-alive",
        "proxy-authorization",
        "proxy-connection",
        "te",
        "trailer",
        "transfer-encoding",
        "upgrade",
    }
)
_DROPPED_RESPONSE = frozenset(
    {
        "connection",
        "content-length",
        "keep-alive",
        "transfer-encoding",
        "trailer",
        "upgrade",
    }
)
_CROSS_ORIGIN_DROPPED = frozenset(
    {
        "authorization",
        "cookie",
        "proxy-authorization",
        "x-api-key",
        "api-key",
        "x-auth-token",
        "x-access-token",
    }
)
_REDIRECTS = frozenset({301, 302, 303, 307, 308})
_TOKEN = re.compile(r"^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,256}$")
_HOST_LABEL = re.compile(r"^[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?$")
_NUMERIC_LABEL = re.compile(r"^(0x[0-9a-f]*|[0-9]+)$")


class _TooLargeError(Exception):
    pass


def _invalid(message: str, field_name: str) -> TesterError:
    return TesterError("proxy.invalid_request", message, 400, {field_name: message})


class _Target:
    __slots__ = ("host", "origin", "port", "scheme", "url")

    def __init__(self, url: str, scheme: str, host: str, port: int) -> None:
        self.url = url
        self.scheme = scheme
        self.host = host
        self.port = port
        self.origin = (scheme, host, port)


def _host(raw: str | None) -> str:
    host = normalize_host(raw or "")
    if not host:
        raise _invalid("Enter a URL with a host name.", "url")
    try:
        return str(ipaddress.ip_address(host.split("%", 1)[0]))
    except ValueError:
        pass
    try:
        host = host.encode("idna").decode("ascii")
    except UnicodeError as exc:
        raise _invalid("The host name is not valid.", "url") from exc
    bare = host.rstrip(".")
    if len(bare) > 253 or not all(_HOST_LABEL.match(part) for part in bare.split(".")):
        raise _invalid("The host name is not valid.", "url")
    if _NUMERIC_LABEL.match(bare.rsplit(".", 1)[-1]):
        raise _invalid("Write IP addresses in dotted decimal form.", "url")
    return bare


def parse_target(raw: str) -> _Target:
    text = raw.strip()
    if not text or len(text) > MAX_URL_CHARS:
        raise _invalid(f"Enter a URL of at most {MAX_URL_CHARS} characters.", "url")
    if any(ord(char) < 33 or ord(char) == 127 for char in text):
        raise _invalid("The URL contains spaces or control characters.", "url")
    try:
        parts = urlsplit(text)
        port = parts.port
    except ValueError as exc:
        raise _invalid("Enter a valid URL.", "url") from exc
    scheme = parts.scheme.lower()
    if scheme not in ("http", "https"):
        raise TesterError(
            "proxy.invalid_scheme", "Only http and https URLs are supported.", 400
        )
    if parts.username is not None or parts.password is not None:
        raise _invalid(
            "Put credentials in an Authorization header, not in the URL.", "url"
        )
    host = _host(parts.hostname)
    port = port or (443 if scheme == "https" else 80)
    netloc = f"[{host}]" if ":" in host else host
    if (scheme, port) not in (("http", 80), ("https", 443)):
        netloc = f"{netloc}:{port}"
    url = urlunsplit((scheme, netloc, parts.path or "/", parts.query, ""))
    return _Target(url, scheme, host, port)


def _origin_text(scheme: str, host: str, port: int) -> str:
    netloc = f"[{host}]" if ":" in host else host
    if (scheme, port) not in (("http", 80), ("https", 443)):
        netloc = f"{netloc}:{port}"
    return f"{scheme}://{netloc}"


def origin_of(raw: str) -> str:
    """Canonical scheme://host[:port] for a URL, dropping any path."""
    return _origin_text(*parse_target(raw).origin)


def _check_target(target: _Target, policy: EgressPolicy) -> None:
    try:
        ipaddress.ip_address(target.host)
        literal = True
    except ValueError:
        literal = False
    if literal:
        reason = policy.denial(target.host)
        if reason is not None:
            raise blocked(target.host, reason)
        return
    if is_blocked_name(target.host):
        raise TesterError(
            "proxy.target_blocked", "Cloud metadata endpoints are not reachable.", 403
        )
    if is_loopback_name(target.host) and not policy.allow_loopback:
        raise blocked(target.host, "a loopback address")


def _method(raw: str) -> str:
    method = raw.strip().upper()
    if method not in METHODS:
        raise _invalid(f"Use one of {', '.join(sorted(METHODS))}.", "method")
    return method


def _headers(items: list[ProxyHeader]) -> list[tuple[bytes, bytes]]:
    if len(items) > MAX_HEADERS:
        raise _invalid(f"Send at most {MAX_HEADERS} headers.", "headers")
    result: list[tuple[bytes, bytes]] = []
    total = 0
    for item in items:
        name = item.name.strip()
        if not _TOKEN.match(name):
            raise _invalid(f"Header name {name[:40]!r} is not valid.", "headers")
        if any(char in item.value for char in "\r\n\0"):
            raise _invalid(f"Header {name} contains a line break.", "headers")
        if name.lower() in _DROPPED_REQUEST:
            continue
        try:
            value = item.value.strip().encode("latin-1")
        except UnicodeEncodeError as exc:
            raise _invalid(
                f"Header {name} has characters HTTP headers can't carry.", "headers"
            ) from exc
        total += len(name) + len(value)
        if total > MAX_HEADER_BYTES:
            raise _invalid("Headers are larger than 64 KB.", "headers")
        result.append((name.encode("ascii"), value))
    names = {name.lower() for name, _ in result}
    if b"user-agent" not in names:
        result.append((b"User-Agent", USER_AGENT.encode()))
    result.append((b"Accept-Encoding", ACCEPT_ENCODING.encode()))
    return result


def _body(raw: str | None, method: str) -> bytes | None:
    if raw is None or raw == "":
        return None
    if method == "HEAD":
        raise _invalid("HEAD requests can't carry a body.", "bodyBase64")
    if len(raw) > (MAX_REQUEST_BYTES // 3 + 1) * 4:
        raise _invalid("The request body is larger than 8 MB.", "bodyBase64")
    try:
        return base64.b64decode(raw, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise _invalid("The request body is not valid base64.", "bodyBase64") from exc


def _decode(body: bytes, encodings: list[str]) -> tuple[bytes, bool]:
    """Undo gzip/deflate the way a browser would, refusing decompression bombs."""
    data = body
    for encoding in reversed(encodings):
        if encoding in ("identity", ""):
            continue
        if encoding in ("gzip", "x-gzip"):
            decoder = zlib.decompressobj(16 + zlib.MAX_WBITS)
        elif encoding == "deflate":
            decoder = zlib.decompressobj(
                zlib.MAX_WBITS if data[:1] == b"\x78" else -zlib.MAX_WBITS
            )
        else:
            return data, False
        try:
            out = decoder.decompress(data, MAX_RESPONSE_BYTES + 1)
        except zlib.error as exc:
            raise TesterError(
                "proxy.bad_response",
                f"The target sent a corrupt {encoding} body.",
                502,
            ) from exc
        if len(out) > MAX_RESPONSE_BYTES or decoder.unconsumed_tail:
            raise _TooLargeError
        data = out
    return data, True


def _response_headers(
    raw: list[tuple[bytes, bytes]], decoded: bool
) -> list[ProxyHeader]:
    headers: list[ProxyHeader] = []
    for name_raw, value_raw in raw:
        name = name_raw.decode("latin-1")
        lower = name.lower()
        if lower in _DROPPED_RESPONSE or (decoded and lower == "content-encoding"):
            continue
        headers.append(ProxyHeader(name=name, value=value_raw.decode("latin-1")))
    return headers


def _header(raw: list[tuple[bytes, bytes]], name: bytes) -> str | None:
    for key, value in raw:
        if key.lower() == name:
            return value.decode("latin-1")
    return None


@dataclass(frozen=True)
class _RedirectCookie:
    name: str
    value: str
    domain: str
    path: str
    host_only: bool
    secure: bool


def _is_ip_literal(host: str) -> bool:
    try:
        ipaddress.ip_address(host)
        return True
    except ValueError:
        return False


def _default_cookie_path(request_path: str) -> str:
    if not request_path or not request_path.startswith("/"):
        return "/"
    if request_path == "/":
        return "/"
    idx = request_path.rfind("/")
    return request_path[:idx] if idx > 0 else "/"


def _domain_matches(host: str, domain: str, host_only: bool) -> bool:
    host_l = host.lower()
    domain_l = domain.lower()
    if host_l == domain_l:
        return True
    if host_only or _is_ip_literal(host_l):
        return False
    return host_l.endswith(f".{domain_l}")


def _path_matches(req_path: str, cookie_path: str) -> bool:
    if req_path == cookie_path:
        return True
    if req_path.startswith(cookie_path):
        if cookie_path.endswith("/"):
            return True
        return req_path[len(cookie_path) : len(cookie_path) + 1] == "/"
    return False


def _update_redirect_cookies(
    jar: dict[tuple[str, str, str], _RedirectCookie],
    deleted: set[tuple[str, str, str]],
    target: _Target,
    raw_headers: list[tuple[bytes, bytes]],
) -> list[tuple[bytes, bytes]]:
    preserved: list[tuple[bytes, bytes]] = []
    req_path = urlsplit(target.url).path or "/"
    now_ts = time.time()
    for name_raw, value_raw in raw_headers:
        if name_raw.lower() != b"set-cookie":
            continue
        preserved.append((name_raw, value_raw))
        raw = value_raw.decode("latin-1")
        parts = [part.strip() for part in raw.split(";")]
        if not parts or "=" not in parts[0]:
            continue
        cookie_name, cookie_val = parts[0].split("=", 1)
        cookie_name = cookie_name.strip()
        cookie_val = cookie_val.strip()
        if not cookie_name:
            continue
        domain = target.host.lower()
        host_only = True
        path = _default_cookie_path(req_path)
        secure = False
        expired = False
        has_max_age = False
        for attr in parts[1:]:
            if not attr:
                continue
            if "=" in attr:
                ak, av = attr.split("=", 1)
                ak_l = ak.strip().lower()
                av_s = av.strip()
                if ak_l == "domain" and av_s:
                    cand = av_s.lstrip(".").lower()
                    if "." not in cand or not _domain_matches(
                        target.host, cand, host_only=False
                    ):
                        domain = ""
                        break
                    domain = cand
                    host_only = False
                elif ak_l == "path" and av_s.startswith("/"):
                    path = av_s
                elif ak_l == "max-age":
                    with contextlib.suppress(ValueError):
                        has_max_age = True
                        if int(av_s) <= 0:
                            expired = True
                elif ak_l == "expires" and not has_max_age:
                    with contextlib.suppress(TypeError, ValueError):
                        dt = email.utils.parsedate_to_datetime(av_s)
                        if dt.tzinfo is None:
                            dt = dt.replace(tzinfo=email.utils.datetime.timezone.utc)
                        if dt.timestamp() <= now_ts:
                            expired = True
            elif attr.lower() == "secure":
                secure = True
        if not domain:
            continue
        key = (domain, path, cookie_name)
        if expired:
            jar.pop(key, None)
            deleted.add(key)
        else:
            deleted.discard(key)
            jar[key] = _RedirectCookie(
                name=cookie_name,
                value=cookie_val,
                domain=domain,
                path=path,
                host_only=host_only,
                secure=secure,
            )
    return preserved


def _apply_redirect_cookies(
    headers: list[tuple[bytes, bytes]],
    jar: dict[tuple[str, str, str], _RedirectCookie],
    deleted: set[tuple[str, str, str]],
    target: _Target,
) -> list[tuple[bytes, bytes]]:
    if not jar and not deleted:
        return headers
    req_path = urlsplit(target.url).path or "/"
    is_https = target.scheme == "https"
    removed_names = {
        name
        for domain, path, name in deleted
        if _domain_matches(target.host, domain, host_only=False)
        and _path_matches(req_path, path)
    }
    matching = [
        cookie
        for cookie in jar.values()
        if _domain_matches(target.host, cookie.domain, cookie.host_only)
        and _path_matches(req_path, cookie.path)
        and (not cookie.secure or is_https)
    ]
    if not matching and not removed_names:
        return headers

    merged: dict[str, str] = {}
    passthrough: list[tuple[bytes, bytes]] = []
    for k, v in headers:
        if k.lower() == b"cookie":
            for part in v.decode("latin-1").split(";"):
                if "=" in part:
                    cn, cv = part.split("=", 1)
                    cn_s = cn.strip()
                    if cn_s and cn_s not in removed_names:
                        merged[cn_s] = cv.strip()
        else:
            passthrough.append((k, v))

    # More specific paths first per RFC 6265, with matching jar cookies overriding prior Cookie header.
    matching.sort(key=lambda c: len(c.path))
    for cookie in matching:
        merged[cookie.name] = cookie.value

    if merged:
        cookie_header = "; ".join(f"{k}={v}" for k, v in merged.items())
        passthrough.append((b"Cookie", cookie_header.encode("latin-1")))
    return passthrough


def _ssl_context(verify: bool) -> ssl.SSLContext:
    context = ssl.create_default_context()
    if not verify:
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE
    return context


class ProxyService:
    def __init__(
        self,
        writer: DatabaseWriter,
        settings: Settings,
        resolver: Resolver = resolve_host,
        tunnels: ManagerGetter = lambda: None,
        recorder: HistoryRecorder | None = None,
    ) -> None:
        self.writer = writer
        self.settings = settings
        self.recorder = recorder
        self._resolver = resolver
        self._tunnels = tunnels
        self._pools: dict[tuple[bool, EgressPolicy], httpcore.AsyncConnectionPool] = {}
        self._per_user: dict[str, int] = {}
        self._in_flight = 0

    async def close(self) -> None:
        pools = list(self._pools.values())
        self._pools.clear()
        for pool in pools:
            with contextlib.suppress(Exception):
                await pool.aclose()

    def policy(self) -> EgressPolicy:
        if self.settings.dev_mode:
            return EgressPolicy(allow_private=True, allow_loopback=True)
        conn = open_connection(get_db_path())
        try:
            raw = get_platform_settings_from_db(conn)
        finally:
            conn.close()
        allow_private = raw.get(PRIVATE_NETWORKS_SETTING, "false").lower() == "true"
        return EgressPolicy(allow_private=allow_private, allow_loopback=False)

    def describe(self) -> ProxyPolicyResponse:
        policy = self.policy()
        return ProxyPolicyResponse(
            allow_private_networks=policy.allow_private,
            allow_loopback=policy.allow_loopback,
            max_request_bytes=MAX_REQUEST_BYTES,
            max_response_bytes=MAX_RESPONSE_BYTES,
            max_timeout_seconds=MAX_TIMEOUT_SECONDS,
        )

    def _pool(self, verify: bool, policy: EgressPolicy) -> httpcore.AsyncConnectionPool:
        key = (verify, policy)
        pool = self._pools.get(key)
        if pool is None:
            pool = httpcore.AsyncConnectionPool(
                ssl_context=_ssl_context(verify),
                max_connections=MAX_IN_FLIGHT,
                max_keepalive_connections=16,
                keepalive_expiry=KEEPALIVE_SECONDS,
                network_backend=GuardedNetworkBackend(policy, self._resolver),
            )
            self._pools[key] = pool
        return pool

    @contextlib.contextmanager
    def _slot(self, actor: Actor) -> Any:
        active = self._per_user.get(actor.user_id, 0)
        if active >= MAX_PER_USER or self._in_flight >= MAX_IN_FLIGHT:
            raise TesterError(
                "proxy.busy",
                "Too many requests are in flight. Wait for one to finish.",
                429,
            )
        self._per_user[actor.user_id] = active + 1
        self._in_flight += 1
        try:
            yield
        finally:
            self._in_flight -= 1
            left = self._per_user.get(actor.user_id, 1) - 1
            if left > 0:
                self._per_user[actor.user_id] = left
            else:
                self._per_user.pop(actor.user_id, None)

    async def relay(
        self, actor: Actor, data: ProxyRequest, request_id: str
    ) -> ProxyResponse:
        method = _method(data.method)
        target = parse_target(data.url)
        headers = _headers(data.headers)
        body = _body(data.body_base64, method)
        if not 1 <= data.timeout_seconds <= MAX_TIMEOUT_SECONDS:
            raise _invalid(
                f"Use a timeout between 1 and {MAX_TIMEOUT_SECONDS} seconds.",
                "timeoutSeconds",
            )
        tunnel_target_id = (data.tunnel_target_id or "").strip() or None
        tunnel_id = (data.tunnel_id or "").strip() or None
        if tunnel_target_id and tunnel_target_id.startswith("tunnel:"):
            tunnel_id = tunnel_target_id.split("tunnel:", 1)[1].strip()
            tunnel_target_id = None
        if tunnel_id and tunnel_id.startswith("tunnel:"):
            tunnel_id = tunnel_id.split("tunnel:", 1)[1].strip()

        started = time.perf_counter()
        details: dict[str, Any] = {
            "method": method,
            "scheme": target.scheme,
            "host": target.host,
            "port": target.port,
            "requestBytes": len(body or b""),
            "tlsVerify": data.tls_verify,
            "tunnelTargetId": tunnel_target_id,
            "tunnelId": tunnel_id,
        }
        result: ProxyResponse | None = None
        error: TesterError | None = None
        try:
            with self._slot(actor):
                if tunnel_id is not None or tunnel_target_id is not None:
                    result = await self._via_tunnel(
                        actor,
                        tunnel_target_id,
                        tunnel_id,
                        target,
                        method,
                        headers,
                        body,
                        data,
                        details,
                        request_id,
                    )
                else:
                    policy = self.policy()
                    _check_target(target, policy)
                    result = await self._exchange(
                        self._pool(data.tls_verify, policy),
                        target,
                        method,
                        headers,
                        body,
                        data,
                        details,
                        policy=policy,
                    )
        except TesterError as exc:
            error = exc
            details["code"] = exc.code
        except BaseException:
            details["code"] = "server.internal_error"
            details["durationMs"] = int((time.perf_counter() - started) * 1000)
            await self._audit(actor, "error", request_id, details)
            raise
        duration_ms = int((time.perf_counter() - started) * 1000)
        details["durationMs"] = duration_ms
        await self._audit(
            actor, "error" if result is None else "success", request_id, details
        )
        history_id = await self._record(
            actor, data, method, target, headers, body, result, error, duration_ms
        )
        if result is None:
            assert error is not None
            raise error
        return msgspec.structs.replace(
            result,
            tunnel_target_id=tunnel_target_id,
            tunnel_id=tunnel_id,
            history_id=history_id,
        )

    async def _record(
        self,
        actor: Actor,
        data: ProxyRequest,
        method: str,
        target: _Target,
        headers: list[tuple[bytes, bytes]],
        body: bytes | None,
        result: ProxyResponse | None,
        error: TesterError | None,
        duration_ms: int,
    ) -> str | None:
        if self.recorder is None or not data.workspace_id:
            return None
        record = ExchangeRecord(
            workspace_id=data.workspace_id,
            operation_key=data.operation_key[:600] if data.operation_key else None,
            label=data.operation_label[:200] if data.operation_label else None,
            method=method,
            url=result.url if result else target.url,
            tunnel_target_id=data.tunnel_target_id,
            request_headers=[
                (name.decode("ascii"), value.decode("latin-1"))
                for name, value in headers
            ],
            request_body=body,
            status=result.status if result else None,
            error_code=error.code if error else None,
            error_message=error.message if error else None,
            duration_ms=duration_ms,
            response_headers=[(h.name, h.value) for h in result.headers]
            if result
            else [],
            response_body=base64.b64decode(result.body_base64) if result else None,
        )
        try:
            return await self.recorder(actor, record)
        except Exception:
            logger.exception("Could not save API request history")
            return None

    async def _via_tunnel(
        self,
        actor: Actor,
        target_id: str | None,
        tunnel_id: str | None,
        target: _Target,
        method: str,
        headers: list[tuple[bytes, bytes]],
        body: bytes | None,
        data: ProxyRequest,
        details: dict[str, Any],
        request_id: str,
    ) -> ProxyResponse:
        manager = self._tunnels()
        if manager is None:
            raise TesterError(
                "tunnel.unavailable",
                "Tunnels aren't running in this server process.",
                503,
            )
        policy: EgressPolicy | None = None
        if tunnel_id is not None:
            policy = self.policy()
            _check_target(target, policy)
            lease = await manager.acquire_tunnel(
                Principal.from_actor(actor), tunnel_id, "http", request_id
            )
            is_dynamic = True
            served = None
        else:
            assert target_id is not None
            lease = await manager.acquire(
                Principal.from_actor(actor), target_id, "read", "http", request_id
            )
            is_dynamic = False
            if lease.protocol not in ("http", "https"):
                raise TesterError(
                    "proxy.tunnel_protocol",
                    f"This tunnel target carries {lease.protocol}, not HTTP.",
                    400,
                    {"tunnelTargetId": "Choose an http or https tunnel target."},
                )
            try:
                served = (lease.protocol, _host(lease.target_host), lease.target_port)
            except TesterError:
                served = (lease.protocol, lease.target_host, lease.target_port)
            if target.origin != served:
                expected = _origin_text(*served)
                raise TesterError(
                    "proxy.tunnel_mismatch",
                    f"This tunnel target serves {expected}, so the request URL must start "
                    f"with {expected}.",
                    400,
                    {"url": f"Use {expected} with this tunnel target."},
                )
        try:
            pool = httpcore.AsyncConnectionPool(
                ssl_context=_ssl_context(data.tls_verify),
                max_connections=max(1, min(lease.target_max_connections, 4)),
                network_backend=TunnelNetworkBackend(
                    manager, lease, dynamic=is_dynamic
                ),
            )
            try:
                return await self._exchange(
                    pool,
                    target,
                    method,
                    headers,
                    body,
                    data,
                    details,
                    policy=policy,
                    pinned=served,
                )
            finally:
                await pool.aclose()
        finally:
            await manager.release(lease, "consumer_closed")

    async def _exchange(
        self,
        pool: httpcore.AsyncConnectionPool,
        target: _Target,
        method: str,
        headers: list[tuple[bytes, bytes]],
        body: bytes | None,
        data: ProxyRequest,
        details: dict[str, Any],
        *,
        policy: EgressPolicy | None = None,
        pinned: tuple[str, str, int] | None = None,
    ) -> ProxyResponse:
        deadline = time.monotonic() + data.timeout_seconds
        started = time.perf_counter()
        first_origin = target.origin
        redirects = 0
        redirect_jar: dict[tuple[str, str, str], _RedirectCookie] = {}
        redirect_deleted: set[tuple[str, str, str]] = set()
        redirect_set_cookies: list[tuple[bytes, bytes]] = []
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TesterError("proxy.timeout", "The request timed out.", 504)
            extensions: dict[str, Any] = {
                "timeout": {
                    "connect": min(CONNECT_TIMEOUT_SECONDS, remaining),
                    "read": remaining,
                    "write": remaining,
                    "pool": remaining,
                }
            }
            try:
                async with pool.stream(
                    method,
                    target.url,
                    headers=headers,
                    content=body,
                    extensions=extensions,
                ) as response:
                    location = _header(response.headers, b"location")
                    next_target = None
                    if (
                        data.follow_redirects
                        and response.status in _REDIRECTS
                        and location
                    ):
                        next_target = parse_target(urljoin(target.url, location))
                        if pinned is not None and next_target.origin != pinned:
                            next_target = None
                    if next_target is not None:
                        redirects += 1
                        if redirects > MAX_REDIRECTS:
                            raise TesterError(
                                "proxy.too_many_redirects",
                                f"The target redirected more than {MAX_REDIRECTS} times.",
                                502,
                            )
                        if policy is not None:
                            _check_target(next_target, policy)
                        redirect_set_cookies.extend(
                            _update_redirect_cookies(
                                redirect_jar,
                                redirect_deleted,
                                target,
                                list(response.headers),
                            )
                        )
                        if (response.status == 303 and method != "HEAD") or (
                            response.status in (301, 302) and method == "POST"
                        ):
                            method = "GET"
                            body = None
                            headers = [
                                (name, value)
                                for name, value in headers
                                if not name.lower().startswith(b"content-")
                            ]
                        if next_target.origin != first_origin:
                            headers = [
                                (name, value)
                                for name, value in headers
                                if name.decode("ascii").lower()
                                not in _CROSS_ORIGIN_DROPPED
                            ]
                        headers = _apply_redirect_cookies(
                            headers, redirect_jar, redirect_deleted, next_target
                        )
                        target = next_target
                        continue
                    chunks: list[bytes] = []
                    size = 0
                    async for chunk in response.aiter_stream():
                        size += len(chunk)
                        if size > MAX_RESPONSE_BYTES:
                            raise _TooLargeError
                        chunks.append(chunk)
                    raw_headers = [*redirect_set_cookies, *list(response.headers)]
                    status = response.status
                    reason = response.extensions.get("reason_phrase", b"")
            except _TooLargeError:
                raise TesterError(
                    "proxy.response_too_large",
                    f"The response is larger than {MAX_RESPONSE_BYTES // (1024 * 1024)} MB.",
                    502,
                ) from None
            except EgressBlockedError as exc:
                raise exc.error from None
            except (httpcore.TimeoutException, TimeoutError):
                raise TesterError(
                    "proxy.timeout", "The request timed out.", 504
                ) from None
            except TunnelConnectError as exc:
                raise exc.error from None
            except httpcore.ConnectError as exc:
                raise self._connect_error(target, exc) from None
            except (httpcore.NetworkError, httpcore.ProtocolError, OSError) as exc:
                raise TesterError(
                    "proxy.network_error",
                    f"The connection to {target.host} failed: {exc or exc.__class__.__name__}",
                    502,
                ) from None
            break

        encodings = [
            part.strip().lower()
            for part in (_header(raw_headers, b"content-encoding") or "").split(",")
            if part.strip()
        ]
        try:
            payload, decoded = _decode(b"".join(chunks), encodings)
        except _TooLargeError:
            raise TesterError(
                "proxy.response_too_large",
                f"The decompressed response is larger than {MAX_RESPONSE_BYTES // (1024 * 1024)} MB.",
                502,
            ) from None
        details["status"] = status
        details["responseBytes"] = len(payload)
        details["redirects"] = redirects
        status_text = reason.decode("latin-1", "replace") if reason else ""
        if not status_text:
            with contextlib.suppress(ValueError):
                status_text = http.HTTPStatus(status).phrase
        return ProxyResponse(
            status=status,
            status_text=status_text,
            headers=_response_headers(raw_headers, decoded),
            body_base64=base64.b64encode(payload).decode("ascii"),
            url=target.url,
            redirected=redirects > 0,
            duration_ms=int((time.perf_counter() - started) * 1000),
            size_bytes=len(payload),
        )

    @staticmethod
    def _connect_error(target: _Target, exc: Exception) -> TesterError:
        text = str(exc)
        if "CERTIFICATE_VERIFY_FAILED" in text or "certificate" in text.lower():
            return TesterError(
                "proxy.tls_error",
                f"{target.host} presented a certificate that can't be verified. "
                "Turn off TLS verification for this request only if you trust the network.",
                502,
            )
        return TesterError(
            "proxy.unreachable",
            f"Could not connect to {target.host}:{target.port}: {text or 'connection refused'}",
            502,
        )

    async def _audit(
        self, actor: Actor, outcome: str, request_id: str, details: dict[str, Any]
    ) -> None:
        def write(conn: apsw.Connection) -> None:
            record_audit(
                conn,
                "api.proxy.request",
                outcome,
                request_id,
                actor_user_id=actor.user_id,
                team_id=actor.team_id,
                credential=actor.credential,
                details=details,
            )

        await self.writer.execute_write(write)
