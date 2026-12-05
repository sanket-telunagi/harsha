"""Run Ruff lint/format checks and type checks (ty + pyrefly)."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

CHECKS: list[tuple[str, list[str]]] = [
    ("ruff check", ["uv", "run", "ruff", "check"]),
    ("ruff format --check", ["uv", "run", "ruff", "format", "--check"]),
    ("ty check", ["uv", "run", "ty", "check"]),
    ("pyrefly check", ["uv", "run", "pyrefly", "check", "packages/server/src"]),
]


def main() -> int:
    failed: list[str] = []
    for name, cmd in CHECKS:
        print(f"==> {name}", flush=True)
        result = subprocess.run(cmd, cwd=ROOT)
        if result.returncode != 0:
            failed.append(name)

    if failed:
        print(f"\nFailed checks: {', '.join(failed)}", file=sys.stderr)
        return 1

    print("\nAll checks passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
