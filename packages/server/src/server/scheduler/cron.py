from __future__ import annotations

import datetime
import time
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from croniter import croniter

from server.errors import TesterError


def get_tz(timezone_name: str) -> ZoneInfo:
    try:
        return ZoneInfo(timezone_name)
    except (ZoneInfoNotFoundError, Exception) as exc:
        raise TesterError(
            "scheduler.invalid_timezone",
            f"Invalid IANA timezone: '{timezone_name}'. Use a valid identifier like 'UTC' or 'America/New_York'.",
            400,
            {"timezone": timezone_name},
        ) from exc


def calculate_next_run(
    cron_expr: str | None,
    one_shot_at: int | None,
    timezone_name: str,
    after_ms: int | None = None,
) -> int | None:
    now_ms = int(time.time() * 1000) if after_ms is None else after_ms

    if one_shot_at is not None:
        return one_shot_at if one_shot_at > now_ms else None

    if not cron_expr or not cron_expr.strip():
        return None

    tz = get_tz(timezone_name)
    start_dt = datetime.datetime.fromtimestamp(now_ms / 1000.0, tz=tz)

    try:
        itr = croniter(cron_expr.strip(), start_dt)
        next_dt: datetime.datetime = itr.get_next(datetime.datetime)
        return int(next_dt.timestamp() * 1000)
    except Exception as exc:
        raise TesterError(
            "scheduler.invalid_cron",
            f"Invalid cron expression '{cron_expr}': {exc}",
            400,
            {"cronExpression": cron_expr},
        ) from exc


def preview_next_runs(
    cron_expr: str,
    timezone_name: str,
    count: int = 5,
    after_ms: int | None = None,
) -> list[int]:
    if not cron_expr or not cron_expr.strip():
        return []

    tz = get_tz(timezone_name)
    now_ms = int(time.time() * 1000) if after_ms is None else after_ms
    start_dt = datetime.datetime.fromtimestamp(now_ms / 1000.0, tz=tz)

    try:
        itr = croniter(cron_expr.strip(), start_dt)
        runs: list[int] = []
        for _ in range(count):
            next_dt: datetime.datetime = itr.get_next(datetime.datetime)
            runs.append(int(next_dt.timestamp() * 1000))
        return runs
    except Exception as exc:
        raise TesterError(
            "scheduler.invalid_cron",
            f"Invalid cron expression '{cron_expr}': {exc}",
            400,
            {"cronExpression": cron_expr},
        ) from exc


def explain_cron(cron_expr: str) -> str:
    expr = cron_expr.strip()
    presets: dict[str, str] = {
        "* * * * *": "Every minute",
        "*/2 * * * *": "Every 2 minutes",
        "*/5 * * * *": "Every 5 minutes",
        "*/10 * * * *": "Every 10 minutes",
        "*/15 * * * *": "Every 15 minutes",
        "*/30 * * * *": "Every 30 minutes",
        "0 * * * *": "Every hour, at minute 0",
        "0 */2 * * *": "Every 2 hours, at minute 0",
        "0 */6 * * *": "Every 6 hours, at minute 0",
        "0 0 * * *": "Every day at midnight (00:00)",
        "0 1 * * *": "Every day at 01:00 AM",
        "0 2 * * *": "Every day at 02:00 AM",
        "0 9 * * 1-5": "At 09:00 AM, Monday through Friday",
        "0 0 * * 0": "Every Sunday at midnight (00:00)",
        "0 0 * * 1": "Every Monday at midnight (00:00)",
        "0 0 1 * *": "First day of every month at midnight (00:00)",
    }
    if expr in presets:
        return presets[expr]

    parts = expr.split()
    if len(parts) == 5:
        minute, hour, dom, month, dow = parts
        desc_parts: list[str] = []
        if minute == "*" and hour == "*":
            desc_parts.append("Every minute")
        elif minute.startswith("*/"):
            desc_parts.append(f"Every {minute[2:]} minutes")
        else:
            desc_parts.append(f"At minute {minute}")

        if hour != "*":
            desc_parts.append(f"past hour {hour}")

        if dom != "*":
            desc_parts.append(f"on day {dom} of month")

        if dow != "*":
            desc_parts.append(f"on weekday {dow}")

        return ", ".join(desc_parts)

    return f"Cron schedule: {expr}"
