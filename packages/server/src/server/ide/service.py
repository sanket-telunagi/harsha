from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import shutil
import sys
import time
from pathlib import Path

import uuid_utils

from server.auth.actor import Actor
from server.config import Settings, load_settings
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.ide.models import (
    IdeCreateProjectRequest,
    IdeDeployResult,
    IdeFileEntry,
    IdePreviewStatus,
    IdeProjectDetail,
    IdeProjectSummary,
    IdeTaskRequest,
    IdeTaskResult,
    IdeTemplate,
)
from server.ide.paths import (
    SKIP_WALK_DIRS,
    ide_preview_data_dir,
    ide_project_dir,
    remove_tree,
    resolve_project_file,
    slugify_project_name,
    user_deployed_plugin_dir,
    validate_project_slug,
)
from server.ide.repository import IdeProjectRow, IdeRepository
from server.paths import get_plugin_templates_dir
from server.plugins.models import (
    PLUGIN_MANIFEST_FILE,
    PluginManifest,
    PluginMarimoMode,
    PluginStatus,
    load_plugin_manifest,
)
from server.plugins.paths import build_pythonpath_entries, resolve_plugin_asset
from server.plugins.registry import PluginRecord
from server.plugins.service import PluginService
from server.security.env import scrubbed_subprocess_env

logger = logging.getLogger(__name__)

_TEXT_SCAFFOLD_EXTS = {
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
_MAX_INLINE_FILE_BYTES = 512 * 1024
_DEPLOY_IGNORE = shutil.ignore_patterns(
    ".git", ".venv", "node_modules", "__pycache__", ".pytest_cache", ".ruff_cache"
)


def _preview_scope_key(user_id: str, project_id: str) -> str:
    return f"ide:{user_id}:{project_id}"


def _scaffold_blank(dest: Path, slug: str, name: str) -> None:
    dest.mkdir(parents=True, exist_ok=True)
    (dest / "harsha-plugin.json").write_bytes(
        (
            json.dumps(
                {
                    "id": slug,
                    "name": name,
                    "version": "0.1.0",
                    "description": "Private user-built Harsha plugin.",
                    "ui": {
                        "mode": "iframe",
                        "html": "web/dist/index.html",
                        "launchMode": "page",
                    },
                    "backend": {"runtime": "none"},
                },
                indent=2,
            )
            + "\n"
        ).encode("utf-8")
    )
    web_dist = dest / "web" / "dist"
    web_dist.mkdir(parents=True, exist_ok=True)
    (web_dist / "index.html").write_bytes(
        (
            f"<!doctype html>\n<html><body style='font-family:system-ui;padding:24px'>"
            f"<h2>{name}</h2><p>Edit <code>web/dist/index.html</code> in Harsha IDE.</p>"
            f"</body></html>\n"
        ).encode()
    )


def _scaffold_from_template(
    dest: Path, *, template: IdeTemplate, slug: str, name: str
) -> None:
    if template == "blank":
        _scaffold_blank(dest, slug, name)
        return

    tpl_dir = get_plugin_templates_dir() / template
    if not tpl_dir.is_dir():
        _scaffold_blank(dest, slug, name)
        return

    pkg = slug.replace("-", "_")
    dest.mkdir(parents=True, exist_ok=True)
    for src in tpl_dir.rglob("*"):
        rel = src.relative_to(tpl_dir)
        dst = dest / rel
        if src.is_dir():
            dst.mkdir(parents=True, exist_ok=True)
            continue
        dst.parent.mkdir(parents=True, exist_ok=True)
        if src.suffix.lower() in _TEXT_SCAFFOLD_EXTS or src.name == ".gitignore":
            content = (
                src.read_text(encoding="utf-8")
                .replace("{{PLUGIN_ID}}", slug)
                .replace("{{PLUGIN_NAME}}", name)
                .replace("{{PLUGIN_PKG}}", pkg)
            )
            dst.write_bytes(content.encode("utf-8"))
        else:
            shutil.copy2(src, dst)


def _read_manifest_meta(
    root: Path,
) -> tuple[PluginManifest | None, str | None]:
    manifest_path = root / PLUGIN_MANIFEST_FILE
    if not manifest_path.is_file():
        return None, None
    try:
        return load_plugin_manifest(manifest_path), None
    except TesterError as exc:
        detail = f"{exc.message} ({exc.fields})" if exc.fields else exc.message
        return None, detail


def _reject_symlinks_in_tree(root: Path) -> None:
    for current_root, dirs, files in os.walk(root, followlinks=False):
        cur_path = Path(current_root)
        for d in dirs:
            if (cur_path / d).is_symlink():
                raise TesterError(
                    "ide.forbidden_symlink",
                    f"Symbolic links are forbidden inside IDE projects: {d}",
                    400,
                )
        for f in files:
            if (cur_path / f).is_symlink():
                raise TesterError(
                    "ide.forbidden_symlink",
                    f"Symbolic links are forbidden inside IDE projects: {f}",
                    400,
                )


def _validate_git_args(root: Path, args: list[str]) -> None:
    allowed_sub = {"init", "status", "log", "diff", "add", "commit", "branch"}
    if not args or args[0] not in allowed_sub:
        raise TesterError(
            "ide.forbidden_git",
            f"Allowed git subcommands: {', '.join(sorted(allowed_sub))}.",
            403,
        )
    sub = args[0]
    safe_flags: dict[str, frozenset[str]] = {
        "init": frozenset({"-q", "--quiet"}),
        "status": frozenset({"-s", "--short", "-b", "--branch", "--porcelain"}),
        "log": frozenset({"--oneline", "--stat", "-p", "--patch", "-n", "--decorate"}),
        "diff": frozenset(
            {"--cached", "--staged", "--stat", "--name-only", "--name-status"}
        ),
        "add": frozenset({"-A", "--all", "-u", "--update"}),
        "commit": frozenset(
            {"-m", "--message", "-a", "--all", "--amend", "--allow-empty"}
        ),
        "branch": frozenset({"-a", "--all", "-l", "--list", "-v", "-vv", "-d", "-m"}),
    }
    allowed_flags = safe_flags[sub]
    expect_msg = False
    expect_count = False
    for raw_arg in args[1:]:
        if "\x00" in raw_arg:
            raise TesterError("ide.forbidden_git", "Invalid git argument.", 400)
        if expect_msg or expect_count:
            expect_msg = False
            expect_count = False
            continue
        if raw_arg == "--":
            continue
        if raw_arg.startswith("-"):
            flag_name = raw_arg.split("=", 1)[0]
            if flag_name in ("-m", "--message") and sub == "commit":
                expect_msg = "=" not in raw_arg
                continue
            if flag_name == "-n" and sub == "log":
                expect_count = "=" not in raw_arg
                continue
            if re.match(r"^-\d+$", raw_arg) and sub == "log":
                continue
            if flag_name in allowed_flags and "=" not in raw_arg:
                continue
            raise TesterError(
                "ide.forbidden_git",
                f"Flag '{flag_name}' is not allowed for 'git {sub}'.",
                403,
            )
        if sub in ("add", "diff") and raw_arg != ".":
            resolve_project_file(root, raw_arg)


def _validate_task_args(args: list[str], *, forbidden_flags: frozenset[str]) -> None:
    for raw_arg in args:
        if "\x00" in raw_arg or ".." in raw_arg.replace("\\", "/").split("/"):
            raise TesterError(
                "ide.invalid_request", "Unsafe task argument rejected.", 400
            )
        flag = raw_arg.split("=", 1)[0]
        if flag in forbidden_flags:
            raise TesterError(
                "ide.forbidden_flag",
                f"Task flag '{flag}' is not allowed.",
                403,
            )


def _walk_project_files(root: Path) -> list[IdeFileEntry]:
    if not root.is_dir():
        return []
    entries: list[IdeFileEntry] = []
    root_resolved = root.resolve()
    for current_root, dirs, files in os.walk(root, followlinks=False):
        cur_path = Path(current_root)
        dirs[:] = sorted(
            d
            for d in dirs
            if d not in SKIP_WALK_DIRS and not (cur_path / d).is_symlink()
        )
        for fname in sorted(files):
            fpath = cur_path / fname
            if fpath.is_symlink() or not fpath.is_file():
                continue
            try:
                if not fpath.resolve().is_relative_to(root_resolved):
                    continue
            except OSError:
                continue
            rel = fpath.relative_to(root).as_posix()
            try:
                st = fpath.stat()
                size = int(st.st_size)
                updated_at = int(st.st_mtime * 1000)
            except OSError:
                continue
            is_binary = False
            content: str | None = None
            if size <= _MAX_INLINE_FILE_BYTES:
                try:
                    raw = fpath.read_bytes()
                    if b"\x00" in raw:
                        is_binary = True
                    else:
                        content = raw.decode("utf-8")
                except UnicodeDecodeError:
                    is_binary = True
                except OSError:
                    content = None
            else:
                is_binary = True
            entries.append(
                IdeFileEntry(
                    path=rel,
                    name=fname,
                    size=size,
                    updated_at=updated_at,
                    is_binary=is_binary,
                    content=content,
                )
            )
    return entries


class IdeService:
    """Manages per-user private IDE workspaces, builds, live previews, and personal plugin deployment."""

    def __init__(
        self,
        writer: DatabaseWriter,
        plugin_service: PluginService,
        settings: Settings | None = None,
    ) -> None:
        self._repo = IdeRepository(writer)
        self._plugins = plugin_service
        self._settings = settings or load_settings()
        self._preview_hmac_key = secrets.token_bytes(32)

    def _shell_allowed(self, actor: Actor) -> bool:
        mode = self._settings.ide.shell_mode
        if mode == "all":
            return True
        if mode == "admin":
            return actor.platform_role == "admin"
        return False

    def _require_project(self, actor: Actor, project_id: str) -> IdeProjectRow:
        row = self._repo.get_project(actor.user_id, project_id)
        if row is None:
            raise TesterError("ide.not_found", "IDE project not found.", 404)
        return row

    async def list_projects(
        self, actor: Actor, *, bootstrap: bool = True
    ) -> list[IdeProjectSummary]:
        rows = self._repo.list_projects(actor.user_id)
        if not rows and bootstrap:
            await self.create_project(
                actor,
                IdeCreateProjectRequest(
                    name="My First Plugin",
                    slug="my-first-plugin",
                    description="Private starter plugin workspace created for your account.",
                    template="esm-python-uv",
                ),
            )
            rows = self._repo.list_projects(actor.user_id)
        return [await asyncio.to_thread(self._to_summary, row) for row in rows]

    async def create_project(
        self, actor: Actor, req: IdeCreateProjectRequest
    ) -> IdeProjectDetail:
        name = req.name.strip()
        if not name:
            raise TesterError("ide.invalid_name", "Project name is required.", 422)

        if (
            self._repo.count_projects(actor.user_id)
            >= self._settings.ide.max_projects_per_user
        ):
            raise TesterError(
                "ide.limit_reached",
                f"Maximum of {self._settings.ide.max_projects_per_user} IDE projects reached.",
                409,
            )

        base_slug = validate_project_slug(
            req.slug.strip().lower() if req.slug else slugify_project_name(name)
        )
        slug = base_slug
        suffix = 2
        while self._repo.get_project_by_slug(actor.user_id, slug) is not None:
            slug = f"{base_slug[:55]}-{suffix}"
            suffix += 1

        now = int(time.time() * 1000)
        project_id = str(uuid_utils.uuid7())
        root = ide_project_dir(actor.user_id, project_id)
        await asyncio.to_thread(
            _scaffold_from_template,
            root,
            template=req.template,
            slug=slug,
            name=name,
        )

        row = IdeProjectRow(
            id=project_id,
            owner_user_id=actor.user_id,
            slug=slug,
            name=name,
            description=req.description.strip(),
            template=req.template,
            deployed_plugin_id=None,
            last_build_status=None,
            last_build_at=None,
            created_at=now,
            updated_at=now,
        )
        await self._repo.create_project(row)
        return await self.get_project_detail(actor, project_id)

    async def get_project_detail(
        self, actor: Actor, project_id: str
    ) -> IdeProjectDetail:
        row = self._require_project(actor, project_id)
        root = ide_project_dir(actor.user_id, row.id)
        files = await asyncio.to_thread(_walk_project_files, root)
        summary = await asyncio.to_thread(self._to_summary, row)
        preview = await asyncio.to_thread(self._build_preview_status, actor, row)
        return IdeProjectDetail(
            project=summary,
            files=files,
            preview=preview,
            shell_allowed=self._shell_allowed(actor),
        )

    async def delete_project(self, actor: Actor, project_id: str) -> None:
        row = self._require_project(actor, project_id)
        scope_key = _preview_scope_key(actor.user_id, row.id)
        manifest, _ = await asyncio.to_thread(
            _read_manifest_meta, ide_project_dir(actor.user_id, row.id)
        )
        plugin_id = manifest.id if manifest else row.slug
        await self._plugins.supervisor.stop_worker(plugin_id, scope_key)
        await self._repo.delete_project(actor.user_id, row.id)
        await asyncio.to_thread(remove_tree, ide_project_dir(actor.user_id, row.id))
        await asyncio.to_thread(
            remove_tree, ide_preview_data_dir(actor.user_id, row.id)
        )

    async def read_file(
        self, actor: Actor, project_id: str, rel_path: str
    ) -> IdeFileEntry:
        row = self._require_project(actor, project_id)
        root = ide_project_dir(actor.user_id, row.id)
        target = resolve_project_file(root, rel_path)

        def _read() -> IdeFileEntry:
            if not target.is_file():
                raise TesterError(
                    "ide.file_not_found", f"File not found: {rel_path}", 404
                )
            st = target.stat()
            raw = target.read_bytes()
            is_binary = b"\x00" in raw
            content = None if is_binary else raw.decode("utf-8", errors="replace")
            return IdeFileEntry(
                path=target.relative_to(root.resolve()).as_posix(),
                name=target.name,
                size=int(st.st_size),
                updated_at=int(st.st_mtime * 1000),
                is_binary=is_binary,
                content=content,
            )

        return await asyncio.to_thread(_read)

    async def write_file(
        self, actor: Actor, project_id: str, rel_path: str, content: str
    ) -> IdeFileEntry:
        row = self._require_project(actor, project_id)
        root = ide_project_dir(actor.user_id, row.id)
        target = resolve_project_file(root, rel_path)

        def _write() -> IdeFileEntry:
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(content.encode("utf-8"))
            st = target.stat()
            return IdeFileEntry(
                path=target.relative_to(root.resolve()).as_posix(),
                name=target.name,
                size=int(st.st_size),
                updated_at=int(st.st_mtime * 1000),
                is_binary=False,
                content=content,
            )

        entry = await asyncio.to_thread(_write)
        await self._repo.touch_updated(actor.user_id, row.id, int(time.time() * 1000))
        return entry

    async def delete_file(self, actor: Actor, project_id: str, rel_path: str) -> None:
        row = self._require_project(actor, project_id)
        root = ide_project_dir(actor.user_id, row.id)
        target = resolve_project_file(root, rel_path)

        def _delete() -> None:
            if not target.exists():
                raise TesterError(
                    "ide.file_not_found", f"File not found: {rel_path}", 404
                )
            if target.is_dir():
                remove_tree(target)
            else:
                target.unlink()

        await asyncio.to_thread(_delete)
        await self._repo.touch_updated(actor.user_id, row.id, int(time.time() * 1000))

    async def rename_file(
        self, actor: Actor, project_id: str, old_path: str, new_path: str
    ) -> IdeFileEntry:
        row = self._require_project(actor, project_id)
        root = ide_project_dir(actor.user_id, row.id)
        src = resolve_project_file(root, old_path)
        dst = resolve_project_file(root, new_path)

        def _rename() -> IdeFileEntry:
            if not src.exists():
                raise TesterError(
                    "ide.file_not_found", f"File not found: {old_path}", 404
                )
            if dst.exists():
                raise TesterError(
                    "ide.conflict", f"Target already exists: {new_path}", 409
                )
            dst.parent.mkdir(parents=True, exist_ok=True)
            src.rename(dst)
            if dst.is_dir():
                return IdeFileEntry(
                    path=dst.relative_to(root.resolve()).as_posix(),
                    name=dst.name,
                    size=0,
                    updated_at=int(time.time() * 1000),
                )
            raw = dst.read_bytes()
            is_binary = b"\x00" in raw
            return IdeFileEntry(
                path=dst.relative_to(root.resolve()).as_posix(),
                name=dst.name,
                size=len(raw),
                updated_at=int(dst.stat().st_mtime * 1000),
                is_binary=is_binary,
                content=None if is_binary else raw.decode("utf-8", errors="replace"),
            )

        entry = await asyncio.to_thread(_rename)
        await self._repo.touch_updated(actor.user_id, row.id, int(time.time() * 1000))
        return entry

    def _worker_env(
        self,
        actor: Actor,
        row: IdeProjectRow,
        root: Path,
        manifest: PluginManifest | None,
    ) -> dict[str, str]:
        env = scrubbed_subprocess_env()
        inherit_internal = manifest.backend.inherit_internal_libs if manifest else True
        inherit_external = (
            manifest.backend.inherit_external_libs if manifest else True
        ) and self._settings.ide.allow_external_libs_for_user_plugins
        pp = build_pythonpath_entries(
            plugin_root=root,
            working_dir=root,
            settings=self._settings,
            inherit_internal_libs=inherit_internal,
            inherit_external_libs=inherit_external,
            existing_pythonpath=None,
        )
        env["PYTHONPATH"] = os.pathsep.join(pp)
        env["HARSHA_PLUGIN_ID"] = manifest.id if manifest else row.slug
        env["HARSHA_PLUGIN_DIR"] = str(root)
        env["HARSHA_PLUGIN_DATA_DIR"] = str(ide_preview_data_dir(actor.user_id, row.id))
        env["PYTHONUNBUFFERED"] = "1"
        env["PYTHONIOENCODING"] = "utf-8"
        return env

    async def _exec_subprocess(
        self,
        cmd: list[str],
        *,
        cwd: Path,
        env: dict[str, str],
        task_name: str,
        shell: bool = False,
    ) -> IdeTaskResult:
        t0 = time.monotonic()
        timeout_s = max(10, self._settings.ide.task_timeout_seconds)
        if shell:
            proc = await asyncio.create_subprocess_shell(
                cmd[0],
                cwd=str(cwd),
                env=env,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
        else:
            proc = await asyncio.create_subprocess_exec(
                *cmd,
                cwd=str(cwd),
                env=env,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )

        try:
            stdout_b, stderr_b = await asyncio.wait_for(
                proc.communicate(), timeout=timeout_s
            )
        except TimeoutError:
            proc.kill()
            await proc.wait()
            elapsed = int((time.monotonic() - t0) * 1000)
            return IdeTaskResult(
                task=task_name,
                exit_code=124,
                duration_ms=elapsed,
                stdout="",
                stderr=f"Command timed out after {timeout_s}s.",
                ok=False,
            )

        elapsed = int((time.monotonic() - t0) * 1000)
        rc = proc.returncode if proc.returncode is not None else 1
        return IdeTaskResult(
            task=task_name,
            exit_code=rc,
            duration_ms=elapsed,
            stdout=stdout_b.decode("utf-8", errors="replace"),
            stderr=stderr_b.decode("utf-8", errors="replace"),
            ok=(rc == 0),
        )

    async def run_task(
        self, actor: Actor, project_id: str, req: IdeTaskRequest
    ) -> IdeTaskResult:
        row = self._require_project(actor, project_id)
        root = ide_project_dir(actor.user_id, row.id)
        manifest, manifest_err = await asyncio.to_thread(_read_manifest_meta, root)
        env = self._worker_env(actor, row, root, manifest)

        if req.task == "validate":
            t0 = time.monotonic()
            if manifest is None:
                return IdeTaskResult(
                    task="validate",
                    exit_code=1,
                    duration_ms=int((time.monotonic() - t0) * 1000),
                    stdout="",
                    stderr=manifest_err or f"Missing {PLUGIN_MANIFEST_FILE}.",
                    ok=False,
                )
            return IdeTaskResult(
                task="validate",
                exit_code=0,
                duration_ms=int((time.monotonic() - t0) * 1000),
                stdout=(
                    f"Valid manifest: {manifest.id}@{manifest.version} "
                    f"(ui={manifest.ui.mode}, backend={manifest.backend.runtime})"
                ),
                stderr="",
                ok=True,
            )

        if req.task == "build-ui":
            result = await self._build_ui(root, manifest, env)
            await self._repo.update_build_state(
                actor.user_id,
                row.id,
                "ok" if result.ok else "error",
                int(time.time() * 1000),
            )
            return result

        if req.task == "run-file":
            _validate_task_args(
                req.args,
                forbidden_flags=frozenset(
                    {"-c", "-m", "-e", "--eval", "--preload", "-r"}
                ),
            )
            if not req.file_path:
                raise TesterError("ide.invalid_request", "filePath is required.", 422)
            target = resolve_project_file(root, req.file_path)
            if not await asyncio.to_thread(target.is_file):
                raise TesterError(
                    "ide.file_not_found", f"File not found: {req.file_path}", 404
                )
            suffix = target.suffix.lower()
            if suffix == ".py":
                cmd = [sys.executable, str(target), *req.args]
                return await self._exec_subprocess(
                    cmd, cwd=root, env=env, task_name="run-file"
                )
            if suffix in {".js", ".mjs", ".ts", ".tsx", ".jsx"}:
                bun_bin = shutil.which("bun")
                if not bun_bin:
                    return IdeTaskResult(
                        task="run-file",
                        exit_code=1,
                        duration_ms=0,
                        stdout="",
                        stderr="Bun is not installed in PATH on this server.",
                        ok=False,
                    )
                return await self._exec_subprocess(
                    [bun_bin, "run", str(target), *req.args],
                    cwd=root,
                    env=env,
                    task_name="run-file",
                )
            if suffix == ".json":
                try:
                    parsed = json.loads(
                        await asyncio.to_thread(target.read_text, "utf-8")
                    )
                    summary = (
                        f"Valid JSON ({len(parsed)} keys)"
                        if isinstance(parsed, dict)
                        else f"Valid JSON ({type(parsed).__name__})"
                    )
                    return IdeTaskResult(
                        task="run-file",
                        exit_code=0,
                        duration_ms=1,
                        stdout=summary,
                        stderr="",
                        ok=True,
                    )
                except Exception as exc:
                    return IdeTaskResult(
                        task="run-file",
                        exit_code=1,
                        duration_ms=1,
                        stdout="",
                        stderr=f"Invalid JSON: {exc}",
                        ok=False,
                    )
            return IdeTaskResult(
                task="run-file",
                exit_code=1,
                duration_ms=0,
                stdout="",
                stderr=f"Unsupported runnable file type: {suffix}",
                ok=False,
            )

        if req.task == "test-backend":
            _validate_task_args(
                req.args,
                forbidden_flags=frozenset(
                    {"-c", "--rootdir", "--confcutdir", "--basetemp", "-o"}
                ),
            )
            return await self._exec_subprocess(
                [sys.executable, "-m", "pytest", "-v", *req.args],
                cwd=root,
                env=env,
                task_name="test-backend",
            )

        if req.task == "test-ui":
            _validate_task_args(
                req.args,
                forbidden_flags=frozenset({"-e", "--eval", "--preload", "-r"}),
            )
            bun_bin = shutil.which("bun")
            if not bun_bin:
                return IdeTaskResult(
                    task="test-ui",
                    exit_code=1,
                    duration_ms=0,
                    stdout="",
                    stderr="Bun is not installed in PATH.",
                    ok=False,
                )
            web_dir = root / "web"
            test_cwd = web_dir if await asyncio.to_thread(web_dir.is_dir) else root
            return await self._exec_subprocess(
                [bun_bin, "test", *req.args],
                cwd=test_cwd,
                env=env,
                task_name="test-ui",
            )

        if req.task == "git":
            _validate_git_args(root, req.args)
            git_bin = shutil.which("git") or "git"
            git_author = actor.email or actor.user_id
            git_email = actor.email or f"{actor.user_id}@harsha.local"
            git_env = {**env}
            git_env.setdefault("GIT_AUTHOR_NAME", git_author)
            git_env.setdefault("GIT_AUTHOR_EMAIL", git_email)
            git_env.setdefault("GIT_COMMITTER_NAME", git_author)
            git_env.setdefault("GIT_COMMITTER_EMAIL", git_email)
            return await self._exec_subprocess(
                [git_bin, *req.args],
                cwd=root,
                env=git_env,
                task_name="git",
            )

        if req.task == "shell":
            if not self._shell_allowed(actor):
                raise TesterError(
                    "ide.shell_disabled",
                    "Interactive shell execution is restricted by server policy (use structured tasks: validate, build, run, test, test-ui, git).",
                    403,
                )
            command = (req.command or "").strip()
            if not command:
                raise TesterError(
                    "ide.invalid_request", "Command cannot be empty.", 422
                )
            return await self._exec_subprocess(
                [command], cwd=root, env=env, task_name="shell", shell=True
            )

        raise TesterError("ide.invalid_task", f"Unknown task: {req.task}", 400)

    async def _build_ui(
        self,
        root: Path,
        manifest: PluginManifest | None,
        env: dict[str, str],
    ) -> IdeTaskResult:
        if manifest is None:
            return IdeTaskResult(
                task="build-ui",
                exit_code=1,
                duration_ms=0,
                stdout="",
                stderr=f"Missing or invalid {PLUGIN_MANIFEST_FILE}.",
                ok=False,
            )
        if manifest.ui.mode in {"none", "marimo", "iframe"}:
            target_rel = (
                manifest.ui.notebook
                if manifest.ui.mode == "marimo"
                else manifest.ui.html
            )
            if manifest.ui.mode != "none":
                target = resolve_project_file(root, target_rel)
                if not await asyncio.to_thread(target.is_file):
                    return IdeTaskResult(
                        task="build-ui",
                        exit_code=1,
                        duration_ms=0,
                        stdout="",
                        stderr=f"Entry file not found: {target_rel}",
                        ok=False,
                    )
            return IdeTaskResult(
                task="build-ui",
                exit_code=0,
                duration_ms=1,
                stdout=f"UI mode '{manifest.ui.mode}' verified ({manifest.ui.entry if manifest.ui.mode == 'esm' else (manifest.ui.notebook if manifest.ui.mode == 'marimo' else manifest.ui.html)}).",
                stderr="",
                ok=True,
            )

        # ESM React UI build
        bun_bin = shutil.which("bun")
        if not bun_bin:
            entry_dist = resolve_project_file(root, manifest.ui.entry)
            if await asyncio.to_thread(entry_dist.is_file):
                return IdeTaskResult(
                    task="build-ui",
                    exit_code=0,
                    duration_ms=1,
                    stdout=f"Bun unavailable; using existing bundle {manifest.ui.entry}.",
                    stderr="",
                    ok=True,
                )
            return IdeTaskResult(
                task="build-ui",
                exit_code=1,
                duration_ms=0,
                stdout="",
                stderr="Bun is not installed in PATH to bundle ESM UI.",
                ok=False,
            )

        web_dir = root / "web"
        has_vite_nm = await asyncio.to_thread(
            lambda: (
                (web_dir / "node_modules").is_dir()
                and (web_dir / "vite.config.ts").is_file()
            )
        )
        if has_vite_nm:
            return await self._exec_subprocess(
                [bun_bin, "run", "build"],
                cwd=web_dir,
                env=env,
                task_name="build-ui",
            )

        # Fast zero-node_modules Bun ESM build
        src_candidates = [
            web_dir / "src" / "index.tsx",
            web_dir / "src" / "index.ts",
            web_dir / "src" / "App.tsx",
            root / "src" / "index.tsx",
        ]
        src_entry = await asyncio.to_thread(
            lambda: next((p for p in src_candidates if p.is_file()), None)
        )
        if src_entry is None:
            return IdeTaskResult(
                task="build-ui",
                exit_code=1,
                duration_ms=0,
                stdout="",
                stderr="No ESM source entry found (expected web/src/index.tsx).",
                ok=False,
            )

        out_file = resolve_project_file(root, manifest.ui.entry)
        out_dir = out_file.parent
        await asyncio.to_thread(lambda: out_dir.mkdir(parents=True, exist_ok=True))

        build_env = {**env, "NODE_ENV": "production"}
        res = await self._exec_subprocess(
            [
                bun_bin,
                "build",
                str(src_entry),
                "--outdir",
                str(out_dir),
                "--format",
                "esm",
                "--entry-naming",
                f"{out_file.stem}.[ext]",
                "--external",
                "react",
                "--external",
                "react-dom",
                "--external",
                "react/jsx-runtime",
                "--external",
                "react/jsx-dev-runtime",
                "--external",
                "@harsha/plugin-sdk",
            ],
            cwd=root,
            env=build_env,
            task_name="build-ui",
        )
        if res.ok:
            js_emitted = out_dir / f"{out_file.stem}.js"

            def _align_outputs() -> None:
                if js_emitted.is_file() and js_emitted != out_file:
                    out_file.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(js_emitted, out_file)
                if manifest.ui.css:
                    css_target = resolve_project_file(root, manifest.ui.css)
                    css_emitted = out_dir / f"{out_file.stem}.css"
                    if css_emitted.is_file() and css_emitted != css_target:
                        css_target.parent.mkdir(parents=True, exist_ok=True)
                        shutil.copy2(css_emitted, css_target)

            await asyncio.to_thread(_align_outputs)
        return res

    # --- Preview Worker & Asset Serving ---

    def _preview_record(self, actor: Actor, row: IdeProjectRow) -> PluginRecord:
        root = ide_project_dir(actor.user_id, row.id)
        manifest = load_plugin_manifest(root / PLUGIN_MANIFEST_FILE)
        return PluginRecord(
            manifest=manifest,
            root_dir=root.resolve(),
            source="ide-preview",
            enabled=True,
            scope="user",
            owner_user_id=actor.user_id,
            scope_key_override=_preview_scope_key(actor.user_id, row.id),
        )

    def issue_preview_token(
        self, actor: Actor, project_id: str, ttl_seconds: int = 3600
    ) -> str:
        exp = int(time.time()) + ttl_seconds
        payload = f"ide:{project_id}:{actor.user_id}:{exp}"
        sig = hmac.new(
            self._preview_hmac_key, payload.encode("utf-8"), hashlib.sha256
        ).hexdigest()
        return f"{actor.user_id}.{exp}.{sig}"

    def verify_preview_token(self, token: str, project_id: str) -> Path | None:
        parts = token.split(".")
        if len(parts) != 3:
            return None
        user_id, exp_raw, sig = parts
        try:
            exp = int(exp_raw)
        except ValueError:
            return None
        if exp < int(time.time()):
            return None
        payload = f"ide:{project_id}:{user_id}:{exp}"
        expected = hmac.new(
            self._preview_hmac_key, payload.encode("utf-8"), hashlib.sha256
        ).hexdigest()
        if not hmac.compare_digest(sig, expected):
            return None
        row = self._repo.get_project(user_id, project_id)
        if row is None:
            return None
        return ide_project_dir(user_id, row.id)

    async def start_preview(
        self,
        actor: Actor,
        project_id: str,
        *,
        api_url: str,
        marimo_mode: PluginMarimoMode | None = None,
        rebuild_ui: bool = False,
    ) -> IdePreviewStatus:
        row = self._require_project(actor, project_id)
        root = ide_project_dir(actor.user_id, row.id)
        record = await asyncio.to_thread(self._preview_record, actor, row)
        if rebuild_ui and record.manifest.ui.mode == "esm":
            env = self._worker_env(actor, row, root, record.manifest)
            res = await self._build_ui(root, record.manifest, env)
            await self._repo.update_build_state(
                actor.user_id,
                row.id,
                "ok" if res.ok else "error",
                int(time.time() * 1000),
            )
            if not res.ok:
                raise TesterError(
                    "ide.build_failed",
                    res.stderr or res.stdout or "UI build failed.",
                    422,
                )

        if (
            record.manifest.backend.runtime != "none"
            or record.manifest.ui.mode == "marimo"
        ):
            await self._plugins.supervisor.restart_worker(
                record,
                settings=self._settings,
                api_url=api_url,
                marimo_mode=marimo_mode,
                marimo_base_url_override=f"/api/ide/projects/{project_id}/preview/marimo",
                data_dir_override=ide_preview_data_dir(actor.user_id, row.id),
            )
        return await asyncio.to_thread(self._build_preview_status, actor, row)

    async def stop_preview(self, actor: Actor, project_id: str) -> IdePreviewStatus:
        row = self._require_project(actor, project_id)
        scope_key = _preview_scope_key(actor.user_id, row.id)
        manifest, _ = await asyncio.to_thread(
            _read_manifest_meta, ide_project_dir(actor.user_id, row.id)
        )
        plugin_id = manifest.id if manifest else row.slug
        await self._plugins.supervisor.stop_worker(plugin_id, scope_key)
        return await asyncio.to_thread(self._build_preview_status, actor, row)

    async def ensure_preview_worker(
        self,
        actor: Actor,
        project_id: str,
        *,
        api_url: str,
    ):
        row = self._require_project(actor, project_id)
        record = await asyncio.to_thread(self._preview_record, actor, row)
        worker = await self._plugins.supervisor.ensure_worker(
            record,
            settings=self._settings,
            api_url=api_url,
            marimo_base_url_override=f"/api/ide/projects/{project_id}/preview/marimo",
            data_dir_override=ide_preview_data_dir(actor.user_id, row.id),
        )
        return record, worker

    async def resolve_preview_asset(
        self, actor: Actor, project_id: str, asset_path: str
    ) -> tuple[Path, bool]:
        row = self._require_project(actor, project_id)
        root = ide_project_dir(actor.user_id, row.id)
        manifest, _ = await asyncio.to_thread(_read_manifest_meta, root)
        resolved = resolve_plugin_asset(root, asset_path)
        is_iframe = bool(manifest and manifest.ui.mode == "iframe")
        return resolved, is_iframe

    # --- Deploy as User's Private Plugin ---

    async def deploy_as_plugin(self, actor: Actor, project_id: str) -> IdeDeployResult:
        if not self._settings.ide.allow_user_plugin_deploy:
            raise TesterError(
                "ide.deploy_disabled",
                "User plugin deployment is disabled by server configuration.",
                403,
            )
        row = self._require_project(actor, project_id)
        root = ide_project_dir(actor.user_id, row.id)
        manifest, manifest_err = await asyncio.to_thread(_read_manifest_meta, root)
        if manifest is None:
            raise TesterError(
                "plugins.invalid_manifest",
                manifest_err or f"Missing or invalid {PLUGIN_MANIFEST_FILE}.",
                422,
            )

        env = self._worker_env(actor, row, root, manifest)
        build_res = await self._build_ui(root, manifest, env)
        if not build_res.ok:
            await self._repo.update_build_state(
                actor.user_id, row.id, "error", int(time.time() * 1000)
            )
            raise TesterError(
                "ide.build_failed",
                build_res.stderr or build_res.stdout or "UI build failed.",
                422,
            )

        dest = user_deployed_plugin_dir(actor.user_id, manifest.id)

        def _copy_snapshot() -> None:
            _reject_symlinks_in_tree(root)
            remove_tree(dest)
            shutil.copytree(root, dest, symlinks=True, ignore=_DEPLOY_IGNORE)

        await asyncio.to_thread(_copy_snapshot)
        now = int(time.time() * 1000)
        await self._repo.update_deployed_plugin(actor.user_id, row.id, manifest.id, now)
        await self._plugins.reload_user_plugins(actor.user_id)

        updated_row = self._require_project(actor, project_id)
        summary = await asyncio.to_thread(self._to_summary, updated_row)
        return IdeDeployResult(
            plugin_id=manifest.id,
            version=manifest.version,
            route=f"/tools/p/{manifest.id}",
            build_stdout=build_res.stdout,
            build_stderr=build_res.stderr,
            project=summary,
        )

    def _to_summary(self, row: IdeProjectRow) -> IdeProjectSummary:
        root = ide_project_dir(row.owner_user_id, row.id)
        manifest, _ = _read_manifest_meta(root)
        plugin_id = manifest.id if manifest else row.slug
        scope_key = _preview_scope_key(row.owner_user_id, row.id)
        worker = self._plugins.supervisor.get_worker(plugin_id, scope_key)
        return IdeProjectSummary(
            id=row.id,
            slug=row.slug,
            name=row.name,
            description=row.description,
            template=row.template,
            deployed_plugin_id=row.deployed_plugin_id,
            last_build_status=row.last_build_status,
            last_build_at=row.last_build_at,
            created_at=row.created_at,
            updated_at=row.updated_at,
            ui_mode=manifest.ui.mode if manifest else "none",
            backend_runtime=manifest.backend.runtime if manifest else "none",
            preview_running=worker is not None,
        )

    def _build_preview_status(
        self, actor: Actor, row: IdeProjectRow
    ) -> IdePreviewStatus:
        root = ide_project_dir(row.owner_user_id, row.id)
        manifest, manifest_err = _read_manifest_meta(root)
        plugin_id = manifest.id if manifest else row.slug
        scope_key = _preview_scope_key(row.owner_user_id, row.id)
        worker = self._plugins.supervisor.get_worker(plugin_id, scope_key)
        err = manifest_err or self._plugins.supervisor.get_error(plugin_id, scope_key)

        ui_mode = manifest.ui.mode if manifest else "none"
        backend_runtime = manifest.backend.runtime if manifest else "none"
        status: PluginStatus
        if err:
            status = "error"
        elif backend_runtime == "none" and ui_mode != "marimo":
            status = "ui-only"
        elif worker is not None:
            status = "running"
        else:
            status = "stopped"

        now_stamp = int(time.time() * 1000)
        ui_entry_url: str | None = None
        ui_css_url: str | None = None
        if manifest:
            if ui_mode == "esm":
                ui_entry_url = f"/api/ide/projects/{row.id}/preview/ui/{manifest.ui.entry}?t={now_stamp}"
                if manifest.ui.css:
                    ui_css_url = f"/api/ide/projects/{row.id}/preview/ui/{manifest.ui.css}?t={now_stamp}"
            elif ui_mode == "iframe":
                ui_entry_url = f"/api/ide/projects/{row.id}/preview/ui/{manifest.ui.html}?t={now_stamp}"
            elif ui_mode == "marimo":
                ui_entry_url = f"/api/ide/projects/{row.id}/preview/marimo/"

        return IdePreviewStatus(
            project_id=row.id,
            plugin_id=plugin_id,
            ui_mode=ui_mode,
            backend_runtime=backend_runtime,
            status=status,
            port=worker.port if worker else None,
            pid=worker.process.pid if worker else None,
            last_error=err,
            effective_ui_entry_url=ui_entry_url,
            effective_ui_css_url=ui_css_url,
            ui_asset_token=self.issue_preview_token(actor, row.id),
            marimo_mode=manifest.ui.marimo_mode if manifest else "run",
            allow_iframe_same_origin=(
                manifest.ui.allow_iframe_same_origin if manifest else False
            ),
            html_entry=manifest.ui.html if manifest else "web/dist/index.html",
        )
