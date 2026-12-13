from typing import Any, Literal

import msgspec

Visibility = Literal["private", "team", "public"]
TeamAccess = Literal["none", "read", "write"]


class EmailTemplateSpec(msgspec.Struct, kw_only=True):
    id: str
    owner_user_id: str
    team_id: str | None = None
    visibility: Visibility = "private"
    team_access: TeamAccess = "none"
    name: str
    description: str = ""
    category: str = "custom"
    puck_data: dict[str, Any] = msgspec.field(default_factory=dict)
    default_table_ref: str | None = None
    schema_version: int = 1
    created_at: int
    updated_at: int


class UpsertEmailTemplateRequest(msgspec.Struct, kw_only=True):
    id: str | None = None
    name: str
    description: str = ""
    category: str = "custom"
    visibility: Visibility | None = None
    team_access: TeamAccess | None = None
    puck_data: dict[str, Any] = msgspec.field(default_factory=dict)
    default_table_ref: str | None = None
    schema_version: int = 1


class RenderEmailRequest(msgspec.Struct, kw_only=True):
    puck_data: dict[str, Any] = msgspec.field(default_factory=dict)
    table_ref: str | None = None
    variables: dict[str, Any] = msgspec.field(default_factory=dict)
    rows: list[dict[str, Any]] = msgspec.field(default_factory=list)
    outlook_vml_buttons: bool = True


class RenderEmailResponse(msgspec.Struct, kw_only=True):
    subject: str
    preview_text: str
    mjml: str
    html: str
    text: str
    resolved_row_count: int = 0
    warnings: list[str] = msgspec.field(default_factory=list)


class SendEmailTemplateRequest(msgspec.Struct, kw_only=True):
    template_id: str | None = None
    puck_data: dict[str, Any] | None = None
    to: list[str] = msgspec.field(default_factory=list)
    subject_override: str | None = None
    table_ref: str | None = None
    variables: dict[str, Any] = msgspec.field(default_factory=dict)
    rows: list[dict[str, Any]] = msgspec.field(default_factory=list)
    outlook_vml_buttons: bool = True


class SendEmailTemplateResponse(msgspec.Struct, kw_only=True):
    sent_count: int
    recipients: list[str]
    subject: str
    resolved_row_count: int = 0
