import { Check, Copy, Play, Terminal } from "lucide-react";
import { useEffect, useState } from "react";
import { InlineCode, Notice } from "ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDuration } from "@/lib/format";
import type {
  AdminMcpRunRequest,
  AdminMcpRunResponse,
  AdminMcpToolItem,
  AdminMcpToolsResponse,
} from "../../auth/api";
import { apiErrorState } from "../../auth/form";
import { adminApi } from "../api";

function argumentTemplate(tool: AdminMcpToolItem | undefined): string {
  const properties = tool?.inputSchema.properties ?? {};
  const required = new Set(tool?.inputSchema.required ?? []);
  const template: Record<string, unknown> = {};
  for (const [name, raw] of Object.entries(properties)) {
    const schema = raw as { default?: unknown; enum?: unknown[]; type?: string };
    if (schema.default !== undefined && schema.default !== null) {
      template[name] = schema.default;
    } else if (required.has(name)) {
      template[name] = schema.enum?.[0] ?? (schema.type === "integer" ? 1 : "");
    }
  }
  return JSON.stringify(template, null, 2);
}

export function AdminMcpScreen() {
  const [toolsData, setToolsData] = useState<AdminMcpToolsResponse | null>(null);
  const [loadingTools, setLoadingTools] = useState(true);
  const [toolsError, setToolsError] = useState<string | null>(null);

  const [selectedTool, setSelectedTool] = useState<string>("whoami");
  const [isCustomRpc, setIsCustomRpc] = useState(false);
  const [filterQuery, setFilterQuery] = useState("");
  const [argsJson, setArgsJson] = useState("{}");
  const [argsError, setArgsError] = useState<string | null>(null);

  const [customRpcJson, setCustomRpcJson] = useState(
    JSON.stringify(
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "whoami", arguments: {} } },
      null,
      2,
    ),
  );
  const [customRpcError, setCustomRpcError] = useState<string | null>(null);

  const [isRunning, setIsRunning] = useState(false);
  const [runResult, setRunResult] = useState<AdminMcpRunResponse | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [outputTab, setOutputTab] = useState<"structured" | "raw" | "blocks">("structured");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setLoadingTools(true);
    adminApi
      .listMcpTools()
      .then((data) => {
        setToolsData(data);
        const firstTool = data.tools[0];
        if (firstTool && !selectedTool) setSelectedTool(firstTool.name);
      })
      .catch((err: unknown) => {
        setToolsError(apiErrorState(err).formMessage || "Failed to load MCP tools.");
      })
      .finally(() => setLoadingTools(false));
  }, []);

  const handleRun = async (overrideMsg?: Record<string, unknown>) => {
    setRunError(null);
    setIsRunning(true);
    try {
      let payload: AdminMcpRunRequest;
      if (overrideMsg) {
        payload = { message: overrideMsg };
      } else if (isCustomRpc) {
        try {
          payload = { message: JSON.parse(customRpcJson) as Record<string, unknown> };
          setCustomRpcError(null);
        } catch {
          setCustomRpcError("Invalid JSON message");
          setIsRunning(false);
          return;
        }
      } else {
        let parsedArgs: Record<string, unknown> = {};
        if (argsJson.trim()) {
          try {
            parsedArgs = JSON.parse(argsJson) as Record<string, unknown>;
            setArgsError(null);
          } catch {
            setArgsError("Invalid JSON arguments");
            setIsRunning(false);
            return;
          }
        }
        payload = { tool: selectedTool, arguments: parsedArgs };
      }
      setRunResult(await adminApi.runMcp(payload));
    } catch (err: unknown) {
      setRunError(apiErrorState(err).formMessage || "Execution failed.");
    } finally {
      setIsRunning(false);
    }
  };

  const currentToolObj = toolsData?.tools.find((t) => t.name === selectedTool);
  const filteredTools = (toolsData?.tools ?? []).filter((t) => {
    if (!filterQuery.trim()) return true;
    const q = filterQuery.toLowerCase();
    return t.name.toLowerCase().includes(q) || t.description.toLowerCase().includes(q);
  });

  const getFormattedOutput = () => {
    if (!runResult) return "";
    if (outputTab === "raw") return JSON.stringify(runResult.rpcResponse, null, 2);
    if (outputTab === "blocks") {
      if (runResult.content && runResult.content.length > 0) {
        return runResult.content.map((c, i) => `[Block ${i + 1} (${c.type})]\n${c.text}`).join("\n\n");
      }
      return "(No content blocks in response)";
    }
    return JSON.stringify(
      runResult.structuredContent ?? runResult.result ?? runResult.rpcResponse,
      null,
      2,
    );
  };

  return (
    <div className="flex flex-col gap-16">
      <div className="flex flex-col gap-12 rounded-lg border border-line bg-field p-16 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-8">
            <span className="size-8 rounded-full bg-emerald-500" />
            <span className="font-mono text-label-strong text-primary">
              MCP Server Online ({toolsData?.serverInfo.name ?? "tester"} v
              {toolsData?.serverInfo.version ?? "0.1.0"})
            </span>
            <span className="rounded border border-line bg-subtle px-6 py-2 font-mono text-eyebrow uppercase text-secondary">
              Protocol {toolsData?.protocolVersion ?? "2025-11-25"}
            </span>
          </div>
          <p className="text-caption text-secondary">
            Model Context Protocol JSON-RPC 2.0 loopback server executing within your platform
            administrator context.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-6">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              const msg = { jsonrpc: "2.0", id: 1, method: "ping" };
              setIsCustomRpc(true);
              setCustomRpcJson(JSON.stringify(msg, null, 2));
              void handleRun(msg);
            }}
          >
            Ping
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              const msg = {
                jsonrpc: "2.0",
                id: 2,
                method: "initialize",
                params: {
                  protocolVersion: toolsData?.protocolVersion ?? "2025-11-25",
                  capabilities: {},
                  clientInfo: { name: "admin-tester", version: "1.0" },
                },
              };
              setIsCustomRpc(true);
              setCustomRpcJson(JSON.stringify(msg, null, 2));
              void handleRun(msg);
            }}
          >
            Initialize
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              const msg = { jsonrpc: "2.0", id: 3, method: "tools/list" };
              setIsCustomRpc(true);
              setCustomRpcJson(JSON.stringify(msg, null, 2));
              void handleRun(msg);
            }}
          >
            tools/list
          </Button>
        </div>
      </div>

      {toolsError && <Notice title="Connection Error">{toolsError}</Notice>}

      <div className="grid grid-cols-1 gap-16 lg:grid-cols-12">
        <div className="flex flex-col gap-10 lg:col-span-4">
          <div className="flex items-center justify-between">
            <span className="text-label-strong text-primary">Available Tools</span>
            <span className="text-caption text-secondary tabular-nums">
              {filteredTools.length} tools
            </span>
          </div>
          <input
            type="text"
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
            placeholder="Filter MCP tools…"
            className="h-32 w-full rounded-md border border-line-strong bg-field px-10 text-label text-primary placeholder:text-placeholder"
          />
          <div className="flex flex-col gap-8">
            {loadingTools
              ? Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton key={i} className="h-44 w-full rounded-md" />
                ))
              : filteredTools.map((tool) => {
                  const isSelected = !isCustomRpc && selectedTool === tool.name;
                  return (
                    <button
                      key={tool.name}
                      type="button"
                      onClick={() => {
                        setIsCustomRpc(false);
                        setSelectedTool(tool.name);
                        setArgsJson(argumentTemplate(tool));
                        setArgsError(null);
                      }}
                      className={`flex flex-col gap-4 rounded-md border p-12 text-left transition-colors cursor-pointer ${
                        isSelected
                          ? "border-line-focus bg-subtle"
                          : "border-line bg-field hover:bg-subtle/50"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-8">
                        <span className="font-mono text-label-strong text-primary">{tool.name}</span>
                        <span className="rounded border border-line bg-canvas px-6 py-1 font-mono text-eyebrow uppercase text-secondary">
                          {tool.scope}
                        </span>
                      </div>
                      <p className="line-clamp-2 text-caption text-secondary">{tool.description}</p>
                    </button>
                  );
                })}
            <button
              type="button"
              onClick={() => {
                setIsCustomRpc(true);
                setCustomRpcError(null);
              }}
              className={`flex flex-col gap-4 rounded-md border p-12 text-left transition-colors cursor-pointer ${
                isCustomRpc
                  ? "border-line-focus bg-subtle"
                  : "border-line bg-field hover:bg-subtle/50"
              }`}
            >
              <span className="flex items-center gap-6 font-mono text-label-strong text-primary">
                <Terminal className="size-14" /> Raw JSON-RPC 2.0
              </span>
              <p className="text-caption text-secondary">
                Dispatch custom JSON-RPC envelopes directly.
              </p>
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-14 rounded-lg border border-line bg-field p-16 lg:col-span-8">
          <div className="flex items-center justify-between border-b border-line pb-10">
            <div>
              <h2 className="font-mono text-label-strong text-primary">
                {isCustomRpc ? "Raw JSON-RPC Envelope" : (currentToolObj?.name ?? selectedTool)}
              </h2>
              <p className="text-caption text-secondary">
                {isCustomRpc
                  ? "Direct JSON-RPC 2.0 protocol testing."
                  : (currentToolObj?.description ?? "Invoke tool against the local server.")}
              </p>
            </div>
            {!isCustomRpc && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setArgsJson(argumentTemplate(currentToolObj));
                  setArgsError(null);
                }}
              >
                Reset args
              </Button>
            )}
          </div>

          <textarea
            value={isCustomRpc ? customRpcJson : argsJson}
            onChange={(e) => {
              if (isCustomRpc) {
                setCustomRpcJson(e.target.value);
                setCustomRpcError(null);
              } else {
                setArgsJson(e.target.value);
                setArgsError(null);
              }
            }}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void handleRun();
              }
            }}
            rows={isCustomRpc ? 8 : 5}
            className="w-full rounded-md border border-line-strong bg-subtle/50 p-10 font-mono text-caption text-primary focus:bg-field"
          />
          {(argsError || customRpcError) && (
            <span className="text-caption text-line-error">{argsError || customRpcError}</span>
          )}

          <div className="flex items-center justify-between">
            <Button onClick={() => void handleRun()} disabled={isRunning}>
              <Play className="size-13" />
              {isRunning ? "Executing…" : `Run ${isCustomRpc ? "JSON-RPC" : selectedTool}`}
            </Button>
            <span className="text-caption text-secondary">
              Endpoint: <InlineCode>POST /mcp</InlineCode> · <InlineCode>⌘Enter</InlineCode>
            </span>
          </div>

          <div className="flex flex-col gap-10 border-t border-line pt-12">
            <div className="flex flex-wrap items-center justify-between gap-8">
              <div className="flex items-center gap-8">
                <span className="text-label-strong text-primary">Output</span>
                {runResult && (
                  <>
                    <span
                      className={`rounded px-6 py-2 font-mono text-eyebrow uppercase ${
                        runResult.isError
                          ? "bg-line-error/10 text-line-error"
                          : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                      }`}
                    >
                      {runResult.isError ? "Error" : "200 OK"}
                    </span>
                    <span className="rounded bg-subtle px-6 py-2 font-mono text-caption text-secondary tabular-nums">
                      {formatDuration(runResult.durationMs)}
                    </span>
                  </>
                )}
              </div>
              {runResult && (
                <div className="flex items-center gap-8">
                  <div className="flex rounded-md border border-line bg-subtle p-2">
                    {(["structured", "raw", "blocks"] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setOutputTab(t)}
                        className={`rounded px-8 py-2 text-caption font-medium capitalize cursor-pointer ${
                          outputTab === t ? "bg-field text-primary" : "text-secondary"
                        }`}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      void navigator.clipboard.writeText(getFormattedOutput());
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1800);
                    }}
                  >
                    {copied ? <Check className="size-13" /> : <Copy className="size-13" />}
                    {copied ? "Copied" : "Copy"}
                  </Button>
                </div>
              )}
            </div>
            {runError && (
              <div className="rounded-md border border-line-error/30 bg-line-error/8 p-12 text-caption text-line-error">
                {runError}
              </div>
            )}
            {runResult ? (
              <pre className="max-h-[420px] overflow-auto rounded-md border border-line bg-subtle p-12 font-mono text-caption text-primary">
                {getFormattedOutput()}
              </pre>
            ) : (
              <div className="rounded-md border border-dashed border-line bg-subtle/30 py-36 text-center text-caption text-secondary">
                Select a tool and click Run to inspect live output.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
