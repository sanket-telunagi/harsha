"""Central coarse module capability registry, policy storage, and ASGI enforcement seam.

Stores policies as JSON in the existing `platform_settings` table under key
`module_capabilities` (no schema migration required):
  - "all"      : enabled for all authenticated users (default)
  - "admin"    : enabled only for platform administrators (ideal for beta/unpolished modules)
  - "disabled" : disabled for everyone
"""

from __future__ import annotations

import json
import time
from typing import Any, Literal

import apsw
import msgspec
from litestar import Request, get, put
from litestar.enums import ScopeType
from litestar.middleware import ASGIMiddleware
from litestar.types import ASGIApp, Receive, Scope, Send

from server.auth.actor import Actor
from server.auth.guards import (
    require_platform_admin,
    require_session_actor,
    web_client_guard,
)
from server.auth.repository import (
    get_platform_settings_from_db,
    update_platform_setting_in_db,
)
from server.database.connection import borrow_read_connection
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.paths import get_db_path

CapabilityMode = Literal["all", "admin", "disabled"]
RiskTier = Literal["low", "medium", "high"]
VALID_MODES: frozenset[str] = frozenset(("all", "admin", "disabled"))
SETTINGS_KEY = "module_capabilities"


class CapabilityDef(msgspec.Struct, frozen=True):
    key: str
    label: str
    description: str
    risk: RiskTier
    prefixes: tuple[str, ...]
    default_mode: CapabilityMode = "all"


CAPABILITY_DEFS: dict[str, CapabilityDef] = {
    "workbook": CapabilityDef(
        key="workbook",
        label="Workbook",
        description="Personal and team SQLite workbooks.",
        risk="medium",
        prefixes=("/api/workbook",),
    ),
    "connections": CapabilityDef(
        key="connections",
        label="DB Connections",
        description="External database connections (PostgreSQL, MySQL, Couchbase, Oracle, MSSQL).",
        risk="high",
        prefixes=("/api/workbook/connections",),
    ),
    "tables": CapabilityDef(
        key="tables",
        label="Tables",
        description="Structured tables and row capture.",
        risk="low",
        prefixes=("/api/tables",),
    ),
    "datasets": CapabilityDef(
        key="datasets",
        label="Datasets",
        description="Generated datasets.",
        risk="low",
        prefixes=("/api/datasets",),
    ),
    "sequences": CapabilityDef(
        key="sequences",
        label="Sequences",
        description="Sequence generators and allocators.",
        risk="low",
        prefixes=("/api/sequences",),
    ),
    "notebooks": CapabilityDef(
        key="notebooks",
        label="Notebooks",
        description="Interactive Marimo Python notebooks.",
        risk="high",
        prefixes=("/api/notebooks",),
    ),
    "api_client": CapabilityDef(
        key="api_client",
        label="API Client & Studio",
        description="HTTP API client, API Studio workspaces, and outbound proxy.",
        risk="high",
        prefixes=("/api/api-client", "/api/api-studio"),
    ),
    "loadtest": CapabilityDef(
        key="loadtest",
        label="Load Testing",
        description="Distributed k6 load testing runners and scenarios.",
        risk="high",
        prefixes=("/api/loadtest",),
    ),
    "scheduler": CapabilityDef(
        key="scheduler",
        label="Schedules",
        description="Recurring cron jobs and triggers.",
        risk="high",
        prefixes=("/api/schedules",),
    ),
    "tools": CapabilityDef(
        key="tools",
        label="Tools Gallery",
        description="Custom tool packages and execution.",
        risk="high",
        prefixes=("/api/custom-tools",),
    ),
    "plugins": CapabilityDef(
        key="plugins",
        label="Plugins",
        description="Out-of-tree custom plugin runtime.",
        risk="high",
        prefixes=("/api/plugins",),
    ),
    "ide": CapabilityDef(
        key="ide",
        label="Code IDE",
        description="Browser IDE and per-user plugin studio.",
        risk="high",
        prefixes=("/api/ide",),
    ),
    "email_templates": CapabilityDef(
        key="email_templates",
        label="Email Builder",
        description="Email template builder and previews.",
        risk="medium",
        prefixes=("/api/email-templates",),
    ),
    "tunnels": CapabilityDef(
        key="tunnels",
        label="Tunnels",
        description="SSH tunnels, bastion targets, and access requests.",
        risk="high",
        prefixes=(
            "/api/tunnels",
            "/api/tunnel-targets",
            "/api/tunnel-access-requests",
            "/api/targets",
        ),
    ),
    "k8s_flags": CapabilityDef(
        key="k8s_flags",
        label="K8s Flags",
        description="Kubernetes ConfigMap feature flags.",
        risk="high",
        prefixes=("/api/k8s-flags",),
    ),
    "ai": CapabilityDef(
        key="ai",
        label="AI Assistant",
        description="AI dock and external model providers.",
        risk="medium",
        prefixes=("/api/ai",),
    ),
}

# Sort longest prefix first so `/api/workbook/connections` matches before `/api/workbook`.
_PREFIX_MAP: tuple[tuple[str, str], ...] = tuple(
    sorted(
        (
            (prefix, cap_key)
            for cap_key, cap_def in CAPABILITY_DEFS.items()
            for prefix in cap_def.prefixes
        ),
        key=lambda item: len(item[0]),
        reverse=True,
    )
)


def capability_for_path(path: str) -> str | None:
    """Return the capability key guarding `path`, or None if unguarded."""
    if not path.startswith("/api/"):
        return None
    for prefix, cap_key in _PREFIX_MAP:
        if path == prefix or path.startswith(prefix + "/"):
            return cap_key
    return None


def parse_capability_policies(raw_settings: dict[str, str]) -> dict[str, CapabilityMode]:
    policies: dict[str, CapabilityMode] = {
        key: cap.default_mode for key, cap in CAPABILITY_DEFS.items()
    }
    raw_json = raw_settings.get(SETTINGS_KEY)
    if not raw_json:
        return policies
    try:
        decoded = json.loads(raw_json)
    except (ValueError, TypeError):
        return policies
    if not isinstance(decoded, dict):
        return policies
    for key, mode in decoded.items():
        if key in CAPABILITY_DEFS and isinstance(mode, str) and mode in VALID_MODES:
            policies[key] = mode  # type: ignore[assignment]
    return policies


def load_capability_policies(conn: apsw.Connection) -> dict[str, CapabilityMode]:
    return parse_capability_policies(get_platform_settings_from_db(conn))


def is_capability_allowed(
    actor: Actor,
    capability: str,
    policies: dict[str, CapabilityMode],
) -> bool:
    mode = policies.get(capability, "all")
    if mode == "disabled":
        return False
    if mode == "admin":
        return actor.platform_role == "admin"
    return True


def effective_capabilities(
    actor: Actor,
    policies: dict[str, CapabilityMode],
) -> list[str]:
    return sorted(
        key for key in CAPABILITY_DEFS if is_capability_allowed(actor, key, policies)
    )


def _enforce_policy(actor: Actor, path: str, policies: dict[str, CapabilityMode]) -> None:
    cap_key = capability_for_path(path)
    if cap_key is None:
        return
    if is_capability_allowed(actor, cap_key, policies):
        return
    cap_def = CAPABILITY_DEFS[cap_key]
    mode = policies.get(cap_key, "all")
    if mode == "disabled":
        raise TesterError(
            "auth.capability_disabled",
            f"The {cap_def.label} module is currently disabled by an administrator.",
            403,
        )
    raise TesterError(
        "auth.capability_admin_only",
        f"The {cap_def.label} module is restricted to platform administrators.",
        403,
    )


_CAPABILITY_CACHE_TTL_S = 2.0
_capability_cache: dict[str, tuple[float, dict[str, CapabilityMode]]] = {}


def _get_cached_capability_policies() -> dict[str, CapabilityMode]:
    db_path = get_db_path()
    key = str(db_path)
    now = time.monotonic()
    cached = _capability_cache.get(key)
    if cached is not None and (now - cached[0]) < _CAPABILITY_CACHE_TTL_S:
        return cached[1]
    with borrow_read_connection(db_path) as conn:
        policies = load_capability_policies(conn)
    _capability_cache[key] = (now, policies)
    return policies


def invalidate_capability_cache() -> None:
    _capability_cache.clear()


class ModuleCapabilityMiddleware(ASGIMiddleware):
    """Single central enforcement seam for coarse module-level access control."""

    scopes = (ScopeType.HTTP,)

    async def handle(
        self,
        scope: Scope,
        receive: Receive,
        send: Send,
        next_app: ASGIApp,
    ) -> None:
        path = scope.get("path", "")
        cap_key = capability_for_path(path)
        if cap_key is not None:
            actor = scope.get("state", {}).get("actor")
            if isinstance(actor, Actor):
                policies = _get_cached_capability_policies()
                _enforce_policy(actor, path, policies)
        await next_app(scope, receive, send)


class CapabilityItem(msgspec.Struct, rename="camel"):
    key: str
    label: str
    description: str
    risk: RiskTier
    mode: CapabilityMode
    prefixes: list[str]


class CapabilitiesResponse(msgspec.Struct, rename="camel"):
    capabilities: list[CapabilityItem]


class UpdateCapabilitiesRequest(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True
):
    modes: dict[str, CapabilityMode]


def _build_response(policies: dict[str, CapabilityMode]) -> CapabilitiesResponse:
    return CapabilitiesResponse(
        capabilities=[
            CapabilityItem(
                key=cap.key,
                label=cap.label,
                description=cap.description,
                risk=cap.risk,
                mode=policies.get(cap.key, cap.default_mode),
                prefixes=list(cap.prefixes),
            )
            for cap in CAPABILITY_DEFS.values()
        ]
    )


@get(
    "/api/admin/capabilities",
    guards=[require_session_actor, require_platform_admin],
)
async def get_admin_capabilities_endpoint(
    request: Request[Any, Any, Any],
) -> CapabilitiesResponse:
    return _build_response(_get_cached_capability_policies())


@put(
    "/api/admin/capabilities",
    guards=[web_client_guard, require_session_actor, require_platform_admin],
)
async def update_admin_capabilities_endpoint(
    request: Request[Any, Any, Any],
    data: UpdateCapabilitiesRequest,
) -> CapabilitiesResponse:
    unknown = [k for k in data.modes if k not in CAPABILITY_DEFS]
    if unknown:
        raise TesterError(
            "authz.invalid_capability",
            f"Unknown capability key(s): {', '.join(sorted(unknown))}.",
            400,
        )
    invalid = [k for k, v in data.modes.items() if v not in VALID_MODES]
    if invalid:
        raise TesterError(
            "authz.invalid_capability_mode",
            "Capability mode must be 'all', 'admin', or 'disabled'.",
            400,
        )

    writer: DatabaseWriter = request.app.state.db_writer

    def _write(conn: apsw.Connection) -> dict[str, CapabilityMode]:
        policies = load_capability_policies(conn)
        for k, v in data.modes.items():
            policies[k] = v
        now = int(time.time() * 1000)
        update_platform_setting_in_db(
            conn,
            SETTINGS_KEY,
            json.dumps(policies, sort_keys=True),
            now,
        )
        return policies

    updated = await writer.execute_write(_write)
    invalidate_capability_cache()
    return _build_response(updated)


capability_handlers = [
    get_admin_capabilities_endpoint,
    update_admin_capabilities_endpoint,
]
