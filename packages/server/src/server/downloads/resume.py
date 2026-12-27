"""Zero-SQLite crash-safe resume metadata, chunk planner & NTFS-safe path sanitizer.

- `.part.meta` sidecar: tiny atomic JSON file (`write tmp -> os.replace`) flushed ONLY
  when a 16-64 MB chunk completes or on pause/shutdown (~0.01% overhead).
- Remote fingerprint (`size` + `mtime_ns` + BLAKE3 of first & last 64 KiB) guarantees
  a modified remote file never silently corrupts a resumed `.part` file.
- `.tester-dl.manifest`: append-only list of completed relative paths for folder resume.
- Strict path sanitizer protects against traversal, Zip Slip, symlinks, and Windows
  reserved device names (`CON`..`LPT9`), ADS (`:`), and trailing dots/spaces.
"""

from __future__ import annotations

import json
import os
import posixpath
import re
import tempfile
from pathlib import Path
from typing import Any

import blake3

FINGERPRINT_SLICE_BYTES = 64 * 1024
META_SUFFIX = ".part.meta"
PART_SUFFIX = ".part"
FOLDER_MANIFEST_NAME = ".tester-dl.manifest"

_WIN_RESERVED = frozenset(
    {
        "CON",
        "PRN",
        "AUX",
        "NUL",
        *(f"COM{i}" for i in range(1, 10)),
        *(f"LPT{i}" for i in range(1, 10)),
    }
)
_WIN_INVALID_RE = re.compile(r'[<>:"/\\|?*\x00-\x1f]')


def sanitize_segment(segment: str) -> str:
    """Sanitize one relative path segment safely for Windows NTFS, macOS, and Linux."""
    s = _WIN_INVALID_RE.sub("_", segment).rstrip(" .")
    if not s or s in (".", ".."):
        return "_"
    stem = s.split(".", 1)[0].upper()
    if stem in _WIN_RESERVED:
        s = f"_{s}"
    return s


def safe_join_dest(dest_root: Path, rel_posix: str) -> Path | None:
    """Join a remote/archive relative POSIX path inside `dest_root`.

    Returns `None` if the path attempts traversal, absolute escape, or is empty.
    """
    norm = posixpath.normpath(rel_posix.replace("\\", "/").lstrip("/"))
    if not norm or norm == "." or norm.startswith("..") or "/../" in f"/{norm}/":
        return None
    parts = [sanitize_segment(p) for p in norm.split("/") if p and p != "."]
    if not parts:
        return None
    root_resolved = dest_root.resolve()
    target = root_resolved.joinpath(*parts).resolve()
    if not target.is_relative_to(root_resolved):
        return None
    return target


def win_long_path(path: Path) -> str:
    """Add `\\\\?\\` prefix on Windows when path approaches MAX_PATH."""
    text = str(path.resolve())
    if os.name == "nt" and len(text) >= 240 and not text.startswith("\\\\?\\"):
        return f"\\\\?\\{text}"
    return text


def compute_fingerprint(head: bytes, tail: bytes, size: int, mtime_ns: int) -> dict[str, Any]:
    return {
        "size": int(size),
        "mtimeNs": int(mtime_ns),
        "headHash": blake3.blake3(head).hexdigest(),
        "tailHash": blake3.blake3(tail).hexdigest(),
    }


def fingerprint_matches(stored: dict[str, Any], current: dict[str, Any]) -> bool:
    return (
        int(stored.get("size", -1)) == int(current.get("size", -2))
        and int(stored.get("mtimeNs", -1)) == int(current.get("mtimeNs", -2))
        and stored.get("headHash") == current.get("headHash")
        and stored.get("tailHash") == current.get("tailHash")
    )


def plan_chunks(size: int, chunk_size: int) -> list[tuple[int, int, int]]:
    """Return `[(index, start_offset, length), ...]` covering `[0, size)`."""
    if size <= 0:
        return []
    step = max(1024 * 1024, int(chunk_size))
    out: list[tuple[int, int, int]] = []
    idx = 0
    off = 0
    while off < size:
        length = min(step, size - off)
        out.append((idx, off, length))
        idx += 1
        off += length
    return out


def atomic_write_json(path: Path, payload: dict[str, Any]) -> None:
    """Atomically write JSON sidecar metadata using same-dir temp + `os.replace`."""
    path.parent.mkdir(parents=True, exist_ok=True)
    data = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent)
    )
    tmp_path = Path(tmp_name)
    try:
        os.write(fd, data)
        os.close(fd)
        fd = -1
        os.replace(tmp_path, path)
    finally:
        if fd >= 0:
            os.close(fd)
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)


def load_part_meta(final_path: Path) -> dict[str, Any] | None:
    meta_path = final_path.with_name(final_path.name + META_SUFFIX)
    if not meta_path.is_file():
        return None
    try:
        decoded = json.loads(meta_path.read_text(encoding="utf-8"))
        return decoded if isinstance(decoded, dict) else None
    except Exception:
        return None


def save_part_meta(final_path: Path, payload: dict[str, Any]) -> None:
    meta_path = final_path.with_name(final_path.name + META_SUFFIX)
    atomic_write_json(meta_path, payload)


def cleanup_part_files(final_path: Path, *, remove_part: bool = False) -> None:
    meta_path = final_path.with_name(final_path.name + META_SUFFIX)
    part_path = final_path.with_name(final_path.name + PART_SUFFIX)
    meta_path.unlink(missing_ok=True)
    if remove_part:
        part_path.unlink(missing_ok=True)


def load_folder_manifest(dest_dir: Path) -> set[str]:
    manifest = dest_dir / FOLDER_MANIFEST_NAME
    if not manifest.is_file():
        return set()
    try:
        return {
            line.strip()
            for line in manifest.read_text(encoding="utf-8", errors="ignore").splitlines()
            if line.strip()
        }
    except OSError:
        return set()


def append_folder_manifest(dest_dir: Path, rel_paths: list[str]) -> None:
    if not rel_paths:
        return
    dest_dir.mkdir(parents=True, exist_ok=True)
    manifest = dest_dir / FOLDER_MANIFEST_NAME
    with manifest.open("a", encoding="utf-8") as handle:
        for rel in rel_paths:
            handle.write(f"{rel}\n")


def clear_folder_manifest(dest_dir: Path) -> None:
    (dest_dir / FOLDER_MANIFEST_NAME).unlink(missing_ok=True)
