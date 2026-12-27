import seed
from litestar.testing import TestClient

from server.app import create_app
from server.loadtest import k6

PROJECTS = "/api/loadtest/projects"
SECRET = "PLACEHOLDER_SECRET_VALUE"


def test_new_projects_start_with_a_scenario_and_a_default_environment() -> None:
    owner = seed.person("ltp-owner@test.local")
    with TestClient(app=create_app()) as client:
        seed.sign_in(client, owner)
        made = client.post(
            PROJECTS, json={"name": "Checkout"}, headers=seed.WEB_HEADERS
        )
        assert made.status_code == 201, made.text
        body = made.json()
        assert body["project"]["name"] == "Checkout"
        assert body["project"]["canManage"] is True
        assert [f["path"] for f in body["files"]] == ["scenarios/smoke.js"]
        assert [e["name"] for e in body["environments"]] == ["Default"]

        listed = client.get(PROJECTS).json()["projects"]
        assert any(p["id"] == body["project"]["id"] for p in listed)


def test_files_are_validated_and_editable() -> None:
    owner = seed.person("ltp-files@test.local")
    with TestClient(app=create_app()) as client:
        seed.sign_in(client, owner)
        project = client.post(
            PROJECTS, json={"name": "Files"}, headers=seed.WEB_HEADERS
        ).json()["project"]
        files = f"{PROJECTS}/{project['id']}/files"

        for path, kind in [
            ("../escape.js", "scenario"),
            ("lib/helper.exe", "module"),
            ("data/users.js", "data"),
            ("a b.js", "scenario"),
        ]:
            bad = client.post(
                files, json={"path": path, "kind": kind}, headers=seed.WEB_HEADERS
            )
            assert bad.status_code == 400, (path, bad.text)

        made = client.post(
            files,
            json={"path": "data/users.csv", "kind": "data", "content": "id\n1\n"},
            headers=seed.WEB_HEADERS,
        )
        assert made.status_code == 201, made.text
        file_id = made.json()["file"]["id"]
        duplicate = client.post(
            files,
            json={"path": "data/users.csv", "kind": "data"},
            headers=seed.WEB_HEADERS,
        )
        assert duplicate.status_code == 409

        renamed = client.put(
            f"{files}/{file_id}",
            json={"path": "data/customers.csv", "content": "id\n2\n"},
            headers=seed.WEB_HEADERS,
        )
        assert renamed.status_code == 200, renamed.text
        assert renamed.json()["file"]["path"] == "data/customers.csv"
        assert client.get(f"{files}/{file_id}").json()["file"]["content"] == "id\n2\n"

        assert (
            client.delete(f"{files}/{file_id}", headers=seed.WEB_HEADERS).status_code
            == 200
        )
        assert client.get(f"{files}/{file_id}").status_code == 404


def test_secrets_are_sealed_and_never_returned() -> None:
    owner = seed.person("ltp-secret@test.local")
    with TestClient(app=create_app()) as client:
        seed.sign_in(client, owner)
        project = client.post(
            PROJECTS, json={"name": "Secrets"}, headers=seed.WEB_HEADERS
        ).json()["project"]
        envs = f"{PROJECTS}/{project['id']}/environments"
        made = client.post(
            envs,
            json={
                "name": "Staging",
                "variables": [
                    {"key": "BASE_URL", "value": "https://staging.example"},
                    {"key": "API_TOKEN", "value": SECRET, "secret": True},
                ],
            },
            headers=seed.WEB_HEADERS,
        )
        assert made.status_code == 201, made.text
        assert SECRET not in made.text
        env = made.json()["environment"]
        token = next(v for v in env["variables"] if v["key"] == "API_TOKEN")
        assert token == {
            "key": "API_TOKEN",
            "value": "",
            "secret": True,
            "hasValue": True,
        }

        stored = seed.rows(
            "SELECT variables_json, secrets_encrypted FROM loadtest_environments"
        )
        assert all(
            SECRET not in str(row[0]) and SECRET.encode() not in bytes(row[1])
            for row in stored
        )

        kept = client.put(
            f"{envs}/{env['id']}",
            json={
                "name": "Staging",
                "variables": [
                    {"key": "BASE_URL", "value": "https://staging2.example"},
                    {"key": "API_TOKEN", "value": None, "secret": True},
                ],
            },
            headers=seed.WEB_HEADERS,
        )
        assert kept.status_code == 200, kept.text
        token = next(
            v
            for v in kept.json()["environment"]["variables"]
            if v["key"] == "API_TOKEN"
        )
        assert token["hasValue"] is True

        detail = client.get(f"{PROJECTS}/{project['id']}")
        assert SECRET not in detail.text

        # Reveal endpoint decrypts for browser session without leaking into audit logs.
        revealed = client.post(
            f"{envs}/{env['id']}/secrets/reveal",
            json={"key": "API_TOKEN"},
            headers=seed.WEB_HEADERS,
        )
        assert revealed.status_code == 200, revealed.text
        assert revealed.json() == {"key": "API_TOKEN", "value": SECRET}

        # Unmarking a stored secret with value=None preserves the value instead of wiping it.
        unmarked = client.put(
            f"{envs}/{env['id']}",
            json={
                "name": "Staging",
                "variables": [
                    {"key": "BASE_URL", "value": "https://staging2.example"},
                    {"key": "API_TOKEN", "value": None, "secret": False},
                ],
            },
            headers=seed.WEB_HEADERS,
        )
        assert unmarked.status_code == 200, unmarked.text
        plain_token = next(
            v
            for v in unmarked.json()["environment"]["variables"]
            if v["key"] == "API_TOKEN"
        )
        assert plain_token == {
            "key": "API_TOKEN",
            "value": SECRET,
            "secret": False,
            "hasValue": True,
        }

        bad = client.post(
            envs,
            json={"name": "Bad", "variables": [{"key": "BAD-NAME", "value": "x"}]},
            headers=seed.WEB_HEADERS,
        )
        assert bad.status_code == 400


def test_private_projects_stay_private_and_sharing_needs_the_owner() -> None:
    owner = seed.person("ltp-private@test.local")
    other = seed.person("ltp-other@test.local")
    with TestClient(app=create_app()) as client:
        seed.sign_in(client, owner)
        project = client.post(
            PROJECTS, json={"name": "Private"}, headers=seed.WEB_HEADERS
        ).json()["project"]

        seed.sign_in(client, other)
        assert client.get(f"{PROJECTS}/{project['id']}").status_code == 404
        assert all(
            p["id"] != project["id"] for p in client.get(PROJECTS).json()["projects"]
        )
        assert (
            client.delete(
                f"{PROJECTS}/{project['id']}", headers=seed.WEB_HEADERS
            ).status_code
            == 404
        )

        seed.sign_in(client, owner)
        assert (
            client.delete(
                f"{PROJECTS}/{project['id']}", headers=seed.WEB_HEADERS
            ).status_code
            == 200
        )


def test_runs_check_the_project_environment_before_contacting_the_runner() -> None:
    admin = seed.person("ltp-run@test.local", platform_role="admin")
    with TestClient(app=create_app()) as client:
        seed.sign_in(client, admin)
        runner_id = client.post(
            "/api/loadtest/runners",
            json={"name": "Local", "connection": "local", "runPolicy": "everyone"},
            headers=seed.WEB_HEADERS,
        ).json()["runner"]["id"]
        base = {
            "runnerId": runner_id,
            "name": "Smoke",
            "script": "export default function () {}",
            "vus": 1,
            "durationSeconds": 10,
        }
        orphan = client.post(
            "/api/loadtest/runs",
            json={**base, "environmentId": "env_1"},
            headers=seed.WEB_HEADERS,
        )
        assert orphan.status_code == 400
        assert "projectId" in orphan.json()["error"]["fields"]

        missing = client.post(
            "/api/loadtest/runs",
            json={**base, "projectId": "nope", "environmentId": "env_1"},
            headers=seed.WEB_HEADERS,
        )
        assert missing.status_code == 404

        project = client.post(
            PROJECTS, json={"name": "Entry"}, headers=seed.WEB_HEADERS
        ).json()["project"]
        escape = client.post(
            "/api/loadtest/runs",
            json={**base, "projectId": project["id"], "entryPath": "../../etc/x.js"},
            headers=seed.WEB_HEADERS,
        )
        assert escape.status_code == 400
        assert "entryPath" in escape.json()["error"]["fields"]


def test_project_folders_are_created_with_quoted_paths() -> None:
    command = k6.prepare_dirs_command("~/.tester-k6/runs/r1", ["data", "lib/a b"])
    assert command.startswith("sh -c ")
    assert "runs/r1/data" in command and "runs/r1/lib/a b" in command
    assert "$HOME" in command


def test_project_extract_config_get_and_put() -> None:
    owner = seed.person("ltp-extract-owner@test.local")
    stranger = seed.person("ltp-extract-stranger@test.local")
    with TestClient(app=create_app()) as client:
        seed.sign_in(client, owner)
        project_id = client.post(
            PROJECTS, json={"name": "Extract"}, headers=seed.WEB_HEADERS
        ).json()["project"]["id"]
        url = f"{PROJECTS}/{project_id}/extract-config"

        initial = client.get(url)
        assert initial.status_code == 200, initial.text
        assert initial.json()["config"]["enabled"] is False

        saved = client.put(
            url,
            json={
                "enabled": True,
                "rules": [{"name": "order_id", "source": "json", "path": "$.id"}],
            },
            headers=seed.WEB_HEADERS,
        )
        assert saved.status_code == 200, saved.text
        assert saved.json()["config"]["enabled"] is True
        assert saved.json()["config"]["rules"][0]["name"] == "order_id"

        fetched = client.get(url)
        assert fetched.status_code == 200, fetched.text
        assert fetched.json()["config"]["enabled"] is True
        assert fetched.json()["config"]["rules"][0]["path"] == "$.id"

    with TestClient(app=create_app()) as client:
        seed.sign_in(client, stranger)
        assert client.get(url).status_code == 404
        assert (
            client.put(
                url,
                json={"enabled": False, "rules": []},
                headers=seed.WEB_HEADERS,
            ).status_code
            == 404
        )
