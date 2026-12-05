import { useNavigate } from "@tanstack/react-router";
import { Check, Copy, Download, Gauge } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Environment, OperationScripts } from "./api";
import { ErrorText, primaryButton, StudioDialog, secondaryButton } from "./dialog";
import type { OpenApiObject, OperationRef } from "./documents";
import { DEFAULT_K6_OPTIONS, generateK6Script, type K6Options, validateK6Options } from "./k6";

export interface K6DialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  document: OpenApiObject | null;
  title: string;
  operations: OperationRef[];
  environment: Environment | null;
  scripts?: Record<string, OperationScripts>;
}

const NUMBER_FIELDS: {
  key: "vus" | "p95Ms" | "maxErrorRate" | "thinkTimeSeconds";
  label: string;
  step: string;
}[] = [
  { key: "vus", label: "Virtual users", step: "1" },
  { key: "p95Ms", label: "p95 threshold (ms)", step: "50" },
  { key: "maxErrorRate", label: "Max error rate (0–1)", step: "0.01" },
  { key: "thinkTimeSeconds", label: "Think time (s)", step: "0.5" },
];

const DURATION_FIELDS: { key: "rampUp" | "duration" | "rampDown"; label: string }[] = [
  { key: "rampUp", label: "Ramp-up" },
  { key: "duration", label: "Steady state" },
  { key: "rampDown", label: "Ramp-down" },
];

function fileName(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `${slug || "api"}-load-test.js`;
}

export function K6Dialog({
  isOpen,
  onOpenChange,
  document,
  title,
  operations,
  environment,
  scripts,
}: K6DialogProps) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [options, setOptions] = useState<K6Options>(DEFAULT_K6_OPTIONS);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setSelected(new Set(operations.filter((op) => op.method === "get").map((op) => op.key)));
    setCopied(false);
  }, [isOpen, operations]);

  const problem = validateK6Options(options);
  const chosen = useMemo(
    () => operations.filter((op) => selected.has(op.key)),
    [operations, selected],
  );
  const script = useMemo(
    () =>
      document && !problem && chosen.length > 0
        ? generateK6Script(document, chosen, environment, options, scripts)
        : null,
    [document, problem, chosen, environment, options, scripts],
  );

  const copy = async () => {
    if (!script) return;
    await navigator.clipboard.writeText(script.code);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  const download = () => {
    if (!script) return;
    const url = URL.createObjectURL(new Blob([script.code], { type: "text/javascript" }));
    const link = window.document.createElement("a");
    link.href = url;
    link.download = fileName(title);
    link.click();
    URL.revokeObjectURL(url);
  };

  const navigate = useNavigate();

  const pushToLoadTesting = () => {
    if (!script) return;
    try {
      sessionStorage.setItem("loadtest_draft_script", script.code);
      sessionStorage.setItem("loadtest_draft_name", title ? `${title} Load Test` : "API Load Test");
      onOpenChange(false);
      void navigate({ to: "/load-testing" });
    } catch {
      // Ignore
    }
  };

  const toggle = (key: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <StudioDialog
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      title="Export k6 load test"
      description="Generates a k6 script from this API description. Variables and secrets are read from -e flags when the test runs; nothing secret is written into the file."
      widthClass="max-w-4xl"
    >
      {(close) => (
        <div className="flex min-h-0 min-w-0 flex-col gap-12">
          <div className="grid min-h-0 min-w-0 grid-cols-1 md:grid-cols-[290px_1fr] gap-14">
            <div className="flex min-h-0 min-w-0 flex-col gap-10">
              <fieldset className="min-h-0">
                <legend className="mb-4 flex w-full items-center justify-between text-label text-primary">
                  <span>Requests ({chosen.length})</span>
                  <span className="flex gap-8 text-caption">
                    <button
                      type="button"
                      className="text-secondary hover:text-primary transition-colors"
                      onClick={() => setSelected(new Set(operations.map((op) => op.key)))}
                    >
                      All
                    </button>
                    <button
                      type="button"
                      className="text-secondary hover:text-primary transition-colors"
                      onClick={() => setSelected(new Set())}
                    >
                      None
                    </button>
                  </span>
                </legend>
                <div className="max-h-160 md:max-h-200 overflow-y-auto rounded-control border border-line bg-field/30">
                  {operations.map((op) => (
                    <label
                      key={op.key}
                      className="flex cursor-pointer items-center gap-8 border-b border-line px-8 py-5 last:border-b-0 hover:bg-subtle transition-colors"
                    >
                      <input
                        type="checkbox"
                        checked={selected.has(op.key)}
                        onChange={() => toggle(op.key)}
                        className="size-14 shrink-0 rounded"
                      />
                      <span className="w-48 shrink-0 font-mono text-[11px] font-semibold uppercase text-secondary">
                        {op.method}
                      </span>
                      <span
                        className="min-w-0 truncate font-mono text-caption text-primary"
                        title={op.summary || op.path}
                      >
                        {op.path}
                      </span>
                    </label>
                  ))}
                  {operations.length === 0 && (
                    <p className="p-12 text-caption text-secondary">
                      This document has no operations.
                    </p>
                  )}
                </div>
              </fieldset>

              <div className="grid grid-cols-2 gap-6">
                {NUMBER_FIELDS.map((field) => (
                  <label key={field.key} className="text-[11px] text-secondary">
                    {field.label}
                    <input
                      type="number"
                      step={field.step}
                      min="0"
                      value={options[field.key]}
                      onChange={(event) =>
                        setOptions((current) => ({
                          ...current,
                          [field.key]: Number(event.target.value),
                        }))
                      }
                      className="mt-2 h-30 w-full rounded-input border border-line bg-field px-8 text-caption text-primary outline-none focus:border-line-focus"
                    />
                  </label>
                ))}
                {DURATION_FIELDS.map((field) => (
                  <label key={field.key} className="text-[11px] text-secondary">
                    {field.label}
                    <input
                      value={options[field.key]}
                      onChange={(event) =>
                        setOptions((current) => ({
                          ...current,
                          [field.key]: event.target.value.trim(),
                        }))
                      }
                      className="mt-2 h-30 w-full rounded-input border border-line bg-field px-8 font-mono text-caption text-primary outline-none focus:border-line-focus"
                    />
                  </label>
                ))}
              </div>
              {problem && <ErrorText>{problem}</ErrorText>}
            </div>

            <div className="flex min-h-0 min-w-0 flex-col gap-6">
              {script && script.requiredVariables.length > 0 && (
                <div className="rounded-control border border-line bg-subtle/30 px-8 py-6 text-caption text-secondary">
                  <span className="font-medium text-primary">CLI Flags: </span>
                  <span className="font-mono text-[11px] text-primary break-all">
                    {script.requiredVariables.map((name) => `-e ${name}=…`).join(" ")}
                  </span>
                </div>
              )}
              <textarea
                readOnly
                aria-label="Generated k6 script"
                spellCheck={false}
                value={
                  script?.code ?? (chosen.length === 0 ? "// Select at least one request." : "")
                }
                className="min-h-[220px] max-h-[46vh] flex-1 w-full resize-none rounded-input border border-line bg-subtle/40 p-10 font-mono text-caption text-primary outline-none focus:border-line-focus"
              />
            </div>
          </div>

          <div className="flex shrink-0 justify-end gap-8 pt-4 border-t border-line">
            <button type="button" onClick={close} className={secondaryButton}>
              Close
            </button>
            <button
              type="button"
              disabled={!script}
              onClick={() => void copy()}
              className={secondaryButton}
            >
              {copied ? (
                <Check aria-hidden="true" className="size-14 text-emerald-500" />
              ) : (
                <Copy aria-hidden="true" className="size-14" />
              )}
              {copied ? "Copied" : "Copy"}
            </button>
            <button type="button" disabled={!script} onClick={download} className={secondaryButton}>
              <Download aria-hidden="true" className="size-14" />
              Download
            </button>
            <button
              type="button"
              disabled={!script}
              onClick={pushToLoadTesting}
              className={primaryButton}
              title="Push this k6 script directly into the Load Testing Studio"
            >
              <Gauge aria-hidden="true" className="size-14" />
              Push to Load Testing
            </button>
          </div>
        </div>
      )}
    </StudioDialog>
  );
}
