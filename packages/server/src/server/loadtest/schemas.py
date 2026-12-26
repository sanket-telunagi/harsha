from typing import Any, Literal

import msgspec

from server.loadtest.extract import ExtractConfig, ExtractStats

Connection = Literal["local", "direct", "tunnel"]
AuthMethod = Literal["password", "key"]
RunPolicy = Literal["managers", "team", "everyone"]
TraceMode = Literal["off", "errors_slow", "debug"]
RunState = Literal[
    "starting", "running", "stopping", "completed", "failed", "cancelled", "lost"
]
ProvisionMode = Literal["download", "upload"]

DEFAULT_DOWNLOAD_URL = (
    "https://github.com/grafana/k6/releases/download/v{version}/"
    "k6-v{version}-linux-{arch}.tar.gz"
)


class RunnerConfig(
    msgspec.Struct,
    rename="camel",
    forbid_unknown_fields=True,
    frozen=True,
    kw_only=True,
):
    """Every remote path is configurable; `~/` means the runner account's home."""

    k6_path: str = "k6"
    work_dir: str = "~/.tester-k6"
    k6_version: str = "1.0.0"
    download_url: str = DEFAULT_DOWNLOAD_URL
    local_binary_path: str | None = None
    systemd_run: bool = False
    memory_max: str | None = None
    cpu_quota: str | None = None
    max_vus: int = 1000
    max_duration_seconds: int = 3600


class RunnerAddressInput(
    msgspec.Struct,
    rename="camel",
    forbid_unknown_fields=True,
    frozen=True,
    kw_only=True,
):
    connection: Connection
    host: str | None = None
    port: int = 22
    target_id: str | None = None


class CreateRunnerRequest(
    msgspec.Struct,
    rename="camel",
    forbid_unknown_fields=True,
    frozen=True,
    kw_only=True,
):
    name: str
    team_id: str | None = None
    connection: Connection
    host: str | None = None
    port: int = 22
    target_id: str | None = None
    username: str = ""
    auth_method: AuthMethod = "password"
    password: str | None = None
    private_key: str | None = None
    passphrase: str | None = None
    host_key: str = ""
    config: RunnerConfig = RunnerConfig()
    run_policy: RunPolicy = "team"
    enabled: bool = True


class UpdateRunnerRequest(
    msgspec.Struct,
    rename="camel",
    forbid_unknown_fields=True,
    frozen=True,
    kw_only=True,
):
    """Leave the password, key and passphrase out to keep the stored ones."""

    name: str
    connection: Connection
    host: str | None = None
    port: int = 22
    target_id: str | None = None
    username: str = ""
    auth_method: AuthMethod = "password"
    password: str | None = None
    private_key: str | None = None
    passphrase: str | None = None
    host_key: str = ""
    config: RunnerConfig = RunnerConfig()
    run_policy: RunPolicy = "team"
    enabled: bool = True


class HostKeyResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    host_key: str
    fingerprint: str


class RunnerView(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    id: str
    name: str
    team_id: str | None
    team_name: str | None
    connection: Connection
    host: str | None
    port: int | None
    target_id: str | None
    target_name: str | None
    username: str = ""
    auth_method: AuthMethod = "password"
    host_key_fingerprint: str | None
    config: RunnerConfig
    run_policy: RunPolicy
    enabled: bool
    can_manage: bool
    can_run: bool
    busy: bool
    created_at: int
    updated_at: int


class RunnersResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    runners: list[RunnerView]


class RunnerResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    runner: RunnerView


class PreflightResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    os: str
    arch: str | None
    work_dir: str
    work_dir_writable: bool
    k6_path: str | None
    k6_version: str | None
    ready: bool
    can_download: bool
    can_upload: bool
    download_url: str | None
    upload_source: str | None
    systemd_run_available: bool
    problems: list[str]


class ProvisionRequest(
    msgspec.Struct,
    rename="camel",
    forbid_unknown_fields=True,
    frozen=True,
    kw_only=True,
):
    mode: ProvisionMode


class ProvisionResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    k6_path: str
    k6_version: str | None


class EnvValue(
    msgspec.Struct,
    rename="camel",
    forbid_unknown_fields=True,
    frozen=True,
    kw_only=True,
):
    key: str
    value: str


class StartRunRequest(
    msgspec.Struct,
    rename="camel",
    forbid_unknown_fields=True,
    frozen=True,
    kw_only=True,
):
    runner_id: str
    name: str
    script: str
    vus: int
    duration_seconds: int
    env: list[EnvValue] = []
    workspace_id: str | None = None
    project_id: str | None = None
    # The environment's variables and secrets are merged on the server; `env` wins.
    environment_id: str | None = None
    # Where `script` lives in the project; the project's other files are uploaded
    # around it so relative imports and open() resolve as they do in the editor.
    entry_path: str | None = None
    trace_mode: TraceMode = "off"
    slow_threshold_ms: int = 1000
    extract_config: ExtractConfig | None = None


class SampleView(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    at: int
    vus: int
    requests: int
    rps: float
    failed_rate: float
    p50_ms: float | None
    p90_ms: float | None
    p95_ms: float | None
    p99_ms: float | None
    data_received: int
    data_sent: int


class RunView(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    id: str
    runner_id: str
    runner_name: str
    workspace_id: str | None
    name: str
    state: RunState
    vus: int
    duration_seconds: int
    exit_code: int | None
    thresholds_failed: bool
    error_message: str | None
    created_by: str
    created_by_name: str | None
    created_at: int
    started_at: int | None
    finished_at: int | None
    latest: SampleView | None
    can_cancel: bool
    project_id: str | None = None


class RunResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    run: RunView


class RunsResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    runs: list[RunView]


class RunDetailResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    run: RunView
    summary: dict[str, Any] | None
    log_tail: str | None
    script: str | None


class SamplesResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    state: RunState
    samples: list[SampleView]


class OkResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    ok: bool = True


class CreateScheduleRequest(
    msgspec.Struct,
    rename="camel",
    forbid_unknown_fields=True,
    frozen=True,
    kw_only=True,
):
    name: str
    runner_id: str
    script: str
    vus: int
    duration_seconds: int
    cron_expression: str | None = None
    one_shot_at: int | None = None
    workspace_id: str | None = None
    env: list[EnvValue] = []
    enabled: bool = True


class ScheduleView(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    id: str
    team_id: str | None = None
    name: str
    runner_id: str
    runner_name: str
    workspace_id: str | None = None
    vus: int
    duration_seconds: int
    cron_expression: str | None = None
    one_shot_at: int | None = None
    enabled: bool = True
    created_by: str | None = None
    created_by_name: str | None = None
    last_run_at: int | None = None
    next_run_at: int | None = None
    created_at: int = 0
    can_manage: bool = True


class SchedulesResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    schedules: list[ScheduleView]


class ScheduleResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    schedule: ScheduleView


# Projects

FileKind = Literal["scenario", "module", "data"]


class _Input(
    msgspec.Struct,
    rename="camel",
    forbid_unknown_fields=True,
    kw_only=True,
):
    pass


class NewFileInput(_Input):
    path: str
    kind: FileKind
    content: str = ""


class EnvVariableInput(_Input):
    """A secret sent with `value: null` keeps the value already stored for its key."""

    key: str
    value: str | None = None
    secret: bool = False


class NewEnvironmentInput(_Input):
    name: str
    variables: list[EnvVariableInput] = []


class CreateProjectRequest(_Input):
    name: str
    description: str = ""
    shared: bool = False
    files: list[NewFileInput] = []
    environments: list[NewEnvironmentInput] = []


class UpdateProjectRequest(_Input):
    name: str
    description: str = ""
    shared: bool = False
    default_runner_id: str | None = None


class UpdateFileRequest(_Input):
    path: str | None = None
    content: str | None = None


class SaveEnvironmentRequest(_Input):
    name: str
    variables: list[EnvVariableInput] = []


class RunTracesResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    trace_mode: TraceMode
    traces: list[dict[str, Any]]
    aggregate: list[dict[str, Any]]


class ExtractConfigResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    config: ExtractConfig


class ValidateExtractResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    valid: bool
    errors: list[str]
    config: ExtractConfig


class RunExtractedResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    stats: ExtractStats
    rows: list[dict[str, Any]]
    config: ExtractConfig | None = None
    formatted: str | None = None
    mime_type: str | None = None
    extension: str | None = None


class RevealSecretRequest(_Input):
    key: str


class RevealSecretResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    key: str
    value: str


class ProjectView(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    id: str
    name: str
    description: str
    owner_user_id: str
    owner_name: str | None
    team_id: str | None
    shared: bool
    default_runner_id: str | None
    can_manage: bool
    file_count: int
    created_at: int
    updated_at: int


class ProjectFileView(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    id: str
    path: str
    kind: FileKind
    size: int
    updated_at: int


class ProjectFileDetail(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    id: str
    path: str
    kind: FileKind
    content: str
    updated_at: int


class EnvVariableView(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    """Secret values are never returned; `hasValue` says whether one is stored."""

    key: str
    value: str
    secret: bool
    has_value: bool


class EnvironmentView(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    id: str
    name: str
    variables: list[EnvVariableView]
    updated_at: int


class ProjectsResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    projects: list[ProjectView]


class ProjectResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    project: ProjectView


class ProjectDetailResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    project: ProjectView
    files: list[ProjectFileView]
    environments: list[EnvironmentView]


class FileResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    file: ProjectFileDetail


class EnvironmentResponse(msgspec.Struct, rename="camel", frozen=True, kw_only=True):
    environment: EnvironmentView
