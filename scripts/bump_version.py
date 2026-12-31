"""Auto-bump semver version from Conventional Commits.

Rules:
  - major: BREAKING CHANGE / BREAKING-CHANGE / <type>!:
  - minor: feat: or feat(<product-scope>): (excludes non-product tooling scopes)
  - patch: fix:, perf:, refactor:, or feat(<tooling-scope>):
  - none:  docs:, chore:, test:, style:, ci:

Updates:
  - pyproject.toml
  - packages/server/pyproject.toml
  - packages/server/src/server/__init__.py

Usage:
  uv run --no-sync python scripts/bump_version.py --dry-run
  uv run --no-sync python scripts/bump_version.py
  uv run --no-sync python scripts/bump_version.py --bump patch
  uv run --no-sync python scripts/bump_version.py --decrement minor
  uv run --no-sync python scripts/bump_version.py --set 0.2.1
  uv run --no-sync python scripts/bump_version.py --rollback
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


# Scopes that represent internal build/release/dev tooling rather than user-facing product features.
# `feat(<tooling-scope>):` bumps patch instead of minor so internal tooling changes don't inflate minor versions.
TOOLING_SCOPES: frozenset[str] = frozenset(
    {
        "build",
        "release",
        "update",
        "tooling",
        "scripts",
        "ci",
        "cd",
        "dev",
        "uv",
        "deps",
        "docs",
        "test",
        "tests",
        "chore",
        "lint",
        "format",
    }
)


def _is_tooling_only_scope(scope_str: str | None) -> bool:
    if not scope_str:
        return False
    parts = [s.strip().lower() for s in scope_str.split(",") if s.strip()]
    return bool(parts) and all(p in TOOLING_SCOPES for p in parts)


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
        feat_match = re.match(r"^feat(?:\(([^)]+)\))?:", subject)
        if feat_match:
            if _is_tooling_only_scope(feat_match.group(1)):
                has_patch = True
            else:
                has_minor = True
        elif re.match(r"^(fix|perf|refactor)(?:\([^)]+\))?:", subject):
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
    parser = argparse.ArgumentParser(description="Auto-bump or set semver from Conventional Commits.")
    parser.add_argument("--bump", choices=("major", "minor", "patch"), default=None, help="Override auto-detected bump level")
    parser.add_argument("--set", dest="set_version", default=None, help="Set an explicit X.Y.Z version (allows decrementing/rollback)")
    parser.add_argument("--rollback", action="store_true", help="Revert version files to the previous committed version in git HEAD")
    parser.add_argument("--decrement", choices=("major", "minor", "patch"), default=None, help="Decrement major, minor, or patch by 1")
    parser.add_argument("--since", default=None, help="Git ref to inspect commits since (default: last tag or last version commit)")
    parser.add_argument("--dry-run", action="store_true", help="Print what would change without editing files")
    args = parser.parse_args(argv)

    current = _read_current_version()

    if args.rollback:
        prev = subprocess.run(
            ["git", "checkout", "--", "pyproject.toml", "packages/server/pyproject.toml", "packages/server/src/server/__init__.py"],
            cwd=REPO_ROOT,
            capture_output=True,
            text=True,
            check=False,
        )
        if prev.returncode != 0:
            print(f"[ERR] Git rollback failed: {(prev.stderr or prev.stdout).strip()}")
            return 1
        restored = _read_current_version()
        print(f"[OK] Rolled back version: {current} -> {restored}")
        return 0

    if args.set_version:
        if not re.match(r"^\d+\.\d+\.\d+$", args.set_version):
            print(f"[ERR] Invalid version '{args.set_version}'. Expected X.Y.Z.")
            return 1
        new_version = args.set_version
        print(f"[OK] {current} -> {new_version} (set)")
        if not args.dry_run:
            _write_version(new_version)
            for path, _ in VERSION_FILES:
                print(f"     updated {path.relative_to(REPO_ROOT)}")
        return 0

    if args.decrement:
        major, minor, patch = (int(x) for x in current.split("."))
        if args.decrement == "major":
            new_version = f"{max(0, major - 1)}.0.0"
        elif args.decrement == "minor":
            new_version = f"{major}.{max(0, minor - 1)}.0"
        else:
            new_version = f"{major}.{minor}.{max(0, patch - 1)}"
        print(f"[OK] {current} -> {new_version} (decrement={args.decrement})")
        if not args.dry_run:
            _write_version(new_version)
            for path, _ in VERSION_FILES:
                print(f"     updated {path.relative_to(REPO_ROOT)}")
        return 0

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
