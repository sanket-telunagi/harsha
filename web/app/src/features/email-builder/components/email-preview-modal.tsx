import { Check, Copy, Download, Mail, Monitor, RefreshCw, Send, Smartphone, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { UiSdkModal } from "@/components/ui-sdk/dialog";
import {
  UiSdkTabs,
  UiSdkTabsIndicator,
  UiSdkTabsList,
  UiSdkTabsPanel,
  UiSdkTabsTab,
} from "@/components/ui-sdk/tabs";
import type { ServerTableSpec } from "@/features/tables/tables-api";
import { emailTemplatesApi } from "../api";
import type { EmailPuckData, RenderEmailResponse } from "../types";

export interface EmailPreviewModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  puckData: EmailPuckData;
  tables: ServerTableSpec[];
  initialTableRef: string;
  templateId?: string | null;
}

export function EmailPreviewModal({
  open,
  onOpenChange,
  puckData,
  tables,
  initialTableRef,
  templateId,
}: EmailPreviewModalProps) {
  const [tableRef, setTableRef] = useState(initialTableRef);
  const [outlookVml, setOutlookVml] = useState(true);
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");
  const [tab, setTab] = useState<"html" | "mjml" | "text">("html");
  const [loading, setLoading] = useState(false);
  const [rendered, setRendered] = useState<RenderEmailResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [recipients, setRecipients] = useState("");
  const [subjectOverride, setSubjectOverride] = useState("");
  const [sending, setSending] = useState(false);

  useEffect(() => {
    setTableRef(initialTableRef);
  }, [initialTableRef]);

  const compilePreview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await emailTemplatesApi.render({
        puck_data: puckData,
        table_ref: tableRef || null,
        outlook_vml_buttons: outlookVml,
      });
      setRendered(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to compile MJML email preview.");
    } finally {
      setLoading(false);
    }
  }, [puckData, tableRef, outlookVml]);

  useEffect(() => {
    if (open) {
      void compilePreview();
    }
  }, [open, compilePreview]);

  const handleCopy = async (content: string, label: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
      toast.success(`Copied ${label}`);
    } catch {
      toast.error("Clipboard access denied.");
    }
  };

  const handleDownload = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSend = async () => {
    const toList = recipients
      .split(/[,;\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (toList.length === 0) {
      toast.error("Enter at least one recipient email address.");
      return;
    }
    setSending(true);
    try {
      const res = await emailTemplatesApi.send({
        template_id: templateId ?? null,
        puck_data: puckData,
        to: toList,
        subject_override: subjectOverride.trim() || null,
        table_ref: tableRef || null,
        outlook_vml_buttons: outlookVml,
      });
      toast.success(
        `Sent "${res.subject}" (${res.resolved_row_count} data rows) to ${res.sent_count} recipient(s).`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Email delivery failed.");
    } finally {
      setSending(false);
    }
  };

  return (
    <UiSdkModal
      open={open}
      onOpenChange={onOpenChange}
      title="Email Preview & Send"
      description="Compile with collected data and inspect Classic Outlook HTML, MJML source, and send via SMTP."
      isMaximized
    >
      <div className="flex h-full flex-col bg-canvas">
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-10 border-b border-line px-16 py-10">
          <div className="flex items-center gap-10">
            <Mail className="size-16 text-blue-500" />
            <div>
              <div className="text-sm font-semibold text-primary">
                {rendered?.subject || "Compiled Email Preview"}
              </div>
              <div className="text-[11px] text-secondary">
                {rendered
                  ? `Resolved ${rendered.resolved_row_count} collected row(s) • MRML Classic Outlook HTML`
                  : "Compiling MJML..."}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-8">
            <select
              value={tableRef}
              onChange={(e) => setTableRef(e.target.value)}
              aria-label="Collected data table for preview"
              className="h-30 rounded-lg border border-input bg-field px-8 text-xs text-foreground"
            >
              <option value="">No table bound (placeholders/empty)</option>
              {tables.map((t) => (
                <option key={t.id} value={t.name}>
                  Table: {t.name} ({t.rows.length} rows)
                </option>
              ))}
            </select>

            <label className="inline-flex cursor-pointer items-center gap-6 rounded-lg border border-line px-8 py-4 text-xs text-primary">
              <input
                type="checkbox"
                checked={outlookVml}
                onChange={(e) => setOutlookVml(e.target.checked)}
              />
              <span>Outlook VML Buttons</span>
            </label>

            <div className="inline-flex rounded-lg border border-line bg-subtle p-2">
              <button
                type="button"
                onClick={() => setViewport("desktop")}
                className={`rounded-md px-8 py-4 text-xs ${viewport === "desktop" ? "bg-canvas font-medium text-primary" : "text-secondary"}`}
                aria-label="Desktop preview"
              >
                <Monitor className="size-14" />
              </button>
              <button
                type="button"
                onClick={() => setViewport("mobile")}
                className={`rounded-md px-8 py-4 text-xs ${viewport === "mobile" ? "bg-canvas font-medium text-primary" : "text-secondary"}`}
                aria-label="Mobile preview"
              >
                <Smartphone className="size-14" />
              </button>
            </div>

            <Button
              size="sm"
              variant="outline"
              onClick={() => void compilePreview()}
              disabled={loading}
            >
              <RefreshCw className={`size-13 ${loading ? "animate-spin" : ""}`} />
              Recompile
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => onOpenChange(false)}
              aria-label="Close"
            >
              <X className="size-16" />
            </Button>
          </div>
        </div>

        {/* Warnings */}
        {rendered && rendered.warnings.length > 0 ? (
          <div className="border-b border-amber-300/60 bg-amber-50/70 px-16 py-6 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
            {rendered.warnings.join(" • ")}
          </div>
        ) : null}

        {/* Main tabs */}
        <UiSdkTabs
          value={tab}
          onValueChange={(v) => setTab(v as typeof tab)}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="flex items-center justify-between border-b border-line px-16 py-6">
            <UiSdkTabsList className="relative inline-flex gap-2 rounded-md border border-line bg-subtle p-[3px]">
              <UiSdkTabsIndicator className="pointer-events-none absolute top-[var(--active-tab-top)] left-[var(--active-tab-left)] z-0 h-[var(--active-tab-height)] w-[var(--active-tab-width)] rounded-[4px] border border-line/80 bg-field shadow-xs transition-[left,width,top,height] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] data-[activation-direction=none]:transition-none motion-reduce:transition-none" />
              <UiSdkTabsTab value="html" className="relative z-10 cursor-pointer rounded-[4px] px-10 py-4 text-caption font-medium text-secondary transition-colors hover:text-primary data-[active]:text-primary">
                Rendered HTML
              </UiSdkTabsTab>
              <UiSdkTabsTab value="mjml" className="relative z-10 cursor-pointer rounded-[4px] px-10 py-4 text-caption font-medium text-secondary transition-colors hover:text-primary data-[active]:text-primary">
                MJML Source
              </UiSdkTabsTab>
              <UiSdkTabsTab value="text" className="relative z-10 cursor-pointer rounded-[4px] px-10 py-4 text-caption font-medium text-secondary transition-colors hover:text-primary data-[active]:text-primary">
                Plain Text Fallback
              </UiSdkTabsTab>
            </UiSdkTabsList>

            {rendered ? (
              <div className="flex items-center gap-6">
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    void handleCopy(
                      tab === "mjml"
                        ? rendered.mjml
                        : tab === "text"
                          ? rendered.text
                          : rendered.html,
                      tab.toUpperCase(),
                    )
                  }
                >
                  {copied ? (
                    <Check className="size-12 text-emerald-500" />
                  ) : (
                    <Copy className="size-12" />
                  )}
                  Copy {tab.toUpperCase()}
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    handleDownload(
                      tab === "mjml" ? rendered.mjml : rendered.html,
                      tab === "mjml" ? "email-template.mjml" : "email-compiled.html",
                      tab === "mjml" ? "application/xml" : "text/html",
                    )
                  }
                >
                  <Download className="size-12" />
                  Export
                </Button>
              </div>
            ) : null}
          </div>

          <UiSdkTabsPanel
            value="html"
            className="min-h-0 flex-1 overflow-auto bg-slate-200/70 p-16 dark:bg-slate-900/60"
          >
            {error ? (
              <div className="mx-auto max-w-xl rounded-xl border border-red-300 bg-red-50 p-16 text-xs text-red-800">
                {error}
              </div>
            ) : rendered ? (
              <div
                className="mx-auto overflow-hidden rounded-xl border border-line bg-white shadow-md transition-[color,background-color,border-color,opacity,transform]"
                style={{
                  width: viewport === "mobile" ? 390 : "100%",
                  maxWidth: 720,
                  height: "100%",
                }}
              >
                <iframe
                  title="Compiled email preview"
                  sandbox=""
                  srcDoc={rendered.html}
                  className="h-full min-h-[520px] w-full border-0"
                />
              </div>
            ) : null}
          </UiSdkTabsPanel>

          <UiSdkTabsPanel value="mjml" className="min-h-0 flex-1 overflow-auto p-16">
            <pre className="rounded-xl border border-line bg-subtle p-14 font-mono text-xs text-primary whitespace-pre-wrap break-all">
              {rendered?.mjml || ""}
            </pre>
          </UiSdkTabsPanel>

          <UiSdkTabsPanel value="text" className="min-h-0 flex-1 overflow-auto p-16">
            <pre className="rounded-xl border border-line bg-subtle p-14 font-mono text-xs text-primary whitespace-pre-wrap">
              {rendered?.text || ""}
            </pre>
          </UiSdkTabsPanel>
        </UiSdkTabs>

        {/* Send bar */}
        <div className="flex flex-wrap items-center gap-8 border-t border-line bg-subtle/40 px-16 py-10">
          <Input
            value={recipients}
            onChange={(e) => setRecipients(e.target.value)}
            placeholder="Recipients (comma-separated: ops@company.com, lead@company.com)"
            className="h-32 min-w-[240px] !w-auto flex-1 text-xs"
          />
          <Input
            value={subjectOverride}
            onChange={(e) => setSubjectOverride(e.target.value)}
            placeholder="Optional subject override..."
            className="h-32 !w-[220px] shrink-0 text-xs"
          />
          <Button size="sm" onClick={() => void handleSend()} disabled={sending || !rendered}>
            <Send className="size-13" />
            {sending ? "Sending..." : "Send Email"}
          </Button>
        </div>
      </div>
    </UiSdkModal>
  );
}
