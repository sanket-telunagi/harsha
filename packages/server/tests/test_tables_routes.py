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
