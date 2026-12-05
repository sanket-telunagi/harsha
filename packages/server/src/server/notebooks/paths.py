from __future__ import annotations

import re
import shutil
from contextlib import suppress
from pathlib import Path

from server.paths import get_notebooks_dir

_UUID7 = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$"
)


def validate_notebook_id(notebook_id: str) -> str:
    if not _UUID7.fullmatch(notebook_id):
        raise ValueError("Invalid notebook identifier.")
    return notebook_id


def notebook_workspace_dir(notebook_id: str) -> Path:
    safe_id = validate_notebook_id(notebook_id)
    root = get_notebooks_dir()
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    nb_dir = root / safe_id
    nb_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    with suppress(OSError):
        nb_dir.chmod(0o700)
    return nb_dir


def notebook_file_path(notebook_id: str) -> Path:
    return notebook_workspace_dir(notebook_id) / "notebook.py"


def get_notebook_file_size_bytes(notebook_id: str) -> int:
    try:
        path = get_notebooks_dir() / validate_notebook_id(notebook_id) / "notebook.py"
    except ValueError:
        return 0
    if not path.is_file():
        return 0
    with suppress(OSError):
        return path.stat().st_size
    return 0


def remove_notebook_storage(notebook_id: str) -> None:
    try:
        safe_id = validate_notebook_id(notebook_id)
    except ValueError:
        return
    nb_dir = get_notebooks_dir() / safe_id
    if nb_dir.is_dir():
        shutil.rmtree(nb_dir, ignore_errors=True)
