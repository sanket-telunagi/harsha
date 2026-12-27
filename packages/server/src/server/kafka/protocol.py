"""Minimal, zero-dependency async Kafka binary wire-protocol client.

Supports direct TCP, optional TLS, and SSH `TunnelManager` channels (`Channel`)
with strict size caps and zero C extensions (works cleanly on Windows portable zips).
"""

from __future__ import annotations

import asyncio
import struct
import time
import zlib
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

MAX_FRAME_BYTES = 4 * 1024 * 1024

# Kafka API keys
API_PRODUCE = 0
API_FETCH = 1
API_LIST_OFFSETS = 2
API_METADATA = 3


class _Buf:
    """Bounds-checked big-endian binary reader."""

    def __init__(self, data: bytes) -> None:
        self.data = data
        self.pos = 0

    def _take(self, n: int) -> bytes:
        end = self.pos + n
        if end > len(self.data):
            raise ValueError("Truncated Kafka response frame.")
        out = self.data[self.pos : end]
        self.pos = end
        return out

    def i8(self) -> int:
        return int(struct.unpack(">b", self._take(1))[0])

    def i16(self) -> int:
        return int(struct.unpack(">h", self._take(2))[0])

    def i32(self) -> int:
        return int(struct.unpack(">i", self._take(4))[0])

    def i64(self) -> int:
        return int(struct.unpack(">q", self._take(8))[0])

    def string(self) -> str:
        length = self.i16()
        if length < 0:
            return ""
        return self._take(length).decode("utf-8", errors="replace")

    def nullable_string(self) -> str | None:
        length = self.i16()
        if length < 0:
            return None
        return self._take(length).decode("utf-8", errors="replace")

    def bytes_field(self) -> bytes | None:
        length = self.i32()
        if length < 0:
            return None
        return self._take(length)

    def i32_array(self) -> list[int]:
        n = self.i32()
        if n <= 0:
            return []
        return [self.i32() for _ in range(n)]


def _enc_str(val: str | None) -> bytes:
    if val is None:
        return struct.pack(">h", -1)
    raw = val.encode("utf-8")
    return struct.pack(">h", len(raw)) + raw


def _enc_bytes(val: bytes | None) -> bytes:
    if val is None:
        return struct.pack(">i", -1)
    return struct.pack(">i", len(val)) + val


def _enc_request(
    api_key: int, api_version: int, correlation_id: int, client_id: str, body: bytes
) -> bytes:
    header = struct.pack(">hhi", api_key, api_version, correlation_id) + _enc_str(
        client_id
    )
    frame = header + body
    return struct.pack(">i", len(frame)) + frame


def _encode_message_set_v1(key: bytes | None, value: bytes) -> bytes:
    """Encode a single Kafka MessageSet v1 entry with CRC32."""
    ts = int(time.time() * 1000)
    # magic=1, attributes=0, timestamp, key, value
    inner = struct.pack(">bbq", 1, 0, ts) + _enc_bytes(key) + _enc_bytes(value)
    crc = zlib.crc32(inner) & 0xFFFFFFFF
    msg = struct.pack(">I", crc) + inner
    return struct.pack(">qi", 0, len(msg)) + msg


def decode_message_set(data: bytes, *, limit: int = 100) -> list[dict[str, Any]]:
    """Decode classic Kafka MessageSet (v0/v1) bytes safely."""
    out: list[dict[str, Any]] = []
    pos = 0
    total = len(data)
    while pos + 12 <= total and len(out) < limit:
        offset, msg_size = struct.unpack(">qi", data[pos : pos + 12])
        pos += 12
        if msg_size <= 0 or pos + msg_size > total:
            break
        raw_msg = data[pos : pos + msg_size]
        pos += msg_size
        if len(raw_msg) < 6:
            continue
        magic = raw_msg[4]
        try:
            sub = _Buf(raw_msg[6:])
            ts: int | None = None
            if magic >= 1:
                ts = sub.i64()
            key_b = sub.bytes_field()
            val_b = sub.bytes_field()
            out.append(
                {
                    "offset": offset,
                    "timestamp": ts,
                    "key": key_b.decode("utf-8", errors="replace") if key_b is not None else None,
                    "value": val_b.decode("utf-8", errors="replace") if val_b is not None else None,
                }
            )
        except ValueError:
            continue
    return out


@dataclass
class Transport:
    read_exact: Callable[[int], Awaitable[bytes]]
    write: Callable[[bytes], Awaitable[None]]
    close: Callable[[], Awaitable[None]]


class KafkaWireClient:
    """Async Kafka protocol client backed by any byte `Transport`."""

    def __init__(self, transport: Transport, client_id: str = "tester-kafka") -> None:
        self._transport = transport
        self._client_id = client_id
        self._corr = 0

    async def close(self) -> None:
        await self._transport.close()

    async def _rpc(
        self,
        api_key: int,
        api_version: int,
        body: bytes,
        timeout: float = 15.0,  # noqa: ASYNC109
    ) -> _Buf:
        self._corr += 1
        req = _enc_request(api_key, api_version, self._corr, self._client_id, body)
        await asyncio.wait_for(self._transport.write(req), timeout)
        raw_len = await asyncio.wait_for(self._transport.read_exact(4), timeout)
        (frame_len,) = struct.unpack(">i", raw_len)
        if frame_len <= 0 or frame_len > MAX_FRAME_BYTES:
            raise ValueError(f"Invalid Kafka frame length: {frame_len}")
        payload = await asyncio.wait_for(self._transport.read_exact(frame_len), timeout)
        buf = _Buf(payload)
        _resp_corr = buf.i32()
        return buf

    async def metadata(
        self,
        topics: list[str] | None = None,
        *,
        timeout: float = 15.0,  # noqa: ASYNC109
    ) -> dict[str, Any]:
        # Metadata v1: topics=null (-1) fetches all topics.
        if topics is None:
            body = struct.pack(">i", -1)
        else:
            body = struct.pack(">i", len(topics)) + b"".join(_enc_str(t) for t in topics)
        buf = await self._rpc(API_METADATA, 1, body, timeout=timeout)
        broker_count = buf.i32()
        brokers: list[dict[str, Any]] = []
        for _ in range(max(0, broker_count)):
            node_id = buf.i32()
            host = buf.string()
            port = buf.i32()
            _rack = buf.nullable_string()
            brokers.append({"nodeId": node_id, "host": host, "port": port})
        controller_id = buf.i32()
        topic_count = buf.i32()
        topic_list: list[dict[str, Any]] = []
        for _ in range(max(0, topic_count)):
            err_code = buf.i16()
            name = buf.string()
            is_internal = buf.i8() != 0
            part_count = buf.i32()
            parts: list[dict[str, Any]] = []
            for _ in range(max(0, part_count)):
                p_err = buf.i16()
                p_id = buf.i32()
                leader = buf.i32()
                replicas = buf.i32_array()
                isr = buf.i32_array()
                parts.append(
                    {
                        "errorCode": p_err,
                        "partition": p_id,
                        "leader": leader,
                        "replicas": replicas,
                        "isr": isr,
                    }
                )
            topic_list.append(
                {
                    "errorCode": err_code,
                    "name": name,
                    "isInternal": is_internal,
                    "partitions": parts,
                }
            )
        return {
            "brokers": brokers,
            "controllerId": controller_id,
            "topics": topic_list,
        }

    async def list_offset(
        self,
        topic: str,
        partition: int,
        timestamp: int,
        *,
        timeout: float = 15.0,  # noqa: ASYNC109
    ) -> int | None:
        """ListOffsets v1: timestamp=-2 (earliest), -1 (latest)."""
        body = (
            struct.pack(">ii", -1, 1)
            + _enc_str(topic)
            + struct.pack(">iiq", 1, partition, timestamp)
        )
        buf = await self._rpc(API_LIST_OFFSETS, 1, body, timeout=timeout)
        t_count = buf.i32()
        for _ in range(max(0, t_count)):
            _tname = buf.string()
            p_count = buf.i32()
            for _ in range(max(0, p_count)):
                _pid = buf.i32()
                err = buf.i16()
                _ts = buf.i64()
                off = buf.i64()
                if err == 0:
                    return off
        return None

    async def fetch(
        self,
        topic: str,
        partition: int,
        offset: int,
        *,
        max_bytes: int = 262_144,
        limit: int = 25,
        timeout: float = 15.0,  # noqa: ASYNC109
    ) -> tuple[int, list[dict[str, Any]]]:
        """Fetch v2 for a single topic/partition."""
        body = (
            struct.pack(">iiii", -1, 500, 1, 1)
            + _enc_str(topic)
            + struct.pack(">iiqi", 1, partition, offset, max_bytes)
        )
        buf = await self._rpc(API_FETCH, 2, body, timeout=timeout)
        _throttle = buf.i32()
        t_count = buf.i32()
        hwm = 0
        messages: list[dict[str, Any]] = []
        for _ in range(max(0, t_count)):
            _tname = buf.string()
            p_count = buf.i32()
            for _ in range(max(0, p_count)):
                _pid = buf.i32()
                _err = buf.i16()
                hwm = buf.i64()
                raw_set = buf.bytes_field() or b""
                if raw_set:
                    messages.extend(decode_message_set(raw_set, limit=limit))
        return hwm, messages[:limit]

    async def produce(
        self,
        topic: str,
        partition: int,
        key: str | None,
        value: str,
        *,
        timeout: float = 15.0,  # noqa: ASYNC109
    ) -> tuple[int, int]:
        """Produce v2 (acks=1) returning `(offset, error_code)`."""
        msg_set = _encode_message_set_v1(
            key.encode("utf-8") if key is not None else None,
            value.encode("utf-8"),
        )
        body = (
            struct.pack(">hii", 1, int(timeout * 1000), 1)
            + _enc_str(topic)
            + struct.pack(">ii", 1, partition)
            + _enc_bytes(msg_set)
        )
        buf = await self._rpc(API_PRODUCE, 2, body, timeout=timeout)
        t_count = buf.i32()
        offset = -1
        err_code = 0
        for _ in range(max(0, t_count)):
            _tname = buf.string()
            p_count = buf.i32()
            for _ in range(max(0, p_count)):
                _pid = buf.i32()
                err_code = buf.i16()
                offset = buf.i64()
                _ts = buf.i64()
        return offset, err_code
