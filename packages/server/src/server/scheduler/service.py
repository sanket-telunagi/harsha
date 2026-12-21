from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import os
import time
import traceback
from collections.abc import Callable
from typing import Any

import apsw
import msgspec
import uuid_utils

from server.auth.actor import Actor
from server.config import internal_api_url
from server.connections.service import ConnectionService
from server.custom_tools.service import CustomToolsService
from server.database.connection import open_connection
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.loadtest.service import LoadTestService
from server.notebooks.service import NotebookService
from server.paths import get_db_path
from server.scheduler.cron import calculate_next_run, explain_cron, preview_next_runs
from server.scheduler.executors import (
    ApiClientExecutor,
    CustomToolExecutor,
    DatabaseExecutor,
    ExecutionResult,
    JobExecutor,
    LoadTestExecutor,
    MarimoExecutor,
    TunnelExecutor,
)
from server.scheduler.repository import (
    ScheduledJobRow,
    acquire_due_job,
    delete_scheduled_job,
    get_job_run,
    get_scheduled_job,
    insert_job_run,
    insert_run_log,
    insert_scheduled_job,
    list_job_runs,
    list_run_logs,
    list_scheduled_jobs,
    sweep_zombies,
    toggle_scheduled_job,
    update_job_after_run,
    update_job_run_completion,
    update_scheduled_job,
)
from server.scheduler.sanitizer import redact_secrets
from server.scheduler.schemas import (
    CreateScheduledJobRequest,
    JobRunLogView,
    JobRunView,
    ScheduledJobView,
    Subsystem,
    TriggerJobResponse,
    TriggerType,
    UpdateScheduledJobRequest,
    ValidateCronRequest,
    ValidateCronResponse,
)
from server.tunnels.service import TunnelService
from server.tunnels.vault import KEY_VERSION, TunnelVault

logger = logging.getLogger(__name__)


class SealedConfig(msgspec.Struct, frozen=True, kw_only=True):
    data: dict[str, Any]


class SchedulerService:
    def __init__(
        self,
        writer: DatabaseWriter,
        vault: TunnelVault,
        *,
        connections_getter: Callable[[], ConnectionService | None] = lambda: None,
        custom_tools_getter: Callable[[], CustomToolsService | None] = lambda: None,
        tunnels_getter: Callable[[], TunnelService | None] = lambda: None,
        loadtest_getter: Callable[[], LoadTestService | None] = lambda: None,
        notebooks_getter: Callable[[], NotebookService | None] = lambda: None,
        api_url_getter: Callable[[], str] = internal_api_url,
    ) -> None:
        self.writer = writer
        self.vault = vault
        self._worker_id = f"worker_{os.getpid()}_{uuid_utils.uuid7().hex[:8]}"
        self._stop_event = asyncio.Event()
        self._ticker_task: asyncio.Task[None] | None = None
        self._running_jobs: set[str] = set()

        self._executors: dict[Subsystem, JobExecutor] = {
            "api_client": ApiClientExecutor(writer=writer),
            "database": DatabaseExecutor(connections_getter),
            "custom_tool": CustomToolExecutor(custom_tools_getter),
            "tunnel": TunnelExecutor(tunnels_getter),
            "loadtest": LoadTestExecutor(loadtest_getter),
            "marimo": MarimoExecutor(notebooks_getter, api_url_getter),
        }

    async def start(self) -> None:
        if self._ticker_task is not None:
            return
        self._stop_event.clear()
        self._ticker_task = asyncio.create_task(self._tick_loop())
        logger.info("Scheduler service started (worker_id=%s)", self._worker_id)

    async def close(self) -> None:
        if self._ticker_task is None:
            return
        self._stop_event.set()
        self._ticker_task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await self._ticker_task
        self._ticker_task = None
        logger.info("Scheduler service stopped")

    def _conn(self):
        return open_connection(get_db_path())

    def _can_read(self, actor: Actor, job: ScheduledJobRow) -> bool:
        if actor.platform_role == "admin":
            return True
        if job.team_id is not None and actor.team_id == job.team_id:
            return True
        return job.created_by == actor.user_id

    def _can_manage(self, actor: Actor, job: ScheduledJobRow) -> bool:
        if actor.platform_role == "admin":
            return True
        if job.created_by == actor.user_id:
            return True
        if job.team_id is not None and actor.team_id == job.team_id:
            return actor.team_role in ("owner", "admin")
        return False

    def _row_to_view(self, job: ScheduledJobRow, actor: Actor) -> ScheduledJobView:
        decrypted_cfg: dict[str, Any] = {}
        try:
            stored = self.vault.open(
                job.config_encrypted,
                SealedConfig,
                table="scheduled_jobs",
                row_id=job.id,
                purpose="config",
                key_version=job.key_version,
            )
            decrypted_cfg = stored.data
        except Exception:
            decrypted_cfg = {}

        return ScheduledJobView(
            id=job.id,
            team_id=job.team_id,
            name=job.name,
            description=job.description,
            subsystem=job.subsystem,
            target_id=job.target_id,
            cron_expression=job.cron_expression,
            timezone=job.timezone,
            one_shot_at=job.one_shot_at,
            enabled=bool(job.enabled),
            catchup_policy=job.catchup_policy,
            concurrency_policy=job.concurrency_policy,
            max_retries=job.max_retries,
            retry_delay_seconds=job.retry_delay_seconds,
            timeout_seconds=job.timeout_seconds,
            last_run_at=job.last_run_at,
            last_run_status=job.last_run_status,
            next_run_at=job.next_run_at,
            created_by=job.created_by,
            created_at=job.created_at,
            updated_at=job.updated_at,
            config=decrypted_cfg,
            can_manage=self._can_manage(actor, job),
        )

    # --- Job Management Operations ---

    @staticmethod
    def _validate_job_config(
        actor: Actor,
        subsystem: Subsystem,
        target_id: str | None,
        config: dict[str, Any],
    ) -> None:
        if subsystem == "marimo":
            has_nb_id = bool(config.get("notebookId") or target_id)
            if (
                config.get("notebookPath") or config.get("outputPath") or not has_nb_id
            ) and actor.platform_role != "admin":
                raise TesterError(
                    "auth.forbidden",
                    "Only platform administrators may specify raw notebook or output paths.",
                    403,
                )
        elif subsystem == "tunnel":
            action = str(config.get("action") or "probe").lower()
            if action == "sweep" and actor.platform_role != "admin":
                raise TesterError(
                    "auth.forbidden",
                    "Only platform administrators may schedule tunnel sweep jobs.",
                    403,
                )
        elif subsystem == "custom_tool":
            code = str(config.get("code") or "")
            if code.strip():
                from server.sandbox.runner import validate_script_ast

                try:
                    validate_script_ast(code)
                except SyntaxError as exc:
                    raise TesterError(
                        "custom_tools.invalid_script",
                        f"Syntax error at line {exc.lineno}: {exc.msg}",
                        400,
                    ) from exc

    async def create_job(
        self, actor: Actor, data: CreateScheduledJobRequest
    ) -> ScheduledJobView:
        name = data.name.strip()
        if not name:
            raise TesterError(
                "scheduler.invalid_name", "Job name cannot be empty.", 400
            )
        if len(name) > 140:
            raise TesterError(
                "scheduler.invalid_name", "Job name cannot exceed 140 characters.", 400
            )
        self._validate_job_config(actor, data.subsystem, data.target_id, data.config)

        now_ms = int(time.time() * 1000)
        next_run = calculate_next_run(
            data.cron_expression, data.one_shot_at, data.timezone, now_ms
        )

        job_id = str(uuid_utils.uuid7())
        encrypted_cfg = self.vault.seal(
            SealedConfig(data=data.config),
            table="scheduled_jobs",
            row_id=job_id,
            purpose="config",
            key_version=KEY_VERSION,
        )

        def _insert(conn: apsw.Connection):
            return insert_scheduled_job(
                conn,
                id=job_id,
                team_id=actor.team_id,
                name=name,
                description=data.description.strip() if data.description else None,
                subsystem=data.subsystem,
                target_id=data.target_id,
                config_encrypted=encrypted_cfg,
                cron_expression=data.cron_expression.strip()
                if data.cron_expression
                else None,
                timezone=data.timezone,
                one_shot_at=data.one_shot_at,
                enabled=1 if data.enabled else 0,
                catchup_policy=data.catchup_policy,
                concurrency_policy=data.concurrency_policy,
                max_retries=data.max_retries,
                retry_delay_seconds=data.retry_delay_seconds,
                timeout_seconds=data.timeout_seconds,
                next_run_at=next_run if data.enabled else None,
                key_version=KEY_VERSION,
                created_by=actor.user_id,
                now_ms=now_ms,
            )

        row = await self.writer.write(_insert)
        return self._row_to_view(row, actor)

    async def get_job(self, actor: Actor, job_id: str) -> ScheduledJobView:
        conn = self._conn()
        try:
            row = get_scheduled_job(conn, job_id)
        finally:
            conn.close()

        if row is None or not self._can_read(actor, row):
            raise TesterError(
                "scheduler.not_found", f"Scheduled job '{job_id}' not found.", 404
            )
        return self._row_to_view(row, actor)

    async def list_jobs(
        self, actor: Actor, subsystem: Subsystem | None = None
    ) -> list[ScheduledJobView]:
        conn = self._conn()
        try:
            rows = list_scheduled_jobs(conn, team_id=actor.team_id, subsystem=subsystem)
        finally:
            conn.close()

        return [self._row_to_view(r, actor) for r in rows if self._can_read(actor, r)]

    async def update_job(
        self, actor: Actor, job_id: str, data: UpdateScheduledJobRequest
    ) -> ScheduledJobView:
        conn = self._conn()
        try:
            current = get_scheduled_job(conn, job_id)
        finally:
            conn.close()

        if current is None or not self._can_read(actor, current):
            raise TesterError(
                "scheduler.not_found", f"Scheduled job '{job_id}' not found.", 404
            )
        if not self._can_manage(actor, current):
            raise TesterError(
                "scheduler.forbidden", "You cannot modify this schedule.", 403
            )

        now_ms = int(time.time() * 1000)
        new_cron = (
            data.cron_expression
            if data.cron_expression is not None
            else current.cron_expression
        )
        new_one_shot = (
            data.one_shot_at if data.one_shot_at is not None else current.one_shot_at
        )
        new_tz = data.timezone if data.timezone is not None else current.timezone
        new_enabled = (
            data.enabled if data.enabled is not None else bool(current.enabled)
        )

        next_run = None
        if new_enabled:
            next_run = calculate_next_run(new_cron, new_one_shot, new_tz, now_ms)

        if data.config is not None or data.target_id is not None:
            effective_cfg = (
                data.config
                if data.config is not None
                else self._decrypt_config(current)
            )
            effective_target = (
                data.target_id if data.target_id is not None else current.target_id
            )
            self._validate_job_config(
                actor, current.subsystem, effective_target, effective_cfg
            )

        encrypted_cfg = None
        if data.config is not None:
            encrypted_cfg = self.vault.seal(
                SealedConfig(data=data.config),
                table="scheduled_jobs",
                row_id=job_id,
                purpose="config",
                key_version=KEY_VERSION,
            )

        rebind_owner = (
            actor.user_id
            if (data.config is not None or data.target_id is not None)
            else None
        )

        def _update(db_conn: apsw.Connection):
            return update_scheduled_job(
                db_conn,
                job_id=job_id,
                name=data.name.strip() if data.name is not None else None,
                description=data.description.strip()
                if data.description is not None
                else None,
                target_id=data.target_id,
                config_encrypted=encrypted_cfg,
                cron_expression=new_cron.strip() if new_cron else None,
                timezone=new_tz,
                one_shot_at=new_one_shot,
                enabled=1 if new_enabled else 0,
                catchup_policy=data.catchup_policy,
                concurrency_policy=data.concurrency_policy,
                max_retries=data.max_retries,
                retry_delay_seconds=data.retry_delay_seconds,
                timeout_seconds=data.timeout_seconds,
                next_run_at=next_run,
                key_version=KEY_VERSION if encrypted_cfg is not None else None,
                created_by=rebind_owner,
                now_ms=now_ms,
            )

        row = await self.writer.write(_update)
        if row is None:
            raise TesterError("scheduler.not_found", "Failed to update job.", 404)
        return self._row_to_view(row, actor)

    async def delete_job(self, actor: Actor, job_id: str) -> bool:
        conn = self._conn()
        try:
            current = get_scheduled_job(conn, job_id)
        finally:
            conn.close()

        if current is None or not self._can_read(actor, current):
            raise TesterError(
                "scheduler.not_found", f"Scheduled job '{job_id}' not found.", 404
            )
        if not self._can_manage(actor, current):
            raise TesterError(
                "scheduler.forbidden", "You cannot delete this schedule.", 403
            )

        return await self.writer.write(
            lambda db_conn: delete_scheduled_job(db_conn, job_id)
        )

    async def toggle_job(
        self, actor: Actor, job_id: str, enabled: bool
    ) -> ScheduledJobView:
        conn = self._conn()
        try:
            current = get_scheduled_job(conn, job_id)
        finally:
            conn.close()

        if current is None or not self._can_read(actor, current):
            raise TesterError(
                "scheduler.not_found", f"Scheduled job '{job_id}' not found.", 404
            )
        if not self._can_manage(actor, current):
            raise TesterError(
                "scheduler.forbidden", "You cannot modify this schedule.", 403
            )

        now_ms = int(time.time() * 1000)
        next_run = None
        if enabled:
            next_run = calculate_next_run(
                current.cron_expression, current.one_shot_at, current.timezone, now_ms
            )

        row = await self.writer.write(
            lambda db_conn: toggle_scheduled_job(
                db_conn, job_id, 1 if enabled else 0, next_run, now_ms
            )
        )
        if row is None:
            raise TesterError("scheduler.not_found", "Failed to toggle job.", 404)
        return self._row_to_view(row, actor)

    async def trigger_job(self, actor: Actor, job_id: str) -> TriggerJobResponse:
        conn = self._conn()
        try:
            current = get_scheduled_job(conn, job_id)
        finally:
            conn.close()

        if current is None or not self._can_read(actor, current):
            raise TesterError(
                "scheduler.not_found", f"Scheduled job '{job_id}' not found.", 404
            )

        run_id = f"run_{uuid_utils.uuid7()}"
        now_ms = int(time.time() * 1000)

        # Dispatch execution in background
        asyncio.create_task(
            self._execute_run(
                current, trigger_type="manual", run_id=run_id, actor=actor
            )
        )

        return TriggerJobResponse(
            run_id=run_id,
            status="pending",
            scheduled_at=now_ms,
        )

    # --- Run History & Logs ---

    async def list_runs(
        self, actor: Actor, job_id: str | None = None, limit: int = 50
    ) -> list[JobRunView]:
        conn = self._conn()
        try:
            if job_id is not None:
                job = get_scheduled_job(conn, job_id)
                if job is None or not self._can_read(actor, job):
                    raise TesterError("scheduler.not_found", "Job not found.", 404)
                runs = list_job_runs(conn, job_id, limit)
            else:
                raw_runs = list_job_runs(conn, None, max(limit * 4, limit))
                job_cache: dict[str, bool] = {}
                runs = []
                for r in raw_runs:
                    allowed = job_cache.get(r.job_id)
                    if allowed is None:
                        parent = get_scheduled_job(conn, r.job_id)
                        allowed = parent is not None and self._can_read(actor, parent)
                        job_cache[r.job_id] = allowed
                    if allowed:
                        runs.append(r)
                        if len(runs) >= limit:
                            break
        finally:
            conn.close()

        return [
            JobRunView(
                id=r.id,
                job_id=r.job_id,
                team_id=r.team_id,
                subsystem=r.subsystem,
                trigger_type=r.trigger_type,
                status=r.status,
                attempt=r.attempt,
                worker_id=r.worker_id,
                scheduled_at=r.scheduled_at,
                started_at=r.started_at,
                finished_at=r.finished_at,
                duration_ms=r.duration_ms,
                exit_code=r.exit_code,
                summary_json=r.summary_json,
                error_message=r.error_message,
                error_stack=r.error_stack,
                created_at=r.created_at,
            )
            for r in runs
        ]

    async def get_run(self, actor: Actor, run_id: str) -> JobRunView:
        conn = self._conn()
        try:
            r = get_job_run(conn, run_id)
            parent = get_scheduled_job(conn, r.job_id) if r is not None else None
        finally:
            conn.close()

        if r is None or parent is None or not self._can_read(actor, parent):
            raise TesterError("scheduler.not_found", f"Run '{run_id}' not found.", 404)
        return JobRunView(
            id=r.id,
            job_id=r.job_id,
            team_id=r.team_id,
            subsystem=r.subsystem,
            trigger_type=r.trigger_type,
            status=r.status,
            attempt=r.attempt,
            worker_id=r.worker_id,
            scheduled_at=r.scheduled_at,
            started_at=r.started_at,
            finished_at=r.finished_at,
            duration_ms=r.duration_ms,
            exit_code=r.exit_code,
            summary_json=r.summary_json,
            error_message=r.error_message,
            error_stack=r.error_stack,
            created_at=r.created_at,
        )

    async def list_logs(
        self, actor: Actor, run_id: str, limit: int = 1000
    ) -> list[JobRunLogView]:
        conn = self._conn()
        try:
            r = get_job_run(conn, run_id)
            parent = get_scheduled_job(conn, r.job_id) if r is not None else None
            if r is None or parent is None or not self._can_read(actor, parent):
                raise TesterError(
                    "scheduler.not_found", f"Run '{run_id}' not found.", 404
                )
            logs = list_run_logs(conn, run_id, limit)
        finally:
            conn.close()

        return [
            JobRunLogView(
                id=log_entry.id,
                run_id=log_entry.run_id,
                seq=log_entry.seq,
                timestamp=log_entry.timestamp,
                level=log_entry.level,
                message=log_entry.message,
            )
            for log_entry in logs
        ]

    def validate_cron(self, data: ValidateCronRequest) -> ValidateCronResponse:
        try:
            now_ms = int(time.time() * 1000)
            runs = preview_next_runs(
                data.cron_expression, data.timezone, count=5, after_ms=now_ms
            )
            explanation = explain_cron(data.cron_expression)
            return ValidateCronResponse(
                valid=True,
                explanation=explanation,
                next_runs=runs,
            )
        except TesterError as exc:
            return ValidateCronResponse(
                valid=False,
                error=exc.message,
            )
        except Exception as exc:
            return ValidateCronResponse(
                valid=False,
                error=str(exc),
            )

    # --- Background Execution & Tick Loop ---

    async def _tick_loop(self) -> None:
        while not self._stop_event.is_set():
            try:
                await self._tick()
            except Exception as exc:
                logger.error("Error in scheduler tick: %s", exc, exc_info=True)
            await asyncio.sleep(1.0)

    async def _tick(self) -> None:
        now_ms = int(time.time() * 1000)

        # 1. Sweep expired worker leases
        await self.writer.write(lambda conn: sweep_zombies(conn, now_ms))

        # 2. Claim overdue jobs
        while True:
            due_job = await self.writer.write(
                lambda conn: acquire_due_job(
                    conn, now_ms, self._worker_id, lease_duration_ms=60000
                )
            )
            if due_job is None:
                break

            # Handle concurrency policy
            if (
                due_job.concurrency_policy == "forbid"
                and due_job.id in self._running_jobs
            ):
                logger.warning(
                    "Job %s is already running and concurrency_policy is 'forbid'. Skipping interval.",
                    due_job.id,
                )
                next_run = calculate_next_run(
                    due_job.cron_expression, None, due_job.timezone, now_ms
                )
                await self.writer.write(
                    lambda conn, job_id=due_job.id, next_run_at=next_run: (
                        update_job_after_run(
                            conn,
                            job_id=job_id,
                            last_run_at=now_ms,
                            last_run_status="misfired",
                            next_run_at=next_run_at,
                            now_ms=now_ms,
                        )
                    )
                )
                continue

            asyncio.create_task(self._execute_run(due_job, trigger_type="cron"))

    async def _execute_run(
        self,
        job: ScheduledJobRow,
        trigger_type: TriggerType,
        run_id: str | None = None,
        actor: Actor | None = None,
    ) -> None:
        self._running_jobs.add(job.id)
        now_ms = int(time.time() * 1000)
        rid = run_id or f"run_{uuid_utils.uuid7()}"

        # Insert pending run
        def _insert_run(conn: apsw.Connection):
            return insert_job_run(
                conn,
                id=rid,
                job_id=job.id,
                team_id=job.team_id,
                subsystem=job.subsystem,
                trigger_type=trigger_type,
                status="running",
                attempt=1,
                worker_id=self._worker_id,
                scheduled_at=now_ms,
                started_at=now_ms,
                now_ms=now_ms,
            )

        await self.writer.write(_insert_run)

        # Unseal config
        cfg: dict[str, Any] = {}
        try:
            stored = self.vault.open(
                job.config_encrypted,
                SealedConfig,
                table="scheduled_jobs",
                row_id=job.id,
                purpose="config",
                key_version=job.key_version,
            )
            cfg = stored.data
        except Exception as exc:
            logger.error("Failed to decrypt config for job %s: %s", job.id, exc)
            cfg = {}

        executor = self._executors.get(job.subsystem)
        start_time = time.perf_counter()

        result: ExecutionResult
        if executor is None:
            result = ExecutionResult(
                success=False,
                exit_code=1,
                error_message=f"No executor registered for subsystem '{job.subsystem}'",
                logs=[("ERROR", f"Unknown subsystem '{job.subsystem}'")],
            )
        else:
            try:
                result = await asyncio.wait_for(
                    executor.execute(job, cfg, actor),
                    timeout=float(job.timeout_seconds),
                )
            except TimeoutError:
                result = ExecutionResult(
                    success=False,
                    exit_code=124,
                    error_message=f"Job timed out after {job.timeout_seconds} seconds.",
                    logs=[
                        ("ERROR", f"Execution timed out after {job.timeout_seconds}s.")
                    ],
                )
            except Exception as exc:
                result = ExecutionResult(
                    success=False,
                    exit_code=1,
                    error_message=str(exc),
                    error_stack=redact_secrets(traceback.format_exc()),
                    logs=[("ERROR", f"Job crashed: {exc}")],
                )

        finished_ms = int(time.time() * 1000)
        duration_ms = int((time.perf_counter() - start_time) * 1000)
        status = "success" if result.success else "failure"

        # Record completion and logs
        def _complete(conn: apsw.Connection):
            update_job_run_completion(
                conn,
                run_id=rid,
                status=status,
                finished_at=finished_ms,
                duration_ms=duration_ms,
                exit_code=result.exit_code,
                summary_json=json.dumps(result.summary) if result.summary else None,
                error_message=result.error_message,
                error_stack=result.error_stack,
            )
            for seq, (lvl, msg) in enumerate(result.logs, start=1):
                insert_run_log(
                    conn,
                    run_id=rid,
                    seq=seq,
                    timestamp=finished_ms,
                    level=lvl,  # type: ignore
                    message=redact_secrets(msg),
                )

            # Advance next_run_at
            next_run = None
            if job.enabled and job.cron_expression:
                next_run = calculate_next_run(
                    job.cron_expression, None, job.timezone, finished_ms
                )

            update_job_after_run(
                conn,
                job_id=job.id,
                last_run_at=now_ms,
                last_run_status=status,
                next_run_at=next_run,
                now_ms=finished_ms,
            )

        await self.writer.write(_complete)
        self._running_jobs.discard(job.id)
