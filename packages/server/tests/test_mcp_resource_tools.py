from litestar.testing import TestClient
from seed import ALL_SCOPES, Mcp, person, token

from server.app import create_app


def test_mcp_table_row_updates_are_scoped_and_persisted() -> None:
    ada = person("ada-table-row@mcp.test")
    with TestClient(app=create_app()) as client:
        mcp = Mcp(client, token(ada, ALL_SCOPES))
        created = mcp.ok(
            "upsert_table",
            {
                "name": "MCP Orders",
                "primaryKeyColumn": "col_order_id",
                "columns": [
                    {"id": "col_order_id", "name": "order_id", "type": "text"},
                    {"id": "col_status", "name": "status", "type": "text"},
                ],
                "rows": [
                    {
                        "id": "row_1",
                        "createdAt": "2026-12-01T00:00:00Z",
                        "updatedAt": "2026-12-01T00:00:00Z",
                        "cells": {"col_order_id": "ORD-1", "col_status": "pending"},
                    }
                ],
            },
        )
        table_id = created["table"]["id"]

        updated = mcp.ok(
            "update_table_row",
            {
                "tableRef": table_id,
                "rowId": "row_1",
                "cells": {"status": "fulfilled"},
                "notes": "verified",
            },
        )
        assert updated["row"]["cells"]["col_status"] == "fulfilled"
        assert updated["row"]["notes"] == "verified"

        reloaded = mcp.ok("get_table", {"tableRef": table_id})
        assert reloaded["table"]["rows"][0]["cells"]["col_status"] == "fulfilled"
        assert reloaded["table"]["rows"][0]["notes"] == "verified"

        read_only = Mcp(client, token(ada, "auth.me mcp.discover tables.read"))
        denied = read_only.fails(
            "update_table_row",
            {"tableRef": table_id, "rowId": "row_1", "cells": {"status": "cancelled"}},
        )
        assert denied["code"] == "auth.forbidden"


def test_mcp_sequences_allocate_atomic_batches_and_datasets_are_private() -> None:
    ada = person("ada-data-tools@mcp.test")
    eve = person("eve-data-tools@mcp.test")
    with TestClient(app=create_app()) as client:
        mcp = Mcp(client, token(ada, ALL_SCOPES))
        sequence = mcp.ok(
            "create_sequence",
            {
                "name": "MCPOrderSequence",
                "minValue": 10,
                "maxValue": 20,
                "formatTemplate": "ORD-{value}",
            },
        )["sequence"]
        items = mcp.ok("next_sequence", {"name": sequence["name"], "count": 3})["items"]
        assert [item["formatted"] for item in items] == [
            "ORD-10",
            "ORD-11",
            "ORD-12",
        ]

        stored = mcp.ok(
            "upsert_dataset",
            {
                "id": "mcp-dataset-1",
                "name": "MCP fixture",
                "sourceKind": "synthetic-seed",
                "sourceRunId": "run-1",
                "producedAt": "2026-12-01T00:00:00Z",
                "producedBy": ada.user_id,
                "rowCount": 1,
                "columns": [{"name": "value", "type": "number"}],
                "rows": [{"value": 7}],
            },
        )
        assert stored["dataset"]["id"] == "mcp-dataset-1"
        assert mcp.ok("get_dataset", {"datasetId": "mcp-dataset-1"})["dataset"][
            "rows"
        ] == [{"value": 7}]

        stranger = Mcp(client, token(eve, ALL_SCOPES))
        assert (
            stranger.fails("get_dataset", {"datasetId": "mcp-dataset-1"})["code"]
            == "dataset.not_found"
        )


def test_mcp_notebook_crud_and_sharing() -> None:
    ada = person("ada-notebook-mcp@mcp.test")
    with TestClient(app=create_app()) as client:
        mcp = Mcp(client, token(ada, ALL_SCOPES))
        created = mcp.ok(
            "create_notebook",
            {
                "title": "MCP Notebook",
                "template": "blank",
                "sourceCode": "import marimo\n",
            },
        )["notebook"]
        notebook_id = created["id"]

        updated = mcp.ok(
            "update_notebook",
            {"notebookId": notebook_id, "title": "Updated MCP Notebook"},
        )["notebook"]
        assert updated["title"] == "Updated MCP Notebook"

        found = mcp.ok("get_notebook", {"notebookId": notebook_id})["notebook"]
        assert found["sourceCode"] == "import marimo\n"
        assert any(
            item["id"] == notebook_id for item in mcp.ok("list_notebooks")["notebooks"]
        )

        deleted = mcp.ok("delete_notebook", {"notebookId": notebook_id})
        assert deleted["ok"] is True
        assert mcp.fails("get_notebook", {"notebookId": notebook_id})["code"] == (
            "notebook.not_found"
        )
