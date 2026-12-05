from pathlib import Path

import pytest
from litestar.testing import TestClient

from server.app import create_app


def test_script_sandbox_worker_gets_a_locked_down_csp(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    (tmp_path / "assets").mkdir()
    (tmp_path / "index.html").write_text("<!doctype html>", encoding="utf-8")
    (tmp_path / "assets" / "script-sandbox.worker-abc123.js").write_text(
        "self.onmessage = () => {};", encoding="utf-8"
    )
    (tmp_path / "assets" / "index-abc123.js").write_text("export {};", encoding="utf-8")
    monkeypatch.setenv("TESTER_STATIC_DIR", str(tmp_path))

    with TestClient(app=create_app()) as client:
        worker = client.get("/assets/script-sandbox.worker-abc123.js")
        assert worker.status_code == 200
        policy = worker.headers["content-security-policy"]
        assert "default-src 'none'" in policy
        assert "worker-src 'none'" in policy
        assert worker.headers["x-content-type-options"] == "nosniff"

        other = client.get("/assets/index-abc123.js")
        assert other.status_code == 200
        assert "content-security-policy" not in other.headers
