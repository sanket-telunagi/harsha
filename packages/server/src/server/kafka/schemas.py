"""Pure msgspec data contracts for Kafka inspection, consume, and produce."""

import msgspec


class KafkaConnectionFields(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True, frozen=True, kw_only=True
):
    bootstrap_servers: str  # e.g. "broker1:9092,broker2:9092"
    client_id: str = "tester-kafka"
    # Route through an existing SSH server origin (`tunnel:<id>` / `tunnelId`)
    # or a pinned tunnel target (`target:<id>` / `tunnelTargetId`).
    tunnel_id: str | None = None
    tunnel_target_id: str | None = None
    tls: bool = False
    tls_verify: bool = True
    timeout_seconds: float = 15.0


class KafkaBrokerInfo(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    node_id: int
    host: str
    port: int


class KafkaTestResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    ok: bool
    brokers: list[KafkaBrokerInfo] = []
    topic_count: int = 0
    controller_id: int = -1
    routed_via: str = "direct"
    latency_ms: int = 0


class KafkaTopicSummary(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    name: str
    partitions: int
    is_internal: bool = False


class KafkaTopicsResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    topics: list[KafkaTopicSummary]
    routed_via: str = "direct"


class KafkaDescribeTopicRequest(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True, frozen=True, kw_only=True
):
    connection: KafkaConnectionFields
    topic: str


class KafkaPartitionInfo(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    partition: int
    leader: int
    replicas: list[int] = []
    isr: list[int] = []
    earliest_offset: int | None = None
    latest_offset: int | None = None
    error_code: int = 0


class KafkaTopicDetailResponse(
    msgspec.Struct, rename="camel", frozen=True, kw_only=True
):
    topic: str
    partitions: list[KafkaPartitionInfo]
    routed_via: str = "direct"


class KafkaConsumeRequest(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True, frozen=True, kw_only=True
):
    connection: KafkaConnectionFields
    topic: str
    partition: int = 0
    offset: int | None = None
    from_beginning: bool = False
    limit: int = 25
    max_bytes: int = 262_144


class KafkaMessageView(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    topic: str
    partition: int
    offset: int
    timestamp: int | None = None
    key: str | None = None
    value: str | None = None


class KafkaConsumeResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    topic: str
    partition: int
    high_watermark: int
    messages: list[KafkaMessageView]
    routed_via: str = "direct"


class KafkaProduceRequest(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True, frozen=True, kw_only=True
):
    connection: KafkaConnectionFields
    topic: str
    partition: int = 0
    key: str | None = None
    value: str


class KafkaProduceResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    ok: bool
    topic: str
    partition: int
    offset: int
    error_code: int = 0
    routed_via: str = "direct"
