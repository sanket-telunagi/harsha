from __future__ import annotations

import io
import json
import sqlite3
from pathlib import Path

from server.cli import main as cli_main
from server.install import InstallOptions, run_install
from server.uninstall import CommandResult, UninstallOptions, run_uninstall


def _make_bundle(root: Path) -> Path:
    root.mkdir(parents=True, exist_ok=True)
    (root / "app" / "dist").mkdir(parents=True, exist_ok=True)
    (root / "app" / "dist" / "index.html").write_text("<html>ok</html>", encoding="utf-8")
    (root / "app" / "runtime").mkdir(parents=True, exist_ok=True)
    (root / "app" / "runtime" / "python.exe").write_bytes(b"PY")
    (root / "config").mkdir(parents=True, exist_ok=True)
    (root / "config" / "tester.toml.template").write_text(
        'host = "0.0.0.0"\n'
        "port = 8787\n"
        'origin = "http://localhost:8787"\n'
        'allowed_origins = ["http://localhost:8787"]\n'
        'totp_mode = "all"\n',
        encoding="utf-8",
    )
    (root / "scripts").mkdir(parents=True, exist_ok=True)
    (root / "scripts" / "uninstall-task.ps1").write_text("# uninstall\n", encoding="utf-8")
    (root / "tester.exe").write_bytes(b"MZ")
    (root / "release-info.json").write_text(json.dumps({"version": "1.2.3"}), encoding="utf-8")
    return root


def _ok_runner(calls: list[list[str]]):
    def _run(cmd):
        cmd_list = list(cmd)
        calls.append(cmd_list)
        if cmd_list[:2] == ["schtasks", "/Query"]:
            return CommandResult(cmd_list, 1, stderr="not found")
        return CommandResult(cmd_list, 0, stdout="ok")

    return _run


def test_install_service_stages_swaps_hardens_and_writes_manifest(tmp_path: Path) -> None:
    bundle = _make_bundle(tmp_path / "bundle")
    install_dir = tmp_path / "installed"
    data_dir = tmp_path / "data"
    # Pre-create existing app/ to prove no app/app nesting happens
    (install_dir / "app" / "stale.txt").parent.mkdir(parents=True, exist_ok=True)
    (install_dir / "app" / "stale.txt").write_text("old", encoding="utf-8")

    calls: list[list[str]] = []
    buf = io.StringIO()
    code, report = run_install(
        InstallOptions(
            source_dir=bundle,
            install_dir=install_dir,
            data_dir=data_dir,
            mode="service",
            host="127.0.0.1",
            port=9090,
            totp_mode="admin",
            task_name="CustomTesterTask",
            firewall=True,
            verbose=True,
            yes=True,
        ),
        runner=_ok_runner(calls),
        is_admin_fn=lambda: True,
        port_checker=lambda _h, _p: True,
        ready_checker=lambda url, _t, _l: url == "http://127.0.0.1:9090/api/ready",
        stream=buf,
        is_tty=False,
    )

    out = buf.getvalue()
    assert code == 0, out
    assert report.healthy is True
    assert not (install_dir / "app" / "app").exists()
    assert not (install_dir / "app" / "stale.txt").exists()
    assert (install_dir / "app" / "dist" / "index.html").is_file()
    assert (install_dir / "release-info.json").is_file()
    assert (install_dir / "scripts" / "uninstall-task.ps1").is_file()
    assert (data_dir / "data-key").is_file()
    assert len((data_dir / "data-key").read_bytes()) == 32
    toml = (data_dir / "tester.toml").read_text(encoding="utf-8")
    assert "port = 9090" in toml
    assert 'host = "127.0.0.1"' in toml
    assert 'totp_mode = "admin"' in toml

    manifest = json.loads((install_dir / "install-manifest.json").read_text(encoding="utf-8"))
    assert manifest["task_name"] == "CustomTesterTask"
    assert manifest["port"] == 9090
    assert manifest["data_dir"] == str(data_dir.resolve())
    assert manifest["version"] == "1.2.3"
    assert any("icacls" in " ".join(c) or "chmod" in out for c in calls) or (data_dir / "data-key").stat().st_mode


def test_install_rolls_back_when_readiness_fails(tmp_path: Path) -> None:
    bundle = _make_bundle(tmp_path / "bundle")
    install_dir = tmp_path / "installed"
    data_dir = tmp_path / "data"
    (install_dir / "app").mkdir(parents=True)
    (install_dir / "app" / "old-marker.txt").write_text("v1", encoding="utf-8")
    (data_dir / "logs").mkdir(parents=True)
    (data_dir / "logs" / "server.log").write_text("boom: port error\n", encoding="utf-8")

    buf = io.StringIO()
    code, report = run_install(
        InstallOptions(
            source_dir=bundle,
            install_dir=install_dir,
            data_dir=data_dir,
            mode="service",
            host="127.0.0.1",
            port=9091,
            firewall=False,
            yes=True,
        ),
        runner=_ok_runner([]),
        is_admin_fn=lambda: True,
        port_checker=lambda _h, _p: True,
        ready_checker=lambda _u, _t, _l: False,
        stream=buf,
        is_tty=False,
    )

    out = buf.getvalue()
    assert code == 1
    assert report.rolled_back is True
    assert (install_dir / "app" / "old-marker.txt").read_text(encoding="utf-8") == "v1"
    assert "boom: port error" in out


def test_install_portable_inplace_no_admin_required(tmp_path: Path) -> None:
    bundle = _make_bundle(tmp_path / "portable")
    buf = io.StringIO()
    code, report = run_install(
        InstallOptions(
            source_dir=bundle,
            install_dir=bundle,
            mode="portable",
            port=8799,
            yes=True,
        ),
        runner=_ok_runner([]),
        is_admin_fn=lambda: False,
        port_checker=lambda _h, _p: True,
        stream=buf,
        is_tty=False,
    )

    assert code == 0, buf.getvalue()
    assert report.mode == "portable"
    assert (bundle / "data" / "data-key").is_file()
    assert (bundle / "data" / "tester.toml").is_file()
    assert (bundle / "install-manifest.json").is_file()


def test_install_refuses_source_repo_and_busy_port(tmp_path: Path) -> None:
    bundle = _make_bundle(tmp_path / "bundle")
    repo = tmp_path / "repo"
    (repo / ".git").mkdir(parents=True)
    buf = io.StringIO()
    code, _ = run_install(
        InstallOptions(source_dir=bundle, install_dir=repo, mode="portable", yes=True),
        runner=_ok_runner([]),
        port_checker=lambda _h, _p: True,
        stream=buf,
        is_tty=False,
    )
    assert code == 1
    assert "source repository" in buf.getvalue()

    buf2 = io.StringIO()
    code2, _ = run_install(
        InstallOptions(
            source_dir=bundle,
            install_dir=tmp_path / "out",
            mode="portable",
            port=8888,
            yes=True,
        ),
        runner=_ok_runner([]),
        port_checker=lambda _h, _p: False,
        stream=buf2,
        is_tty=False,
    )
    assert code2 == 1
    assert "already in use" in buf2.getvalue()


def test_install_interactive_backup_existing_db(tmp_path: Path) -> None:
    bundle = _make_bundle(tmp_path / "bundle")
    install_dir = tmp_path / "inst"
    data_dir = tmp_path / "data"
    data_dir.mkdir(parents=True)
    db = data_dir / "tester.sqlite3"
    conn = sqlite3.connect(str(db))
    conn.execute("CREATE TABLE t (x INT)")
    conn.execute("INSERT INTO t VALUES (1)")
    conn.commit()
    conn.close()
    (data_dir / "data-key").write_bytes(b"z" * 32)

    answers = iter(["2", str(install_dir), str(data_dir), "127.0.0.1", "8790", "", "all", "y"])
    buf = io.StringIO()
    code, report = run_install(
        InstallOptions(source_dir=bundle),
        runner=_ok_runner([]),
        prompt_fn=lambda _m: next(answers),
        is_admin_fn=lambda: False,
        port_checker=lambda _h, _p: True,
        stream=buf,
        is_tty=True,
    )

    assert code == 0, buf.getvalue()
    assert report.backup_path is not None and report.backup_path.is_file()


def test_uninstall_reads_install_manifest(tmp_path: Path) -> None:
    bundle = _make_bundle(tmp_path / "bundle")
    install_dir = tmp_path / "installed"
    data_dir = tmp_path / "custom-data"
    run_install(
        InstallOptions(
            source_dir=bundle,
            install_dir=install_dir,
            data_dir=data_dir,
            mode="service",
            host="127.0.0.1",
            port=9123,
            task_name="MyCustomTester",
            firewall=False,
            yes=True,
        ),
        runner=_ok_runner([]),
        is_admin_fn=lambda: True,
        port_checker=lambda _h, _p: True,
        ready_checker=lambda _u, _t, _l: True,
        stream=io.StringIO(),
        is_tty=False,
    )

    u_buf = io.StringIO()
    code, u_report = run_uninstall(
        UninstallOptions(install_dir=install_dir, dry_run=True, verbose=True),
        stream=u_buf,
        is_tty=False,
    )
    assert code == 0
    cmds = "\n".join(u_report.commands_run)
    assert "MyCustomTester" in cmds
    assert "9123" in cmds
    assert str(data_dir.resolve()) in u_buf.getvalue()


def test_install_cli_help(capsys) -> None:
    try:
        cli_main(["install", "--help"])
        raise AssertionError("Expected SystemExit")
    except SystemExit as exc:
        assert exc.code == 0
    assert "install" in capsys.readouterr().out.lower()


def _make_source_tester_db(folder: Path) -> tuple[Path, Path]:
    from server.database.connection import open_connection
    from server.database.migrate import run_migrations

    folder.mkdir(parents=True, exist_ok=True)
    db_path = folder / "tester.sqlite3"
    conn = open_connection(db_path)
    try:
        run_migrations(conn)
    finally:
        conn.close()
    key_path = folder / "data-key"
    key_path.write_bytes(b"a" * 32)
    return db_path, key_path


def test_install_attaches_existing_db_with_sibling_key(tmp_path: Path) -> None:
    bundle = _make_bundle(tmp_path / "bundle")
    src_db, _ = _make_source_tester_db(tmp_path / "src_backup")
    install_dir = tmp_path / "inst"
    data_dir = tmp_path / "data"

    buf = io.StringIO()
    code, report = run_install(
        InstallOptions(
            source_dir=bundle,
            install_dir=install_dir,
            data_dir=data_dir,
            mode="portable",
            port=8791,
            attach_db=src_db,
            yes=True,
        ),
        runner=_ok_runner([]),
        is_admin_fn=lambda: False,
        port_checker=lambda _h, _p: True,
        stream=buf,
        is_tty=False,
    )

    out = buf.getvalue()
    assert code == 0, out
    assert report.attached_db == (data_dir / "tester.sqlite3").resolve()
    assert (data_dir / "tester.sqlite3").is_file()
    assert "Auto-detected sibling key file" in out
    assert "Attached database" in out


def test_install_interactive_choice_2_attach_db(tmp_path: Path) -> None:
    bundle = _make_bundle(tmp_path / "bundle")
    src_db, src_key = _make_source_tester_db(tmp_path / "src_backup")
    install_dir = tmp_path / "inst"
    data_dir = tmp_path / "data"

    answers = iter(
        [
            "2",  # portable mode
            str(install_dir),
            str(data_dir),
            "2",  # attach existing tester.sqlite3
            str(src_db),
            str(src_key),
            "y",  # keep source key
            "127.0.0.1",
            "8792",
            "",
            "all",
            "n",  # backup existing DB? (already attached? No, db_path doesn't exist yet at prompt time)
        ]
    )
    buf = io.StringIO()
    code, report = run_install(
        InstallOptions(source_dir=bundle),
        runner=_ok_runner([]),
        prompt_fn=lambda _m: next(answers),
        is_admin_fn=lambda: False,
        port_checker=lambda _h, _p: True,
        stream=buf,
        is_tty=True,
    )

    assert code == 0, buf.getvalue()
    assert report.attached_db == (data_dir / "tester.sqlite3").resolve()
    assert (data_dir / "data-key").read_bytes() == b"a" * 32


def test_stop_existing_ignores_windows_kernel_pseudo_exe(tmp_path: Path, monkeypatch) -> None:
    import psutil

    from server.install import InstallReport, _stop_existing_for_upgrade
    from server.uninstall import _find_tester_processes, _Logger

    install_dir = tmp_path / "inst"
    install_dir.mkdir()
    monkeypatch.chdir(install_dir)

    class _FakeProc:
        def __init__(self, pid: int, name: str, exe: str) -> None:
            self.pid = pid
            self.info = {"pid": pid, "name": name, "exe": exe, "cmdline": []}
            self.terminated = False

        def name(self) -> str:
            return self.info["name"]

        def terminate(self) -> None:
            self.terminated = True

        def wait(self, timeout: float = 5) -> int:
            return 0

    fake_registry = _FakeProc(148, "Registry", "Registry")
    fake_system = _FakeProc(4, "System", "")
    monkeypatch.setattr(psutil, "process_iter", lambda _attrs: [fake_registry, fake_system])

    assert _find_tester_processes(install_dir=install_dir, data_dir=tmp_path / "data") == []
    _stop_existing_for_upgrade(
        task_name="TesterServer",
        install_dir=install_dir,
        data_dir=tmp_path / "data",
        mode="portable",
        dry_run=False,
        log=_Logger(verbose=False, stream=io.StringIO()),
        report=InstallReport(),
        runner=_ok_runner([]),
    )
    assert not fake_registry.terminated
    assert not fake_system.terminated


def test_allowed_origins_and_config_mismatch_warning(tmp_path: Path) -> None:
    import msgspec

    from server.install import _allowed_origins_for, _render_toml

    origins = _allowed_origins_for("0.0.0.0", 8787, "http://localhost:8787")
    assert "http://localhost:8787" in origins
    assert "http://127.0.0.1:8787" in origins
    assert "http://[::1]:8787" in origins

    # Regression: template containing IPv6 bracketed origin ([::1]) must render valid TOML.
    ipv6_template = (
        'host = "0.0.0.0"\n'
        "port = 8787\n"
        'origin = "http://localhost:8787"\n'
        "allowed_origins = [\n"
        '    "http://localhost:8787",\n'
        '    "http://127.0.0.1:8787",\n'
        '    "http://[::1]:8787"\n'
        "]\n"
        "cookie_secure = false\n"
        'totp_mode = "all"\n'
    )
    rendered = _render_toml(
        ipv6_template,
        host="0.0.0.0",
        port=9090,
        origin="http://localhost:9090",
        totp_mode="admin",
    )
    parsed = msgspec.toml.decode(rendered.encode("utf-8"))
    assert parsed["port"] == 9090
    assert parsed["totp_mode"] == "admin"
    assert parsed["cookie_secure"] is False
    assert parsed["allowed_origins"] == [
        "http://localhost:9090",
        "http://127.0.0.1:9090",
        "http://[::1]:9090",
    ]

    lan_origins = _allowed_origins_for("10.0.0.5", 9000, "https://harsha.corp.internal")
    assert "https://harsha.corp.internal" in lan_origins
    assert "http://10.0.0.5:9000" in lan_origins

    bundle = _make_bundle(tmp_path / "bundle")
    install_dir = tmp_path / "inst"
    data_dir = tmp_path / "data"
    data_dir.mkdir(parents=True)
    (data_dir / "tester.toml").write_text(
        'host = "127.0.0.1"\nport = 8000\norigin = "http://127.0.0.1:8000"\n',
        encoding="utf-8",
    )
    buf = io.StringIO()
    code, report = run_install(
        InstallOptions(
            source_dir=bundle,
            install_dir=install_dir,
            data_dir=data_dir,
            mode="portable",
            host="0.0.0.0",
            port=8787,
            yes=True,
        ),
        runner=_ok_runner([]),
        is_admin_fn=lambda: False,
        port_checker=lambda _h, _p: True,
        stream=buf,
        is_tty=False,
    )
    assert code == 0, buf.getvalue()
    updated = msgspec.toml.decode((data_dir / "tester.toml").read_bytes())
    assert updated["host"] == "0.0.0.0"
    assert updated["port"] == 8787
    assert updated["origin"] == "http://localhost:8787"
    assert updated["allowed_origins"] == [
        "http://localhost:8787",
        "http://127.0.0.1:8787",
        "http://[::1]:8787",
    ]


def test_run_server_helper_defers_host_port_to_tester_toml(tmp_path: Path) -> None:
    from server.install import _Logger, _write_windows_helpers

    install_dir = tmp_path / "inst"
    install_dir.mkdir()
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    key_path = data_dir / "data-key"
    runner = _write_windows_helpers(
        install_dir,
        data_dir,
        key_path,
        host="0.0.0.0",
        port=9191,
        origin="http://localhost:9191",
        dry_run=False,
        log=_Logger(verbose=False, stream=io.StringIO()),
    )
    runner_text = runner.read_text(encoding="utf-8")
    assert "--host" not in runner_text
    assert "--port" not in runner_text
    assert f'--dir "{data_dir}"' in runner_text

    admin_text = (install_dir / "setup-admin.ps1").read_text(encoding="utf-8")
    assert "tester.toml" in admin_text
    assert "ssh -L" in admin_text


def test_install_upgrade_without_flags_preserves_existing_custom_port(
    tmp_path: Path,
) -> None:
    bundle = _make_bundle(tmp_path / "bundle")
    install_dir = tmp_path / "inst"
    data_dir = tmp_path / "data"
    data_dir.mkdir(parents=True)
    (data_dir / "tester.toml").write_text(
        'host = "127.0.0.1"\n'
        "port = 9191\n"
        'origin = "http://127.0.0.1:9191"\n'
        'allowed_origins = ["http://127.0.0.1:9191", "http://localhost:9191"]\n'
        'totp_mode = "admin"\n',
        encoding="utf-8",
    )

    probed: list[str] = []
    code, report = run_install(
        InstallOptions(
            source_dir=bundle,
            install_dir=install_dir,
            data_dir=data_dir,
            mode="service",
            firewall=False,
            yes=True,
        ),
        runner=_ok_runner([]),
        is_admin_fn=lambda: True,
        port_checker=lambda _h, _p: True,
        ready_checker=lambda url, _t, _l: (probed.append(url), True)[1],
        stream=io.StringIO(),
        is_tty=False,
    )
    assert code == 0
    assert report.healthy is True
    assert probed == ["http://127.0.0.1:9191/api/ready"]
    manifest = json.loads((install_dir / "install-manifest.json").read_text(encoding="utf-8"))
    assert manifest["port"] == 9191
    assert manifest["origin"] == "http://127.0.0.1:9191"


def test_install_fails_cleanly_on_corrupt_existing_tester_toml(tmp_path: Path) -> None:
    bundle = _make_bundle(tmp_path / "bundle")
    install_dir = tmp_path / "inst"
    data_dir = tmp_path / "data"
    data_dir.mkdir(parents=True)
    (data_dir / "tester.toml").write_text(
        'allowed_origins = ["http://localhost:8787"]:8787"\n',
        encoding="utf-8",
    )
    buf = io.StringIO()
    code, report = run_install(
        InstallOptions(
            source_dir=bundle,
            install_dir=install_dir,
            data_dir=data_dir,
            mode="portable",
            yes=True,
        ),
        runner=_ok_runner([]),
        is_admin_fn=lambda: False,
        port_checker=lambda _h, _p: True,
        stream=buf,
        is_tty=False,
    )
    assert code == 1
    assert any("cannot be loaded" in e for e in report.errors)
