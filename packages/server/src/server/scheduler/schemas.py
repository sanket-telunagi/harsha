from __future__ import annotations

from typing import Any, Literal

import msgspec

Subsystem = Literal[
    "api_client", "database", "loadtest", "custom_tool", "tunnel", "marimo"
]
CatchupPolicy = Literal["coalesce", "skip", "run_all"]
ConcurrencyPolicy = Literal["allow", "forbid", "replace"]
TriggerType = Literal["cron", "manual", "webhook", "retry"]
RunStatus = Literal[
    "pending", "running", "success", "failure", "timeout", "cancelled", "misfired"
]
LogLevel = Literal["DEBUG", "INFO", "WARN", "ERROR", "STDOUT", "STDERR"]
AlertChannel = Literal["email", "webhook", "slack", "discord"]


class _Input(msgspec.Struct, rename="camel", forbid_unknown_fields=True, kw_only=True):
    pass


class _Output(msgspec.Struct, rename="camel", kw_only=True):
    pass


class ApiClientConfig(_Input):
    request_id: str | None = None
    collection_id: str | None = None
    environment_id: str | None = None
    workspace_id: str | None = None
    method: str = "GET"
    url: str = ""
    headers: dict[str, str] = msgspec.field(default_factory=dict)
    params: dict[str, str] = msgspec.field(default_factory=dict)
    body: str | None = None
    timeout_seconds: float | None = None
    follow_redirects: bool | None = None
    tls_verify: bool | None = None
    route_mode: Literal["inherit", "direct", "tunnel", "target"] | None = None
    tunnel_target_id: str | None = None
    tunnel_id: str | None = None
    expected_status: int | None = None


class DatabaseConfig(_Input):
    connection_id: str
    statement: str
    database: str | None = None
    bucket: str | None = None
    scope: str | None = None
    readonly: bool = True


class LoadtestConfig(_Input):
    runner_id: str
    script: str
    vus: int = 1
    duration_seconds: int = 10


class CustomToolConfig(_Input):
    tool_id: str | None = None
    code: str | None = None
    action: str = "run"
    parameters: dict[str, Any] = msgspec.field(default_factory=dict)
    # Older name for `parameters`.
    variables: dict[str, Any] = msgspec.field(default_factory=dict)


class TunnelConfig(_Input):
    target_id: str | None = None
    tunnel_id: str | None = None
    action: str = "ping"


class MarimoConfig(_Input):
    notebook_id: str | None = None
    notebook_path: str | None = None
    output_path: str | None = None


class CreateScheduledJobRequest(_Input):
    name: str
    subsystem: Subsystem
    description: str | None = None
    target_id: str | None = None
    cron_expression: str | None = None
    timezone: str = "UTC"
    one_shot_at: int | None = None
    enabled: bool = True
    catchup_policy: CatchupPolicy = "coalesce"
    concurrency_policy: ConcurrencyPolicy = "forbid"
    max_retries: int = 0
    retry_delay_seconds: int = 60
    timeout_seconds: int = 300
    config: dict[str, Any] = msgspec.field(default_factory=dict)


class UpdateScheduledJobRequest(_Input):
    name: str | None = None
    description: str | None = None
    target_id: str | None = None
    cron_expression: str | None = None
    timezone: str | None = None
    one_shot_at: int | None = None
    enabled: bool | None = None
    catchup_policy: CatchupPolicy | None = None
    concurrency_policy: ConcurrencyPolicy | None = None
    max_retries: int | None = None
    retry_delay_seconds: int | None = None
    timeout_seconds: int | None = None
    config: dict[str, Any] | None = None


class ScheduledJobView(_Output):
    id: str
    team_id: str | None
    name: str
    description: str | None
    subsystem: Subsystem
    target_id: str | None
    cron_expression: str | None
    timezone: str
    one_shot_at: int | None
    enabled: bool
    catchup_policy: CatchupPolicy
    concurrency_policy: ConcurrencyPolicy
    max_retries: int
    retry_delay_seconds: int
    timeout_seconds: int
    last_run_at: int | None
    last_run_status: RunStatus | None
    next_run_at: int | None
    created_by: str | None
    created_at: int
    updated_at: int
    config: dict[str, Any] = msgspec.field(default_factory=dict)
    can_manage: bool = True
    webhook_enabled: bool = False


class JobRunView(_Output):
    id: str
    job_id: str
    team_id: str | None
    subsystem: Subsystem
    trigger_type: TriggerType
    status: RunStatus
    attempt: int
    worker_id: str | None
    scheduled_at: int
    started_at: int | None
    finished_at: int | None
    duration_ms: int | None
    exit_code: int | None
    summary_json: str | None
    error_message: str | None
    error_stack: str | None
    created_at: int


class JobRunLogView(_Output):
    id: int
    run_id: str
    seq: int
    timestamp: int
    level: LogLevel
    message: str


class CreateJobAlertRequest(_Input):
    channel: AlertChannel
    destination: str
    secret: str | None = None
    notify_on_failure: bool = True
    notify_on_recovery: bool = True
    notify_on_misfire: bool = False
    consecutive_failures_threshold: int = 1
    enabled: bool = True


class JobAlertView(_Output):
    id: str
    job_id: str
    channel: AlertChannel
    destination: str
    notify_on_failure: bool
    notify_on_recovery: bool
    notify_on_misfire: bool
    consecutive_failures_threshold: int
    enabled: bool
    created_at: int
    updated_at: int


class ValidateCronRequest(_Input):
    cron_expression: str
    timezone: str = "UTC"


class ValidateCronResponse(_Output):
    valid: bool
    error: str | None = None
    explanation: str | None = None
    next_runs: list[int] = msgspec.field(default_factory=list)


class TriggerJobResponse(_Output):
    run_id: str
    status: RunStatus
    scheduled_at: int


class WebhookTokenResponse(_Output):
    webhook_token: str
    webhook_enabled: bool
    webhook_path: str
