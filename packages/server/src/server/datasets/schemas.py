from typing import Any, Literal

import msgspec

DatasetSourceKind = Literal[
    "k6-loadtest",
    "api-studio",
    "playwright-e2e",
    "sql-generator",
    "synthetic-seed",
]
DatasetStatus = Literal["completed", "truncated", "failed", "running"]


class DatasetSummary(msgspec.Struct, kw_only=True):
    id: str
    name: str
    description: str = ""
    source_kind: DatasetSourceKind
    source_run_id: str
    source_link: str | None = None
    status: DatasetStatus
    produced_at: str
    produced_by: str
    environment: str
    row_count: int
    column_count: int
    size_bytes: int
    is_snapshot: bool = False


class DatasetSpec(DatasetSummary, kw_only=True):
    columns: list[dict[str, Any]] = msgspec.field(default_factory=list)
    rows: list[dict[str, Any]] = msgspec.field(default_factory=list)
