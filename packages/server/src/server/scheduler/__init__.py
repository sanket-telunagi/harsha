"""Scheduler subsystem providing 3-tier job scheduling, cron parsing, and multi-subsystem execution:

- schemas: pure msgspec structs (ScheduledJobView, JobRunView, etc.)
- repository: SQLite persistence for jobs, runs, and execution logs
- service: SchedulerService background loop, execution dispatch, triggers
- routes: Litestar HTTP controller route handlers
"""

from server.scheduler.repository import (
    JobAlertRow,
    JobRunLogRow,
    JobRunRow,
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
)
from server.scheduler.routes import scheduler_handlers
from server.scheduler.schemas import (
    CreateScheduledJobRequest,
    JobRunLogView,
    JobRunView,
    ScheduledJobView,
    Subsystem,
    TriggerJobResponse,
    UpdateScheduledJobRequest,
    ValidateCronRequest,
    ValidateCronResponse,
)
from server.scheduler.service import SchedulerService

__all__ = [
    "CreateScheduledJobRequest",
    "JobAlertRow",
    "JobRunLogRow",
    "JobRunLogView",
    "JobRunRow",
    "JobRunView",
    "ScheduledJobRow",
    "ScheduledJobView",
    "SchedulerService",
    "Subsystem",
    "TriggerJobResponse",
    "UpdateScheduledJobRequest",
    "ValidateCronRequest",
    "ValidateCronResponse",
    "acquire_due_job",
    "delete_scheduled_job",
    "get_job_run",
    "get_scheduled_job",
    "insert_job_run",
    "insert_run_log",
    "insert_scheduled_job",
    "list_job_runs",
    "list_run_logs",
    "list_scheduled_jobs",
    "scheduler_handlers",
]
