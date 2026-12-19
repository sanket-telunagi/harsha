"""Lightweight Kubernetes ConfigMap Flag Manager service.

Optimizes for minimal cluster load, minimal tunnel transfers, and minimal app RAM/CPU:
- Reuses warm pooled HTTP connections (over direct guarded egress or SSH tunnels)
- Uses PartialObjectMetadataList on kube-apiserver to list namespaces/ConfigMaps without .data
- Supports Kubernetes Dashboard auth (csrftoken + jweToken) and kube-apiserver Bearer auth
- Uses resourceVersion optimistic concurrency and strategic-merge-patch for targeted updates
- Projects Pod and Workload rollout responses server-side to compact summaries
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import ssl
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any
from urllib.parse import parse_qs, quote, urlsplit, urlunsplit

import blake3
import httpcore

from server.auth.actor import Actor
from server.auth.repository import get_platform_settings_from_db
from server.auth.throttle import record_audit
from server.config import Settings
from server.connections.transport import TunnelConnectError, TunnelNetworkBackend
from server.database.connection import open_connection
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.k8s_flags.schemas import (
    ConfigMapDetailResponse,
    ConfigMapListItem,
    ConnectResponse,
    DisconnectRequest,
    GetConfigMapRequest,
    K8sConnectionFields,
    ListConfigMapsRequest,
    ListConfigMapsResponse,
    PodSummary,
    ResolvedApiMode,
    RestartedWorkloadResult,
    RolloutStatusRequest,
    RolloutStatusResponse,
    RolloutSummaryCounts,
    TokenType,
    UpdateAndRestartRequest,
    UpdateAndRestartResponse,
    WorkloadKind,
    WorkloadRef,
    WorkloadRolloutState,
    WorkloadTargetInput,
)
from server.paths import get_db_path
from server.proxy.service import (
    ACCEPT_ENCODING,
    CONNECT_TIMEOUT_SECONDS,
    PRIVATE_NETWORKS_SETTING,
    _check_target,
    _decode,
    _header,
    _Target,
    _TooLargeError,
    parse_target,
)
from server.proxy.transport import (
    EgressBlockedError,
    EgressPolicy,
    GuardedNetworkBackend,
)
from server.tunnels.access import Principal
from server.tunnels.leases import Lease, TunnelManager

logger = logging.getLogger(__name__)

POOL_IDLE_TTL_SECONDS = 90.0
JWE_TTL_SECONDS = 600.0
MODE_CACHE_TTL_SECONDS = 300.0
MAX_POOLS_TOTAL = 64
MAX_POOLS_PER_USER = 4
MAX_JWE_SESSIONS = 128
MAX_K8S_RESPONSE_BYTES = 6 * 1024 * 1024
USER_AGENT = "Harsha-K8s-Flag-Manager/1.0"
METADATA_ACCEPT = "application/json;as=PartialObjectMetadataList;g=meta.k8s.io;v=v1"
RESTART_ANNOTATION = "kubectl.kubernetes.io/restartedAt"

ManagerGetter = Callable[[], TunnelManager | None]


@dataclass
class _PoolEntry:
    key: tuple[str, str, str, int, str | None, str | None, bool]
    pool: httpcore.AsyncConnectionPool
    lease: Lease | None
    last_used: float = field(default_factory=time.monotonic)


@dataclass
class _DashboardSession:
    jwe_token: str
    csrf_token: str | None
    expires_at: float
    cookies: dict[str, str] = field(default_factory=dict)
    use_bearer: bool = False


def _clean_token(raw: str) -> str:
    tok = raw.strip().strip('"').strip("'")
    if tok.lower().startswith("bearer "):
        tok = tok[7:].strip()
    if any(ch in tok for ch in ("\r", "\n", "\0")):
        raise TesterError(
            "k8s_flags.invalid_request",
            "Kubernetes token contains invalid control characters.",
            400,
        )
    return tok


def _parse_set_cookies(raw_headers: list[tuple[bytes, bytes]]) -> dict[str, str]:
    cookies: dict[str, str] = {}
    for k, v in raw_headers:
        if k.lower() != b"set-cookie":
            continue
        first = v.decode("latin-1").split(";", 1)[0].strip()
        if "=" in first:
            name, val = first.split("=", 1)
            name = name.strip()
            val = val.strip()
            if name and val:
                cookies[name] = val
    return cookies


def _safe_json_loads(raw: bytes) -> dict[str, Any]:
    if not raw:
        return {}
    try:
        parsed = json.loads(raw.decode("utf-8"))
        if isinstance(parsed, dict):
            return parsed
        if isinstance(parsed, list):
            return {"items": parsed}
        return {"value": parsed}
    except Exception:
        snippet = raw[:300].decode("utf-8", "replace").strip()
        return {"message": snippet, "raw": snippet}


def _extract_dashboard_errors(parsed: Any) -> tuple[str | None, int | None]:
    if not isinstance(parsed, dict):
        return None, None
    errors = parsed.get("errors")
    if not isinstance(errors, list) or not errors:
        return None, None
    messages: list[str] = []
    code: int | None = None
    for item in errors:
        if not isinstance(item, dict):
            messages.append(str(item))
            continue
        raw_err = item.get("ErrStatus")
        err_status: dict[str, Any] = raw_err if isinstance(raw_err, dict) else item
        msg = err_status.get("message") or err_status.get("reason")
        if msg:
            messages.append(str(msg))
        raw_code = err_status.get("code")
        if code is None and isinstance(raw_code, int):
            code = raw_code
    return (", ".join(messages) if messages else None), code


@dataclass
class _ModeEntry:
    mode: ResolvedApiMode
    expires_at: float


def _ssl_context(verify: bool) -> ssl.SSLContext:
    ctx = ssl.create_default_context()
    if not verify:
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
    return ctx


def normalize_k8s_url(raw_url: str) -> tuple[_Target, str, str | None]:
    """Normalize a Dashboard or kube-apiserver URL, returning (target, base_path, ns_hint).

    Strips `#/...` UI fragments from Kubernetes Dashboard URLs and extracts any
    `?namespace=<ns>` hint embedded in the hash route.
    """
    text = raw_url.strip()
    if not text:
        raise TesterError("k8s_flags.invalid_url", "Enter a Kubernetes URL.", 400)
    if "://" not in text:
        text = f"https://{text}"

    parts = urlsplit(text)
    ns_hint: str | None = None
    if parts.fragment:
        frag_parts = urlsplit(parts.fragment)
        qs = parse_qs(frag_parts.query)
        ns_vals = qs.get("namespace")
        if ns_vals and ns_vals[0]:
            ns_hint = ns_vals[0].strip()

    clean_path = (parts.path or "").rstrip("/")
    if clean_path.endswith("/index.html"):
        clean_path = clean_path[: -len("/index.html")].rstrip("/")

    cleaned_url = urlunsplit((parts.scheme, parts.netloc, clean_path or "/", "", ""))
    target = parse_target(cleaned_url)
    return target, clean_path, ns_hint


def _normalize_tunnel(
    tunnel_target_id: str | None, tunnel_id: str | None
) -> tuple[str | None, str | None]:
    tt_id = (tunnel_target_id or "").strip() or None
    t_id = (tunnel_id or "").strip() or None
    if tt_id and tt_id.startswith("tunnel:"):
        t_id = tt_id.split("tunnel:", 1)[1].strip() or None
        tt_id = None
    elif tt_id and tt_id.startswith("target:"):
        tt_id = tt_id.split("target:", 1)[1].strip() or None
    if t_id and t_id.startswith("tunnel:"):
        t_id = t_id.split("tunnel:", 1)[1].strip() or None
    return tt_id, t_id


def _join_path(base_path: str, api_path: str) -> str:
    base = base_path.rstrip("/")
    rel = api_path if api_path.startswith("/") else f"/{api_path}"
    return f"{base}{rel}" if base else rel


def _extract_cm_references(pod_spec: dict[str, Any], configmap_name: str) -> list[str]:
    """Identify every reference source from a PodSpec to `configmap_name`."""
    sources: list[str] = []
    for vol in pod_spec.get("volumes") or []:
        if not isinstance(vol, dict):
            continue
        v_name = vol.get("name") or "volume"
        cm = vol.get("configMap")
        if isinstance(cm, dict) and cm.get("name") == configmap_name:
            sources.append(f"volume:{v_name}")
        projected = vol.get("projected")
        if isinstance(projected, dict):
            for src in projected.get("sources") or []:
                if (
                    isinstance(src, dict)
                    and isinstance(src.get("configMap"), dict)
                    and src["configMap"].get("name") == configmap_name
                ):
                    sources.append(f"projected:{v_name}")

    for group_key in ("containers", "initContainers"):
        for c in pod_spec.get(group_key) or []:
            if not isinstance(c, dict):
                continue
            cname = c.get("name") or "container"
            for env_from in c.get("envFrom") or []:
                if (
                    isinstance(env_from, dict)
                    and isinstance(env_from.get("configMapRef"), dict)
                    and env_from["configMapRef"].get("name") == configmap_name
                ):
                    sources.append(f"envFrom:{cname}")
            for env in c.get("env") or []:
                if not isinstance(env, dict):
                    continue
                vf = env.get("valueFrom")
                if (
                    isinstance(vf, dict)
                    and isinstance(vf.get("configMapKeyRef"), dict)
                    and vf["configMapKeyRef"].get("name") == configmap_name
                ):
                    sources.append(f"env:{cname}.{env.get('name', '')}")
    return sources


def _match_labels_selector(match_labels: dict[str, Any] | None) -> str:
    if not match_labels:
        return ""
    return ",".join(f"{k}={v}" for k, v in sorted(match_labels.items()))


def _project_pod(item: dict[str, Any], workload_name: str | None = None) -> PodSummary:
    meta = item.get("metadata") or {}
    status = item.get("status") or {}
    spec = item.get("spec") or {}
    c_statuses = status.get("containerStatuses") or []
    total = len(c_statuses) if c_statuses else len(spec.get("containers") or [])
    ready_count = sum(1 for cs in c_statuses if cs.get("ready"))
    restarts = sum(int(cs.get("restartCount") or 0) for cs in c_statuses)
    terminating = bool(meta.get("deletionTimestamp"))
    phase = str(status.get("phase") or "Unknown")

    reason: str | None = None
    if terminating:
        reason = "Terminating"
    else:
        for cs in c_statuses:
            state = cs.get("state") or {}
            waiting = state.get("waiting")
            terminated = state.get("terminated")
            if isinstance(waiting, dict) and waiting.get("reason"):
                reason = str(waiting["reason"])
                break
            if isinstance(terminated, dict) and terminated.get("reason"):
                reason = str(terminated["reason"])
                break
        if not reason and status.get("reason"):
            reason = str(status["reason"])

    is_ready = (
        not terminating and phase == "Running" and total > 0 and ready_count == total
    )
    annotations = meta.get("annotations") or {}
    return PodSummary(
        name=str(meta.get("name") or ""),
        phase=phase,
        ready=is_ready,
        ready_containers=ready_count,
        total_containers=total,
        restarts=restarts,
        terminating=terminating,
        reason=reason,
        pod_ip=status.get("podIP"),
        start_time=status.get("startTime"),
        restarted_at=annotations.get(RESTART_ANNOTATION),
        workload_name=workload_name,
    )


def _project_dashboard_pod(
    item: dict[str, Any], workload_name: str | None = None
) -> PodSummary:
    meta = item.get("objectMeta") or item.get("metadata") or {}
    status_str = str(
        item.get("status") or item.get("podStatus", {}).get("status") or "Unknown"
    )
    warnings = item.get("warnings") or []
    restarts = int(item.get("restartCount") or 0)
    ready = status_str.lower() == "running"
    terminating = status_str.lower() == "terminating"
    reason = None
    if terminating:
        reason = "Terminating"
    elif warnings and isinstance(warnings[0], dict):
        reason = (
            str(warnings[0].get("reason") or warnings[0].get("message") or "")[:120]
            or None
        )
    elif not ready:
        reason = status_str
    return PodSummary(
        name=str(meta.get("name") or ""),
        phase=status_str,
        ready=ready,
        ready_containers=1 if ready else 0,
        total_containers=1,
        restarts=restarts,
        terminating=terminating,
        reason=reason,
        pod_ip=item.get("podIP"),
        start_time=meta.get("creationTimestamp"),
        restarted_at=(meta.get("annotations") or {}).get(RESTART_ANNOTATION),
        workload_name=workload_name,
    )


def _workload_plural(kind: WorkloadKind) -> str:
    if kind == "Deployment":
        return "deployments"
    if kind == "StatefulSet":
        return "statefulsets"
    return "daemonsets"


def _summarize_workload_state(
    kind: WorkloadKind, raw: dict[str, Any]
) -> tuple[WorkloadRolloutState, str]:
    meta = raw.get("metadata") or {}
    spec = raw.get("spec") or {}
    status = raw.get("status") or {}
    generation = int(meta.get("generation") or 0)
    observed = int(status.get("observedGeneration") or 0)
    template_annotations = ((spec.get("template") or {}).get("metadata") or {}).get(
        "annotations"
    ) or {}
    restarted_at = template_annotations.get(RESTART_ANNOTATION)
    selector = _match_labels_selector((spec.get("selector") or {}).get("matchLabels"))

    if kind == "DaemonSet":
        desired = int(status.get("desiredNumberScheduled") or 0)
        updated = int(status.get("updatedNumberScheduled") or 0)
        ready = int(status.get("numberReady") or 0)
        available = int(status.get("numberAvailable") or 0)
    else:
        replicas_val = spec.get("replicas")
        desired = int(replicas_val) if replicas_val is not None else 1
        updated = int(status.get("updatedReplicas") or 0)
        ready = int(status.get("readyReplicas") or 0)
        available = int(status.get("availableReplicas") or 0)

    complete = observed >= generation and (
        desired == 0
        or (updated >= desired and ready >= desired and available >= desired)
    )
    return (
        WorkloadRolloutState(
            kind=kind,
            name=str(meta.get("name") or ""),
            desired=desired,
            updated=updated,
            ready=ready,
            available=available,
            generation=generation,
            observed_generation=observed,
            rollout_complete=complete,
            restarted_at=restarted_at,
        ),
        selector,
    )


class K8sFlagsService:
    """Pooled, low-overhead client for Kubernetes ConfigMap flags and rollout monitoring."""

    def __init__(
        self,
        writer: DatabaseWriter,
        settings: Settings,
        tunnels: ManagerGetter = lambda: None,
    ) -> None:
        self.writer = writer
        self.settings = settings
        self._tunnels = tunnels
        self._pools: dict[
            tuple[str, str, str, int, str | None, str | None, bool], _PoolEntry
        ] = {}
        self._jwe_sessions: dict[str, _DashboardSession] = {}
        self._mode_cache: dict[tuple[str, str | None, str | None], _ModeEntry] = {}
        self._lock = asyncio.Lock()

    async def close(self) -> None:
        async with self._lock:
            entries = list(self._pools.values())
            self._pools.clear()
            self._jwe_sessions.clear()
            self._mode_cache.clear()
        for entry in entries:
            await self._dispose_entry(entry)

    async def _dispose_entry(self, entry: _PoolEntry) -> None:
        with contextlib.suppress(Exception):
            await entry.pool.aclose()
        if entry.lease is not None:
            manager = self._tunnels()
            if manager is not None:
                with contextlib.suppress(Exception):
                    await manager.release(entry.lease, "consumer_closed")

    def _policy(self) -> EgressPolicy:
        if self.settings.dev_mode:
            return EgressPolicy(allow_private=True, allow_loopback=True)
        conn = open_connection(get_db_path())
        try:
            raw = get_platform_settings_from_db(conn)
        finally:
            conn.close()
        allow_private = raw.get(PRIVATE_NETWORKS_SETTING, "false").lower() == "true"
        return EgressPolicy(allow_private=allow_private, allow_loopback=False)

    async def _prune_idle_locked(self) -> list[_PoolEntry]:
        now = time.monotonic()
        expired_keys = [
            k
            for k, v in self._pools.items()
            if (now - v.last_used) > POOL_IDLE_TTL_SECONDS
            or (v.lease is not None and v.lease.closed)
        ]
        evicted: list[_PoolEntry] = []
        for k in expired_keys:
            evicted.append(self._pools.pop(k))
        return evicted

    async def _acquire_pool(
        self,
        actor: Actor,
        target: _Target,
        tunnel_target_id: str | None,
        tunnel_id: str | None,
        tls_verify: bool,
        request_id: str,
    ) -> _PoolEntry:
        key = (
            actor.user_id,
            target.scheme,
            target.host,
            target.port,
            tunnel_target_id,
            tunnel_id,
            tls_verify,
        )
        to_dispose: list[_PoolEntry] = []
        async with self._lock:
            to_dispose.extend(await self._prune_idle_locked())
            existing = self._pools.get(key)
            if existing is not None:
                existing.last_used = time.monotonic()
                entry = existing
            else:
                entry = None
        for old in to_dispose:
            await self._dispose_entry(old)
        if entry is not None:
            return entry

        # Create new pool outside lock so tunnel handshake doesn't block other users.
        lease: Lease | None = None
        policy: EgressPolicy | None = None
        if tunnel_id is not None or tunnel_target_id is not None:
            manager = self._tunnels()
            if manager is None:
                raise TesterError(
                    "tunnel.unavailable",
                    "Tunnels aren't running in this server process.",
                    503,
                )
            if tunnel_id is not None:
                _check_target(target, self._policy())
                lease = await manager.acquire_tunnel(
                    Principal.from_actor(actor), tunnel_id, "http", request_id
                )
                is_dynamic = True
            else:
                assert tunnel_target_id is not None
                lease = await manager.acquire(
                    Principal.from_actor(actor),
                    tunnel_target_id,
                    "read",
                    "http",
                    request_id,
                )
                is_dynamic = False
                if lease.protocol not in ("http", "https"):
                    await manager.release(lease, "consumer_closed")
                    raise TesterError(
                        "proxy.tunnel_protocol",
                        f"This tunnel target carries {lease.protocol}, not HTTP.",
                        400,
                    )
                served = (lease.protocol, lease.target_host.lower(), lease.target_port)
                if (target.scheme, target.host.lower(), target.port) != served:
                    await manager.release(lease, "consumer_closed")
                    raise TesterError(
                        "proxy.tunnel_mismatch",
                        f"This tunnel target serves {served[0]}://{served[1]}:{served[2]}, "
                        "so your Kubernetes URL must match that host and port.",
                        400,
                    )
            backend: httpcore.AsyncNetworkBackend = TunnelNetworkBackend(
                manager, lease, dynamic=is_dynamic
            )
            max_conn = max(1, min(lease.target_max_connections, 2))
        else:
            policy = self._policy()
            _check_target(target, policy)
            backend = GuardedNetworkBackend(policy)
            max_conn = 2

        pool = httpcore.AsyncConnectionPool(
            ssl_context=_ssl_context(tls_verify),
            max_connections=max_conn,
            max_keepalive_connections=max_conn,
            keepalive_expiry=45.0,
            network_backend=backend,
        )
        new_entry = _PoolEntry(key=key, pool=pool, lease=lease)

        evict_now: list[_PoolEntry] = []
        async with self._lock:
            # Enforce per-user and global pool caps via LRU eviction.
            user_keys = [k for k in self._pools if k[0] == actor.user_id]
            if len(user_keys) >= MAX_POOLS_PER_USER:
                oldest_k = min(user_keys, key=lambda k: self._pools[k].last_used)
                evict_now.append(self._pools.pop(oldest_k))
            if len(self._pools) >= MAX_POOLS_TOTAL:
                oldest_k = min(self._pools, key=lambda k: self._pools[k].last_used)
                evict_now.append(self._pools.pop(oldest_k))
            self._pools[key] = new_entry

        for old in evict_now:
            await self._dispose_entry(old)
        return new_entry

    async def _evict_pool(
        self, key: tuple[str, str, str, int, str | None, str | None, bool]
    ) -> None:
        async with self._lock:
            entry = self._pools.pop(key, None)
        if entry is not None:
            await self._dispose_entry(entry)

    async def disconnect(self, actor: Actor, data: DisconnectRequest) -> dict[str, Any]:
        tt_id, t_id = _normalize_tunnel(data.tunnel_target_id, data.tunnel_id)
        disposed = 0
        evict: list[_PoolEntry] = []
        target_origin: tuple[str, str, int] | None = None
        if data.url:
            with contextlib.suppress(TesterError):
                t, _, _ = normalize_k8s_url(data.url)
                target_origin = t.origin

        async with self._lock:
            for k in list(self._pools):
                if k[0] != actor.user_id:
                    continue
                if target_origin is not None and (k[1], k[2], k[3]) != target_origin:
                    continue
                if tt_id is not None and k[4] != tt_id:
                    continue
                if t_id is not None and k[5] != t_id:
                    continue
                evict.append(self._pools.pop(k))
            for k in list(self._jwe_sessions):
                if k.startswith(f"{actor.user_id}:"):
                    self._jwe_sessions.pop(k, None)
        for entry in evict:
            await self._dispose_entry(entry)
            disposed += 1
        return {"ok": True, "closedPools": disposed}

    async def _raw_http(
        self,
        actor: Actor,
        target: _Target,
        tunnel_target_id: str | None,
        tunnel_id: str | None,
        tls_verify: bool,
        timeout_seconds: float,
        request_id: str,
        method: str,
        path_and_query: str,
        headers: list[tuple[bytes, bytes]] | None = None,
        body: bytes | None = None,
    ) -> tuple[int, list[tuple[bytes, bytes]], bytes]:
        url = urlunsplit(
            (
                target.scheme,
                urlsplit(target.url).netloc,
                path_and_query.split("?", 1)[0] or "/",
                path_and_query.split("?", 1)[1] if "?" in path_and_query else "",
                "",
            )
        )
        req_headers: list[tuple[bytes, bytes]] = [
            (b"User-Agent", USER_AGENT.encode("ascii")),
            (b"Accept-Encoding", ACCEPT_ENCODING.encode("ascii")),
        ]
        if headers:
            req_headers.extend(headers)

        timeout = max(2.0, min(timeout_seconds, 60.0))
        extensions = {
            "timeout": {
                "connect": min(CONNECT_TIMEOUT_SECONDS, timeout),
                "read": timeout,
                "write": timeout,
                "pool": timeout,
            }
        }

        last_exc: Exception | None = None
        for attempt in range(2):
            entry = await self._acquire_pool(
                actor, target, tunnel_target_id, tunnel_id, tls_verify, request_id
            )
            try:
                async with entry.pool.stream(
                    method,
                    url,
                    headers=req_headers,
                    content=body,
                    extensions=extensions,
                ) as response:
                    chunks: list[bytes] = []
                    total = 0
                    async for chunk in response.aiter_stream():
                        total += len(chunk)
                        if total > MAX_K8S_RESPONSE_BYTES:
                            raise TesterError(
                                "k8s_flags.response_too_large",
                                "Kubernetes response exceeded 6 MiB safety limit.",
                                502,
                            )
                        chunks.append(chunk)
                    raw_headers = list(response.headers)
                    status = response.status
                entry.last_used = time.monotonic()
                encodings = [
                    p.strip().lower()
                    for p in (_header(raw_headers, b"content-encoding") or "").split(
                        ","
                    )
                    if p.strip()
                ]
                try:
                    payload, _ = _decode(b"".join(chunks), encodings)
                except _TooLargeError as exc:
                    raise TesterError(
                        "k8s_flags.response_too_large", str(exc), 502
                    ) from None
                return status, raw_headers, payload
            except EgressBlockedError as exc:
                await self._evict_pool(entry.key)
                raise exc.error from None
            except TunnelConnectError as exc:
                await self._evict_pool(entry.key)
                last_exc = exc.error
                if attempt == 0:
                    continue
                raise exc.error from None
            except (httpcore.TimeoutException, TimeoutError):
                if attempt == 0:
                    await self._evict_pool(entry.key)
                    continue
                raise TesterError(
                    "k8s_flags.timeout",
                    "Timed out waiting for Kubernetes endpoint.",
                    504,
                ) from None
            except httpcore.ConnectError as exc:
                await self._evict_pool(entry.key)
                text = str(exc)
                if "CERTIFICATE_VERIFY_FAILED" in text or "certificate" in text.lower():
                    raise TesterError(
                        "k8s_flags.tls_error",
                        f"{target.host} TLS certificate verification failed. "
                        "Disable TLS Verify only if you trust this internal cluster.",
                        502,
                    ) from None
                if attempt == 0:
                    last_exc = exc
                    continue
                raise TesterError(
                    "k8s_flags.unreachable",
                    f"Could not connect to {target.host}:{target.port}: {text or 'connection refused'}",
                    502,
                ) from None
            except (httpcore.NetworkError, httpcore.ProtocolError, OSError) as exc:
                await self._evict_pool(entry.key)
                last_exc = exc
                if attempt == 0:
                    continue
                raise TesterError(
                    "k8s_flags.network_error",
                    f"Connection to {target.host} failed: {exc}",
                    502,
                ) from None

        raise TesterError(
            "k8s_flags.network_error",
            f"Connection failed: {last_exc}",
            502,
        )

    def _jwe_key(
        self,
        actor: Actor,
        target: _Target,
        base_path: str,
        tunnel_target_id: str | None,
        tunnel_id: str | None,
        token: str,
        token_type: str = "auto",
    ) -> str:
        tok_hash = blake3.blake3(f"{token_type}:{token}".encode()).hexdigest()[:24]
        return f"{actor.user_id}:{target.url}:{base_path}:{tunnel_target_id}:{tunnel_id}:{tok_hash}"

    async def _dashboard_login(
        self,
        actor: Actor,
        target: _Target,
        base_path: str,
        tunnel_target_id: str | None,
        tunnel_id: str | None,
        tls_verify: bool,
        timeout_seconds: float,
        token: str,
        token_type: TokenType,
        request_id: str,
        *,
        force_refresh: bool = False,
    ) -> _DashboardSession:
        token = _clean_token(token)
        cache_key = self._jwe_key(
            actor, target, base_path, tunnel_target_id, tunnel_id, token, token_type
        )
        if not force_refresh:
            cached = self._jwe_sessions.get(cache_key)
            if cached is not None and cached.expires_at > time.monotonic():
                return cached

        # Direct Bearer bypass: no Dashboard /login exchange
        if token_type == "bearer":
            session = _DashboardSession(
                jwe_token="",
                csrf_token=None,
                expires_at=time.monotonic() + JWE_TTL_SECONDS,
                cookies={},
                use_bearer=True,
            )
            self._jwe_sessions[cache_key] = session
            return session

        # Pre-authenticated JWE session: no Dashboard /login exchange
        if token_type == "jwe":
            session = _DashboardSession(
                jwe_token=token,
                csrf_token=None,
                expires_at=time.monotonic() + JWE_TTL_SECONDS,
                cookies={"jweToken": token} if token else {},
                use_bearer=False,
            )
            self._jwe_sessions[cache_key] = session
            return session

        cookies: dict[str, str] = {}
        csrf_token: str | None = None
        status_csrf, hdrs_csrf, body_csrf = await self._raw_http(
            actor,
            target,
            tunnel_target_id,
            tunnel_id,
            tls_verify,
            timeout_seconds,
            request_id,
            "GET",
            _join_path(base_path, "/api/v1/csrftoken/login"),
            headers=[(b"Accept", b"application/json")],
        )
        cookies.update(_parse_set_cookies(hdrs_csrf))
        if status_csrf == 200:
            with contextlib.suppress(Exception):
                csrf_token = str(json.loads(body_csrf).get("token") or "") or None

        login_headers: list[tuple[bytes, bytes]] = [
            (b"Content-Type", b"application/json"),
            (b"Accept", b"application/json"),
        ]
        if csrf_token:
            login_headers.append((b"X-CSRF-TOKEN", csrf_token.encode("ascii")))
        if cookies:
            cookie_str = "; ".join(f"{k}={v}" for k, v in cookies.items())
            login_headers.append((b"Cookie", cookie_str.encode("latin-1")))

        status_login, hdrs_login, body_login = await self._raw_http(
            actor,
            target,
            tunnel_target_id,
            tunnel_id,
            tls_verify,
            timeout_seconds,
            request_id,
            "POST",
            _join_path(base_path, "/api/v1/login"),
            headers=login_headers,
            body=json.dumps({"token": token}).encode("utf-8"),
        )
        cookies.update(_parse_set_cookies(hdrs_login))

        parsed_login: Any = None
        with contextlib.suppress(Exception):
            parsed_login = json.loads(body_login) if body_login else {}

        err_msg, err_code = _extract_dashboard_errors(parsed_login)
        if (
            status_login in (401, 403)
            or err_code in (401, 403)
            or (err_msg and "UNAUTHORIZED" in err_msg.upper())
        ):
            raise TesterError(
                "k8s_flags.unauthorized",
                f"Kubernetes Dashboard rejected the provided token ({err_msg or f'HTTP {status_login}'}).",
                401,
            )
        if status_login in (404, 405) and token_type in ("auto", "bearer"):
            # Endpoint /api/v1/login does not exist in this dashboard setup (e.g. skip-login or v7 behind proxy)
            session = _DashboardSession(
                jwe_token="",
                csrf_token=csrf_token,
                expires_at=time.monotonic() + JWE_TTL_SECONDS,
                cookies=cookies,
                use_bearer=True,
            )
            self._jwe_sessions[cache_key] = session
            return session
        if status_login >= 400:
            raise TesterError(
                "k8s_flags.login_failed",
                f"Dashboard login returned HTTP {status_login}: {err_msg or body_login[:300].decode('utf-8', 'replace')}",
                502,
            )

        jwe_token = ""
        if isinstance(parsed_login, dict):
            jwe_token = str(
                parsed_login.get("jweToken") or parsed_login.get("token") or ""
            ).strip()
        if not jwe_token:
            jwe_token = cookies.get("jweToken", "").strip()

        if err_msg and not jwe_token:
            raise TesterError(
                "k8s_flags.login_failed",
                f"Dashboard login failed: {err_msg}",
                502,
            )

        use_bearer = False
        if not jwe_token:
            if token_type == "dashboard_token":
                ctype = _header(hdrs_login, b"content-type") or "unknown"
                snippet = body_login[:180].decode("utf-8", "replace").strip()
                raise TesterError(
                    "k8s_flags.login_failed",
                    f"Dashboard login did not return a jweToken (HTTP {status_login}, "
                    f"content-type: {ctype}, body: {snippet or '<empty>'}). "
                    "Select 'Bearer Token' in the Token Type dropdown if this cluster accepts direct Bearer headers.",
                    502,
                )
            # Auto fallback to Bearer header
            use_bearer = True

        if jwe_token:
            cookies["jweToken"] = jwe_token

        session = _DashboardSession(
            jwe_token=jwe_token,
            csrf_token=csrf_token,
            expires_at=time.monotonic() + JWE_TTL_SECONDS,
            cookies=cookies,
            use_bearer=use_bearer,
        )
        if len(self._jwe_sessions) >= MAX_JWE_SESSIONS:
            self._jwe_sessions.clear()
        self._jwe_sessions[cache_key] = session
        return session

    def _dashboard_auth_headers(
        self, session: _DashboardSession, token: str
    ) -> list[tuple[bytes, bytes]]:
        headers: list[tuple[bytes, bytes]] = [(b"Accept", b"application/json")]
        if session.jwe_token:
            headers.append((b"jweToken", session.jwe_token.encode("ascii")))
        if session.cookies:
            cookie_str = "; ".join(f"{k}={v}" for k, v in session.cookies.items())
            headers.append((b"Cookie", cookie_str.encode("latin-1")))
        if session.use_bearer and token:
            headers.append((b"Authorization", f"Bearer {token}".encode()))
        return headers

    async def _dashboard_csrf(
        self,
        actor: Actor,
        target: _Target,
        base_path: str,
        tunnel_target_id: str | None,
        tunnel_id: str | None,
        tls_verify: bool,
        timeout_seconds: float,
        session: _DashboardSession,
        token: str,
        request_id: str,
    ) -> str | None:
        for path in ("/api/v1/csrftoken/app", "/api/v1/csrftoken/login"):
            st, _, bd = await self._raw_http(
                actor,
                target,
                tunnel_target_id,
                tunnel_id,
                tls_verify,
                timeout_seconds,
                request_id,
                "GET",
                _join_path(base_path, path),
                headers=self._dashboard_auth_headers(session, token),
            )
            if st == 200:
                with contextlib.suppress(Exception):
                    tok = str(json.loads(bd).get("token") or "")
                    if tok:
                        return tok
        return session.csrf_token

    async def _k8s_json(
        self,
        actor: Actor,
        conn: K8sConnectionFields,
        target: _Target,
        base_path: str,
        mode: ResolvedApiMode,
        method: str,
        api_path: str,
        request_id: str,
        *,
        accept: str = "application/json",
        content_type: str | None = None,
        body: Any | None = None,
    ) -> tuple[int, dict[str, Any]]:
        tt_id, t_id = _normalize_tunnel(conn.tunnel_target_id, conn.tunnel_id)
        payload_bytes: bytes | None = None
        if body is not None:
            payload_bytes = (
                body.encode("utf-8")
                if isinstance(body, str)
                else json.dumps(body).encode("utf-8")
            )

        if mode == "apiserver":
            cleaned_token = _clean_token(conn.token)
            headers: list[tuple[bytes, bytes]] = [(b"Accept", accept.encode("ascii"))]
            if cleaned_token:
                headers.append((b"Authorization", f"Bearer {cleaned_token}".encode()))
            if content_type:
                headers.append((b"Content-Type", content_type.encode("ascii")))
            status, _, raw = await self._raw_http(
                actor,
                target,
                tt_id,
                t_id,
                conn.tls_verify,
                conn.timeout_seconds,
                request_id,
                method,
                _join_path(base_path, api_path),
                headers=headers,
                body=payload_bytes,
            )
            data = _safe_json_loads(raw)
            return status, data

        # Dashboard mode with auto-refresh on 401
        cleaned_token = _clean_token(conn.token)
        for attempt in range(2):
            session = await self._dashboard_login(
                actor,
                target,
                base_path,
                tt_id,
                t_id,
                conn.tls_verify,
                conn.timeout_seconds,
                cleaned_token,
                conn.token_type,
                request_id,
                force_refresh=(attempt == 1),
            )
            headers = self._dashboard_auth_headers(session, cleaned_token)
            if method in ("POST", "PUT", "PATCH", "DELETE"):
                csrf = await self._dashboard_csrf(
                    actor,
                    target,
                    base_path,
                    tt_id,
                    t_id,
                    conn.tls_verify,
                    conn.timeout_seconds,
                    session,
                    cleaned_token,
                    request_id,
                )
                if csrf:
                    headers.append((b"X-CSRF-TOKEN", csrf.encode("ascii")))
            if content_type:
                headers.append((b"Content-Type", content_type.encode("ascii")))
            status, _, raw = await self._raw_http(
                actor,
                target,
                tt_id,
                t_id,
                conn.tls_verify,
                conn.timeout_seconds,
                request_id,
                method,
                _join_path(base_path, api_path),
                headers=headers,
                body=payload_bytes,
            )
            if status == 401 and attempt == 0:
                continue
            data = _safe_json_loads(raw)
            return status, data

        raise TesterError(
            "k8s_flags.unauthorized", "Dashboard authentication failed.", 401
        )

    async def _resolve_mode(
        self,
        actor: Actor,
        conn: K8sConnectionFields,
        target: _Target,
        base_path: str,
        request_id: str,
    ) -> ResolvedApiMode:
        if conn.api_mode in ("dashboard", "apiserver"):
            return conn.api_mode

        tt_id, t_id = _normalize_tunnel(conn.tunnel_target_id, conn.tunnel_id)
        mkey = (f"{target.url}:{base_path}", tt_id, t_id)
        cached = self._mode_cache.get(mkey)
        if cached is not None and cached.expires_at > time.monotonic():
            return cached.mode

        # Probe 1: Kubernetes Dashboard CSRF endpoint
        st_csrf, _, bd_csrf = await self._raw_http(
            actor,
            target,
            tt_id,
            t_id,
            conn.tls_verify,
            min(conn.timeout_seconds, 10.0),
            request_id,
            "GET",
            _join_path(base_path, "/api/v1/csrftoken/login"),
            headers=[(b"Accept", b"application/json")],
        )
        if st_csrf == 200:
            with contextlib.suppress(Exception):
                parsed = json.loads(bd_csrf)
                if isinstance(parsed, dict) and "token" in parsed:
                    self._mode_cache[mkey] = _ModeEntry(
                        "dashboard", time.monotonic() + MODE_CACHE_TTL_SECONDS
                    )
                    return "dashboard"

        # Probe 2: Kubernetes API server namespaces (metadata-only)
        cleaned_token = _clean_token(conn.token)
        hdrs: list[tuple[bytes, bytes]] = [(b"Accept", METADATA_ACCEPT.encode("ascii"))]
        if conn.token_type == "jwe" and cleaned_token:
            hdrs.append((b"jweToken", cleaned_token.encode("ascii")))
            hdrs.append((b"Cookie", f"jweToken={cleaned_token}".encode("latin-1")))
        elif cleaned_token:
            hdrs.append((b"Authorization", f"Bearer {cleaned_token}".encode()))
        st_api, _, bd_api = await self._raw_http(
            actor,
            target,
            tt_id,
            t_id,
            conn.tls_verify,
            min(conn.timeout_seconds, 10.0),
            request_id,
            "GET",
            _join_path(base_path, "/api/v1/namespaces?limit=1"),
            headers=hdrs,
        )
        if st_api in (200, 401, 403):
            with contextlib.suppress(Exception):
                parsed = json.loads(bd_api)
                if isinstance(parsed, dict) and parsed.get("kind") in (
                    "NamespaceList",
                    "PartialObjectMetadataList",
                    "Status",
                ):
                    self._mode_cache[mkey] = _ModeEntry(
                        "apiserver", time.monotonic() + MODE_CACHE_TTL_SECONDS
                    )
                    return "apiserver"

        # Probe 3: Skip-login Kubernetes Dashboard `/api/v1/namespace`
        st_ns, _, bd_ns = await self._raw_http(
            actor,
            target,
            tt_id,
            t_id,
            conn.tls_verify,
            min(conn.timeout_seconds, 10.0),
            request_id,
            "GET",
            _join_path(base_path, "/api/v1/namespace"),
            headers=[(b"Accept", b"application/json")],
        )
        if st_ns == 200:
            with contextlib.suppress(Exception):
                parsed = json.loads(bd_ns)
                if isinstance(parsed, dict) and "namespaces" in parsed:
                    self._mode_cache[mkey] = _ModeEntry(
                        "dashboard", time.monotonic() + MODE_CACHE_TTL_SECONDS
                    )
                    return "dashboard"

        # Default to apiserver if unknown
        return "apiserver"

    def _raise_k8s_error(self, status: int, data: dict[str, Any], action: str) -> None:
        msg = str(data.get("message") or data.get("error") or f"HTTP {status}")
        if status == 401:
            raise TesterError("k8s_flags.unauthorized", f"Unauthorized: {msg}", 401)
        if status == 403:
            raise TesterError(
                "k8s_flags.forbidden", f"RBAC forbidden ({action}): {msg}", 403
            )
        if status == 404:
            raise TesterError(
                "k8s_flags.not_found", f"Resource not found ({action}): {msg}", 404
            )
        if status == 409:
            raise TesterError(
                "k8s_flags.conflict",
                f"ConfigMap was modified concurrently (409 Conflict). Reload before saving: {msg}",
                409,
            )
        raise TesterError(
            "k8s_flags.upstream_error",
            f"Kubernetes {action} failed ({status}): {msg}",
            502,
        )

    async def _audit(
        self,
        actor: Actor,
        action: str,
        outcome: str,
        request_id: str,
        details: dict[str, Any],
    ) -> None:
        def write(conn: Any) -> None:
            record_audit(
                conn,
                action,
                outcome,
                request_id,
                actor_user_id=actor.user_id,
                team_id=actor.team_id,
                credential=actor.credential,
                details=details,
            )

        with contextlib.suppress(Exception):
            await self.writer.execute_write(write)

    async def connect(
        self, actor: Actor, data: K8sConnectionFields, request_id: str
    ) -> ConnectResponse:
        started = time.perf_counter()
        target, base_path, ns_hint = normalize_k8s_url(data.url)
        mode = await self._resolve_mode(actor, data, target, base_path, request_id)
        namespaces: list[str] = []

        if mode == "apiserver":
            st, body = await self._k8s_json(
                actor,
                data,
                target,
                base_path,
                mode,
                "GET",
                "/api/v1/namespaces?limit=500",
                request_id,
                accept=METADATA_ACCEPT,
            )
            if st >= 400:
                self._raise_k8s_error(st, body, "connect")
            if "raw" in body and body["raw"].startswith(
                ("<html", "<!doctype", "<!DOCTYPE")
            ):
                raise TesterError(
                    "k8s_flags.invalid_endpoint",
                    "The endpoint returned an HTML page instead of Kubernetes API JSON. "
                    "Ensure your URL points to the Kubernetes API server root.",
                    502,
                )
            if st == 200:
                namespaces = sorted(
                    str((item.get("metadata") or {}).get("name") or "")
                    for item in body.get("items") or []
                    if (item.get("metadata") or {}).get("name")
                )
        else:
            st, body = await self._k8s_json(
                actor,
                data,
                target,
                base_path,
                mode,
                "GET",
                "/api/v1/namespace?itemsPerPage=250&page=1",
                request_id,
            )
            if st >= 400:
                self._raise_k8s_error(st, body, "connect")
            if "raw" in body and body["raw"].startswith(
                ("<html", "<!doctype", "<!DOCTYPE")
            ):
                raise TesterError(
                    "k8s_flags.invalid_endpoint",
                    "The endpoint returned an HTML page instead of Kubernetes Dashboard API JSON. "
                    "Ensure your URL points to the Kubernetes Dashboard or API server.",
                    502,
                )
            if st == 200:
                namespaces = sorted(
                    str((item.get("objectMeta") or {}).get("name") or "")
                    for item in body.get("namespaces") or []
                    if (item.get("objectMeta") or {}).get("name")
                )

        latency = int((time.perf_counter() - started) * 1000)
        await self._audit(
            actor,
            "k8s_flags.connect",
            "success",
            request_id,
            {"host": target.host, "mode": mode, "latencyMs": latency},
        )
        return ConnectResponse(
            ok=True,
            resolved_mode=mode,
            base_url=target.url.rstrip("/"),
            detected_namespace=ns_hint
            or (
                namespaces[0]
                if namespaces
                and data.namespace == "default"
                and "default" not in namespaces
                else None
            ),
            namespaces=namespaces,
            latency_ms=latency,
        )

    async def list_configmaps(
        self, actor: Actor, req: ListConfigMapsRequest, request_id: str
    ) -> ListConfigMapsResponse:
        started = time.perf_counter()
        conn = K8sConnectionFields(
            url=req.url,
            token=req.token,
            namespace=req.namespace,
            api_mode=req.api_mode,
            token_type=req.token_type,
            tunnel_target_id=req.tunnel_target_id,
            tunnel_id=req.tunnel_id,
            tls_verify=req.tls_verify,
            timeout_seconds=req.timeout_seconds,
        )
        target, base_path, _ = normalize_k8s_url(conn.url)
        mode = await self._resolve_mode(actor, conn, target, base_path, request_id)
        ns = quote(req.namespace.strip() or "default", safe="")
        limit = max(1, min(req.limit, 500))
        items: list[ConfigMapListItem] = []

        if mode == "apiserver":
            st, body = await self._k8s_json(
                actor,
                conn,
                target,
                base_path,
                mode,
                "GET",
                f"/api/v1/namespaces/{ns}/configmaps?limit={limit}",
                request_id,
                accept=METADATA_ACCEPT,
            )
            if st >= 400:
                self._raise_k8s_error(st, body, "list configmaps")
            for raw in body.get("items") or []:
                meta = raw.get("metadata") or {}
                name = str(meta.get("name") or "")
                if not name:
                    continue
                items.append(
                    ConfigMapListItem(
                        name=name,
                        namespace=str(meta.get("namespace") or req.namespace),
                        resource_version=str(meta.get("resourceVersion") or ""),
                        creation_timestamp=meta.get("creationTimestamp"),
                    )
                )
        else:
            query = f"itemsPerPage={limit}&page=1"
            if req.search and req.search.strip():
                query += f"&filterBy=name,{quote(req.search.strip(), safe='')}"
            st, body = await self._k8s_json(
                actor,
                conn,
                target,
                base_path,
                mode,
                "GET",
                f"/api/v1/configmap/{ns}?{query}",
                request_id,
            )
            if st >= 400:
                self._raise_k8s_error(st, body, "list configmaps")
            for raw in body.get("items") or []:
                meta = raw.get("objectMeta") or raw.get("metadata") or {}
                name = str(meta.get("name") or "")
                if not name:
                    continue
                data_keys = (
                    list((raw.get("data") or {}).keys())
                    if isinstance(raw.get("data"), dict)
                    else []
                )
                items.append(
                    ConfigMapListItem(
                        name=name,
                        namespace=str(meta.get("namespace") or req.namespace),
                        resource_version=str(meta.get("resourceVersion") or ""),
                        keys_count=len(data_keys),
                        data_keys=data_keys,
                        creation_timestamp=meta.get("creationTimestamp"),
                    )
                )

        if req.search and req.search.strip():
            q = req.search.strip().lower()
            items = [item for item in items if q in item.name.lower()]
        items.sort(key=lambda i: i.name)

        return ListConfigMapsResponse(
            resolved_mode=mode,
            namespace=req.namespace.strip() or "default",
            items=items,
            metadata_only=(mode == "apiserver"),
            latency_ms=int((time.perf_counter() - started) * 1000),
        )

    async def _discover_linked_workloads(
        self,
        actor: Actor,
        conn: K8sConnectionFields,
        target: _Target,
        base_path: str,
        mode: ResolvedApiMode,
        namespace: str,
        configmap_name: str,
        request_id: str,
    ) -> list[WorkloadRef]:
        ns = quote(namespace, safe="")
        refs: list[WorkloadRef] = []
        kinds: tuple[tuple[WorkloadKind, str, str], ...] = (
            ("Deployment", "deployments", "deployment"),
            ("StatefulSet", "statefulsets", "statefulset"),
            ("DaemonSet", "daemonsets", "daemonset"),
        )

        if mode == "apiserver":
            for kind, plural, _ in kinds:
                st, body = await self._k8s_json(
                    actor,
                    conn,
                    target,
                    base_path,
                    mode,
                    "GET",
                    f"/apis/apps/v1/namespaces/{ns}/{plural}?limit=200",
                    request_id,
                )
                if st >= 400:
                    continue
                for item in body.get("items") or []:
                    spec = item.get("spec") or {}
                    pod_spec = (spec.get("template") or {}).get("spec") or {}
                    sources = _extract_cm_references(pod_spec, configmap_name)
                    if not sources:
                        continue
                    w_state, selector = _summarize_workload_state(kind, item)
                    refs.append(
                        WorkloadRef(
                            kind=kind,
                            name=w_state.name,
                            namespace=namespace,
                            replicas=w_state.desired,
                            ready_replicas=w_state.ready,
                            updated_replicas=w_state.updated,
                            available_replicas=w_state.available,
                            label_selector=selector,
                            restarted_at=w_state.restarted_at,
                            reference_sources=sources,
                        )
                    )
            return refs

        # Dashboard mode: list names, then inspect raw manifests concurrently (bounded)
        sem = asyncio.Semaphore(4)

        async def inspect_raw(kind: WorkloadKind, dash_kind: str, wname: str) -> None:
            async with sem:
                st_r, raw = await self._k8s_json(
                    actor,
                    conn,
                    target,
                    base_path,
                    mode,
                    "GET",
                    f"/api/v1/_raw/{dash_kind}/namespace/{ns}/name/{quote(wname, safe='')}",
                    request_id,
                )
                if st_r >= 400:
                    return
                pod_spec = ((raw.get("spec") or {}).get("template") or {}).get(
                    "spec"
                ) or {}
                sources = _extract_cm_references(pod_spec, configmap_name)
                if not sources:
                    return
                w_state, selector = _summarize_workload_state(kind, raw)
                refs.append(
                    WorkloadRef(
                        kind=kind,
                        name=w_state.name,
                        namespace=namespace,
                        replicas=w_state.desired,
                        ready_replicas=w_state.ready,
                        updated_replicas=w_state.updated,
                        available_replicas=w_state.available,
                        label_selector=selector,
                        restarted_at=w_state.restarted_at,
                        reference_sources=sources,
                    )
                )

        tasks: list[asyncio.Task[None]] = []
        for kind, _, dash_kind in kinds:
            st_l, body_l = await self._k8s_json(
                actor,
                conn,
                target,
                base_path,
                mode,
                "GET",
                f"/api/v1/{dash_kind}/{ns}?itemsPerPage=40&page=1",
                request_id,
            )
            if st_l >= 400:
                continue
            list_key = f"{dash_kind}s"
            items_list = body_l.get(list_key) or body_l.get("items") or []
            for item in items_list[:30]:
                wname = str((item.get("objectMeta") or {}).get("name") or "")
                if wname:
                    tasks.append(
                        asyncio.create_task(inspect_raw(kind, dash_kind, wname))
                    )
        if tasks:
            await asyncio.gather(*tasks)
        refs.sort(key=lambda r: (r.kind, r.name))
        return refs

    async def get_configmap(
        self, actor: Actor, req: GetConfigMapRequest, request_id: str
    ) -> ConfigMapDetailResponse:
        started = time.perf_counter()
        conn = K8sConnectionFields(
            url=req.url,
            token=req.token,
            namespace=req.namespace,
            api_mode=req.api_mode,
            token_type=req.token_type,
            tunnel_target_id=req.tunnel_target_id,
            tunnel_id=req.tunnel_id,
            tls_verify=req.tls_verify,
            timeout_seconds=req.timeout_seconds,
        )
        target, base_path, _ = normalize_k8s_url(conn.url)
        mode = await self._resolve_mode(actor, conn, target, base_path, request_id)
        ns = quote(req.namespace.strip() or "default", safe="")
        cm_name = quote(req.name.strip(), safe="")

        raw_cm: dict[str, Any]
        if mode == "apiserver":
            st, raw_cm = await self._k8s_json(
                actor,
                conn,
                target,
                base_path,
                mode,
                "GET",
                f"/api/v1/namespaces/{ns}/configmaps/{cm_name}",
                request_id,
            )
            if st >= 400:
                self._raise_k8s_error(st, raw_cm, f"get configmap {req.name}")
            meta = raw_cm.get("metadata") or {}
        else:
            st, raw_cm = await self._k8s_json(
                actor,
                conn,
                target,
                base_path,
                mode,
                "GET",
                f"/api/v1/_raw/configmap/namespace/{ns}/name/{cm_name}",
                request_id,
            )
            if st >= 400:
                st2, dash_cm = await self._k8s_json(
                    actor,
                    conn,
                    target,
                    base_path,
                    mode,
                    "GET",
                    f"/api/v1/configmap/{ns}/{cm_name}",
                    request_id,
                )
                if st2 >= 400:
                    self._raise_k8s_error(st2, dash_cm, f"get configmap {req.name}")
                raw_cm = dash_cm
            meta = raw_cm.get("metadata") or raw_cm.get("objectMeta") or {}

        rv = str(meta.get("resourceVersion") or "")
        if req.known_resource_version and rv and req.known_resource_version == rv:
            return ConfigMapDetailResponse(
                resolved_mode=mode,
                name=req.name,
                namespace=req.namespace.strip() or "default",
                resource_version=rv,
                not_modified=True,
                latency_ms=int((time.perf_counter() - started) * 1000),
            )

        data_map = {str(k): str(v) for k, v in (raw_cm.get("data") or {}).items()}
        bin_keys = sorted(str(k) for k in (raw_cm.get("binaryData") or {}))
        workloads: list[WorkloadRef] = []
        if req.include_workloads:
            workloads = await self._discover_linked_workloads(
                actor,
                conn,
                target,
                base_path,
                mode,
                req.namespace.strip() or "default",
                req.name.strip(),
                request_id,
            )

        return ConfigMapDetailResponse(
            resolved_mode=mode,
            name=req.name.strip(),
            namespace=req.namespace.strip() or "default",
            resource_version=rv,
            not_modified=False,
            data=data_map,
            binary_data_keys=bin_keys,
            linked_workloads=workloads,
            latency_ms=int((time.perf_counter() - started) * 1000),
        )

    async def update_and_restart(
        self, actor: Actor, req: UpdateAndRestartRequest, request_id: str
    ) -> UpdateAndRestartResponse:
        started = time.perf_counter()
        conn = K8sConnectionFields(
            url=req.url,
            token=req.token,
            namespace=req.namespace,
            api_mode=req.api_mode,
            token_type=req.token_type,
            tunnel_target_id=req.tunnel_target_id,
            tunnel_id=req.tunnel_id,
            tls_verify=req.tls_verify,
            timeout_seconds=req.timeout_seconds,
        )
        target, base_path, _ = normalize_k8s_url(conn.url)
        mode = await self._resolve_mode(actor, conn, target, base_path, request_id)
        namespace = req.namespace.strip() or "default"
        ns = quote(namespace, safe="")
        cm_name = quote(req.name.strip(), safe="")

        new_rv = ""
        if mode == "apiserver":
            patch_body: dict[str, Any] = {"data": {req.key: req.value}}
            if req.resource_version:
                patch_body["metadata"] = {"resourceVersion": req.resource_version}
            st, res_body = await self._k8s_json(
                actor,
                conn,
                target,
                base_path,
                mode,
                "PATCH",
                f"/api/v1/namespaces/{ns}/configmaps/{cm_name}",
                request_id,
                content_type="application/strategic-merge-patch+json",
                body=patch_body,
            )
            if st >= 400:
                self._raise_k8s_error(st, res_body, f"update configmap {req.name}")
            new_rv = str((res_body.get("metadata") or {}).get("resourceVersion") or "")
        else:
            st_get, raw_cm = await self._k8s_json(
                actor,
                conn,
                target,
                base_path,
                mode,
                "GET",
                f"/api/v1/_raw/configmap/namespace/{ns}/name/{cm_name}",
                request_id,
            )
            if st_get >= 400:
                self._raise_k8s_error(st_get, raw_cm, f"fetch configmap {req.name}")
            meta = raw_cm.get("metadata") or {}
            current_rv = str(meta.get("resourceVersion") or "")
            if (
                req.resource_version
                and current_rv
                and req.resource_version != current_rv
            ):
                raise TesterError(
                    "k8s_flags.conflict",
                    "ConfigMap changed on the cluster while editing. Reload before saving.",
                    409,
                )
            data_dict = dict(raw_cm.get("data") or {})
            data_dict[req.key] = req.value
            raw_cm["data"] = data_dict
            st_put, put_body = await self._k8s_json(
                actor,
                conn,
                target,
                base_path,
                mode,
                "PUT",
                f"/api/v1/_raw/configmap/namespace/{ns}/name/{cm_name}",
                request_id,
                content_type="application/json",
                body=raw_cm,
            )
            if st_put >= 400:
                self._raise_k8s_error(st_put, put_body, f"update configmap {req.name}")
            new_rv = str((put_body.get("metadata") or {}).get("resourceVersion") or "")

        restarted: list[RestartedWorkloadResult] = []
        if req.auto_restart and req.workloads:
            ts = datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
            for w in req.workloads:
                wname = quote(w.name.strip(), safe="")
                try:
                    if mode == "apiserver":
                        plural = _workload_plural(w.kind)
                        patch_w = {
                            "spec": {
                                "template": {
                                    "metadata": {
                                        "annotations": {RESTART_ANNOTATION: ts}
                                    }
                                }
                            }
                        }
                        st_w, w_body = await self._k8s_json(
                            actor,
                            conn,
                            target,
                            base_path,
                            mode,
                            "PATCH",
                            f"/apis/apps/v1/namespaces/{ns}/{plural}/{wname}",
                            request_id,
                            content_type="application/strategic-merge-patch+json",
                            body=patch_w,
                        )
                        if st_w >= 400:
                            self._raise_k8s_error(
                                st_w, w_body, f"restart {w.kind} {w.name}"
                            )
                    else:
                        dash_kind = w.kind.lower()
                        st_rg, raw_w = await self._k8s_json(
                            actor,
                            conn,
                            target,
                            base_path,
                            mode,
                            "GET",
                            f"/api/v1/_raw/{dash_kind}/namespace/{ns}/name/{wname}",
                            request_id,
                        )
                        if st_rg >= 400:
                            self._raise_k8s_error(
                                st_rg, raw_w, f"fetch {w.kind} {w.name}"
                            )
                        spec = raw_w.setdefault("spec", {})
                        tmpl = spec.setdefault("template", {})
                        tmeta = tmpl.setdefault("metadata", {})
                        ann = tmeta.setdefault("annotations", {})
                        ann[RESTART_ANNOTATION] = ts
                        st_rp, w_body = await self._k8s_json(
                            actor,
                            conn,
                            target,
                            base_path,
                            mode,
                            "PUT",
                            f"/api/v1/_raw/{dash_kind}/namespace/{ns}/name/{wname}",
                            request_id,
                            content_type="application/json",
                            body=raw_w,
                        )
                        if st_rp >= 400:
                            self._raise_k8s_error(
                                st_rp, w_body, f"restart {w.kind} {w.name}"
                            )

                    w_state, selector = _summarize_workload_state(w.kind, w_body)
                    restarted.append(
                        RestartedWorkloadResult(
                            kind=w.kind,
                            name=w.name,
                            namespace=namespace,
                            restarted_at=ts,
                            label_selector=selector,
                            target_generation=w_state.generation,
                            desired_replicas=w_state.desired,
                        )
                    )
                except TesterError as exc:
                    restarted.append(
                        RestartedWorkloadResult(
                            kind=w.kind,
                            name=w.name,
                            namespace=namespace,
                            restarted_at=ts,
                            error=exc.message,
                        )
                    )

        await self._audit(
            actor,
            "k8s_flags.update_configmap",
            "success",
            request_id,
            {
                "namespace": namespace,
                "configmap": req.name,
                "key": req.key,
                "restarted": [f"{w.kind}/{w.name}" for w in restarted if not w.error],
            },
        )
        return UpdateAndRestartResponse(
            ok=True,
            resolved_mode=mode,
            name=req.name.strip(),
            namespace=namespace,
            resource_version=new_rv,
            restarted_workloads=restarted,
            latency_ms=int((time.perf_counter() - started) * 1000),
        )

    async def rollout_status(
        self, actor: Actor, req: RolloutStatusRequest, request_id: str
    ) -> RolloutStatusResponse:
        started = time.perf_counter()
        conn = K8sConnectionFields(
            url=req.url,
            token=req.token,
            namespace=req.namespace,
            api_mode=req.api_mode,
            token_type=req.token_type,
            tunnel_target_id=req.tunnel_target_id,
            tunnel_id=req.tunnel_id,
            tls_verify=req.tls_verify,
            timeout_seconds=req.timeout_seconds,
        )
        target, base_path, _ = normalize_k8s_url(conn.url)
        mode = await self._resolve_mode(actor, conn, target, base_path, request_id)
        namespace = req.namespace.strip() or "default"
        ns = quote(namespace, safe="")

        workload_states: list[WorkloadRolloutState] = []
        pods_by_name: dict[str, PodSummary] = {}

        async def inspect_one(w: WorkloadTargetInput) -> None:
            wname = quote(w.name.strip(), safe="")
            if mode == "apiserver":
                plural = _workload_plural(w.kind)
                st_w, raw_w = await self._k8s_json(
                    actor,
                    conn,
                    target,
                    base_path,
                    mode,
                    "GET",
                    f"/apis/apps/v1/namespaces/{ns}/{plural}/{wname}",
                    request_id,
                )
                if st_w >= 400:
                    self._raise_k8s_error(st_w, raw_w, f"get {w.kind} {w.name}")
                w_state, selector = _summarize_workload_state(w.kind, raw_w)
                pods_list: list[PodSummary] = []
                if selector:
                    st_p, pods_body = await self._k8s_json(
                        actor,
                        conn,
                        target,
                        base_path,
                        mode,
                        "GET",
                        f"/api/v1/namespaces/{ns}/pods?labelSelector={quote(selector, safe='')}&limit=100",
                        request_id,
                    )
                    if st_p < 400:
                        pods_list = [
                            _project_pod(item, w.name)
                            for item in pods_body.get("items") or []
                        ]
            else:
                dash_kind = w.kind.lower()
                st_w, raw_w = await self._k8s_json(
                    actor,
                    conn,
                    target,
                    base_path,
                    mode,
                    "GET",
                    f"/api/v1/_raw/{dash_kind}/namespace/{ns}/name/{wname}",
                    request_id,
                )
                if st_w >= 400:
                    self._raise_k8s_error(st_w, raw_w, f"get {w.kind} {w.name}")
                w_state, _ = _summarize_workload_state(w.kind, raw_w)
                st_d, dash_detail = await self._k8s_json(
                    actor,
                    conn,
                    target,
                    base_path,
                    mode,
                    "GET",
                    f"/api/v1/{dash_kind}/{ns}/{wname}",
                    request_id,
                )
                pods_list = []
                if st_d < 400:
                    raw_pods = (
                        (dash_detail.get("podList") or {}).get("pods")
                        or dash_detail.get("pods")
                        or []
                    )
                    pods_list = [
                        _project_dashboard_pod(item, w.name) for item in raw_pods
                    ]

            any_terminating = any(p.terminating for p in pods_list)
            any_unready = any(not p.ready for p in pods_list)
            pods_complete = (w_state.desired == 0 and len(pods_list) == 0) or (
                not any_terminating
                and not any_unready
                and len(pods_list) >= w_state.desired
            )
            final_state = WorkloadRolloutState(
                kind=w_state.kind,
                name=w_state.name,
                desired=w_state.desired,
                updated=w_state.updated,
                ready=w_state.ready,
                available=w_state.available,
                generation=w_state.generation,
                observed_generation=w_state.observed_generation,
                rollout_complete=(w_state.rollout_complete and pods_complete),
                restarted_at=w_state.restarted_at,
            )
            workload_states.append(final_state)
            for p in pods_list:
                pods_by_name[p.name] = p

        await asyncio.gather(*(inspect_one(w) for w in req.workloads))

        pods = sorted(pods_by_name.values(), key=lambda p: p.name)
        workload_states.sort(key=lambda w: (w.kind, w.name))
        summary = RolloutSummaryCounts(
            desired=sum(w.desired for w in workload_states),
            updated=sum(w.updated for w in workload_states),
            ready=sum(w.ready for w in workload_states),
            available=sum(w.available for w in workload_states),
            terminating=sum(1 for p in pods if p.terminating),
            total_pods=len(pods),
        )
        all_ready = bool(workload_states) and all(
            w.rollout_complete for w in workload_states
        )

        return RolloutStatusResponse(
            resolved_mode=mode,
            namespace=namespace,
            all_ready=all_ready,
            workloads=workload_states,
            pods=pods,
            summary=summary,
            latency_ms=int((time.perf_counter() - started) * 1000),
        )
