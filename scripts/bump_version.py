"""Auto-bump semver version from Conventional Commits.

Updates:
  - pyproject.toml
  - packages/server/pyproject.toml
  - packages/server/src/server/__init__.py

Usage:
  uv run --no-sync python scripts/bump_version.py --dry-run
  uv run --no-sync python scripts/bump_version.py
  uv run --no-sync python scripts/bump_version.py --bump patch
"""

from __future__ import annotations

import argparse
import re
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
VERSION_FILES = (
    (REPO_ROOT / "pyproject.toml", r'^(version\s*=\s*")(\d+\.\d+\.\d+)(")'),
    (REPO_ROOT / "packages" / "server" / "pyproject.toml", r'^(version\s*=\s*")(\d+\.\d+\.\d+)(")'),
    (REPO_ROOT / "packages" / "server" / "src" / "server" / "__init__.py", r'^(__version__\s*=\s*")(\d+\.\d+\.\d+)(")'),
)


def _git(*args: str) -> str:
    res = subprocess.run(
        ["git", *args],
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    return res.stdout.strip() if res.returncode == 0 else ""


def _read_current_version() -> str:
    path, pattern = VERSION_FILES[0]
    text = path.read_text(encoding="utf-8")
    m = re.search(pattern, text, flags=re.MULTILINE)
    if not m:
        raise RuntimeError(f"Could not find version in {path}")
    return m.group(2)


def _last_version_ref() -> str:
    tag = _git("describe", "--tags", "--abbrev=0")
    if tag:
        return tag
    sha = _git("log", "-n", "1", "--format=%H", "-G", r"^__version__\s*=", "--", "packages/server/src/server/__init__.py")
    return sha


def _detect_bump(since_ref: str) -> str | None:
    rev_range = f"{since_ref}..HEAD" if since_ref else "HEAD"
    raw = _git("log", "--format=%s%n%b%n---END---", rev_range)
    if not raw.strip():
        return None

    has_minor = False
    has_patch = False
    for entry in raw.split("---END---"):
        entry = entry.strip()
        if not entry:
            continue
        subject = entry.splitlines()[0]
        if "BREAKING CHANGE:" in entry or "BREAKING-CHANGE:" in entry:
            return "major"
        if re.match(r"^[a-z]+(\([^)]+\))?!:", subject):
            return "major"
        if re.match(r"^feat(\([^)]+\))?:", subject):
            has_minor = True
        elif re.match(r"^(fix|perf|refactor)(\([^)]+\))?:", subject):
            has_patch = True

    if has_minor:
        return "minor"
    if has_patch:
        return "patch"
    return None


def _bump_semver(version: str, level: str) -> str:
    major, minor, patch = (int(x) for x in version.split("."))
    if level == "major":
        return f"{major + 1}.0.0"
    if level == "minor":
        return f"{major}.{minor + 1}.0"
    if level == "patch":
        return f"{major}.{minor}.{patch + 1}"
    raise ValueError(f"Unknown bump level: {level}")


def _write_version(new_version: str) -> None:
    for path, pattern in VERSION_FILES:
        text = path.read_text(encoding="utf-8")
        updated, count = re.subn(
            pattern,
            lambda m: f"{m.group(1)}{new_version}{m.group(3)}",
            text,
            count=1,
            flags=re.MULTILINE,
        )
        if count != 1:
            raise RuntimeError(f"Failed to update version in {path}")
        path.write_text(updated, encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Auto-bump semver from Conventional Commits.")
    parser.add_argument("--bump", choices=("major", "minor", "patch"), default=None, help="Override auto-detected bump level")
    parser.add_argument("--since", default=None, help="Git ref to inspect commits since (default: last tag or last version commit)")
    parser.add_argument("--dry-run", action="store_true", help="Print what would change without editing files")
    args = parser.parse_args(argv)

    current = _read_current_version()
    since_ref = args.since if args.since is not None else _last_version_ref()
    level = args.bump or _detect_bump(since_ref)

    if level is None:
        print(f"[INFO] No version-bumping commits since {since_ref or 'root'}. Keeping {current}.")
        return 0

    new_version = _bump_semver(current, level)
    print(f"[OK] {current} -> {new_version} (bump={level}, since={since_ref or 'root'})")
    if args.dry_run:
        return 0

    _write_version(new_version)
    for path, _ in VERSION_FILES:
        print(f"     updated {path.relative_to(REPO_ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
