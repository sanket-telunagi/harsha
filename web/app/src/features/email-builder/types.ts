import type { Data } from "@puckeditor/core";

export type Visibility = "private" | "team" | "public";
export type TeamAccess = "none" | "read" | "write";

export interface EmailRootProps {
  subjectTemplate: string;
  previewText: string;
  bodyBackgroundColor: string;
  canvasWidth: number;
  fontFamily: string;
  globalTextColor: string;
}

export interface DataTableColumnDef {
  key: string;
  label: string;
  align: "left" | "center" | "right";
  format:
    | "text"
    | "number"
    | "currency"
    | "date"
    | "status_pill"
    | "tag_soft"
    | "tag_outlined"
    | "tag_solid"
    | "verified_pill"
    | "outline_status_pill"
    | "mono"
    | "user_profile"
    | "link";
  secondaryKey?: string;
  avatarKey?: string;
  widthPx?: number;
}

export type EmailPuckData = Data<Record<string, any>, EmailRootProps>;

export interface EmailTemplateSpec {
  id: string;
  owner_user_id: string;
  team_id?: string | null;
  visibility: Visibility;
  team_access: TeamAccess;
  name: string;
  description: string;
  category: string;
  puck_data: EmailPuckData;
  default_table_ref: string | null;
  schema_version: number;
  created_at: number;
  updated_at: number;
}

export interface UpsertEmailTemplateInput {
  id?: string | null;
  name: string;
  description?: string;
  category?: string;
  visibility?: Visibility;
  team_access?: TeamAccess;
  puck_data: EmailPuckData;
  default_table_ref?: string | null;
  schema_version?: number;
}

export interface RenderEmailInput {
  puck_data: EmailPuckData;
  table_ref?: string | null;
  variables?: Record<string, unknown>;
  rows?: Record<string, unknown>[];
  outlook_vml_buttons?: boolean;
}

export interface RenderEmailResponse {
  subject: string;
  preview_text: string;
  mjml: string;
  html: string;
  text: string;
  resolved_row_count: number;
  warnings: string[];
}

export interface SendEmailTemplateInput {
  template_id?: string | null;
  puck_data?: EmailPuckData | null;
  to: string[];
  subject_override?: string | null;
  table_ref?: string | null;
  variables?: Record<string, unknown>;
  rows?: Record<string, unknown>[];
  outlook_vml_buttons?: boolean;
}

export interface SendEmailTemplateResponse {
  sent_count: number;
  recipients: string[];
  subject: string;
  resolved_row_count: number;
}

export interface StarterTemplateDef {
  id: string;
  name: string;
  description: string;
  category: "reports" | "notifications" | "digests" | "blank";
  badge: string;
  data: EmailPuckData;
}
