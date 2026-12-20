from __future__ import annotations

import argparse
import contextlib
import hashlib
import os
import shutil
import signal
import socket
import subprocess
import sys
import time
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

import psutil

DEFAULT_API_PORT = 8787
DEFAULT_WEB_PORT = 5173
SHUTDOWN_TIMEOUT_SECONDS = 5


def workspace_root() -> Path:
    return Path(__file__).resolve().parents[4]


def reset_dev_environment() -> str:
    """Reset local development environment: remove DB, keys, and storage, re-run migrations, and generate a setup token."""
    import gc
    import stat

    import uuid_utils

    from server.database.connection import open_connection
    from server.database.migrate import run_migrations
    from server.paths import get_data_dir, get_db_path
    from server.security.tokens import generate_setup_token, hash_token

    data_dir = get_data_dir()
    db_path = get_db_path()

    def _remove_readonly(
        func: Callable[[str], Any], path: str, excinfo: object
    ) -> None:
        with contextlib.suppress(Exception):
            os.chmod(path, stat.S_IWRITE)
            func(path)

    # Clean subdirectories and locks created by the server
    for name in ("teams", "users", "notebooks"):
        path = data_dir / name
        if path.is_dir():
            for _ in range(5):
                try:
                    shutil.rmtree(path, onexc=_remove_readonly)
                    break
                except OSError:
                    gc.collect()
                    time.sleep(0.1)

    tunnel_lock = data_dir / "tunnels.lock"
    if tunnel_lock.exists():
        with contextlib.suppress(OSError):
            tunnel_lock.unlink()

    # Clear key file or OS keyring entry
    env_file = os.environ.get("TESTER_DATA_KEY_FILE")
    if env_file:
        key_path = Path(env_file)
        if key_path.exists():
            with contextlib.suppress(OSError):
                key_path.unlink()
    else:
        with contextlib.suppress(Exception):
            import keyring

            keyring.delete_password("tester", "data-key")

    # Delete database and WAL/SHM files
    for p in (db_path, Path(f"{db_path}-wal"), Path(f"{db_path}-shm")):
        if p.exists():
            with contextlib.suppress(OSError):
                p.unlink()

    conn = open_connection(db_path)
    cursor = conn.cursor()
    cursor.execute(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
    )
    existing_tables = [
        row[0]
        for row in cursor.fetchall()
        if isinstance(row[0], str)
        and row[0] not in {"schema_migrations", "sqlite_sequence"}
    ]
    if existing_tables:
        with conn:
            cursor.execute("PRAGMA foreign_keys = OFF")
            for table in existing_tables:
                escaped_table = table.replace('"', '""')
                cursor.execute(f'DELETE FROM "{escaped_table}"')
            cursor.execute("PRAGMA foreign_keys = ON")
            cursor.execute(
                """
                INSERT OR IGNORE INTO platform_settings (key, value, updated_at) VALUES
                  ('allow_personal_workbook', 'true', 0),
                  ('allow_create_team', 'false', 0),
                  ('default_landing_page', 'account', 0)
                """
            )

    run_migrations(conn)

    now = int(time.time() * 1000)
    raw_token = generate_setup_token()
    token_h = hash_token(raw_token)
    token_id = str(uuid_utils.uuid7())
    exp = now + 3600 * 1000

    cursor = conn.cursor()
    with conn:
        cursor.execute(
            """
            INSERT INTO installation (id, created_at, initialized_at)
            VALUES (1, ?, NULL)
            ON CONFLICT(id) DO UPDATE SET initialized_at = NULL, created_at = excluded.created_at
            """,
            (now,),
        )
        cursor.execute(
            """
            INSERT INTO setup_tokens (id, token_hash, created_at, expires_at, consumed_at, revoked_at)
            VALUES (?, ?, ?, ?, NULL, NULL)
            """,
            (token_id, token_h, now, exp),
        )
    conn.close()
    return raw_token


def _start_process(command: list[str], root: Path) -> subprocess.Popen[bytes]:
    if os.name == "nt":
        return subprocess.Popen(
            command,
            cwd=root,
            creationflags=subprocess.CREATE_NEW_PROCESS_GROUP,
        )
    return subprocess.Popen(command, cwd=root, start_new_session=True)


def _stop_process(process: subprocess.Popen[bytes]) -> None:
    tracked: list[psutil.Process] = []
    try:
        root_process = psutil.Process(process.pid)
        tracked = [root_process, *root_process.children(recursive=True)]
    except (psutil.AccessDenied, psutil.NoSuchProcess, psutil.ZombieProcess):
        tracked = []

    if os.name == "nt":
        if process.poll() is None:
            with contextlib.suppress(OSError):
                process.send_signal(signal.CTRL_BREAK_EVENT)
    else:
        with contextlib.suppress(ProcessLookupError, PermissionError):
            os.killpg(process.pid, signal.SIGTERM)

    if tracked:
        _, alive = psutil.wait_procs(tracked, timeout=SHUTDOWN_TIMEOUT_SECONDS)
        for child in alive:
            with contextlib.suppress(psutil.Error):
                child.kill()
        if alive:
            psutil.wait_procs(alive, timeout=SHUTDOWN_TIMEOUT_SECONDS)

    if process.poll() is None:
        try:
            process.wait(timeout=SHUTDOWN_TIMEOUT_SECONDS)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()

    if os.name != "nt":
        with contextlib.suppress(ProcessLookupError, PermissionError):
            os.killpg(process.pid, signal.SIGKILL)


def _port_is_occupied(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        try:
            probe.bind(("127.0.0.1", port))
        except OSError:
            return True
    return False


def _port_owner(port: int) -> tuple[int | None, str | None]:
    try:
        connections = psutil.net_connections(kind="tcp")
    except psutil.Error:
        return None, None

    for connection in connections:
        local_port: object = getattr(connection.laddr, "port", None)
        if (
            connection.status == psutil.CONN_LISTEN
            and local_port == port
            and connection.pid is not None
        ):
            try:
                return connection.pid, psutil.Process(connection.pid).name()
            except (psutil.AccessDenied, psutil.NoSuchProcess, psutil.ZombieProcess):
                return connection.pid, None
    return None, None


def _warn_if_web_port_occupied() -> bool:
    if not _port_is_occupied(DEFAULT_WEB_PORT):
        return False

    pid, process_name = _port_owner(DEFAULT_WEB_PORT)
    if pid is not None and process_name:
        owner = f"{process_name} (PID {pid})"
    elif pid is not None:
        owner = f"PID {pid}"
    else:
        owner = "an unidentified process"
    warning = [
        f"Warning: web port {DEFAULT_WEB_PORT} is already occupied by {owner}.",
        "PowerShell - check:",
        f"  Get-NetTCPConnection -LocalPort {DEFAULT_WEB_PORT} -State Listen | "
        "ForEach-Object { Get-Process -Id $_.OwningProcess }",
        "PowerShell - stop:",
        f"  $listenerPid = (Get-NetTCPConnection -LocalPort {DEFAULT_WEB_PORT} "
        "-State Listen).OwningProcess; Stop-Process -Id $listenerPid -Force",
        "Linux - check:",
        f"  sudo lsof -nP -iTCP:{DEFAULT_WEB_PORT} -sTCP:LISTEN",
        "Linux - stop:",
        "  kill <PID>  # PID shown by lsof above (use sudo kill <PID> if needed)",
        "Starting the web app on the next available port.",
    ]
    print("\033[1;93m" + "\n".join(warning) + "\033[0m\n")
    return True


def _web_deps_fingerprint(root: Path) -> str:
    hasher = hashlib.sha256()
    manifest_paths = [
        root / "bun.lock",
        root / "package.json",
        *sorted((root / "web").glob("*/package.json")),
    ]
    for path in manifest_paths:
        if path.is_file():
            hasher.update(path.relative_to(root).as_posix().encode("utf-8"))
            hasher.update(b"\0")
            hasher.update(path.read_bytes())
            hasher.update(b"\0")
    return hasher.hexdigest()


def _ensure_web_dependencies(bun: str, root: Path) -> int:
    root_modules = root / "node_modules"
    app_modules = root / "web" / "app" / "node_modules"
    stamp_path = root_modules / ".tester-bun-deps.sha256"
    fingerprint = _web_deps_fingerprint(root)

    if root_modules.is_dir() and app_modules.is_dir() and stamp_path.is_file():
        with contextlib.suppress(OSError):
            if stamp_path.read_text(encoding="utf-8").strip() == fingerprint:
                return 0

    print("Checking web dependencies...")
    install = subprocess.run(
        [bun, "install", "--frozen-lockfile"],
        cwd=root,
        check=False,
    )
    if install.returncode == 0:
        with contextlib.suppress(OSError):
            stamp_path.write_text(fingerprint, encoding="utf-8")
        return 0

    if root_modules.is_dir() and app_modules.is_dir():
        print("Notice: Proceeding with existing installed node_modules.")
        return 0

    print(
        "Bun could not install the locked web dependencies.",
        file=sys.stderr,
    )
    return install.returncode


def run(
    api_port: int = DEFAULT_API_PORT,
    host: str | None = None,
    data_dir: str | None = None,
    reload: bool = True,
    reset: bool = False,
    totp: str | None = None,
) -> int:
    if data_dir:
        os.environ["TESTER_DATA_DIR"] = str(Path(data_dir).resolve())

    bun = shutil.which("bun")
    if bun is None:
        candidate = (
            Path.home() / ".bun" / "bin" / ("bun.exe" if os.name == "nt" else "bun")
        )
        if candidate.is_file():
            bun = str(candidate)

    if bun is None:
        print(
            "Bun was not found on PATH. Install Bun from https://bun.sh/ "
            "and run `bun install`.",
            file=sys.stderr,
        )
        return 2

    if totp is not None:
        from server.config import normalize_totp_mode

        norm_totp = normalize_totp_mode(totp)
        os.environ["HARSHA_TOTP_MODE"] = norm_totp
        os.environ["TESTER_TOTP_MODE"] = norm_totp

    os.environ.setdefault("TESTER_DEV_MODE", "1")
    os.environ["HARSHA_API_PORT"] = str(api_port)
    os.environ["TESTER_API_PORT"] = str(api_port)

    root = workspace_root()

    if _port_is_occupied(api_port):
        pid, owner = _port_owner(api_port)
        owner_name = f"{owner} (PID {pid})" if pid else "an existing process"
        print(
            f"\033[1;91mError: API port {api_port} is already occupied by {owner_name}.\n"
            "Please stop the existing Tester server before running dev.\033[0m\n",
            file=sys.stderr,
        )
        return 1

    if reset:
        print("Resetting Tester local data and starting fresh...")
        setup_token = reset_dev_environment()
        print("\n=======================================================")
        print("Tester setup token generated (valid for 1 hour):")
        print(f"  {setup_token}")
        print("=======================================================\n")

    install_status = _ensure_web_dependencies(bun, root)
    if install_status != 0:
        return install_status

    bind_host = host or "127.0.0.1"
    backend_code = f"from server.cli import serve; serve(host={bind_host!r}, port={api_port!r}, reload={reload!r})"
    web_cmd = [bun, "run", "dev"]
    if host:
        web_cmd.extend(["--", "--host", host])
    commands = {
        "api": [sys.executable, "-c", backend_code],
        "web": web_cmd,
    }
    processes: dict[str, subprocess.Popen[bytes]] = {}

    display_host = host or "127.0.0.1"
    print(f"Starting Tester API at http://{display_host}:{api_port}")
    if _warn_if_web_port_occupied():
        print("Starting Tester web app on the next available port.")
    else:
        print(f"Starting Tester web app at http://{display_host}:{DEFAULT_WEB_PORT}")
    from server.config import load_settings

    active_settings = load_settings()
    print(f"Authenticator OTP mode: {active_settings.resolved_totp_mode}")
    print("Press Ctrl+C to stop both processes.\n")

    try:
        for name, command in commands.items():
            processes[name] = _start_process(command, root)

        while True:
            for name, process in processes.items():
                return_code = process.poll()
                if return_code is not None:
                    if return_code != 0:
                        print(
                            f"\n{name} exited with status {return_code}.",
                            file=sys.stderr,
                        )
                    return return_code
            time.sleep(0.1)
    except KeyboardInterrupt:
        print("\nStopping Tester...")
        return 0
    finally:
        for process in processes.values():
            _stop_process(process)


def main(argv: Sequence[str] | None = None) -> None:
    parser = argparse.ArgumentParser(
        prog="dev",
        description="Run the Tester API and web app together.",
    )
    parser.add_argument("--api-port", type=int, default=DEFAULT_API_PORT)
    parser.add_argument(
        "--host",
        type=str,
        default=None,
        help="Host address to bind to (e.g. 0.0.0.0 or 127.0.0.1)",
    )
    parser.add_argument(
        "--dir",
        type=str,
        default=None,
        help="Root directory for database, logs, and config (overrides TESTER_DATA_DIR)",
    )
    parser.add_argument(
        "--no-reload",
        action="store_true",
        help="Disable Python auto-reload.",
    )
    parser.add_argument(
        "--reset",
        action="store_true",
        help="Reset local data, re-run migrations, and start fresh with a new setup token.",
    )
    parser.add_argument(
        "--totp",
        choices=["all", "admin", "off", "enabled", "disabled", "admin-only"],
        default=None,
        help="Control authenticator app OTP mode: 'all' (default), 'admin' (admin-only), or 'off' (disabled).",
    )
    args = parser.parse_args(argv)
    raise SystemExit(
        run(
            api_port=args.api_port,
            host=args.host,
            data_dir=args.dir,
            reload=not args.no_reload,
            reset=args.reset,
            totp=args.totp,
        )
    )


if __name__ == "__main__":
    main()
