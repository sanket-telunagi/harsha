from __future__ import annotations

from typing import Any

import apsw
import msgspec

from server.scheduler.schemas import (
    AlertChannel,
    CatchupPolicy,
    ConcurrencyPolicy,
    LogLevel,
    RunStatus,
    Subsystem,
    TriggerType,
)


class ScheduledJobRow(msgspec.Struct, frozen=True, kw_only=True):
    id: str
    team_id: str | None
    name: str
    description: str | None
    subsystem: Subsystem
    target_id: str | None
    config_encrypted: bytes
    cron_expression: str | None
    timezone: str
    one_shot_at: int | None
    enabled: int
    catchup_policy: CatchupPolicy
    concurrency_policy: ConcurrencyPolicy
    max_retries: int
    retry_delay_seconds: int
    timeout_seconds: int
    last_run_at: int | None
    last_run_status: RunStatus | None
    next_run_at: int | None
    locked_until: int | None
    locked_by: str | None
    key_version: int
    created_by: str | None
    created_at: int
    updated_at: int
    webhook_enabled: int = 0
    webhook_token_hash: str | None = None


class JobRunRow(msgspec.Struct, frozen=True, kw_only=True):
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
    locked_until: int | None
    created_at: int


class JobRunLogRow(msgspec.Struct, frozen=True, kw_only=True):
    id: int
    run_id: str
    seq: int
    timestamp: int
    level: LogLevel
    message: str


class JobAlertRow(msgspec.Struct, frozen=True, kw_only=True):
    id: str
    job_id: str
    channel: AlertChannel
    destination: str
    secret_encrypted: bytes | None
    notify_on_failure: int
    notify_on_recovery: int
    notify_on_misfire: int
    consecutive_failures_threshold: int
    enabled: int
    created_at: int
    updated_at: int


def _row_to_job(raw: Any) -> ScheduledJobRow:
    return ScheduledJobRow(
        id=str(raw[0]),
        team_id=str(raw[1]) if raw[1] is not None else None,
        name=str(raw[2]),
        description=str(raw[3]) if raw[3] is not None else None,
        subsystem=raw[4],
        target_id=str(raw[5]) if raw[5] is not None else None,
        config_encrypted=bytes(raw[6]),
        cron_expression=str(raw[7]) if raw[7] is not None else None,
        timezone=str(raw[8]),
        one_shot_at=int(raw[9]) if raw[9] is not None else None,
        enabled=int(raw[10]),
        catchup_policy=raw[11],
        concurrency_policy=raw[12],
        max_retries=int(raw[13]),
        retry_delay_seconds=int(raw[14]),
        timeout_seconds=int(raw[15]),
        last_run_at=int(raw[16]) if raw[16] is not None else None,
        last_run_status=raw[17] if raw[17] is not None else None,
        next_run_at=int(raw[18]) if raw[18] is not None else None,
        locked_until=int(raw[19]) if raw[19] is not None else None,
        locked_by=str(raw[20]) if raw[20] is not None else None,
        key_version=int(raw[21]),
        created_by=str(raw[22]) if raw[22] is not None else None,
        created_at=int(raw[23]),
        updated_at=int(raw[24]),
        webhook_enabled=int(raw[25]) if raw[25] is not None else 0,
        webhook_token_hash=str(raw[26]) if raw[26] is not None else None,
    )


def _row_to_run(raw: Any) -> JobRunRow:
    return JobRunRow(
        id=str(raw[0]),
        job_id=str(raw[1]),
        team_id=str(raw[2]) if raw[2] is not None else None,
        subsystem=raw[3],
        trigger_type=raw[4],
        status=raw[5],
        attempt=int(raw[6]),
        worker_id=str(raw[7]) if raw[7] is not None else None,
        scheduled_at=int(raw[8]),
        started_at=int(raw[9]) if raw[9] is not None else None,
        finished_at=int(raw[10]) if raw[10] is not None else None,
        duration_ms=int(raw[11]) if raw[11] is not None else None,
        exit_code=int(raw[12]) if raw[12] is not None else None,
        summary_json=str(raw[13]) if raw[13] is not None else None,
        error_message=str(raw[14]) if raw[14] is not None else None,
        error_stack=str(raw[15]) if raw[15] is not None else None,
        locked_until=int(raw[16]) if raw[16] is not None else None,
        created_at=int(raw[17]),
    )


def _row_to_log(raw: Any) -> JobRunLogRow:
    return JobRunLogRow(
        id=int(raw[0]),
        run_id=str(raw[1]),
        seq=int(raw[2]),
        timestamp=int(raw[3]),
        level=raw[4],
        message=str(raw[5]),
    )


JOB_COLUMNS = """
id, team_id, name, description, subsystem, target_id, config_encrypted,
cron_expression, timezone, one_shot_at, enabled, catchup_policy,
concurrency_policy, max_retries, retry_delay_seconds, timeout_seconds,
last_run_at, last_run_status, next_run_at, locked_until, locked_by,
key_version, created_by, created_at, updated_at,
webhook_enabled, webhook_token_hash
"""

RUN_COLUMNS = """
id, job_id, team_id, subsystem, trigger_type, status, attempt, worker_id,
scheduled_at, started_at, finished_at, duration_ms, exit_code, summary_json,
error_message, error_stack, locked_until, created_at
"""


def insert_scheduled_job(
    conn: apsw.Connection,
    *,
    id: str,
    team_id: str | None,
    name: str,
    description: str | None,
    subsystem: Subsystem,
    target_id: str | None,
    config_encrypted: bytes,
    cron_expression: str | None,
    timezone: str,
    one_shot_at: int | None,
    enabled: int,
    catchup_policy: CatchupPolicy,
    concurrency_policy: ConcurrencyPolicy,
    max_retries: int,
    retry_delay_seconds: int,
    timeout_seconds: int,
    next_run_at: int | None,
    key_version: int,
    created_by: str | None,
    now_ms: int,
) -> ScheduledJobRow:
    cursor = conn.cursor()
    cursor.execute(
        f"""
        INSERT INTO scheduled_jobs (
            {JOB_COLUMNS}
        ) VALUES (
            ?, ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?,
            ?, ?, ?, ?,
            NULL, NULL, ?, NULL, NULL,
            ?, ?, ?, ?,
            0, NULL
        ) RETURNING {JOB_COLUMNS};
        """,
        (
            id,
            team_id,
            name,
            description,
            subsystem,
            target_id,
            config_encrypted,
            cron_expression,
            timezone,
            one_shot_at,
            enabled,
            catchup_policy,
            concurrency_policy,
            max_retries,
            retry_delay_seconds,
            timeout_seconds,
            next_run_at,
            key_version,
            created_by,
            now_ms,
            now_ms,
        ),
    )
    raw = cursor.fetchone()
    assert raw is not None
    return _row_to_job(raw)


def get_scheduled_job(conn: apsw.Connection, job_id: str) -> ScheduledJobRow | None:
    cursor = conn.cursor()
    cursor.execute(
        f"SELECT {JOB_COLUMNS} FROM scheduled_jobs WHERE id = ?",
        (job_id,),
    )
    raw = cursor.fetchone()
    return _row_to_job(raw) if raw else None


def list_scheduled_jobs(
    conn: apsw.Connection,
    team_id: str | None = None,
    subsystem: Subsystem | None = None,
) -> list[ScheduledJobRow]:
    cursor = conn.cursor()
    query = f"SELECT {JOB_COLUMNS} FROM scheduled_jobs WHERE 1=1"
    params: list[Any] = []
    if team_id is not None:
        query += " AND (team_id = ? OR team_id IS NULL)"
        params.append(team_id)
    if subsystem is not None:
        query += " AND subsystem = ?"
        params.append(subsystem)
    query += " ORDER BY created_at DESC"
    cursor.execute(query, params)
    return [_row_to_job(raw) for raw in cursor.fetchall()]


def update_scheduled_job(
    conn: apsw.Connection,
    *,
    job_id: str,
    name: str | None,
    description: str | None,
    target_id: str | None,
    config_encrypted: bytes | None,
    cron_expression: str | None,
    timezone: str | None,
    one_shot_at: int | None,
    enabled: int | None,
    catchup_policy: CatchupPolicy | None,
    concurrency_policy: ConcurrencyPolicy | None,
    max_retries: int | None,
    retry_delay_seconds: int | None,
    timeout_seconds: int | None,
    next_run_at: int | None,
    key_version: int | None,
    created_by: str | None = None,
    clear_next_run: bool = False,
    now_ms: int,
) -> ScheduledJobRow | None:
    current = get_scheduled_job(conn, job_id)
    if current is None:
        return None

    new_name = name if name is not None else current.name
    new_desc = description if description is not None else current.description
    new_target_id = target_id if target_id is not None else current.target_id
    new_cfg = (
        config_encrypted if config_encrypted is not None else current.config_encrypted
    )
    new_cron = (
        cron_expression if cron_expression is not None else current.cron_expression
    )
    new_tz = timezone if timezone is not None else current.timezone
    new_one_shot = one_shot_at if one_shot_at is not None else current.one_shot_at
    new_enabled = enabled if enabled is not None else current.enabled
    new_catchup = (
        catchup_policy if catchup_policy is not None else current.catchup_policy
    )
    new_concurrency = (
        concurrency_policy
        if concurrency_policy is not None
        else current.concurrency_policy
    )
    new_retries = max_retries if max_retries is not None else current.max_retries
    new_retry_delay = (
        retry_delay_seconds
        if retry_delay_seconds is not None
        else current.retry_delay_seconds
    )
    new_timeout = (
        timeout_seconds if timeout_seconds is not None else current.timeout_seconds
    )
    new_next_run = (
        None
        if clear_next_run
        else (next_run_at if next_run_at is not None else current.next_run_at)
    )
    new_kv = key_version if key_version is not None else current.key_version
    new_created_by = created_by if created_by is not None else current.created_by

    cursor = conn.cursor()
    cursor.execute(
        f"""
        UPDATE scheduled_jobs SET
            name = ?,
            description = ?,
            target_id = ?,
            config_encrypted = ?,
            cron_expression = ?,
            timezone = ?,
            one_shot_at = ?,
            enabled = ?,
            catchup_policy = ?,
            concurrency_policy = ?,
            max_retries = ?,
            retry_delay_seconds = ?,
            timeout_seconds = ?,
            next_run_at = ?,
            key_version = ?,
            created_by = ?,
            updated_at = ?
        WHERE id = ?
        RETURNING {JOB_COLUMNS};
        """,
        (
            new_name,
            new_desc,
            new_target_id,
            new_cfg,
            new_cron,
            new_tz,
            new_one_shot,
            new_enabled,
            new_catchup,
            new_concurrency,
            new_retries,
            new_retry_delay,
            new_timeout,
            new_next_run,
            new_kv,
            new_created_by,
            now_ms,
            job_id,
        ),
    )
    raw = cursor.fetchone()
    return _row_to_job(raw) if raw else None


def delete_scheduled_job(conn: apsw.Connection, job_id: str) -> bool:
    cursor = conn.cursor()
    cursor.execute("DELETE FROM scheduled_jobs WHERE id = ?", (job_id,))
    return conn.changes() > 0


def toggle_scheduled_job(
    conn: apsw.Connection,
    job_id: str,
    enabled: int,
    next_run_at: int | None,
    now_ms: int,
) -> ScheduledJobRow | None:
    cursor = conn.cursor()
    cursor.execute(
        f"""
        UPDATE scheduled_jobs
        SET enabled = ?, next_run_at = ?, updated_at = ?
        WHERE id = ?
        RETURNING {JOB_COLUMNS};
        """,
        (enabled, next_run_at, now_ms, job_id),
    )
    raw = cursor.fetchone()
    return _row_to_job(raw) if raw else None


def acquire_due_job(
    conn: apsw.Connection, now_ms: int, worker_id: str, lease_duration_ms: int = 60000
) -> ScheduledJobRow | None:
    cursor = conn.cursor()
    cursor.execute(
        f"""
        UPDATE scheduled_jobs
        SET locked_until = ?, locked_by = ?
        WHERE id = (
            SELECT id FROM scheduled_jobs
            WHERE enabled = 1
              AND next_run_at IS NOT NULL
              AND next_run_at <= ?
              AND (locked_until IS NULL OR locked_until < ?)
            ORDER BY next_run_at ASC
            LIMIT 1
        )
        RETURNING {JOB_COLUMNS};
        """,
        (now_ms + lease_duration_ms, worker_id, now_ms, now_ms),
    )
    raw = cursor.fetchone()
    return _row_to_job(raw) if raw else None


def set_job_webhook_token(
    conn: apsw.Connection,
    job_id: str,
    token_hash: str,
    now_ms: int,
) -> ScheduledJobRow | None:
    cursor = conn.cursor()
    cursor.execute(
        f"""
        UPDATE scheduled_jobs
        SET webhook_enabled = 1, webhook_token_hash = ?, updated_at = ?
        WHERE id = ?
        RETURNING {JOB_COLUMNS};
        """,
        (token_hash, now_ms, job_id),
    )
    raw = cursor.fetchone()
    return _row_to_job(raw) if raw else None


def clear_job_webhook_token(
    conn: apsw.Connection,
    job_id: str,
    now_ms: int,
) -> ScheduledJobRow | None:
    cursor = conn.cursor()
    cursor.execute(
        f"""
        UPDATE scheduled_jobs
        SET webhook_enabled = 0, webhook_token_hash = NULL, updated_at = ?
        WHERE id = ?
        RETURNING {JOB_COLUMNS};
        """,
        (now_ms, job_id),
    )
    raw = cursor.fetchone()
    return _row_to_job(raw) if raw else None


def renew_job_lease(
    conn: apsw.Connection,
    job_id: str,
    worker_id: str,
    locked_until: int,
) -> None:
    cursor = conn.cursor()
    cursor.execute(
        """
        UPDATE scheduled_jobs
        SET locked_until = ?, locked_by = ?
        WHERE id = ? AND (locked_by IS NULL OR locked_by = ?);
        """,
        (locked_until, worker_id, job_id, worker_id),
    )


def update_job_after_run(
    conn: apsw.Connection,
    *,
    job_id: str,
    last_run_at: int,
    last_run_status: RunStatus,
    next_run_at: int | None,
    release_lock: bool = True,
    now_ms: int,
) -> None:
    cursor = conn.cursor()
    if release_lock:
        cursor.execute(
            """
            UPDATE scheduled_jobs
            SET last_run_at = ?,
                last_run_status = ?,
                next_run_at = ?,
                locked_until = NULL,
                locked_by = NULL,
                updated_at = ?
            WHERE id = ?;
            """,
            (last_run_at, last_run_status, next_run_at, now_ms, job_id),
        )
    else:
        cursor.execute(
            """
            UPDATE scheduled_jobs
            SET last_run_at = ?,
                last_run_status = ?,
                next_run_at = ?,
                updated_at = ?
            WHERE id = ?;
            """,
            (last_run_at, last_run_status, next_run_at, now_ms, job_id),
        )


def release_job_lock(conn: apsw.Connection, job_id: str) -> None:
    cursor = conn.cursor()
    cursor.execute(
        "UPDATE scheduled_jobs SET locked_until = NULL, locked_by = NULL WHERE id = ?",
        (job_id,),
    )


def insert_job_run(
    conn: apsw.Connection,
    *,
    id: str,
    job_id: str,
    team_id: str | None,
    subsystem: Subsystem,
    trigger_type: TriggerType,
    status: RunStatus,
    attempt: int,
    worker_id: str | None,
    scheduled_at: int,
    started_at: int | None,
    now_ms: int,
) -> JobRunRow:
    cursor = conn.cursor()
    cursor.execute(
        f"""
        INSERT INTO job_runs (
            {RUN_COLUMNS}
        ) VALUES (
            ?, ?, ?, ?, ?, ?, ?, ?,
            ?, ?, NULL, NULL, NULL, NULL,
            NULL, NULL, NULL, ?
        ) RETURNING {RUN_COLUMNS};
        """,
        (
            id,
            job_id,
            team_id,
            subsystem,
            trigger_type,
            status,
            attempt,
            worker_id,
            scheduled_at,
            started_at,
            now_ms,
        ),
    )
    raw = cursor.fetchone()
    assert raw is not None
    return _row_to_run(raw)


def get_job_run(conn: apsw.Connection, run_id: str) -> JobRunRow | None:
    cursor = conn.cursor()
    cursor.execute(f"SELECT {RUN_COLUMNS} FROM job_runs WHERE id = ?", (run_id,))
    raw = cursor.fetchone()
    return _row_to_run(raw) if raw else None


def list_job_runs(
    conn: apsw.Connection, job_id: str | None = None, limit: int = 50
) -> list[JobRunRow]:
    cursor = conn.cursor()
    if job_id is not None:
        cursor.execute(
            f"SELECT {RUN_COLUMNS} FROM job_runs WHERE job_id = ? ORDER BY created_at DESC LIMIT ?",
            (job_id, limit),
        )
    else:
        cursor.execute(
            f"SELECT {RUN_COLUMNS} FROM job_runs ORDER BY created_at DESC LIMIT ?",
            (limit,),
        )
    return [_row_to_run(raw) for raw in cursor.fetchall()]


def update_job_run_started(
    conn: apsw.Connection,
    *,
    run_id: str,
    worker_id: str,
    started_at: int,
) -> bool:
    cursor = conn.cursor()
    cursor.execute(
        """
        UPDATE job_runs
        SET status = 'running',
            worker_id = ?,
            started_at = ?
        WHERE id = ? AND status = 'pending';
        """,
        (worker_id, started_at, run_id),
    )
    return conn.changes() > 0


def update_job_run_completion(
    conn: apsw.Connection,
    *,
    run_id: str,
    status: RunStatus,
    finished_at: int,
    duration_ms: int,
    exit_code: int | None,
    summary_json: str | None,
    error_message: str | None,
    error_stack: str | None,
) -> bool:
    cursor = conn.cursor()
    cursor.execute(
        """
        UPDATE job_runs
        SET status = ?,
            finished_at = ?,
            duration_ms = ?,
            exit_code = ?,
            summary_json = ?,
            error_message = ?,
            error_stack = ?,
            locked_until = NULL
        WHERE id = ? AND status IN ('pending', 'running');
        """,
        (
            status,
            finished_at,
            duration_ms,
            exit_code,
            summary_json,
            error_message,
            error_stack,
            run_id,
        ),
    )
    return conn.changes() > 0


def insert_run_log(
    conn: apsw.Connection,
    *,
    run_id: str,
    seq: int,
    timestamp: int,
    level: LogLevel,
    message: str,
) -> None:
    cursor = conn.cursor()
    cursor.execute(
        """
        INSERT INTO job_run_logs (run_id, seq, timestamp, level, message)
        VALUES (?, ?, ?, ?, ?);
        """,
        (run_id, seq, timestamp, level, message),
    )


def list_run_logs(
    conn: apsw.Connection, run_id: str, limit: int = 1000
) -> list[JobRunLogRow]:
    cursor = conn.cursor()
    cursor.execute(
        """
        SELECT id, run_id, seq, timestamp, level, message
        FROM job_run_logs
        WHERE run_id = ?
        ORDER BY seq ASC
        LIMIT ?;
        """,
        (run_id, limit),
    )
    return [_row_to_log(raw) for raw in cursor.fetchall()]


def sweep_zombies(conn: apsw.Connection, now_ms: int) -> int:
    cursor = conn.cursor()
    cursor.execute(
        """
        UPDATE scheduled_jobs
        SET locked_until = NULL, locked_by = NULL
        WHERE locked_until IS NOT NULL AND locked_until < ?;
        """,
        (now_ms,),
    )
    return conn.changes()
