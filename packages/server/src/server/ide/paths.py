from __future__ import annotations

import os
import re
import shutil
import stat
from collections.abc import Callable
from pathlib import Path
from typing import Any

from server.errors import TesterError
from server.paths import (
    get_user_ide_preview_data_dir,
    get_user_ide_projects_dir,
    get_user_plugins_dir,
)
from server.plugins.paths import validate_plugin_id

_SLUG_RE = re.compile(r"^[a-z][a-z0-9-]{1,62}$")

SKIP_WALK_DIRS = frozenset(
    {
        ".git",
        ".venv",
        "node_modules",
        "__pycache__",
        ".pytest_cache",
        ".mypy_cache",
        ".ruff_cache",
        ".marimo",
        "__marimo__",
    }
)


def slugify_project_name(raw: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", raw.strip().lower()).strip("-")
    if not slug or not slug[0].isalpha():
        slug = f"p-{slug}" if slug else "my-plugin"
    slug = slug[:62].strip("-")
    if not _SLUG_RE.fullmatch(slug):
        return "my-plugin"
    return slug


def validate_project_slug(slug: str) -> str:
    if not _SLUG_RE.fullmatch(slug):
        raise TesterError(
            "ide.invalid_slug",
            "Project slug must match ^[a-z][a-z0-9-]{1,62}$.",
            422,
        )
    return slug


def user_ide_projects_root(user_id: str) -> Path:
    root = get_user_ide_projects_dir(user_id)
    root.mkdir(parents=True, exist_ok=True)
    return root


def ide_project_dir(user_id: str, project_id: str) -> Path:
    return user_ide_projects_root(user_id) / project_id


def ide_preview_data_dir(user_id: str, project_id: str) -> Path:
    target = get_user_ide_preview_data_dir(user_id) / project_id
    target.mkdir(parents=True, exist_ok=True)
    return target


def user_deployed_plugin_dir(user_id: str, plugin_id: str) -> Path:
    safe_id = validate_plugin_id(plugin_id)
    root = get_user_plugins_dir(user_id)
    root.mkdir(parents=True, exist_ok=True)
    return root / safe_id


def resolve_project_file(project_root: Path, rel_path: str) -> Path:
    cleaned = rel_path.strip().replace("\\", "/").lstrip("/")
    if not cleaned:
        raise TesterError("ide.invalid_path", "File path cannot be empty.", 400)
    rel = Path(cleaned)
    if rel.is_absolute() or ".." in rel.parts:
        raise TesterError("ide.invalid_path", "Invalid file path.", 400)
    if rel.parts and rel.parts[0] == ".git":
        raise TesterError(
            "ide.forbidden_path", "Direct edits inside .git are not allowed.", 403
        )
    resolved_root = project_root.resolve()
    candidate = (resolved_root / rel).resolve()
    if not candidate.is_relative_to(resolved_root):
        raise TesterError("ide.invalid_path", "Path escapes project workspace.", 403)
    return candidate


def _remove_readonly(
    func: Callable[[str], Any], path: str, _exc: BaseException
) -> None:
    os.chmod(path, stat.S_IWRITE)
    func(path)


def remove_tree(path: Path) -> None:
    if path.exists():
        shutil.rmtree(path, onexc=_remove_readonly)
