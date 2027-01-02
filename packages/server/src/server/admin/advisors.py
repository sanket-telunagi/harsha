"""Deterministic Security & Configuration Advisors (Supabase Studio pattern)."""

from __future__ import annotations

import json
import time
from typing import Literal
from urllib.parse import urlsplit

import apsw
import msgspec

from server.admin.mail_settings import resolve_mail_settings
from server.auth.repository import (
    get_platform_settings_from_db,
    parse_platform_settings,
)
from server.config import Settings

AdvisorSeverity = Literal["critical", "warn", "info"]


class AdvisorItem(msgspec.Struct, rename="camel", frozen=True):
    id: str
    severity: AdvisorSeverity
    category: str
    title: str
    description: str
    remediation_path: str
    remediation_label: str


def _is_local_origin(origin: str) -> bool:
    try:
        host = (urlsplit(origin).hostname or "").lower()
    except Exception:
        return True
    return host in ("", "127.0.0.1", "localhost", "::1")


def compute_advisors(
    conn: apsw.Connection,
    settings: Settings,
    *,
    logs_db_bytes: int = 0,
    backup_schedule_enabled: bool = False,
    last_snapshot_at: int | None = None,
) -> list[AdvisorItem]:
    items: list[AdvisorItem] = []
    raw_settings = get_platform_settings_from_db(conn)
    policy = parse_platform_settings(raw_settings)

    if policy.totp_mode == "off" or settings.resolved_totp_mode == "off":
        items.append(
            AdvisorItem(
                id="totp_disabled",
                severity="critical",
                category="Authentication",
                title="Multi-factor authentication (TOTP) is disabled",
                description="Accounts sign in with password only. Require TOTP for administrators at minimum on shared or remote deployments.",
                remediation_path="/admin/policies",
                remediation_label="Open Policies & MFA",
            )
        )

    if policy.allow_api_proxy_private_networks:
        items.append(
            AdvisorItem(
                id="api_proxy_private_networks",
                severity="warn",
                category="Network",
                title="API Studio proxy can reach private networks",
                description="RFC1918/private addresses (10/8, 172.16/12, 192.168/16) are reachable from the server proxy for signed-in users.",
                remediation_path="/admin/policies",
                remediation_label="Review Policy",
            )
        )

    if settings.dev_mode:
        items.append(
            AdvisorItem(
                id="dev_mode_active",
                severity="warn",
                category="Runtime",
                title="Development mode is enabled",
                description="Loopback origin relaxations and dev reset endpoints are active. Disable dev_mode for production hosting.",
                remediation_path="/admin/runtime",
                remediation_label="Inspect Runtime",
            )
        )

    if not settings.cookie_secure and not _is_local_origin(settings.origin):
        items.append(
            AdvisorItem(
                id="cookie_secure_false",
                severity="warn",
                category="Transport",
                title="Secure cookie flag is disabled on a non-local origin",
                description=f"Origin '{settings.origin}' is not loopback while cookie_secure=false. Enable HTTPS and cookie_secure=true.",
                remediation_path="/admin/runtime",
                remediation_label="View Config",
            )
        )

    # Check high-risk modules open to all members
    raw_caps = raw_settings.get("module_capabilities")
    if raw_caps:
        try:
            caps = json.loads(raw_caps)
            if isinstance(caps, dict):
                risky_open = [
                    m for m in ("ide", "tunnels", "ssh", "custom_tools") if caps.get(m) == "all"
                ]
                if risky_open:
                    items.append(
                        AdvisorItem(
                            id="high_risk_modules_all",
                            severity="info",
                            category="Access",
                            title="High-risk modules are enabled for all members",
                            description=f"Modules {', '.join(risky_open)} are accessible to non-admin accounts. Confirm this matches your trust boundary.",
                            remediation_path="/admin/modules",
                            remediation_label="Review Modules",
                        )
                    )
        except Exception:
            pass

    now_ms = int(time.time() * 1000)
    if not backup_schedule_enabled:
        items.append(
            AdvisorItem(
                id="backup_unscheduled",
                severity="warn",
                category="Backups",
                title="Automatic SQLite snapshots are not enabled",
                description="No recurring local database backup schedule is active. Enable daily snapshots to guard against accidental deletion or corruption.",
                remediation_path="/admin/backup",
                remediation_label="Configure Snapshots",
            )
        )
    elif last_snapshot_at is None or (now_ms - last_snapshot_at) > 7 * 86_400_000:
        items.append(
            AdvisorItem(
                id="backup_stale",
                severity="warn",
                category="Backups",
                title="No recent SQLite snapshot found",
                description="The most recent local snapshot is missing or older than 7 days.",
                remediation_path="/admin/backup",
                remediation_label="Create Snapshot",
            )
        )

    mail_cfg, _ = resolve_mail_settings(conn, settings)
    if mail_cfg is None or not mail_cfg.host:
        items.append(
            AdvisorItem(
                id="smtp_unconfigured",
                severity="info",
                category="Mail",
                title="Outbound SMTP is not configured",
                description="Password reset emails, join request alerts, and tunnel access notifications cannot be delivered automatically.",
                remediation_path="/admin/mail",
                remediation_label="Configure SMTP",
            )
        )

    if logs_db_bytes > 500 * 1024 * 1024:
        items.append(
            AdvisorItem(
                id="logs_db_large",
                severity="info",
                category="Storage",
                title="Request log database exceeds 500 MB",
                description="Consider lowering retention days or raising minLevel to warn in Request Logs settings.",
                remediation_path="/admin/logs",
                remediation_label="Manage Logs",
            )
        )

    order = {"critical": 0, "warn": 1, "info": 2}
    items.sort(key=lambda i: (order.get(i.severity, 3), i.id))
    return items
