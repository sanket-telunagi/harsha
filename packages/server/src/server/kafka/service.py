"""Kafka inspection, consume & produce service with direct or SSH-tunneled routing.

Routes through the exact same SSH server origin (`tunnel_id` / `"tunnel:<id>"`)
or pinned target (`tunnel_target_id` / `"target:<id>"`) pattern as DB & Kubernetes.
"""

from __future__ import annotations

import asyncio
import contextlib
import ssl
import time
from collections.abc import Callable
from typing import Any

from server.auth.actor import Actor
from server.auth.throttle import record_audit
from server.database.connection import open_connection
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.kafka.protocol import KafkaWireClient, Transport
from server.kafka.schemas import (
    KafkaBrokerInfo,
    KafkaConnectionFields,
    KafkaConsumeRequest,
    KafkaConsumeResponse,
    KafkaDescribeTopicRequest,
    KafkaMessageView,
    KafkaPartitionInfo,
    KafkaProduceRequest,
    KafkaProduceResponse,
    KafkaTestResponse,
    KafkaTopicDetailResponse,
    KafkaTopicsResponse,
    KafkaTopicSummary,
)
from server.paths import get_db_path
from server.ssh.service import normalize_tunnel_route
from server.tunnels.access import Principal
from server.tunnels.leases import Lease, TunnelManager

MAX_PRODUCE_BYTES = 256 * 1024
MAX_CONSUME_LIMIT = 200
MAX_CONSUME_BYTES = 1024 * 1024


def _parse_brokers(bootstrap: str) -> list[tuple[str, int]]:
    out: list[tuple[str, int]] = []
    for raw in bootstrap.split(","):
        item = raw.strip()
        if not item:
            continue
        if ":" in item:
            host, port_str = item.rsplit(":", 1)
            host = host.strip().strip("[]")
            try:
                port = int(port_str.strip())
            except ValueError as exc:
                raise TesterError(
                    "kafka.invalid_broker", f"Invalid broker port in '{item}'.", 400
                ) from exc
        else:
            host, port = item.strip("[]"), 9092
        if not host or not (1 <= port <= 65535):
            raise TesterError(
                "kafka.invalid_broker", f"Invalid broker address '{item}'.", 400
            )
        out.append((host, port))
    if not out:
        raise TesterError(
            "kafka.invalid_broker", "Enter at least one bootstrap broker (host:port).", 400
        )
    return out


class KafkaService:
    def __init__(
        self,
        writer: DatabaseWriter,
        tunnels: Callable[[], TunnelManager | None] = lambda: None,
    ) -> None:
        self.writer = writer
        self._tunnels = tunnels

    def _audit(
        self,
        actor: Actor,
        action: str,
        request_id: str,
        detail: dict[str, Any],
    ) -> None:
        conn = open_connection(get_db_path())
        try:
            record_audit(
                conn,
                actor_user_id=actor.user_id,
                action=action,
                request_id=request_id,
                detail=detail,
            )
        except Exception:
            pass
        finally:
            conn.close()

    async def _connect_broker(
        self,
        actor: Actor,
        cfg: KafkaConnectionFields,
        host: str,
        port: int,
        request_id: str,
    ) -> tuple[KafkaWireClient, Lease | None, str]:
        tt_id, t_id = normalize_tunnel_route(cfg.tunnel_target_id, cfg.tunnel_id)
        timeout = max(2.0, min(float(cfg.timeout_seconds), 60.0))

        if t_id or tt_id:
            manager = self._tunnels()
            if manager is None:
                raise TesterError(
                    "tunnel.unavailable",
                    "Tunnels aren't running in this server process.",
                    503,
                )
            principal = Principal.from_actor(actor)
            if t_id:
                lease = await manager.acquire_tunnel(
                    principal, t_id, "tcp", request_id
                )
                routed_via = f"tunnel:{t_id}"
                channel = await manager.connect(lease, host=host, port=port)
            else:
                assert tt_id is not None
                lease = await manager.acquire(
                    principal, tt_id, "read", "tcp", request_id
                )
                routed_via = f"target:{tt_id}"
                channel = await manager.connect(lease)

            buf = bytearray()

            async def _read_exact(n: int) -> bytes:
                while len(buf) < n:
                    chunk = await channel.read(max(4096, n - len(buf)))
                    if not chunk:
                        raise ConnectionError("Kafka tunnel channel closed unexpectedly.")
                    buf.extend(chunk)
                out = bytes(buf[:n])
                del buf[:n]
                return out

            async def _write(data: bytes) -> None:
                channel.write(data)
                await channel.drain()

            async def _close() -> None:
                channel.close()
                with contextlib.suppress(Exception):
                    await manager.release(lease, "consumer_closed")

            return KafkaWireClient(Transport(_read_exact, _write, _close), cfg.client_id), lease, routed_via

        ssl_ctx: ssl.SSLContext | None = None
        if cfg.tls:
            ssl_ctx = ssl.create_default_context()
            if not cfg.tls_verify:
                ssl_ctx.check_hostname = False
                ssl_ctx.verify_mode = ssl.CERT_NONE

        try:
            reader, writer = await asyncio.wait_for(
                asyncio.open_connection(host, port, ssl=ssl_ctx), timeout
            )
        except TimeoutError as exc:
            raise TesterError(
                "kafka.connect_timeout", f"Timed out connecting to Kafka {host}:{port}.", 504
            ) from exc
        except OSError as exc:
            raise TesterError(
                "kafka.connect_failed", f"Could not connect to Kafka {host}:{port}: {exc}", 502
            ) from exc

        async def _tcp_read(n: int) -> bytes:
            return await reader.readexactly(n)

        async def _tcp_write(data: bytes) -> None:
            writer.write(data)
            await writer.drain()

        async def _tcp_close() -> None:
            writer.close()
            with contextlib.suppress(Exception):
                await writer.wait_closed()

        return KafkaWireClient(Transport(_tcp_read, _tcp_write, _tcp_close), cfg.client_id), None, "direct"

    async def test(
        self, actor: Actor, cfg: KafkaConnectionFields, request_id: str
    ) -> KafkaTestResponse:
        brokers = _parse_brokers(cfg.bootstrap_servers)
        started = time.monotonic()
        last_err: Exception | None = None
        for host, port in brokers:
            client: KafkaWireClient | None = None
            try:
                client, _, routed_via = await self._connect_broker(
                    actor, cfg, host, port, request_id
                )
                meta = await client.metadata(None, timeout=cfg.timeout_seconds)
                latency_ms = int((time.monotonic() - started) * 1000)
                return KafkaTestResponse(
                    ok=True,
                    brokers=[
                        KafkaBrokerInfo(
                            node_id=int(b["nodeId"]),
                            host=str(b["host"]),
                            port=int(b["port"]),
                        )
                        for b in meta["brokers"]
                    ],
                    topic_count=len(meta["topics"]),
                    controller_id=int(meta["controllerId"]),
                    routed_via=routed_via,
                    latency_ms=latency_ms,
                )
            except Exception as exc:
                last_err = exc
            finally:
                if client is not None:
                    await client.close()
        if isinstance(last_err, TesterError):
            raise last_err
        raise TesterError("kafka.unreachable", f"Kafka unreachable: {last_err}", 502)

    async def list_topics(
        self, actor: Actor, cfg: KafkaConnectionFields, request_id: str
    ) -> KafkaTopicsResponse:
        host, port = _parse_brokers(cfg.bootstrap_servers)[0]
        client, _, routed_via = await self._connect_broker(
            actor, cfg, host, port, request_id
        )
        try:
            meta = await client.metadata(None, timeout=cfg.timeout_seconds)
            topics = [
                KafkaTopicSummary(
                    name=str(t["name"]),
                    partitions=len(t["partitions"]),
                    is_internal=bool(t["isInternal"]),
                )
                for t in meta["topics"]
            ]
            topics.sort(key=lambda t: t.name)
            return KafkaTopicsResponse(topics=topics, routed_via=routed_via)
        finally:
            await client.close()

    async def describe_topic(
        self, actor: Actor, req: KafkaDescribeTopicRequest, request_id: str
    ) -> KafkaTopicDetailResponse:
        topic = req.topic.strip()
        if not topic:
            raise TesterError("kafka.invalid_topic", "Topic name is required.", 400)
        host, port = _parse_brokers(req.connection.bootstrap_servers)[0]
        client, _, routed_via = await self._connect_broker(
            actor, req.connection, host, port, request_id
        )
        try:
            meta = await client.metadata([topic], timeout=req.connection.timeout_seconds)
            matched = next((t for t in meta["topics"] if t["name"] == topic), None)
            if matched is None:
                raise TesterError("kafka.topic_not_found", f"Topic '{topic}' not found.", 404)
            partitions: list[KafkaPartitionInfo] = []
            for p in matched["partitions"]:
                pid = int(p["partition"])
                earliest = await client.list_offset(topic, pid, -2, timeout=req.connection.timeout_seconds)
                latest = await client.list_offset(topic, pid, -1, timeout=req.connection.timeout_seconds)
                partitions.append(
                    KafkaPartitionInfo(
                        partition=pid,
                        leader=int(p["leader"]),
                        replicas=[int(r) for r in p["replicas"]],
                        isr=[int(i) for i in p["isr"]],
                        earliest_offset=earliest,
                        latest_offset=latest,
                        error_code=int(p["errorCode"]),
                    )
                )
            return KafkaTopicDetailResponse(
                topic=topic, partitions=partitions, routed_via=routed_via
            )
        finally:
            await client.close()

    async def consume(
        self, actor: Actor, req: KafkaConsumeRequest, request_id: str
    ) -> KafkaConsumeResponse:
        topic = req.topic.strip()
        if not topic:
            raise TesterError("kafka.invalid_topic", "Topic name is required.", 400)
        limit = max(1, min(int(req.limit), MAX_CONSUME_LIMIT))
        max_bytes = max(1024, min(int(req.max_bytes), MAX_CONSUME_BYTES))
        host, port = _parse_brokers(req.connection.bootstrap_servers)[0]
        client, _, routed_via = await self._connect_broker(
            actor, req.connection, host, port, request_id
        )
        try:
            offset = req.offset
            if offset is None:
                ts = -2 if req.from_beginning else -1
                resolved = await client.list_offset(
                    topic, req.partition, ts, timeout=req.connection.timeout_seconds
                )
                if resolved is None:
                    offset = 0
                elif not req.from_beginning:
                    offset = max(0, resolved - limit)
                else:
                    offset = resolved
            hwm, msgs = await client.fetch(
                topic,
                req.partition,
                offset,
                max_bytes=max_bytes,
                limit=limit,
                timeout=req.connection.timeout_seconds,
            )
            return KafkaConsumeResponse(
                topic=topic,
                partition=req.partition,
                high_watermark=hwm,
                messages=[
                    KafkaMessageView(
                        topic=topic,
                        partition=req.partition,
                        offset=int(m["offset"]),
                        timestamp=m.get("timestamp"),
                        key=m.get("key"),
                        value=m.get("value"),
                    )
                    for m in msgs
                ],
                routed_via=routed_via,
            )
        finally:
            await client.close()

    async def produce(
        self, actor: Actor, req: KafkaProduceRequest, request_id: str
    ) -> KafkaProduceResponse:
        topic = req.topic.strip()
        if not topic:
            raise TesterError("kafka.invalid_topic", "Topic name is required.", 400)
        if len(req.value.encode("utf-8")) > MAX_PRODUCE_BYTES:
            raise TesterError(
                "kafka.message_too_large",
                f"Message exceeds {MAX_PRODUCE_BYTES} byte limit.",
                400,
            )
        host, port = _parse_brokers(req.connection.bootstrap_servers)[0]
        client, _, routed_via = await self._connect_broker(
            actor, req.connection, host, port, request_id
        )
        try:
            offset, err_code = await client.produce(
                topic,
                req.partition,
                req.key,
                req.value,
                timeout=req.connection.timeout_seconds,
            )
        finally:
            await client.close()

        await asyncio.to_thread(
            self._audit,
            actor,
            "kafka.produce",
            request_id,
            {
                "topic": topic,
                "partition": req.partition,
                "offset": offset,
                "errorCode": err_code,
                "routedVia": routed_via,
            },
        )
        return KafkaProduceResponse(
            ok=err_code == 0,
            topic=topic,
            partition=req.partition,
            offset=offset,
            error_code=err_code,
            routed_via=routed_via,
        )
