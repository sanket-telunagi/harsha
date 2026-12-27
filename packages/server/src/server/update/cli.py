"""CLI subcommands (`tester update ...`) for air-gapped patching, verification, signing, and rollback."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from server.paths import get_data_dir
from server.update import EXIT_OK, EXIT_PREFLIGHT, UpdateError
from server.update.applier import (
    apply_patch,
    get_update_status,
    rollback_release,
    verify_patch,
)
from server.update.doctor import collect_status_warnings, run_update_doctor
from server.update.logging_utils import UpdateLogger, default_log_file
from server.update.signing import (
    TRUST_BUNDLE_FILENAME,
    TrustedKey,
    add_trusted_key,
    generate_keypair,
)


def _default_install_dir() -> Path:
    # Infer install root from running launcher/portable runtime when available.
    pkg = Path(__file__).resolve()
    if len(pkg.parents) >= 6 and pkg.parents[4].name == "app":
        candidate = pkg.parents[5]
        if (
            (candidate / "release-state.json").is_file()
            or (candidate / "install-manifest.json").is_file()
            or (candidate / "harsha.exe").is_file()
            or (candidate / "tester.exe").is_file()
        ):
            return candidate
        if len(pkg.parents) >= 8 and pkg.parents[6].name == "releases":
            return pkg.parents[7]
    return Path.cwd()


def add_update_subparser(
    commands: argparse._SubParsersAction[argparse.ArgumentParser],
) -> None:
    upd_parser = commands.add_parser(
        "update",
        help="Verify, apply, roll back, and manage signed air-gapped .tpatch updates",
    )
    sub = upd_parser.add_subparsers(dest="update_command", required=True)

    def add_common(p: argparse.ArgumentParser) -> None:
        p.add_argument(
            "--install-dir",
            type=Path,
            default=None,
            help="Application install directory (default: auto-detected)",
        )
        p.add_argument(
            "--dir",
            type=str,
            default=None,
            help="Data directory containing tester.sqlite3 and tester.toml",
        )
        p.add_argument(
            "-v",
            "--verbose",
            action="store_true",
            help="Print detailed per-file operations, subprocess output, and readiness polls",
        )
        p.add_argument(
            "--log-file",
            type=Path,
            default=None,
            help="Custom path for verbose update log file",
        )

    apply_p = sub.add_parser("apply", help="Apply a signed .tpatch bundle")
    apply_p.add_argument("patch", type=Path, help="Path to .tpatch archive")
    add_common(apply_p)
    apply_p.add_argument("--trust-bundle", type=Path, default=None)
    apply_p.add_argument(
        "--service-mode",
        choices=["windows-task", "windows-nssm", "systemd", "none"],
        default=None,
    )
    apply_p.add_argument(
        "--service-name",
        type=str,
        default=None,
        help="Scheduled Task / NSSM / systemd service name (default: auto-detected from install-manifest.json or OS)",
    )
    apply_p.add_argument("--ready-url", type=str, default=None)
    apply_p.add_argument("--ready-timeout", type=float, default=30.0)
    apply_p.add_argument("--keep", type=int, default=3)
    apply_p.add_argument("--allow-downgrade", action="store_true")
    apply_p.add_argument("--allow-seq-jump", action="store_true")
    apply_p.add_argument(
        "--full-verify",
        action="store_true",
        help="Re-hash every file in the staged release against manifest.json before switching",
    )
    apply_p.add_argument("--no-restart", action="store_true")

    verify_p = sub.add_parser("verify", help="Dry-run verify a .tpatch bundle")
    verify_p.add_argument("patch", type=Path, help="Path to .tpatch archive")
    add_common(verify_p)
    verify_p.add_argument("--trust-bundle", type=Path, default=None)
    verify_p.add_argument("--allow-downgrade", action="store_true")
    verify_p.add_argument("--allow-seq-jump", action="store_true")

    rb_p = sub.add_parser("rollback", help="Roll back to previous release")
    add_common(rb_p)
    rb_p.add_argument(
        "--restore-db",
        type=Path,
        default=None,
        help="Optional SQLite snapshot path to restore during rollback",
    )
    rb_p.add_argument(
        "--service-mode",
        choices=["windows-task", "windows-nssm", "systemd", "none"],
        default=None,
    )
    rb_p.add_argument(
        "--service-name",
        type=str,
        default=None,
        help="Scheduled Task / NSSM / systemd service name (default: auto-detected from install-manifest.json or OS)",
    )
    rb_p.add_argument("--ready-url", type=str, default=None)
    rb_p.add_argument("--ready-timeout", type=float, default=30.0)
    rb_p.add_argument("--no-restart", action="store_true")

    st_p = sub.add_parser("status", help="Show active release, state, warnings, and audit history")
    add_common(st_p)
    st_p.add_argument("--json", action="store_true", help="Output status as JSON")

    doc_p = sub.add_parser(
        "doctor",
        help="Self-diagnose installed release, trust keys, hardlinks, DB integrity, and live HTTP health",
    )
    add_common(doc_p)
    doc_p.add_argument(
        "--verify-files",
        action="store_true",
        help="Verify BLAKE3 hash of every file in the active release against manifest.json",
    )
    doc_p.add_argument(
        "--no-live",
        action="store_true",
        help="Skip live /api/ready and GET / HTTP smoke checks",
    )
    doc_p.add_argument("--ready-url", type=str, default=None)
    doc_p.add_argument("--json", action="store_true", help="Output report as JSON")

    kg_p = sub.add_parser(
        "keygen", help="Generate an offline Ed25519 signing keypair and trust bundle"
    )
    kg_p.add_argument(
        "--private-out",
        type=Path,
        default=Path("target/release/keys/release-priv.pem"),
        help="Output path for the Ed25519 private key PEM (default: target/release/keys/release-priv.pem)",
    )
    kg_p.add_argument(
        "--trust-out",
        type=Path,
        default=Path("target/release/keys") / TRUST_BUNDLE_FILENAME,
        help="Output path for trusted-keys.json (default: target/release/keys/trusted-keys.json)",
    )
    kg_p.add_argument("--key-id", type=str, default="harsha-release-2026-01")
    kg_p.add_argument("--valid-days", type=int, default=365 * 3)

    tr_p = sub.add_parser("trust", help="Add a public key to trusted-keys.json")
    tr_p.add_argument(
        "--bundle",
        type=Path,
        default=Path("target/release/keys") / TRUST_BUNDLE_FILENAME,
    )
    tr_p.add_argument("--key-id", type=str, required=True)
    tr_p.add_argument("--public-key-b64", type=str, required=True)
    tr_p.add_argument("--valid-until", type=str, default="")


def update_cmd(args: argparse.Namespace) -> int:
    cmd = args.update_command
    if cmd == "keygen":
        entry = generate_keypair(
            args.private_out,
            args.trust_out,
            key_id=args.key_id,
            valid_days=args.valid_days,
        )
        print(f"Generated Ed25519 keypair (key_id={entry.key_id})")
        print(f"  Private key: {args.private_out} (KEEP OFFLINE!)")
        if args.trust_out:
            print(f"  Trust bundle updated: {args.trust_out}")
        print(f"  Public key (b64): {entry.public_key_b64}")
        return EXIT_OK

    if cmd == "trust":
        add_trusted_key(
            args.bundle,
            TrustedKey(
                key_id=args.key_id,
                public_key_b64=args.public_key_b64,
                valid_until=args.valid_until,
            ),
        )
        print(f"Added trusted key {args.key_id} to {args.bundle}")
        return EXIT_OK

    install_dir: Path = (args.install_dir or _default_install_dir()).resolve()
    data_dir = Path(args.dir).resolve() if getattr(args, "dir", None) else None
    verbose = bool(getattr(args, "verbose", False))
    log_file: Path | None = getattr(args, "log_file", None)

    if cmd == "status":
        status = get_update_status(install_dir, verbose=verbose)
        warnings = collect_status_warnings(install_dir)
        status["warnings"] = warnings
        if getattr(args, "json", False):
            print(json.dumps(status, indent=2))
            return EXIT_OK
        st = status["state"]
        print(f"Install dir:     {status['install_dir']}")
        print(f"Active release:  {st['active'] or '(legacy flat app/)'}")
        print(f"Previous:        {st['previous'] or '(none)'}")
        print(f"Last known good: {st['last_known_good'] or '(none)'}")
        print(f"Pending:         {st['pending'] or '(none)'}")
        print(f"Highest seq:     {st['highest_seen_seq']}")
        print(f"Installed ({len(status['installed_releases'])}): {', '.join(status['installed_releases']) or '(none)'}")
        if warnings:
            print("Warnings:")
            for w in warnings:
                print(f"  [!] {w}")
        if status["audit"]:
            print("Recent audit log:")
            for entry in status["audit"]:
                print(
                    f"  - {entry.get('timestamp', '')} {entry.get('action', '')} "
                    f"outcome={entry.get('outcome', '')} exit={entry.get('exit_code', '')} "
                    f"{entry.get('from_version', '')} -> {entry.get('to_version', '')}"
                )
        return EXIT_OK

    if cmd == "doctor":
        report = run_update_doctor(
            install_dir,
            data_dir=data_dir or get_data_dir(),
            verify_files=bool(getattr(args, "verify_files", False)),
            check_live=not bool(getattr(args, "no_live", False)),
            ready_url=getattr(args, "ready_url", None),
        )
        if getattr(args, "json", False):
            print(json.dumps(report.to_dict(), indent=2))
            return EXIT_OK if report.ok else EXIT_PREFLIGHT
        print(f"Update Doctor — install={report.install_dir} data={report.data_dir}")
        for chk in report.checks:
            tag = {"ok": "OK  ", "warn": "WARN", "error": "FAIL"}[chk.status]
            print(f"  [{tag}] {chk.name}: {chk.message}")
            if chk.hint and (verbose or chk.status != "ok"):
                print(f"         hint: {chk.hint}")
        print(
            f"Summary: {'HEALTHY' if report.ok else 'ISSUES FOUND'} "
            f"({len(report.errors)} error(s), {len(report.warnings)} warning(s))"
        )
        return EXIT_OK if report.ok else EXIT_PREFLIGHT

    if cmd == "verify":
        lp = log_file or default_log_file(install_dir, "verify")
        try:
            with UpdateLogger(verbose=verbose, log_file=lp) as logger:
                verified = verify_patch(
                    args.patch.resolve(),
                    install_dir,
                    trust_bundle_path=args.trust_bundle,
                    allow_downgrade=args.allow_downgrade,
                    allow_seq_jump=args.allow_seq_jump,
                    logger=logger,
                )
                m = verified.manifest
                logger.ok(
                    f"Patch valid: {m['base_version']} -> {m['target_version']} "
                    f"(seq={m['build_seq']}, key_id={verified.key_id}, kind={m['kind']})"
                )
            return EXIT_OK
        except UpdateError as exc:
            print(f"FAIL ({exc.exit_code}): {exc.message}", file=sys.stderr)
            return exc.exit_code

    service_mode = "none" if getattr(args, "no_restart", False) else args.service_mode

    if cmd == "apply":
        return apply_patch(
            args.patch.resolve(),
            install_dir,
            data_dir=data_dir,
            trust_bundle_path=args.trust_bundle,
            service_mode=service_mode,
            service_name=args.service_name,
            ready_url=args.ready_url,
            ready_timeout_s=args.ready_timeout,
            keep_releases=args.keep,
            allow_downgrade=args.allow_downgrade,
            allow_seq_jump=args.allow_seq_jump,
            full_verify=bool(getattr(args, "full_verify", False)),
            verbose=verbose,
            log_file=log_file,
        )

    if cmd == "rollback":
        return rollback_release(
            install_dir,
            data_dir=data_dir,
            restore_db_path=args.restore_db,
            service_mode=service_mode,
            service_name=args.service_name,
            ready_url=args.ready_url,
            ready_timeout_s=args.ready_timeout,
            verbose=verbose,
            log_file=log_file,
        )

    return 1
