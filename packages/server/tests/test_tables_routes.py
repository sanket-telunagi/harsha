import uuid

from litestar.testing import TestClient
from seed import person, sign_in

from server.app import create_app


def test_table_upsert_accepts_snapshots_larger_than_global_body_limit() -> None:
    app = create_app()
    owner = person(f"large-table-{uuid.uuid4().hex}@mcp.test")

    with TestClient(app=app) as client:
        sign_in(client, owner)
        response = client.post(
            "/api/tables",
            headers={
                "X-Tester-Client": "web",
                "Origin": app.state.settings.origin,
            },
            json={
                "name": "Orders",
                "metadata": {"payload": "x" * (9 * 1024)},
            },
        )

    assert response.status_code == 201
    assert response.json()["name"] == "Orders"


def test_list_tables_supports_include_rows_false_with_row_count() -> None:
    app = create_app()
    owner = person(f"lazy-table-{uuid.uuid4().hex}@mcp.test")

    with TestClient(app=app) as client:
        sign_in(client, owner)
        headers = {
            "X-Tester-Client": "web",
            "Origin": app.state.settings.origin,
        }
        create_res = client.post(
            "/api/tables",
            headers=headers,
            json={
                "name": "Orders",
                "columns": [{"id": "col_name", "name": "Order", "type": "text"}],
                "rows": [
                    {
                        "id": "r1",
                        "cells": {"col_name": "ORD-1"},
                        "source": {},
                        "notes": "",
                        "created_at": "2026-12-15T00:00:00Z",
                        "updated_at": "2026-12-15T00:00:00Z",
                    },
                    {
                        "id": "r2",
                        "cells": {"col_name": "ORD-2"},
                        "source": {},
                        "notes": "",
                        "created_at": "2026-12-15T00:00:01Z",
                        "updated_at": "2026-12-15T00:00:01Z",
                    },
                ],
            },
        )
        assert create_res.status_code == 201

        summary_res = client.get("/api/tables?include_rows=false", headers=headers)
        assert summary_res.status_code == 200
        orders = next(t for t in summary_res.json() if t["name"] == "Orders")
        assert orders["rows"] == []
        assert orders["row_count"] == 2

        full_res = client.get(f"/api/tables/{orders['id']}", headers=headers)
        assert full_res.status_code == 200
        assert len(full_res.json()["rows"]) == 2
        assert full_res.json()["row_count"] == 2


def test_table_paginated_rows_and_incremental_mutations() -> None:
    app = create_app()
    owner = person(f"paged-table-{uuid.uuid4().hex}@mcp.test")

    with TestClient(app=app) as client:
        sign_in(client, owner)
        headers = {
            "X-Tester-Client": "web",
            "Origin": app.state.settings.origin,
        }
        create_res = client.post(
            "/api/tables",
            headers=headers,
            json={
                "name": "OrdersPaged",
                "columns": [
                    {"id": "col_order", "name": "Order", "type": "text"},
                    {"id": "col_amount", "name": "Amount", "type": "number"},
                ],
                "rows": [
                    {
                        "id": f"r_{i}",
                        "cells": {"col_order": f"ORD-{i:03d}", "col_amount": i * 10},
                        "source": {},
                        "notes": "",
                        "created_at": f"2026-12-15T00:00:{i:02d}Z",
                        "updated_at": f"2026-12-15T00:00:{i:02d}Z",
                    }
                    for i in range(1, 6)
                ],
            },
        )
        assert create_res.status_code == 201
        table_id = create_res.json()["id"]

        # Default descending created_at page 1 (limit=2, offset=0)
        p1 = client.get(f"/api/tables/{table_id}/rows?limit=2&offset=0", headers=headers)
        assert p1.status_code == 200
        assert p1.json()["total_rows"] == 5
        assert [r["id"] for r in p1.json()["rows"]] == ["r_5", "r_4"]

        # Page 2
        p2 = client.get(f"/api/tables/{table_id}/rows?limit=2&offset=2", headers=headers)
        assert p2.status_code == 200
        assert [r["id"] for r in p2.json()["rows"]] == ["r_3", "r_2"]

        # Search + Sort
        search_res = client.get(
            f"/api/tables/{table_id}/rows?limit=10&offset=0&search=ORD-003",
            headers=headers,
        )
        assert search_res.status_code == 200
        assert search_res.json()["total_rows"] == 1
        assert search_res.json()["rows"][0]["id"] == "r_3"

        sort_res = client.get(
            f"/api/tables/{table_id}/rows?limit=2&offset=0&sort_col=col_amount&sort_dir=asc",
            headers=headers,
        )
        assert sort_res.status_code == 200
        assert [r["id"] for r in sort_res.json()["rows"]] == ["r_1", "r_2"]

        # Incremental create row
        add_res = client.post(
            f"/api/tables/{table_id}/rows",
            headers=headers,
            json={
                "id": "r_6",
                "cells": {"col_order": "ORD-006", "col_amount": 60},
                "created_at": "2026-12-15T00:00:06Z",
                "updated_at": "2026-12-15T00:00:06Z",
            },
        )
        assert add_res.status_code == 201
        assert add_res.json()["id"] == "r_6"

        # Incremental update row
        patch_res = client.patch(
            f"/api/tables/{table_id}/rows/r_6",
            headers=headers,
            json={"cells": {"col_amount": 999}},
        )
        assert patch_res.status_code == 200
        assert patch_res.json()["cells"]["col_amount"] == 999

        # Metadata-only update preserves all 6 rows
        meta_res = client.patch(
            f"/api/tables/{table_id}/meta",
            headers=headers,
            json={"description": "Updated description"},
        )
        assert meta_res.status_code == 200
        assert meta_res.json()["description"] == "Updated description"
        assert meta_res.json()["row_count"] == 6

        # Incremental delete row
        del_res = client.post(
            f"/api/tables/{table_id}/rows/delete",
            headers=headers,
            json={"row_ids": ["r_6"]},
        )
        assert del_res.status_code == 200
        assert del_res.json()["deleted"] == 1
        after = client.get(f"/api/tables/{table_id}/rows?limit=2&offset=0", headers=headers)
        assert after.json()["total_rows"] == 5
