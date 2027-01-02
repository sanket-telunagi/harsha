"""Release & patch manifests, parallel BLAKE3 hashing, canonical runtime_hash, and schema safety."""

from __future__ import annotations

import concurrent.futures
import json
import os
import posixpath
import re
import subprocess
import sys
from collections.abc import Iterable
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

import blake3

MANIFEST_FORMAT_VERSION = 1
_CHUNK_SIZE = 256 * 1024

_DESTRUCTIVE_SQL_RE = re.compile(
    r"\b(DROP\s+TABLE|DROP\s+COLUMN|RENAME\s+TO|RENAME\s+COLUMN|TRUNCATE)\b",
    re.IGNORECASE,
)
_SQL_LINE_COMMENT_RE = re.compile(r"--[^\n]*")
_SQL_BLOCK_COMMENT_RE = re.compile(r"/\*.*?\*/", re.DOTALL)

_ALLOWED_REMOVED_PREFIXES = (
    "app/dist/",
    "app/runtime/Lib/site-packages/",
    "app/tools/",
    "app/plugin-templates/",
)

_SKIP_DIR_NAMES = frozenset({"__pycache__"})
_SKIP_SUFFIXES = frozenset({".pyc", ".pyo", ".pdb"})


def blake3_bytes(data: bytes) -> str:
    return "b3:" + blake3.blake3(data).hexdigest()


def blake3_file(path: Path) -> str:
    hasher = blake3.blake3()
    with path.open("rb") as fh:
        while True:
            chunk = fh.read(_CHUNK_SIZE)
            if not chunk:
                break
            hasher.update(chunk)
    return "b3:" + hasher.hexdigest()


_HTML_ASSET_REF_RE = re.compile(
    r"""(?:src|href)\s*=\s*["'](/assets/[^"'?#]+)(?:[?#][^"']*)?["']""",
    re.IGNORECASE,
)


def extract_html_asset_refs(html_text: str) -> list[str]:
    """Return sorted unique relative `/assets/...` paths referenced by `index.html`."""
    refs: set[str] = set()
    for raw in _HTML_ASSET_REF_RE.findall(html_text):
        cleaned = raw.lstrip("/").replace("\\", "/")
        if cleaned:
            refs.add(cleaned)
    return sorted(refs)


def verify_frontend_asset_refs(dist_dir: Path) -> tuple[int, list[str]]:
    """Verify every `/assets/*` referenced by `dist_dir/index.html` exists on disk.

    Returns `(total_refs, missing_rel_paths)`. Raises nothing if `index.html` is absent
    (returns `(0, ["index.html"])`).
    """
    index_html = dist_dir / "index.html"
    if not index_html.is_file():
        return 0, ["index.html"]
    html_text = index_html.read_text(encoding="utf-8", errors="ignore")
    refs = extract_html_asset_refs(html_text)
    missing = [ref for ref in refs if not (dist_dir / ref).is_file()]
    return len(refs), missing


def _hash_one_file(item: tuple[Path, str]) -> tuple[str, str, int]:
    fp, rel = item
    return rel, blake3_file(fp), fp.stat().st_size


def scan_tree_blake3(
    root_dir: Path,
    *,
    skip_dirs: Iterable[str] = _SKIP_DIR_NAMES,
    skip_suffixes: Iterable[str] = _SKIP_SUFFIXES,
    max_workers: int | None = None,
) -> dict[str, dict[str, Any]]:
    """Hash every regular file under `root_dir` in parallel (hides Windows AV latency cliff)."""
    if not root_dir.is_dir():
        return {}
    skip_dir_set = set(skip_dirs)
    skip_suf_set = {s.lower() for s in skip_suffixes}

    work: list[tuple[Path, str]] = []
    for cur_root, dirs, files in os.walk(root_dir, followlinks=False):
        dirs[:] = sorted(
            d
            for d in dirs
            if d not in skip_dir_set and not (Path(cur_root) / d).is_symlink()
        )
        for name in sorted(files):
            fp = Path(cur_root) / name
            if fp.is_symlink() or not fp.is_file():
                continue
            if fp.suffix.lower() in skip_suf_set:
                continue
            rel = fp.relative_to(root_dir).as_posix()
            work.append((fp, rel))

    workers = max_workers or min(16, max(4, (os.cpu_count() or 4) * 2))
    inventory: dict[str, dict[str, Any]] = {}
    if not work:
        return inventory

    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        for rel, digest, size in pool.map(_hash_one_file, work):
            inventory[rel] = {"blake3": digest, "size": size}
    return dict(sorted(inventory.items()))


def normalize_relative_path(raw: str) -> str:
    """Validate and normalize an archive/manifest POSIX relative path."""
    cleaned = raw.replace("\\", "/")
    if (
        not cleaned
        or cleaned.startswith("/")
        or "\x00" in cleaned
        or ":" in cleaned.split("/", 1)[0]
    ):
        raise ValueError(f"Invalid relative path: {raw!r}")
    norm = posixpath.normpath(cleaned)
    if norm in (".", "..") or norm.startswith("../") or norm.startswith("/"):
        raise ValueError(f"Path traversal rejected: {raw!r}")
    return norm


def validate_removed_path(raw: str) -> str:
    """Ensure `removed` entries only delete safe updatable app paths."""
    norm = normalize_relative_path(raw)
    if not any(norm.startswith(prefix) for prefix in _ALLOWED_REMOVED_PREFIXES):
        raise ValueError(
            f"Refusing removal outside updatable app directories: {norm!r}"
        )
    return norm


def current_python_abi() -> str:
    plat = "win_amd64" if sys.platform == "win32" else sys.platform
    return f"cp{sys.version_info.major}{sys.version_info.minor}-{plat}"


def compute_runtime_hash(
    repo_root: Path,
    *,
    python_abi: str | None = None,
    requirements_text: str | None = None,
) -> str:
    """Compute canonical hash over Python ABI + production-only deps (ignores dev tools)."""
    abi = python_abi or current_python_abi()
    if requirements_text is None:
        uv_bin = os.environ.get("UV") or "uv"
        try:
            res = subprocess.run(
                [
                    uv_bin,
                    "export",
                    "--frozen",
                    "--no-dev",
                    "--no-editable",
                    "--no-emit-project",
                    "--format",
                    "requirements-txt",
                ],
                cwd=repo_root,
                capture_output=True,
                text=True,
                timeout=30,
                check=False,
            )
            if res.returncode == 0 and res.stdout.strip():
                requirements_text = res.stdout
        except (OSError, subprocess.SubprocessError):
            requirements_text = None

    if requirements_text is None:
        pyproject = repo_root / "packages" / "server" / "pyproject.toml"
        requirements_text = (
            pyproject.read_text(encoding="utf-8") if pyproject.is_file() else ""
        )

    lines: list[str] = []
    for raw_line in requirements_text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or line.startswith("-e "):
            continue
        lines.append(line)
    canonical = abi + "\n" + "\n".join(sorted(lines))
    return blake3_bytes(canonical.encode("utf-8"))


def is_migration_rollback_safe(sql: str) -> bool:
    """Return False if SQL contains destructive DDL (DROP TABLE/COLUMN, RENAME, TRUNCATE)."""
    stripped = _SQL_BLOCK_COMMENT_RE.sub(" ", sql)
    stripped = _SQL_LINE_COMMENT_RE.sub(" ", stripped)
    return _DESTRUCTIVE_SQL_RE.search(stripped) is None


def scan_migrations(migrations_dir: Path) -> dict[str, dict[str, Any]]:
    """Return `{filename: {version, blake3, rollback_safe}}` for `*.sql` migrations."""
    if not migrations_dir.is_dir():
        return {}
    out: dict[str, dict[str, Any]] = {}
    for m_file in sorted(migrations_dir.glob("*.sql")):
        prefix = m_file.name.split("_", 1)[0]
        try:
            ver = int(prefix)
        except ValueError:
            continue
        sql = m_file.read_text(encoding="utf-8")
        out[m_file.name] = {
            "version": ver,
            "blake3": blake3_bytes(sql.encode("utf-8")),
            "rollback_safe": is_migration_rollback_safe(sql),
        }
    return out


def max_schema_version(migrations: dict[str, dict[str, Any]]) -> int:
    return max((int(m["version"]) for m in migrations.values()), default=0)


@dataclass
class ReleaseManifest:
    version: str
    base_version: str
    git_sha: str
    build_seq: int
    created_at: str
    platform: str
    python_abi: str
    runtime_hash: str
    launcher_version: int = 1
    launcher_blake3: str = ""
    schema_version: int = 0
    migrations: dict[str, dict[str, Any]] = field(default_factory=dict)
    backend: dict[str, dict[str, Any]] = field(default_factory=dict)
    frontend: dict[str, dict[str, Any]] = field(default_factory=dict)
    tools: dict[str, dict[str, Any]] = field(default_factory=dict)
    plugin_templates: dict[str, dict[str, Any]] = field(default_factory=dict)
    format_version: int = MANIFEST_FORMAT_VERSION

    def to_bytes(self) -> bytes:
        return (
            json.dumps(asdict(self), indent=2, sort_keys=True) + "\n"
        ).encode("utf-8")

    @classmethod
    def from_bytes(cls, raw: bytes) -> ReleaseManifest:
        data = json.loads(raw.decode("utf-8"))
        if not isinstance(data, dict):
            raise ValueError("Release manifest must be a JSON object.")
        return cls(
            format_version=int(data.get("format_version") or MANIFEST_FORMAT_VERSION),
            version=str(data["version"]),
            base_version=str(data.get("base_version") or data["version"]),
            git_sha=str(data.get("git_sha") or "unknown"),
            build_seq=int(data.get("build_seq") or 0),
            created_at=str(data.get("created_at") or ""),
            platform=str(data.get("platform") or ""),
            python_abi=str(data.get("python_abi") or ""),
            runtime_hash=str(data.get("runtime_hash") or ""),
            launcher_version=int(data.get("launcher_version") or 1),
            launcher_blake3=str(data.get("launcher_blake3") or ""),
            schema_version=int(data.get("schema_version") or 0),
            migrations=dict(data.get("migrations") or {}),
            backend=dict(data.get("backend") or {}),
            frontend=dict(data.get("frontend") or {}),
            tools=dict(data.get("tools") or {}),
            plugin_templates=dict(data.get("plugin_templates") or {}),
        )
