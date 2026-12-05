from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Protocol

from server.auth.actor import Actor
from server.scheduler.repository import ScheduledJobRow


@dataclass
class ExecutionResult:
    success: bool
    exit_code: int = 0
    summary: dict[str, Any] = field(default_factory=dict)
    error_message: str | None = None
    error_stack: str | None = None
    logs: list[tuple[str, str]] = field(default_factory=list)  # (level, message)


class JobExecutor(Protocol):
    async def execute(
        self,
        job: ScheduledJobRow,
        config: dict[str, Any],
        actor: Actor | None = None,
    ) -> ExecutionResult: ...
