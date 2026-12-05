import hashlib
import json
import time
from typing import Any

import apsw
import uuid_utils

from server.errors import TesterError


def anonymize_client_ip(client_ip: str | None) -> str:
    """Anonymize client IP to prevent storing raw IP PII in database records and logs.

    Localhost and loopback IPs are preserved as '127.0.0.1' for development and tests.
    External IP addresses are pseudonymized using a daily rolling salt with SHA-256:
    'anon_ip_<16-hex>' so brute-force rate limiting works for current 24h bursts,
    while historical database records, audit events, and sessions never store raw IP addresses.
    """
    if not client_ip or client_ip in ("127.0.0.1", "::1", "localhost", "testclient"):
        return "127.0.0.1"
    if client_ip.startswith("anon_ip_"):
        return client_ip

    day_bucket = int(time.time() // 86400)
    digest = hashlib.sha256(
        f"tester_ip_salt:{day_bucket}:{client_ip}".encode()
    ).hexdigest()[:16]
    return f"anon_ip_{digest}"


def record_auth_attempt(
    conn: apsw.Connection,
    kind: str,
    subject: str,
    client_ip: str,
    succeeded: bool,
) -> None:
    now = int(time.time() * 1000)
    cursor = conn.cursor()
    safe_ip = anonymize_client_ip(client_ip)
    cursor.execute(
        "INSERT INTO auth_attempts (kind, subject, client_ip, succeeded, attempted_at) VALUES (?, ?, ?, ?, ?)",
        (kind, subject, safe_ip, 1 if succeeded else 0, now),
    )


def check_throttle(
    conn: apsw.Connection,
    kind: str,
    subject: str,
    client_ip: str,
    subject_limit: int,
    ip_limit: int,
    window_seconds: int,
) -> None:
    cutoff = int((time.time() - window_seconds) * 1000)
    cursor = conn.cursor()

    if subject and subject != "-":
        cursor.execute(
            "SELECT count(*) FROM auth_attempts WHERE kind = ? AND subject = ? AND succeeded = 0 AND attempted_at >= ?",
            (kind, subject, cutoff),
        )
        subject_row = cursor.fetchone()
        count_subj = int(subject_row[0]) if subject_row else 0
        if count_subj >= subject_limit:
            raise TesterError(
                "auth.invalid_credentials",
                "Too many failed attempts. Try again later.",
                401,
            )

    safe_ip = anonymize_client_ip(client_ip)
    if safe_ip:
        cursor.execute(
            "SELECT count(*) FROM auth_attempts WHERE kind = ? AND client_ip = ? AND succeeded = 0 AND attempted_at >= ?",
            (kind, safe_ip, cutoff),
        )
        ip_row = cursor.fetchone()
        count_ip = int(ip_row[0]) if ip_row else 0
        if count_ip >= ip_limit:
            raise TesterError(
                "auth.invalid_credentials",
                "Too many failed attempts. Try again later.",
                401,
            )


def record_audit(
    conn: apsw.Connection,
    action: str,
    outcome: str,
    request_id: str,
    actor_user_id: str | None = None,
    team_id: str | None = None,
    credential: str | None = None,
    client_ip: str | None = None,
    details: dict[str, Any] | None = None,
) -> None:
    now = int(time.time() * 1000)
    audit_id = str(uuid_utils.uuid7())
    details_str = json.dumps(details or {})
    safe_ip = anonymize_client_ip(client_ip) if client_ip else None
    cursor = conn.cursor()
    cursor.execute(
        """
        INSERT INTO audit_events (
            id, occurred_at, actor_user_id, team_id, credential, action, outcome, request_id, client_ip, details_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            audit_id,
            now,
            actor_user_id,
            team_id,
            credential,
            action,
            outcome,
            request_id,
            safe_ip,
            details_str,
        ),
    )
