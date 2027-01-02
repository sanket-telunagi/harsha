import asyncio
import contextlib
import shutil
import time
from datetime import UTC
from typing import Any, Literal, cast

import apsw
import uuid_utils

from server.auth.actor import Actor, PendingSession
from server.auth.repository import (
    ensure_installation,
    get_available_teams_for_user,
    get_installation,
    get_platform_settings_from_db,
    get_team_by_id,
    get_team_join_requests_from_db,
    get_user_by_email,
    get_user_by_id,
    get_user_join_requests_from_db,
    get_user_team_membership,
    get_user_teams,
    normalize_email,
    normalize_name,
    parse_platform_settings,
    update_platform_setting_in_db,
)
from server.auth.schemas import (
    AccessTokenListItem,
    AdminDashboardResponse,
    AdminTeamRow,
    AdminUserCounts,
    AdminUserRow,
    AvailableTeamRow,
    JoinRequestInfo,
    PlatformPolicySettings,
    StatusResponse,
    TeamInfo,
    UpdatePlatformSettingsRequest,
    UserInfo,
)
from server.auth.throttle import (
    anonymize_client_ip,
    check_throttle,
    record_audit,
    record_auth_attempt,
)
from server.config import Settings
from server.database.writer import DatabaseWriter
from server.errors import TesterError
from server.mail import (
    send_join_request_notification_email,
    send_password_reset_email,
)
from server.paths import get_data_dir, get_db_path
from server.security.keys import derive_key, get_or_create_data_key
from server.security.passwords import (
    hash_password,
    validate_password,
    verify_dummy_password,
    verify_password,
)
from server.security.tokens import (
    generate_access_token,
    generate_recovery_codes,
    generate_reset_token,
    generate_session_token,
    generate_setup_token,
    hash_recovery_code,
    hash_token,
    normalize_recovery_code,
)
from server.security.totp import (
    decrypt_secret,
    encrypt_secret,
    format_setup_key,
    generate_qr_svg,
    generate_totp_secret,
    secret_to_base32,
    verify_totp_code,
)

ACCESS_TOKEN_SCOPES: dict[str, str] = {
    "auth.me": "Read your profile, teams, and the resources shared with you.",
    "mcp.discover": "List the MCP tools this token can call.",
    "workbook.private": "Use your private SQLite databases and database connections (PostgreSQL, MySQL, MariaDB, Couchbase, Oracle, MSSQL).",
    "workbook.team": "Use the shared workbook of the token's team.",
    "database.query": "Run read-only database statements.",
    "database.write": "Run database statements that change data.",
    "tunnel.use": "List and probe tunnel targets you have access to.",
    "http.request": "Send HTTP requests through tunnel targets.",
    "api.client": "Read API Studio workspaces and send requests through the API proxy.",
    "api.write": "Change API Studio workspaces, documents, and environments.",
    "loadtest.read": "Read load-test runners, runs, and their metrics. Never starts runs.",
    "tools.execute": "Run custom tool actions that their owners exposed, as you.",
    "notebooks.read": "List and run Marimo notebooks you have access to.",
    "notebooks.write": "Create, edit, share, and delete Marimo notebooks.",
    "tables.read": "Read tables and their rows.",
    "tables.write": "Create, update, capture, export, and delete tables and rows.",
    "sequences.read": "List sequence definitions.",
    "sequences.write": "Create, update, reset, delete, and allocate sequence values.",
    "datasets.read": "List and read generated datasets.",
    "datasets.write": "Store and delete generated datasets.",
    "mail.send": "Send email to members of your team through the platform mail server.",
}
ALLOWED_ACCESS_TOKEN_SCOPES = frozenset(ACCESS_TOKEN_SCOPES)


def _expect_sqlite_value[T](value: object, expected: type[T], column: str) -> T:
    if not isinstance(value, expected):
        raise RuntimeError(f"Invalid {column} value in the Tester database")
    return value


class AuthService:
    def __init__(self, writer: DatabaseWriter, settings: Settings) -> None:
        self.writer = writer
        self.settings = settings
        self.data_key = get_or_create_data_key()
        self.totp_key = derive_key(self.data_key, "totp secret encryption")
        self.recovery_key = derive_key(self.data_key, "recovery code hash")
        self._pending_mfa_setups: dict[str, tuple[bytes, int]] = {}

    def rotate_data_key(self, data_key: bytes) -> None:
        self.data_key = data_key
        self.totp_key = derive_key(data_key, "totp secret encryption")
        self.recovery_key = derive_key(data_key, "recovery code hash")

    async def dev_reset_local_data(self, request_id: str) -> str:
        import gc
        import os
        import stat

        from server.workbook.engine import close_all_workbook_connections

        close_all_workbook_connections()
        gc.collect()

        data_dir = get_data_dir()
        now = int(time.time() * 1000)
        raw_token = generate_setup_token()
        token_hash = hash_token(raw_token)
        token_id = str(uuid_utils.uuid7())
        expires_at = now + 3600 * 1000

        def _reset(conn: apsw.Connection) -> None:
            cursor = conn.cursor()
            prev_row = cursor.execute(
                "SELECT created_at FROM installation WHERE id = 1"
            ).fetchone()
            epoch = max(now, int(prev_row[0]) + 1) if prev_row and prev_row[0] is not None else now
            cursor.execute("PRAGMA defer_foreign_keys = ON")
            cursor.execute(
                "SELECT name FROM sqlite_master "
                "WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
            )
            tables = [
                row[0]
                for row in cursor.fetchall()
                if isinstance(row[0], str)
                and row[0] not in {"schema_migrations", "sqlite_sequence"}
            ]
            for table in tables:
                escaped_table = table.replace('"', '""')
                cursor.execute(f'DELETE FROM "{escaped_table}"')

            cursor.execute(
                """
                INSERT OR IGNORE INTO platform_settings (key, value, updated_at) VALUES
                  ('allow_personal_workbook', 'true', 0),
                  ('allow_create_team', 'false', 0),
                  ('default_landing_page', 'account', 0)
                """
            )

            cursor.execute(
                """
                INSERT INTO installation (id, created_at, initialized_at)
                VALUES (1, ?, NULL)
                ON CONFLICT(id) DO UPDATE SET
                    initialized_at = NULL,
                    created_at = excluded.created_at
                """,
                (epoch,),
            )
            cursor.execute(
                """
                INSERT INTO setup_tokens (
                    id, token_hash, created_at, expires_at, consumed_at, revoked_at
                ) VALUES (?, ?, ?, ?, NULL, NULL)
                """,
                (token_id, token_hash, now, expires_at),
            )

        await self.writer.execute_write(_reset)

        def _remove_readonly(func: Any, path: str, excinfo: Any) -> None:
            with contextlib.suppress(Exception):
                os.chmod(path, stat.S_IWRITE)
                func(path)

        with contextlib.suppress(Exception):
            from server.custom_tools.marimo_embed import marimo_registry

            marimo_registry.shutdown_all()

        for name in (
            "teams",
            "users",
            "notebooks",
            "workbooks",
            "runner_runs",
            "loadtest",
            "marimo",
            "ai-cursor",
            "plugin_data",
            "k6",
        ):
            path = data_dir / name
            if path.is_dir():
                for _ in range(5):
                    try:
                        shutil.rmtree(path, onexc=_remove_readonly)
                        break
                    except OSError:
                        gc.collect()
                        await asyncio.sleep(0.1)

        tunnel_lock = data_dir / "tunnels.lock"
        if tunnel_lock.exists():
            with contextlib.suppress(OSError):
                tunnel_lock.unlink()

        return raw_token

    def is_mfa_required(self, platform_role: str) -> bool:
        mode = self.settings.resolved_totp_mode
        if mode == "off":
            return False
        if mode == "admin":
            return platform_role == "admin"
        return True

    async def get_status(
        self,
        actor_or_pending: Actor | PendingSession | None,
        db_conn: apsw.Connection,
    ) -> StatusResponse:
        cursor = db_conn.cursor()
        raw_settings = get_platform_settings_from_db(db_conn)
        policy = parse_platform_settings(raw_settings)

        inst = get_installation(db_conn)
        initialized = inst is not None and inst[1] is not None
        installation_epoch = (
            str(inst[0]) if inst is not None else "uninitialized"
        )
        from server.admin.mail_settings import resolve_mail_settings

        resolved_mail, _ = resolve_mail_settings(db_conn, self.settings)
        pw_reset_mode: Literal["email", "administrator"] = (
            "email"
            if (resolved_mail and resolved_mail.host)
            else "administrator"
        )

        if not initialized:
            cursor.execute("SELECT id, status FROM users WHERE platform_role = 'admin'")
            admin_row = cursor.fetchone()
            if not admin_row:
                setup_step = (
                    "administrator"
                    if isinstance(actor_or_pending, PendingSession)
                    and actor_or_pending.stage == "setup"
                    else "token"
                )
            else:
                admin_id = admin_row[0]
                if not self.is_mfa_required("admin"):
                    if admin_row[1] == "setup":
                        now = int(time.time() * 1000)
                        cursor.execute(
                            "UPDATE users SET status = 'active', updated_at = ? WHERE id = ?",
                            (now, admin_id),
                        )
                        cursor.execute(
                            "UPDATE installation SET initialized_at = ? WHERE id = 1",
                            (now,),
                        )
                        initialized = True
                    setup_step = "ready"
                else:
                    cursor.execute(
                        "SELECT confirmed_at FROM totp_credentials WHERE user_id = ?",
                        (admin_id,),
                    )
                    totp_row = cursor.fetchone()
                    if not totp_row or totp_row[0] is None:
                        setup_step = "authenticator"
                    else:
                        cursor.execute(
                            "SELECT count(*) FROM recovery_codes WHERE user_id = ?",
                            (admin_id,),
                        )
                        codes_row = cursor.fetchone()
                        codes_count = int(codes_row[0]) if codes_row else 0
                        setup_step = "recovery-codes" if codes_count == 0 else "ready"

            stage = (
                actor_or_pending.stage
                if isinstance(actor_or_pending, PendingSession)
                else None
            )
            return StatusResponse(
                initialized=False,
                setup_step=setup_step,
                stage=stage,
                password_reset=pw_reset_mode,
                totp_disabled=self.settings.resolved_totp_mode == "off",
                totp_mode=self.settings.resolved_totp_mode,
                dev_mode=self.settings.dev_mode,
                allow_personal_workbook=policy.allow_personal_workbook,
                allow_create_team=policy.allow_create_team,
                default_landing_page=policy.default_landing_page,
                installation_epoch=installation_epoch,
            )

        if isinstance(actor_or_pending, PendingSession):
            stage = actor_or_pending.stage
            user_data = None
            if stage == "mfa" and actor_or_pending.user_id:
                u = get_user_by_id(db_conn, actor_or_pending.user_id)
                if u:
                    user_data = {"fullName": u["full_name"]}
            return StatusResponse(
                initialized=True,
                setup_step=None,
                stage=stage,
                user=user_data,
                password_reset=pw_reset_mode,
                totp_disabled=self.settings.resolved_totp_mode == "off",
                totp_mode=self.settings.resolved_totp_mode,
                dev_mode=self.settings.dev_mode,
                allow_personal_workbook=policy.allow_personal_workbook,
                allow_create_team=policy.allow_create_team,
                default_landing_page=policy.default_landing_page,
                installation_epoch=installation_epoch,
            )

        if isinstance(actor_or_pending, Actor):
            user_info = UserInfo(
                id=actor_or_pending.user_id,
                email=actor_or_pending.email,
                full_name=actor_or_pending.full_name,
                platform_role=actor_or_pending.platform_role,
            )
            team_info = None
            if actor_or_pending.team_id:
                t = get_user_teams(db_conn, actor_or_pending.user_id)
                matching = next(
                    (x for x in t if x["id"] == actor_or_pending.team_id), None
                )
                if matching:
                    team_info = TeamInfo(
                        id=matching["id"],
                        name=matching["name"],
                        description=matching["description"],
                        role=matching["role"],
                    )

            next_route = None
            if not team_info:
                teams = get_user_teams(db_conn, actor_or_pending.user_id)
                if len(teams) == 0:
                    next_route = policy.default_landing_page
                elif len(teams) == 1:
                    next_route = "workspace"
                else:
                    next_route = "choose-team"

            return StatusResponse(
                initialized=True,
                setup_step=None,
                stage="full",
                user=user_info,
                team=team_info,
                next=next_route,
                password_reset=pw_reset_mode,
                totp_disabled=self.settings.resolved_totp_mode == "off",
                totp_mode=self.settings.resolved_totp_mode,
                dev_mode=self.settings.dev_mode,
                allow_personal_workbook=policy.allow_personal_workbook,
                allow_create_team=policy.allow_create_team,
                default_landing_page=policy.default_landing_page,
                installation_epoch=installation_epoch,
            )

        return StatusResponse(
            initialized=True,
            setup_step=None,
            stage=None,
            password_reset=pw_reset_mode,
            totp_disabled=self.settings.resolved_totp_mode == "off",
            totp_mode=self.settings.resolved_totp_mode,
            dev_mode=self.settings.dev_mode,
            allow_personal_workbook=policy.allow_personal_workbook,
            allow_create_team=policy.allow_create_team,
            default_landing_page=policy.default_landing_page,
            installation_epoch=installation_epoch,
        )

    async def redeem_setup_token(
        self, raw_token: str, client_ip: str, request_id: str
    ) -> tuple[str, str]:
        def _write(conn: apsw.Connection) -> tuple[str, str]:
            inst = ensure_installation(conn)
            if inst[1] is not None:
                raise TesterError("setup.closed", "Setup is already completed.", 409)

            check_throttle(
                conn,
                "setup",
                "-",
                client_ip,
                subject_limit=999,
                ip_limit=10,
                window_seconds=15 * 60,
            )

            token_hash = hash_token(raw_token.strip())
            now = int(time.time() * 1000)
            cursor = conn.cursor()
            cursor.execute(
                "SELECT id, expires_at, consumed_at, revoked_at FROM setup_tokens WHERE token_hash = ?",
                (token_hash,),
            )
            row = cursor.fetchone()
            if not row or row[2] is not None or row[3] is not None or now > row[1]:
                record_auth_attempt(conn, "setup", "-", client_ip, succeeded=False)
                record_audit(
                    conn, "setup.token", "denied", request_id, client_ip=client_ip
                )
                raise TesterError(
                    "auth.invalid_credentials", "Invalid or expired setup token.", 401
                )

            token_id = row[0]
            cursor.execute(
                "UPDATE setup_tokens SET consumed_at = ? WHERE id = ?", (now, token_id)
            )
            record_auth_attempt(conn, "setup", "-", client_ip, succeeded=True)
            record_audit(
                conn, "setup.token", "success", request_id, client_ip=client_ip
            )

            session_id = str(uuid_utils.uuid7())
            new_session_token = generate_session_token()
            new_session_hash = hash_token(new_session_token)
            expires_at = now + 3600 * 1000
            cursor.execute(
                """
                INSERT INTO sessions (id, token_hash, stage, user_id, team_id, mfa_failures, created_at, last_seen_at, expires_at, client_ip)
                VALUES (?, ?, 'setup', NULL, NULL, 0, ?, ?, ?, ?)
                """,
                (
                    session_id,
                    new_session_hash,
                    now,
                    now,
                    expires_at,
                    anonymize_client_ip(client_ip),
                ),
            )
            return ("administrator", new_session_token)

        return await self.writer.execute_write(_write)

    async def setup_administrator(
        self,
        session_id: str,
        full_name: str,
        email: str,
        password: str,
        password_confirmation: str,
        request_id: str,
        client_ip: str,
    ) -> str:
        if password != password_confirmation:
            raise TesterError(
                "auth.invalid_request",
                "Passwords do not match.",
                400,
                {"passwordConfirmation": "Passwords must match."},
            )

        norm_name = normalize_name(full_name)
        norm_email = normalize_email(email)
        validate_password(password, email=norm_email, full_name=norm_name)
        pw_hash = hash_password(password, self.settings.argon2)

        def _write(conn: apsw.Connection) -> str:
            inst = get_installation(conn)
            if inst and inst[1] is not None:
                raise TesterError("setup.closed", "Setup is already completed.", 409)

            now = int(time.time() * 1000)
            cursor = conn.cursor()
            cursor.execute("SELECT id, status FROM users WHERE platform_role = 'admin'")
            admin_row = cursor.fetchone()
            if admin_row:
                user_id = admin_row[0]
                cursor.execute(
                    "UPDATE users SET email = ?, full_name = ?, updated_at = ? WHERE id = ?",
                    (norm_email, norm_name, now, user_id),
                )
                cursor.execute(
                    "UPDATE password_credentials SET password_hash = ?, changed_at = ? WHERE user_id = ?",
                    (pw_hash, now, user_id),
                )
            else:
                user_id = str(uuid_utils.uuid7())
                cursor.execute(
                    """
                    INSERT INTO users (id, email, full_name, platform_role, status, created_at, updated_at)
                    VALUES (?, ?, ?, 'admin', 'setup', ?, ?)
                    """,
                    (user_id, norm_email, norm_name, now, now),
                )
                cursor.execute(
                    "INSERT INTO password_credentials (user_id, password_hash, changed_at) VALUES (?, ?, ?)",
                    (user_id, pw_hash, now),
                )

            cursor.execute(
                "UPDATE sessions SET user_id = ? WHERE id = ?", (user_id, session_id)
            )
            if not self.is_mfa_required("admin"):
                cursor.execute(
                    "UPDATE users SET status = 'active', updated_at = ? WHERE id = ?",
                    (now, user_id),
                )
                cursor.execute(
                    "UPDATE installation SET initialized_at = ? WHERE id = 1",
                    (now,),
                )
                cursor.execute(
                    "UPDATE sessions SET revoked_at = ? WHERE id = ?",
                    (now, session_id),
                )
                record_audit(
                    conn,
                    "setup.complete",
                    "success",
                    request_id,
                    actor_user_id=user_id,
                )
                return "ready"
            return "authenticator"

        return await self.writer.execute_write(_write)

    async def get_user_mfa_status(self, user_id: str) -> Any:
        from server.auth.schemas import MfaStatusResponse

        def _read(conn: apsw.Connection) -> MfaStatusResponse:
            cursor = conn.cursor()
            cursor.execute(
                "SELECT confirmed_at FROM totp_credentials WHERE user_id = ?",
                (user_id,),
            )
            row = cursor.fetchone()
            configured = bool(row and row[0] is not None)
            confirmed_at = int(row[0]) if (row and row[0] is not None) else None
            mode = self.settings.resolved_totp_mode
            return MfaStatusResponse(
                configured=configured,
                confirmed_at=confirmed_at,
                totp_mode=mode,
                totp_disabled=mode == "off",
            )

        return await self.writer.execute_write(_read)

    async def user_mfa_setup(
        self,
        user_id: str,
        force_new: bool = True,
        *,
        current_password: str | None = None,
    ) -> tuple[str, str]:
        def _write(conn: apsw.Connection) -> tuple[str, str]:
            u = get_user_by_id(conn, user_id)
            if not u or u["status"] != "active":
                raise TesterError("auth.invalid_request", "User not found.", 400)

            cursor = conn.cursor()
            cursor.execute(
                "SELECT secret_encrypted, confirmed_at FROM totp_credentials WHERE user_id = ?",
                (user_id,),
            )
            row = cursor.fetchone()
            already_confirmed = bool(row and row[1] is not None)
            if already_confirmed:
                cursor.execute(
                    "SELECT password_hash FROM password_credentials WHERE user_id = ?",
                    (user_id,),
                )
                pw_row = cursor.fetchone()
                if (
                    not current_password
                    or not pw_row
                    or not verify_password(pw_row[0], current_password, self.settings)
                ):
                    raise TesterError(
                        "auth.invalid_credentials",
                        "Current password verification is required to reconfigure MFA.",
                        403,
                    )

            now = int(time.time() * 1000)
            if row and not force_new and row[1] is None:
                secret_bytes = decrypt_secret(row[0], self.totp_key, user_id)
            else:
                secret_bytes = generate_totp_secret()
                if already_confirmed:
                    # Keep the existing confirmed secret active until verification succeeds.
                    self._pending_mfa_setups[user_id] = (secret_bytes, now + 600_000)
                else:
                    encrypted = encrypt_secret(secret_bytes, self.totp_key, user_id)
                    cursor.execute(
                        """
                        INSERT INTO totp_credentials (user_id, secret_encrypted, key_version, confirmed_at, last_used_step)
                        VALUES (?, ?, 1, NULL, 0)
                        ON CONFLICT(user_id) DO UPDATE SET secret_encrypted = excluded.secret_encrypted, key_version = 1, confirmed_at = NULL, last_used_step = 0
                        """,
                        (user_id, encrypted),
                    )
                    self._pending_mfa_setups.pop(user_id, None)

            b32 = secret_to_base32(secret_bytes)
            qr_svg = generate_qr_svg(u["email"], b32)
            setup_key = format_setup_key(b32)
            return (qr_svg, setup_key)

        return await self.writer.execute_write(_write)

    async def user_mfa_verify(
        self,
        user_id: str,
        code: str,
        *,
        current_session_id: str | None = None,
        client_ip: str = "127.0.0.1",
        request_id: str = "mfa-verify",
    ) -> list[str]:
        raw_codes = generate_recovery_codes(10)

        def _write(conn: apsw.Connection) -> list[str]:
            now = int(time.time() * 1000)
            cursor = conn.cursor()
            pending = self._pending_mfa_setups.get(user_id)
            from_pending = False
            if pending is not None and pending[1] >= now:
                secret_bytes = pending[0]
                last_step = 0
                from_pending = True
            else:
                self._pending_mfa_setups.pop(user_id, None)
                cursor.execute(
                    "SELECT secret_encrypted, confirmed_at, last_used_step FROM totp_credentials WHERE user_id = ?",
                    (user_id,),
                )
                row = cursor.fetchone()
                if not row:
                    raise TesterError(
                        "auth.wrong_stage",
                        "Authenticator secret not initialized.",
                        409,
                    )
                secret_bytes = decrypt_secret(row[0], self.totp_key, user_id)
                last_step = row[2]

            accepted_step = verify_totp_code(
                secret_bytes, code, last_used_step=last_step
            )

            if from_pending:
                self._pending_mfa_setups.pop(user_id, None)
                encrypted = encrypt_secret(secret_bytes, self.totp_key, user_id)
                cursor.execute(
                    """
                    INSERT INTO totp_credentials (user_id, secret_encrypted, key_version, confirmed_at, last_used_step)
                    VALUES (?, ?, 1, ?, ?)
                    ON CONFLICT(user_id) DO UPDATE SET
                        secret_encrypted = excluded.secret_encrypted,
                        key_version = 1,
                        confirmed_at = excluded.confirmed_at,
                        last_used_step = excluded.last_used_step
                    """,
                    (user_id, encrypted, now, accepted_step),
                )
            else:
                cursor.execute(
                    "UPDATE totp_credentials SET confirmed_at = ?, last_used_step = ? WHERE user_id = ?",
                    (now, accepted_step, user_id),
                )

            cursor.execute("DELETE FROM recovery_codes WHERE user_id = ?", (user_id,))
            for c in raw_codes:
                clean = normalize_recovery_code(c)
                h = hash_recovery_code(clean, self.recovery_key)
                code_id = str(uuid_utils.uuid7())
                cursor.execute(
                    "INSERT INTO recovery_codes (id, user_id, code_hash, generated_at, used_at) VALUES (?, ?, ?, ?, NULL)",
                    (code_id, user_id, h, now),
                )
            if current_session_id:
                cursor.execute(
                    "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL",
                    (now, user_id, current_session_id),
                )
            record_audit(
                conn,
                "auth.mfa.enable",
                "success",
                request_id,
                actor_user_id=user_id,
                client_ip=client_ip,
            )
            return raw_codes

        return await self.writer.execute_write(_write)

    async def user_mfa_disable(
        self,
        user_id: str,
        *,
        current_password: str | None = None,
        current_session_id: str | None = None,
        client_ip: str = "127.0.0.1",
        request_id: str = "mfa-disable",
    ) -> None:
        def _write(conn: apsw.Connection) -> None:
            u = get_user_by_id(conn, user_id)
            if not u or u["status"] != "active":
                raise TesterError("auth.invalid_request", "User not found.", 400)
            if self.is_mfa_required(u["platform_role"]):
                raise TesterError(
                    "auth.forbidden",
                    "MFA cannot be disabled while required by platform policy.",
                    403,
                )
            cursor = conn.cursor()
            cursor.execute(
                "SELECT password_hash FROM password_credentials WHERE user_id = ?",
                (user_id,),
            )
            pw_row = cursor.fetchone()
            if (
                not current_password
                or not pw_row
                or not verify_password(pw_row[0], current_password, self.settings)
            ):
                raise TesterError(
                    "auth.invalid_credentials",
                    "Current password verification is required to disable MFA.",
                    403,
                )
            now = int(time.time() * 1000)
            self._pending_mfa_setups.pop(user_id, None)
            cursor.execute("DELETE FROM totp_credentials WHERE user_id = ?", (user_id,))
            cursor.execute("DELETE FROM recovery_codes WHERE user_id = ?", (user_id,))
            if current_session_id:
                cursor.execute(
                    "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL",
                    (now, user_id, current_session_id),
                )
            record_audit(
                conn,
                "auth.mfa.disable",
                "success",
                request_id,
                actor_user_id=user_id,
                client_ip=client_ip,
            )

        await self.writer.execute_write(_write)

    async def setup_get_or_create_authenticator(self, user_id: str) -> tuple[str, str]:
        def _write(conn: apsw.Connection) -> tuple[str, str]:
            u = get_user_by_id(conn, user_id)
            if not u:
                raise TesterError("auth.invalid_request", "Admin user not found.", 400)

            cursor = conn.cursor()
            cursor.execute(
                "SELECT secret_encrypted, confirmed_at FROM totp_credentials WHERE user_id = ?",
                (user_id,),
            )
            row = cursor.fetchone()
            if row:
                secret_bytes = decrypt_secret(row[0], self.totp_key, user_id)
            else:
                secret_bytes = generate_totp_secret()
                encrypted = encrypt_secret(secret_bytes, self.totp_key, user_id)
                cursor.execute(
                    """
                    INSERT INTO totp_credentials (user_id, secret_encrypted, key_version, confirmed_at, last_used_step)
                    VALUES (?, ?, 1, NULL, 0)
                    """,
                    (user_id, encrypted),
                )

            b32 = secret_to_base32(secret_bytes)
            qr_svg = generate_qr_svg(u["email"], b32)
            setup_key = format_setup_key(b32)
            return (qr_svg, setup_key)

        return await self.writer.execute_write(_write)

    async def setup_verify_authenticator(self, user_id: str, code: str) -> str:
        def _write(conn: apsw.Connection) -> str:
            cursor = conn.cursor()
            cursor.execute(
                "SELECT secret_encrypted, confirmed_at, last_used_step FROM totp_credentials WHERE user_id = ?",
                (user_id,),
            )
            row = cursor.fetchone()
            if not row:
                raise TesterError(
                    "auth.wrong_stage", "Authenticator secret not initialized.", 409
                )

            secret_bytes = decrypt_secret(row[0], self.totp_key, user_id)
            last_step = row[2]
            accepted_step = verify_totp_code(
                secret_bytes, code, last_used_step=last_step
            )

            now = int(time.time() * 1000)
            cursor.execute(
                "UPDATE totp_credentials SET confirmed_at = ?, last_used_step = ? WHERE user_id = ?",
                (now, accepted_step, user_id),
            )
            return "recovery-codes"

        return await self.writer.execute_write(_write)

    async def setup_generate_recovery_codes(self, user_id: str) -> list[str]:
        raw_codes = generate_recovery_codes(10)

        def _write(conn: apsw.Connection) -> list[str]:
            cursor = conn.cursor()
            cursor.execute("DELETE FROM recovery_codes WHERE user_id = ?", (user_id,))
            now = int(time.time() * 1000)

            for code in raw_codes:
                clean = normalize_recovery_code(code)
                h = hash_recovery_code(clean, self.recovery_key)
                code_id = str(uuid_utils.uuid7())
                cursor.execute(
                    "INSERT INTO recovery_codes (id, user_id, code_hash, generated_at, used_at) VALUES (?, ?, ?, ?, NULL)",
                    (code_id, user_id, h, now),
                )
            return raw_codes

        return await self.writer.execute_write(_write)

    async def setup_complete(
        self, session_id: str, user_id: str, saved: bool, request_id: str
    ) -> None:
        if not saved:
            raise TesterError(
                "auth.invalid_request",
                "Must confirm recovery codes were saved.",
                400,
                {"saved": "Confirm that you saved your recovery codes."},
            )

        def _write(conn: apsw.Connection) -> None:
            cursor = conn.cursor()
            cursor.execute(
                "SELECT confirmed_at FROM totp_credentials WHERE user_id = ?",
                (user_id,),
            )
            row = cursor.fetchone()
            if not row or row[0] is None:
                raise TesterError(
                    "setup.closed", "Authenticator must be confirmed first.", 409
                )

            cursor.execute(
                "SELECT count(*) FROM recovery_codes WHERE user_id = ?", (user_id,)
            )
            codes_row = cursor.fetchone()
            if not codes_row or int(codes_row[0]) == 0:
                raise TesterError(
                    "setup.closed", "Recovery codes must be generated first.", 409
                )

            now = int(time.time() * 1000)
            cursor.execute(
                "UPDATE users SET status = 'active', updated_at = ? WHERE id = ?",
                (now, user_id),
            )
            cursor.execute(
                "UPDATE installation SET initialized_at = ? WHERE id = 1", (now,)
            )
            cursor.execute(
                "UPDATE sessions SET revoked_at = ? WHERE id = ?", (now, session_id)
            )
            record_audit(
                conn, "setup.complete", "success", request_id, actor_user_id=user_id
            )

        await self.writer.execute_write(_write)

    async def sign_in_password(
        self, email: str, password: str, client_ip: str, request_id: str
    ) -> tuple[str, str, TeamInfo | None, str | None]:
        norm_email = normalize_email(email)

        def _write(
            conn: apsw.Connection,
        ) -> tuple[str, str, TeamInfo | None, str | None]:
            inst = get_installation(conn)
            if not inst or inst[1] is None:
                raise TesterError("auth.unauthenticated", "Setup not completed.", 401)

            check_throttle(
                conn,
                "sign_in",
                norm_email,
                client_ip,
                subject_limit=5,
                ip_limit=20,
                window_seconds=15 * 60,
            )

            user = get_user_by_email(conn, norm_email)
            if not user or user["status"] != "active":
                verify_dummy_password(password)
                record_auth_attempt(
                    conn, "sign_in", norm_email, client_ip, succeeded=False
                )
                record_audit(
                    conn,
                    "auth.sign_in",
                    "denied",
                    request_id,
                    client_ip=client_ip,
                    details={"email": norm_email},
                )
                raise TesterError(
                    "auth.invalid_credentials", "Check your email and password.", 401
                )

            user_id = user["id"]
            cursor = conn.cursor()
            cursor.execute(
                "SELECT password_hash FROM password_credentials WHERE user_id = ?",
                (user_id,),
            )
            pw_row = cursor.fetchone()
            if not pw_row or not verify_password(
                pw_row[0], password, self.settings.argon2
            ):
                record_auth_attempt(
                    conn, "sign_in", norm_email, client_ip, succeeded=False
                )
                record_audit(
                    conn,
                    "auth.sign_in",
                    "denied",
                    request_id,
                    actor_user_id=user_id,
                    client_ip=client_ip,
                )
                raise TesterError(
                    "auth.invalid_credentials", "Check your email and password.", 401
                )

            record_auth_attempt(conn, "sign_in", norm_email, client_ip, succeeded=True)
            record_audit(
                conn,
                "auth.sign_in",
                "success",
                request_id,
                actor_user_id=user_id,
                client_ip=client_ip,
            )

            now = int(time.time() * 1000)

            if not self.is_mfa_required(user["platform_role"]):
                return self._promote_to_full_session(conn, "", user_id, now, client_ip)

            session_id = str(uuid_utils.uuid7())
            new_token = generate_session_token()
            token_h = hash_token(new_token)
            expires_at = now + 10 * 60 * 1000
            cursor.execute(
                """
                INSERT INTO sessions (id, token_hash, stage, user_id, team_id, mfa_failures, created_at, last_seen_at, expires_at, client_ip)
                VALUES (?, ?, 'mfa', ?, NULL, 0, ?, ?, ?, ?)
                """,
                (
                    session_id,
                    token_h,
                    user_id,
                    now,
                    now,
                    expires_at,
                    anonymize_client_ip(client_ip),
                ),
            )
            return ("mfa", new_token, None, None)

        return await self.writer.execute_write(_write)

    async def verify_mfa_code(
        self,
        session_id: str,
        user_id: str,
        code: str,
        client_ip: str,
        request_id: str,
    ) -> tuple[str, str, TeamInfo | None, str]:
        def _write(conn: apsw.Connection) -> tuple[str, str, TeamInfo | None, str]:
            check_throttle(
                conn,
                "mfa",
                user_id,
                client_ip,
                subject_limit=5,
                ip_limit=20,
                window_seconds=15 * 60,
            )
            cursor = conn.cursor()
            cursor.execute(
                "SELECT secret_encrypted, confirmed_at, last_used_step FROM totp_credentials WHERE user_id = ?",
                (user_id,),
            )
            totp_row = cursor.fetchone()
            if not totp_row:
                raise TesterError(
                    "auth.invalid_credentials", "Authenticator not configured.", 401
                )

            secret_bytes = decrypt_secret(totp_row[0], self.totp_key, user_id)
            last_step = totp_row[2]

            try:
                accepted_step = verify_totp_code(
                    secret_bytes, code, last_used_step=last_step
                )
            except TesterError as e:
                cursor.execute(
                    "UPDATE sessions SET mfa_failures = mfa_failures + 1 WHERE id = ?",
                    (session_id,),
                )
                cursor.execute(
                    "SELECT mfa_failures FROM sessions WHERE id = ?", (session_id,)
                )
                failures_row = cursor.fetchone()
                failures = int(failures_row[0]) if failures_row else 0
                if failures >= 5:
                    now = int(time.time() * 1000)
                    cursor.execute(
                        "UPDATE sessions SET revoked_at = ? WHERE id = ?",
                        (now, session_id),
                    )
                record_auth_attempt(conn, "mfa", user_id, client_ip, succeeded=False)
                record_audit(
                    conn,
                    "auth.mfa",
                    "denied",
                    request_id,
                    actor_user_id=user_id,
                    client_ip=client_ip,
                )
                raise e

            now = int(time.time() * 1000)
            if totp_row[1] is None:
                cursor.execute(
                    """
                    UPDATE totp_credentials
                    SET confirmed_at = ?, last_used_step = ?
                    WHERE user_id = ?
                    """,
                    (now, accepted_step, user_id),
                )
            else:
                cursor.execute(
                    "UPDATE totp_credentials SET last_used_step = ? WHERE user_id = ?",
                    (accepted_step, user_id),
                )
            record_auth_attempt(conn, "mfa", user_id, client_ip, succeeded=True)
            record_audit(
                conn,
                "auth.mfa",
                "success",
                request_id,
                actor_user_id=user_id,
                client_ip=client_ip,
            )

            return self._promote_to_full_session(
                conn, session_id, user_id, now, client_ip
            )

        return await self.writer.execute_write(_write)

    async def verify_recovery_code(
        self,
        session_id: str,
        user_id: str,
        raw_code: str,
        client_ip: str,
        request_id: str,
    ) -> tuple[str, str, TeamInfo | None, str, bool]:
        clean = normalize_recovery_code(raw_code)
        code_h = hash_recovery_code(clean, self.recovery_key)

        def _write(
            conn: apsw.Connection,
        ) -> tuple[str, str, TeamInfo | None, str, bool]:
            check_throttle(
                conn,
                "mfa",
                user_id,
                client_ip,
                subject_limit=5,
                ip_limit=20,
                window_seconds=15 * 60,
            )
            cursor = conn.cursor()
            now = int(time.time() * 1000)
            cursor.execute(
                "SELECT id FROM recovery_codes WHERE user_id = ? AND code_hash = ? AND used_at IS NULL",
                (user_id, code_h),
            )
            row = cursor.fetchone()
            if not row:
                cursor.execute(
                    "UPDATE sessions SET mfa_failures = mfa_failures + 1 WHERE id = ?",
                    (session_id,),
                )
                cursor.execute(
                    "SELECT mfa_failures FROM sessions WHERE id = ?", (session_id,)
                )
                failures_row = cursor.fetchone()
                failures = int(failures_row[0]) if failures_row else 0
                if failures >= 5:
                    cursor.execute(
                        "UPDATE sessions SET revoked_at = ? WHERE id = ?",
                        (now, session_id),
                    )
                record_auth_attempt(conn, "mfa", user_id, client_ip, succeeded=False)
                record_audit(
                    conn,
                    "auth.recovery_code",
                    "denied",
                    request_id,
                    actor_user_id=user_id,
                    client_ip=client_ip,
                )
                raise TesterError(
                    "auth.invalid_credentials",
                    "Code was not accepted.",
                    401,
                    {"recoveryCode": "Invalid recovery code."},
                )

            code_id = row[0]
            cursor.execute(
                "UPDATE recovery_codes SET used_at = ? WHERE id = ?", (now, code_id)
            )
            cursor.execute(
                "SELECT count(*) FROM recovery_codes WHERE user_id = ? AND used_at IS NULL",
                (user_id,),
            )
            remaining_row = cursor.fetchone()
            remaining = int(remaining_row[0]) if remaining_row else 0
            low = remaining <= 2

            record_auth_attempt(conn, "mfa", user_id, client_ip, succeeded=True)
            record_audit(
                conn,
                "auth.recovery_code",
                "success",
                request_id,
                actor_user_id=user_id,
                client_ip=client_ip,
                details={"remaining": remaining},
            )

            stage, new_cookie, team, next_route = self._promote_to_full_session(
                conn, session_id, user_id, now, client_ip
            )
            return (stage, new_cookie, team, next_route, low)

        return await self.writer.execute_write(_write)

    def _promote_to_full_session(
        self,
        conn: apsw.Connection,
        old_session_id: str,
        user_id: str,
        now: int,
        client_ip: str,
    ) -> tuple[str, str, TeamInfo | None, str]:
        cursor = conn.cursor()
        if old_session_id:
            cursor.execute(
                "UPDATE sessions SET revoked_at = ? WHERE id = ?", (now, old_session_id)
            )

        teams = get_user_teams(conn, user_id)
        u = get_user_by_id(conn, user_id)
        assert u is not None

        selected_team_id = None
        selected_team_info = None
        next_route: str

        if len(teams) == 1:
            selected_team_id = teams[0]["id"]
            selected_team_info = TeamInfo(
                id=teams[0]["id"],
                name=teams[0]["name"],
                description=teams[0]["description"],
                role=teams[0]["role"],
            )
            next_route = "workspace"
        elif len(teams) > 1:
            next_route = "choose-team"
        else:
            raw_settings = get_platform_settings_from_db(conn)
            policy = parse_platform_settings(raw_settings)
            next_route = policy.default_landing_page

        new_session_id = str(uuid_utils.uuid7())
        new_token = generate_session_token()
        token_h = hash_token(new_token)
        expires_at = now + 14 * 24 * 3600 * 1000
        cursor.execute(
            """
            INSERT INTO sessions (id, token_hash, stage, user_id, team_id, mfa_failures, created_at, last_seen_at, expires_at, client_ip)
            VALUES (?, ?, 'full', ?, ?, 0, ?, ?, ?, ?)
            """,
            (
                new_session_id,
                token_h,
                user_id,
                selected_team_id,
                now,
                now,
                expires_at,
                anonymize_client_ip(client_ip),
            ),
        )
        return ("full", new_token, selected_team_info, next_route)

    async def sign_out(
        self, session_id: str, actor_id: str | None, request_id: str
    ) -> None:
        def _write(conn: apsw.Connection) -> None:
            now = int(time.time() * 1000)
            conn.cursor().execute(
                "UPDATE sessions SET revoked_at = ? WHERE id = ?", (now, session_id)
            )
            record_audit(
                conn, "auth.sign_out", "success", request_id, actor_user_id=actor_id
            )

        await self.writer.execute_write(_write)

    async def request_password_reset(
        self, email: str, client_ip: str, request_id: str
    ) -> None:
        norm = normalize_email(email)

        def _write(conn: apsw.Connection) -> None:
            check_throttle(
                conn,
                "reset",
                norm,
                client_ip,
                subject_limit=3,
                ip_limit=10,
                window_seconds=3600,
            )
            user = get_user_by_email(conn, norm)
            if not user or user["status"] != "active":
                record_auth_attempt(conn, "reset", norm, client_ip, succeeded=False)
                return

            now = int(time.time() * 1000)
            raw_token = generate_reset_token()
            token_h = hash_token(raw_token)
            expires_at = now + 30 * 60 * 1000
            token_id = str(uuid_utils.uuid7())
            cursor = conn.cursor()
            cursor.execute(
                "UPDATE password_reset_tokens SET consumed_at = ? WHERE user_id = ? AND consumed_at IS NULL",
                (now, user["id"]),
            )
            cursor.execute(
                """
                INSERT INTO password_reset_tokens (id, user_id, token_hash, issued_by, created_at, expires_at, consumed_at)
                VALUES (?, ?, ?, 'email', ?, ?, NULL)
                """,
                (token_id, user["id"], token_h, now, expires_at),
            )
            # Record reset attempts uniformly (succeeded=False for throttle accounting) so
            # valid accounts remain rate-limited and cannot be enumerated via throttle responses.
            record_auth_attempt(conn, "reset", norm, client_ip, succeeded=False)
            record_audit(
                conn,
                "auth.password_reset",
                "success",
                request_id,
                actor_user_id=user["id"],
                client_ip=client_ip,
            )

            from server.admin.mail_settings import resolve_mail_settings

            resolved_mail, _ = resolve_mail_settings(conn, self.settings)
            if resolved_mail and resolved_mail.host:
                link = f"{self.settings.origin}/reset-password/new#token={raw_token}"
                send_password_reset_email(resolved_mail, user["email"], link)

        await self.writer.execute_write(_write)

    async def confirm_password_reset(
        self,
        token: str,
        password: str,
        password_confirmation: str,
        request_id: str,
    ) -> None:
        if password != password_confirmation:
            raise TesterError(
                "auth.invalid_request",
                "Passwords do not match.",
                400,
                {"passwordConfirmation": "Passwords must match."},
            )

        token_h = hash_token(token.strip())

        def _write(conn: apsw.Connection) -> None:
            now = int(time.time() * 1000)
            cursor = conn.cursor()
            cursor.execute(
                "SELECT id, user_id, expires_at, consumed_at FROM password_reset_tokens WHERE token_hash = ?",
                (token_h,),
            )
            row = cursor.fetchone()
            if not row or row[3] is not None or now > row[2]:
                raise TesterError(
                    "auth.invalid_credentials", "Invalid or expired reset link.", 401
                )

            token_id = row[0]
            user_id = row[1]
            u = get_user_by_id(conn, user_id)
            if not u:
                raise TesterError("auth.invalid_credentials", "User not found.", 401)

            validate_password(password, email=u["email"], full_name=u["full_name"])
            pw_hash = hash_password(password, self.settings.argon2)

            cursor.execute(
                "UPDATE password_reset_tokens SET consumed_at = ? WHERE id = ?",
                (now, token_id),
            )
            cursor.execute(
                "UPDATE password_credentials SET password_hash = ?, changed_at = ? WHERE user_id = ?",
                (pw_hash, now, user_id),
            )
            cursor.execute(
                "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
                (now, user_id),
            )
            cursor.execute(
                "UPDATE access_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
                (now, user_id),
            )
            record_audit(
                conn,
                "auth.password_reset",
                "success",
                request_id,
                actor_user_id=user_id,
            )

        await self.writer.execute_write(_write)

    async def create_team(
        self,
        actor: Actor,
        name: str,
        description: str,
        request_id: str,
        join_policy: str = "request",
        allowed_domains: str = "",
    ) -> TeamInfo:
        name_clean = " ".join(name.split())
        description_clean = description.strip()
        policy_choice = (
            join_policy
            if join_policy in ("open", "request", "invite_only")
            else "request"
        )
        domains = allowed_domains.strip().lower()
        if not (1 <= len(name_clean) <= 80):
            raise TesterError(
                "auth.invalid_request",
                "Enter a team name.",
                400,
                {"name": "Enter a team name up to 80 characters."},
            )
        if len(description_clean) > 200:
            raise TesterError(
                "auth.invalid_request",
                "The team description is too long.",
                400,
                {"description": "Use at most 200 characters."},
            )

        def _write(conn: apsw.Connection) -> TeamInfo:
            raw_settings = get_platform_settings_from_db(conn)
            policy = parse_platform_settings(raw_settings)
            if actor.platform_role != "admin" and not policy.allow_create_team:
                raise TesterError(
                    "auth.forbidden", "Platform admin required to create teams.", 403
                )
            cursor = conn.cursor()
            cursor.execute(
                "SELECT id FROM teams WHERE name = ? COLLATE NOCASE AND status = 'active'",
                (name_clean,),
            )
            if cursor.fetchone():
                raise TesterError(
                    "team.name_taken",
                    "A team with that name already exists.",
                    409,
                    {"name": "A team with that name already exists."},
                )

            team_id = str(uuid_utils.uuid7())
            now = int(time.time() * 1000)
            cursor.execute(
                """
                INSERT INTO teams (id, name, description, status, created_by, created_at, join_policy, allowed_domains)
                VALUES (?, ?, ?, 'active', ?, ?, ?, ?)
                """,
                (
                    team_id,
                    name_clean,
                    description_clean,
                    actor.user_id,
                    now,
                    policy_choice,
                    domains,
                ),
            )
            cursor.execute(
                """
                INSERT INTO team_members (team_id, user_id, role, status, created_at)
                VALUES (?, ?, 'owner', 'active', ?)
                """,
                (team_id, actor.user_id, now),
            )
            cursor.execute(
                "UPDATE sessions SET team_id = ? WHERE id = ?",
                (team_id, actor.credential_id),
            )
            record_audit(
                conn,
                "team.create",
                "success",
                request_id,
                actor_user_id=actor.user_id,
                team_id=team_id,
            )
            record_audit(
                conn,
                "team.select",
                "success",
                request_id,
                actor_user_id=actor.user_id,
                team_id=team_id,
            )

            return TeamInfo(
                id=team_id,
                name=name_clean,
                description=description_clean,
                role="owner",
            )

        return await self.writer.execute_write(_write)

    async def select_team(
        self, actor: Actor, team_id: str, request_id: str
    ) -> TeamInfo:
        def _write(conn: apsw.Connection) -> TeamInfo:
            membership = get_user_team_membership(conn, actor.user_id, team_id)
            if not membership:
                raise TesterError(
                    "team.no_membership",
                    "You are not an active member of this team.",
                    403,
                )

            t = get_team_by_id(conn, team_id)
            if not t or t["status"] != "active":
                raise TesterError("team.no_membership", "Team is not active.", 403)

            cursor = conn.cursor()
            cursor.execute(
                "UPDATE sessions SET team_id = ? WHERE id = ?",
                (team_id, actor.credential_id),
            )
            record_audit(
                conn,
                "team.select",
                "success",
                request_id,
                actor_user_id=actor.user_id,
                team_id=team_id,
            )
            return TeamInfo(
                id=t["id"],
                name=t["name"],
                description=t["description"],
                role=membership,
            )

        return await self.writer.execute_write(_write)

    async def list_teams(
        self, actor: Actor, db_conn: apsw.Connection
    ) -> list[TeamInfo]:
        teams = get_user_teams(db_conn, actor.user_id)
        return [
            TeamInfo(
                id=t["id"], name=t["name"], description=t["description"], role=t["role"]
            )
            for t in teams
        ]

    async def update_platform_settings(
        self,
        actor: Actor,
        data: UpdatePlatformSettingsRequest,
        request_id: str,
    ) -> PlatformPolicySettings:
        if actor.platform_role != "admin":
            raise TesterError(
                "auth.forbidden", "Platform administrator access is required.", 403
            )

        def _write(conn: apsw.Connection) -> PlatformPolicySettings:
            now = int(time.time() * 1000)
            if data.allow_personal_workbook is not None:
                update_platform_setting_in_db(
                    conn,
                    "allow_personal_workbook",
                    "true" if data.allow_personal_workbook else "false",
                    now,
                )
            if data.allow_create_team is not None:
                update_platform_setting_in_db(
                    conn,
                    "allow_create_team",
                    "true" if data.allow_create_team else "false",
                    now,
                )
            if data.default_landing_page is not None:
                update_platform_setting_in_db(
                    conn,
                    "default_landing_page",
                    data.default_landing_page,
                    now,
                )
            if data.allow_api_proxy_private_networks is not None:
                update_platform_setting_in_db(
                    conn,
                    "allow_api_proxy_private_networks",
                    "true" if data.allow_api_proxy_private_networks else "false",
                    now,
                )
            if data.allow_custom_tool_mcp is not None:
                update_platform_setting_in_db(
                    conn,
                    "allow_custom_tool_mcp",
                    "true" if data.allow_custom_tool_mcp else "false",
                    now,
                )
            if data.max_user_database_size_mb is not None:
                update_platform_setting_in_db(
                    conn,
                    "max_user_database_size_mb",
                    str(data.max_user_database_size_mb)
                    if data.max_user_database_size_mb > 0
                    else "",
                    now,
                )
            if data.totp_mode is not None:
                from server.config import normalize_totp_mode, persist_totp_mode

                normalized_mode = normalize_totp_mode(data.totp_mode)
                update_platform_setting_in_db(
                    conn,
                    "totp_mode",
                    normalized_mode,
                    now,
                )
                self.settings.totp_mode = normalized_mode
                self.settings.totp_disabled = normalized_mode == "off"
                persist_totp_mode(normalized_mode)
            record_audit(
                conn,
                "platform_settings.update",
                "success",
                request_id,
                actor_user_id=actor.user_id,
            )
            raw = get_platform_settings_from_db(conn)
            return parse_platform_settings(raw)

        return await self.writer.execute_write(_write)

    async def get_admin_dashboard(
        self, actor: Actor, db_conn: apsw.Connection
    ) -> AdminDashboardResponse:
        if actor.platform_role != "admin":
            raise TesterError(
                "auth.forbidden",
                "Platform administrator access is required.",
                403,
            )
        cursor = db_conn.cursor()
        inst = get_installation(db_conn)
        initialized_at: int | None = None
        if inst is not None and inst[1] is not None:
            initialized_at = int(
                _expect_sqlite_value(inst[1], int, "installation.initialized_at")
            )

        cursor.execute(
            "SELECT status, platform_role, COUNT(*) FROM users GROUP BY status, platform_role"
        )
        total = active = disabled = administrators = 0
        for status, role, count_raw in cursor.fetchall():
            count = int(_expect_sqlite_value(count_raw, int, "user_count"))
            total += count
            if status == "active":
                active += count
                if role == "admin":
                    administrators += count
            elif status == "disabled":
                disabled += count

        cursor.execute(
            """
            SELECT t.id, t.name, t.description, t.status,
              (SELECT COUNT(*) FROM team_members tm
               WHERE tm.team_id = t.id AND tm.status = 'active')
            FROM teams t
            ORDER BY t.name COLLATE NOCASE
            """
        )
        teams = [
            AdminTeamRow(
                id=str(row[0]),
                name=str(row[1]),
                description=str(row[2]),
                status=cast(
                    Literal["active", "archived"],
                    _expect_sqlite_value(row[3], str, "teams.status"),
                ),
                member_count=int(_expect_sqlite_value(row[4], int, "member_count")),
            )
            for row in cursor.fetchall()
        ]

        cursor.execute(
            """
            SELECT id, email, full_name, platform_role, status
            FROM users
            ORDER BY email COLLATE NOCASE
            """
        )
        users = [
            AdminUserRow(
                id=str(row[0]),
                email=str(row[1]),
                full_name=str(row[2]),
                platform_role=cast(
                    Literal["admin", "member"],
                    _expect_sqlite_value(row[3], str, "users.platform_role"),
                ),
                status=cast(
                    Literal["setup", "active", "disabled"],
                    _expect_sqlite_value(row[4], str, "users.status"),
                ),
            )
            for row in cursor.fetchall()
        ]

        return AdminDashboardResponse(
            data_directory=str(get_data_dir()),
            database_path=str(get_db_path()),
            initialized_at=initialized_at,
            user_counts=AdminUserCounts(
                total=total,
                active=active,
                disabled=disabled,
                administrators=administrators,
            ),
            teams=teams,
            users=users,
        )

    async def create_access_token(
        self,
        actor: Actor,
        name: str,
        scopes: list[str],
        expires_in_days: int,
        request_id: str,
    ) -> tuple[dict[str, Any], str]:
        if actor.credential != "session":
            raise TesterError(
                "auth.forbidden", "Access tokens cannot mint access tokens.", 403
            )
        if not actor.team_id:
            raise TesterError(
                "auth.invalid_request",
                "A team must be selected to create an access token.",
                400,
            )
        name_clean = name.strip()
        if not (1 <= len(name_clean) <= 80):
            raise TesterError(
                "auth.invalid_request",
                "Enter a token name.",
                400,
                {"name": "Enter a token name up to 80 characters."},
            )
        if not (1 <= expires_in_days <= 90):
            raise TesterError(
                "auth.invalid_request",
                "Expiry must be between 1 and 90 days.",
                400,
                {"expiresInDays": "Between 1 and 90 days."},
            )
        unknown_scopes = sorted(set(scopes) - ALLOWED_ACCESS_TOKEN_SCOPES)
        if unknown_scopes:
            raise TesterError(
                "auth.invalid_request",
                "One or more scopes are not allowed.",
                400,
                {"scopes": f"Unknown scopes: {', '.join(unknown_scopes)}."},
            )
        if not scopes:
            raise TesterError(
                "auth.invalid_request",
                "Choose at least one scope.",
                400,
                {"scopes": "Choose at least one scope."},
            )

        raw_secret = generate_access_token()
        prefix = raw_secret[:12]
        token_h = hash_token(raw_secret)
        token_id = str(uuid_utils.uuid7())
        now = int(time.time() * 1000)
        exp = now + expires_in_days * 24 * 3600 * 1000
        valid_scopes = sorted(set(scopes))
        scopes_str = " ".join(valid_scopes)

        def _write(conn: apsw.Connection) -> tuple[dict[str, Any], str]:
            cursor = conn.cursor()
            cursor.execute(
                """
                INSERT INTO access_tokens (
                    id, user_id, team_id, name, token_hash, token_prefix, scopes, created_at, expires_at, revoked_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
                """,
                (
                    token_id,
                    actor.user_id,
                    actor.team_id,
                    name_clean,
                    token_h,
                    prefix,
                    scopes_str,
                    now,
                    exp,
                ),
            )
            record_audit(
                conn,
                "token.create",
                "success",
                request_id,
                actor_user_id=actor.user_id,
                team_id=actor.team_id,
            )
            meta = {
                "id": token_id,
                "name": name_clean,
                "tokenPrefix": prefix,
                "scopes": valid_scopes,
                "createdAt": now,
                "expiresAt": exp,
            }
            return (meta, raw_secret)

        return await self.writer.execute_write(_write)

    async def list_access_tokens(
        self, actor: Actor, db_conn: apsw.Connection
    ) -> list[AccessTokenListItem]:
        cursor = db_conn.cursor()
        cursor.execute(
            """
            SELECT id, name, token_prefix, scopes, created_at, expires_at, last_used_at
            FROM access_tokens
            WHERE user_id = ? AND revoked_at IS NULL
            ORDER BY created_at DESC
            """,
            (actor.user_id,),
        )
        tokens: list[AccessTokenListItem] = []
        for row in cursor.fetchall():
            scopes = _expect_sqlite_value(row[3], str, "access token scopes")
            last_used_at = row[6]
            if last_used_at is not None:
                last_used_at = _expect_sqlite_value(
                    last_used_at, int, "access token last_used_at"
                )
            tokens.append(
                AccessTokenListItem(
                    id=_expect_sqlite_value(row[0], str, "access token id"),
                    name=_expect_sqlite_value(row[1], str, "access token name"),
                    token_prefix=_expect_sqlite_value(
                        row[2], str, "access token prefix"
                    ),
                    scopes=scopes.split(),
                    created_at=_expect_sqlite_value(
                        row[4], int, "access token created_at"
                    ),
                    expires_at=_expect_sqlite_value(
                        row[5], int, "access token expires_at"
                    ),
                    last_used_at=last_used_at,
                )
            )
        return tokens

    async def revoke_access_token(
        self, actor: Actor, token_id: str, request_id: str
    ) -> None:
        def _write(conn: apsw.Connection) -> None:
            now = int(time.time() * 1000)
            conn.cursor().execute(
                "UPDATE access_tokens SET revoked_at = ? WHERE id = ? AND user_id = ?",
                (now, token_id, actor.user_id),
            )
            record_audit(
                conn, "token.revoke", "success", request_id, actor_user_id=actor.user_id
            )

        await self.writer.execute_write(_write)

    async def sign_up(
        self,
        full_name: str,
        email: str,
        password: str,
        password_confirmation: str,
        client_ip: str,
        request_id: str,
    ) -> tuple[str, str, str, list[str], str, TeamInfo | None, str | None]:
        if password != password_confirmation:
            raise TesterError(
                "auth.invalid_request",
                "Passwords do not match.",
                400,
                {"passwordConfirmation": "Passwords must match."},
            )

        norm_name = normalize_name(full_name)
        norm_email = normalize_email(email)
        validate_password(password, email=norm_email, full_name=norm_name)
        pw_hash = hash_password(password, self.settings.argon2)

        def _require_initialized(conn: apsw.Connection) -> None:
            inst = get_installation(conn)
            if inst is None or inst[1] is None:
                raise TesterError(
                    "setup.open",
                    "Complete first-time setup before creating accounts.",
                    409,
                )

        def _write(
            conn: apsw.Connection,
        ) -> tuple[str, str, str, list[str], str, TeamInfo | None, str | None]:
            _require_initialized(conn)
            cursor = conn.cursor()
            cursor.execute(
                "SELECT id FROM users WHERE email = ? COLLATE NOCASE", (norm_email,)
            )
            if cursor.fetchone():
                raise TesterError(
                    "auth.invalid_request",
                    "An account with this email already exists.",
                    400,
                    {"email": "An account with this email already exists."},
                )

            now = int(time.time() * 1000)
            user_id = str(uuid_utils.uuid7())

            cursor.execute(
                """
                INSERT INTO users (id, email, full_name, platform_role, status, created_at, updated_at)
                VALUES (?, ?, ?, 'member', 'active', ?, ?)
                """,
                (user_id, norm_email, norm_name, now, now),
            )

            cursor.execute(
                "INSERT INTO password_credentials (user_id, password_hash, changed_at) VALUES (?, ?, ?)",
                (user_id, pw_hash, now),
            )

            record_audit(
                conn,
                "auth.signup",
                "success",
                request_id,
                actor_user_id=user_id,
                client_ip=client_ip,
            )

            if not self.is_mfa_required("member"):
                stage, session_token, team, next_route = self._promote_to_full_session(
                    conn, "", user_id, now, client_ip
                )
                return (session_token, "", "", [], stage, team, next_route)

            raw_recovery_codes = generate_recovery_codes(10)
            totp_secret_bytes = generate_totp_secret()
            b32 = secret_to_base32(totp_secret_bytes)
            qr_svg = generate_qr_svg(norm_email, b32)
            setup_key = format_setup_key(b32)

            encrypted_totp = encrypt_secret(totp_secret_bytes, self.totp_key, user_id)
            cursor.execute(
                """
                INSERT INTO totp_credentials (user_id, secret_encrypted, key_version, confirmed_at, last_used_step)
                VALUES (?, ?, 1, NULL, 0)
                """,
                (user_id, encrypted_totp),
            )

            for code in raw_recovery_codes:
                clean = normalize_recovery_code(code)
                h = hash_recovery_code(clean, self.recovery_key)
                code_id = str(uuid_utils.uuid7())
                cursor.execute(
                    "INSERT INTO recovery_codes (id, user_id, code_hash, generated_at, used_at) VALUES (?, ?, ?, ?, NULL)",
                    (code_id, user_id, h, now),
                )

            session_id = str(uuid_utils.uuid7())
            new_session_token = generate_session_token()
            new_session_hash = hash_token(new_session_token)
            expires_at = now + 10 * 60 * 1000
            cursor.execute(
                """
                INSERT INTO sessions (id, token_hash, stage, user_id, team_id, mfa_failures, created_at, last_seen_at, expires_at, client_ip)
                VALUES (?, ?, 'mfa', ?, NULL, 0, ?, ?, ?, ?)
                """,
                (
                    session_id,
                    new_session_hash,
                    user_id,
                    now,
                    now,
                    expires_at,
                    anonymize_client_ip(client_ip),
                ),
            )

            return (
                new_session_token,
                qr_svg,
                setup_key,
                raw_recovery_codes,
                "mfa",
                None,
                None,
            )

        return await self.writer.execute_write(_write)

    async def get_pending_enrollment(self, user_id: str) -> tuple[str, str]:
        def _write(conn: apsw.Connection) -> tuple[str, str]:
            user = get_user_by_id(conn, user_id)
            if not user or user["status"] != "active":
                raise TesterError(
                    "auth.unauthenticated", "Authentication required.", 401
                )
            cursor = conn.cursor()
            cursor.execute(
                "SELECT secret_encrypted, confirmed_at FROM totp_credentials WHERE user_id = ?",
                (user_id,),
            )
            row = cursor.fetchone()
            if not row:
                secret = generate_totp_secret()
                encrypted = encrypt_secret(secret, self.totp_key, user_id)
                cursor.execute(
                    "INSERT INTO totp_credentials (user_id, secret_encrypted, key_version, confirmed_at, last_used_step) VALUES (?, ?, 1, NULL, 0)",
                    (user_id, encrypted),
                )
            elif row[1] is not None:
                raise TesterError(
                    "auth.wrong_stage",
                    "Authenticator enrollment is already complete.",
                    409,
                )
            else:
                secret = decrypt_secret(row[0], self.totp_key, user_id)
            b32 = secret_to_base32(secret)
            return generate_qr_svg(user["email"], b32), format_setup_key(b32)

        return await self.writer.execute_write(_write)

    async def list_available_teams(
        self, actor: Actor, conn: apsw.Connection, search_query: str = ""
    ) -> list[AvailableTeamRow]:
        rows = get_available_teams_for_user(
            conn, actor.user_id, search_query=search_query, user_email=actor.email
        )
        return [
            AvailableTeamRow(
                id=r["id"],
                name=r["name"],
                description=r["description"],
                owner_name=r["owner_name"],
                join_policy=r["join_policy"],
                allowed_domains=r["allowed_domains"],
                can_direct_join=r["can_direct_join"],
                request_status=r["request_status"],
                request_id=r["request_id"],
            )
            for r in rows
        ]

    async def direct_join_team(
        self, actor: Actor, team_id: str, request_id: str
    ) -> TeamInfo:
        def _write(conn: apsw.Connection) -> TeamInfo:
            team = get_team_by_id(conn, team_id)
            if not team or team["status"] != "active":
                raise TesterError("teams.not_found", "Team not found or inactive.", 404)

            cursor = conn.cursor()
            cursor.execute(
                "SELECT join_policy, allowed_domains FROM teams WHERE id = ?",
                (team_id,),
            )
            row = cursor.fetchone()
            join_policy = row[0] if row and row[0] else "request"
            allowed_domains = row[1] if row and row[1] else ""

            if join_policy != "open":
                raise TesterError(
                    "teams.approval_required",
                    "This team requires an access request and approval by the team owner.",
                    403,
                )

            if allowed_domains:
                user_domain = (
                    actor.email.split("@")[1].lower() if "@" in actor.email else ""
                )
                allowed = [
                    d.strip().lower() for d in allowed_domains.split(",") if d.strip()
                ]
                if user_domain not in allowed:
                    raise TesterError(
                        "teams.domain_restricted",
                        f"Joining this team is restricted to domains: {', '.join(allowed)}",
                        403,
                    )

            now = int(time.time() * 1000)
            cursor.execute(
                "SELECT status FROM team_members WHERE team_id = ? AND user_id = ?",
                (team_id, actor.user_id),
            )
            existing_member = cursor.fetchone()
            if existing_member and existing_member[0] == "suspended":
                raise TesterError(
                    "auth.forbidden",
                    "Your membership in this team is suspended.",
                    403,
                )
            cursor.execute(
                """
                INSERT INTO team_members (team_id, user_id, role, status, created_at)
                VALUES (?, ?, 'member', 'active', ?)
                ON CONFLICT (team_id, user_id) DO UPDATE SET
                  role = 'member',
                  status = 'active'
                """,
                (team_id, actor.user_id, now),
            )

            cursor.execute(
                "UPDATE sessions SET team_id = ? WHERE id = ?",
                (team_id, actor.credential_id),
            )

            record_audit(
                conn,
                "team.direct_join",
                "success",
                request_id,
                actor_user_id=actor.user_id,
                team_id=team_id,
            )

            return TeamInfo(
                id=team["id"],
                name=team["name"],
                description=team["description"] or "",
                role="member",
            )

        return await self.writer.execute_write(_write)

    async def create_join_request(
        self, actor: Actor, team_id: str, message: str, request_id: str
    ) -> JoinRequestInfo:
        def _write(conn: apsw.Connection) -> JoinRequestInfo:
            team = get_team_by_id(conn, team_id)
            if not team or team["status"] != "active":
                raise TesterError("teams.not_found", "Team not found or inactive.", 404)

            cursor = conn.cursor()
            cursor.execute(
                "SELECT join_policy, allowed_domains FROM teams WHERE id = ?",
                (team_id,),
            )
            p_row = cursor.fetchone()
            join_policy = p_row[0] if p_row and p_row[0] else "request"
            allowed_domains = p_row[1] if p_row and p_row[1] else ""

            if join_policy == "invite_only":
                raise TesterError(
                    "teams.invite_only",
                    "This team is invitation-only and does not accept join requests.",
                    403,
                )

            if allowed_domains:
                user_domain = (
                    actor.email.split("@")[1].lower() if "@" in actor.email else ""
                )
                allowed = [
                    d.strip().lower() for d in allowed_domains.split(",") if d.strip()
                ]
                if user_domain not in allowed:
                    raise TesterError(
                        "teams.domain_restricted",
                        f"Joining this team is restricted to domains: {', '.join(allowed)}",
                        403,
                    )

            cursor.execute(
                "SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ? AND status = 'active'",
                (team_id, actor.user_id),
            )
            if cursor.fetchone():
                raise TesterError(
                    "teams.already_member",
                    "You are already a member of this team.",
                    400,
                )

            cursor.execute(
                "SELECT id FROM team_join_requests WHERE team_id = ? AND user_id = ? AND status = 'pending'",
                (team_id, actor.user_id),
            )
            if cursor.fetchone():
                raise TesterError(
                    "teams.request_exists",
                    "You already have a pending request for this team.",
                    400,
                )

            now = int(time.time() * 1000)
            req_id = str(uuid_utils.uuid7())
            clean_msg = message.strip()[:280]

            cursor.execute(
                """
                INSERT INTO team_join_requests (id, team_id, user_id, status, message, role, created_at)
                VALUES (?, ?, ?, 'pending', ?, 'member', ?)
                """,
                (req_id, team_id, actor.user_id, clean_msg, now),
            )

            record_audit(
                conn,
                "team.join_request.create",
                "success",
                request_id,
                actor_user_id=actor.user_id,
                team_id=team_id,
                details={"request_id": req_id},
            )

            # Send email notification to team owners if mail delivery is configured
            from server.admin.mail_settings import resolve_mail_settings

            resolved_mail, _ = resolve_mail_settings(conn, self.settings)
            if resolved_mail and resolved_mail.host:
                cursor.execute(
                    """
                    SELECT u.email FROM users u
                    JOIN team_members tm ON tm.user_id = u.id
                    WHERE tm.team_id = ? AND tm.role = 'owner' AND tm.status = 'active'
                    """,
                    (team_id,),
                )
                owner_emails: list[str] = [str(r[0]) for r in cursor.fetchall()]
                if not owner_emails:
                    cursor.execute(
                        "SELECT u.email FROM users u JOIN teams t ON t.created_by = u.id WHERE t.id = ?",
                        (team_id,),
                    )
                    c_row = cursor.fetchone()
                    if c_row:
                        owner_emails = [str(c_row[0])]

                workspace_url = f"{self.settings.origin}/workspace?team={team_id}"
                send_join_request_notification_email(
                    resolved_mail,
                    owner_emails,
                    team["name"],
                    actor.full_name,
                    actor.email,
                    clean_msg,
                    workspace_url,
                )

            return JoinRequestInfo(
                id=req_id,
                team_id=team_id,
                team_name=team["name"],
                user_id=actor.user_id,
                user_name=actor.full_name,
                user_email=actor.email,
                status="pending",
                message=clean_msg,
                role="member",
                created_at=now,
                reviewed_at=None,
            )

        return await self.writer.execute_write(_write)

    async def list_team_join_requests(
        self, actor: Actor, team_id: str, conn: apsw.Connection
    ) -> list[JoinRequestInfo]:
        cursor = conn.cursor()
        cursor.execute(
            "SELECT role FROM team_members WHERE team_id = ? AND user_id = ? AND status = 'active'",
            (team_id, actor.user_id),
        )
        membership = cursor.fetchone()
        is_owner = membership and membership[0] == "owner"

        if actor.platform_role != "admin" and not is_owner:
            raise TesterError(
                "auth.forbidden",
                "Only active team owners or administrators can view join requests.",
                403,
            )

        rows = get_team_join_requests_from_db(conn, team_id)
        return [
            JoinRequestInfo(
                id=r["id"],
                team_id=r["team_id"],
                team_name=r["team_name"],
                user_id=r["user_id"],
                user_name=r["user_name"],
                user_email=r["user_email"],
                status=r["status"],
                message=r["message"],
                role=r["role"],
                created_at=r["created_at"],
                reviewed_at=r["reviewed_at"],
            )
            for r in rows
        ]

    async def list_my_join_requests(
        self, actor: Actor, conn: apsw.Connection
    ) -> list[JoinRequestInfo]:
        rows = get_user_join_requests_from_db(conn, actor.user_id)
        return [
            JoinRequestInfo(
                id=r["id"],
                team_id=r["team_id"],
                team_name=r["team_name"],
                user_id=r["user_id"],
                user_name=r["user_name"],
                user_email=r["user_email"],
                status=r["status"],
                message=r["message"],
                role=r["role"],
                created_at=r["created_at"],
                reviewed_at=r["reviewed_at"],
            )
            for r in rows
        ]

    async def review_join_request(
        self,
        actor: Actor,
        request_id: str,
        action: Literal["approve", "reject"],
        role: Literal["owner", "editor", "member"],
        rejection_reason: str,
        req_id: str,
    ) -> JoinRequestInfo:
        def _write(conn: apsw.Connection) -> JoinRequestInfo:
            cursor = conn.cursor()
            cursor.execute(
                """
                SELECT jr.id, jr.team_id, t.name, jr.user_id, u.full_name, u.email,
                       jr.status, jr.message, jr.created_at, t.created_by
                FROM team_join_requests jr
                JOIN teams t ON t.id = jr.team_id
                JOIN users u ON u.id = jr.user_id
                WHERE jr.id = ?
                """,
                (request_id,),
            )
            row = cursor.fetchone()
            if not row:
                raise TesterError("teams.not_found", "Join request not found.", 404)

            target_team_id = row[1]
            req_status = row[6]
            if req_status != "pending":
                raise TesterError(
                    "teams.invalid_state",
                    "Only pending join requests can be reviewed.",
                    409,
                )

            cursor.execute(
                "SELECT role FROM team_members WHERE team_id = ? AND user_id = ? AND status = 'active'",
                (target_team_id, actor.user_id),
            )
            membership_row = cursor.fetchone()
            is_team_owner = membership_row and membership_row[0] == "owner"
            if actor.platform_role != "admin" and not is_team_owner:
                raise TesterError(
                    "auth.forbidden",
                    "Only active team owners or administrators can review join requests.",
                    403,
                )

            now = int(time.time() * 1000)
            target_user_id = row[3]
            assigned_role = "owner" if role == "owner" else "member"

            if action == "approve":
                cursor.execute(
                    """
                    UPDATE team_join_requests
                    SET status = 'approved', role = ?, reviewed_at = ?, reviewed_by = ?
                    WHERE id = ?
                    """,
                    (assigned_role, now, actor.user_id, request_id),
                )
                cursor.execute(
                    """
                    INSERT INTO team_members (team_id, user_id, role, status, created_at)
                    VALUES (?, ?, ?, 'active', ?)
                    ON CONFLICT (team_id, user_id) DO UPDATE SET
                      role = excluded.role,
                      status = 'active'
                    """,
                    (target_team_id, target_user_id, assigned_role, now),
                )
                record_audit(
                    conn,
                    "team.join_request.approve",
                    "success",
                    req_id,
                    actor_user_id=actor.user_id,
                    team_id=target_team_id,
                    details={"target_user_id": target_user_id, "role": assigned_role},
                )
                status_str = "approved"
            else:
                clean_reason = rejection_reason.strip()[:200]
                cursor.execute(
                    """
                    UPDATE team_join_requests
                    SET status = 'rejected', rejection_reason = ?, reviewed_at = ?, reviewed_by = ?
                    WHERE id = ?
                    """,
                    (clean_reason, now, actor.user_id, request_id),
                )
                record_audit(
                    conn,
                    "team.join_request.reject",
                    "success",
                    req_id,
                    actor_user_id=actor.user_id,
                    team_id=target_team_id,
                    details={"target_user_id": target_user_id, "reason": clean_reason},
                )
                status_str = "rejected"

            return JoinRequestInfo(
                id=row[0],
                team_id=row[1],
                team_name=row[2],
                user_id=row[3],
                user_name=row[4],
                user_email=row[5],
                status=cast(Any, status_str),
                message=row[7],
                role=cast(Any, assigned_role),
                created_at=row[8],
                reviewed_at=now,
            )

        return await self.writer.execute_write(_write)

    async def create_team_invitation(
        self,
        actor: Actor,
        team_id: str,
        email: str | None,
        role: Literal["owner", "editor", "member"],
        expires_in_days: int,
        req_id: str,
    ) -> tuple[dict[str, Any], str]:
        if actor.team_id != team_id or actor.team_role != "owner":
            raise TesterError(
                "auth.forbidden", "Only team owners can create invitations.", 403
            )

        import hashlib
        import secrets
        from datetime import datetime, timedelta

        raw_token = f"tst_inv_{secrets.token_urlsafe(32)}"
        token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
        inv_id = str(uuid_utils.uuid7())
        now = datetime.now(UTC)
        expires_at = (now + timedelta(days=expires_in_days)).strftime(
            "%Y-%m-%dT%H:%M:%SZ"
        )
        created_at = now.strftime("%Y-%m-%dT%H:%M:%SZ")
        clean_email = email.strip().lower() if email else None

        def _write(conn: apsw.Connection) -> dict[str, Any]:
            cursor = conn.cursor()
            cursor.execute(
                """
                INSERT INTO team_invitations (id, team_id, email, role, token_hash, created_by, expires_at, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    inv_id,
                    team_id,
                    clean_email,
                    role,
                    token_hash,
                    actor.user_id,
                    expires_at,
                    created_at,
                ),
            )
            return {
                "id": inv_id,
                "team_id": team_id,
                "email": clean_email,
                "role": role,
                "created_by": actor.user_id,
                "expires_at": expires_at,
                "used_at": None,
                "created_at": created_at,
            }

        inv_data = await self.writer.execute_write(_write)
        return inv_data, raw_token

    async def list_team_invitations(
        self,
        actor: Actor,
        team_id: str,
        conn: apsw.Connection,
    ) -> list[dict[str, Any]]:
        if actor.team_id != team_id or actor.team_role != "owner":
            raise TesterError(
                "auth.forbidden", "Only team owners can view invitations.", 403
            )

        cursor = conn.cursor()
        cursor.execute(
            """
            SELECT id, team_id, email, role, created_by, expires_at, used_at, created_at
            FROM team_invitations
            WHERE team_id = ?
            ORDER BY created_at DESC
            """,
            (team_id,),
        )
        invitations = []
        for row in cursor.fetchall():
            invitations.append(
                {
                    "id": row[0],
                    "team_id": row[1],
                    "email": row[2],
                    "role": row[3],
                    "created_by": row[4],
                    "expires_at": row[5],
                    "used_at": row[6],
                    "created_at": row[7],
                }
            )
        return invitations

    async def revoke_team_invitation(
        self,
        actor: Actor,
        team_id: str,
        inv_id: str,
        req_id: str,
    ) -> None:
        if actor.team_id != team_id or actor.team_role != "owner":
            raise TesterError(
                "auth.forbidden", "Only team owners can revoke invitations.", 403
            )

        def _write(conn: apsw.Connection) -> None:
            cursor = conn.cursor()
            cursor.execute(
                "DELETE FROM team_invitations WHERE id = ? AND team_id = ?",
                (inv_id, team_id),
            )
            if conn.changes() == 0:
                raise TesterError("not_found", "Invitation not found.", 404)

        await self.writer.execute_write(_write)

    async def accept_team_invitation(
        self,
        actor: Actor,
        raw_token: str,
        req_id: str,
    ) -> TeamInfo:
        import hashlib
        from datetime import datetime

        token_hash = hashlib.sha256(raw_token.strip().encode("utf-8")).hexdigest()
        now = datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")

        def _write(conn: apsw.Connection) -> TeamInfo:
            cursor = conn.cursor()
            cursor.execute(
                """
                SELECT i.id, i.team_id, i.email, i.role, i.expires_at, i.used_at, t.name, t.description, t.status
                FROM team_invitations i
                JOIN teams t ON t.id = i.team_id
                WHERE i.token_hash = ?
                """,
                (token_hash,),
            )
            row = cursor.fetchone()
            if not row:
                raise TesterError(
                    "auth.invalid_invitation", "Invalid invitation token.", 400
                )

            (
                inv_id,
                team_id,
                email,
                role,
                expires_at,
                used_at,
                team_name,
                team_desc,
                team_status,
            ) = row
            if team_status != "active":
                raise TesterError("teams.not_found", "Team not found or inactive.", 404)
            if used_at:
                raise TesterError(
                    "auth.invitation_used",
                    "This invitation has already been used.",
                    400,
                )
            if expires_at < now:
                raise TesterError(
                    "auth.invitation_expired", "This invitation has expired.", 400
                )
            if email and email.lower() != actor.email.lower():
                raise TesterError(
                    "auth.forbidden",
                    "This invitation was sent to a different email address.",
                    403,
                )

            now_ms = int(time.time() * 1000)
            assigned_role = "owner" if role == "owner" else "member"
            cursor.execute(
                """
                INSERT INTO team_members (team_id, user_id, role, status, created_at)
                VALUES (?, ?, ?, 'active', ?)
                ON CONFLICT(team_id, user_id) DO UPDATE SET
                    role = excluded.role,
                    status = 'active'
                """,
                (team_id, actor.user_id, assigned_role, now_ms),
            )

            cursor.execute(
                "UPDATE team_invitations SET used_at = ? WHERE id = ?",
                (now, inv_id),
            )

            # Auto-select the team for the user's session
            if actor.credential == "session":
                cursor.execute(
                    "UPDATE sessions SET team_id = ? WHERE id = ?",
                    (team_id, actor.credential_id),
                )

            return TeamInfo(
                id=team_id,
                name=team_name,
                description=team_desc or "",
                role=assigned_role,
            )

        return await self.writer.execute_write(_write)
