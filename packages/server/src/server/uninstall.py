"""Full uninstaller CLI (`tester uninstall`) with verbose command logging and DB backup prompt."""

from __future__ import annotations

import argparse
import contextlib
import gc
import json
import os
import shlex
import shutil
import stat
import subprocess
import sys
import tempfile
import time
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal, TextIO

from server.backup.attach import snapshot_database
from server.paths import get_data_dir, get_db_path

DbAction = Literal["backup-delete", "backup-keep", "delete", "keep", "abort"]

DEFAULT_WINDOWS_TASK = "TesterServer"
DEFAULT_WINDOWS_TASKS = ("HarshaServer", "TesterServer")
DEFAULT_WINDOWS_NSSM = "TesterService"
DEFAULT_WINDOWS_NSSMS = ("HarshaService", "TesterService")
DEFAULT_LINUX_UNIT = "tester.service"
DEFAULT_LINUX_UNITS = ("harsha.service", "tester.service")
FIREWALL_RULE_PREFIX = "Tester Standalone Web Server (Port "
FIREWALL_RULE_PREFIXES = (
    "Harsha Standalone Web Server (Port ",
    "Tester Standalone Web Server (Port ",
)
KEYRING_SERVICE = "tester"
KEYRING_ENTRY = "data-key"


@dataclass(frozen=True)
class CommandResult:
    cmd: list[str]
    returncode: int
    stdout: str = ""
    stderr: str = ""


@dataclass
class UninstallOptions:
    data_dir: Path | None = None
    install_dir: Path | None = None
    service_name: str | None = None
    port: int | None = None
    verbose: bool = False
    dry_run: bool = False
    keep_install: bool = False
    backup_db: Path | None = None
    delete_db: bool = False
    keep_db: bool = False
    yes: bool = False


@dataclass
class UninstallReport:
    services_stopped: list[str] = field(default_factory=list)
    firewall_rules_removed: list[str] = field(default_factory=list)
    processes_stopped: list[str] = field(default_factory=list)
    backup_path: Path | None = None
    backup_key_path: Path | None = None
    paths_removed: list[Path] = field(default_factory=list)
    paths_kept: list[Path] = field(default_factory=list)
    keyring_deleted: bool = False
    self_delete_scheduled: bool = False
    warnings: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)
    commands_run: list[str] = field(default_factory=list)


CommandRunner = Callable[[Sequence[str]], CommandResult]
PromptFn = Callable[[str], str]


def _default_runner(cmd: Sequence[str]) -> CommandResult:
    proc = subprocess.run(
        list(cmd),
        capture_output=True,
        text=True,
        check=False,
    )
    return CommandResult(
        cmd=list(cmd),
        returncode=proc.returncode,
        stdout=(proc.stdout or "").strip(),
        stderr=(proc.stderr or "").strip(),
    )


def _format_cmd(cmd: Sequence[str]) -> str:
    if os.name == "nt":
        return subprocess.list2cmdline(list(cmd))
    return shlex.join(list(cmd))


def _format_bytes(size: int) -> str:
    value = float(size)
    for unit in ("B", "KiB", "MiB", "GiB"):
        if value < 1024 or unit == "GiB":
            return f"{value:.1f} {unit}" if unit != "B" else f"{int(value)} B"
        value /= 1024
    return f"{size} B"


def _path_size(path: Path) -> int:
    if not path.exists():
        return 0
    if path.is_file() or path.is_symlink():
        with contextlib.suppress(OSError):
            return path.stat().st_size
        return 0
    total = 0
    for root, _, files in os.walk(path):
        for name in files:
            fp = Path(root) / name
            with contextlib.suppress(OSError):
                if fp.is_file() and not fp.is_symlink():
                    total += fp.stat().st_size
    return total


def _is_source_repo(path: Path) -> bool:
    return (path / ".git").exists() or (
        path / "packages" / "server" / "src" / "server" / "cli.py"
    ).is_file()


def _looks_like_install_dir(path: Path) -> bool:
    if not path.is_dir() or _is_source_repo(path):
        return False
    return any(
        [
            (path / "release-state.json").is_file(),
            (path / "harsha.exe").is_file(),
            (path / "tester.exe").is_file(),
            (path / "releases").is_dir(),
            (path / "run-server.ps1").is_file(),
            (path / "app" / "runtime").is_dir(),
            (path / "scripts" / "harsha.service").is_file(),
            (path / "scripts" / "tester.service").is_file(),
        ]
    )


def _detect_install_dir() -> Path | None:
    pkg = Path(__file__).resolve()
    # Portable layout: <install>/app/runtime/Lib/site-packages/server/uninstall.py
    # Release layout:  <install>/releases/<id>/app/runtime/Lib/site-packages/server/uninstall.py
    if len(pkg.parents) >= 6 and pkg.parents[4].name == "app":
        candidate = pkg.parents[5]
        if _looks_like_install_dir(candidate):
            return candidate
        if len(pkg.parents) >= 8 and pkg.parents[6].name == "releases":
            root = pkg.parents[7]
            if _looks_like_install_dir(root):
                return root
    cwd = Path.cwd().resolve()
    if _looks_like_install_dir(cwd):
        return cwd
    return None


def _is_inside(child: Path, parent: Path) -> bool:
    try:
        child.resolve().relative_to(parent.resolve())
        return True
    except ValueError:
        return False


def _remove_readonly(func: Callable[[str], Any], path: str, excinfo: object) -> None:
    with contextlib.suppress(OSError):
        os.chmod(path, stat.S_IWRITE)
    func(path)


def _remove_path(path: Path) -> None:
    if not path.exists() and not path.is_symlink():
        return
    if path.is_file() or path.is_symlink():
        try:
            path.unlink()
        except PermissionError:
            os.chmod(path, stat.S_IWRITE)
            path.unlink()
        return
    # On Windows, native `rmdir /s /q` is significantly faster than shutil.rmtree
    # for ~15,000 small files in app/runtime/Lib/site-packages.
    if os.name == "nt":
        subprocess.run(
            ["cmd.exe", "/c", f'rmdir /s /q "{path}"'],
            cwd=tempfile.gettempdir(),
            capture_output=True,
            check=False,
        )
        if not path.exists():
            return
    last_exc: OSError | None = None
    for attempt in range(5):
        try:
            shutil.rmtree(path, onexc=_remove_readonly)
            return
        except OSError as exc:
            last_exc = exc
            gc.collect()
            time.sleep(0.15 * (attempt + 1))
    if last_exc is not None:
        raise last_exc


class _Logger:
    def __init__(self, *, verbose: bool, stream: TextIO) -> None:
        self.verbose = verbose
        self.stream = stream

    def info(self, msg: str) -> None:
        print(msg, file=self.stream, flush=True)

    def detail(self, msg: str) -> None:
        if self.verbose:
            print(msg, file=self.stream, flush=True)


def _exec(
    cmd: Sequence[str],
    *,
    log: _Logger,
    report: UninstallReport,
    dry_run: bool,
    runner: CommandRunner,
    allow_fail: bool = False,
) -> CommandResult:
    display = _format_cmd(cmd)
    report.commands_run.append(display)
    if dry_run:
        log.info(f"  [DRY RUN] $ {display}")
        return CommandResult(cmd=list(cmd), returncode=0)
    log.detail(f"  $ {display}")
    res = runner(cmd)
    log.detail(f"    -> exit {res.returncode}")
    if res.stdout:
        for line in res.stdout.splitlines():
            log.detail(f"    [stdout] {line}")
    if res.stderr:
        for line in res.stderr.splitlines():
            log.detail(f"    [stderr] {line}")
    if res.returncode != 0 and not allow_fail:
        detail = res.stderr or res.stdout or f"exit code {res.returncode}"
        report.warnings.append(f"Command failed ({display}): {detail}")
    return res


def _db_sidecars(db_path: Path) -> list[Path]:
    return [
        p
        for p in (
            db_path,
            Path(f"{db_path}-wal"),
            Path(f"{db_path}-shm"),
            Path(f"{db_path}-journal"),
        )
        if p.exists()
    ]


def _resolve_key_file(data_dir: Path) -> Path | None:
    env_file = os.environ.get("TESTER_DATA_KEY_FILE")
    if env_file:
        p = Path(env_file)
        if p.is_file():
            return p
    candidate = data_dir / "data-key"
    if candidate.is_file():
        return candidate
    return None


def _has_keyring_entry() -> bool:
    if os.environ.get("TESTER_DATA_KEY_FILE"):
        return False
    try:
        import keyring

        return keyring.get_password(KEYRING_SERVICE, KEYRING_ENTRY) is not None
    except Exception:
        return False


def _default_backup_path() -> Path:
    stamp = time.strftime("%Y%m%d-%H%M%S")
    return Path.home() / "tester-backups" / f"tester-backup-{stamp}" / "tester.sqlite3"


def _resolve_backup_dest(raw: Path | str) -> Path:
    p = Path(raw).expanduser().resolve()
    if p.exists() and p.is_dir():
        return p / "tester.sqlite3"
    if p.suffix == "":
        return p / "tester.sqlite3"
    return p


def _decide_db_action(
    opts: UninstallOptions,
    *,
    db_path: Path,
    db_files: list[Path],
    data_dir: Path,
    key_file: Path | None,
    has_keyring: bool,
    log: _Logger,
    prompt_fn: PromptFn,
    is_tty: bool,
) -> tuple[DbAction, Path | None, int]:
    """Return (action, backup_dest, early_exit_code_or_-1)."""
    if not db_files:
        if opts.backup_db is not None:
            log.info(f"[*] No database found at {db_path}; skipping backup.")
        if opts.keep_db:
            return "keep", None, -1
        if opts.delete_db or opts.yes or opts.dry_run or not data_dir.exists():
            return "delete", None, -1
        if not is_tty:
            log.info(
                f"Data directory exists without a database ({data_dir}). "
                "Re-run with --delete-db --yes or --keep-db."
            )
            return "abort", None, 2
        ans = prompt_fn(f"Remove data directory '{data_dir}'? [y/N]: ").strip().lower()
        return ("delete" if ans in ("y", "yes") else "keep"), None, -1

    total_db_bytes = sum(_path_size(p) for p in db_files)
    log.info(f"Database found: {db_path} ({_format_bytes(total_db_bytes)})")
    if len(db_files) > 1:
        log.detail(
            "  SQLite sidecars: " + ", ".join(p.name for p in db_files[1:])
        )
    if key_file is not None:
        log.info(f"Vault key file: {key_file}")
    elif has_keyring:
        log.info(f"Vault key:      OS keyring ({KEYRING_SERVICE}/{KEYRING_ENTRY})")

    # Non-interactive / explicit CLI flag combinations
    if opts.backup_db is not None:
        dest = _resolve_backup_dest(opts.backup_db)
        if opts.delete_db:
            return "backup-delete", dest, -1
        return "backup-keep", dest, -1
    if opts.keep_db:
        return "keep", None, -1
    if opts.delete_db:
        if not opts.yes and not opts.dry_run:
            if not is_tty:
                log.info(
                    "Refusing to delete database without confirmation in non-interactive mode. "
                    "Pass --yes along with --delete-db."
                )
                return "abort", None, 2
            confirm = prompt_fn(
                f"Type DELETE to permanently remove database '{db_path}': "
            ).strip()
            if confirm != "DELETE":
                return "abort", None, 2
        return "delete", None, -1

    if opts.dry_run:
        log.info("[DRY RUN] Would prompt to back up, keep, or delete the database.")
        return "keep", None, -1

    if not is_tty:
        log.info(
            "Non-interactive session detected. Choose what to do with the database:\n"
            "  --backup-db [PATH]   Create a WAL-safe snapshot (keeps DB unless --delete-db is also set)\n"
            "  --keep-db            Keep the database and data directory\n"
            "  --delete-db --yes    Permanently delete the database and all data"
        )
        return "abort", None, 2

    log.info("")
    log.info("What would you like to do with the database?")
    log.info("  [1] Back up database (WAL-safe snapshot) and delete all data")
    log.info("  [2] Back up database and keep database/data")
    log.info("  [3] Delete database and all data permanently (no backup)")
    log.info("  [4] Keep database and data")
    log.info("  [5] Abort uninstall")
    choice = prompt_fn("Choice [1-5] (default: 2): ").strip() or "2"

    if choice == "5":
        return "abort", None, 2
    if choice in ("1", "2"):
        default_dest = _default_backup_path()
        entered = prompt_fn(f"Backup path [{default_dest}]: ").strip()
        dest = _resolve_backup_dest(entered) if entered else default_dest
        action: DbAction = "backup-delete" if choice == "1" else "backup-keep"
        return action, dest, -1
    if choice == "3":
        if not opts.yes:
            confirm = prompt_fn(
                f"Type DELETE to permanently remove database '{db_path}': "
            ).strip()
            if confirm != "DELETE":
                return "abort", None, 2
        return "delete", None, -1
    if choice == "4":
        return "keep", None, -1

    log.info(f"Unrecognized choice '{choice}'. Aborting.")
    return "abort", None, 2


def _ps_quote(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def _stop_windows_services(
    opts: UninstallOptions,
    *,
    log: _Logger,
    report: UninstallReport,
    runner: CommandRunner,
) -> None:
    log.info("[1/5] Checking Windows scheduled tasks and services...")
    task_names = [opts.service_name] if opts.service_name else list(DEFAULT_WINDOWS_TASKS)
    nssm_names = [opts.service_name] if opts.service_name else list(DEFAULT_WINDOWS_NSSMS)

    for task in task_names:
        q = _exec(
            ["schtasks", "/Query", "/TN", task],
            log=log,
            report=report,
            dry_run=opts.dry_run,
            runner=runner,
            allow_fail=True,
        )
        if q.returncode == 0:
            task_ps = _ps_quote(task)
            _exec(
                [
                    "powershell",
                    "-NoProfile",
                    "-Command",
                    f"Stop-ScheduledTask -TaskName {task_ps} -ErrorAction SilentlyContinue",
                ],
                log=log,
                report=report,
                dry_run=opts.dry_run,
                runner=runner,
                allow_fail=True,
            )
            rm = _exec(
                [
                    "powershell",
                    "-NoProfile",
                    "-Command",
                    f"Unregister-ScheduledTask -TaskName {task_ps} -Confirm:$false -ErrorAction Stop",
                ],
                log=log,
                report=report,
                dry_run=opts.dry_run,
                runner=runner,
            )
            if rm.returncode == 0:
                report.services_stopped.append(f"scheduled-task:{task}")
                log.info(f"  Removed scheduled task: {task}")
        else:
            log.detail(f"  Scheduled task '{task}' not found.")

    nssm_bin = shutil.which("nssm")
    for svc in nssm_names:
        q = _exec(
            ["sc.exe", "query", svc],
            log=log,
            report=report,
            dry_run=opts.dry_run,
            runner=runner,
            allow_fail=True,
        )
        if q.returncode == 0:
            if nssm_bin:
                _exec(
                    [nssm_bin, "stop", svc],
                    log=log,
                    report=report,
                    dry_run=opts.dry_run,
                    runner=runner,
                    allow_fail=True,
                )
                rm = _exec(
                    [nssm_bin, "remove", svc, "confirm"],
                    log=log,
                    report=report,
                    dry_run=opts.dry_run,
                    runner=runner,
                )
            else:
                _exec(
                    ["sc.exe", "stop", svc],
                    log=log,
                    report=report,
                    dry_run=opts.dry_run,
                    runner=runner,
                    allow_fail=True,
                )
                rm = _exec(
                    ["sc.exe", "delete", svc],
                    log=log,
                    report=report,
                    dry_run=opts.dry_run,
                    runner=runner,
                )
            if rm.returncode == 0:
                report.services_stopped.append(f"service:{svc}")
                log.info(f"  Removed Windows service: {svc}")
        else:
            log.detail(f"  Windows service '{svc}' not found.")


def _remove_windows_firewall_rules(
    opts: UninstallOptions,
    *,
    log: _Logger,
    report: UninstallReport,
    runner: CommandRunner,
) -> None:
    log.info("[2/5] Checking Windows Firewall rules...")
    patterns = (
        [f"{prefix}{opts.port})" for prefix in FIREWALL_RULE_PREFIXES]
        if opts.port is not None
        else [f"{prefix}*)" for prefix in FIREWALL_RULE_PREFIXES]
    )
    ps_patterns = ", ".join(_ps_quote(p) for p in patterns)
    ps_script = (
        f"foreach ($pat in @({ps_patterns})) {{ "
        "$rules = @(Get-NetFirewallRule -DisplayName $pat -ErrorAction SilentlyContinue); "
        "foreach ($r in $rules) { "
        "Write-Output $r.DisplayName; "
        "Remove-NetFirewallRule -Name $r.Name -ErrorAction Stop "
        "} }"
    )
    res = _exec(
        ["powershell", "-NoProfile", "-Command", ps_script],
        log=log,
        report=report,
        dry_run=opts.dry_run,
        runner=runner,
        allow_fail=True,
    )
    if opts.dry_run:
        return
    if res.returncode == 0 and res.stdout:
        for line in res.stdout.splitlines():
            name = line.strip()
            if name:
                report.firewall_rules_removed.append(name)
                log.info(f"  Removed firewall rule: {name}")
    elif res.returncode != 0:
        report.warnings.append(
            f"Could not remove firewall rule(s) matching {patterns}: {res.stderr or res.stdout}"
        )
    else:
        log.detail(f"  No firewall rules matching {patterns}.")


def _stop_linux_services(
    opts: UninstallOptions,
    *,
    log: _Logger,
    report: UninstallReport,
    runner: CommandRunner,
) -> None:
    log.info("[1/5] Checking systemd services...")
    systemctl = shutil.which("systemctl")
    if systemctl is None:
        log.detail("  systemctl not available on this host.")
        return

    raw_units = [opts.service_name] if opts.service_name else list(DEFAULT_LINUX_UNITS)
    for raw_unit in raw_units:
        unit = raw_unit if raw_unit.endswith(".service") else f"{raw_unit}.service"
        unit_path = Path("/etc/systemd/system") / unit

        q = _exec(
            [systemctl, "list-unit-files", unit, "--no-legend"],
            log=log,
            report=report,
            dry_run=opts.dry_run,
            runner=runner,
            allow_fail=True,
        )
        exists = opts.dry_run or unit_path.exists() or (q.returncode == 0 and unit in q.stdout)
        if not exists:
            log.detail(f"  systemd unit '{unit}' not found.")
            continue

        _exec(
            [systemctl, "stop", unit],
            log=log,
            report=report,
            dry_run=opts.dry_run,
            runner=runner,
            allow_fail=True,
        )
        _exec(
            [systemctl, "disable", unit],
            log=log,
            report=report,
            dry_run=opts.dry_run,
            runner=runner,
            allow_fail=True,
        )
        if opts.dry_run:
            log.info(f"  [DRY RUN] $ rm -f {unit_path}")
        elif unit_path.exists():
            try:
                log.detail(f"  $ rm -f {unit_path}")
                unit_path.unlink()
                report.paths_removed.append(unit_path)
                log.info(f"  Removed unit file: {unit_path}")
            except OSError as exc:
                report.warnings.append(f"Could not remove {unit_path}: {exc}")
        _exec(
            [systemctl, "daemon-reload"],
            log=log,
            report=report,
            dry_run=opts.dry_run,
            runner=runner,
            allow_fail=True,
        )
        _exec(
            [systemctl, "reset-failed"],
            log=log,
            report=report,
            dry_run=opts.dry_run,
            runner=runner,
            allow_fail=True,
        )
        report.services_stopped.append(f"systemd:{unit}")
        log.info(f"  Stopped and removed systemd service: {unit}")


def _self_and_ancestors() -> set[int]:
    pids = {os.getpid()}
    try:
        import psutil

        for parent in psutil.Process(os.getpid()).parents():
            pids.add(parent.pid)
    except Exception:
        pids.add(os.getppid())
    return pids


def _find_tester_processes(
    *,
    install_dir: Path | None,
    data_dir: Path,
) -> list[tuple[int, str, str]]:
    try:
        import psutil
    except ImportError:
        return []

    skip_pids = _self_and_ancestors()
    kernel_names = {
        "system",
        "system idle process",
        "registry",
        "memcompression",
        "secure system",
        "smss.exe",
        "csrss.exe",
    }
    install_norm = (
        os.path.normcase(str(install_dir.resolve())).rstrip("\\/") + os.sep
        if install_dir is not None and not _is_source_repo(install_dir)
        else ""
    )
    data_norm = os.path.normcase(str(data_dir.resolve())).rstrip("\\/")
    matches: list[tuple[int, str, str]] = []

    for proc in psutil.process_iter(["pid", "name", "exe", "cmdline"]):
        if proc.pid in skip_pids or proc.pid <= 4:
            continue
        try:
            name = proc.info.get("name") or "process"
            if name.lower() in kernel_names:
                continue
            exe = proc.info.get("exe") or ""
            # Only trust absolute paths — Windows kernel pseudo-processes (e.g. PID 148 "Registry")
            # return bare names that os.path.abspath() would falsely resolve under cwd/install_dir.
            exe_norm = os.path.normcase(os.path.normpath(exe)) if os.path.isabs(exe) else ""
            cmdline = [str(a) for a in (proc.info.get("cmdline") or []) if a]
            cmd_str = " ".join(cmdline)
            cmd_norm = os.path.normcase(cmd_str)

            hit = (
                bool(
                    install_norm
                    and (
                        (exe_norm and exe_norm.startswith(install_norm))
                        or install_norm.rstrip(os.sep) in cmd_norm
                    )
                )
                or bool(
                    data_norm
                    and data_norm in cmd_norm
                    and (
                        "server.cli" in cmd_norm
                        or "harsha" in name.lower()
                        or "tester" in name.lower()
                        or "granian" in cmd_norm
                        or "marimo" in cmd_norm
                    )
                )
                or (
                    "server.cli" in cmd_norm
                    and ("serve" in cmd_norm or "dev" in cmd_norm)
                    and "uninstall" not in cmd_norm
                )
            )

            if hit:
                matches.append((proc.pid, name, cmd_str or exe))
        except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess, OSError):
            continue
    return matches


def _stop_running_processes(
    opts: UninstallOptions,
    *,
    install_dir: Path | None,
    data_dir: Path,
    log: _Logger,
    report: UninstallReport,
) -> None:
    step = "[3/5]" if os.name == "nt" else "[2/5]"
    log.info(f"{step} Checking running Tester processes...")
    matches = _find_tester_processes(install_dir=install_dir, data_dir=data_dir)
    if not matches:
        log.detail("  No running Tester processes found.")
        return

    try:
        import psutil
    except ImportError:
        report.warnings.append("psutil is not installed; skipped process inspection.")
        return

    signaled = []
    for pid, name, cmd_str in matches:
        stop_cmd = (
            f"Stop-Process -Id {pid} -Force" if os.name == "nt" else f"kill -TERM {pid}"
        )
        report.commands_run.append(stop_cmd)
        if opts.dry_run:
            log.info(f"  [DRY RUN] $ {stop_cmd}  # {name}: {cmd_str}")
            continue
        log.info(f"  Stopping PID {pid} ({name})")
        log.detail(f"  $ {stop_cmd}  # {name}: {cmd_str}")
        try:
            proc = psutil.Process(pid)
            proc.terminate()
            signaled.append(proc)
        except psutil.NoSuchProcess:
            continue
        except psutil.Error as exc:
            report.warnings.append(f"Could not terminate PID {pid} ({name}): {exc}")

    if opts.dry_run:
        return

    alive = []
    for proc in signaled:
        try:
            proc.wait(timeout=5)
        except psutil.TimeoutExpired:
            alive.append(proc)
        except psutil.Error as exc:
            if not isinstance(exc, psutil.NoSuchProcess):
                report.warnings.append(f"Could not wait for PID {proc.pid}: {exc}")
    for proc in alive:
        kill_cmd = (
            f"Stop-Process -Id {proc.pid} -Force"
            if os.name == "nt"
            else f"kill -KILL {proc.pid}"
        )
        report.commands_run.append(kill_cmd)
        log.detail(f"  Process {proc.pid} still running; escalating: $ {kill_cmd}")
        with contextlib.suppress(psutil.Error):
            proc.kill()
    for proc in alive:
        with contextlib.suppress(psutil.Error):
            proc.wait(timeout=3)

    for pid, name, _ in matches:
        if not psutil.pid_exists(pid):
            report.processes_stopped.append(f"{pid}:{name}")
        else:
            report.warnings.append(f"Process PID {pid} ({name}) is still running.")


def _backup_database(
    opts: UninstallOptions,
    *,
    db_path: Path,
    backup_dest: Path,
    key_file: Path | None,
    has_keyring: bool,
    log: _Logger,
    report: UninstallReport,
) -> bool:
    if not db_path.is_file():
        return True
    if opts.dry_run:
        log.info(
            f"  [DRY RUN] Snapshot SQLite DB: {db_path} -> {backup_dest}"
        )
        if key_file is not None:
            log.info(
                f"  [DRY RUN] Copy data key: {key_file} -> {backup_dest.parent / 'data-key'}"
            )
        return True
    try:
        log.info(f"  Backing up database: {db_path} -> {backup_dest}")
        log.detail(f"  $ tester db snapshot --out {_format_cmd([str(backup_dest)])}")
        saved = snapshot_database(db_path, backup_dest)
        report.backup_path = saved
        log.info(
            f"  Backup written: {saved} ({_format_bytes(_path_size(saved))})"
        )
        if key_file is not None:
            key_dest = saved.parent / "data-key"
            shutil.copy2(key_file, key_dest)
            if os.name != "nt":
                with contextlib.suppress(OSError):
                    os.chmod(key_dest, 0o600)
            report.backup_key_path = key_dest
            log.info(
                f"  Vault key copied: {key_dest} (REQUIRED to decrypt secrets in the backup!)"
            )
        elif has_keyring:
            log.info(
                "  Note: Vault key is stored in the OS keyring. "
                "Export it with `tester db key export --out <file>.testerkey` if restoring on another machine."
            )
        return True
    except Exception as exc:
        report.errors.append(f"Database backup failed: {exc}")
        log.info(f"  ERROR: Database backup failed: {exc}")
        return False


def _clear_data_and_key(
    opts: UninstallOptions,
    *,
    action: DbAction,
    data_dir: Path,
    key_file: Path | None,
    has_keyring: bool,
    log: _Logger,
    report: UninstallReport,
) -> None:
    step = "[4/5]" if os.name == "nt" else "[3/5]"
    log.info(f"{step} Handling data directory and vault key...")

    if action in ("keep", "backup-keep"):
        if data_dir.exists():
            report.paths_kept.append(data_dir)
            log.info(f"  Keeping data directory: {data_dir}")
        if has_keyring:
            log.info(
                f"  Keeping OS keyring entry ({KEYRING_SERVICE}/{KEYRING_ENTRY}) so the database remains decryptable."
            )
        return

    # Delete data directory contents and root
    if data_dir.exists():
        rm_display = (
            f'rmdir /s /q "{data_dir}"' if os.name == "nt" else f"rm -rf {shlex.quote(str(data_dir))}"
        )
        report.commands_run.append(rm_display)
        if opts.dry_run:
            log.info(
                f"  [DRY RUN] $ {rm_display} ({_format_bytes(_path_size(data_dir))})"
            )
        else:
            log.detail(f"  $ {rm_display}")
            try:
                if log.verbose:
                    for entry in sorted(data_dir.iterdir()):
                        size = _path_size(entry)
                        log.detail(f"    removing {entry} ({_format_bytes(size)})")
                t0 = time.perf_counter()
                _remove_path(data_dir)
                report.paths_removed.append(data_dir)
                log.info(f"  Removed data directory: {data_dir} ({time.perf_counter() - t0:.2f}s)")
            except OSError as exc:
                report.errors.append(f"Failed to remove data directory {data_dir}: {exc}")
                log.info(f"  ERROR: Could not remove {data_dir}: {exc}")
    else:
        log.detail(f"  Data directory does not exist: {data_dir}")

    # Standalone key file outside data_dir
    if key_file is not None and key_file.exists() and not _is_inside(key_file, data_dir):
        rm_key = (
            f'del /f /q "{key_file}"' if os.name == "nt" else f"rm -f {shlex.quote(str(key_file))}"
        )
        report.commands_run.append(rm_key)
        if opts.dry_run:
            log.info(f"  [DRY RUN] $ {rm_key}")
        else:
            log.detail(f"  $ {rm_key}")
            try:
                _remove_path(key_file)
                report.paths_removed.append(key_file)
                log.info(f"  Removed vault key file: {key_file}")
            except OSError as exc:
                report.errors.append(f"Failed to remove vault key file {key_file}: {exc}")

    # OS keyring entry
    if has_keyring:
        kr_cmd = f"keyring.delete_password('{KEYRING_SERVICE}', '{KEYRING_ENTRY}')"
        report.commands_run.append(kr_cmd)
        if opts.dry_run:
            log.info(f"  [DRY RUN] $ {kr_cmd}")
        else:
            log.detail(f"  $ {kr_cmd}")
            try:
                import keyring

                keyring.delete_password(KEYRING_SERVICE, KEYRING_ENTRY)
                report.keyring_deleted = True
                log.info(
                    f"  Removed OS keyring entry: {KEYRING_SERVICE}/{KEYRING_ENTRY}"
                )
            except Exception as exc:
                report.warnings.append(
                    f"Could not delete OS keyring entry '{KEYRING_SERVICE}/{KEYRING_ENTRY}': {exc}"
                )


def _schedule_windows_self_delete(
    install_dir: Path,
    *,
    log: _Logger,
    report: UninstallReport,
) -> None:
    # Run from %TEMP% so cmd.exe never holds a directory handle on install_dir itself,
    # and retry until tester.exe / harsha.exe / python.exe release their file locks.
    cmd_str = (
        f'ping -n 2 127.0.0.1 >nul & '
        f'for /L %i in (1,1,15) do ('
        f'if exist "{install_dir}" (rmdir /s /q "{install_dir}" >nul 2>&1 & '
        f'if exist "{install_dir}" ping -n 2 127.0.0.1 >nul)'
        f')'
    )
    report.commands_run.append(f'cmd.exe /c "{cmd_str}"')
    log.info(f"  Scheduling delayed removal of locked install directory: {install_dir}")
    log.detail(f'  $ cmd.exe /c "{cmd_str}"')
    flags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(
        subprocess, "CREATE_NEW_PROCESS_GROUP", 0
    )
    subprocess.Popen(
        ["cmd.exe", "/c", cmd_str],
        cwd=tempfile.gettempdir(),
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=flags,
        close_fds=True,
    )
    report.self_delete_scheduled = True


def _clear_install_dir(
    opts: UninstallOptions,
    *,
    install_dir: Path | None,
    log: _Logger,
    report: UninstallReport,
) -> None:
    step = "[5/5]" if os.name == "nt" else "[4/5]"
    log.info(f"{step} Handling install directory...")
    if install_dir is None:
        log.detail("  No installed application directory detected.")
        return
    if _is_source_repo(install_dir):
        report.paths_kept.append(install_dir)
        log.info(
            f"  Skipping '{install_dir}' because it looks like a source repository."
        )
        return
    if opts.keep_install:
        report.paths_kept.append(install_dir)
        log.info(f"  Keeping install directory (--keep-install): {install_dir}")
        return
    if not install_dir.exists():
        log.detail(f"  Install directory does not exist: {install_dir}")
        return

    rm_display = (
        f'rmdir /s /q "{install_dir}"'
        if os.name == "nt"
        else f"rm -rf {shlex.quote(str(install_dir))}"
    )
    report.commands_run.append(rm_display)
    if opts.dry_run:
        log.info(
            f"  [DRY RUN] $ {rm_display} ({_format_bytes(_path_size(install_dir))})"
        )
        return

    running_inside = _is_inside(Path(sys.executable), install_dir) or _is_inside(
        Path(__file__), install_dir
    )
    if os.name == "nt" and running_inside:
        _schedule_windows_self_delete(install_dir, log=log, report=report)
        return

    log.detail(f"  $ {rm_display}")
    try:
        if log.verbose:
            for entry in sorted(install_dir.iterdir()):
                log.detail(f"    removing {entry} ({_format_bytes(_path_size(entry))})")
        t0 = time.perf_counter()
        _remove_path(install_dir)
        report.paths_removed.append(install_dir)
        log.info(f"  Removed install directory: {install_dir} ({time.perf_counter() - t0:.2f}s)")
    except OSError as exc:
        if os.name == "nt":
            _schedule_windows_self_delete(install_dir, log=log, report=report)
            report.warnings.append(
                f"Direct removal hit a file lock ({exc}); scheduled delayed cleanup."
            )
        else:
            report.errors.append(
                f"Failed to remove install directory {install_dir}: {exc}"
            )
            log.info(f"  ERROR: Could not remove {install_dir}: {exc}")


def _load_install_manifest(install_dir: Path | None) -> dict[str, Any] | None:
    if install_dir is None:
        return None
    manifest_path = install_dir / "install-manifest.json"
    if not manifest_path.is_file():
        return None
    try:
        raw = json.loads(manifest_path.read_text(encoding="utf-8-sig"))
        return raw if isinstance(raw, dict) else None
    except Exception:
        return None


def run_uninstall(
    opts: UninstallOptions,
    *,
    runner: CommandRunner | None = None,
    prompt_fn: PromptFn | None = None,
    stream: TextIO | None = None,
    is_tty: bool | None = None,
) -> tuple[int, UninstallReport]:
    out = stream or sys.stdout
    cmd_runner = runner or _default_runner
    ask = prompt_fn or input
    tty = sys.stdin.isatty() if is_tty is None else is_tty
    log = _Logger(verbose=opts.verbose, stream=out)
    report = UninstallReport()

    install_dir = (
        opts.install_dir.resolve()
        if opts.install_dir is not None
        else _detect_install_dir()
    )
    manifest = _load_install_manifest(install_dir)
    effective_opts = opts
    if manifest is not None:
        log.detail(f"  Loaded install manifest: {install_dir / 'install-manifest.json'}")
        if opts.data_dir is None and isinstance(manifest.get("data_dir"), str):
            effective_opts = UninstallOptions(
                **{
                    **opts.__dict__,
                    "data_dir": Path(manifest["data_dir"]),
                }
            )
        if effective_opts.service_name is None:
            m_svc = manifest.get("task_name") or manifest.get("service_name")
            if isinstance(m_svc, str) and m_svc:
                effective_opts = UninstallOptions(
                    **{**effective_opts.__dict__, "service_name": m_svc}
                )
        if effective_opts.port is None and isinstance(manifest.get("port"), int):
            effective_opts = UninstallOptions(
                **{**effective_opts.__dict__, "port": manifest["port"]}
            )

    data_dir = (effective_opts.data_dir or get_data_dir()).resolve()
    prev_harsha = os.environ.get("HARSHA_DATA_DIR")
    prev_tester = os.environ.get("TESTER_DATA_DIR")
    os.environ["HARSHA_DATA_DIR"] = str(data_dir)
    os.environ["TESTER_DATA_DIR"] = str(data_dir)
    try:
        db_path = get_db_path().resolve()
        db_files = _db_sidecars(db_path)
        key_file = _resolve_key_file(data_dir)
        if key_file is None and manifest and isinstance(manifest.get("key_file"), str):
            m_key = Path(manifest["key_file"])
            if m_key.is_file():
                key_file = m_key
        has_keyring = _has_keyring_entry()

        log.info("Tester Uninstall" + (" [DRY RUN]" if effective_opts.dry_run else ""))
        log.info(f"  Data directory:    {data_dir} (exists={data_dir.exists()})")
        log.info(f"  Database path:     {db_path} (exists={db_path.is_file()})")
        log.info(
            f"  Install directory: {install_dir if install_dir else '(not detected)'}"
        )

        action, backup_dest, abort_code = _decide_db_action(
            effective_opts,
            db_path=db_path,
            db_files=db_files,
            data_dir=data_dir,
            key_file=key_file,
            has_keyring=has_keyring,
            log=log,
            prompt_fn=ask,
            is_tty=tty,
        )
        if action == "abort":
            log.info("Uninstall aborted. No changes were made.")
            return abort_code, report

        if os.name == "nt":
            _stop_windows_services(effective_opts, log=log, report=report, runner=cmd_runner)
            _remove_windows_firewall_rules(effective_opts, log=log, report=report, runner=cmd_runner)
        else:
            _stop_linux_services(effective_opts, log=log, report=report, runner=cmd_runner)

        _stop_running_processes(
            effective_opts,
            install_dir=install_dir,
            data_dir=data_dir,
            log=log,
            report=report,
        )

        # Backup AFTER stopping services/processes so the snapshot is quiescent and clean.
        if action in ("backup-delete", "backup-keep") and backup_dest is not None:
            ok = _backup_database(
                effective_opts,
                db_path=db_path,
                backup_dest=backup_dest,
                key_file=key_file,
                has_keyring=has_keyring,
                log=log,
                report=report,
            )
            if not ok:
                log.info("Aborting data removal because the database backup failed.")
                return 1, report

        _clear_data_and_key(
            effective_opts,
            action=action,
            data_dir=data_dir,
            key_file=key_file,
            has_keyring=has_keyring,
            log=log,
            report=report,
        )

        _clear_install_dir(
            effective_opts,
            install_dir=install_dir,
            log=log,
            report=report,
        )
    finally:
        if prev_harsha is None:
            os.environ.pop("HARSHA_DATA_DIR", None)
        else:
            os.environ["HARSHA_DATA_DIR"] = prev_harsha
        if prev_tester is None:
            os.environ.pop("TESTER_DATA_DIR", None)
        else:
            os.environ["TESTER_DATA_DIR"] = prev_tester

    log.info("")
    log.info("Uninstall Summary:")
    log.info(
        f"  Services/tasks removed: {len(report.services_stopped)}"
        + (f" ({', '.join(report.services_stopped)})" if report.services_stopped else "")
    )
    if os.name == "nt":
        log.info(f"  Firewall rules removed: {len(report.firewall_rules_removed)}")
    log.info(
        f"  Processes stopped:      {len(report.processes_stopped)}"
        + (
            f" ({', '.join(report.processes_stopped)})"
            if report.processes_stopped
            else ""
        )
    )
    if report.backup_path:
        log.info(f"  Database backup:        {report.backup_path}")
    if report.backup_key_path:
        log.info(f"  Key backup:             {report.backup_key_path}")
    log.info(f"  Paths removed:          {len(report.paths_removed)}")
    if report.self_delete_scheduled:
        log.info(f"  Scheduled removal:      {install_dir} (runs on exit)")
    if report.paths_kept:
        log.info(
            "  Paths kept:             " + ", ".join(str(p) for p in report.paths_kept)
        )
    if report.keyring_deleted:
        log.info(f"  OS keyring deleted:     {KEYRING_SERVICE}/{KEYRING_ENTRY}")
    if report.warnings:
        log.info("Warnings:")
        for w in report.warnings:
            log.info(f"  [!] {w}")
    if report.errors:
        log.info("Errors:")
        for e in report.errors:
            log.info(f"  [x] {e}")
        return 1, report
    if opts.dry_run:
        log.info("Dry run complete. No changes were made.")
    else:
        log.info("Tester uninstall complete.")
    return 0, report


def add_uninstall_subparser(
    commands: argparse._SubParsersAction[argparse.ArgumentParser],
) -> None:
    p = commands.add_parser(
        "uninstall",
        help="Stop all Tester services/processes, remove firewall rules, and clear data (with DB backup prompt)",
    )
    p.add_argument(
        "--dir",
        type=str,
        default=argparse.SUPPRESS,
        help="Root directory for database, logs, and config (overrides TESTER_DATA_DIR)",
    )
    p.add_argument(
        "--install-dir",
        type=Path,
        default=None,
        help="Installed application directory to remove (auto-detected if omitted)",
    )
    p.add_argument(
        "--service-name",
        type=str,
        default=None,
        help="Override scheduled task / Windows service / systemd unit name",
    )
    p.add_argument(
        "--port",
        type=int,
        default=None,
        help="Limit Windows Firewall rule removal to a specific port",
    )
    db_group = p.add_mutually_exclusive_group()
    db_group.add_argument(
        "--delete-db",
        action="store_true",
        help="Delete the database and data directory (combine with --backup-db to snapshot first)",
    )
    db_group.add_argument(
        "--keep-db",
        action="store_true",
        help="Keep the database, data directory, and vault key",
    )
    p.add_argument(
        "--backup-db",
        nargs="?",
        const="AUTO",
        default=None,
        metavar="PATH",
        help="Back up the database (WAL-safe snapshot) before clearing (optional path or directory)",
    )
    p.add_argument(
        "--keep-install",
        action="store_true",
        help="Stop services and clear data without removing the install directory",
    )
    p.add_argument(
        "--dry-run",
        action="store_true",
        help="Show everything that would be stopped, backed up, or deleted without changing anything",
    )
    p.add_argument(
        "-y",
        "--yes",
        action="store_true",
        help="Skip confirmation prompts (still requires --delete-db, --keep-db, or --backup-db when a DB exists)",
    )
    p.add_argument(
        "-v",
        "--verbose",
        action="store_true",
        default=argparse.SUPPRESS,
        help="Print every command executed, stdout/stderr, PID stopped, and path removed",
    )


def uninstall_cmd(args: argparse.Namespace) -> int:
    raw_backup = getattr(args, "backup_db", None)
    backup_path: Path | None = None
    if raw_backup == "AUTO":
        backup_path = _default_backup_path()
    elif raw_backup is not None:
        backup_path = Path(raw_backup)

    data_dir_arg = getattr(args, "dir", None)
    opts = UninstallOptions(
        data_dir=Path(data_dir_arg).resolve() if data_dir_arg else None,
        install_dir=args.install_dir,
        service_name=args.service_name,
        port=args.port,
        verbose=bool(getattr(args, "verbose", False)),
        dry_run=bool(getattr(args, "dry_run", False)),
        keep_install=bool(getattr(args, "keep_install", False)),
        backup_db=backup_path,
        delete_db=bool(getattr(args, "delete_db", False)),
        keep_db=bool(getattr(args, "keep_db", False)),
        yes=bool(getattr(args, "yes", False)),
    )
    code, _ = run_uninstall(opts)
    return code
