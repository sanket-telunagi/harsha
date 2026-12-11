from __future__ import annotations

import argparse
import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
from collections.abc import Callable
from pathlib import Path
from typing import Any

from server.config import load_settings
from server.errors import TesterError
from server.paths import get_plugin_templates_dir, get_plugins_dir
from server.plugins.models import (
    PLUGIN_ID_RE,
    PLUGIN_MANIFEST_FILE,
    PluginLinkRecord,
    load_plugin_manifest,
    plugin_manifest_schema,
)
from server.plugins.paths import (
    ensure_plugin_directories,
    read_linked_plugins,
    write_linked_plugins,
)
from server.plugins.registry import PluginRegistry
from server.plugins.service import PluginService

_TEXT_EXTENSIONS = {
    ".json",
    ".py",
    ".toml",
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
    ".html",
    ".css",
    ".md",
    ".txt",
    ".gitignore",
    ".yml",
    ".yaml",
}


def add_plugins_subparser(
    subparsers: argparse._SubParsersAction[argparse.ArgumentParser],
) -> None:
    plugins_parser = subparsers.add_parser(
        "plugins",
        help="Manage out-of-tree plugins and JMeter-style library directories",
    )
    plugins_parser.add_argument(
        "--dir",
        type=str,
        default=None,
        help="Root data directory (overrides HARSHA_DATA_DIR / TESTER_DATA_DIR)",
    )
    sub = plugins_parser.add_subparsers(dest="plugins_command", required=True)

    sub.add_parser("dirs", help="Show JMeter-style library & plugin directories")
    sub.add_parser("list", help="List discovered out-of-tree plugins")

    validate_p = sub.add_parser(
        "validate", help="Validate harsha-plugin.json manifest(s)"
    )
    validate_p.add_argument("paths", nargs="+", type=Path)

    schema_p = sub.add_parser("schema", help="Print the harsha-plugin.json JSON Schema")
    schema_p.add_argument("--out", type=Path, default=None)

    init_p = sub.add_parser(
        "init", help="Scaffold a standalone private plugin repo from a starter template"
    )
    init_p.add_argument("plugin_id", type=str, help="Lowercase slug id (e.g. acme-ops)")
    init_p.add_argument(
        "--template",
        choices=["esm-python-uv", "iframe-isolated", "marimo-notebook"],
        default="esm-python-uv",
        help="Starter template to scaffold",
    )
    init_p.add_argument(
        "--out",
        type=Path,
        default=None,
        help="Target directory (defaults to ./<plugin_id>)",
    )
    init_p.add_argument("--name", type=str, default=None, help="Display name")
    init_p.add_argument(
        "--link",
        action="store_true",
        help="Link the scaffolded directory immediately into lib/ext/.links.json",
    )

    link_p = sub.add_parser(
        "link", help="Link a standalone local plugin repo without copying files"
    )
    link_p.add_argument("path", type=Path, help="Path to plugin directory")
    link_p.add_argument(
        "--dev-url",
        type=str,
        default=None,
        help="Optional Vite dev server URL override for UI HMR",
    )

    unlink_p = sub.add_parser("unlink", help="Unlink a linked local plugin repo")
    unlink_p.add_argument("plugin_id", type=str)

    install_p = sub.add_parser(
        "install",
        help="Install a plugin from a local directory or private Git URL into lib/ext/",
    )
    install_p.add_argument("source", type=str, help="Local path or Git URL")
    install_p.add_argument("--ref", type=str, default=None, help="Git branch or tag")

    update_p = sub.add_parser(
        "update", help="Update a Git-installed plugin in lib/ext/"
    )
    update_p.add_argument("plugin_id", type=str)

    remove_p = sub.add_parser("remove", help="Remove an installed or linked plugin")
    remove_p.add_argument("plugin_id", type=str)


def _is_git_source(source: str) -> bool:
    lower = source.lower()
    return lower.startswith(
        ("git+", "git:", "ssh://", "http://", "https://", "file://", "git@")
    ) or lower.endswith(".git")


def _link_directory(target: Path, *, dev_ui_url: str | None = None) -> int:
    resolved = target.expanduser().resolve()
    manifest_path = resolved / PLUGIN_MANIFEST_FILE
    manifest = load_plugin_manifest(manifest_path)
    ensure_plugin_directories()
    links = [r for r in read_linked_plugins() if r.id != manifest.id]
    links.append(
        PluginLinkRecord(
            id=manifest.id,
            path=str(resolved),
            enabled=True,
            dev_ui_url=dev_ui_url,
            source="linked",
        )
    )
    write_linked_plugins(links)
    print(f"Linked plugin '{manifest.id}' -> {resolved}")
    return 0


def _title_from_id(plugin_id: str) -> str:
    return " ".join(part.capitalize() for part in plugin_id.split("-") if part)


def _cmd_init(args: argparse.Namespace) -> int:
    plugin_id: str = args.plugin_id.strip()
    if not PLUGIN_ID_RE.fullmatch(plugin_id):
        print(
            f"Error: Invalid plugin id '{plugin_id}'. Must match ^[a-z][a-z0-9-]{{1,62}}$.",
            file=sys.stderr,
        )
        return 1

    template_dir = get_plugin_templates_dir() / args.template
    if not template_dir.is_dir():
        print(f"Error: Template directory not found: {template_dir}", file=sys.stderr)
        return 1

    out_dir = (args.out or (Path.cwd() / plugin_id)).expanduser().resolve()
    if out_dir.exists() and any(out_dir.iterdir()):
        print(
            f"Error: Destination '{out_dir}' already exists and is not empty.",
            file=sys.stderr,
        )
        return 1

    display_name = args.name.strip() if args.name else _title_from_id(plugin_id)
    python_pkg = plugin_id.replace("-", "_")

    out_dir.mkdir(parents=True, exist_ok=True)
    for src in template_dir.rglob("*"):
        rel = src.relative_to(template_dir)
        dst = out_dir / rel
        if src.is_dir():
            dst.mkdir(parents=True, exist_ok=True)
            continue
        if src.suffix.lower() in _TEXT_EXTENSIONS or src.name in {
            ".gitignore",
            "Dockerfile",
        }:
            content = src.read_text(encoding="utf-8")
            content = (
                content.replace("{{PLUGIN_ID}}", plugin_id)
                .replace("{{PLUGIN_NAME}}", display_name)
                .replace("{{PLUGIN_PKG}}", python_pkg)
            )
            dst.parent.mkdir(parents=True, exist_ok=True)
            dst.write_text(content, encoding="utf-8")
        else:
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dst)

    print(f"Scaffolded '{plugin_id}' ({args.template}) at {out_dir}")
    if args.link:
        _link_directory(out_dir)
    else:
        print("Next steps:")
        print(f"  cd {out_dir}")
        print("  git init && git add . && git commit -m 'Initial private plugin'")
        print(f"  uv run harsha plugins link {out_dir}")
    return 0


def _remove_readonly(
    func: Callable[[str], Any], path: str, _exc: BaseException
) -> None:
    os.chmod(path, stat.S_IWRITE)
    func(path)


def _cmd_install(args: argparse.Namespace) -> int:
    ensure_plugin_directories()
    ext_dir = get_plugins_dir()
    source: str = args.source.strip()

    if _is_git_source(source):
        git_url = source[4:] if source.startswith("git+") else source
        with tempfile.TemporaryDirectory(prefix="harsha-plugin-") as tmp:
            stage = Path(tmp) / "repo"
            cmd = ["git", "clone", "--depth", "1"]
            if args.ref:
                cmd.extend(["--branch", args.ref])
            cmd.extend([git_url, str(stage)])
            res = subprocess.run(cmd, check=False)
            if res.returncode != 0:
                print(f"Error: git clone failed for {git_url}", file=sys.stderr)
                return res.returncode
            manifest = load_plugin_manifest(stage / PLUGIN_MANIFEST_FILE)
            dest = ext_dir / manifest.id
            if dest.exists():
                shutil.rmtree(dest, onexc=_remove_readonly)
            shutil.copytree(stage, dest)
            print(f"Installed '{manifest.id}@{manifest.version}' into {dest}")
            return 0

    src_path = Path(source).expanduser().resolve()
    if not src_path.is_dir():
        print(f"Error: Local plugin directory not found: {src_path}", file=sys.stderr)
        return 1
    manifest = load_plugin_manifest(src_path / PLUGIN_MANIFEST_FILE)
    dest = ext_dir / manifest.id
    if dest.exists():
        shutil.rmtree(dest, onexc=_remove_readonly)
    shutil.copytree(
        src_path,
        dest,
        ignore=shutil.ignore_patterns(
            ".venv", "node_modules", "__pycache__", ".pytest_cache"
        ),
    )
    print(f"Installed '{manifest.id}@{manifest.version}' into {dest}")
    return 0


def plugins_cmd(args: argparse.Namespace) -> int:
    cmd = args.plugins_command

    if cmd == "schema":
        text = json.dumps(plugin_manifest_schema(), indent=2)
        if args.out:
            args.out.parent.mkdir(parents=True, exist_ok=True)
            args.out.write_text(text + "\n", encoding="utf-8")
        else:
            print(text)
        return 0

    if cmd == "validate":
        files: list[Path] = []
        for path in args.paths:
            if path.is_dir():
                direct = path / PLUGIN_MANIFEST_FILE
                files.extend(
                    [direct]
                    if direct.is_file()
                    else sorted(path.glob(f"*/{PLUGIN_MANIFEST_FILE}"))
                )
            else:
                files.append(path)
        if not files:
            print(f"No {PLUGIN_MANIFEST_FILE} files found.", file=sys.stderr)
            return 1
        failed = 0
        for file in files:
            try:
                manifest = load_plugin_manifest(file)
            except TesterError as exc:
                failed += 1
                print(f"FAIL {file}: {exc.message}")
                for field, problem in exc.fields.items():
                    print(f"     {field}: {problem}")
                continue
            print(
                f"ok   {file}: {manifest.id}@{manifest.version} "
                f"(ui={manifest.ui.mode}, backend={manifest.backend.runtime})"
            )
        return 1 if failed else 0

    if cmd == "dirs":
        ensure_plugin_directories()
        svc = PluginService(load_settings())
        info = svc.directories_info()
        print(f"Data directory: {info.data_dir}")
        print(f"Lib root:       {info.lib_dir}")
        for d in info.directories:
            entries_preview = ", ".join(d.entries) if d.entries else "(empty)"
            print(f"- [{d.role}] {d.label}: {d.path}")
            print(f"    entries: {entries_preview}")
        if info.search_paths:
            print(f"Extra search_paths: {', '.join(info.search_paths)}")
        if info.linked_plugins:
            print("Linked plugins:")
            for link in info.linked_plugins:
                print(f"  - {link.id} -> {link.path} (enabled={link.enabled})")
        return 0

    if cmd == "list":
        ensure_plugin_directories()
        settings = load_settings()
        plugins, errors = PluginRegistry().discover(settings)
        if not plugins:
            print("No out-of-tree plugins discovered.")
        else:
            for rec in sorted(plugins.values(), key=lambda r: r.manifest.id):
                m = rec.manifest
                state = "enabled" if rec.enabled else "disabled"
                print(
                    f"{m.id}@{m.version}  [{state}]  source={rec.source}  "
                    f"ui={m.ui.mode}  backend={m.backend.runtime}  path={rec.root_dir}"
                )
        for err in errors:
            print(f"WARN {err.path}: {err.message}", file=sys.stderr)
        return 0

    if cmd == "init":
        return _cmd_init(args)

    if cmd == "link":
        try:
            return _link_directory(args.path, dev_ui_url=args.dev_url)
        except TesterError as exc:
            print(f"Error: {exc.message}", file=sys.stderr)
            return 1

    if cmd == "unlink":
        links = read_linked_plugins()
        remaining = [r for r in links if r.id != args.plugin_id]
        if len(remaining) == len(links):
            print(f"Plugin '{args.plugin_id}' is not linked.", file=sys.stderr)
            return 1
        write_linked_plugins(remaining)
        print(f"Unlinked '{args.plugin_id}'.")
        return 0

    if cmd == "install":
        try:
            return _cmd_install(args)
        except TesterError as exc:
            print(f"Error: {exc.message}", file=sys.stderr)
            return 1

    if cmd == "update":
        target = get_plugins_dir() / args.plugin_id
        if not (target / ".git").exists():
            print(
                f"Error: '{target}' is not a Git clone in lib/ext/.",
                file=sys.stderr,
            )
            return 1
        res = subprocess.run(
            ["git", "-C", str(target), "pull", "--ff-only"], check=False
        )
        if res.returncode != 0:
            return res.returncode
        manifest = load_plugin_manifest(target / PLUGIN_MANIFEST_FILE)
        print(f"Updated '{manifest.id}@{manifest.version}'.")
        return 0

    if cmd == "remove":
        removed = False
        target = get_plugins_dir() / args.plugin_id
        if target.is_dir():
            shutil.rmtree(target, onexc=_remove_readonly)
            print(f"Removed directory {target}")
            removed = True
        links = read_linked_plugins()
        remaining = [r for r in links if r.id != args.plugin_id]
        if len(remaining) != len(links):
            write_linked_plugins(remaining)
            print(f"Unlinked '{args.plugin_id}'")
            removed = True
        if not removed:
            print(f"Plugin '{args.plugin_id}' not found.", file=sys.stderr)
            return 1
        return 0

    return 1
