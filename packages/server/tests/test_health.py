from litestar.testing import TestClient

from server import __version__
from server.app import create_app


def test_health_reports_version() -> None:
    with TestClient(app=create_app()) as client:
        response = client.get("/api/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok", "version": __version__}
