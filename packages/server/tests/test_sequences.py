import asyncio
from pathlib import Path

import pytest

from server.database.connection import open_connection
from server.database.migrate import run_migrations
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.sequences.schemas import (
    CreateSequenceRequest,
    PrefixPoolEntry,
    UpdateSequenceRequest,
)
from server.sequences.service import SequenceService


@pytest.fixture
def temp_db(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    db_file = tmp_path / "sequences_test.db"
    monkeypatch.setenv("TESTER_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("TESTER_DB_PATH", str(db_file))
    conn = open_connection(db_file)
    try:
        run_migrations(conn)
    finally:
        conn.close()
    return db_file


@pytest.mark.anyio
async def test_basic_sequence_and_hilo_block_caching(temp_db: Path) -> None:
    writer = DatabaseWriter(temp_db)
    await writer.start()
    try:
        svc = SequenceService(writer)
        spec = await svc.create_sequence(
            "user_1",
            CreateSequenceRequest(
                name="OrderSeq",
                min_value=100,
                max_value=200,
                increment_by=2,
                cache_size=10,
                zero_pad=5,
                format_template="ORD-{value}",
                alert_threshold_pct=80,
            ),
        )
        assert spec.name == "OrderSeq"
        assert spec.remaining == 51

        items = await svc.next_values("OrderSeq", count=3)
        assert [i.value for i in items] == [100, 102, 104]
        assert [i.formatted for i in items] == ["ORD-00100", "ORD-00102", "ORD-00104"]
        assert items[-1].remaining == 48
        assert items[-1].near_exhaustion is False
    finally:
        await writer.stop()


@pytest.mark.anyio
async def test_nanp_composite_rollover_and_exhaustion_alert(temp_db: Path) -> None:
    writer = DatabaseWriter(temp_db)
    await writer.start()
    try:
        svc = SequenceService(writer)
        await svc.create_sequence(
            "user_1",
            CreateSequenceRequest(
                name="PhoneSeq",
                min_value=9998,
                max_value=9999,
                increment_by=1,
                cache_size=2,
                zero_pad=4,
                format_template="{npa}-{nxx}-{line}",
                alert_threshold_pct=70,
                prefix_pool=[
                    PrefixPoolEntry(npa="212", nxx="555"),
                    PrefixPoolEntry(npa="415", nxx="890"),
                ],
            ),
        )
        # First slice: 212-555-9998, 212-555-9999
        first = (await svc.next_values("PhoneSeq", count=1))[0]
        assert first.formatted == "212-555-9998"
        assert first.npa == "212"
        assert first.nxx == "555"
        assert first.remaining == 3
        assert first.near_exhaustion is False

        second = (await svc.next_values("PhoneSeq", count=1))[0]
        assert second.formatted == "212-555-9999"
        assert second.remaining == 2

        # Automatic rollover to second (NPA, NXX) slice: 415-890-9998
        third = (await svc.next_values("PhoneSeq", count=1))[0]
        assert third.formatted == "415-890-9998"
        assert third.npa == "415"
        assert third.nxx == "890"
        assert third.prefix_index == 1
        assert third.remaining == 1
        assert third.near_exhaustion is True
        assert third.warning is not None

        fourth = (await svc.next_values("PhoneSeq", count=1))[0]
        assert fourth.formatted == "415-890-9999"
        assert fourth.exhausted is True

        # Next call should raise sequences.exhausted
        with pytest.raises(TesterError) as exc:
            await svc.next_values("PhoneSeq", count=1)
        assert exc.value.code == "sequences.exhausted"
    finally:
        await writer.stop()


@pytest.mark.anyio
async def test_concurrent_allocations_have_zero_duplicates(temp_db: Path) -> None:
    writer = DatabaseWriter(temp_db)
    await writer.start()
    try:
        svc = SequenceService(writer)
        await svc.create_sequence(
            "user_1",
            CreateSequenceRequest(
                name="ConcurrentSeq",
                min_value=1,
                max_value=10_000,
                increment_by=1,
                cache_size=25,
            ),
        )
        results = await asyncio.gather(
            *[svc.next_values("ConcurrentSeq", count=1) for _ in range(200)]
        )
        values = [r[0].value for r in results]
        assert len(values) == 200
        assert len(set(values)) == 200
        assert sorted(values) == list(range(1, 201))
    finally:
        await writer.stop()


@pytest.mark.anyio
async def test_reset_and_update_sequence(temp_db: Path) -> None:
    writer = DatabaseWriter(temp_db)
    await writer.start()
    try:
        svc = SequenceService(writer)
        spec = await svc.create_sequence(
            "user_1",
            CreateSequenceRequest(name="ResetSeq", min_value=1, max_value=100),
        )
        await svc.next_values("ResetSeq", count=5)
        updated = await svc.update_sequence(
            spec.id, UpdateSequenceRequest(increment_by=5, cache_size=20)
        )
        assert updated.increment_by == 5
        reset = await svc.reset_sequence(spec.id)
        assert reset.remaining == 20
        nxt = (await svc.next_values("ResetSeq", count=1))[0]
        assert nxt.value == 1
    finally:
        await writer.stop()
