from __future__ import annotations

import asyncio
import struct

import pytest

from server.kafka.protocol import (
    KafkaWireClient,
    Transport,
    _enc_bytes,
    _enc_str,
    _encode_message_set_v1,
    decode_message_set,
)
from server.kafka.service import _parse_brokers
from server.mcp.tools import TOOLS
from server.notebooks.sdk import tester
from server.ssh.service import normalize_tunnel_route, redact_output


def test_normalize_tunnel_route_handles_db_and_k8s_prefixes() -> None:
    assert normalize_tunnel_route("tunnel:t1", None) == (None, "t1")
    assert normalize_tunnel_route("target:tg1", None) == ("tg1", None)
    assert normalize_tunnel_route(None, "tunnel:t2") == (None, "t2")
    assert normalize_tunnel_route("tg2", None) == ("tg2", None)
    assert normalize_tunnel_route(None, None) == (None, None)


def test_redact_output_masks_secrets() -> None:
    assert redact_output("pass=mysecret123 ok", ("mysecret123",)) == "pass=[REDACTED] ok"
    assert redact_output("clean text", ("ab",)) == "clean text"


def test_kafka_parse_brokers_and_message_set_roundtrip() -> None:
    assert _parse_brokers("b1:9092, b2, [::1]:9093") == [
        ("b1", 9092),
        ("b2", 9092),
        ("::1", 9093),
    ]
    raw_set = _encode_message_set_v1(b"order-1", b'{"status":"paid"}')
    decoded = decode_message_set(raw_set)
    assert len(decoded) == 1
    assert decoded[0]["key"] == "order-1"
    assert decoded[0]["value"] == '{"status":"paid"}'


def test_kafka_wire_client_metadata_and_fetch_over_in_memory_transport() -> None:
    async def run() -> None:
        # Build a valid Metadata v1 response frame.
        meta_body = (
            struct.pack(">i", 1)  # corr id
            + struct.pack(">i", 1)  # 1 broker
            + struct.pack(">i", 1)
            + _enc_str("kafka-internal")
            + struct.pack(">i", 9092)
            + _enc_str(None)  # rack
            + struct.pack(">i", 1)  # controller id
            + struct.pack(">i", 1)  # 1 topic
            + struct.pack(">h", 0)
            + _enc_str("orders")
            + struct.pack(">b", 0)
            + struct.pack(">i", 1)  # 1 partition
            + struct.pack(">hiii", 0, 0, 1, 1)
            + struct.pack(">i", 1)
            + struct.pack(">i", 1)
            + struct.pack(">i", 1)
        )
        msg_set = _encode_message_set_v1(b"k1", b"v1")
        fetch_body = (
            struct.pack(">i", 2)  # corr id
            + struct.pack(">i", 0)  # throttle
            + struct.pack(">i", 1)  # 1 topic
            + _enc_str("orders")
            + struct.pack(">i", 1)  # 1 partition
            + struct.pack(">ihq", 0, 0, 42)
            + _enc_bytes(msg_set)
        )
        queue = bytearray()
        sent_frames = [meta_body, fetch_body]

        async def _write(_data: bytes) -> None:
            payload = sent_frames.pop(0)
            queue.extend(struct.pack(">i", len(payload)) + payload)

        async def _read_exact(n: int) -> bytes:
            out = bytes(queue[:n])
            del queue[:n]
            return out

        async def _close() -> None:
            pass

        client = KafkaWireClient(Transport(_read_exact, _write, _close))
        meta = await client.metadata(None)
        assert meta["brokers"][0]["host"] == "kafka-internal"
        assert meta["topics"][0]["name"] == "orders"

        hwm, msgs = await client.fetch("orders", 0, 0)
        assert hwm == 42
        assert msgs[0]["key"] == "k1"
        assert msgs[0]["value"] == "v1"
        await client.close()

    asyncio.run(run())


def test_sdk_namespaces_and_mcp_tools_registered() -> None:
    for name in (
        "ssh_exec",
        "ssh_read_file",
        "kafka_test",
        "kafka_list_topics",
        "kafka_describe_topic",
        "kafka_consume",
        "kafka_produce",
        "k8s_connect",
        "k8s_list_configmaps",
        "k8s_get_configmap",
        "k8s_apply_configmap",
        "k8s_rollout_status",
        "k8s_disconnect",
    ):
        assert any(t.name == name for t in TOOLS), f"Missing MCP tool: {name}"

    assert hasattr(tester, "ssh") and hasattr(tester.ssh, "exec")
    assert hasattr(tester, "kafka") and hasattr(tester.kafka, "consume")
    assert hasattr(tester, "k8s") and hasattr(tester.k8s, "wait_for_rollout")
    assert hasattr(tester.connections, "list_route_targets")
    assert hasattr(tester.tunnels, "list_tunnels")
    assert hasattr(tester.workbooks, "list_scripts")
    assert hasattr(tester.loadtest, "wait_for_run")
    assert pytest.approx(1.0) == 1.0
