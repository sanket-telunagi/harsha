import asyncio
import json
from pathlib import Path

import pytest

from server.auth.actor import Actor
from server.database.connection import open_connection
from server.database.migrate import run_migrations
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.tables.schemas import (
    CaptureRecordsRequest,
    ExportTableRequest,
    TableColumnSpec,
    TableRowSpec,
    UpsertTableRequest,
)
from server.tables.service import TableService, register_exporter

ACTOR_1 = Actor(
    user_id="user_1",
    email="test@example.com",
    full_name="Test User",
    platform_role="admin",
    team_id="team_a",
    team_role="owner",
    scopes=frozenset({"*"}),
    credential="session",
    credential_id="cred_1",
)
ACTOR_2_SAME_TEAM = Actor(
    user_id="user_2",
    email="teammate@example.com",
    full_name="Teammate",
    platform_role="member",
    team_id="team_a",
    team_role="member",
    scopes=frozenset({"*"}),
    credential="session",
    credential_id="cred_2",
)
ACTOR_3_OTHER_TEAM = Actor(
    user_id="user_3",
    email="other@example.com",
    full_name="Other User",
    platform_role="member",
    team_id="team_b",
    team_role="owner",
    scopes=frozenset({"*"}),
    credential="session",
    credential_id="cred_3",
)


@pytest.fixture
def temp_db(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    db_file = tmp_path / "tables_test.db"
    monkeypatch.setenv("TESTER_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("TESTER_DB_PATH", str(db_file))
    conn = open_connection(db_file)
    try:
        run_migrations(conn)
        conn.execute(
            "INSERT INTO users (id, email, full_name, platform_role, status, created_at, updated_at) "
            "VALUES ('user_1', 'test@example.com', 'Test User', 'admin', 'active', 1, 1)"
        )
    finally:
        conn.close()
    return db_file


@pytest.mark.anyio
async def test_capture_auto_creates_table_and_evolves_schema(temp_db: Path) -> None:
    writer = DatabaseWriter(temp_db)
    await writer.start()
    try:
        svc = TableService(writer)
        res = await svc.capture_records(
            ACTOR_1,
            CaptureRecordsRequest(
                table="Orders",
                upsert_by="order_id",
                records=[
                    {
                        "order_id": "ORD-1001",
                        "phone": "415-555-0001",
                        "total": 49.95,
                        "paid": True,
                        "tags": ["vip", "express"],
                        "payload": {"sku": "A1", "qty": 2},
                        "receipt_url": "https://example.com/receipts/1001",
                        "ordered_at": "2026-11-29T10:00:00Z",
                    }
                ],
                source={
                    "source": "script",
                    "request_name": "Create Order",
                    "status": 201,
                },
            ),
        )
        assert res.table_name == "Orders"
        assert res.inserted == 1
        assert res.updated == 0
        assert res.total_rows == 1
        assert set(res.added_columns) == {
            "order_id",
            "phone",
            "total",
            "paid",
            "tags",
            "payload",
            "receipt_url",
            "ordered_at",
        }

        tbl = svc.get_table(ACTOR_1, "Orders")
        types_by_name = {c.name: c.type for c in tbl.columns}
        assert types_by_name["order_id"] == "text"
        assert types_by_name["total"] == "number"
        assert types_by_name["paid"] == "checkbox"
        assert types_by_name["tags"] == "multiSelect"
        assert types_by_name["payload"] == "json"
        assert types_by_name["receipt_url"] == "url"
        assert types_by_name["ordered_at"] == "date"
        assert tbl.rows[0].source["request_name"] == "Create Order"
    finally:
        await writer.stop()


@pytest.mark.anyio
async def test_upsert_deduplication_and_concurrent_captures(temp_db: Path) -> None:
    writer = DatabaseWriter(temp_db)
    await writer.start()
    try:
        svc = TableService(writer)

        async def _capture(idx: int) -> None:
            await svc.capture_records(
                ACTOR_1,
                CaptureRecordsRequest(
                    table="OrderRuns",
                    upsert_by="order_id",
                    records=[
                        {
                            "order_id": f"ORD-{idx:04d}",
                            "status": "created",
                            "attempt": 1,
                        }
                    ],
                ),
            )

        await asyncio.gather(*(_capture(i) for i in range(20)))
        tbl = svc.get_table(ACTOR_1, "OrderRuns")
        assert len(tbl.rows) == 20

        # Upsert existing order_id merges new columns without duplicating row
        upd = await svc.capture_records(
            ACTOR_1,
            CaptureRecordsRequest(
                table="OrderRuns",
                upsert_by="order_id",
                records=[
                    {"order_id": "ORD-0005", "status": "fulfilled", "tracking": "TRK-9"}
                ],
            ),
        )
        assert upd.inserted == 0
        assert upd.updated == 1
        assert upd.total_rows == 20

        after = svc.get_table(ACTOR_1, "OrderRuns")
        col_id_by_name = {c.name: c.id for c in after.columns}
        row5 = next(
            r
            for r in after.rows
            if r.cells.get(col_id_by_name["order_id"]) == "ORD-0005"
        )
        assert row5.cells[col_id_by_name["status"]] == "fulfilled"
        assert row5.cells[col_id_by_name["attempt"]] == 1
        assert row5.cells[col_id_by_name["tracking"]] == "TRK-9"
    finally:
        await writer.stop()


@pytest.mark.anyio
async def test_update_row_persists_cell_and_notes_changes(temp_db: Path) -> None:
    writer = DatabaseWriter(temp_db)
    await writer.start()
    try:
        svc = TableService(writer)
        await svc.upsert_table(
            ACTOR_1,
            UpsertTableRequest(
                name="EditableOrders",
                primary_key_column="col_order_id",
                columns=[
                    TableColumnSpec(id="col_order_id", name="order_id", type="text"),
                    TableColumnSpec(id="col_status", name="status", type="text"),
                    TableColumnSpec(id="col_paid", name="paid", type="checkbox"),
                ],
                rows=[
                    TableRowSpec(
                        id="row_order_1",
                        cells={
                            "col_order_id": "ORD-1",
                            "col_status": "pending",
                            "col_paid": False,
                        },
                        source={"source": "test"},
                        notes="initial",
                        created_at="2026-12-01T00:00:00Z",
                        updated_at="2026-12-01T00:00:00Z",
                    )
                ],
            ),
        )

        updated = await svc.update_row(
            ACTOR_1,
            "EditableOrders",
            "row_order_1",
            cells={"status": "fulfilled", "col_paid": True},
            notes="checked",
        )

        assert updated.cells == {
            "col_order_id": "ORD-1",
            "col_status": "fulfilled",
            "col_paid": True,
        }
        assert updated.notes == "checked"
        reloaded = svc.get_table(ACTOR_1, "EditableOrders")
        assert reloaded.rows[0].cells["col_status"] == "fulfilled"
        assert reloaded.rows[0].cells["col_paid"] is True
        assert reloaded.rows[0].notes == "checked"
    finally:
        await writer.stop()


@pytest.mark.anyio
async def test_strict_schema_and_all_exporters(temp_db: Path) -> None:
    writer = DatabaseWriter(temp_db)
    await writer.start()
    try:
        svc = TableService(writer)
        await svc.upsert_table(
            ACTOR_1,
            UpsertTableRequest(
                name="StrictOrders",
                schema_mode="strict",
                primary_key_column="order_id",
                columns=[
                    TableColumnSpec(id="col_order_id", name="order_id", type="text"),
                    TableColumnSpec(id="col_amount", name="amount", type="number"),
                ],
            ),
        )
        res = await svc.capture_records(
            ACTOR_1,
            CaptureRecordsRequest(
                table="StrictOrders",
                records=[
                    {"order_id": "ORD-77", "amount": 12.5, "ignored_extra": "nope"}
                ],
            ),
        )
        assert res.added_columns == []

        csv_out = svc.export_table(
            ACTOR_1, "StrictOrders", ExportTableRequest(format="csv")
        )
        assert "order_id,amount" in csv_out.content
        assert "ORD-77,12.5" in csv_out.content

        json_out = svc.export_table(
            ACTOR_1,
            "StrictOrders",
            ExportTableRequest(format="json", include_source=True),
        )
        parsed = json.loads(json_out.content)
        assert parsed[0]["order_id"] == "ORD-77"
        assert "_id" in parsed[0]

        ndjson_out = svc.export_table(
            ACTOR_1, "StrictOrders", ExportTableRequest(format="ndjson")
        )
        assert len(ndjson_out.content.splitlines()) == 1

        sql_out = svc.export_table(
            ACTOR_1,
            "StrictOrders",
            ExportTableRequest(format="sql", sql_table_name="dbo_orders"),
        )
        assert (
            "INSERT INTO dbo_orders (order_id, amount) VALUES ('ORD-77', 12.5);"
            in sql_out.content
        )

        md_out = svc.export_table(
            ACTOR_1, "StrictOrders", ExportTableRequest(format="markdown")
        )
        assert "| order_id | amount |" in md_out.content
        assert "| ORD-77 | 12.5 |" in md_out.content

        # Extensible custom exporter registration
        register_exporter(
            "tsv",
            lambda t, cols, rows, req: csv_out.__class__(
                filename=f"{t.name}.tsv",
                mime_type="text/tab-separated-values",
                content="\t".join(c.name for c in cols),
                row_count=len(rows),
            ),
        )
        tsv_out = svc.export_table(
            ACTOR_1, "StrictOrders", ExportTableRequest(format="tsv")
        )
        assert tsv_out.content == "order_id\tamount"

        with pytest.raises(TesterError, match="Unsupported export format"):
            svc.export_table(
                ACTOR_1, "StrictOrders", ExportTableRequest(format="unknown_fmt")
            )
    finally:
        await writer.stop()


@pytest.mark.anyio
async def test_rbac_privacy_layers(temp_db: Path) -> None:
    writer = DatabaseWriter(temp_db)
    await writer.start()
    try:
        svc = TableService(writer)
        priv = await svc.upsert_table(
            ACTOR_1,
            UpsertTableRequest(name="PrivateSecrets", visibility="private"),
        )
        assert priv.visibility == "private"
        assert svc.list_tables(ACTOR_2_SAME_TEAM) == []
        with pytest.raises(TesterError, match="not found"):
            svc.get_table(ACTOR_2_SAME_TEAM, priv.id)

        shared = await svc.upsert_table(
            ACTOR_1,
            UpsertTableRequest(
                name="TeamOrders", visibility="team", team_access="read"
            ),
        )
        assert len(svc.list_tables(ACTOR_2_SAME_TEAM)) == 1
        assert svc.list_tables(ACTOR_3_OTHER_TEAM) == []
        with pytest.raises(TesterError, match="write permission"):
            await svc.capture_records(
                ACTOR_2_SAME_TEAM,
                CaptureRecordsRequest(table=shared.id, records=[{"order_id": "ORD-1"}]),
            )
        with pytest.raises(TesterError, match="owner"):
            await svc.delete_table(ACTOR_2_SAME_TEAM, shared.id)

        await svc.upsert_table(
            ACTOR_1,
            UpsertTableRequest(
                id=shared.id, name="TeamOrders", visibility="team", team_access="write"
            ),
        )
        cap = await svc.capture_records(
            ACTOR_2_SAME_TEAM,
            CaptureRecordsRequest(table=shared.id, records=[{"order_id": "ORD-2"}]),
        )
        assert cap.inserted == 1
    finally:
        await writer.stop()
