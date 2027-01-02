"""Rollback-safe air-gapped patch verifier, hardlink stager, applier, and GC engine."""

from __future__ import annotations

import concurrent.futures
import contextlib
import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import zipfile
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import apsw

from server.backup.attach import snapshot_database
from server.config import internal_api_url, load_settings
from server.format import format_bytes, format_duration
from server.tunnels.lock import SupervisorLock
from server.update import (
    EXIT_BAD_INPUT,
    EXIT_CRITICAL,
    EXIT_INCOMPATIBLE,
    EXIT_OK,
    EXIT_PREFLIGHT,
    EXIT_ROLLED_BACK,
    EXIT_SECURITY,
    UpdateError,
)
from server.update.doctor import (
    check_live_http_smoke,
    verify_release_tree_hashes,
)
from server.update.logging_utils import (
    UpdateLogger,
    append_audit_entry,
    default_log_file,
    read_audit_entries,
)
from server.update.manifest import (
    blake3_bytes,
    blake3_file,
    current_python_abi,
    normalize_relative_path,
    validate_removed_path,
    verify_frontend_asset_refs,
)
from server.update.service_control import (
    ServiceController,
    ServiceMode,
    resolve_service_config,
)
from server.update.signing import (
    TRUST_BUNDLE_FILENAME,
    verify_manifest_signature,
)
from server.update.state import (
    ReleaseState,
    load_release_state,
    resolve_release_dir,
    save_release_state,
)
from server.version import DEFAULT_LAUNCHER_VERSION

_DELTA_MAX_ENTRIES = 5_000
_DELTA_MAX_BYTES = 256 * 1024 * 1024
_CUMULATIVE_MAX_ENTRIES = 25_000
_CUMULATIVE_MAX_BYTES = 768 * 1024 * 1024
_MAX_MANIFEST_BYTES = 4 * 1024 * 1024
_MAX_SIG_BYTES = 4 * 1024
_MAX_COMPRESSION_RATIO = 100.0
_DEFAULT_MAX_SEQ_JUMP = 10_000
_READ_CHUNK = 65_536

_LAYER_DEST_MAP: dict[str, str] = {
    "frontend": "app/dist",
    "backend": "app/runtime/Lib/site-packages",
    "tools": "app/tools",
    "plugin_templates": "app/plugin-templates",
}


@dataclass(frozen=True)
class VerifiedPatch:
    patch_path: Path
    patch_blake3: str
    manifest: dict[str, Any]
    key_id: str
    total_uncompressed_bytes: int
    payload_entries: list[str]


def _is_reparse_point(path: Path) -> bool:
    try:
        st = os.lstat(path)
    except OSError:
        return False
    if stat.S_ISLNK(st.st_mode):
        return True
    file_attrs = getattr(st, "st_file_attributes", 0)
    return bool(file_attrs & 0x0400)  # FILE_ATTRIBUTE_REPARSE_POINT


def _retry_fs(fn: Any, *, retries: int = 5, base_delay: float = 0.08) -> Any:
    """Retry transient Windows Defender / sharing-violation errors with backoff."""
    last_exc: OSError | None = None
    for attempt in range(retries):
        try:
            return fn()
        except PermissionError as exc:
            last_exc = exc
            time.sleep(base_delay * (attempt + 1))
        except OSError as exc:
            if getattr(exc, "winerror", None) in (5, 32, 33):
                last_exc = exc
                time.sleep(base_delay * (attempt + 1))
            else:
                raise
    if last_exc is not None:
        raise last_exc
    return None


def _clear_motw(path: Path) -> bool:
    """Remove Windows Mark-of-the-Web `Zone.Identifier` ADS if present."""
    if os.name != "nt":
        return False
    ads = str(path) + ":Zone.Identifier"
    try:
        os.unlink(ads)
        return True
    except OSError:
        return False


def _validate_zip_entry(info: zipfile.ZipInfo) -> str:
    mode = (info.external_attr >> 16) & 0o170000
    if mode == stat.S_IFLNK:
        raise UpdateError(
            f"Patch archive contains forbidden symlink: {info.filename}",
            EXIT_SECURITY,
        )
    try:
        norm = normalize_relative_path(info.filename)
    except ValueError as exc:
        raise UpdateError(str(exc), EXIT_SECURITY) from exc

    # Zip-bomb compression ratio guard
    if (
        info.file_size >= 16 * 1024
        and info.compress_size > 0
        and (info.file_size / info.compress_size) > _MAX_COMPRESSION_RATIO
    ):
        raise UpdateError(
            f"Patch entry {norm!r} exceeds max compression ratio ({_MAX_COMPRESSION_RATIO}:1).",
            EXIT_SECURITY,
        )
    return norm


def _read_zip_member_limited(
    zf: zipfile.ZipFile, info: zipfile.ZipInfo, max_bytes: int
) -> bytes:
    buf = bytearray()
    with zf.open(info, "r") as fh:
        while True:
            chunk = fh.read(_READ_CHUNK)
            if not chunk:
                break
            if len(buf) + len(chunk) > max_bytes:
                raise UpdateError(
                    f"Archive member {info.filename!r} exceeds allowed size limit ({format_bytes(max_bytes)}).",
                    EXIT_SECURITY,
                )
            buf.extend(chunk)
    return bytes(buf)


def _parse_iso_utc(raw: str) -> datetime | None:
    if not raw:
        return None
    text = raw.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(text)
        return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)
    except ValueError:
        return None


def _detect_current_platform() -> str:
    if sys.platform == "win32":
        return "windows-x86_64"
    if sys.platform == "darwin":
        return "macos-arm64"
    return "linux-x86_64"


def _expected_payload_set(manifest: dict[str, Any]) -> set[str]:
    expected: set[str] = set()
    files_obj = manifest.get("files") or {}
    if isinstance(files_obj, dict):
        for layer, entries in files_obj.items():
            if layer not in _LAYER_DEST_MAP or not isinstance(entries, list):
                raise UpdateError(
                    f"Invalid files layer in manifest: {layer!r}", EXIT_BAD_INPUT
                )
            for item in entries:
                if not isinstance(item, dict) or "path" not in item:
                    raise UpdateError("Malformed file entry in manifest.", EXIT_BAD_INPUT)
                try:
                    norm = normalize_relative_path(str(item["path"]))
                except ValueError as exc:
                    raise UpdateError(str(exc), EXIT_SECURITY) from exc
                expected.add(f"{layer}/{norm}")

    for whl in manifest.get("wheels") or []:
        if isinstance(whl, dict) and "path" in whl:
            try:
                expected.add("wheels/" + normalize_relative_path(str(whl["path"])))
            except ValueError as exc:
                raise UpdateError(str(exc), EXIT_SECURITY) from exc

    if manifest.get("launcher_blake3"):
        expected.add("launcher/tester.exe")

    return expected


def verify_patch(
    patch_path: Path,
    install_dir: Path,
    *,
    trust_bundle_path: Path | None = None,
    allow_downgrade: bool = False,
    allow_seq_jump: bool = False,
    max_seq_jump: int = _DEFAULT_MAX_SEQ_JUMP,
    require_base_match: bool = True,
    current_launcher_version: int = DEFAULT_LAUNCHER_VERSION,
    logger: UpdateLogger | None = None,
) -> VerifiedPatch:
    """Verify archive safety, raw-byte Ed25519 signature, exact entry set, monotonicity, and compatibility."""
    log = logger or UpdateLogger(verbose=False)
    if not patch_path.is_file():
        raise UpdateError(f"Patch file not found: {patch_path}", EXIT_BAD_INPUT)

    patch_hash = blake3_file(patch_path)
    trust_path = trust_bundle_path or (install_dir / TRUST_BUNDLE_FILENAME)

    try:
        zf = zipfile.ZipFile(patch_path, "r")
    except zipfile.BadZipFile as exc:
        raise UpdateError(f"Patch is not a valid zip archive: {exc}", EXIT_BAD_INPUT) from exc

    with zf:
        infos = [i for i in zf.infolist() if not i.is_dir()]
        if len(infos) > _CUMULATIVE_MAX_ENTRIES:
            raise UpdateError(
                f"Patch contains too many entries ({len(infos)} > {_CUMULATIVE_MAX_ENTRIES}).",
                EXIT_SECURITY,
            )

        by_name: dict[str, zipfile.ZipInfo] = {}
        for info in infos:
            norm = _validate_zip_entry(info)
            if norm in by_name:
                raise UpdateError(f"Duplicate archive entry: {norm!r}", EXIT_SECURITY)
            by_name[norm] = info

        if "manifest.json" not in by_name:
            raise UpdateError("Patch missing manifest.json.", EXIT_BAD_INPUT)
        if "manifest.sig" not in by_name:
            raise UpdateError("Patch missing manifest.sig (unsigned patches are rejected).", EXIT_SECURITY)

        # Read ONLY metadata first and verify signature on EXACT raw bytes before extracting payloads.
        manifest_bytes = _read_zip_member_limited(
            zf, by_name["manifest.json"], _MAX_MANIFEST_BYTES
        )
        sig_bytes = _read_zip_member_limited(
            zf, by_name["manifest.sig"], _MAX_SIG_BYTES
        )
        log.detail(
            "VERIFY",
            f"manifest.json ({format_bytes(len(manifest_bytes))}) & manifest.sig ({format_bytes(len(sig_bytes))}) within caps",
        )

        key_id, _ = verify_manifest_signature(manifest_bytes, sig_bytes, trust_path)
        log.detail("VERIFY", f"Ed25519 manifest.sig: valid (key_id={key_id})")

        try:
            manifest = json.loads(manifest_bytes.decode("utf-8"))
        except Exception as exc:
            raise UpdateError(f"Malformed manifest.json: {exc}", EXIT_BAD_INPUT) from exc
        if not isinstance(manifest, dict):
            raise UpdateError("manifest.json must be a JSON object.", EXIT_BAD_INPUT)

        kind = str(manifest.get("kind") or "delta")
        max_entries = (
            _CUMULATIVE_MAX_ENTRIES if kind == "cumulative" else _DELTA_MAX_ENTRIES
        )
        max_bytes = _CUMULATIVE_MAX_BYTES if kind == "cumulative" else _DELTA_MAX_BYTES
        if len(by_name) > max_entries:
            raise UpdateError(
                f"Patch exceeds max entry count for kind={kind} ({len(by_name)} > {max_entries}).",
                EXIT_SECURITY,
            )

        # Enforce exact-set rule: reject unmanifested entries (e.g. smuggled .pth files).
        payload_names = sorted(
            n for n in by_name if n not in ("manifest.json", "manifest.sig")
        )
        expected_set = _expected_payload_set(manifest)
        actual_set = set(payload_names)
        unexpected = sorted(actual_set - expected_set)
        missing = sorted(expected_set - actual_set)
        if unexpected:
            raise UpdateError(
                f"Patch contains unmanifested archive entries: {unexpected[:5]}",
                EXIT_SECURITY,
            )
        if missing:
            raise UpdateError(
                f"Patch is missing entries declared in manifest: {missing[:5]}",
                EXIT_BAD_INPUT,
            )

        total_uncompressed = 0
        for name in payload_names:
            total_uncompressed += by_name[name].file_size
        if total_uncompressed > max_bytes:
            raise UpdateError(
                f"Patch uncompressed size {format_bytes(total_uncompressed)} exceeds limit {format_bytes(max_bytes)}.",
                EXIT_SECURITY,
            )
        log.detail(
            "VERIFY",
            f"exact entry set: {len(payload_names)} payload entries, {format_bytes(total_uncompressed)} uncompressed (ok)",
        )

        # Validate `removed` paths cannot escape updatable app subtrees or overlap `files`.
        added_or_replaced_full: set[str] = set()
        for layer, entries in (manifest.get("files") or {}).items():
            prefix = _LAYER_DEST_MAP[layer] + "/"
            for item in entries:
                added_or_replaced_full.add(
                    prefix + normalize_relative_path(str(item["path"]))
                )
        for rem in manifest.get("removed") or []:
            try:
                norm_rem = validate_removed_path(str(rem))
            except ValueError as exc:
                raise UpdateError(str(exc), EXIT_SECURITY) from exc
            if norm_rem in added_or_replaced_full:
                raise UpdateError(
                    f"Manifest conflict: {norm_rem!r} appears in both files and removed.",
                    EXIT_BAD_INPUT,
                )

        # Anti-freeze expiry check (extended offline profile).
        now = datetime.now(UTC)
        created_at = _parse_iso_utc(str(manifest.get("created_at") or ""))
        expires_at = _parse_iso_utc(str(manifest.get("expires_at") or ""))
        if created_at is not None and (created_at - now).total_seconds() > 86400:
            log.warn(
                f"Clock skew warning: manifest created_at={manifest['created_at']} is >24h ahead of local clock."
            )
        if expires_at is not None and now > expires_at:
            raise UpdateError(
                f"Patch metadata expired at {manifest['expires_at']} (offline expiry exceeded).",
                EXIT_SECURITY,
            )

        # Monotonic build_seq & fast-forward defense.
        state = load_release_state(install_dir)
        target_seq = int(manifest.get("build_seq") or 0)
        if target_seq <= 0:
            raise UpdateError("Manifest missing positive build_seq.", EXIT_BAD_INPUT)
        if state.highest_seen_seq > 0 and target_seq <= state.highest_seen_seq:
            if not allow_downgrade:
                raise UpdateError(
                    f"Rollback/replay blocked: patch build_seq={target_seq} <= highest_seen_seq={state.highest_seen_seq} "
                    "(pass --allow-downgrade to override).",
                    EXIT_SECURITY,
                )
            log.warn(
                f"Override --allow-downgrade active (seq {state.highest_seen_seq} -> {target_seq})."
            )
        elif (
            state.highest_seen_seq > 0
            and (target_seq - state.highest_seen_seq) > max_seq_jump
            and not allow_seq_jump
        ):
            raise UpdateError(
                f"Fast-forward jump blocked: build_seq jump {state.highest_seen_seq} -> {target_seq} "
                f"exceeds limit {max_seq_jump} (pass --allow-seq-jump to override).",
                EXIT_SECURITY,
            )

        # Platform, ABI, launcher compatibility.
        expected_plat = _detect_current_platform()
        if manifest.get("platform") and manifest["platform"] != expected_plat:
            raise UpdateError(
                f"Platform mismatch: patch={manifest['platform']}, host={expected_plat}",
                EXIT_INCOMPATIBLE,
            )
        host_abi = current_python_abi()
        if manifest.get("python_abi") and manifest["python_abi"] != host_abi:
            raise UpdateError(
                f"Python ABI mismatch: patch={manifest['python_abi']}, host={host_abi}",
                EXIT_INCOMPATIBLE,
            )
        min_launcher = int(manifest.get("min_launcher_version") or 1)
        if min_launcher > current_launcher_version and not manifest.get("launcher_blake3"):
            raise UpdateError(
                f"Launcher too old: requires version {min_launcher}, installed {current_launcher_version}.",
                EXIT_INCOMPATIBLE,
            )

        # Base version & runtime_hash compatibility against active release.
        if require_base_match and state.active:
            active_manifest_path = (
                resolve_release_dir(install_dir, state.active) / "manifest.json"
            )
            if active_manifest_path.is_file():
                active_meta = json.loads(active_manifest_path.read_text(encoding="utf-8"))
                base_ver = str(manifest.get("base_version") or "")
                active_ver = str(active_meta.get("version") or state.active)
                patch_kind = str(manifest.get("kind") or "delta")
                if patch_kind != "cumulative" and base_ver and active_ver != base_ver:
                    raise UpdateError(
                        f"Base version mismatch: patch expects {base_ver}, active is {active_ver}.",
                        EXIT_INCOMPATIBLE,
                    )
                patch_rt = str(manifest.get("runtime_hash") or "")
                active_rt = str(active_meta.get("runtime_hash") or "")
                if patch_rt and active_rt and patch_rt != active_rt:
                    raise UpdateError(
                        f"runtime_hash mismatch: patch expects {patch_rt[:16]}..., active is {active_rt[:16]}... "
                        "(base runtime changed; apply a full release or matching delta).",
                        EXIT_INCOMPATIBLE,
                    )
                log.detail(
                    "VERIFY",
                    f"base_version matches {active_ver}; runtime_hash matches {active_rt[:12]}...",
                )

    return VerifiedPatch(
        patch_path=patch_path,
        patch_blake3=patch_hash,
        manifest=manifest,
        key_id=key_id,
        total_uncompressed_bytes=total_uncompressed,
        payload_entries=payload_names,
    )


def _atomic_write_file(dest: Path, data: bytes) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    # Never write through an existing hardlink (would mutate the old release!).
    if dest.exists() or _is_reparse_point(dest):
        _retry_fs(dest.unlink)
    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{dest.name}.", suffix=".tmp", dir=str(dest.parent)
    )
    tmp_path = Path(tmp_name)
    try:
        os.write(fd, data)
        os.close(fd)
        fd = -1
        _retry_fs(lambda: os.replace(tmp_path, dest))
    finally:
        if fd >= 0:
            with contextlib.suppress(OSError):
                os.close(fd)
        if tmp_path.exists():
            with contextlib.suppress(OSError):
                tmp_path.unlink()


def _unlink_matching_pyc(py_path: Path) -> None:
    pycache = py_path.parent / "__pycache__"
    if not pycache.is_dir():
        return
    stem = py_path.stem
    for pyc in pycache.glob(f"{stem}.*.pyc"):
        with contextlib.suppress(OSError):
            _retry_fs(pyc.unlink)


def _link_one(item: tuple[str, str, int]) -> tuple[bool, int]:
    src, dst, size = item
    try:
        _retry_fs(lambda: os.link(src, dst))
        return True, size
    except OSError:
        _retry_fs(lambda: shutil.copy2(src, dst))
        return False, size


def _stage_hardlink_tree(
    src_root: Path, dst_root: Path, logger: UpdateLogger
) -> tuple[int, int, int]:
    """Mirror `src_root` into `dst_root` via parallel NTFS hardlinks (never copies `__pycache__`)."""
    t0 = time.perf_counter()
    if dst_root.exists():
        shutil.rmtree(dst_root)
    dst_root.mkdir(parents=True, exist_ok=True)

    # Single-pass os.scandir stack avoids redundant stat/lstat and mkdir calls per file.
    work: list[tuple[str, str, int]] = []
    stack: list[tuple[str, str]] = [(str(src_root), str(dst_root))]
    src_root_str = str(src_root)
    while stack:
        cur_src, cur_dst = stack.pop()
        if cur_src != src_root_str and _is_reparse_point(Path(cur_src)):
            raise UpdateError(
                f"Refusing to traverse reparse point/symlink inside release: {cur_src}",
                EXIT_SECURITY,
            )
        os.makedirs(cur_dst, exist_ok=True)
        sub_dirs: list[tuple[str, str]] = []
        with os.scandir(cur_src) as it:
            for entry in it:
                name = entry.name
                try:
                    st = entry.stat(follow_symlinks=False)
                except OSError:
                    continue
                if stat.S_ISLNK(st.st_mode) or (
                    getattr(st, "st_file_attributes", 0) & 0x0400
                ):
                    if entry.is_dir(follow_symlinks=False):
                        continue
                    continue
                if stat.S_ISDIR(st.st_mode):
                    if name == "__pycache__":
                        continue
                    sub_dirs.append((entry.path, os.path.join(cur_dst, name)))
                elif stat.S_ISREG(st.st_mode):
                    work.append((entry.path, os.path.join(cur_dst, name), st.st_size))
        for item in reversed(sub_dirs):
            stack.append(item)

    linked = 0
    copied = 0
    total_bytes = 0
    workers = min(32, max(8, (os.cpu_count() or 4) * 4))
    if work:
        with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
            for was_link, size in pool.map(_link_one, work, chunksize=64):
                total_bytes += size
                if was_link:
                    linked += 1
                else:
                    copied += 1

    logger.detail(
        "HARDLINK",
        f"{linked} hardlinked, {copied} copied ({format_bytes(total_bytes)} reused) in {format_duration(time.perf_counter() - t0)}",
    )
    return linked, copied, total_bytes


def _apply_wheel_removals(site_packages: Path, dist_info_names: list[str], logger: UpdateLogger) -> None:
    """Remove old wheel files listed in `.dist-info/RECORD` before overlaying replacement wheels."""
    for di_name in dist_info_names:
        di_dir = site_packages / di_name
        record_file = di_dir / "RECORD"
        if not record_file.is_file():
            continue
        for line in record_file.read_text(encoding="utf-8", errors="ignore").splitlines():
            rel_raw = line.split(",", 1)[0].strip()
            if not rel_raw:
                continue
            try:
                norm = normalize_relative_path(rel_raw)
            except ValueError:
                continue
            target = site_packages / norm
            if target.is_file() or _is_reparse_point(target):
                _unlink_matching_pyc(target)
                with contextlib.suppress(OSError):
                    _retry_fs(target.unlink)
                logger.detail("DELETE", f"wheel old file: {norm}")
        if di_dir.is_dir():
            with contextlib.suppress(OSError):
                shutil.rmtree(di_dir)


def _extract_wheel_immutably(wheel_bytes: bytes, site_packages: Path, logger: UpdateLogger) -> None:
    import io

    with zipfile.ZipFile(io.BytesIO(wheel_bytes), "r") as wzf:
        for info in wzf.infolist():
            if info.is_dir():
                continue
            norm = _validate_zip_entry(info)
            dest = site_packages / norm
            if norm.endswith(".py"):
                _unlink_matching_pyc(dest)
            data = _read_zip_member_limited(wzf, info, 256 * 1024 * 1024)
            _atomic_write_file(dest, data)
            _clear_motw(dest)
    logger.detail("WHEEL", f"extracted wheel safely ({format_bytes(len(wheel_bytes))})")


def _update_staged_release_manifest(
    active_release_dir: Path,
    staged_dir: Path,
    manifest: dict[str, Any],
) -> None:
    """Derive the new full `manifest.json` from base manifest + patch delta (no full re-hash needed)."""
    base_manifest_path = active_release_dir / "manifest.json"
    full: dict[str, Any]
    if base_manifest_path.is_file():
        full = json.loads(base_manifest_path.read_text(encoding="utf-8"))
    else:
        full = {
            "format_version": 1,
            "backend": {},
            "frontend": {},
            "tools": {},
            "plugin_templates": {},
            "migrations": {},
        }

    full["version"] = manifest["target_version"]
    full["base_version"] = manifest.get("target_base_version") or manifest["target_version"]
    full["git_sha"] = manifest.get("git_sha") or "unknown"
    full["build_seq"] = manifest["build_seq"]
    full["runtime_hash"] = manifest.get("target_runtime_hash") or full.get("runtime_hash", "")
    full["schema_version"] = (manifest.get("schema") or {}).get("target_schema_version", full.get("schema_version", 0))
    if manifest.get("launcher_blake3"):
        full["launcher_blake3"] = manifest["launcher_blake3"]

    for layer, entries in (manifest.get("files") or {}).items():
        layer_map = dict(full.get(layer) or {})
        for item in entries:
            norm = normalize_relative_path(str(item["path"]))
            layer_map[norm] = {
                "blake3": item["blake3"],
                "size": int(item["size"]),
            }
        full[layer] = dict(sorted(layer_map.items()))

    prefix_to_layer = {v + "/": k for k, v in _LAYER_DEST_MAP.items()}
    for rem in manifest.get("removed") or []:
        norm_rem = normalize_relative_path(str(rem))
        for prefix, layer in prefix_to_layer.items():
            if norm_rem.startswith(prefix):
                rel = norm_rem[len(prefix) :]
                layer_map = dict(full.get(layer) or {})
                layer_map.pop(rel, None)
                full[layer] = layer_map
                break

    (staged_dir / "manifest.json").write_text(
        json.dumps(full, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    info = {
        "version": full["version"],
        "base_version": full["base_version"],
        "git_sha": full["git_sha"],
        "build_seq": full["build_seq"],
        "runtime_hash": full["runtime_hash"],
        "launcher_version": int(manifest.get("min_launcher_version") or DEFAULT_LAUNCHER_VERSION),
        "schema_version": full["schema_version"],
    }
    (staged_dir / "release-info.json").write_text(
        json.dumps(info, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )


def _backup_and_check_db(data_dir: Path, target_ver: str, logger: UpdateLogger) -> Path | None:
    db_path = data_dir / "tester.sqlite3"
    if not db_path.is_file():
        logger.detail("BACKUP", "no existing tester.sqlite3 found (skipping DB backup)")
        return None
    stamp = datetime.now(UTC).strftime("%Y%m%d-%H%M%S")
    safe_ver = target_ver.replace("+", "-").replace("/", "_")
    snap_path = data_dir / "backups" / f"pre-{safe_ver}-{stamp}.sqlite3"
    t0 = time.perf_counter()
    snapshot_database(db_path, snap_path)
    conn = apsw.Connection(str(snap_path), flags=apsw.SQLITE_OPEN_READONLY)
    try:
        row = conn.execute("PRAGMA quick_check;").fetchone()
        if not row or str(row[0]).lower() != "ok":
            raise UpdateError(
                f"Pre-upgrade database backup failed PRAGMA quick_check: {row}",
                EXIT_PREFLIGHT,
            )
    finally:
        conn.close()
    logger.detail(
        "BACKUP",
        f"{snap_path} ({format_bytes(snap_path.stat().st_size)}, quick_check=ok) in {format_duration(time.perf_counter() - t0)}",
    )
    return snap_path


def _poll_ready(
    ready_url: str,
    *,
    expected_version: str,
    expected_seq: int,
    timeout_s: float,
    logger: UpdateLogger,
) -> bool:
    deadline = time.monotonic() + timeout_s
    attempt = 0
    max_attempts = max(1, int(timeout_s))
    while time.monotonic() < deadline:
        attempt += 1
        try:
            req = urllib.request.Request(ready_url, method="GET")
            with urllib.request.urlopen(req, timeout=3.0) as resp:
                status = resp.status
                body = json.loads(resp.read().decode("utf-8"))
                got_ver = str(body.get("version") or "")
                got_seq = int(body.get("build_seq") or 0)
                if (
                    status == 200
                    and body.get("status") == "ready"
                    and got_ver == expected_version
                    and (expected_seq <= 0 or got_seq == expected_seq)
                ):
                    logger.detail(
                        "POLL",
                        f"{attempt}/{max_attempts}: HTTP 200 ready version={got_ver} seq={got_seq} (MATCH)",
                    )
                    return True
                logger.detail(
                    "POLL",
                    f"{attempt}/{max_attempts}: HTTP {status} version={got_ver} seq={got_seq} (waiting for {expected_version} seq={expected_seq})",
                )
        except urllib.error.HTTPError as exc:
            logger.detail("POLL", f"{attempt}/{max_attempts}: HTTP {exc.code} (starting)")
        except Exception:
            logger.detail("POLL", f"{attempt}/{max_attempts}: connection refused (starting)")
        time.sleep(1.0)
    return False


def _replace_launcher(
    install_dir: Path, launcher_bytes: bytes, old_version: str, logger: UpdateLogger
) -> None:
    safe_old = (old_version or "prev").replace("+", "-").replace("/", "_")
    targets = ["tester.exe"]
    if (install_dir / "harsha.exe").is_file():
        targets.append("harsha.exe")
    for name in targets:
        exe_path = install_dir / name
        if exe_path.is_file():
            old_backup = install_dir / f"{name}.{safe_old}.old"
            if old_backup.exists():
                with contextlib.suppress(OSError):
                    old_backup.unlink()
            _retry_fs(lambda p=exe_path, b=old_backup: os.replace(p, b))
        _atomic_write_file(exe_path, launcher_bytes)
        _clear_motw(exe_path)
        logger.detail(
            "REPLACE",
            f"{name} updated (old renamed to {name}.{safe_old}.old)",
        )


def _prune_old_releases(
    install_dir: Path, state: ReleaseState, keep: int, logger: UpdateLogger
) -> None:
    releases_root = install_dir / "releases"
    if not releases_root.is_dir():
        return
    protected = {
        r for r in (state.active, state.previous, state.last_known_good) if r
    }
    candidates: list[tuple[float, Path]] = []
    for entry in releases_root.iterdir():
        if not entry.is_dir() or entry.name.startswith(".staging-"):
            continue
        if _is_reparse_point(entry):
            logger.warn(f"Skipping reparse point during GC: {entry}")
            continue
        candidates.append((entry.stat().st_mtime, entry))
    candidates.sort(key=lambda item: item[0], reverse=True)
    removed = 0
    for idx, (_, path) in enumerate(candidates):
        if idx < keep or path.name in protected:
            continue
        shutil.rmtree(path, ignore_errors=True)
        logger.detail("GC", f"removed old release {path.name}")
        removed += 1
    if removed == 0:
        logger.detail("GC", f"nothing pruned (keep={keep}, total={len(candidates)})")


def _resolve_ready_url(data_dir: Path, override: str | None) -> str:
    if override:
        return override
    cfg = data_dir / "tester.toml"
    settings = load_settings(cfg) if cfg.is_file() else load_settings()
    return internal_api_url(settings).rstrip("/") + "/api/ready"


def _run_preflight_import(staged_dir: Path, logger: UpdateLogger) -> None:
    py_exe = staged_dir / "app" / "runtime" / "python.exe"
    if not py_exe.is_file():
        py_exe = Path(sys.executable)
    t0 = time.perf_counter()
    env = dict(os.environ)
    env["TESTER_STATIC_DIR"] = str(staged_dir / "app" / "dist")
    env["TESTER_RELEASE_INFO_FILE"] = str(staged_dir / "release-info.json")
    res = subprocess.run(
        [str(py_exe), "-c", "import server.app"],
        capture_output=True,
        text=True,
        timeout=30,
        env=env,
        check=False,
    )
    if res.returncode != 0:
        raise UpdateError(
            f"Preflight import check failed (exit {res.returncode}): {res.stderr.strip()}",
            EXIT_PREFLIGHT,
        )
    logger.detail(
        "CHECK",
        f"import server.app -> exit 0 ({format_duration(time.perf_counter() - t0)})",
    )


def _run_post_switch_smoke_checks(
    ready_url: str,
    data_dir: Path,
    *,
    expected_version: str,
    expected_seq: int,
    expected_schema_version: int,
    logger: UpdateLogger,
) -> bool:
    """Verify live `GET /` serves HTML and `schema_migrations` reached target schema version."""
    base_url = (
        ready_url[: -len("/api/ready")]
        if ready_url.endswith("/api/ready")
        else ready_url.rstrip("/")
    )
    http_checks = check_live_http_smoke(
        base_url,
        expected_version=expected_version,
        expected_seq=expected_seq,
    )
    ok = True
    for chk in http_checks:
        tag = "SMOKE" if chk.status == "ok" else "FAIL"
        logger.detail(tag, f"{chk.name}: {chk.message}")
        if chk.status == "error":
            logger.error(f"Smoke check failed ({chk.name}): {chk.message}")
            ok = False

    db_path = data_dir / "tester.sqlite3"
    if expected_schema_version > 0 and db_path.is_file():
        conn = apsw.Connection(str(db_path), flags=apsw.SQLITE_OPEN_READONLY)
        try:
            has_mig = conn.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='schema_migrations'"
            ).fetchone()
            row = (
                conn.execute(
                    "SELECT COALESCE(MAX(version), 0) FROM schema_migrations"
                ).fetchone()
                if has_mig
                else None
            )
            db_schema = int(row[0]) if row else 0
            if db_schema < expected_schema_version:
                logger.error(
                    f"Smoke check failed (schema_version): DB at {db_schema}, expected >= {expected_schema_version}"
                )
                ok = False
            else:
                logger.detail(
                    "SMOKE",
                    f"schema_version: DB={db_schema} (expected >= {expected_schema_version})",
                )
        finally:
            conn.close()
    return ok


def apply_patch(
    patch_path: Path,
    install_dir: Path,
    *,
    data_dir: Path | None = None,
    trust_bundle_path: Path | None = None,
    service_mode: ServiceMode | None = None,
    service_name: str | None = None,
    ready_url: str | None = None,
    ready_timeout_s: float = 30.0,
    keep_releases: int = 3,
    allow_downgrade: bool = False,
    allow_seq_jump: bool = False,
    full_verify: bool = False,
    skip_preflight_import: bool = False,
    skip_db_backup: bool = False,
    verbose: bool = False,
    log_file: Path | None = None,
) -> int:
    """Apply a verified `.tpatch` bundle with parallel hardlink staging, backup, and rollback."""
    t_start = time.perf_counter()
    resolved_install = install_dir.resolve()
    mode, resolved_service_name, resolved_data = resolve_service_config(
        resolved_install,
        data_dir=data_dir,
        service_mode=service_mode,
        service_name=service_name,
    )
    log_path = log_file or default_log_file(resolved_install, "apply")

    lock = SupervisorLock(resolved_install / "update.lock")
    if not lock.acquire():
        with UpdateLogger(verbose=verbose, log_file=log_path) as logger:
            logger.error("Another update operation holds update.lock.")
        return EXIT_PREFLIGHT

    target_ver = ""
    target_seq = 0
    patch_hash = ""
    key_id = ""
    backup_path: Path | None = None
    staged_dir: Path | None = None
    service_stopped = False
    state_swapped = False
    launcher_replaced = False
    old_launcher_version = ""
    prev_state_snapshot: ReleaseState | None = None
    controller: ServiceController | None = None

    try:
        with UpdateLogger(verbose=verbose, log_file=log_path) as logger:
            state = load_release_state(resolved_install)
            resolved_ready_url = _resolve_ready_url(resolved_data, ready_url)
            logger.info(
                f"InstallDir: {resolved_install} | DataDir: {resolved_data} | "
                f"ServiceMode: {mode} ({resolved_service_name or 'none'})"
            )
            logger.info(
                f"Active: {state.active or '(legacy flat app/)'} (seq={state.highest_seen_seq}) | ReadyURL: {resolved_ready_url}"
            )
            logger.info(f"Log file: {log_path}")

            logger.step(1, 6, "Verifying patch metadata & signature...")
            verified = verify_patch(
                patch_path,
                resolved_install,
                trust_bundle_path=trust_bundle_path,
                allow_downgrade=allow_downgrade,
                allow_seq_jump=allow_seq_jump,
                logger=logger,
            )
            manifest = verified.manifest
            patch_hash = verified.patch_blake3
            key_id = verified.key_id
            target_ver = str(manifest["target_version"])
            target_seq = int(manifest["build_seq"])
            schema_info = manifest.get("schema") or {}
            db_rollback_safe = bool(schema_info.get("db_rollback_safe", True))

            disk = shutil.disk_usage(resolved_install)
            est_needed = max(4 * 1024 * 1024, verified.total_uncompressed_bytes * 2)
            if disk.free < est_needed:
                raise UpdateError(
                    f"Insufficient free disk space: {format_bytes(disk.free)} free, need >= {format_bytes(est_needed)}.",
                    EXIT_PREFLIGHT,
                )
            logger.detail(
                "VERIFY",
                f"same-volume staging ok; disk free: {format_bytes(disk.free)} (estimated extra needed: {format_bytes(est_needed)})",
            )

            # Determine source tree to hardlink from.
            if state.active:
                active_dir = resolve_release_dir(resolved_install, state.active)
                active_app = active_dir / "app"
            else:
                active_dir = resolved_install
                active_app = resolved_install / "app"
            if not active_app.is_dir():
                raise UpdateError(
                    f"Active application directory not found: {active_app}",
                    EXIT_PREFLIGHT,
                )

            releases_root = resolved_install / "releases"
            releases_root.mkdir(parents=True, exist_ok=True)
            safe_target_name = target_ver.replace("/", "_").replace("\\", "_")
            staged_dir = releases_root / f".staging-{safe_target_name}"
            final_dir = resolve_release_dir(resolved_install, safe_target_name)
            if final_dir.exists():
                raise UpdateError(
                    f"Target release directory already exists: {final_dir}",
                    EXIT_INCOMPATIBLE,
                )

            logger.step(2, 6, f"Staging {staged_dir.name} via parallel hardlinks...")
            _stage_hardlink_tree(active_app, staged_dir / "app", logger)

            logger.step(3, 6, "Applying delta files & verifying BLAKE3 hashes...")
            changed_py_files: list[Path] = []
            unblocked_count = 0
            with zipfile.ZipFile(patch_path, "r") as zf:
                for layer, entries in (manifest.get("files") or {}).items():
                    dest_base = staged_dir / _LAYER_DEST_MAP[layer]
                    for item in entries:
                        norm = normalize_relative_path(str(item["path"]))
                        arcname = f"{layer}/{norm}"
                        data = _read_zip_member_limited(
                            zf, zf.getinfo(arcname), 256 * 1024 * 1024
                        )
                        actual_hash = blake3_bytes(data)
                        if actual_hash != item["blake3"]:
                            raise UpdateError(
                                f"BLAKE3 hash mismatch for {arcname}: expected {item['blake3']}, got {actual_hash}",
                                EXIT_SECURITY,
                            )
                        dest = dest_base / norm
                        if dest.suffix.lower() == ".py":
                            _unlink_matching_pyc(dest)
                            changed_py_files.append(dest)
                        _atomic_write_file(dest, data)
                        if _clear_motw(dest):
                            unblocked_count += 1
                        logger.detail(
                            str(item.get("op", "replace")).upper(),
                            f"{_LAYER_DEST_MAP[layer]}/{norm} ({format_bytes(len(data))}, {actual_hash[:10]}... verified)",
                        )

                wheel_removals = list(manifest.get("wheel_removals") or [])
                if wheel_removals:
                    _apply_wheel_removals(
                        staged_dir / "app" / "runtime" / "Lib" / "site-packages",
                        wheel_removals,
                        logger,
                    )
                for whl in manifest.get("wheels") or []:
                    norm_whl = normalize_relative_path(str(whl["path"]))
                    arc_whl = f"wheels/{norm_whl}"
                    whl_bytes = _read_zip_member_limited(
                        zf, zf.getinfo(arc_whl), 256 * 1024 * 1024
                    )
                    if whl.get("blake3") and blake3_bytes(whl_bytes) != whl["blake3"]:
                        raise UpdateError(
                            f"Wheel BLAKE3 mismatch: {arc_whl}", EXIT_SECURITY
                        )
                    _extract_wheel_immutably(
                        whl_bytes,
                        staged_dir / "app" / "runtime" / "Lib" / "site-packages",
                        logger,
                    )

                launcher_bytes: bytes | None = None
                if manifest.get("launcher_blake3"):
                    raw_launcher = _read_zip_member_limited(
                        zf, zf.getinfo("launcher/tester.exe"), 64 * 1024 * 1024
                    )
                    if blake3_bytes(raw_launcher) != manifest["launcher_blake3"]:
                        raise UpdateError(
                            "Launcher BLAKE3 verification failed.", EXIT_SECURITY
                        )
                    launcher_bytes = raw_launcher

            for rem in manifest.get("removed") or []:
                norm_rem = validate_removed_path(str(rem))
                target_rem = staged_dir / norm_rem
                if target_rem.is_file() or _is_reparse_point(target_rem):
                    if target_rem.suffix.lower() == ".py":
                        _unlink_matching_pyc(target_rem)
                    _retry_fs(target_rem.unlink)
                    logger.detail("DELETE", norm_rem)

            if changed_py_files:
                py_exe = staged_dir / "app" / "runtime" / "python.exe"
                if not py_exe.is_file():
                    py_exe = Path(sys.executable)
                t_comp = time.perf_counter()
                subprocess.run(
                    [str(py_exe), "-m", "compileall", "-q"]
                    + [str(p) for p in changed_py_files],
                    capture_output=True,
                    check=False,
                )
                logger.detail(
                    "COMPILE",
                    f"compiled {len(changed_py_files)} changed .py file(s) in {format_duration(time.perf_counter() - t_comp)}",
                )

            if os.name == "nt":
                logger.detail(
                    "UNBLOCK",
                    f"cleared Zone.Identifier on {unblocked_count} extracted file(s)",
                )

            _update_staged_release_manifest(active_dir, staged_dir, manifest)

            # Fast integrity guard: verify every /assets/* referenced by index.html
            # exists in the staged release before stopping or swapping the service.
            staged_dist = staged_dir / "app" / "dist"
            if staged_dist.is_dir():
                ref_count, missing_assets = verify_frontend_asset_refs(staged_dist)
                if missing_assets:
                    preview = ", ".join(missing_assets[:5])
                    extra = (
                        f" (+{len(missing_assets) - 5} more)"
                        if len(missing_assets) > 5
                        else ""
                    )
                    raise UpdateError(
                        f"Staged frontend is missing {len(missing_assets)}/{ref_count} "
                        f"asset(s) referenced by index.html: {preview}{extra}. "
                        "Apply a --cumulative patch to repair a drifted install.",
                        EXIT_PREFLIGHT,
                    )
                logger.detail(
                    "VERIFY",
                    f"frontend index.html refs OK ({ref_count}/{ref_count} assets present)",
                )

            if full_verify:
                t_fv = time.perf_counter()
                staged_manifest = json.loads(
                    (staged_dir / "manifest.json").read_text(encoding="utf-8")
                )
                missing, mismatched, stray_pth = verify_release_tree_hashes(
                    staged_dir, staged_manifest
                )
                if missing or mismatched or stray_pth:
                    raise UpdateError(
                        "Full-verify failed on staged release: "
                        f"missing={len(missing)} {missing[:3]}, "
                        f"mismatched={len(mismatched)} {mismatched[:3]}, "
                        f"stray_pth={len(stray_pth)} {stray_pth[:3]}",
                        EXIT_SECURITY,
                    )
                logger.detail(
                    "VERIFY",
                    f"full-verify passed across all staged files in {format_duration(time.perf_counter() - t_fv)}",
                )

            logger.step(4, 6, "Preflight check & online APSW SQLite backup...")
            if not skip_db_backup:
                backup_path = _backup_and_check_db(resolved_data, target_ver, logger)
            if not skip_preflight_import:
                _run_preflight_import(staged_dir, logger)

            logger.step(5, 6, "Switching active release...")
            controller = ServiceController(
                mode=mode,
                install_dir=resolved_install,
                data_dir=resolved_data,
                ready_url=resolved_ready_url,
                service_name=resolved_service_name,
            )
            prev_active = state.active
            prev_lkg = state.last_known_good or state.active
            prev_state_snapshot = ReleaseState(
                active=state.active,
                previous=state.previous,
                last_known_good=state.last_known_good,
                pending=state.pending,
                boot_attempts=state.boot_attempts,
                max_boot_attempts=state.max_boot_attempts,
                highest_seen_seq=state.highest_seen_seq,
                last_update_result=state.last_update_result,
            )
            controller.stop(logger)
            service_stopped = True

            if launcher_bytes is not None:
                old_launcher_version = prev_active
                _replace_launcher(
                    resolved_install, launcher_bytes, prev_active, logger
                )
                launcher_replaced = True

            _retry_fs(lambda: os.replace(staged_dir, final_dir))
            logger.detail("RENAME", f"{staged_dir.name} -> {final_dir.name}")

            state.previous = prev_active
            state.active = safe_target_name
            state.pending = safe_target_name
            state.boot_attempts = 0
            state.last_update_result = "pending"
            save_release_state(resolved_install, state)
            state_swapped = True
            logger.detail(
                "SWAP",
                f"release-state.json: pending={safe_target_name} (previous={prev_active or 'flat'}, seq={target_seq})",
            )

            controller.start(logger)

            logger.step(6, 6, f"Waiting for /api/ready (timeout {int(ready_timeout_s)}s)...")
            if mode == "none":
                logger.info(
                    "service-mode=none: skipping live /api/ready poll; promote manually or start the server."
                )
                ready_ok = True
            else:
                ready_ok = _poll_ready(
                    resolved_ready_url,
                    expected_version=target_ver,
                    expected_seq=target_seq,
                    timeout_s=ready_timeout_s,
                    logger=logger,
                )
                if ready_ok:
                    expected_schema = int(
                        (manifest.get("schema") or {}).get("target_schema_version") or 0
                    )
                    ready_ok = _run_post_switch_smoke_checks(
                        resolved_ready_url,
                        resolved_data,
                        expected_version=target_ver,
                        expected_seq=target_seq,
                        expected_schema_version=expected_schema,
                        logger=logger,
                    )

            if ready_ok:
                state.pending = None
                state.boot_attempts = 0
                state.last_known_good = safe_target_name
                state.highest_seen_seq = max(state.highest_seen_seq, target_seq)
                state.last_update_result = "ok"
                save_release_state(resolved_install, state)
                _prune_old_releases(resolved_install, state, keep_releases, logger)
                append_audit_entry(
                    resolved_install,
                    {
                        "action": "apply",
                        "outcome": "ok",
                        "exit_code": EXIT_OK,
                        "from_version": prev_active,
                        "to_version": target_ver,
                        "build_seq": target_seq,
                        "patch_blake3": patch_hash,
                        "key_id": key_id,
                        "allow_downgrade": allow_downgrade,
                        "allow_seq_jump": allow_seq_jump,
                    },
                )
                logger.ok(
                    f"Updated {prev_active or 'flat'} -> {target_ver} in {format_duration(time.perf_counter() - t_start)}"
                )
                return EXIT_OK

            # Readiness failed -> rollback decision depends on db_rollback_safe.
            if not db_rollback_safe:
                logger.error(
                    f"New release {target_ver} failed readiness AND contains non-rollback-safe migrations."
                )
                logger.error(
                    f"Automatic DB overwrite blocked. Backup snapshot: {backup_path or '(none)'}"
                )
                append_audit_entry(
                    resolved_install,
                    {
                        "action": "apply",
                        "outcome": "critical_unsafe_rollback",
                        "exit_code": EXIT_CRITICAL,
                        "from_version": prev_active,
                        "to_version": target_ver,
                        "build_seq": target_seq,
                        "patch_blake3": patch_hash,
                        "backup_path": str(backup_path) if backup_path else "",
                    },
                )
                return EXIT_CRITICAL

            logger.warn(
                f"Readiness failed for {target_ver}; rolling back to {prev_lkg or 'flat'}..."
            )
            try:
                controller.stop(logger)
                state.active = prev_lkg
                state.pending = None
                state.boot_attempts = 0
                state.last_update_result = "rolled_back"
                save_release_state(resolved_install, state)
                controller.start(logger)
                append_audit_entry(
                    resolved_install,
                    {
                        "action": "apply",
                        "outcome": "rolled_back",
                        "exit_code": EXIT_ROLLED_BACK,
                        "from_version": prev_active,
                        "to_version": target_ver,
                        "restored_version": prev_lkg,
                        "build_seq": target_seq,
                        "patch_blake3": patch_hash,
                    },
                )
                logger.warn(
                    f"Auto-rollback to {prev_lkg or 'flat'} completed. Inspect log: {log_path}"
                )
                return EXIT_ROLLED_BACK
            except Exception as rb_exc:
                logger.error(
                    f"CRITICAL: Auto-rollback also failed ({rb_exc}). Backup: {backup_path or '(none)'}"
                )
                append_audit_entry(
                    resolved_install,
                    {
                        "action": "apply",
                        "outcome": "critical_rollback_failed",
                        "exit_code": EXIT_CRITICAL,
                        "error": str(rb_exc),
                        "backup_path": str(backup_path) if backup_path else "",
                    },
                )
                return EXIT_CRITICAL

    except UpdateError as exc:
        with UpdateLogger(verbose=verbose, log_file=log_path) as logger:
            logger.error(f"{exc.message} (exit {exc.exit_code})")
        append_audit_entry(
            resolved_install,
            {
                "action": "apply",
                "outcome": "error",
                "exit_code": exc.exit_code,
                "error": exc.message,
                "to_version": target_ver,
                "build_seq": target_seq,
                "patch_blake3": patch_hash,
            },
        )
        # Clean up any leftover staging directory on pre-switch error.
        if staged_dir is not None and staged_dir.is_dir():
            shutil.rmtree(staged_dir, ignore_errors=True)
        elif target_ver:
            leftover = (
                resolved_install
                / "releases"
                / f".staging-{target_ver.replace('/', '_').replace('\\', '_')}"
            )
            if leftover.is_dir():
                shutil.rmtree(leftover, ignore_errors=True)
        return exc.exit_code
    except Exception as exc:
        with UpdateLogger(verbose=verbose, log_file=log_path) as logger:
            logger.error(f"Unexpected error during update: {exc}")
            # Fail-safe rollback: if we already swapped state or stopped the service,
            # restore the previous release state, launcher binary, and restart safely.
            if state_swapped and prev_state_snapshot is not None:
                try:
                    prev_state_snapshot.pending = None
                    prev_state_snapshot.boot_attempts = 0
                    prev_state_snapshot.last_update_result = "rolled_back"
                    save_release_state(resolved_install, prev_state_snapshot)
                    logger.warn(
                        f"Restored release-state.json to {prev_state_snapshot.active or 'flat'}."
                    )
                except Exception as st_exc:
                    logger.error(f"Could not restore release-state.json: {st_exc}")
            if launcher_replaced:
                safe_old = (old_launcher_version or "prev").replace("+", "-").replace("/", "_")
                for exe_name in ("tester.exe", "harsha.exe"):
                    bak = resolved_install / f"{exe_name}.{safe_old}.old"
                    if bak.is_file():
                        with contextlib.suppress(OSError):
                            _retry_fs(lambda b=bak, dst=resolved_install / exe_name: os.replace(b, dst))
                            logger.warn(f"Restored {exe_name} from {bak.name}.")
            if service_stopped and controller is not None:
                with contextlib.suppress(Exception):
                    controller.start(logger)
                    logger.warn("Restarted previous service after failed update.")
        if staged_dir is not None and staged_dir.is_dir():
            shutil.rmtree(staged_dir, ignore_errors=True)
        append_audit_entry(
            resolved_install,
            {
                "action": "apply",
                "outcome": "rolled_back" if state_swapped else "error",
                "exit_code": EXIT_ROLLED_BACK if state_swapped else EXIT_CRITICAL,
                "error": str(exc),
                "to_version": target_ver,
                "build_seq": target_seq,
                "patch_blake3": patch_hash,
            },
        )
        return EXIT_ROLLED_BACK if state_swapped else EXIT_CRITICAL
    finally:
        lock.release()


def rollback_release(
    install_dir: Path,
    *,
    data_dir: Path | None = None,
    restore_db_path: Path | None = None,
    service_mode: ServiceMode | None = None,
    service_name: str | None = None,
    ready_url: str | None = None,
    ready_timeout_s: float = 30.0,
    verbose: bool = False,
    log_file: Path | None = None,
) -> int:
    """Atomically roll back `release-state.json` to `previous` (optionally restoring a DB snapshot)."""
    resolved_install = install_dir.resolve()
    mode, resolved_service_name, resolved_data = resolve_service_config(
        resolved_install,
        data_dir=data_dir,
        service_mode=service_mode,
        service_name=service_name,
    )
    log_path = log_file or default_log_file(resolved_install, "rollback")

    lock = SupervisorLock(resolved_install / "update.lock")
    if not lock.acquire():
        with UpdateLogger(verbose=verbose, log_file=log_path) as logger:
            logger.error("Another update operation holds update.lock.")
        return EXIT_PREFLIGHT

    try:
        with UpdateLogger(verbose=verbose, log_file=log_path) as logger:
            state = load_release_state(resolved_install)
            old_active = state.active
            # Support rolling back from the first patch to the original flat <install>/app layout.
            flat_fallback = (
                not state.previous
                and bool(old_active)
                and (resolved_install / "app").is_dir()
            )
            if not state.previous and not flat_fallback:
                releases_dir = resolved_install / "releases"
                existing = (
                    sorted(p.name for p in releases_dir.iterdir() if p.is_dir() and not p.name.startswith("."))
                    if releases_dir.is_dir()
                    else []
                )
                logger.error(
                    f"No previous release recorded in release-state.json "
                    f"(active={old_active or 'flat'}, releases={existing or 'none'})."
                )
                return EXIT_INCOMPATIBLE
            target_prev = state.previous if not flat_fallback else ""
            target_dir = (
                resolved_install
                if flat_fallback
                else resolve_release_dir(resolved_install, target_prev)
            )
            if not (target_dir / "app").is_dir():
                logger.error(
                    f"Previous release directory missing: {target_dir / 'app'}"
                )
                return EXIT_INCOMPATIBLE

            # Validate --restore-db BEFORE stopping the live service!
            if restore_db_path is not None and not restore_db_path.is_file():
                logger.error(f"DB snapshot not found: {restore_db_path}")
                return EXIT_BAD_INPUT

            resolved_ready_url = _resolve_ready_url(resolved_data, ready_url)
            controller = ServiceController(
                mode=mode,
                install_dir=resolved_install,
                data_dir=resolved_data,
                ready_url=resolved_ready_url,
                service_name=resolved_service_name,
            )

            prev_snapshot = ReleaseState(
                active=state.active,
                previous=state.previous,
                last_known_good=state.last_known_good,
                pending=state.pending,
                boot_attempts=state.boot_attempts,
                max_boot_attempts=state.max_boot_attempts,
                highest_seen_seq=state.highest_seen_seq,
                last_update_result=state.last_update_result,
            )
            controller.stop(logger)

            try:
                if restore_db_path is not None:
                    db_path = resolved_data / "tester.sqlite3"
                    _retry_fs(lambda: shutil.copy2(restore_db_path, db_path))
                    for suffix in ("-wal", "-shm"):
                        sidecar = Path(str(db_path) + suffix)
                        if sidecar.exists():
                            with contextlib.suppress(OSError):
                                sidecar.unlink()
                    logger.detail("RESTORE", f"restored DB from {restore_db_path}")

                state.active = target_prev
                state.previous = old_active
                state.pending = None
                state.boot_attempts = 0
                state.last_known_good = target_prev
                state.last_update_result = "manual_rollback"
                save_release_state(resolved_install, state)
                logger.detail(
                    "SWAP",
                    f"release-state.json: {old_active or 'flat'} -> {target_prev or 'flat'}",
                )

                controller.start(logger)
            except Exception as exc:
                logger.error(f"Rollback failed mid-switch ({exc}); restoring prior state.")
                with contextlib.suppress(Exception):
                    save_release_state(resolved_install, prev_snapshot)
                with contextlib.suppress(Exception):
                    controller.start(logger)
                return EXIT_CRITICAL

            if mode != "none":
                prev_manifest_path = target_dir / "manifest.json"
                expected_ver = target_prev
                expected_seq = 0
                if prev_manifest_path.is_file():
                    pm = json.loads(prev_manifest_path.read_text(encoding="utf-8-sig"))
                    expected_ver = str(pm.get("version") or target_prev)
                    expected_seq = int(pm.get("build_seq") or 0)
                if not _poll_ready(
                    resolved_ready_url,
                    expected_version=expected_ver,
                    expected_seq=expected_seq,
                    timeout_s=ready_timeout_s,
                    logger=logger,
                ):
                    logger.error(
                        f"Rollback target {target_prev or 'flat'} failed readiness check."
                    )
                    return EXIT_CRITICAL

            append_audit_entry(
                resolved_install,
                {
                    "action": "rollback",
                    "outcome": "ok",
                    "exit_code": EXIT_OK,
                    "from_version": old_active,
                    "to_version": target_prev,
                    "restored_db": str(restore_db_path) if restore_db_path else "",
                },
            )
            logger.ok(f"Rolled back {old_active} -> {target_prev}")
            return EXIT_OK
    finally:
        lock.release()


def get_update_status(install_dir: Path, *, verbose: bool = False) -> dict[str, Any]:
    resolved_install = install_dir.resolve()
    state = load_release_state(resolved_install)
    releases_root = resolved_install / "releases"
    installed: list[str] = []
    if releases_root.is_dir():
        installed = sorted(
            d.name
            for d in releases_root.iterdir()
            if d.is_dir() and not d.name.startswith(".staging-")
        )
    status: dict[str, Any] = {
        "install_dir": str(resolved_install),
        "state": state.to_dict(),
        "installed_releases": installed,
        "audit": read_audit_entries(resolved_install, limit=10 if verbose else 5),
    }
    return status
