from __future__ import annotations

import json
import time
from typing import Any

import apsw
import msgspec

from server.auth.actor import Actor
from server.database.connection import open_connection
from server.database.writer import DatabaseWriter
from server.datasets.schemas import DatasetSpec, DatasetSummary
from server.errors import TesterError
from server.paths import get_db_path


class DatasetService:
    """Private, immutable dataset artifacts with lazy detail retrieval."""

    def __init__(self, writer: DatabaseWriter) -> None:
        self._writer = writer

    @staticmethod
    def _summary_from_row(row: tuple[Any, ...]) -> DatasetSummary:
        return msgspec.convert(json.loads(row[0]), type=DatasetSummary)

    def list_datasets(self, actor: Actor) -> list[DatasetSummary]:
        conn = open_connection(get_db_path())
        try:
            cur = conn.execute(
                "SELECT summary_json FROM generated_datasets "
                "WHERE owner_user_id = ? ORDER BY produced_at DESC, id",
                (actor.user_id,),
            )
            return [self._summary_from_row(row) for row in cur]
        finally:
            conn.close()

    def get_dataset(self, actor: Actor, dataset_id: str) -> DatasetSpec:
        conn = open_connection(get_db_path())
        try:
            row = conn.execute(
                "SELECT dataset_json FROM generated_datasets "
                "WHERE owner_user_id = ? AND id = ?",
                (actor.user_id, dataset_id),
            ).fetchone()
            if row is None:
                raise TesterError("dataset.not_found", "Dataset not found.", 404)
            return msgspec.convert(json.loads(row[0]), type=DatasetSpec)
        finally:
            conn.close()

    async def upsert_dataset(
        self, actor: Actor, dataset: DatasetSpec
    ) -> DatasetSummary:
        if not dataset.id.strip() or not dataset.name.strip():
            raise TesterError(
                "dataset.invalid", "Dataset id and name are required.", 400
            )
        if dataset.row_count < 0 or dataset.size_bytes < 0:
            raise TesterError(
                "dataset.invalid", "Dataset size and row count cannot be negative.", 400
            )
        summary = DatasetSummary(
            id=dataset.id,
            name=dataset.name,
            description=dataset.description,
            source_kind=dataset.source_kind,
            source_run_id=dataset.source_run_id,
            source_link=dataset.source_link,
            status=dataset.status,
            produced_at=dataset.produced_at,
            produced_by=dataset.produced_by,
            environment=dataset.environment,
            row_count=dataset.row_count,
            column_count=len(dataset.columns),
            size_bytes=dataset.size_bytes,
            is_snapshot=dataset.is_snapshot,
        )
        summary_json = json.dumps(
            msgspec.to_builtins(summary),
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
        )
        dataset_json = json.dumps(
            msgspec.to_builtins(dataset),
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
        )
        now_ms = int(time.time() * 1000)

        def _write(conn: apsw.Connection) -> DatasetSummary:
            existing = conn.execute(
                "SELECT dataset_json, summary_json FROM generated_datasets "
                "WHERE owner_user_id = ? AND id = ?",
                (actor.user_id, dataset.id),
            ).fetchone()
            if existing is not None:
                if existing[0] != dataset_json:
                    raise TesterError(
                        "dataset.immutable",
                        "A dataset with this id already exists with different content.",
                        409,
                    )
                return self._summary_from_row((existing[1],))

            conn.execute(
                """
                INSERT INTO generated_datasets (
                    owner_user_id, id, produced_at, summary_json, dataset_json, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    actor.user_id,
                    dataset.id,
                    dataset.produced_at,
                    summary_json,
                    dataset_json,
                    now_ms,
                    now_ms,
                ),
            )
            return summary

        return await self._writer.execute_write(_write)

    async def delete_dataset(self, actor: Actor, dataset_id: str) -> None:
        def _write(conn: apsw.Connection) -> None:
            conn.execute(
                "DELETE FROM generated_datasets WHERE owner_user_id = ? AND id = ?",
                (actor.user_id, dataset_id),
            )

        await self._writer.execute_write(_write)
