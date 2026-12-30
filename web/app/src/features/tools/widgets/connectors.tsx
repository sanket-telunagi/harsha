/**
 * Connector widgets: run the tool's own backend actions and show their results
 * without writing React. Wire them with input/output bindings, e.g. an action
 * button's `onResult` to `$state.pods` and a data table's `rows` to `$state.pods`.
 */

import { AlertCircle, Check, Copy, Loader2, Pause, Play, Search } from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { type ActionSpec, executeCustomTool, type JsonSchema } from "../api";
import type { WidgetInstanceNode } from "../ast";
import { useCurrentTool } from "../engine/current-tool";
import { MicroSandbox } from "../engine/micro-sandbox";
import { useEmitOutput, useWidgetBinding } from "../engine/state";

interface ConnectorProps {
  node: WidgetInstanceNode;
}

interface RunState {
  running: boolean;
  error: string | null;
  logs: string[];
  result: unknown;
  ran: boolean;
}

const IDLE: RunState = { running: false, error: null, logs: [], result: undefined, ran: false };

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Run parameters from the `parameters` input plus any `parameters.<name>` bindings. */
export function boundParameters(inputs: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...asObject(inputs.parameters) };
  for (const [key, value] of Object.entries(inputs)) {
    if (key.startsWith("parameters.") && value !== undefined) {
      out[key.slice("parameters.".length)] = value;
    }
  }
  return out;
}

/** Runs one action of the current tool and emits onResult / onError / onLogs. */
function useRunAction(node: WidgetInstanceNode) {
  const tool = useCurrentTool();
  const emit = useEmitOutput(node.outputBindings);
  const [state, setState] = useState<RunState>(IDLE);

  const run = useCallback(
    async (action: string, parameters: Record<string, unknown>) => {
      if (!tool) return;
      setState((s) => ({ ...s, running: true, error: null }));
      try {
        const res = await executeCustomTool(tool.toolId, action, parameters);
        const logs = res.logs ?? [];
        if (res.success) {
          setState({ running: false, error: null, logs, result: res.result, ran: true });
          emit("onResult", res.result);
        } else {
          const error = res.error ?? "The action failed.";
          setState({ running: false, error, logs, result: undefined, ran: true });
          emit("onError", error);
        }
        emit("onLogs", logs);
      } catch (err: any) {
        const error = err?.message ?? "The action could not be started.";
        setState({ running: false, error, logs: [], result: undefined, ran: true });
        emit("onError", error);
      }
    },
    [tool, emit],
  );

  return { tool, state, run };
}

function NotSavedNotice() {
  return (
    <p className="text-[11px] text-muted-foreground">
      Save the tool to run its actions from this widget.
    </p>
  );
}

function Card({
  node,
  title,
  badge,
  children,
}: {
  node: WidgetInstanceNode;
  title: string;
  badge?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div
      data-testid={`widget-${node.id}`}
      className="flex flex-col gap-10 border border-line/80 rounded-xl bg-card text-card-foreground shadow-xs p-14"
    >
      <div className="flex items-center justify-between gap-8">
        <span className="font-semibold text-sm text-foreground">{node.title || title}</span>
        {badge}
      </div>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Action form: fields generated from the action's input schema
// ---------------------------------------------------------------------------

function fieldDefault(schema: JsonSchema): unknown {
  if (schema.default !== undefined) return schema.default;
  if (schema.type === "boolean") return false;
  return "";
}

function coerce(schema: JsonSchema, raw: unknown): unknown {
  if (schema.type === "number" || schema.type === "integer") {
    if (raw === "" || raw === undefined) return undefined;
    const n = Number(raw);
    return Number.isNaN(n) ? raw : n;
  }
  if (schema.type === "object" || schema.type === "array") {
    if (typeof raw !== "string" || !raw.trim()) return undefined;
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }
  if (raw === "") return undefined;
  return raw;
}

export function ActionForm({
  schema,
  values,
  onChange,
}: {
  schema: JsonSchema | undefined;
  values: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
}) {
  const formId = useId();
  const properties = Object.entries(schema?.properties ?? {});
  if (properties.length === 0) return null;
  const required = new Set(schema?.required ?? []);
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-8">
      {properties.map(([key, prop]) => {
        const label = `${prop.title ?? key}${required.has(key) ? " *" : ""}`;
        const value = values[key] ?? fieldDefault(prop);
        const set = (v: unknown) => onChange({ ...values, [key]: v });
        const fieldId = `${formId}-${key}`;
        const inputClass =
          "h-32 px-10 text-xs rounded-control border border-line bg-canvas text-primary focus:outline-none focus:border-line-focus transition-colors";
        return (
          <label
            key={key}
            htmlFor={fieldId}
            className="flex flex-col gap-4 text-[11px] text-muted-foreground"
          >
            <span title={prop.description}>{label}</span>
            {prop.enum ? (
              <select
                id={fieldId}
                value={String(value)}
                onChange={(e) => set(e.target.value)}
                data-testid={`action-field-${key}`}
                className={inputClass}
              >
                {prop.enum.map((option) => (
                  <option key={String(option)} value={String(option)}>
                    {String(option)}
                  </option>
                ))}
              </select>
            ) : prop.type === "boolean" ? (
              <input
                id={fieldId}
                type="checkbox"
                checked={Boolean(value)}
                onChange={(e) => set(e.target.checked)}
                data-testid={`action-field-${key}`}
                className="size-14"
              />
            ) : (
              <input
                id={fieldId}
                type={prop.type === "number" || prop.type === "integer" ? "number" : "text"}
                value={typeof value === "string" || typeof value === "number" ? value : ""}
                placeholder={prop.description}
                onChange={(e) => set(e.target.value)}
                data-testid={`action-field-${key}`}
                className={inputClass}
              />
            )}
          </label>
        );
      })}
    </div>
  );
}

export function collectParameters(
  schema: JsonSchema | undefined,
  values: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, prop] of Object.entries(schema?.properties ?? {})) {
    const v = coerce(prop, values[key] ?? fieldDefault(prop));
    if (v !== undefined) out[key] = v;
  }
  return out;
}

function findSpec(specs: ActionSpec[], action: string): ActionSpec | undefined {
  return specs.find((s) => s.name === action);
}

// ---------------------------------------------------------------------------
// core.connector.action-button
// ---------------------------------------------------------------------------

export function ActionButtonWidget({ node }: ConnectorProps) {
  const inputs = useWidgetBinding(node.id, node.inputBindings, node.config);
  const { tool, state, run } = useRunAction(node);
  const action = String(node.config?.action ?? "run");
  const spec = tool ? findSpec(tool.actionSpecs, action) : undefined;
  const [formValues, setFormValues] = useState<Record<string, unknown>>({});
  const [copied, setCopied] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const autoRanRef = useRef<string | null>(null);
  const label = String(node.config?.label ?? spec?.title ?? `Run ${action}`);
  const missing = tool !== null && action !== "run" && !tool.actions.includes(action);
  const autoRun = Boolean(node.config?.autoRun) && !spec?.destructive;

  const executeRun = useCallback(() => {
    void run(action, {
      ...asObject(node.config?.parameters),
      ...collectParameters(spec?.inputSchema, formValues),
      ...boundParameters(inputs),
    });
  }, [spec, run, action, node.config?.parameters, formValues, inputs]);

  const onRun = useCallback(() => {
    if (spec?.destructive) {
      setConfirmOpen(true);
      return;
    }
    executeRun();
  }, [spec, executeRun]);

  useEffect(() => {
    if (!autoRun || !tool || missing) return;
    const key = `${tool.toolId}:${action}`;
    if (autoRanRef.current === key) return;
    autoRanRef.current = key;
    onRun();
  }, [autoRun, tool, missing, action, onRun]);

  const handleCopyResult = () => {
    if (state.result === undefined) return;
    void navigator.clipboard?.writeText(JSON.stringify(state.result, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <Card
      node={node}
      title={label}
      badge={
        <span className="text-[11px] font-mono px-6 py-1 rounded-full bg-subtle border border-line/70 text-muted-foreground">
          {action}
        </span>
      }
    >
      {spec?.description && <p className="text-[11px] text-muted-foreground">{spec.description}</p>}
      {!tool ? (
        <NotSavedNotice />
      ) : missing ? (
        <p className="text-[11px] text-destructive">
          The saved script has no action named "{action}".
        </p>
      ) : (
        <>
          <ActionForm schema={spec?.inputSchema} values={formValues} onChange={setFormValues} />
          <div className="flex items-center gap-8">
            <button
              type="button"
              onClick={onRun}
              disabled={state.running}
              data-testid={`action-button-${node.id}`}
              className="inline-flex items-center gap-6 h-32 px-14 rounded-control bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 disabled:opacity-60 transition"
            >
              {state.running ? (
                <Loader2 className="size-13 animate-spin" />
              ) : (
                <Play className="size-13 fill-current" />
              )}
              {label}
            </button>
            {state.ran && !state.error && !state.running && (
              <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                Done
              </span>
            )}
          </div>
        </>
      )}
      {state.error && (
        <div className="flex items-start gap-6 text-xs text-destructive p-8 rounded-md bg-destructive/10 border border-destructive/20 whitespace-pre-wrap font-mono">
          <AlertCircle className="size-13 shrink-0 mt-1" />
          {state.error}
        </div>
      )}
      {Boolean(node.config?.showResult ?? true) && state.result !== undefined && (
        <div className="relative">
          <button
            type="button"
            onClick={handleCopyResult}
            title="Copy JSON result"
            className="absolute right-6 top-6 inline-flex items-center gap-4 px-6 py-2 rounded border border-line bg-background text-[11px] text-muted-foreground hover:text-foreground transition"
          >
            {copied ? <Check className="size-10 text-emerald-500" /> : <Copy className="size-10" />}
            {copied ? "Copied" : "Copy"}
          </button>
          <pre className="p-10 pr-64 rounded-lg border border-line/60 font-mono text-[11px] overflow-auto bg-canvas max-h-220">
            {JSON.stringify(state.result, null, 2)}
          </pre>
        </div>
      )}
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={`Run "${label}"?`}
        description="This action changes data."
        confirmLabel="Run action"
        destructive
        onConfirm={executeRun}
      />
    </Card>
  );
}

// ---------------------------------------------------------------------------
// core.connector.data-table
// ---------------------------------------------------------------------------

/** Rows from an array, or from the first array found in an object (e.g. `{items: [...]}`). */
export function toRows(value: unknown, path?: string): Record<string, unknown>[] {
  let target: unknown = value;
  if (path) {
    for (const part of path.split(".")) target = asObject(target)[part];
  }
  if (!Array.isArray(target)) {
    target = Object.values(asObject(target)).find(Array.isArray) ?? [];
  }
  return (target as unknown[]).map((row) =>
    row && typeof row === "object" && !Array.isArray(row)
      ? (row as Record<string, unknown>)
      : { value: row },
  );
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

export function DataTableWidget({ node }: ConnectorProps) {
  const inputs = useWidgetBinding(node.id, node.inputBindings, node.config);
  const emit = useEmitOutput(node.outputBindings);
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  const rows = useMemo(
    () => toRows(inputs.rows, node.config?.path as string | undefined),
    [inputs.rows, node.config?.path],
  );
  const columns = useMemo(() => {
    const configured = node.config?.columns;
    if (Array.isArray(configured) && configured.length > 0) return configured.map(String);
    const keys: string[] = [];
    for (const row of rows.slice(0, 50)) {
      for (const key of Object.keys(row)) if (!keys.includes(key)) keys.push(key);
    }
    return keys;
  }, [rows, node.config?.columns]);
  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) => columns.some((c) => cellText(row[c]).toLowerCase().includes(q)));
  }, [rows, columns, filter]);

  return (
    <Card node={node} title="Data Table">
      <div className="flex items-center gap-8">
        <div className="relative flex-1">
          <Search className="size-12 absolute left-8 top-8 text-muted-foreground" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter rows"
            data-testid={`data-table-filter-${node.id}`}
            className="w-full h-28 pl-26 pr-8 text-xs rounded border border-input bg-background focus:outline-none"
          />
        </div>
        <span className="text-[11px] text-muted-foreground font-mono">
          {visible.length}/{rows.length} rows
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="text-[11px] text-muted-foreground">No rows yet.</p>
      ) : (
        <div className="overflow-auto max-h-360 border border-border/60 rounded">
          <table className="w-full text-[11px] font-mono" data-testid={`data-table-${node.id}`}>
            <thead className="bg-muted/40 sticky top-0">
              <tr>
                {columns.map((c) => (
                  <th key={c} className="text-left px-8 py-5 font-semibold text-foreground">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((row, idx) => (
                <tr
                  key={idx}
                  onClick={() => {
                    setSelected(idx);
                    emit("onSelectRow", row);
                  }}
                  className={`border-t border-border/40 cursor-pointer hover:bg-muted/30 ${
                    selected === idx ? "bg-primary/10" : ""
                  }`}
                >
                  {columns.map((c) => (
                    <td
                      key={c}
                      className="px-8 py-4 align-top max-w-320 truncate"
                      title={cellText(row[c])}
                    >
                      {cellText(row[c])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// core.connector.html-sandbox: author HTML/JS in an isolated iframe
// ---------------------------------------------------------------------------

export function HtmlSandboxWidget({ node }: ConnectorProps) {
  const inputs = useWidgetBinding(node.id, node.inputBindings, node.config);
  const emit = useEmitOutput(node.outputBindings);
  const tool = useCurrentTool();
  const onMessage = useCallback((payload: unknown) => emit("onMessage", payload), [emit]);
  return (
    <Card node={node} title="Custom UI">
      <MicroSandbox
        html={String(node.config?.html ?? "")}
        toolId={tool?.toolId ?? null}
        allowedActions={tool?.actions ?? []}
        data={inputs.data}
        height={Number(node.config?.height ?? 320)}
        onMessage={onMessage}
        testId={`html-sandbox-${node.id}`}
      />
    </Card>
  );
}

// ---------------------------------------------------------------------------
// core.connector.stream-view: text/log output, optionally polling an action
// ---------------------------------------------------------------------------

export function toLines(value: unknown): string[] {
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) return value.map(cellText);
  if (typeof value === "string") return value.split(/\r?\n/);
  const obj = asObject(value);
  for (const key of ["lines", "logs", "text", "messages"]) {
    if (key in obj) return toLines(obj[key]);
  }
  return JSON.stringify(value, null, 2).split("\n");
}

export function StreamViewWidget({ node }: ConnectorProps) {
  const inputs = useWidgetBinding(node.id, node.inputBindings, node.config);
  const { tool, state, run } = useRunAction(node);
  const action = node.config?.action ? String(node.config.action) : "";
  const intervalSeconds = Math.max(2, Number(node.config?.intervalSeconds ?? 5));
  const maxLines = Math.max(50, Number(node.config?.maxLines ?? 2000));
  const [paused, setPaused] = useState(!node.config?.autoStart);
  const [filter, setFilter] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);

  const polling = Boolean(action && tool && !paused);
  const runRef = useRef(run);
  runRef.current = run;
  const parametersRef = useRef<Record<string, unknown>>({});
  parametersRef.current = { ...asObject(node.config?.parameters), ...boundParameters(inputs) };

  useEffect(() => {
    if (!polling) return;
    void runRef.current(action, parametersRef.current);
    const timer = setInterval(
      () => void runRef.current(action, parametersRef.current),
      intervalSeconds * 1000,
    );
    return () => clearInterval(timer);
  }, [polling, action, intervalSeconds]);

  const lines = useMemo(() => {
    const source = action ? state.result : inputs.text;
    const all = toLines(source).slice(-maxLines);
    const q = filter.trim().toLowerCase();
    return q ? all.filter((l) => l.toLowerCase().includes(q)) : all;
  }, [action, state.result, inputs.text, filter, maxLines]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);

  return (
    <Card node={node} title="Stream View">
      <div className="flex items-center gap-8">
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter lines"
          data-testid={`stream-filter-${node.id}`}
          className="flex-1 h-28 px-8 text-xs rounded border border-input bg-background focus:outline-none"
        />
        {action && tool && (
          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            data-testid={`stream-toggle-${node.id}`}
            className="inline-flex items-center gap-4 h-28 px-10 rounded border border-border text-xs"
          >
            {paused ? <Play className="size-12" /> : <Pause className="size-12" />}
            {paused ? `Poll every ${intervalSeconds}s` : "Pause"}
          </button>
        )}
      </div>
      {action && !tool && <NotSavedNotice />}
      {state.error && <p className="text-[11px] text-destructive font-mono">{state.error}</p>}
      <div
        ref={scrollRef}
        data-testid={`stream-lines-${node.id}`}
        className="font-mono text-[11px] p-8 rounded bg-muted/40 h-240 overflow-y-auto whitespace-pre-wrap"
      >
        {lines.length === 0 ? (
          <span className="text-muted-foreground">Nothing to show yet.</span>
        ) : (
          lines.map((line, idx) => <div key={idx}>{line}</div>)
        )}
      </div>
    </Card>
  );
}
