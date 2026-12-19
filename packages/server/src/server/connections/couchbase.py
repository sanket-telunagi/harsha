import asyncio
import base64
import contextlib
import re
import ssl
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import quote

import httpcore
import msgspec

from server.connections.schemas import RouteKind, Service, ServiceConfig, Strategy
from server.connections.transport import TunnelConnectError, TunnelNetworkBackend
from server.errors import TesterError
from server.proxy.transport import EgressPolicy, GuardedNetworkBackend
from server.tunnels.access import Principal
from server.tunnels.leases import Lease, TunnelManager
from server.tunnels.repository import Access

DEFAULT_PORTS: dict[tuple[Service, str], int] = {
    ("query", "http"): 8093,
    ("query", "https"): 18093,
    ("analytics", "http"): 8095,
    ("analytics", "https"): 18095,
}
SERVICE_PATHS: dict[Service, str] = {
    "query": "/query/service",
    "analytics": "/analytics/service",
}
SERVICE_LABELS: dict[Service, str] = {"query": "Query", "analytics": "Analytics"}
MAX_RESPONSE_BYTES = 32 * 1024 * 1024
POOL_IDLE_SECONDS = 300.0
KEEPALIVE_SECONDS = 300.0
RANK_TTL_SECONDS = 300.0
DOWN_SECONDS = 30.0
PING_TIMEOUT_SECONDS = 3.0
CONNECT_TIMEOUT_SECONDS = 10.0
DIRECT_POOL_SIZE = 8
TUNNEL_POOL_SIZE = 4
PING_STATEMENT = "SELECT 1 AS ok;"

Cell = str | int | float | bool | None
ManagerGetter = Callable[[], TunnelManager | None]


@dataclass(frozen=True)
class Endpoint:
    index: int
    kind: RouteKind
    label: str
    scheme: str
    host: str
    port: int
    target_id: str | None = None
    sni: str | None = None
    base_path: str = ""

    @property
    def origin(self) -> str:
        host = f"[{self.host}]" if ":" in self.host else self.host
        return f"{self.scheme}://{host}:{self.port}"


@dataclass(frozen=True)
class CallContext:
    connection_id: str
    version: int
    principal: Principal
    access: Access
    request_id: str
    username: str
    password: str
    service: Service
    service_config: ServiceConfig
    timeout_seconds: int
    allow_loopback: bool = False

    @property
    def scope_key(self) -> tuple[str, int, Service, str, Access]:
        return (
            self.connection_id,
            self.version,
            self.service,
            self.principal.credential_id,
            self.access,
        )

    @property
    def authorization(self) -> bytes:
        token = base64.b64encode(f"{self.username}:{self.password}".encode())
        return b"Basic " + token


@dataclass
class _Pool:
    pool: httpcore.AsyncConnectionPool
    lease: Lease | None
    last_used: float = field(default_factory=time.monotonic)
    in_use: int = 0


class ResponseTooLargeError(Exception):
    pass


class CouchbaseError(msgspec.Struct, rename="camel", kw_only=True):
    code: int = 0
    msg: str = ""


class CouchbaseMetrics(msgspec.Struct, rename="camel", kw_only=True):
    elapsed_time: str | None = None
    result_count: int | None = None
    mutation_count: int | None = None


class CouchbaseResponse(msgspec.Struct, rename="camel", kw_only=True):
    status: str = "unknown"
    results: list[Any] = []
    errors: list[CouchbaseError] = []
    warnings: list[CouchbaseError] = []
    metrics: CouchbaseMetrics | None = None


class Tabulated(msgspec.Struct, kw_only=True):
    columns: list[str]
    rows: list[list[Cell]]
    truncated: bool


def ssl_context(config: ServiceConfig) -> ssl.SSLContext:
    context = ssl.create_default_context()
    if config.ca_certificate:
        context.load_verify_locations(cadata=config.ca_certificate)
    if not config.tls_verify:
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE
    return context


def quote_ident(name: str) -> str:
    return f"`{name}`"


def query_context(bucket: str | None, scope: str | None) -> str | None:
    if not bucket:
        return None
    if scope:
        return f"default:{quote_ident(bucket)}.{quote_ident(scope)}"
    return f"default:{quote_ident(bucket)}"


def _format_errors(errors: list[CouchbaseError]) -> str:
    return "; ".join(
        f"{error.code}: {error.msg}" if error.code else error.msg
        for error in errors[:5]
    )


def _reply_excerpt(data: bytes, limit: int = 120) -> str:
    text = data[: limit * 4].decode("utf-8", "replace")
    text = re.sub(r"<[^>]*>", " ", text)
    text = " ".join("".join(c if c.isprintable() else " " for c in text).split())
    return text[:limit] + ("…" if len(text) > limit else "")


def parse_response(service: Service, status: int, data: bytes) -> CouchbaseResponse:
    """Decode a service reply, raising a TesterError for any failure."""
    label = SERVICE_LABELS[service]
    try:
        parsed = msgspec.json.decode(data, type=CouchbaseResponse)
    except (msgspec.DecodeError, msgspec.ValidationError):
        parsed = None
    if status == 401 or (
        parsed is not None and any(e.code in (10000, 20001) for e in parsed.errors)
    ):
        raise TesterError(
            "connection.auth_failed",
            f"The Couchbase {label} service rejected the username or password.",
            422,
        )
    if parsed is None:
        excerpt = _reply_excerpt(data)
        said = f' It replied: "{excerpt}".' if excerpt else " The reply was empty."
        raise TesterError(
            "connection.bad_response",
            f"The route answered HTTP {status}, but not like the Couchbase {label} "
            f"service.{said} Check that it points at the {label} port "
            f"({DEFAULT_PORTS[(service, 'http')]}, or "
            f"{DEFAULT_PORTS[(service, 'https')]} with https).",
            502,
        )
    if parsed.status == "timeout":
        raise TesterError(
            "connection.timeout",
            f"The {label} service timed out: {_format_errors(parsed.errors) or 'no detail'}",
            504,
        )
    if parsed.errors or parsed.status not in ("success", "completed"):
        message = _format_errors(parsed.errors) or f"Query status: {parsed.status}"
        raise TesterError("connection.query_failed", message, 400)
    return parsed


def _cell(value: Any) -> Cell:
    if value is None or isinstance(value, str | bool | int | float):
        return value
    return msgspec.json.encode(value).decode()


def tabulate(results: list[Any], max_rows: int, max_columns: int = 256) -> Tabulated:
    rows = results[:max_rows]
    truncated = len(results) > max_rows
    if not rows:
        return Tabulated(columns=[], rows=[], truncated=truncated)
    if all(isinstance(row, dict) for row in rows):
        records: list[dict[str, Any]] = rows
        first_keys = list(records[0])
        if len(first_keys) == 1 and all(
            list(record) == first_keys and isinstance(record[first_keys[0]], dict)
            for record in records
        ):
            records = [record[first_keys[0]] for record in records]
        columns: list[str] = []
        seen: set[str] = set()
        for record in records:
            for key in record:
                if key not in seen and len(columns) < max_columns:
                    seen.add(key)
                    columns.append(key)
        return Tabulated(
            columns=columns,
            rows=[
                [_cell(record.get(column)) for column in columns] for record in records
            ],
            truncated=truncated,
        )
    return Tabulated(
        columns=["value"], rows=[[_cell(row)] for row in rows], truncated=truncated
    )


def _connect_failure(errors: list[Exception], endpoints: list[Endpoint]) -> TesterError:
    for error in errors:
        if isinstance(error, TunnelConnectError) and error.error.status_code == 403:
            return error.error
    for error in errors:
        if isinstance(error, TunnelConnectError) and error.error.status_code in (
            404,
            409,
            410,
            429,
        ):
            return error.error
    detail = str(errors[-1]) if errors else "no route configured"
    if len(endpoints) == 1:
        return TesterError(
            "connection.unreachable",
            f"Could not reach {endpoints[0].label}: {detail}",
            502,
        )
    return TesterError(
        "connection.unreachable",
        f"None of the {len(endpoints)} routes could be reached. Last error: {detail}",
        502,
    )


class CouchbaseRuntime:
    """Keeps warm HTTP pools per route and picks a route for each request."""

    def __init__(self, manager: ManagerGetter) -> None:
        self._manager = manager
        self._pools: dict[tuple[Any, ...], _Pool] = {}
        self._pool_locks: dict[tuple[Any, ...], asyncio.Lock] = {}
        self._ranks: dict[tuple[Any, ...], tuple[float, list[int]]] = {}
        self._down: dict[tuple[Any, ...], float] = {}
        self._round_robin: dict[tuple[Any, ...], int] = {}

    def _pool_key(self, ctx: CallContext, endpoint: Endpoint) -> tuple[Any, ...]:
        return (*ctx.scope_key, ctx.allow_loopback, endpoint.index)

    async def _evict_idle(self) -> None:
        now = time.monotonic()
        for key, entry in list(self._pools.items()):
            stale = entry.lease is not None and entry.lease.closed
            if entry.in_use == 0 and (
                stale or now - entry.last_used > POOL_IDLE_SECONDS
            ):
                self._pools.pop(key, None)
                await self._close_entry(entry)

    async def _close_entry(self, entry: _Pool) -> None:
        with contextlib.suppress(Exception):
            await entry.pool.aclose()
        manager = self._manager()
        if entry.lease is not None and manager is not None:
            await manager.release(entry.lease, "consumer_closed")

    async def _pool(self, ctx: CallContext, endpoint: Endpoint) -> _Pool:
        await self._evict_idle()
        key = self._pool_key(ctx, endpoint)
        lock = self._pool_locks.setdefault(key, asyncio.Lock())
        async with lock:
            entry = self._pools.get(key)
            if entry is not None and not (
                entry.lease is not None and entry.lease.closed
            ):
                return entry
            if entry is not None:
                self._pools.pop(key, None)
                await self._close_entry(entry)
            context = ssl_context(ctx.service_config)
            if endpoint.kind == "direct":
                policy = EgressPolicy(
                    allow_private=True, allow_loopback=ctx.allow_loopback
                )
                pool = httpcore.AsyncConnectionPool(
                    ssl_context=context,
                    max_connections=DIRECT_POOL_SIZE,
                    keepalive_expiry=KEEPALIVE_SECONDS,
                    network_backend=GuardedNetworkBackend(policy),
                )
                entry = _Pool(pool=pool, lease=None)
            else:
                manager = self._manager()
                if manager is None:
                    raise TunnelConnectError(
                        TesterError(
                            "tunnel.supervisor_unavailable",
                            "Tunnels are not running in this server process.",
                            503,
                        )
                    )
                try:
                    lease = await manager.acquire(
                        ctx.principal,
                        endpoint.target_id or "",
                        ctx.access,
                        "database",
                        ctx.request_id,
                    )
                except TesterError as exc:
                    raise TunnelConnectError(exc) from exc
                pool = httpcore.AsyncConnectionPool(
                    ssl_context=context,
                    max_connections=TUNNEL_POOL_SIZE,
                    keepalive_expiry=KEEPALIVE_SECONDS,
                    network_backend=TunnelNetworkBackend(manager, lease),
                )
                entry = _Pool(pool=pool, lease=lease)
            self._pools[key] = entry
            return entry

    async def send(
        self,
        ctx: CallContext,
        endpoint: Endpoint,
        *,
        method: str,
        path: str,
        body: bytes | None,
        wait_seconds: float,
        content_type: bytes = b"application/json",
        max_bytes: int = MAX_RESPONSE_BYTES,
    ) -> tuple[int, bytes]:
        entry = await self._pool(ctx, endpoint)
        entry.in_use += 1
        entry.last_used = time.monotonic()
        headers = [
            (b"Authorization", ctx.authorization),
            (b"Accept", b"application/json"),
            (b"User-Agent", b"tester-workbook"),
        ]
        if body is not None:
            headers.append((b"Content-Type", content_type))
        extensions: dict[str, Any] = {
            "timeout": {
                "connect": min(CONNECT_TIMEOUT_SECONDS, wait_seconds),
                "read": wait_seconds,
                "write": wait_seconds,
                "pool": wait_seconds,
            }
        }
        if endpoint.sni and endpoint.scheme == "https":
            extensions["sni_hostname"] = endpoint.sni
        try:
            async with entry.pool.stream(
                method,
                endpoint.origin + endpoint.base_path + path,
                headers=headers,
                content=body,
                extensions=extensions,
            ) as response:
                chunks: list[bytes] = []
                size = 0
                async for chunk in response.aiter_stream():
                    size += len(chunk)
                    if size > max_bytes:
                        raise ResponseTooLargeError
                    chunks.append(chunk)
                return response.status, b"".join(chunks)
        finally:
            entry.in_use -= 1
            entry.last_used = time.monotonic()

    def _down_key(self, ctx: CallContext, endpoint: Endpoint) -> tuple[Any, ...]:
        return (*ctx.scope_key, endpoint.index)

    async def ping(
        self,
        ctx: CallContext,
        endpoint: Endpoint,
        wait_seconds: float = PING_TIMEOUT_SECONDS,
    ) -> tuple[int | None, str | None]:
        body = msgspec.json.encode(
            {
                "statement": PING_STATEMENT,
                "timeout": f"{int(wait_seconds)}s",
                "readonly": True,
            }
        )
        started = time.perf_counter()
        try:
            status, data = await self.send(
                ctx,
                endpoint,
                method="POST",
                path=SERVICE_PATHS[ctx.service],
                body=body,
                wait_seconds=wait_seconds,
                max_bytes=1024 * 1024,
            )
            parse_response(ctx.service, status, data)
        except TesterError as exc:
            if exc.code == "connection.auth_failed":
                return int((time.perf_counter() - started) * 1000), exc.message
            self._down[self._down_key(ctx, endpoint)] = time.monotonic() + DOWN_SECONDS
            return None, exc.message
        except TunnelConnectError as exc:
            self._down[self._down_key(ctx, endpoint)] = time.monotonic() + DOWN_SECONDS
            return None, exc.error.message
        except (httpcore.TimeoutException, TimeoutError):
            self._down[self._down_key(ctx, endpoint)] = time.monotonic() + DOWN_SECONDS
            return None, f"No answer within {wait_seconds:g} s."
        except (
            httpcore.NetworkError,
            httpcore.ProtocolError,
            OSError,
            ssl.SSLError,
        ) as exc:
            self._down[self._down_key(ctx, endpoint)] = time.monotonic() + DOWN_SECONDS
            return None, str(exc) or exc.__class__.__name__
        latency = int((time.perf_counter() - started) * 1000)
        self._down.pop(self._down_key(ctx, endpoint), None)
        return latency, None

    async def rank(
        self, ctx: CallContext, endpoints: list[Endpoint]
    ) -> list[tuple[Endpoint, int | None, str | None]]:
        """Ping every route at once and remember the fastest order."""
        results = await asyncio.gather(*(self.ping(ctx, item) for item in endpoints))
        measured = [
            (endpoint, latency, message)
            for endpoint, (latency, message) in zip(endpoints, results, strict=True)
        ]
        order = sorted(
            measured,
            key=lambda item: (
                item[1] is None or item[2] is not None,
                item[1] if item[1] is not None else 0,
                item[0].index,
            ),
        )
        self._ranks[ctx.scope_key] = (
            time.monotonic() + RANK_TTL_SECONDS,
            [item[0].index for item in order],
        )
        return measured

    def preferred(self, ctx: CallContext) -> int | None:
        cached = self._ranks.get(ctx.scope_key)
        return cached[1][0] if cached and cached[1] else None

    async def order(
        self, ctx: CallContext, endpoints: list[Endpoint], strategy: Strategy
    ) -> list[Endpoint]:
        ordered = list(endpoints)
        if len(ordered) > 1:
            if strategy == "fastest":
                cached = self._ranks.get(ctx.scope_key)
                if cached is None:
                    with contextlib.suppress(Exception):
                        await self.rank(ctx, endpoints)
                    cached = self._ranks.get(ctx.scope_key)
                elif cached[0] <= time.monotonic():
                    # Refresh expired ranking in background while reusing known order
                    with contextlib.suppress(Exception):
                        asyncio.create_task(self.rank(ctx, endpoints))
                if cached is not None:
                    position = {index: rank for rank, index in enumerate(cached[1])}
                    ordered.sort(
                        key=lambda item: position.get(item.index, len(position))
                    )
            elif strategy == "round_robin":
                start = self._round_robin.get(ctx.scope_key, 0) % len(ordered)
                self._round_robin[ctx.scope_key] = start + 1
                ordered = ordered[start:] + ordered[:start]
        now = time.monotonic()
        up = [e for e in ordered if self._down.get(self._down_key(ctx, e), 0) <= now]
        down = [e for e in ordered if e not in up]
        return up + down

    async def call(
        self,
        ctx: CallContext,
        endpoints: list[Endpoint],
        strategy: Strategy,
        body: bytes,
        *,
        retry_stale: bool,
        on_endpoint: Callable[[Endpoint], None] | None = None,
    ) -> tuple[Endpoint, int, bytes]:
        """Send to the first reachable route; fail over only before a request is sent."""
        errors: list[Exception] = []
        for endpoint in await self.order(ctx, endpoints, strategy):
            if on_endpoint is not None:
                on_endpoint(endpoint)
            attempts = 2 if retry_stale else 1
            for attempt in range(attempts):
                try:
                    status, data = await self.send(
                        ctx,
                        endpoint,
                        method="POST",
                        path=SERVICE_PATHS[ctx.service],
                        body=body,
                        wait_seconds=ctx.timeout_seconds + 5,
                    )
                except (httpcore.ConnectError, httpcore.ConnectTimeout) as exc:
                    self._down[self._down_key(ctx, endpoint)] = (
                        time.monotonic() + DOWN_SECONDS
                    )
                    errors.append(exc)
                    break
                except (httpcore.RemoteProtocolError, httpcore.ReadError) as exc:
                    if attempt + 1 < attempts:
                        continue
                    raise TesterError(
                        "connection.unreachable",
                        f"{endpoint.label} closed the connection: {exc}",
                        502,
                    ) from exc
                except ResponseTooLargeError as exc:
                    raise TesterError(
                        "connection.result_too_large",
                        "The result is larger than 32 MB. Add a LIMIT to the statement.",
                        413,
                    ) from exc
                except (httpcore.TimeoutException, TimeoutError) as exc:
                    raise TesterError(
                        "connection.timeout",
                        f"{endpoint.label} did not answer within "
                        f"{ctx.timeout_seconds + 5} s.",
                        504,
                    ) from exc
                except (httpcore.NetworkError, httpcore.ProtocolError) as exc:
                    raise TesterError(
                        "connection.unreachable",
                        f"{endpoint.label} failed: {exc}",
                        502,
                    ) from exc
                self._down.pop(self._down_key(ctx, endpoint), None)
                return endpoint, status, data
        raise _connect_failure(errors, endpoints)

    async def cancel_remote(
        self, ctx: CallContext, endpoint: Endpoint, client_context_id: str
    ) -> None:
        with contextlib.suppress(Exception):
            if ctx.service == "query":
                body = msgspec.json.encode(
                    {
                        "statement": "DELETE FROM system:active_requests "
                        "WHERE clientContextID = $id",
                        "$id": client_context_id,
                        "timeout": "5s",
                    }
                )
                await self.send(
                    ctx,
                    endpoint,
                    method="POST",
                    path=SERVICE_PATHS["query"],
                    body=body,
                    wait_seconds=5,
                )
            else:
                await self.send(
                    ctx,
                    endpoint,
                    method="DELETE",
                    path="/analytics/admin/active_requests?client_context_id="
                    + quote(client_context_id, safe=""),
                    body=None,
                    wait_seconds=5,
                )

    async def drop(self, connection_id: str) -> None:
        for key, entry in list(self._pools.items()):
            if key[0] == connection_id:
                self._pools.pop(key, None)
                self._pool_locks.pop(key, None)
                await self._close_entry(entry)
        for store in (self._ranks, self._down, self._round_robin):
            for key in [key for key in store if key[0] == connection_id]:
                store.pop(key, None)

    async def close(self) -> None:
        for entry in list(self._pools.values()):
            await self._close_entry(entry)
        self._pools.clear()
        self._pool_locks.clear()

    def pool_count(self) -> int:
        return len(self._pools)
