"""CLI subcommands (`tester db ...`) for database status, attach, rekey, and encrypted bundles."""

from __future__ import annotations

import argparse
import getpass
import os
import secrets
import sys
import tempfile
from pathlib import Path

from server.backup.attach import attach_database, snapshot_database
from server.backup.bundle import export_bundle, import_bundle, inspect_bundle
from server.backup.crypto import unwrap_data_key, wrap_data_key
from server.backup.rekey import (
    rekey_database_and_persist,
    set_active_data_key,
    verify_data_key,
)
from server.database.connection import open_connection
from server.database.migrate import run_migrations
from server.errors import TesterError
from server.paths import get_data_dir, get_db_path
from server.security.keys import get_or_create_data_key


def _add_dir_arg(p: argparse.ArgumentParser) -> None:
    p.add_argument(
        "--dir",
        type=str,
        default=None,
        help="Root directory for database, logs, and config (overrides TESTER_DATA_DIR)",
    )


def _add_passphrase_args(p: argparse.ArgumentParser, prefix: str = "") -> None:
    flag = f"{prefix}-" if prefix else ""
    p.add_argument(
        f"--{flag}passphrase-env",
        type=str,
        default=None,
        help="Environment variable holding the passphrase",
    )
    p.add_argument(
        f"--{flag}passphrase-file",
        type=Path,
        default=None,
        help="Path to a file containing the passphrase (first line)",
    )
    p.add_argument(
        f"--{flag}passphrase-stdin",
        action="store_true",
        help="Read the passphrase from standard input",
    )


def _resolve_passphrase(
    args: argparse.Namespace,
    *,
    prefix: str = "",
    prompt: str = "Passphrase: ",
    confirm: bool = False,
) -> str:
    attr_prefix = f"{prefix.replace('-', '_')}_" if prefix else ""
    env_name = getattr(args, f"{attr_prefix}passphrase_env", None)
    file_path = getattr(args, f"{attr_prefix}passphrase_file", None)
    use_stdin = getattr(args, f"{attr_prefix}passphrase_stdin", False)

    if env_name:
        val = os.environ.get(env_name, "")
        if not val:
            raise TesterError(
                "backup.missing_passphrase",
                f"Environment variable {env_name} is empty or not set.",
                400,
            )
        return val
    if file_path is not None:
        lines = Path(file_path).read_text(encoding="utf-8").splitlines()
        if not lines or not lines[0]:
            raise TesterError(
                "backup.invalid_passphrase",
                "Passphrase file is empty.",
                400,
            )
        return lines[0]
    if use_stdin:
        return sys.stdin.readline().rstrip("\r\n")

    first = getpass.getpass(prompt)
    if confirm:
        second = getpass.getpass("Confirm passphrase: ")
        if first != second:
            raise TesterError(
                "backup.passphrase_mismatch", "Passphrases do not match.", 400
            )
    return first


def add_db_subparser(
    commands: argparse._SubParsersAction[argparse.ArgumentParser],
) -> None:
    db_parser = commands.add_parser(
        "db", help="Attach, snapshot, rekey, export, and import Tester databases"
    )
    db_sub = db_parser.add_subparsers(dest="db_command", required=True)

    status_p = db_sub.add_parser(
        "status", help="Inspect active database, vault health, and counts"
    )
    _add_dir_arg(status_p)

    snap_p = db_sub.add_parser(
        "snapshot", help="Create a consistent WAL-safe SQLite snapshot"
    )
    snap_p.add_argument(
        "--out", type=Path, required=True, help="Destination .sqlite3 path"
    )
    _add_dir_arg(snap_p)

    key_p = db_sub.add_parser("key", help="Export or import the master vault data key")
    key_sub = key_p.add_subparsers(dest="key_command", required=True)
    key_exp = key_sub.add_parser(
        "export", help="Write a passphrase-encrypted .testerkey backup"
    )
    key_exp.add_argument(
        "--out", type=Path, required=True, help="Output .testerkey path"
    )
    _add_passphrase_args(key_exp)
    _add_dir_arg(key_exp)

    key_imp = key_sub.add_parser(
        "import", help="Install a .testerkey into active key storage"
    )
    key_imp.add_argument("key_file", type=Path, help="Input .testerkey path")
    _add_passphrase_args(key_imp)
    _add_dir_arg(key_imp)

    rekey_p = db_sub.add_parser(
        "rekey", help="Rotate the master data key across all encrypted vaults"
    )
    rekey_p.add_argument(
        "--out-key-file",
        type=Path,
        default=None,
        help="Optional .testerkey backup path for the new key",
    )
    _add_passphrase_args(rekey_p)
    _add_dir_arg(rekey_p)

    attach_p = db_sub.add_parser(
        "attach", help="Attach an existing Tester SQLite database"
    )
    attach_p.add_argument("source_db", type=Path, help="Path to source tester.sqlite3")
    attach_p.add_argument(
        "--key-file",
        type=Path,
        default=None,
        help="Passphrase-wrapped .testerkey (or raw 32-byte key file) for source_db",
    )
    attach_p.add_argument(
        "--keep-key",
        action="store_true",
        help="Install the source key as active instead of re-keying into the target key",
    )
    attach_p.add_argument(
        "--force",
        action="store_true",
        help="Replace an already-initialized target database (saves a .bak first)",
    )
    _add_passphrase_args(attach_p)
    _add_dir_arg(attach_p)

    exp_p = db_sub.add_parser(
        "export",
        help="Export DB connections, tunnels, RBAC, and data into an encrypted bundle",
    )
    exp_p.add_argument(
        "--out", type=Path, required=True, help="Output .testerbundle path"
    )
    exp_p.add_argument(
        "--scope",
        action="append",
        dest="scopes",
        help="Scopes to export (repeatable): all, rbac, tunnels, connections, api_client, api_studio, tables, automation, extensions, files",
    )
    exp_p.add_argument(
        "--include-history", action="store_true", help="Include API/job run history"
    )
    exp_p.add_argument(
        "--include-files",
        action="store_true",
        help="Include notebooks/IDE/plugin files",
    )
    _add_passphrase_args(exp_p)
    _add_dir_arg(exp_p)

    imp_p = db_sub.add_parser("import", help="Import an encrypted .testerbundle")
    imp_p.add_argument("bundle", type=Path, help="Path to .testerbundle file")
    imp_p.add_argument("--mode", choices=["merge", "replace"], default="merge")
    imp_p.add_argument(
        "--conflict", choices=["skip", "overwrite", "rename"], default="skip"
    )
    imp_p.add_argument(
        "--dry-run", action="store_true", help="Preview changes without modifying DB"
    )
    _add_passphrase_args(imp_p)
    _add_dir_arg(imp_p)


def _write_secret_file(out: Path, data: bytes) -> None:
    out.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{out.name}.", suffix=".tmp", dir=str(out.parent)
    )
    tmp_path = Path(tmp_name)
    try:
        os.write(fd, data)
        os.close(fd)
        fd = -1
        if os.name != "nt":
            os.chmod(tmp_path, 0o600)
        os.replace(tmp_path, out)
    finally:
        if fd >= 0:
            os.close(fd)
        if tmp_path.exists():
            tmp_path.unlink()
    if os.name != "nt":
        os.chmod(out, 0o600)


def db_cmd(args: argparse.Namespace) -> int:
    data_dir = getattr(args, "dir", None)
    if data_dir:
        resolved_dir = str(Path(data_dir).resolve())
        os.environ["HARSHA_DATA_DIR"] = resolved_dir
        os.environ["TESTER_DATA_DIR"] = resolved_dir

    try:
        cmd = args.db_command
        if cmd == "status":
            db_path = get_db_path()
            print(f"Data directory: {get_data_dir()}")
            print(f"Database path:  {db_path} (exists={db_path.exists()})")
            if not db_path.is_file():
                return 0
            key = get_or_create_data_key()
            conn = open_connection(db_path)
            try:
                check = verify_data_key(conn, key)
                print(
                    f"Vault health:   {'OK' if check.ok else 'KEY MISMATCH'} "
                    f"(verified={check.verified_rows}, failed={check.failed_rows}, tables={check.tables_checked})"
                )
            finally:
                conn.close()
            return 0 if check.ok else 1

        if cmd == "snapshot":
            out = snapshot_database(get_db_path(), args.out.resolve())
            print(f"Snapshot written to {out}")
            return 0

        if cmd == "key":
            if args.key_command == "export":
                pw = _resolve_passphrase(
                    args, prompt="Key backup passphrase: ", confirm=True
                )
                wrapped = wrap_data_key(get_or_create_data_key(), pw)
                out = args.out.resolve()
                _write_secret_file(out, wrapped)
                print(f"Encrypted data key written to {out}")
                return 0
            if args.key_command == "import":
                raw = Path(args.key_file).read_bytes()
                if len(raw) == 32:
                    key = raw
                else:
                    pw = _resolve_passphrase(args, prompt="Key backup passphrase: ")
                    key = unwrap_data_key(raw, pw)
                storage = set_active_data_key(key)
                print(f"Data key installed into {storage}.")
                return 0

        if cmd == "rekey":
            old_key = get_or_create_data_key()
            new_key = secrets.token_bytes(32)
            out_pw: str | None = None
            if args.out_key_file is not None:
                out_pw = _resolve_passphrase(
                    args, prompt="New key backup passphrase: ", confirm=True
                )
            conn = open_connection(get_db_path())
            try:
                run_migrations(conn)
                summary, storage = rekey_database_and_persist(conn, old_key, new_key)
            finally:
                conn.close()
            if args.out_key_file is not None and out_pw is not None:
                wrapped = wrap_data_key(new_key, out_pw)
                out = args.out_key_file.resolve()
                _write_secret_file(out, wrapped)
            print(
                f"Rekey complete ({storage}): {summary.reencrypted_rows} rows across "
                f"{summary.tables_updated} tables; {summary.invalidated_recovery_codes} recovery codes cleared."
            )
            return 0

        if cmd == "attach":
            src_key: bytes | None = None
            if args.key_file is not None:
                raw = Path(args.key_file).read_bytes()
                if len(raw) == 32:
                    src_key = raw
                else:
                    pw = _resolve_passphrase(
                        args, prompt="Source key file passphrase: "
                    )
                    src_key = unwrap_data_key(raw, pw)
            res = attach_database(
                args.source_db,
                source_key=src_key,
                rekey=not args.keep_key,
                force=args.force,
            )
            print(
                f"Attached database at {res.target_db_path} (migrations={res.migrations_applied})"
            )
            if res.backup_path:
                print(f"Previous database backed up to {res.backup_path}")
            if res.rekey_summary:
                print(
                    f"Re-keyed {res.rekey_summary.reencrypted_rows} encrypted rows across "
                    f"{res.rekey_summary.tables_updated} tables."
                )
            return 0

        if cmd == "export":
            pw = _resolve_passphrase(
                args, prompt="Bundle encryption passphrase: ", confirm=True
            )
            key = get_or_create_data_key()
            conn = open_connection(get_db_path())
            try:
                bundle_bytes, counts = export_bundle(
                    conn,
                    key,
                    pw,
                    scopes=args.scopes,
                    include_history=args.include_history,
                    include_files=args.include_files,
                )
            finally:
                conn.close()
            out = args.out.resolve()
            _write_secret_file(out, bundle_bytes)
            print(f"Exported {sum(counts.values())} records to {out}")
            return 0

        if cmd == "import":
            payload = Path(args.bundle).read_bytes()
            pw = _resolve_passphrase(args, prompt="Bundle decryption passphrase: ")
            info = inspect_bundle(payload, pw)
            print(
                f"Bundle v{info['format_version']} (schema={info['schema_version']}, scopes={', '.join(info['scopes'])})"
            )
            key = get_or_create_data_key()
            conn = open_connection(get_db_path())
            try:
                report = import_bundle(
                    conn,
                    key,
                    payload,
                    pw,
                    mode=args.mode,
                    conflict=args.conflict,
                    dry_run=args.dry_run,
                )
            finally:
                conn.close()
            prefix = "[DRY RUN] " if report.dry_run else ""
            print(
                f"{prefix}Import ({report.mode}/{report.conflict}): "
                f"inserted={sum(report.inserted.values())}, "
                f"updated={sum(report.updated.values())}, "
                f"skipped={sum(report.skipped.values())}, "
                f"files={report.files_written}"
            )
            for w in report.warnings:
                print(f"  Warning: {w}")
            return 0
    except TesterError as exc:
        print(f"Error ({exc.code}): {exc.message}", file=sys.stderr)
        return 1
    return 1
