/**
 * Pure no-AI UI primitive widgets bound to ToolStateStore ($state / $vars).
 * Enables rich forms, KPI metric cards, callout/markdown notes, and structured JSON viewers
 * without writing custom HTML or React.
 */

import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Info,
  Play,
  RotateCcw,
  Sliders,
} from "lucide-react";
import type React from "react";
import { useEffect, useId, useMemo, useState } from "react";
import { JsonTreeViewer } from "@/components/json-tree/json-tree-viewer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import type { WidgetInstanceNode } from "../ast";
import {
  useBatchUpdate,
  useEmitOutput,
  useSetToolValue,
  useToolStateStoreOptional,
  useWidgetBinding,
} from "../engine/state";

export interface FilterFieldSpec {
  key: string;
  label?: string;
  type?: "text" | "number" | "select" | "boolean";
  options?: string[];
  placeholder?: string;
  defaultValue?: unknown;
}

function parseFields(raw: unknown): FilterFieldSpec[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === "object"))
    .map(
      (f): FilterFieldSpec => ({
        key: String(f.key ?? "").trim(),
        label: f.label ? String(f.label) : undefined,
        type: f.type === "number" || f.type === "select" || f.type === "boolean" ? f.type : "text",
        options: Array.isArray(f.options) ? f.options.map(String) : undefined,
        placeholder: f.placeholder ? String(f.placeholder) : undefined,
        defaultValue: f.defaultValue,
      }),
    )
    .filter((f) => f.key.length > 0);
}

// ---------------------------------------------------------------------------
// core.ui.filter-bar
// ---------------------------------------------------------------------------

export function UiFilterBarWidget({ node }: { node: WidgetInstanceNode }) {
  const formId = useId();
  const store = useToolStateStoreOptional();
  const batchUpdate = useBatchUpdate();
  const emit = useEmitOutput(node.outputBindings);

  const fields = useMemo(() => parseFields(node.config?.fields), [node.config?.fields]);
  const liveSync = node.config?.liveSync !== false;
  const submitLabel = String(node.config?.submitLabel ?? "Apply");
  const showSubmit = node.config?.showSubmit !== false;
  const columns = Math.min(4, Math.max(1, Number(node.config?.columns ?? 3)));

  const initialValues = useMemo(() => {
    const out: Record<string, unknown> = {};
    for (const f of fields) {
      if (f.defaultValue !== undefined) {
        out[f.key] = f.defaultValue;
      } else if (f.type === "boolean") {
        out[f.key] = false;
      } else if (f.type === "select" && f.options && f.options.length > 0) {
        out[f.key] = f.options[0];
      } else {
        out[f.key] = "";
      }
    }
    return out;
  }, [fields]);

  const [values, setValues] = useState<Record<string, unknown>>(initialValues);

  useEffect(() => {
    setValues((prev) => ({ ...initialValues, ...prev }));
  }, [initialValues]);

  // Seed initial defaults into $state on mount so downstream action buttons have initial params
  useEffect(() => {
    if (!store || !liveSync || fields.length === 0) return;
    const updates: Record<string, unknown> = {};
    for (const f of fields) {
      const stateKey = `$state.${f.key}`;
      if (store.getValue(stateKey) === undefined && initialValues[f.key] !== undefined) {
        updates[stateKey] = initialValues[f.key];
      }
    }
    if (Object.keys(updates).length > 0) {
      batchUpdate(updates);
    }
  }, [store, liveSync, fields, initialValues, batchUpdate]);

  const commitToState = (nextValues: Record<string, unknown>) => {
    if (!store) return;
    const updates: Record<string, unknown> = {};
    for (const f of fields) {
      const rawVal = nextValues[f.key];
      updates[`$state.${f.key}`] =
        f.type === "number" && rawVal !== "" && rawVal !== undefined ? Number(rawVal) : rawVal;
    }
    batchUpdate(updates);
  };

  const handleFieldChange = (key: string, val: unknown) => {
    const next = { ...values, [key]: val };
    setValues(next);
    if (liveSync) {
      commitToState(next);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    commitToState(values);
    emit("onSubmit", values);
  };

  const handleReset = () => {
    setValues(initialValues);
    if (liveSync) {
      commitToState(initialValues);
    }
    emit("onSubmit", initialValues);
  };

  return (
    <form
      onSubmit={handleSubmit}
      data-testid={`widget-${node.id}`}
      className="flex flex-col gap-12 rounded-xl border border-line/80 bg-card text-card-foreground shadow-xs p-14"
    >
      <div className="flex items-center justify-between gap-8">
        <div className="flex items-center gap-6">
          <Sliders className="size-13 text-primary" />
          <span className="font-semibold text-sm">{node.title || "Inputs & Filters"}</span>
        </div>
        {fields.length > 0 && (
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-4 text-[11px] text-muted-foreground hover:text-foreground transition"
            title="Reset to defaults"
          >
            <RotateCcw className="size-11" />
            Reset
          </button>
        )}
      </div>

      {fields.length === 0 ? (
        <p className="text-[11px] text-muted-foreground">
          No fields configured yet. Add fields in the Properties inspector.
        </p>
      ) : (
        <div
          className="grid gap-10"
          style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
        >
          {fields.map((field) => {
            const id = `${formId}-${field.key}`;
            const val = values[field.key] ?? "";
            return (
              <div key={field.key} className="flex flex-col gap-4">
                <label htmlFor={id} className="text-[11px] font-medium text-muted-foreground">
                  {field.label || field.key}
                </label>
                {field.type === "select" ? (
                  <Select
                    value={String(val)}
                    onValueChange={(next) => handleFieldChange(field.key, next)}
                  >
                    <SelectTrigger
                      id={id}
                      data-testid={`filter-field-${field.key}`}
                      className="h-32 w-full px-10 py-0 text-label"
                    >
                      <SelectValue placeholder={field.placeholder || "Select…"} />
                    </SelectTrigger>
                    <SelectContent align="start">
                      {(field.options ?? []).map((opt) => (
                        <SelectItem key={opt} value={opt}>
                          {opt}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : field.type === "boolean" ? (
                  <div className="flex h-32 items-center gap-8 px-2">
                    <Switch
                      id={id}
                      checked={Boolean(val)}
                      onCheckedChange={(checked) => handleFieldChange(field.key, checked)}
                      data-testid={`filter-field-${field.key}`}
                    />
                    <span className="text-label text-foreground">
                      {Boolean(val) ? "Enabled" : "Disabled"}
                    </span>
                  </div>
                ) : (
                  <Input
                    id={id}
                    type={field.type === "number" ? "number" : "text"}
                    value={typeof val === "string" || typeof val === "number" ? val : ""}
                    placeholder={field.placeholder || `Enter ${field.label || field.key}...`}
                    onChange={(e) => handleFieldChange(field.key, e.target.value)}
                    data-testid={`filter-field-${field.key}`}
                    className="h-32 px-10 text-label"
                  />
                )}
              </div>
            );
          })}
        </div>
      )}

      {showSubmit && fields.length > 0 && (
        <div className="flex justify-end border-t border-line/50 pt-4">
          <Button type="submit" size="sm" data-testid={`filter-submit-${node.id}`}>
            <Play className="size-12 fill-current" />
            {submitLabel}
          </Button>
        </div>
      )}
    </form>
  );
}

// ---------------------------------------------------------------------------
// core.ui.stat-card
// ---------------------------------------------------------------------------

export function UiStatCardWidget({ node }: { node: WidgetInstanceNode }) {
  const inputs = useWidgetBinding(node.id, node.inputBindings, node.config);
  const label = String(inputs.label ?? node.title ?? "Metric");
  const rawValue = inputs.value;
  const displayValue =
    rawValue === undefined || rawValue === null || rawValue === "" ? "—" : String(rawValue);
  const delta = inputs.delta !== undefined && inputs.delta !== null ? String(inputs.delta) : "";
  const prefix = inputs.prefix ? String(inputs.prefix) : "";
  const suffix = inputs.suffix ? String(inputs.suffix) : "";
  const tone = String(inputs.tone ?? "default");

  const toneClass =
    tone === "success"
      ? "text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/25"
      : tone === "warn"
        ? "text-amber-600 dark:text-amber-400 bg-amber-500/10 border-amber-500/25"
        : tone === "danger"
          ? "text-rose-600 dark:text-rose-400 bg-rose-500/10 border-rose-500/25"
          : "text-primary bg-primary/10 border-primary/20";

  return (
    <div
      data-testid={`widget-${node.id}`}
      className="flex flex-col justify-between gap-8 rounded-xl border border-line/80 bg-card text-card-foreground shadow-xs p-16"
    >
      <div className="flex items-center justify-between gap-8">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          {label}
        </span>
        <span className={`size-24 rounded-md border flex items-center justify-center ${toneClass}`}>
          <Activity className="size-12" />
        </span>
      </div>
      <div className="flex items-baseline justify-between gap-8">
        <span className="text-2xl font-bold tracking-tight text-foreground tabular-nums">
          {displayValue === "—" ? displayValue : `${prefix}${displayValue}${suffix}`}
        </span>
        {delta && (
          <span className={`text-[11px] font-medium px-8 py-2 rounded-full border ${toneClass}`}>
            {delta}
          </span>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// core.ui.markdown
// ---------------------------------------------------------------------------

export function UiMarkdownWidget({ node }: { node: WidgetInstanceNode }) {
  const inputs = useWidgetBinding(node.id, node.inputBindings, node.config);
  const content = String(inputs.content ?? node.config?.content ?? "");
  const variant = String(inputs.variant ?? node.config?.variant ?? "card");
  const lines = content.split(/\r?\n/);

  const variantClass =
    variant === "info"
      ? "border-sky-500/30 bg-sky-500/8 text-foreground"
      : variant === "warn"
        ? "border-amber-500/30 bg-amber-500/8 text-foreground"
        : variant === "success"
          ? "border-emerald-500/30 bg-emerald-500/8 text-foreground"
          : "border-line/80 bg-card text-card-foreground";

  const Icon = variant === "warn" ? AlertTriangle : variant === "success" ? CheckCircle2 : Info;

  return (
    <div
      data-testid={`widget-${node.id}`}
      className={`flex flex-col gap-6 rounded-xl border p-14 shadow-xs ${variantClass}`}
    >
      {(node.title || variant !== "card") && (
        <div className="flex items-center gap-6 text-xs font-semibold">
          {variant !== "card" && <Icon className="size-14 shrink-0" />}
          <span>{node.title || (variant === "warn" ? "Notice" : "Info")}</span>
        </div>
      )}
      <div className="flex flex-col gap-4 text-xs leading-relaxed text-foreground/90">
        {lines.map((line, idx) => {
          if (line.startsWith("### ")) {
            return (
              <h4 key={idx} className="text-xs font-semibold text-foreground mt-2">
                {line.slice(4)}
              </h4>
            );
          }
          if (line.startsWith("## ")) {
            return (
              <h3 key={idx} className="text-sm font-semibold text-foreground mt-2">
                {line.slice(3)}
              </h3>
            );
          }
          if (line.startsWith("# ")) {
            return (
              <h2 key={idx} className="text-base font-bold text-foreground">
                {line.slice(2)}
              </h2>
            );
          }
          if (line.startsWith("- ")) {
            return (
              <div key={idx} className="flex items-start gap-6 pl-4">
                <span className="text-primary">•</span>
                <span>{line.slice(2)}</span>
              </div>
            );
          }
          return line.trim() ? <p key={idx}>{line}</p> : <div key={idx} className="h-4" />;
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// core.ui.json-viewer
// ---------------------------------------------------------------------------

export function UiJsonViewerWidget({ node }: { node: WidgetInstanceNode }) {
  const inputs = useWidgetBinding(node.id, node.inputBindings, node.config);
  const data = inputs.data;
  const defaultDepth = Number(node.config?.defaultExpandedDepth ?? 2);

  return (
    <div
      data-testid={`widget-${node.id}`}
      className="flex flex-col gap-8 rounded-xl border border-line/80 bg-card text-card-foreground shadow-xs p-14"
    >
      <div className="flex items-center justify-between">
        <span className="font-semibold text-sm">{node.title || "JSON Inspector"}</span>
        <span className="text-[11px] font-mono text-muted-foreground">
          {data === undefined
            ? "empty"
            : Array.isArray(data)
              ? `array(${data.length})`
              : typeof data}
        </span>
      </div>
      {data === undefined ? (
        <p className="text-[11px] text-muted-foreground">
          Bind an action result (<code className="font-mono">$state.result</code>) to{" "}
          <code className="font-mono">data</code> in the Wiring tab.
        </p>
      ) : (
        <div className="max-h-360 overflow-auto rounded-lg border border-line/60 bg-canvas p-8">
          {typeof window !== "undefined" ? (
            <JsonTreeViewer data={data} defaultExpandedDepth={defaultDepth} />
          ) : (
            <pre className="text-[11px] font-mono">{JSON.stringify(data, null, 2)}</pre>
          )}
        </div>
      )}
    </div>
  );
}
