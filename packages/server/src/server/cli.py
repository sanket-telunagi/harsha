import argparse
import os
import sys
import time
from collections.abc import Sequence
from pathlib import Path
from typing import Any

import uuid_utils

_src_dir = str(Path(__file__).resolve().parent.parent)
if _src_dir not in sys.path:
    sys.path.insert(0, _src_dir)


HOST = "127.0.0.1"
DEFAULT_PORT = 8787


def _local_origins_for_bind(bind_host: str, bind_port: int) -> list[str]:
    """Return the browser origins that reach a server bound to (bind_host, bind_port)."""
    origins: list[str] = []
    if bind_host in ("", "0.0.0.0", "::", "127.0.0.1", "localhost", "::1"):
        origins.append(f"http://127.0.0.1:{bind_port}")
        origins.append(f"http://localhost:{bind_port}")
        origins.append(f"http://[::1]:{bind_port}")
    else:
        host_fmt = (
            f"[{bind_host}]"
            if ":" in bind_host and not bind_host.startswith("[")
            else bind_host
        )
        origins.append(f"http://{host_fmt}:{bind_port}")
    return origins


def _configure_serve_runtime_env(
    bind_host: str,
    bind_port: int,
    *,
    cli_host: str | None,
    cli_port: int | None,
    settings: Any,
) -> None:
    """Propagate effective host/port and matching origins to the ASGI worker process."""
    if cli_host is not None:
        os.environ["HARSHA_HOST"] = bind_host
        os.environ["TESTER_HOST"] = bind_host
    if cli_port is not None:
        os.environ["HARSHA_PORT"] = str(bind_port)
        os.environ["TESTER_PORT"] = str(bind_port)

    bound_origins = _local_origins_for_bind(bind_host, bind_port)
    explicit_origin = os.environ.get("HARSHA_ORIGIN") or os.environ.get("TESTER_ORIGIN")
    port_changed = cli_port is not None and cli_port != settings.port
    host_changed = cli_host is not None and cli_host != settings.host
    if not explicit_origin and (
        settings.origin == "http://127.0.0.1:5173" or port_changed or host_changed
    ):
        primary_origin = bound_origins[0]
        os.environ["HARSHA_ORIGIN"] = primary_origin
        os.environ["TESTER_ORIGIN"] = primary_origin

    existing_allowed_raw = (
        os.environ.get("HARSHA_ALLOWED_ORIGINS")
        or os.environ.get("TESTER_ALLOWED_ORIGINS")
        or ""
    )
    merged: list[str] = [
        item.strip() for item in existing_allowed_raw.split(",") if item.strip()
    ]
    for origin in bound_origins:
        if origin not in merged:
            merged.append(origin)
    merged_str = ",".join(merged)
    os.environ["HARSHA_ALLOWED_ORIGINS"] = merged_str
    os.environ["TESTER_ALLOWED_ORIGINS"] = merged_str


def _attach_windows_kill_on_close_job() -> int | None:
    """Attach the current server process on Windows to a kill-on-close Job Object.

    Ensures spawned child workers (e.g. multiprocessing.spawn / Marimo / plugins)
    are automatically terminated by the OS if the server exits or is killed,
    preventing orphaned processes from locking runtime DLLs during rebuilds.
    """
    if os.name != "nt":
        return None
    try:
        import ctypes
        from ctypes import wintypes

        class _IO_COUNTERS(ctypes.Structure):
            _fields_ = [
                ("ReadOperationCount", ctypes.c_uint64),
                ("WriteOperationCount", ctypes.c_uint64),
                ("OtherOperationCount", ctypes.c_uint64),
                ("ReadTransferCount", ctypes.c_uint64),
                ("WriteTransferCount", ctypes.c_uint64),
                ("OtherTransferCount", ctypes.c_uint64),
            ]

        class _JOBOBJECT_BASIC_LIMIT_INFORMATION(ctypes.Structure):
            _fields_ = [
                ("PerProcessUserTimeLimit", ctypes.c_int64),
                ("PerJobUserTimeLimit", ctypes.c_int64),
                ("LimitFlags", wintypes.DWORD),
                ("MinimumWorkingSetSize", ctypes.c_size_t),
                ("MaximumWorkingSetSize", ctypes.c_size_t),
                ("ActiveProcessLimit", wintypes.DWORD),
                ("Affinity", ctypes.c_size_t),
                ("PriorityClass", wintypes.DWORD),
                ("SchedulingClass", wintypes.DWORD),
            ]

        class _JOBOBJECT_EXTENDED_LIMIT_INFORMATION(ctypes.Structure):
            _fields_ = [
                ("BasicLimitInformation", _JOBOBJECT_BASIC_LIMIT_INFORMATION),
                ("IoInfo", _IO_COUNTERS),
                ("ProcessMemoryLimit", ctypes.c_size_t),
                ("JobMemoryLimit", ctypes.c_size_t),
                ("PeakProcessMemoryUsed", ctypes.c_size_t),
                ("PeakJobMemoryUsed", ctypes.c_size_t),
            ]

        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel32.CreateJobObjectW.restype = wintypes.HANDLE
        kernel32.SetInformationJobObject.argtypes = [
            wintypes.HANDLE,
            wintypes.INT,
            ctypes.c_void_p,
            wintypes.DWORD,
        ]
        kernel32.SetInformationJobObject.restype = wintypes.BOOL
        kernel32.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
        kernel32.AssignProcessToJobObject.restype = wintypes.BOOL
        kernel32.GetCurrentProcess.restype = wintypes.HANDLE
        kernel32.CloseHandle.argtypes = [wintypes.HANDLE]

        job = kernel32.CreateJobObjectW(None, None)
        if not job:
            return None
        info = _JOBOBJECT_EXTENDED_LIMIT_INFORMATION()
        info.BasicLimitInformation.LimitFlags = 0x00002000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if not kernel32.SetInformationJobObject(job, 9, ctypes.byref(info), ctypes.sizeof(info)):
            kernel32.CloseHandle(job)
            return None
        if not kernel32.AssignProcessToJobObject(job, kernel32.GetCurrentProcess()):
            kernel32.CloseHandle(job)
            return None
        return int(job)
    except Exception:
        return None


def serve(
    host: str | None = None, port: int | None = None, reload: bool = False
) -> None:
    from granian.constants import Interfaces
    from granian.server import Server

    from server.config import load_settings

    settings = load_settings()
    bind_host = host or settings.host or HOST
    bind_port = port if port is not None else (settings.port or DEFAULT_PORT)

    _configure_serve_runtime_env(
        bind_host,
        bind_port,
        cli_host=host,
        cli_port=port,
        settings=settings,
    )

    _job_handle = _attach_windows_kill_on_close_job()

    Server(
        "server.app:app",
        address=bind_host,
        port=bind_port,
        interface=Interfaces.ASGI,
        reload=reload,
        reload_paths=[Path(__file__).resolve().parent] if reload else None,
    ).serve()


def doctor(*, init: bool = False, verbose: bool = False) -> int:
    import concurrent.futures
    import json
    import platform
    import re as _re
    import shutil
    import traceback
    import urllib.error
    import urllib.request

    import apsw

    from server.cli_ui import console, render_banner, render_doctor_table
    from server.config import load_settings
    from server.database.connection import open_connection
    from server.database.migrate import inspect_migrations, run_migrations
    from server.format import format_bytes
    from server.paths import (
        _portable_app_dir,
        find_install_manifest_path,
        get_config_path,
        get_data_dir,
        get_db_path,
        get_external_lib_dir,
        get_internal_lib_dir,
        get_plugin_data_dir,
        get_plugins_dir,
        read_install_manifest,
        resolve_static_dir,
    )
    from server.security.keys import get_or_create_data_key, inspect_data_key
    from server.update.manifest import extract_html_asset_refs
    from server.version import get_release_identity

    t_start = time.perf_counter()
    ident = get_release_identity()
    manifest = read_install_manifest()
    manifest_path = find_install_manifest_path()
    data_dir = get_data_dir()
    db_path = get_db_path()
    config_path = get_config_path()
    logs_db = data_dir / "logs.sqlite3"
    backups_dir = data_dir / "backups"

    render_banner(
        title="Harsha Doctor",
        version=ident.version,
        git_sha=ident.git_sha,
        build_seq=ident.build_seq,
        subtitle=(
            f"Python {sys.version.split()[0]} | "
            f"{platform.system()} {platform.release()} ({platform.machine()}) | "
            f"{sys.executable}"
        ),
    )

    # Auto-resolve key file from install-manifest.json or <data_dir>/data-key when env isn't set.
    prev_key_env = os.environ.get("TESTER_DATA_KEY_FILE")
    has_key_env = bool(os.environ.get("HARSHA_DATA_KEY_FILE") or prev_key_env)
    resolved_key_file: Path | None = None
    if not has_key_env:
        if manifest and isinstance(manifest.get("key_file"), str) and manifest["key_file"].strip():
            candidate = Path(manifest["key_file"])
            if candidate.is_file():
                resolved_key_file = candidate
        if resolved_key_file is None:
            candidate = data_dir / "data-key"
            if candidate.is_file():
                resolved_key_file = candidate
        if resolved_key_file is not None:
            os.environ["TESTER_DATA_KEY_FILE"] = str(resolved_key_file)

    # Parse config early so the live HTTP probe can run concurrently with DB/asset checks.
    cfg_host = "127.0.0.1"
    cfg_port = 8787
    cfg_row: tuple[str, str, str, str] | None = None
    cfg_err_detail: list[str] = []
    if config_path.is_file():
        try:
            cfg = load_settings(config_path)
            cfg_host = cfg.host or "127.0.0.1"
            cfg_port = cfg.port or 8787
            extra_origins = (
                f" | allowed: {', '.join(cfg.allowed_origins)}"
                if cfg.allowed_origins
                else ""
            )
            cfg_row = (
                "Config file",
                "ok",
                f"{config_path} | {cfg.host}:{cfg.port} (origin: {cfg.origin}){extra_origins}",
                "",
            )
        except Exception as exc:
            cfg_row = (
                "Config file",
                "error",
                f"Error reading {config_path}: {exc}",
                "Fix TOML syntax or regenerate config.",
            )
            if verbose:
                cfg_err_detail.append(traceback.format_exc().strip())
    else:
        cfg_row = ("Config file", "info", str(config_path), "")
    if manifest and isinstance(manifest.get("port"), int) and not config_path.is_file():
        cfg_port = int(manifest["port"])

    def _run_timed(fn):
        t0 = time.perf_counter()
        result = fn()
        return result, (time.perf_counter() - t0) * 1000.0

    def _check_paths():
        rows: list[tuple[str, str, str, str]] = [
            ("Data directory", "ok" if data_dir.exists() else "missing", str(data_dir), ""),
            ("Database path", "ok" if db_path.exists() else "missing", str(db_path), ""),
            cfg_row,
        ]
        if manifest is not None:
            manifest_label = str(manifest_path) if manifest_path is not None else "manifest detected"
            install_info = f"mode={manifest.get('mode', 'unknown')} | manifest: {manifest_label}"
            if manifest.get("install_dir"):
                install_info += f" | dir: {manifest['install_dir']}"
            rows.append(("Install mode", "ok", install_info, ""))
            install_dir_raw = manifest.get("install_dir")
            if isinstance(install_dir_raw, str) and install_dir_raw.strip():
                rs_path = Path(install_dir_raw) / "release-state.json"
                if rs_path.is_file():
                    try:
                        rs = json.loads(rs_path.read_text(encoding="utf-8-sig"))
                        active = rs.get("active") or "none"
                        lkg = rs.get("last_known_good") or "none"
                        prev = rs.get("previous") or "none"
                        pending_rel = rs.get("pending") or "none"
                        res_label = rs.get("last_update_result") or "unknown"
                        status = "warn" if rs.get("pending") else "ok"
                        rows.append((
                            "Release state",
                            status,
                            f"active={active} | lkg={lkg} | prev={prev} | pending={pending_rel} | last={res_label}",
                            "Check update logs if a release is still pending." if rs.get("pending") else "",
                        ))
                    except Exception as exc:
                        rows.append(("Release state", "warn", f"Unreadable {rs_path}: {exc}", ""))
        if verbose:
            for label, p in (
                ("Internal libs", get_internal_lib_dir()),
                ("Plugins (ext)", get_plugins_dir()),
                ("External libs", get_external_lib_dir()),
                ("Plugin data", get_plugin_data_dir()),
            ):
                rows.append((label, "ok" if p.exists() else "info", str(p), ""))
        else:
            lib_summary = (
                f"internal={int(get_internal_lib_dir().exists())} | "
                f"ext={int(get_plugins_dir().exists())} | "
                f"external={int(get_external_lib_dir().exists())} | "
                f"plugin_data={int(get_plugin_data_dir().exists())}"
            )
            rows.append(("Libraries", "ok", lib_summary, ""))
        snap_count = len(list(backups_dir.glob("tester-*.sqlite3"))) if backups_dir.is_dir() else 0
        warns: list[str] = []
        if snap_count == 0:
            warns.append("No local SQLite snapshots found yet.")
        rows.append(("Snapshots", "ok" if snap_count > 0 else "info", f"{backups_dir} ({snap_count} snapshot(s))", ""))
        return rows, warns, snap_count

    def _check_key():
        rows: list[tuple[str, str, str, str]] = []
        warns: list[str] = []
        errs: list[tuple[str, list[str]]] = []
        ok = True
        if (
            _portable_app_dir() is not None
            and not os.environ.get("TESTER_DATA_KEY_FILE")
            and not os.environ.get("HARSHA_DATA_KEY_FILE")
        ):
            warns.append(
                "Portable runtime detected without TESTER_DATA_KEY_FILE; "
                "key is shared via the global OS keyring."
            )
        try:
            if init:
                key = get_or_create_data_key()
                rows.append(("Data key", "ok", f"Loaded/created successfully ({len(key)} bytes)", ""))
            else:
                _, detail = inspect_data_key()
                rows.append(("Data key", "ok", detail, ""))
        except Exception as e:
            ok = False
            rows.append(("Data key", "error", f"Error: {e}", "Verify TESTER_DATA_KEY_FILE or OS keyring access."))
            if verbose:
                errs.append(("Data key", [traceback.format_exc().strip()]))
        return rows, warns, errs, ok

    def _check_db():
        rows: list[tuple[str, str, str, str]] = []
        warns: list[str] = []
        errs: list[tuple[str, list[str]]] = []
        ok = True
        if init:
            conn = None
            try:
                conn = open_connection(db_path)
                run_migrations(conn)
                applied, pending = inspect_migrations(conn)
                rows.append(("Database", "ok", "Connected, SQLite WAL active, migrations applied.", ""))
                rows.append(("Migrations", "ok", f"{len(applied)}/{len(applied) + len(pending)} applied", ""))
            except Exception as e:
                ok = False
                rows.append(("Database", "error", f"Error: {e}", ""))
                if verbose:
                    errs.append(("Database", [traceback.format_exc().strip()]))
            finally:
                if conn is not None:
                    conn.close()
        elif not db_path.exists():
            rows.append((
                "Database",
                "info",
                "Not initialized yet (run 'tester serve', 'tester setup', or 'tester doctor --init' to create it).",
                "",
            ))
        else:
            conn = None
            try:
                conn = apsw.Connection(str(db_path), flags=apsw.SQLITE_OPEN_READONLY)
                cursor = conn.cursor()
                mode_row = cursor.execute("PRAGMA journal_mode;").fetchone()
                journal_mode = str(mode_row[0]).upper() if mode_row else "unknown"
                check_row = cursor.execute("PRAGMA quick_check;").fetchone()
                check_status = str(check_row[0]) if check_row else "unknown"
                if check_status.lower() != "ok":
                    ok = False
                applied, pending = inspect_migrations(conn)
                total = len(applied) + len(pending)
                rows.append((
                    "Database",
                    "ok" if check_status.lower() == "ok" else "error",
                    f"Readable | journal={journal_mode} | integrity={check_status} | migrations={len(applied)}/{total}",
                    "" if check_status.lower() == "ok" else "Restore from a verified SQLite snapshot.",
                ))
                if pending:
                    if verbose:
                        detail_m = f"{len(applied)}/{total} applied | pending: {', '.join(pending)}"
                    else:
                        preview = ", ".join(pending[:5])
                        suffix = f" (+{len(pending) - 5} more)" if len(pending) > 5 else ""
                        detail_m = f"{len(applied)}/{total} applied | pending: {preview}{suffix}"
                    rows.append(("Migrations", "warn", detail_m, "Run `harsha doctor --init` or restart server to apply."))
                    warns.append(f"{len(pending)} pending database migration(s).")
                    if verbose:
                        errs.append(("Pending migrations", list(pending)))
                else:
                    rows.append(("Migrations", "ok", f"{len(applied)}/{total} applied", ""))
                # Read-only SMTP configuration summary (Option B DB override vs env)
                try:
                    smtp_row = cursor.execute(
                        "SELECT host, port, enabled FROM smtp_settings WHERE id = 1;"
                    ).fetchone()
                    if smtp_row and smtp_row[2]:
                        rows.append(("SMTP config", "ok", f"DB override enabled | {smtp_row[0]}:{smtp_row[1]}", ""))
                    elif os.environ.get("TESTER_SMTP_HOST") or os.environ.get("HARSHA_SMTP_HOST"):
                        env_host = os.environ.get("HARSHA_SMTP_HOST") or os.environ.get("TESTER_SMTP_HOST")
                        rows.append(("SMTP config", "ok", f"Environment | {env_host}", ""))
                    else:
                        rows.append(("SMTP config", "info", "Not configured (dev console / disabled)", ""))
                except Exception:
                    pass
            except Exception as e:
                ok = False
                rows.append(("Database", "error", str(e), ""))
                if verbose:
                    errs.append(("Database", [traceback.format_exc().strip()]))
            finally:
                if conn is not None:
                    conn.close()
        return rows, warns, errs, ok

    def _check_logs_db():
        if not logs_db.is_file():
            return ("Request logs", "info", f"{logs_db} (not created yet)", ""), None
        sz = logs_db.stat().st_size
        detail = f"{logs_db} ({format_bytes(sz)})"
        conn = None
        try:
            conn = apsw.Connection(str(logs_db), flags=apsw.SQLITE_OPEN_READONLY)
            cur = conn.cursor()
            row = cur.execute(
                "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='request_logs';"
            ).fetchone()
            if row and row[0]:
                # Approximate count quickly via MAX(rowid) when table exists
                max_row = cur.execute("SELECT COALESCE(MAX(rowid), 0) FROM request_logs;").fetchone()
                if max_row is not None:
                    detail += f" | ~{int(max_row[0]):,} row(s)"
            return ("Request logs", "ok", detail, ""), None
        except Exception as exc:
            return ("Request logs", "warn", f"{detail} | unreadable: {exc}", ""), f"logs.sqlite3 unreadable: {exc}"
        finally:
            if conn is not None:
                conn.close()

    def _check_static_assets():
        rows: list[tuple[str, str, str, str]] = []
        warns: list[str] = []
        errs: list[tuple[str, list[str]]] = []
        ok = True
        static_dir = resolve_static_dir()
        if static_dir is None:
            rows.append(("Static assets", "warn", "No built web/app/dist directory found", "Run frontend build if serving the UI."))
            return rows, warns, errs, ok
        index_html = static_dir / "index.html"
        if not index_html.is_file():
            ok = False
            rows.append(("Static assets", "error", f"Missing index.html in {static_dir}", "Rebuild frontend or apply a --cumulative patch."))
            return rows, warns, errs, ok

        html_text = index_html.read_text(encoding="utf-8", errors="ignore")
        asset_refs = extract_html_asset_refs(html_text)
        missing_assets = [
            ref for ref in asset_refs if not (static_dir / ref).is_file()
        ]
        # Build info SHA drift check
        build_info_path = static_dir / ".build-info.json"
        bi_suffix = ""
        if build_info_path.is_file():
            try:
                bi = json.loads(build_info_path.read_text(encoding="utf-8"))
                fe_sha = str(bi.get("git_sha") or "?")
                bi_suffix = f" | build_sha={fe_sha}"
                if fe_sha != "?" and ident.git_sha not in ("unknown", "") and fe_sha != ident.git_sha:
                    warns.append(f"Frontend .build-info.json sha ({fe_sha}) differs from backend sha ({ident.git_sha}).")
            except Exception:
                pass

        # In verbose mode, verify relative chunk imports across assets/ in parallel
        # using a single os.listdir() set for O(1) existence checks (hides Windows AV latency).
        broken_imports: list[str] = []
        if verbose:
            import_re = _re.compile(r"""(?:from|import)\s*\(?["'](\./[^"'?#]+\.(?:js|css))["']\)?""")
            assets_dir = static_dir / "assets"
            if assets_dir.is_dir():
                existing_assets = set(os.listdir(assets_dir))
                js_files = [
                    assets_dir / name
                    for name in sorted(existing_assets)
                    if name.endswith(".js")
                ]

                def _scan_js(jf: Path) -> list[str]:
                    try:
                        text = jf.read_text(encoding="utf-8", errors="ignore")
                    except OSError:
                        return []
                    hits: list[str] = []
                    for imp in import_re.findall(text):
                        rel_name = imp.removeprefix("./")
                        if "/" in rel_name:
                            if not (assets_dir / rel_name).is_file():
                                hits.append(f"{jf.name} -> {imp}")
                        elif rel_name not in existing_assets:
                            hits.append(f"{jf.name} -> {imp}")
                    return hits

                with concurrent.futures.ThreadPoolExecutor(
                    max_workers=min(16, max(4, (os.cpu_count() or 4) * 2))
                ) as scan_pool:
                    for hits in scan_pool.map(_scan_js, js_files, chunksize=8):
                        broken_imports.extend(hits)

        if missing_assets:
            ok = False
            if verbose:
                summary_list = ", ".join(f"/{a}" for a in missing_assets)
                detail_msg = (
                    f"{len(missing_assets)}/{len(asset_refs)} missing in {static_dir}{bi_suffix}"
                )
                errs.append((
                    f"Missing assets ({len(missing_assets)}/{len(asset_refs)})",
                    [f"/{a}" for a in missing_assets],
                ))
                warns.append(f"Missing {len(missing_assets)} frontend chunk(s) in {static_dir}: {summary_list}")
            else:
                preview = ", ".join(f"/{a}" for a in missing_assets[:3])
                extra = f" (+{len(missing_assets) - 3} more)" if len(missing_assets) > 3 else ""
                detail_msg = f"{len(missing_assets)}/{len(asset_refs)} missing in {static_dir}{bi_suffix}: {preview}{extra}"
                warns.append(f"Missing frontend chunk(s) in {static_dir}: {preview}{extra}")
            rows.append((
                "Static assets",
                "error",
                detail_msg,
                "Apply a --cumulative .tpatch (recommended) or redeploy a full release build.",
            ))
        else:
            rows.append((
                "Static assets",
                "ok",
                f"{len(asset_refs)}/{len(asset_refs)} chunks present in {static_dir}{bi_suffix}",
                "",
            ))

        if broken_imports:
            ok = False
            unique_broken = sorted(set(broken_imports))
            rows.append((
                "JS chunk imports",
                "error",
                f"{len(unique_broken)} unresolved relative import(s) in assets/",
                "Apply a --cumulative .tpatch or rebuild the full frontend dist.",
            ))
            errs.append((f"Broken JS imports ({len(unique_broken)})", unique_broken))
        elif verbose:
            rows.append(("JS chunk imports", "ok", "All relative JS/CSS imports resolved", ""))
        return rows, warns, errs, ok

    def _check_live_http():
        probe_host = "127.0.0.1" if cfg_host in ("0.0.0.0", "::", "", None) else cfg_host
        if ":" in probe_host and not probe_host.startswith("["):
            probe_host = f"[{probe_host}]"
        if manifest and isinstance(manifest.get("ready_url"), str) and manifest["ready_url"].strip():
            ready_url = manifest["ready_url"].strip()
            base_url = ready_url.split("/api/", 1)[0].rstrip("/")
        else:
            base_url = f"http://{probe_host}:{cfg_port}"
            ready_url = f"{base_url}/api/ready"
        health_url = f"{base_url}/api/health"
        parts: list[str] = []
        reachable = False
        for label, url in (("health", health_url), ("ready", ready_url)):
            t0 = time.perf_counter()
            try:
                req = urllib.request.Request(url, method="GET")
                with urllib.request.urlopen(req, timeout=0.6) as resp:
                    ms = (time.perf_counter() - t0) * 1000.0
                    parts.append(f"{label}={resp.status} ({ms:.0f} ms)")
                    reachable = True
            except urllib.error.HTTPError as exc:
                ms = (time.perf_counter() - t0) * 1000.0
                parts.append(f"{label}=HTTP {exc.code} ({ms:.0f} ms)")
                reachable = True
            except Exception as exc:
                parts.append(f"{label}=offline ({type(exc).__name__})" if verbose else f"{label}=offline")
        status = "ok" if reachable else "info"
        return ("Live server", status, f"{base_url} | {' | '.join(parts)}", "")

    def _collect_telemetry():
        items: list[tuple[str, str]] = []
        try:
            usage = shutil.disk_usage(data_dir if data_dir.exists() else Path.cwd())
            items.append(("Disk free / total", f"{format_bytes(usage.free)} free / {format_bytes(usage.total)} total"))
        except OSError:
            pass
        try:
            import psutil  # type: ignore[import-untyped]

            vm = psutil.virtual_memory()
            items.append(("CPU cores / usage", f"{psutil.cpu_count(logical=True) or '?'} logical | {psutil.cpu_percent(interval=0.05):.1f}%"))
            items.append(("Memory used / total", f"{format_bytes(vm.used)} / {format_bytes(vm.total)} ({vm.percent:.1f}%)"))
            items.append(("Process RSS", format_bytes(psutil.Process(os.getpid()).memory_info().rss)))
        except Exception:
            pass
        db_bytes = db_path.stat().st_size if db_path.is_file() else 0
        wal_path = Path(f"{db_path}-wal")
        wal_bytes = wal_path.stat().st_size if wal_path.is_file() else 0
        logs_bytes = logs_db.stat().st_size if logs_db.is_file() else 0
        items.append(("Main SQLite DB", format_bytes(db_bytes)))
        items.append(("SQLite WAL", format_bytes(wal_bytes)))
        items.append(("Request Logs DB", format_bytes(logs_bytes)))
        return items

    checks: list[tuple[str, str, str, str]] = []
    warnings: list[str] = []
    error_details: list[tuple[str, list[str]]] = []
    timings: dict[str, float] = {}
    healthy = True

    try:
        with (
            console.status("[bold cyan]Running parallel health & asset checks…[/]", spinner="dots"),
            concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool,
        ):
            fut_paths = pool.submit(_run_timed, _check_paths)
            fut_key = pool.submit(_run_timed, _check_key)
            fut_db = pool.submit(_run_timed, _check_db)
            fut_logs = pool.submit(_run_timed, _check_logs_db)
            fut_assets = pool.submit(_run_timed, _check_static_assets)
            fut_http = pool.submit(_run_timed, _check_live_http)
            fut_tel = pool.submit(_run_timed, _collect_telemetry)

            (p_rows, p_warns, _snap_count), p_ms = fut_paths.result()
            (k_rows, k_warns, k_errs, k_ok), k_ms = fut_key.result()
            (d_rows, d_warns, d_errs, d_ok), d_ms = fut_db.result()
            (l_row, l_warn), l_ms = fut_logs.result()
            (a_rows, a_warns, a_errs, a_ok), a_ms = fut_assets.result()
            h_row, h_ms = fut_http.result()
            telemetry, _t_ms = fut_tel.result()
    finally:
        if prev_key_env is None and resolved_key_file is not None:
            os.environ.pop("TESTER_DATA_KEY_FILE", None)

    for r in p_rows:
        checks.append(r)
        timings[r[0]] = p_ms
    checks.append(l_row)
    timings[l_row[0]] = l_ms
    if l_warn:
        warnings.append(l_warn)
    for r in k_rows:
        checks.append(r)
        timings[r[0]] = k_ms
    for r in d_rows:
        checks.append(r)
        timings[r[0]] = d_ms
    for r in a_rows:
        checks.append(r)
        timings[r[0]] = a_ms
    checks.append(h_row)
    timings[h_row[0]] = h_ms

    warnings.extend(p_warns)
    warnings.extend(k_warns)
    warnings.extend(d_warns)
    warnings.extend(a_warns)
    if cfg_err_detail:
        error_details.append(("Config file", cfg_err_detail))
    error_details.extend(k_errs)
    error_details.extend(d_errs)
    error_details.extend(a_errs)
    healthy = k_ok and d_ok and a_ok

    total_ms = (time.perf_counter() - t_start) * 1000.0
    render_doctor_table(
        checks,
        healthy=healthy,
        warnings=warnings,
        telemetry=telemetry,
        timings=timings,
        total_ms=total_ms,
        verbose=verbose,
        error_details=error_details,
    )
    return 0 if healthy else 1


def setup_cmd(reset: bool = False) -> int:
    from server.config import load_settings
    from server.database.connection import open_connection
    from server.database.migrate import run_migrations
    from server.paths import get_data_dir, get_db_path, read_install_manifest
    from server.security.tokens import generate_setup_token, hash_token

    data_dir = get_data_dir()
    db_path = get_db_path()
    manifest = read_install_manifest()

    conn = open_connection(db_path)
    run_migrations(conn)
    cursor = conn.cursor()

    cursor.execute("SELECT initialized_at FROM installation WHERE id = 1")
    row = cursor.fetchone()
    if row and row[0] is not None and not reset:
        print(
            f"Error: Setup is already complete in {db_path}. "
            "harsha setup is refused."
        )
        conn.close()
        return 1

    now = int(time.time() * 1000)
    raw_token = generate_setup_token()
    token_h = hash_token(raw_token)
    token_id = str(uuid_utils.uuid7())
    exp = now + 3600 * 1000
    with conn:
        if reset:
            cursor.execute("UPDATE installation SET initialized_at = NULL WHERE id = 1")
            cursor.execute(
                "DELETE FROM users WHERE platform_role = 'admin' AND status = 'setup'"
            )
            cursor.execute(
                "UPDATE setup_tokens SET revoked_at = ? WHERE revoked_at IS NULL",
                (now,),
            )
            cursor.execute(
                "UPDATE sessions SET revoked_at = ? WHERE stage = 'setup' AND revoked_at IS NULL",
                (now,),
            )
            print("Setup reset complete.")

        cursor.execute(
            "UPDATE setup_tokens SET revoked_at = ? WHERE revoked_at IS NULL", (now,)
        )
        revoked_count = conn.changes()
        cursor.execute(
            "INSERT INTO setup_tokens (id, token_hash, created_at, expires_at, consumed_at, revoked_at) VALUES (?, ?, ?, ?, NULL, NULL)",
            (token_id, token_h, now, exp),
        )

    port = DEFAULT_PORT
    try:
        port = load_settings().port or DEFAULT_PORT
    except Exception:
        if manifest and isinstance(manifest.get("port"), int):
            port = manifest["port"]

    print("\n=======================================================")
    print("Harsha setup token generated (valid for 1 hour):")
    print(f"  {raw_token}")
    print("-------------------------------------------------------")
    if manifest and manifest.get("install_dir"):
        print(f"  Install dir:    {manifest['install_dir']}")
    print(f"  Data directory: {data_dir}")
    print(f"  Database path:  {db_path}")
    if revoked_count:
        print(f"  Revoked older:  {revoked_count} unused token(s)")
    print(f"  Open locally:   http://127.0.0.1:{port}/setup")
    print(f"                  (or http://localhost:{port}/setup)")
    print(
        f"  Remote server?  Use SSH tunnel: ssh -L {port}:127.0.0.1:{port} user@server"
    )
    print("=======================================================\n")
    conn.close()
    return 0


def reset_password_cmd(email: str) -> None:
    from server.config import effective_origin, load_settings
    from server.database.connection import open_connection
    from server.database.migrate import run_migrations
    from server.paths import get_db_path
    from server.security.tokens import generate_reset_token, hash_token

    conn = open_connection(get_db_path())
    run_migrations(conn)
    cursor = conn.cursor()

    cursor.execute(
        "SELECT id, status FROM users WHERE email = ? COLLATE NOCASE", (email.strip(),)
    )
    row = cursor.fetchone()
    if not row or row[1] != "active":
        print(f"Error: User {email} not found or not active.")
        conn.close()
        return

    user_id = row[0]
    now = int(time.time() * 1000)
    raw_token = generate_reset_token()
    token_h = hash_token(raw_token)
    token_id = str(uuid_utils.uuid7())
    exp = now + 30 * 60 * 1000

    with conn:
        cursor.execute(
            "UPDATE password_reset_tokens SET consumed_at = ? WHERE user_id = ? AND consumed_at IS NULL",
            (now, user_id),
        )
        cursor.execute(
            "INSERT INTO password_reset_tokens (id, user_id, token_hash, issued_by, created_at, expires_at, consumed_at) VALUES (?, ?, ?, 'cli', ?, ?, NULL)",
            (token_id, user_id, token_h, now, exp),
        )

    settings = load_settings()
    link = f"{effective_origin(settings).rstrip('/')}/reset-password/new#token={raw_token}"
    print(f"\nPassword reset link for {email} (expires in 30 minutes):")
    print(f"  {link}\n")
    conn.close()


def _resolve_reload_base_url(
    install_dir: Path,
    data_dir: Path,
    ready_url_override: str | None = None,
) -> str:
    """Resolve the live HTTP base URL matching install-manifest.json, tester.toml, or defaults."""
    import json

    from server.config import internal_api_host, internal_api_url, load_settings

    if ready_url_override:
        cleaned = ready_url_override.strip().rstrip("/")
        for suffix in ("/api/ready", "/api/health"):
            if cleaned.endswith(suffix):
                return cleaned[: -len(suffix)]
        return cleaned

    manifest_path = install_dir / "install-manifest.json"
    if manifest_path.is_file():
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8-sig"))
            if isinstance(manifest, dict):
                m_ready = manifest.get("ready_url")
                if isinstance(m_ready, str) and m_ready.strip():
                    cleaned = m_ready.strip().rstrip("/")
                    for suffix in ("/api/ready", "/api/health"):
                        if cleaned.endswith(suffix):
                            return cleaned[: -len(suffix)]
                    return cleaned
                m_port = manifest.get("port")
                m_host = manifest.get("host")
                if m_port:
                    port_int = int(m_port)
                    host_str = internal_api_host(str(m_host) if m_host else "127.0.0.1")
                    return f"http://{host_str}:{port_int}"
        except Exception:
            pass

    cfg_path = data_dir / "tester.toml"
    settings = load_settings(cfg_path) if cfg_path.is_file() else load_settings()
    return internal_api_url(settings).rstrip("/")


def _probe_http_endpoint(url: str, timeout: float = 3.0) -> tuple[bool, str]:
    import urllib.error
    import urllib.request

    try:
        with urllib.request.urlopen(url, timeout=timeout) as resp:
            status = int(resp.status)
            body = resp.read().decode("utf-8", errors="replace").strip()
            if status == 200:
                return True, f"200 OK ({url})"
            return False, f"HTTP {status} from {url}: {body[:160]}"
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace").strip() if exc.fp else ""
        return False, f"HTTP {exc.code} from {url}: {body[:160] or exc.reason}"
    except Exception as exc:
        return False, f"{url} -> {type(exc).__name__}: {exc}"


def reload_cmd(
    *,
    install_dir_override: Path | None = None,
    service_mode_override: str | None = None,
    service_name_override: str | None = None,
    ready_url_override: str | None = None,
    ready_timeout: float = 30.0,
) -> int:
    from server.cli_ui import console, render_banner, render_doctor_table
    from server.paths import get_data_dir
    from server.update.cli import _default_install_dir
    from server.update.logging_utils import UpdateLogger
    from server.update.service_control import (
        ServiceController,
        resolve_service_config,
    )
    from server.version import get_release_identity

    ident = get_release_identity()
    render_banner(
        title="Harsha Reload",
        version=ident.version,
        git_sha=ident.git_sha,
        build_seq=ident.build_seq,
        subtitle="Full server restart & post-restart health verification",
    )

    install_dir = (install_dir_override or _default_install_dir()).resolve()
    raw_data_dir = get_data_dir()
    mode, svc_name, resolved_data_dir = resolve_service_config(
        install_dir,
        data_dir=raw_data_dir if (os.environ.get("HARSHA_DATA_DIR") or os.environ.get("TESTER_DATA_DIR")) else None,
        service_mode=service_mode_override,  # type: ignore[arg-type]
        service_name=service_name_override,
    )
    # Keep doctor() aligned with the resolved service data directory.
    os.environ["HARSHA_DATA_DIR"] = str(resolved_data_dir)
    os.environ["TESTER_DATA_DIR"] = str(resolved_data_dir)

    base_url = _resolve_reload_base_url(
        install_dir, resolved_data_dir, ready_url_override
    )
    checks: list[tuple[str, str, str, str]] = [
        ("Install dir", "ok", str(install_dir), ""),
        ("Data dir", "ok", str(resolved_data_dir), ""),
        ("Service mode", "ok" if mode != "none" else "warn", f"{mode} ({svc_name or 'foreground'})", ""),
        ("Health base URL", "info", base_url, ""),
    ]
    warnings: list[str] = []
    healthy = True

    if mode == "none":
        warnings.append(
            "No managed background service (windows-task / nssm / systemd) detected. "
            "If running in the foreground, restart with `harsha serve` or `harsha dev`."
        )
        render_doctor_table(checks, healthy=True, warnings=warnings)
        return doctor(init=False)

    controller = ServiceController(
        mode=mode,
        install_dir=install_dir,
        data_dir=resolved_data_dir,
        ready_url=f"{base_url}/api/ready",
        service_name=svc_name,
    )
    upd_logger = UpdateLogger(verbose=False)

    with console.status(f"[bold cyan]Stopping service {svc_name}…[/]", spinner="dots"):
        try:
            controller.stop(upd_logger)
            checks.append(("Service stop", "ok", f"Stopped {svc_name}", ""))
        except Exception as exc:
            checks.append(("Service stop", "error", str(exc), ""))
            healthy = False

    if healthy:
        with console.status(f"[bold cyan]Starting service {svc_name}…[/]", spinner="dots"):
            try:
                controller.start(upd_logger)
                checks.append(("Service start", "ok", f"Started {svc_name}", ""))
            except Exception as exc:
                checks.append(("Service start", "error", str(exc), ""))
                healthy = False

    if healthy:
        deadline = time.monotonic() + max(5.0, ready_timeout)
        health_ok, health_msg = False, f"Not checked ({base_url}/api/health)"
        ready_ok, ready_msg = False, f"Not checked ({base_url}/api/ready)"
        with console.status(f"[bold cyan]Waiting for {base_url}/api/health & /api/ready…[/]", spinner="dots"):
            while time.monotonic() < deadline:
                health_ok, health_msg = _probe_http_endpoint(f"{base_url}/api/health", timeout=3.0)
                ready_ok, ready_msg = _probe_http_endpoint(f"{base_url}/api/ready", timeout=3.0)
                if health_ok and ready_ok:
                    break
                time.sleep(1.0)
        checks.append(("/api/health", "ok" if health_ok else "error", health_msg, ""))
        checks.append(("/api/ready", "ok" if ready_ok else "error", ready_msg, ""))
        if not (health_ok and ready_ok):
            warnings.append(
                "Health probe failed. If the server runs on a custom port, pass --ready-url http://<host>:<port>/api/ready or check install-manifest.json."
            )
            healthy = False

    render_doctor_table(checks, healthy=healthy, warnings=warnings)
    doc_rc = doctor(init=False)
    return 0 if (healthy and doc_rc == 0) else 1


def commands_cmd(topic: str | None = None) -> int:
    from server.version import get_release_identity

    ident = get_release_identity()
    exe = Path(sys.argv[0]).name if sys.argv else "harsha"
    if exe.endswith(".py") or exe == "-c":
        exe = "harsha"

    groups: list[tuple[str, str, list[tuple[str, str]]]] = [
        (
            "serve",
            "Run & Develop",
            [
                (f"{exe} serve --host 127.0.0.1 --port 8787", "Start production server"),
                (f"{exe} reload", "Restart managed service and verify all health checks"),
                (f"{exe} dev", "Start API + web dev server with reload"),
                (f"{exe} setup", "Print / manage initial administrator setup"),
                (f"{exe} reset-password <email>", "Generate a password reset link"),
            ],
        ),
        (
            "doctor",
            "Diagnostics & Version",
            [
                (f"{exe} doctor", "Show version, paths, DB integrity, key, logs & snapshots"),
                (f"{exe} doctor --init", "Initialize data dir, key, and apply migrations"),
                (f"{exe} update doctor", "Full release, trust-bundle, manifest & HTTP checks"),
            ],
        ),
        (
            "build",
            "Build & Packaging",
            [
                (f"{exe} build", "Build frontend + backend distribution"),
                (f"{exe} build --release --zip", "Build release archive (.zip)"),
                (f"{exe} build --skip-frontend", "Rebuild backend only (faster)"),
                (f"{exe} build --patch --base <manifest> --out <file.tpatch>", "Build signed .tpatch update"),
            ],
        ),
        (
            "update",
            "Air-Gapped Updates",
            [
                (f"{exe} update status", "Show active/previous release state & warnings"),
                (f"{exe} update verify <file.tpatch>", "Dry-run verify signature and manifest"),
                (f"{exe} update apply <file.tpatch> -v", "Apply a signed .tpatch update"),
                (f"{exe} update rollback", "Roll back to previous release"),
            ],
        ),
        (
            "db",
            "Database & Backups",
            [
                (f"{exe} db --help", "List backup, export, import, and rekey commands"),
                (f"{exe} install --help", "Install as a background service"),
                (f"{exe} uninstall --help", "Remove installed background service"),
            ],
        ),
        (
            "tools",
            "Plugins & Custom Tools",
            [
                (f"{exe} tools validate <dir>", "Validate tool.json manifests"),
                (f"{exe} tools schema", "Print tool.json JSON Schema"),
                (f"{exe} plugins --help", "Manage installed plugins"),
            ],
        ),
    ]

    filt = (topic or "").strip().lower()
    selected = [g for g in groups if not filt or g[0] == filt or filt in g[1].lower()]
    if not selected:
        print(f"Unknown topic '{topic}'. Available: {', '.join(g[0] for g in groups)}")
        return 1

    from server.cli_ui import render_commands_groups

    render_commands_groups(
        exe=exe,
        version=ident.version,
        git_sha=ident.git_sha,
        build_seq=ident.build_seq,
        groups=selected,
    )
    return 0


def main(argv: Sequence[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="harsha")
    parser.add_argument(
        "--dir",
        type=str,
        default=None,
        help="Root directory for database, logs, and config (overrides TESTER_DATA_DIR)",
    )
    parser.add_argument(
        "--host",
        type=str,
        default=None,
        help="Host address to bind to (e.g. 0.0.0.0 or 127.0.0.1)",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=None,
        help="Port to bind to (default: 8787)",
    )
    parser.add_argument(
        "--reload",
        action="store_true",
        help="Enable auto-reload on code changes",
    )
    parser.add_argument(
        "--reset",
        action="store_true",
        help="Reset local data, re-run migrations, and start fresh with a new setup token.",
    )
    parser.add_argument(
        "--update",
        type=Path,
        default=None,
        help="Shorthand alias for `tester update apply <patch.tpatch>`",
    )
    parser.add_argument(
        "--patch",
        type=Path,
        default=None,
        help="Shorthand alias for `tester update apply <patch.tpatch>`",
    )
    parser.add_argument(
        "-v",
        "--verbose",
        action="store_true",
        help="Enable verbose output for update/patch operations",
    )
    commands = parser.add_subparsers(dest="command", required=False)

    dev_command = commands.add_parser("dev", help="Run the API and web app together")
    dev_command.add_argument(
        "--api-port",
        type=int,
        default=None,
        help="API server port (defaults to --port or 8787)",
    )
    dev_command.add_argument(
        "--web-port",
        type=int,
        default=None,
        help="Frontend Vite dev server port (default: 5173)",
    )
    dev_command.add_argument(
        "--host",
        type=str,
        default=argparse.SUPPRESS,
        help="Host address to bind to (e.g. 0.0.0.0 or 127.0.0.1)",
    )
    dev_command.add_argument(
        "--dir",
        type=str,
        default=argparse.SUPPRESS,
        help="Root directory for database, logs, and config (overrides TESTER_DATA_DIR)",
    )
    dev_command.add_argument("--no-reload", action="store_true")
    dev_command.add_argument(
        "--reset",
        action="store_true",
        default=argparse.SUPPRESS,
        help="Reset local data, re-run migrations, and start fresh with a new setup token.",
    )
    dev_command.add_argument(
        "--totp",
        choices=["all", "admin", "off", "enabled", "disabled", "admin-only"],
        default=None,
        help="Control authenticator app OTP mode: 'all' (default), 'admin' (admin-only), or 'off' (disabled).",
    )

    serve_command = commands.add_parser("serve", help="Run the local server")
    serve_command.add_argument(
        "--host",
        type=str,
        default=argparse.SUPPRESS,
        help="Host address to bind to (e.g. 0.0.0.0 or 127.0.0.1)",
    )
    serve_command.add_argument(
        "--dir",
        type=str,
        default=argparse.SUPPRESS,
        help="Root directory for database, logs, and config (overrides TESTER_DATA_DIR)",
    )
    serve_command.add_argument("--port", type=int, default=argparse.SUPPRESS)
    serve_command.add_argument("--reload", action="store_true", default=argparse.SUPPRESS)
    serve_command.add_argument(
        "--reset",
        action="store_true",
        default=argparse.SUPPRESS,
        help="Reset local data, re-run migrations, and start fresh with a new setup token.",
    )
    serve_command.add_argument(
        "--totp",
        choices=["all", "admin", "off", "enabled", "disabled", "admin-only"],
        default=None,
        help="Control authenticator app OTP mode: 'all' (default), 'admin' (admin-only), or 'off' (disabled).",
    )

    doctor_command = commands.add_parser(
        "doctor", help="Check database, keyring, paths, and migrations (read-only by default)"
    )
    doctor_command.add_argument(
        "--dir",
        type=str,
        default=argparse.SUPPRESS,
        help="Root directory for database, logs, and config (overrides TESTER_DATA_DIR)",
    )
    doctor_command.add_argument(
        "--init",
        action="store_true",
        help="Create the data directory, encryption key, database, and apply migrations",
    )
    doctor_command.add_argument(
        "-v",
        "--verbose",
        action="store_true",
        default=argparse.SUPPRESS,
        help="Show all errors, every missing asset/migration, JS import checks, and per-check timings",
    )

    setup_parser = commands.add_parser("setup", help="Generate single-use setup token")
    setup_parser.add_argument(
        "--dir",
        type=str,
        default=argparse.SUPPRESS,
        help="Root directory for database, logs, and config (overrides TESTER_DATA_DIR)",
    )
    setup_parser.add_argument(
        "--reset",
        action="store_true",
        default=argparse.SUPPRESS,
        help="Reset unfinished setup and generate token",
    )

    reset_pw_parser = commands.add_parser(
        "reset-password", help="Generate single-use password reset link"
    )
    reset_pw_parser.add_argument(
        "--dir",
        type=str,
        default=argparse.SUPPRESS,
        help="Root directory for database, logs, and config (overrides TESTER_DATA_DIR)",
    )
    reset_pw_parser.add_argument("email", type=str, help="Email of the active user")

    build_parser = commands.add_parser(
        "build", help="Tester Cargo-style Build & Release Packaging Orchestrator"
    )
    build_parser.add_argument(
        "--release",
        action="store_true",
        default=True,
        help="Build optimized production release artifacts",
    )
    build_parser.add_argument(
        "--target",
        choices=["windows-direct", "windows-proxy", "linux-systemd", "docker", "all"],
        default="windows-direct" if sys.platform == "win32" else "linux-systemd",
        help="Target deployment platform",
    )
    build_parser.add_argument(
        "--format",
        choices=["wheel", "portable", "standalone"],
        default="wheel",
        help="Packaging format: wheel, portable, standalone",
    )
    build_parser.add_argument(
        "--out-dir", type=Path, default=None, help="Output directory"
    )
    build_parser.add_argument(
        "--skip-frontend", action="store_true", help="Skip recompiling frontend SPA"
    )
    build_parser.add_argument(
        "--zip",
        action="store_true",
        help="Automatically compress target into .zip archive",
    )
    build_parser.add_argument(
        "--port",
        type=int,
        default=8787,
        help="Default TCP port for server configuration",
    )
    build_parser.add_argument(
        "--host", type=str, default="0.0.0.0", help="Network interface to bind to"
    )
    build_parser.add_argument(
        "--origin",
        type=str,
        default=None,
        help="Primary HTTP origin (default: derived from --host and --port)",
    )
    build_parser.add_argument(
        "--force",
        action="store_true",
        help="Terminate running processes holding file locks inside the target output directory before rebuilding",
    )
    build_parser.add_argument(
        "--manifest-out",
        type=Path,
        default=None,
        help="Write BLAKE3 release manifest JSON to this path",
    )
    build_parser.add_argument(
        "--patch",
        action="store_true",
        help="Emit a signed .tpatch delta bundle against --base manifest",
    )
    build_parser.add_argument(
        "--base",
        type=Path,
        default=None,
        help="Base release manifest.json used when --patch is set",
    )
    build_parser.add_argument(
        "--out",
        type=Path,
        default=None,
        help="Output .tpatch file path when --patch is set",
    )
    build_parser.add_argument(
        "--signing-key",
        type=Path,
        default=None,
        help="Offline Ed25519 private key PEM used to sign .tpatch manifests",
    )
    build_parser.add_argument(
        "--key-id",
        type=str,
        default="harsha-release-2026-01",
        help="Signing key_id embedded in manifest.sig",
    )
    build_parser.add_argument(
        "--cumulative",
        action="store_true",
        help="Build a cumulative non-WASM patch instead of a minimal delta",
    )
    build_parser.add_argument(
        "--clean",
        "--clear",
        dest="clean",
        action="store_true",
        help="Delete all build output directories (target/ and build/, or --out-dir) quickly and exit",
    )
    build_parser.add_argument(
        "-v",
        "--verbose",
        action="store_true",
        help="Verbose build and patch output",
    )

    reload_parser = commands.add_parser(
        "reload",
        aliases=["restart"],
        help="Restart the managed server service and verify /api/health, /api/ready, and doctor checks",
    )
    reload_parser.add_argument(
        "--install-dir",
        type=Path,
        default=None,
        help="Application install directory (default: auto-detected)",
    )
    reload_parser.add_argument(
        "--dir",
        type=str,
        default=argparse.SUPPRESS,
        help="Data directory override (default: from install-manifest.json or OS default)",
    )
    reload_parser.add_argument(
        "--service-mode",
        choices=["windows-task", "windows-nssm", "systemd", "none"],
        default=None,
        help="Service manager override",
    )
    reload_parser.add_argument(
        "--service-name",
        type=str,
        default=None,
        help="Scheduled Task / NSSM / systemd service name override",
    )
    reload_parser.add_argument(
        "--ready-url",
        type=str,
        default=None,
        help="Explicit /api/ready or base URL (default: from install-manifest.json or tester.toml)",
    )
    reload_parser.add_argument(
        "--ready-timeout",
        type=float,
        default=30.0,
        help="Seconds to wait for /api/ready after restart (default: 30)",
    )

    commands_parser = commands.add_parser(
        "commands",
        aliases=["hints"],
        help="Show copy-ready command hints by topic (serve, doctor, build, update, db, tools)",
    )
    commands_parser.add_argument(
        "topic",
        nargs="?",
        default=None,
        help="Optional topic filter: serve, doctor, build, update, db, tools",
    )

    tools_parser = commands.add_parser(
        "tools", help="Validate tool packages (tool.json)"
    )
    tools_commands = tools_parser.add_subparsers(dest="tools_command", required=True)
    validate_parser = tools_commands.add_parser(
        "validate", help="Validate tool.json files, or every <dir>/*/tool.json"
    )
    validate_parser.add_argument("paths", nargs="+", type=Path)
    schema_parser = tools_commands.add_parser(
        "schema", help="Print the tool.json JSON Schema"
    )
    schema_parser.add_argument("--out", type=Path, default=None, help="Write to a file")

    from server.backup.cli import add_db_subparser, db_cmd
    from server.install import add_install_subparser, install_cmd
    from server.plugins.cli import add_plugins_subparser, plugins_cmd
    from server.uninstall import add_uninstall_subparser, uninstall_cmd
    from server.update.cli import add_update_subparser, update_cmd

    add_db_subparser(commands)
    add_install_subparser(commands)
    add_plugins_subparser(commands)
    add_update_subparser(commands)
    add_uninstall_subparser(commands)

    args = parser.parse_args(argv)
    data_dir = getattr(args, "dir", None)
    if data_dir:
        resolved_dir = str(Path(data_dir).resolve())
        os.environ["HARSHA_DATA_DIR"] = resolved_dir
        os.environ["TESTER_DATA_DIR"] = resolved_dir

    shortcut_patch = getattr(args, "update", None) or getattr(args, "patch", None)
    if args.command is None and shortcut_patch is not None:
        from server.update.applier import apply_patch

        raise SystemExit(
            apply_patch(
                Path(shortcut_patch).resolve(),
                Path.cwd().resolve(),
                data_dir=Path(data_dir).resolve() if data_dir else None,
                verbose=bool(getattr(args, "verbose", False)),
            )
        )

    if args.command == "db":
        raise SystemExit(db_cmd(args))
    if args.command == "tools":
        raise SystemExit(tools_cmd(args))
    if args.command == "plugins":
        raise SystemExit(plugins_cmd(args))
    if args.command == "update":
        raise SystemExit(update_cmd(args))
    if args.command == "install":
        raise SystemExit(install_cmd(args))
    if args.command == "uninstall":
        raise SystemExit(uninstall_cmd(args))

    if args.command == "build":
        from server.build import run_build

        raise SystemExit(
            run_build(
                target=args.target,
                format=args.format,
                release=args.release,
                skip_frontend=args.skip_frontend,
                zip_output=args.zip,
                out_dir=args.out_dir,
                port=args.port,
                host=args.host,
                origin=args.origin,
                force=args.force,
                manifest_out=args.manifest_out,
                patch=args.patch,
                base_manifest=args.base,
                patch_out=args.out,
                signing_key=args.signing_key,
                key_id=args.key_id,
                cumulative=args.cumulative,
                verbose=args.verbose,
                clean=args.clean,
            )
        )
    if args.command == "dev":
        from server.dev import DEFAULT_API_PORT, run

        resolved_api_port = (
            args.api_port
            if args.api_port is not None
            else (getattr(args, "port", None) or DEFAULT_API_PORT)
        )
        raise SystemExit(
            run(
                api_port=resolved_api_port,
                web_port=getattr(args, "web_port", None),
                host=getattr(args, "host", None),
                data_dir=data_dir,
                reload=not args.no_reload,
                reset=getattr(args, "reset", False),
                totp=args.totp,
            )
        )
    if args.command is None or args.command == "serve":
        if getattr(args, "reset", False):
            from server.dev import reset_dev_environment

            print("Resetting Tester local data and starting fresh...")
            setup_token = reset_dev_environment()
            print("\n=======================================================")
            print("Tester setup token generated (valid for 1 hour):")
            print(f"  {setup_token}")
            print("=======================================================\n")
        totp = getattr(args, "totp", None)
        if totp is not None:
            from server.config import normalize_totp_mode

            normalized_totp = normalize_totp_mode(totp)
            os.environ["HARSHA_TOTP_MODE"] = normalized_totp
            os.environ["TESTER_TOTP_MODE"] = normalized_totp
        serve(
            host=getattr(args, "host", None),
            port=getattr(args, "port", None),
            reload=getattr(args, "reload", False),
        )
    elif args.command == "doctor":
        raise SystemExit(
            doctor(
                init=getattr(args, "init", False),
                verbose=bool(getattr(args, "verbose", False)),
            )
        )
    elif args.command in ("commands", "hints"):
        raise SystemExit(commands_cmd(getattr(args, "topic", None)))
    elif args.command in ("reload", "restart"):
        raise SystemExit(
            reload_cmd(
                install_dir_override=getattr(args, "install_dir", None),
                service_mode_override=getattr(args, "service_mode", None),
                service_name_override=getattr(args, "service_name", None),
                ready_url_override=getattr(args, "ready_url", None),
                ready_timeout=getattr(args, "ready_timeout", 30.0),
            )
        )
    elif args.command == "setup":
        raise SystemExit(setup_cmd(reset=getattr(args, "reset", False)))
    elif args.command == "reset-password":
        reset_password_cmd(args.email)


def tools_cmd(args: argparse.Namespace) -> int:
    import json

    from server.custom_tools.packages import (
        MANIFEST_FILE,
        load_manifest,
        manifest_schema,
    )
    from server.errors import TesterError

    if args.tools_command == "schema":
        text = json.dumps(manifest_schema(), indent=2)
        if args.out:
            args.out.parent.mkdir(parents=True, exist_ok=True)
            args.out.write_text(text + "\n", encoding="utf-8")
        else:
            print(text)
        return 0

    files: list[Path] = []
    for path in args.paths:
        if path.is_dir():
            direct = path / MANIFEST_FILE
            files.extend(
                [direct]
                if direct.is_file()
                else sorted(path.glob(f"*/{MANIFEST_FILE}"))
            )
        else:
            files.append(path)
    if not files:
        print("No tool.json files found.", file=sys.stderr)
        return 1

    failed = 0
    for file in files:
        try:
            manifest = load_manifest(file)
        except TesterError as exc:
            failed += 1
            print(f"FAIL {file}: {exc.message}")
            for field, problem in exc.fields.items():
                print(f"     {field}: {problem}")
            continue
        print(f"ok   {file}: {manifest.id}@{manifest.version}")
    return 1 if failed else 0


if __name__ == "__main__":
    main()
