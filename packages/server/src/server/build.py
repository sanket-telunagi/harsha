"""Tester Cargo-style Build & Release Packaging Orchestrator.

Enables building production-ready deployment targets via:
    uv run build --release --target <target> --format <format>
or
    uv run tester build --release --target <target> --format <format>
"""

from __future__ import annotations

import argparse
import concurrent.futures
import contextlib
import gc
import os
import shutil
import stat
import subprocess
import sys
import time
import zipfile
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

_src_dir = str(Path(__file__).resolve().parent.parent)
if _src_dir not in sys.path:
    sys.path.insert(0, _src_dir)

from server import __version__  # noqa: E402
from server.format import format_bytes, format_duration  # noqa: E402
from server.version import compute_release_version, get_git_commit_count, get_git_sha  # noqa: E402

TargetType = Literal[
    "windows-direct", "windows-proxy", "linux-systemd", "docker", "all"
]
FormatType = Literal["wheel", "portable", "standalone"]


VALID_TARGETS: tuple[TargetType, ...] = (
    "windows-direct",
    "windows-proxy",
    "linux-systemd",
    "docker",
    "all",
)
VALID_FORMATS: tuple[FormatType, ...] = ("wheel", "portable", "standalone")


@dataclass(frozen=True)
class BuildContext:
    repo_root: Path
    out_dir: Path
    target: TargetType
    format: FormatType
    release: bool
    skip_frontend: bool
    zip_output: bool
    port: int
    host: str
    origin: str
    force: bool = False
    verbose: bool = False


def _format_host_for_url(host: str) -> str:
    cleaned = host.strip()
    if ":" in cleaned and not cleaned.startswith("["):
        return f"[{cleaned}]"
    return cleaned


def _default_origin_for(host: str, port: int) -> str:
    cleaned = host.strip()
    if cleaned in ("", "0.0.0.0", "::", "127.0.0.1", "localhost", "::1"):
        return f"http://localhost:{port}"
    return f"http://{_format_host_for_url(cleaned)}:{port}"


def _format_allowed_origins(host: str, port: int, origin: str) -> list[str]:
    origins: list[str] = [origin]
    cleaned = host.strip()
    if cleaned in ("", "0.0.0.0", "::", "127.0.0.1", "localhost", "::1"):
        origins.extend(
            [
                f"http://localhost:{port}",
                f"http://127.0.0.1:{port}",
                f"http://[::1]:{port}",
            ]
        )
    else:
        origins.append(f"http://{_format_host_for_url(cleaned)}:{port}")
    return list(dict.fromkeys(origins))


def _remove_readonly(
    func: Callable[[str], Any], path: str, _excinfo: BaseException
) -> None:
    with contextlib.suppress(OSError):
        os.chmod(path, stat.S_IWRITE)
    func(path)


def _find_locking_processes(target_dir: Path) -> list[tuple[int, str, str]]:
    """Return (pid, name, path) for active processes executing or mapping files inside target_dir."""
    matches: list[tuple[int, str, str]] = []
    try:
        import psutil
    except ImportError:
        return matches

    resolved_target = os.path.normcase(str(target_dir.resolve()))
    prefix = resolved_target.rstrip("\\/") + os.sep
    for proc in psutil.process_iter(["pid", "name", "exe", "cmdline"]):
        if proc.pid <= 4:
            continue
        try:
            exe = proc.info.get("exe") or ""
            exe_norm = os.path.normcase(os.path.normpath(exe)) if os.path.isabs(exe) else ""
            if exe_norm and (exe_norm == resolved_target or exe_norm.startswith(prefix)):
                matches.append((proc.pid, proc.info.get("name") or "process", exe))
                continue
            cmdline = proc.info.get("cmdline") or []
            if any(
                resolved_target in os.path.normcase(str(arg))
                for arg in cmdline
                if arg
            ):
                matches.append(
                    (
                        proc.pid,
                        proc.info.get("name") or "process",
                        " ".join(str(a) for a in cmdline[:3]),
                    )
                )
                continue
            if os.name == "nt":
                for mmap in proc.memory_maps():
                    mp = os.path.normcase(os.path.abspath(mmap.path))
                    if mp.startswith(prefix):
                        matches.append(
                            (proc.pid, proc.info.get("name") or "process", mmap.path)
                        )
                        break
        except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess, OSError):
            continue
    return matches


def _remove_tree(path: Path, *, force: bool = False) -> None:
    """Remove a build directory tree, clearing read-only attributes and reporting locked processes."""
    if not path.exists():
        return

    # Fast native delete on Windows (much faster than shutil.rmtree on ~15,000 files).
    if os.name == "nt" and not force:
        import tempfile

        subprocess.run(
            ["cmd.exe", "/c", f'rmdir /s /q "{path}"'],
            cwd=tempfile.gettempdir(),
            capture_output=True,
            check=False,
        )
        if not path.exists():
            return

    last_exc: PermissionError | None = None
    for attempt in range(5):
        try:
            shutil.rmtree(path, onexc=_remove_readonly)
            return
        except PermissionError as exc:
            last_exc = exc
            if force and attempt == 0:
                locking = _find_locking_processes(path)
                if locking:
                    try:
                        import psutil

                        for pid, name, _ in locking:
                            print(
                                f"[*] Stopping process holding lock in {path.name}: {name} (PID {pid})",
                                flush=True,
                            )
                            with contextlib.suppress(psutil.Error):
                                psutil.Process(pid).terminate()
                        psutil.wait_procs(
                            [psutil.Process(pid) for pid, _, _ in locking if psutil.pid_exists(pid)],
                            timeout=3,
                        )
                        for pid, _, _ in locking:
                            with contextlib.suppress(psutil.Error):
                                p = psutil.Process(pid)
                                if p.is_running():
                                    p.kill()
                    except ImportError:
                        pass
            gc.collect()
            time.sleep(0.15 * (attempt + 1))

    locking = _find_locking_processes(path)
    if locking:
        details = "\n".join(
            f"  - PID {pid} ({name}): {proc_path}" for pid, name, proc_path in locking
        )
        pids_csv = ", ".join(str(pid) for pid, _, _ in locking)
        raise RuntimeError(
            f"Cannot clean output directory '{path}' because running process(es) still lock files inside it:\n"
            f"{details}\n"
            f"Stop those process(es) (e.g. `Stop-Process -Id {pids_csv} -Force` in PowerShell) "
            f"or re-run build with `--force`."
        ) from last_exc
    if last_exc is not None:
        raise last_exc


def get_repo_root() -> Path:
    # packages/server/src/server/build.py -> repo root is parents[4]
    return Path(__file__).resolve().parents[4]


def get_dir_size_bytes(directory: Path) -> int:
    total = 0
    if not directory.exists():
        return 0
    for root, _, files in os.walk(directory):
        for f in files:
            fp = Path(root) / f
            if fp.is_file() and not fp.is_symlink():
                total += fp.stat().st_size
    return total


def format_size(size_bytes: int) -> str:
    return format_bytes(size_bytes)


def _frontend_dirty_files(repo_root: Path) -> list[str]:
    """Return sorted list of modified/untracked files under web/ (excluding web/app/dist/)."""
    res = subprocess.run(
        ["git", "status", "--porcelain", "--", "web/", "bun.lock"],
        cwd=repo_root,
        capture_output=True,
        text=True,
        check=False,
    )
    if res.returncode != 0:
        return []
    files: list[str] = []
    for line in res.stdout.splitlines():
        path = line[3:].strip().replace("\\", "/")
        if path and not path.startswith("web/app/dist"):
            files.append(path)
    return sorted(files)


def _write_frontend_build_stamp(repo_root: Path, web_app_dist: Path) -> None:
    """Record git SHA and dirty web/ files so future builds never skip stale dist/."""
    import json

    stamp_path = web_app_dist / ".build-info.json"
    info = {
        "git_sha": get_git_sha(repo_root),
        "dirty_files": _frontend_dirty_files(repo_root),
        "built_at": time.time(),
    }
    with contextlib.suppress(OSError):
        stamp_path.write_text(json.dumps(info, indent=2), encoding="utf-8")


def _is_frontend_stale(repo_root: Path, index_html: Path) -> bool:
    import json

    dist_mtime = index_html.stat().st_mtime
    for candidate in (
        repo_root / "web" / "app" / "index.html",
        repo_root / "web" / "app" / "vite.config.ts",
        repo_root / "web" / "app" / "package.json",
        repo_root / "web" / "app" / "tsconfig.json",
        repo_root / "web" / "ui" / "package.json",
        repo_root / "bun.lock",
    ):
        if candidate.is_file() and candidate.stat().st_mtime > dist_mtime:
            return True
    for src_dir in (
        repo_root / "web" / "app" / "src",
        repo_root / "web" / "app" / "public",
        repo_root / "web" / "ui" / "src",
    ):
        if not src_dir.is_dir():
            continue
        for root, _, files in os.walk(src_dir):
            for name in files:
                if (Path(root) / name).stat().st_mtime > dist_mtime:
                    return True

    # Also verify git commit & dirty web/ state against the build stamp.
    stamp_path = index_html.parent / ".build-info.json"
    if not stamp_path.is_file():
        return True
    try:
        stamp = json.loads(stamp_path.read_text(encoding="utf-8"))
        current_sha = get_git_sha(repo_root)
        if str(stamp.get("git_sha") or "") != current_sha:
            return True
        if _frontend_dirty_files(repo_root) != sorted(stamp.get("dirty_files") or []):
            return True
    except Exception:
        return True

    return False


def build_frontend(repo_root: Path, skip_if_exists: bool = False) -> Path:
    web_app_dist = repo_root / "web" / "app" / "dist"
    index_html = web_app_dist / "index.html"

    if skip_if_exists and index_html.is_file():
        if _is_frontend_stale(repo_root, index_html):
            print(f"[!] Warning: {web_app_dist} is older than frontend source files; omit --skip-frontend to rebuild.")
        else:
            print(f"[*] Frontend already up-to-date at: {web_app_dist} (skipping vite build)")
        return web_app_dist

    # Try building with bun or npm if available
    web_app_dir = repo_root / "web" / "app"
    bun_bin = shutil.which("bun")
    npm_bin = shutil.which("npm")

    if bun_bin:
        print("[*] Compiling frontend SPA using Bun runtime & Vite (bun --bun)...")
        subprocess.run(
            [bun_bin, "run", "build"],
            cwd=web_app_dir,
            check=True,
        )
    elif npm_bin:
        print("[*] Compiling frontend SPA using npm & Vite...")
        subprocess.run([npm_bin, "run", "build"], cwd=web_app_dir, check=True)
    elif index_html.is_file():
        print(
            f"[*] Build tools (bun/npm) not in PATH; using existing frontend at: {web_app_dist}"
        )
    else:
        raise RuntimeError(
            "Frontend build failed: Neither 'bun' nor 'npm' is found in PATH, and "
            f"no pre-built {index_html} exists. Please build the frontend first."
        )

    if not index_html.is_file():
        raise RuntimeError(
            f"Expected compiled frontend at {index_html}, but it was not found."
        )

    _write_frontend_build_stamp(repo_root, web_app_dist)
    return web_app_dist


def build_wheel(repo_root: Path, destination_dir: Path) -> Path:
    """Builds a PEP-517 compliant wheel for packages/server."""
    destination_dir.mkdir(parents=True, exist_ok=True)
    server_dir = repo_root / "packages" / "server"

    # Try uv build first if available
    uv_bin = shutil.which("uv")
    if uv_bin:
        try:
            print("[*] Building server wheel using uv build...")
            subprocess.run(
                [uv_bin, "build", "--wheel", "--out-dir", str(destination_dir)],
                cwd=server_dir,
                check=True,
            )
            wheels = list(destination_dir.glob("server-*.whl"))
            if wheels:
                return wheels[0]
        except Exception as e:
            print(
                f"[!] uv build returned error ({e}), falling back to internal packager..."
            )

    # Fallback: assemble pure-python wheel directly using zipfile
    print("[*] Assembling pure-python wheel for server...")
    wheel_name = f"server-{__version__}-py3-none-any.whl"
    wheel_path = destination_dir / wheel_name

    src_server = server_dir / "src" / "server"
    with zipfile.ZipFile(wheel_path, "w", zipfile.ZIP_DEFLATED) as zf:
        # Add server package files
        for root, _, files in os.walk(src_server):
            for file in files:
                if file.endswith((".pyc", ".pyo")) or "__pycache__" in root:
                    continue
                file_path = Path(root) / file
                rel_path = file_path.relative_to(server_dir / "src")
                zf.write(file_path, str(rel_path).replace("\\", "/"))

        # Add dist-info metadata
        dist_info = f"server-{__version__}.dist-info"
        zf.writestr(
            f"{dist_info}/METADATA",
            "Metadata-Version: 2.1\n"
            "Name: server\n"
            f"Version: {__version__}\n"
            "Summary: Tester application server\n"
            "Requires-Python: >=3.14,<3.15\n",
        )
        zf.writestr(
            f"{dist_info}/WHEEL",
            "Wheel-Version: 1.0\n"
            f"Generator: tester-build ({__version__})\n"
            "Root-Is-Purelib: true\n"
            "Tag: py3-none-any\n",
        )
        zf.writestr(
            f"{dist_info}/entry_points.txt",
            "[console_scripts]\ntester = server.cli:main\nbuild = server.build:main\n",
        )

    return wheel_path


def export_requirements(repo_root: Path, destination_path: Path) -> None:
    """Exports production requirements list."""
    destination_path.parent.mkdir(parents=True, exist_ok=True)
    uv_bin = shutil.which("uv")
    if uv_bin:
        try:
            subprocess.run(
                [uv_bin, "export", "--frozen", "--no-dev", "-o", str(destination_path)],
                cwd=repo_root,
                check=True,
            )
            return
        except Exception:
            pass

    # Read dependencies directly from packages/server/pyproject.toml
    pyproject = repo_root / "packages" / "server" / "pyproject.toml"
    deps: list[str] = []
    if pyproject.is_file():
        content = pyproject.read_text(encoding="utf-8")
        in_deps = False
        for line in content.splitlines():
            line_s = line.strip()
            if line_s.startswith("dependencies = ["):
                in_deps = True
                continue
            if in_deps:
                if line_s.startswith("]"):
                    break
                dep = line_s.strip('", ')
                if dep:
                    deps.append(dep)

    if not deps:
        deps = [
            "anyio>=4.0",
            "apsw>=3.50",
            "argon2-cffi>=25.1",
            "asyncssh>=2.21",
            "blake3>=1.0",
            "cryptography>=45",
            "granian[reload]>=2.5",
            "httpcore>=1.0",
            "keyring>=25.6",
            "litestar>=2.17",
            "msgspec>=0.19",
            "platformdirs>=4.3",
            "psutil>=7.0",
            "pyotp>=2.9",
            "segno>=1.6",
            "uuid-utils>=0.11",
        ]

    destination_path.write_text("\n".join(deps) + "\n", encoding="utf-8")


def copy_portable_runtime(repo_root: Path, runtime_target_dir: Path) -> bool:
    """Copies relocatable standalone Python distribution into target."""
    runtime_target_dir.mkdir(parents=True, exist_ok=True)

    # 1. Look for uv cached standalone python
    appdata_uv = Path(os.environ.get("APPDATA", "")) / "uv" / "python"
    raw_candidates = list(appdata_uv.glob("cpython-3.14*-windows-x86_64-none"))
    if not raw_candidates:
        raw_candidates = list(appdata_uv.glob("cpython-3.13*-windows-x86_64-none"))
    if not raw_candidates:
        raw_candidates = list(appdata_uv.glob("cpython-3.12*-windows-x86_64-none"))

    candidates: list[Path] = []
    for c in raw_candidates:
        resolved = c.resolve()
        if (resolved / "python.exe").is_file():
            candidates.append(resolved)
        elif (c / "python.exe").is_file():
            candidates.append(c)

    if candidates:
        source_python = candidates[0]
        print(f"[*] Bundling relocatable Python runtime from: {source_python}")
        shutil.copytree(
            source_python,
            runtime_target_dir,
            dirs_exist_ok=True,
            ignore=shutil.ignore_patterns(
                "tcl",
                "include",
                "Doc",
                "*.pdb",
                "*.pyc",
                "*.pyo",
                "__pycache__",
                "pip",
                "pip-*.dist-info",
            ),
        )
        # Ensure server package is also copied into site-packages
        site_packages = runtime_target_dir / "Lib" / "site-packages"
        site_packages.mkdir(parents=True, exist_ok=True)
        src_server = repo_root / "packages" / "server" / "src" / "server"
        shutil.copytree(
            src_server,
            site_packages / "server",
            dirs_exist_ok=True,
            ignore=shutil.ignore_patterns("__pycache__", "*.pyc", "*.pyo"),
        )

        # Copy dependencies from current venv if present (excluding heavy dev tools & server editable files)
        curr_venv_site = repo_root / ".venv" / "Lib" / "site-packages"
        if curr_venv_site.is_dir():
            print("[*] Pre-bundling production site-packages into portable runtime...")
            dev_excludes = {
                "pyright",
                "pyrefly",
                "ty",
                "pytest",
                "_pytest",
                "ruff",
                "faker",
                "mypy",
                "pluggy",
                "iniconfig",
                "server",
                "pip",
                "setuptools",
                "wheel",
                "pyinstaller",
                "_pyinstaller_hooks_contrib",
                "pyinstaller_hooks_contrib",
                "altgraph",
                "pefile",
                "pywin32_ctypes",
            }
            copy_ignore = shutil.ignore_patterns("__pycache__", "*.pyc", "*.pyo", "*.pdb")
            for item in curr_venv_site.iterdir():
                name_lower = item.name.lower()
                if name_lower.startswith(("~", "__pycache__")):
                    continue
                if any(
                    name_lower == ex
                    or name_lower.startswith(f"{ex}-")
                    or name_lower.startswith(f"{ex}_")
                    for ex in dev_excludes
                ):
                    continue
                dest = site_packages / item.name
                try:
                    if item.is_dir():
                        shutil.copytree(
                            item, dest, dirs_exist_ok=True, ignore=copy_ignore
                        )
                    elif (
                        item.is_file()
                        and not dest.exists()
                        and item.suffix.lower() not in (".pyc", ".pyo", ".pdb")
                    ):
                        shutil.copy2(item, dest)
                except OSError as exc:
                    raise RuntimeError(
                        f"Failed to bundle Python package '{item.name}' into portable runtime: {exc}"
                    ) from exc

        required_pkgs = (
            "server",
            "litestar",
            "granian",
            "apsw",
            "cryptography",
            "argon2",
            "msgspec",
        )
        missing = [
            pkg
            for pkg in required_pkgs
            if not (site_packages / pkg).exists()
            and not any(site_packages.glob(f"{pkg}.*"))
        ]
        if missing:
            raise RuntimeError(
                "Portable runtime is missing required package(s): " + ", ".join(missing)
            )
        return True

    # 2. Fallback: Copy current venv directly
    curr_venv = repo_root / ".venv"
    if curr_venv.is_dir() and (curr_venv / "Scripts" / "python.exe").is_file():
        print(f"[*] Bundling active virtualenv as portable runtime from: {curr_venv}")
        shutil.copytree(curr_venv, runtime_target_dir, dirs_exist_ok=True)
        site_packages = runtime_target_dir / "Lib" / "site-packages"
        src_server = repo_root / "packages" / "server" / "src" / "server"
        shutil.copytree(src_server, site_packages / "server", dirs_exist_ok=True)
        return True

    return False


def _write_launcher_aliases(target_dir: Path) -> None:
    """Create harsha.exe / harsha.cmd primary aliases alongside tester.exe / tester.cmd."""
    tester_exe = target_dir / "tester.exe"
    harsha_exe = target_dir / "harsha.exe"
    if tester_exe.is_file():
        if harsha_exe.exists():
            harsha_exe.unlink()
        try:
            os.link(tester_exe, harsha_exe)
        except OSError:
            shutil.copy2(tester_exe, harsha_exe)
    tester_cmd = target_dir / "tester.cmd"
    harsha_cmd = target_dir / "harsha.cmd"
    if tester_cmd.is_file():
        shutil.copy2(tester_cmd, harsha_cmd)


def build_windows_launcher(repo_root: Path, target_dir: Path) -> Path:
    """Produces native Windows PE executables (tester.exe + harsha.exe alias) and batch launchers

    into target_dir so operators can run '.\\harsha.exe serve' or '.\\tester.exe serve' directly.
    """
    target_dir.mkdir(parents=True, exist_ok=True)
    target_exe = target_dir / "tester.exe"
    target_cmd = target_dir / "tester.cmd"

    # 1. Generate tester.cmd / harsha.cmd batch launcher wrappers
    cmd_content = (
        "@echo off\r\n"
        "setlocal\r\n"
        'set "ROOT_DIR=%~dp0"\r\n'
        'if exist "%ROOT_DIR%app\\runtime\\python.exe" (\r\n'
        '    set "PY_EXE=%ROOT_DIR%app\\runtime\\python.exe"\r\n'
        ') else if exist "%ROOT_DIR%runtime\\python.exe" (\r\n'
        '    set "PY_EXE=%ROOT_DIR%runtime\\python.exe"\r\n'
        ') else if exist "%ROOT_DIR%.venv\\Scripts\\python.exe" (\r\n'
        '    set "PY_EXE=%ROOT_DIR%.venv\\Scripts\\python.exe"\r\n'
        ") else (\r\n"
        '    set "PY_EXE=python.exe"\r\n'
        ")\r\n"
        'if exist "%ROOT_DIR%app\\dist" (\r\n'
        '    if "%TESTER_STATIC_DIR%"=="" set "TESTER_STATIC_DIR=%ROOT_DIR%app\\dist"\r\n'
        ")\r\n"
        '"%PY_EXE%" -m server.cli %*\r\n'
    )
    target_cmd.write_text(cmd_content, encoding="utf-8")
    shutil.copy2(target_cmd, target_dir / "harsha.cmd")

    # 2. Reuse up-to-date pre-compiled binary in repo cache if newer than launcher.go
    launcher_src = (
        repo_root
        / "packages"
        / "server"
        / "src"
        / "server"
        / "launcher"
        / "launcher.go"
    )
    precompiled_bin = repo_root / "packages" / "server" / "bin" / "tester.exe"

    if (
        precompiled_bin.is_file()
        and launcher_src.is_file()
        and precompiled_bin.stat().st_mtime >= launcher_src.stat().st_mtime
    ):
        print(
            f"[*] Reusing up-to-date Windows PE launcher: {precompiled_bin.name} ({format_size(precompiled_bin.stat().st_size)})"
        )
        if precompiled_bin.resolve() != target_exe.resolve():
            shutil.copy2(precompiled_bin, target_exe)
        _write_launcher_aliases(target_dir)
        return target_exe

    go_bin = shutil.which("go") or shutil.which("go.exe")
    if not go_bin:
        for p in (
            Path(os.environ.get("GOPATH", "")) / "bin" / "go.exe",
            Path(r"C:\Program Files\Go\bin\go.exe"),
        ):
            if p.is_file():
                go_bin = str(p)
                break

    if go_bin and launcher_src.is_file():
        try:
            print("[*] Compiling native Windows PE executable (tester.exe) via Go...")
            gocache = repo_root / ".gocache"
            gotmp = repo_root / ".gotmp"
            gocache.mkdir(parents=True, exist_ok=True)
            gotmp.mkdir(parents=True, exist_ok=True)

            env = dict(os.environ)
            env["GOCACHE"] = str(gocache)
            env["GOTMPDIR"] = str(gotmp)

            res = subprocess.run(
                [
                    go_bin,
                    "build",
                    "-ldflags=-s -w",
                    "-o",
                    str(target_exe),
                    str(launcher_src),
                ],
                cwd=repo_root,
                capture_output=True,
                text=True,
                env=env,
            )
            if res.returncode == 0 and target_exe.is_file():
                try:
                    precompiled_bin.parent.mkdir(parents=True, exist_ok=True)
                    if precompiled_bin.resolve() != target_exe.resolve():
                        shutil.copy2(target_exe, precompiled_bin)
                except Exception as exc:
                    print(f"[!] Warning: could not update cached launcher {precompiled_bin.name}: {exc}")
                print(
                    f"[OK] Native PE binary compiled: {target_exe.name} + harsha.exe alias ({format_size(target_exe.stat().st_size)})"
                )
                _write_launcher_aliases(target_dir)
                return target_exe
            else:
                print(f"[!] Go build note: {res.stderr.strip()}")
        except Exception as e:
            print(f"[!] Could not compile launcher via Go ({e})")

    # 3. Fallback to pre-compiled binary if available
    if precompiled_bin.is_file():
        print(
            f"[*] Copying pre-compiled native Windows PE executable: {precompiled_bin.name}"
        )
        if precompiled_bin.resolve() != target_exe.resolve():
            shutil.copy2(precompiled_bin, target_exe)
        _write_launcher_aliases(target_dir)
        return target_exe

    return target_cmd


def build_standalone_executable(
    repo_root: Path, target_dir: Path, skip_frontend: bool = True
) -> Path:
    """Compiles the complete application into a single standalone tester.exe binary."""
    target_dir.mkdir(parents=True, exist_ok=True)
    frontend_dist = build_frontend(repo_root, skip_if_exists=skip_frontend)

    # Entrypoint script
    entry_point = repo_root / "packages" / "server" / "src" / "server" / "__main__.py"
    migrations_dir = (
        repo_root / "packages" / "server" / "src" / "server" / "database" / "migrations"
    )

    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--onefile",
        "--name=tester",
        f"--distpath={target_dir}",
        f"--workpath={repo_root / 'build' / 'pyinstaller'}",
        f"--specpath={repo_root / 'build' / 'spec'}",
        f"--add-data={frontend_dist};web/app/dist",
        f"--add-data={migrations_dir};server/database/migrations",
        "--collect-all=litestar",
        "--collect-all=granian",
        "--collect-all=apsw",
        "--collect-all=cryptography",
        "--collect-all=argon2",
        "--collect-all=segno",
        "--hidden-import=msgspec",
        "--hidden-import=server.cli",
        "--hidden-import=server.app",
        "--hidden-import=anyio._backends._asyncio",
        str(entry_point),
    ]

    print("[*] Compiling single-file binary tester.exe via PyInstaller...")
    print(f"[*] Command: {' '.join(str(c) for c in cmd)}")
    subprocess.run(cmd, cwd=repo_root, check=True)

    exe_path = target_dir / ("tester.exe" if sys.platform == "win32" else "tester")
    if not exe_path.is_file():
        raise RuntimeError(
            f"PyInstaller finished but expected executable not found at {exe_path}"
        )

    print(
        f"[OK] Standalone binary compiled successfully: {exe_path} ({format_size(exe_path.stat().st_size)})"
    )
    return exe_path


def generate_windows_direct(ctx: BuildContext, target_dir: Path) -> None:
    """Builds Windows-Direct (Zero Caddy, Zero NSSM) target."""
    app_dir = target_dir / "app"
    scripts_dir = target_dir / "scripts"
    config_dir = target_dir / "config"

    app_dir.mkdir(parents=True, exist_ok=True)
    scripts_dir.mkdir(parents=True, exist_ok=True)
    config_dir.mkdir(parents=True, exist_ok=True)

    # 1. Copy Frontend
    frontend_dist = build_frontend(ctx.repo_root, ctx.skip_frontend)
    shutil.copytree(frontend_dist, app_dir / "dist", dirs_exist_ok=True)

    # 1b. Bundle in-tree tool packages and plugin templates for portable mode
    for extra_name in ("tools", "plugin-templates"):
        extra_src = ctx.repo_root / extra_name
        if extra_src.is_dir():
            shutil.copytree(
                extra_src,
                app_dir / extra_name,
                dirs_exist_ok=True,
                ignore=shutil.ignore_patterns("__pycache__", "*.pyc", "*.pyo", "node_modules"),
            )

    # 2. Build / Place Native Windows PE Launcher (tester.exe) & Batch script (tester.cmd)
    build_windows_launcher(ctx.repo_root, target_dir)

    # 3. Package Backend according to Format
    if ctx.format == "wheel":
        wheel_dir = app_dir / "wheel"
        build_wheel(ctx.repo_root, wheel_dir)
        export_requirements(ctx.repo_root, wheel_dir / "requirements.txt")
    elif ctx.format == "portable":
        copy_portable_runtime(ctx.repo_root, app_dir / "runtime")
    elif ctx.format == "standalone":
        # Compile true single-file standalone tester.exe binary (frontend already built above)
        build_standalone_executable(ctx.repo_root, target_dir, skip_frontend=True)

    # 3. Generate scripts
    # install-task.ps1
    python_exec_block = (
        '    $pythonExe = "$InstallDir\\app\\runtime\\python.exe"\n'
        if ctx.format in ("portable", "standalone")
        else (
            "    # Create virtual environment using system Python\n"
            "    $systemPython = (Get-Command python.exe -ErrorAction SilentlyContinue).Source\n"
            '    if (-not $systemPython) { throw "Python 3.12+ not found in system PATH." }\n'
            '    Write-Host "[*] Creating virtual environment at $InstallDir\\.venv..." -ForegroundColor Cyan\n'
            '    & $systemPython -m venv "$InstallDir\\.venv"\n'
            '    $pythonExe = "$InstallDir\\.venv\\Scripts\\python.exe"\n'
            '    Write-Host "[*] Installing Tester Server wheel..." -ForegroundColor Cyan\n'
            "    & $pythonExe -m pip install --upgrade pip\n"
            '    & $pythonExe -m pip install (Get-Item "$InstallDir\\app\\wheel\\server-*.whl").FullName\n'
        )
    )

    install_ps1 = f"""# Tester Automated Windows Installer (delegates to tester.exe install when available)
# Target: windows-direct (Zero-Proxy Standalone) | Format: {ctx.format}
[CmdletBinding()]
param(
    [string]$InstallDir = "C:\\TesterApp",
    [string]$DataDir    = "C:\\TesterData",
    [Alias("Host")]
    [string]$BindHost   = "{ctx.host}",
    [int]$Port          = {ctx.port},
    [string]$TaskName   = "TesterServer",
    [switch]$Portable,
    [switch]$VerboseOutput,
    [switch]$DryRun,
    [switch]$Yes
)

$ErrorActionPreference = "Stop"

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$sourceRoot = Split-Path -Parent $scriptDir
$sourceExe = @("harsha.exe", "tester.exe") | ForEach-Object {{ Join-Path $sourceRoot $_ }} | Where-Object {{ Test-Path $_ }} | Select-Object -First 1

# Preferred path: delegate to interactive, atomic `harsha.exe install` (or `tester.exe install`)
if ($sourceExe) {{
    $installArgs = @("install", "--source-dir", $sourceRoot)
    if ($PSBoundParameters.ContainsKey("InstallDir")) {{ $installArgs += @("--install-dir", $InstallDir) }}
    if ($PSBoundParameters.ContainsKey("DataDir"))    {{ $installArgs += @("--dir", $DataDir) }}
    if ($PSBoundParameters.ContainsKey("BindHost"))   {{ $installArgs += @("--host", $BindHost) }}
    if ($PSBoundParameters.ContainsKey("Port"))       {{ $installArgs += @("--port", "$Port") }}
    if ($PSBoundParameters.ContainsKey("TaskName"))   {{ $installArgs += @("--task-name", $TaskName) }}
    if ($Portable)      {{ $installArgs += @("--mode", "portable") }}
    if ($VerboseOutput) {{ $installArgs += "-v" }}
    if ($DryRun)        {{ $installArgs += "--dry-run" }}
    if ($Yes)           {{ $installArgs += "--yes" }}
    & $sourceExe @installArgs
    exit $LASTEXITCODE
}}

# Fallback path when tester.exe is not present (requires Administrator for service install)
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {{
    Write-Error "This script must be executed in an elevated PowerShell session (Run as Administrator)."
    exit 1
}}

Write-Host "==========================================================" -ForegroundColor Green
Write-Host "  Installing Tester Server (windows-direct / {ctx.format})" -ForegroundColor Green
Write-Host "==========================================================" -ForegroundColor Green

# 1. Stop existing task before overwriting files
Write-Host "[1/7] Stopping any existing scheduled task '$TaskName'..." -ForegroundColor Cyan
Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
Start-Sleep -Seconds 1

# 2. Create directories
Write-Host "[2/7] Creating deployment directories..." -ForegroundColor Cyan
New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
New-Item -ItemType Directory -Path $DataDir -Force | Out-Null
New-Item -ItemType Directory -Path "$DataDir\\workbooks" -Force | Out-Null
New-Item -ItemType Directory -Path "$DataDir\\logs" -Force | Out-Null

# 3. Copy application files safely (remove existing target dir first to avoid PS app\\app nesting)
Write-Host "[3/7] Copying application assets to $InstallDir..." -ForegroundColor Cyan
foreach ($entry in @("app", "config", "scripts")) {{
    $src = Join-Path $sourceRoot $entry
    $dst = Join-Path $InstallDir $entry
    if (Test-Path $src) {{
        if (Test-Path $dst) {{ Remove-Item $dst -Recurse -Force }}
        Copy-Item $src $dst -Recurse -Force
    }}
}}
foreach ($file in @("harsha.exe", "harsha.cmd", "tester.exe", "tester.cmd", "release-info.json", "trusted-keys.json", "manifest.json")) {{
    $src = Join-Path $sourceRoot $file
    if (Test-Path $src) {{ Copy-Item $src (Join-Path $InstallDir $file) -Force }}
}}

# 4. Setup Python runtime
Write-Host "[4/7] Configuring Python runtime..." -ForegroundColor Cyan
{python_exec_block}

# 5. Generate encryption data-key and harden ACLs (SYSTEM + Administrators SIDs)
Write-Host "[5/7] Checking encryption data-key and ACLs..." -ForegroundColor Cyan
$keyPath = "$DataDir\\data-key"
if (-not (Test-Path $keyPath)) {{
    $bytes = New-Object byte[] 32
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    [System.IO.File]::WriteAllBytes($keyPath, $bytes)
    Write-Host "  -> Generated 32-byte secret data-key at $keyPath" -ForegroundColor Green
}} else {{
    Write-Host "  -> Existing data-key found at $keyPath" -ForegroundColor Gray
}}
& icacls $DataDir /inheritance:r /grant:r "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" | Out-Null
& icacls $keyPath /inheritance:r /grant:r "*S-1-5-18:F" "*S-1-5-32-544:F" | Out-Null

# 6. Copy configuration template if not present, applying chosen Host and Port
Write-Host "[6/7] Checking tester.toml configuration and firewall..." -ForegroundColor Cyan
$configPath = "$DataDir\\tester.toml"
$urlHost = if ($BindHost -in @("0.0.0.0", "::", "")) {{ "localhost" }} elseif ($BindHost -match ":" -and -not $BindHost.StartsWith("[")) {{ "[$BindHost]" }} else {{ $BindHost }}
$primaryOrigin = "http://${{urlHost}}:$Port"
$originList = @("`"$primaryOrigin`"")
if ($BindHost -in @("0.0.0.0", "::", "", "127.0.0.1", "localhost", "::1")) {{
    if ($primaryOrigin -ne "http://localhost:$Port") {{ $originList += "`"http://localhost:$Port`"" }}
    if ($primaryOrigin -ne "http://127.0.0.1:$Port") {{ $originList += "`"http://127.0.0.1:$Port`"" }}
    if ($primaryOrigin -ne "http://[::1]:$Port") {{ $originList += "`"http://[::1]:$Port`"" }}
}}
$allowedOriginsToml = "[" + ($originList -join ", ") + "]"
if (-not (Test-Path $configPath)) {{
    $tmpl = Get-Content "$InstallDir\\config\\tester.toml.template" -Raw
    $tmpl = [regex]::Replace($tmpl, '(?m)^host\\s*=.*$', "host = `"$BindHost`"")
    $tmpl = [regex]::Replace($tmpl, '(?m)^port\\s*=.*$', "port = $Port")
    $tmpl = [regex]::Replace($tmpl, '(?m)^origin\\s*=.*$', "origin = `"$primaryOrigin`"")
    $tmpl = [regex]::Replace($tmpl, '(?m)^allowed_origins\\s*=\\s*\\[(?:"[^"]*"|''[^'']*''|#[^\\r\\n]*|[^\\]"''#])*\\]', "allowed_origins = $allowedOriginsToml")
    [System.IO.File]::WriteAllText($configPath, $tmpl, [System.Text.UTF8Encoding]::new($false))
    Write-Host "  -> Created configuration at $configPath (host=$BindHost, port=$Port)" -ForegroundColor Green
}} else {{
    Write-Host "  -> Existing configuration found at $configPath" -ForegroundColor Gray
}}

# Remove stale Tester firewall rules on old ports before creating the current rule
Get-NetFirewallRule -DisplayName "Tester Standalone Web Server (Port *)" -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue | Out-Null
$ruleName = "Tester Standalone Web Server (Port $Port)"
New-NetFirewallRule -DisplayName $ruleName -Direction Inbound -LocalPort $Port -Protocol TCP -Action Allow | Out-Null

# Write runner script (do NOT hardcode TESTER_STATIC_DIR or --host/--port so launcher.go & tester.toml stay authoritative)
$runnerScript = "$InstallDir\\run-server.ps1"
$runnerBody = @"
`$env:TESTER_DATA_DIR = "$DataDir"
`$env:TESTER_DATA_KEY_FILE = "$keyPath"
`$env:PYTHONUNBUFFERED = "1"
Set-Location "$InstallDir"
if (Test-Path "$InstallDir\\harsha.exe") {{
    & "$InstallDir\\harsha.exe" serve --dir "$DataDir" *>> "$DataDir\\logs\\server.log"
}} elseif (Test-Path "$InstallDir\\tester.exe") {{
    & "$InstallDir\\tester.exe" serve --dir "$DataDir" *>> "$DataDir\\logs\\server.log"
}} else {{
    `$env:TESTER_STATIC_DIR = "$InstallDir\\app\\dist"
    & "$pythonExe" -m server.cli serve --dir "$DataDir" *>> "$DataDir\\logs\\server.log"
}}
"@
[System.IO.File]::WriteAllText($runnerScript, $runnerBody, [System.Text.UTF8Encoding]::new($false))

$adminScript = "$InstallDir\\setup-admin.ps1"
$adminBody = @"
`$env:TESTER_DATA_DIR = "$DataDir"
`$env:TESTER_DATA_KEY_FILE = "$keyPath"
`$port = $Port
`$cfgPath = "$DataDir\\tester.toml"
if (Test-Path `$cfgPath) {{
    `$cfgText = Get-Content `$cfgPath -Raw
    if (`$cfgText -match '(?m)^port\\s*=\\s*(\\d+)') {{ `$port = [int]`$matches[1] }}
}}
if (Test-Path "$InstallDir\\harsha.exe") {{
    & "$InstallDir\\harsha.exe" setup --dir "$DataDir"
}} elseif (Test-Path "$InstallDir\\tester.exe") {{
    & "$InstallDir\\tester.exe" setup --dir "$DataDir"
}} else {{
    & "$pythonExe" -m server.cli setup --dir "$DataDir"
}}
Write-Host "``nOpen locally on this server: http://127.0.0.1:`$port/setup (or http://localhost:`$port/setup)" -ForegroundColor Green
Write-Host "Remote server? Forward the port via SSH: ssh -L `$port`:127.0.0.1:`$port <user>@<server>" -ForegroundColor Yellow
"@
[System.IO.File]::WriteAllText($adminScript, $adminBody, [System.Text.UTF8Encoding]::new($false))

# Write install-manifest.json (UTF-8 without BOM so Python/Go JSON parsers accept it)
$manifestJson = @{{
    manifest_version = 1
    mode             = "service"
    install_dir      = $InstallDir
    data_dir         = $DataDir
    key_file         = $keyPath
    host             = $BindHost
    port             = $Port
    origin           = $primaryOrigin
    task_name        = $TaskName
    service_name     = $TaskName
    firewall_rule    = $ruleName
    installed_at     = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
}} | ConvertTo-Json
[System.IO.File]::WriteAllText("$InstallDir\\install-manifest.json", $manifestJson, [System.Text.UTF8Encoding]::new($false))

# 7. Register and start Windows Task Scheduler task, then verify /api/ready
Write-Host "[7/7] Registering Windows Task Scheduler task '$TaskName' and verifying readiness..." -ForegroundColor Cyan
Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$runnerScript`""
$trigger = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId "NT AUTHORITY\\SYSTEM" -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit (New-TimeSpan -Days 0)
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description "Tester Standalone Web & MCP Application Server" -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName

$probeHost = if ($BindHost -in @("0.0.0.0", "")) {{ "127.0.0.1" }} elseif ($BindHost -eq "::") {{ "[::1]" }} else {{ $urlHost }}
$readyUrl = "http://${{probeHost}}:$Port/api/ready"
$healthy = $false
for ($i = 0; $i -lt 60; $i++) {{
    try {{
        $resp = Invoke-WebRequest -Uri $readyUrl -UseBasicParsing -TimeoutSec 2
        if ($resp.StatusCode -ge 200 -and $resp.StatusCode -lt 300) {{ $healthy = $true; break }}
    }} catch {{}}
    Start-Sleep -Milliseconds 500
}}
if (-not $healthy) {{
    Write-Error "Server did not become ready at $readyUrl within 30s."
    if (Test-Path "$DataDir\\logs\\server.log") {{
        Write-Host "--- Last 30 lines of server.log ---" -ForegroundColor Yellow
        Get-Content "$DataDir\\logs\\server.log" -Tail 30
    }}
    exit 1
}}

Write-Host "`nSUCCESS! Tester Server is healthy on $primaryOrigin." -ForegroundColor Green
Write-Host "Next step: Run setup-admin to generate your First Administrator setup link:" -ForegroundColor Yellow
Write-Host "  & `"$adminScript`"" -ForegroundColor Cyan
"""
    (scripts_dir / "install-task.ps1").write_text(install_ps1, encoding="utf-8")

    # uninstall-task.ps1
    uninstall_ps1 = f"""# Tester Uninstaller for Windows (delegates to tester.exe uninstall when available)
[CmdletBinding()]
param(
    [string]$InstallDir = "C:\\TesterApp",
    [string]$DataDir    = "",
    [string]$TaskName   = "TesterServer",
    [int]$Port          = {ctx.port},
    [switch]$VerboseOutput,
    [switch]$DryRun
)
$localRoot = Split-Path -Parent $PSScriptRoot
$candidates = @(
    (Join-Path $InstallDir "harsha.exe"),
    (Join-Path $InstallDir "tester.exe"),
    (Join-Path $localRoot "harsha.exe"),
    (Join-Path $localRoot "tester.exe")
)
$testerExe = $candidates | Where-Object {{ Test-Path $_ }} | Select-Object -First 1
if ($testerExe) {{
    $uArgs = @("uninstall")
    if ($PSBoundParameters.ContainsKey("InstallDir")) {{ $uArgs += @("--install-dir", $InstallDir) }}
    if ($DataDir)       {{ $uArgs += @("--dir", $DataDir) }}
    if ($PSBoundParameters.ContainsKey("TaskName"))   {{ $uArgs += @("--service-name", $TaskName) }}
    if ($PSBoundParameters.ContainsKey("Port"))       {{ $uArgs += @("--port", "$Port") }}
    if ($VerboseOutput) {{ $uArgs += "-v" }}
    if ($DryRun)        {{ $uArgs += "--dry-run" }}
    & $testerExe @uArgs
    exit $LASTEXITCODE
}}

Write-Host "Stopping and removing scheduled task '$TaskName'..." -ForegroundColor Yellow
Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
Remove-NetFirewallRule -DisplayName "Tester Standalone Web Server (Port $Port)" -ErrorAction SilentlyContinue
Get-NetFirewallRule -DisplayName "Tester Standalone Web Server (Port *)" -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue
Write-Host "Tester scheduled task and firewall rule removed." -ForegroundColor Green
"""
    (scripts_dir / "uninstall-task.ps1").write_text(uninstall_ps1, encoding="utf-8")

    # run-server.ps1
    run_server_ps1 = f"""# Tester Direct Runner
param(
    [string]$DataDir = "C:\\TesterData",
    [Alias("Host")]
    [string]$BindHost = "{ctx.host}",
    [int]$Port       = {ctx.port}
)
$root = Split-Path -Parent $PSScriptRoot
$manifestPath = Join-Path $root "install-manifest.json"
if (Test-Path $manifestPath) {{
    try {{
        $manifest = Get-Content $manifestPath -Raw | ConvertFrom-Json
        if (-not $PSBoundParameters.ContainsKey("DataDir") -and $manifest.data_dir) {{ $DataDir = $manifest.data_dir }}
        if (-not $PSBoundParameters.ContainsKey("BindHost") -and $manifest.host) {{ $BindHost = $manifest.host }}
        if (-not $PSBoundParameters.ContainsKey("Port") -and $manifest.port) {{ $Port = [int]$manifest.port }}
    }} catch {{}}
}}
$env:TESTER_DATA_DIR = $DataDir
$env:TESTER_DATA_KEY_FILE = "$DataDir\\data-key"
$env:PYTHONUNBUFFERED = "1"
$logFile = "$DataDir\\logs\\server.log"

$serveArgs = @("--dir", $DataDir)
if ($PSBoundParameters.ContainsKey("BindHost")) {{ $serveArgs += @("--host", $BindHost) }}
if ($PSBoundParameters.ContainsKey("Port")) {{ $serveArgs += @("--port", "$Port") }}

$cliExe = @("harsha.exe", "tester.exe") | ForEach-Object {{ Join-Path $root $_ }} | Where-Object {{ Test-Path $_ }} | Select-Object -First 1
if ($cliExe) {{
    & $cliExe @serveArgs *>> $logFile
}} else {{
    $env:TESTER_STATIC_DIR = (Join-Path $root "app\\dist")
    $pythonExe = Join-Path $root "app\\runtime\\python.exe"
    if (-not (Test-Path $pythonExe)) {{
        $pythonExe = Join-Path $root ".venv\\Scripts\\python.exe"
    }}
    if (-not (Test-Path $pythonExe)) {{
        $pythonExe = "C:\\TesterApp\\.venv\\Scripts\\python.exe"
    }}
    & $pythonExe -m server.cli @serveArgs *>> $logFile
}}
"""
    (scripts_dir / "run-server.ps1").write_text(run_server_ps1, encoding="utf-8")

    # setup-firewall.ps1
    firewall_ps1 = f"""# Open TCP port in Windows Defender Firewall
param([int]$Port = {ctx.port})
New-NetFirewallRule -DisplayName "Tester Standalone Web Server (Port $Port)" `
    -Direction Inbound -LocalPort $Port -Protocol TCP -Action Allow
"""
    (scripts_dir / "setup-firewall.ps1").write_text(firewall_ps1, encoding="utf-8")

    # generate-key.ps1
    gen_key_ps1 = """# Generate 32-byte secret encryption key
param([string]$KeyPath = "C:\\TesterData\\data-key")
$bytes = New-Object byte[] 32
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
[System.IO.File]::WriteAllBytes($KeyPath, $bytes)
Write-Host "Generated secret data-key at $KeyPath" -ForegroundColor Green
"""
    (scripts_dir / "generate-key.ps1").write_text(gen_key_ps1, encoding="utf-8")

    # setup-admin.ps1
    admin_ps1 = f"""# Generate Initial Setup Token for Administrator Onboarding
param(
    [string]$InstallDir = "C:\\TesterApp",
    [string]$DataDir    = "C:\\TesterData",
    [Alias("Host")]
    [string]$BindHost   = "{ctx.host}",
    [int]$Port          = {ctx.port}
)

$scriptDir = $PSScriptRoot
$localRoot = Split-Path -Parent $scriptDir

# If running from an installed/extracted folder, prefer it when explicit -InstallDir wasn't passed
if (-not $PSBoundParameters.ContainsKey("InstallDir")) {{
    if ((Test-Path "$localRoot\\harsha.exe") -or (Test-Path "$localRoot\\tester.exe") -or (Test-Path "$localRoot\\app\\runtime\\python.exe")) {{
        $InstallDir = $localRoot
    }}
}}

# Auto-detect custom data_dir/key_file/port from install-manifest.json when not overridden
$manifestPath = Join-Path $InstallDir "install-manifest.json"
if (-not (Test-Path $manifestPath)) {{
    $manifestPath = Join-Path $localRoot "install-manifest.json"
}}
$keyFile = "$DataDir\\data-key"
if (Test-Path $manifestPath) {{
    try {{
        $manifest = Get-Content $manifestPath -Raw | ConvertFrom-Json
        if (-not $PSBoundParameters.ContainsKey("DataDir") -and $manifest.data_dir) {{ $DataDir = $manifest.data_dir }}
        if (-not $PSBoundParameters.ContainsKey("BindHost") -and $manifest.host) {{ $BindHost = $manifest.host }}
        if (-not $PSBoundParameters.ContainsKey("Port") -and $manifest.port) {{ $Port = [int]$manifest.port }}
        if ($manifest.key_file) {{ $keyFile = $manifest.key_file }}
        else {{ $keyFile = "$DataDir\\data-key" }}
    }} catch {{}}
}}
$cfgPath = Join-Path $DataDir "tester.toml"
if (-not $PSBoundParameters.ContainsKey("Port") -and (Test-Path $cfgPath)) {{
    try {{
        $cfgText = Get-Content $cfgPath -Raw
        if ($cfgText -match '(?m)^port\\s*=\\s*(\\d+)') {{ $Port = [int]$matches[1] }}
    }} catch {{}}
}}

$env:TESTER_DATA_DIR = $DataDir
$env:TESTER_DATA_KEY_FILE = $keyFile

$cliExe = @("harsha.exe", "tester.exe") | ForEach-Object {{ Join-Path $InstallDir $_ }} | Where-Object {{ Test-Path $_ }} | Select-Object -First 1
$pythonExe = "$InstallDir\\app\\runtime\\python.exe"
if (-not (Test-Path $pythonExe)) {{
    $pythonExe = "$InstallDir\\.venv\\Scripts\\python.exe"
}}

if ($cliExe) {{
    & $cliExe setup --dir $DataDir
}} elseif (Test-Path $pythonExe) {{
    & $pythonExe -m server.cli setup --dir $DataDir
}} else {{
    Write-Error "Could not find harsha.exe, tester.exe, or python.exe in '$InstallDir'."
    Write-Host "If you installed Harsha to a custom folder, please pass -InstallDir and -DataDir, for example:" -ForegroundColor Yellow
    Write-Host "  .\\setup-admin.ps1 -InstallDir `"<YourInstallDir>`" -DataDir `"<YourDataDir>`"" -ForegroundColor Cyan
    exit 1
}}

Write-Host "`nOpen locally on this server: http://127.0.0.1:$Port/setup (or http://localhost:$Port/setup)" -ForegroundColor Green
Write-Host "Remote server? Forward the port via SSH: ssh -L $Port`:127.0.0.1:$Port <user>@<server>" -ForegroundColor Yellow
"""
    (scripts_dir / "setup-admin.ps1").write_text(admin_ps1, encoding="utf-8")

    # backup-database.ps1
    backup_ps1 = """# Automated SQLite Hot-Backup Script
param(
    [string]$DataDir   = "C:\\TesterData",
    [string]$BackupDir = "D:\\TesterBackups"
)
$timestamp = Get-Date -Format "yyyy-MM-dd_HHmm"
$dest = "$BackupDir\\$timestamp"
New-Item -ItemType Directory -Path $dest -Force | Out-Null

Write-Host "Backing up database to $dest..." -ForegroundColor Cyan
& sqlite3.exe "$DataDir\\tester.sqlite3" ".backup '$dest\\tester.sqlite3'"
Copy-Item "$DataDir\\data-key" "$dest\\data-key"
Copy-Item "$DataDir\\tester.toml" "$dest\\tester.toml"
if (Test-Path "$DataDir\\workbooks") {
    Copy-Item "$DataDir\\workbooks" "$dest\\workbooks" -Recurse
}
Write-Host "Backup completed successfully." -ForegroundColor Green
"""
    (scripts_dir / "backup-database.ps1").write_text(backup_ps1, encoding="utf-8")

    # config/tester.toml.template
    allowed_origins_toml = ",\n    ".join(
        f'"{o}"' for o in _format_allowed_origins(ctx.host, ctx.port, ctx.origin)
    )
    toml_template = f"""# ===================================================================
# Tester Direct Standalone Production Configuration
# ===================================================================
host = "{ctx.host}"
port = {ctx.port}
origin = "{ctx.origin}"
allowed_origins = [
    {allowed_origins_toml}
]
cookie_secure = false
dev_mode = false
totp_mode = "all"

[argon2]
time_cost = 2
memory_cost_kib = 19456
parallelism = 1
"""
    (config_dir / "tester.toml.template").write_text(toml_template, encoding="utf-8")


def generate_windows_proxy(ctx: BuildContext, target_dir: Path) -> None:
    """Builds Windows-Proxy (NSSM + Caddy / IIS) target."""
    app_dir = target_dir / "app"
    scripts_dir = target_dir / "scripts"
    config_dir = target_dir / "config"

    app_dir.mkdir(parents=True, exist_ok=True)
    scripts_dir.mkdir(parents=True, exist_ok=True)
    config_dir.mkdir(parents=True, exist_ok=True)

    frontend_dist = build_frontend(ctx.repo_root, ctx.skip_frontend)
    shutil.copytree(frontend_dist, app_dir / "dist", dirs_exist_ok=True)

    # Build / Place Native Windows PE Launcher (tester.exe) & Batch script (tester.cmd)
    build_windows_launcher(ctx.repo_root, target_dir)

    wheel_dir = app_dir / "wheel"
    build_wheel(ctx.repo_root, wheel_dir)
    export_requirements(ctx.repo_root, wheel_dir / "requirements.txt")

    proxy_bind_host = (
        "127.0.0.1" if ctx.host.strip() in ("", "0.0.0.0", "::") else ctx.host.strip()
    )
    proxy_connect_host = _format_host_for_url(proxy_bind_host)

    # Caddyfile
    caddyfile = f"""tester.example.com {{
    header {{
        Strict-Transport-Security "max-age=31536000; includeSubDomains"
        X-Content-Type-Options "nosniff"
        X-Frame-Options "DENY"
    }}
    handle /api/* {{
        reverse_proxy {proxy_connect_host}:{ctx.port}
    }}
    handle /mcp* {{
        reverse_proxy {proxy_connect_host}:{ctx.port}
    }}
    handle {{
        root * C:\\TesterApp\\app\\dist
        try_files {{path}} /index.html
        file_server
    }}
}}
"""
    (scripts_dir / "Caddyfile").write_text(caddyfile, encoding="utf-8")

    # web.config for IIS
    web_config = f"""<?xml version="1.0" encoding="UTF-8"?>
<configuration>
  <system.webServer>
    <rewrite>
      <rules>
        <rule name="API" stopProcessing="true">
          <match url="^api/(.*)" />
          <action type="Rewrite" url="http://{proxy_connect_host}:{ctx.port}/api/{{R:1}}" />
        </rule>
        <rule name="MCP" stopProcessing="true">
          <match url="^mcp(.*)" />
          <action type="Rewrite" url="http://{proxy_connect_host}:{ctx.port}/mcp{{R:1}}" />
        </rule>
        <rule name="SPA" stopProcessing="true">
          <match url=".*" />
          <conditions logicalGrouping="MatchAll">
            <add input="{{REQUEST_FILENAME}}" matchType="IsFile" negate="true" />
            <add input="{{REQUEST_FILENAME}}" matchType="IsDirectory" negate="true" />
          </conditions>
          <action type="Rewrite" url="/index.html" />
        </rule>
      </rules>
    </rewrite>
    <webSocket enabled="true" />
  </system.webServer>
</configuration>
"""
    (scripts_dir / "web.config").write_text(web_config, encoding="utf-8")

    # install-service.ps1
    install_service = f"""# NSSM Windows Service Installer
param(
    [string]$AppDir   = "C:\\TesterApp",
    [string]$DataDir  = "C:\\TesterData",
    [Alias("Host")]
    [string]$BindHost = "{proxy_bind_host}",
    [int]$Port        = {ctx.port}
)
if (Test-Path "$AppDir\\tester.exe") {{
    nssm install TesterService "$AppDir\\tester.exe" "serve --host $BindHost --port $Port"
}} else {{
    $pythonExe = "$AppDir\\.venv\\Scripts\\python.exe"
    nssm install TesterService $pythonExe "-m server.cli serve --host $BindHost --port $Port"
}}
nssm set TesterService AppDirectory $AppDir
nssm set TesterService AppEnvironmentExtra "TESTER_DATA_DIR=$DataDir" "TESTER_DATA_KEY_FILE=$DataDir\\data-key" "TESTER_STATIC_DIR=$AppDir\\app\\dist" "PYTHONUNBUFFERED=1"
nssm set TesterService Start SERVICE_AUTO_START
nssm start TesterService
Write-Host "TesterService installed and started with NSSM on ${{BindHost}}:${{Port}}." -ForegroundColor Green
"""
    (scripts_dir / "install-service.ps1").write_text(install_service, encoding="utf-8")

    # config/tester.toml.template
    proxy_origin = (
        ctx.origin
        if ctx.origin != _default_origin_for(ctx.host, ctx.port)
        else "https://tester.example.com"
    )
    toml_template = f"""host = "{proxy_bind_host}"
port = {ctx.port}
origin = "{proxy_origin}"
allowed_origins = ["{proxy_origin}"]
cookie_secure = true
dev_mode = false
totp_mode = "all"
"""
    (config_dir / "tester.toml.template").write_text(toml_template, encoding="utf-8")


def generate_linux_systemd(ctx: BuildContext, target_dir: Path) -> None:
    """Builds Linux Bare-Metal VM (systemd + Nginx) target."""
    app_dir = target_dir / "app"
    scripts_dir = target_dir / "scripts"
    config_dir = target_dir / "config"

    app_dir.mkdir(parents=True, exist_ok=True)
    scripts_dir.mkdir(parents=True, exist_ok=True)
    config_dir.mkdir(parents=True, exist_ok=True)

    frontend_dist = build_frontend(ctx.repo_root, ctx.skip_frontend)
    shutil.copytree(frontend_dist, app_dir / "dist", dirs_exist_ok=True)

    wheel_dir = app_dir / "wheel"
    build_wheel(ctx.repo_root, wheel_dir)
    export_requirements(ctx.repo_root, wheel_dir / "requirements.txt")

    proxy_bind_host = (
        "127.0.0.1" if ctx.host.strip() in ("", "0.0.0.0", "::") else ctx.host.strip()
    )
    proxy_connect_host = _format_host_for_url(proxy_bind_host)

    # tester.service
    service = f"""[Unit]
Description=Tester Application Server
After=network.target

[Service]
Type=simple
User=tester
Group=tester
WorkingDirectory=/opt/tester
Environment=TESTER_DATA_DIR=/var/lib/tester/data
Environment=TESTER_DATA_KEY_FILE=/var/lib/tester/data-key
Environment=TESTER_STATIC_DIR=/opt/tester/app/dist
Environment=PYTHONUNBUFFERED=1
ExecStart=/opt/tester/.venv/bin/python -m server.cli serve --host {proxy_bind_host} --port {ctx.port}
Restart=always
RestartSec=3s
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
"""
    (scripts_dir / "tester.service").write_text(service, encoding="utf-8")

    # nginx.conf
    nginx = f"""server {{
    listen 80;
    server_name tester.example.com;
    return 301 https://$host$request_uri;
}}

server {{
    listen 443 ssl http2;
    server_name tester.example.com;

    ssl_certificate /etc/letsencrypt/live/tester.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/tester.example.com/privkey.pem;

    root /opt/tester/app/dist;
    index index.html;

    location /api/ {{
        proxy_pass http://{proxy_connect_host}:{ctx.port}/api/;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }}

    location /mcp {{
        proxy_pass http://{proxy_connect_host}:{ctx.port}/mcp;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }}

    location / {{
        try_files $uri $uri/ /index.html;
    }}
}}
"""
    (scripts_dir / "nginx.conf").write_text(nginx, encoding="utf-8")

    # install.sh
    install_sh = """#!/usr/bin/env bash
set -euo pipefail

echo "Installing Tester on Linux Systemd..."
sudo useradd -r -s /bin/false -d /var/lib/tester tester || true
sudo mkdir -p /opt/tester /var/lib/tester/data
sudo chmod 0700 /var/lib/tester/data
sudo chown -R tester:tester /var/lib/tester

python3 -m venv /opt/tester/.venv
/opt/tester/.venv/bin/pip install --upgrade pip
/opt/tester/.venv/bin/pip install /opt/tester/app/wheel/server-*.whl

sudo cp scripts/tester.service /etc/systemd/system/tester.service
sudo systemctl daemon-reload
sudo systemctl enable --now tester.service
echo "Tester service started."
"""
    (scripts_dir / "install.sh").write_text(install_sh, encoding="utf-8")

    uninstall_sh = """#!/usr/bin/env bash
set -euo pipefail

if [[ -x /opt/tester/.venv/bin/python ]]; then
  exec sudo /opt/tester/.venv/bin/python -m server.cli uninstall --install-dir /opt/tester --dir /var/lib/tester/data "$@"
fi

echo "Stopping and removing tester.service..."
sudo systemctl stop tester.service || true
sudo systemctl disable tester.service || true
sudo rm -f /etc/systemd/system/tester.service
sudo systemctl daemon-reload
sudo systemctl reset-failed || true
echo "Tester systemd service removed."
"""
    (scripts_dir / "uninstall.sh").write_text(uninstall_sh, encoding="utf-8")

    # config/tester.toml.template
    proxy_origin = (
        ctx.origin
        if ctx.origin != _default_origin_for(ctx.host, ctx.port)
        else "https://tester.example.com"
    )
    toml_template = f"""host = "{proxy_bind_host}"
port = {ctx.port}
origin = "{proxy_origin}"
allowed_origins = ["{proxy_origin}"]
cookie_secure = true
dev_mode = false
totp_mode = "all"
"""
    (config_dir / "tester.toml.template").write_text(toml_template, encoding="utf-8")


def generate_docker(ctx: BuildContext, target_dir: Path) -> None:
    """Builds Docker target."""
    app_dir = target_dir / "app"
    scripts_dir = target_dir / "scripts"
    config_dir = target_dir / "config"

    app_dir.mkdir(parents=True, exist_ok=True)
    scripts_dir.mkdir(parents=True, exist_ok=True)
    config_dir.mkdir(parents=True, exist_ok=True)

    frontend_dist = build_frontend(ctx.repo_root, ctx.skip_frontend)
    shutil.copytree(frontend_dist, app_dir / "dist", dirs_exist_ok=True)

    wheel_dir = app_dir / "wheel"
    build_wheel(ctx.repo_root, wheel_dir)
    export_requirements(ctx.repo_root, wheel_dir / "requirements.txt")

    # Dockerfile
    dockerfile = f"""FROM python:3.14-slim-bookworm

ENV PYTHONUNBUFFERED=1 \\
    PYTHONDONTWRITEBYTECODE=1 \\
    TESTER_DATA_DIR=/var/lib/tester/data \\
    TESTER_DATA_KEY_FILE=/var/lib/tester/data-key \\
    TESTER_STATIC_DIR=/var/www/tester \\
    TESTER_HOST={ctx.host} \\
    TESTER_PORT={ctx.port}

RUN apt-get update && apt-get install -y --no-install-recommends \\
    curl \\
    openssh-client \\
    ca-certificates \\
    && rm -rf /var/lib/apt/lists/*

RUN useradd --create-home --home-dir /home/tester --uid 1000 tester \\
    && mkdir -p /var/lib/tester/data /var/www/tester \\
    && chown -R tester:tester /var/lib/tester /var/www/tester

COPY app/dist /var/www/tester
COPY app/wheel /tmp/wheel

RUN pip install --no-cache-dir /tmp/wheel/server-*.whl && rm -rf /tmp/wheel

USER tester
EXPOSE {ctx.port}

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \\
  CMD sh -c 'curl -f "http://127.0.0.1:${{TESTER_PORT:-{ctx.port}}}/api/health"' || exit 1

ENTRYPOINT ["tester", "serve"]
"""
    (scripts_dir / "Dockerfile").write_text(dockerfile, encoding="utf-8")

    # docker-compose.yml
    compose = f"""version: "3.8"

services:
  tester:
    build:
      context: .
      dockerfile: scripts/Dockerfile
    restart: unless-stopped
    environment:
      - TESTER_HOST=${{TESTER_HOST:-{ctx.host}}}
      - TESTER_PORT=${{TESTER_PORT:-{ctx.port}}}
    ports:
      - "${{TESTER_PORT:-{ctx.port}}}:${{TESTER_PORT:-{ctx.port}}}"
    volumes:
      - tester-data:/var/lib/tester

volumes:
  tester-data:
"""
    (scripts_dir / "docker-compose.yml").write_text(compose, encoding="utf-8")

    # config/tester.toml.template
    allowed_origins_toml = ", ".join(
        f'"{o}"' for o in _format_allowed_origins(ctx.host, ctx.port, ctx.origin)
    )
    toml_template = f"""host = "{ctx.host}"
port = {ctx.port}
origin = "{ctx.origin}"
allowed_origins = [{allowed_origins_toml}]
cookie_secure = false
dev_mode = false
totp_mode = "all"
"""
    (config_dir / "tester.toml.template").write_text(toml_template, encoding="utf-8")


def generate_target_readme(
    target_dir: Path,
    target: TargetType,
    format: FormatType,
    build_duration: float,
    package_size_bytes: int,
    port: int,
) -> None:
    """Generates an exhaustive, high-clarity README.md inside the target folder."""
    size_str = format_size(package_size_bytes)
    duration_str = f"{build_duration:.2f}s"

    target_descriptions = {
        "windows-direct": (
            "Zero-dependency Standalone Windows Server deployment. The backend directly serves "
            f"both the Vite SPA frontend and API/MCP WebSocket streams on port {port} without needing "
            "Caddy, Nginx, or NSSM. Background supervision is handled natively by Windows Task Scheduler."
        ),
        "windows-proxy": (
            "Enterprise Windows Server multi-tier deployment using NSSM as a Windows Service "
            "and Caddy or IIS as a reverse proxy for automated HTTPS and custom corporate domain routing."
        ),
        "linux-systemd": (
            "Production bare-metal Linux (Ubuntu/Debian/RHEL) deployment using systemd daemon "
            "supervision and Nginx reverse proxy with TLS termination."
        ),
        "docker": (
            "OCI containerized deployment using Docker and Docker Compose with isolated storage volumes."
        ),
    }

    server_requirements = {
        (
            "windows-direct",
            "wheel",
        ): "Windows Server 2016+ / Windows 10/11 Pro, Python 3.12+ installed, PowerShell 5.1+",
        (
            "windows-direct",
            "portable",
        ): "Windows Server 2016+ / Windows 10/11 Pro, PowerShell 5.1+ (NO Python required, runtime is bundled!)",
        (
            "windows-direct",
            "standalone",
        ): "Windows Server 2016+ / Windows 10/11 Pro, PowerShell 5.1+ (NO Python required!)",
        (
            "windows-proxy",
            "wheel",
        ): "Windows Server, Python 3.12+, NSSM, Caddy or IIS + ARR",
        (
            "linux-systemd",
            "wheel",
        ): "Linux (Ubuntu 22.04+, Debian 12+, RHEL 9+), Python 3.12+, systemd, Nginx",
        (
            "docker",
            "wheel",
        ): "Linux / Windows / macOS with Docker Engine 24+ & Docker Compose v2",
    }

    req_str = server_requirements.get(
        (target, format),
        "Standard OS with PowerShell 5.1+ or Bash",
    )

    use_case = {
        "windows-direct": "Internal corporate intranets, air-gapped lab servers, secure networks, and developer infrastructure where 3rd-party binaries (NSSM, Caddy) are restricted or unwanted.",
        "windows-proxy": "Enterprise Windows networks requiring public HTTPS certificates, corporate active directory DNS names, or IIS compliance.",
        "linux-systemd": "Dedicated Linux cloud instances (AWS EC2, Azure VMs, Hetzner, DigitalOcean) with automated Let's Encrypt certificates.",
        "docker": "Cloud-native microservice deployments, Kubernetes, Docker Swarm, or local container testing.",
    }.get(target, "General server deployment")

    # Pre-compute code snippets
    if target == "windows-direct":
        install_cmd = (
            "# Execute 1-click installer:\nSet-Location .\\scripts\n.\\install-task.ps1"
        )
        admin_cmd = "# On Windows Server:\n.\\scripts\\setup-admin.ps1"
    elif target == "windows-proxy":
        install_cmd = "# Run NSSM service installer:\n.\\scripts\\install-service.ps1"
        admin_cmd = "# On Windows Server:\n.\\scripts\\setup-admin.ps1"
    elif target == "linux-systemd":
        install_cmd = "# Run Linux systemd installer:\nsudo bash scripts/install.sh"
        admin_cmd = "# On Linux:\n/opt/tester/.venv/bin/python -m server.cli setup"
    else:
        install_cmd = "# Run with Docker Compose:\ndocker compose -f scripts/docker-compose.yml up -d"
        admin_cmd = (
            "docker compose -f scripts/docker-compose.yml exec tester tester setup"
        )

    shell_lang = "powershell" if "windows" in target else "bash"
    shell_title = (
        "#### On Windows Server (PowerShell as Administrator):"
        if "windows" in target
        else "#### On Linux / Docker:"
    )
    app_pkg_folder = "wheel/" if format == "wheel" else "runtime/"
    app_pkg_desc = (
        "Pre-built wheel and requirements"
        if format == "wheel"
        else "Bundled portable Python runtime"
    )

    exe_layout_lines = (
        "├── tester.exe                <── Native Windows PE Binary Launcher (Direct CLI & double-click)\n"
        "├── tester.cmd                <── Windows Command Prompt / Batch Launcher Wrapper\n"
        if "windows" in target
        else ""
    )

    if "windows" in target:
        run_steps = f"""### Step 2: Run Application

#### Option A: Direct Foreground Execution (Terminal or Double-Click)
```powershell
# Run with default data directory:
.\\tester.exe serve

# Or run with a custom data directory and host:
.\\tester.exe serve --dir "E:\\NFT\\MyTesterData" --host 0.0.0.0 --port {port}
```

#### Option B: Automated 1-Click Background Service
Open PowerShell as **Administrator**:

```powershell
# Option 1: Default installation (C:\\TesterApp and C:\\TesterData):
Set-Location .\\scripts
.\\install-task.ps1

# Option 2: Custom installation paths and network binding:
Set-Location .\\scripts
.\\install-task.ps1 -InstallDir "E:\\NFT\\TesterApp" -DataDir "E:\\NFT\\MyTesterData" -Host "0.0.0.0" -Port {port}
```

**Parameters supported by `install-task.ps1`:**
- `-InstallDir <path>`: Directory where application assets and binaries are deployed (default: `C:\\TesterApp`).
- `-DataDir <path>`: Directory where SQLite database (`tester.sqlite3`), encryption keys (`data-key`), logs, and configuration (`tester.toml`) live (default: `C:\\TesterData`).
- `-Host <ip>` (or `-BindHost`): Network interface to listen on (default: `0.0.0.0` for all LAN/WAN interfaces).
- `-Port <int>`: TCP inbound port (default: `{port}`).
- `-TaskName <string>`: Windows Scheduled Task name (default: `TesterServer`).

The installer script will automatically:
1. Copy application files and runtime to your specified `-InstallDir`.
2. Generate the 32-byte secret encryption key (`data-key`) in `-DataDir`.
3. Deploy `tester.toml` default configuration into `-DataDir`.
4. Open the TCP port in Windows Defender Firewall.
5. Create a pre-configured `run-server.ps1` and `setup-admin.ps1` in your `-InstallDir`.
6. Register and immediately start the background Windows Scheduled Task running 24/7.

---

### Step 3: First-Time Administrator Onboarding
Generate your one-time administrator enrollment token:

```powershell
# If installed to default C:\\TesterApp:
.\\scripts\\setup-admin.ps1

# If installed to custom directories:
.\\scripts\\setup-admin.ps1 -InstallDir "E:\\NFT\\TesterApp" -DataDir "E:\\NFT\\MyTesterData"

# Or run the pre-configured script created inside your install directory:
& "E:\\NFT\\TesterApp\\setup-admin.ps1"

# Or directly via binary:
cd E:\\NFT\\TesterApp
.\\tester.exe setup --dir "E:\\NFT\\MyTesterData"
```"""
        day2_table = """## 4. Disabling or Configuring Two-Factor Authentication (TOTP / MFA)

By default, Tester enforces mandatory authenticator app enrollment (TOTP) for all accounts. You can customize or disable TOTP if running in private/air-gapped lab environments:

### 1. Edit `tester.toml`
Open `tester.toml` inside your data directory (`<DataDir>\\tester.toml`):

```toml
# Choose one of:
# "all"   - Mandatory TOTP for every user (default)
# "admin" - Mandatory TOTP only for platform administrators; members use password only
# "off"   - TOTP completely disabled for everyone
totp_mode = "off"
```

### 2. Restart the Server (Mandatory!)
> [!IMPORTANT]
> Configuration in `tester.toml` is read into memory once during process startup. If you modify `totp_mode` (or any other config in `tester.toml`), **you must restart the server** for changes to take effect:

```powershell
# In Administrator PowerShell:
Restart-ScheduledTask -TaskName "TesterServer"

# Or stop and start:
Stop-ScheduledTask -TaskName "TesterServer"
Start-ScheduledTask -TaskName "TesterServer"
```

---

## 5. Day-2 Operations & Lifecycle Management

| Action | Command |
| :--- | :--- |
| **Direct Foreground Run** | `.\\tester.exe serve --dir "<DataDir>"` |
| **System Diagnostics** | `.\\tester.exe doctor --dir "<DataDir>"` |
| **Check Port Status** | `.\\tester.exe port check` |
| **Generate Admin Token** | `.\\tester.exe setup --dir "<DataDir>"` |
| **Reset User Password** | `.\\tester.exe reset-password --dir "<DataDir>"` |
| **Check Task Status** | `Get-ScheduledTask -TaskName "TesterServer"` |
| **Start Service** | `Start-ScheduledTask -TaskName "TesterServer"` |
| **Stop Service** | `Stop-ScheduledTask -TaskName "TesterServer"` |
| **Restart Service** | `Restart-ScheduledTask -TaskName "TesterServer"` |
| **Live Logs** | `Get-Content -Path "<DataDir>\\logs\\server.log" -Tail 50 -Wait` |
| **Online Hot-Backup** | `.\\scripts\\backup-database.ps1 -DataDir "<DataDir>" -BackupDir "D:\\TesterBackups"` |
| **Uninstall Service** | `.\\scripts\\uninstall-task.ps1` |"""
    else:
        run_steps = f"""### Step 2: Run Automated Installation

{shell_title}
```{shell_lang}
{install_cmd}
```

The script will automatically:
1. Verify / setup the Python runtime.
2. Generate the 32-byte secret encryption key (`data-key`).
3. Deploy `tester.toml` configuration.
4. Open the TCP port in the OS firewall.
5. Register and start the background daemon / service.

### Step 3: First-Time Administrator Onboarding
Generate your one-time administrator enrollment token:

```{shell_lang}
{admin_cmd}
```"""
        day2_table = """| Action | Command |
| :--- | :--- |
| **Check Status** | `sudo systemctl status tester` (or `docker compose ps`) |
| **Start Service** | `sudo systemctl start tester` |
| **Stop Service** | `sudo systemctl stop tester` |
| **Restart Service** | `sudo systemctl restart tester` |
| **Live Logs** | `journalctl -u tester -f` |
| **Uninstall** | `sudo bash scripts/uninstall.sh` |"""

    readme_content = f"""# Tester Deployment Distribution Package

* **Target Type**: `{target}`
* **Packaging Format**: `{format}`
* **Build Timestamp**: `{time.strftime("%Y-%m-%d %H:%M:%S UTC", time.gmtime())}`

---

## 1. Distribution Metadata & Specifications

| Specification | Value | Notes |
| :--- | :--- | :--- |
| **Deployment Target** | **`{target}`** | {target_descriptions.get(target, "")} |
| **Packaging Format** | **`{format}`** | Mode: `{format}` |
| **Server Requirements** | **{req_str}** | Verified prerequisites |
| **Actual Package Size** | **{size_str}** | Full bundled distribution size |
| **Build Duration** | **{duration_str}** | End-to-end compilation & packaging time |
| **Default Port** | **`{port}`** | TCP inbound |
| **Primary Use Case** | **{use_case}** | Recommended operational environment |

---

## 2. Package Directory Layout

```
.
{exe_layout_lines}├── app/
│   ├── dist/                 <── Pre-compiled Vite SPA frontend (HTML/JS/CSS)
│   └── {app_pkg_folder:<22} <── {app_pkg_desc}
├── config/
│   └── tester.toml.template  <── Production configuration template
├── scripts/                  <── Automated installation & management scripts
└── README.md                 <── This deployment guide
```

---

## 3. Quick-Start Deployment Guide

### Step 1: Copy Distribution to Target Server
Transfer this entire directory to your target server (e.g. `C:\\TesterApp` on Windows or `/opt/tester` on Linux).

{run_steps}

Navigate your web browser to:
```
http://<server-host>:{port}/setup?token=tst_st_...
```
Follow the on-screen steps to create the platform administrator account and enroll your TOTP authenticator.

---

## 4. Day-2 Operations & Lifecycle Management

{day2_table}

---

*Generated by Tester Cargo-style Build Engine (`server.build`).*
"""
    (target_dir / "README.md").write_text(readme_content, encoding="utf-8")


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
    }
)


def _read_zip_entry(item: tuple[Path, str]) -> tuple[zipfile.ZipInfo, bytes, int]:
    file_path, arcname = item
    zinfo = zipfile.ZipInfo.from_file(file_path, arcname)
    compress_type = (
        zipfile.ZIP_STORED
        if file_path.suffix.lower() in _PRECOMPRESSED_SUFFIXES
        else zipfile.ZIP_DEFLATED
    )
    zinfo.compress_type = compress_type
    return zinfo, file_path.read_bytes(), compress_type


def zip_directory(source_dir: Path, zip_dest: Path) -> Path:
    """Compresses a directory into a zip archive atomically with parallel reads and progress output."""
    files_to_zip: list[tuple[Path, str]] = []
    for root, _, files in os.walk(source_dir):
        root_path = Path(root)
        for file in files:
            file_path = root_path / file
            if file_path.is_file() and not file_path.is_symlink():
                rel_path = file_path.relative_to(source_dir)
                files_to_zip.append((file_path, str(rel_path)))

    total_files = len(files_to_zip)
    print(
        f"[*] Compressing {source_dir.name} ({total_files} files) into {zip_dest.name}...",
        flush=True,
    )

    tmp_dest = zip_dest.with_name(f".{zip_dest.name}.tmp")
    t0 = time.perf_counter()
    last_report = t0
    completed = 0

    try:
        # Parallel file reads hide Windows per-file AV/minifilter open+read latency.
        max_workers = min(16, max(4, (os.cpu_count() or 4) * 2))
        max_in_flight = max_workers * 4
        it = iter(files_to_zip)

        with (
            zipfile.ZipFile(
                tmp_dest, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=1
            ) as zf,
            concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as pool,
        ):
            pending: set[concurrent.futures.Future[tuple[zipfile.ZipInfo, bytes, int]]] = set()
            for _ in range(min(max_in_flight, total_files)):
                pending.add(pool.submit(_read_zip_entry, next(it)))

            while pending:
                done, pending = concurrent.futures.wait(
                    pending, return_when=concurrent.futures.FIRST_COMPLETED
                )
                for fut in done:
                    zinfo, data, compress_type = fut.result()
                    if compress_type == zipfile.ZIP_DEFLATED:
                        zf.writestr(
                            zinfo,
                            data,
                            compress_type=compress_type,
                            compresslevel=1,
                        )
                    else:
                        zf.writestr(zinfo, data, compress_type=compress_type)
                    completed += 1

                    next_item = next(it, None)
                    if next_item is not None:
                        pending.add(pool.submit(_read_zip_entry, next_item))

                    now = time.perf_counter()
                    if completed == total_files or (now - last_report) >= 2.0:
                        pct = (completed / total_files * 100.0) if total_files else 100.0
                        print(
                            f"    ... {completed}/{total_files} files ({pct:.1f}%) in {format_duration(now - t0)}",
                            flush=True,
                        )
                        last_report = now

        os.replace(tmp_dest, zip_dest)
    except BaseException:
        if tmp_dest.exists():
            with contextlib.suppress(OSError):
                tmp_dest.unlink()
        raise

    return zip_dest


def build_single_target(
    ctx: BuildContext, target: TargetType
) -> tuple[Path, float, int]:
    t0 = time.perf_counter()
    target_out = ctx.out_dir / target
    _remove_tree(target_out, force=ctx.force)
    target_out.mkdir(parents=True, exist_ok=True)

    print("\n========================================================")
    print(f"  Building Target: [{target}] | Format: [{ctx.format}]")
    print("========================================================")

    if target == "windows-direct":
        generate_windows_direct(ctx, target_out)
    elif target == "windows-proxy":
        generate_windows_proxy(ctx, target_out)
    elif target == "linux-systemd":
        generate_linux_systemd(ctx, target_out)
    elif target == "docker":
        generate_docker(ctx, target_out)
    else:
        raise ValueError(f"Unknown target: {target}")

    # Compute metrics
    duration = time.perf_counter() - t0
    pkg_size = get_dir_size_bytes(target_out)

    # Write target README with metadata table
    generate_target_readme(
        target_dir=target_out,
        target=target,
        format=ctx.format,
        build_duration=duration,
        package_size_bytes=pkg_size,
        port=ctx.port,
    )

    # Re-calculate size to include the generated README
    pkg_size = get_dir_size_bytes(target_out)

    # Zip if requested
    if ctx.zip_output:
        rel_ver = compute_release_version(__version__, repo_root=ctx.repo_root).replace("+", "-")
        zip_path = ctx.out_dir / f"tester-{target}-{ctx.format}-{rel_ver}.zip"
        zip_directory(target_out, zip_path)
        duration = time.perf_counter() - t0

    print(
        f"[OK] Finished target [{target}] in {format_duration(duration)} (Size: {format_bytes(pkg_size)})"
    )
    print(f"    Output directory: {target_out}")
    return target_out, duration, pkg_size


def run_build(
    target: TargetType = "windows-direct",
    format: FormatType = "wheel",
    release: bool = True,
    skip_frontend: bool = False,
    zip_output: bool = False,
    out_dir: Path | None = None,
    port: int = 8787,
    host: str = "0.0.0.0",
    origin: str | None = None,
    force: bool = False,
    manifest_out: Path | None = None,
    patch: bool = False,
    base_manifest: Path | None = None,
    patch_out: Path | None = None,
    signing_key: Path | None = None,
    key_id: str = "harsha-release-2026-01",
    cumulative: bool = False,
    verbose: bool = False,
    clean: bool = False,
    clean_scope: str = "all",
    clean_keep: int = 3,
    commit_range: str | None = None,
    from_ref: str | None = None,
    to_ref: str | None = None,
    force_frontend: bool = False,
) -> int:
    repo_root = get_repo_root()
    if clean:
        return _clean_artifacts(
            repo_root,
            scope=clean_scope,
            keep=clean_keep,
            out_dir=out_dir,
            force=force,
            verbose=verbose,
        )
    base_out = out_dir or (repo_root / "target" / "release")
    base_out.mkdir(parents=True, exist_ok=True)
    resolved_origin = origin or _default_origin_for(host, port)

    ctx = BuildContext(
        repo_root=repo_root,
        out_dir=base_out,
        target=target,
        format=format,
        release=release,
        skip_frontend=skip_frontend,
        zip_output=zip_output,
        port=port,
        host=host,
        origin=resolved_origin,
        force=force,
        verbose=verbose,
    )

    t_start = time.perf_counter()
    targets_to_build: list[TargetType] = (
        ["windows-direct", "windows-proxy", "linux-systemd", "docker"]
        if target == "all"
        else [target]
    )

    from server.update.builder import (
        build_release_manifest,
        create_patch,
        write_release_info,
    )
    from server.update.logging_utils import UpdateLogger

    # Fast path for delta/cumulative .tpatch builds: read directly from workspace sources
    # without wiping target/release or copying the ~389 MB Python runtime, and skip Vite
    # automatically whenever web/app/dist is already up-to-date.
    if patch and not zip_output and format != "standalone" and target != "all":
        range_info = _resolve_commit_range(repo_root, commit_range, from_ref, to_ref)
        if range_info is not None:
            from_sha, to_sha, changed_files = range_info
            if base_manifest is None:
                found = _find_manifest_for_sha(base_out, target, from_sha)
                if found is not None:
                    base_manifest = found
                    print(f"[OK] Matched base manifest for {from_sha}: {found}")
                else:
                    print(f"[WARN] No archived manifest matched {from_sha}; using latest fallback.")
            if not any(f.startswith("web/") for f in changed_files):
                print("[*] No web/ changes in commit range; skipping frontend rebuild.")
                skip_frontend = True
            if patch_out is None:
                suffix = "-cumulative" if cumulative else ""
                patch_out = base_out / "patches" / f"harsha-patch-{from_sha}-to-{to_sha}{suffix}.tpatch"
        t_fe = time.perf_counter()
        dist_index = repo_root / "web" / "app" / "dist" / "index.html"
        fe_fresh = dist_index.is_file() and not _is_frontend_stale(repo_root, dist_index)
        if force_frontend:
            print("[*] Fast patch: -f/--force-frontend set, rebuilding frontend...")
            build_frontend(repo_root, skip_if_exists=False)
        elif skip_frontend or fe_fresh:
            if fe_fresh:
                print(f"[*] Fast patch: frontend dist is up-to-date at {dist_index.parent} (skipping vite build)")
            else:
                print(f"[*] Fast patch: --skip-frontend set, using existing {dist_index.parent}")
        else:
            build_frontend(repo_root, skip_if_exists=False)
        fe_dur = time.perf_counter() - t_fe

        # Refresh cached launcher only if launcher.go is newer than cached binary.
        t_ln = time.perf_counter()
        launcher_cache = repo_root / "packages" / "server" / "bin"
        if sys.platform == "win32":
            build_windows_launcher(repo_root, launcher_cache)
        ln_dur = time.perf_counter() - t_ln

        t_mf = time.perf_counter()
        rel_manifest = build_release_manifest(
            repo_root,
            repo_root=repo_root,
            base_version=__version__,
            git_sha=get_git_sha(repo_root),
            build_seq=get_git_commit_count(repo_root),
            direct_source=True,
        )
        mf_dur = time.perf_counter() - t_mf
        archived_manifest = _archive_release_manifest(base_out, rel_manifest)
        print(f"[OK] Archived release manifest: {archived_manifest}")
        if manifest_out is not None:
            manifest_out.parent.mkdir(parents=True, exist_ok=True)
            manifest_out.write_bytes(rel_manifest.to_bytes())
            print(f"[OK] Wrote release manifest: {manifest_out}")

        resolved_base = _resolve_base_manifest(base_manifest, base_out, target)
        if resolved_base is None:
            raise RuntimeError("--patch requires --base <release-manifest.json>.")

        t_pk = time.perf_counter()
        out_patch = patch_out or (
            base_out
            / "patches"
            / _patch_filename(
                resolved_base,
                rel_manifest.base_version,
                rel_manifest.git_sha,
                cumulative=cumulative,
            )
        )
        with UpdateLogger(verbose=verbose) as logger:
            create_patch(
                base_manifest_path=resolved_base,
                target_dir=repo_root,
                out_path=out_patch,
                repo_root=repo_root,
                private_key_path=signing_key,
                key_id=key_id,
                cumulative=cumulative,
                base_version=__version__,
                build_seq=rel_manifest.build_seq,
                target_manifest=rel_manifest,
                direct_source=True,
                logger=logger,
            )
        _save_last_manifest(base_out, resolved_base, target_manifest=archived_manifest)
        pk_dur = time.perf_counter() - t_pk
        total_duration = time.perf_counter() - t_start
        print(
            f"\n[OK] Fast patch built in {format_duration(total_duration)} "
            f"(frontend={format_duration(fe_dur)}, launcher={format_duration(ln_dur)}, "
            f"manifest={format_duration(mf_dur)}, pack={format_duration(pk_dur)})"
        )
        return 0

    # Build the frontend once up-front instead of once per target / twice for standalone
    build_frontend(repo_root, skip_if_exists=skip_frontend)
    target_ctx = BuildContext(
        repo_root=ctx.repo_root,
        out_dir=ctx.out_dir,
        target=ctx.target,
        format=ctx.format,
        release=ctx.release,
        skip_frontend=True,
        zip_output=ctx.zip_output,
        port=ctx.port,
        host=ctx.host,
        origin=ctx.origin,
        force=ctx.force,
        verbose=ctx.verbose,
    )

    # Also guard Go cache copy when target_exe == precompiled_bin
    results: list[tuple[TargetType, float, int]] = []
    for tgt in targets_to_build:
        tgt_out, dur, sz = build_single_target(target_ctx, tgt)
        results.append((tgt, dur, sz))

        rel_manifest = build_release_manifest(
            tgt_out,
            repo_root=repo_root,
            base_version=__version__,
            git_sha=get_git_sha(repo_root),
            build_seq=get_git_commit_count(repo_root),
        )
        write_release_info(tgt_out, rel_manifest)
        (tgt_out / "manifest.json").write_bytes(rel_manifest.to_bytes())
        archived_manifest = _archive_release_manifest(base_out, rel_manifest)
        print(f"[OK] Archived release manifest: {archived_manifest}")
        if manifest_out is not None and len(targets_to_build) == 1:
            manifest_out.parent.mkdir(parents=True, exist_ok=True)
            manifest_out.write_bytes(rel_manifest.to_bytes())
            print(f"[OK] Wrote release manifest: {manifest_out}")

        if patch:
            resolved_base = _resolve_base_manifest(base_manifest, base_out, tgt)
            if resolved_base is None:
                raise RuntimeError("--patch requires --base <release-manifest.json>.")
            out_patch = patch_out or (
                base_out
                / f"harsha-patch-{rel_manifest.version.replace('+', '-')}.tpatch"
            )
            with UpdateLogger(verbose=verbose) as logger:
                create_patch(
                    base_manifest_path=resolved_base,
                    target_dir=tgt_out,
                    out_path=out_patch,
                    repo_root=repo_root,
                    private_key_path=signing_key,
                    key_id=key_id,
                    cumulative=cumulative,
                    base_version=__version__,
                    build_seq=rel_manifest.build_seq,
                    target_manifest=rel_manifest,
                    logger=logger,
                )

    total_duration = time.perf_counter() - t_start

    print("\n========================================================")
    print("  BUILD SUMMARY")
    print("========================================================")
    for tgt, dur, sz in results:
        print(
            f"  * {tgt:<18} [{ctx.format:<9}] : {format_bytes(sz):>10} ({format_duration(dur)})"
        )
    print(f"Total build time: {format_duration(total_duration)}")
    print(f"Artifacts located at: {base_out}\n")
    return 0


def _save_last_manifest(
    base_out: Path,
    base_manifest: Path,
    *,
    target_manifest: Path | None = None,
) -> None:
    import json

    with contextlib.suppress(OSError):
        base_out.mkdir(parents=True, exist_ok=True)
        payload = {
            "last_base": str(base_manifest.resolve()),
            "last_target": str(target_manifest.resolve()) if target_manifest is not None else "",
        }
        (base_out / ".last-manifest.json").write_text(
            json.dumps(payload, indent=2), encoding="utf-8"
        )


def _load_last_manifests(base_out: Path) -> tuple[Path | None, Path | None]:
    """Return `(last_base, last_target)` from `.last-manifest.json` (or legacy `.last-manifest`)."""
    import json

    json_marker = base_out / ".last-manifest.json"
    if json_marker.is_file():
        with contextlib.suppress(Exception):
            data = json.loads(json_marker.read_text(encoding="utf-8"))
            lb_raw = str(data.get("last_base") or "").strip()
            lt_raw = str(data.get("last_target") or "").strip()
            lb = Path(lb_raw) if lb_raw and Path(lb_raw).is_file() else None
            lt = Path(lt_raw) if lt_raw and Path(lt_raw).is_file() else None
            return lb, lt

    legacy = base_out / ".last-manifest"
    if legacy.is_file():
        with contextlib.suppress(OSError):
            raw = legacy.read_text(encoding="utf-8").strip()
            if raw and Path(raw).is_file():
                return Path(raw), None
    return None, None


def _archive_release_manifest(base_out: Path, rel_manifest: Any) -> Path:
    """Persist every built manifest under target/release/manifests/ by version+SHA.

    Never silently overwrites an existing canonical manifest whose file inventory
    differs: overwriting a shipped commit's manifest caused subsequent delta
    patches to omit assets that were never actually sent to deployed servers.
    """
    from server.update.manifest import blake3_bytes

    archive_dir = base_out / "manifests"
    archive_dir.mkdir(parents=True, exist_ok=True)
    new_bytes = rel_manifest.to_bytes()
    archive_path = archive_dir / f"manifest-{rel_manifest.version}.json"
    if archive_path.is_file():
        existing_bytes = archive_path.read_bytes()
        if existing_bytes == new_bytes:
            return archive_path
        try:
            import json

            old_data = json.loads(existing_bytes.decode("utf-8"))
            new_data = json.loads(new_bytes.decode("utf-8"))
            layers = ("frontend", "backend", "tools", "plugin_templates", "migrations")
            same_inventory = all(
                old_data.get(layer) == new_data.get(layer) for layer in layers
            ) and old_data.get("launcher_blake3") == new_data.get("launcher_blake3")
            if same_inventory:
                return archive_path
        except Exception:
            pass
        short_digest = blake3_bytes(new_bytes).removeprefix("b3:")[:8]
        alt_path = archive_dir / f"manifest-{rel_manifest.version}.alt-{short_digest}.json"
        alt_path.write_bytes(new_bytes)
        print(
            f"[WARN] Canonical manifest {archive_path.name} already exists with a different "
            f"file inventory! Preserving original so prior patches stay accurate; "
            f"saved this snapshot to {alt_path.name}. Commit changes or use --cumulative."
        )
        return alt_path
    archive_path.write_bytes(new_bytes)
    return archive_path


def _resolve_base_manifest(
    base_manifest: Path | None, base_out: Path, target: str
) -> Path | None:
    """Return base_manifest if present, else fall back to latest archived or target manifest."""
    if base_manifest is not None and base_manifest.is_file():
        return base_manifest
    archive_dir = base_out / "manifests"
    if archive_dir.is_dir():
        archived = sorted(
            archive_dir.glob("manifest-*.json"),
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )
        if archived:
            print(f"[INFO] Falling back to archived base manifest: {archived[0]}")
            return archived[0]
    fallback = base_out / target / "manifest.json"
    if fallback.is_file():
        print(f"[INFO] Falling back to target base manifest: {fallback}")
        return fallback
    return base_manifest


def _discover_manifests(base_out: Path, target: str) -> list[tuple[Path, str]]:
    """Return deduplicated (path, summary_label) pairs for local release manifests."""
    import json

    candidates: list[Path] = []
    archive_dir = base_out / "manifests"
    if archive_dir.is_dir():
        candidates.extend(sorted(archive_dir.glob("manifest-*.json"), key=lambda p: p.stat().st_mtime, reverse=True))
    tgt_dir = base_out / target
    if tgt_dir.is_dir():
        candidates.extend(sorted(tgt_dir.glob("manifest*.json"), key=lambda p: p.stat().st_mtime, reverse=True))

    seen: set[Path] = set()
    items: list[tuple[Path, str]] = []
    for path in candidates:
        resolved = path.resolve()
        if resolved in seen:
            continue
        seen.add(resolved)
        label = path.name
        with contextlib.suppress(Exception):
            meta = json.loads(path.read_text(encoding="utf-8-sig"))
            ver = meta.get("version") or "?"
            seq = meta.get("build_seq")
            schema = meta.get("schema_version")
            parts = [f"v{ver}"]
            if seq is not None:
                parts.append(f"seq={seq}")
            if schema is not None:
                parts.append(f"schema={schema}")
            label = f"{' · '.join(parts)}  ({path.name})"
        items.append((path, label))
    return items


def _dir_size_bytes(path: Path) -> int:
    total = 0
    if path.is_file():
        with contextlib.suppress(OSError):
            return path.stat().st_size
        return 0
    stack = [str(path)]
    while stack:
        cur = stack.pop()
        with contextlib.suppress(OSError), os.scandir(cur) as it:
            for entry in it:
                with contextlib.suppress(OSError):
                    st = entry.stat(follow_symlinks=False)
                    if stat.S_ISDIR(st.st_mode):
                        stack.append(entry.path)
                    elif stat.S_ISREG(st.st_mode):
                        total += st.st_size
    return total


def _clean_artifacts(
    repo_root: Path,
    *,
    scope: str,
    keep: int,
    out_dir: Path | None,
    force: bool,
    verbose: bool,
) -> int:
    """Smart cleanup supporting `all`, `builds`, `patches`, and `manifests` with `--keep N`."""
    t0 = time.perf_counter()
    base_out = out_dir.resolve() if out_dir is not None else (repo_root / "target" / "release")
    freed = 0
    removed_count = 0

    def _delete_path(p: Path) -> None:
        nonlocal freed, removed_count
        if not p.exists():
            if verbose:
                print(f"[*] Not present (skipped): {p}")
            return
        sz = _dir_size_bytes(p)
        t_one = time.perf_counter()
        print(f"[*] Removing {p} ({format_bytes(sz)}) ...", flush=True)
        if p.is_dir():
            _remove_tree(p, force=force)
        else:
            p.unlink(missing_ok=True)
        freed += sz
        removed_count += 1
        print(f"[OK] Removed {p.name} ({format_duration(time.perf_counter() - t_one)})")

    if scope == "patches":
        patches_dir = base_out / "patches"
        if patches_dir.is_dir():
            files = sorted(patches_dir.glob("*.tpatch"), key=lambda p: p.stat().st_mtime, reverse=True)
            for old in files[max(0, keep) :]:
                _delete_path(old)
            if len(files) <= keep:
                print(f"[OK] {len(files)} patch(es) present (keeping {keep}). Nothing to prune.")
        else:
            print("[OK] No patches directory found.")
    elif scope == "manifests":
        archive_dir = base_out / "manifests"
        if archive_dir.is_dir():
            files = sorted(archive_dir.glob("manifest-*.json"), key=lambda p: p.stat().st_mtime, reverse=True)
            for old in files[max(0, keep) :]:
                _delete_path(old)
            if len(files) <= keep:
                print(f"[OK] {len(files)} manifest(s) present (keeping {keep}). Nothing to prune.")
        else:
            print("[OK] No archived manifests directory found.")
    elif scope == "builds":
        preserve = {"keys", "manifests", "patches"}
        if base_out.is_dir():
            for entry in sorted(base_out.iterdir()):
                if entry.name in preserve:
                    continue
                _delete_path(entry)
    else:
        targets = (
            [out_dir.resolve()]
            if out_dir is not None
            else [repo_root / "target", repo_root / "build"]
        )
        for p in targets:
            _delete_path(p)

    if removed_count == 0:
        print("[OK] Nothing to clean.")
    else:
        print(
            f"[OK] Cleaned {removed_count} item(s), freed {format_bytes(freed)} "
            f"in {format_duration(time.perf_counter() - t0)}."
        )
    return 0


def _resolve_commit_range(
    repo_root: Path,
    commit_range: str | None,
    from_ref: str | None,
    to_ref: str | None,
) -> tuple[str, str, list[str]] | None:
    """Parse `--range A..B` or `--from A --to B` and return `(from_sha, to_sha, changed_paths)`."""
    if commit_range:
        if ".." in commit_range:
            left, right = commit_range.split("..", 1)
            from_ref = left.strip() or from_ref
            to_ref = right.strip() or to_ref or "HEAD"
        else:
            from_ref = commit_range.strip()
            to_ref = to_ref or "HEAD"
    if not from_ref:
        return None
    end_ref = to_ref or "HEAD"

    def _git_out(*cmd: str) -> str:
        res = subprocess.run(["git", *cmd], cwd=repo_root, capture_output=True, text=True, check=False)
        if res.returncode != 0:
            raise RuntimeError(f"git {' '.join(cmd)} failed: {(res.stderr or res.stdout).strip()}")
        return res.stdout

    from_sha = _git_out("rev-parse", "--short", from_ref).strip()
    to_sha = _git_out("rev-parse", "--short", end_ref).strip()
    commits = [ln for ln in _git_out("log", "--oneline", f"{from_ref}..{end_ref}").splitlines() if ln.strip()]
    diff_raw = _git_out("diff", "--name-only", from_ref, end_ref)
    changed = [ln.strip() for ln in diff_raw.splitlines() if ln.strip()]

    print(f"[*] Commit range: {from_sha}..{to_sha} ({len(commits)} commit(s), {len(changed)} file(s) changed)")
    for c in commits[:10]:
        print(f"    {c}")
    if len(commits) > 10:
        print(f"    ... and {len(commits) - 10} more")
    return from_sha, to_sha, changed


def _find_manifest_for_sha(base_out: Path, target: str, sha: str) -> Path | None:
    """Locate an archived or target manifest matching `git_sha`."""
    import json

    for d in (base_out / "manifests", base_out / target):
        if not d.is_dir():
            continue
        for p in sorted(d.glob("manifest*.json"), key=lambda x: x.stat().st_mtime, reverse=True):
            with contextlib.suppress(Exception):
                meta = json.loads(p.read_text(encoding="utf-8-sig"))
                m_sha = str(meta.get("git_sha") or "")
                if m_sha and (m_sha.startswith(sha) or sha.startswith(m_sha)):
                    return p
    return None


def _read_manifest_version_tag(manifest_path: Path) -> str:
    """Return filesystem-safe version tag (e.g. `0.2.0-56026e8`) from a manifest JSON."""
    import json

    with contextlib.suppress(Exception):
        meta = json.loads(manifest_path.read_text(encoding="utf-8-sig"))
        ver = str(meta.get("version") or "").strip()
        if ver:
            return ver.replace("+", "-").replace("/", "_")
    return "unknown"


def _patch_filename(
    base_manifest_path: Path,
    target_version: str,
    git_sha: str,
    *,
    cumulative: bool = False,
) -> str:
    base_tag = _read_manifest_version_tag(base_manifest_path)
    target_tag = f"{target_version}-{git_sha}".replace("+", "-").replace("/", "_")
    suffix = "-cumulative" if cumulative else ""
    return f"harsha-patch-{base_tag}-to-{target_tag}{suffix}.tpatch"


def _run_version_bump(repo_root: Path, level: str) -> str:
    """Invoke scripts/bump_version.py and refresh build module's __version__."""
    global __version__
    script = repo_root / "scripts" / "bump_version.py"
    if not script.is_file():
        print(f"[WARN] Version bump script not found at {script}; keeping {__version__}")
        return __version__
    cmd = [sys.executable, str(script)]
    if level != "auto":
        cmd.extend(["--bump", level])
    res = subprocess.run(cmd, cwd=repo_root, capture_output=True, text=True, check=False)
    output = (res.stdout or res.stderr).strip()
    if output:
        print(output)
    if res.returncode != 0:
        raise RuntimeError(f"Version bump failed (exit {res.returncode}).")

    import importlib
    import server as _server_pkg

    importlib.reload(_server_pkg)
    __version__ = _server_pkg.__version__
    return __version__


def _prompt_interactive_patch(args: argparse.Namespace) -> dict[str, Any] | None:
    """Interactive wizard for building a .tpatch with sensible auto-detected defaults."""
    repo_root = Path.cwd()
    for candidate in (repo_root, *repo_root.parents):
        if (candidate / "pyproject.toml").is_file() and (candidate / "packages" / "server").is_dir():
            repo_root = candidate
            break

    base_out = args.out_dir if args.out_dir is not None else (repo_root / "target" / "release")
    target = args.target
    git_sha = get_git_sha(repo_root)

    print(f"\nHarsha Interactive Patch Builder (target v{__version__}+{git_sha})")
    print("=" * 56)

    # 1. Base manifest
    manifests = _discover_manifests(base_out, target)
    last_base, last_target = _load_last_manifests(base_out)
    preferred = last_target or last_base
    base_path: Path | None = args.base
    if base_path is None:
        if not manifests:
            raw = input("Path to base manifest.json: ").strip()
            if not raw:
                print("[ABORT] No base manifest provided.")
                return None
            base_path = Path(raw)
        else:
            default_idx = 1
            if preferred is not None:
                for i, (m_path, _) in enumerate(manifests, 1):
                    if m_path.resolve() == preferred.resolve():
                        default_idx = i
                        break
            print("\nBase manifest (must match the server's active version):")
            if last_target is not None or last_base is not None:
                if last_target is not None:
                    print(f"  Hint: last target built = {last_target.name}  (use if ALREADY deployed to server)")
                if last_base is not None:
                    print(f"  Hint: last base used    = {last_base.name}  (use if NOT deployed yet)")
            else:
                print("  Hint: no previous patch recorded yet (last target & base will be saved after this patch)")
            for idx, (m_path, label) in enumerate(manifests, 1):
                tags: list[str] = []
                if last_target is not None and m_path.resolve() == last_target.resolve():
                    tags.append("last target")
                if last_base is not None and m_path.resolve() == last_base.resolve():
                    tags.append("last base")
                if idx == default_idx:
                    tags.append("default")
                suffix = f" [{' · '.join(tags)}]" if tags else ""
                print(f"  [{idx}] {label}{suffix}")
            print("  [0] Enter custom path")
            choice = input(f"Select base manifest [{default_idx}]: ").strip() or str(default_idx)
            if choice == "0":
                raw = input("Path to base manifest.json: ").strip()
                if not raw:
                    print("[ABORT] No base manifest provided.")
                    return None
                base_path = Path(raw)
            else:
                try:
                    idx = int(choice) - 1
                    base_path = manifests[idx][0]
                except (ValueError, IndexError):
                    print(f"[ABORT] Invalid selection: {choice}")
                    return None

    # 2. Version bump
    bump_level: str | None = args.bump
    if bump_level is None:
        print(f"\nVersion bump (current v{__version__}):")
        print("  [0] Keep current [default]")
        print("  [1] Auto from Conventional Commits")
        print("  [2] Patch")
        print("  [3] Minor")
        print("  [4] Major")
        bump_choice = input("Select version bump [0]: ").strip() or "0"
        bump_map = {"0": None, "1": "auto", "2": "patch", "3": "minor", "4": "major"}
        bump_level = bump_map.get(bump_choice, None)

    # 3. Patch mode
    cumulative = bool(args.cumulative)
    if not cumulative:
        print("\nPatch mode:")
        print("  [1] Delta (tiny, exact base version match) [default]")
        print("  [2] Cumulative (non-WASM, works across skipped versions)")
        mode_choice = input("Select mode [1]: ").strip() or "1"
        cumulative = mode_choice == "2"

    # 3. Frontend build
    skip_frontend = bool(args.skip_frontend)
    if not skip_frontend:
        fe_ans = input("\nSkip frontend rebuild if web/app/dist is unchanged? [Y/n]: ").strip().lower()
        skip_frontend = fe_ans in ("", "y", "yes")

    # 4. Signing key
    signing_key: Path | None = args.signing_key
    if signing_key is None:
        default_key = base_out / "keys" / "release-priv.pem"
        if default_key.is_file():
            raw = input(f"\nSigning key [{default_key.relative_to(repo_root) if default_key.is_relative_to(repo_root) else default_key}] (type 'none' to skip): ").strip()
            if raw.lower() == "none":
                signing_key = None
            elif raw:
                signing_key = Path(raw)
            else:
                signing_key = default_key
        else:
            raw = input("\nSigning key PEM path (leave blank to build unsigned): ").strip()
            signing_key = Path(raw) if raw else None

    # 5. Output file
    default_out = base_out / "patches" / _patch_filename(
        base_path, __version__, git_sha, cumulative=cumulative
    )
    out_path: Path = args.out if args.out is not None else default_out
    if args.out is None:
        rel_out = default_out.relative_to(repo_root) if default_out.is_relative_to(repo_root) else default_out
        raw_out = input(f"\nOutput .tpatch [{rel_out}]: ").strip()
        if raw_out:
            out_path = Path(raw_out)

    # Preview & confirm
    rel_base = base_path.relative_to(repo_root) if base_path.is_absolute() and base_path.is_relative_to(repo_root) else base_path
    rel_out_display = out_path.relative_to(repo_root) if out_path.is_absolute() and out_path.is_relative_to(repo_root) else out_path
    cmd_parts = [
        "uv run build --patch",
        f"--target {target}",
        "--format portable",
        f"--base {rel_base}",
        f"--out {rel_out_display}",
    ]
    if cumulative:
        cmd_parts.append("--cumulative")
    if bump_level:
        cmd_parts.append("--bump" if bump_level == "auto" else f"--bump {bump_level}")
    if skip_frontend:
        cmd_parts.append("--skip-frontend")
    if signing_key:
        rel_key = signing_key.relative_to(repo_root) if signing_key.is_absolute() and signing_key.is_relative_to(repo_root) else signing_key
        cmd_parts.append(f"--signing-key {rel_key}")

    print("\nSummary:")
    print(f"  Base:     {rel_base}")
    print(f"  Bump:     {bump_level or 'none'}")
    print(f"  Mode:     {'cumulative' if cumulative else 'delta'}")
    print(f"  Frontend: {'skip if present' if skip_frontend else 'rebuild'}")
    print(f"  Signing:  {signing_key or 'unsigned'}")
    print(f"  Output:   {rel_out_display}")
    print(f"\nEquivalent command:\n  {' '.join(cmd_parts)}\n")

    confirm = input("Proceed? [Y/n]: ").strip().lower()
    if confirm not in ("", "y", "yes"):
        print("[ABORT] Cancelled.")
        return None

    if bump_level:
        old_ver = __version__
        new_ver = _run_version_bump(repo_root, bump_level)
        if new_ver != old_ver and args.out is None:
            out_path = base_out / "patches" / _patch_filename(
                base_path, new_ver, git_sha, cumulative=cumulative
            )

    return {
        "target": target,
        "format": "portable",
        "release": True,
        "skip_frontend": skip_frontend,
        "zip_output": False,
        "out_dir": args.out_dir,
        "port": args.port,
        "host": args.host,
        "origin": args.origin,
        "force": args.force,
        "manifest_out": args.manifest_out,
        "patch": True,
        "base_manifest": base_path,
        "patch_out": out_path,
        "signing_key": signing_key,
        "key_id": args.key_id,
        "cumulative": cumulative,
        "verbose": args.verbose,
        "clean": False,
    }


def _print_examples() -> None:
    """Print copy-pasteable PowerShell build, patch, and update commands resolved to the current directory."""
    cwd = Path.cwd()
    repo_root = cwd
    for candidate in (cwd, *cwd.parents):
        if (candidate / "pyproject.toml").is_file() and (candidate / "packages" / "server").is_dir():
            repo_root = candidate
            break

    target_dir = "windows-direct" if sys.platform == "win32" else "linux-systemd"
    git_sha = get_git_sha(repo_root)
    manifest_rel = Path("target") / "release" / target_dir / "manifest.json"
    manifest_next_rel = Path("target") / "release" / target_dir / f"manifest-{__version__}+{git_sha}.json"
    key_rel = Path("target") / "release" / "keys" / "release-priv.pem"
    trust_rel = Path("target") / "release" / "keys" / "trusted-keys.json"
    patch_rel = Path("target") / "release" / "patches" / f"harsha-patch-{__version__}-{git_sha}.tpatch"

    print(
        f"""
Tester Build & Patch Examples (v{__version__}+{git_sha})
Resolved repo root: {repo_root}
Run from the repo root in PowerShell (paths below are relative to the current directory):

0) Interactive patch wizard (simplest — auto-detects manifests, key, bump, and output path)
   uv run build --patch

   Non-interactive auto-bump + patch (skip wizard with -y, force frontend rebuild with -f):
   uv run build --patch -y --bump          # auto-uses latest manifest, signing key & output path
   uv run build --patch -y -f              # same, forcing a fresh Vite frontend rebuild

1) Full portable release build (one-time base install + manifest)
   Bundles Python runtime, compiled frontend, and launcher into target\\release\\{target_dir}\\
   uv run build --release --target {target_dir} --format portable --zip `
       --manifest-out .\\{manifest_rel} -v

2) Generate offline Ed25519 signing key & trust bundle (one-time)
   Keep release-priv.pem offline; copy only trusted-keys.json to the server's <InstallDir>.
   uv run tester update keygen `
       --private-out .\\{key_rel} `
       --trust-out .\\{trust_rel} `
       --key-id harsha-release-2026-01

3) Build a signed delta .tpatch (normal update, ~1-3 MB)
   First check the server's active version with: .\\tester.exe update status --dir $env:TESTER_DATA_DIR
   Pass the matching base manifest, and archive --manifest-out by version+SHA.
   uv run build --release --target {target_dir} --format portable `
       --patch `
       --base .\\{manifest_rel} `
       --manifest-out .\\{manifest_next_rel} `
       --out .\\{patch_rel} `
       --signing-key .\\{key_rel} `
       --key-id harsha-release-2026-01 -v

4) Fast local .tpatch (skips frontend rebuild if web\\app\\dist is unchanged, ~2.5-3.5s)
   uv run build --patch --target {target_dir} --format portable --skip-frontend `
       --base .\\{manifest_rel} `
       --signing-key .\\{key_rel} `
       --out .\\{patch_rel}

5) Cumulative non-WASM .tpatch (when skipping multiple releases)
   Includes all non-WASM backend + frontend files while still skipping the Python runtime.
   uv run build --release --target {target_dir} --format portable `
       --patch --cumulative `
       --base .\\{manifest_rel} `
       --out .\\{patch_rel} `
       --signing-key .\\{key_rel}

6) Verify, apply, and check health on the target server (run from <InstallDir>)
   .\\tester.exe update verify .\\{patch_rel.name} --dir $env:TESTER_DATA_DIR -v
   .\\tester.exe update apply  .\\{patch_rel.name} --dir $env:TESTER_DATA_DIR -v
   .\\tester.exe update doctor --dir $env:TESTER_DATA_DIR --verify-files -v

7) Status & rollback on the target server
   .\\tester.exe update status   --dir $env:TESTER_DATA_DIR -v
   .\\tester.exe update rollback --dir $env:TESTER_DATA_DIR -v

8) Smart cleanup (removes stale artifacts and reports freed disk space)
   uv run build --clean patches --keep 3    # delete older .tpatch files, keep 3 newest
   uv run build --clean manifests --keep 5  # delete older archived manifests, keep 5 newest
   uv run build --clean builds              # delete compiled outputs, keep keys/, manifests/, patches/
   uv run build --clean                     # delete all of target/ and build/

9) Commit-range patch (auto-matches base manifest by SHA & skips Vite if no web/ changes)
   uv run build --range {git_sha}~5..HEAD --signing-key .\\{key_rel}   # build patch for commit range A..B
   uv run build --from {git_sha}~5 --to HEAD --signing-key .\\{key_rel} # same using --from / --to flags

10) Version bump, decrement & rollback (scripts/bump_version.py)
   uv run python scripts\\bump_version.py --dry-run          # preview next auto-detected version
   uv run python scripts\\bump_version.py --bump patch       # increment patch (or minor / major)
   uv run python scripts\\bump_version.py --decrement minor  # decrement minor (or patch / major)
   uv run python scripts\\bump_version.py --set 0.2.0        # set an exact X.Y.Z version
   uv run python scripts\\bump_version.py --rollback         # restore version files from git HEAD
""".strip()
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="build",
        description="Tester Cargo-style Build & Release Packaging Orchestrator",
    )
    parser.add_argument(
        "--example",
        "--examples",
        dest="examples",
        action="store_true",
        help="Show copy-pasteable PowerShell build, patch, and update commands resolved to the current directory and exit",
    )
    parser.add_argument(
        "-i",
        "--interactive",
        dest="interactive",
        action="store_true",
        help="Launch the interactive patch builder wizard (auto-enabled when running `uv run build --patch` with no --base/--out)",
    )
    parser.add_argument(
        "--release",
        action="store_true",
        default=True,
        help="Build optimized production release artifacts (default: True)",
    )
    parser.add_argument(
        "--target",
        choices=VALID_TARGETS,
        default="windows-direct" if sys.platform == "win32" else "linux-systemd",
        help="Target deployment platform (default: windows-direct on Windows, linux-systemd on Linux)",
    )
    parser.add_argument(
        "--format",
        choices=VALID_FORMATS,
        default="wheel",
        help="Packaging format: wheel (venv installer), portable (bundled Python), standalone (default: wheel)",
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=None,
        help="Output directory (default: target/release/)",
    )
    parser.add_argument(
        "--skip-frontend",
        action="store_true",
        help="Skip recompiling frontend SPA if web/app/dist already exists",
    )
    parser.add_argument(
        "--zip",
        action="store_true",
        help="Automatically compress each built target into a .zip archive",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=8787,
        help="Default TCP port for server configuration and scripts (default: 8787)",
    )
    parser.add_argument(
        "--host",
        type=str,
        default="0.0.0.0",
        help="Network interface to bind to (default: 0.0.0.0)",
    )
    parser.add_argument(
        "--origin",
        type=str,
        default=None,
        help="Primary HTTP origin for web client CSRF/CORS (default: derived from --host and --port)",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Terminate running processes holding file locks inside the target output directory before rebuilding",
    )
    parser.add_argument(
        "--manifest-out",
        type=Path,
        default=None,
        help="Write BLAKE3 release manifest JSON to this path",
    )
    parser.add_argument(
        "--patch",
        action="store_true",
        help="Build a signed .tpatch delta bundle against --base manifest",
    )
    parser.add_argument(
        "--base",
        type=Path,
        default=None,
        help="Base release manifest.json used when --patch is set",
    )
    parser.add_argument(
        "--out",
        type=Path,
        default=None,
        help="Output .tpatch file path when --patch is set",
    )
    parser.add_argument(
        "--signing-key",
        type=Path,
        default=None,
        help="Offline Ed25519 private key PEM used to sign .tpatch manifests",
    )
    parser.add_argument(
        "--key-id",
        type=str,
        default="harsha-release-2026-01",
        help="Signing key_id embedded in manifest.sig",
    )
    parser.add_argument(
        "--cumulative",
        action="store_true",
        help="Emit a cumulative non-WASM patch instead of a minimal delta",
    )
    parser.add_argument(
        "--bump",
        nargs="?",
        const="auto",
        choices=("auto", "patch", "minor", "major"),
        default=None,
        help="Automatically bump semver before building via scripts/bump_version.py (default when passed bare: auto)",
    )
    parser.add_argument(
        "--clean",
        "--clear",
        dest="clean",
        nargs="?",
        const="all",
        choices=("all", "builds", "patches", "manifests"),
        default=None,
        help="Clean artifacts: all (default), builds (keeps keys/manifests/patches), patches, or manifests",
    )
    parser.add_argument(
        "--keep",
        type=int,
        default=3,
        help="Number of newest patches/manifests to keep when using --clean patches|manifests (default: 3)",
    )
    parser.add_argument(
        "--range",
        dest="commit_range",
        type=str,
        default=None,
        help="Build a patch for a git commit range (e.g. abc1234..HEAD or abc1234..def5678)",
    )
    parser.add_argument(
        "--from",
        dest="from_ref",
        type=str,
        default=None,
        help="Base git commit/tag for range patch generation",
    )
    parser.add_argument(
        "--to",
        dest="to_ref",
        type=str,
        default=None,
        help="Target git commit/tag for range patch generation (default: HEAD)",
    )
    parser.add_argument(
        "-f",
        "--force-frontend",
        dest="force_frontend",
        action="store_true",
        help="Force a full Vite frontend rebuild even if web/app/dist looks up-to-date",
    )
    parser.add_argument(
        "-y",
        "--yes",
        dest="yes",
        action="store_true",
        help="Skip interactive prompts and build straightaway using auto-detected defaults",
    )
    parser.add_argument(
        "-v",
        "--verbose",
        action="store_true",
        help="Verbose build and patch output",
    )

    args = parser.parse_args(argv)
    if args.examples:
        _print_examples()
        return 0
    if args.clean is not None:
        return run_build(
            target=args.target,
            format=args.format,
            out_dir=args.out_dir,
            force=args.force,
            verbose=args.verbose,
            clean=True,
            clean_scope=args.clean,
            clean_keep=args.keep,
        )
    if (args.interactive and not args.yes) or (
        args.patch
        and not args.yes
        and args.base is None
        and args.out is None
        and args.commit_range is None
        and args.from_ref is None
        and sys.stdin.isatty()
    ):
        resolved = _prompt_interactive_patch(args)
        if resolved is None:
            return 1
        return run_build(**resolved, force_frontend=args.force_frontend)
    if args.yes and args.signing_key is None:
        repo_root = Path.cwd()
        for candidate in (repo_root, *repo_root.parents):
            if (candidate / "pyproject.toml").is_file() and (candidate / "packages" / "server").is_dir():
                repo_root = candidate
                break
        base_out_dir = args.out_dir if args.out_dir is not None else (repo_root / "target" / "release")
        default_key = base_out_dir / "keys" / "release-priv.pem"
        if default_key.is_file():
            args.signing_key = default_key
            print(f"[INFO] Auto-detected signing key: {default_key}")
    if args.bump:
        repo_root = Path.cwd()
        for candidate in (repo_root, *repo_root.parents):
            if (candidate / "pyproject.toml").is_file() and (candidate / "packages" / "server").is_dir():
                repo_root = candidate
                break
        _run_version_bump(repo_root, args.bump)
    return run_build(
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
        patch=args.patch or bool(args.commit_range or args.from_ref),
        base_manifest=args.base,
        patch_out=args.out,
        signing_key=args.signing_key,
        key_id=args.key_id,
        cumulative=args.cumulative,
        verbose=args.verbose,
        clean=False,
        commit_range=args.commit_range,
        from_ref=args.from_ref,
        to_ref=args.to_ref,
        force_frontend=args.force_frontend,
    )


if __name__ == "__main__":
    sys.exit(main())
