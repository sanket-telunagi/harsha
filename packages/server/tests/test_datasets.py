import json
from pathlib import Path

import pytest

from server.auth.actor import Actor
from server.database.connection import open_connection
from server.database.migrate import run_migrations
from server.database.writer import DatabaseWriter
from server.datasets.schemas import DatasetSpec
from server.datasets.service import DatasetService
from server.errors import TesterError as AppError

OWNER = Actor(
    user_id="dataset_owner",
    email="owner@example.com",
    full_name="Owner",
    platform_role="member",
    team_id=None,
    team_role=None,
    scopes=frozenset({"*"}),
    credential="session",
    credential_id="owner_session",
)
OTHER_USER = Actor(
    user_id="dataset_other",
    email="other@example.com",
    full_name="Other",
    platform_role="member",
    team_id=None,
    team_role=None,
    scopes=frozenset({"*"}),
    credential="session",
    credential_id="other_session",
)


@pytest.fixture
def temp_db(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    db_file = tmp_path / "datasets_test.db"
    monkeypatch.setenv("TESTER_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("TESTER_DB_PATH", str(db_file))
    conn = open_connection(db_file)
    try:
        run_migrations(conn)
        conn.execute(
            "INSERT INTO users (id, email, full_name, platform_role, status, created_at, updated_at) "
            "VALUES (?, ?, ?, 'member', 'active', 1, 1)",
            (OWNER.user_id, OWNER.email, OWNER.full_name),
        )
    finally:
        conn.close()
    return db_file


def _dataset(name: str = "run-output") -> DatasetSpec:
    return DatasetSpec(
        id="dataset-1",
        name=name,
        description="A captured run artifact",
        source_kind="api-studio",
        source_run_id="run-1",
        source_link=None,
        status="completed",
        produced_at="2025-01-01T00:00:00Z",
        produced_by="user",
        environment="test",
        row_count=1,
        column_count=1,
        size_bytes=32,
        columns=[{"id": "name", "name": "Name", "type": "text"}],
        rows=[
            {
                "id": "row-1",
                "cells": {"name": "value"},
                "createdAt": "2025-01-01T00:00:00Z",
                "updatedAt": "2025-01-01T00:00:00Z",
            }
        ],
    )


@pytest.mark.anyio
async def test_dataset_upsert_is_idempotent_and_details_are_lazy(temp_db: Path) -> None:
    writer = DatabaseWriter(temp_db)
    await writer.start()
    try:
        service = DatasetService(writer)
        dataset = _dataset()
        summary = await service.upsert_dataset(OWNER, dataset)

        assert service.list_datasets(OWNER) == [summary]
        assert not hasattr(summary, "rows")
        loaded = service.get_dataset(OWNER, dataset.id)
        assert loaded.rows == dataset.rows
        assert await service.upsert_dataset(OWNER, dataset) == summary

        with pytest.raises(AppError, match="different content"):
            await service.upsert_dataset(OWNER, _dataset("changed"))
    finally:
        await writer.stop()


@pytest.mark.anyio
async def test_datasets_are_private_to_the_owner_and_legacy_payload_is_preserved(
    temp_db: Path,
) -> None:
    writer = DatabaseWriter(temp_db)
    await writer.start()
    try:
        service = DatasetService(writer)
        dataset = _dataset()
        await service.upsert_dataset(OWNER, dataset)

        assert service.list_datasets(OTHER_USER) == []
        with pytest.raises(AppError) as error:
            service.get_dataset(OTHER_USER, dataset.id)
        assert error.value.status_code == 404

        conn = open_connection(temp_db)
        try:
            raw = conn.execute(
                "SELECT dataset_json FROM generated_datasets WHERE owner_user_id = ? AND id = ?",
                (OWNER.user_id, dataset.id),
            ).fetchone()
            stored = json.loads(raw[0])
        finally:
            conn.close()
        assert stored["rows"] == dataset.rows
        assert stored["columns"] == dataset.columns
    finally:
        await writer.stop()
