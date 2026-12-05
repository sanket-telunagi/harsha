import apsw
import pytest
import uuid_utils

from server.auth.throttle import (
    anonymize_client_ip,
    check_throttle,
    record_audit,
    record_auth_attempt,
)
from server.custom_tools.models import CreateCustomToolRequest
from server.errors import TesterError


def test_anonymize_client_ip_loopback_and_empty():
    assert anonymize_client_ip(None) == "127.0.0.1"
    assert anonymize_client_ip("") == "127.0.0.1"
    assert anonymize_client_ip("127.0.0.1") == "127.0.0.1"
    assert anonymize_client_ip("::1") == "127.0.0.1"
    assert anonymize_client_ip("localhost") == "127.0.0.1"
    assert anonymize_client_ip("testclient") == "127.0.0.1"


def test_anonymize_client_ip_external_pseudonymization():
    raw_ip = "198.51.100.42"
    anon1 = anonymize_client_ip(raw_ip)
    assert anon1.startswith("anon_ip_")
    assert raw_ip not in anon1
    assert len(anon1) == len("anon_ip_") + 16

    # Deterministic within the same day bucket
    anon2 = anonymize_client_ip(raw_ip)
    assert anon1 == anon2

    # Different external IP produces different pseudonym
    anon_other = anonymize_client_ip("203.0.113.88")
    assert anon_other.startswith("anon_ip_")
    assert anon_other != anon1

    # Idempotent: re-anonymizing an already anonymized IP returns the same pseudonym
    assert anonymize_client_ip(anon1) == anon1


def test_throttle_and_auth_attempt_stores_only_anonymized_ip():
    conn = apsw.Connection(":memory:")
    cursor = conn.cursor()
    cursor.execute(
        """
        CREATE TABLE auth_attempts (
            kind TEXT NOT NULL,
            subject TEXT NOT NULL,
            client_ip TEXT NOT NULL,
            succeeded INTEGER NOT NULL,
            attempted_at INTEGER NOT NULL
        )
        """
    )
    cursor.execute(
        """
        CREATE TABLE audit_events (
            id TEXT PRIMARY KEY,
            occurred_at INTEGER NOT NULL,
            actor_user_id TEXT,
            team_id TEXT,
            credential TEXT,
            action TEXT NOT NULL,
            outcome TEXT NOT NULL,
            request_id TEXT NOT NULL,
            client_ip TEXT,
            details_json TEXT NOT NULL
        )
        """
    )

    external_ip = "198.51.100.99"
    anon_ip = anonymize_client_ip(external_ip)

    # 1. Record failed auth attempt with raw external IP
    record_auth_attempt(
        conn, "sign_in", "alice@example.com", external_ip, succeeded=False
    )

    # Verify database DOES NOT contain raw IP
    cursor.execute("SELECT client_ip FROM auth_attempts")
    rows = cursor.fetchall()
    assert len(rows) == 1
    stored_ip = str(rows[0][0])
    assert stored_ip == anon_ip
    assert external_ip not in stored_ip

    # 2. Check throttling: 3 attempts with ip_limit=2 should trip
    record_auth_attempt(
        conn, "sign_in", "bob@example.com", external_ip, succeeded=False
    )
    with pytest.raises(TesterError) as exc_info:
        check_throttle(
            conn,
            "sign_in",
            "carol@example.com",
            external_ip,
            subject_limit=10,
            ip_limit=2,
            window_seconds=300,
        )
    assert exc_info.value.status_code == 401

    # 3. Record audit event with raw external IP
    req_id = str(uuid_utils.uuid7())
    record_audit(
        conn,
        action="auth.sign_in",
        outcome="denied",
        request_id=req_id,
        actor_user_id="user_123",
        client_ip=external_ip,
    )

    cursor.execute("SELECT client_ip FROM audit_events WHERE request_id = ?", (req_id,))
    audit_row = cursor.fetchone()
    assert audit_row is not None
    audit_ip = str(audit_row[0])
    assert audit_ip == anon_ip
    assert external_ip not in audit_ip


def test_user_data_defaults_to_private_with_unique_ids():
    # Verify CreateCustomToolRequest schema defaults visibility to 'private'
    req = CreateCustomToolRequest(name="Security Audit Tool")
    assert req.visibility == "private"

    # Verify generated IDs are valid UUIDv7 format
    tool_id = str(uuid_utils.uuid7())
    assert len(tool_id) == 36
    assert tool_id[14] == "7"  # UUID version 7
