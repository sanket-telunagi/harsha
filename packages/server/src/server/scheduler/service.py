from __future__ import annotations

import asyncio
import contextlib
import hmac
import json
import logging
import os
import secrets
import time
import traceback
from collections.abc import Callable
from typing import TYPE_CHECKING, Any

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
    JobRunRow,
    ScheduledJobRow,
    acquire_due_job,
    clear_job_webhook_token,
    delete_scheduled_job,
    get_job_run,
    get_scheduled_job,
    insert_job_run,
    insert_run_log,
    insert_scheduled_job,
    list_job_runs,
    list_run_logs,
    list_scheduled_jobs,
    renew_job_lease,
    set_job_webhook_token,
    sweep_zombies,
    toggle_scheduled_job,
    update_job_after_run,
    update_job_run_completion,
    update_job_run_started,
    update_scheduled_job,
)
from server.scheduler.sanitizer import redact_secrets
from server.scheduler.schemas import (
    CreateScheduledJobRequest,
    JobRunLogView,
    JobRunView,
    RunStatus,
    ScheduledJobView,
    Subsystem,
    TriggerJobResponse,
    TriggerType,
    UpdateScheduledJobRequest,
    ValidateCronRequest,
    ValidateCronResponse,
    WebhookTokenResponse,
)
from server.security.tokens import hash_token
from server.tunnels.service import TunnelService
from server.tunnels.vault import KEY_VERSION, TunnelVault

if TYPE_CHECKING:
    from server.api_client.service import ApiClientService
    from server.proxy.service import ProxyService

logger = logging.getLogger(__name__)

_TERMINAL_RUN_STATUSES: frozenset[RunStatus] = frozenset(
    {"success", "failure", "timeout", "cancelled", "misfired"}
)


class SealedConfig(msgspec.Struct, frozen=True, kw_only=True):
    data: dict[str, Any]


def _run_row_to_view(r: JobRunRow) -> JobRunView:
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
        api_client_getter: Callable[[], ApiClientService | None] = lambda: None,
        proxy_getter: Callable[[], ProxyService | None] = lambda: None,
        api_url_getter: Callable[[], str] = internal_api_url,
    ) -> None:
        self.writer = writer
        self.vault = vault
        self._worker_id = f"worker_{os.getpid()}_{uuid_utils.uuid7().hex[:8]}"
        self._stop_event = asyncio.Event()
        self._ticker_task: asyncio.Task[None] | None = None
        self._run_tasks: dict[str, asyncio.Task[None]] = {}
        self._job_runs_active: dict[str, set[str]] = {}

        self._executors: dict[Subsystem, JobExecutor] = {
            "api_client": ApiClientExecutor(
                writer=writer,
                api_client_getter=api_client_getter,
                proxy_getter=proxy_getter,
            ),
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
        if self._ticker_task is not None:
            self._stop_event.set()
            self._ticker_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._ticker_task
            self._ticker_task = None

        active_tasks = list(set(self._run_tasks.values()))
        for task in active_tasks:
            task.cancel()
        if active_tasks:
            await asyncio.gather(*active_tasks, return_exceptions=True)
        self._run_tasks.clear()
        self._job_runs_active.clear()
        logger.info("Scheduler service stopped")

    def _conn(self):
        return open_connection(get_db_path())

    def _is_job_running(self, job_id: str) -> bool:
        return bool(self._job_runs_active.get(job_id))

    def _register_run_task(
        self, job_id: str, run_id: str, task: asyncio.Task[None]
    ) -> None:
        self._run_tasks[run_id] = task
        self._job_runs_active.setdefault(job_id, set()).add(run_id)

    def _unregister_run_ids(self, job_id: str, run_ids: list[str]) -> bool:
        """Remove tracked run_ids for a job execution. Returns True when no runs remain active."""
        active = self._job_runs_active.get(job_id)
        for rid in run_ids:
            self._run_tasks.pop(rid, None)
            if active is not None:
                active.discard(rid)
        if active is not None and not active:
            self._job_runs_active.pop(job_id, None)
            return True
        return active is None

    async def _cancel_active_runs_for_job(self, job_id: str) -> None:
        run_ids = list(self._job_runs_active.get(job_id, ()))
        tasks = list({self._run_tasks[rid] for rid in run_ids if rid in self._run_tasks})
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)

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

    def _decrypt_config(self, job: ScheduledJobRow) -> dict[str, Any]:
        try:
            stored = self.vault.open(
                job.config_encrypted,
                SealedConfig,
                table="scheduled_jobs",
                row_id=job.id,
                purpose="config",
                key_version=job.key_version,
            )
            return stored.data
        except Exception as exc:
            logger.error("Failed to decrypt config for job %s: %s", job.id, exc)
            return {}

    def _row_to_view(self, job: ScheduledJobRow, actor: Actor) -> ScheduledJobView:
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
            config=self._decrypt_config(job),
            can_manage=self._can_manage(actor, job),
            webhook_enabled=bool(job.webhook_enabled),
        )

    # --- Job Management Operations ---

    @staticmethod
    def _validate_policies(
        *,
        max_retries: int,
        retry_delay_seconds: int,
        timeout_seconds: int,
    ) -> None:
        if max_retries < 0 or max_retries > 10:
            raise TesterError(
                "scheduler.invalid_policy",
                "maxRetries must be between 0 and 10.",
                400,
                {"maxRetries": "Must be between 0 and 10."},
            )
        if retry_delay_seconds < 1:
            raise TesterError(
                "scheduler.invalid_policy",
                "retryDelaySeconds must be at least 1.",
                400,
                {"retryDelaySeconds": "Must be at least 1."},
            )
        if timeout_seconds < 1 or timeout_seconds > 86400:
            raise TesterError(
                "scheduler.invalid_policy",
                "timeoutSeconds must be between 1 and 86400.",
                400,
                {"timeoutSeconds": "Must be between 1 and 86400."},
            )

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
        self._validate_policies(
            max_retries=data.max_retries,
            retry_delay_seconds=data.retry_delay_seconds,
            timeout_seconds=data.timeout_seconds,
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

        if data.name is not None:
            stripped_name = data.name.strip()
            if not stripped_name:
                raise TesterError(
                    "scheduler.invalid_name", "Job name cannot be empty.", 400
                )
            if len(stripped_name) > 140:
                raise TesterError(
                    "scheduler.invalid_name",
                    "Job name cannot exceed 140 characters.",
                    400,
                )

        effective_retries = (
            data.max_retries if data.max_retries is not None else current.max_retries
        )
        effective_delay = (
            data.retry_delay_seconds
            if data.retry_delay_seconds is not None
            else current.retry_delay_seconds
        )
        effective_timeout = (
            data.timeout_seconds
            if data.timeout_seconds is not None
            else current.timeout_seconds
        )
        self._validate_policies(
            max_retries=effective_retries,
            retry_delay_seconds=effective_delay,
            timeout_seconds=effective_timeout,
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
                clear_next_run=not new_enabled,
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

        await self._cancel_active_runs_for_job(job_id)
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

    # --- Webhook Trigger Management ---

    async def rotate_webhook_token(
        self, actor: Actor, job_id: str
    ) -> WebhookTokenResponse:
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
                "scheduler.forbidden", "You cannot manage webhooks for this job.", 403
            )

        raw_token = "tst_wh_" + secrets.token_urlsafe(32)
        token_hash = hash_token(raw_token)
        now_ms = int(time.time() * 1000)

        row = await self.writer.write(
            lambda db_conn: set_job_webhook_token(db_conn, job_id, token_hash, now_ms)
        )
        if row is None:
            raise TesterError("scheduler.not_found", "Scheduled job not found.", 404)

        return WebhookTokenResponse(
            webhook_token=raw_token,
            webhook_enabled=True,
            webhook_path=f"/api/schedules/{job_id}/webhook",
        )

    async def disable_webhook(self, actor: Actor, job_id: str) -> None:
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
                "scheduler.forbidden", "You cannot manage webhooks for this job.", 403
            )

        now_ms = int(time.time() * 1000)
        await self.writer.write(
            lambda db_conn: clear_job_webhook_token(db_conn, job_id, now_ms)
        )

    async def trigger_webhook(
        self, job_id: str, presented_token: str | None
    ) -> TriggerJobResponse:
        if not presented_token or not presented_token.strip():
            raise TesterError("auth.invalid_credentials", "Invalid webhook token.", 401)

        conn = self._conn()
        try:
            current = get_scheduled_job(conn, job_id)
        finally:
            conn.close()

        presented_hash = hash_token(presented_token.strip())
        if (
            current is None
            or not current.webhook_enabled
            or not current.webhook_token_hash
            or not hmac.compare_digest(current.webhook_token_hash, presented_hash)
        ):
            raise TesterError("auth.invalid_credentials", "Invalid webhook token.", 401)

        if not current.enabled:
            raise TesterError(
                "scheduler.disabled", "Schedule is disabled.", 409
            )

        return await self._dispatch_run(
            current, trigger_type="webhook", actor=None
        )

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

        return await self._dispatch_run(
            current, trigger_type="manual", actor=actor
        )

    async def _dispatch_run(
        self,
        job: ScheduledJobRow,
        *,
        trigger_type: TriggerType,
        actor: Actor | None,
    ) -> TriggerJobResponse:
        if job.concurrency_policy == "forbid" and self._is_job_running(job.id):
            raise TesterError(
                "scheduler.already_running",
                "This job already has an active run and concurrency_policy is 'forbid'.",
                409,
            )
        if job.concurrency_policy == "replace" and self._is_job_running(job.id):
            await self._cancel_active_runs_for_job(job.id)

        run_id = f"run_{uuid_utils.uuid7()}"
        now_ms = int(time.time() * 1000)

        # Persist pending row synchronously so immediate GET/cancel never 404.
        def _insert_pending(conn: apsw.Connection):
            return insert_job_run(
                conn,
                id=run_id,
                job_id=job.id,
                team_id=job.team_id,
                subsystem=job.subsystem,
                trigger_type=trigger_type,
                status="pending",
                attempt=1,
                worker_id=self._worker_id,
                scheduled_at=now_ms,
                started_at=None,
                now_ms=now_ms,
            )

        await self.writer.write(_insert_pending)

        task = asyncio.create_task(
            self._execute_run(
                job,
                trigger_type=trigger_type,
                initial_run_id=run_id,
                actor=actor,
                initial_row_exists=True,
            )
        )
        self._register_run_task(job.id, run_id, task)

        return TriggerJobResponse(
            run_id=run_id,
            status="pending",
            scheduled_at=now_ms,
        )

    # --- Run Cancellation ---

    async def cancel_run(self, actor: Actor, run_id: str) -> JobRunView:
        conn = self._conn()
        try:
            run = get_job_run(conn, run_id)
            parent = get_scheduled_job(conn, run.job_id) if run is not None else None
        finally:
            conn.close()

        if run is None or parent is None or not self._can_read(actor, parent):
            raise TesterError("scheduler.not_found", f"Run '{run_id}' not found.", 404)
        if not self._can_manage(actor, parent):
            raise TesterError(
                "scheduler.forbidden", "You cannot cancel runs for this schedule.", 403
            )

        task = self._run_tasks.get(run_id)
        if task is not None and not task.done():
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await task
            conn = self._conn()
            try:
                updated = get_job_run(conn, run_id)
            finally:
                conn.close()
            if updated is None:
                raise TesterError(
                    "scheduler.not_found", f"Run '{run_id}' not found.", 404
                )
            return _run_row_to_view(updated)

        if run.status in _TERMINAL_RUN_STATUSES:
            raise TesterError(
                "scheduler.run_not_cancellable",
                f"Run '{run_id}' already finished with status '{run.status}'.",
                409,
            )

        # Orphaned pending/running row (e.g., process restart): mark cancelled directly.
        now_ms = int(time.time() * 1000)
        duration_ms = max(0, now_ms - run.started_at) if run.started_at else 0

        def _mark_cancelled(db_conn: apsw.Connection):
            changed = update_job_run_completion(
                db_conn,
                run_id=run_id,
                status="cancelled",
                finished_at=now_ms,
                duration_ms=duration_ms,
                exit_code=130,
                summary_json=None,
                error_message="Run cancelled.",
                error_stack=None,
            )
            if changed:
                existing_logs = list_run_logs(db_conn, run_id, 1000)
                insert_run_log(
                    db_conn,
                    run_id=run_id,
                    seq=len(existing_logs) + 1,
                    timestamp=now_ms,
                    level="WARN",
                    message="Run cancelled.",
                )
                latest_job = get_scheduled_job(db_conn, run.job_id)
                update_job_after_run(
                    db_conn,
                    job_id=run.job_id,
                    last_run_at=run.started_at or run.scheduled_at,
                    last_run_status="cancelled",
                    next_run_at=latest_job.next_run_at if latest_job else None,
                    release_lock=not self._is_job_running(run.job_id),
                    now_ms=now_ms,
                )
            return get_job_run(db_conn, run_id)

        updated = await self.writer.write(_mark_cancelled)
        if updated is None:
            raise TesterError("scheduler.not_found", f"Run '{run_id}' not found.", 404)
        return _run_row_to_view(updated)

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

        return [_run_row_to_view(r) for r in runs]

    async def get_run(self, actor: Actor, run_id: str) -> JobRunView:
        conn = self._conn()
        try:
            r = get_job_run(conn, run_id)
            parent = get_scheduled_job(conn, r.job_id) if r is not None else None
        finally:
            conn.close()

        if r is None or parent is None or not self._can_read(actor, parent):
            raise TesterError("scheduler.not_found", f"Run '{run_id}' not found.", 404)
        return _run_row_to_view(r)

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
                and self._is_job_running(due_job.id)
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
                            release_lock=False,
                            now_ms=now_ms,
                        )
                    )
                )
                continue

            if (
                due_job.concurrency_policy == "replace"
                and self._is_job_running(due_job.id)
            ):
                await self._cancel_active_runs_for_job(due_job.id)

            lease_ms = max(60_000, (due_job.timeout_seconds + 60) * 1000)
            await self.writer.write(
                lambda conn, jid=due_job.id, until=now_ms + lease_ms: renew_job_lease(
                    conn, jid, self._worker_id, until
                )
            )

            run_id = f"run_{uuid_utils.uuid7()}"
            task = asyncio.create_task(
                self._execute_run(
                    due_job,
                    trigger_type="cron",
                    initial_run_id=run_id,
                    actor=None,
                    initial_row_exists=False,
                )
            )
            self._register_run_task(due_job.id, run_id, task)

    async def _execute_run(
        self,
        job: ScheduledJobRow,
        trigger_type: TriggerType,
        initial_run_id: str | None = None,
        actor: Actor | None = None,
        initial_row_exists: bool = False,
    ) -> None:
        task = asyncio.current_task()
        tracked_run_ids: list[str] = []
        rid_first = initial_run_id or f"run_{uuid_utils.uuid7()}"
        tracked_run_ids.append(rid_first)
        if task is not None and rid_first not in self._run_tasks:
            self._register_run_task(job.id, rid_first, task)

        cfg = self._decrypt_config(job)
        executor = self._executors.get(job.subsystem)
        max_attempts = 1 + max(0, job.max_retries)
        final_status: RunStatus = "failure"
        last_started_ms = int(time.time() * 1000)
        current_rid: str | None = None
        current_attempt_done = False
        attempt_start_perf = time.perf_counter()
        attempt_logs: list[tuple[str, str]] = []

        try:
            for attempt in range(1, max_attempts + 1):
                attempt_started_ms = int(time.time() * 1000)
                last_started_ms = attempt_started_ms
                attempt_start_perf = time.perf_counter()
                attempt_logs = []
                current_attempt_done = False

                if attempt == 1:
                    current_rid = rid_first
                    if initial_row_exists:
                        started = await self.writer.write(
                            lambda conn, r=current_rid, ts=attempt_started_ms: (
                                update_job_run_started(
                                    conn,
                                    run_id=r,
                                    worker_id=self._worker_id,
                                    started_at=ts,
                                )
                            )
                        )
                        if not started:
                            final_status = "cancelled"
                            current_attempt_done = True
                            return
                    else:

                        def _insert_first(
                            conn: apsw.Connection,
                            r: str = current_rid,
                            ts: int = attempt_started_ms,
                        ):
                            return insert_job_run(
                                conn,
                                id=r,
                                job_id=job.id,
                                team_id=job.team_id,
                                subsystem=job.subsystem,
                                trigger_type=trigger_type,
                                status="running",
                                attempt=1,
                                worker_id=self._worker_id,
                                scheduled_at=ts,
                                started_at=ts,
                                now_ms=ts,
                            )

                        await self.writer.write(_insert_first)
                else:
                    current_rid = f"run_{uuid_utils.uuid7()}"
                    tracked_run_ids.append(current_rid)
                    if task is not None:
                        self._register_run_task(job.id, current_rid, task)
                    lease_ms = max(60_000, (job.timeout_seconds + 60) * 1000)

                    def _insert_retry(
                        conn: apsw.Connection,
                        r: str = current_rid,
                        att: int = attempt,
                        ts: int = attempt_started_ms,
                        until: int = attempt_started_ms + lease_ms,
                    ):
                        if trigger_type == "cron":
                            renew_job_lease(conn, job.id, self._worker_id, until)
                        return insert_job_run(
                            conn,
                            id=r,
                            job_id=job.id,
                            team_id=job.team_id,
                            subsystem=job.subsystem,
                            trigger_type="retry",
                            status="running",
                            attempt=att,
                            worker_id=self._worker_id,
                            scheduled_at=ts,
                            started_at=ts,
                            now_ms=ts,
                        )

                    await self.writer.write(_insert_retry)

                attempt_status: RunStatus
                result: ExecutionResult
                if executor is None:
                    result = ExecutionResult(
                        success=False,
                        exit_code=1,
                        error_message=f"No executor registered for subsystem '{job.subsystem}'",
                        logs=[("ERROR", f"Unknown subsystem '{job.subsystem}'")],
                    )
                    attempt_status = "failure"
                else:
                    try:
                        result = await asyncio.wait_for(
                            executor.execute(job, cfg, actor),
                            timeout=float(job.timeout_seconds),
                        )
                        attempt_status = "success" if result.success else "failure"
                    except TimeoutError:
                        result = ExecutionResult(
                            success=False,
                            exit_code=124,
                            error_message=f"Job timed out after {job.timeout_seconds} seconds.",
                            logs=[
                                (
                                    "ERROR",
                                    f"Execution timed out after {job.timeout_seconds}s.",
                                )
                            ],
                        )
                        attempt_status = "timeout"
                    except Exception as exc:
                        result = ExecutionResult(
                            success=False,
                            exit_code=1,
                            error_message=str(exc),
                            error_stack=traceback.format_exc(),
                            logs=[("ERROR", f"Job crashed: {exc}")],
                        )
                        attempt_status = "failure"

                attempt_logs = list(result.logs)
                will_retry = attempt_status != "success" and attempt < max_attempts
                if will_retry:
                    attempt_logs.append(
                        (
                            "INFO",
                            f"Attempt {attempt}/{max_attempts} ended with status '{attempt_status}'. "
                            f"Retrying in {job.retry_delay_seconds}s.",
                        )
                    )

                finished_ms = int(time.time() * 1000)
                duration_ms = int((time.perf_counter() - attempt_start_perf) * 1000)
                safe_error = (
                    redact_secrets(result.error_message)
                    if result.error_message is not None
                    else None
                )
                safe_stack = (
                    redact_secrets(result.error_stack)
                    if result.error_stack is not None
                    else None
                )

                def _complete_attempt(
                    conn: apsw.Connection,
                    r: str = current_rid,
                    st: RunStatus = attempt_status,
                    fin: int = finished_ms,
                    dur: int = duration_ms,
                    ec: int | None = result.exit_code,
                    summ: dict[str, Any] = result.summary,
                    err: str | None = safe_error,
                    stk: str | None = safe_stack,
                    logs_snapshot: list[tuple[str, str]] = attempt_logs,
                ):
                    update_job_run_completion(
                        conn,
                        run_id=r,
                        status=st,
                        finished_at=fin,
                        duration_ms=dur,
                        exit_code=ec,
                        summary_json=json.dumps(summ) if summ else None,
                        error_message=err,
                        error_stack=stk,
                    )
                    for seq, (lvl, msg) in enumerate(logs_snapshot, start=1):
                        insert_run_log(
                            conn,
                            run_id=r,
                            seq=seq,
                            timestamp=fin,
                            level=lvl,  # type: ignore[arg-type]
                            message=redact_secrets(msg),
                        )

                await self.writer.write(_complete_attempt)
                current_attempt_done = True
                final_status = attempt_status

                if not will_retry:
                    break

                await asyncio.sleep(float(job.retry_delay_seconds))
        except asyncio.CancelledError:
            final_status = "cancelled"
            if current_rid is not None and not current_attempt_done:
                cancel_ms = int(time.time() * 1000)
                cancel_dur = int((time.perf_counter() - attempt_start_perf) * 1000)
                cancel_logs = [*attempt_logs, ("WARN", "Run cancelled.")]

                def _cancel_attempt(
                    conn: apsw.Connection,
                    r: str = current_rid,
                    ts: int = cancel_ms,
                    dur: int = cancel_dur,
                    logs_snapshot: list[tuple[str, str]] = cancel_logs,
                ):
                    changed = update_job_run_completion(
                        conn,
                        run_id=r,
                        status="cancelled",
                        finished_at=ts,
                        duration_ms=dur,
                        exit_code=130,
                        summary_json=None,
                        error_message="Run cancelled.",
                        error_stack=None,
                    )
                    if changed:
                        for seq, (lvl, msg) in enumerate(logs_snapshot, start=1):
                            insert_run_log(
                                conn,
                                run_id=r,
                                seq=seq,
                                timestamp=ts,
                                level=lvl,  # type: ignore[arg-type]
                                message=redact_secrets(msg),
                            )

                with contextlib.suppress(Exception):
                    await asyncio.shield(self.writer.write(_cancel_attempt))
            raise
        finally:
            release_lock = self._unregister_run_ids(job.id, tracked_run_ids)
            finished_ms = int(time.time() * 1000)

            def _finalize_job(conn: apsw.Connection):
                latest = get_scheduled_job(conn, job.id)
                if latest is None:
                    return
                if trigger_type == "cron":
                    next_run = (
                        calculate_next_run(
                            latest.cron_expression, None, latest.timezone, finished_ms
                        )
                        if latest.enabled and latest.cron_expression
                        else None
                    )
                else:
                    next_run = latest.next_run_at
                update_job_after_run(
                    conn,
                    job_id=job.id,
                    last_run_at=last_started_ms,
                    last_run_status=final_status,
                    next_run_at=next_run,
                    release_lock=release_lock,
                    now_ms=finished_ms,
                )

            with contextlib.suppress(Exception):
                await asyncio.shield(self.writer.write(_finalize_job))
