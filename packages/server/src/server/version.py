"""Dynamic release identity helpers (version, git SHA, build_seq, runtime_hash)."""

from __future__ import annotations

import json
import os
import subprocess
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from server import __version__

DEFAULT_LAUNCHER_VERSION = 1


@dataclass(frozen=True)
class ReleaseIdentity:
    version: str
    base_version: str
    git_sha: str
    build_seq: int
    runtime_hash: str
    launcher_version: int = DEFAULT_LAUNCHER_VERSION


def _find_release_info_file() -> Path | None:
    """Locate `release-info.json` bundled with a built release."""
    env_path = os.environ.get("TESTER_RELEASE_INFO_FILE") or os.environ.get(
        "HARSHA_RELEASE_INFO_FILE"
    )
    if env_path:
        p = Path(env_path)
        if p.is_file():
            return p

    # Inside releases/<ver>/app/runtime/Lib/site-packages/server/version.py
    pkg_root = Path(__file__).resolve()
    for parent in (pkg_root.parents[4], pkg_root.parents[5], pkg_root.parents[6]):
        candidate = parent / "release-info.json"
        if candidate.is_file():
            return candidate
        app_candidate = parent / "app" / "release-info.json"
        if app_candidate.is_file():
            return app_candidate
    return None


def get_git_sha(repo_root: Path | None = None) -> str:
    """Return short Git commit SHA if inside a git worktree, else 'unknown'."""
    env_sha = os.environ.get("TESTER_GIT_SHA") or os.environ.get("GITHUB_SHA")
    if env_sha:
        return env_sha.strip()[:12]
    cwd = repo_root or Path(__file__).resolve().parents[4]
    if not (cwd / ".git").exists():
        return "unknown"
    try:
        res = subprocess.run(
            ["git", "rev-parse", "--short=7", "HEAD"],
            cwd=cwd,
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        if res.returncode == 0 and res.stdout.strip():
            return res.stdout.strip()
    except (OSError, subprocess.SubprocessError):
        pass
    return "unknown"


def get_git_commit_count(repo_root: Path | None = None) -> int:
    """Return monotonic git commit count as a sensible default build_seq."""
    env_seq = os.environ.get("TESTER_BUILD_SEQ")
    if env_seq:
        try:
            val = int(env_seq.strip())
            if val > 0:
                return val
        except ValueError:
            pass
    cwd = repo_root or Path(__file__).resolve().parents[4]
    if not (cwd / ".git").exists():
        return 1
    try:
        res = subprocess.run(
            ["git", "rev-list", "--count", "HEAD"],
            cwd=cwd,
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        if res.returncode == 0 and res.stdout.strip().isdigit():
            return max(1, int(res.stdout.strip()))
    except (OSError, subprocess.SubprocessError):
        pass
    return 1


def compute_release_version(
    base_version: str = __version__,
    git_sha: str | None = None,
    *,
    repo_root: Path | None = None,
) -> str:
    sha = git_sha or get_git_sha(repo_root)
    if sha and sha != "unknown" and "+" not in base_version:
        return f"{base_version}+{sha}"
    return base_version


@lru_cache(maxsize=1)
def get_release_identity() -> ReleaseIdentity:
    info_file = _find_release_info_file()
    if info_file is not None:
        try:
            data = json.loads(info_file.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                base_ver = str(data.get("base_version") or __version__)
                sha = str(data.get("git_sha") or "unknown")
                ver = str(data.get("version") or compute_release_version(base_ver, sha))
                seq = int(data.get("build_seq") or 0)
                rt_hash = str(data.get("runtime_hash") or "")
                launcher_ver = int(
                    data.get("launcher_version") or DEFAULT_LAUNCHER_VERSION
                )
                return ReleaseIdentity(
                    version=ver,
                    base_version=base_ver,
                    git_sha=sha,
                    build_seq=seq,
                    runtime_hash=rt_hash,
                    launcher_version=launcher_ver,
                )
        except (OSError, ValueError, TypeError):
            pass

    return ReleaseIdentity(
        version=__version__,
        base_version=__version__,
        git_sha=get_git_sha(),
        build_seq=0,
        runtime_hash="",
        launcher_version=DEFAULT_LAUNCHER_VERSION,
    )
