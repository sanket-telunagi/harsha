"""End-to-end tests for per-user private IDE Studio and user-scoped plugins.

Verifies:
- Strict per-user project, file, task, live-preview, and user-plugin isolation (zero leakage).
- Same plugin ID collision safety across two different users (separate workers & data dirs).
- Real file CRUD, line-ending preservation, path traversal rejection, and `.git` protection.
- Real task execution: `validate`, `build-ui` (`bun build`), `run-file` (with `lib/internal`),
  `test-backend` (`pytest`), `git`, and policy-gated `shell`.
- Live IDE UI & API preview proxy + tokenized iframe asset URLs + Marimo live preview.
- One-click deploy from IDE to `users/<user_id>/plugins/<plugin_id>/` and `/tools` (`scope="user"`)
  management permissions vs global plugin restrictions.
"""

from __future__ import annotations

import json
from pathlib import Path

from litestar.testing import TestClient
from test_plugins import WEB_HEADERS, _as, _seed_plugin_users

from server.app import create_app
from server.paths import get_data_dir, get_plugins_dir


def _insert_route_before_main(source: str, route_code: str) -> str:
    anchor = 'if __name__ == "__main__":'
    assert anchor in source
    return source.replace(anchor, f"{route_code}\n\n{anchor}")


def _seed_two_users_ide_projects(
    client: TestClient, token_a: str, token_b: str, slug: str
) -> tuple[str, str]:
    """Create a private IDE project for user A and user B with identical slug."""
    _as(client, token_a)
    res_a = client.post(
        "/api/ide/projects",
        headers=WEB_HEADERS,
        json={
            "name": f"Tool {slug} A",
            "slug": slug,
            "description": "Private plugin by A",
            "template": "esm-python-uv",
        },
    )
    assert res_a.status_code in (200, 201), res_a.text
    proj_a = res_a.json()["project"]["id"]

    _as(client, token_b)
    res_b = client.post(
        "/api/ide/projects",
        headers=WEB_HEADERS,
        json={
            "name": f"Tool {slug} B",
            "slug": slug,
            "description": "Private plugin by B",
            "template": "esm-python-uv",
        },
    )
    assert res_b.status_code in (200, 201), res_b.text
    proj_b = res_b.json()["project"]["id"]
    return proj_a, proj_b


def test_ide_per_user_isolation_and_zero_cross_user_leakage() -> None:
    tokens = _seed_plugin_users()
    with TestClient(create_app()) as client:
        # User A bootstraps starter workspace automatically.
        _as(client, tokens["member-u"])
        boot_res = client.get("/api/ide/projects?bootstrap=true")
        assert boot_res.status_code == 200, boot_res.text
        projects_a = boot_res.json()
        assert len(projects_a) == 1
        starter_id = projects_a[0]["id"]

        # User B checks with bootstrap=false and sees zero of User A's projects.
        _as(client, tokens["other-u"])
        list_b = client.get("/api/ide/projects?bootstrap=false")
        assert list_b.status_code == 200
        assert list_b.json() == []

        # User B cannot access User A's project, files, tasks, deploy, or preview routes.
        assert client.get(f"/api/ide/projects/{starter_id}").status_code == 404
        assert (
            client.get(
                f"/api/ide/projects/{starter_id}/file?path=harsha-plugin.json"
            ).status_code
            == 404
        )
        assert (
            client.put(
                f"/api/ide/projects/{starter_id}/files",
                headers=WEB_HEADERS,
                json={"path": "hacked.txt", "content": "nope"},
            ).status_code
            == 404
        )
        assert (
            client.post(
                f"/api/ide/projects/{starter_id}/tasks",
                headers=WEB_HEADERS,
                json={"task": "validate"},
            ).status_code
            == 404
        )
        assert (
            client.post(
                f"/api/ide/projects/{starter_id}/deploy",
                headers=WEB_HEADERS,
            ).status_code
            == 404
        )
        assert (
            client.post(
                f"/api/ide/projects/{starter_id}/preview/start",
                headers=WEB_HEADERS,
            ).status_code
            == 404
        )
        assert (
            client.get(
                f"/api/ide/projects/{starter_id}/preview/ui/index.js"
            ).status_code
            == 404
        )
        assert (
            client.get(f"/api/ide/projects/{starter_id}/preview/api/health").status_code
            == 404
        )


def test_ide_file_crud_and_path_safety() -> None:
    tokens = _seed_plugin_users()
    with TestClient(create_app()) as client:
        _as(client, tokens["member-u"])
        create_res = client.post(
            "/api/ide/projects",
            headers=WEB_HEADERS,
            json={"name": "File Safety", "template": "blank"},
        )
        assert create_res.status_code in (200, 201), create_res.text
        project_id = create_res.json()["project"]["id"]

        # Create, read (LF preserved), rename, delete a normal file.
        write_res = client.put(
            f"/api/ide/projects/{project_id}/files",
            headers=WEB_HEADERS,
            json={"path": "notes/todo.txt", "content": "alpha\nbeta\n"},
        )
        assert write_res.status_code in (200, 201), write_res.text

        read_res = client.get(
            f"/api/ide/projects/{project_id}/file?path=notes/todo.txt"
        )
        assert read_res.status_code == 200
        assert read_res.json()["content"] == "alpha\nbeta\n"

        ren_res = client.post(
            f"/api/ide/projects/{project_id}/files/rename",
            headers=WEB_HEADERS,
            json={"oldPath": "notes/todo.txt", "newPath": "notes/done.txt"},
        )
        assert ren_res.status_code in (200, 201), ren_res.text
        assert (
            client.get(
                f"/api/ide/projects/{project_id}/file?path=notes/done.txt"
            ).json()["content"]
            == "alpha\nbeta\n"
        )
        assert (
            client.get(
                f"/api/ide/projects/{project_id}/file?path=notes/todo.txt"
            ).status_code
            == 404
        )

        del_res = client.post(
            f"/api/ide/projects/{project_id}/files/delete",
            headers=WEB_HEADERS,
            json={"path": "notes/done.txt"},
        )
        assert del_res.status_code in (200, 201), del_res.text
        assert (
            client.get(
                f"/api/ide/projects/{project_id}/file?path=notes/done.txt"
            ).status_code
            == 404
        )

        # Path traversal, Windows absolute drive path, and .git internals are blocked.
        for bad_path, expected_statuses in (
            ("../escape.txt", (400, 422)),
            ("C:/escape.txt", (400, 422)),
            (".git/config", (403,)),
        ):
            bad = client.put(
                f"/api/ide/projects/{project_id}/files",
                headers=WEB_HEADERS,
                json={"path": bad_path, "content": "bad"},
            )
            assert bad.status_code in expected_statuses, (bad_path, bad.text)


def test_ide_tasks_build_run_test_git_and_shell_policy() -> None:
    tokens = _seed_plugin_users()
    with TestClient(create_app()) as client:
        _as(client, tokens["member-u"])
        create_res = client.post(
            "/api/ide/projects",
            headers=WEB_HEADERS,
            json={
                "name": "Build & Run Demo",
                "slug": "build-run-demo",
                "template": "esm-python-uv",
            },
        )
        assert create_res.status_code in (200, 201), create_res.text
        project_id = create_res.json()["project"]["id"]

        # 1. Manifest validate
        val_res = client.post(
            f"/api/ide/projects/{project_id}/tasks",
            headers=WEB_HEADERS,
            json={"task": "validate"},
        )
        assert val_res.status_code in (200, 201), val_res.text
        assert val_res.json()["exitCode"] == 0, val_res.json()

        # 2. Customize web/src/index.tsx and run real UI production build
        ui_src = client.get(
            f"/api/ide/projects/{project_id}/file?path=web/src/index.tsx"
        )
        assert ui_src.status_code == 200
        patched_tsx = (
            ui_src.json()["content"]
            + "\nexport const CUSTOM_MARKER = 'CUSTOM_UI_MARKER_987';\n"
        )
        assert client.put(
            f"/api/ide/projects/{project_id}/files",
            headers=WEB_HEADERS,
            json={"path": "web/src/index.tsx", "content": patched_tsx},
        ).status_code in (200, 201)
        build_res = client.post(
            f"/api/ide/projects/{project_id}/tasks",
            headers=WEB_HEADERS,
            json={"task": "build-ui"},
        )
        assert build_res.status_code in (200, 201), build_res.text
        assert build_res.json()["exitCode"] == 0, build_res.json()

        dist_js = client.get(
            f"/api/ide/projects/{project_id}/file?path=web/dist/index.js"
        )
        assert dist_js.status_code == 200, dist_js.text
        assert "CUSTOM_UI_MARKER_987" in dist_js.json()["content"]

        # 3. Write project module + shared internal lib module and run-file
        from server.paths import get_internal_lib_dir

        internal_lib = get_internal_lib_dir()
        internal_lib.mkdir(parents=True, exist_ok=True)
        (internal_lib / "shared_internal_greeter.py").write_text(
            "def greet(who: str) -> str:\n    return f'hello:{who}'\n",
            encoding="utf-8",
        )
        assert client.put(
            f"/api/ide/projects/{project_id}/files",
            headers=WEB_HEADERS,
            json={
                "path": "backend/local_helper.py",
                "content": "def tag(x: str) -> str:\n    return f'[{x}]'\n",
            },
        ).status_code in (200, 201)
        assert client.put(
            f"/api/ide/projects/{project_id}/files",
            headers=WEB_HEADERS,
            json={
                "path": "backend/check_run.py",
                "content": (
                    "from shared_internal_greeter import greet\n"
                    "from backend.local_helper import tag\n"
                    "print(tag(greet('ide')))\n"
                ),
            },
        ).status_code in (200, 201)
        run_res = client.post(
            f"/api/ide/projects/{project_id}/tasks",
            headers=WEB_HEADERS,
            json={"task": "run-file", "filePath": "backend/check_run.py"},
        )
        assert run_res.status_code in (200, 201), run_res.text
        assert run_res.json()["exitCode"] == 0, run_res.json()
        assert "[hello:ide]" in run_res.json()["stdout"]

        # 4. Write & run backend pytest test
        assert client.put(
            f"/api/ide/projects/{project_id}/files",
            headers=WEB_HEADERS,
            json={
                "path": "tests/test_sample.py",
                "content": (
                    "from shared_internal_greeter import greet\n"
                    "def test_greet():\n"
                    "    assert greet('pytest') == 'hello:pytest'\n"
                ),
            },
        ).status_code in (200, 201)
        test_res = client.post(
            f"/api/ide/projects/{project_id}/tasks",
            headers=WEB_HEADERS,
            json={"task": "test-backend"},
        )
        assert test_res.status_code in (200, 201), test_res.text
        assert test_res.json()["exitCode"] == 0, test_res.json()

        # 5. Per-project isolated Git workflow (author identity injected from actor)
        for git_args in (
            ["init"],
            ["add", "-A"],
            ["commit", "-m", "Initial private plugin"],
            ["status", "--short"],
        ):
            g = client.post(
                f"/api/ide/projects/{project_id}/tasks",
                headers=WEB_HEADERS,
                json={"task": "git", "args": git_args},
            )
            assert g.status_code in (200, 201), (git_args, g.text)
            assert g.json()["exitCode"] == 0, (git_args, g.json())

        # 6. Shell policy: non-admin receives 403 when shell_mode="admin"; admin succeeds.
        denied_shell = client.post(
            f"/api/ide/projects/{project_id}/tasks",
            headers=WEB_HEADERS,
            json={"task": "shell", "command": "echo hi"},
        )
        assert denied_shell.status_code == 403

        _as(client, tokens["admin-u"])
        admin_proj = client.post(
            "/api/ide/projects",
            headers=WEB_HEADERS,
            json={"name": "Admin Shell", "template": "blank"},
        ).json()["project"]["id"]
        ok_shell = client.post(
            f"/api/ide/projects/{admin_proj}/tasks",
            headers=WEB_HEADERS,
            json={"task": "shell", "command": "echo ADMIN_SHELL_OK"},
        )
        assert ok_shell.status_code in (200, 201), ok_shell.text
        assert ok_shell.json()["exitCode"] == 0, ok_shell.json()
        assert "ADMIN_SHELL_OK" in ok_shell.json()["stdout"]


def test_ide_live_preview_deploy_and_user_vs_global_permissions() -> None:
    tokens = _seed_plugin_users()

    # Seed one global plugin under data/plugins so we can verify non-admin cannot restart global plugins.
    global_dir = get_plugins_dir() / "global-system-tool"
    global_dir.mkdir(parents=True, exist_ok=True)
    (global_dir / "harsha-plugin.json").write_text(
        json.dumps(
            {
                "id": "global-system-tool",
                "name": "Global System Tool",
                "version": "1.0.0",
                "ui": {"mode": "none"},
                "backend": {
                    "runtime": "python",
                    "command": ["python", "-m", "backend.main"],
                },
            }
        ),
        encoding="utf-8",
    )
    (global_dir / "backend").mkdir(exist_ok=True)
    (global_dir / "backend" / "main.py").write_text(
        "from harsha_plugin_sdk import HarshaPluginApp, PluginRequest\n"
        "app = HarshaPluginApp(name='global-system-tool', version='1.0.0')\n"
        "@app.get('/ping')\n"
        "async def ping(req: PluginRequest):\n"
        "    return {'scope': 'global'}\n"
        "if __name__ == '__main__':\n"
        "    app.run()\n",
        encoding="utf-8",
    )

    with TestClient(create_app()) as client:
        # Non-admin sees global plugin, cannot restart/stop it (403).
        _as(client, tokens["member-u"])
        assert (
            client.post(
                "/api/plugins/global-system-tool/restart",
                headers=WEB_HEADERS,
            ).status_code
            == 403
        )

        # Member creates a private IDE project with custom backend & UI.
        create_res = client.post(
            "/api/ide/projects",
            headers=WEB_HEADERS,
            json={
                "name": "Member Live Tool",
                "slug": "member-live-tool",
                "template": "esm-python-uv",
            },
        )
        assert create_res.status_code in (200, 201), create_res.text
        project_id = create_res.json()["project"]["id"]

        # Patch backend to add a predictable /echo route.
        backend_src = client.get(
            f"/api/ide/projects/{project_id}/file?path=backend/main.py"
        ).json()["content"]
        patched_backend = _insert_route_before_main(
            backend_src,
            "@app.get('/echo')\n"
            "async def preview_echo(req: PluginRequest):\n"
            "    return {'preview': 'live', 'owner': 'member-u'}",
        )
        assert client.put(
            f"/api/ide/projects/{project_id}/files",
            headers=WEB_HEADERS,
            json={"path": "backend/main.py", "content": patched_backend},
        ).status_code in (200, 201)

        # Start live IDE preview (auto-builds UI + spawns preview worker).
        prev_res = client.post(
            f"/api/ide/projects/{project_id}/preview/start?rebuild_ui=true",
            headers=WEB_HEADERS,
        )
        assert prev_res.status_code in (200, 201), prev_res.text
        prev_body = prev_res.json()
        assert prev_body["status"] == "running", prev_body
        ptok = prev_body["uiAssetToken"]
        assert ptok

        # Cookie-authenticated UI asset & cookieless tokenized iframe asset both work.
        asset_res = client.get(
            f"/api/ide/projects/{project_id}/preview/ui/web/dist/index.js"
        )
        assert asset_res.status_code == 200, asset_res.text
        tok_asset_res = client.get(
            f"/api/ide/projects/{project_id}/preview/ui-t/{ptok}/web/dist/index.js"
        )
        assert tok_asset_res.status_code == 200, tok_asset_res.text

        # Preview API proxy reaches the live IDE worker.
        echo_res = client.get(f"/api/ide/projects/{project_id}/preview/api/echo")
        assert echo_res.status_code == 200, echo_res.text
        assert echo_res.json() == {"preview": "live", "owner": "member-u"}

        # Stop live IDE preview cleanly.
        stop_prev = client.post(
            f"/api/ide/projects/{project_id}/preview/stop",
            headers=WEB_HEADERS,
        )
        assert stop_prev.status_code in (200, 201), stop_prev.text
        assert stop_prev.json()["status"] == "stopped", stop_prev.json()

        # One-click deploy into user's private plugin directory.
        deploy_res = client.post(
            f"/api/ide/projects/{project_id}/deploy",
            headers=WEB_HEADERS,
        )
        assert deploy_res.status_code in (200, 201), deploy_res.text
        dep = deploy_res.json()
        assert dep["pluginId"] == "member-live-tool"
        assert dep["route"] == "/tools/p/member-live-tool"

        # Listed in /api/plugins for member-u with scope="user".
        plugins_a = client.get("/api/plugins").json()
        mine = [p for p in plugins_a if p["id"] == "member-live-tool"]
        assert len(mine) == 1
        assert mine[0]["scope"] == "user"
        assert mine[0]["ownerUserId"] == "member-u"

        # Deployed personal plugin serves UI + runs live API.
        assert (
            client.get("/api/plugins/member-live-tool/ui/web/dist/index.js").status_code
            == 200
        )
        deployed_echo = client.get("/api/plugins/member-live-tool/api/echo")
        assert deployed_echo.status_code == 200, deployed_echo.text
        assert deployed_echo.json() == {"preview": "live", "owner": "member-u"}

        # Member can restart and stop their OWN user-scoped plugin.
        assert client.post(
            "/api/plugins/member-live-tool/restart",
            headers=WEB_HEADERS,
        ).status_code in (200, 201)
        assert client.post(
            "/api/plugins/member-live-tool/stop",
            headers=WEB_HEADERS,
        ).status_code in (200, 201)

        # User B does NOT see member-u's personal plugin anywhere.
        _as(client, tokens["other-u"])
        plugins_b = client.get("/api/plugins").json()
        assert all(p["id"] != "member-live-tool" for p in plugins_b)
        assert client.get("/api/plugins/member-live-tool").status_code == 404
        assert (
            client.get("/api/plugins/member-live-tool/ui/web/dist/index.js").status_code
            == 404
        )
        assert client.get("/api/plugins/member-live-tool/api/echo").status_code == 404
        assert (
            client.post(
                "/api/plugins/member-live-tool/restart",
                headers=WEB_HEADERS,
            ).status_code
            == 404
        )


def test_same_plugin_id_collision_isolation_between_two_users() -> None:
    tokens = _seed_plugin_users()
    with TestClient(create_app()) as client:
        proj_a, proj_b = _seed_two_users_ide_projects(
            client, tokens["member-u"], tokens["other-u"], slug="shared-tool-id"
        )

        for tok, pid, user_id in (
            (tokens["member-u"], proj_a, "member-u"),
            (tokens["other-u"], proj_b, "other-u"),
        ):
            _as(client, tok)
            backend_src = client.get(
                f"/api/ide/projects/{pid}/file?path=backend/main.py"
            ).json()["content"]
            whoami_route = (
                "@app.get('/whoami')\n"
                "async def whoami(req: PluginRequest):\n"
                f"    marker = app.data_dir / 'owner.txt'\n"
                f"    marker.write_text('{user_id}', encoding='utf-8')\n"
                f"    return {{'owner': '{user_id}', 'dataDir': str(app.data_dir)}}"
            )
            assert client.put(
                f"/api/ide/projects/{pid}/files",
                headers=WEB_HEADERS,
                json={
                    "path": "backend/main.py",
                    "content": _insert_route_before_main(backend_src, whoami_route),
                },
            ).status_code in (200, 201)
            dep = client.post(f"/api/ide/projects/{pid}/deploy", headers=WEB_HEADERS)
            assert dep.status_code in (200, 201), dep.text

        # Calling the SAME /api/plugins/shared-tool-id/api/whoami hits isolated workers and data dirs!
        _as(client, tokens["member-u"])
        res_a = client.get("/api/plugins/shared-tool-id/api/whoami")
        assert res_a.status_code == 200, res_a.text
        body_a = res_a.json()
        assert body_a["owner"] == "member-u"

        _as(client, tokens["other-u"])
        res_b = client.get("/api/plugins/shared-tool-id/api/whoami")
        assert res_b.status_code == 200, res_b.text
        body_b = res_b.json()
        assert body_b["owner"] == "other-u"

        assert Path(body_a["dataDir"]) != Path(body_b["dataDir"])
        assert (
            get_data_dir()
            / "users"
            / "member-u"
            / "plugin_data"
            / "shared-tool-id"
            / "owner.txt"
        ).read_text(encoding="utf-8") == "member-u"
        assert (
            get_data_dir()
            / "users"
            / "other-u"
            / "plugin_data"
            / "shared-tool-id"
            / "owner.txt"
        ).read_text(encoding="utf-8") == "other-u"


def test_ide_marimo_notebook_preview_and_deploy() -> None:
    tokens = _seed_plugin_users()
    with TestClient(create_app()) as client:
        _as(client, tokens["member-u"])
        create_res = client.post(
            "/api/ide/projects",
            headers=WEB_HEADERS,
            json={
                "name": "Private Marimo Notebook",
                "slug": "private-marimo-nb",
                "template": "marimo-notebook",
            },
        )
        assert create_res.status_code in (200, 201), create_res.text
        project_id = create_res.json()["project"]["id"]

        prev_res = client.post(
            f"/api/ide/projects/{project_id}/preview/start?marimo_mode=edit",
            headers=WEB_HEADERS,
        )
        assert prev_res.status_code in (200, 201), prev_res.text
        assert prev_res.json()["status"] == "running", prev_res.json()

        marimo_page = client.get(f"/api/ide/projects/{project_id}/preview/marimo/")
        assert marimo_page.status_code == 200, marimo_page.text
        assert "<html" in marimo_page.text.lower()

        assert client.post(
            f"/api/ide/projects/{project_id}/preview/stop",
            headers=WEB_HEADERS,
        ).status_code in (200, 201)

        # Deploy personal Marimo plugin as user-scoped plugin.
        dep = client.post(
            f"/api/ide/projects/{project_id}/deploy",
            headers=WEB_HEADERS,
        )
        assert dep.status_code in (200, 201), dep.text
        assert dep.json()["pluginId"] == "private-marimo-nb"

        detail = client.get("/api/plugins/private-marimo-nb")
        assert detail.status_code == 200, detail.text
        detail_json = detail.json()
        assert detail_json["scope"] == "user"
        assert detail_json["ui"]["mode"] == "marimo"
        assert detail_json["backendRuntime"] == "marimo"
