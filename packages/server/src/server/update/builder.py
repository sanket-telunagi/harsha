"""Deterministic release manifest & signed `.tpatch` delta/cumulative bundle builder."""

from __future__ import annotations

import concurrent.futures
import json
import os
import sys
import zipfile
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from server import __version__
from server.format import format_bytes
from server.update import EXIT_BAD_INPUT, EXIT_INCOMPATIBLE, EXIT_PREFLIGHT, UpdateError
from server.update.logging_utils import UpdateLogger
from server.update.manifest import (
    MANIFEST_FORMAT_VERSION,
    ReleaseManifest,
    blake3_file,
    compute_runtime_hash,
    current_python_abi,
    extract_html_asset_refs,
    max_schema_version,
    normalize_relative_path,
    scan_migrations,
    scan_tree_blake3,
    validate_removed_path,
    verify_frontend_asset_refs,
)
from server.update.signing import (
    DEFAULT_OFFLINE_EXPIRY_DAYS,
    sign_manifest_bytes,
)
from server.version import (
    DEFAULT_LAUNCHER_VERSION,
    compute_release_version,
    get_git_commit_count,
    get_git_sha,
)

_PRECOMPRESSED_SUFFIXES: frozenset[str] = frozenset(
    {
        ".png",
        ".jpg",
        ".jpeg",
        ".webp",
        ".gif",
        ".zip",
        ".whl",
        ".gz",
        ".xz",
        ".bz2",
        ".zst",
        ".woff",
        ".woff2",
        ".mp4",
        ".webm",
        ".br",
        ".wasm",
    }
)

_DETERMINISTIC_ZIP_TIME = (2026, 1, 1, 0, 0, 0)


@dataclass(frozen=True)
class PatchBuildResult:
    patch_path: Path
    manifest: dict[str, Any]
    patch_size_bytes: int
    added_count: int
    replaced_count: int
    removed_count: int
    skipped_count: int


def _detect_platform_tag() -> str:
    if sys.platform == "win32":
        return "windows-x86_64"
    if sys.platform == "darwin":
        return "macos-arm64"
    return "linux-x86_64"


def _write_deterministic_entry(
    zf: zipfile.ZipFile, arcname: str, data: bytes
) -> None:
    norm = normalize_relative_path(arcname)
    suf = Path(norm).suffix.lower()
    compress_type = (
        zipfile.ZIP_STORED if suf in _PRECOMPRESSED_SUFFIXES else zipfile.ZIP_DEFLATED
    )
    info = zipfile.ZipInfo(filename=norm, date_time=_DETERMINISTIC_ZIP_TIME)
    info.compress_type = compress_type
    info.external_attr = 0o100644 << 16
    if compress_type == zipfile.ZIP_DEFLATED:
        zf.writestr(info, data, compress_type=compress_type, compresslevel=1)
    else:
        zf.writestr(info, data, compress_type=compress_type)


def build_release_manifest(
    release_dir: Path,
    *,
    repo_root: Path,
    base_version: str = __version__,
    git_sha: str | None = None,
    build_seq: int | None = None,
    runtime_hash: str | None = None,
    launcher_version: int = DEFAULT_LAUNCHER_VERSION,
    direct_source: bool = False,
) -> ReleaseManifest:
    """Scan a built target directory (`app/dist`, `app/runtime/Lib/site-packages/server`, etc.) into a `ReleaseManifest`.

    When `direct_source=True`, reads `packages/server/src/server`, `web/app/dist`, `tools`,
    `plugin-templates`, and `packages/server/bin/tester.exe` directly from the workspace without
    copying the ~389 MB Python runtime into `release_dir`.
    """
    sha = git_sha or get_git_sha(repo_root)
    seq = build_seq if build_seq is not None else get_git_commit_count(repo_root)
    ver = compute_release_version(base_version, sha, repo_root=repo_root)
    rt_hash = runtime_hash or compute_runtime_hash(repo_root)

    if direct_source:
        server_pkg = repo_root / "packages" / "server" / "src" / "server"
        frontend_dir = repo_root / "web" / "app" / "dist"
        tools_dir = repo_root / "tools"
        templates_dir = repo_root / "plugin-templates"
        launcher_exe = repo_root / "packages" / "server" / "bin" / "tester.exe"
    else:
        app_dir = release_dir / "app"
        server_pkg = app_dir / "runtime" / "Lib" / "site-packages" / "server"
        if not server_pkg.is_dir():
            # Linux / wheel-mode fallback directly from source tree
            server_pkg = repo_root / "packages" / "server" / "src" / "server"
        frontend_dir = app_dir / "dist"
        tools_dir = app_dir / "tools"
        templates_dir = app_dir / "plugin-templates"
        launcher_exe = release_dir / "tester.exe"

    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        f_backend = pool.submit(scan_tree_blake3, server_pkg)
        f_frontend = pool.submit(scan_tree_blake3, frontend_dir)
        f_tools = pool.submit(scan_tree_blake3, tools_dir) if tools_dir.is_dir() else None
        f_templates = (
            pool.submit(scan_tree_blake3, templates_dir)
            if templates_dir.is_dir()
            else None
        )
        migrations_dir = server_pkg / "database" / "migrations"
        f_migrations = pool.submit(scan_migrations, migrations_dir)
        f_launcher = (
            pool.submit(blake3_file, launcher_exe)
            if launcher_exe.is_file()
            else None
        )

        backend_inv = {f"server/{k}": v for k, v in f_backend.result().items()}
        frontend_inv = f_frontend.result()
        tools_inv = f_tools.result() if f_tools is not None else {}
        templates_inv = f_templates.result() if f_templates is not None else {}
        migrations = f_migrations.result()
        launcher_hash = f_launcher.result() if f_launcher is not None else ""

    return ReleaseManifest(
        format_version=MANIFEST_FORMAT_VERSION,
        version=ver,
        base_version=base_version,
        git_sha=sha,
        build_seq=seq,
        created_at=datetime.now(UTC).isoformat().replace("+00:00", "Z"),
        platform=_detect_platform_tag(),
        python_abi=current_python_abi(),
        runtime_hash=rt_hash,
        launcher_version=launcher_version,
        launcher_blake3=launcher_hash,
        schema_version=max_schema_version(migrations),
        migrations=migrations,
        backend=backend_inv,
        frontend=frontend_inv,
        tools=tools_inv,
        plugin_templates=templates_inv,
    )


def write_release_info(release_dir: Path, manifest: ReleaseManifest) -> Path:
    """Write compact `release-info.json` next to `app/` so `/api/health` and `/api/ready` report exact identity."""
    info_path = release_dir / "release-info.json"
    info = {
        "version": manifest.version,
        "base_version": manifest.base_version,
        "git_sha": manifest.git_sha,
        "build_seq": manifest.build_seq,
        "runtime_hash": manifest.runtime_hash,
        "launcher_version": manifest.launcher_version,
        "schema_version": manifest.schema_version,
    }
    info_path.write_text(
        json.dumps(info, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    return info_path


def _diff_layer(
    base_inv: dict[str, dict[str, Any]],
    target_inv: dict[str, dict[str, Any]],
    *,
    cumulative: bool,
    skip_wasm_on_cumulative: bool = False,
) -> tuple[list[tuple[str, str, dict[str, Any]]], list[str], int]:
    """Return `(changed [(rel, op, meta)], removed [rel], skipped_count)`."""
    changed: list[tuple[str, str, dict[str, Any]]] = []
    removed: list[str] = []
    skipped = 0

    for rel, meta in sorted(target_inv.items()):
        old = base_inv.get(rel)
        if old is None:
            changed.append((rel, "add", meta))
        elif old.get("blake3") != meta.get("blake3") or cumulative and not (
            skip_wasm_on_cumulative and rel.lower().endswith(".wasm")
        ):
            changed.append((rel, "replace", meta))
        else:
            skipped += 1

    for rel in sorted(base_inv):
        if rel not in target_inv:
            removed.append(rel)

    return changed, removed, skipped


def create_patch(
    *,
    base_manifest_path: Path,
    target_dir: Path,
    out_path: Path,
    repo_root: Path,
    private_key_path: Path | None = None,
    key_id: str = "harsha-release-2026-01",
    cumulative: bool = False,
    expiry_days: int = DEFAULT_OFFLINE_EXPIRY_DAYS,
    base_version: str = __version__,
    build_seq: int | None = None,
    target_manifest: ReleaseManifest | None = None,
    direct_source: bool = False,
    logger: UpdateLogger | None = None,
) -> PatchBuildResult:
    """Diff `target_dir` against `base_manifest_path` and emit a deterministic `.tpatch` archive."""
    log = logger or UpdateLogger(verbose=False)
    if not base_manifest_path.is_file():
        raise UpdateError(
            f"Base manifest not found: {base_manifest_path}", EXIT_BAD_INPUT
        )

    base = ReleaseManifest.from_bytes(base_manifest_path.read_bytes())
    target = target_manifest or build_release_manifest(
        target_dir,
        repo_root=repo_root,
        base_version=base_version,
        build_seq=build_seq,
        direct_source=direct_source,
    )

    if target.platform != base.platform:
        raise UpdateError(
            f"Platform mismatch: base={base.platform}, target={target.platform}",
            EXIT_INCOMPATIBLE,
        )
    if target.python_abi != base.python_abi:
        raise UpdateError(
            f"Python ABI mismatch: base={base.python_abi}, target={target.python_abi} "
            "(ship a full base release zip when Python minor version changes).",
            EXIT_INCOMPATIBLE,
        )

    runtime_unchanged = target.runtime_hash == base.runtime_hash
    log.info(
        f"Base: {base.version} (seq={base.build_seq}, runtime_hash={base.runtime_hash[:12]}...)"
    )
    log.info(
        f"Target: {target.version} (seq={target.build_seq}, runtime_hash={target.runtime_hash[:12]}...) "
        f"[{'UNCHANGED -> Layer 0 skipped' if runtime_unchanged else 'CHANGED -> runtime_hash mismatch'}]"
    )

    if direct_source:
        frontend_root = repo_root / "web" / "app" / "dist"
        server_root = repo_root / "packages" / "server" / "src"
        tools_root = repo_root / "tools"
        templates_root = repo_root / "plugin-templates"
        launcher_exe = repo_root / "packages" / "server" / "bin" / "tester.exe"
    else:
        app_dir = target_dir / "app"
        server_root = app_dir / "runtime" / "Lib" / "site-packages"
        if not (server_root / "server").is_dir():
            server_root = repo_root / "packages" / "server" / "src"
        frontend_root = app_dir / "dist"
        tools_root = app_dir / "tools"
        templates_root = app_dir / "plugin-templates"
        launcher_exe = target_dir / "tester.exe"

    if frontend_root.is_dir():
        ref_count, missing_refs = verify_frontend_asset_refs(frontend_root)
        if missing_refs:
            preview = ", ".join(missing_refs[:5])
            extra = f" (+{len(missing_refs) - 5} more)" if len(missing_refs) > 5 else ""
            raise UpdateError(
                f"Target frontend dist is incomplete ({len(missing_refs)}/{ref_count} "
                f"index.html asset(s) missing in {frontend_root}): {preview}{extra}. "
                "Rebuild the frontend before packaging a patch.",
                EXIT_PREFLIGHT,
            )

    kind = "cumulative" if cumulative else "delta"
    files_manifest: dict[str, list[dict[str, Any]]] = {
        "backend": [],
        "frontend": [],
        "tools": [],
        "plugin_templates": [],
    }
    payload_entries: list[tuple[str, bytes]] = []
    removed_paths: list[str] = []
    added_count = 0
    replaced_count = 0
    skipped_count = 0

    layers = (
        ("frontend", base.frontend, target.frontend, frontend_root, "app/dist/", True),
        ("backend", base.backend, target.backend, server_root, "app/runtime/Lib/site-packages/", False),
        ("tools", base.tools, target.tools, tools_root, "app/tools/", False),
        (
            "plugin_templates",
            base.plugin_templates,
            target.plugin_templates,
            templates_root,
            "app/plugin-templates/",
            False,
        ),
    )

    for layer_name, b_inv, t_inv, src_root, dest_prefix, is_fe in layers:
        changed, removed, skipped = _diff_layer(
            b_inv,
            t_inv,
            cumulative=cumulative,
            skip_wasm_on_cumulative=is_fe,
        )
        skipped_count += skipped
        log.detail(
            "LAYER",
            f"{layer_name}: changed={len(changed)}, removed={len(removed)}, skipped={skipped}",
        )
        if changed:
            norm_items = [
                (normalize_relative_path(rel), op, meta) for rel, op, meta in changed
            ]
            read_workers = min(32, max(8, (os.cpu_count() or 4) * 4))
            with concurrent.futures.ThreadPoolExecutor(
                max_workers=read_workers
            ) as pool:
                file_bytes = list(
                    pool.map(
                        lambda item, root=src_root: (root / item[0]).read_bytes(),
                        norm_items,
                        chunksize=16,
                    )
                )
            for (norm, op, meta), data in zip(norm_items, file_bytes, strict=True):
                arcname = f"{layer_name}/{norm}"
                payload_entries.append((arcname, data))
                files_manifest[layer_name].append(
                    {
                        "path": norm,
                        "op": op,
                        "blake3": meta["blake3"],
                        "size": len(data),
                    }
                )
                if op == "add":
                    added_count += 1
                else:
                    replaced_count += 1
                log.detail(
                    op.upper(),
                    f"{layer_name}/{norm} ({format_bytes(len(data))}, {meta['blake3'][:10]}...)",
                )
        for rel in removed:
            full_removed = validate_removed_path(dest_prefix + normalize_relative_path(rel))
            removed_paths.append(full_removed)
            log.detail("DELETE", full_removed)

    # Sanity-check that applying this patch on top of `base.frontend` leaves every
    # index.html-referenced asset present in the resulting frontend tree.
    index_path = frontend_root / "index.html"
    if index_path.is_file():
        expected_refs = extract_html_asset_refs(
            index_path.read_text(encoding="utf-8", errors="ignore")
        )
        resulting_fe = set(base.frontend.keys())
        for item in files_manifest["frontend"]:
            resulting_fe.add(item["path"])
        for rem in removed_paths:
            if rem.startswith("app/dist/"):
                resulting_fe.discard(rem[len("app/dist/") :])
        missing_in_result = [r for r in expected_refs if r not in resulting_fe]
        if missing_in_result:
            preview = ", ".join(missing_in_result[:5])
            extra = (
                f" (+{len(missing_in_result) - 5} more)"
                if len(missing_in_result) > 5
                else ""
            )
            raise UpdateError(
                f"Patch frontend delta would leave {len(missing_in_result)}/{len(expected_refs)} "
                f"index.html asset(s) missing: {preview}{extra}. "
                "Use --cumulative or rebuild against the deployed base manifest.",
                EXIT_PREFLIGHT,
            )

    migrations_added = [
        name for name in sorted(target.migrations) if name not in base.migrations
    ]
    db_rollback_safe = all(
        bool(target.migrations[name].get("rollback_safe", False))
        for name in migrations_added
    )

    now = datetime.now(UTC)
    expires_at = datetime.fromtimestamp(
        now.timestamp() + expiry_days * 86400, tz=UTC
    )

    include_launcher = bool(
        target.launcher_blake3
        and target.launcher_blake3 != base.launcher_blake3
        and launcher_exe.is_file()
    )
    if include_launcher:
        launcher_bytes = launcher_exe.read_bytes()
        payload_entries.append(("launcher/tester.exe", launcher_bytes))
        log.detail(
            "REPLACE",
            f"launcher/tester.exe ({format_bytes(len(launcher_bytes))})",
        )

    patch_manifest: dict[str, Any] = {
        "format_version": MANIFEST_FORMAT_VERSION,
        "kind": kind,
        "key_id": key_id if private_key_path else "",
        "build_seq": target.build_seq,
        "base_build_seq": base.build_seq,
        "base_version": base.version,
        "target_version": target.version,
        "target_base_version": target.base_version,
        "git_sha": target.git_sha,
        "created_at": now.isoformat().replace("+00:00", "Z"),
        "expires_at": expires_at.isoformat().replace("+00:00", "Z"),
        "platform": target.platform,
        "python_abi": target.python_abi,
        "runtime_hash": base.runtime_hash,
        "target_runtime_hash": target.runtime_hash,
        "min_launcher_version": target.launcher_version,
        "launcher_blake3": target.launcher_blake3 if include_launcher else "",
        "schema": {
            "base_schema_version": base.schema_version,
            "target_schema_version": target.schema_version,
            "migrations_added": migrations_added,
            "db_rollback_safe": db_rollback_safe,
        },
        "files": files_manifest,
        "removed": sorted(set(removed_paths)),
        "wheels": [],
        "wheel_removals": [],
        "deltas": [],
    }

    manifest_bytes = (
        json.dumps(patch_manifest, indent=2, sort_keys=True) + "\n"
    ).encode("utf-8")

    sig_bytes: bytes | None = None
    if private_key_path is not None:
        sig_bytes = sign_manifest_bytes(
            manifest_bytes, private_key_path, key_id=key_id
        )
        log.detail("SIGN", f"key_id={key_id}, build_seq={target.build_seq}")
    else:
        log.warn("Unsigned patch (no --signing-key supplied).")

    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = out_path.with_name(f".{out_path.name}.tmp")
    try:
        with zipfile.ZipFile(tmp_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            _write_deterministic_entry(zf, "manifest.json", manifest_bytes)
            if sig_bytes is not None:
                _write_deterministic_entry(zf, "manifest.sig", sig_bytes)
            for arcname, data in sorted(payload_entries, key=lambda item: item[0]):
                _write_deterministic_entry(zf, arcname, data)
        os.replace(tmp_path, out_path)
    except BaseException:
        if tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
        raise

    patch_size = out_path.stat().st_size
    log.ok(
        f"Patch created: {out_path.name} ({format_bytes(patch_size)}) "
        f"[+{added_count} ~{replaced_count} -{len(removed_paths)} ={skipped_count}]"
    )
    return PatchBuildResult(
        patch_path=out_path,
        manifest=patch_manifest,
        patch_size_bytes=patch_size,
        added_count=added_count,
        replaced_count=replaced_count,
        removed_count=len(removed_paths),
        skipped_count=skipped_count,
    )
