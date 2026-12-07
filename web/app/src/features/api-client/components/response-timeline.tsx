import {
  TabsIndicator as UiSdkTabsIndicator,
  TabsList as UiSdkTabsList,
  TabsPanel as UiSdkTabsPanel,
  Tabs as UiSdkTabsRoot,
  TabsTab as UiSdkTabsTab,
} from "@ui-sdk/react/tabs";
import { Check, ChevronDown, ChevronRight, Clock, Copy, Trash2 } from "lucide-react";
import { memo, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import {
  formatBytes,
  formatDuration,
  METHOD_COLORS,
  relativeTime,
  statusVariant,
  type TimelineEntry,
} from "../model";
import { MarimoJsonViewer } from "./marimo-json-viewer";

export interface ResponseTimelineProps {
  entries: TimelineEntry[];
  onClearTimeline?: () => void;
}

type TimelineDetailTab = "request" | "response" | "network";

const SUBTAB_CLASS =
  "relative inline-flex h-full shrink-0 cursor-pointer select-none items-center whitespace-nowrap px-2 font-sans text-[12px] font-medium leading-none text-secondary outline-none transition-colors hover:text-primary data-[selected]:font-semibold data-[selected]:text-primary";

function safeParseUrl(rawUrl: string): { host: string; port: string; protocol: string } | null {
  try {
    const parsed = new URL(rawUrl);
    const protocol = parsed.protocol.replace(":", "").toUpperCase();
    const port =
      parsed.port ||
      (parsed.protocol === "https:" ? "443" : parsed.protocol === "http:" ? "80" : "");
    return { host: parsed.hostname, port, protocol };
  } catch {
    return null;
  }
}

export function maskHeaderValue(name: string, value: string): string {
  const lower = name.toLowerCase();
  if (
    lower === "authorization" ||
    lower === "proxy-authorization" ||
    lower === "x-api-key" ||
    lower === "cookie" ||
    lower === "set-cookie"
  ) {
    if (value.length <= 10) return "••••••••";
    const space = value.indexOf(" ");
    if (space > 0 && space < 16) {
      return `${value.slice(0, space + 1)}••••${value.slice(-4)}`;
    }
    return `${value.slice(0, 4)}••••${value.slice(-4)}`;
  }
  return value;
}

function tryParseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  const trimmed = text.trim();
  if (!trimmed || (!trimmed.startsWith("{") && !trimmed.startsWith("["))) {
    return { ok: false };
  }
  try {
    return { ok: true, value: JSON.parse(trimmed) as unknown };
  } catch {
    return { ok: false };
  }
}

export function formatNetworkLogText(entry: TimelineEntry): string {
  const target = safeParseUrl(entry.resolvedUrl || entry.url);
  const lines: string[] = [
    `Preparing request to ${entry.resolvedUrl || entry.url}`,
    `Current time is ${new Date(entry.timestamp).toISOString()}`,
    "",
    `${entry.method} ${entry.resolvedUrl || entry.url}`,
  ];
  for (const h of entry.requestHeaders.filter(
    (item) => item.enabled !== false && item.name.trim(),
  )) {
    lines.push(`${h.name}: ${maskHeaderValue(h.name, h.value)}`);
  }
  lines.push(
    "",
    `Route mode: ${entry.routeLabel}`,
    `SSL/TLS validation: ${entry.tlsVerify ? "enabled" : "disabled"}`,
    `Follow redirects: ${entry.followRedirects ? "enabled" : "disabled"}`,
    `Timeout: ${entry.timeoutSeconds}s`,
  );
  if (target) {
    lines.push(
      `Target endpoint: ${target.host}${target.port ? `:${target.port}` : ""} (${target.protocol})`,
    );
  }
  if (entry.error && !entry.status) {
    lines.push("", `ERROR ${entry.errorCode ? `[${entry.errorCode}] ` : ""}${entry.error}`);
    return lines.join("\n");
  }
  lines.push(
    "",
    `HTTP/1.1 ${entry.status ?? 0} ${entry.statusText ?? ""} (${formatDuration(entry.durationMs)} · ${formatBytes(entry.sizeBytes)})`,
  );
  if (entry.redirected && entry.resolvedUrl) {
    lines.push(`Redirected URL: ${entry.resolvedUrl}`);
  }
  for (const h of entry.responseHeaders) {
    lines.push(`${h.name}: ${h.value}`);
  }
  return lines.join("\n");
}

const TimelineEntryCard = memo(function TimelineEntryCard({
  entry,
  defaultOpen,
}: {
  entry: TimelineEntry;
  defaultOpen: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [detailTab, setDetailTab] = useState<TimelineDetailTab>("network");
  const [copiedNetwork, setCopiedNetwork] = useState(false);

  const parsedReqBody = useMemo(
    () => (entry.requestBody ? tryParseJson(entry.requestBody) : { ok: false as const }),
    [entry.requestBody],
  );
  const parsedRespBody = useMemo(
    () =>
      !entry.isBinary && entry.responseBody
        ? tryParseJson(entry.responseBody)
        : { ok: false as const },
    [entry.isBinary, entry.responseBody],
  );

  const enabledReqHeaders = useMemo(
    () => entry.requestHeaders.filter((h) => h.enabled !== false && h.name.trim()),
    [entry.requestHeaders],
  );
  const target = useMemo(
    () => safeParseUrl(entry.resolvedUrl || entry.url),
    [entry.resolvedUrl, entry.url],
  );

  const failed = entry.status === null || entry.status === 0;
  const isoTimestamp = new Date(entry.timestamp).toISOString();

  const copyNetworkLog = async () => {
    await navigator.clipboard.writeText(formatNetworkLogText(entry));
    setCopiedNetwork(true);
    window.setTimeout(() => setCopiedNetwork(false), 1200);
  };

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className="border-b border-line/70 bg-canvas last:border-b-0"
    >
      <CollapsibleTrigger className="flex w-full cursor-pointer items-center gap-8 px-12 py-8 text-left transition-colors hover:bg-subtle/35">
        <span className="inline-flex size-14 shrink-0 items-center justify-center text-secondary">
          {open ? <ChevronDown className="size-13" /> : <ChevronRight className="size-13" />}
        </span>

        <Badge
          variant={failed ? "bad" : statusVariant(entry.status ?? 0)}
          className="h-18 shrink-0 rounded-[4px] px-5 font-mono text-[10.5px] font-semibold leading-none tabular-nums"
        >
          {failed ? entry.errorCode || "ERR" : entry.status}
        </Badge>

        <span
          className={cn(
            "shrink-0 font-mono text-[11px] font-semibold uppercase",
            METHOD_COLORS[entry.method],
          )}
        >
          {entry.method}
        </span>

        <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-primary">
          {entry.resolvedUrl || entry.url}
        </span>

        <div className="ml-auto flex shrink-0 items-center gap-8">
          <span className="hidden rounded-[4px] border border-emerald-500/30 bg-emerald-500/10 px-6 py-1.5 font-sans text-[10px] font-medium leading-none text-emerald-700 dark:text-emerald-300 sm:inline-flex">
            {entry.requestName ? "request" : entry.routeLabel}
          </span>
          <span className="font-sans text-[11px] text-secondary tabular-nums">
            {relativeTime(entry.timestamp)}
          </span>
        </div>
      </CollapsibleTrigger>

      <CollapsibleContent className="border-t border-line/50 bg-subtle/10 px-14 pt-10 pb-14">
        <div className="mb-8 flex flex-wrap items-center justify-between gap-8">
          <div className="min-w-0 flex-1 font-mono text-[12px] text-primary">
            <span className="font-semibold">{entry.method}</span>{" "}
            <span className="break-all text-secondary">{entry.resolvedUrl || entry.url}</span>
          </div>
          <div className="flex shrink-0 items-center gap-8 font-mono text-[11px] text-secondary tabular-nums">
            <span>{formatDuration(entry.durationMs)}</span>
            <span>·</span>
            <span>{formatBytes(entry.sizeBytes)}</span>
          </div>
        </div>

        <UiSdkTabsRoot
          value={detailTab}
          onValueChange={(next) => setDetailTab(next as TimelineDetailTab)}
          className="flex flex-col"
        >
          <div className="mb-10 flex items-center justify-between border-b border-line/70">
            <UiSdkTabsList className="relative flex h-28 items-center gap-16">
              <UiSdkTabsTab value="request" className={SUBTAB_CLASS}>
                Request
              </UiSdkTabsTab>
              <UiSdkTabsTab value="response" className={SUBTAB_CLASS}>
                Response
              </UiSdkTabsTab>
              <UiSdkTabsTab value="network" className={SUBTAB_CLASS}>
                Network
              </UiSdkTabsTab>
              <UiSdkTabsIndicator />
            </UiSdkTabsList>

            {detailTab === "network" && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => void copyNetworkLog()}
                className="h-20 gap-4 px-6 text-[10.5px] leading-none text-secondary"
              >
                {copiedNetwork ? (
                  <Check className="size-10 text-emerald-500" />
                ) : (
                  <Copy className="size-10" />
                )}
                <span>{copiedNetwork ? "Copied" : "Copy log"}</span>
              </Button>
            )}
          </div>

          <UiSdkTabsPanel value="request" className="space-y-10 outline-none">
            <div>
              <div className="mb-4 text-[10.5px] font-semibold uppercase tracking-wider text-secondary">
                Request Headers ({enabledReqHeaders.length})
              </div>
              {enabledReqHeaders.length === 0 ? (
                <div className="text-[11.5px] text-secondary">No explicit request headers.</div>
              ) : (
                <div className="divide-y divide-line/50 rounded-md border border-line/70 bg-canvas font-mono text-[11.5px]">
                  {enabledReqHeaders.map((h, i) => (
                    <div key={`${h.name}-${i}`} className="flex gap-10 px-8 py-4">
                      <span className="w-[32%] shrink-0 break-all font-medium text-primary">
                        {h.name}
                      </span>
                      <span className="min-w-0 flex-1 break-all text-secondary">
                        {maskHeaderValue(h.name, h.value)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {entry.requestBody && (
              <div>
                <div className="mb-4 text-[10.5px] font-semibold uppercase tracking-wider text-secondary">
                  Request Body ({entry.requestBodyType})
                </div>
                {parsedReqBody.ok ? (
                  <div className="max-h-240 overflow-auto rounded-md border border-line/70 bg-canvas">
                    <MarimoJsonViewer data={parsedReqBody.value} compact />
                  </div>
                ) : (
                  <pre className="max-h-240 overflow-auto whitespace-pre-wrap break-all rounded-md border border-line/70 bg-canvas p-8 font-mono text-[11.5px] leading-[1.45] text-primary">
                    {entry.requestBody}
                  </pre>
                )}
              </div>
            )}
          </UiSdkTabsPanel>

          <UiSdkTabsPanel value="response" className="space-y-10 outline-none">
            {entry.error && (
              <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-10 py-6 font-mono text-[11.5px] text-rose-600 dark:text-rose-400">
                {entry.errorCode ? `[${entry.errorCode}] ` : ""}
                {entry.error}
              </div>
            )}
            <div>
              <div className="mb-4 text-[10.5px] font-semibold uppercase tracking-wider text-secondary">
                Response Headers ({entry.responseHeaders.length})
              </div>
              {entry.responseHeaders.length === 0 ? (
                <div className="text-[11.5px] text-secondary">No response headers captured.</div>
              ) : (
                <div className="max-h-200 overflow-auto divide-y divide-line/50 rounded-md border border-line/70 bg-canvas font-mono text-[11.5px]">
                  {entry.responseHeaders.map((h, i) => (
                    <div key={`${h.name}-${i}`} className="flex gap-10 px-8 py-4">
                      <span className="w-[32%] shrink-0 break-all font-medium text-primary">
                        {h.name}
                      </span>
                      <span className="min-w-0 flex-1 break-all text-secondary">{h.value}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {entry.responseBody && !entry.isBinary && (
              <div>
                <div className="mb-4 text-[10.5px] font-semibold uppercase tracking-wider text-secondary">
                  Response Body
                </div>
                {parsedRespBody.ok ? (
                  <div className="max-h-260 overflow-auto rounded-md border border-line/70 bg-canvas">
                    <MarimoJsonViewer data={parsedRespBody.value} compact />
                  </div>
                ) : (
                  <pre className="max-h-260 overflow-auto whitespace-pre-wrap break-all rounded-md border border-line/70 bg-canvas p-8 font-mono text-[11.5px] leading-[1.45] text-primary">
                    {entry.responseBody.slice(0, 8000)}
                  </pre>
                )}
              </div>
            )}
          </UiSdkTabsPanel>

          <UiSdkTabsPanel value="network" className="outline-none">
            <div className="space-y-8 rounded-md border border-line/70 bg-canvas p-12 font-mono text-[11.5px] leading-[1.55] select-text">
              {/* Preparation timestamps */}
              <div className="text-[#b45309] dark:text-[#fbbf24]">
                <div>Preparing request to {entry.resolvedUrl || entry.url}</div>
                <div>Current time is {isoTimestamp}</div>
              </div>

              {/* Request line & sent headers */}
              <div className="space-y-1">
                <div className="text-[#1d4ed8] dark:text-[#93c5fd] font-medium">
                  {entry.method} {entry.resolvedUrl || entry.url}
                </div>
                {enabledReqHeaders.map((h, i) => (
                  <div key={`${h.name}-${i}`} className="text-secondary">
                    {h.name}: {maskHeaderValue(h.name, h.value)}
                  </div>
                ))}
              </div>

              {/* Route, TLS & connection configuration */}
              <div className="text-[#6d28d9] dark:text-[#c4b5fd]">
                <div>Route mode: {entry.routeLabel}</div>
                <div>SSL/TLS validation: {entry.tlsVerify ? "enabled" : "disabled"}</div>
                <div>Follow redirects: {entry.followRedirects ? "enabled" : "disabled"}</div>
                <div>Timeout: {entry.timeoutSeconds}s</div>
                {target && (
                  <div className="text-[#b45309] dark:text-[#fbbf24]">
                    Connecting to {target.host}
                    {target.port ? `:${target.port}` : ""} ({target.protocol})...
                  </div>
                )}
                {entry.redirected && entry.resolvedUrl && (
                  <div>Redirected to {entry.resolvedUrl}</div>
                )}
              </div>

              {/* HTTP Response / Error + Headers */}
              {entry.error && failed ? (
                <div className="font-semibold text-[#B42318] dark:text-rose-400">
                  ERROR {entry.errorCode ? `[${entry.errorCode}] ` : ""}
                  {entry.error}
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="font-semibold text-[#047857] dark:text-[#4ade80]">
                    HTTP/1.1 {entry.status ?? 0} {entry.statusText ?? ""}{" "}
                    <span className="font-normal text-secondary">
                      ({formatDuration(entry.durationMs)} · {formatBytes(entry.sizeBytes)})
                    </span>
                  </div>
                  <div className="space-y-0.5 text-secondary">
                    {entry.responseHeaders.map((h, i) => (
                      <div key={`${h.name}-${i}`} className="break-all">
                        {h.name}: {h.value}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </UiSdkTabsPanel>
        </UiSdkTabsRoot>
      </CollapsibleContent>
    </Collapsible>
  );
});

export const ResponseTimeline = memo(function ResponseTimeline({
  entries,
  onClearTimeline,
}: ResponseTimelineProps) {
  if (entries.length === 0) {
    return (
      <div className="flex h-full min-h-0 flex-col items-center justify-center gap-6 px-16 text-center text-body text-secondary">
        <Clock className="size-16 text-secondary/60" />
        <span>No timeline entries for this request tab yet.</span>
        <span className="text-caption text-secondary/75">
          Send a request to inspect request, response, and network trace diagnostics.
        </span>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      <div className="flex h-28 shrink-0 items-center justify-between border-b border-line/70 bg-subtle/20 px-12">
        <span className="text-caption font-medium text-secondary">
          {entries.length} recorded {entries.length === 1 ? "execution" : "executions"}
        </span>
        {onClearTimeline && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={onClearTimeline}
            className="h-20 gap-4 px-6 text-[11px] leading-none text-secondary hover:text-[#B42318]"
          >
            <Trash2 className="size-11" />
            <span>Clear Timeline</span>
          </Button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {entries.map((entry, idx) => (
          <TimelineEntryCard key={entry.id} entry={entry} defaultOpen={idx === 0} />
        ))}
      </div>
    </div>
  );
});
