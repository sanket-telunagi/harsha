import { del, get, post } from "@/api/client";
import type {
  EmailTemplateSpec,
  RenderEmailInput,
  RenderEmailResponse,
  SendEmailTemplateInput,
  SendEmailTemplateResponse,
  UpsertEmailTemplateInput,
} from "./types";

export const emailTemplatesApi = {
  list(): Promise<EmailTemplateSpec[]> {
    return get<EmailTemplateSpec[]>("/api/email-templates");
  },

  get(templateId: string): Promise<EmailTemplateSpec> {
    return get<EmailTemplateSpec>(`/api/email-templates/${encodeURIComponent(templateId)}`);
  },

  upsert(input: UpsertEmailTemplateInput): Promise<EmailTemplateSpec> {
    return post<EmailTemplateSpec>("/api/email-templates", input);
  },

  remove(templateId: string): Promise<void> {
    return del<void>(`/api/email-templates/${encodeURIComponent(templateId)}`);
  },

  render(input: RenderEmailInput): Promise<RenderEmailResponse> {
    return post<RenderEmailResponse>("/api/email-templates/render", input);
  },

  send(input: SendEmailTemplateInput): Promise<SendEmailTemplateResponse> {
    return post<SendEmailTemplateResponse>("/api/email-templates/send", input);
  },
};
