"""Tests for out-of-tree private plugins and JMeter-style library directories."""

from __future__ import annotations

import argparse
import json
import subprocess
import time
from pathlib import Path
from typing import Any

import uuid_utils
from litestar.testing import TestClient

from server.app import create_app
from server.config import load_settings
from server.database.connection import open_connection
from server.database.migrate import run_migrations
from server.paths import (
    get_config_path,
    get_db_path,
    get_external_lib_dir,
    get_internal_lib_dir,
    get_plugin_data_dir,
    get_plugins_dir,
)
from server.plugins.cli import plugins_cmd
from server.plugins.models import PLUGIN_MANIFEST_FILE, load_plugin_manifest
from server.plugins.paths import ensure_plugin_directories
from server.security.tokens import hash_token

WEB_HEADERS = {
    "origin": "http://127.0.0.1:5173",
    "x-tester-client": "web",
    "content-type": "application/json",
}


def _seed_plugin_users() -> dict[str, str]:
    now = int(time.time() * 1000)
    conn = open_connection(get_db_path())
    run_migrations(conn)

    users = [
        ("admin-u", "admin@example.com", "admin", "team-a", "owner"),
        ("editor-u", "editor@example.com", "member", "team-a", "owner"),
        ("member-u", "member@example.com", "member", "team-a", "member"),
        ("other-u", "other@example.com", "member", "team-b", "owner"),
    ]
    sessions: dict[str, str] = {}
    try:
        with conn:
            cur = conn.cursor()
            cur.execute(
                "INSERT OR IGNORE INTO installation (id, created_at, initialized_at) VALUES (1, ?, ?)",
                (now, now),
            )
            for uid, email, role, _, _ in users:
                cur.execute(
                    "INSERT OR IGNORE INTO users (id, email, full_name, platform_role, status, created_at, updated_at) "
                    "VALUES (?, ?, ?, ?, 'active', ?, ?)",
                    (uid, email, uid, role, now, now),
                )
            for tid in ("team-a", "team-b"):
                cur.execute(
                    "INSERT OR IGNORE INTO teams (id, name, description, status, created_by, created_at) "
                    "VALUES (?, ?, '', 'active', 'admin-u', ?)",
                    (tid, tid, now),
                )
            for uid, _, _, tid, trole in users:
                cur.execute(
                    "INSERT OR REPLACE INTO team_members (team_id, user_id, role, status, created_at) "
                    "VALUES (?, ?, ?, 'active', ?)",
                    (tid, uid, trole, now),
                )
                secret = f"tst_sess_{uid}_{uuid_utils.uuid7().hex}"
                cur.execute(
                    "INSERT INTO sessions (id, token_hash, stage, user_id, team_id, mfa_failures, created_at, last_seen_at, expires_at) "
                    "VALUES (?, ?, 'full', ?, ?, 0, ?, ?, ?)",
                    (
                        str(uuid_utils.uuid7()),
                        hash_token(secret),
                        uid,
                        tid,
                        now,
                        now,
                        now + 3600_000,
                    ),
                )
                sessions[uid] = secret
    finally:
        conn.close()
    return sessions


def _as(client: TestClient[Any], token: str) -> None:
    client.cookies.set("tester_session", token)


def _ns(**kwargs: Any) -> argparse.Namespace:
    return argparse.Namespace(**kwargs)


def test_jmeter_directories_and_toml_config(tmp_path: Path) -> None:
    dirs = ensure_plugin_directories()
    assert dirs["internal"] == get_internal_lib_dir()
    assert dirs["ext"] == get_plugins_dir()
    assert dirs["external"] == get_external_lib_dir()
    assert dirs["plugin_data"] == get_plugin_data_dir()
    assert (dirs["internal"] / "README.txt").is_file()
    assert (dirs["ext"] / "README.txt").is_file()
    assert (dirs["external"] / "README.txt").is_file()

    cfg = get_config_path()
    cfg.write_text(
        f"""
[plugins]
search_paths = [{json.dumps(str(tmp_path / "search"))}]
external_lib_paths = [{json.dumps(str(tmp_path / "ext-libs"))}]
disabled = ["disabled-one"]

[[plugins.links]]
id = "acme-tool"
path = {json.dumps(str(tmp_path / "acme-tool"))}
enabled = true
dev_ui_url = "http://127.0.0.1:5179/src/index.tsx"

[plugins.links.env]
ACME_API_KEY = "keep_uppercase_env_name"
""",
        encoding="utf-8",
    )
    settings = load_settings(cfg)
    assert settings.plugins.search_paths == [str(tmp_path / "search")]
    assert settings.plugins.external_lib_paths == [str(tmp_path / "ext-libs")]
    assert settings.plugins.disabled == ["disabled-one"]
    assert len(settings.plugins.links) == 1
    link = settings.plugins.links[0]
    assert link.id == "acme-tool"
    assert link.dev_ui_url == "http://127.0.0.1:5179/src/index.tsx"
    assert link.env == {"ACME_API_KEY": "keep_uppercase_env_name"}


def test_cli_init_validate_link_install_and_git_update(tmp_path: Path) -> None:
    ensure_plugin_directories()
    repo_dir = tmp_path / "my-private-ops"

    rc = plugins_cmd(
        _ns(
            plugins_command="init",
            plugin_id="my-private-ops",
            template="esm-python-uv",
            out=repo_dir,
            name="My Private Ops",
            link=True,
        )
    )
    assert rc == 0
    manifest = load_plugin_manifest(repo_dir / PLUGIN_MANIFEST_FILE)
    assert manifest.id == "my-private-ops"
    assert manifest.name == "My Private Ops"
    assert (repo_dir / "web" / "dist" / "index.js").is_file()
    assert (repo_dir / "backend" / "main.py").is_file()

    assert plugins_cmd(_ns(plugins_command="validate", paths=[repo_dir])) == 0
    assert plugins_cmd(_ns(plugins_command="dirs")) == 0
    assert plugins_cmd(_ns(plugins_command="list")) == 0

    # Turn scaffolded plugin into a standalone git repo & install/update into lib/ext
    assert plugins_cmd(_ns(plugins_command="unlink", plugin_id="my-private-ops")) == 0
    subprocess.run(["git", "init"], cwd=repo_dir, check=True, capture_output=True)
    subprocess.run(
        ["git", "config", "user.email", "dev@example.com"],
        cwd=repo_dir,
        check=True,
        capture_output=True,
    )
    subprocess.run(
        ["git", "config", "user.name", "Dev"],
        cwd=repo_dir,
        check=True,
        capture_output=True,
    )
    subprocess.run(["git", "add", "."], cwd=repo_dir, check=True, capture_output=True)
    subprocess.run(
        ["git", "commit", "-m", "initial"],
        cwd=repo_dir,
        check=True,
        capture_output=True,
    )

    assert (
        plugins_cmd(_ns(plugins_command="install", source=repo_dir.as_uri(), ref=None))
        == 0
    )
    installed = get_plugins_dir() / "my-private-ops"
    assert (installed / PLUGIN_MANIFEST_FILE).is_file()

    # Bump version in upstream private git repo and pull via `plugins update`
    m_obj = json.loads((repo_dir / PLUGIN_MANIFEST_FILE).read_text(encoding="utf-8"))
    m_obj["version"] = "0.2.0"
    (repo_dir / PLUGIN_MANIFEST_FILE).write_text(
        json.dumps(m_obj, indent=2), encoding="utf-8"
    )
    subprocess.run(
        ["git", "commit", "-am", "bump"],
        cwd=repo_dir,
        check=True,
        capture_output=True,
    )
    assert plugins_cmd(_ns(plugins_command="update", plugin_id="my-private-ops")) == 0
    assert load_plugin_manifest(installed / PLUGIN_MANIFEST_FILE).version == "0.2.0"
    assert plugins_cmd(_ns(plugins_command="remove", plugin_id="my-private-ops")) == 0
    assert not installed.exists()


def test_manifest_rejects_path_traversal(tmp_path: Path) -> None:
    bad_dir = tmp_path / "bad-plugin"
    bad_dir.mkdir()
    (bad_dir / PLUGIN_MANIFEST_FILE).write_text(
        json.dumps(
            {
                "id": "bad-plugin",
                "name": "Bad",
                "ui": {"mode": "esm", "entry": "../escape.js"},
            }
        ),
        encoding="utf-8",
    )
    assert plugins_cmd(_ns(plugins_command="validate", paths=[bad_dir])) == 1


def test_end_to_end_worker_jmeter_libs_proxy_and_rbac(tmp_path: Path) -> None:
    sessions = _seed_plugin_users()
    ensure_plugin_directories()

    # Populate JMeter-style lib/internal and lib/external modules
    (get_internal_lib_dir() / "internal_shared.py").write_text(
        'INTERNAL_TAG = "from-internal-lib"\n', encoding="utf-8"
    )
    (get_external_lib_dir() / "company_secret_sdk.py").write_text(
        'COMPANY_TAG = "from-external-lib"\n', encoding="utf-8"
    )

    # Create a custom private plugin in an out-of-tree directory
    plugin_dir = tmp_path / "external_repos" / "acme-heavy-tool"
    assert (
        plugins_cmd(
            _ns(
                plugins_command="init",
                plugin_id="acme-heavy-tool",
                template="esm-python-uv",
                out=plugin_dir,
                name="Acme Heavy Tool",
                link=True,
            )
        )
        == 0
    )

    # Extend its backend to verify internal + external libs + anti-spoofing headers
    (plugin_dir / "backend" / "main.py").write_text(
        """
from __future__ import annotations
import importlib
from harsha_plugin_sdk import HarshaPluginApp, PluginRequest

import internal_shared
import company_secret_sdk

app = HarshaPluginApp(name="acme-heavy-tool", version="0.1.0")

@app.get("/check")
async def check(req: PluginRequest):
    return {
        "userId": req.actor.user_id if req.actor else None,
        "email": req.actor.email if req.actor else None,
        "teamId": req.actor.team_id if req.actor else None,
        "internalTag": internal_shared.INTERNAL_TAG,
        "externalTag": company_secret_sdk.COMPANY_TAG,
        "dataDir": str(app.data_dir),
    }

@app.post("/echo")
async def echo(req: PluginRequest):
    return {"payload": req.json(), "actor": req.actor.user_id if req.actor else None}

if __name__ == "__main__":
    app.run()
""",
        encoding="utf-8",
    )

    # Second plugin that opts OUT of external libs and restricts to team-a editors+
    isolated_dir = tmp_path / "external_repos" / "team-editor-iframe"
    assert (
        plugins_cmd(
            _ns(
                plugins_command="init",
                plugin_id="team-editor-iframe",
                template="iframe-isolated",
                out=isolated_dir,
                name="Team Editor Iframe",
                link=True,
            )
        )
        == 0
    )
    m2 = json.loads((isolated_dir / PLUGIN_MANIFEST_FILE).read_text(encoding="utf-8"))
    m2["backend"]["inheritExternalLibs"] = False
    m2["access"] = {
        "visibility": "team",
        "minTeamRole": "owner",
        "allowedTeams": ["team-a"],
    }
    (isolated_dir / PLUGIN_MANIFEST_FILE).write_text(
        json.dumps(m2, indent=2), encoding="utf-8"
    )
    (isolated_dir / "backend" / "main.py").write_text(
        """
from __future__ import annotations
from harsha_plugin_sdk import HarshaPluginApp, PluginRequest

app = HarshaPluginApp(name="team-editor-iframe", version="0.1.0")

@app.get("/check-libs")
async def check_libs(_req: PluginRequest):
    try:
        import company_secret_sdk  # noqa: F401
        has_external = True
    except ImportError:
        has_external = False
    return {"hasExternal": has_external}

if __name__ == "__main__":
    app.run()
""",
        encoding="utf-8",
    )

    app = create_app()
    with TestClient(app=app) as client:
        # Unauthenticated rejected
        assert client.get("/api/plugins").status_code == 401

        # SDK import-map shims work
        for mod in (
            "react.js",
            "react-dom.js",
            "react-jsx-runtime.js",
            "react-jsx-dev-runtime.js",
            "harsha-plugin-sdk.js",
        ):
            shim = client.get(f"/api/plugins/_sdk/{mod}")
            assert shim.status_code == 200
            assert "javascript" in shim.headers.get("content-type", "")

        # Regular team member sees acme-heavy-tool, NOT team-editor-iframe (requires editor)
        _as(client, sessions["member-u"])
        res = client.get("/api/plugins")
        assert res.status_code == 200
        ids = {p["id"] for p in res.json()}
        assert "acme-heavy-tool" in ids
        assert "team-editor-iframe" not in ids

        # Other team user cannot see team-a plugin
        _as(client, sessions["other-u"])
        assert client.get("/api/plugins/team-editor-iframe").status_code == 404

        # Non-admin cannot reload or stop plugins
        _as(client, sessions["editor-u"])
        assert (
            client.post("/api/plugins/reload", headers=WEB_HEADERS, json={}).status_code
            == 403
        )

        # Call heavy plugin backend via proxy (lazy-starts subprocess & strips spoofed headers)
        resp = client.get(
            "/api/plugins/acme-heavy-tool/api/check",
            headers={"x-harsha-user-id": "spoofed-user"},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["userId"] == "editor-u"
        assert body["email"] == "editor@example.com"
        assert body["teamId"] == "team-a"
        assert body["internalTag"] == "from-internal-lib"
        assert body["externalTag"] == "from-external-lib"
        assert "acme-heavy-tool" in body["dataDir"]

        post_resp = client.post(
            "/api/plugins/acme-heavy-tool/api/echo",
            headers=WEB_HEADERS,
            json={"hello": "world"},
        )
        assert post_resp.status_code == 200
        assert post_resp.json() == {
            "payload": {"hello": "world"},
            "actor": "editor-u",
        }

        # UI asset serving & path traversal rejection
        ui_js = client.get("/api/plugins/acme-heavy-tool/ui/web/dist/index.js")
        assert ui_js.status_code == 200
        assert "useHarshaPlugin" in ui_js.text
        assert client.get(
            "/api/plugins/acme-heavy-tool/ui/../../secret.txt"
        ).status_code in (400, 403, 404)

        # Editor CAN access team-editor-iframe & verify external libs are excluded
        lib_res = client.get("/api/plugins/team-editor-iframe/api/check-libs")
        assert lib_res.status_code == 200
        assert lib_res.json() == {"hasExternal": False}

        # Tokenized iframe asset works even without session cookie
        detail = client.get("/api/plugins/team-editor-iframe").json()
        ptok = detail["uiAssetToken"]
        assert ptok
        client.cookies.clear()
        tok_html = client.get(
            f"/api/plugins/team-editor-iframe/ui-t/{ptok}/web/dist/index.html"
        )
        assert tok_html.status_code == 200
        assert "content-security-policy" in tok_html.headers
        tok_js = client.get(
            f"/api/plugins/team-editor-iframe/ui-t/{ptok}/web/dist/app.js"
        )
        assert tok_js.status_code == 200
        assert (
            client.get(
                "/api/plugins/team-editor-iframe/ui-t/bad.token.sig/web/dist/app.js"
            ).status_code
            == 401
        )

        # Admin lifecycle controls + directories endpoint
        _as(client, sessions["admin-u"])
        dirs_res = client.get("/api/plugins/directories")
        assert dirs_res.status_code == 200
        roles = {d["role"]: d for d in dirs_res.json()["directories"]}
        assert "internal_shared.py" in roles["internal"]["entries"]
        assert "company_secret_sdk.py" in roles["external"]["entries"]

        restart_res = client.post(
            "/api/plugins/acme-heavy-tool/restart", headers=WEB_HEADERS, json={}
        )
        assert restart_res.status_code == 200
        assert restart_res.json()["status"] == "running"

        stop_res = client.post(
            "/api/plugins/acme-heavy-tool/stop", headers=WEB_HEADERS, json={}
        )
        assert stop_res.status_code == 200
        assert stop_res.json()["status"] == "stopped"


def test_marimo_notebook_plugin_end_to_end(tmp_path: Path) -> None:
    sessions = _seed_plugin_users()
    ensure_plugin_directories()

    nb_plugin_dir = tmp_path / "external_repos" / "internal-marimo-app"
    assert (
        plugins_cmd(
            _ns(
                plugins_command="init",
                plugin_id="internal-marimo-app",
                template="marimo-notebook",
                out=nb_plugin_dir,
                name="Internal Marimo App",
                link=True,
            )
        )
        == 0
    )

    manifest = load_plugin_manifest(nb_plugin_dir / PLUGIN_MANIFEST_FILE)
    assert manifest.ui.mode == "marimo"
    assert manifest.backend.runtime == "marimo"
    assert (nb_plugin_dir / "app.py").is_file()

    app = create_app()
    with TestClient(app=app) as client:
        _as(client, sessions["admin-u"])
        detail = client.get("/api/plugins/internal-marimo-app")
        assert detail.status_code == 200
        assert (
            detail.json()["effectiveUiEntryUrl"]
            == "/api/plugins/internal-marimo-app/marimo/"
        )

        # Accessing the Marimo proxy boots the real headless Marimo subprocess and serves HTML
        marimo_res = client.get("/api/plugins/internal-marimo-app/marimo/")
        assert marimo_res.status_code == 200, marimo_res.text
        assert "text/html" in marimo_res.headers.get("content-type", "")
        assert "marimo" in marimo_res.text.lower()

        # Verify worker is running and can be stopped cleanly
        running_detail = client.get("/api/plugins/internal-marimo-app").json()
        assert running_detail["status"] == "running"
        assert running_detail["pid"] is not None

        stop_res = client.post(
            "/api/plugins/internal-marimo-app/stop", headers=WEB_HEADERS, json={}
        )
        assert stop_res.status_code == 200
        assert stop_res.json()["status"] == "stopped"
