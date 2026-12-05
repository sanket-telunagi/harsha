import Editor from "@monaco-editor/react";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Cpu,
  Play,
  RefreshCw,
  Terminal,
  Trash2,
} from "lucide-react";
import React, { useEffect, useState } from "react";
import type { BackendScriptConfig, ExecutionTarget, ScriptScope } from "../api";
import { type ExecuteCustomToolResponse, executeCustomTool, fetchScriptScopes } from "../api";
import { runClientPython } from "../engine/pyodide-worker";
import { ActionSpecsEditor } from "./action-specs-editor";

export interface ScriptEditorProps {
  toolId: string;
  scriptConfig: BackendScriptConfig | null | undefined;
  /** Actions of the last saved script; Test Run executes the saved script. */
  savedActions?: string[];
  onChange: (config: BackendScriptConfig) => void;
  /** Optional save callback so Test Run can persist unsaved edits first. */
  onSave?: () => Promise<void>;
}

const SCRIPT_SNIPPETS: Array<{ id: string; label: string; scopes: string[]; code: string }> = [
  {
    id: "api-proxy",
    label: "API Request (through proxy/tunnel)",
    scopes: ["api.client"],
    code: `async def run(ctx):
    url = ctx.inputs.get("url") or "https://httpbin.org/get"
    method = ctx.inputs.get("method") or "GET"
    resp = await tools.send_api_client_request(method=method, url=url)
    return {"status": resp.get("statusCode"), "body": resp.get("body"), "data": resp}`,
  },
  {
    id: "db-query",
    label: "Query Database Connection",
    scopes: ["workbook.private", "workbook.team", "database.query"],
    code: `async def run(ctx):
    conns = await tools.list_connections()
    items = conns.get("connections", [])
    if not items:
        return {"rows": [], "message": "No connections visible"}
    conn_id = ctx.inputs.get("connection_id") or items[0]["id"]
    sql = ctx.inputs.get("query") or "SELECT 1 AS ok"
    res = await tools.query_connection(connection_id=conn_id, statement=sql)
    return {"columns": res.get("columns", []), "rows": res.get("rows", [])}`,
  },
  {
    id: "tool-kv",
    label: "Per-User Tool Storage (Save / Load)",
    scopes: [],
    code: `async def save_note(ctx):
    await tools.tool_storage_put(key="note", value={"text": ctx.inputs.get("text", "")})
    return {"saved": True}

async def load_note(ctx):
    data = await tools.tool_storage_get(key="note")
    return data or {"value": None}`,
  },
];

/** Every run may use this scope, whatever the script declares. */
const BASE_SCOPE = "auth.me";

const DEFAULT_PYTHON_SCRIPT = `# Each top-level function is an action: run, refresh, export, ...
# ctx.inputs holds variable values overlaid with the call's parameters.
# tools.<name>(...) calls a platform tool; declare its scope under Scopes.
async def run(ctx):
    me = await tools.whoami()
    return {
        "caller": me["user"]["email"],
        "inputs": ctx.inputs,
    }
`;

export function ScriptEditor({
  toolId,
  scriptConfig,
  savedActions = [],
  onChange,
  onSave,
}: ScriptEditorProps) {
  const code = scriptConfig?.code ?? DEFAULT_PYTHON_SCRIPT;
  const timeout = scriptConfig?.timeoutSeconds ?? 10;
  const target: ExecutionTarget =
    scriptConfig?.executionTarget ?? scriptConfig?.execution_target ?? "server_sandboxed";
  const scopes = scriptConfig?.scopes ?? [];
  const actionSpecs = scriptConfig?.actions ?? [];

  const [isRunning, setIsRunning] = useState(false);
  const [testInputs, setTestInputs] = useState<string>("{}");
  const [testAction, setTestAction] = useState("run");
  const [availableScopes, setAvailableScopes] = useState<ScriptScope[]>([]);
  const [execResult, setExecResult] = useState<ExecuteCustomToolResponse | null>(null);

  useEffect(() => {
    fetchScriptScopes()
      .then(setAvailableScopes)
      .catch(() => setAvailableScopes([]));
  }, []);

  const update = (patch: Partial<BackendScriptConfig>) => {
    onChange({
      runtime: "python",
      executionTarget: target,
      code,
      timeoutSeconds: timeout,
      scopes,
      actions: actionSpecs,
      ...patch,
    });
  };

  const handleCodeChange = (newCode: string) => update({ code: newCode });
  const handleTimeoutChange = (newTimeout: number) => update({ timeoutSeconds: newTimeout });
  const handleTargetChange = (newTarget: ExecutionTarget) => update({ executionTarget: newTarget });
  const toggleScope = (name: string) =>
    update({
      scopes: scopes.includes(name) ? scopes.filter((s) => s !== name) : [...scopes, name],
    });

  const actionOptions = savedActions.includes("run") ? savedActions : ["run", ...savedActions];

  const handleExecute = async () => {
    setIsRunning(true);
    setExecResult(null);

    let parsedInputs: Record<string, any> = {};
    try {
      if (testInputs.trim()) {
        parsedInputs = JSON.parse(testInputs);
      }
    } catch (err: any) {
      setExecResult({
        success: false,
        error: "Invalid JSON in test inputs: " + (err?.message || err),
        logs: [],
        execution_time_ms: 0,
      });
      setIsRunning(false);
      return;
    }

    try {
      if (target === "client_wasm") {
        // Run in Pyodide WebAssembly worker
        const clientRes = await runClientPython(code, parsedInputs, timeout * 1000);
        setExecResult({
          success: clientRes.success,
          result: clientRes.result,
          error: clientRes.error,
          logs: clientRes.logs,
          execution_time_ms: clientRes.executionTimeMs,
        });
      } else {
        if (onSave) {
          await onSave();
        }
        // Run in backend sandboxed runner
        const serverRes = await executeCustomTool(toolId, testAction, parsedInputs);
        setExecResult(serverRes);
      }
    } catch (err: any) {
      setExecResult({
        success: false,
        error: err?.message || "Script execution failed",
        logs: [],
        execution_time_ms: 0,
      });
    } finally {
      setIsRunning(false);
    }
  };

  return (
    <div data-testid="script-editor" className="p-16 flex flex-col gap-12 overflow-y-auto h-full">
      {/* Header and Run Button */}
      <div className="flex items-center justify-between pb-10 border-b border-border gap-8">
        <div className="flex items-center gap-8">
          <Terminal className="size-14 text-primary" />
          <span className="text-xs font-semibold text-foreground">Python Logic Editor</span>
        </div>
        <div className="flex items-center gap-6">
          <select
            value=""
            onChange={(e) => {
              const snippet = SCRIPT_SNIPPETS.find((s) => s.id === e.target.value);
              if (!snippet) return;
              const nextScopes = Array.from(new Set([...scopes, ...snippet.scopes]));
              update({ code: snippet.code, scopes: nextScopes });
            }}
            className="h-28 px-8 text-[11px] rounded border border-border bg-background text-muted-foreground max-w-130"
            title="Insert starter Python snippet"
          >
            <option value="">Insert snippet...</option>
            {SCRIPT_SNIPPETS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleExecute}
            disabled={isRunning}
            data-testid="run-script-button"
            className="inline-flex items-center gap-6 h-28 px-12 rounded bg-primary text-primary-foreground text-xs font-medium hover:opacity-90 disabled:opacity-50 transition shadow-xs"
          >
            {isRunning ? (
              <RefreshCw className="size-12 animate-spin" />
            ) : (
              <Play className="size-12 fill-current" />
            )}
            {onSave && target === "server_sandboxed" ? "Save & Test" : "Test Run"}
          </button>
        </div>
      </div>

      {/* Target & Timeout Settings */}
      <div className="flex flex-wrap items-center justify-between gap-10 text-xs bg-muted/20 p-8 rounded-lg border border-border/60">
        <div className="flex items-center gap-6">
          <Cpu className="size-12 text-primary" />
          <span className="text-muted-foreground font-medium">Target:</span>
          <select
            value={target}
            onChange={(e) => handleTargetChange(e.target.value as ExecutionTarget)}
            data-testid="select-execution-target"
            className="h-24 px-6 text-xs rounded border border-border bg-background focus:outline-none"
          >
            <option value="server_sandboxed">Server sandbox</option>
            <option value="client_wasm">Client Wasm (Pyodide)</option>
          </select>
        </div>

        <div className="flex items-center gap-6">
          <Clock className="size-12 text-muted-foreground" />
          <span className="text-muted-foreground">Timeout:</span>
          <select
            value={timeout}
            onChange={(e) => handleTimeoutChange(Number(e.target.value))}
            data-testid="select-timeout"
            className="h-24 px-6 text-xs rounded border border-border bg-background focus:outline-none"
          >
            <option value={5}>5s</option>
            <option value={10}>10s (default)</option>
            <option value={30}>30s</option>
          </select>
        </div>
      </div>

      {target === "server_sandboxed" && availableScopes.length > 0 && (
        <div
          data-testid="script-scopes"
          className="flex flex-col gap-6 text-xs bg-muted/20 p-8 rounded-lg border border-border/60"
        >
          <span className="font-medium text-foreground">Scopes</span>
          <span className="text-[11px] text-muted-foreground">
            Platform tools this script may call. Each run still reaches only the caller's own data
            and grants.
          </span>
          <div className="grid grid-cols-2 gap-x-12 gap-y-4">
            {availableScopes.map((scope) => {
              const isBase = scope.name === BASE_SCOPE;
              return (
                <label
                  key={scope.name}
                  title={scope.description}
                  className="flex items-center gap-6 font-mono text-[11px] text-foreground"
                >
                  <input
                    type="checkbox"
                    checked={isBase || scopes.includes(scope.name)}
                    disabled={isBase}
                    onChange={() => toggleScope(scope.name)}
                    data-testid={`scope-${scope.name}`}
                  />
                  {scope.name}
                </label>
              );
            })}
          </div>
        </div>
      )}

      {target === "server_sandboxed" && (
        <ActionSpecsEditor
          actions={actionOptions}
          specs={actionSpecs}
          onChange={(next) => update({ actions: next })}
        />
      )}

      {/* Monaco Code Editor */}
      <div className="flex-1 flex flex-col min-h-240 border border-input rounded-lg overflow-hidden bg-muted/20">
        <Editor
          height="100%"
          language="python"
          theme={
            typeof document !== "undefined" && document.documentElement.classList.contains("dark")
              ? "vs-dark"
              : "light"
          }
          value={code}
          onChange={(val) => handleCodeChange(val || "")}
          options={{
            minimap: { enabled: false },
            fontSize: 12,
            scrollBeyondLastLine: false,
            automaticLayout: true,
            tabSize: 4,
          }}
        />
      </div>

      {/* Interactive Test Console Section */}
      <div className="flex flex-col gap-8 border-t border-border pt-12">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-foreground">Test Parameters (JSON)</span>
          {target === "server_sandboxed" && (
            <label className="inline-flex items-center gap-6 text-muted-foreground">
              Action
              <select
                value={testAction}
                onChange={(e) => setTestAction(e.target.value)}
                data-testid="select-test-action"
                className="h-24 px-6 text-xs font-mono rounded border border-border bg-background focus:outline-none"
              >
                {actionOptions.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {execResult && (
            <button
              type="button"
              onClick={() => setExecResult(null)}
              className="text-[11px] text-muted-foreground hover:text-foreground inline-flex items-center gap-4"
            >
              <Trash2 className="size-11" /> Clear Output
            </button>
          )}
        </div>
        <textarea
          value={testInputs}
          onChange={(e) => setTestInputs(e.target.value)}
          rows={2}
          placeholder='{"key": "value"}'
          data-testid="test-inputs-json"
          className="w-full font-mono text-xs p-8 rounded border border-input bg-background focus:outline-none focus:ring-1 focus:ring-ring"
        />
        {target === "server_sandboxed" && (
          <span className="text-[11px] text-muted-foreground">
            Test Run executes the last saved script. Save to run your latest edits.
          </span>
        )}
      </div>

      {/* Execution Results & Console Logs */}
      {execResult && (
        <div
          data-testid="execution-result-panel"
          className="flex flex-col gap-8 p-12 rounded-lg border border-border bg-card shadow-xs"
        >
          <div className="flex items-center justify-between text-xs font-medium">
            <div className="flex items-center gap-6">
              {execResult.success ? (
                <>
                  <CheckCircle2 className="size-14 text-emerald-500" />
                  <span className="text-emerald-600 dark:text-emerald-400">
                    Execution Succeeded
                  </span>
                </>
              ) : (
                <>
                  <AlertCircle className="size-14 text-destructive" />
                  <span className="text-destructive">Execution Failed</span>
                </>
              )}
            </div>
            <span className="font-mono text-[11px] text-muted-foreground">
              {execResult.execution_time_ms ?? execResult.duration_ms ?? 0} ms
            </span>
          </div>

          {execResult.error && (
            <div className="text-xs font-mono text-destructive p-8 rounded bg-destructive/10 whitespace-pre-wrap">
              {execResult.error}
            </div>
          )}

          {execResult.logs && execResult.logs.length > 0 && (
            <div className="flex flex-col gap-4">
              <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide">
                Captured Logs:
              </span>
              <div className="font-mono text-[11px] p-8 rounded bg-muted/40 max-h-120 overflow-y-auto space-y-2">
                {execResult.logs.map((log, idx) => (
                  <div key={idx} className="leading-snug">
                    {log}
                  </div>
                ))}
              </div>
            </div>
          )}

          {execResult.result !== undefined && (
            <div className="flex flex-col gap-4">
              <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide">
                Return Value:
              </span>
              <pre className="p-8 rounded font-mono text-xs overflow-x-auto bg-muted/30 max-h-160">
                {JSON.stringify(execResult.result, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default ScriptEditor;
