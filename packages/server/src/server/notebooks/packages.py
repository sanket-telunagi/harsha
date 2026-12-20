"""Secure, deduplicated Python package management for Marimo notebooks.

Security & Deduplication Guarantees:
1. Never mutates the Harsha server's own virtual environment.
2. Installs into a single shared `<data_dir>/lib/managed/site-packages` directory
   using `uv pip install --target ... --cache-dir <data_dir>/lib/managed/uv-cache`
   so wheels are content-addressed, hardlinked, and shared across all notebooks.
3. Appends `managed/site-packages` at the END of `sys.path`/`PYTHONPATH` (never
   before `tester` SDK or host server packages) and blocks an immutable set of
   core server/runtime packages from ever being shadowed.
4. Enforces strict PEP 508 validation (rejects URLs, VCS schemes, local paths,
   editable installs, requirements files, and CLI flags).
5. Defaults to `--only-binary :all:` to prevent build-time RCE via `setup.py`.
6. Governed by platform admin policy (`admin_only` | `allowlist` | `open` | `disabled`)
   with full audit logging and serialized concurrency locking.
"""

from __future__ import annotations

import asyncio
import contextlib
import importlib
import importlib.metadata
import json
import logging
import re
import shutil
import sys
import time
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

import apsw
import msgspec
from packaging.requirements import InvalidRequirement, Requirement
from packaging.utils import canonicalize_name
from packaging.version import InvalidVersion, Version

from server.auth.actor import Actor
from server.auth.throttle import record_audit
from server.database.connection import open_connection
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.paths import (
    get_db_path,
    get_managed_packages_dir,
    get_managed_uv_cache_dir,
)
from server.security.env import scrubbed_subprocess_env

logger = logging.getLogger(__name__)

PackagePolicyMode = Literal["admin_only", "allowlist", "open", "disabled"]

# Immutable set of core Harsha server/runtime packages that can NEVER be
# installed into or shadowed by the managed notebook package store.
PROTECTED_PACKAGES: frozenset[str] = frozenset(
    {
        "aiomysql",
        "anyio",
        "apsw",
        "argon2-cffi",
        "asyncpg",
        "asyncssh",
        "blake3",
        "croniter",
        "cryptography",
        "cursor-sdk",
        "granian",
        "harsha",
        "httpcore",
        "httpx",
        "keyring",
        "litestar",
        "marimo",
        "mrml",
        "msgspec",
        "oracledb",
        "packaging",
        "pip",
        "platformdirs",
        "psutil",
        "pymssql",
        "pymysql",
        "pyotp",
        "pyyaml",
        "segno",
        "server",
        "setuptools",
        "starlette",
        "tester",
        "uuid-utils",
        "uv",
        "uvicorn",
        "websockets",
        "wheel",
    }
)

# Default curated allowlist of safe data science, plotting, and utility packages.
DEFAULT_PACKAGE_ALLOWLIST: tuple[str, ...] = (
    "altair",
    "beautifulsoup4",
    "chardet",
    "duckdb",
    "faker",
    "humanize",
    "jinja2",
    "jmespath",
    "jsonpath-ng",
    "lxml",
    "matplotlib",
    "numpy",
    "openpyxl",
    "pandas",
    "pillow",
    "plotly",
    "polars",
    "pyarrow",
    "pydantic",
    "python-dateutil",
    "rich",
    "scipy",
    "seaborn",
    "sqlparse",
    "tabulate",
    "xlrd",
    "xlsxwriter",
)

_MAX_PACKAGES_PER_REQUEST = 25
_INSTALL_TIMEOUT_SECONDS = 120.0
_FORBIDDEN_SPEC_TOKENS = (
    "://",
    "git+",
    "hg+",
    "svn+",
    "bzr+",
    "file:",
    "@",
    "..",
    "/",
    "\\",
    "\n",
    "\r",
    "\x00",
)

_PEP723_BLOCK_RE = re.compile(r"(?m)^# /// script\s*\n((?:#(?: .*)?\n)*?)# ///\s*$")


class PackagePolicyView(msgspec.Struct, rename="camel", kw_only=True):
    mode: PackagePolicyMode = "admin_only"
    only_binary: bool = True
    allowlist: list[str] = msgspec.field(default_factory=list)
    denylist: list[str] = msgspec.field(default_factory=list)
    index_url: str | None = None
    managed_dir: str = ""
    uv_available: bool = False


class UpdatePackagePolicyRequest(msgspec.Struct, rename="camel", kw_only=True):
    mode: PackagePolicyMode | None = None
    only_binary: bool | None = None
    allowlist: list[str] | None = None
    denylist: list[str] | None = None
    index_url: str | None = None


class ManagedPackageView(msgspec.Struct, rename="camel", kw_only=True):
    name: str
    version: str
    spec: str
    location: Literal["managed", "host"]
    installed_by: str | None = None
    installed_at: int | None = None
    updated_at: int | None = None
    source: str = "uv"


class PackageCheckItem(msgspec.Struct, rename="camel", kw_only=True):
    spec: str
    name: str
    status: Literal[
        "installed_host", "installed_managed", "missing", "blocked", "invalid"
    ]
    installed_version: str | None = None
    allowed: bool = False
    reason: str | None = None


class InstallPackagesRequest(msgspec.Struct, rename="camel", kw_only=True):
    packages: list[str] = msgspec.field(default_factory=list)
    upgrade: bool = False


class CheckPackagesRequest(msgspec.Struct, rename="camel", kw_only=True):
    packages: list[str] = msgspec.field(default_factory=list)


class InstallPackagesResponse(msgspec.Struct, rename="camel", kw_only=True):
    installed: list[ManagedPackageView] = msgspec.field(default_factory=list)
    already_satisfied: list[ManagedPackageView] = msgspec.field(default_factory=list)
    managed_dir: str = ""


class PackagesListResponse(msgspec.Struct, rename="camel", kw_only=True):
    packages: list[ManagedPackageView] = msgspec.field(default_factory=list)
    policy: PackagePolicyView


class PackageCheckResponse(msgspec.Struct, rename="camel", kw_only=True):
    results: list[PackageCheckItem] = msgspec.field(default_factory=list)
    policy: PackagePolicyView


def ensure_managed_site_packages_on_sys_path() -> Path:
    """Ensure the managed package store exists and is appended at the END of sys.path."""
    managed = get_managed_packages_dir()
    managed.mkdir(parents=True, exist_ok=True)
    managed_str = str(managed)
    if managed_str not in sys.path:
        sys.path.append(managed_str)
    importlib.invalidate_caches()
    return managed


def validate_package_spec(raw_spec: str) -> tuple[str, Requirement]:
    """Strictly validate a PEP 508 package requirement for safe PyPI installation.

    Rejects URLs, VCS references, local paths, CLI flags, environment markers,
    and protected core packages.
    """
    spec = raw_spec.strip()
    if not spec or len(spec) > 160:
        raise TesterError(
            "notebook.package.invalid_spec",
            f"Invalid package specification: {raw_spec!r}.",
            400,
        )
    if spec.startswith("-"):
        raise TesterError(
            "notebook.package.invalid_spec",
            f"CLI flags are not allowed in package specification: {raw_spec!r}.",
            400,
        )
    lower = spec.lower()
    for bad in _FORBIDDEN_SPEC_TOKENS:
        if bad in lower:
            raise TesterError(
                "notebook.package.invalid_spec",
                f"Direct URLs, VCS links, and local paths are forbidden: {raw_spec!r}.",
                400,
            )
    if ";" in spec:
        raise TesterError(
            "notebook.package.invalid_spec",
            f"Environment markers are not permitted in package specification: {raw_spec!r}.",
            400,
        )

    try:
        req = Requirement(spec)
    except InvalidRequirement as exc:
        raise TesterError(
            "notebook.package.invalid_spec",
            f"Malformed PEP 508 requirement {raw_spec!r}: {exc}",
            400,
        ) from exc

    if req.url is not None or req.marker is not None:
        raise TesterError(
            "notebook.package.invalid_spec",
            f"Direct URLs and markers are forbidden: {raw_spec!r}.",
            400,
        )

    norm_name = canonicalize_name(req.name)
    if norm_name in PROTECTED_PACKAGES:
        raise TesterError(
            "notebook.package.protected",
            f"Package '{norm_name}' is a protected Harsha runtime dependency and cannot be modified.",
            403,
        )

    return norm_name, req


def parse_pep723_dependencies(source: str) -> list[str]:
    """Extract PEP 723 `# /// script` `dependencies = [...]` from a Marimo notebook."""
    match = _PEP723_BLOCK_RE.search(source)
    if not match:
        return []
    raw_lines = []
    for line in match.group(1).splitlines():
        if line.startswith("# "):
            raw_lines.append(line[2:])
        elif line.startswith("#"):
            raw_lines.append(line[1:])
        else:
            raw_lines.append(line)
    toml_body = "\n".join(raw_lines)
    try:
        import tomllib

        parsed = tomllib.loads(toml_body)
    except Exception:
        return []
    deps = parsed.get("dependencies")
    if not isinstance(deps, list):
        return []
    return [str(d).strip() for d in deps if isinstance(d, str) and d.strip()]


def _validate_index_url(url: str | None) -> str | None:
    if url is None:
        return None
    cleaned = url.strip()
    if not cleaned:
        return None
    parsed = urlsplit(cleaned)
    host = (parsed.hostname or "").lower()
    if parsed.scheme == "https" and host:
        return cleaned
    if parsed.scheme == "http" and host in ("127.0.0.1", "localhost", "::1"):
        return cleaned
    raise TesterError(
        "notebook.package.invalid_policy",
        "Custom package index URL must use HTTPS (or loopback HTTP for local mirrors).",
        400,
    )


def _installed_distributions_in(path: Path) -> dict[str, str]:
    """Return `{canonical_name: version}` for distributions found directly in `path`."""
    out: dict[str, str] = {}
    if not path.is_dir():
        return out
    for dist in importlib.metadata.distributions(path=[str(path)]):
        name = dist.metadata.get("Name")
        if name:
            out[canonicalize_name(name)] = dist.version
    return out


def _host_distributions() -> dict[str, str]:
    """Return `{canonical_name: version}` for distributions in the host environment (excluding managed dir)."""
    managed_resolved = get_managed_packages_dir().resolve()
    search_paths = [p for p in sys.path if p and Path(p).resolve() != managed_resolved]
    out: dict[str, str] = {}
    for dist in importlib.metadata.distributions(path=search_paths):
        name = dist.metadata.get("Name")
        if name:
            norm = canonicalize_name(name)
            if norm not in out:
                out[norm] = dist.version
    return out


def _version_satisfies(installed_version: str, req: Requirement) -> bool:
    if not req.specifier:
        return True
    try:
        return req.specifier.contains(Version(installed_version), prereleases=True)
    except InvalidVersion:
        return False


def _find_uv_binary() -> str | None:
    return shutil.which("uv")


class NotebookPackageService:
    """Manages secure, deduplicated package installs for Marimo notebooks."""

    def __init__(self, writer: DatabaseWriter) -> None:
        self.writer = writer
        self._install_lock = asyncio.Lock()

    @staticmethod
    def _conn() -> apsw.Connection:
        return open_connection(get_db_path())

    def get_policy(self) -> PackagePolicyView:
        conn = self._conn()
        try:
            cur = conn.execute(
                "SELECT key, value FROM platform_settings WHERE key LIKE 'notebook_pkg_%'"
            )
            raw = {str(k): str(v) for k, v in cur}
        except apsw.SQLError:
            raw = {}
        finally:
            conn.close()

        mode_raw = raw.get("notebook_pkg_policy", "admin_only")
        mode: PackagePolicyMode = (
            mode_raw
            if mode_raw in ("admin_only", "allowlist", "open", "disabled")
            else "admin_only"
        )
        only_binary = raw.get("notebook_pkg_only_binary", "true").lower() != "false"

        allowlist: list[str] = list(DEFAULT_PACKAGE_ALLOWLIST)
        if "notebook_pkg_allowlist" in raw:
            with contextlib.suppress(Exception):
                parsed = json.loads(raw["notebook_pkg_allowlist"])
                if isinstance(parsed, list):
                    allowlist = sorted(
                        str(canonicalize_name(str(x).strip()))
                        for x in parsed
                        if isinstance(x, str)
                        and x.strip()
                        and canonicalize_name(str(x).strip()) not in PROTECTED_PACKAGES
                    )

        denylist: list[str] = []
        if "notebook_pkg_denylist" in raw:
            with contextlib.suppress(Exception):
                parsed = json.loads(raw["notebook_pkg_denylist"])
                if isinstance(parsed, list):
                    denylist = sorted(
                        {
                            str(canonicalize_name(str(x).strip()))
                            for x in parsed
                            if isinstance(x, str) and x.strip()
                        }
                    )

        index_url = raw.get("notebook_pkg_index_url") or None

        return PackagePolicyView(
            mode=mode,
            only_binary=only_binary,
            allowlist=allowlist,
            denylist=denylist,
            index_url=index_url,
            managed_dir=str(get_managed_packages_dir()),
            uv_available=_find_uv_binary() is not None,
        )

    async def update_policy(
        self,
        actor: Actor,
        req: UpdatePackagePolicyRequest,
        request_id: str,
    ) -> PackagePolicyView:
        if actor.platform_role != "admin":
            raise TesterError(
                "auth.forbidden",
                "Only platform administrators may update notebook package policy.",
                403,
            )

        updates: dict[str, str] = {}
        if req.mode is not None:
            if req.mode not in ("admin_only", "allowlist", "open", "disabled"):
                raise TesterError(
                    "notebook.package.invalid_policy",
                    "Invalid package policy mode.",
                    400,
                )
            updates["notebook_pkg_policy"] = req.mode
        if req.only_binary is not None:
            updates["notebook_pkg_only_binary"] = "true" if req.only_binary else "false"
        if req.allowlist is not None:
            cleaned_allow = sorted(
                {
                    canonicalize_name(item.strip())
                    for item in req.allowlist
                    if item.strip()
                }
                - PROTECTED_PACKAGES
            )
            updates["notebook_pkg_allowlist"] = json.dumps(cleaned_allow)
        if req.denylist is not None:
            cleaned_deny = sorted(
                {
                    canonicalize_name(item.strip())
                    for item in req.denylist
                    if item.strip()
                }
            )
            updates["notebook_pkg_denylist"] = json.dumps(cleaned_deny)
        if req.index_url is not None:
            validated_url = _validate_index_url(req.index_url)
            updates["notebook_pkg_index_url"] = validated_url or ""

        now_ms = int(time.time() * 1000)

        def _write(conn: apsw.Connection) -> None:
            for key, val in updates.items():
                conn.execute(
                    """
                    INSERT INTO platform_settings (key, value, updated_at)
                    VALUES (?, ?, ?)
                    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
                    """,
                    (key, val, now_ms),
                )
            record_audit(
                conn,
                "notebook.package.policy_update",
                "success",
                request_id,
                actor_user_id=actor.user_id,
                team_id=actor.team_id,
                credential=actor.credential,
                details={"updatedKeys": sorted(updates.keys())},
            )

        await self.writer.execute_write(_write)
        return self.get_policy()

    def _is_package_allowed_for_actor(
        self, actor: Actor, norm_name: str, policy: PackagePolicyView
    ) -> tuple[bool, str | None]:
        if norm_name in PROTECTED_PACKAGES:
            return (
                False,
                f"'{norm_name}' is a protected Harsha runtime package.",
            )
        if norm_name in policy.denylist:
            return False, f"'{norm_name}' is blocked by the platform denylist."
        if policy.mode == "disabled":
            return False, "Runtime package installation is disabled by policy."
        if actor.platform_role == "admin":
            return True, None
        if policy.mode == "admin_only":
            return (
                False,
                "Only platform administrators may install packages under the current policy.",
            )
        if policy.mode == "allowlist":
            if norm_name not in policy.allowlist:
                return (
                    False,
                    f"'{norm_name}' is not in the approved package allowlist.",
                )
            return True, None
        # policy.mode == "open"
        return True, None

    def list_packages(self) -> PackagesListResponse:
        policy = self.get_policy()
        managed_dir = get_managed_packages_dir()
        managed_dists = _installed_distributions_in(managed_dir)

        conn = self._conn()
        registry: dict[str, tuple[str, str, str | None, int, int, str]] = {}
        try:
            cur = conn.execute(
                "SELECT name, spec, version, installed_by, installed_at, updated_at, source "
                "FROM notebook_packages ORDER BY name ASC"
            )
            for name, spec, ver, by, ins_at, upd_at, src in cur:
                registry[canonicalize_name(str(name))] = (
                    str(spec),
                    str(ver),
                    str(by) if by else None,
                    int(ins_at),
                    int(upd_at),
                    str(src),
                )
        except apsw.SQLError:
            pass
        finally:
            conn.close()

        items: list[ManagedPackageView] = []
        all_names = sorted(set(managed_dists.keys()) | set(registry.keys()))
        for name in all_names:
            disk_ver = managed_dists.get(name)
            reg = registry.get(name)
            if disk_ver is None and reg is None:
                continue
            items.append(
                ManagedPackageView(
                    name=name,
                    version=disk_ver or (reg[1] if reg else ""),
                    spec=reg[0] if reg else name,
                    location="managed",
                    installed_by=reg[2] if reg else None,
                    installed_at=reg[3] if reg else None,
                    updated_at=reg[4] if reg else None,
                    source=reg[5] if reg else "uv",
                )
            )
        return PackagesListResponse(packages=items, policy=policy)

    def check_packages(self, actor: Actor, specs: list[str]) -> PackageCheckResponse:
        policy = self.get_policy()
        host_dists = _host_distributions()
        managed_dists = _installed_distributions_in(get_managed_packages_dir())
        results: list[PackageCheckItem] = []

        for raw in specs[:_MAX_PACKAGES_PER_REQUEST]:
            try:
                norm_name, req = validate_package_spec(raw)
            except TesterError as exc:
                results.append(
                    PackageCheckItem(
                        spec=raw,
                        name=raw.strip(),
                        status="blocked"
                        if exc.code == "notebook.package.protected"
                        else "invalid",
                        allowed=False,
                        reason=exc.message,
                    )
                )
                continue

            host_ver = host_dists.get(norm_name)
            if host_ver is not None and _version_satisfies(host_ver, req):
                results.append(
                    PackageCheckItem(
                        spec=raw,
                        name=norm_name,
                        status="installed_host",
                        installed_version=host_ver,
                        allowed=True,
                        reason="Already available in the Harsha runtime environment.",
                    )
                )
                continue

            managed_ver = managed_dists.get(norm_name)
            if managed_ver is not None and _version_satisfies(managed_ver, req):
                results.append(
                    PackageCheckItem(
                        spec=raw,
                        name=norm_name,
                        status="installed_managed",
                        installed_version=managed_ver,
                        allowed=True,
                        reason="Already installed in the shared managed package store.",
                    )
                )
                continue

            allowed, reason = self._is_package_allowed_for_actor(
                actor, norm_name, policy
            )
            results.append(
                PackageCheckItem(
                    spec=raw,
                    name=norm_name,
                    status="missing" if allowed else "blocked",
                    installed_version=managed_ver or host_ver,
                    allowed=allowed,
                    reason=reason,
                )
            )

        return PackageCheckResponse(results=results, policy=policy)

    async def install_packages(
        self,
        actor: Actor,
        req: InstallPackagesRequest,
        request_id: str,
    ) -> InstallPackagesResponse:
        if not req.packages:
            raise TesterError(
                "notebook.package.invalid_request",
                "At least one package specification is required.",
                400,
            )
        if len(req.packages) > _MAX_PACKAGES_PER_REQUEST:
            raise TesterError(
                "notebook.package.invalid_request",
                f"At most {_MAX_PACKAGES_PER_REQUEST} packages may be installed per request.",
                400,
            )

        policy = self.get_policy()
        validated: list[tuple[str, str, Requirement]] = []
        seen: set[str] = set()
        for raw in req.packages:
            norm_name, parsed_req = validate_package_spec(raw)
            if norm_name in seen:
                continue
            seen.add(norm_name)
            allowed, reason = self._is_package_allowed_for_actor(
                actor, norm_name, policy
            )
            if not allowed:
                raise TesterError(
                    "notebook.package.forbidden",
                    reason or f"Installation of '{norm_name}' is not permitted.",
                    403,
                )
            validated.append((norm_name, raw.strip(), parsed_req))

        async with self._install_lock:
            managed_dir = ensure_managed_site_packages_on_sys_path()
            cache_dir = get_managed_uv_cache_dir()
            cache_dir.mkdir(parents=True, exist_ok=True)

            host_dists = _host_distributions()
            managed_dists = _installed_distributions_in(managed_dir)

            already_satisfied: list[ManagedPackageView] = []
            to_install: list[tuple[str, str]] = []

            for norm_name, clean_spec, parsed_req in validated:
                host_ver = host_dists.get(norm_name)
                if (
                    not req.upgrade
                    and host_ver is not None
                    and _version_satisfies(host_ver, parsed_req)
                ):
                    already_satisfied.append(
                        ManagedPackageView(
                            name=norm_name,
                            version=host_ver,
                            spec=clean_spec,
                            location="host",
                            source="host",
                        )
                    )
                    continue

                managed_ver = managed_dists.get(norm_name)
                if (
                    not req.upgrade
                    and managed_ver is not None
                    and _version_satisfies(managed_ver, parsed_req)
                ):
                    already_satisfied.append(
                        ManagedPackageView(
                            name=norm_name,
                            version=managed_ver,
                            spec=clean_spec,
                            location="managed",
                            source="uv",
                        )
                    )
                    continue

                to_install.append((norm_name, clean_spec))

            installed_views: list[ManagedPackageView] = []
            if to_install:
                await self._run_uv_install(
                    specs=[spec for _, spec in to_install],
                    managed_dir=managed_dir,
                    cache_dir=cache_dir,
                    policy=policy,
                    upgrade=req.upgrade,
                )
                importlib.invalidate_caches()
                updated_dists = _installed_distributions_in(managed_dir)
                now_ms = int(time.time() * 1000)

                def _record(conn: apsw.Connection) -> None:
                    for norm_name, clean_spec in to_install:
                        resolved_ver = updated_dists.get(norm_name, "")
                        conn.execute(
                            """
                            INSERT INTO notebook_packages
                                (name, spec, version, installed_by, installed_at, updated_at, source)
                            VALUES (?, ?, ?, ?, ?, ?, 'uv')
                            ON CONFLICT(name) DO UPDATE SET
                                spec = excluded.spec,
                                version = excluded.version,
                                installed_by = excluded.installed_by,
                                updated_at = excluded.updated_at
                            """,
                            (
                                norm_name,
                                clean_spec,
                                resolved_ver,
                                actor.user_id,
                                now_ms,
                                now_ms,
                            ),
                        )
                    record_audit(
                        conn,
                        "notebook.package.install",
                        "success",
                        request_id,
                        actor_user_id=actor.user_id,
                        team_id=actor.team_id,
                        credential=actor.credential,
                        details={
                            "packages": [spec for _, spec in to_install],
                            "upgrade": req.upgrade,
                            "onlyBinary": policy.only_binary,
                        },
                    )

                await self.writer.execute_write(_record)

                for norm_name, clean_spec in to_install:
                    installed_views.append(
                        ManagedPackageView(
                            name=norm_name,
                            version=updated_dists.get(norm_name, ""),
                            spec=clean_spec,
                            location="managed",
                            installed_by=actor.user_id,
                            installed_at=now_ms,
                            updated_at=now_ms,
                            source="uv",
                        )
                    )

            return InstallPackagesResponse(
                installed=installed_views,
                already_satisfied=already_satisfied,
                managed_dir=str(managed_dir),
            )

    async def _run_uv_install(
        self,
        *,
        specs: list[str],
        managed_dir: Path,
        cache_dir: Path,
        policy: PackagePolicyView,
        upgrade: bool,
    ) -> None:
        uv_bin = _find_uv_binary()
        if uv_bin is None:
            raise TesterError(
                "notebook.package.uv_missing",
                "`uv` is required on PATH to securely install notebook packages.",
                503,
            )

        cmd = [
            uv_bin,
            "pip",
            "install",
            "--python",
            sys.executable,
            "--target",
            str(managed_dir),
            "--cache-dir",
            str(cache_dir),
            "--link-mode=hardlink",
        ]
        if policy.only_binary:
            cmd.extend(["--only-binary", ":all:"])
        if upgrade:
            cmd.append("--upgrade")
        if policy.index_url:
            cmd.extend(["--index-url", policy.index_url])
        cmd.append("--")
        cmd.extend(specs)

        env = scrubbed_subprocess_env()
        env["UV_CACHE_DIR"] = str(cache_dir)
        env["UV_NO_PROGRESS"] = "1"

        proc = await asyncio.create_subprocess_exec(
            *cmd,
            env=env,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        try:
            _, stderr = await asyncio.wait_for(
                proc.communicate(), timeout=_INSTALL_TIMEOUT_SECONDS
            )
        except TimeoutError as exc:
            proc.kill()
            await proc.wait()
            raise TesterError(
                "notebook.package.timeout",
                f"Package installation timed out after {int(_INSTALL_TIMEOUT_SECONDS)}s.",
                504,
            ) from exc

        if proc.returncode != 0:
            err_text = stderr.decode("utf-8", errors="replace").strip()
            raise TesterError(
                "notebook.package.install_failed",
                f"Package installation failed: {err_text[:600]}",
                400,
            )

    async def uninstall_package(
        self, actor: Actor, package_name: str, request_id: str
    ) -> None:
        if actor.platform_role != "admin":
            raise TesterError(
                "auth.forbidden",
                "Only platform administrators may uninstall managed packages.",
                403,
            )
        norm_name, _ = validate_package_spec(package_name)

        async with self._install_lock:
            managed_dir = get_managed_packages_dir()
            removed_any = False
            if managed_dir.is_dir():
                for dist in importlib.metadata.distributions(path=[str(managed_dir)]):
                    dname = dist.metadata.get("Name")
                    if dname and canonicalize_name(dname) == norm_name:
                        files = dist.files or []
                        for rel in files:
                            target = (managed_dir / str(rel)).resolve()
                            if target.is_relative_to(managed_dir.resolve()):
                                with contextlib.suppress(OSError):
                                    if target.is_file() or target.is_symlink():
                                        target.unlink()
                        dist_path = getattr(dist, "_path", None)
                        if isinstance(dist_path, Path) and dist_path.exists():
                            shutil.rmtree(dist_path, ignore_errors=True)
                        removed_any = True
                importlib.invalidate_caches()

            def _write(conn: apsw.Connection) -> bool:
                conn.execute(
                    "DELETE FROM notebook_packages WHERE name = ?", (norm_name,)
                )
                deleted = conn.changes() > 0 or removed_any
                if deleted:
                    record_audit(
                        conn,
                        "notebook.package.uninstall",
                        "success",
                        request_id,
                        actor_user_id=actor.user_id,
                        team_id=actor.team_id,
                        credential=actor.credential,
                        details={"package": norm_name},
                    )
                return deleted

            if not await self.writer.execute_write(_write):
                raise TesterError(
                    "notebook.package.not_found",
                    f"Managed package '{norm_name}' is not installed.",
                    404,
                )
