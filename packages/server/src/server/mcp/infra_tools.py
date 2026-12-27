"""MCP tool handlers for SSH Exec, Kafka, and Kubernetes (all SSH-tunnel routable)."""

from __future__ import annotations

from typing import Any

import msgspec

from server.k8s_flags.schemas import (
    DisconnectRequest,
    GetConfigMapRequest,
    K8sConnectionFields,
    ListConfigMapsRequest,
    RolloutStatusRequest,
    UpdateAndRestartRequest,
)
from server.kafka.schemas import (
    KafkaConnectionFields,
    KafkaConsumeRequest,
    KafkaDescribeTopicRequest,
    KafkaProduceRequest,
)
from server.mcp.context import ToolContext
from server.ssh.schemas import (
    SshExecRequest,
    SshReadFileRequest,
    SshTargetFields,
)

Payload = dict[str, Any]


# SSH Exec

class SshExecArguments(msgspec.Struct, forbid_unknown_fields=True, kw_only=True):
    host: str
    username: str
    command: str
    port: int = 22
    auth_method: str = "password"
    password: str | None = None
    private_key: str | None = None
    passphrase: str | None = None
    host_key: str | None = None
    tunnel_id: str | None = None
    tunnel_target_id: str | None = None
    stdin: str | None = None
    timeout_seconds: float = 30.0
    max_output_bytes: int = 262_144


class SshReadFileArguments(msgspec.Struct, forbid_unknown_fields=True, kw_only=True):
    host: str
    username: str
    path: str
    port: int = 22
    auth_method: str = "password"
    password: str | None = None
    private_key: str | None = None
    passphrase: str | None = None
    host_key: str | None = None
    tunnel_id: str | None = None
    tunnel_target_id: str | None = None
    max_bytes: int = 262_144
    tail: bool = False
    timeout_seconds: float = 20.0


def _ssh_target(args: SshExecArguments | SshReadFileArguments) -> SshTargetFields:
    return SshTargetFields(
        host=args.host,
        port=args.port,
        username=args.username,
        auth_method="key" if args.auth_method == "key" else "password",
        password=args.password,
        private_key=args.private_key,
        passphrase=args.passphrase,
        host_key=args.host_key,
        tunnel_id=args.tunnel_id,
        tunnel_target_id=args.tunnel_target_id,
    )


async def ssh_exec(ctx: ToolContext, args: SshExecArguments) -> Payload:
    res = await ctx.require_ssh_exec().exec_command(
        ctx.actor,
        SshExecRequest(
            target=_ssh_target(args),
            command=args.command,
            stdin=args.stdin,
            timeout_seconds=args.timeout_seconds,
            max_output_bytes=args.max_output_bytes,
        ),
        ctx.request_id,
    )
    return msgspec.to_builtins(res)


async def ssh_read_file(ctx: ToolContext, args: SshReadFileArguments) -> Payload:
    res = await ctx.require_ssh_exec().read_file(
        ctx.actor,
        SshReadFileRequest(
            target=_ssh_target(args),
            path=args.path,
            max_bytes=args.max_bytes,
            tail=args.tail,
            timeout_seconds=args.timeout_seconds,
        ),
        ctx.request_id,
    )
    return msgspec.to_builtins(res)


# Kafka

class KafkaConnArguments(msgspec.Struct, forbid_unknown_fields=True, kw_only=True):
    bootstrap_servers: str
    client_id: str = "tester-kafka"
    tunnel_id: str | None = None
    tunnel_target_id: str | None = None
    tls: bool = False
    tls_verify: bool = True
    timeout_seconds: float = 15.0


class KafkaDescribeTopicArguments(msgspec.Struct, forbid_unknown_fields=True, kw_only=True):
    bootstrap_servers: str
    topic: str
    client_id: str = "tester-kafka"
    tunnel_id: str | None = None
    tunnel_target_id: str | None = None
    tls: bool = False
    tls_verify: bool = True
    timeout_seconds: float = 15.0


class KafkaConsumeArguments(msgspec.Struct, forbid_unknown_fields=True, kw_only=True):
    bootstrap_servers: str
    topic: str
    partition: int = 0
    offset: int | None = None
    from_beginning: bool = False
    limit: int = 25
    max_bytes: int = 262_144
    client_id: str = "tester-kafka"
    tunnel_id: str | None = None
    tunnel_target_id: str | None = None
    tls: bool = False
    tls_verify: bool = True
    timeout_seconds: float = 15.0


class KafkaProduceArguments(msgspec.Struct, forbid_unknown_fields=True, kw_only=True):
    bootstrap_servers: str
    topic: str
    value: str
    key: str | None = None
    partition: int = 0
    client_id: str = "tester-kafka"
    tunnel_id: str | None = None
    tunnel_target_id: str | None = None
    tls: bool = False
    tls_verify: bool = True
    timeout_seconds: float = 15.0


def _kafka_conn(args: Any) -> KafkaConnectionFields:
    return KafkaConnectionFields(
        bootstrap_servers=args.bootstrap_servers,
        client_id=args.client_id,
        tunnel_id=args.tunnel_id,
        tunnel_target_id=args.tunnel_target_id,
        tls=args.tls,
        tls_verify=args.tls_verify,
        timeout_seconds=args.timeout_seconds,
    )


async def kafka_test(ctx: ToolContext, args: KafkaConnArguments) -> Payload:
    return msgspec.to_builtins(
        await ctx.require_kafka().test(ctx.actor, _kafka_conn(args), ctx.request_id)
    )


async def kafka_list_topics(ctx: ToolContext, args: KafkaConnArguments) -> Payload:
    return msgspec.to_builtins(
        await ctx.require_kafka().list_topics(
            ctx.actor, _kafka_conn(args), ctx.request_id
        )
    )


async def kafka_describe_topic(
    ctx: ToolContext, args: KafkaDescribeTopicArguments
) -> Payload:
    return msgspec.to_builtins(
        await ctx.require_kafka().describe_topic(
            ctx.actor,
            KafkaDescribeTopicRequest(connection=_kafka_conn(args), topic=args.topic),
            ctx.request_id,
        )
    )


async def kafka_consume(ctx: ToolContext, args: KafkaConsumeArguments) -> Payload:
    return msgspec.to_builtins(
        await ctx.require_kafka().consume(
            ctx.actor,
            KafkaConsumeRequest(
                connection=_kafka_conn(args),
                topic=args.topic,
                partition=args.partition,
                offset=args.offset,
                from_beginning=args.from_beginning,
                limit=args.limit,
                max_bytes=args.max_bytes,
            ),
            ctx.request_id,
        )
    )


async def kafka_produce(ctx: ToolContext, args: KafkaProduceArguments) -> Payload:
    return msgspec.to_builtins(
        await ctx.require_kafka().produce(
            ctx.actor,
            KafkaProduceRequest(
                connection=_kafka_conn(args),
                topic=args.topic,
                partition=args.partition,
                key=args.key,
                value=args.value,
            ),
            ctx.request_id,
        )
    )


# Kubernetes ConfigMaps & Flags

class K8sConnectArguments(msgspec.Struct, forbid_unknown_fields=True, kw_only=True):
    url: str
    token: str
    namespace: str = "default"
    api_mode: str = "auto"
    token_type: str = "auto"
    tunnel_target_id: str | None = None
    tunnel_id: str | None = None
    tls_verify: bool = True
    timeout_seconds: float = 20.0


class K8sListConfigMapsArguments(msgspec.Struct, forbid_unknown_fields=True, kw_only=True):
    url: str
    token: str
    namespace: str = "default"
    api_mode: str = "auto"
    token_type: str = "auto"
    tunnel_target_id: str | None = None
    tunnel_id: str | None = None
    tls_verify: bool = True
    timeout_seconds: float = 20.0
    search: str | None = None
    limit: int = 250


class K8sGetConfigMapArguments(msgspec.Struct, forbid_unknown_fields=True, kw_only=True):
    url: str
    token: str
    name: str
    namespace: str = "default"
    api_mode: str = "auto"
    token_type: str = "auto"
    tunnel_target_id: str | None = None
    tunnel_id: str | None = None
    tls_verify: bool = True
    timeout_seconds: float = 20.0
    known_resource_version: str | None = None
    include_workloads: bool = True


class K8sApplyConfigMapArguments(msgspec.Struct, forbid_unknown_fields=True, kw_only=True):
    payload: dict[str, Any]


class K8sRolloutArguments(msgspec.Struct, forbid_unknown_fields=True, kw_only=True):
    payload: dict[str, Any]


class K8sDisconnectArguments(msgspec.Struct, forbid_unknown_fields=True, kw_only=True):
    url: str
    tunnel_target_id: str | None = None
    tunnel_id: str | None = None


async def k8s_connect(ctx: ToolContext, args: K8sConnectArguments) -> Payload:
    return msgspec.to_builtins(
        await ctx.require_k8s_flags().connect(
            ctx.actor,
            K8sConnectionFields(
                url=args.url,
                token=args.token,
                namespace=args.namespace,
                api_mode=args.api_mode,  # type: ignore[arg-type]
                token_type=args.token_type,  # type: ignore[arg-type]
                tunnel_target_id=args.tunnel_target_id,
                tunnel_id=args.tunnel_id,
                tls_verify=args.tls_verify,
                timeout_seconds=args.timeout_seconds,
            ),
            ctx.request_id,
        )
    )


async def k8s_list_configmaps(
    ctx: ToolContext, args: K8sListConfigMapsArguments
) -> Payload:
    return msgspec.to_builtins(
        await ctx.require_k8s_flags().list_configmaps(
            ctx.actor,
            ListConfigMapsRequest(
                url=args.url,
                token=args.token,
                namespace=args.namespace,
                api_mode=args.api_mode,  # type: ignore[arg-type]
                token_type=args.token_type,  # type: ignore[arg-type]
                tunnel_target_id=args.tunnel_target_id,
                tunnel_id=args.tunnel_id,
                tls_verify=args.tls_verify,
                timeout_seconds=args.timeout_seconds,
                search=args.search,
                limit=args.limit,
            ),
            ctx.request_id,
        )
    )


async def k8s_get_configmap(
    ctx: ToolContext, args: K8sGetConfigMapArguments
) -> Payload:
    return msgspec.to_builtins(
        await ctx.require_k8s_flags().get_configmap(
            ctx.actor,
            GetConfigMapRequest(
                url=args.url,
                token=args.token,
                name=args.name,
                namespace=args.namespace,
                api_mode=args.api_mode,  # type: ignore[arg-type]
                token_type=args.token_type,  # type: ignore[arg-type]
                tunnel_target_id=args.tunnel_target_id,
                tunnel_id=args.tunnel_id,
                tls_verify=args.tls_verify,
                timeout_seconds=args.timeout_seconds,
                known_resource_version=args.known_resource_version,
                include_workloads=args.include_workloads,
            ),
            ctx.request_id,
        )
    )


async def k8s_apply_configmap(
    ctx: ToolContext, args: K8sApplyConfigMapArguments
) -> Payload:
    req = msgspec.convert(args.payload, type=UpdateAndRestartRequest)
    return msgspec.to_builtins(
        await ctx.require_k8s_flags().update_and_restart(
            ctx.actor, req, ctx.request_id
        )
    )


async def k8s_rollout_status(ctx: ToolContext, args: K8sRolloutArguments) -> Payload:
    req = msgspec.convert(args.payload, type=RolloutStatusRequest)
    return msgspec.to_builtins(
        await ctx.require_k8s_flags().rollout_status(ctx.actor, req, ctx.request_id)
    )


async def k8s_disconnect(ctx: ToolContext, args: K8sDisconnectArguments) -> Payload:
    return dict(
        await ctx.require_k8s_flags().disconnect(
            ctx.actor,
            DisconnectRequest(
                url=args.url,
                tunnel_target_id=args.tunnel_target_id,
                tunnel_id=args.tunnel_id,
            ),
        )
    )


# High-Speed Remote Downloads (zero-SQLite progress + resumable `.part.meta`)

class DownloadJobIdArguments(msgspec.Struct, forbid_unknown_fields=True, kw_only=True):
    job_id: str


class DownloadBrowseArguments(msgspec.Struct, forbid_unknown_fields=True, kw_only=True):
    source: dict[str, Any]
    path: str = "."


class DownloadStartArguments(msgspec.Struct, forbid_unknown_fields=True, kw_only=True):
    source: dict[str, Any]
    remote_path: str
    kind: str = "auto"
    options: dict[str, Any] | None = None


async def download_browse(
    ctx: ToolContext, args: DownloadBrowseArguments
) -> Payload:
    from server.downloads.schemas import RemoteSource

    src = msgspec.convert(args.source, type=RemoteSource)
    return msgspec.to_builtins(
        await ctx.require_downloads().browse(
            ctx.actor, src, args.path, ctx.request_id
        )
    )


async def download_start(ctx: ToolContext, args: DownloadStartArguments) -> Payload:
    from server.downloads.schemas import (
        CreateDownloadRequest,
        DownloadOptions,
        RemoteSource,
    )

    src = msgspec.convert(args.source, type=RemoteSource)
    opts = (
        msgspec.convert(args.options, type=DownloadOptions)
        if args.options
        else DownloadOptions()
    )
    req = CreateDownloadRequest(
        source=src,
        remote_path=args.remote_path,
        kind=args.kind if args.kind in ("file", "dir", "auto") else "auto",  # type: ignore[arg-type]
        options=opts,
    )
    return msgspec.to_builtins(
        {"job": await ctx.require_downloads().create_job(ctx.actor, req, ctx.request_id)}
    )


async def download_list(ctx: ToolContext, _args: Any = None) -> Payload:
    return msgspec.to_builtins(
        {"jobs": ctx.require_downloads().list_jobs(ctx.actor)}
    )


async def download_pause(ctx: ToolContext, args: DownloadJobIdArguments) -> Payload:
    return msgspec.to_builtins(
        {"job": ctx.require_downloads().pause(ctx.actor, args.job_id)}
    )


async def download_resume(ctx: ToolContext, args: DownloadJobIdArguments) -> Payload:
    return msgspec.to_builtins(
        {"job": ctx.require_downloads().resume(ctx.actor, args.job_id, ctx.request_id)}
    )


async def download_cancel(ctx: ToolContext, args: DownloadJobIdArguments) -> Payload:
    return msgspec.to_builtins(
        {"job": ctx.require_downloads().cancel(ctx.actor, args.job_id)}
    )
