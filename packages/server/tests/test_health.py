from litestar.testing import TestClient

from server import __version__
from server.app import create_app


def test_health_reports_version() -> None:
    with TestClient(app=create_app()) as client:
        response = client.get("/api/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok", "version": __version__}


def test_ready_reports_ready_when_started() -> None:
    app = create_app()
    with TestClient(app=app) as client:
        response = client.get("/api/ready")
        assert response.status_code == 200
        assert response.json() == {"status": "ready", "version": __version__}

        app.state.is_shutting_down = True
        draining = client.get("/api/ready")
        assert draining.status_code == 503
        assert draining.json() == {
            "status": "not_ready",
            "version": __version__,
            "reason": "shutting_down",
        }
