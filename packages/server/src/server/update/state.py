"""Atomic release state pointer (`release-state.json`) + `current.txt` mirror."""

from __future__ import annotations

import contextlib
import json
import os
import tempfile
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from pathlib import Path

STATE_FILENAME = "release-state.json"
CURRENT_MIRROR_FILENAME = "current.txt"
STATE_FORMAT_VERSION = 1


@dataclass
class ReleaseState:
    active: str = ""
    previous: str = ""
    last_known_good: str = ""
    pending: str | None = None
    boot_attempts: int = 0
    max_boot_attempts: int = 2
    highest_seen_seq: int = 0
    updated_at: str = ""
    last_update_result: str = ""
    format_version: int = STATE_FORMAT_VERSION

    def to_dict(self) -> dict[str, object]:
        return asdict(self)


def _atomic_write_text(dest: Path, text: str) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{dest.name}.", suffix=".tmp", dir=str(dest.parent)
    )
    tmp_path = Path(tmp_name)
    try:
        data = text.encode("utf-8")
        os.write(fd, data)
        os.fsync(fd)
        os.close(fd)
        fd = -1
        os.replace(tmp_path, dest)
    finally:
        if fd >= 0:
            with contextlib.suppress(OSError):
                os.close(fd)
        if tmp_path.exists():
            with contextlib.suppress(OSError):
                tmp_path.unlink()


def load_release_state(install_dir: Path) -> ReleaseState:
    state_path = install_dir / STATE_FILENAME
    if state_path.is_file():
        raw = json.loads(state_path.read_text(encoding="utf-8"))
        if isinstance(raw, dict):
            return ReleaseState(
                format_version=int(raw.get("format_version") or STATE_FORMAT_VERSION),
                active=str(raw.get("active") or ""),
                previous=str(raw.get("previous") or ""),
                last_known_good=str(raw.get("last_known_good") or ""),
                pending=str(raw["pending"]) if raw.get("pending") else None,
                boot_attempts=int(raw.get("boot_attempts") or 0),
                max_boot_attempts=max(1, int(raw.get("max_boot_attempts") or 2)),
                highest_seen_seq=int(raw.get("highest_seen_seq") or 0),
                updated_at=str(raw.get("updated_at") or ""),
                last_update_result=str(raw.get("last_update_result") or ""),
            )

    current_txt = install_dir / CURRENT_MIRROR_FILENAME
    if current_txt.is_file():
        active = current_txt.read_text(encoding="utf-8").strip()
        if active:
            return ReleaseState(active=active, last_known_good=active)

    return ReleaseState()


def save_release_state(install_dir: Path, state: ReleaseState) -> Path:
    state.updated_at = datetime.now(UTC).isoformat()
    state_path = install_dir / STATE_FILENAME
    _atomic_write_text(
        state_path,
        json.dumps(state.to_dict(), indent=2, sort_keys=True) + "\n",
    )
    if state.active:
        _atomic_write_text(
            install_dir / CURRENT_MIRROR_FILENAME, state.active + "\n"
        )
    return state_path


def resolve_release_dir(install_dir: Path, release_id: str) -> Path:
    """Resolve `releases/<release_id>` safely without allowing path escape."""
    if (
        not release_id
        or "/" in release_id
        or "\\" in release_id
        or ".." in release_id
        or "\x00" in release_id
    ):
        raise ValueError(f"Invalid release ID: {release_id!r}")
    releases_root = (install_dir / "releases").resolve()
    target = (releases_root / release_id).resolve()
    if target.parent != releases_root:
        raise ValueError(f"Release ID escapes releases directory: {release_id!r}")
    return install_dir / "releases" / release_id


def resolve_active_app_dir(install_dir: Path) -> tuple[str, Path]:
    """Return `(release_id, app_dir)` for versioned installs, or `('', install_dir / 'app')` for flat legacy installs."""
    state = load_release_state(install_dir)
    if state.active:
        rel_dir = resolve_release_dir(install_dir, state.active)
        if (rel_dir / "app").is_dir():
            return state.active, rel_dir / "app"
    return "", install_dir / "app"
