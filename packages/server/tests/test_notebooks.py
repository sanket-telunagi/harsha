from __future__ import annotations

import asyncio
import time
from typing import Any

from litestar.testing import TestClient
from seed import WEB_HEADERS, member, person, team

from server.app import create_app
from server.auth.actor import Actor
from server.notebooks.paths import notebook_file_path
from server.scheduler.executors.marimo import MarimoExecutor
from server.scheduler.repository import ScheduledJobRow


def _seed_team_users() -> dict[str, Any]:
    alice = person("alice@example.com", with_team=False)
    carol = person("carol@example.com", with_team=False)
    bob = person("bob@example.com", with_team=False)
    outsider = person("dave@example.com", with_team=True)

    tid = team("Data Platform", alice.user_id)
    member(tid, alice.user_id, "owner")
    member(tid, carol.user_id, "member")
    member(tid, bob.user_id, "member")

    # Bind active team to sessions
    from seed import execute

    execute(
        "UPDATE sessions SET team_id = ? WHERE user_id IN (?, ?, ?)",
        (tid, alice.user_id, carol.user_id, bob.user_id),
    )
    return {
        "team_id": tid,
        "alice": alice,
        "carol": carol,
        "bob": bob,
        "outsider": outsider,
    }


def _as(client: TestClient[Any], session_token: str) -> None:
    client.cookies.clear()
    client.cookies["tester_session"] = session_token


def test_notebook_crud_and_storage() -> None:
    env = _seed_team_users()
    alice = env["alice"]

    with TestClient(app=create_app()) as client:
        _as(client, alice.session)

        res = client.post(
            "/api/notebooks",
            headers=WEB_HEADERS,
            json={
                "title": "Customer Health Analysis",
                "description": "Joins Postgres and Couchbase metrics",
                "template": "connections",
                "tags": ["analytics", "sql"],
            },
        )
        assert res.status_code == 201, res.text
        nb = res.json()["notebook"]
        nb_id = nb["id"]
        assert nb["title"] == "Customer Health Analysis"
        assert nb["canEdit"] is True
        assert nb["canRun"] is True
        assert nb["canManage"] is True
        assert nb["isOwner"] is True
        assert "import tester" in nb["sourceCode"]

        stored_file = notebook_file_path(nb_id)
        assert stored_file.is_file()

        # Update source code & metadata
        updated_code = nb["sourceCode"] + "\n# saved from test\n"
        patch_res = client.patch(
            f"/api/notebooks/{nb_id}",
            headers=WEB_HEADERS,
            json={"title": "Customer Health v2", "sourceCode": updated_code},
        )
        assert patch_res.status_code == 200, patch_res.text
        assert patch_res.json()["notebook"]["title"] == "Customer Health v2"
        assert "# saved from test" in stored_file.read_text(encoding="utf-8")

        # Export .py
        exp_res = client.get(f"/api/notebooks/{nb_id}/export")
        assert exp_res.status_code == 200
        assert "# saved from test" in exp_res.text

        # Delete removes DB row and disk storage
        del_res = client.delete(f"/api/notebooks/{nb_id}", headers=WEB_HEADERS)
        assert del_res.status_code == 200
        assert not stored_file.exists()

        gone = client.get(f"/api/notebooks/{nb_id}")
        assert gone.status_code == 404


def test_notebook_ms_style_sharing_and_rbac() -> None:
    env = _seed_team_users()
    alice = env["alice"]
    carol = env["carol"]  # team editor
    bob = env["bob"]  # team member
    outsider = env["outsider"]

    with TestClient(app=create_app()) as client:
        _as(client, alice.session)
        create_res = client.post(
            "/api/notebooks",
            headers=WEB_HEADERS,
            json={"title": "Revenue Pipeline", "template": "blank"},
        )
        assert create_res.status_code == 201
        nb_id = create_res.json()["notebook"]["id"]

        # Private: invisible to Carol, Bob, and Outsider
        for person_obj in (carol, bob, outsider):
            _as(client, person_obj.session)
            assert client.get(f"/api/notebooks/{nb_id}").status_code == 404
            assert all(
                item["id"] != nb_id
                for item in client.get("/api/notebooks").json()["notebooks"]
            )

        # Search shareable users prioritizes active team members
        _as(client, alice.session)
        users_res = client.get("/api/notebooks/share-users")
        assert users_res.status_code == 200
        found_users = {u["email"]: u for u in users_res.json()["users"]}
        assert found_users["carol@example.com"]["inActiveTeam"] is True
        assert found_users["bob@example.com"]["teamRole"] == "member"

        # 1) Share with team: "run" (team members can run app only, no sourceCode)
        share_res = client.put(
            f"/api/notebooks/{nb_id}/sharing",
            headers=WEB_HEADERS,
            json={"visibility": "team", "teamAccess": "run"},
        )
        assert share_res.status_code == 200, share_res.text
        assert share_res.json()["notebook"]["teamAccess"] == "run"

        _as(client, bob.session)
        bob_detail = client.get(f"/api/notebooks/{nb_id}")
        assert bob_detail.status_code == 200
        assert bob_detail.json()["notebook"]["canRun"] is True
        assert bob_detail.json()["notebook"]["canEdit"] is False
        assert bob_detail.json()["notebook"]["sourceCode"] is None

        # Bob cannot edit code or start edit session
        assert (
            client.patch(
                f"/api/notebooks/{nb_id}",
                headers=WEB_HEADERS,
                json={"title": "Hacked"},
            ).status_code
            == 403
        )
        assert (
            client.post(
                f"/api/notebooks/{nb_id}/session/start",
                headers=WEB_HEADERS,
                json={"mode": "edit"},
            ).status_code
            == 403
        )

        # 2) Switch team_access to "editors_edit": Bob (member) stays run-only,
        #    while team owner / editor roles (and direct edit grants) can edit.
        _as(client, alice.session)
        assert (
            client.put(
                f"/api/notebooks/{nb_id}/sharing",
                headers=WEB_HEADERS,
                json={"visibility": "team", "teamAccess": "editors_edit"},
            ).status_code
            == 200
        )

        # Grant Carol explicit edit permission while Bob stays on team "run"
        assert (
            client.post(
                f"/api/notebooks/{nb_id}/shares",
                headers=WEB_HEADERS,
                json={"userIdOrEmail": "carol@example.com", "permission": "edit"},
            ).status_code
            == 200
        )

        _as(client, carol.session)
        carol_detail = client.get(f"/api/notebooks/{nb_id}").json()["notebook"]
        assert carol_detail["canEdit"] is True
        assert carol_detail["sourceCode"] is not None

        _as(client, bob.session)
        bob_detail2 = client.get(f"/api/notebooks/{nb_id}").json()["notebook"]
        assert bob_detail2["canEdit"] is False
        assert bob_detail2["canRun"] is True

        # 3) Switch team_access to "edit": all team members (including Bob) can edit
        _as(client, alice.session)
        assert (
            client.put(
                f"/api/notebooks/{nb_id}/sharing",
                headers=WEB_HEADERS,
                json={"visibility": "team", "teamAccess": "edit"},
            ).status_code
            == 200
        )
        _as(client, bob.session)
        assert (
            client.get(f"/api/notebooks/{nb_id}").json()["notebook"]["canEdit"] is True
        )

        # 4) Direct user share upgrades Bob to "edit", even when general visibility goes back to "private"
        _as(client, alice.session)
        assert (
            client.delete(
                f"/api/notebooks/{nb_id}/shares/{carol.user_id}", headers=WEB_HEADERS
            ).status_code
            == 200
        )
        assert (
            client.put(
                f"/api/notebooks/{nb_id}/sharing",
                headers=WEB_HEADERS,
                json={"visibility": "private", "teamAccess": "none"},
            ).status_code
            == 200
        )
        grant_res = client.post(
            f"/api/notebooks/{nb_id}/shares",
            headers=WEB_HEADERS,
            json={"userIdOrEmail": "bob@example.com", "permission": "edit"},
        )
        assert grant_res.status_code == 200
        assert len(grant_res.json()["shares"]) == 1

        _as(client, bob.session)
        assert (
            client.get(f"/api/notebooks/{nb_id}").json()["notebook"]["canEdit"] is True
        )

        # Carol lost access once visibility went private and she had no direct share
        _as(client, carol.session)
        assert client.get(f"/api/notebooks/{nb_id}").status_code == 404

        # Revoke Bob's direct share
        _as(client, alice.session)
        rev_res = client.delete(
            f"/api/notebooks/{nb_id}/shares/{bob.user_id}", headers=WEB_HEADERS
        )
        assert rev_res.status_code == 200
        assert rev_res.json()["shares"] == []

        _as(client, bob.session)
        assert client.get(f"/api/notebooks/{nb_id}").status_code == 404


def test_ephemeral_token_isolation_and_shared_connections() -> None:
    env = _seed_team_users()
    alice = env["alice"]
    bob = env["bob"]

    with TestClient(app=create_app()) as client:
        # Alice creates one private connection and one team-shared read-only connection
        _as(client, alice.session)
        priv_res = client.post(
            "/api/workbook/connections",
            headers=WEB_HEADERS,
            json={
                "name": "Alice Private PG",
                "engine": "postgres",
                "password": "secret-password",
                "postgres": {
                    "host": "db.internal.example",
                    "port": 5432,
                    "database": "app",
                    "username": "alice",
                },
            },
        )
        assert priv_res.status_code == 201, priv_res.text

        shared_res = client.post(
            "/api/workbook/connections",
            headers=WEB_HEADERS,
            json={
                "name": "Team ReadOnly PG",
                "engine": "postgres",
                "password": "team-secret-password",
                "postgres": {
                    "host": "ro.internal.example",
                    "port": 5432,
                    "database": "analytics",
                    "username": "readonly_svc",
                },
            },
        )
        assert shared_res.status_code == 201, shared_res.text
        shared_id = shared_res.json()["connection"]["id"]

        assert (
            client.put(
                f"/api/workbook/connections/{shared_id}/sharing",
                headers=WEB_HEADERS,
                json={"visibility": "team", "teamAccess": "query"},
            ).status_code
            == 200
        )

        # Register an ephemeral notebook kernel token for Bob
        nb_svc = client.app.state.notebooks
        bob_actor = Actor(
            user_id=bob.user_id,
            email=bob.email,
            full_name="Bob",
            platform_role="member",
            team_id=env["team_id"],
            team_role="member",
            credential="session",
            credential_id="nb-session-bob",
            scopes=frozenset({"auth.me"}),
        )
        bob_token = nb_svc.supervisor.register_ephemeral_token(bob_actor)

        # Using Bob's token, only Team ReadOnly PG is visible (and credentials are never returned)
        conn_list = client.get(
            "/api/workbook/connections",
            headers={"authorization": f"Bearer {bob_token}"},
        )
        assert conn_list.status_code == 200, conn_list.text
        names = [c["name"] for c in conn_list.json()["connections"]]
        assert "Team ReadOnly PG" in names
        assert "Alice Private PG" not in names
        assert "team-secret-password" not in conn_list.text

        # Revoking the token immediately blocks access
        nb_svc.supervisor.revoke_ephemeral_token(bob_token)
        revoked_res = client.get(
            "/api/workbook/connections",
            headers={"authorization": f"Bearer {bob_token}"},
        )
        assert revoked_res.status_code == 401


def test_live_marimo_subprocess_and_http_proxy() -> None:
    env = _seed_team_users()
    alice = env["alice"]
    bob = env["bob"]

    with TestClient(app=create_app()) as client:
        _as(client, alice.session)
        nb_res = client.post(
            "/api/notebooks",
            headers=WEB_HEADERS,
            json={
                "title": "Live Proxy Test",
                "template": "blank",
                "visibility": "team",
                "teamAccess": "run",
            },
        )
        assert nb_res.status_code == 201
        nb_id = nb_res.json()["notebook"]["id"]

        # Start Marimo edit session as Alice
        start_res = client.post(
            f"/api/notebooks/{nb_id}/session/start",
            headers=WEB_HEADERS,
            json={"mode": "edit"},
        )
        assert start_res.status_code == 200, start_res.text
        session_view = start_res.json()["session"]
        assert session_view["running"] is True
        assert session_view["mode"] == "edit"

        # Proxy serves Marimo HTML to Alice
        proxy_res = client.get(f"/api/notebooks/{nb_id}/proxy/edit/")
        assert proxy_res.status_code == 200
        assert "marimo" in proxy_res.text.lower()

        # Bob (run-only) cannot hit edit proxy
        _as(client, bob.session)
        assert client.get(f"/api/notebooks/{nb_id}/proxy/edit/").status_code == 403

        # Bob CAN start and access run mode (App Mode)
        bob_run_start = client.post(
            f"/api/notebooks/{nb_id}/session/start",
            headers=WEB_HEADERS,
            json={"mode": "run"},
        )
        assert bob_run_start.status_code == 200, bob_run_start.text
        assert bob_run_start.json()["session"]["mode"] == "run"
        bob_run_proxy = client.get(f"/api/notebooks/{nb_id}/proxy/run/")
        assert bob_run_proxy.status_code == 200
        assert "marimo" in bob_run_proxy.text.lower()
        assert (
            client.post(
                f"/api/notebooks/{nb_id}/session/stop", headers=WEB_HEADERS
            ).status_code
            == 200
        )

        # Stop Alice's session
        _as(client, alice.session)
        stop_res = client.post(
            f"/api/notebooks/{nb_id}/session/stop", headers=WEB_HEADERS
        )
        assert stop_res.status_code == 200


def test_marimo_scheduler_executor() -> None:
    env = _seed_team_users()
    alice = env["alice"]
    tid = env["team_id"]

    with TestClient(app=create_app()) as client:
        _as(client, alice.session)
        code = (
            "import marimo\n"
            "app = marimo.App()\n\n"
            "@app.cell\n"
            "def _():\n"
            "    import marimo as mo\n"
            "    import tester\n"
            "    assert callable(tester.connections.list)\n"
            "    print('MARIMO_EXEC_OK')\n"
            "    return (mo,)\n"
        )
        nb_res = client.post(
            "/api/notebooks",
            headers=WEB_HEADERS,
            json={"title": "Scheduled Report", "sourceCode": code},
        )
        assert nb_res.status_code == 201
        nb_id = nb_res.json()["notebook"]["id"]

        nb_svc = client.app.state.notebooks
        executor = MarimoExecutor(lambda: nb_svc)
        now = int(time.time() * 1000)
        job = ScheduledJobRow(
            id="job-marimo-1",
            team_id=tid,
            name="Run Report",
            description="",
            subsystem="marimo",
            target_id=nb_id,
            cron_expression="0 * * * *",
            timezone="UTC",
            one_shot_at=None,
            enabled=True,
            catchup_policy="coalesce",
            concurrency_policy="forbid",
            max_retries=0,
            retry_delay_seconds=60,
            timeout_seconds=60,
            config_encrypted=b"",
            key_version=1,
            created_by=alice.user_id,
            created_at=now,
            updated_at=now,
            last_run_at=None,
            last_run_status=None,
            next_run_at=None,
            locked_until=None,
            locked_by=None,
        )
        result = asyncio.run(executor.execute(job, {"notebookId": nb_id}))
        assert result.success is True, result.logs
        assert result.exit_code == 0


def test_notebook_tool_app_template_and_sdk_tools_bridge() -> None:
    env = _seed_team_users()
    alice = env["alice"]
    tid = env["team_id"]

    with TestClient(app=create_app()) as client:
        _as(client, alice.session)
        nb_res = client.post(
            "/api/notebooks",
            headers=WEB_HEADERS,
            json={
                "title": "Gallery Marimo Tool",
                "template": "tool_app",
                "defaultMode": "run",
                "visibility": "team",
                "teamAccess": "run",
            },
        )
        assert nb_res.status_code == 201, nb_res.text
        nb = nb_res.json()["notebook"]
        assert "mo.ui.dropdown" in nb["sourceCode"]
        assert ".form(" in nb["sourceCode"]
        assert "tester.tools.list()" in nb["sourceCode"]

        # Create a custom tool to invoke via tst_nb_ token
        ct_res = client.post(
            "/api/custom-tools",
            headers=WEB_HEADERS,
            json={
                "name": "Echo Helper",
                "visibility": "private",
                "layout": {
                    "id": "root",
                    "type": "container",
                    "containerType": "stack",
                    "props": {"direction": "vertical", "gap": 12},
                    "children": [],
                },
                "backendScript": {
                    "runtime": "python",
                    "code": "async def run(ctx):\n    return {'echo': ctx.inputs.get('msg', 'ok')}\n",
                    "timeoutSeconds": 10,
                },
            },
        )
        assert ct_res.status_code == 201, ct_res.text
        ct_id = ct_res.json()["id"]

        # Register ephemeral notebook kernel token for Alice
        nb_svc = client.app.state.notebooks
        alice_actor = Actor(
            user_id=alice.user_id,
            email=alice.email,
            full_name="Alice",
            platform_role="member",
            team_id=tid,
            team_role="owner",
            credential="session",
            credential_id="sess-nb-sdk",
            scopes=frozenset({"auth.me"}),
        )
        nb_token = nb_svc.supervisor.register_ephemeral_token(alice_actor)
        try:
            client.cookies.clear()
            headers = {"authorization": f"Bearer {nb_token}"}
            list_res = client.get("/api/notebooks/sdk/tools", headers=headers)
            assert list_res.status_code == 200, list_res.text
            names = {t["name"] for t in list_res.json()["tools"]}
            assert "whoami" in names

            call_res = client.post(
                "/api/notebooks/sdk/tools/whoami",
                headers=headers,
                json={"arguments": {}},
            )
            assert call_res.status_code == 200, call_res.text
            assert call_res.json()["user"]["id"] == alice.user_id

            # Invoke custom tool using the same tst_nb_ kernel token
            run_ct = client.post(
                f"/api/custom-tools/{ct_id}/execute",
                headers=headers,
                json={"action": "run", "parameters": {"msg": "hello-marimo"}},
            )
            assert run_ct.status_code in (200, 201), run_ct.text
            assert run_ct.json()["result"] == {"echo": "hello-marimo"}
        finally:
            nb_svc.supervisor.revoke_ephemeral_token(nb_token)


def test_headless_notebook_execution_and_rbac() -> None:
    env = _seed_team_users()
    alice = env["alice"]
    outsider = env["outsider"]

    reactive_code = """import marimo

app = marimo.App(width="medium")


@app.cell
def _():
    import marimo as mo
    return (mo,)


@app.cell
def _(mo):
    slider = mo.ui.slider(1, 20, value=4, label="Count")
    text_in = mo.ui.text(value="alpha", label="Tag")
    mo.vstack([slider, text_in])
    return slider, text_in


@app.cell
def _(mo, slider, text_in):
    doubled = int(slider.value) * 2
    mo.vstack([
        mo.stat(value=str(doubled), label="Doubled"),
        mo.callout(f"Running for {text_in.value}", kind="info"),
        mo.md(f"### Tag: {text_in.value}"),
        mo.ui.table([{"tag": text_in.value, "count": int(slider.value), "doubled": doubled}], label="Summary"),
    ])
    return (doubled,)


if __name__ == "__main__":
    app.run()
"""

    with TestClient(app=create_app()) as client:
        _as(client, alice.session)
        nb_res = client.post(
            "/api/notebooks",
            headers=WEB_HEADERS,
            json={
                "title": "Headless Reactive Tool",
                "template": "blank",
                "visibility": "private",
            },
        )
        assert nb_res.status_code == 201, nb_res.text
        nb_id = nb_res.json()["notebook"]["id"]

        put_res = client.patch(
            f"/api/notebooks/{nb_id}",
            headers=WEB_HEADERS,
            json={"sourceCode": reactive_code},
        )
        assert put_res.status_code == 200, put_res.text

        # Default headless run (zero iframe, native structured blocks & controls)
        run1 = client.post(
            f"/api/notebooks/{nb_id}/headless-run",
            headers=WEB_HEADERS,
            json={},
        )
        assert run1.status_code == 200, run1.text
        data1 = run1.json()
        assert data1["success"] is True, data1.get("error")
        ctrl_labels = {c["label"]: c for c in data1["controls"]}
        assert "Count" in ctrl_labels
        assert "Tag" in ctrl_labels
        blocks1 = data1["blocks"]
        stats1 = [b for b in blocks1 if b["type"] == "stat"]
        assert any(
            b.get("label") == "Doubled" and str(b.get("value")) == "8" for b in stats1
        ), blocks1
        tables1 = [b for b in blocks1 if b["type"] == "table"]
        assert tables1 and tables1[0]["rows"][0]["tag"] == "alpha", tables1

        # Re-run with submitted interactive parameter overrides
        run2 = client.post(
            f"/api/notebooks/{nb_id}/headless-run",
            headers=WEB_HEADERS,
            json={"params": {"Count": 9, "Tag": "beta"}},
        )
        assert run2.status_code == 200, run2.text
        data2 = run2.json()
        assert data2["success"] is True, data2.get("error")
        stats2 = [b for b in data2["blocks"] if b["type"] == "stat"]
        assert any(
            b.get("label") == "Doubled" and str(b.get("value")) == "18" for b in stats2
        ), stats2
        tables2 = [b for b in data2["blocks"] if b["type"] == "table"]
        assert tables2 and tables2[0]["rows"][0]["tag"] == "beta", tables2

        # RBAC: outsider cannot execute Alice's private notebook headlessly
        _as(client, outsider.session)
        denied = client.post(
            f"/api/notebooks/{nb_id}/headless-run",
            headers=WEB_HEADERS,
            json={},
        )
        assert denied.status_code in (403, 404), denied.text


def test_inprocess_marimo_asgi_notebooks_and_custom_tools() -> None:
    import re

    env = _seed_team_users()
    alice = env["alice"]
    bob = env["bob"]
    outsider = env["outsider"]

    with TestClient(app=create_app()) as client:
        _as(client, alice.session)

        # 1. Create a team-shared (run-only) notebook
        nb_res = client.post(
            "/api/notebooks",
            headers=WEB_HEADERS,
            json={
                "title": "In-Process Marimo NB",
                "template": "blank",
                "visibility": "team",
                "teamAccess": "run",
            },
        )
        assert nb_res.status_code == 201, nb_res.text
        nb_id = nb_res.json()["notebook"]["id"]

        # Trailing-slash redirect on both in-process and external proxy root
        r_redir = client.get(
            f"/api/marimo/notebooks/{nb_id}/edit", follow_redirects=False
        )
        assert r_redir.status_code == 307
        assert r_redir.headers["location"] == f"/api/marimo/notebooks/{nb_id}/edit/"

        r_proxy_redir = client.get(
            f"/api/notebooks/{nb_id}/proxy/edit", follow_redirects=False
        )
        assert r_proxy_redir.status_code == 307
        assert (
            r_proxy_redir.headers["location"]
            == f"/api/notebooks/{nb_id}/proxy/edit/"
        )

        # In-process Edit & Run HTML + static asset serving (without x-frame-options)
        r_edit = client.get(f"/api/marimo/notebooks/{nb_id}/edit/")
        assert r_edit.status_code == 200, r_edit.text
        assert "marimo" in r_edit.text.lower()
        assert "x-frame-options" not in r_edit.headers

        # Verify in-process SessionManager receives caller's ephemeral tst_nb_ token via cli_args
        # so `tester.whoami()` / `tester.connections` authenticate cleanly (no 401)
        from server.custom_tools.marimo_embed import marimo_registry

        alice_edit_app = marimo_registry.get_cached(
            f"notebook:{nb_id}", "edit", alice.user_id
        )
        assert alice_edit_app is not None
        alice_cli_args = alice_edit_app.state.session_manager.cli_args
        alice_token = alice_cli_args.get("__tester_token__", "")
        assert alice_token.startswith("tst_nb_"), alice_cli_args
        assert alice_cli_args.get("__tester_api_url__", "").startswith("http://127.0.0.1:")

        # Confirm the injected token authenticates `/api/auth/me` as Alice (without session cookie)
        client.cookies.clear()
        me_res = client.get(
            "/api/auth/me", headers={"Authorization": f"Bearer {alice_token}"}
        )
        assert me_res.status_code == 200, me_res.text
        assert me_res.json()["user"]["id"] == alice.user_id
        _as(client, alice.session)

        r_run = client.get(f"/api/marimo/notebooks/{nb_id}/run/")
        assert r_run.status_code == 200, r_run.text
        assert "marimo" in r_run.text.lower()

        asset_match = re.search(r'\./(assets/[^"\']+)', r_edit.text)
        assert asset_match is not None
        r_asset = client.get(
            f"/api/marimo/notebooks/{nb_id}/edit/{asset_match.group(1)}"
        )
        assert r_asset.status_code == 200
        assert len(r_asset.content) > 0

        # Restart in-process kernel endpoint revokes old token and invalidates cache
        r_restart = client.post(
            f"/api/notebooks/{nb_id}/inprocess/restart",
            headers=WEB_HEADERS,
            json={"mode": "edit"},
        )
        assert r_restart.status_code == 200, r_restart.text
        client.cookies.clear()
        assert (
            client.get(
                "/api/auth/me", headers={"Authorization": f"Bearer {alice_token}"}
            ).status_code
            == 401
        )

        # RBAC: Bob (run-only) gets 403 on edit, 200 on run, with Bob's own distinct token
        _as(client, bob.session)
        assert client.get(f"/api/marimo/notebooks/{nb_id}/edit/").status_code == 403
        assert client.get(f"/api/marimo/notebooks/{nb_id}/run/").status_code == 200
        bob_run_app = marimo_registry.get_cached(
            f"notebook:{nb_id}", "run", bob.user_id
        )
        assert bob_run_app is not None
        bob_token = bob_run_app.state.session_manager.cli_args.get("__tester_token__", "")
        assert bob_token.startswith("tst_nb_") and bob_token != alice_token
        client.cookies.clear()
        bob_me = client.get(
            "/api/auth/me", headers={"Authorization": f"Bearer {bob_token}"}
        )
        assert bob_me.status_code == 200
        assert bob_me.json()["user"]["id"] == bob.user_id

        # RBAC: Outsider gets 404
        _as(client, outsider.session)
        assert client.get(f"/api/marimo/notebooks/{nb_id}/run/").status_code == 404

        # 2. Custom Tool in-process Marimo endpoints
        _as(client, alice.session)
        ct_res = client.post(
            "/api/custom-tools",
            headers=WEB_HEADERS,
            json={
                "name": "Embedded Marimo Tool",
                "visibility": "private",
                "layout": {
                    "id": "root",
                    "type": "container",
                    "containerType": "stack",
                    "props": {"direction": "vertical", "gap": 12},
                    "children": [],
                },
            },
        )
        assert ct_res.status_code == 201, ct_res.text
        tid = ct_res.json()["id"]

        # Tool notebook storage endpoint works (verifies repository._conn() fix)
        nb_state = client.get(f"/api/custom-tools/{tid}/notebook")
        assert nb_state.status_code == 200, nb_state.text
        assert nb_state.json()["storageMode"] == "notebook"

        # Custom tool in-process ASGI mount (legacy /api/marimo/{tid}/ and /api/marimo/tools/{tid}/edit/)
        r_ct_redir = client.get(f"/api/marimo/{tid}", follow_redirects=False)
        assert r_ct_redir.status_code == 307
        assert r_ct_redir.headers["location"] == f"/api/marimo/{tid}/"

        r_ct_run = client.get(f"/api/marimo/{tid}/")
        assert r_ct_run.status_code == 200
        assert "marimo" in r_ct_run.text.lower()

        r_ct_edit = client.get(f"/api/marimo/tools/{tid}/edit/")
        assert r_ct_edit.status_code == 200
        assert "marimo" in r_ct_edit.text.lower()

        # Outsider cannot access Alice's private custom tool marimo app
        _as(client, outsider.session)
        assert client.get(f"/api/marimo/{tid}/").status_code == 404


def test_inprocess_marimo_live_execution_print_imports_and_reactivity() -> None:
    """Verify real in-process Marimo execution (run + edit modes) over WebSocket:
    - Python imports (`math`, `tester`) work
    - `print()` statements stream to cell console output
    - Reactive cells propagate values and report execution status/timing
    - Edit mode works on Windows ProactorEventLoop via ConnectionDistributor fallback
    """
    import json

    env = _seed_team_users()
    alice = env["alice"]

    reactive_source = """import marimo

__generated_with = "0.26.1"
app = marimo.App()


@app.cell
def _():
    import math
    import marimo as mo
    import tester

    print("HELLO_FROM_MARIMO_PRINT")
    base_val = int(math.sqrt(25))
    mo.md(f"Base={base_val} sdk={hasattr(tester, 'whoami')}")
    return base_val, math, mo, tester


@app.cell
def _(base_val, mo):
    doubled = base_val * 7
    print(f"REACTIVE_DOUBLED={doubled}")
    mo.md(f"Doubled={doubled}")
    return (doubled,)


if __name__ == "__main__":
    app.run()
"""

    with TestClient(app=create_app()) as client:
        _as(client, alice.session)
        nb_res = client.post(
            "/api/notebooks",
            headers=WEB_HEADERS,
            json={
                "title": "Live Reactive Test",
                "template": "blank",
                "visibility": "private",
            },
        )
        assert nb_res.status_code == 201, nb_res.text
        nb_id = nb_res.json()["notebook"]["id"]

        patch_res = client.patch(
            f"/api/notebooks/{nb_id}",
            headers=WEB_HEADERS,
            json={"sourceCode": reactive_source},
        )
        assert patch_res.status_code == 200, patch_res.text

        for mode in ("run", "edit"):
            r_html = client.get(f"/api/marimo/notebooks/{nb_id}/{mode}/")
            assert r_html.status_code == 200, r_html.text

            session_id = f"sess-live-{mode}"

            with client.websocket_connect(
                f"/api/marimo/notebooks/{nb_id}/{mode}/ws?session_id={session_id}"
            ) as ws:
                # Drain messages until completed-run (auto_instantiate=True runs cells automatically)
                raw_events: list[str] = []
                for _ in range(160):
                    raw = ws.receive_text()
                    raw_events.append(raw)
                    msg = json.loads(raw)
                    marimo_msg = (
                        msg.get("data", {}).get("marimo")
                        if msg.get("event") == "marimo"
                        else msg
                    )
                    if (
                        isinstance(marimo_msg, dict)
                        and marimo_msg.get("op") == "completed-run"
                    ):
                        break

            all_events_blob = "\n".join(raw_events)
            assert "HELLO_FROM_MARIMO_PRINT" in all_events_blob, (
                f"[{mode}] print() output missing from WS stream"
            )
            assert "REACTIVE_DOUBLED=35" in all_events_blob, (
                f"[{mode}] reactive cell print() missing from WS stream"
            )
            assert "Base=5 sdk=True" in all_events_blob, (
                f"[{mode}] import/output missing from WS stream"
            )
            assert "Doubled=35" in all_events_blob, (
                f"[{mode}] reactive output missing from WS stream"
            )

