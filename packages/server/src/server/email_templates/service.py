"""Persistence, table-data binding, MJML compilation, and SMTP delivery for email templates."""

from __future__ import annotations

import json
import re
import time
from typing import Any

import apsw
import uuid_utils

from server.auth.actor import Actor
from server.authz import (
    can_admin_shared,
    can_read_shared,
    can_write_shared,
    resolve_visibility,
)
from server.config import Settings
from server.database.connection import open_connection
from server.database.writer import DatabaseWriter
from server.email_templates.mjml_serializer import (
    compile_puck_email,
    sanitize_puck_data,
)
from server.email_templates.schemas import (
    EmailTemplateSpec,
    RenderEmailRequest,
    RenderEmailResponse,
    SendEmailTemplateRequest,
    SendEmailTemplateResponse,
    UpsertEmailTemplateRequest,
)
from server.errors import TesterError
from server.mail import send_html_email
from server.paths import get_db_path
from server.tables.schemas import UserTableSpec
from server.tables.service import TableService

_EMAIL_ADDR_RE = re.compile(
    r"^[^\s@<>()\[\],;:\\\"]+@[^\s@<>()\[\],;:\\\"]+\.[^\s@<>()\[\],;:\\\"]+$"
)


class EmailTemplateService:
    """Manage email builder templates and compile/send them with captured table data."""

    def __init__(
        self,
        writer: DatabaseWriter,
        tables: TableService,
        settings: Settings,
    ) -> None:
        self.writer = writer
        self.tables = tables
        self.settings = settings

    @staticmethod
    def _conn() -> apsw.Connection:
        return open_connection(get_db_path())

    @staticmethod
    def _row_to_spec(row: dict[str, Any]) -> EmailTemplateSpec:
        return EmailTemplateSpec(
            id=str(row["id"]),
            owner_user_id=str(row["owner_user_id"]),
            team_id=row.get("team_id"),
            visibility=row.get("visibility") or "private",
            team_access=row.get("team_access") or "none",
            name=str(row["name"]),
            description=str(row.get("description") or ""),
            category=str(row.get("category") or "custom"),
            puck_data=json.loads(row.get("puck_data_json") or "{}"),
            default_table_ref=row.get("default_table_ref"),
            schema_version=int(row.get("schema_version") or 1),
            created_at=int(row["created_at"]),
            updated_at=int(row["updated_at"]),
        )

    _TEMPLATE_COLS: tuple[str, ...] = (
        "id",
        "owner_user_id",
        "team_id",
        "visibility",
        "team_access",
        "name",
        "description",
        "category",
        "puck_data_json",
        "default_table_ref",
        "schema_version",
        "created_at",
        "updated_at",
    )
    _TEMPLATE_SELECT = ", ".join(_TEMPLATE_COLS)

    @classmethod
    def _fetch_dict_rows(
        cls, conn: apsw.Connection, sql: str, params: tuple[Any, ...]
    ) -> list[dict[str, Any]]:
        cur = conn.execute(sql, params)
        return [dict(zip(cls._TEMPLATE_COLS, r, strict=True)) for r in cur.fetchall()]

    def list_templates(self, actor: Actor) -> list[EmailTemplateSpec]:
        conn = self._conn()
        try:
            rows = self._fetch_dict_rows(
                conn,
                f"SELECT {self._TEMPLATE_SELECT} FROM email_templates ORDER BY updated_at DESC",
                (),
            )
            visible = [
                r
                for r in rows
                if can_read_shared(
                    actor,
                    str(r["owner_user_id"]),
                    str(r.get("visibility") or "private"),
                    r.get("team_id"),
                    str(r.get("team_access") or "none"),
                )
            ]
            return [self._row_to_spec(r) for r in visible]
        finally:
            conn.close()

    def get_template(self, actor: Actor, template_id: str) -> EmailTemplateSpec:
        conn = self._conn()
        try:
            rows = self._fetch_dict_rows(
                conn,
                f"SELECT {self._TEMPLATE_SELECT} FROM email_templates WHERE id = ?",
                (template_id,),
            )
            if not rows:
                raise TesterError(
                    "email_templates.not_found",
                    f"Template '{template_id}' not found.",
                    404,
                )
            row = rows[0]
            if not can_read_shared(
                actor,
                str(row["owner_user_id"]),
                str(row.get("visibility") or "private"),
                row.get("team_id"),
                str(row.get("team_access") or "none"),
            ):
                raise TesterError(
                    "email_templates.forbidden",
                    "You do not have access to this template.",
                    403,
                )
            return self._row_to_spec(row)
        finally:
            conn.close()

    async def upsert_template(
        self, actor: Actor, req: UpsertEmailTemplateRequest
    ) -> EmailTemplateSpec:
        name = req.name.strip()
        if not name:
            raise TesterError(
                "email_templates.invalid_name", "Template name cannot be empty.", 400
            )

        template_id = req.id or str(uuid_utils.uuid7())
        now_ms = int(time.time() * 1000)

        def _write(conn: apsw.Connection) -> EmailTemplateSpec:
            existing = self._fetch_dict_rows(
                conn,
                f"SELECT {self._TEMPLATE_SELECT} FROM email_templates WHERE id = ?",
                (template_id,),
            )
            vis, team_id, team_access = resolve_visibility(
                actor, req.visibility, req.team_access
            )
            if existing:
                ex = existing[0]
                if not can_write_shared(
                    actor,
                    str(ex["owner_user_id"]),
                    str(ex.get("visibility") or "private"),
                    ex.get("team_id"),
                    str(ex.get("team_access") or "none"),
                ):
                    raise TesterError(
                        "email_templates.forbidden",
                        "You cannot modify this template.",
                        403,
                    )
                eff_owner = str(ex["owner_user_id"])
                ex_vis = str(ex.get("visibility") or "private")
                ex_access = str(ex.get("team_access") or "none")
                if (
                    (req.visibility is not None and vis != ex_vis)
                    or (req.team_access is not None and team_access != ex_access)
                ) and not can_admin_shared(actor, eff_owner, ex_vis, ex.get("team_id")):
                    raise TesterError(
                        "email_templates.forbidden",
                        "Only template owners or team owners can change sharing settings.",
                        403,
                    )
                eff_vis = vis if req.visibility is not None else ex_vis
                eff_team = team_id if req.visibility is not None else ex.get("team_id")
                eff_access = (
                    team_access
                    if (req.visibility is not None or req.team_access is not None)
                    else ex_access
                )
                created_at = int(ex["created_at"])
            else:
                eff_owner = actor.user_id
                eff_vis = vis
                eff_team = team_id
                eff_access = team_access
                created_at = now_ms

            sanitized_puck = sanitize_puck_data(req.puck_data)

            conn.execute(
                """
                INSERT INTO email_templates (
                    id, owner_user_id, team_id, visibility, team_access,
                    name, description, category, puck_data_json, default_table_ref,
                    schema_version, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    team_id = excluded.team_id,
                    visibility = excluded.visibility,
                    team_access = excluded.team_access,
                    name = excluded.name,
                    description = excluded.description,
                    category = excluded.category,
                    puck_data_json = excluded.puck_data_json,
                    default_table_ref = excluded.default_table_ref,
                    schema_version = excluded.schema_version,
                    updated_at = excluded.updated_at
                """,
                (
                    template_id,
                    eff_owner,
                    eff_team,
                    eff_vis,
                    eff_access,
                    name,
                    req.description,
                    req.category or "custom",
                    json.dumps(sanitized_puck, ensure_ascii=False),
                    req.default_table_ref,
                    req.schema_version,
                    created_at,
                    now_ms,
                ),
            )
            saved = self._fetch_dict_rows(
                conn,
                f"SELECT {self._TEMPLATE_SELECT} FROM email_templates WHERE id = ?",
                (template_id,),
            )
            return self._row_to_spec(saved[0])

        return await self.writer.execute_write(_write)

    async def delete_template(self, actor: Actor, template_id: str) -> None:
        def _delete(conn: apsw.Connection) -> None:
            row = conn.execute(
                "SELECT owner_user_id, visibility, team_id FROM email_templates WHERE id = ?",
                (template_id,),
            ).fetchone()
            if not row:
                raise TesterError(
                    "email_templates.not_found",
                    f"Template '{template_id}' not found.",
                    404,
                )
            if not can_admin_shared(
                actor, str(row[0]), str(row[1] or "private"), row[2]
            ):
                raise TesterError(
                    "email_templates.forbidden", "You cannot delete this template.", 403
                )
            conn.execute("DELETE FROM email_templates WHERE id = ?", (template_id,))

        await self.writer.execute_write(_delete)

    def _safe_lookup_table(self, actor: Actor, table_ref: str) -> UserTableSpec | None:
        try:
            return self.tables.get_table(actor, table_ref)
        except TesterError:
            return None

    def render_email(
        self, actor: Actor, req: RenderEmailRequest
    ) -> RenderEmailResponse:
        table_spec = (
            self._safe_lookup_table(actor, req.table_ref) if req.table_ref else None
        )
        warnings: list[str] = []
        if req.table_ref and table_spec is None:
            warnings.append(f"Table '{req.table_ref}' was not found or inaccessible.")

        compiled = compile_puck_email(
            req.puck_data,
            table=table_spec,
            table_lookup=lambda ref: self._safe_lookup_table(actor, ref),
            variables=req.variables,
            rows_override=req.rows,
            outlook_vml_buttons=req.outlook_vml_buttons,
        )
        return RenderEmailResponse(
            subject=compiled["subject"],
            preview_text=compiled["preview_text"],
            mjml=compiled["mjml"],
            html=compiled["html"],
            text=compiled["text"],
            resolved_row_count=compiled["resolved_row_count"],
            warnings=[*warnings, *compiled["warnings"]],
        )

    def send_email(
        self, actor: Actor, req: SendEmailTemplateRequest
    ) -> SendEmailTemplateResponse:
        recipients = [r.strip() for r in req.to if r and r.strip()]
        if not recipients:
            raise TesterError(
                "email_templates.no_recipients",
                "Provide at least one recipient email.",
                400,
            )
        if len(recipients) > 50:
            raise TesterError(
                "email_templates.too_many_recipients",
                "Send to at most 50 recipients at once.",
                400,
            )
        for addr in recipients:
            if any(
                ch in addr for ch in ("\r", "\n", "\0")
            ) or not _EMAIL_ADDR_RE.fullmatch(addr):
                raise TesterError(
                    "email_templates.invalid_recipient",
                    f"Invalid email address: {addr}",
                    400,
                )
        from server.admin.mail_settings import resolve_mail_settings_from_disk

        mail_cfg = resolve_mail_settings_from_disk(self.settings)
        if not mail_cfg or not mail_cfg.host:
            raise TesterError(
                "email_templates.smtp_not_configured",
                "SMTP mail settings are not configured on this server (configure SMTP in Admin -> Mail or tester.toml).",
                400,
            )
        if actor.platform_role != "admin":
            conn = open_connection(get_db_path())
            try:
                allowed_emails: set[str] = set()
                if actor.team_id:
                    rows = conn.execute(
                        "SELECT LOWER(u.email) FROM users u JOIN team_members tm ON tm.user_id = u.id "
                        "WHERE tm.team_id = ? AND tm.status = 'active' AND u.status = 'active'",
                        (actor.team_id,),
                    ).fetchall()
                    allowed_emails = {str(r[0]) for r in rows if r and r[0]}
                else:
                    row = conn.execute(
                        "SELECT LOWER(email) FROM users WHERE id = ? AND status = 'active'",
                        (actor.user_id,),
                    ).fetchone()
                    if row and row[0]:
                        allowed_emails = {str(row[0])}
            finally:
                conn.close()
            if any(addr.lower() not in allowed_emails for addr in recipients):
                raise TesterError(
                    "email_templates.forbidden",
                    "Non-admin users may only send template emails to active members of their team.",
                    403,
                )

        puck_data = req.puck_data
        table_ref = req.table_ref
        if puck_data is None:
            if not req.template_id:
                raise TesterError(
                    "email_templates.missing_template",
                    "Provide either template_id or puck_data.",
                    400,
                )
            tpl = self.get_template(actor, req.template_id)
            puck_data = tpl.puck_data
            if not table_ref:
                table_ref = tpl.default_table_ref

        rendered = self.render_email(
            actor,
            RenderEmailRequest(
                puck_data=puck_data,
                table_ref=table_ref,
                variables=req.variables,
                rows=req.rows,
                outlook_vml_buttons=req.outlook_vml_buttons,
            ),
        )
        final_subject = (req.subject_override or "").strip() or rendered.subject
        try:
            sent_count = send_html_email(
                mail_cfg,
                recipients,
                subject=final_subject,
                html_body=rendered.html,
                text_body=rendered.text,
            )
        except Exception as exc:
            raise TesterError(
                "email_templates.send_failed", f"Failed to send email: {exc}", 502
            ) from exc

        return SendEmailTemplateResponse(
            sent_count=sent_count,
            recipients=recipients,
            subject=final_subject,
            resolved_row_count=rendered.resolved_row_count,
        )
