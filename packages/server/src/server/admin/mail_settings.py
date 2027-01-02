"""Encrypted DB-backed SMTP configuration (Option B) with seamless fallback to tester.toml."""

from __future__ import annotations

import logging
import os
import time
from typing import Literal

import apsw
import msgspec
from cryptography.exceptions import InvalidTag

from server.backup.crypto import derive_key, seal_raw, unseal_raw
from server.config import MailSettings, Settings
from server.errors import TesterError
from server.security.keys import get_or_create_data_key

logger = logging.getLogger(__name__)

SMTP_VAULT_PURPOSE = "smtp password encryption"
SmtpSource = Literal["ENV", "DB", "TOML", "DEFAULT"]


class AdminSmtpView(msgspec.Struct, rename="camel", frozen=True):
    enabled: bool
    host: str
    port: int
    username: str
    password_configured: bool
    sender: str
    tls: bool
    source: SmtpSource
    db_override_active: bool
    env_locked: bool
    has_toml_fallback: bool
    updated_at: int | None
    updated_by: str | None


class UpdateAdminSmtpRequest(
    msgspec.Struct, rename="camel", forbid_unknown_fields=True
):
    enabled: bool = True
    host: str = ""
    port: int = 587
    username: str = ""
    password: str | None = None
    clear_password: bool = False
    sender: str = ""
    tls: bool = True


def _smtp_aad(row_id: int = 1, key_version: int = 1) -> bytes:
    return f"smtp_settings:{row_id}:password:{key_version}".encode()


def _env_mail_settings() -> MailSettings | None:
    host = (
        os.environ.get("HARSHA_SMTP_HOST")
        or os.environ.get("TESTER_SMTP_HOST")
        or ""
    ).strip()
    if not host:
        return None
    raw_port = (
        os.environ.get("HARSHA_SMTP_PORT")
        or os.environ.get("TESTER_SMTP_PORT")
        or "587"
    )
    try:
        port = max(1, min(65535, int(raw_port)))
    except ValueError:
        port = 587
    tls_raw = (
        os.environ.get("HARSHA_SMTP_TLS")
        or os.environ.get("TESTER_SMTP_TLS")
        or "true"
    ).lower()
    return MailSettings(
        host=host,
        port=port,
        username=(
            os.environ.get("HARSHA_SMTP_USERNAME")
            or os.environ.get("TESTER_SMTP_USERNAME")
            or ""
        ),
        password=(
            os.environ.get("HARSHA_SMTP_PASSWORD")
            or os.environ.get("TESTER_SMTP_PASSWORD")
            or ""
        ),
        sender=(
            os.environ.get("HARSHA_SMTP_SENDER")
            or os.environ.get("TESTER_SMTP_SENDER")
            or ""
        ),
        tls=tls_raw not in ("0", "false", "no", "off"),
    )


def _table_exists(conn: apsw.Connection, name: str) -> bool:
    row = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?", (name,)
    ).fetchone()
    return row is not None


def _read_db_row(conn: apsw.Connection) -> dict[str, object] | None:
    if not _table_exists(conn, "smtp_settings"):
        return None
    row = conn.execute(
        """
        SELECT enabled, host, port, username, password_encrypted, sender, tls, key_version, updated_at, updated_by
        FROM smtp_settings
        WHERE id = 1
        """
    ).fetchone()
    if row is None:
        return None
    return {
        "enabled": bool(row[0]),
        "host": str(row[1] or ""),
        "port": int(row[2] or 587),
        "username": str(row[3] or ""),
        "password_encrypted": bytes(row[4]) if row[4] is not None else None,
        "sender": str(row[5] or ""),
        "tls": bool(row[6]),
        "key_version": int(row[7] or 1),
        "updated_at": int(row[8] or 0),
        "updated_by": str(row[9]) if row[9] is not None else None,
    }


def _decrypt_password(blob: bytes | None, data_key: bytes | None, key_version: int) -> str:
    if not blob:
        return ""
    try:
        dk = data_key if data_key is not None else get_or_create_data_key()
        key = derive_key(dk, SMTP_VAULT_PURPOSE)
        return unseal_raw(blob, key, _smtp_aad(1, key_version)).decode("utf-8")
    except (InvalidTag, ValueError, Exception):
        logger.warning("Failed to decrypt smtp_settings password; treating as empty.")
        return ""


def resolve_mail_settings(
    conn: apsw.Connection | None,
    settings: Settings | None,
    data_key: bytes | None = None,
) -> tuple[MailSettings | None, SmtpSource]:
    """Resolve effective SMTP settings with precedence: ENV > DB (smtp_settings) > TOML > DEFAULT."""
    env_cfg = _env_mail_settings()
    if env_cfg is not None:
        return env_cfg, "ENV"

    if conn is not None:
        db_row = _read_db_row(conn)
        if db_row is not None:
            if not db_row["enabled"]:
                return None, "DB"
            host = str(db_row["host"]).strip()
            if host:
                blob = db_row["password_encrypted"]
                pw = _decrypt_password(
                    blob if isinstance(blob, bytes) else None,
                    data_key,
                    int(db_row["key_version"]),  # type: ignore[arg-type]
                )
                return (
                    MailSettings(
                        host=host,
                        port=int(db_row["port"]),  # type: ignore[arg-type]
                        username=str(db_row["username"]),
                        password=pw,
                        sender=str(db_row["sender"]),
                        tls=bool(db_row["tls"]),
                    ),
                    "DB",
                )

    if settings is not None and settings.mail and settings.mail.host:
        return settings.mail, "TOML"

    return None, "DEFAULT"


def resolve_mail_settings_from_disk(
    settings: Settings | None,
) -> MailSettings | None:
    """Convenience helper for callers without an open DB connection."""
    from server.database.connection import borrow_read_connection
    from server.paths import get_db_path

    env_cfg = _env_mail_settings()
    if env_cfg is not None:
        return env_cfg
    try:
        with borrow_read_connection(get_db_path()) as conn:
            resolved, _ = resolve_mail_settings(conn, settings)
            return resolved
    except Exception:
        return settings.mail if (settings and settings.mail and settings.mail.host) else None


def get_smtp_view(
    conn: apsw.Connection,
    settings: Settings,
) -> AdminSmtpView:
    env_cfg = _env_mail_settings()
    db_row = _read_db_row(conn)
    toml_cfg = settings.mail if (settings.mail and settings.mail.host) else None

    if env_cfg is not None:
        return AdminSmtpView(
            enabled=True,
            host=env_cfg.host,
            port=env_cfg.port,
            username=env_cfg.username,
            password_configured=bool(env_cfg.password),
            sender=env_cfg.sender,
            tls=env_cfg.tls,
            source="ENV",
            db_override_active=db_row is not None,
            env_locked=True,
            has_toml_fallback=toml_cfg is not None,
            updated_at=int(db_row["updated_at"]) if db_row else None,  # type: ignore[arg-type]
            updated_by=str(db_row["updated_by"]) if (db_row and db_row["updated_by"]) else None,
        )

    if db_row is not None:
        return AdminSmtpView(
            enabled=bool(db_row["enabled"]),
            host=str(db_row["host"]),
            port=int(db_row["port"]),  # type: ignore[arg-type]
            username=str(db_row["username"]),
            password_configured=db_row["password_encrypted"] is not None,
            sender=str(db_row["sender"]),
            tls=bool(db_row["tls"]),
            source="DB",
            db_override_active=True,
            env_locked=False,
            has_toml_fallback=toml_cfg is not None,
            updated_at=int(db_row["updated_at"]),  # type: ignore[arg-type]
            updated_by=str(db_row["updated_by"]) if db_row["updated_by"] else None,
        )

    if toml_cfg is not None:
        return AdminSmtpView(
            enabled=True,
            host=toml_cfg.host,
            port=toml_cfg.port,
            username=toml_cfg.username,
            password_configured=bool(toml_cfg.password),
            sender=toml_cfg.sender,
            tls=toml_cfg.tls,
            source="TOML",
            db_override_active=False,
            env_locked=False,
            has_toml_fallback=True,
            updated_at=None,
            updated_by=None,
        )

    return AdminSmtpView(
        enabled=False,
        host="",
        port=587,
        username="",
        password_configured=False,
        sender="",
        tls=True,
        source="DEFAULT",
        db_override_active=False,
        env_locked=False,
        has_toml_fallback=False,
        updated_at=None,
        updated_by=None,
    )


def save_smtp_settings(
    conn: apsw.Connection,
    data: UpdateAdminSmtpRequest,
    *,
    actor_user_id: str,
    data_key: bytes | None = None,
) -> dict[str, object]:
    if _env_mail_settings() is not None:
        raise TesterError(
            "admin.smtp_env_locked",
            "SMTP settings are locked by environment variables (HARSHA_SMTP_HOST / TESTER_SMTP_HOST).",
            409,
        )

    host = data.host.strip()
    if data.enabled and not host:
        raise TesterError(
            "admin.invalid_smtp_host",
            "Enter an SMTP host when SMTP is enabled.",
            400,
            {"host": "SMTP host is required."},
        )
    if not (1 <= data.port <= 65535):
        raise TesterError(
            "admin.invalid_smtp_port",
            "Port must be between 1 and 65535.",
            400,
            {"port": "Port must be between 1 and 65535."},
        )
    sender = data.sender.strip()
    if any(ch in host for ch in "\r\n\0") or any(ch in sender for ch in "\r\n\0"):
        raise TesterError(
            "admin.invalid_smtp_header",
            "Control characters are not allowed in SMTP fields.",
            400,
        )

    existing = _read_db_row(conn)
    pw_blob: bytes | None = (
        existing["password_encrypted"]  # type: ignore[assignment]
        if existing is not None
        else None
    )
    if data.clear_password:
        pw_blob = None
    elif data.password is not None and data.password != "":
        dk = data_key if data_key is not None else get_or_create_data_key()
        key = derive_key(dk, SMTP_VAULT_PURPOSE)
        pw_blob = seal_raw(data.password.encode("utf-8"), key, _smtp_aad(1, 1))

    now = int(time.time() * 1000)
    conn.execute(
        """
        INSERT INTO smtp_settings (
            id, enabled, host, port, username, password_encrypted, sender, tls, key_version, updated_at, updated_by
        ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            enabled = excluded.enabled,
            host = excluded.host,
            port = excluded.port,
            username = excluded.username,
            password_encrypted = excluded.password_encrypted,
            sender = excluded.sender,
            tls = excluded.tls,
            key_version = 1,
            updated_at = excluded.updated_at,
            updated_by = excluded.updated_by
        """,
        (
            1 if data.enabled else 0,
            host,
            data.port,
            data.username.strip(),
            pw_blob,
            sender,
            1 if data.tls else 0,
            now,
            actor_user_id,
        ),
    )
    return {
        "enabled": data.enabled,
        "host": host,
        "port": data.port,
        "username": data.username.strip(),
        "sender": sender,
        "tls": data.tls,
        "passwordChanged": bool(data.password) or data.clear_password,
    }


def clear_smtp_override(conn: apsw.Connection) -> bool:
    existing = _read_db_row(conn)
    if existing is None:
        return False
    conn.execute("DELETE FROM smtp_settings WHERE id = 1")
    return True
