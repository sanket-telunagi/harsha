"""Litestar HTTP route handlers for Kafka (direct or SSH-tunneled)."""

from typing import Any

from litestar import Request, post

from server.auth.actor import Actor
from server.auth.guards import require_actor, web_client_guard
from server.errors import TesterError
from server.kafka.schemas import (
    KafkaConnectionFields,
    KafkaConsumeRequest,
    KafkaConsumeResponse,
    KafkaDescribeTopicRequest,
    KafkaProduceRequest,
    KafkaProduceResponse,
    KafkaTestResponse,
    KafkaTopicDetailResponse,
    KafkaTopicsResponse,
)
from server.kafka.service import KafkaService

GUARDS = [web_client_guard, require_actor]


def _ctx(request: Request[Any, Any, Any]) -> tuple[Actor, KafkaService, str]:
    state = request.scope["state"]
    service = getattr(request.app.state, "kafka", None)
    if not isinstance(service, KafkaService):
        raise TesterError("kafka.unavailable", "Kafka service is not ready.", 503)
    return state["actor"], service, state["request_id"]


@post("/api/kafka/test", guards=GUARDS, status_code=200)
async def kafka_test(
    request: Request[Any, Any, Any], data: KafkaConnectionFields
) -> KafkaTestResponse:
    actor, service, req_id = _ctx(request)
    return await service.test(actor, data, req_id)


@post("/api/kafka/topics", guards=GUARDS, status_code=200)
async def kafka_list_topics(
    request: Request[Any, Any, Any], data: KafkaConnectionFields
) -> KafkaTopicsResponse:
    actor, service, req_id = _ctx(request)
    return await service.list_topics(actor, data, req_id)


@post("/api/kafka/topic", guards=GUARDS, status_code=200)
async def kafka_describe_topic(
    request: Request[Any, Any, Any], data: KafkaDescribeTopicRequest
) -> KafkaTopicDetailResponse:
    actor, service, req_id = _ctx(request)
    return await service.describe_topic(actor, data, req_id)


@post("/api/kafka/consume", guards=GUARDS, status_code=200)
async def kafka_consume(
    request: Request[Any, Any, Any], data: KafkaConsumeRequest
) -> KafkaConsumeResponse:
    actor, service, req_id = _ctx(request)
    return await service.consume(actor, data, req_id)


@post(
    "/api/kafka/produce",
    guards=GUARDS,
    status_code=200,
    request_max_body_size=512 * 1024,
)
async def kafka_produce(
    request: Request[Any, Any, Any], data: KafkaProduceRequest
) -> KafkaProduceResponse:
    actor, service, req_id = _ctx(request)
    return await service.produce(actor, data, req_id)


kafka_handlers = [
    kafka_test,
    kafka_list_topics,
    kafka_describe_topic,
    kafka_consume,
    kafka_produce,
]
