from __future__ import annotations

import io
import sqlite3
from pathlib import Path

from server.cli import main as cli_main
from server.uninstall import (
    CommandResult,
    UninstallOptions,
    run_uninstall,
)


def _make_fake_db(data_dir: Path) -> tuple[Path, Path]:
    data_dir.mkdir(parents=True, exist_ok=True)
    db_path = data_dir / "tester.sqlite3"
    conn = sqlite3.connect(str(db_path))
    try:
        conn.execute("CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT)")
        conn.execute("INSERT INTO items (name) VALUES ('hello')")
        conn.commit()
    finally:
        conn.close()
    key_path = data_dir / "data-key"
    key_path.write_bytes(b"k" * 32)
    return db_path, key_path


def _make_fake_install(install_dir: Path) -> Path:
    install_dir.mkdir(parents=True, exist_ok=True)
    (install_dir / "tester.exe").write_bytes(b"MZ")
    (install_dir / "release-state.json").write_text("{}", encoding="utf-8")
    return install_dir


def _fake_runner(calls: list[list[str]]):
    def _run(cmd):
        cmd_list = list(cmd)
        calls.append(cmd_list)
        joined = " ".join(cmd_list)
        if "Get-NetFirewallRule" in joined:
            return CommandResult(cmd_list, 0, stdout="Tester Standalone Web Server (Port 8787)")
        return CommandResult(cmd_list, 0, stdout="ok")

    return _run


def test_uninstall_interactive_backup_and_delete_verbose(tmp_path: Path) -> None:
    data_dir = tmp_path / "data"
    install_dir = _make_fake_install(tmp_path / "install")
    backup_file = tmp_path / "backups" / "snap.sqlite3"
    _make_fake_db(data_dir)
    calls: list[list[str]] = []
    answers = iter(["1", str(backup_file)])
    buf = io.StringIO()

    code, report = run_uninstall(
        UninstallOptions(
            data_dir=data_dir,
            install_dir=install_dir,
            verbose=True,
        ),
        runner=_fake_runner(calls),
        prompt_fn=lambda _msg: next(answers),
        stream=buf,
        is_tty=True,
    )

    out = buf.getvalue()
    assert code == 0, out
    assert backup_file.is_file()
    assert (backup_file.parent / "data-key").read_bytes() == b"k" * 32
    assert not data_dir.exists()
    assert not install_dir.exists()
    assert report.backup_path == backup_file.resolve()
    assert report.commands_run
    assert "$" in out
    assert "Backup written" in out
    assert "Removed data directory" in out
    assert "Removed install directory" in out


def test_uninstall_interactive_backup_and_keep(tmp_path: Path) -> None:
    data_dir = tmp_path / "data"
    install_dir = _make_fake_install(tmp_path / "install")
    backup_file = tmp_path / "backups" / "kept.sqlite3"
    db_path, key_path = _make_fake_db(data_dir)
    answers = iter(["2", str(backup_file)])
    buf = io.StringIO()

    code, report = run_uninstall(
        UninstallOptions(data_dir=data_dir, install_dir=install_dir, verbose=True),
        runner=_fake_runner([]),
        prompt_fn=lambda _msg: next(answers),
        stream=buf,
        is_tty=True,
    )

    assert code == 0, buf.getvalue()
    assert backup_file.is_file()
    assert db_path.is_file()
    assert key_path.is_file()
    assert not install_dir.exists()
    assert data_dir.resolve() in report.paths_kept


def test_uninstall_interactive_abort_makes_zero_changes(tmp_path: Path) -> None:
    data_dir = tmp_path / "data"
    install_dir = _make_fake_install(tmp_path / "install")
    db_path, _ = _make_fake_db(data_dir)
    calls: list[list[str]] = []
    buf = io.StringIO()

    code, _ = run_uninstall(
        UninstallOptions(data_dir=data_dir, install_dir=install_dir),
        runner=_fake_runner(calls),
        prompt_fn=lambda _msg: "5",
        stream=buf,
        is_tty=True,
    )

    assert code == 2
    assert calls == []
    assert db_path.is_file()
    assert install_dir.exists()


def test_uninstall_non_interactive_requires_db_choice(tmp_path: Path) -> None:
    data_dir = tmp_path / "data"
    install_dir = _make_fake_install(tmp_path / "install")
    db_path, _ = _make_fake_db(data_dir)
    calls: list[list[str]] = []
    buf = io.StringIO()

    code, _ = run_uninstall(
        UninstallOptions(data_dir=data_dir, install_dir=install_dir, yes=True),
        runner=_fake_runner(calls),
        stream=buf,
        is_tty=False,
    )

    assert code == 2
    assert calls == []
    assert db_path.is_file()
    assert install_dir.exists()


def test_uninstall_delete_requires_exact_confirmation(tmp_path: Path) -> None:
    data_dir = tmp_path / "data"
    db_path, _ = _make_fake_db(data_dir)
    answers = iter(["3", "no"])
    buf = io.StringIO()

    code, _ = run_uninstall(
        UninstallOptions(data_dir=data_dir, keep_install=True),
        runner=_fake_runner([]),
        prompt_fn=lambda _msg: next(answers),
        stream=buf,
        is_tty=True,
    )
    assert code == 2
    assert db_path.is_file()

    answers = iter(["3", "DELETE"])
    code2, _ = run_uninstall(
        UninstallOptions(data_dir=data_dir, keep_install=True),
        runner=_fake_runner([]),
        prompt_fn=lambda _msg: next(answers),
        stream=buf,
        is_tty=True,
    )
    assert code2 == 0
    assert not data_dir.exists()


def test_uninstall_dry_run_and_source_repo_guard(tmp_path: Path) -> None:
    data_dir = tmp_path / "data"
    fake_repo = tmp_path / "repo"
    (fake_repo / ".git").mkdir(parents=True)
    db_path, _ = _make_fake_db(data_dir)
    calls: list[list[str]] = []
    buf = io.StringIO()

    code, report = run_uninstall(
        UninstallOptions(
            data_dir=data_dir,
            install_dir=fake_repo,
            verbose=True,
            dry_run=True,
        ),
        runner=_fake_runner(calls),
        stream=buf,
        is_tty=False,
    )

    out = buf.getvalue()
    assert code == 0, out
    assert calls == []
    assert db_path.is_file()
    assert fake_repo.exists()
    assert "[DRY RUN]" in out
    assert "source repository" in out
    assert fake_repo.resolve() in report.paths_kept


def test_uninstall_cli_accepts_global_and_subcommand_verbose(
    tmp_path: Path, monkeypatch, capsys
) -> None:
    data_dir = tmp_path / "data"
    _make_fake_db(data_dir)
    for argv in (
        ["-v", "uninstall", "--dir", str(data_dir), "--dry-run", "--keep-install"],
        ["uninstall", "-v", "--dir", str(data_dir), "--dry-run", "--keep-install"],
    ):
        try:
            cli_main(argv)
            raise AssertionError("Expected SystemExit")
        except SystemExit as exc:
            assert exc.code == 0
        out = capsys.readouterr().out
        assert "[DRY RUN]" in out
        assert "Tester Uninstall" in out


def test_windows_self_delete_uses_temp_cwd_and_retry_loop(tmp_path: Path, monkeypatch) -> None:
    import subprocess
    import tempfile

    from server.uninstall import UninstallReport, _Logger, _schedule_windows_self_delete

    captured: dict[str, object] = {}

    def _fake_popen(cmd, **kwargs):
        captured["cmd"] = cmd
        captured["kwargs"] = kwargs
        return None

    monkeypatch.setattr(subprocess, "Popen", _fake_popen)
    install_dir = tmp_path / "inst"
    report = UninstallReport()
    _schedule_windows_self_delete(
        install_dir,
        log=_Logger(verbose=True, stream=io.StringIO()),
        report=report,
    )

    assert report.self_delete_scheduled is True
    assert captured["kwargs"]["cwd"] == tempfile.gettempdir()
    cmd_str = " ".join(captured["cmd"])
    assert "for /L %i in (1,1,15)" in cmd_str
    assert "rmdir /s /q" in cmd_str
    assert str(install_dir) in cmd_str
