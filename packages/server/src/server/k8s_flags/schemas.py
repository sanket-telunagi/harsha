"""Pure msgspec data contracts for the Kubernetes ConfigMap Flag Manager."""

from typing import Literal

import msgspec

ApiMode = Literal["auto", "dashboard", "apiserver"]
ResolvedApiMode = Literal["dashboard", "apiserver"]
TokenType = Literal["auto", "bearer", "dashboard_token", "jwe"]
WorkloadKind = Literal["Deployment", "StatefulSet", "DaemonSet"]


class K8sConnectionFields(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    url: str
    token: str
    namespace: str = "default"
    api_mode: ApiMode = "auto"
    token_type: TokenType = "auto"
    tunnel_target_id: str | None = None
    tunnel_id: str | None = None
    tls_verify: bool = True
    timeout_seconds: float = 20.0


class ConnectResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    ok: bool
    resolved_mode: ResolvedApiMode
    base_url: str
    detected_namespace: str | None = None
    namespaces: list[str] = []
    latency_ms: int = 0


class ListConfigMapsRequest(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    url: str
    token: str
    namespace: str = "default"
    api_mode: ApiMode = "auto"
    token_type: TokenType = "auto"
    tunnel_target_id: str | None = None
    tunnel_id: str | None = None
    tls_verify: bool = True
    timeout_seconds: float = 20.0
    search: str | None = None
    limit: int = 250


class ConfigMapListItem(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    name: str
    namespace: str
    resource_version: str = ""
    keys_count: int = 0
    data_keys: list[str] = []
    creation_timestamp: str | None = None


class ListConfigMapsResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    resolved_mode: ResolvedApiMode
    namespace: str
    items: list[ConfigMapListItem]
    metadata_only: bool = True
    latency_ms: int = 0


class WorkloadRef(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    kind: WorkloadKind
    name: str
    namespace: str
    replicas: int = 0
    ready_replicas: int = 0
    updated_replicas: int = 0
    available_replicas: int = 0
    label_selector: str = ""
    restarted_at: str | None = None
    reference_sources: list[str] = []


class GetConfigMapRequest(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    url: str
    token: str
    namespace: str = "default"
    api_mode: ApiMode = "auto"
    token_type: TokenType = "auto"
    tunnel_target_id: str | None = None
    tunnel_id: str | None = None
    tls_verify: bool = True
    timeout_seconds: float = 20.0
    name: str
    known_resource_version: str | None = None
    include_workloads: bool = True


class ConfigMapDetailResponse(
    msgspec.Struct, rename="camel", frozen=True, kw_only=True
):
    resolved_mode: ResolvedApiMode
    name: str
    namespace: str
    resource_version: str = ""
    not_modified: bool = False
    data: dict[str, str] = {}
    binary_data_keys: list[str] = []
    linked_workloads: list[WorkloadRef] = []
    latency_ms: int = 0


class WorkloadTargetInput(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    kind: WorkloadKind
    name: str


class UpdateAndRestartRequest(
    msgspec.Struct, rename="camel", frozen=True, kw_only=True
):
    url: str
    token: str
    namespace: str = "default"
    api_mode: ApiMode = "auto"
    token_type: TokenType = "auto"
    tunnel_target_id: str | None = None
    tunnel_id: str | None = None
    tls_verify: bool = True
    timeout_seconds: float = 20.0
    name: str
    key: str
    value: str
    resource_version: str | None = None
    auto_restart: bool = True
    workloads: list[WorkloadTargetInput] = []


class RestartedWorkloadResult(
    msgspec.Struct, rename="camel", frozen=True, kw_only=True
):
    kind: WorkloadKind
    name: str
    namespace: str
    restarted_at: str
    label_selector: str = ""
    target_generation: int = 0
    desired_replicas: int = 0
    error: str | None = None


class UpdateAndRestartResponse(
    msgspec.Struct, rename="camel", frozen=True, kw_only=True
):
    ok: bool
    resolved_mode: ResolvedApiMode
    name: str
    namespace: str
    resource_version: str = ""
    restarted_workloads: list[RestartedWorkloadResult] = []
    latency_ms: int = 0


class RolloutStatusRequest(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    url: str
    token: str
    namespace: str = "default"
    api_mode: ApiMode = "auto"
    token_type: TokenType = "auto"
    tunnel_target_id: str | None = None
    tunnel_id: str | None = None
    tls_verify: bool = True
    timeout_seconds: float = 20.0
    workloads: list[WorkloadTargetInput] = []


class PodSummary(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    name: str
    phase: str
    ready: bool
    ready_containers: int
    total_containers: int
    restarts: int
    terminating: bool = False
    reason: str | None = None
    pod_ip: str | None = None
    start_time: str | None = None
    restarted_at: str | None = None
    workload_name: str | None = None


class WorkloadRolloutState(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    kind: WorkloadKind
    name: str
    desired: int
    updated: int
    ready: int
    available: int
    generation: int
    observed_generation: int
    rollout_complete: bool
    restarted_at: str | None = None


class RolloutSummaryCounts(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    desired: int = 0
    updated: int = 0
    ready: int = 0
    available: int = 0
    terminating: int = 0
    total_pods: int = 0


class RolloutStatusResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    resolved_mode: ResolvedApiMode
    namespace: str
    all_ready: bool
    workloads: list[WorkloadRolloutState]
    pods: list[PodSummary]
    summary: RolloutSummaryCounts
    latency_ms: int = 0


class DisconnectRequest(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    url: str | None = None
    tunnel_target_id: str | None = None
    tunnel_id: str | None = None
