/**
 * Marimo Reactive App Widget (`core.marimo-app`).
 * Supports two rendering engines:
 * - "native" (default, zero-iframe): executes the Marimo notebook headlessly via
 *   `/api/notebooks/{id}/headless-run` and renders controls, stats, tables, tabs,
 *   callouts, and JSON natively in React using Harsha's design system.
 * - "iframe": boots an isolated `marimo run` / `marimo edit` subprocess for full
 *   cell editing or custom `mo.ui.*` widgets.
 */

import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  Cpu,
  ExternalLink,
  FileCode2,
  Info,
  Layers,
  Play,
  RefreshCw,
  Search,
  Server,
  Sparkles,
} from "lucide-react";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { JsonTreeViewer } from "@/features/api-studio/json-tree-viewer";
import {
  type MarimoControlSpec,
  type MarimoOutputBlock,
  type NotebookDetail,
  type NotebookHeadlessResult,
  type NotebookMode,
  type NotebookRuntimeMode,
  notebooksApi,
} from "@/features/notebooks/api";
import type { WidgetInstanceNode } from "../ast";
import { useToolSnapshot, useWidgetBinding } from "../engine/state";

/** Allows CanvasBuilder edit mode to display a lightweight preview card without booting a kernel. */
export const ToolRenderContext = createContext<{ builderEditMode: boolean }>({
  builderEditMode: false,
});

export type MarimoRenderMode = "native" | "iframe";

export function MarimoAppWidget({ node }: { node: WidgetInstanceNode }) {
  const { builderEditMode } = useContext(ToolRenderContext);
  const inputs = useWidgetBinding(node.id, node.inputBindings, node.config);
  const snapshot = useToolSnapshot();

  const notebookId = String(inputs.notebookId ?? node.config?.notebookId ?? "").trim();
  const configuredMode: NotebookMode = node.config?.mode === "edit" ? "edit" : "run";
  const configuredRenderMode: MarimoRenderMode =
    node.config?.renderMode === "native" && configuredMode !== "edit" ? "native" : "iframe";
  const height = Math.max(280, Number(node.config?.height ?? 620));
  const passStateParams = node.config?.passParams !== false;

  const [renderMode, setRenderMode] = useState<MarimoRenderMode>(configuredRenderMode);
  const [runtimeMode, setRuntimeMode] = useState<NotebookRuntimeMode>("inprocess");
  const [notebook, setNotebook] = useState<NotebookDetail | null>(null);
  const [activeMode, setActiveMode] = useState<NotebookMode>(configuredMode);
  const [proxyUrl, setProxyUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [frameKey, setFrameKey] = useState(0);

  // Native headless runner state
  const [headlessResult, setHeadlessResult] = useState<NotebookHeadlessResult | null>(null);
  const [paramValues, setParamValues] = useState<Record<string, unknown>>({});

  useEffect(() => {
    setActiveMode(configuredMode);
  }, [configuredMode]);

  useEffect(() => {
    setRenderMode(configuredRenderMode);
  }, [configuredRenderMode]);

  const seedInitialParams = useMemo(() => {
    const out: Record<string, unknown> = {};
    if (passStateParams) {
      for (const [k, v] of Object.entries(snapshot.$vars)) {
        if (v !== undefined && v !== null && typeof v !== "object") out[k] = v;
      }
      for (const [k, v] of Object.entries(snapshot.$state)) {
        if (v !== undefined && v !== null && typeof v !== "object") out[k] = v;
      }
    }
    return out;
  }, [passStateParams, snapshot.$vars, snapshot.$state]);

  // Native headless mode execution
  useEffect(() => {
    if (builderEditMode || !notebookId || renderMode !== "native") return;
    let cancelled = false;
    void (async () => {
      setLoading(true);
      setError(null);
      try {
        const [detail, res] = await Promise.all([
          notebooksApi.get(notebookId),
          notebooksApi.runHeadless(notebookId, seedInitialParams),
        ]);
        if (cancelled) return;
        setNotebook(detail);
        setHeadlessResult(res);
        // Seed local control values from discovered controls
        const defaults: Record<string, unknown> = { ...seedInitialParams };
        for (const ctrl of res.controls) {
          if (ctrl.kind === "form" && ctrl.fields) {
            for (const f of ctrl.fields) {
              if (defaults[f.key] === undefined && f.value !== undefined) {
                defaults[f.key] = f.value;
              }
            }
          } else if (defaults[ctrl.key] === undefined && ctrl.value !== undefined) {
            defaults[ctrl.key] = ctrl.value;
          }
        }
        setParamValues(defaults);
      } catch (err: unknown) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to run Marimo notebook.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [builderEditMode, notebookId, renderMode]);

  // Iframe mode session attachment (defaults to In-Process; External spawns subprocess)
  useEffect(() => {
    if (builderEditMode || !notebookId || renderMode !== "iframe") return;
    let cancelled = false;
    if (runtimeMode === "inprocess") {
      setProxyUrl(notebooksApi.inprocessUrl(notebookId, activeMode));
    }
    void (async () => {
      setLoading(runtimeMode === "external");
      setError(null);
      try {
        const detail = await notebooksApi.get(notebookId);
        if (cancelled) return;
        setNotebook(detail);
        const safeMode: NotebookMode =
          activeMode === "edit" && !detail.canEdit ? "run" : activeMode;
        if (safeMode !== activeMode) setActiveMode(safeMode);
        if (runtimeMode === "inprocess") {
          setProxyUrl(notebooksApi.inprocessUrl(notebookId, safeMode));
        } else if (
          detail.session?.running &&
          detail.session.mode === safeMode &&
          detail.session.proxyUrl
        ) {
          setProxyUrl(detail.session.proxyUrl);
        } else {
          const sess = await notebooksApi.startSession(notebookId, safeMode);
          if (cancelled) return;
          setProxyUrl(sess.proxyUrl ?? notebooksApi.externalProxyUrl(notebookId, sess.mode));
          setFrameKey((k) => k + 1);
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to start Marimo notebook app.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [builderEditMode, notebookId, renderMode, runtimeMode, activeMode]);

  const runWithParams = async (nextParams: Record<string, unknown>, submitForm = false) => {
    if (!notebookId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await notebooksApi.runHeadless(notebookId, {
        ...nextParams,
        ...(submitForm ? { __submit__: true } : {}),
      });
      setHeadlessResult(res);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to execute Marimo notebook.");
    } finally {
      setLoading(false);
    }
  };

  const initialQuery = useMemo(() => {
    if (!passStateParams) return "";
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(seedInitialParams)) {
      qs.set(k, String(v));
    }
    return qs.toString();
  }, [proxyUrl, frameKey, passStateParams]);

  const iframeSrc = useMemo(() => {
    if (!proxyUrl) return null;
    return initialQuery ? `${proxyUrl}?${initialQuery}` : proxyUrl;
  }, [proxyUrl, initialQuery]);

  const handleRestart = async () => {
    if (!notebookId) return;
    if (renderMode === "native") {
      await runWithParams(paramValues, false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      if (runtimeMode === "inprocess") {
        await notebooksApi.restartInprocess(notebookId, activeMode);
        setProxyUrl(notebooksApi.inprocessUrl(notebookId, activeMode));
        setFrameKey((k) => k + 1);
      } else {
        const sess = await notebooksApi.restartSession(notebookId, activeMode);
        setProxyUrl(sess.proxyUrl ?? notebooksApi.externalProxyUrl(notebookId, sess.mode));
        setFrameKey((k) => k + 1);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to restart Marimo kernel.");
    } finally {
      setLoading(false);
    }
  };

  if (!notebookId) {
    return (
      <div
        data-testid={`widget-${node.id}`}
        className="flex flex-col items-center justify-center gap-8 rounded-xl border border-dashed border-line bg-card/70 p-24 text-center"
      >
        <div className="size-36 rounded-xl bg-indigo-500/10 text-indigo-500 flex items-center justify-center">
          <FileCode2 className="size-18" />
        </div>
        <div className="text-xs font-semibold text-foreground">
          {node.title || "Marimo Reactive App"}
        </div>
        <p className="text-[11px] text-muted-foreground max-w-360">
          Select a Marimo notebook in the <strong>Properties</strong> inspector (or create one from
          the Tools Creator) to run reactive Python apps here.
        </p>
      </div>
    );
  }

  if (builderEditMode) {
    return (
      <div
        data-testid={`widget-${node.id}`}
        className="flex items-center justify-between gap-12 rounded-xl border border-indigo-500/30 bg-indigo-500/5 p-16"
      >
        <div className="flex items-center gap-12">
          <div className="size-36 rounded-xl bg-indigo-500/15 text-indigo-500 flex items-center justify-center shrink-0">
            <FileCode2 className="size-18" />
          </div>
          <div>
            <div className="flex items-center gap-8">
              <span className="text-xs font-semibold text-foreground">
                {node.title || "Marimo Notebook App"}
              </span>
              <span className="text-[10px] font-mono px-6 py-1 rounded bg-indigo-500/15 text-indigo-600 dark:text-indigo-300">
                {`mode: ${configuredRenderMode === "native" ? "native-ui" : configuredMode}`}
              </span>
            </div>
            <p className="text-[11px] text-muted-foreground mt-2 font-mono">
              {`notebookId: ${notebookId} · height: ${height}px`}
            </p>
          </div>
        </div>
        <span className="text-[11px] text-muted-foreground">
          Switch to <strong>Side-by-Side</strong> or <strong>Live Preview</strong> to run
        </span>
      </div>
    );
  }

  return (
    <div
      data-testid={`widget-${node.id}`}
      className="flex flex-col rounded-xl border border-line/80 bg-card shadow-xs overflow-hidden"
    >
      {/* Header Toolbar */}
      <div className="h-42 px-12 border-b border-line/70 bg-subtle/40 flex items-center justify-between gap-10">
        <div className="flex items-center gap-8 min-w-0">
          <FileCode2 className="size-14 text-indigo-500 shrink-0" />
          <span className="text-xs font-semibold text-foreground truncate">
            {notebook?.title || node.title || "Marimo App"}
          </span>

          {/* Native UI (No Iframe) vs Full App Iframe toggle */}
          <div className="flex items-center gap-2 p-2 rounded-md border border-line/70 bg-background">
            <button
              type="button"
              onClick={() => setRenderMode("native")}
              data-testid={`marimo-mode-native-${node.id}`}
              className={`px-7 py-2 rounded text-[10px] font-medium inline-flex items-center gap-4 transition ${
                renderMode === "native"
                  ? "bg-primary/12 text-primary font-semibold"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              title="Render controls and outputs directly in Harsha React UI (no iframe)"
            >
              <Sparkles className="size-10" />
              Native UI
            </button>
            <button
              type="button"
              onClick={() => setRenderMode("iframe")}
              data-testid={`marimo-mode-iframe-${node.id}`}
              className={`px-7 py-2 rounded text-[10px] font-medium inline-flex items-center gap-4 transition ${
                renderMode === "iframe"
                  ? "bg-primary/12 text-primary font-semibold"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              title="Run full interactive Marimo web server"
            >
              <Layers className="size-10" />
              Marimo App
            </button>
          </div>

          {headlessResult && renderMode === "native" && (
            <span className="text-[10px] font-mono text-muted-foreground hidden sm:inline">
              {headlessResult.durationMs}ms
            </span>
          )}
        </div>

        <div className="flex items-center gap-6">
          {renderMode === "iframe" && (
            <div className="flex items-center gap-2 p-2 rounded-md border border-line/70 bg-background">
              <button
                type="button"
                onClick={() => setRuntimeMode("inprocess")}
                className={`px-6 py-2 rounded text-[10px] font-medium inline-flex items-center gap-3 transition ${
                  runtimeMode === "inprocess"
                    ? "bg-primary/12 text-primary font-semibold"
                    : "text-muted-foreground hover:text-foreground"
                }`}
                title="In-Process Marimo ASGI (default)"
              >
                <Cpu className="size-10" />
                In-Process
              </button>
              <button
                type="button"
                onClick={() => setRuntimeMode("external")}
                className={`px-6 py-2 rounded text-[10px] font-medium inline-flex items-center gap-3 transition ${
                  runtimeMode === "external"
                    ? "bg-primary/12 text-primary font-semibold"
                    : "text-muted-foreground hover:text-foreground"
                }`}
                title="External Marimo subprocess server"
              >
                <Server className="size-10" />
                External
              </button>
            </div>
          )}
          {notebook?.canEdit && (
            <div className="flex items-center gap-2 p-2 rounded-md border border-line/70 bg-background">
              <button
                type="button"
                onClick={() => {
                  setActiveMode("edit");
                  setRenderMode("iframe");
                }}
                data-testid={`marimo-open-mode-edit-${node.id}`}
                className={`px-6 py-2 rounded text-[10px] font-medium inline-flex items-center gap-3 transition ${
                  activeMode === "edit" && renderMode === "iframe"
                    ? "bg-primary/12 text-primary font-semibold"
                    : "text-muted-foreground hover:text-foreground"
                }`}
                title="Open Marimo cell editor (Edit mode)"
              >
                <Code2 className="size-10" />
                Edit
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveMode("run");
                  if (renderMode !== "iframe") setRenderMode("iframe");
                }}
                data-testid={`marimo-open-mode-run-${node.id}`}
                className={`px-6 py-2 rounded text-[10px] font-medium inline-flex items-center gap-3 transition ${
                  activeMode === "run" && renderMode === "iframe"
                    ? "bg-primary/12 text-primary font-semibold"
                    : "text-muted-foreground hover:text-foreground"
                }`}
                title="Open interactive Marimo App view (Run mode)"
              >
                <Play className="size-10" />
                Run
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => void handleRestart()}
            disabled={loading}
            data-testid={`marimo-headless-rerun-${node.id}`}
            className="inline-flex items-center gap-4 h-26 px-8 rounded border border-line bg-background hover:bg-subtle text-[11px] font-medium text-foreground transition disabled:opacity-50"
            title={renderMode === "native" ? "Re-run notebook" : "Restart Marimo Kernel"}
          >
            <RefreshCw className={`size-12 ${loading ? "animate-spin" : ""}`} />
            {renderMode === "native" ? "Run" : "Restart"}
          </button>
          <a
            href={
              runtimeMode === "external"
                ? notebooksApi.externalProxyUrl(notebookId, activeMode)
                : notebooksApi.inprocessUrl(notebookId, activeMode)
            }
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-4 h-26 px-8 rounded border border-line bg-background hover:bg-subtle text-[11px] font-medium text-foreground transition"
            title="Open full Marimo UI in new browser tab"
          >
            <ExternalLink className="size-12" />
          </a>
        </div>
      </div>

      {/* Body */}
      {renderMode === "native" ? (
        <div
          data-testid={`marimo-native-body-${node.id}`}
          className="relative p-16 flex flex-col gap-14 bg-canvas/50 min-h-220"
        >
          {loading && (
            <div className="flex items-center gap-8 px-12 py-8 rounded-lg border border-line bg-card text-xs font-medium text-muted-foreground">
              <RefreshCw className="size-13 animate-spin text-indigo-500" />
              Executing Marimo Python cells...
            </div>
          )}

          {error && (
            <div className="flex items-start gap-8 p-12 rounded-lg border border-destructive/30 bg-destructive/10 text-xs text-destructive font-mono">
              <AlertTriangle className="size-14 shrink-0 mt-1" />
              <span>{error}</span>
            </div>
          )}

          {headlessResult && !headlessResult.success && headlessResult.error && (
            <div className="flex items-start gap-8 p-12 rounded-lg border border-destructive/30 bg-destructive/10 text-xs text-destructive font-mono whitespace-pre-wrap">
              <AlertTriangle className="size-14 shrink-0 mt-1" />
              <span>{headlessResult.error}</span>
            </div>
          )}

          {/* Native Controls extracted from mo.ui.* */}
          {headlessResult && headlessResult.controls.length > 0 && (
            <div className="flex flex-col gap-12">
              {headlessResult.controls.map((ctrl) => (
                <NativeMarimoControl
                  key={ctrl.id || ctrl.key}
                  control={ctrl}
                  values={paramValues}
                  onChange={(k, v) => setParamValues((prev) => ({ ...prev, [k]: v }))}
                  onSubmit={() => void runWithParams(paramValues, true)}
                  disabled={loading}
                />
              ))}
            </div>
          )}

          {/* Native Output Blocks */}
          {headlessResult && headlessResult.blocks.length > 0 && (
            <NativeMarimoBlocks blocks={headlessResult.blocks} />
          )}

          {headlessResult?.stdout && (
            <pre className="p-10 rounded-lg border border-line/70 bg-muted/30 font-mono text-[11px] overflow-auto max-h-180">
              {headlessResult.stdout}
            </pre>
          )}
        </div>
      ) : (
        <div className="relative w-full bg-canvas" style={{ height }}>
          {loading && (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-canvas/80 backdrop-blur-xs">
              <div className="flex items-center gap-8 px-14 py-8 rounded-lg border border-line bg-card text-xs font-medium shadow-sm">
                <RefreshCw className="size-14 animate-spin text-indigo-500" />
                Starting Marimo Python runtime...
              </div>
            </div>
          )}
          {error ? (
            <div className="h-full flex flex-col items-center justify-center gap-10 p-24 text-center">
              <p className="text-xs text-destructive font-medium max-w-420">{error}</p>
              <button
                type="button"
                onClick={() => setFrameKey((k) => k + 1)}
                className="inline-flex items-center gap-6 h-30 px-12 rounded-control bg-primary text-primary-foreground text-xs font-semibold"
              >
                <Play className="size-12" /> Retry Runtime
              </button>
            </div>
          ) : iframeSrc ? (
            <iframe
              key={`${notebookId}-${runtimeMode}-${activeMode}-${frameKey}`}
              src={iframeSrc}
              title={notebook?.title || node.title || "Marimo App"}
              sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-popups allow-modals allow-clipboard-read allow-clipboard-write"
              allow="clipboard-read; clipboard-write"
              referrerPolicy="same-origin"
              className="w-full h-full border-0 bg-canvas"
            />
          ) : null}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Native Zero-Iframe Control & Output Renderers
// ---------------------------------------------------------------------------

function NativeControlField({
  field,
  value,
  onChange,
}: {
  field: MarimoControlSpec;
  value: unknown;
  onChange: (val: unknown) => void;
}) {
  const inputClass =
    "h-32 px-10 text-xs rounded-control border border-line bg-canvas text-primary focus:outline-none focus:border-line-focus transition-colors";
  const current = value !== undefined ? value : field.value;

  if (field.kind === "select") {
    return (
      <label className="flex flex-col gap-4">
        <span className="text-[11px] font-medium text-muted-foreground">{field.label}</span>
        <select
          value={String(current ?? "")}
          onChange={(e) => onChange(e.target.value)}
          className={inputClass}
        >
          {(field.options ?? []).map((opt) => (
            <option key={opt} value={opt}>
              {opt}
            </option>
          ))}
        </select>
      </label>
    );
  }

  if (field.kind === "boolean") {
    return (
      <label className="flex items-center gap-8 pt-16 cursor-pointer text-xs text-foreground">
        <input
          type="checkbox"
          checked={Boolean(current)}
          onChange={(e) => onChange(e.target.checked)}
          className="size-15 rounded accent-primary"
        />
        <span>{field.label}</span>
      </label>
    );
  }

  if (field.kind === "slider") {
    const num = Number(current ?? field.min ?? 0);
    return (
      <label className="flex flex-col gap-4">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-medium text-muted-foreground">{field.label}</span>
          <span className="font-mono font-semibold text-foreground">{num}</span>
        </div>
        <input
          type="range"
          min={field.min ?? 0}
          max={field.max ?? 100}
          step={field.step ?? 1}
          value={num}
          onChange={(e) => onChange(Number(e.target.value))}
          className="w-full accent-primary cursor-pointer"
        />
      </label>
    );
  }

  if (field.kind === "textarea") {
    return (
      <label className="flex flex-col gap-4 sm:col-span-2">
        <span className="text-[11px] font-medium text-muted-foreground">{field.label}</span>
        <textarea
          rows={field.rows ?? 3}
          value={String(current ?? "")}
          placeholder={field.placeholder}
          onChange={(e) => onChange(e.target.value)}
          className="p-10 font-mono text-xs rounded-control border border-line bg-canvas text-primary focus:outline-none focus:border-line-focus"
        />
      </label>
    );
  }

  return (
    <label className="flex flex-col gap-4">
      <span className="text-[11px] font-medium text-muted-foreground">{field.label}</span>
      <input
        type={field.kind === "number" ? "number" : "text"}
        value={typeof current === "string" || typeof current === "number" ? current : ""}
        placeholder={field.placeholder}
        onChange={(e) =>
          onChange(field.kind === "number" ? Number(e.target.value) : e.target.value)
        }
        className={inputClass}
      />
    </label>
  );
}

function NativeMarimoControl({
  control,
  values,
  onChange,
  onSubmit,
  disabled,
}: {
  control: MarimoControlSpec;
  values: Record<string, unknown>;
  onChange: (key: string, val: unknown) => void;
  onSubmit: () => void;
  disabled: boolean;
}) {
  if (control.kind === "form") {
    const fields = control.fields ?? [];
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
        className="rounded-xl border border-line/80 bg-card p-14 flex flex-col gap-12 shadow-2xs"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-10">
          {fields.map((f) => (
            <NativeControlField
              key={f.id || f.key}
              field={f}
              value={values[f.key]}
              onChange={(val) => onChange(f.key, val)}
            />
          ))}
        </div>
        <div className="flex justify-end pt-4 border-t border-line/50">
          <button
            type="submit"
            disabled={disabled}
            data-testid={`marimo-native-submit-${control.key}`}
            className="inline-flex items-center gap-6 h-32 px-14 rounded-control bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 disabled:opacity-60 transition"
          >
            <Play className="size-12 fill-current" />
            {control.submitLabel || "Run Tool"}
          </button>
        </div>
      </form>
    );
  }

  return (
    <div className="rounded-xl border border-line/80 bg-card p-12 flex items-end gap-10">
      <div className="flex-1">
        <NativeControlField
          field={control}
          value={values[control.key]}
          onChange={(val) => onChange(control.key, val)}
        />
      </div>
      <button
        type="button"
        onClick={onSubmit}
        disabled={disabled}
        className="h-32 px-12 rounded-control bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 disabled:opacity-60 transition"
      >
        Apply
      </button>
    </div>
  );
}

export function NativeMarimoBlocks({ blocks }: { blocks?: MarimoOutputBlock[] }) {
  const safeBlocks = blocks ?? [];
  const stats = safeBlocks.filter(
    (b): b is Extract<MarimoOutputBlock, { type: "stat" }> => b.type === "stat",
  );
  const others = safeBlocks.filter((b) => b.type !== "stat");

  return (
    <div className="flex flex-col gap-12">
      {stats.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-10">
          {stats.map((s, idx) => (
            <div
              key={idx}
              className="rounded-xl border border-line/80 bg-card p-14 flex flex-col gap-4 shadow-2xs"
            >
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                {s.label}
              </span>
              <span className="text-lg font-bold text-foreground truncate" title={s.value}>
                {s.value}
              </span>
              {s.caption && <span className="text-[11px] text-muted-foreground">{s.caption}</span>}
            </div>
          ))}
        </div>
      )}

      {others.map((block, idx) => (
        <NativeMarimoBlockItem key={idx} block={block} />
      ))}
    </div>
  );
}

function NativeMarimoBlockItem({ block }: { block: MarimoOutputBlock }) {
  const [tabIndex, setTabIndex] = useState(0);
  const [filter, setFilter] = useState("");

  if (block.type === "callout") {
    const tone =
      block.kind === "warn"
        ? "border-amber-500/35 bg-amber-500/10"
        : block.kind === "danger"
          ? "border-rose-500/35 bg-rose-500/10"
          : block.kind === "success"
            ? "border-emerald-500/35 bg-emerald-500/10"
            : "border-sky-500/35 bg-sky-500/10";
    const Icon =
      block.kind === "warn" ? AlertTriangle : block.kind === "success" ? CheckCircle2 : Info;
    return (
      <div className={`flex items-start gap-8 p-12 rounded-xl border text-xs ${tone}`}>
        <Icon className="size-14 shrink-0 mt-1" />
        <span>{block.text}</span>
      </div>
    );
  }

  if (block.type === "markdown" || block.type === "text") {
    return (
      <div className="rounded-xl border border-line/70 bg-card p-12 text-xs text-foreground whitespace-pre-wrap leading-relaxed">
        {block.text}
      </div>
    );
  }

  if (block.type === "json") {
    return (
      <div className="rounded-xl border border-line/70 bg-card p-12 max-h-360 overflow-auto">
        {typeof window !== "undefined" ? (
          <JsonTreeViewer data={block.data} defaultExpandedDepth={2} />
        ) : (
          <pre className="text-[11px] font-mono">{JSON.stringify(block.data, null, 2)}</pre>
        )}
      </div>
    );
  }

  if (block.type === "table") {
    const rows = block.rows ?? [];
    const cols = rows.length > 0 ? Object.keys(rows[0]!) : [];
    const q = filter.trim().toLowerCase();
    const visible = q
      ? rows.filter((r) =>
          cols.some((c) =>
            String(r[c] ?? "")
              .toLowerCase()
              .includes(q),
          ),
        )
      : rows;
    return (
      <div className="rounded-xl border border-line/80 bg-card p-12 flex flex-col gap-8">
        <div className="flex items-center justify-between gap-8">
          <div className="relative flex-1 max-w-260">
            <Search className="size-12 text-muted-foreground absolute left-8 top-1/2 -translate-y-1/2" />
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter rows..."
              className="w-full h-28 pl-26 pr-8 text-xs rounded-control border border-line bg-canvas"
            />
          </div>
          <span className="text-[11px] font-mono text-muted-foreground">
            {visible.length}/{rows.length} rows
          </span>
        </div>
        {rows.length === 0 ? (
          <p className="text-xs text-muted-foreground">No rows returned.</p>
        ) : (
          <div className="overflow-auto max-h-360 border border-line/60 rounded-lg">
            <table className="w-full text-[11px] font-mono">
              <thead className="bg-subtle sticky top-0">
                <tr>
                  {cols.map((c) => (
                    <th key={c} className="text-left px-8 py-6 font-semibold text-foreground">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visible.map((r, rIdx) => (
                  <tr key={rIdx} className="border-t border-line/40 hover:bg-subtle/40">
                    {cols.map((c) => (
                      <td key={c} className="px-8 py-5 max-w-280 truncate">
                        {r[c] === null || r[c] === undefined
                          ? ""
                          : typeof r[c] === "object"
                            ? JSON.stringify(r[c])
                            : String(r[c])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  }

  if (block.type === "tabs") {
    const active = block.tabs[tabIndex] ?? block.tabs[0];
    return (
      <div className="rounded-xl border border-line/80 bg-card overflow-hidden">
        <div className="flex items-center gap-2 px-10 pt-8 border-b border-line/70 bg-subtle/40">
          {block.tabs.map((t, idx) => (
            <button
              key={t.label}
              type="button"
              onClick={() => setTabIndex(idx)}
              className={`px-10 py-6 text-xs font-medium border-b-2 transition ${
                idx === tabIndex
                  ? "border-primary text-primary font-semibold"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="p-12">{active && <NativeMarimoBlocks blocks={active.blocks} />}</div>
      </div>
    );
  }

  return null;
}
