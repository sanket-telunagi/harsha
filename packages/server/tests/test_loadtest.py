import json
from pathlib import Path
from typing import Any

import asyncssh
import pytest
import seed
from litestar.testing import TestClient
from ssh_lab import SshLab

from server.app import create_app
from server.errors import TesterError
from server.loadtest import k6
from server.loadtest.schemas import RunnerConfig
from server.loadtest.service import check_config

RUNNERS = "/api/loadtest/runners"
RUNS = "/api/loadtest/runs"
PASSWORD = "PLACEHOLDER_VALUE"


def _host_key() -> str:
    key = asyncssh.generate_private_key("ssh-ed25519")
    return key.export_public_key("openssh").decode().strip()


def _direct(**extra: Any) -> dict[str, Any]:
    body: dict[str, Any] = {
        "name": "Load box",
        "connection": "direct",
        "host": "10.0.0.5",
        "port": 22,
        "username": "k6",
        "authMethod": "password",
        "password": PASSWORD,
        "hostKey": _host_key(),
        "runPolicy": "everyone",
    }
    body.update(extra)
    return body


# Remote command building and parsing


def test_preflight_output_is_parsed() -> None:
    output = "\n".join(
        [
            "os=Linux",
            "arch=x86_64",
            "home=/home/k6",
            "writable=1",
            "provisioned=1",
            "provisioned_version=k6 v1.0.0 (go1.24, linux/amd64)",
            "curl=1",
            "tar=1",
            "timeout=1",
        ]
    )
    report = k6.parse_preflight(output, "~/.tester-k6")
    assert report.arch == "amd64"
    assert report.work_dir == "/home/k6/.tester-k6"
    assert report.k6_path == "/home/k6/.tester-k6/bin/k6"
    assert report.k6_version and report.k6_version.startswith("k6 v1.0.0")
    assert report.configured_k6_found is False
    assert report.has_downloader and report.has_tar and report.has_timeout
    assert not report.has_systemd_run


def test_bare_k6_matches_k6_exe_in_a_directory() -> None:
    from pathlib import Path

    directory = Path(__file__).parent / "_k6_resolve_tmp"
    directory.mkdir(exist_ok=True)
    binary = directory / "k6.exe"
    binary.write_bytes(b"")
    try:
        assert k6.resolve_executable("k6", [str(directory)]) == str(binary)
        assert k6.resolve_executable(str(binary), []) == str(binary)
        assert k6.resolve_executable("missing", [str(directory)]) is None
    finally:
        binary.unlink(missing_ok=True)
        directory.rmdir()


def test_configured_k6_wins_over_the_provisioned_one() -> None:
    report = k6.parse_preflight(
        "os=Linux\narch=aarch64\nhome=/root\nwritable=1\nconfigured=/opt/k6/k6\n"
        "configured_version=k6 v0.57.0\nprovisioned=1\n",
        "/srv/k6",
    )
    assert report.arch == "arm64"
    assert report.k6_path == "/opt/k6/k6"
    assert report.work_dir == "/srv/k6"


def test_commands_quote_paths_and_keep_home_expandable() -> None:
    command = k6.launch_command(
        "/srv/k6 runs/abc",
        k6.k6_arguments(
            "/opt/k6 bin/k6",
            41000,
            systemd_run=True,
            memory_max="4G",
            cpu_quota="200%",
            deadline_seconds=420,
            vus=10,
            duration_seconds=60,
        ),
    )
    assert command.startswith("sh -c ")
    assert "/srv/k6 runs/abc/launch.sh" in command
    assert "MemoryMax=4G" in command and "CPUQuota=200%" in command
    assert "--kill-after=30" in command and "420s" in command
    assert "127.0.0.1:41000" in command
    assert "--vus 10" in command
    assert "--duration 60s" in command
    assert '"$HOME"/' in k6.preflight_command("k6", "~/.tester-k6")
    assert "$HOME/go/bin" in k6.preflight_command("k6", "~/.tester-k6")


def test_env_input_rejects_values_that_could_inject_lines() -> None:
    assert k6.env_input({"BASE_URL": "https://api", "TOKEN": "PLACEHOLDER"}) == (
        "BASE_URL=https://api\nTOKEN=PLACEHOLDER\n\n"
    )
    with pytest.raises(ValueError):
        k6.env_input({"TOKEN": "a\nB=c"})
    with pytest.raises(ValueError):
        k6.env_input({"bad-name": "x"})


def test_metrics_and_collected_output_are_parsed() -> None:
    payload = json.dumps(
        {
            "data": [
                {"id": "vus", "attributes": {"sample": {"value": 25}}},
                {
                    "id": "http_reqs",
                    "attributes": {"sample": {"count": 1200, "rate": 40.5}},
                },
                {"id": "http_req_failed", "attributes": {"sample": {"rate": 0.02}}},
                {
                    "id": "http_req_duration",
                    "attributes": {
                        "sample": {"med": 12.5, "p(90)": 30, "p(95)": 41.2, "p(99)": 80}
                    },
                },
                {"id": "data_received", "attributes": {"sample": {"count": 4096}}},
            ]
        }
    ).encode()
    sample = k6.parse_metrics(payload)
    assert (sample.vus, sample.requests, sample.rps) == (25, 1200, 40.5)
    assert (sample.p50_ms, sample.p95_ms, sample.p99_ms) == (12.5, 41.2, 80.0)
    assert sample.failed_rate == 0.02 and sample.data_received == 4096
    # k6 2 sometimes leaves p(95) at 0 and puts the stat on p95, and omits med.
    alt = k6.parse_metrics(
        json.dumps(
            {
                "data": [
                    {
                        "id": "http_req_duration",
                        "attributes": {"sample": {"avg": 40, "p(95)": 0, "p95": 41.2}},
                    }
                ]
            }
        ).encode()
    )
    assert alt.p50_ms == 40
    assert alt.p95_ms == 41.2
    with pytest.raises(ValueError):
        k6.parse_metrics(b"not json")

    exit_code, summary, log = k6.parse_collect(
        'exit=99\n---summary---\n{"metrics":{}}\n---log---\nthresholds crossed\n'
    )
    assert exit_code == 99
    assert summary == '{"metrics":{}}'
    assert log.strip() == "thresholds crossed"
    assert k6.parse_launch("4242 98765\n") == (4242, 98765)
    status, body = k6.http_body(b"HTTP/1.1 200 OK\r\nContent-Type: x\r\n\r\n{}")
    assert (status, body) == (200, b"{}")


# Runner management and RBAC


def test_platform_admin_manages_direct_runners_and_secrets_stay_sealed() -> None:
    admin = seed.person("lt-admin@test.local", platform_role="admin")
    member = seed.person("lt-member@test.local")
    with TestClient(app=create_app()) as client:
        seed.sign_in(client, admin)
        created = client.post(RUNNERS, json=_direct(), headers=seed.WEB_HEADERS)
        assert created.status_code == 201, created.text
        runner = created.json()["runner"]
        assert PASSWORD not in created.text
        assert runner["config"]["workDir"] == "~/.tester-k6"
        assert runner["hostKeyFingerprint"].startswith("SHA256:")
        assert runner["canManage"] and runner["canRun"] and not runner["busy"]

        stored = seed.rows("SELECT secret_encrypted, config_json FROM loadtest_runners")
        assert PASSWORD.encode() not in bytes(stored[0][0])

        kept = client.put(
            f"{RUNNERS}/{runner['id']}",
            json={**_direct(name="Renamed"), "password": None},
            headers=seed.WEB_HEADERS,
        )
        assert kept.status_code == 200, kept.text
        assert kept.json()["runner"]["name"] == "Renamed"

        seed.sign_in(client, member)
        listed = client.get(RUNNERS).json()["runners"]
        assert [(r["name"], r["canManage"], r["canRun"]) for r in listed] == [
            ("Renamed", False, True)
        ]
        assert (
            client.delete(
                f"{RUNNERS}/{runner['id']}", headers=seed.WEB_HEADERS
            ).status_code
            == 403
        )

        seed.sign_in(client, admin)
        gone = client.delete(f"{RUNNERS}/{runner['id']}", headers=seed.WEB_HEADERS)
        assert gone.status_code == 200
        assert client.get(RUNNERS).json()["runners"] == []


def test_runner_rules_for_team_owners_and_validation() -> None:
    owner = seed.person("lt-owner@test.local")
    admin = seed.person("lt-admin2@test.local", platform_role="admin")
    with TestClient(app=create_app()) as client:
        seed.sign_in(client, owner)
        platform = client.post(RUNNERS, json=_direct(), headers=seed.WEB_HEADERS)
        assert platform.status_code == 403
        direct = client.post(
            RUNNERS, json=_direct(teamId=owner.team_id), headers=seed.WEB_HEADERS
        )
        assert direct.status_code == 403
        assert "tunnel" in direct.json()["error"]["message"]

        seed.sign_in(client, admin)
        for config, field in [
            ({"workDir": "/"}, "config.workDir"),
            ({"workDir": "relative/dir"}, "config.workDir"),
            ({"k6Path": "../k6"}, "config.k6Path"),
            ({"k6Version": "latest"}, "config.k6Version"),
            ({"downloadUrl": "ftp://example.com/k6"}, "config.downloadUrl"),
            ({"memoryMax": "lots"}, "config.memoryMax"),
            ({"maxVus": 0}, "config.maxVus"),
        ]:
            bad = client.post(
                RUNNERS, json=_direct(config=config), headers=seed.WEB_HEADERS
            )
            assert bad.status_code == 400, (config, bad.text)
            assert field in bad.json()["error"]["fields"], bad.text
        no_key = client.post(
            RUNNERS, json=_direct(hostKey="nope"), headers=seed.WEB_HEADERS
        )
        assert no_key.status_code == 400
        team_policy = client.post(
            RUNNERS, json=_direct(runPolicy="team"), headers=seed.WEB_HEADERS
        )
        assert team_policy.status_code == 400

        made = client.post(
            RUNNERS,
            json=_direct(teamId=owner.team_id, runPolicy="team"),
            headers=seed.WEB_HEADERS,
        )
        assert made.status_code == 201, made.text
        runner_id = made.json()["runner"]["id"]

        seed.sign_in(client, owner)
        view = client.get(f"{RUNNERS}/{runner_id}").json()["runner"]
        assert view["canManage"] is True
        edited = client.put(
            f"{RUNNERS}/{runner_id}",
            json=_direct(runPolicy="team"),
            headers=seed.WEB_HEADERS,
        )
        assert edited.status_code == 403
        assert "tunnel" in edited.json()["error"]["message"]


def test_only_admins_choose_the_server_side_k6_binary(tmp_path: Path) -> None:
    binary = str(tmp_path / "k6-{arch}")
    with pytest.raises(TesterError) as denied:
        check_config(RunnerConfig(local_binary_path=binary), admin=False, previous=None)
    assert denied.value.status_code == 403
    kept = RunnerConfig(local_binary_path=binary)
    assert check_config(kept, admin=False, previous=kept).local_binary_path == binary
    with pytest.raises(TesterError) as relative:
        check_config(RunnerConfig(local_binary_path="k6"), admin=True, previous=None)
    assert relative.value.status_code == 400


def test_tunnel_runners_need_write_access_to_a_tcp_target(ssh_lab: SshLab) -> None:
    admin = seed.person("lt-tadmin@test.local", platform_role="admin")
    owner = seed.person("lt-towner@test.local")
    with TestClient(app=create_app()) as client:
        seed.sign_in(client, admin)
        tunnel_id = seed.tunnel(client, ssh_lab, [2222, 8080])
        ssh_target = seed.target(
            client, tunnel_id, 2222, name="Runner SSH", protocol="tcp"
        )
        http_target = seed.target(client, tunnel_id, 8080, name="Web", protocol="http")
        body = {
            "name": "Behind the jump",
            "teamId": owner.team_id,
            "connection": "tunnel",
            "targetId": ssh_target,
            "username": "k6",
            "authMethod": "password",
            "password": PASSWORD,
            "hostKey": _host_key(),
        }
        wrong = client.post(
            RUNNERS, json={**body, "targetId": http_target}, headers=seed.WEB_HEADERS
        )
        assert wrong.status_code == 400
        assert "targetId" in wrong.json()["error"]["fields"]

        seed.sign_in(client, owner)
        denied = client.post(RUNNERS, json=body, headers=seed.WEB_HEADERS)
        assert denied.status_code == 403
        assert denied.json()["error"]["code"] == "tunnel.access_required"

        seed.sign_in(client, admin)
        made = client.post(RUNNERS, json=body, headers=seed.WEB_HEADERS)
        assert made.status_code == 201, made.text
        assert made.json()["runner"]["targetName"] == "Runner SSH"


def test_tokens_can_only_read_load_tests() -> None:
    admin = seed.person("lt-token@test.local", platform_role="admin")
    reader = seed.token(admin, "loadtest.read")
    other = seed.token(admin, "api.client")
    with TestClient(app=create_app()) as client:
        seed.sign_in(client, admin)
        runner_id = client.post(
            RUNNERS, json=_direct(), headers=seed.WEB_HEADERS
        ).json()["runner"]["id"]
        client.cookies.clear()

        bearer = {"authorization": f"Bearer {reader}"}
        assert client.get(RUNNERS, headers=bearer).status_code == 200
        assert client.get(RUNS, headers=bearer).json() == {"runs": []}
        assert (
            client.get(
                RUNNERS, headers={"authorization": f"Bearer {other}"}
            ).status_code
            == 403
        )
        start = client.post(
            RUNS,
            json={
                "runnerId": runner_id,
                "name": "x",
                "script": "export default function () {}",
                "vus": 1,
                "durationSeconds": 10,
            },
            headers=bearer,
        )
        assert start.status_code == 403
        assert (
            client.post(f"{RUNNERS}/{runner_id}/preflight", headers=bearer).status_code
            == 403
        )
        assert client.post(RUNNERS, json=_direct(), headers=bearer).status_code == 403


def test_run_requests_are_validated_before_contacting_the_runner() -> None:
    admin = seed.person("lt-run@test.local", platform_role="admin")
    with TestClient(app=create_app()) as client:
        seed.sign_in(client, admin)
        runner_id = client.post(
            RUNNERS,
            json=_direct(config={"maxVus": 50, "maxDurationSeconds": 600}),
            headers=seed.WEB_HEADERS,
        ).json()["runner"]["id"]
        base = {
            "runnerId": runner_id,
            "name": "Smoke",
            "script": "export default function () {}",
            "vus": 10,
            "durationSeconds": 60,
        }
        for change, field in [
            ({"vus": 51}, "vus"),
            ({"durationSeconds": 601}, "durationSeconds"),
            ({"script": "  "}, "script"),
            ({"env": [{"key": "BAD-NAME", "value": "x"}]}, "env.0.key"),
            ({"env": [{"key": "TOKEN", "value": "a\nb"}]}, "env.0.value"),
        ]:
            bad = client.post(RUNS, json={**base, **change}, headers=seed.WEB_HEADERS)
            assert bad.status_code == 400, (change, bad.text)
            assert field in bad.json()["error"]["fields"]

        assert (
            client.post(
                RUNS, json={**base, "runnerId": "missing"}, headers=seed.WEB_HEADERS
            ).status_code
            == 404
        )
        assert client.get(f"{RUNS}/missing").status_code == 404
        assert (
            client.post(f"{RUNS}/missing/cancel", headers=seed.WEB_HEADERS).status_code
            == 404
        )


def test_local_runner_creation_and_validation() -> None:
    admin = seed.person("lt-local@test.local", platform_role="admin")
    with TestClient(app=create_app()) as client:
        seed.sign_in(client, admin)
        created = client.post(
            RUNNERS,
            json={
                "name": "My Local Host",
                "connection": "local",
                "runPolicy": "everyone",
            },
            headers=seed.WEB_HEADERS,
        )
        assert created.status_code == 201, created.text
        runner = created.json()["runner"]
        assert runner["name"] == "My Local Host"
        assert runner["connection"] == "local"
        assert runner["canManage"] is True
        assert runner["canRun"] is True


def test_loadtest_schedules_crud_and_toggle() -> None:
    admin = seed.person("lt-sched@test.local", platform_role="admin")
    with TestClient(app=create_app()) as client:
        seed.sign_in(client, admin)
        runner_id = client.post(
            RUNNERS,
            json={
                "name": "Local Box",
                "connection": "local",
                "runPolicy": "everyone",
            },
            headers=seed.WEB_HEADERS,
        ).json()["runner"]["id"]

        # Create schedule
        sched_res = client.post(
            "/api/loadtest/schedules",
            json={
                "runnerId": runner_id,
                "name": "Nightly Regression",
                "cronExpression": "0 2 * * *",
                "script": "export default function () {}",
                "vus": 50,
                "durationSeconds": 300,
                "enabled": True,
            },
            headers=seed.WEB_HEADERS,
        )
        assert sched_res.status_code == 201, sched_res.text
        sched = sched_res.json()["schedule"]
        assert sched["name"] == "Nightly Regression"
        assert sched["cronExpression"] == "0 2 * * *"
        assert sched["enabled"] is True

        # List schedules
        listed = client.get("/api/loadtest/schedules").json()["schedules"]
        assert len(listed) >= 1
        assert any(s["id"] == sched["id"] for s in listed)

        # Toggle schedule
        toggled = client.post(
            f"/api/loadtest/schedules/{sched['id']}/toggle",
            json={"enabled": False},
            headers=seed.WEB_HEADERS,
        )
        assert toggled.status_code == 200
        assert toggled.json()["schedule"]["enabled"] is False

        # Delete schedule
        deleted = client.delete(
            f"/api/loadtest/schedules/{sched['id']}",
            headers=seed.WEB_HEADERS,
        )
        assert deleted.status_code == 200


def test_report_generator_html() -> None:
    from server.loadtest.report import generate_html_report
    from server.loadtest.schemas import RunView, SampleView

    run = RunView(
        id="run_123",
        runner_id="runner_456",
        runner_name="Fleet Alpha",
        workspace_id=None,
        name="Soak 48h Stress Test",
        state="completed",
        vus=100,
        duration_seconds=172800,
        exit_code=0,
        thresholds_failed=False,
        error_message=None,
        created_by="user_1",
        created_by_name="Engineer",
        created_at=1700000000000,
        started_at=1700000001000,
        finished_at=1700000172800,
        latest=SampleView(
            at=1700000172800,
            vus=100,
            requests=5000000,
            rps=550.2,
            failed_rate=0.0001,
            p50_ms=12.4,
            p90_ms=25.0,
            p95_ms=34.1,
            p99_ms=62.8,
            data_received=1024 * 1024 * 500,
            data_sent=1024 * 1024 * 50,
        ),
        can_cancel=False,
    )
    samples = [
        SampleView(
            at=1700000005000,
            vus=10,
            requests=100,
            rps=20.0,
            failed_rate=0.0,
            p50_ms=10.0,
            p90_ms=15.0,
            p95_ms=18.0,
            p99_ms=25.0,
            data_received=1000,
            data_sent=500,
        )
    ]
    html_output = generate_html_report(
        run=run,
        summary={"metrics": {"http_reqs": {"count": 5000000}}},
        samples=samples,
        log_tail="Test completed successfully.",
        script="export default function () {}",
    )
    assert "<!DOCTYPE html>" in html_output
    assert "Soak 48h Stress Test" in html_output
    assert "Fleet Alpha" in html_output
    assert "Peak RPS" in html_output
    assert "timeline-chart" in html_output
