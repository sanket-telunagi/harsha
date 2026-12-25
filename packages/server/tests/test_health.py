from litestar.testing import TestClient

from server.app import create_app
from server.version import get_release_identity


def test_health_reports_version() -> None:
    ident = get_release_identity()
    with TestClient(app=create_app()) as client:
        response = client.get("/api/health")

    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "version": ident.version,
        "git_sha": ident.git_sha,
        "build_seq": ident.build_seq,
    }


def test_ready_reports_ready_when_started() -> None:
    ident = get_release_identity()
    app = create_app()
    with TestClient(app=app) as client:
        response = client.get("/api/ready")
        assert response.status_code == 200
        assert response.json() == {
            "status": "ready",
            "version": ident.version,
            "git_sha": ident.git_sha,
            "build_seq": ident.build_seq,
        }

        app.state.is_shutting_down = True
        draining = client.get("/api/ready")
        assert draining.status_code == 503
        assert draining.json() == {
            "status": "not_ready",
            "version": ident.version,
            "git_sha": ident.git_sha,
            "build_seq": ident.build_seq,
            "reason": "shutting_down",
        }
