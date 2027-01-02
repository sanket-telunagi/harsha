"""Phase 2 & 3 admin API routes: logs, advisors, system, scheduler, SMTP Option B, snapshots, updates, resources."""

from __future__ import annotations

import asyncio
import json
import time
from collections.abc import AsyncGenerator
from typing import Any

import apsw
import msgspec
from litestar import Request, Response, delete, get, post, put
from litestar.response import Stream

from server.admin.advisors import AdvisorItem, compute_advisors
from server.admin.log_store import (
    LogLevelFilter,
    LogSettings,
    RequestLogEntry,
    RequestLogStatsBucket,
    RequestLogStore,
    save_log_settings,
)
from server.admin.mail_settings import (
    AdminSmtpView,
    UpdateAdminSmtpRequest,
    clear_smtp_override,
    get_smtp_view,
    resolve_mail_settings,
    save_smtp_settings,
)
from server.admin.repository import build_page_meta, prune_expired_sessions
from server.admin.schemas import AdminReauthRequest, PageMeta
from server.admin.service import _verify_admin_password
from server.admin.system import (
    EffectiveConfigEntry,
    SnapshotItem,
    SnapshotListResponse,
    SnapshotSettings,
    SystemStatusResponse,
    create_snapshot,
    delete_snapshot,
    get_effective_config,
    get_snapshots_dir,
    get_system_status,
    list_snapshots,
    load_snapshot_settings,
    resolve_snapshot_path,
    save_snapshot_settings,
)
from server.admin.updates_and_resources import (
    DoctorReportResponse,
    ResourcesOverviewResponse,
    UpdatesStatusResponse,
    get_resources_overview,
    get_updates_status,
    run_in_app_doctor,
)
from server.auth.actor import Actor
from server.auth.guards import (
    require_platform_admin,
    require_session_actor,
    web_client_guard,
)
from server.auth.throttle import record_audit
from server.database.connection import borrow_read_connection
from server.errors import TesterError
from server.mail import send_test_email
from server.paths import get_db_path

READ_GUARDS = [require_session_actor, require_platform_admin]
WRITE_GUARDS = [web_client_guard, require_session_actor, require_platform_admin]


def _actor(request: Request[Any, Any, Any]) -> Actor:
    return request.scope["state"]["actor"]


def _req_id(request: Request[Any, Any, Any]) -> str:
    return str(request.scope["state"].get("request_id", ""))


def _client_ip(request: Request[Any, Any, Any]) -> str:
    return request.client.host if request.client else "127.0.0.1"


def _log_store(request: Request[Any, Any, Any]) -> RequestLogStore:
    store = getattr(request.app.state, "log_store", None)
    if not isinstance(store, RequestLogStore):
        store = RequestLogStore()
        request.app.state.log_store = store
    return store


def _parse_int_opt(val: str | None) -> int | None:
    if val is None or not val.strip():
        return None
    try:
        return int(val.strip())
    except ValueError:
        return None


# ---- Response / Request structs ----


class RequestLogListResponse(msgspec.Struct, rename="camel", frozen=True):
    items: list[RequestLogEntry]
    meta: PageMeta
    db_size_bytes: int


class RequestLogStatsResponse(msgspec.Struct, rename="camel", frozen=True):
    buckets: list[RequestLogStatsBucket]


class UpdateLogSettingsRequest(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True
):
    max_days: int = 14
    min_level: LogLevelFilter = "info"
    log_ip: bool = True
    log_auth_id: bool = True


class AdvisorsResponse(msgspec.Struct, rename="camel", frozen=True):
    items: list[AdvisorItem]


class EffectiveConfigResponse(msgspec.Struct, rename="camel", frozen=True):
    items: list[EffectiveConfigEntry]


class AdminSchedulerJobRow(msgspec.Struct, rename="camel", frozen=True):
    id: str
    team_id: str | None
    team_name: str | None
    name: str
    subsystem: str
    cron_expression: str | None
    timezone: str
    enabled: bool
    last_run_at: int | None
    last_run_status: str | None
    next_run_at: int | None
    locked_by: str | None


class AdminMaintenanceTaskRow(msgspec.Struct, rename="camel", frozen=True):
    id: str
    label: str
    description: str
    schedule_hint: str


class AdminSchedulerJobsResponse(msgspec.Struct, rename="camel", frozen=True):
    jobs: list[AdminSchedulerJobRow]
    maintenance: list[AdminMaintenanceTaskRow]


class AdminSchedulerRunRow(msgspec.Struct, rename="camel", frozen=True):
    id: str
    job_id: str
    job_name: str | None
    team_id: str | None
    subsystem: str
    trigger_type: str
    status: str
    attempt: int
    worker_id: str | None
    started_at: int | None
    finished_at: int | None
    duration_ms: int | None
    error_message: str | None
    created_at: int


class AdminSchedulerRunBucket(msgspec.Struct, rename="camel", frozen=True):
    bucket_start: int
    success: int
    failure: int
    other: int


class AdminSchedulerRunsResponse(msgspec.Struct, rename="camel", frozen=True):
    items: list[AdminSchedulerRunRow]
    meta: PageMeta
    buckets: list[AdminSchedulerRunBucket]


class SmtpTestRequest(msgspec.Struct, rename="camel", forbid_unknown_fields=True):
    to_email: str


class SmtpTestResponse(msgspec.Struct, rename="camel", frozen=True):
    ok: bool
    message: str


class UpdateSnapshotSettingsRequest(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True
):
    enabled: bool = False
    interval_hours: int = 24
    max_keep: int = 7


# ---- Logs endpoints ----


@get("/api/admin/logs", guards=READ_GUARDS)
async def admin_list_logs_endpoint(
    request: Request[Any, Any, Any],
    page: int = 1,
    pageSize: int = 50,
    q: str = "",
    status: str = "",
    method: str = "",
    level: str = "",
    since: str | None = None,
    until: str | None = None,
) -> RequestLogListResponse:
    store = _log_store(request)
    items, total = await asyncio.to_thread(
        store.query_logs,
        page=page,
        page_size=pageSize,
        q=q,
        status=status,
        method=method,
        level=level,
        since=_parse_int_opt(since),
        until=_parse_int_opt(until),
    )
    return RequestLogListResponse(
        items=items,
        meta=build_page_meta(page, pageSize, total),
        db_size_bytes=store.db_size_bytes(),
    )


@get("/api/admin/logs/stats", guards=READ_GUARDS)
async def admin_logs_stats_endpoint(
    request: Request[Any, Any, Any],
    since: str | None = None,
    until: str | None = None,
    status: str = "",
    method: str = "",
    level: str = "",
    q: str = "",
) -> RequestLogStatsResponse:
    store = _log_store(request)
    now = int(time.time() * 1000)
    eff_until = _parse_int_opt(until) or now
    eff_since = _parse_int_opt(since) or (eff_until - 23 * 3_600_000)
    span = max(1, eff_until - eff_since)
    if span <= 2 * 3_600_000:
        bucket_ms = 5 * 60_000
    elif span <= 3 * 86_400_000:
        bucket_ms = 3_600_000
    else:
        bucket_ms = 86_400_000
    buckets = await asyncio.to_thread(
        store.query_stats,
        since=eff_since,
        until=eff_until,
        bucket_ms=bucket_ms,
        status=status,
        method=method,
        level=level,
        q=q,
    )
    return RequestLogStatsResponse(buckets=buckets)


@get("/api/admin/logs/stream", guards=READ_GUARDS)
async def admin_logs_stream_endpoint(
    request: Request[Any, Any, Any],
) -> Stream:
    store = _log_store(request)

    async def _gen() -> AsyncGenerator[bytes]:
        queue = store.subscribe()
        try:
            yield b": connected\n\n"
            while True:
                if await request.is_disconnected():
                    break
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=15.0)
                    yield f"data: {json.dumps(event)}\n\n".encode()
                except TimeoutError:
                    yield b": keepalive\n\n"
        finally:
            store.unsubscribe(queue)

    return Stream(
        _gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@get("/api/admin/logs/settings", guards=READ_GUARDS)
async def admin_get_log_settings_endpoint(
    request: Request[Any, Any, Any],
) -> LogSettings:
    return _log_store(request).settings


@put("/api/admin/logs/settings", guards=WRITE_GUARDS)
async def admin_update_log_settings_endpoint(
    request: Request[Any, Any, Any],
    data: UpdateLogSettingsRequest,
) -> LogSettings:
    store = _log_store(request)
    actor = _actor(request)
    desired = LogSettings(
        max_days=data.max_days,
        min_level=data.min_level,
        log_ip=data.log_ip,
        log_auth_id=data.log_auth_id,
    )

    def _tx(conn: apsw.Connection) -> LogSettings:
        saved = save_log_settings(conn, desired)
        record_audit(
            conn,
            action="admin.logs.settings",
            outcome="success",
            request_id=_req_id(request),
            actor_user_id=actor.user_id,
            credential=actor.credential,
            client_ip=_client_ip(request),
            details={
                "after": {
                    "maxDays": saved.max_days,
                    "minLevel": saved.min_level,
                    "logIp": saved.log_ip,
                    "logAuthId": saved.log_auth_id,
                }
            },
        )
        return saved

    saved = await request.app.state.db_writer.execute_write(_tx)
    store.update_settings(saved)
    return saved


@post("/api/admin/logs/truncate", guards=WRITE_GUARDS, status_code=200)
async def admin_truncate_logs_endpoint(
    request: Request[Any, Any, Any],
    data: AdminReauthRequest,
) -> dict[str, int]:
    actor = _actor(request)
    settings = request.app.state.settings
    store = _log_store(request)

    def _verify(conn: apsw.Connection) -> None:
        _verify_admin_password(conn, actor, data.current_password, settings)

    with borrow_read_connection(get_db_path()) as conn:
        _verify(conn)

    removed = await asyncio.to_thread(store.truncate)

    def _audit(conn: apsw.Connection) -> None:
        record_audit(
            conn,
            action="admin.logs.truncate",
            outcome="success",
            request_id=_req_id(request),
            actor_user_id=actor.user_id,
            credential=actor.credential,
            client_ip=_client_ip(request),
            details={"removedRows": removed},
        )

    await request.app.state.db_writer.execute_write(_audit)
    return {"removed": removed}


# ---- System / Advisors / Config ----


@get("/api/admin/system/status", guards=READ_GUARDS)
async def admin_system_status_endpoint(
    request: Request[Any, Any, Any],
) -> SystemStatusResponse:
    return get_system_status(request.app.state)


@get("/api/admin/system/advisors", guards=READ_GUARDS)
async def admin_system_advisors_endpoint(
    request: Request[Any, Any, Any],
) -> AdvisorsResponse:
    store = _log_store(request)
    _, last_snap = list_snapshots()
    with borrow_read_connection(get_db_path()) as conn:
        snap_cfg = load_snapshot_settings(conn)
        items = compute_advisors(
            conn,
            request.app.state.settings,
            logs_db_bytes=store.db_size_bytes(),
            backup_schedule_enabled=snap_cfg.enabled,
            last_snapshot_at=last_snap,
        )
    return AdvisorsResponse(items=items)


@get("/api/admin/system/config", guards=READ_GUARDS)
async def admin_system_config_endpoint(
    request: Request[Any, Any, Any],
) -> EffectiveConfigResponse:
    with borrow_read_connection(get_db_path()) as conn:
        items = get_effective_config(conn, request.app.state.settings)
    return EffectiveConfigResponse(items=items)


# ---- Global Scheduler & Maintenance Crons ----

_MAINTENANCE_TASKS: list[AdminMaintenanceTaskRow] = [
    AdminMaintenanceTaskRow(
        id="prune_request_logs",
        label="Prune Request Logs",
        description="Deletes rows older than configured maxDays from logs.sqlite3 and checkpoints WAL.",
        schedule_hint="Daily (retention policy)",
    ),
    AdminMaintenanceTaskRow(
        id="prune_auth_attempts",
        label="Prune Auth Attempts",
        description="Deletes auth_attempts older than 30 days from tester.sqlite3.",
        schedule_hint="Daily (30d retention)",
    ),
    AdminMaintenanceTaskRow(
        id="prune_expired_sessions",
        label="Prune Expired Sessions",
        description="Removes expired sessions and sessions revoked more than 7 days ago.",
        schedule_hint="Daily",
    ),
    AdminMaintenanceTaskRow(
        id="scheduled_db_snapshot",
        label="Create SQLite Snapshot",
        description="Online-backups tester.sqlite3 to <data_dir>/backups/ with PRAGMA quick_check.",
        schedule_hint="Configurable in Backup & Vault",
    ),
]


@get("/api/admin/scheduler/jobs", guards=READ_GUARDS)
async def admin_scheduler_jobs_endpoint(
    request: Request[Any, Any, Any],
) -> AdminSchedulerJobsResponse:
    with borrow_read_connection(get_db_path()) as conn:
        rows = conn.execute(
            """
            SELECT
                j.id, j.team_id, t.name, j.name, j.subsystem,
                j.cron_expression, j.timezone, j.enabled,
                j.last_run_at, j.last_run_status, j.next_run_at, j.locked_by
            FROM scheduled_jobs j
            LEFT JOIN teams t ON t.id = j.team_id
            ORDER BY j.enabled DESC, j.updated_at DESC
            LIMIT 200
            """
        ).fetchall()
    jobs = [
        AdminSchedulerJobRow(
            id=str(r[0]),
            team_id=str(r[1]) if r[1] is not None else None,
            team_name=str(r[2]) if r[2] is not None else None,
            name=str(r[3]),
            subsystem=str(r[4]),
            cron_expression=str(r[5]) if r[5] is not None else None,
            timezone=str(r[6] or "UTC"),
            enabled=bool(r[7]),
            last_run_at=int(r[8]) if r[8] is not None else None,
            last_run_status=str(r[9]) if r[9] is not None else None,
            next_run_at=int(r[10]) if r[10] is not None else None,
            locked_by=str(r[11]) if r[11] is not None else None,
        )
        for r in rows
    ]
    return AdminSchedulerJobsResponse(jobs=jobs, maintenance=_MAINTENANCE_TASKS)


@get("/api/admin/scheduler/runs", guards=READ_GUARDS)
async def admin_scheduler_runs_endpoint(
    request: Request[Any, Any, Any],
    page: int = 1,
    pageSize: int = 25,
    status: str = "",
    q: str = "",
) -> AdminSchedulerRunsResponse:
    clauses: list[str] = []
    params: list[Any] = []
    if status.strip():
        clauses.append("r.status = ?")
        params.append(status.strip())
    if q.strip():
        like = f"%{q.strip()}%"
        clauses.append("(j.name LIKE ? OR r.subsystem LIKE ? OR r.error_message LIKE ?)")
        params.extend([like, like, like])
    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""

    now = int(time.time() * 1000)
    since = now - 23 * 3_600_000
    bucket_ms = 3_600_000

    with borrow_read_connection(get_db_path()) as conn:
        cnt = conn.execute(
            f"SELECT COUNT(*) FROM job_runs r LEFT JOIN scheduled_jobs j ON j.id = r.job_id {where_sql}",
            params,
        ).fetchone()
        total = int(cnt[0]) if cnt else 0
        safe_size = max(1, min(pageSize, 200))
        offset = (max(1, page) - 1) * safe_size
        rows = conn.execute(
            f"""
            SELECT
                r.id, r.job_id, j.name, r.team_id, r.subsystem, r.trigger_type,
                r.status, r.attempt, r.worker_id, r.started_at, r.finished_at,
                r.duration_ms, r.error_message, r.created_at
            FROM job_runs r
            LEFT JOIN scheduled_jobs j ON j.id = r.job_id
            {where_sql}
            ORDER BY r.created_at DESC
            LIMIT ? OFFSET ?
            """,
            [*params, safe_size, offset],
        ).fetchall()

        bucket_rows = conn.execute(
            """
            SELECT (created_at / ?) * ? AS b,
                   SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END),
                   SUM(CASE WHEN status IN ('failure', 'timeout') THEN 1 ELSE 0 END),
                   SUM(CASE WHEN status NOT IN ('success', 'failure', 'timeout') THEN 1 ELSE 0 END)
            FROM job_runs
            WHERE created_at >= ?
            GROUP BY b
            ORDER BY b ASC
            """,
            [bucket_ms, bucket_ms, since],
        ).fetchall()

    items = [
        AdminSchedulerRunRow(
            id=str(r[0]),
            job_id=str(r[1]),
            job_name=str(r[2]) if r[2] is not None else None,
            team_id=str(r[3]) if r[3] is not None else None,
            subsystem=str(r[4]),
            trigger_type=str(r[5]),
            status=str(r[6]),
            attempt=int(r[7] or 1),
            worker_id=str(r[8]) if r[8] is not None else None,
            started_at=int(r[9]) if r[9] is not None else None,
            finished_at=int(r[10]) if r[10] is not None else None,
            duration_ms=int(r[11]) if r[11] is not None else None,
            error_message=str(r[12]) if r[12] is not None else None,
            created_at=int(r[13]),
        )
        for r in rows
    ]
    by_b = {int(r[0]): (int(r[1] or 0), int(r[2] or 0), int(r[3] or 0)) for r in bucket_rows}
    buckets: list[AdminSchedulerRunBucket] = []
    cur = (since // bucket_ms) * bucket_ms
    end = (now // bucket_ms) * bucket_ms
    while cur <= end and len(buckets) < 48:
        ok, fail, other = by_b.get(cur, (0, 0, 0))
        buckets.append(
            AdminSchedulerRunBucket(
                bucket_start=cur, success=ok, failure=fail, other=other
            )
        )
        cur += bucket_ms

    return AdminSchedulerRunsResponse(
        items=items, meta=build_page_meta(page, pageSize, total), buckets=buckets
    )


@post(
    "/api/admin/scheduler/maintenance/{task_id:str}/run",
    guards=WRITE_GUARDS,
    status_code=200,
)
async def admin_run_maintenance_endpoint(
    request: Request[Any, Any, Any],
    task_id: str,
) -> dict[str, Any]:
    actor = _actor(request)
    store = _log_store(request)
    result_summary: dict[str, Any]

    if task_id == "prune_request_logs":
        removed = await asyncio.to_thread(store.prune)
        result_summary = {"task": task_id, "removed": removed}
    elif task_id == "prune_auth_attempts":
        cutoff = int((time.time() - 30 * 86_400) * 1000)

        def _prune_auth(conn: apsw.Connection) -> int:
            r = conn.execute(
                "SELECT COUNT(*) FROM auth_attempts WHERE attempted_at < ?", (cutoff,)
            ).fetchone()
            cnt = int(r[0]) if r else 0
            if cnt:
                conn.execute("DELETE FROM auth_attempts WHERE attempted_at < ?", (cutoff,))
            return cnt

        removed = await request.app.state.db_writer.execute_write(_prune_auth)
        result_summary = {"task": task_id, "removed": removed}
    elif task_id == "prune_expired_sessions":
        removed = await request.app.state.db_writer.execute_write(prune_expired_sessions)
        result_summary = {"task": task_id, "removed": removed}
    elif task_id == "scheduled_db_snapshot":
        with borrow_read_connection(get_db_path()) as conn:
            snap_cfg = load_snapshot_settings(conn)
        snap = await asyncio.to_thread(create_snapshot, max_keep=snap_cfg.max_keep)
        result_summary = {"task": task_id, "filename": snap.filename, "bytes": snap.bytes}
    else:
        raise TesterError("admin.unknown_task", f"Unknown maintenance task: {task_id}", 404)

    def _audit(conn: apsw.Connection) -> None:
        record_audit(
            conn,
            action="admin.maintenance.run",
            outcome="success",
            request_id=_req_id(request),
            actor_user_id=actor.user_id,
            credential=actor.credential,
            client_ip=_client_ip(request),
            details=result_summary,
        )

    await request.app.state.db_writer.execute_write(_audit)
    return result_summary


# ---- Mail / SMTP Option B ----


@get("/api/admin/mail", guards=READ_GUARDS)
async def admin_get_mail_endpoint(
    request: Request[Any, Any, Any],
) -> AdminSmtpView:
    with borrow_read_connection(get_db_path()) as conn:
        return get_smtp_view(conn, request.app.state.settings)


@put("/api/admin/mail", guards=WRITE_GUARDS)
async def admin_update_mail_endpoint(
    request: Request[Any, Any, Any],
    data: UpdateAdminSmtpRequest,
) -> AdminSmtpView:
    actor = _actor(request)
    settings = request.app.state.settings

    def _tx(conn: apsw.Connection) -> AdminSmtpView:
        after = save_smtp_settings(conn, data, actor_user_id=actor.user_id)
        record_audit(
            conn,
            action="admin.mail.update",
            outcome="success",
            request_id=_req_id(request),
            actor_user_id=actor.user_id,
            credential=actor.credential,
            client_ip=_client_ip(request),
            details={"after": after},
        )
        return get_smtp_view(conn, settings)

    return await request.app.state.db_writer.execute_write(_tx)


@delete("/api/admin/mail/override", guards=WRITE_GUARDS, status_code=200)
async def admin_clear_mail_override_endpoint(
    request: Request[Any, Any, Any],
) -> AdminSmtpView:
    actor = _actor(request)
    settings = request.app.state.settings

    def _tx(conn: apsw.Connection) -> AdminSmtpView:
        cleared = clear_smtp_override(conn)
        if cleared:
            record_audit(
                conn,
                action="admin.mail.clear_override",
                outcome="success",
                request_id=_req_id(request),
                actor_user_id=actor.user_id,
                credential=actor.credential,
                client_ip=_client_ip(request),
            )
        return get_smtp_view(conn, settings)

    return await request.app.state.db_writer.execute_write(_tx)


@post("/api/admin/mail/test", guards=WRITE_GUARDS, status_code=200)
async def admin_test_mail_endpoint(
    request: Request[Any, Any, Any],
    data: SmtpTestRequest,
) -> SmtpTestResponse:
    actor = _actor(request)
    with borrow_read_connection(get_db_path()) as conn:
        mail_cfg, source = resolve_mail_settings(conn, request.app.state.settings)
    if mail_cfg is None:
        return SmtpTestResponse(ok=False, message=f"SMTP is not configured (source: {source}).")
    ok, message = await asyncio.to_thread(
        send_test_email, mail_cfg, data.to_email, requested_by=actor.email
    )
    return SmtpTestResponse(ok=ok, message=message)


# ---- Automatic SQLite Snapshots ----


@get("/api/admin/backup/snapshots", guards=READ_GUARDS)
async def admin_list_snapshots_endpoint(
    request: Request[Any, Any, Any],
) -> SnapshotListResponse:
    items, last_at = list_snapshots()
    with borrow_read_connection(get_db_path()) as conn:
        cfg = load_snapshot_settings(conn)
    return SnapshotListResponse(
        items=items,
        settings=cfg,
        last_snapshot_at=last_at,
        snapshots_dir=str(get_snapshots_dir()),
    )


@post("/api/admin/backup/snapshots", guards=WRITE_GUARDS, status_code=201)
async def admin_create_snapshot_endpoint(
    request: Request[Any, Any, Any],
) -> SnapshotItem:
    actor = _actor(request)
    with borrow_read_connection(get_db_path()) as conn:
        cfg = load_snapshot_settings(conn)
    snap = await asyncio.to_thread(create_snapshot, max_keep=cfg.max_keep)

    def _audit(conn: apsw.Connection) -> None:
        record_audit(
            conn,
            action="admin.backup.snapshot.create",
            outcome="success",
            request_id=_req_id(request),
            actor_user_id=actor.user_id,
            credential=actor.credential,
            client_ip=_client_ip(request),
            details={"filename": snap.filename, "bytes": snap.bytes},
        )

    await request.app.state.db_writer.execute_write(_audit)
    return snap


@put("/api/admin/backup/snapshots/settings", guards=WRITE_GUARDS)
async def admin_update_snapshot_settings_endpoint(
    request: Request[Any, Any, Any],
    data: UpdateSnapshotSettingsRequest,
) -> SnapshotSettings:
    actor = _actor(request)

    def _tx(conn: apsw.Connection) -> SnapshotSettings:
        saved = save_snapshot_settings(
            conn,
            SnapshotSettings(
                enabled=data.enabled,
                interval_hours=data.interval_hours,
                max_keep=data.max_keep,
            ),
        )
        record_audit(
            conn,
            action="admin.backup.snapshot.settings",
            outcome="success",
            request_id=_req_id(request),
            actor_user_id=actor.user_id,
            credential=actor.credential,
            client_ip=_client_ip(request),
            details={
                "after": {
                    "enabled": saved.enabled,
                    "intervalHours": saved.interval_hours,
                    "maxKeep": saved.max_keep,
                }
            },
        )
        return saved

    return await request.app.state.db_writer.execute_write(_tx)


@get(
    "/api/admin/backup/snapshots/{filename:str}/download",
    guards=READ_GUARDS,
)
async def admin_download_snapshot_endpoint(
    request: Request[Any, Any, Any],
    filename: str,
) -> Response[bytes]:
    path = resolve_snapshot_path(filename)
    payload = await asyncio.to_thread(path.read_bytes)
    return Response(
        content=payload,
        media_type="application/x-sqlite3",
        headers={
            "Content-Disposition": f'attachment; filename="{path.name}"',
            "X-Content-Type-Options": "nosniff",
        },
    )


@delete(
    "/api/admin/backup/snapshots/{filename:str}",
    guards=WRITE_GUARDS,
    status_code=200,
)
async def admin_delete_snapshot_endpoint(
    request: Request[Any, Any, Any],
    filename: str,
) -> dict[str, bool]:
    actor = _actor(request)
    await asyncio.to_thread(delete_snapshot, filename)

    def _audit(conn: apsw.Connection) -> None:
        record_audit(
            conn,
            action="admin.backup.snapshot.delete",
            outcome="success",
            request_id=_req_id(request),
            actor_user_id=actor.user_id,
            credential=actor.credential,
            client_ip=_client_ip(request),
            details={"filename": filename},
        )

    await request.app.state.db_writer.execute_write(_audit)
    return {"ok": True}


# ---- Phase 3: Updates / Doctor & Resource Governance ----


@get("/api/admin/updates", guards=READ_GUARDS)
async def admin_updates_status_endpoint(
    request: Request[Any, Any, Any],
) -> UpdatesStatusResponse:
    return await asyncio.to_thread(get_updates_status)


@post("/api/admin/updates/doctor", guards=WRITE_GUARDS, status_code=200)
async def admin_updates_doctor_endpoint(
    request: Request[Any, Any, Any],
) -> DoctorReportResponse:
    return await asyncio.to_thread(run_in_app_doctor)


@get("/api/admin/resources", guards=READ_GUARDS)
async def admin_resources_endpoint(
    request: Request[Any, Any, Any],
) -> ResourcesOverviewResponse:
    with borrow_read_connection(get_db_path()) as conn:
        return get_resources_overview(conn, request.app.state)


ops_handlers = [
    admin_list_logs_endpoint,
    admin_logs_stats_endpoint,
    admin_logs_stream_endpoint,
    admin_get_log_settings_endpoint,
    admin_update_log_settings_endpoint,
    admin_truncate_logs_endpoint,
    admin_system_status_endpoint,
    admin_system_advisors_endpoint,
    admin_system_config_endpoint,
    admin_scheduler_jobs_endpoint,
    admin_scheduler_runs_endpoint,
    admin_run_maintenance_endpoint,
    admin_get_mail_endpoint,
    admin_update_mail_endpoint,
    admin_clear_mail_override_endpoint,
    admin_test_mail_endpoint,
    admin_list_snapshots_endpoint,
    admin_create_snapshot_endpoint,
    admin_update_snapshot_settings_endpoint,
    admin_download_snapshot_endpoint,
    admin_delete_snapshot_endpoint,
    admin_updates_status_endpoint,
    admin_updates_doctor_endpoint,
    admin_resources_endpoint,
]
