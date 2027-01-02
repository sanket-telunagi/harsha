from typing import Any, cast

import apsw
import msgspec

from server.loadtest.k6 import Sample
from server.loadtest.schemas import (
    AuthMethod,
    Connection,
    RunnerConfig,
    RunPolicy,
    RunState,
    TraceMode,
)

from server.tunnels.vault import pack_payload, unpack_payload

_MAX_LOADTEST_TEXT_BYTES = 2 * 1024 * 1024


def _decode_text_or_zstd(legacy: Any, compressed: Any) -> str | None:
    if compressed is not None:
        try:
            raw = unpack_payload(
                bytes(compressed), max_decompressed_bytes=_MAX_LOADTEST_TEXT_BYTES
            )
            return raw.decode("utf-8", errors="replace")
        except Exception:
            pass
    return cast(str | None, legacy)


ACTIVE_STATES = ("starting", "running", "stopping")
MAX_SAMPLES_PER_RUN = 100_000


class RunnerRow(msgspec.Struct, frozen=True, kw_only=True):
    id: str
    team_id: str | None
    team_name: str | None
    name: str
    connection: Connection
    target_id: str | None
    target_name: str | None
    host: str | None
    port: int | None
    username: str
    auth_method: AuthMethod
    secret_encrypted: bytes
    host_key: str
    config: RunnerConfig
    run_policy: RunPolicy
    enabled: bool
    key_version: int
    created_at: int
    updated_at: int


_RUNNER_COLUMNS = """
    r.id, r.team_id, t.name, r.name, r.connection, r.target_id, tt.name, r.host, r.port,
    r.username, r.auth_method, r.secret_encrypted, r.host_key, r.config_json, r.run_policy,
    r.enabled, r.key_version, r.created_at, r.updated_at
"""
_RUNNER_FROM = """
    FROM loadtest_runners r
    LEFT JOIN teams t ON t.id = r.team_id
    LEFT JOIN tunnel_targets tt ON tt.id = r.target_id
"""


def _runner(raw: Any) -> RunnerRow:
    return RunnerRow(
        id=str(raw[0]),
        team_id=cast(str | None, raw[1]),
        team_name=cast(str | None, raw[2]),
        name=str(raw[3]),
        connection=cast(Connection, raw[4]),
        target_id=cast(str | None, raw[5]),
        target_name=cast(str | None, raw[6]),
        host=cast(str | None, raw[7]),
        port=cast(int | None, raw[8]),
        username=str(raw[9]),
        auth_method=cast(AuthMethod, raw[10]),
        secret_encrypted=bytes(raw[11]),
        host_key=str(raw[12]),
        config=msgspec.json.decode(str(raw[13]), type=RunnerConfig),
        run_policy=cast(RunPolicy, raw[14]),
        enabled=bool(raw[15]),
        key_version=int(raw[16]),
        created_at=int(raw[17]),
        updated_at=int(raw[18]),
    )


def list_runners(conn: apsw.Connection) -> list[RunnerRow]:
    rows = conn.cursor().execute(
        f"SELECT {_RUNNER_COLUMNS} {_RUNNER_FROM} ORDER BY r.name COLLATE NOCASE"
    )
    return [_runner(raw) for raw in rows.fetchall()]


def get_runner(conn: apsw.Connection, runner_id: str) -> RunnerRow | None:
    raw = (
        conn.cursor()
        .execute(
            f"SELECT {_RUNNER_COLUMNS} {_RUNNER_FROM} WHERE r.id = ?", (runner_id,)
        )
        .fetchone()
    )
    return _runner(raw) if raw else None


def save_runner(
    conn: apsw.Connection,
    *,
    runner_id: str,
    team_id: str | None,
    name: str,
    connection: Connection,
    target_id: str | None,
    host: str | None,
    port: int | None,
    username: str,
    auth_method: AuthMethod,
    secret_encrypted: bytes,
    host_key: str,
    config: RunnerConfig,
    run_policy: RunPolicy,
    enabled: bool,
    key_version: int,
    actor_id: str | None,
    now_ms: int,
) -> None:
    conn.cursor().execute(
        """
        INSERT INTO loadtest_runners (
            id, team_id, name, connection, target_id, host, port, username, auth_method,
            secret_encrypted, host_key, config_json, run_policy, enabled, key_version,
            created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET
            name = excluded.name, connection = excluded.connection,
            target_id = excluded.target_id, host = excluded.host, port = excluded.port,
            username = excluded.username, auth_method = excluded.auth_method,
            secret_encrypted = excluded.secret_encrypted, host_key = excluded.host_key,
            config_json = excluded.config_json, run_policy = excluded.run_policy,
            enabled = excluded.enabled, key_version = excluded.key_version,
            updated_at = excluded.updated_at
        """,
        (
            runner_id,
            team_id,
            name,
            connection,
            target_id,
            host,
            port,
            username,
            auth_method,
            secret_encrypted,
            host_key,
            msgspec.json.encode(config).decode(),
            run_policy,
            int(enabled),
            key_version,
            actor_id,
            now_ms,
            now_ms,
        ),
    )


def delete_runner(conn: apsw.Connection, runner_id: str) -> None:
    conn.cursor().execute("DELETE FROM loadtest_runners WHERE id = ?", (runner_id,))


def runner_busy(conn: apsw.Connection, runner_id: str) -> bool:
    return (
        conn.cursor()
        .execute(
            "SELECT 1 FROM loadtest_runs WHERE runner_id = ? AND state IN (?, ?, ?) LIMIT 1",
            (runner_id, *ACTIVE_STATES),
        )
        .fetchone()
        is not None
    )


class RunRow(msgspec.Struct, frozen=True, kw_only=True):
    id: str
    runner_id: str
    runner_name: str
    workspace_id: str | None
    name: str
    state: RunState
    script_encrypted: bytes
    vus: int
    duration_seconds: int
    remote_dir: str | None
    remote_pid: int | None
    remote_start_ticks: int | None
    api_port: int | None
    exit_code: int | None
    thresholds_failed: bool
    summary_json: str | None
    log_tail: str | None
    error_message: str | None
    cancel_requested: bool
    key_version: int
    created_by: str
    created_by_name: str | None
    created_at: int
    started_at: int | None
    finished_at: int | None
    launch_session_id: str | None
    project_id: str | None = None
    trace_mode: TraceMode = "off"
    traces_json: str | None = None
    aggregate_json: str | None = None
    extract_config_json: str | None = None
    extract_offset: int = 0
    extract_stats_json: str | None = None
    extracted_preview_json: str | None = None


_RUN_COLUMNS = """
    x.id, x.runner_id, r.name, x.workspace_id, x.name, x.state, x.script_encrypted, x.vus,
    x.duration_seconds, x.remote_dir, x.remote_pid, x.remote_start_ticks, x.api_port,
    x.exit_code, x.thresholds_failed, x.summary_json, x.log_tail, x.error_message,
    x.cancel_requested, x.key_version, x.created_by, u.full_name, x.created_at,
    x.started_at, x.finished_at, x.launch_session_id, x.project_id,
    x.trace_mode, x.traces_json, x.aggregate_json,
    x.extract_config_json, x.extract_offset, x.extract_stats_json, x.extracted_preview_json,
    x.summary_zstd, x.log_tail_zstd
"""
_RUN_FROM = """
    FROM loadtest_runs x
    JOIN loadtest_runners r ON r.id = x.runner_id
    LEFT JOIN users u ON u.id = x.created_by
"""


def _run(raw: Any) -> RunRow:
    return RunRow(
        id=str(raw[0]),
        runner_id=str(raw[1]),
        runner_name=str(raw[2]),
        workspace_id=cast(str | None, raw[3]),
        name=str(raw[4]),
        state=cast(RunState, raw[5]),
        script_encrypted=bytes(raw[6]),
        vus=int(raw[7]),
        duration_seconds=int(raw[8]),
        remote_dir=cast(str | None, raw[9]),
        remote_pid=cast(int | None, raw[10]),
        remote_start_ticks=cast(int | None, raw[11]),
        api_port=cast(int | None, raw[12]),
        exit_code=cast(int | None, raw[13]),
        thresholds_failed=bool(raw[14]),
        summary_json=_decode_text_or_zstd(raw[15], raw[34]),
        log_tail=_decode_text_or_zstd(raw[16], raw[35]),
        error_message=cast(str | None, raw[17]),
        cancel_requested=bool(raw[18]),
        key_version=int(raw[19]),
        created_by=str(raw[20]),
        created_by_name=cast(str | None, raw[21]),
        created_at=int(raw[22]),
        started_at=cast(int | None, raw[23]),
        finished_at=cast(int | None, raw[24]),
        launch_session_id=cast(str | None, raw[25]),
        project_id=cast(str | None, raw[26]),
        trace_mode=cast(TraceMode, raw[27] or "off"),
        traces_json=cast(str | None, raw[28]),
        aggregate_json=cast(str | None, raw[29]),
        extract_config_json=cast(str | None, raw[30]),
        extract_offset=int(raw[31] or 0),
        extract_stats_json=cast(str | None, raw[32]),
        extracted_preview_json=cast(str | None, raw[33]),
    )


def get_run(conn: apsw.Connection, run_id: str) -> RunRow | None:
    raw = (
        conn.cursor()
        .execute(f"SELECT {_RUN_COLUMNS} {_RUN_FROM} WHERE x.id = ?", (run_id,))
        .fetchone()
    )
    return _run(raw) if raw else None


def list_runs(
    conn: apsw.Connection,
    *,
    runner_id: str | None,
    created_by: str | None,
    runner_ids: list[str] | None,
    limit: int,
    project_id: str | None = None,
) -> list[RunRow]:
    """Runs on `runner_id`, limited to ones by `created_by` or on any of `runner_ids`."""
    managed = runner_ids or []
    placeholders = ",".join("?" for _ in managed) or "NULL"
    rows = conn.cursor().execute(
        f"""
        SELECT {_RUN_COLUMNS} {_RUN_FROM}
        WHERE (? IS NULL OR x.runner_id = ?)
          AND (? IS NULL OR x.project_id = ?)
          AND (? IS NULL OR x.created_by = ? OR x.runner_id IN ({placeholders}))
        ORDER BY x.created_at DESC LIMIT ?
        """,
        (
            runner_id,
            runner_id,
            project_id,
            project_id,
            created_by,
            created_by,
            *managed,
            limit,
        ),
    )
    return [_run(raw) for raw in rows.fetchall()]


def active_runs(conn: apsw.Connection) -> list[RunRow]:
    rows = conn.cursor().execute(
        f"SELECT {_RUN_COLUMNS} {_RUN_FROM} WHERE x.state IN (?, ?, ?)", ACTIVE_STATES
    )
    return [_run(raw) for raw in rows.fetchall()]


def insert_run(
    conn: apsw.Connection,
    *,
    run_id: str,
    runner_id: str,
    workspace_id: str | None,
    name: str,
    script_encrypted: bytes,
    vus: int,
    duration_seconds: int,
    key_version: int,
    created_by: str,
    launch_session_id: str | None,
    now_ms: int,
    project_id: str | None = None,
    trace_mode: TraceMode = "off",
    extract_config_json: str | None = None,
) -> None:
    conn.cursor().execute(
        """
        INSERT INTO loadtest_runs (
            id, runner_id, workspace_id, name, state, script_encrypted, vus,
            duration_seconds, key_version, created_by, launch_session_id, created_at,
            project_id, trace_mode, extract_config_json
        ) VALUES (?, ?, ?, ?, 'starting', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            run_id,
            runner_id,
            workspace_id,
            name,
            script_encrypted,
            vus,
            duration_seconds,
            key_version,
            created_by,
            launch_session_id,
            now_ms,
            project_id,
            trace_mode,
            extract_config_json,
        ),
    )


def update_run(conn: apsw.Connection, run_id: str, **fields: Any) -> None:
    allowed = {
        "state",
        "remote_dir",
        "remote_pid",
        "remote_start_ticks",
        "api_port",
        "exit_code",
        "thresholds_failed",
        "summary_json",
        "log_tail",
        "error_message",
        "cancel_requested",
        "started_at",
        "finished_at",
        "trace_mode",
        "traces_json",
        "aggregate_json",
        "extract_config_json",
        "extract_offset",
        "extract_stats_json",
        "extracted_preview_json",
    }
    unknown = set(fields) - allowed
    if unknown:
        raise ValueError(f"Unknown run fields: {sorted(unknown)}")
    if not fields:
        return
    normalized: dict[str, Any] = dict(fields)
    if "log_tail" in normalized:
        val = normalized.pop("log_tail")
        if val is None:
            normalized["log_tail"] = None
            normalized["log_tail_zstd"] = None
        else:
            raw = str(val).encode("utf-8", errors="replace")
            packed = pack_payload(raw, compress=True)
            if packed is not raw:
                normalized["log_tail"] = None
                normalized["log_tail_zstd"] = packed
            else:
                normalized["log_tail"] = str(val)
                normalized["log_tail_zstd"] = None
    if "summary_json" in normalized:
        val = normalized.pop("summary_json")
        if val is None:
            normalized["summary_json"] = None
            normalized["summary_zstd"] = None
        else:
            raw = str(val).encode("utf-8", errors="replace")
            packed = pack_payload(raw, compress=True)
            if packed is not raw:
                normalized["summary_json"] = None
                normalized["summary_zstd"] = packed
            else:
                normalized["summary_json"] = str(val)
                normalized["summary_zstd"] = None
    assignments = ", ".join(f"{name} = ?" for name in normalized)
    conn.cursor().execute(
        f"UPDATE loadtest_runs SET {assignments} WHERE id = ?",
        (*normalized.values(), run_id),
    )


def insert_sample(conn: apsw.Connection, run_id: str, at: int, sample: Sample) -> None:
    cursor = conn.cursor()
    cursor.execute(
        """
        INSERT OR REPLACE INTO loadtest_samples (
            run_id, at, vus, requests, rps, failed_rate, p50_ms, p90_ms, p95_ms, p99_ms,
            data_received, data_sent
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            run_id,
            at,
            sample.vus,
            sample.requests,
            sample.rps,
            sample.failed_rate,
            sample.p50_ms,
            sample.p90_ms,
            sample.p95_ms,
            sample.p99_ms,
            sample.data_received,
            sample.data_sent,
        ),
    )
    cursor.execute(
        """
        DELETE FROM loadtest_samples WHERE run_id = ? AND at NOT IN (
            SELECT at FROM loadtest_samples WHERE run_id = ? ORDER BY at DESC LIMIT ?
        )
        """,
        (run_id, run_id, MAX_SAMPLES_PER_RUN),
    )


_SAMPLE_COLUMNS = (
    "at, vus, requests, rps, failed_rate, p50_ms, p90_ms, p95_ms, p99_ms, "
    "data_received, data_sent"
)


def list_samples(
    conn: apsw.Connection, run_id: str, after: int | None, limit: int
) -> list[tuple[Any, ...]]:
    return [
        tuple(raw)
        for raw in conn.cursor().execute(
            f"""
            SELECT {_SAMPLE_COLUMNS} FROM loadtest_samples
            WHERE run_id = ? AND (? IS NULL OR at > ?)
            ORDER BY at LIMIT ?
            """,
            (run_id, after, after, limit),
        )
    ]


def latest_samples(
    conn: apsw.Connection, run_ids: list[str]
) -> dict[str, tuple[Any, ...]]:
    if not run_ids:
        return {}
    placeholders = ",".join("?" for _ in run_ids)
    rows = conn.cursor().execute(
        f"""
        SELECT run_id, {_SAMPLE_COLUMNS} FROM loadtest_samples s
        WHERE run_id IN ({placeholders})
          AND at = (SELECT MAX(at) FROM loadtest_samples WHERE run_id = s.run_id)
        """,
        run_ids,
    )
    return {str(raw[0]): tuple(raw[1:]) for raw in rows}


class ScheduleRow(msgspec.Struct, frozen=True, kw_only=True):
    id: str
    team_id: str | None
    name: str
    runner_id: str
    runner_name: str
    workspace_id: str | None
    script_encrypted: bytes
    vus: int
    duration_seconds: int
    cron_expression: str | None
    one_shot_at: int | None
    enabled: bool
    key_version: int
    created_by: str
    last_run_at: int | None
    next_run_at: int | None
    created_at: int
    updated_at: int


_SCHEDULE_COLUMNS = """
    s.id, s.team_id, s.name, s.runner_id, r.name, s.workspace_id, s.script_encrypted,
    s.vus, s.duration_seconds, s.cron_expression, s.one_shot_at, s.enabled,
    s.key_version, s.created_by, s.last_run_at, s.next_run_at, s.created_at, s.updated_at
"""
_SCHEDULE_FROM = """
    FROM loadtest_schedules s
    JOIN loadtest_runners r ON r.id = s.runner_id
"""


def _schedule(raw: Any) -> ScheduleRow:
    return ScheduleRow(
        id=str(raw[0]),
        team_id=cast(str | None, raw[1]),
        name=str(raw[2]),
        runner_id=str(raw[3]),
        runner_name=str(raw[4]),
        workspace_id=cast(str | None, raw[5]),
        script_encrypted=bytes(raw[6]),
        vus=int(raw[7]),
        duration_seconds=int(raw[8]),
        cron_expression=cast(str | None, raw[9]),
        one_shot_at=cast(int | None, raw[10]),
        enabled=bool(raw[11]),
        key_version=int(raw[12]),
        created_by=str(raw[13]),
        last_run_at=cast(int | None, raw[14]),
        next_run_at=cast(int | None, raw[15]),
        created_at=int(raw[16]),
        updated_at=int(raw[17]),
    )


def list_schedules(
    conn: apsw.Connection, team_ids: list[str] | None = None
) -> list[ScheduleRow]:
    if team_ids is None:
        rows = conn.cursor().execute(
            f"SELECT {_SCHEDULE_COLUMNS} {_SCHEDULE_FROM} ORDER BY s.created_at DESC"
        )
    else:
        placeholders = ",".join("?" for _ in team_ids) or "NULL"
        rows = conn.cursor().execute(
            f"SELECT {_SCHEDULE_COLUMNS} {_SCHEDULE_FROM} WHERE s.team_id IN ({placeholders}) OR s.team_id IS NULL ORDER BY s.created_at DESC",
            team_ids,
        )
    return [_schedule(raw) for raw in rows.fetchall()]


def get_schedule(conn: apsw.Connection, schedule_id: str) -> ScheduleRow | None:
    raw = (
        conn.cursor()
        .execute(
            f"SELECT {_SCHEDULE_COLUMNS} {_SCHEDULE_FROM} WHERE s.id = ?",
            (schedule_id,),
        )
        .fetchone()
    )
    return _schedule(raw) if raw else None


def insert_schedule(
    conn: apsw.Connection,
    *,
    schedule_id: str,
    team_id: str | None,
    name: str,
    runner_id: str,
    workspace_id: str | None,
    script_encrypted: bytes,
    vus: int,
    duration_seconds: int,
    cron_expression: str | None,
    one_shot_at: int | None,
    next_run_at: int | None,
    key_version: int,
    created_by: str,
    now_ms: int,
) -> None:
    conn.cursor().execute(
        """
        INSERT INTO loadtest_schedules (
            id, team_id, name, runner_id, workspace_id, script_encrypted, vus,
            duration_seconds, cron_expression, one_shot_at, next_run_at, key_version,
            created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            schedule_id,
            team_id,
            name,
            runner_id,
            workspace_id,
            script_encrypted,
            vus,
            duration_seconds,
            cron_expression,
            one_shot_at,
            next_run_at,
            key_version,
            created_by,
            now_ms,
            now_ms,
        ),
    )


def delete_schedule(conn: apsw.Connection, schedule_id: str) -> None:
    conn.cursor().execute("DELETE FROM loadtest_schedules WHERE id = ?", (schedule_id,))


def toggle_schedule(conn: apsw.Connection, schedule_id: str, enabled: bool) -> None:
    conn.cursor().execute(
        "UPDATE loadtest_schedules SET enabled = ? WHERE id = ?",
        (int(enabled), schedule_id),
    )
