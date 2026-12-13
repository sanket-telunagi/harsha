import { useNavigate } from "@tanstack/react-router";
import {
  ArrowUpRight,
  CheckCircle2,
  FlaskConical,
  Laptop,
  Play,
  RefreshCw,
  Rocket,
  Smartphone,
  Square,
  Tablet,
  XCircle,
} from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import type { ExternalPluginDetail } from "@/features/plugins/api";
import { PluginHost } from "@/features/plugins/plugin-host";
import type { PluginApiEvent } from "@/features/plugins/sdk-bridge";
import type { IdePreviewStatus, IdeProjectSummary, IdeTaskResult } from "./api";

export interface IdePreviewPanelProps {
  project: IdeProjectSummary;
  preview: IdePreviewStatus;
  busy: boolean;
  onRefreshPreview: () => Promise<void>;
  onStopPreview: () => Promise<void>;
  onDeployPlugin: () => Promise<void>;
  onRunTests: (kind: "test-ui" | "test-backend" | "validate") => Promise<IdeTaskResult>;
}

type ViewportPreset = "full" | "desktop" | "tablet" | "mobile";
type PreviewSubTab = "ui" | "network" | "tests";

export function IdePreviewPanel({
  project,
  preview,
  busy,
  onRefreshPreview,
  onStopPreview,
  onDeployPlugin,
  onRunTests,
}: IdePreviewPanelProps) {
  const navigate = useNavigate();
  const [viewport, setViewport] = useState<ViewportPreset>("full");
  const [subTab, setSubTab] = useState<PreviewSubTab>("ui");
  const [renderKey, setRenderKey] = useState(0);
  const [apiEvents, setApiEvents] = useState<PluginApiEvent[]>([]);
  const [lastTestResult, setLastTestResult] = useState<IdeTaskResult | null>(null);
  const [testingBusy, setTestingBusy] = useState(false);

  const handleApiEvent = useCallback((evt: PluginApiEvent) => {
    setApiEvents((prev) => [evt, ...prev.slice(0, 49)]);
  }, []);

  const syntheticPlugin: ExternalPluginDetail = useMemo(
    () => ({
      id: preview.pluginId || project.slug,
      name: project.name,
      version: "preview",
      description: project.description,
      icon: "puzzle",
      category: "IDE Preview",
      author: "You",
      source: "ide-preview",
      rootDir: "",
      enabled: true,
      ui: {
        mode: preview.uiMode,
        entry: preview.effectiveUiEntryUrl || "",
        css: preview.effectiveUiCssUrl,
        html: preview.htmlEntry,
        marimoMode: preview.marimoMode,
        launchMode: "page",
        allowIframeSameOrigin: preview.allowIframeSameOrigin,
      },
      backendRuntime: preview.backendRuntime,
      healthPath: "/health",
      lazyStart: true,
      inheritInternalLibs: true,
      inheritExternalLibs: true,
      capabilities: [],
      access: {
        visibility: "authenticated",
        minTeamRole: "viewer",
        allowedTeams: [],
        allowedUsers: [],
      },
      status: preview.status,
      port: preview.port,
      pid: preview.pid,
      lastError: preview.lastError,
      effectiveUiEntryUrl: preview.effectiveUiEntryUrl
        ? `${preview.effectiveUiEntryUrl}${preview.effectiveUiEntryUrl.includes("?") ? "&" : "?"}rk=${renderKey}`
        : null,
      effectiveUiCssUrl: preview.effectiveUiCssUrl,
      uiAssetToken: preview.uiAssetToken,
      scope: "user",
    }),
    [preview, project, renderKey],
  );

  const iframeSrcOverride = useMemo(() => {
    if (preview.uiMode !== "iframe") return undefined;
    if (preview.uiAssetToken) {
      const cleanHtml = preview.htmlEntry.replace(/^\/+/, "");
      return `/api/ide/projects/${encodeURIComponent(project.id)}/preview/ui-t/${encodeURIComponent(preview.uiAssetToken)}/${cleanHtml}?rk=${renderKey}`;
    }
    return preview.effectiveUiEntryUrl || undefined;
  }, [preview, project.id, renderKey]);

  const widthClass =
    viewport === "mobile"
      ? "max-w-[375px] mx-auto"
      : viewport === "tablet"
        ? "max-w-[768px] mx-auto"
        : viewport === "desktop"
          ? "max-w-[1280px] mx-auto"
          : "w-full";

  const triggerTests = async (kind: "test-ui" | "test-backend" | "validate") => {
    setTestingBusy(true);
    setSubTab("tests");
    try {
      const res = await onRunTests(kind);
      setLastTestResult(res);
    } finally {
      setTestingBusy(false);
    }
  };

  return (
    <div data-testid="ide-preview-panel" className="flex flex-col h-full min-h-0 gap-10">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-6 pb-8 border-b border-border">
        <div className="flex items-center gap-6">
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              await onRefreshPreview();
              setRenderKey((k) => k + 1);
            }}
            data-testid="ide-build-preview-btn"
            className="inline-flex items-center gap-5 h-28 px-10 rounded-md bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`size-12 ${busy ? "animate-spin" : ""}`} />
            Build & Preview
          </button>

          {preview.status === "running" ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onStopPreview()}
              data-testid="ide-stop-preview-btn"
              className="inline-flex items-center gap-5 h-28 px-8 rounded-md border border-border bg-background hover:bg-muted text-xs font-medium cursor-pointer"
              title="Stop preview backend worker"
            >
              <Square className="size-11" /> Stop
            </button>
          ) : null}

          <button
            type="button"
            disabled={busy}
            onClick={() => void onDeployPlugin()}
            data-testid="ide-deploy-plugin-btn"
            className="inline-flex items-center gap-5 h-28 px-10 rounded-md border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-xs font-semibold text-emerald-700 dark:text-emerald-300 cursor-pointer"
          >
            <Rocket className="size-12" />
            Use as Plugin
          </button>

          {project.deployedPluginId ? (
            <button
              type="button"
              onClick={() =>
                void navigate({
                  to: "/tools/p/$pluginId",
                  params: { pluginId: project.deployedPluginId as string },
                })
              }
              data-testid="ide-open-deployed-plugin-btn"
              className="inline-flex items-center gap-4 h-28 px-8 rounded-md border border-border bg-card hover:bg-muted text-xs font-medium cursor-pointer"
            >
              Open Tool <ArrowUpRight className="size-12" />
            </button>
          ) : null}
        </div>

        <div className="flex items-center gap-4">
          {(
            [
              ["full", Play, "Full width"],
              ["desktop", Laptop, "1280px"],
              ["tablet", Tablet, "768px"],
              ["mobile", Smartphone, "375px"],
            ] as const
          ).map(([preset, IconCmp, label]) => (
            <button
              key={preset}
              type="button"
              onClick={() => setViewport(preset)}
              title={label}
              className={`size-26 rounded flex items-center justify-center border text-xs cursor-pointer ${
                viewport === preset
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-transparent hover:bg-muted text-muted-foreground"
              }`}
            >
              <IconCmp className="size-12" />
            </button>
          ))}
        </div>
      </div>

      {/* Sub-navigation & status */}
      <div className="flex items-center justify-between gap-8 text-[11px]">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => setSubTab("ui")}
            className={`px-8 py-3 rounded font-medium cursor-pointer ${
              subTab === "ui"
                ? "bg-subtle text-foreground font-semibold"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Live UI
          </button>
          <button
            type="button"
            onClick={() => setSubTab("network")}
            className={`px-8 py-3 rounded font-medium cursor-pointer ${
              subTab === "network"
                ? "bg-subtle text-foreground font-semibold"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Network ({apiEvents.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab("tests")}
            className={`px-8 py-3 rounded font-medium cursor-pointer ${
              subTab === "tests"
                ? "bg-subtle text-foreground font-semibold"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            UI & Backend Tests
          </button>
        </div>
        <span className="font-mono text-muted-foreground">
          {preview.uiMode}/{preview.backendRuntime} · {preview.status}
        </span>
      </div>

      {preview.lastError ? (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-10 text-xs text-destructive font-mono">
          {preview.lastError}
        </div>
      ) : null}

      {/* Main Content */}
      <div className="flex-1 min-h-0 overflow-y-auto rounded-lg border border-border bg-background p-12">
        {subTab === "ui" ? (
          <div className={widthClass}>
            <PluginHost
              key={`${project.id}-${renderKey}-${preview.uiMode}`}
              plugin={syntheticPlugin}
              apiBaseUrlOverride={`/api/ide/projects/${encodeURIComponent(project.id)}/preview/api`}
              iframeSrcOverride={iframeSrcOverride}
              onApiEvent={handleApiEvent}
            />
          </div>
        ) : subTab === "network" ? (
          <div className="flex flex-col gap-6">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">Live Preview API Calls</span>
              <button
                type="button"
                onClick={() => setApiEvents([])}
                className="text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
              >
                Clear
              </button>
            </div>
            {apiEvents.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                Interact with your UI in the Live UI tab to inspect backend requests here.
              </p>
            ) : (
              apiEvents.map((evt) => (
                <div
                  key={evt.id}
                  className="flex items-center justify-between gap-8 rounded border border-border px-8 py-6 text-[11px] font-mono"
                >
                  <div className="flex items-center gap-6 min-w-0">
                    <span className={evt.ok ? "text-emerald-600" : "text-destructive"}>
                      {evt.status}
                    </span>
                    <span className="font-semibold">{evt.method}</span>
                    <span className="truncate">{evt.path}</span>
                  </div>
                  <span className="text-muted-foreground shrink-0">{evt.durationMs}ms</span>
                </div>
              ))
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-10">
            <div className="flex flex-wrap gap-6">
              <button
                type="button"
                disabled={testingBusy}
                onClick={() => void triggerTests("validate")}
                className="inline-flex items-center gap-5 h-28 px-10 rounded-md border border-border bg-card hover:bg-muted text-xs font-medium cursor-pointer"
              >
                <CheckCircle2 className="size-12" /> Validate Manifest
              </button>
              <button
                type="button"
                disabled={testingBusy}
                onClick={() => void triggerTests("test-ui")}
                className="inline-flex items-center gap-5 h-28 px-10 rounded-md border border-border bg-card hover:bg-muted text-xs font-medium cursor-pointer"
              >
                <FlaskConical className="size-12" /> Run UI Tests (bun test)
              </button>
              <button
                type="button"
                disabled={testingBusy}
                onClick={() => void triggerTests("test-backend")}
                className="inline-flex items-center gap-5 h-28 px-10 rounded-md border border-border bg-card hover:bg-muted text-xs font-medium cursor-pointer"
              >
                <FlaskConical className="size-12" /> Run Backend Tests (pytest)
              </button>
            </div>
            {lastTestResult ? (
              <div className="rounded-lg border border-border bg-card p-10 text-xs flex flex-col gap-6">
                <div className="flex items-center justify-between font-mono">
                  <span className="inline-flex items-center gap-5 font-semibold">
                    {lastTestResult.ok ? (
                      <CheckCircle2 className="size-13 text-emerald-500" />
                    ) : (
                      <XCircle className="size-13 text-destructive" />
                    )}
                    {lastTestResult.task} (exit {lastTestResult.exitCode})
                  </span>
                  <span className="text-muted-foreground">{lastTestResult.durationMs}ms</span>
                </div>
                {lastTestResult.stdout ? (
                  <pre className="text-[11px] font-mono whitespace-pre-wrap overflow-x-auto bg-background p-8 rounded border border-border">
                    {lastTestResult.stdout}
                  </pre>
                ) : null}
                {lastTestResult.stderr ? (
                  <pre className="text-[11px] font-mono whitespace-pre-wrap overflow-x-auto bg-destructive/5 text-destructive p-8 rounded border border-destructive/30">
                    {lastTestResult.stderr}
                  </pre>
                ) : null}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                Run manifest validation, `bun test`, or `pytest` inside your private project
                directory.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
