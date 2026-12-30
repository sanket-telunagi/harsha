import {
  UiSdkTabs as Tabs,
  UiSdkTabsIndicator as TabsIndicator,
  UiSdkTabsList as TabsList,
  UiSdkTabsPanel as TabsPanel,
  UiSdkTabsTab as TabsTab,
} from "@/components/ui-sdk/tabs";
import {
  AlertCircle,
  AlertTriangle,
  Binary,
  Check,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleSlash,
  CircleX,
  Clock,
  Code,
  Copy,
  Download,
  Eraser,
  FileCode,
  FileText,
  Filter,
  HardDrive,
  Info,
  Loader2,
  MoreHorizontal,
  Network,
  Save,
  Send,
  Shuffle,
  Table2,
  Terminal,
  WrapText,
} from "lucide-react";
import { memo, useDeferredValue, useEffect, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PromptDialog } from "@/components/ui/prompt-dialog";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import {
  UiSdkMenu,
  UiSdkMenuContent,
  UiSdkMenuItem,
  UiSdkMenuTrigger,
} from "@/components/ui-sdk/menu";
import {
  UiSdkTooltip,
  UiSdkTooltipContent,
  UiSdkTooltipTrigger,
} from "@/components/ui-sdk/tooltip";
import { compactEditorFontSize, useFontSettings } from "@/lib/font-settings";
import { cn } from "@/lib/utils";
import type { ExecuteResponse } from "../api";
import {
  type BodyFormat,
  contentTypeOf,
  detectDefaultFormat,
  formatBytes,
  formatDuration,
  languageFor,
  prettyFormatMarkup,
  statusVariant,
  type TabRuntime,
} from "../model";

import { CodeEditor } from "./code-editor";
import { MarimoJsonViewer } from "./marimo-json-viewer";
import {
  PANEL_TAB_BAR_CLASS,
  PANEL_TAB_CLASS,
  SEGMENT_TAB_CLASS,
  TAB_INDICATOR_CLASS,
  TABLE_CELL_CLASS,
  TABLE_HEADER_CELL_CLASS,
  TABLE_ROW_CLASS,
} from "./panel-chrome";
import { ResponseTimeline } from "./response-timeline";
import { SaveToTableDialog } from "./save-to-table-dialog";

/** Above this, pretty-printing and tree parsing are opt-in so large payloads never block typing. */
const AUTO_FORMAT_LIMIT = 2 * 1024 * 1024;

const CSP_META =
  "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; form-action 'none';\">";

function sandboxedHtmlPreview(rawHtml: string): string {
  if (/<head[^>]*>/i.test(rawHtml)) {
    return rawHtml.replace(/<head[^>]*>/i, (match) => `${match}\n${CSP_META}`);
  }
  return `${CSP_META}\n${rawHtml}`;
}

type BodyMode = "pretty" | "source" | "raw";
type Section = "body" | "headers" | "cookies" | "timeline" | "tests" | "console" | "visualizer";

const SECTION_TAB_CLASS = PANEL_TAB_CLASS;

function toHexDump(text: string, isBinary: boolean, base64Str: string): string {
  let bytes: Uint8Array;
  if (isBinary) {
    try {
      bytes = base64ToBytes(base64Str);
    } catch {
      bytes = new TextEncoder().encode(text);
    }
  } else {
    bytes = new TextEncoder().encode(text);
  }
  const lines: string[] = [];
  for (let i = 0; i < bytes.length; i += 16) {
    const chunk = bytes.subarray(i, i + 16);
    const hex = Array.from(chunk)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join(" ")
      .padEnd(48, " ");
    const ascii = Array.from(chunk)
      .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : "."))
      .join("");
    lines.push(`${i.toString(16).padStart(8, "0")}: ${hex}  |${ascii}|`);
    if (lines.length >= 1000) {
      lines.push("... (truncated for performance)");
      break;
    }
  }
  return lines.join("\n");
}

function ResponseErrorView({
  error,
  url,
  status,
  statusText,
  durationMs,
}: {
  error: string;
  url?: string;
  status?: number;
  statusText?: string;
  durationMs?: number;
}) {
  const [copied, setCopied] = useState(false);

  // Diagnose error category
  const lower = error.toLowerCase();
  let category = "Network Error";
  let hint =
    "Unable to connect to the target server. Verify URL spelling and host network connectivity.";
  let badgeText = "FAILED";

  if (lower.includes("econnrefused") || lower.includes("connection refused")) {
    category = "Connection Refused";
    badgeText = "ECONNREFUSED";
    hint =
      "The target port is closed or no server process is listening on the host. Verify your backend server is actively running.";
  } else if (
    lower.includes("timeout") ||
    lower.includes("timed out") ||
    lower.includes("etimedout")
  ) {
    category = "Request Timed Out";
    badgeText = "TIMEOUT";
    hint =
      "The server took too long to respond. Check if the server is under heavy load or network traffic is blocked by a firewall.";
  } else if (lower.includes("cors") || lower.includes("cross-origin")) {
    category = "CORS Policy Restriction";
    badgeText = "CORS_BLOCKED";
    hint =
      "The browser blocked this cross-origin request. Configure 'Access-Control-Allow-Origin' on your server, or use an SSH Tunnel / Proxy route.";
  } else if (lower.includes("enotfound") || lower.includes("dns")) {
    category = "DNS Resolution Failed";
    badgeText = "ENOTFOUND";
    hint =
      "The hostname could not be resolved to an IP address. Check the domain spelling or your DNS settings.";
  } else if (lower.includes("cert") || lower.includes("ssl") || lower.includes("tls")) {
    category = "SSL / TLS Handshake Failure";
    badgeText = "SSL_ERROR";
    hint =
      "The SSL certificate could not be validated (e.g., self-signed or expired). Check server certificate settings.";
  } else if (status && status >= 400) {
    category = status >= 500 ? "Server Error" : "Client Error";
    badgeText = `${status} ${statusText || "Error"}`;
    hint =
      status >= 500
        ? "The remote server encountered an unhandled internal error while processing your request."
        : "The server rejected the request due to invalid parameters, unauthorized credentials, or missing resource.";
  }

  const handleCopyDiagnostics = async () => {
    const text = [
      `Error: ${error}`,
      url ? `URL: ${url}` : null,
      status ? `Status: ${status} ${statusText || ""}` : null,
      durationMs !== undefined ? `Duration: ${formatDuration(durationMs)}` : null,
      `Category: ${category}`,
      `Timestamp: ${new Date().toISOString()}`,
    ]
      .filter(Boolean)
      .join("\n");
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-y-auto bg-canvas p-16">
      <div className="mx-auto flex w-full max-w-720 flex-col gap-14 py-8">
        {/* Header alert card */}
        <div className="flex items-start gap-12 rounded-lg border border-rose-500/30 bg-rose-500/10 p-14 dark:bg-rose-950/20">
          <div className="flex size-32 shrink-0 items-center justify-center rounded-md bg-rose-500/20 text-rose-600 dark:text-rose-400">
            <AlertCircle className="size-18" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-8 flex-wrap">
              <h3 className="text-body font-semibold text-primary">{category}</h3>
              <Badge variant="bad" className="font-mono text-[11px] tracking-wider uppercase">
                {badgeText}
              </Badge>
              {durationMs !== undefined && (
                <span className="text-caption text-secondary font-mono">
                  {formatDuration(durationMs)}
                </span>
              )}
            </div>
            {url && (
              <p className="mt-4 break-all font-mono text-caption text-secondary/90">{url}</p>
            )}
          </div>
        </div>

        {/* Detailed error message */}
        <div className="flex flex-col gap-6">
          <span className="text-eyebrow uppercase font-bold tracking-wider text-secondary">
            Error Details
          </span>
          <div className="group relative rounded-md border border-line bg-subtle/40 p-12 font-mono text-caption text-primary">
            <p className="whitespace-pre-wrap break-all pr-32">{error}</p>
            <button
              type="button"
              onClick={handleCopyDiagnostics}
              className="absolute right-8 top-8 flex size-24 items-center justify-center rounded-control bg-canvas border border-line text-secondary hover:text-primary transition-colors shadow-xs"
              title="Copy error diagnostics"
            >
              {copied ? (
                <Check className="size-12 text-emerald-500" />
              ) : (
                <Copy className="size-12" />
              )}
            </button>
          </div>
        </div>

        {/* Actionable troubleshooting tips */}
        <div className="flex flex-col gap-8 rounded-lg border border-line bg-subtle/20 p-14">
          <div className="flex items-center gap-6 text-label font-semibold text-primary">
            <Info className="size-15 text-indigo-500" />
            Troubleshooting Suggestions
          </div>
          <p className="text-body-small text-secondary leading-normal">{hint}</p>
          <ul className="list-disc pl-20 space-y-4 text-caption text-secondary">
            <li>Verify the target server is listening and accessible from your network.</li>
            <li>
              If testing a local service behind a firewall, select{" "}
              <strong>Routing (Tunnels / Proxy)</strong> in the URL bar.
            </li>
            <li>Check server logs for corresponding incoming requests and unhandled exceptions.</li>
          </ul>
        </div>
      </div>
    </div>
  );
}

function generateJsonSchema(data: unknown): Record<string, unknown> {
  if (data === null) return { type: "null" };
  if (Array.isArray(data)) {
    return {
      type: "array",
      items: data.length > 0 ? generateJsonSchema(data[0]) : {},
    };
  }
  if (typeof data === "object") {
    const properties: Record<string, unknown> = {};
    const required: string[] = [];
    for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
      properties[key] = generateJsonSchema(value);
      required.push(key);
    }
    return {
      type: "object",
      properties,
      required: required.length > 0 ? required : undefined,
    };
  }
  return { type: typeof data };
}

export const ResponseViewer = memo(function ResponseViewer({
  runtime,
  requestName,
  requestMethod,
  onClearResponse,
  onClearTimeline,
}: {
  runtime: TabRuntime | undefined;
  requestName?: string;
  requestMethod?: string;
  onClearResponse?: () => void;
  onClearTimeline?: () => void;
}) {
  const response = runtime?.response ?? null;
  const timeline = runtime?.timeline ?? [];

  if (runtime?.sending && !response) {
    return (
      <Placeholder>
        <Loader2 className="size-18 animate-spin text-secondary" />
        <span>Sending request…</span>
      </Placeholder>
    );
  }

  if (runtime?.error && timeline.length === 0) {
    return (
      <ResponseErrorView
        error={runtime.error}
        url={response?.url}
        status={response?.status}
        statusText={response?.status_text}
        durationMs={response?.duration_ms}
      />
    );
  }

  if (!response && timeline.length === 0 && !runtime?.preScriptResult) {
    return (
      <Placeholder>
        <Send className="size-18 text-secondary/60" />
        <span>Send a request to see the response.</span>
        <span className="text-secondary/70">Ctrl+Enter sends · Ctrl+S saves</span>
      </Placeholder>
    );
  }

  return (
    <ResponseBody
      key={response?.history_id ?? response?.url ?? "timeline-only"}
      response={response}
      sending={runtime?.sending ?? false}
      runtime={runtime}
      requestName={requestName}
      requestMethod={requestMethod}
      onClearResponse={onClearResponse}
      onClearTimeline={onClearTimeline}
    />
  );
});

function Placeholder({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-full min-h-0 flex-col items-center justify-center gap-8 bg-canvas px-16 text-center text-body text-secondary">
      {children}
    </div>
  );
}

function ResponseBody({
  response,
  sending,
  runtime,
  requestName,
  requestMethod,
  onClearResponse,
  onClearTimeline,
}: {
  response: ExecuteResponse | null;
  sending: boolean;
  runtime?: TabRuntime;
  requestName?: string;
  requestMethod?: string;
  onClearResponse?: () => void;
  onClearTimeline?: () => void;
}) {
  const { settings: fontSettings } = useFontSettings();
  const [saveToTableOpen, setSaveToTableOpen] = useState(false);
  const timeline = runtime?.timeline ?? [];
  const preResult = runtime?.preScriptResult;
  const postResult = runtime?.postScriptResult;

  const allTests = useMemo(
    () => [...(preResult?.tests ?? []), ...(postResult?.tests ?? [])],
    [preResult, postResult],
  );

  const allLogs = useMemo(() => {
    const entries: ConsoleLogEntry[] = [...(preResult?.logs ?? [])];
    if (preResult?.error) {
      const msg = `Pre-request script error: ${preResult.error}`;
      if (!entries.some((e) => e.level === "error" && e.message === msg)) {
        entries.push({ level: "error", message: msg });
      }
    }
    const requestError = runtime?.error || response?.error_message || null;
    if (requestError) {
      entries.push({ level: "error", message: `Request error: ${requestError}` });
    }
    entries.push(...(postResult?.logs ?? []));
    if (postResult?.error) {
      const msg = `Post-request script error: ${postResult.error}`;
      if (!entries.some((e) => e.level === "error" && e.message === msg)) {
        entries.push({ level: "error", message: msg });
      }
    }
    return entries;
  }, [preResult, postResult, runtime?.error, response?.error_message]);

  const passedTests = allTests.filter((t) => t.passed).length;
  const totalTests = allTests.length;
  const hasFailedTests = allTests.some((t) => !t.passed && !t.skipped);
  const visualizerHtml = postResult?.visualizer?.html || preResult?.visualizer?.html || null;
  const hasScripts = Boolean(preResult || postResult);
  const hasConsole = Boolean(hasScripts || allLogs.length > 0);

  const [section, setSection] = useState<Section>(() =>
    response ? "body" : timeline.length > 0 ? "timeline" : preResult ? "tests" : "body",
  );
  const [wordWrap, setWordWrap] = useState<boolean>(true);
  const [headerFilter, setHeaderFilter] = useState<string>("");
  const [headerFilterPromptOpen, setHeaderFilterPromptOpen] = useState(false);
  const responseHeaders = response?.headers ?? [];
  const rawBody = response?.body ?? "";
  const isBinary = response?.is_binary ?? false;
  const bodyBase64 = response?.body_base64 ?? "";
  const sizeBytes = response?.size_bytes ?? 0;

  const contentType = contentTypeOf(responseHeaders);
  const language = languageFor(contentType, rawBody);
  const autoFormat = useMemo(
    () => detectDefaultFormat(contentType, rawBody, isBinary),
    [contentType, rawBody, isBinary],
  );
  const isJson = autoFormat === "json" || language === "json";
  const isHtml = autoFormat === "html" || language === "html";
  const isImage = isBinary && contentType.startsWith("image/");
  const large = sizeBytes > AUTO_FORMAT_LIMIT;
  const responseEditorFontSize = compactEditorFontSize(fontSettings.editorFontSize);

  const [format, setFormat] = useState<BodyFormat>(autoFormat);
  const [previewEnabled, setPreviewEnabled] = useState<boolean>(() => isHtml || isImage);

  const defaultMode: BodyMode = isBinary
    ? "raw"
    : (autoFormat === "json" || autoFormat === "html" || autoFormat === "xml") && !large
      ? "pretty"
      : "raw";
  const [mode, setMode] = useState<BodyMode>(defaultMode);

  // Automatically update format, mode, and preview when a new response arrives
  useEffect(() => {
    setFormat(autoFormat);
    setPreviewEnabled(isHtml || isImage);
    setMode(defaultMode);
  }, [autoFormat, isHtml, isImage, defaultMode]);

  const deferredMode = useDeferredValue(mode);

  const isCurrentJson = format === "json";

  const parsed = useMemo(() => {
    if (!response || !isCurrentJson || (deferredMode !== "pretty" && deferredMode !== "source")) {
      return undefined;
    }
    try {
      return { value: JSON.parse(rawBody) as unknown };
    } catch {
      return null;
    }
  }, [response, isCurrentJson, deferredMode, rawBody]);

  const formattedContent = useMemo(() => {
    if (!response) return "";
    if (format === "hex") {
      return toHexDump(rawBody, isBinary, bodyBase64);
    }
    if (format === "base64") {
      return isBinary ? bodyBase64 : btoa(unescape(encodeURIComponent(rawBody)));
    }
    if ((deferredMode === "pretty" || deferredMode === "source") && format === "json" && parsed) {
      return JSON.stringify(parsed.value, null, 2);
    }
    if (deferredMode === "pretty" && (format === "html" || format === "xml")) {
      return prettyFormatMarkup(rawBody);
    }
    return rawBody;
  }, [response, format, deferredMode, parsed, rawBody, isBinary, bodyBase64]);

  const pretty = formattedContent;

  const cookies = useMemo(
    () =>
      responseHeaders
        .filter((h) => h.name.toLowerCase() === "set-cookie")
        .map((h) => parseCookie(h.value)),
    [responseHeaders],
  );

  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (!response) return;
    await navigator.clipboard.writeText(isBinary ? bodyBase64 : rawBody);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  };

  const download = () => {
    if (!response) return;
    const blob = isBinary
      ? new Blob([base64ToBytes(bodyBase64) as unknown as BlobPart], {
          type: contentType || "application/octet-stream",
        })
      : new Blob([rawBody], { type: contentType || "text/plain" });
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = filenameFor(response.url, contentType);
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(href), 1000);
  };

  const failed = Boolean(runtime?.error) || response?.status === 0;

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-canvas">
      <Tabs
        value={section}
        onValueChange={(v) => {
          if (v) setSection(v as Section);
        }}
        className="min-h-0 flex-auto overflow-hidden flex flex-col"
      >
        <div className={cn(PANEL_TAB_BAR_CLASS, "relative z-20 overflow-visible")}>
          <TabsList
            aria-label="Response sections"
            className="relative flex h-full w-auto shrink-0 items-center gap-12 overflow-x-auto no-scrollbar"
          >
            <TabsTab value="body" className={SECTION_TAB_CLASS}>
              Body
            </TabsTab>
            <TabsTab value="headers" className={SECTION_TAB_CLASS}>
              <span>Headers</span>
              <span className="text-[11px] font-mono text-secondary tabular-nums leading-none">
                {responseHeaders.length}
              </span>
            </TabsTab>
            <TabsTab value="cookies" className={SECTION_TAB_CLASS}>
              <span>Cookies</span>
              <span className="text-[11px] font-mono text-secondary tabular-nums leading-none">
                {cookies.length}
              </span>
            </TabsTab>
            <TabsTab value="timeline" className={SECTION_TAB_CLASS}>
              <span>Timeline</span>
              {timeline.length > 0 && (
                <span className="inline-flex h-15 min-w-15 items-center justify-center rounded-full bg-subtle px-5 text-[11px] font-mono text-secondary tabular-nums leading-none">
                  {timeline.length}
                </span>
              )}
            </TabsTab>
            {hasScripts && (
              <TabsTab value="tests" className={SECTION_TAB_CLASS}>
                <span>Tests</span>
                {totalTests > 0 ? (
                  <span
                    className={cn(
                      "inline-flex items-center rounded px-5 py-1 text-caption font-mono font-semibold tabular-nums leading-none",
                      hasFailedTests
                        ? "bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30"
                        : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30",
                    )}
                  >
                    {passedTests}/{totalTests}
                  </span>
                ) : (
                  <span className="size-6 rounded-full bg-indigo-500" />
                )}
              </TabsTab>
            )}
            {hasConsole && (
              <TabsTab value="console" data-tab="console" className={SECTION_TAB_CLASS}>
                <span>Console</span>
                {allLogs.length > 0 && (
                  <span className="inline-flex h-15 min-w-15 items-center justify-center rounded-full bg-subtle px-5 text-[11px] font-mono text-secondary tabular-nums leading-none">
                    {allLogs.length}
                  </span>
                )}
              </TabsTab>
            )}
            {visualizerHtml && (
              <TabsTab value="visualizer" className={SECTION_TAB_CLASS}>
                <span>Visualize</span>
                <span className="size-6 rounded-full bg-emerald-500" />
              </TabsTab>
            )}
            <TabsIndicator className={TAB_INDICATOR_CLASS} />
          </TabsList>

          {section === "headers" && responseHeaders.length > 0 && (
            <UiSdkMenu>
              <div className="inline-flex h-24 shrink-0 items-center overflow-hidden rounded-md border border-line bg-canvas">
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    const obj = Object.fromEntries(responseHeaders.map((h) => [h.name, h.value]));
                    void navigator.clipboard.writeText(JSON.stringify(obj, null, 2));
                    toast.success("Copied all headers as JSON");
                  }}
                  className="h-full gap-4 rounded-none border-r border-line px-8 text-[11px] font-medium leading-none text-primary hover:bg-subtle"
                >
                  <Copy className="size-11" />
                  <span>Copy</span>
                </Button>
                <UiSdkMenuTrigger
                  aria-label="Copy headers format"
                  className="flex h-full w-22 items-center justify-center text-secondary hover:bg-subtle hover:text-primary"
                >
                  <ChevronDown className="size-11" />
                </UiSdkMenuTrigger>
              </div>
              <UiSdkMenuContent align="end" sideOffset={6} className="w-190 text-caption font-sans">
                <UiSdkMenuItem
                  onSelect={() => {
                    const obj = Object.fromEntries(responseHeaders.map((h) => [h.name, h.value]));
                    void navigator.clipboard.writeText(JSON.stringify(obj, null, 2));
                    toast.success("Copied headers as JSON");
                  }}
                >
                  <Code className="size-13 text-[#2563eb] dark:text-[#60a5fa]" />
                  <span>Copy as JSON</span>
                </UiSdkMenuItem>
                <UiSdkMenuItem
                  onSelect={() => {
                    const raw = responseHeaders.map((h) => `${h.name}: ${h.value}`).join("\n");
                    void navigator.clipboard.writeText(raw);
                    toast.success("Copied headers as Raw HTTP");
                  }}
                >
                  <FileText className="size-13 text-[#047857] dark:text-[#34d399]" />
                  <span>Copy as Raw HTTP</span>
                </UiSdkMenuItem>
                <UiSdkMenuItem
                  onSelect={() => {
                    const kv = responseHeaders.map((h) => `${h.name}=${h.value}`).join("\n");
                    void navigator.clipboard.writeText(kv);
                    toast.success("Copied headers as Key=Value");
                  }}
                >
                  <Table2 className="size-13 text-[#7c3aed] dark:text-[#a78bfa]" />
                  <span>Copy as Key=Value</span>
                </UiSdkMenuItem>
                <UiSdkMenuItem
                  onSelect={() => {
                    const curlFlags = responseHeaders
                      .map((h) => `-H '${h.name}: ${h.value.replace(/'/g, "'\\''")}'`)
                      .join(" ");
                    void navigator.clipboard.writeText(curlFlags);
                    toast.success("Copied headers as cURL -H flags");
                  }}
                >
                  <Terminal className="size-13 text-[#d97706] dark:text-[#fbbf24]" />
                  <span>Copy as cURL (-H)</span>
                </UiSdkMenuItem>
              </UiSdkMenuContent>
            </UiSdkMenu>
          )}

          {section === "body" && response && !failed && (
            <div className="flex h-24 shrink-0 items-center gap-6">
              {/* Pretty | Source | Raw segmented toggle using @ui-sdk/react Tabs */}
              <Tabs
                value={previewEnabled && (isHtml || isImage) ? "preview" : mode}
                onValueChange={(v) => {
                  if (!v) return;
                  if (v === "preview") {
                    setPreviewEnabled(true);
                    return;
                  }
                  setPreviewEnabled(false);
                  setMode(v as BodyMode);
                }}
              >
                <TabsList
                  aria-label="Response body view"
                  className="relative inline-flex h-24 shrink-0 items-center rounded-md border border-line/70 bg-subtle/80 p-2"
                >
                  <TabsIndicator className="pointer-events-none absolute top-[var(--active-tab-top)] left-[var(--active-tab-left)] h-[var(--active-tab-height)] w-[var(--active-tab-width)] rounded-[4px] border border-line/70 bg-canvas transition-[left,width,top,height] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] data-[activation-direction=none]:transition-none" />
                  {!isBinary && (
                    <TabsTab value="pretty" className={SEGMENT_TAB_CLASS}>
                      Pretty
                    </TabsTab>
                  )}
                  {isJson && !isBinary && (
                    <TabsTab value="source" className={SEGMENT_TAB_CLASS}>
                      Source
                    </TabsTab>
                  )}
                  <TabsTab value="raw" className={SEGMENT_TAB_CLASS}>
                    Raw
                  </TabsTab>
                  {(isHtml || isImage) && (
                    <TabsTab value="preview" className={SEGMENT_TAB_CLASS}>
                      Preview
                    </TabsTab>
                  )}
                </TabsList>
              </Tabs>

              {/* Format Split Button */}
              <UiSdkMenu>
                <div className="inline-flex h-24 shrink-0 items-center overflow-hidden rounded-md border border-line bg-canvas">
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewEnabled(false);
                      setMode((m) => (m === "pretty" ? "raw" : "pretty"));
                    }}
                    className="inline-flex h-24 cursor-pointer items-center gap-5 border-r border-line px-8 font-mono text-[11px] leading-none text-primary transition-colors hover:bg-subtle"
                  >
                    <span className="inline-flex items-center font-mono text-[11px] leading-none text-secondary">
                      {format === "json" && "{ }"}
                      {format === "html" && "</>"}
                      {format === "xml" && "<>"}
                      {format === "javascript" && "JS"}
                      {format === "raw" && <FileText className="size-12" />}
                      {format === "hex" && <Binary className="size-12" />}
                      {format === "base64" && <Code className="size-12" />}
                    </span>
                    <span className="font-semibold uppercase text-[11px] leading-none">
                      {format}
                    </span>
                  </button>
                  <UiSdkMenuTrigger
                    aria-label="Select response format"
                    className="flex h-24 w-22 items-center justify-center text-secondary transition-colors hover:bg-subtle hover:text-primary"
                  >
                    <ChevronDown className="size-11" />
                  </UiSdkMenuTrigger>
                </div>

                <UiSdkMenuContent align="end" sideOffset={6} className="w-52 p-4 font-sans">
                  <div className="mb-2 flex items-center justify-between px-8 py-6">
                    <span className="text-caption font-medium text-primary">Preview</span>
                    <Switch
                      checked={previewEnabled}
                      onCheckedChange={(checked) => setPreviewEnabled(checked)}
                    />
                  </div>
                  <div className="my-2 h-px bg-line" />
                  {[
                    { id: "json", label: "JSON", icon: "{ }" },
                    { id: "html", label: "HTML", icon: "</>" },
                    { id: "xml", label: "XML", icon: "< >" },
                    { id: "javascript", label: "JavaScript", icon: "JS" },
                    { id: "raw", label: "Raw", icon: <FileText className="size-13 shrink-0" /> },
                    { id: "hex", label: "Hex", icon: <Binary className="size-13 shrink-0" /> },
                    {
                      id: "base64",
                      label: "Base64",
                      icon: <Code className="size-13 shrink-0" />,
                    },
                  ].map((item) => (
                    <UiSdkMenuItem
                      key={item.id}
                      onSelect={() => setFormat(item.id as BodyFormat)}
                      className="flex items-center justify-between px-8 py-5 text-caption"
                    >
                      <div className="flex min-w-0 items-center gap-8">
                        <span className="inline-flex min-w-22 shrink-0 items-center justify-center font-mono text-[11px] leading-none text-secondary whitespace-nowrap select-none">
                          {item.icon}
                        </span>
                        <span
                          className={cn(
                            "truncate",
                            format === item.id ? "font-semibold text-primary" : "text-secondary",
                          )}
                        >
                          {item.label}
                        </span>
                      </div>
                      {format === item.id && (
                        <Check className="ml-8 size-13 shrink-0 text-action" />
                      )}
                    </UiSdkMenuItem>
                  ))}
                </UiSdkMenuContent>
              </UiSdkMenu>
            </div>
          )}
        </div>

        <div className="flex h-28 shrink-0 items-center gap-10 border-b border-line bg-canvas px-10 overflow-x-auto no-scrollbar text-caption">
          {runtime?.error ? (
            <Badge variant="bad" className="font-mono text-[11px]">
              {response?.error_code ?? "FAILED"}
            </Badge>
          ) : response ? (
            failed ? (
              <Badge variant="bad">{response.error_code ?? "Failed"}</Badge>
            ) : (
              <Badge
                variant={statusVariant(response.status)}
                className="!text-[11px] !py-0.5 !px-6 font-mono tabular-nums shrink-0 font-semibold"
              >
                {response.status} {response.status_text}
              </Badge>
            )
          ) : (
            <span className="text-[11px] font-medium text-secondary">Response cleared</span>
          )}
          {response && (
            <div className="flex shrink-0 items-center gap-12">
              <Meta
                icon={<Clock className="size-12" />}
                text={formatDuration(response.duration_ms)}
              />
              <Meta
                icon={<HardDrive className="size-12" />}
                text={formatBytes(response.size_bytes)}
              />
            </div>
          )}
          {response?.redirected && (
            <span className="flex min-w-0 items-center gap-4 text-caption text-secondary">
              <Shuffle className="size-12 shrink-0" />
              <span className="truncate font-mono">{response.url}</span>
            </span>
          )}
          {sending && <Loader2 className="size-13 shrink-0 animate-spin text-secondary" />}
          <div className="flex-1 min-w-8" />

          {response && !failed && (
            <div className="flex shrink-0 items-center gap-2">
              <UiSdkTooltip delay={360}>
                <UiSdkTooltipTrigger
                  render={
                    <button
                      type="button"
                      onClick={() => setWordWrap((w) => !w)}
                      aria-label={wordWrap ? "Disable word wrap" : "Enable word wrap"}
                      className={cn(
                        "flex size-24 cursor-pointer items-center justify-center rounded-control transition-colors active:scale-90",
                        wordWrap
                          ? "bg-subtle text-action font-semibold shadow-xs"
                          : "text-secondary hover:bg-subtle/60 hover:text-primary",
                      )}
                    >
                      <WrapText className="size-13" />
                    </button>
                  }
                />
                <UiSdkTooltipContent side="bottom">
                  {wordWrap ? "Disable word wrap" : "Enable word wrap"}
                </UiSdkTooltipContent>
              </UiSdkTooltip>

              <UiSdkTooltip delay={360}>
                <UiSdkTooltipTrigger
                  render={
                    <button
                      type="button"
                      onClick={() => {
                        if (section !== "headers") setSection("headers");
                        setHeaderFilterPromptOpen(true);
                      }}
                      aria-label="Filter headers"
                      className={cn(
                        "flex size-24 cursor-pointer items-center justify-center rounded-control transition-colors active:scale-90",
                        headerFilter
                          ? "bg-action/10 text-action font-semibold"
                          : "text-secondary hover:bg-subtle/60 hover:text-primary",
                      )}
                    >
                      <Filter className="size-13" />
                    </button>
                  }
                />
                <UiSdkTooltipContent side="bottom">
                  {headerFilter
                    ? `Filtering headers: "${headerFilter}" (click to edit)`
                    : "Filter headers"}
                </UiSdkTooltipContent>
              </UiSdkTooltip>

              <UiSdkTooltip delay={360}>
                <UiSdkTooltipTrigger
                  render={
                    <button
                      type="button"
                      onClick={download}
                      aria-label="Download response"
                      className="flex size-24 cursor-pointer items-center justify-center rounded-control text-secondary transition-colors hover:bg-subtle/60 hover:text-primary active:scale-90"
                    >
                      <Download className="size-13" />
                    </button>
                  }
                />
                <UiSdkTooltipContent side="bottom">Download response</UiSdkTooltipContent>
              </UiSdkTooltip>

              <UiSdkTooltip delay={360}>
                <UiSdkTooltipTrigger
                  render={
                    <button
                      type="button"
                      onClick={() => setSaveToTableOpen(true)}
                      aria-label="Save response fields to Table"
                      className="flex size-24 cursor-pointer items-center justify-center rounded-control text-secondary transition-colors hover:bg-subtle/60 hover:text-primary active:scale-90"
                    >
                      <Table2 className="size-13" />
                    </button>
                  }
                />
                <UiSdkTooltipContent side="bottom">Save response to Table</UiSdkTooltipContent>
              </UiSdkTooltip>

              <UiSdkTooltip delay={360}>
                <UiSdkTooltipTrigger
                  render={
                    <button
                      type="button"
                      onClick={() => void copy()}
                      aria-label="Copy response body"
                      className="flex size-24 cursor-pointer items-center justify-center rounded-control text-secondary transition-colors hover:bg-subtle/60 hover:text-primary active:scale-90"
                    >
                      {copied ? (
                        <Check className="size-13 text-emerald-500" />
                      ) : (
                        <Copy className="size-13" />
                      )}
                    </button>
                  }
                />
                <UiSdkTooltipContent side="bottom">
                  {copied ? "Copied to clipboard!" : "Copy response body"}
                </UiSdkTooltipContent>
              </UiSdkTooltip>

              <UiSdkMenu>
                <UiSdkMenuTrigger
                  aria-label="More response actions"
                  className="flex size-24 items-center justify-center rounded-control text-secondary transition-colors hover:bg-subtle/60 hover:text-primary active:scale-90"
                >
                  <MoreHorizontal className="size-13" />
                </UiSdkMenuTrigger>
                <UiSdkMenuContent align="end" sideOffset={6} className="w-210 text-caption font-sans">
                  <UiSdkMenuItem
                    onSelect={() => {
                      try {
                        const json = JSON.parse(rawBody);
                        const schema = {
                          $schema: "http://json-schema.org/draft-07/schema#",
                          title: "Generated Response Schema",
                          ...generateJsonSchema(json),
                        };
                        navigator.clipboard.writeText(JSON.stringify(schema, null, 2));
                        toast.success("JSON Schema generated and copied to clipboard!");
                      } catch {
                        toast.error("Response body is not valid JSON to generate schema.");
                      }
                    }}
                  >
                    <Network className="size-14 shrink-0 text-secondary" />
                    <span>Generate Data Schema</span>
                  </UiSdkMenuItem>
                  {onClearResponse && (
                    <UiSdkMenuItem
                      onSelect={() => {
                        onClearResponse();
                        toast.info("Response cleared");
                      }}
                    >
                      <Eraser className="size-14 shrink-0 text-secondary" />
                      <span>Clear Response</span>
                    </UiSdkMenuItem>
                  )}
                </UiSdkMenuContent>
              </UiSdkMenu>
            </div>
          )}
        </div>

        <div data-slot="stack">
          <TabsPanel value="body" className="min-h-0 h-full flex flex-col overflow-hidden">
            {runtime?.error ? (
              <ResponseErrorView
                error={runtime.error}
                url={response?.url}
                status={response?.status}
                statusText={response?.status_text}
                durationMs={response?.duration_ms}
              />
            ) : response && failed ? (
              <ResponseErrorView
                error={response.error_message || response.error_code || "Request failed"}
                url={response.url}
                status={response.status}
                statusText={response.status_text}
                durationMs={response.duration_ms}
              />
            ) : !response ? (
              <Placeholder>
                <Send className="size-16 text-secondary/60" />
                <span>Send a request to inspect the response body.</span>
              </Placeholder>
            ) : previewEnabled && isImage ? (
              <div className="flex h-full items-center justify-center overflow-auto bg-subtle/30 p-12">
                <img
                  alt="Response preview"
                  src={`data:${contentType};base64,${bodyBase64}`}
                  className="max-h-full max-w-full object-contain"
                />
              </div>
            ) : previewEnabled && (format === "html" || isHtml) ? (
              <iframe
                title="HTML preview"
                sandbox=""
                srcDoc={sandboxedHtmlPreview(rawBody)}
                className="h-full min-h-0 w-full flex-1 border-0 bg-white"
              />
            ) : deferredMode === "pretty" && isCurrentJson && parsed ? (
              <div className="h-full min-h-0 flex-1 overflow-hidden">
                <MarimoJsonViewer data={parsed.value} className="h-full" />
              </div>
            ) : isBinary && format !== "hex" && format !== "base64" ? (
              <Placeholder>
                <span>
                  Binary response · {formatBytes(sizeBytes)} · {contentType || "unknown type"}
                </span>
                <Button variant="outline" size="sm" onClick={download}>
                  <Download />
                  Download
                </Button>
              </Placeholder>
            ) : rawBody || format === "hex" || format === "base64" ? (
              <div className="h-full min-h-0 w-full flex-1">
                <CodeEditor
                  value={formattedContent}
                  fontSize={responseEditorFontSize}
                  language={
                    format === "hex" || deferredMode === "raw"
                      ? "plaintext"
                      : format === "json"
                        ? "json"
                        : format === "html" || format === "xml"
                          ? "html"
                          : format === "javascript"
                            ? "javascript"
                            : language
                  }
                  readOnly
                  wordWrap={wordWrap}
                  ariaLabel="Response body"
                />
              </div>
            ) : (
              <div className="p-16 text-body text-secondary">The response body is empty.</div>
            )}
          </TabsPanel>

          <TabsPanel value="headers" className="min-h-0 h-full overflow-auto">
            {headerFilter ? (
              <PairTable
                rows={responseHeaders
                  .filter(
                    (h) =>
                      h.name.toLowerCase().includes(headerFilter.toLowerCase()) ||
                      h.value.toLowerCase().includes(headerFilter.toLowerCase()),
                  )
                  .map((h) => [h.name, h.value])}
                empty="No matching headers."
              />
            ) : (
              <PairTable rows={responseHeaders.map((h) => [h.name, h.value])} empty="No headers." />
            )}
          </TabsPanel>

          <TabsPanel value="cookies" className="min-h-0 h-full overflow-auto">
            {cookies.length === 0 ? (
              <div className="px-12 py-8 text-caption text-secondary">
                The response set no cookies.
              </div>
            ) : (
              <table className="w-full table-fixed border-collapse text-body">
                <thead className="sticky top-0 bg-subtle text-left text-caption uppercase text-secondary">
                  <tr>
                    <th className={cn(TABLE_HEADER_CELL_CLASS, "w-[22%] font-semibold")}>Name</th>
                    <th className={cn(TABLE_HEADER_CELL_CLASS, "w-[40%] font-semibold")}>Value</th>
                    <th className={cn(TABLE_HEADER_CELL_CLASS, "font-semibold")}>Attributes</th>
                  </tr>
                </thead>
                <tbody>
                  {cookies.map((c, i) => (
                    <tr key={i} className={cn(TABLE_ROW_CLASS, "align-middle")}>
                      <td className={cn(TABLE_CELL_CLASS, "font-mono font-medium text-primary")}>
                        {c.name}
                      </td>
                      <td className={cn(TABLE_CELL_CLASS, "font-mono text-primary")}>{c.value}</td>
                      <td className={cn(TABLE_CELL_CLASS, "font-mono text-secondary")}>
                        {c.attributes}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </TabsPanel>

          <TabsPanel value="timeline" className="min-h-0 h-full overflow-hidden flex flex-col">
            <ResponseTimeline entries={timeline} onClearTimeline={onClearTimeline} />
          </TabsPanel>

          {hasScripts && (
            <TabsPanel value="tests" className="min-h-0 h-full overflow-auto p-16">
              <div className="flex flex-col gap-12 max-w-720">
                {/* Script execution errors */}
                {(preResult?.error || postResult?.error) && (
                  <div className="flex flex-col gap-6 rounded-md border border-rose-500/30 bg-rose-500/10 p-10 text-caption text-rose-600 dark:text-rose-400">
                    {preResult?.error && (
                      <div className="font-mono break-all">
                        <strong>Pre-request script error:</strong> {preResult.error}
                      </div>
                    )}
                    {postResult?.error && (
                      <div className="font-mono break-all">
                        <strong>Post-request script error:</strong> {postResult.error}
                      </div>
                    )}
                  </div>
                )}

                {/* Summary banner */}
                <div className="flex items-center justify-between rounded-md border border-line bg-subtle/30 px-12 py-8">
                  <div className="flex items-center gap-8">
                    {totalTests > 0 ? (
                      hasFailedTests ? (
                        <CircleX className="size-16 text-rose-500" />
                      ) : (
                        <CircleCheck className="size-16 text-emerald-500" />
                      )
                    ) : (
                      <Terminal className="size-16 text-indigo-500" />
                    )}
                    <span className="text-label font-medium text-primary">
                      {totalTests > 0
                        ? hasFailedTests
                          ? `${totalTests - passedTests} of ${totalTests} test(s) failed`
                          : `All ${totalTests} test(s) passed`
                        : "Script executed successfully"}
                    </span>
                  </div>
                  <div className="flex items-center gap-12 text-caption text-secondary">
                    <span>
                      Duration:{" "}
                      <span className="font-mono text-primary">
                        {formatDuration(
                          (preResult?.durationMs ?? 0) + (postResult?.durationMs ?? 0),
                        )}
                      </span>
                    </span>
                  </div>
                </div>

                {/* Test assertions */}
                {allTests.length > 0 && (
                  <div className="flex flex-col divide-y divide-line rounded-md border border-line bg-canvas overflow-hidden">
                    {allTests.map((test, i) => (
                      <div key={i} className="flex flex-col gap-4 p-10">
                        <div className="flex items-center gap-8">
                          {test.skipped ? (
                            <CircleSlash className="size-14 shrink-0 text-secondary" />
                          ) : test.passed ? (
                            <CircleCheck className="size-14 shrink-0 text-emerald-500" />
                          ) : (
                            <CircleX className="size-14 shrink-0 text-rose-500" />
                          )}
                          <span className="text-body-small font-medium text-primary">
                            {test.name}
                          </span>
                          <Badge
                            variant="secondary"
                            className={cn(
                              "ml-auto text-caption",
                              test.passed
                                ? "text-emerald-600 bg-emerald-500/10 dark:text-emerald-400"
                                : "text-rose-600 bg-rose-500/10 dark:text-rose-400",
                            )}
                          >
                            {test.passed ? "PASS" : "FAIL"}
                          </Badge>
                        </div>
                        {test.error && (
                          <div className="ml-22 rounded bg-rose-500/10 p-8 font-mono text-caption text-rose-600 dark:text-rose-400 whitespace-pre-wrap break-all">
                            {test.error}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Script-modified variables */}
                {(() => {
                  const entries = [
                    ...Object.entries(preResult?.variables ?? {}).map(([k, v]) => ({
                      phase: "pre-request",
                      key: k,
                      value: v,
                      scope: preResult?.variableScopes?.[k] ?? "local",
                    })),
                    ...Object.entries(postResult?.variables ?? {}).map(([k, v]) => ({
                      phase: "post-request",
                      key: k,
                      value: v,
                      scope: postResult?.variableScopes?.[k] ?? "local",
                    })),
                  ];
                  if (entries.length === 0) return null;
                  return (
                    <div className="flex flex-col gap-6">
                      <span className="text-caption font-semibold text-secondary uppercase tracking-wider">
                        Updated Variables ({entries.length})
                      </span>
                      <div className="rounded-md border border-line bg-canvas divide-y divide-line overflow-hidden font-mono text-[12px]">
                        {entries.map((item, idx) => (
                          <div key={idx} className="flex items-center gap-8 px-10 py-6">
                            <span className="rounded bg-subtle px-5 py-1 text-[11px] font-semibold uppercase text-secondary">
                              {item.scope}
                            </span>
                            <span className="font-semibold text-primary">{item.key}</span>
                            <span className="text-secondary">=</span>
                            <span className="truncate text-secondary">
                              {item.value === null ? "(unset)" : item.value}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()}

                {/* Console logs */}
                {allLogs.length > 0 && <ConsoleLogList logs={allLogs} />}

                {allTests.length === 0 && allLogs.length === 0 && (
                  <div className="p-12 text-caption text-secondary">
                    Scripts ran with no test assertions or console logs output.
                  </div>
                )}
              </div>
            </TabsPanel>
          )}

          {hasConsole && (
            <TabsPanel value="console" className="min-h-0 h-full overflow-auto p-12">
              {allLogs.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-6 py-32 text-caption text-secondary">
                  <Terminal className="size-16 text-secondary/50" />
                  <span>No console output from pre-request or post-request scripts.</span>
                </div>
              ) : (
                <ConsoleLogList logs={allLogs} />
              )}
            </TabsPanel>
          )}

          {visualizerHtml && (
            <TabsPanel value="visualizer" className="min-h-0 h-full overflow-hidden p-0">
              <iframe
                title="Response Visualizer"
                sandbox=""
                srcDoc={sandboxedHtmlPreview(visualizerHtml)}
                className="h-full w-full border-0 bg-white"
              />
            </TabsPanel>
          )}
        </div>
      </Tabs>

      <PromptDialog
        open={headerFilterPromptOpen}
        onOpenChange={setHeaderFilterPromptOpen}
        title="Filter headers"
        description="Filter response headers by name or value."
        defaultValue={headerFilter}
        placeholder="e.g. content-type"
        confirmLabel="Apply"
        onSubmit={(next) => setHeaderFilter(next)}
      />

      {response && (
        <SaveToTableDialog
          open={saveToTableOpen}
          onOpenChange={setSaveToTableOpen}
          responseBody={rawBody}
          responseStatus={response.status}
          responseDurationMs={response.duration_ms}
          responseUrl={response.url}
          requestName={requestName}
          requestMethod={requestMethod}
        />
      )}
    </div>
  );
}

interface ConsoleLogEntry {
  level: string;
  message?: unknown;
  args?: unknown[];
}

type ConsoleLevelFilter = "all" | "error" | "warn" | "info" | "log";

function formatConsoleArg(arg: unknown): string {
  if (typeof arg === "string") return arg;
  if (arg === undefined) return "undefined";
  if (arg === null) return "null";
  if (typeof arg === "object") {
    try {
      return JSON.stringify(arg, null, 2);
    } catch {
      return String(arg);
    }
  }
  return String(arg);
}

function logTextOf(log: ConsoleLogEntry): string {
  return Array.isArray(log.args)
    ? log.args.map(formatConsoleArg).join(" ")
    : formatConsoleArg(log.message ?? "");
}

function normalizeConsoleLevel(level: string): "error" | "warn" | "info" | "log" {
  const lower = level.toLowerCase();
  if (lower === "error" || lower === "err") return "error";
  if (lower === "warn" || lower === "warning") return "warn";
  if (lower === "info") return "info";
  return "log";
}

function renderColoredConsoleValue(
  value: unknown,
  nested = false,
  depth = 0,
): React.ReactNode {
  if (value === null) {
    return <span className="italic text-slate-400 dark:text-slate-500">null</span>;
  }
  if (value === undefined) {
    return <span className="italic text-slate-400 dark:text-slate-500">undefined</span>;
  }
  if (typeof value === "boolean") {
    return (
      <span className="font-medium text-purple-600 dark:text-purple-400">
        {String(value)}
      </span>
    );
  }
  if (typeof value === "number" || typeof value === "bigint") {
    return (
      <span className="text-blue-600 dark:text-sky-400">{String(value)}</span>
    );
  }
  if (typeof value === "string") {
    if (!nested) {
      // If a top-level string is JSON, syntax-color it nicely
      const trimmed = value.trim();
      if (
        (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
        (trimmed.startsWith("[") && trimmed.endsWith("]"))
      ) {
        try {
          const parsed = JSON.parse(trimmed);
          return renderColoredConsoleValue(parsed, false, depth);
        } catch {
          // Not valid JSON; fall through to plain string
        }
      }
      return <span className="text-emerald-700 dark:text-emerald-300">{value}</span>;
    }
    return (
      <span className="text-emerald-600 dark:text-emerald-400">
        {JSON.stringify(value)}
      </span>
    );
  }
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return <span className="text-secondary">[]</span>;
    }
    if (depth >= 4) {
      return <span className="text-secondary">[…]</span>;
    }
    const indent = "  ".repeat(depth + 1);
    const closeIndent = "  ".repeat(depth);
    return (
      <span>
        <span className="text-secondary">[</span>
        {"\n"}
        {value.map((item, idx) => (
          <span key={idx}>
            {indent}
            {renderColoredConsoleValue(item, true, depth + 1)}
            {idx < value.length - 1 && <span className="text-secondary">,</span>}
            {"\n"}
          </span>
        ))}
        {closeIndent}
        <span className="text-secondary">]</span>
      </span>
    );
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) {
      return <span className="text-secondary">{"{}"}</span>;
    }
    if (depth >= 4) {
      return <span className="text-secondary">{"{…}"}</span>;
    }
    const indent = "  ".repeat(depth + 1);
    const closeIndent = "  ".repeat(depth);
    return (
      <span>
        <span className="text-secondary">{"{"}</span>
        {"\n"}
        {entries.map(([k, v], idx) => (
          <span key={k}>
            {indent}
            <span className="text-rose-600 dark:text-rose-300">{JSON.stringify(k)}</span>
            <span className="text-secondary">: </span>
            {renderColoredConsoleValue(v, true, depth + 1)}
            {idx < entries.length - 1 && <span className="text-secondary">,</span>}
            {"\n"}
          </span>
        ))}
        {closeIndent}
        <span className="text-secondary">{"}"}</span>
      </span>
    );
  }
  return <span className="text-primary">{String(value)}</span>;
}

function renderColoredConsoleEntry(
  log: ConsoleLogEntry,
  level: "error" | "warn" | "info" | "log",
): React.ReactNode {
  const args = Array.isArray(log.args) ? log.args : [log.message ?? ""];
  // Keep error/warn text readable in their semantic level color when it's a plain string message
  if (level === "error" || level === "warn") {
    return args.map((arg, idx) => (
      <span key={idx}>
        {idx > 0 && " "}
        {typeof arg === "object" && arg !== null
          ? renderColoredConsoleValue(arg, false, 0)
          : String(arg)}
      </span>
    ));
  }
  return args.map((arg, idx) => (
    <span key={idx}>
      {idx > 0 && " "}
      {renderColoredConsoleValue(arg, false, 0)}
    </span>
  ));
}

function ConsoleLogList({ logs }: { logs: ConsoleLogEntry[] }) {
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [copiedAll, setCopiedAll] = useState(false);
  const [levelFilter, setLevelFilter] = useState<ConsoleLevelFilter>("all");
  const [query, setQuery] = useState("");

  const counts = useMemo(() => {
    const c = { all: logs.length, error: 0, warn: 0, info: 0, log: 0 };
    for (const entry of logs) {
      c[normalizeConsoleLevel(entry.level)] += 1;
    }
    return c;
  }, [logs]);

  const filteredLogs = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return logs.filter((entry) => {
      if (levelFilter !== "all" && normalizeConsoleLevel(entry.level) !== levelFilter) {
        return false;
      }
      if (needle && !logTextOf(entry).toLowerCase().includes(needle)) {
        return false;
      }
      return true;
    });
  }, [logs, levelFilter, query]);

  const copyLine = async (idx: number, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedIdx(idx);
    toast.success("Copied console entry");
    window.setTimeout(() => setCopiedIdx((cur) => (cur === idx ? null : cur)), 1200);
  };

  const copyAll = async () => {
    const full = filteredLogs.map((l) => `[${l.level.toUpperCase()}] ${logTextOf(l)}`).join("\n");
    await navigator.clipboard.writeText(full);
    setCopiedAll(true);
    toast.success(`Copied ${filteredLogs.length} console log(s)`);
    window.setTimeout(() => setCopiedAll(false), 1200);
  };

  const filterButtons: { key: ConsoleLevelFilter; label: string; count: number }[] = [
    { key: "all", label: "All", count: counts.all },
    { key: "error", label: "Errors", count: counts.error },
    { key: "warn", label: "Warnings", count: counts.warn },
    { key: "info", label: "Info", count: counts.info },
    { key: "log", label: "Logs", count: counts.log },
  ];

  return (
    <div className="flex flex-col overflow-hidden rounded-md border border-line bg-canvas">
      {/* DevTools-style console toolbar */}
      <div className="flex flex-wrap items-center gap-6 border-b border-line bg-subtle/40 px-8 py-5">
        <div className="relative flex min-w-[140px] flex-1 items-center">
          <Filter className="pointer-events-none absolute left-6 size-12 text-secondary/70" />
          <input
            id="api-client-console-filter"
            name="api-client-console-filter"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter console output..."
            aria-label="Filter console output"
            className="h-22 w-full rounded border border-line/70 bg-canvas pl-22 pr-8 font-mono text-[11px] text-primary placeholder:text-secondary/60 focus:border-line focus:outline-none"
          />
        </div>
        <div className="flex items-center gap-2">
          {filterButtons.map((btn) => {
            if (btn.key !== "all" && btn.count === 0) return null;
            const active = levelFilter === btn.key;
            return (
              <button
                key={btn.key}
                type="button"
                onClick={() => setLevelFilter(btn.key)}
                className={cn(
                  "inline-flex h-22 items-center gap-4 rounded px-6 text-[11px] font-medium transition-colors",
                  active
                    ? "bg-primary/10 text-primary"
                    : "text-secondary hover:bg-subtle hover:text-primary",
                  btn.key === "error" && active && "bg-rose-500/15 text-rose-600 dark:text-rose-400",
                  btn.key === "warn" && active && "bg-amber-500/15 text-amber-700 dark:text-amber-300",
                  btn.key === "info" && active && "bg-sky-500/15 text-sky-600 dark:text-sky-400",
                )}
              >
                <span>{btn.label}</span>
                <span className="font-mono text-[11px] tabular-nums opacity-75">{btn.count}</span>
              </button>
            );
          })}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => void copyAll()}
          disabled={filteredLogs.length === 0}
          className="h-22 gap-4 px-6 text-[11px] text-secondary hover:text-primary"
        >
          {copiedAll ? (
            <Check className="size-11 text-emerald-500" />
          ) : (
            <Copy className="size-11" />
          )}
          <span>{copiedAll ? "Copied" : "Copy all"}</span>
        </Button>
      </div>

      {/* DevTools-style console lines */}
      <div className="flex flex-col divide-y divide-line/60 font-mono text-[12px] leading-[1.5]">
        {filteredLogs.length === 0 ? (
          <div className="px-10 py-16 text-center text-[11px] text-secondary">
            No console entries match the current filter.
          </div>
        ) : (
          filteredLogs.map((log, i) => {
            const level = normalizeConsoleLevel(log.level);
            const text = logTextOf(log);
            const isCopied = copiedIdx === i;
            return (
              <div
                key={i}
                className={cn(
                  "group flex items-start gap-6 border-l-2 px-8 py-4 transition-colors",
                  level === "error" &&
                    "border-l-rose-500 bg-rose-500/[0.07] text-rose-700 hover:bg-rose-500/[0.11] dark:text-rose-300",
                  level === "warn" &&
                    "border-l-amber-500 bg-amber-500/[0.07] text-amber-800 hover:bg-amber-500/[0.11] dark:text-amber-200",
                  level === "info" &&
                    "border-l-sky-500 bg-sky-500/[0.06] text-sky-800 hover:bg-sky-500/[0.10] dark:text-sky-200",
                  level === "log" &&
                    "border-l-transparent text-primary hover:bg-subtle/40",
                )}
              >
                <span className="mt-2 flex size-14 shrink-0 items-center justify-center">
                  {level === "error" && (
                    <CircleX className="size-12 text-rose-500" aria-label="error" />
                  )}
                  {level === "warn" && (
                    <AlertTriangle className="size-12 text-amber-500" aria-label="warning" />
                  )}
                  {level === "info" && (
                    <Info className="size-12 text-sky-500" aria-label="info" />
                  )}
                  {level === "log" && (
                    <ChevronRight className="size-12 text-secondary/60" aria-label="log" />
                  )}
                </span>
                <pre className="min-w-0 flex-1 whitespace-pre-wrap break-words font-mono text-[12px] leading-[1.5] select-text">
                  {renderColoredConsoleEntry(log, level)}
                </pre>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => void copyLine(i, text)}
                  title={isCopied ? "Copied!" : "Copy log output"}
                  className={cn(
                    "size-18 shrink-0 transition-[color,background-color,border-color,opacity,transform] duration-150 active:scale-90",
                    isCopied
                      ? "opacity-100 text-emerald-500"
                      : "opacity-0 group-hover:opacity-100 text-secondary hover:text-primary",
                  )}
                >
                  {isCopied ? <Check className="size-11" /> : <Copy className="size-11" />}
                </Button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

function Meta({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <span className="flex items-center gap-6 text-caption text-secondary/80">
      {icon}
      <span className="font-mono tabular-nums">{text}</span>
    </span>
  );
}

export function PairTable({ rows, empty }: { rows: [string, string][]; empty: string }) {
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  if (rows.length === 0)
    return <div className="px-12 py-8 text-caption text-secondary">{empty}</div>;

  const copyRow = async (idx: number, k: string, v: string) => {
    await navigator.clipboard.writeText(`${k}: ${v}`);
    setCopiedIdx(idx);
    toast.success(`Copied header "${k}"`);
    window.setTimeout(() => setCopiedIdx((cur) => (cur === idx ? null : cur)), 1200);
  };

  return (
    <table className="w-full table-fixed border-collapse text-caption">
      <tbody>
        {rows.map(([k, v], i) => {
          const isCopied = copiedIdx === i;
          return (
            <tr
              key={`${k}-${i}`}
              className="group h-28 border-b border-line/60 align-middle hover:bg-subtle/40 transition-colors"
            >
              <td className="w-[32%] break-all px-10 font-mono text-[12px] font-medium text-primary select-text">
                {k}
              </td>
              <td className="px-10 font-mono text-[12px] text-secondary select-text group-hover:text-primary transition-colors">
                <div className="flex items-center gap-6">
                  <span className="break-all">{v}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    onClick={() => void copyRow(i, k, v)}
                    title={isCopied ? "Copied!" : `Copy ${k}`}
                    className={cn(
                      "size-18 shrink-0 transition-[color,background-color,border-color,opacity,transform] duration-150 active:scale-90",
                      isCopied
                        ? "opacity-100 text-emerald-500"
                        : "opacity-0 group-hover:opacity-100 text-secondary hover:text-primary",
                    )}
                  >
                    {isCopied ? <Check className="size-11" /> : <Copy className="size-11" />}
                  </Button>
                </div>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function parseCookie(raw: string): { name: string; value: string; attributes: string } {
  const [pair = "", ...attrs] = raw.split(";");
  const eq = pair.indexOf("=");
  return {
    name: eq >= 0 ? pair.slice(0, eq).trim() : pair.trim(),
    value: eq >= 0 ? pair.slice(eq + 1).trim() : "",
    attributes: attrs
      .map((a) => a.trim())
      .filter(Boolean)
      .join("; "),
  };
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function filenameFor(url: string, contentType: string): string {
  let name = "response";
  try {
    const last = new URL(url).pathname.split("/").filter(Boolean).pop();
    if (last) name = last;
  } catch {
    // keep default
  }
  if (!name.includes(".")) {
    if (contentType.includes("json")) name += ".json";
    else if (contentType.includes("html")) name += ".html";
    else if (contentType.includes("xml")) name += ".xml";
    else if (contentType.startsWith("text/")) name += ".txt";
  }
  return name;
}
