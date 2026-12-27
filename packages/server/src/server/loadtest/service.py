import asyncio
import contextlib
import json
import logging
import os
import random
import re
import shlex
import subprocess
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any, Literal, cast
from urllib.parse import urlsplit

import apsw
import msgspec
import uuid_utils

from server.auth.actor import Actor
from server.auth.throttle import record_audit
from server.database.connection import open_connection
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.loadtest import extract as lt_extract
from server.loadtest import k6
from server.loadtest import traces as lt_traces
from server.loadtest.projects import LoadTestProjects, check_path
from server.loadtest.remote import Remote, RunnerAddress, open_remote, read_host_key
from server.loadtest.report import generate_html_report
from server.loadtest.repository import (
    ACTIVE_STATES,
    RunnerRow,
    RunRow,
    active_runs,
    delete_runner,
    delete_schedule,
    get_run,
    get_runner,
    get_schedule,
    insert_run,
    insert_sample,
    insert_schedule,
    latest_samples,
    list_runners,
    list_runs,
    list_samples,
    list_schedules,
    runner_busy,
    save_runner,
    toggle_schedule,
    update_run,
)
from server.loadtest.schemas import (
    CreateRunnerRequest,
    CreateScheduleRequest,
    HostKeyResponse,
    PreflightResponse,
    ProvisionMode,
    ProvisionResponse,
    RunDetailResponse,
    RunExtractedResponse,
    RunnerAddressInput,
    RunnerConfig,
    RunnerView,
    RunTracesResponse,
    RunView,
    SamplesResponse,
    SampleView,
    ScheduleView,
    StartRunRequest,
    UpdateRunnerRequest,
)
from server.paths import get_data_dir, get_db_path
from server.security.env import is_safe_env_key, scrubbed_subprocess_env
from server.tunnels.access import Principal, authorize_use
from server.tunnels.leases import TunnelManager
from server.tunnels.supervisor import (
    HopConfig,
    TunnelError,
    client_auth,
    host_key_fingerprint,
)
from server.tunnels.vault import KEY_VERSION, HopSecret, TunnelVault

logger = logging.getLogger(__name__)

MAX_SCRIPT_BYTES = 1024 * 1024
MAX_ENV = 100
MAX_ENV_VALUE = 16 * 1024
MAX_LOG_BYTES = 64 * 1024
MAX_SUMMARY_BYTES = 1024 * 1024
MAX_BINARY_BYTES = 300 * 1024 * 1024
GRACE_SECONDS = 120
KILL_AFTER_SECONDS = 30
FAST_POLL_SECONDS = 1.0
SLOW_POLL_SECONDS = 2.0
SLOW_AFTER_SECONDS = 120.0
LOST_AFTER_SECONDS = 600
THRESHOLDS_FAILED_EXIT = 99
_RUNNERS = "loadtest_runners"
_RUNS = "loadtest_runs"
_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_USERNAME = re.compile(r"^[A-Za-z0-9._][A-Za-z0-9._-]{0,63}$")
_HOST = re.compile(r"^[A-Za-z0-9.:_\[\]-]{1,253}$")
_VERSION = re.compile(r"^\d{1,3}\.\d{1,3}\.\d{1,3}(-[A-Za-z0-9.]{1,32})?$")
_MEMORY = re.compile(r"^\d{1,6}[KMGT]?$")
_CPU = re.compile(r"^\d{1,5}%$")
_ELF = b"\x7fELF"


def redact_secrets(text: str | None, secrets: tuple[str, ...]) -> str | None:
    """Scrub exact secret values (len >= 4) from logs/output before storing or returning."""
    if not text or not secrets:
        return text
    out = text
    for secret in secrets:
        if secret and secret in out:
            out = out.replace(secret, "[REDACTED]")
    return out


class _Script(msgspec.Struct, frozen=True):
    script: str


def _now_ms() -> int:
    return int(time.time() * 1000)


def _invalid(message: str, field_name: str) -> TesterError:
    return TesterError("loadtest.invalid_request", message, 400, {field_name: message})


def _not_found(what: str = "Runner") -> TesterError:
    return TesterError("loadtest.not_found", f"{what} not found.", 404)


def _forbidden(message: str) -> TesterError:
    return TesterError("auth.forbidden", message, 403)


def _text(raw: str, *, limit: int, field_name: str, label: str) -> str:
    text = raw.strip()
    if not text or len(text) > limit or any(ord(char) < 32 for char in text):
        raise _invalid(
            f"{label} must be 1 to {limit} printable characters.", field_name
        )
    return text


def _remote_path(raw: str, field_name: str, label: str) -> str:
    path = _text(raw, limit=512, field_name=field_name, label=label)
    if ".." in path.split("/"):
        raise _invalid(f"{label} can't contain '..'.", field_name)
    return path


def _prepare_work_dir(work_dir_str: str) -> tuple[Path, bool]:
    work_dir = Path(os.path.expanduser(work_dir_str)).resolve()
    writable = False
    try:
        work_dir.mkdir(parents=True, exist_ok=True)
        test_file = work_dir / f".test_write_{uuid_utils.uuid7()}"
        test_file.write_text("ok")
        test_file.unlink(missing_ok=True)
        writable = True
    except Exception:
        writable = False
    return work_dir, writable


def _kill_process_nt(pid: int) -> None:
    with contextlib.suppress(Exception):
        subprocess.run(
            ["taskkill", "/F", "/T", "/PID", str(pid)],
            capture_output=True,
        )


def check_config(
    config: RunnerConfig, *, admin: bool, previous: RunnerConfig | None
) -> RunnerConfig:
    k6_path = _remote_path(config.k6_path, "config.k6Path", "The k6 path")
    prev_k6_path = previous.k6_path if previous else "k6"
    if k6_path != prev_k6_path and not admin:
        raise _forbidden("Only platform admins can choose a custom k6 binary path.")
    work_dir = _remote_path(config.work_dir, "config.workDir", "The work directory")
    prev_work_dir = previous.work_dir if previous else "~/.tester-k6"
    if work_dir != prev_work_dir and not admin:
        raise _forbidden("Only platform admins can change a runner's work directory.")
    is_win_abs = bool(re.match(r"^[a-zA-Z]:[\\/]", work_dir))
    if not (
        work_dir.startswith("/")
        or work_dir == "~"
        or work_dir.startswith("~/")
        or is_win_abs
    ):
        raise _invalid(
            "Use an absolute work directory or one under ~/.", "config.workDir"
        )
    if work_dir.rstrip("/\\") in ("", "/", "~"):
        raise _invalid(
            "Choose a dedicated work directory, not / or ~.", "config.workDir"
        )
    if not _VERSION.match(config.k6_version):
        raise _invalid("Use a k6 version like 1.0.0.", "config.k6Version")
    url = config.download_url.strip()
    parts = urlsplit(url)
    if (
        len(url) > 2048
        or parts.scheme not in ("http", "https")
        or not parts.hostname
        or any(char.isspace() for char in url)
    ):
        raise _invalid("Use an http or https download URL.", "config.downloadUrl")
    local = (config.local_binary_path or "").strip() or None
    previous_local = previous.local_binary_path if previous else None
    if local != previous_local and not admin:
        raise _forbidden(
            "Only platform admins can choose a k6 binary on the Tester server."
        )
    if local is not None and not Path(local.replace("{arch}", "amd64")).is_absolute():
        raise _invalid(
            "Use an absolute path on the Tester server.", "config.localBinaryPath"
        )
    memory = (config.memory_max or "").strip() or None
    if memory is not None and not _MEMORY.match(memory):
        raise _invalid("Use a size like 4G or 512M.", "config.memoryMax")
    cpu = (config.cpu_quota or "").strip() or None
    if cpu is not None and not _CPU.match(cpu):
        raise _invalid("Use a percentage like 200%.", "config.cpuQuota")
    if not 1 <= config.max_vus <= 100_000:
        raise _invalid("Allow between 1 and 100,000 virtual users.", "config.maxVus")
    if not 10 <= config.max_duration_seconds <= 604_800:
        raise _invalid(
            "Allow runs between 10 seconds and 7 days.", "config.maxDurationSeconds"
        )
    return RunnerConfig(
        k6_path=k6_path,
        work_dir=work_dir,
        k6_version=config.k6_version,
        download_url=url,
        local_binary_path=local,
        systemd_run=config.systemd_run,
        memory_max=memory,
        cpu_quota=cpu,
        max_vus=config.max_vus,
        max_duration_seconds=config.max_duration_seconds,
    )


def _fingerprint(host_key: str) -> str | None:
    try:
        return host_key_fingerprint(host_key)
    except TunnelError:
        return None


def _sample_view(raw: tuple[Any, ...]) -> SampleView:
    return SampleView(
        at=int(raw[0]),
        vus=int(raw[1]),
        requests=int(raw[2]),
        rps=float(raw[3]),
        failed_rate=float(raw[4]),
        p50_ms=raw[5],
        p90_ms=raw[6],
        p95_ms=raw[7],
        p99_ms=raw[8],
        data_received=int(raw[9]),
        data_sent=int(raw[10]),
    )


def _sample_from_summary(raw: dict[str, Any]) -> k6.Sample | None:
    metrics = raw.get("metrics")
    if not isinstance(metrics, dict):
        return None

    def get_vals(key: str) -> dict[str, Any]:
        item = metrics.get(key)
        if not isinstance(item, dict):
            for k, v in metrics.items():
                if k.startswith(key) and isinstance(v, dict):
                    item = v
                    break
        if isinstance(item, dict):
            return (
                item.get("values", item)
                if isinstance(item.get("values"), dict)
                else item
            )
        return {}

    duration = get_vals("http_req_duration") or get_vals("iteration_duration")
    reqs = get_vals("http_reqs")
    failed = get_vals("http_req_failed")
    vus_data = get_vals("vus")

    return k6.Sample(
        vus=int(k6._number(vus_data.get("value")) or 0),
        requests=int(k6._number(reqs.get("count")) or 0),
        rps=k6._number(reqs.get("rate")) or 0.0,
        failed_rate=k6._number(failed.get("rate")) or 0.0,
        p50_ms=k6._pick(duration, "med", "p(50)", "avg"),
        p90_ms=k6._pick(duration, "p(90)", "p90"),
        p95_ms=k6._pick(duration, "p(95)", "p95"),
        p99_ms=k6._pick(duration, "p(99)", "p99", "max", "p(95)"),
        data_received=int(k6._number(get_vals("data_received").get("count")) or 0),
        data_sent=int(k6._number(get_vals("data_sent").get("count")) or 0),
    )


def _k6_search_directories() -> list[str]:
    """Directories a bare `k6` may live in, including PATH the process itself does not have.

    A globally installed binary is often on the user PATH in the registry, or in
    ~/go/bin, while the server process still has the PATH it started with.
    """
    directories: list[str] = []
    directories.extend(
        part for part in os.environ.get("PATH", "").split(os.pathsep) if part
    )
    directories.append(str(get_data_dir() / "k6"))
    home = Path.home()
    if os.name == "nt":
        directories.extend(_windows_registry_path())
        local = os.environ.get("LOCALAPPDATA", "")
        program = os.environ.get("PROGRAMFILES", r"C:\Program Files")
        directories.extend(
            [
                str(home / "go" / "bin"),
                str(home / "scoop" / "shims"),
                str(Path(local) / "Microsoft" / "WinGet" / "Links") if local else "",
                str(Path(program) / "k6"),
                r"C:\ProgramData\chocolatey\bin",
            ]
        )
    else:
        directories.extend(
            [
                str(home / "go" / "bin"),
                str(home / ".local" / "bin"),
                "/usr/local/bin",
                "/usr/bin",
                "/opt/homebrew/bin",
                "/snap/bin",
            ]
        )
    seen: set[str] = set()
    unique: list[str] = []
    for directory in directories:
        if directory and directory not in seen:
            seen.add(directory)
            unique.append(directory)
    return unique


def _windows_registry_path() -> list[str]:
    import winreg

    found: list[str] = []
    keys = (
        (winreg.HKEY_CURRENT_USER, r"Environment"),
        (
            winreg.HKEY_LOCAL_MACHINE,
            r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment",
        ),
    )
    for root, subkey in keys:
        try:
            with winreg.OpenKey(root, subkey) as key:
                raw, _ = winreg.QueryValueEx(key, "Path")
        except OSError:
            continue
        found.extend(part for part in str(raw).split(";") if part)
    return found


class LoadTestService:
    """Remote k6 runners and the runs on them.

    Starting, cancelling and provisioning need a browser session; access tokens
    (and MCP) can only read runners, runs and metrics.
    """

    def __init__(
        self,
        writer: DatabaseWriter,
        vault: TunnelVault,
        tunnels: Callable[[], TunnelManager | None],
        tables: Callable[[], Any | None] | None = None,
    ) -> None:
        self.writer = writer
        self.vault = vault
        self.projects = LoadTestProjects(writer, vault)
        self._tunnels = tunnels
        self._tables = tables
        self._monitors: dict[str, asyncio.Task[None]] = {}
        self._starting: set[str] = set()
        self._live_logs: dict[str, str] = {}
        self._live_traces: dict[str, list[lt_traces.TraceEntry]] = {}
        self._run_secrets: dict[str, tuple[str, ...]] = {}
        self._run_actors: dict[str, Actor] = {}

    @staticmethod
    def _conn() -> apsw.Connection:
        return open_connection(get_db_path())

    # Lifecycle

    async def start(self) -> None:
        conn = self._conn()
        try:
            runners = list_runners(conn)
            runs = active_runs(conn)
        finally:
            conn.close()
        if not runners and not os.environ.get("PYTEST_CURRENT_TEST"):
            local_workdir = str(get_data_dir() / "loadtest")
            sealed = self._seal("runner_local_default", HopSecret())
            await self.writer.execute_write(
                lambda write_conn: save_runner(
                    write_conn,
                    runner_id="runner_local_default",
                    team_id=None,
                    name="Local Machine",
                    connection="local",
                    target_id=None,
                    host=None,
                    port=None,
                    username="local",
                    auth_method="password",
                    secret_encrypted=sealed,
                    host_key="",
                    config=RunnerConfig(
                        k6_path="k6",
                        work_dir=local_workdir,
                        k6_version="1.0.0",
                        download_url="https://github.com/grafana/k6/releases/download/v{version}/k6-v{version}-linux-{arch}.tar.gz",
                        local_binary_path=None,
                        systemd_run=False,
                        memory_max=None,
                        cpu_quota=None,
                        max_vus=100_000,
                        max_duration_seconds=604_800,
                    ),
                    run_policy="everyone",
                    enabled=True,
                    key_version=KEY_VERSION,
                    actor_id=None,
                    now_ms=_now_ms(),
                )
            )
        for run in runs:
            if run.state == "starting" or run.remote_pid is None:
                await self._update(
                    run.id,
                    state="failed",
                    finished_at=_now_ms(),
                    error_message="Tester restarted while the run was starting.",
                )
            else:
                self._watch(run.id, None)

    async def close(self) -> None:
        tasks = list(self._monitors.values())
        self._monitors.clear()
        for task in tasks:
            task.cancel()
        for task in tasks:
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await task

    # Access

    @staticmethod
    def can_manage(actor: Actor, team_id: str | None) -> bool:
        if actor.platform_role == "admin":
            return True
        return (
            team_id is not None
            and actor.team_id == team_id
            and actor.team_role == "owner"
        )

    def can_run(self, actor: Actor, row: RunnerRow) -> bool:
        if not row.enabled:
            return False
        if self.can_manage(actor, row.team_id):
            return True
        if row.run_policy == "everyone":
            return True
        return (
            row.run_policy == "team"
            and row.team_id is not None
            and actor.team_id == row.team_id
        )

    def _visible(self, actor: Actor, row: RunnerRow) -> bool:
        return (
            self.can_manage(actor, row.team_id)
            or self.can_run(actor, row)
            or (row.team_id is not None and row.team_id == actor.team_id)
        )

    def _runner(self, conn: apsw.Connection, actor: Actor, runner_id: str) -> RunnerRow:
        row = get_runner(conn, runner_id) if _ID.match(runner_id) else None
        if row is None or not self._visible(actor, row):
            raise _not_found()
        return row

    def _require_run(self, actor: Actor, row: RunnerRow) -> None:
        if not row.enabled:
            raise TesterError(
                "loadtest.runner_disabled", "This runner is disabled.", 409
            )
        if not self.can_run(actor, row):
            raise _forbidden("You can't start load tests on this runner.")

    def _view(self, conn: apsw.Connection, actor: Actor, row: RunnerRow) -> RunnerView:
        return RunnerView(
            id=row.id,
            name=row.name,
            team_id=row.team_id,
            team_name=row.team_name,
            connection=row.connection,
            host=row.host,
            port=row.port,
            target_id=row.target_id,
            target_name=row.target_name,
            username=row.username,
            auth_method=row.auth_method,
            host_key_fingerprint=_fingerprint(row.host_key),
            config=row.config,
            run_policy=row.run_policy,
            enabled=row.enabled,
            can_manage=self.can_manage(actor, row.team_id),
            can_run=self.can_run(actor, row),
            busy=runner_busy(conn, row.id),
            created_at=row.created_at,
            updated_at=row.updated_at,
        )

    # Secrets

    def _seal(self, runner_id: str, secret: HopSecret) -> bytes:
        return self.vault.seal(
            secret, table=_RUNNERS, row_id=runner_id, purpose="credential"
        )

    def _open(self, row: RunnerRow) -> HopSecret:
        try:
            return self.vault.open(
                row.secret_encrypted,
                HopSecret,
                table=_RUNNERS,
                row_id=row.id,
                purpose="credential",
                key_version=row.key_version,
            )
        except ValueError as exc:
            raise TesterError(
                "loadtest.secret_unavailable",
                "This runner's credential can't be decrypted. Enter it again.",
                409,
            ) from exc

    def _address(self, row: RunnerRow) -> RunnerAddress:
        return RunnerAddress(
            connection=cast(Literal["direct", "tunnel"], row.connection),
            host=row.host,
            port=row.port,
            target_id=row.target_id,
            username=row.username,
            auth_method=row.auth_method,
            secret=self._open(row),
            host_key=row.host_key,
        )

    async def _connect(
        self, principal: Principal, row: RunnerRow, request_id: str | None
    ) -> Remote:
        return await open_remote(
            self._address(row),
            manager=self._tunnels(),
            principal=principal,
            request_id=request_id,
        )

    # Runners

    def runners(self, actor: Actor) -> list[RunnerView]:
        conn = self._conn()
        try:
            return [
                self._view(conn, actor, row)
                for row in list_runners(conn)
                if self._visible(actor, row)
            ]
        finally:
            conn.close()

    def runner(self, actor: Actor, runner_id: str) -> RunnerView:
        conn = self._conn()
        try:
            return self._view(conn, actor, self._runner(conn, actor, runner_id))
        finally:
            conn.close()

    @staticmethod
    def _address_fields(
        connection: str, host: str | None, port: int | None, target_id: str | None
    ) -> tuple[str | None, int | None, str | None]:
        if connection == "local":
            return None, None, None
        if connection == "direct":
            name = (host or "").strip()
            if not _HOST.match(name):
                raise _invalid("Enter the runner's host name or IP address.", "host")
            if port is None or not 1 <= port <= 65535:
                raise _invalid("Use a port between 1 and 65535.", "port")
            return name, port, None
        if not target_id or not _ID.match(target_id):
            raise _invalid(
                "Choose the tcp tunnel target for the runner's SSH port.", "targetId"
            )
        return None, None, target_id

    async def check_host(
        self, actor: Actor, data: RunnerAddressInput, request_id: str
    ) -> HostKeyResponse:
        if data.connection == "direct" and actor.platform_role != "admin":
            raise _forbidden("Only platform admins can add runners reached directly.")
        if actor.platform_role != "admin" and actor.team_role != "owner":
            raise _forbidden("Only platform admins and team owners can add runners.")
        host, port, target_id = self._address_fields(
            data.connection, data.host, data.port, data.target_id
        )
        address = RunnerAddress(
            connection=cast(Literal["direct", "tunnel"], data.connection),
            host=host,
            port=port,
            target_id=target_id,
            username="tester",
            auth_method="password",
            secret=HopSecret(),
            host_key=None,
        )
        line, fingerprint = await read_host_key(
            address,
            manager=self._tunnels(),
            principal=Principal.from_actor(actor),
            request_id=request_id,
        )
        return HostKeyResponse(host_key=line, fingerprint=fingerprint)

    def _secret(
        self,
        data: CreateRunnerRequest | UpdateRunnerRequest,
        previous: HopSecret | None,
        previous_method: str | None,
    ) -> HopSecret:
        if data.connection == "local":
            return HopSecret()
        same_method = previous is not None and previous_method == data.auth_method
        if data.auth_method == "password":
            password = data.password or (
                previous.password if same_method and previous else None
            )
            if not password:
                raise _invalid("Enter the runner account's password.", "password")
            secret = HopSecret(password=password)
        else:
            private_key = data.private_key or (
                previous.private_key if same_method and previous else None
            )
            if not private_key:
                raise _invalid("Paste the runner account's private key.", "privateKey")
            passphrase = (
                data.passphrase
                if data.private_key
                else (previous.passphrase if previous else None)
            )
            secret = HopSecret(private_key=private_key, passphrase=passphrase or None)
        try:
            client_auth(
                HopConfig(
                    position=1,
                    host="runner",
                    port=22,
                    username="runner",
                    auth_method="password" if data.auth_method == "password" else "key",
                    secret=secret,
                )
            )
        except TunnelError as exc:
            message = exc.message.replace("Hop 1: ", "").replace(
                "Hop 1 ", "The runner "
            )
            field_name = "password" if data.auth_method == "password" else "privateKey"
            raise _invalid(message, field_name) from exc
        return secret

    def _check_target(
        self, conn: apsw.Connection, actor: Actor, target_id: str
    ) -> None:
        target = authorize_use(
            conn, Principal.from_actor(actor), target_id, "write", "loadtest"
        )
        if target.protocol != "tcp":
            raise _invalid(
                "Choose a tcp target that points at the runner's SSH port.", "targetId"
            )

    def _common(
        self, data: CreateRunnerRequest | UpdateRunnerRequest, actor: Actor
    ) -> tuple[str, str | None, int | None, str | None, str]:
        name = _text(data.name, limit=80, field_name="name", label="Name")
        if data.connection == "direct" and actor.platform_role != "admin":
            raise _forbidden(
                "Only platform admins can add runners reached directly. "
                "Reach the runner through a tunnel target instead."
            )
        if data.connection == "local":
            if actor.platform_role != "admin":
                raise _forbidden(
                    "Only platform admins can create or modify local host runners."
                )
            return name, None, None, None, ""
        host, port, target_id = self._address_fields(
            data.connection, data.host, data.port, data.target_id
        )
        if not _USERNAME.match(data.username.strip()):
            raise _invalid("Enter the runner account's user name.", "username")
        host_key = data.host_key.strip()
        if _fingerprint(host_key) is None:
            raise _invalid("Check the host and approve its host key.", "hostKey")
        return name, host, port, target_id, host_key

    async def create(
        self, actor: Actor, data: CreateRunnerRequest, request_id: str
    ) -> RunnerView:
        if data.team_id is None:
            if actor.platform_role != "admin":
                raise _forbidden("Only platform admins can add runners for everyone.")
            if data.run_policy == "team":
                raise _invalid(
                    "Runners for everyone use the managers or everyone policy.",
                    "runPolicy",
                )
        elif not self.can_manage(actor, data.team_id):
            raise _forbidden("Only the team's owners can add runners for it.")
        name, host, port, target_id, host_key = self._common(data, actor)
        config = check_config(
            data.config, admin=actor.platform_role == "admin", previous=None
        )
        runner_id = str(uuid_utils.uuid7())
        sealed = self._seal(runner_id, self._secret(data, None, None))
        now = _now_ms()

        def write(conn: apsw.Connection) -> RunnerView:
            if (
                data.team_id is not None
                and not conn.cursor()
                .execute("SELECT 1 FROM teams WHERE id = ?", (data.team_id,))
                .fetchone()
            ):
                raise _invalid("That team doesn't exist.", "teamId")
            if target_id is not None:
                self._check_target(conn, actor, target_id)
            save_runner(
                conn,
                runner_id=runner_id,
                team_id=data.team_id,
                name=name,
                connection=data.connection,
                target_id=target_id,
                host=host,
                port=port,
                username=data.username.strip(),
                auth_method=data.auth_method,
                secret_encrypted=sealed,
                host_key=host_key,
                config=config,
                run_policy=data.run_policy,
                enabled=data.enabled,
                key_version=KEY_VERSION,
                actor_id=actor.user_id,
                now_ms=now,
            )
            self._audit(
                conn,
                actor,
                "loadtest.runner.create",
                request_id,
                {"runnerId": runner_id},
            )
            row = get_runner(conn, runner_id)
            assert row is not None
            return self._view(conn, actor, row)

        return await self.writer.execute_write(write)

    async def update(
        self, actor: Actor, runner_id: str, data: UpdateRunnerRequest, request_id: str
    ) -> RunnerView:
        conn = self._conn()
        try:
            row = self._runner(conn, actor, runner_id)
        finally:
            conn.close()
        if not self.can_manage(actor, row.team_id):
            raise _forbidden("Only the runner's managers can change it.")
        if row.team_id is None and data.run_policy == "team":
            raise _invalid(
                "Runners for everyone use the managers or everyone policy.", "runPolicy"
            )
        name, host, port, target_id, host_key = self._common(data, actor)
        config = check_config(
            data.config, admin=actor.platform_role == "admin", previous=row.config
        )
        try:
            previous = self._open(row)
        except TesterError:
            previous = None
        sealed = self._seal(row.id, self._secret(data, previous, row.auth_method))
        now = _now_ms()

        def write(conn: apsw.Connection) -> RunnerView:
            if target_id is not None and target_id != row.target_id:
                self._check_target(conn, actor, target_id)
            save_runner(
                conn,
                runner_id=row.id,
                team_id=row.team_id,
                name=name,
                connection=data.connection,
                target_id=target_id,
                host=host,
                port=port,
                username=data.username.strip(),
                auth_method=data.auth_method,
                secret_encrypted=sealed,
                host_key=host_key,
                config=config,
                run_policy=data.run_policy,
                enabled=data.enabled,
                key_version=KEY_VERSION,
                actor_id=actor.user_id,
                now_ms=now,
            )
            self._audit(
                conn, actor, "loadtest.runner.update", request_id, {"runnerId": row.id}
            )
            fresh = get_runner(conn, row.id)
            assert fresh is not None
            return self._view(conn, actor, fresh)

        return await self.writer.execute_write(write)

    async def delete(self, actor: Actor, runner_id: str, request_id: str) -> None:
        def write(conn: apsw.Connection) -> None:
            row = self._runner(conn, actor, runner_id)
            if not self.can_manage(actor, row.team_id):
                raise _forbidden("Only the runner's managers can delete it.")
            if runner_busy(conn, row.id):
                raise TesterError(
                    "loadtest.runner_busy", "Stop the running load test first.", 409
                )
            delete_runner(conn, row.id)
            self._audit(
                conn, actor, "loadtest.runner.delete", request_id, {"runnerId": row.id}
            )

        await self.writer.execute_write(write)

    # Preflight and provisioning

    @staticmethod
    async def _preflight(remote: Remote, config: RunnerConfig) -> k6.Preflight:
        code, out, err = await remote.run(
            k6.preflight_command(config.k6_path, config.work_dir), limit=30
        )
        if code != 0 and not out:
            raise TesterError(
                "loadtest.preflight_failed",
                f"The runner could not run the checks: {err.strip()[:300] or code}",
                502,
            )
        return k6.parse_preflight(out, config.work_dir)

    @staticmethod
    def local_binary(config: RunnerConfig, arch: str | None) -> Path | None:
        """The k6 binary on the Tester server to upload, if there is a valid one."""
        if arch is None:
            return None
        template = config.local_binary_path or str(
            get_data_dir() / "k6" / "k6-linux-{arch}"
        )
        path = Path(template.replace("{arch}", arch))
        try:
            if not path.is_file() or path.stat().st_size > MAX_BINARY_BYTES:
                return None
            with path.open("rb") as handle:
                return path if handle.read(4) == _ELF else None
        except OSError:
            return None

    def _preflight_view(
        self, row: RunnerRow, report: k6.Preflight
    ) -> PreflightResponse:
        problems: list[str] = []
        if row.connection != "local" and report.os and report.os != "Linux":
            problems.append(
                f"The runner runs {report.os}; Tester supports Linux remote runners."
            )
        if report.arch is None:
            problems.append(
                "The runner's CPU architecture isn't one k6 publishes builds for."
            )
        if not report.work_dir_writable:
            problems.append(f"The runner account can't write to {report.work_dir}.")
        if report.k6_path is None:
            problems.append(
                "k6 isn't installed at the configured path or in the work directory."
            )
        if not report.has_timeout:
            problems.append(
                "The runner has no `timeout` command, so a run only stops early while "
                "Tester stays connected."
            )
        if row.config.systemd_run and not report.has_systemd_run:
            problems.append(
                "Resource limits need systemd-run, which the runner doesn't have."
            )
        upload = self.local_binary(row.config, report.arch)
        return PreflightResponse(
            os=report.os,
            arch=report.arch,
            work_dir=report.work_dir,
            work_dir_writable=report.work_dir_writable,
            k6_path=report.k6_path,
            k6_version=report.k6_version,
            ready=report.k6_path is not None
            and report.work_dir_writable
            and not (row.config.systemd_run and not report.has_systemd_run),
            can_download=bool(
                report.arch
                and report.has_downloader
                and report.has_tar
                and report.work_dir_writable
            ),
            can_upload=upload is not None and report.work_dir_writable,
            download_url=k6.download_url(
                row.config.download_url, row.config.k6_version, report.arch
            )
            if report.arch
            else None,
            upload_source=str(upload) if upload else None,
            systemd_run_available=report.has_systemd_run,
            problems=problems,
        )

    async def preflight(
        self, actor: Actor, runner_id: str, request_id: str
    ) -> PreflightResponse:
        conn = self._conn()
        try:
            row = self._runner(conn, actor, runner_id)
        finally:
            conn.close()
        self._require_run(actor, row)
        if row.connection == "local":
            report = await self._local_preflight(row.config)
        else:
            remote = await self._connect(Principal.from_actor(actor), row, request_id)
            try:
                report = await self._preflight(remote, row.config)
            finally:
                await remote.close()
        return self._preflight_view(row, report)

    async def provision(
        self, actor: Actor, runner_id: str, mode: ProvisionMode, request_id: str
    ) -> ProvisionResponse:
        conn = self._conn()
        try:
            row = self._runner(conn, actor, runner_id)
            busy = runner_busy(conn, row.id)
        finally:
            conn.close()
        self._require_run(actor, row)
        if busy:
            raise TesterError(
                "loadtest.runner_busy", "A load test is running on this runner.", 409
            )
        remote = await self._connect(Principal.from_actor(actor), row, request_id)
        try:
            report = await self._preflight(remote, row.config)
            view = self._preflight_view(row, report)
            target = k6.provisioned_path(report.work_dir)
            if mode == "download":
                if not view.can_download or view.download_url is None:
                    raise TesterError(
                        "loadtest.cannot_download",
                        "The runner needs curl or wget, tar, and a writable work directory "
                        "to download k6.",
                        409,
                    )
                code, out, err = await remote.run(
                    k6.download_command(view.download_url, report.work_dir), limit=600
                )
            else:
                source = self.local_binary(row.config, report.arch)
                if source is None or not report.work_dir_writable:
                    raise TesterError(
                        "loadtest.cannot_upload",
                        "There is no k6 binary for this runner's architecture on the Tester "
                        "server. Put one at data/k6/k6-linux-<arch>.",
                        409,
                    )
                await remote.run(
                    k6.prepare_command(f"{report.work_dir.rstrip('/')}/bin")
                )
                await remote.put_file(source, f"{target}.part")
                binary = shlex.quote(target)
                code, out, err = await remote.run(
                    k6.sh(
                        f"mv -f {shlex.quote(target + '.part')} {binary} && "
                        f"chmod 755 {binary} && {binary} version | head -n 1"
                    ),
                    limit=60,
                )
            if code != 0:
                raise TesterError(
                    "loadtest.provision_failed",
                    f"Installing k6 failed: {(err or out).strip()[-500:] or f'exit code {code}'}",
                    502,
                )
        finally:
            await remote.close()

        def write(conn: apsw.Connection) -> None:
            self._audit(
                conn,
                actor,
                "loadtest.runner.provision",
                request_id,
                {"runnerId": row.id, "mode": mode},
            )

        await self.writer.execute_write(write)
        version = out.strip().splitlines()[-1] if out.strip() else None
        return ProvisionResponse(k6_path=target, k6_version=version)

    # Runs

    def _check_run(
        self, data: StartRunRequest, row: RunnerRow
    ) -> tuple[str, str, dict[str, str]]:
        name = _text(data.name, limit=120, field_name="name", label="Name")
        if not data.script.strip():
            raise _invalid("The run needs a k6 script.", "script")
        if len(data.script.encode()) > MAX_SCRIPT_BYTES:
            raise _invalid("The script is larger than 1 MB.", "script")
        if not 1 <= data.vus <= row.config.max_vus:
            raise _invalid(
                f"This runner allows 1 to {row.config.max_vus} virtual users.", "vus"
            )
        if not 1 <= data.duration_seconds <= row.config.max_duration_seconds:
            raise _invalid(
                f"This runner allows runs of up to {row.config.max_duration_seconds} seconds.",
                "durationSeconds",
            )
        if len(data.env) > MAX_ENV:
            raise _invalid(f"Pass at most {MAX_ENV} variables.", "env")
        env: dict[str, str] = {}
        for index, item in enumerate(data.env):
            if not k6.ENV_NAME.match(item.key):
                raise _invalid(
                    "Variable names use letters, digits and _.", f"env.{index}.key"
                )
            upper_key = item.key.upper()
            if (
                not is_safe_env_key(item.key)
                or upper_key
                in {
                    "PATH",
                    "HOME",
                    "USERPROFILE",
                    "TEMP",
                    "TMP",
                    "TMPDIR",
                    "PYTHONPATH",
                }
                or upper_key.startswith("K6_")
            ):
                raise _invalid(
                    "That environment variable name is reserved by the runner.",
                    f"env.{index}.key",
                )
            if len(item.value) > MAX_ENV_VALUE or any(
                c in item.value for c in "\r\n\0"
            ):
                raise _invalid(
                    "Values must be one line of at most 16 KB.", f"env.{index}.value"
                )
            env[item.key] = item.value
        if data.workspace_id is not None and not _ID.match(data.workspace_id):
            raise _invalid("Unknown workspace.", "workspaceId")
        return name, data.script, env

    def _project_inputs(
        self, actor: Actor, data: StartRunRequest, script: str
    ) -> tuple[dict[str, str], dict[str, str], str]:
        """The project environment, the files to upload and the entry script's path."""
        if data.project_id is None:
            if data.environment_id is not None or data.entry_path is not None:
                raise _invalid("Pick the project these belong to.", "projectId")
            return {}, {"script.js": script}, "script.js"
        entry = (
            check_path(data.entry_path, "scenario", "entryPath")
            if data.entry_path is not None
            else "script.js"
        )
        files = {**self.projects.bundle(actor, data.project_id), entry: script}
        if data.environment_id is None:
            return {}, files, entry
        env = self.projects.resolve_environment(
            actor, data.project_id, data.environment_id
        )
        if len(env) + len(data.env) > MAX_ENV:
            raise _invalid(f"Pass at most {MAX_ENV} variables.", "env")
        return env, files, entry

    async def start_run(
        self, actor: Actor, data: StartRunRequest, request_id: str
    ) -> RunView:
        conn = self._conn()
        try:
            row = self._runner(conn, actor, data.runner_id)
        finally:
            conn.close()
        self._require_run(actor, row)
        name, script, overrides = self._check_run(data, row)
        project_env, files, entry = self._project_inputs(actor, data, script)
        extract_cfg = data.extract_config
        if extract_cfg is None and data.project_id:
            conn = self._conn()
            try:
                extract_cfg = self._load_project_extract_config(conn, data.project_id)
            finally:
                conn.close()
        if extract_cfg is not None and extract_cfg.enabled and extract_cfg.rules:
            errs = lt_extract.validate_extract_config(extract_cfg)
            if errs:
                raise TesterError(
                    "loadtest.invalid_extract_config",
                    "Invalid extraction config: " + "; ".join(errs),
                    400,
                )
            extract_cfg = lt_extract.sanitize_extract_config(extract_cfg)
            self._check_extract_table_access(actor, extract_cfg)
            data = msgspec.structs.replace(data, extract_config=extract_cfg)
        else:
            extract_cfg = None
        # Instrument only the ephemeral uploaded copy when tracing or extraction is enabled.
        # User scripts stored in SQLite are never mutated.
        files = lt_traces.instrument_files(
            files,
            trace_mode=data.trace_mode,
            slow_threshold_ms=data.slow_threshold_ms,
            extract_config=extract_cfg,
        )
        env = {**project_env, **overrides}
        launch = self._launch_local if row.connection == "local" else self._launch
        return await launch(
            actor,
            row,
            name,
            script,
            env,
            data,
            request_id,
            files=files,
            entry=entry,
        )

    async def _launch(
        self,
        actor: Actor,
        row: RunnerRow,
        name: str,
        script: str,
        env: dict[str, str],
        data: StartRunRequest,
        request_id: str,
        *,
        files: dict[str, str],
        entry: str,
    ) -> RunView:
        remote = await self._connect(Principal.from_actor(actor), row, request_id)
        try:
            report = await self._preflight(remote, row.config)
            view = self._preflight_view(row, report)
            if report.k6_path is None:
                raise TesterError(
                    "loadtest.k6_missing",
                    "k6 isn't installed on this runner yet.",
                    409,
                    {
                        "canDownload": str(view.can_download).lower(),
                        "canUpload": str(view.can_upload).lower(),
                    },
                )
            if not view.ready:
                raise TesterError(
                    "loadtest.runner_not_ready", " ".join(view.problems), 409
                )
        except BaseException:
            await remote.close()
            raise

        run_id = str(uuid_utils.uuid7())
        now = _now_ms()
        self._run_actors[run_id] = actor
        extract_json = (
            msgspec.json.encode(data.extract_config).decode()
            if data.extract_config and data.extract_config.enabled
            else None
        )
        if data.project_id and data.environment_id:
            with contextlib.suppress(TesterError):
                sec = self.projects.secret_values(
                    actor, data.project_id, data.environment_id
                )
                if sec:
                    self._run_secrets[run_id] = sec

        def insert(conn: apsw.Connection) -> None:
            insert_run(
                conn,
                run_id=run_id,
                runner_id=row.id,
                workspace_id=data.workspace_id,
                name=name,
                script_encrypted=self.vault.seal(
                    _Script(script), table=_RUNS, row_id=run_id, purpose="script"
                ),
                vus=data.vus,
                duration_seconds=data.duration_seconds,
                key_version=KEY_VERSION,
                created_by=actor.user_id,
                launch_session_id=actor.credential_id
                if actor.credential == "session"
                else None,
                now_ms=now,
                project_id=data.project_id,
                trace_mode=data.trace_mode,
                extract_config_json=extract_json,
            )
            self._audit(
                conn,
                actor,
                "loadtest.run.start",
                request_id,
                {
                    "runId": run_id,
                    "runnerId": row.id,
                    "projectId": data.project_id,
                    "vus": data.vus,
                    "durationSeconds": data.duration_seconds,
                    "envNames": sorted(env),
                },
            )

        try:
            await self.writer.execute_write(insert)
        except BaseException:
            await remote.close()
            raise

        directory = k6.run_dir(report.work_dir, run_id)
        try:
            folders = sorted({path.rsplit("/", 1)[0] for path in files if "/" in path})
            code, _, err = await remote.run(k6.prepare_dirs_command(directory, folders))
            if code != 0:
                raise TesterError(
                    "loadtest.start_failed",
                    f"Could not create {directory}: {err.strip()[:300]}",
                    502,
                )
            await remote.put(f"{directory}/launch.sh", k6.LAUNCHER.encode(), 0o700)
            for path, content in files.items():
                await remote.put(f"{directory}/{path}", content.encode(), 0o600)
            port = random.randint(30000, 59999)
            arguments = k6.k6_arguments(
                report.k6_path or "k6",
                port,
                systemd_run=row.config.systemd_run,
                memory_max=row.config.memory_max,
                cpu_quota=row.config.cpu_quota,
                deadline_seconds=data.duration_seconds + GRACE_SECONDS
                if report.has_timeout
                else None,
                script=entry,
                vus=1 if data.trace_mode == "debug" else data.vus,
                duration_seconds=data.duration_seconds,
                iterations=1 if data.trace_mode == "debug" else None,
            )
            code, out, err = await remote.run(
                k6.launch_command(directory, arguments),
                stdin=k6.env_input(env),
                limit=30,
            )
            try:
                pid, ticks = k6.parse_launch(out)
            except ValueError as exc:
                raise TesterError(
                    "loadtest.start_failed",
                    f"k6 did not start: {(err or out).strip()[:300] or f'exit code {code}'}",
                    502,
                ) from exc
        except BaseException as exc:
            message = (
                exc.message
                if isinstance(exc, TesterError)
                else "The run could not start."
            )
            await self._update(
                run_id, state="failed", finished_at=_now_ms(), error_message=message
            )
            with contextlib.suppress(Exception):
                await remote.run(k6.cleanup_command(directory), limit=15)
            await remote.close()
            raise

        await self._update(
            run_id,
            state="running",
            remote_dir=directory,
            remote_pid=pid,
            remote_start_ticks=ticks,
            api_port=port,
            started_at=_now_ms(),
        )
        self._watch(run_id, remote)
        return self.run(actor, run_id)

    def _run_view(
        self,
        actor: Actor,
        run: RunRow,
        runner: RunnerRow | None,
        latest: tuple[Any, ...] | None,
    ) -> RunView:
        manager = runner is not None and self.can_manage(actor, runner.team_id)
        return RunView(
            id=run.id,
            runner_id=run.runner_id,
            runner_name=run.runner_name,
            workspace_id=run.workspace_id,
            name=run.name,
            state=run.state,
            vus=run.vus,
            duration_seconds=run.duration_seconds,
            exit_code=run.exit_code,
            thresholds_failed=run.thresholds_failed,
            error_message=run.error_message,
            created_by=run.created_by,
            created_by_name=run.created_by_name,
            created_at=run.created_at,
            started_at=run.started_at,
            finished_at=run.finished_at,
            latest=_sample_view(latest) if latest else None,
            can_cancel=run.state in ("starting", "running")
            and actor.credential == "session"
            and (run.created_by == actor.user_id or manager),
            project_id=run.project_id,
        )

    def _visible_run(
        self, conn: apsw.Connection, actor: Actor, run_id: str
    ) -> tuple[RunRow, RunnerRow]:
        run = get_run(conn, run_id) if _ID.match(run_id) else None
        runner = get_runner(conn, run.runner_id) if run else None
        if (
            run is None
            or runner is None
            or not (
                run.created_by == actor.user_id
                or self.can_manage(actor, runner.team_id)
            )
        ):
            raise _not_found("Run")
        return run, runner

    def runs(
        self,
        actor: Actor,
        *,
        runner_id: str | None = None,
        project_id: str | None = None,
        limit: int = 50,
    ) -> list[RunView]:
        limit = max(1, min(limit, 200))
        conn = self._conn()
        try:
            runners = {row.id: row for row in list_runners(conn)}
            if actor.platform_role == "admin":
                rows = list_runs(
                    conn,
                    runner_id=runner_id,
                    created_by=None,
                    runner_ids=None,
                    limit=limit,
                    project_id=project_id,
                )
            else:
                managed = [
                    row.id
                    for row in runners.values()
                    if self.can_manage(actor, row.team_id)
                ]
                rows = list_runs(
                    conn,
                    runner_id=runner_id,
                    created_by=actor.user_id,
                    runner_ids=managed,
                    limit=limit,
                    project_id=project_id,
                )
            latest = latest_samples(conn, [run.id for run in rows])
            return [
                self._run_view(
                    actor, run, runners.get(run.runner_id), latest.get(run.id)
                )
                for run in rows
            ]
        finally:
            conn.close()

    def run(self, actor: Actor, run_id: str) -> RunView:
        conn = self._conn()
        try:
            run, runner = self._visible_run(conn, actor, run_id)
            latest = latest_samples(conn, [run.id]).get(run.id)
            return self._run_view(actor, run, runner, latest)
        finally:
            conn.close()

    def run_detail(self, actor: Actor, run_id: str) -> RunDetailResponse:
        conn = self._conn()
        try:
            run, runner = self._visible_run(conn, actor, run_id)
            latest = latest_samples(conn, [run.id]).get(run.id)
        finally:
            conn.close()
        summary: dict[str, Any] | None = None
        if run.summary_json:
            with contextlib.suppress(msgspec.DecodeError, msgspec.ValidationError):
                summary = msgspec.json.decode(run.summary_json, type=dict[str, Any])
        try:
            script: str | None = self.vault.open(
                run.script_encrypted,
                _Script,
                table=_RUNS,
                row_id=run.id,
                purpose="script",
                key_version=run.key_version,
            ).script
        except ValueError:
            script = None
        log_tail = self._live_logs.get(run_id) or run.log_tail
        if (run.state in ACTIVE_STATES or log_tail is None) and run.remote_dir:
            try:
                p = Path(run.remote_dir) / "k6.log"
                if p.is_file():
                    content = p.read_text(encoding="utf-8", errors="replace")
                    if content:
                        clean_log, entries = lt_traces.extract_traces_from_log(
                            content, self._run_secrets.get(run_id, ())
                        )
                        if entries:
                            self._live_traces[run_id] = entries
                        log_tail = redact_secrets(
                            clean_log[-MAX_LOG_BYTES:],
                            self._run_secrets.get(run_id, ()),
                        )
                        if log_tail is not None:
                            self._live_logs[run_id] = log_tail
            except Exception:
                pass
        log_tail = redact_secrets(log_tail, self._run_secrets.get(run_id, ()))
        return RunDetailResponse(
            run=self._run_view(actor, run, runner, latest),
            summary=summary,
            log_tail=log_tail,
            script=script,
        )

    def run_traces(self, actor: Actor, run_id: str) -> RunTracesResponse:
        conn = self._conn()
        try:
            run, _ = self._visible_run(conn, actor, run_id)
        finally:
            conn.close()

        duration_s = float(
            max(
                1,
                ((run.finished_at or _now_ms()) - (run.started_at or run.created_at))
                / 1000,
            )
            if run.started_at
            else max(1, run.duration_seconds)
        )
        live_entries = self._live_traces.get(run_id)
        parsed_traces: list[lt_traces.TraceEntry] = []
        if live_entries is not None:
            parsed_traces = list(live_entries)
        elif run.traces_json:
            with contextlib.suppress(Exception):
                parsed_traces = msgspec.json.decode(
                    run.traces_json, type=list[lt_traces.TraceEntry]
                )

        agg_rows: list[lt_traces.AggregateRow] = []
        if run.aggregate_json and live_entries is None:
            with contextlib.suppress(Exception):
                agg_rows = msgspec.json.decode(
                    run.aggregate_json, type=list[lt_traces.AggregateRow]
                )
        if not agg_rows:
            summary_dict: dict[str, Any] | None = None
            if run.summary_json:
                with contextlib.suppress(Exception):
                    summary_dict = msgspec.json.decode(
                        run.summary_json, type=dict[str, Any]
                    )
            agg_rows = lt_traces.merge_aggregate_rows(
                lt_traces.build_aggregate_from_summary(summary_dict, duration_s),
                lt_traces.build_aggregate_from_traces(parsed_traces, duration_s),
            )

        return RunTracesResponse(
            trace_mode=run.trace_mode,
            traces=[msgspec.to_builtins(t) for t in parsed_traces],
            aggregate=[msgspec.to_builtins(a) for a in agg_rows],
        )

    # Extraction config, zero-data-loss draining & customizable output

    def _load_project_extract_config(
        self, conn: apsw.Connection, project_id: str
    ) -> lt_extract.ExtractConfig:
        raw = (
            conn.cursor()
            .execute(
                "SELECT extract_config_json FROM loadtest_projects WHERE id = ?",
                (project_id,),
            )
            .fetchone()
        )
        if not raw or not raw[0]:
            return lt_extract.ExtractConfig()
        try:
            return msgspec.json.decode(str(raw[0]), type=lt_extract.ExtractConfig)
        except Exception:
            return lt_extract.ExtractConfig()

    def _check_extract_table_access(
        self, actor: Actor, config: lt_extract.ExtractConfig
    ) -> None:
        table_name = config.output.table_name.strip()
        if not table_name:
            return
        if actor.credential == "access_token" and "tables.write" not in actor.scopes:
            raise TesterError(
                "auth.forbidden",
                "The tables.write scope is required to write extracted rows to a Table.",
                403,
            )
        tables = self._tables() if self._tables else None
        if tables is None:
            return
        try:
            tbl = tables.get_table(actor, table_name, include_rows=False)
        except TesterError as exc:
            if exc.status_code == 404 and config.output.create_if_missing:
                return
            raise
        if not tbl.can_write:
            raise TesterError(
                "auth.forbidden",
                f"You do not have write permission on Table '{table_name}'.",
                403,
            )

    def get_project_extract_config(
        self, actor: Actor, project_id: str
    ) -> lt_extract.ExtractConfig:
        self.projects.visible_project(actor, project_id)
        conn = self._conn()
        try:
            return self._load_project_extract_config(conn, project_id)
        finally:
            conn.close()

    async def save_project_extract_config(
        self,
        actor: Actor,
        project_id: str,
        config: lt_extract.ExtractConfig,
        request_id: str,
    ) -> lt_extract.ExtractConfig:
        detail = self.projects.project(actor, project_id)
        if not detail.project.can_manage:
            raise TesterError(
                "auth.forbidden", "You cannot modify this project.", 403
            )
        errs = lt_extract.validate_extract_config(config)
        if errs:
            raise TesterError(
                "loadtest.invalid_extract_config",
                "Invalid extraction config: " + "; ".join(errs),
                400,
            )
        clean = lt_extract.sanitize_extract_config(config)
        self._check_extract_table_access(actor, clean)
        encoded = msgspec.json.encode(clean).decode()
        now = _now_ms()

        def write(conn: apsw.Connection) -> None:
            conn.cursor().execute(
                "UPDATE loadtest_projects SET extract_config_json = ?, updated_at = ? WHERE id = ?",
                (encoded, now, project_id),
            )
            self._audit(
                conn,
                actor,
                "loadtest.extract_config.save",
                request_id,
                {"projectId": project_id, "enabled": clean.enabled, "ruleCount": len(clean.rules)},
            )

        await self.writer.execute_write(write)
        return clean

    def run_extracted(
        self,
        actor: Actor,
        run_id: str,
        fmt: lt_extract.OutputFormat | None = None,
    ) -> RunExtractedResponse:
        conn = self._conn()
        try:
            run, _ = self._visible_run(conn, actor, run_id)
        finally:
            conn.close()
        cfg: lt_extract.ExtractConfig | None = None
        if run.extract_config_json:
            with contextlib.suppress(Exception):
                cfg = msgspec.json.decode(
                    run.extract_config_json, type=lt_extract.ExtractConfig
                )
        stats = lt_extract.ExtractStats()
        if run.extract_stats_json:
            with contextlib.suppress(Exception):
                stats = msgspec.json.decode(
                    run.extract_stats_json, type=lt_extract.ExtractStats
                )
        rows: list[dict[str, Any]] = []
        if run.extracted_preview_json:
            with contextlib.suppress(Exception):
                decoded = msgspec.json.decode(
                    run.extracted_preview_json, type=list[dict[str, Any]]
                )
                rows = decoded
        formatted: str | None = None
        mime_type: str | None = None
        extension: str | None = None
        if fmt is not None:
            out_cfg = cfg.output if cfg else lt_extract.OutputConfig()
            formatted, mime_type, extension = lt_extract.format_extracted_rows(
                rows, out_cfg, fmt
            )
        return RunExtractedResponse(
            stats=stats,
            rows=rows,
            config=cfg,
            formatted=formatted,
            mime_type=mime_type,
            extension=extension,
        )

    async def _drain_extract_bytes(
        self, run_id: str, raw_bytes: bytes, *, final: bool = False
    ) -> int:
        """Parse complete `~EX:` lines from raw bytes, validate, redact & flush to Table sink.

        Returns the new byte offset persisted for the run.
        """
        conn = self._conn()
        try:
            run = get_run(conn, run_id)
        finally:
            conn.close()
        if run is None or not run.extract_config_json:
            return 0
        try:
            cfg = msgspec.json.decode(
                run.extract_config_json, type=lt_extract.ExtractConfig
            )
        except Exception:
            return run.extract_offset
        if not cfg.enabled or not cfg.rules:
            return run.extract_offset

        prior_offset = run.extract_offset
        _, tuples, new_offset = lt_extract.parse_extract_chunk(
            raw_bytes, prior_offset=prior_offset, final=final
        )
        if new_offset == prior_offset and not tuples:
            return prior_offset

        prior_stats = lt_extract.ExtractStats()
        if run.extract_stats_json:
            with contextlib.suppress(Exception):
                prior_stats = msgspec.json.decode(
                    run.extract_stats_json, type=lt_extract.ExtractStats
                )
        prior_preview: list[dict[str, Any]] = []
        if run.extracted_preview_json:
            with contextlib.suppress(Exception):
                prior_preview = msgspec.json.decode(
                    run.extracted_preview_json, type=list[dict[str, Any]]
                )

        secrets = self._run_secrets.get(run_id, ())
        records, valid_c, invalid_c, dropped_c = lt_extract.process_extract_tuples(
            tuples,
            run_id=run_id,
            config=cfg,
            secrets=secrets,
            already_extracted=prior_stats.extracted,
        )

        inserted = prior_stats.inserted
        updated = prior_stats.updated
        table_id = prior_stats.table_id
        table_name = prior_stats.table_name or (cfg.output.table_name or None)
        last_error = prior_stats.error
        last_flushed_at = prior_stats.last_flushed_at

        sink_records = (
            [r for r in records if r.get("valid", True)]
            if cfg.output.only_valid
            else records
        )
        tables = self._tables() if self._tables else None
        actor = self._run_actors.get(run_id)
        if sink_records and cfg.output.table_name and tables is not None and actor is not None:
            from server.tables.schemas import CaptureRecordsRequest

            upsert_col = (
                cfg.output.upsert_by
                or ("_extract_key" if cfg.output.dedupe else None)
            )
            batch_size = max(1, cfg.caps.flush_batch_size)
            try:
                for i in range(0, len(sink_records), batch_size):
                    chunk = sink_records[i : i + batch_size]
                    res = await tables.capture_records(
                        actor,
                        CaptureRecordsRequest(
                            table=cfg.output.table_name,
                            records=chunk,
                            upsert_by=upsert_col,
                            create_if_missing=cfg.output.create_if_missing,
                            auto_add_columns=cfg.output.auto_add_columns,
                            source={
                                "kind": "loadtest",
                                "runId": run_id,
                                "projectId": run.project_id,
                                "name": run.name,
                            },
                            notes=f"Extracted from load test run {run.name}",
                        ),
                    )
                    inserted += res.inserted
                    updated += res.updated
                    table_id = res.table_id
                    table_name = res.table_name
                last_flushed_at = _now_ms()
                last_error = None
            except Exception as exc:
                last_error = str(exc)[:300]
                logger.warning("Extract sink flush failed for run %s: %s", run_id, exc)

        max_preview = cfg.caps.max_preview_rows
        merged_preview = (prior_preview + records)[-max_preview:] if records else prior_preview
        next_stats = lt_extract.ExtractStats(
            extracted=prior_stats.extracted + len(records),
            valid=prior_stats.valid + valid_c,
            invalid=prior_stats.invalid + invalid_c,
            inserted=inserted,
            updated=updated,
            dropped=prior_stats.dropped + dropped_c,
            bytes_read=prior_stats.bytes_read + max(0, new_offset - prior_offset),
            table_id=table_id,
            table_name=table_name,
            error=last_error,
            last_flushed_at=last_flushed_at,
        )
        await self._update(
            run_id,
            extract_offset=new_offset,
            extract_stats_json=msgspec.json.encode(next_stats).decode(),
            extracted_preview_json=msgspec.json.encode(merged_preview).decode(),
        )
        return new_offset

    async def _drain_local_extract(
        self, run_id: str, log_file: Path, *, final: bool = False
    ) -> None:
        conn = self._conn()
        try:
            run = get_run(conn, run_id)
        finally:
            conn.close()
        if run is None or not run.extract_config_json:
            return
        try:
            cfg = msgspec.json.decode(
                run.extract_config_json, type=lt_extract.ExtractConfig
            )
        except Exception:
            return
        if not cfg.enabled or not cfg.rules:
            return

        def _read_slice(off: int, cap: int) -> tuple[int, bytes]:
            if not log_file.is_file():
                return 0, b""
            size = log_file.stat().st_size
            if size <= off:
                return size, b""
            with log_file.open("rb") as handle:
                handle.seek(off)
                return size, handle.read(cap)

        offset = run.extract_offset
        chunk_cap = max(16_384, cfg.caps.max_chunk_bytes)
        max_loops = 200 if final else 4
        for _ in range(max_loops):
            try:
                file_size, chunk = await asyncio.to_thread(
                    _read_slice, offset, chunk_cap
                )
            except OSError:
                break
            if not chunk:
                break
            is_eof = final and (offset + len(chunk) >= file_size)
            new_offset = await self._drain_extract_bytes(run_id, chunk, final=is_eof)
            if new_offset <= offset:
                break
            offset = new_offset
            if is_eof:
                break

    async def _drain_remote_extract(
        self, remote: Remote, run: RunRow, *, final: bool = False
    ) -> None:
        if not run.remote_dir or not run.extract_config_json:
            return
        conn = self._conn()
        try:
            fresh = get_run(conn, run.id)
        finally:
            conn.close()
        if fresh is None or not fresh.extract_config_json:
            return
        try:
            cfg = msgspec.json.decode(
                fresh.extract_config_json, type=lt_extract.ExtractConfig
            )
        except Exception:
            return
        if not cfg.enabled or not cfg.rules:
            return

        offset = fresh.extract_offset
        chunk_cap = max(16_384, cfg.caps.max_chunk_bytes)
        max_loops = 200 if final else 4
        for _ in range(max_loops):
            try:
                _, out, _ = await remote.run(
                    k6.read_log_chunk_command(run.remote_dir, offset, chunk_cap),
                    limit=20,
                )
                total_size, chunk = k6.parse_log_chunk(out)
            except Exception:
                break
            if not chunk:
                break
            is_eof = final and (offset + len(chunk) >= total_size)
            new_offset = await self._drain_extract_bytes(run.id, chunk, final=is_eof)
            if new_offset <= offset:
                break
            offset = new_offset
            if is_eof or total_size <= offset:
                break

    def samples(
        self, actor: Actor, run_id: str, *, after: int | None = None, limit: int = 1000
    ) -> SamplesResponse:
        conn = self._conn()
        try:
            run, _ = self._visible_run(conn, actor, run_id)
            rows = list_samples(conn, run.id, after, max(1, min(limit, 5000)))
        finally:
            conn.close()
        return SamplesResponse(
            state=run.state, samples=[_sample_view(raw) for raw in rows]
        )

    async def cancel(self, actor: Actor, run_id: str, request_id: str) -> RunView:
        import signal

        target_pid: int | None = None
        is_local = False

        def write(conn: apsw.Connection) -> None:
            nonlocal target_pid, is_local
            run, runner = self._visible_run(conn, actor, run_id)
            if not (
                run.created_by == actor.user_id
                or self.can_manage(actor, runner.team_id)
            ):
                raise _forbidden(
                    "Only the person who started the run or a manager can stop it."
                )
            if run.state not in ("starting", "running"):
                raise TesterError(
                    "loadtest.not_running", "This run is not running.", 409
                )
            target_pid = run.remote_pid
            is_local = runner.connection == "local"
            update_run(conn, run.id, cancel_requested=1, state="stopping")
            self._audit(
                conn, actor, "loadtest.run.cancel", request_id, {"runId": run.id}
            )

        await self.writer.execute_write(write)

        # Immediately signal local subprocesses so Stop never hangs in "stopping".
        if is_local and target_pid:
            try:
                if os.name == "nt":
                    await asyncio.to_thread(_kill_process_nt, target_pid)
                else:
                    os.kill(target_pid, signal.SIGINT)
            except Exception:
                pass

        return self.run(actor, run_id)

    # Monitoring

    def _watch(self, run_id: str, remote: Remote | None) -> None:
        if run_id in self._monitors:
            return
        task = asyncio.create_task(self._monitor(run_id, remote))
        self._monitors[run_id] = task
        task.add_done_callback(lambda _: self._monitors.pop(run_id, None))

    async def _update(self, run_id: str, **fields: Any) -> None:
        await self.writer.execute_write(lambda conn: update_run(conn, run_id, **fields))

    def _load(self, run_id: str) -> tuple[RunRow | None, RunnerRow | None]:
        conn = self._conn()
        try:
            run = get_run(conn, run_id)
            return run, get_runner(conn, run.runner_id) if run else None
        finally:
            conn.close()

    def _launcher(self, run: RunRow) -> Principal:
        """The session that started the run, for re-opening its tunnel lease."""
        conn = self._conn()
        try:
            raw = (
                conn.cursor()
                .execute(
                    """
                SELECT s.team_id, u.platform_role FROM sessions s JOIN users u ON u.id = s.user_id
                WHERE s.id = ? AND s.user_id = ? AND s.stage = 'full' AND s.revoked_at IS NULL
                  AND s.expires_at > ? AND u.status = 'active'
                """,
                    (run.launch_session_id or "", run.created_by, _now_ms()),
                )
                .fetchone()
            )
        finally:
            conn.close()
        if raw is None:
            raise TesterError(
                "loadtest.session_ended",
                "The session that started this run has ended.",
                401,
            )
        return Principal(
            user_id=run.created_by,
            platform_role=str(raw[1]),
            team_id=raw[0],
            credential="session",
            credential_id=run.launch_session_id or "",
            scopes=frozenset(),
        )

    async def _monitor(self, run_id: str, remote: Remote | None) -> None:
        lost_since: float | None = None
        stop_sent: float | None = None
        killed = False
        try:
            while True:
                run, runner = self._load(run_id)
                if run is None or runner is None or run.state not in ACTIVE_STATES:
                    return
                if run.remote_pid is None or run.remote_dir is None:
                    return
                if remote is None or remote.closed:
                    if remote is not None:
                        await remote.close()
                        remote = None
                    try:
                        principal = (
                            self._launcher(run)
                            if runner.connection == "tunnel"
                            else Principal(
                                user_id=run.created_by,
                                platform_role="member",
                                team_id=None,
                                credential="session",
                                credential_id=run.launch_session_id or "",
                                scopes=frozenset(),
                            )
                        )
                        remote = await self._connect(principal, runner, None)
                    except TesterError as exc:
                        lost_since = lost_since or time.monotonic()
                        if time.monotonic() - lost_since > LOST_AFTER_SECONDS or (
                            exc.code == "loadtest.session_ended"
                        ):
                            await self._update(
                                run_id,
                                state="lost",
                                finished_at=_now_ms(),
                                error_message=f"Tester lost contact with the runner: {exc.message}",
                            )
                            return
                        await asyncio.sleep(SLOW_POLL_SECONDS)
                        continue
                    lost_since = None
                try:
                    stop_sent, killed = await self._enforce(
                        remote, run, stop_sent, killed
                    )
                    if not await self._alive(remote, run):
                        await self._collect(remote, run)
                        return
                    await self._sample(remote, run)
                    await self._sample_log(remote, run)
                except TesterError:
                    await remote.close()
                    remote = None
                    continue
                elapsed = (_now_ms() - (run.started_at or run.created_at)) / 1000
                await asyncio.sleep(
                    FAST_POLL_SECONDS
                    if elapsed < SLOW_AFTER_SECONDS
                    else SLOW_POLL_SECONDS
                )
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Load-test monitor for %s stopped", run_id)
        finally:
            if remote is not None:
                await remote.close()

    async def _enforce(
        self, remote: Remote, run: RunRow, stop_sent: float | None, killed: bool
    ) -> tuple[float | None, bool]:
        assert run.remote_pid is not None
        deadline = (run.started_at or run.created_at) + (
            run.duration_seconds + GRACE_SECONDS
        ) * 1000
        if not run.cancel_requested and _now_ms() > deadline:
            await self._update(
                run.id,
                cancel_requested=1,
                state="stopping",
                error_message="The run went past its duration and was stopped.",
            )
            return stop_sent, killed
        if not run.cancel_requested:
            return stop_sent, killed
        ticks = run.remote_start_ticks or 0
        if stop_sent is None:
            await remote.run(k6.signal_command(run.remote_pid, ticks, "INT"), limit=15)
            return time.monotonic(), killed
        if not killed and time.monotonic() - stop_sent > KILL_AFTER_SECONDS:
            await remote.run(k6.signal_command(run.remote_pid, ticks, "KILL"), limit=15)
            return stop_sent, True
        return stop_sent, killed

    @staticmethod
    async def _alive(remote: Remote, run: RunRow) -> bool:
        assert run.remote_pid is not None
        _, out, _ = await remote.run(
            k6.alive_command(run.remote_pid, run.remote_start_ticks or 0), limit=15
        )
        return out.strip() == "alive"

    async def _sample(self, remote: Remote, run: RunRow) -> None:
        if run.api_port is None:
            return
        try:
            sample = k6.parse_metrics(
                await remote.http_get(run.api_port, "/v1/metrics")
            )
        except (TesterError, ValueError):
            return
        at = _now_ms()
        await self.writer.execute_write(
            lambda conn: insert_sample(conn, run.id, at, sample)
        )

    async def _sample_log(self, remote: Remote, run: RunRow) -> None:
        if not run.remote_dir:
            return
        try:
            await self._drain_remote_extract(remote, run, final=False)
            _, out, _ = await remote.run(
                f"tail -c {MAX_LOG_BYTES} {k6._path(run.remote_dir)}/k6.log 2>/dev/null; true",
                limit=5,
            )
            if out:
                raw_tail = out[-MAX_LOG_BYTES:]
                clean_log, entries = lt_traces.extract_traces_from_log(
                    raw_tail, self._run_secrets.get(run.id, ())
                )
                if entries:
                    self._live_traces[run.id] = entries
                tail = (
                    redact_secrets(
                        clean_log[-MAX_LOG_BYTES:], self._run_secrets.get(run.id, ())
                    )
                    or ""
                )
                self._live_logs[run.id] = tail
                await self._update(run.id, log_tail=tail)
        except Exception:
            pass

    async def _collect(self, remote: Remote, run: RunRow) -> None:
        assert run.remote_dir is not None
        # Final EOF drain BEFORE cleaning up remote dir so zero extracted rows are ever lost.
        await self._drain_remote_extract(remote, run, final=True)
        self._live_logs.pop(run.id, None)
        prior_traces = self._live_traces.pop(run.id, [])
        run_secrets = self._run_secrets.pop(run.id, ())
        self._run_actors.pop(run.id, None)
        _, out, _ = await remote.run(
            k6.collect_command(run.remote_dir, MAX_LOG_BYTES, MAX_SUMMARY_BYTES),
            limit=60,
        )
        exit_code, summary, log = k6.parse_collect(out)
        with contextlib.suppress(TesterError):
            await remote.run(k6.cleanup_command(run.remote_dir), limit=30)
        if summary is not None:
            try:
                decoded = msgspec.json.decode(summary)
                if isinstance(decoded, dict):
                    final_sample = _sample_from_summary(decoded)
                    if final_sample:
                        at = _now_ms()
                        await self.writer.execute_write(
                            lambda conn: insert_sample(conn, run.id, at, final_sample)
                        )
                summary = summary if isinstance(decoded, dict) else None
            except msgspec.DecodeError:
                summary = None
        error = run.error_message
        if run.cancel_requested and error is None:
            state = "cancelled"
        elif run.cancel_requested:
            state = "failed"
        elif exit_code in (0, THRESHOLDS_FAILED_EXIT):
            state = "completed"
        else:
            state = "failed"
            error = (
                "k6 stopped without reporting an exit code."
                if exit_code is None
                else f"k6 exited with code {exit_code}."
            )
        clean_log, final_traces = lt_traces.extract_traces_from_log(log, run_secrets)
        merged_traces = final_traces or prior_traces
        duration_s = float(
            max(1, (_now_ms() - (run.started_at or run.created_at)) / 1000)
        )
        summary_dict: dict[str, Any] | None = None
        if summary:
            with contextlib.suppress(Exception):
                summary_dict = msgspec.json.decode(summary, type=dict[str, Any])
        agg_rows = lt_traces.merge_aggregate_rows(
            lt_traces.build_aggregate_from_summary(summary_dict, duration_s),
            lt_traces.build_aggregate_from_traces(merged_traces, duration_s),
        )
        await self._update(
            run.id,
            state=state,
            exit_code=exit_code,
            thresholds_failed=int(exit_code == THRESHOLDS_FAILED_EXIT),
            summary_json=summary,
            log_tail=redact_secrets(clean_log[-MAX_LOG_BYTES:], run_secrets) or None,
            traces_json=msgspec.json.encode(merged_traces).decode()
            if merged_traces
            else None,
            aggregate_json=msgspec.json.encode(agg_rows).decode()
            if agg_rows
            else None,
            error_message=error,
            finished_at=_now_ms(),
        )

    # Local Runner Execution

    @staticmethod
    async def _local_preflight(config: RunnerConfig) -> k6.Preflight:
        import platform

        configured = config.k6_path.strip() or "k6"
        names = [configured] if configured not in ("k6", "k6.exe") else []
        names.extend(["k6", "k6.exe"])
        directories = _k6_search_directories()
        k6_bin: str | None = None
        for name in names:
            found = k6.resolve_executable(name, directories)
            if found:
                k6_bin = found
                break

        k6_version: str | None = None
        if k6_bin:
            try:
                proc = await asyncio.create_subprocess_exec(
                    k6_bin,
                    "version",
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                )
                stdout, _ = await asyncio.wait_for(proc.communicate(), timeout=10.0)
                if proc.returncode == 0:
                    raw_out = stdout.decode().strip()
                    match = re.search(r"v?(\d+\.\d+\.\d+)", raw_out)
                    k6_version = match.group(1) if match else raw_out
            except Exception:
                pass

        work_dir, writable = await asyncio.to_thread(_prepare_work_dir, config.work_dir)

        system_os = platform.system()
        machine = platform.machine().lower()
        arch = (
            "amd64"
            if machine in ("x86_64", "amd64")
            else ("arm64" if machine in ("arm64", "aarch64") else machine)
        )

        return k6.Preflight(
            os=system_os,
            arch=arch,
            home=str(Path.home()),
            work_dir=str(work_dir),
            work_dir_writable=writable,
            k6_path=k6_bin,
            k6_version=k6_version,
            configured_k6_found=bool(k6_bin and k6_bin == configured),
            provisioned_k6_found=bool(k6_bin and k6_bin != configured),
            has_downloader=True,
            has_tar=True,
            has_systemd_run=False,
            has_timeout=True,
        )

    async def _launch_local(
        self,
        actor: Actor,
        row: RunnerRow,
        name: str,
        script: str,
        env: dict[str, str],
        data: StartRunRequest,
        request_id: str,
        *,
        files: dict[str, str],
        entry: str,
    ) -> RunView:
        import os
        import subprocess

        report = await self._local_preflight(row.config)
        self._preflight_view(row, report)
        if report.k6_path is None:
            raise TesterError(
                "loadtest.k6_missing",
                "k6 isn't installed locally. Install k6 or configure its binary path in Runner settings.",
                409,
                {"canDownload": "true", "canUpload": "false"},
            )
        if not report.work_dir_writable:
            raise TesterError(
                "loadtest.runner_not_ready",
                f"Work directory {report.work_dir} is not writable.",
                409,
            )

        run_id = str(uuid_utils.uuid7())
        now = _now_ms()
        self._run_actors[run_id] = actor
        extract_json = (
            msgspec.json.encode(data.extract_config).decode()
            if data.extract_config and data.extract_config.enabled
            else None
        )
        if data.project_id and data.environment_id:
            with contextlib.suppress(TesterError):
                sec = self.projects.secret_values(
                    actor, data.project_id, data.environment_id
                )
                if sec:
                    self._run_secrets[run_id] = sec

        def insert(conn: apsw.Connection) -> None:
            insert_run(
                conn,
                run_id=run_id,
                runner_id=row.id,
                workspace_id=data.workspace_id,
                name=name,
                script_encrypted=self.vault.seal(
                    _Script(script), table=_RUNS, row_id=run_id, purpose="script"
                ),
                vus=data.vus,
                duration_seconds=data.duration_seconds,
                key_version=KEY_VERSION,
                created_by=actor.user_id,
                launch_session_id=actor.credential_id
                if actor.credential == "session"
                else None,
                now_ms=now,
                project_id=data.project_id,
                trace_mode=data.trace_mode,
                extract_config_json=extract_json,
            )
            self._audit(
                conn,
                actor,
                "loadtest.run.start",
                request_id,
                {
                    "runId": run_id,
                    "runnerId": row.id,
                    "projectId": data.project_id,
                    "vus": data.vus,
                    "durationSeconds": data.duration_seconds,
                    "envNames": sorted(env),
                },
            )

        await self.writer.execute_write(insert)

        run_dir = Path(report.work_dir) / "runs" / run_id
        run_dir.mkdir(parents=True, exist_ok=True)
        for path, content in files.items():
            target = run_dir / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(content, encoding="utf-8")

        port = random.randint(30000, 59999)
        cmd = [
            report.k6_path,
            "run",
            "--address",
            f"127.0.0.1:{port}",
            "--summary-export",
            "summary.json",
            "--summary-trend-stats",
            k6.TREND_STATS,
            "--no-color",
            "--vus",
            str(1 if data.trace_mode == "debug" else data.vus),
            *(
                ["--iterations", "1"]
                if data.trace_mode == "debug"
                else ["--duration", f"{data.duration_seconds}s"]
            ),
            entry,
        ]
        log_path = run_dir / "k6.log"
        log_file = log_path.open("w", encoding="utf-8")

        proc_env = scrubbed_subprocess_env(env)

        kwargs: dict[str, Any] = {
            "cwd": str(run_dir),
            "stdout": log_file,
            "stderr": subprocess.STDOUT,
            "env": proc_env,
        }
        if os.name == "nt":
            kwargs["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP
        else:
            kwargs["start_new_session"] = True

        try:
            proc = await asyncio.create_subprocess_exec(*cmd, **kwargs)
        except Exception as exc:
            log_file.close()
            await self._update(
                run_id,
                state="failed",
                finished_at=_now_ms(),
                error_message=f"Could not start k6: {exc}",
            )
            raise TesterError(
                "loadtest.start_failed",
                f"Failed to start local k6 process: {exc}",
                502,
            ) from exc

        log_file.close()

        await self._update(
            run_id,
            state="running",
            remote_dir=str(run_dir),
            remote_pid=proc.pid,
            remote_start_ticks=0,
            api_port=port,
            started_at=_now_ms(),
        )
        self._watch_local(run_id, proc.pid, port, run_dir, data.duration_seconds)
        return self.run(actor, run_id)

    def _watch_local(
        self,
        run_id: str,
        pid: int,
        port: int,
        run_dir: Path,
        duration_seconds: int,
    ) -> None:
        if run_id in self._monitors:
            return
        task = asyncio.create_task(
            self._monitor_local(run_id, pid, port, run_dir, duration_seconds)
        )
        self._monitors[run_id] = task
        task.add_done_callback(lambda _: self._monitors.pop(run_id, None))

    async def _monitor_local(
        self,
        run_id: str,
        pid: int,
        port: int,
        run_dir: Path,
        duration_seconds: int,
    ) -> None:
        import os
        import signal

        import psutil

        stop_sent: float | None = None
        killed = False
        try:
            while True:
                run, runner = self._load(run_id)
                if run is None or runner is None or run.state not in ACTIVE_STATES:
                    return

                alive = psutil.pid_exists(pid)
                if alive:
                    try:
                        p = psutil.Process(pid)
                        if p.status() == psutil.STATUS_ZOMBIE:
                            alive = False
                    except (psutil.NoSuchProcess, psutil.AccessDenied):
                        alive = False

                deadline = (run.started_at or run.created_at) + (
                    duration_seconds + GRACE_SECONDS
                ) * 1000
                if not run.cancel_requested and _now_ms() > deadline:
                    await self._update(
                        run.id,
                        cancel_requested=1,
                        state="stopping",
                        error_message="The run went past its duration and was stopped.",
                    )
                    run = msgspec.structs.replace(run, cancel_requested=True)

                if run.cancel_requested and alive:
                    if stop_sent is None:
                        try:
                            if os.name == "nt":
                                await asyncio.to_thread(_kill_process_nt, pid)
                            else:
                                os.kill(pid, signal.SIGINT)
                        except Exception:
                            pass
                        stop_sent = time.monotonic()
                    elif (
                        not killed and time.monotonic() - stop_sent > KILL_AFTER_SECONDS
                    ):
                        try:
                            if os.name == "nt":
                                await asyncio.to_thread(_kill_process_nt, pid)
                            else:
                                os.kill(pid, signal.SIGKILL)
                        except Exception:
                            pass
                        killed = True

                if not alive:
                    await self._collect_local(run, run_dir)
                    return

                await self._sample_local(run_id, port)
                log_file = run_dir / "k6.log"
                if log_file.is_file():
                    try:
                        await self._drain_local_extract(run_id, log_file, final=False)
                        content = log_file.read_text(encoding="utf-8", errors="replace")
                        if content:
                            clean_log, entries = lt_traces.extract_traces_from_log(
                                content, self._run_secrets.get(run_id, ())
                            )
                            if entries:
                                self._live_traces[run_id] = entries
                            tail = (
                                redact_secrets(
                                    clean_log[-MAX_LOG_BYTES:],
                                    self._run_secrets.get(run_id, ()),
                                )
                                or ""
                            )
                            self._live_logs[run_id] = tail
                            await self._update(run_id, log_tail=tail)
                    except Exception:
                        pass
                elapsed = (_now_ms() - (run.started_at or run.created_at)) / 1000
                await asyncio.sleep(
                    FAST_POLL_SECONDS
                    if elapsed < SLOW_AFTER_SECONDS
                    else SLOW_POLL_SECONDS
                )
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Local load-test monitor for %s stopped", run_id)

    async def _sample_local(self, run_id: str, port: int) -> None:
        import urllib.request

        try:
            loop = asyncio.get_running_loop()

            def fetch() -> bytes:
                req = urllib.request.Request(f"http://127.0.0.1:{port}/v1/metrics")
                with urllib.request.urlopen(req, timeout=1.5) as resp:
                    return resp.read()

            raw = await loop.run_in_executor(None, fetch)
            sample = k6.parse_metrics(raw)
        except Exception:
            return
        at = _now_ms()
        await self.writer.execute_write(
            lambda conn: insert_sample(conn, run_id, at, sample)
        )

    async def _collect_local(self, run: RunRow, run_dir: Path) -> None:
        summary_file = run_dir / "summary.json"
        log_file = run_dir / "k6.log"
        # Final EOF drain BEFORE tearing down secrets/actor references.
        await self._drain_local_extract(run.id, log_file, final=True)
        self._live_logs.pop(run.id, None)
        prior_traces = self._live_traces.pop(run.id, [])
        run_secrets = self._run_secrets.pop(run.id, ())
        self._run_actors.pop(run.id, None)
        summary: str | None = None
        if summary_file.is_file():
            try:
                summary = summary_file.read_text(encoding="utf-8")
                decoded = msgspec.json.decode(summary)
                if isinstance(decoded, dict):
                    final_sample = _sample_from_summary(decoded)
                    if final_sample:
                        at = _now_ms()
                        await self.writer.execute_write(
                            lambda conn: insert_sample(conn, run.id, at, final_sample)
                        )
            except Exception:
                summary = None

        log_tail: str | None = None
        merged_traces: list[lt_traces.TraceEntry] = prior_traces
        if log_file.is_file():
            try:
                content = log_file.read_text(encoding="utf-8", errors="replace")
                clean_log, final_traces = lt_traces.extract_traces_from_log(
                    content, run_secrets
                )
                if final_traces:
                    merged_traces = final_traces
                log_tail = (
                    redact_secrets(clean_log[-MAX_LOG_BYTES:], run_secrets)
                    if clean_log
                    else None
                )
            except Exception:
                log_tail = None

        error = run.error_message
        if run.cancel_requested and error is None:
            state = "cancelled"
            exit_code = 130
        elif run.cancel_requested:
            state = "failed"
            exit_code = 1
        elif summary is not None:
            state = "completed"
            exit_code = 0
        else:
            state = "completed"
            exit_code = 0

        duration_s = float(
            max(1, (_now_ms() - (run.started_at or run.created_at)) / 1000)
        )
        summary_dict: dict[str, Any] | None = None
        if summary:
            with contextlib.suppress(Exception):
                summary_dict = msgspec.json.decode(summary, type=dict[str, Any])
        agg_rows = lt_traces.merge_aggregate_rows(
            lt_traces.build_aggregate_from_summary(summary_dict, duration_s),
            lt_traces.build_aggregate_from_traces(merged_traces, duration_s),
        )
        await self._update(
            run.id,
            state=state,
            exit_code=exit_code,
            thresholds_failed=0,
            summary_json=summary,
            log_tail=log_tail,
            traces_json=msgspec.json.encode(merged_traces).decode()
            if merged_traces
            else None,
            aggregate_json=msgspec.json.encode(agg_rows).decode()
            if agg_rows
            else None,
            error_message=error,
            finished_at=_now_ms(),
        )

    # Export Report

    def export_json(self, actor: Actor, run_id: str) -> str:
        conn = self._conn()
        try:
            run, runner = self._visible_run(conn, actor, run_id)
            latest = latest_samples(conn, [run.id]).get(run.id)
            run_view = self._run_view(actor, run, runner, latest)
            samples = [_sample_view(s) for s in list_samples(conn, run.id, None, 5000)]
        finally:
            conn.close()
        summary: dict[str, Any] | None = None
        if run.summary_json:
            with contextlib.suppress(Exception):
                summary = msgspec.json.decode(run.summary_json, type=dict[str, Any])
        script: str | None = None
        with contextlib.suppress(Exception):
            script = self.vault.open(
                run.script_encrypted,
                _Script,
                table=_RUNS,
                row_id=run.id,
                purpose="script",
                key_version=run.key_version,
            ).script

        data = {
            "run": {
                "id": run_view.id,
                "name": run_view.name,
                "runnerId": run_view.runner_id,
                "runnerName": run_view.runner_name,
                "state": run_view.state,
                "vus": run_view.vus,
                "durationSeconds": run_view.duration_seconds,
                "thresholdsFailed": run_view.thresholds_failed,
                "createdAt": run_view.created_at,
                "startedAt": run_view.started_at,
                "finishedAt": run_view.finished_at,
                "createdBy": run_view.created_by,
                "createdByName": run_view.created_by_name,
                "errorMessage": run_view.error_message,
            },
            "summary": summary,
            "samples": [
                {
                    "at": s.at,
                    "vus": s.vus,
                    "requests": s.requests,
                    "rps": s.rps,
                    "failedRate": s.failed_rate,
                    "p50Ms": s.p50_ms,
                    "p90Ms": s.p90_ms,
                    "p95Ms": s.p95_ms,
                    "p99Ms": s.p99_ms,
                    "dataReceived": s.data_received,
                    "dataSent": s.data_sent,
                }
                for s in samples
            ],
            "script": script,
            "logTail": run.log_tail,
        }
        return json.dumps(data, indent=2)

    def export_csv(self, actor: Actor, run_id: str) -> str:
        import csv
        import io

        conn = self._conn()
        try:
            run, runner = self._visible_run(conn, actor, run_id)
            samples = [_sample_view(s) for s in list_samples(conn, run.id, None, 50000)]
        finally:
            conn.close()

        output = io.StringIO()
        writer = csv.writer(output)
        writer.writerow(
            [
                "timestamp_ms",
                "elapsed_seconds",
                "vus",
                "requests",
                "rps",
                "failed_rate",
                "p50_ms",
                "p90_ms",
                "p95_ms",
                "p99_ms",
                "data_received_bytes",
                "data_sent_bytes",
            ]
        )
        base = samples[0].at if samples else (run.started_at or 0)
        for s in samples:
            elapsed = round(max(0, (s.at - base) / 1000), 2)
            writer.writerow(
                [
                    s.at,
                    elapsed,
                    s.vus,
                    s.requests,
                    round(s.rps, 2),
                    round(s.failed_rate, 4),
                    round(s.p50_ms, 2) if s.p50_ms is not None else "",
                    round(s.p90_ms, 2) if s.p90_ms is not None else "",
                    round(s.p95_ms, 2) if s.p95_ms is not None else "",
                    round(s.p99_ms, 2) if s.p99_ms is not None else "",
                    s.data_received,
                    s.data_sent,
                ]
            )
        return output.getvalue()

    def export_html(self, actor: Actor, run_id: str) -> str:
        conn = self._conn()
        try:
            run, runner = self._visible_run(conn, actor, run_id)
            latest = latest_samples(conn, [run.id]).get(run.id)
            run_view = self._run_view(actor, run, runner, latest)
            samples = [_sample_view(s) for s in list_samples(conn, run.id, None, 5000)]
        finally:
            conn.close()
        summary: dict[str, Any] | None = None
        if run.summary_json:
            with contextlib.suppress(Exception):
                summary = msgspec.json.decode(run.summary_json, type=dict[str, Any])
        script: str | None = None
        with contextlib.suppress(Exception):
            script = self.vault.open(
                run.script_encrypted,
                _Script,
                table=_RUNS,
                row_id=run.id,
                purpose="script",
                key_version=run.key_version,
            ).script
        return generate_html_report(
            run=run_view,
            summary=summary,
            samples=samples,
            log_tail=run.log_tail,
            script=script,
        )

    # Schedules

    def schedules(self, actor: Actor) -> list[ScheduleView]:
        conn = self._conn()
        try:
            runners = {row.id: row for row in list_runners(conn)}
            rows = list_schedules(conn)
            out: list[ScheduleView] = []
            for r in rows:
                runner = runners.get(r.runner_id)
                can_manage = runner is not None and self.can_manage(
                    actor, runner.team_id
                )
                if (
                    r.created_by == actor.user_id
                    or can_manage
                    or actor.platform_role == "admin"
                ):
                    out.append(
                        ScheduleView(
                            id=r.id,
                            runner_id=r.runner_id,
                            runner_name=r.runner_name,
                            workspace_id=r.workspace_id,
                            name=r.name,
                            cron_expression=r.cron_expression,
                            one_shot_at=r.one_shot_at,
                            vus=r.vus,
                            duration_seconds=r.duration_seconds,
                            enabled=bool(r.enabled),
                            created_by=r.created_by,
                            created_by_name=None,
                            last_run_at=r.last_run_at,
                            created_at=r.created_at,
                            can_manage=can_manage or actor.platform_role == "admin",
                        )
                    )
            return out
        finally:
            conn.close()

    async def create_schedule(
        self, actor: Actor, data: CreateScheduleRequest, request_id: str
    ) -> ScheduleView:
        conn = self._conn()
        try:
            runner = self._runner(conn, actor, data.runner_id)
        finally:
            conn.close()
        self._require_run(actor, runner)
        name = _text(data.name, limit=120, field_name="name", label="Name")
        if not data.script.strip():
            raise _invalid("The schedule needs a k6 script.", "script")
        if len(data.script.encode()) > MAX_SCRIPT_BYTES:
            raise _invalid("The script is larger than 1 MB.", "script")
        if not 1 <= data.vus <= runner.config.max_vus:
            raise _invalid(
                f"This runner allows 1 to {runner.config.max_vus} virtual users.", "vus"
            )
        if not 10 <= data.duration_seconds <= runner.config.max_duration_seconds:
            raise _invalid(
                f"This runner allows runs of up to {runner.config.max_duration_seconds} seconds.",
                "durationSeconds",
            )
        cron = (data.cron_expression or "").strip() or None
        one_shot = data.one_shot_at
        if not cron and not one_shot:
            raise _invalid(
                "Provide either a cron expression or a one-shot timestamp.", "cronExpr"
            )
        if cron and len(cron.split()) != 5:
            raise _invalid(
                "Provide a 5-part cron expression (e.g., '0 2 * * *').", "cronExpr"
            )

        sched_id = str(uuid_utils.uuid7())
        now = _now_ms()
        msgspec.json.encode(
            [{"key": e.key, "value": e.value} for e in data.env]
        ).decode()

        def insert(c: apsw.Connection) -> None:
            insert_schedule(
                c,
                schedule_id=sched_id,
                team_id=runner.team_id,
                name=name,
                runner_id=runner.id,
                workspace_id=data.workspace_id,
                script_encrypted=self.vault.seal(
                    _Script(data.script),
                    table="loadtest_schedules",
                    row_id=sched_id,
                    purpose="script",
                ),
                vus=data.vus,
                duration_seconds=data.duration_seconds,
                cron_expression=cron,
                one_shot_at=one_shot,
                next_run_at=one_shot,
                key_version=KEY_VERSION,
                created_by=actor.user_id,
                now_ms=now,
            )
            self._audit(
                c,
                actor,
                "loadtest.schedule.create",
                request_id,
                {"scheduleId": sched_id},
            )

        await self.writer.execute_write(insert)
        conn = self._conn()
        try:
            row = get_schedule(conn, sched_id)
            assert row is not None
            return ScheduleView(
                id=row.id,
                runner_id=row.runner_id,
                runner_name=row.runner_name,
                workspace_id=row.workspace_id,
                name=row.name,
                cron_expression=row.cron_expression,
                one_shot_at=row.one_shot_at,
                vus=row.vus,
                duration_seconds=row.duration_seconds,
                enabled=bool(row.enabled),
                created_by=row.created_by,
                created_by_name=None,
                last_run_at=row.last_run_at,
                created_at=row.created_at,
                can_manage=True,
            )
        finally:
            conn.close()

    async def delete_schedule(
        self, actor: Actor, schedule_id: str, request_id: str
    ) -> None:
        def write(conn: apsw.Connection) -> None:
            row = get_schedule(conn, schedule_id)
            if row is None:
                raise _not_found("Schedule")
            runner = get_runner(conn, row.runner_id)
            can_manage = runner is not None and self.can_manage(actor, runner.team_id)
            if (
                row.created_by != actor.user_id
                and not can_manage
                and actor.platform_role != "admin"
            ):
                raise _forbidden(
                    "Only the creator or a manager can delete this schedule."
                )
            delete_schedule(conn, schedule_id)
            self._audit(
                conn,
                actor,
                "loadtest.schedule.delete",
                request_id,
                {"scheduleId": schedule_id},
            )

        await self.writer.execute_write(write)

    async def toggle_schedule(
        self, actor: Actor, schedule_id: str, enabled: bool, request_id: str
    ) -> ScheduleView:
        def write(conn: apsw.Connection) -> None:
            row = get_schedule(conn, schedule_id)
            if row is None:
                raise _not_found("Schedule")
            runner = get_runner(conn, row.runner_id)
            can_manage = runner is not None and self.can_manage(actor, runner.team_id)
            if (
                row.created_by != actor.user_id
                and not can_manage
                and actor.platform_role != "admin"
            ):
                raise _forbidden(
                    "Only the creator or a manager can change this schedule."
                )
            toggle_schedule(conn, schedule_id, enabled)
            self._audit(
                conn,
                actor,
                "loadtest.schedule.toggle",
                request_id,
                {"scheduleId": schedule_id, "enabled": enabled},
            )

        await self.writer.execute_write(write)
        conn = self._conn()
        try:
            row = get_schedule(conn, schedule_id)
            assert row is not None
            runner = get_runner(conn, row.runner_id)
            can_manage = runner is not None and self.can_manage(actor, runner.team_id)
            return ScheduleView(
                id=row.id,
                runner_id=row.runner_id,
                runner_name=row.runner_name,
                workspace_id=row.workspace_id,
                name=row.name,
                cron_expression=row.cron_expression,
                one_shot_at=row.one_shot_at,
                vus=row.vus,
                duration_seconds=row.duration_seconds,
                enabled=bool(row.enabled),
                created_by=row.created_by,
                created_by_name=None,
                last_run_at=row.last_run_at,
                created_at=row.created_at,
                can_manage=can_manage or actor.platform_role == "admin",
            )
        finally:
            conn.close()

    @staticmethod
    def _audit(
        conn: apsw.Connection,
        actor: Actor,
        action: str,
        request_id: str,
        details: dict[str, Any],
    ) -> None:
        record_audit(
            conn,
            action,
            "success",
            request_id,
            actor_user_id=actor.user_id,
            team_id=actor.team_id,
            credential=actor.credential,
            details=details,
        )
