import pytest
from litestar.testing import TestClient

from server.app import _resolve_static_dir, create_app


def test_resolve_static_dir():
    static_dir = _resolve_static_dir()
    assert static_dir is not None
    assert (static_dir / "index.html").is_file()


def test_spa_client_routes_fallback_to_index_html():
    app = create_app()
    with TestClient(app=app) as client:
        # Client SPA routes should return 200 text/html (including /api-client and /api-studio)
        for route in [
            "/teams",
            "/workspace",
            "/databases/workbook",
            "/admin",
            "/account",
            "/api-client",
            "/api-studio",
            "/load-testing",
            "/tools",
            "/random-page",
        ]:
            res = client.get(
                route, headers={"accept": "text/html,application/xhtml+xml"}
            )
            assert res.status_code == 200, (
                f"Failed for {route}: {res.status_code} {res.text}"
            )
            assert "text/html" in res.headers.get("content-type", "")
            assert "<!doctype html>" in res.text.lower() or "<html" in res.text.lower()


def test_html_error_page_rendered_for_errors(monkeypatch: pytest.MonkeyPatch):
    # When static_dir cannot serve index.html, requests expecting HTML should get a styled HTML crash/error page
    import server.app

    monkeypatch.setattr(server.app, "_resolve_static_dir", lambda: None)
    app = create_app()
    with TestClient(app=app) as client:
        res = client.get(
            "/some-missing-page", headers={"accept": "text/html,application/xhtml+xml"}
        )
        assert res.status_code == 404
        assert "text/html" in res.headers.get("content-type", "")
        assert "Page Not Found" in res.text
        assert "server.not_found" in res.text
        assert "Reload page" in res.text
        assert "Return to home" in res.text


def test_api_and_asset_routes_remain_404_json():
    app = create_app()
    with TestClient(app=app) as client:
        # Nonexistent API route must return 404 JSON
        api_res = client.get("/api/unknown_endpoint")
        assert api_res.status_code == 404
        assert "application/json" in api_res.headers.get("content-type", "")
        data = api_res.json()
        assert "error" in data
        assert data["error"]["code"] == "server.not_found"

        # Nonexistent static asset must NOT return index.html
        asset_res = client.get("/assets/missing-file.js")
        assert asset_res.status_code == 404
