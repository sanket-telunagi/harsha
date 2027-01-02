import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  XCircle,
} from "lucide-react";
import { memo, useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import {
  UiSdkTabs,
  UiSdkTabsIndicator,
  UiSdkTabsList,
  UiSdkTabsPanel,
  UiSdkTabsTab,
} from "@/components/ui-sdk/tabs";
import { cn } from "@/lib/utils";
import { formatDuration, METHOD_COLORS, statusVariant } from "../model";
import { type CollectionRunResult, getFailureSummary, isResultPassed } from "./collection-runner";

export type ResultFilter = "all" | "passed" | "failed" | "retried";
type InspectorTab = "response" | "request" | "vars" | "timing" | "tests";

function logLevelClass(level: string): string {
  switch (level) {
    case "error":
      return "text-rose-500";
    case "warn":
      return "text-amber-500";
    case "info":
      return "text-sky-500";
    case "debug":
      return "text-secondary";
    default:
      return "text-primary";
  }
}

function variableActionBadgeClass(action: "created" | "updated" | "unset"): string {
  switch (action) {
    case "created":
      return "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400";
    case "updated":
      return "bg-sky-500/12 text-sky-600 dark:text-sky-400";
    case "unset":
      return "bg-rose-500/12 text-rose-500";
  }
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function tryPrettyBody(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    try {
      return JSON.stringify(JSON.parse(trimmed), null, 2);
    } catch {
      return raw;
    }
  }
  return raw;
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);

  const onCopy = () => {
    void navigator.clipboard?.writeText(value).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    });
  };

  return (
    <button
      type="button"
      onClick={onCopy}
      title={label}
      aria-label={label}
      className="inline-flex cursor-pointer items-center gap-4 rounded-control border border-line bg-canvas px-6 py-2 text-[11px] font-medium text-secondary transition-colors hover:bg-subtle hover:text-primary"
    >
      {copied ? <Check className="size-10 text-emerald-500" /> : <Copy className="size-10" />}
      <span>{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}

const INSPECTOR_TAB_CLASS =
  "relative inline-flex h-28 cursor-pointer items-center gap-4 px-6 text-[11px] font-medium text-secondary outline-none transition-colors hover:text-primary data-[active]:text-primary data-[active]:font-semibold whitespace-nowrap";

export function RunnerResultInspector({
  item,
  compact = false,
}: {
  item: CollectionRunResult;
  compact?: boolean;
}) {
  const failureReason = getFailureSummary(item);
  const [tab, setTab] = useState<InspectorTab>(() =>
    item.totalTests > item.passedTests && !item.error && (!item.status || item.status < 400)
      ? "tests"
      : "response",
  );
  const timing = item.timing;
  const attempts = item.attempts ?? [];
  const reqHeaders = (item.requestSnapshot?.headers ?? []).filter((h) => h.enabled);
  const resHeaders = item.responseHeaders ?? [];
  const varChanges = item.variables?.changes ?? [];
  const varUsed = item.variables?.used ?? [];
  const varResolved = item.variables?.resolved ?? {};
  const varResolvedEntries = Object.entries(varResolved);
  const consoleEntries =
    item.consoleLogs ?? item.logs.map((l) => ({ phase: "post-response" as const, ...l }));
  const varsBadgeCount = varChanges.length + varUsed.length;
  const prettyReqBody = useMemo(
    () => tryPrettyBody(item.requestSnapshot?.body ?? ""),
    [item.requestSnapshot?.body],
  );
  const prettyResBody = useMemo(() => tryPrettyBody(item.responseBody), [item.responseBody]);

  const totalPhaseMs = Math.max(
    1,
    (timing?.preScriptMs ?? 0) + (timing?.httpMs ?? item.durationMs) + (timing?.postScriptMs ?? 0),
  );
  const prePct = Math.round(((timing?.preScriptMs ?? 0) / totalPhaseMs) * 100);
  const httpPct = Math.round(((timing?.httpMs ?? item.durationMs) / totalPhaseMs) * 100);
  const postPct = Math.max(0, 100 - prePct - httpPct);

  return (
    <div
      className={cn(
        "flex min-h-0 flex-col bg-subtle/15 text-[11px]",
        compact ? "border-t border-line" : "h-full",
      )}
    >
      {failureReason && (
        <div
          role="alert"
          className="flex items-start justify-between gap-8 border-b border-rose-500/25 bg-rose-500/10 px-10 py-6 text-[11px] text-rose-600 dark:text-rose-400"
        >
          <div className="flex min-w-0 items-start gap-6">
            <AlertTriangle className="mt-1 size-12 shrink-0" />
            <span className="break-all font-mono">{failureReason}</span>
          </div>
          <CopyButton value={failureReason} label="Copy error" />
        </div>
      )}
      <UiSdkTabs value={tab} onValueChange={(v) => v && setTab(v as InspectorTab)}>
        <div className="overflow-x-auto border-b border-line bg-canvas/70 px-6 no-scrollbar">
          <UiSdkTabsList className="relative flex items-center gap-2">
            <UiSdkTabsTab value="response" className={INSPECTOR_TAB_CLASS}>
              <span>Response</span>
              {item.responseSizeBytes > 0 && (
                <span className="font-mono text-[11px] text-secondary">
                  {formatBytes(item.responseSizeBytes)}
                </span>
              )}
            </UiSdkTabsTab>
            <UiSdkTabsTab value="request" className={INSPECTOR_TAB_CLASS}>
              <span>Request</span>
            </UiSdkTabsTab>
            <UiSdkTabsTab value="vars" className={INSPECTOR_TAB_CLASS}>
              <span>Vars</span>
              {varsBadgeCount > 0 && (
                <span className="font-mono text-[11px] text-secondary">{varsBadgeCount}</span>
              )}
            </UiSdkTabsTab>
            <UiSdkTabsTab value="tests" className={INSPECTOR_TAB_CLASS}>
              <span>Logs</span>
              {(item.totalTests > 0 || consoleEntries.length > 0) && (
                <span
                  className={cn(
                    "font-mono text-[11px]",
                    item.passedTests < item.totalTests ? "text-rose-500" : "text-secondary",
                  )}
                >
                  {item.totalTests > 0
                    ? `${item.passedTests}/${item.totalTests}`
                    : consoleEntries.length}
                </span>
              )}
            </UiSdkTabsTab>
            <UiSdkTabsTab value="timing" className={INSPECTOR_TAB_CLASS}>
              <span>Timing</span>
              <span className="font-mono text-[11px] text-secondary">
                {formatDuration(item.durationMs)}
              </span>
            </UiSdkTabsTab>
            <UiSdkTabsIndicator className="pointer-events-none absolute -bottom-px left-[var(--active-tab-left)] h-[2px] w-[var(--active-tab-width)] rounded-full bg-primary transition-[left,width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] data-[activation-direction=none]:transition-none motion-reduce:transition-none" />
          </UiSdkTabsList>
        </div>

        {/* RESPONSE TAB */}
        <UiSdkTabsPanel value="response" className="space-y-8 p-10">
          {item.error && (
            <div className="rounded-control border border-rose-500/30 bg-rose-500/10 px-8 py-6 font-mono text-[11px] text-rose-500">
              {item.error}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-6">
            <div className="flex items-center gap-6">
              <Badge
                variant={item.status && item.status > 0 ? statusVariant(item.status) : "bad"}
                className="font-mono text-[11px]"
              >
                {item.status && item.status > 0
                  ? `${item.status} ${item.statusText}`
                  : item.statusText || "ERR"}
              </Badge>
              <span className="font-mono text-[11px] text-secondary">
                {formatDuration(item.durationMs)} · {formatBytes(item.responseSizeBytes)}
              </span>
            </div>
            {item.responseBody && <CopyButton value={item.responseBody} label="Copy response" />}
          </div>

          {resHeaders.length > 0 && (
            <details className="rounded-control border border-line bg-canvas">
              <summary className="cursor-pointer select-none px-8 py-5 font-medium text-secondary hover:text-primary">
                Response headers ({resHeaders.length})
              </summary>
              <div className="max-h-140 overflow-auto border-t border-line/70 px-8 py-6 font-mono text-[11px] [scrollbar-width:thin]">
                {resHeaders.map((h, i) => (
                  <div
                    key={`${h.name}-${i}`}
                    className="grid grid-cols-[120px_1fr] gap-6 py-2 border-b border-line/40 last:border-b-0"
                  >
                    <span className="truncate text-secondary">{h.name}</span>
                    <span className="break-all text-primary">{h.value}</span>
                  </div>
                ))}
              </div>
            </details>
          )}

          {prettyResBody ? (
            <pre
              className={cn(
                "overflow-auto whitespace-pre-wrap break-all rounded-control border border-line bg-canvas p-8 font-mono text-[11px] leading-relaxed text-primary [scrollbar-width:thin]",
                compact ? "max-h-180" : "max-h-300",
              )}
            >
              {prettyResBody.slice(0, 8000)}
              {prettyResBody.length > 8000 ? "\n… (truncated preview)" : ""}
            </pre>
          ) : (
            <div className="rounded-control border border-dashed border-line/80 bg-canvas/50 px-8 py-12 text-center text-[11px] text-secondary">
              No response body captured for this run.
            </div>
          )}
        </UiSdkTabsPanel>

        {/* REQUEST TAB */}
        <UiSdkTabsPanel value="request" className="space-y-8 p-10">
          <div className="flex items-start justify-between gap-8 rounded-control border border-line bg-canvas px-8 py-6">
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex items-center gap-6">
                <span
                  className={cn(
                    "font-mono text-[11px] font-semibold",
                    METHOD_COLORS[item.request.method],
                  )}
                >
                  {item.request.method}
                </span>
                {item.requestSnapshot?.bodyType && item.requestSnapshot.bodyType !== "none" && (
                  <span className="rounded bg-subtle px-5 py-1 font-mono text-[11px] text-secondary">
                    {item.requestSnapshot.bodyType}
                  </span>
                )}
              </div>
              <code className="block break-all font-mono text-[11px] text-primary">
                {item.requestSnapshot?.url ?? item.url}
              </code>
            </div>
            <CopyButton value={item.requestSnapshot?.url ?? item.url} label="Copy request URL" />
          </div>

          {reqHeaders.length > 0 && (
            <div className="rounded-control border border-line bg-canvas">
              <div className="border-b border-line/70 px-8 py-4 text-[11px] font-medium text-secondary">
                Request headers ({reqHeaders.length})
              </div>
              <div className="max-h-130 overflow-auto px-8 py-6 font-mono text-[11px] [scrollbar-width:thin]">
                {reqHeaders.map((h, i) => (
                  <div
                    key={`${h.name}-${i}`}
                    className="grid grid-cols-[120px_1fr] gap-6 py-2 border-b border-line/40 last:border-b-0"
                  >
                    <span className="truncate text-secondary">{h.name}</span>
                    <span className="break-all text-primary">{h.value}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {prettyReqBody ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between text-[11px] text-secondary">
                <span>Request body</span>
                <CopyButton value={prettyReqBody} label="Copy request body" />
              </div>
              <pre className="max-h-180 overflow-auto whitespace-pre-wrap break-all rounded-control border border-line bg-canvas p-8 font-mono text-[11px] text-primary [scrollbar-width:thin]">
                {prettyReqBody.slice(0, 6000)}
                {prettyReqBody.length > 6000 ? "\n… (truncated)" : ""}
              </pre>
            </div>
          ) : (
            <div className="rounded-control border border-dashed border-line/80 bg-canvas/50 px-8 py-10 text-center text-[11px] text-secondary">
              Empty request body.
            </div>
          )}
        </UiSdkTabsPanel>

        {/* VARIABLES TAB */}
        <UiSdkTabsPanel value="vars" className="space-y-8 p-10">
          {varChanges.length > 0 && (
            <div className="rounded-control border border-line bg-canvas">
              <div className="border-b border-line/70 px-8 py-4 text-[11px] font-medium text-secondary">
                Script changes ({varChanges.length})
              </div>
              <div className="divide-y divide-line/50">
                {varChanges.map((ev, idx) => (
                  <div
                    key={`${ev.phase}-${ev.key}-${idx}`}
                    className="flex items-start justify-between gap-8 px-8 py-5 font-mono text-[11px]"
                  >
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-4">
                        <span className="font-semibold text-primary">{ev.key}</span>
                        <span
                          className={cn(
                            "rounded px-4 py-1 text-[11px] font-sans font-medium",
                            variableActionBadgeClass(ev.action),
                          )}
                        >
                          {ev.action}
                        </span>
                        <span className="rounded bg-subtle px-4 py-1 text-[11px] text-secondary">
                          {ev.scope} · {ev.phase === "pre-request" ? "pre" : "post"}
                        </span>
                      </div>
                      <div className="break-all text-secondary">
                        {ev.action === "updated" && ev.previousValue !== null && (
                          <span className="mr-6 line-through opacity-60">{ev.previousValue}</span>
                        )}
                        <span className="text-primary">
                          {ev.value === null ? "(unset)" : ev.value}
                        </span>
                      </div>
                    </div>
                    {ev.value !== null && <CopyButton value={ev.value} label={`Copy ${ev.key}`} />}
                  </div>
                ))}
              </div>
            </div>
          )}

          {varUsed.length > 0 && (
            <div className="rounded-control border border-line bg-canvas">
              <div className="border-b border-line/70 px-8 py-4 text-[11px] font-medium text-secondary">
                Used in request ({varUsed.length})
              </div>
              <div className="divide-y divide-line/50 px-8 py-2 font-mono text-[11px]">
                {varUsed.map((key) => {
                  const hasVal = Object.hasOwn(varResolved, key);
                  const isDynamic = key.startsWith("$");
                  return (
                    <div key={key} className="flex items-center justify-between gap-8 py-4">
                      <span className="text-secondary">{`{{${key}}}`}</span>
                      {hasVal ? (
                        <span className="break-all text-right text-primary">
                          {varResolved[key]}
                        </span>
                      ) : isDynamic ? (
                        <span className="text-sky-500">dynamic (atomic on send)</span>
                      ) : (
                        <span className="text-amber-500">unresolved</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {varResolvedEntries.length > 0 ? (
            <details
              open={varChanges.length === 0 && varUsed.length === 0}
              className="rounded-control border border-line bg-canvas"
            >
              <summary className="cursor-pointer select-none px-8 py-5 font-medium text-secondary hover:text-primary">
                Runtime variables ({varResolvedEntries.length})
              </summary>
              <div className="max-h-160 overflow-auto border-t border-line/70 px-8 py-4 font-mono text-[11px] [scrollbar-width:thin]">
                {varResolvedEntries.map(([key, value]) => (
                  <div
                    key={key}
                    className="grid grid-cols-[110px_1fr] gap-6 border-b border-line/40 py-3 last:border-b-0"
                  >
                    <span className="truncate text-secondary">{key}</span>
                    <span className="break-all text-primary">{value}</span>
                  </div>
                ))}
              </div>
            </details>
          ) : (
            varChanges.length === 0 &&
            varUsed.length === 0 && (
              <div className="rounded-control border border-dashed border-line/80 bg-canvas/50 px-8 py-10 text-center text-[11px] text-secondary">
                No variables used or set in this run.
              </div>
            )
          )}
        </UiSdkTabsPanel>

        {/* TIMING TAB */}
        <UiSdkTabsPanel value="timing" className="space-y-10 p-10">
          <div className="space-y-6 rounded-control border border-line bg-canvas p-8">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-primary">Execution phases</span>
              <span className="font-mono text-secondary tabular-nums">
                Started @ +{formatDuration(timing?.startedAtOffsetMs ?? 0)}
              </span>
            </div>

            <div className="flex h-6 w-full overflow-hidden rounded-full bg-subtle">
              {prePct > 0 && (
                <div
                  className="bg-sky-500"
                  style={{ width: `${prePct}%` }}
                  title={`Pre-script: ${timing?.preScriptMs ?? 0}ms`}
                />
              )}
              <div
                className={isResultPassed(item) ? "bg-emerald-500" : "bg-rose-500"}
                style={{ width: `${Math.max(4, httpPct)}%` }}
                title={`HTTP: ${timing?.httpMs ?? item.durationMs}ms`}
              />
              {postPct > 0 && (
                <div
                  className="bg-amber-500"
                  style={{ width: `${postPct}%` }}
                  title={`Post-script: ${timing?.postScriptMs ?? 0}ms`}
                />
              )}
            </div>

            <div className="grid grid-cols-2 gap-x-12 gap-y-4 font-mono text-[11px]">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-5 text-secondary">
                  <span className="size-6 rounded-full bg-sky-500" /> Pre-script
                </span>
                <span className="text-primary tabular-nums">
                  {formatDuration(timing?.preScriptMs ?? 0)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-5 text-secondary">
                  <span
                    className={cn(
                      "size-6 rounded-full",
                      isResultPassed(item) ? "bg-emerald-500" : "bg-rose-500",
                    )}
                  />
                  HTTP
                </span>
                <span className="text-primary tabular-nums">
                  {formatDuration(timing?.httpMs ?? item.durationMs)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-5 text-secondary">
                  <span className="size-6 rounded-full bg-amber-500" /> Post-script
                </span>
                <span className="text-primary tabular-nums">
                  {formatDuration(timing?.postScriptMs ?? 0)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-secondary">Scheduled delay</span>
                <span className="text-primary tabular-nums">
                  {formatDuration(timing?.delayMs ?? 0)}
                </span>
              </div>
            </div>
          </div>

          {attempts.length > 1 && (
            <div className="rounded-control border border-line bg-canvas">
              <div className="border-b border-line/70 px-8 py-4 text-[11px] font-medium text-secondary">
                Retry attempts ({attempts.length})
              </div>
              <div className="divide-y divide-line/50">
                {attempts.map((a) => (
                  <div
                    key={a.attempt}
                    className="flex items-center justify-between gap-8 px-8 py-5 font-mono text-[11px]"
                  >
                    <span className="text-secondary">Attempt #{a.attempt}</span>
                    <div className="flex items-center gap-8">
                      <span
                        className={cn(
                          a.error || !a.status || a.status >= 400
                            ? "text-rose-500"
                            : "text-emerald-500",
                        )}
                      >
                        {a.status && a.status > 0 ? a.status : "ERR"}
                      </span>
                      <span className="w-48 text-right text-secondary tabular-nums">
                        {formatDuration(a.durationMs)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </UiSdkTabsPanel>

        {/* TESTS & CONSOLE TAB */}
        <UiSdkTabsPanel value="tests" className="space-y-8 p-10">
          {item.tests.length > 0 && (
            <div className="space-y-4 rounded-control border border-line bg-canvas p-8">
              <div className="text-[11px] font-medium text-secondary">
                Assertions ({item.passedTests}/{item.totalTests})
              </div>
              {item.tests.map((t, idx) => (
                <div key={`${t.name}-${idx}`} className="flex items-start gap-6 font-mono">
                  <span className={t.passed ? "text-emerald-500" : "text-rose-500"}>
                    {t.passed ? "✓" : "✗"}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-primary">{t.name}</div>
                    {t.error && <div className="text-[11px] text-rose-500">{t.error}</div>}
                  </div>
                </div>
              ))}
            </div>
          )}

          {consoleEntries.length > 0 ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between text-[11px] text-secondary">
                <span className="font-medium">Console output ({consoleEntries.length})</span>
                <CopyButton
                  value={consoleEntries
                    .map(
                      (l) =>
                        `[${l.phase === "pre-request" ? "pre" : "post"}:${l.level}] ${l.message}`,
                    )
                    .join("\n")}
                  label="Copy console logs"
                />
              </div>
              <div className="max-h-180 overflow-auto rounded-control border border-line bg-canvas p-6 font-mono text-[11px] [scrollbar-width:thin]">
                {consoleEntries.map((entry, idx) => (
                  <div
                    key={`${entry.phase}-${idx}`}
                    className="flex items-start gap-6 border-b border-line/40 py-3 last:border-b-0"
                  >
                    <span className="shrink-0 rounded bg-subtle px-4 py-1 text-[11px] text-secondary">
                      {entry.phase === "pre-request" ? "pre" : "post"}
                    </span>
                    <span
                      className={cn(
                        "min-w-0 flex-1 whitespace-pre-wrap break-all",
                        logLevelClass(entry.level),
                      )}
                    >
                      {entry.message}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            item.tests.length === 0 && (
              <div className="rounded-control border border-dashed border-line/80 bg-canvas/50 px-8 py-10 text-center text-[11px] text-secondary">
                No assertions or console output captured.
              </div>
            )
          )}
        </UiSdkTabsPanel>
      </UiSdkTabs>
    </div>
  );
}

export const RunnerResultItem = memo(function RunnerResultItem({
  item,
  compact = false,
  selected = false,
  maxRunSpanMs = 1,
  onSelect,
}: {
  item: CollectionRunResult;
  compact?: boolean;
  selected?: boolean;
  maxRunSpanMs?: number;
  onSelect?: (item: CollectionRunResult) => void;
}) {
  const [inlineExpanded, setInlineExpanded] = useState(false);
  const ok = isResultPassed(item);
  const failureReason = ok ? null : getFailureSummary(item);

  const waterfallLeftPct = item.timing
    ? Math.min(96, Math.max(0, (item.timing.startedAtOffsetMs / maxRunSpanMs) * 100))
    : 0;
  const waterfallWidthPct = item.timing
    ? Math.max(2, Math.min(100 - waterfallLeftPct, (item.timing.totalMs / maxRunSpanMs) * 100))
    : 0;

  const handleClick = () => {
    if (onSelect) onSelect(item);
    else setInlineExpanded((v) => !v);
  };

  const showInline = !onSelect && inlineExpanded;

  return (
    <div
      className={cn(
        "overflow-hidden rounded-control border bg-canvas text-caption transition-colors",
        selected ? "border-action/60 ring-1 ring-action/25" : "border-line/80",
      )}
    >
      <button
        type="button"
        onClick={handleClick}
        className={cn(
          "flex w-full cursor-pointer items-center justify-between gap-8 text-left transition-colors hover:bg-subtle/40",
          compact ? "px-8 py-6" : "px-10 py-7",
          selected && "bg-subtle/35",
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-6">
          {!onSelect &&
            (showInline ? (
              <ChevronDown className="size-11 shrink-0 text-secondary" />
            ) : (
              <ChevronRight className="size-11 shrink-0 text-secondary" />
            ))}
          {ok ? (
            <CheckCircle2 className="size-12 shrink-0 text-emerald-500" />
          ) : (
            <XCircle className="size-12 shrink-0 text-rose-500" />
          )}
          <span className="shrink-0 font-mono text-[11px] text-secondary">#{item.iteration}</span>
          <span
            className={cn(
              "w-30 shrink-0 font-mono text-[11px] font-semibold",
              METHOD_COLORS[item.request.method],
            )}
          >
            {item.request.method === "DELETE"
              ? "DEL"
              : item.request.method === "OPTIONS"
                ? "OPT"
                : item.request.method}
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium text-primary">{item.request.name}</div>
            {failureReason && (
              <div className="truncate text-[11px] text-rose-500">{failureReason}</div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-6">
          {item.attempt > 1 && (
            <span
              className="rounded bg-amber-500/15 px-4 py-1 font-mono text-[11px] font-medium text-amber-600 dark:text-amber-400"
              title={`Succeeded/ended on attempt ${item.attempt}`}
            >
              ×{item.attempt}
            </span>
          )}
          {item.totalTests > 0 && (
            <span
              className={cn(
                "font-mono text-[11px]",
                item.passedTests < item.totalTests ? "text-rose-500" : "text-secondary",
              )}
            >
              {item.passedTests}/{item.totalTests}
            </span>
          )}
          <Badge
            variant={item.status && item.status > 0 ? statusVariant(item.status) : "bad"}
            className="px-5 py-1 font-mono text-[11px]"
          >
            {item.status && item.status > 0 ? item.status : "ERR"}
          </Badge>
          <span className="w-44 text-right font-mono text-[11px] tabular-nums text-secondary">
            {formatDuration(item.durationMs)}
          </span>
        </div>
      </button>

      {/* Ultra-minimal 2px parallel timing waterfall */}
      {item.timing && maxRunSpanMs > 1 && (
        <div className="h-[2px] w-full bg-subtle/40">
          <div
            className={cn("h-full", ok ? "bg-emerald-500/60" : "bg-rose-500/70")}
            style={{
              marginLeft: `${waterfallLeftPct}%`,
              width: `${waterfallWidthPct}%`,
            }}
          />
        </div>
      )}

      {showInline && <RunnerResultInspector item={item} compact={compact} />}
    </div>
  );
});

export function RunnerResultsFeed({
  results,
  filter,
  onFilterChange,
  compact = false,
  selectedResultId,
  maxRunSpanMs = 1,
  onSelectResult,
}: {
  results: CollectionRunResult[];
  filter: ResultFilter;
  onFilterChange: (next: ResultFilter) => void;
  compact?: boolean;
  selectedResultId?: string | null;
  maxRunSpanMs?: number;
  onSelectResult?: (item: CollectionRunResult) => void;
}) {
  const counts = useMemo(() => {
    let passed = 0;
    let retried = 0;
    for (const r of results) {
      if (isResultPassed(r)) passed += 1;
      if (r.attempt > 1) retried += 1;
    }
    return { all: results.length, passed, failed: results.length - passed, retried };
  }, [results]);

  const filtered = useMemo(() => {
    if (filter === "all") return results;
    if (filter === "retried") return results.filter((r) => r.attempt > 1);
    return results.filter((r) => (filter === "passed" ? isResultPassed(r) : !isResultPassed(r)));
  }, [results, filter]);

  if (results.length === 0) return null;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between gap-6">
        <div className="inline-flex rounded-control border border-line/80 bg-subtle/40 p-2 text-[11px]">
          {(
            [
              { id: "all", label: `All (${counts.all})` },
              { id: "passed", label: `Pass (${counts.passed})` },
              { id: "failed", label: `Fail (${counts.failed})` },
              ...(counts.retried > 0
                ? [{ id: "retried" as const, label: `Retried (${counts.retried})` }]
                : []),
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onFilterChange(tab.id)}
              className={cn(
                "cursor-pointer rounded-control px-6 py-2 font-medium transition-colors",
                filter === tab.id
                  ? "bg-canvas text-primary"
                  : "text-secondary hover:text-primary",
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-4">
        {filtered.map((item) => (
          <RunnerResultItem
            key={item.id}
            item={item}
            compact={compact}
            selected={selectedResultId === item.id}
            maxRunSpanMs={maxRunSpanMs}
            onSelect={onSelectResult}
          />
        ))}
      </div>
    </div>
  );
}

/** Run-wide Postman-style Console across all iterations & requests. */
export function RunnerConsoleFeed({ results }: { results: CollectionRunResult[] }) {
  const entries = useMemo(
    () =>
      results.flatMap((r) => {
        const list =
          r.consoleLogs ?? r.logs.map((l) => ({ phase: "post-response" as const, ...l }));
        return list.map((log, idx) => ({
          id: `${r.id}-${idx}`,
          iteration: r.iteration,
          method: r.request.method,
          requestName: r.request.name,
          ...log,
        }));
      }),
    [results],
  );

  if (entries.length === 0) {
    return (
      <div className="rounded-control border border-dashed border-line/80 bg-canvas/50 px-10 py-18 text-center text-[11px] text-secondary">
        No console logs emitted yet (`console.log`, `pw.info`, `console.warn`, etc.).
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between text-[11px] text-secondary">
        <span>{entries.length} log entries</span>
        <CopyButton
          value={entries
            .map(
              (e) =>
                `#${e.iteration} ${e.method} ${e.requestName} [${e.phase === "pre-request" ? "pre" : "post"}:${e.level}] ${e.message}`,
            )
            .join("\n")}
          label="Copy all console logs"
        />
      </div>

      <div className="divide-y divide-line/50 rounded-control border border-line/80 bg-canvas font-mono text-[11px]">
        {entries.map((entry) => (
          <div key={entry.id} className="space-y-2 px-8 py-6">
            <div className="flex flex-wrap items-center gap-6 text-[11px] text-secondary">
              <span>#{entry.iteration}</span>
              <span className={cn("font-semibold", METHOD_COLORS[entry.method])}>
                {entry.method}
              </span>
              <span className="truncate font-sans font-medium text-primary">
                {entry.requestName}
              </span>
              <span className="rounded bg-subtle px-4 py-1">
                {entry.phase === "pre-request" ? "pre" : "post"}
              </span>
            </div>
            <div className={cn("whitespace-pre-wrap break-all", logLevelClass(entry.level))}>
              {entry.message}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Run-wide summary of variables created, updated, unset, and used across requests. */
export function RunnerVariablesSummary({ results }: { results: CollectionRunResult[] }) {
  const { changes, usedKeys, latestResolved } = useMemo(() => {
    const allChanges: Array<{
      id: string;
      iteration: number;
      requestName: string;
      key: string;
      action: "created" | "updated" | "unset";
      phase: "pre-request" | "post-response";
      scope: string;
      previousValue: string | null;
      value: string | null;
    }> = [];
    const used = new Set<string>();
    const resolved: Record<string, string> = {};

    for (const r of results) {
      for (const k of r.variables?.used ?? []) used.add(k);
      if (r.variables?.resolved) {
        Object.assign(resolved, r.variables.resolved);
      }
      r.variables?.changes.forEach((ev, idx) => {
        allChanges.push({
          id: `${r.id}-var-${idx}`,
          iteration: r.iteration,
          requestName: r.request.name,
          ...ev,
        });
      });
    }
    return {
      changes: allChanges,
      usedKeys: [...used],
      latestResolved: Object.entries(resolved),
    };
  }, [results]);

  if (changes.length === 0 && usedKeys.length === 0 && latestResolved.length === 0) {
    return (
      <div className="rounded-control border border-dashed border-line/80 bg-canvas/50 px-10 py-18 text-center text-[11px] text-secondary">
        No variables used, created, or modified during this run.
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-10 text-[11px]">
      {changes.length > 0 && (
        <div className="rounded-control border border-line/80 bg-canvas">
          <div className="border-b border-line/70 px-8 py-5 font-medium text-secondary">
            Created & modified by scripts ({changes.length})
          </div>
          <div className="divide-y divide-line/50 font-mono text-[11px]">
            {changes.map((c) => (
              <div key={c.id} className="flex items-start justify-between gap-8 px-8 py-5">
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-5">
                    <span className="text-[11px] text-secondary">#{c.iteration}</span>
                    <span className="font-semibold text-primary">{c.key}</span>
                    <span
                      className={cn(
                        "rounded px-4 py-1 font-sans text-[11px] font-medium",
                        variableActionBadgeClass(c.action),
                      )}
                    >
                      {c.action}
                    </span>
                    <span className="rounded bg-subtle px-4 py-1 text-[11px] text-secondary">
                      {c.scope} · {c.phase === "pre-request" ? "pre" : "post"}
                    </span>
                    <span className="truncate font-sans text-[11px] text-secondary">
                      {c.requestName}
                    </span>
                  </div>
                  <div className="break-all text-secondary">
                    {c.action === "updated" && c.previousValue !== null && (
                      <span className="mr-6 line-through opacity-60">{c.previousValue}</span>
                    )}
                    <span className="text-primary">{c.value === null ? "(unset)" : c.value}</span>
                  </div>
                </div>
                {c.value !== null && <CopyButton value={c.value} label={`Copy ${c.key}`} />}
              </div>
            ))}
          </div>
        </div>
      )}

      {usedKeys.length > 0 && (
        <div className="rounded-control border border-line/80 bg-canvas">
          <div className="border-b border-line/70 px-8 py-5 font-medium text-secondary">
            Used in requests ({usedKeys.length})
          </div>
          <div className="divide-y divide-line/50 px-8 py-2 font-mono text-[11px]">
            {usedKeys.map((key) => {
              const found = latestResolved.find(([k]) => k === key);
              return (
                <div key={key} className="flex items-center justify-between gap-8 py-4">
                  <span className="text-secondary">{`{{${key}}}`}</span>
                  {found ? (
                    <span className="break-all text-right text-primary">{found[1]}</span>
                  ) : (
                    <span className="text-amber-500">unresolved</span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {latestResolved.length > 0 && (
        <details
          open={changes.length === 0 && usedKeys.length === 0}
          className="rounded-control border border-line/80 bg-canvas"
        >
          <summary className="cursor-pointer select-none px-8 py-5 font-medium text-secondary hover:text-primary">
            Final variable scope ({latestResolved.length})
          </summary>
          <div className="max-h-180 overflow-auto border-t border-line/70 px-8 py-4 font-mono text-[11px] [scrollbar-width:thin]">
            {latestResolved.map(([key, value]) => (
              <div
                key={key}
                className="grid grid-cols-[120px_1fr] gap-6 border-b border-line/40 py-3 last:border-b-0"
              >
                <span className="truncate text-secondary">{key}</span>
                <span className="break-all text-primary">{value}</span>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
