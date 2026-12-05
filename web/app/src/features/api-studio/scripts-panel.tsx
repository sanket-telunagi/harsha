import { CircleCheck, CircleSlash, CircleX, Trash2 } from "lucide-react";
import { useState } from "react";
import { formatDuration } from "../../lib/format";
import type { OperationScripts } from "./api";
import { quietButton } from "./dialog";
import type { OperationRef } from "./documents";
import { ScriptEditor } from "./script-editor";
import type { ScriptRun } from "./scripts/plugin";
import { SCRIPT_TIMEOUT_MS } from "./scripts/run";

type Phase = "preRequest" | "postResponse";

const SNIPPETS: Record<Phase, { label: string; code: string }[]> = {
  preRequest: [
    {
      label: "Set a header from a variable",
      code: 'pm.request.headers.set("Authorization", "Bearer " + pm.environment.get("token"));',
    },
    {
      label: "Add a query parameter",
      code: 'pm.request.url.query.upsert({ key: "page", value: "1" });',
    },
    {
      label: "Set a timestamp variable",
      code: 'pm.environment.set("now", new Date().toISOString());',
    },
  ],
  postResponse: [
    {
      label: "Test status is 200",
      code: 'pm.test("Status is 200", () => {\n  pm.response.to.have.status(200);\n});',
    },
    {
      label: "Test a JSON field",
      code: 'pm.test("Has an id", () => {\n  pm.expect(pm.response.json()).to.have.property("id");\n});',
    },
    {
      label: "Save a token from the response",
      code: 'pm.environment.set("token", pm.response.json().access_token);',
    },
    {
      label: "Test response time",
      code: 'pm.test("Responds within 500 ms", () => {\n  pm.expect(pm.response.responseTime).to.be.below(500);\n});',
    },
  ],
};

const EMPTY: OperationScripts = { preRequest: "", postResponse: "" };

export interface ScriptsPanelProps {
  operations: OperationRef[];
  scripts: Record<string, OperationScripts>;
  selectedKey: string | null;
  onSelect: (key: string) => void;
  onChange: (key: string, scripts: OperationScripts) => void;
  readOnly: boolean;
  runs: ScriptRun[];
  onClearRuns: () => void;
}

export function ScriptsPanel({
  operations,
  scripts,
  selectedKey,
  onSelect,
  onChange,
  readOnly,
  runs,
  onClearRuns,
}: ScriptsPanelProps) {
  const [tab, setTab] = useState<"edit" | "results">("edit");
  const [phase, setPhase] = useState<Phase>("preRequest");
  const key = selectedKey ?? operations[0]?.key ?? null;
  const current = (key && scripts[key]) || EMPTY;
  const failures = runs.filter((run) => !run.output.ok).length;

  const update = (code: string) => {
    if (!key) return;
    onChange(key, { ...current, [phase]: code });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        role="tablist"
        aria-label="Scripts"
        className="flex shrink-0 items-center gap-4 border-b border-line px-8 py-6"
      >
        {(["edit", "results"] as const).map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`h-28 rounded-control px-8 text-label focus-visible:outline-2 focus-visible:outline-line-focus ${tab === id ? "bg-subtle text-primary" : "text-secondary hover:text-primary"}`}
          >
            {id === "edit" ? "Scripts" : `Results${runs.length ? ` (${runs.length})` : ""}`}
            {id === "results" && failures > 0 && (
              <span className="ml-4 text-error">{failures} failed</span>
            )}
          </button>
        ))}
      </div>

      {tab === "edit" ? (
        <div className="flex min-h-0 flex-1 flex-col gap-8 p-8">
          {operations.length === 0 ? (
            <p className="p-8 text-caption text-secondary">This document has no operations.</p>
          ) : (
            <>
              <label className="text-caption text-secondary">
                Request
                <select
                  value={key ?? ""}
                  onChange={(event) => onSelect(event.target.value)}
                  className="mt-4 h-32 w-full rounded-input border border-line bg-field px-8 font-mono text-caption text-primary"
                >
                  {operations.map((op) => (
                    <option key={op.key} value={op.key}>
                      {`${op.method.toUpperCase()} ${op.path}${scripts[op.key]?.preRequest || scripts[op.key]?.postResponse ? "  •" : ""}`}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex items-center gap-4">
                {(["preRequest", "postResponse"] as const).map((id) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={phase === id}
                    onClick={() => setPhase(id)}
                    className={`h-28 rounded-control px-8 text-label focus-visible:outline-2 focus-visible:outline-line-focus ${phase === id ? "bg-subtle text-primary" : "text-secondary hover:text-primary"}`}
                  >
                    {id === "preRequest" ? "Pre-request" : "Post-response"}
                    {current[id].trim() ? " •" : ""}
                  </button>
                ))}
                {!readOnly && (
                  <select
                    aria-label="Insert snippet"
                    value=""
                    onChange={(event) => {
                      const snippet = SNIPPETS[phase][Number(event.target.value)];
                      if (snippet)
                        update(
                          current[phase]
                            ? `${current[phase].trimEnd()}\n\n${snippet.code}\n`
                            : `${snippet.code}\n`,
                        );
                    }}
                    className="ml-auto h-28 max-w-160 rounded-input border border-line bg-field px-6 text-caption text-secondary"
                  >
                    <option value="">Insert snippet…</option>
                    {SNIPPETS[phase].map((snippet, index) => (
                      <option key={snippet.label} value={index}>
                        {snippet.label}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <div className="min-h-0 flex-1">
                <ScriptEditor
                  key={`${key}:${phase}`}
                  value={current[phase]}
                  onChange={update}
                  readOnly={readOnly}
                  ariaLabel={`${phase === "preRequest" ? "Pre-request" : "Post-response"} script`}
                />
              </div>
              <p className="text-caption text-secondary">
                Postman-compatible <span className="font-mono">pm</span> API. Runs in an isolated
                worker with no network, storage or page access, and stops after{" "}
                {SCRIPT_TIMEOUT_MS / 1000} s.
              </p>
            </>
          )}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 justify-end px-8 py-4">
            <button
              type="button"
              disabled={runs.length === 0}
              onClick={onClearRuns}
              className={quietButton}
            >
              <Trash2 aria-hidden="true" className="size-14" />
              Clear
            </button>
          </div>
          <ol className="min-h-0 flex-1 overflow-y-auto" aria-live="polite">
            {runs.length === 0 && (
              <li className="p-12 text-caption text-secondary">
                Send a request that has scripts to see results here.
              </li>
            )}
            {runs.map((run) => (
              <li key={run.id} className="border-b border-line px-12 py-8">
                <div className="flex items-center gap-8">
                  {run.output.ok ? (
                    <CircleCheck aria-label="Passed" className="size-14 shrink-0 text-primary" />
                  ) : (
                    <CircleX aria-label="Failed" className="size-14 shrink-0 text-error" />
                  )}
                  <span className="min-w-0 flex-1 truncate font-mono text-caption text-primary">
                    {run.operation}
                  </span>
                  <span className="shrink-0 text-caption text-secondary">
                    {run.phase === "pre-request" ? "pre-request" : "post-response"} ·{" "}
                    {formatDuration(run.output.durationMs)}
                  </span>
                </div>
                {run.output.error && (
                  <p className="mt-4 whitespace-pre-wrap break-words font-mono text-caption text-error">
                    {run.output.error}
                  </p>
                )}
                {run.output.tests.length > 0 && (
                  <ul className="mt-6 flex flex-col gap-2">
                    {run.output.tests.map((test, index) => (
                      <li
                        key={`${test.name}:${index}`}
                        className="flex items-start gap-6 text-caption"
                      >
                        {test.skipped ? (
                          <CircleSlash
                            aria-label="Skipped"
                            className="mt-1 size-12 shrink-0 text-secondary"
                          />
                        ) : test.passed ? (
                          <CircleCheck
                            aria-label="Passed"
                            className="mt-1 size-12 shrink-0 text-primary"
                          />
                        ) : (
                          <CircleX
                            aria-label="Failed"
                            className="mt-1 size-12 shrink-0 text-error"
                          />
                        )}
                        <span className="min-w-0">
                          <span className="text-primary">{test.name}</span>
                          {test.error && (
                            <span className="block break-words font-mono text-error">
                              {test.error}
                            </span>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {run.output.logs.length > 0 && (
                  <pre className="mt-6 max-h-160 overflow-auto whitespace-pre-wrap break-words rounded-control bg-subtle/60 p-6 font-mono text-caption text-secondary">
                    {run.output.logs
                      .map(
                        (entry) =>
                          `${entry.level === "log" ? "" : `[${entry.level}] `}${entry.message}`,
                      )
                      .join("\n")}
                  </pre>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
