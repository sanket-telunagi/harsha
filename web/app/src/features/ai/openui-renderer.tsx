/**
 * openui-renderer.tsx
 * React Renderer for OpenUI Lang programs in Tester.
 * Adheres strictly to the authentic OpenUI design specification and color scheme.
 */

import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Info,
  Loader2,
  Sparkles,
  XCircle,
} from "lucide-react";
import React, { useState } from "react";
import { cn } from "@/lib/utils";
import type { UiHandlers } from "./generative-ui";
import {
  type OpenUIAction,
  type OpenUIComponentNode,
  parseOpenUILang,
  resolveOpenUIAst,
} from "./openui-lang";

export type OpenUIRendererProps = {
  ui: string;
  mode?: "present" | "prompt";
  handlers: UiHandlers;
  className?: string;
};

export function OpenUIRenderer({ ui, mode = "present", handlers, className }: OpenUIRendererProps) {
  const ast = React.useMemo(() => parseOpenUILang(ui), [ui]);
  const root = React.useMemo(() => resolveOpenUIAst(ast), [ast]);

  if (!root) {
    return (
      <div
        className={cn(
          "openui-root flex items-center gap-8 rounded-xl border border-[var(--openui-border)] bg-[var(--openui-subtle)] p-12 text-xs text-[var(--openui-text-muted)]",
          className,
        )}
      >
        <Loader2 className="size-14 animate-spin text-[var(--openui-primary)]" />
        <span>Streaming OpenUI layout…</span>
      </div>
    );
  }

  return (
    <div className={cn("openui-root openui-container space-y-12 text-xs", className)}>
      {renderNode(root, handlers, mode, "root")}
    </div>
  );
}

function renderNode(
  node: unknown,
  handlers: UiHandlers,
  mode: "present" | "prompt",
  key: string,
): React.ReactNode {
  if (node === null || node === undefined) return null;

  if (typeof node === "string" || typeof node === "number" || typeof node === "boolean") {
    return <span key={key}>{String(node)}</span>;
  }

  if (Array.isArray(node)) {
    return (
      <div key={key} className="space-y-8">
        {node.map((item, idx) => renderNode(item, handlers, mode, `${key}-${idx}`))}
      </div>
    );
  }

  if (typeof node !== "object") return null;

  const comp = node as OpenUIComponentNode;
  if (comp.type !== "component") return null;

  switch (comp.component) {
    case "Card": {
      const children = comp.args[0];
      return (
        <div key={key} className="openui-card">
          <div className="p-14 space-y-12">
            {renderNode(children, handlers, mode, `${key}-body`)}
          </div>
        </div>
      );
    }

    case "CardHeader": {
      const title = String(comp.args[0] || "");
      const description = comp.args[1] ? String(comp.args[1]) : undefined;
      return (
        <div key={key} className="openui-header -mx-14 -mt-14 mb-12">
          <div className="flex items-center justify-between gap-8">
            <h4 className="text-[13px] font-semibold text-[var(--openui-text)] flex items-center gap-6">
              {title}
            </h4>
            <Sparkles className="size-13 text-[var(--openui-primary)] opacity-70" />
          </div>
          {description && (
            <p className="text-[11px] text-[var(--openui-text-muted)] mt-2">{description}</p>
          )}
        </div>
      );
    }

    case "DataTable":
    case "Table": {
      const columns = (Array.isArray(comp.args[0]) ? comp.args[0] : []).map(String);
      const rows = Array.isArray(comp.args[1]) ? (comp.args[1] as unknown[][]) : [];
      const maxHeight = typeof comp.args[2] === "number" ? comp.args[2] : 320;

      return (
        <div key={key} style={{ maxHeight }} className="openui-table-container">
          <table className="openui-table">
            <thead>
              <tr>
                {columns.map((col, idx) => (
                  <th key={idx}>{col}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {(Array.isArray(row) ? row : [row]).map((cell, cIdx) => (
                    <td key={cIdx} className="font-mono text-[11px]">
                      {renderTableCell(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }

    case "Stats": {
      const items = comp.args[0];
      return (
        <div key={key} className="grid grid-cols-2 sm:grid-cols-3 gap-8">
          {Array.isArray(items)
            ? items.map((item, idx) => renderNode(item, handlers, mode, `${key}-${idx}`))
            : renderNode(items, handlers, mode, `${key}-stat`)}
        </div>
      );
    }

    case "Stat":
    case "StatItem": {
      const label = String(comp.args[0] || "");
      const value = comp.args[1] !== undefined ? String(comp.args[1]) : "";
      const tone = comp.args[2] ? String(comp.args[2]).toLowerCase() : "normal";
      const hint = comp.args[3] ? String(comp.args[3]) : undefined;

      const toneClass =
        tone === "error" || tone === "critical"
          ? "text-[var(--openui-error)]"
          : tone === "warning" || tone === "amber"
            ? "text-[var(--openui-warning)]"
            : tone === "good" || tone === "success" || tone === "healthy"
              ? "text-[var(--openui-good)]"
              : "text-[var(--openui-text)]";

      const dotClass =
        tone === "error" || tone === "critical"
          ? "bg-[var(--openui-error)]"
          : tone === "warning" || tone === "amber"
            ? "bg-[var(--openui-warning)]"
            : tone === "good" || tone === "success" || tone === "healthy"
              ? "bg-[var(--openui-good)]"
              : "bg-[var(--openui-primary)]";

      return (
        <div key={key} className="openui-stat-card">
          <div className="flex items-center justify-between gap-4">
            <span className="text-[11px] font-medium text-[var(--openui-text-muted)] truncate">
              {label}
            </span>
            <span className={cn("size-6 rounded-full shrink-0", dotClass)} />
          </div>
          <div className={cn("text-xl font-bold tracking-tight mt-4 font-mono", toneClass)}>
            {value}
          </div>
          {hint && (
            <div className="text-[11px] text-[var(--openui-text-muted)] mt-3 truncate">{hint}</div>
          )}
        </div>
      );
    }

    case "Callout":
    case "Alert": {
      const text = String(comp.args[0] || "");
      const tone = comp.args[1] ? String(comp.args[1]).toLowerCase() : "info";
      const title = comp.args[2] ? String(comp.args[2]) : undefined;

      const isError = tone === "error" || tone === "destructive";
      const isWarning = tone === "warning" || tone === "alert";
      const isSuccess = tone === "success" || tone === "good" || tone === "healthy";

      const calloutClass = isError
        ? "openui-callout-error"
        : isWarning
          ? "openui-callout-warning"
          : isSuccess
            ? "openui-callout-success"
            : "openui-callout-info";

      const Icon = isError ? XCircle : isWarning ? AlertTriangle : isSuccess ? CheckCircle2 : Info;

      return (
        <div key={key} className={cn("openui-callout", calloutClass)}>
          <Icon className="size-15 shrink-0 mt-0.5" />
          <div className="space-y-2 flex-1">
            {title && <div className="font-semibold text-xs leading-none">{title}</div>}
            <div className="text-xs leading-relaxed">{text}</div>
          </div>
        </div>
      );
    }

    case "StatusBadge":
    case "Badge": {
      const label = String(comp.args[0] || "");
      const status = comp.args[1] ? String(comp.args[1]).toLowerCase() : "healthy";

      const badgeClass =
        status === "error" || status === "failed" || status === "critical"
          ? "openui-badge-error"
          : status === "warning" || status === "pending" || status === "degraded"
            ? "openui-badge-warning"
            : status === "info" || status === "inactive"
              ? "openui-badge-info"
              : "openui-badge-healthy";

      return (
        <span key={key} className={cn("openui-badge", badgeClass)}>
          <span className="openui-badge-dot" />
          {label}
        </span>
      );
    }

    case "Actions":
    case "Buttons": {
      const buttons = comp.args[0];
      return (
        <div key={key} className="flex flex-wrap items-center gap-8 pt-4">
          {Array.isArray(buttons)
            ? buttons.map((btn, idx) => renderNode(btn, handlers, mode, `${key}-${idx}`))
            : renderNode(buttons, handlers, mode, `${key}-btn`)}
        </div>
      );
    }

    case "ActionButton":
    case "Button": {
      const label = String(comp.args[0] || "");
      const action = comp.args[1] as OpenUIAction | undefined;
      const variant = (comp.args[2] ? String(comp.args[2]).toLowerCase() : "primary") as
        | "primary"
        | "secondary"
        | "destructive";

      const btnClass =
        variant === "destructive"
          ? "openui-btn-destructive"
          : variant === "secondary"
            ? "openui-btn-secondary"
            : "openui-btn-primary";

      const handleClick = () => {
        if (!action) return;
        if (action.name === "ToAssistant" && typeof action.payload === "string") {
          handlers.onPrompt(action.payload);
        } else if (action.name === "Navigate" && typeof action.payload === "string") {
          handlers.onNavigate(action.payload);
        }
      };

      return (
        <button
          key={key}
          type="button"
          className={cn(
            "inline-flex items-center gap-6 rounded-lg px-12 py-7 text-xs font-semibold cursor-pointer transition-[color,background-color,border-color,opacity,transform] active:scale-[0.98]",
            btnClass,
          )}
          onClick={handleClick}
        >
          <span>{label}</span>
          {action?.name === "Navigate" && <ChevronRight className="size-12 opacity-80" />}
        </button>
      );
    }

    case "Form": {
      const title = String(comp.args[0] || "Interactive Form");
      const fields = Array.isArray(comp.args[1]) ? comp.args[1] : [];
      const submitLabel = comp.args[2] ? String(comp.args[2]) : "Submit";
      const actionPrompt = comp.args[3] ? String(comp.args[3]) : "Submitted parameters: {params}";

      return (
        <OpenUIInteractiveForm
          key={key}
          title={title}
          fields={fields}
          submitLabel={submitLabel}
          actionPrompt={actionPrompt}
          handlers={handlers}
        />
      );
    }

    case "CodeBlock": {
      const code = String(comp.args[0] || "");
      const language = comp.args[1] ? String(comp.args[1]) : "text";
      return (
        <div
          key={key}
          className="rounded-xl border border-[var(--openui-border)] bg-[var(--openui-subtle)] p-12 font-mono text-xs"
        >
          <div className="text-[11px] text-[var(--openui-text-muted)] mb-6 font-semibold uppercase tracking-wider">
            {language}
          </div>
          <pre className="overflow-x-auto whitespace-pre-wrap leading-relaxed text-[var(--openui-text)]">
            {code}
          </pre>
        </div>
      );
    }

    default:
      return (
        <div key={key} className="text-xs text-[var(--openui-text-muted)]">
          [{comp.component}]
        </div>
      );
  }
}

/**
 * Helper to render cell values with intelligent OpenUI semantic badge detection.
 */
function renderTableCell(cell: unknown): React.ReactNode {
  if (cell === null || cell === undefined) return "—";
  const str = String(cell);
  const lower = str.toLowerCase();

  if (
    lower === "healthy" ||
    lower === "success" ||
    lower === "passed" ||
    lower === "online" ||
    lower === "connected" ||
    lower === "active" ||
    lower === "completed"
  ) {
    return (
      <span className="openui-badge openui-badge-healthy">
        <span className="openui-badge-dot" />
        {str}
      </span>
    );
  }

  if (
    lower === "warning" ||
    lower === "degraded" ||
    lower === "pending" ||
    lower === "running" ||
    lower === "in progress"
  ) {
    return (
      <span className="openui-badge openui-badge-warning">
        <span className="openui-badge-dot" />
        {str}
      </span>
    );
  }

  if (
    lower === "error" ||
    lower === "failed" ||
    lower === "critical" ||
    lower === "offline" ||
    lower === "stopped"
  ) {
    return (
      <span className="openui-badge openui-badge-error">
        <span className="openui-badge-dot" />
        {str}
      </span>
    );
  }

  return str;
}

/**
 * Interactive Form Component for prompt_openui HITL workflows.
 */
function OpenUIInteractiveForm({
  title,
  fields,
  submitLabel,
  actionPrompt,
  handlers,
}: {
  title: string;
  fields: unknown[];
  submitLabel: string;
  actionPrompt: string;
  handlers: UiHandlers;
}) {
  const [formData, setFormData] = useState<Record<string, string | boolean>>(() => {
    const init: Record<string, string | boolean> = {};
    for (const f of fields) {
      if (typeof f === "object" && f !== null && "type" in f && (f as any).type === "component") {
        const c = f as OpenUIComponentNode;
        const name = String(c.args[0] || "");
        if (c.component === "FormInput") {
          init[name] = c.args[3] ? String(c.args[3]) : "";
        } else if (c.component === "FormSelect") {
          const opts = Array.isArray(c.args[2]) ? c.args[2] : [];
          init[name] = c.args[3] ? String(c.args[3]) : String(opts[0] || "");
        } else if (c.component === "FormSwitch") {
          init[name] = Boolean(c.args[2]);
        }
      }
    }
    return init;
  });

  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    const jsonStr = JSON.stringify(formData);
    const promptToSend = actionPrompt.replace("{params}", jsonStr);
    handlers.onPrompt(promptToSend);
  };

  return (
    <div className="openui-card">
      <div className="openui-header">
        <h4 className="text-xs font-semibold text-[var(--openui-text)]">{title}</h4>
        <p className="text-[11px] text-[var(--openui-text-muted)] mt-1">
          Input your parameters and submit to resume the assistant.
        </p>
      </div>
      <div className="p-14">
        <form onSubmit={handleSubmit} className="space-y-12">
          {fields.map((f, idx) => {
            if (
              typeof f !== "object" ||
              f === null ||
              !("type" in f) ||
              (f as any).type !== "component"
            ) {
              return null;
            }
            const c = f as OpenUIComponentNode;
            const name = String(c.args[0] || "");
            const label = String(c.args[1] || name);

            if (c.component === "FormInput") {
              const placeholder = c.args[2] ? String(c.args[2]) : "";
              return (
                <div key={idx} className="space-y-3">
                  <label className="text-[11px] font-medium text-[var(--openui-text)] block">
                    {label}
                  </label>
                  <input
                    className="openui-input font-mono"
                    placeholder={placeholder}
                    value={String(formData[name] ?? "")}
                    disabled={submitted}
                    onChange={(e) => setFormData((prev) => ({ ...prev, [name]: e.target.value }))}
                  />
                </div>
              );
            }

            if (c.component === "FormSelect") {
              const options = Array.isArray(c.args[2]) ? (c.args[2] as unknown[]).map(String) : [];
              return (
                <div key={idx} className="space-y-3">
                  <label className="text-[11px] font-medium text-[var(--openui-text)] block">
                    {label}
                  </label>
                  <select
                    className="openui-select font-mono"
                    value={String(formData[name] ?? "")}
                    disabled={submitted}
                    onChange={(e) => setFormData((prev) => ({ ...prev, [name]: e.target.value }))}
                  >
                    {options.map((opt, oIdx) => (
                      <option key={oIdx} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>
              );
            }

            if (c.component === "FormSwitch") {
              const checked = Boolean(formData[name]);
              return (
                <div key={idx} className="flex items-center justify-between pt-2">
                  <label className="text-[11px] font-medium text-[var(--openui-text)]">
                    {label}
                  </label>
                  <input
                    type="checkbox"
                    className="size-16 rounded border-[var(--openui-border)] accent-[var(--openui-primary)] cursor-pointer"
                    checked={checked}
                    disabled={submitted}
                    onChange={(e) => setFormData((prev) => ({ ...prev, [name]: e.target.checked }))}
                  />
                </div>
              );
            }

            return null;
          })}

          <div className="pt-4 flex justify-end">
            <button
              type="submit"
              disabled={submitted}
              className={cn(
                "openui-btn-primary rounded-lg px-14 py-7 text-xs font-semibold cursor-pointer transition-[color,background-color,border-color,opacity,transform]",
                submitted && "opacity-60 cursor-not-allowed",
              )}
            >
              {submitted ? "Submitted" : submitLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
