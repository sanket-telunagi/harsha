import { useNavigate, useSearch } from "@tanstack/react-router";
import { Check, Copy, Play, Terminal } from "lucide-react";
import { useEffect, useState } from "react";
import {
  FormMessage,
  InlineCode,
  Notice,
  PageIntro,
  Tabs,
  TabsList,
  TabsTrigger,
  TextAction,
} from "ui";
import { get, post, put } from "@/api/client";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDuration, getInitials } from "@/lib/format";
import { AppLayout } from "@/shell/app-layout";
import type {
  AdminDashboardResponse,
  AdminMcpRunRequest,
  AdminMcpRunResponse,
  AdminMcpToolItem,
  AdminMcpToolsResponse,
  AdminTeamRow,
  AdminUserRow,
  MfaSetupResponse,
  MfaStatusResponse,
  MfaVerifyResponse,
  PlatformSettings,
  PlatformSettingsResponse,
  UpdatePlatformSettingsRequest,
} from "../api";
import { BackupMigrationTab } from "../components/backup-migration-tab";
import { ModuleCapabilitiesTab } from "../components/module-capabilities-tab";
import { DevResetButton } from "../dev-reset";
import { apiErrorState } from "../form";
import { invalidateAuthStatus } from "../status";

function formatInitializedAt(ms: number | null): string {
  if (ms === null) return "Not completed";
  return new Date(ms).toLocaleString();
}

type TabKey =
  | "overview"
  | "teams"
  | "users"
  | "storage"
  | "backup"
  | "policies"
  | "modules"
  | "mcp";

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

function IconPlay() {
  return <Play className="size-13" aria-hidden />;
}

function IconCheck() {
  return <Check className="size-14" aria-hidden />;
}

function IconCopy() {
  return <Copy className="size-14" aria-hidden />;
}

function IconTerminalSmall() {
  return <Terminal className="size-14" aria-hidden />;
}

function McpTestingSuite() {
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
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "whoami",
          arguments: {},
        },
      },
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
    get<AdminMcpToolsResponse>("/api/admin/mcp/tools")
      .then((data) => {
        setToolsData(data);
        const firstTool = data.tools[0];
        if (firstTool && !selectedTool) {
          setSelectedTool(firstTool.name);
        }
      })
      .catch((err: unknown) => {
        const state = apiErrorState(err);
        setToolsError(state.formMessage || "Failed to load MCP tools.");
      })
      .finally(() => setLoadingTools(false));
  }, []);

  const handleRun = async (overrideTool?: string, overrideArgs?: Record<string, unknown>) => {
    setRunError(null);
    setIsRunning(true);

    try {
      let payload: AdminMcpRunRequest;
      if (isCustomRpc && !overrideTool) {
        let parsedMessage: Record<string, unknown>;
        try {
          parsedMessage = JSON.parse(customRpcJson);
          setCustomRpcError(null);
        } catch {
          setCustomRpcError("Invalid JSON message");
          setIsRunning(false);
          return;
        }
        payload = { message: parsedMessage };
      } else {
        const toolToRun = overrideTool ?? selectedTool;
        let parsedArgs: Record<string, unknown> = overrideArgs ?? {};
        if (!overrideArgs && argsJson.trim()) {
          try {
            parsedArgs = JSON.parse(argsJson);
            setArgsError(null);
          } catch {
            setArgsError("Invalid JSON arguments");
            setIsRunning(false);
            return;
          }
        }
        payload = { tool: toolToRun, arguments: parsedArgs };
      }

      const res = await post<AdminMcpRunResponse>("/api/admin/mcp/run", payload);
      setRunResult(res);
    } catch (err: unknown) {
      const state = apiErrorState(err);
      setRunError(state.formMessage || "Execution failed.");
    } finally {
      setIsRunning(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      void handleRun();
    }
  };

  const handleCopy = (text: string) => {
    void navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const currentToolObj = toolsData?.tools.find((t) => t.name === selectedTool);

  const filteredTools = (toolsData?.tools ?? []).filter((t) => {
    if (!filterQuery.trim()) return true;
    const q = filterQuery.toLowerCase();
    return t.name.toLowerCase().includes(q) || t.description.toLowerCase().includes(q);
  });

  const getFormattedOutput = () => {
    if (!runResult) return "";
    if (outputTab === "raw") {
      return JSON.stringify(runResult.rpcResponse, null, 2);
    }
    if (outputTab === "blocks") {
      if (runResult.content && runResult.content.length > 0) {
        return runResult.content
          .map((c, i) => `[Block ${i + 1} (${c.type})]\n${c.text}`)
          .join("\n\n");
      }
      return "(No content blocks in response)";
    }
    if (runResult.structuredContent) {
      return JSON.stringify(runResult.structuredContent, null, 2);
    }
    if (runResult.result) {
      return JSON.stringify(runResult.result, null, 2);
    }
    return JSON.stringify(runResult.rpcResponse, null, 2);
  };

  return (
    <div className="flex flex-col gap-16">
      {/* MCP Header Status Card */}
      <div className="flex flex-col gap-12 rounded-control border border-line bg-subtle p-16 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-8">
            <span className="relative flex h-8 w-8 items-center justify-center">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#10b981] opacity-60" />
              <span className="relative inline-flex h-8 w-8 rounded-full bg-[#10b981]" />
            </span>
            <span className="font-mono text-label-strong text-primary">
              MCP Server Online ({toolsData?.serverInfo.name ?? "tester"} v
              {toolsData?.serverInfo.version ?? "0.1.0"})
            </span>
            <span className="rounded border border-line bg-canvas px-6 py-2 font-mono text-eyebrow text-secondary uppercase">
              Protocol {toolsData?.protocolVersion ?? "2025-03-26"}
            </span>
          </div>
          <p className="text-caption text-secondary">
            Model Context Protocol JSON-RPC 2.0 loopback server. Testing executes live within your
            platform administrator context.
          </p>
        </div>

        {/* Quick Protocol Triggers */}
        <div className="flex items-center gap-6 flex-wrap">
          <button
            type="button"
            onClick={() => {
              setIsCustomRpc(true);
              setCustomRpcJson(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }, null, 2));
              void handleRun(undefined, undefined);
            }}
            className="rounded-control border border-line bg-canvas px-10 py-5 text-caption font-medium text-primary hover:bg-subtle transition-colors"
          >
            Ping Server
          </button>
          <button
            type="button"
            onClick={() => {
              setIsCustomRpc(true);
              setCustomRpcJson(
                JSON.stringify(
                  {
                    jsonrpc: "2.0",
                    id: 2,
                    method: "initialize",
                    params: {
                      protocolVersion: toolsData?.protocolVersion ?? "2025-03-26",
                      capabilities: {},
                      clientInfo: { name: "admin-tester", version: "1.0" },
                    },
                  },
                  null,
                  2,
                ),
              );
              void handleRun(undefined, undefined);
            }}
            className="rounded-control border border-line bg-canvas px-10 py-5 text-caption font-medium text-primary hover:bg-subtle transition-colors"
          >
            Handshake (Init)
          </button>
          <button
            type="button"
            onClick={() => {
              setIsCustomRpc(true);
              setCustomRpcJson(
                JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list" }, null, 2),
              );
              void handleRun(undefined, undefined);
            }}
            className="rounded-control border border-line bg-canvas px-10 py-5 text-caption font-medium text-primary hover:bg-subtle transition-colors"
          >
            tools/list
          </button>
        </div>
      </div>

      {toolsError && <Notice title="Connection Error">{toolsError}</Notice>}

      {/* Main Testing Studio Split Pane */}
      <div className="grid grid-cols-1 gap-16 lg:grid-cols-12">
        {/* Left Column: Tool Catalog (4 cols) */}
        <div className="flex flex-col gap-10 lg:col-span-4">
          <div className="flex items-center justify-between">
            <span className="text-label-strong text-primary">Available Tools</span>
            <span className="text-caption text-secondary">
              {filteredTools.length} {filteredTools.length === 1 ? "tool" : "tools"}
            </span>
          </div>

          <div className="relative">
            <input
              type="text"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder="Filter MCP tools..."
              className="h-34 w-full rounded-control border border-line bg-canvas px-10 text-body text-primary placeholder:text-placeholder focus:border-line-focus focus:outline-none"
            />
          </div>

          <div className="flex flex-col gap-8">
            {loadingTools && (
              <div className="flex flex-col gap-8" aria-busy="true" aria-label="Loading MCP tools">
                {Array.from({ length: 4 }).map((_, i) => (
                  <Skeleton key={i} className="h-44 w-full rounded-md" />
                ))}
              </div>
            )}

            {!loadingTools &&
              filteredTools.map((tool) => {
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
                    className={`flex flex-col gap-6 rounded-control border p-12 text-left transition-colors outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus ${
                      isSelected
                        ? "border-line-focus bg-subtle"
                        : "border-line bg-canvas hover:bg-subtle/50"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-8">
                      <span className="font-mono text-label-strong text-primary">{tool.name}</span>
                      <span className="rounded border border-line bg-canvas px-6 py-2 font-mono text-eyebrow text-secondary uppercase">
                        {tool.scope}
                      </span>
                    </div>
                    <p className="line-clamp-2 text-caption text-secondary">{tool.description}</p>
                    <div className="flex items-center justify-between pt-4 text-caption text-secondary">
                      <span className="text-eyebrow uppercase">Schema</span>
                      <span className="font-mono text-caption">
                        {tool.inputSchema.properties &&
                        Object.keys(tool.inputSchema.properties).length > 0
                          ? `${Object.keys(tool.inputSchema.properties).length} params`
                          : "No arguments"}
                      </span>
                    </div>
                  </button>
                );
              })}

            {/* Custom JSON-RPC Console Card */}
            <button
              type="button"
              onClick={() => {
                setIsCustomRpc(true);
                setCustomRpcError(null);
              }}
              className={`flex flex-col gap-6 rounded-control border p-12 text-left transition-colors outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus ${
                isCustomRpc
                  ? "border-line-focus bg-subtle"
                  : "border-line bg-canvas hover:bg-subtle/50"
              }`}
            >
              <div className="flex items-center justify-between gap-8">
                <span className="font-mono text-label-strong text-primary flex items-center gap-6">
                  <IconTerminalSmall /> Raw JSON-RPC 2.0
                </span>
                <span className="rounded border border-line bg-canvas px-6 py-2 text-eyebrow text-secondary uppercase">
                  Manual
                </span>
              </div>
              <p className="text-caption text-secondary">
                Dispatch raw protocol envelopes directly to test custom handlers, validation errors,
                and protocol compatibility.
              </p>
            </button>
          </div>
        </div>

        {/* Right Column: Live Runner & Output (8 cols) */}
        <div className="flex flex-col gap-16 lg:col-span-8">
          <div className="flex flex-col gap-14 rounded-control border border-line bg-canvas p-16">
            {/* Header info */}
            {!isCustomRpc ? (
              <div className="flex flex-col gap-6 border-b border-line pb-12">
                <div className="flex items-center justify-between flex-wrap gap-8">
                  <div className="flex items-center gap-8">
                    <h3 className="font-mono text-heading font-semibold text-primary">
                      {currentToolObj?.name ?? selectedTool}
                    </h3>
                    <span className="rounded border border-line bg-subtle px-8 py-2 font-mono text-caption text-secondary">
                      Scope: {currentToolObj?.scope ?? "auth.me"}
                    </span>
                  </div>
                  <div className="flex items-center gap-10">
                    <button
                      type="button"
                      onClick={() => {
                        setArgsJson(argumentTemplate(currentToolObj));
                        setArgsError(null);
                      }}
                      className="text-caption text-secondary hover:text-primary underline"
                    >
                      Reset
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setArgsJson(JSON.stringify({ invalidParam: "test_reject" }, null, 2));
                        setArgsError(null);
                      }}
                      className="text-caption text-secondary hover:text-primary underline"
                    >
                      Test Error Case
                    </button>
                  </div>
                </div>
                <p className="text-body text-secondary">
                  {currentToolObj?.description ?? "Execute this tool against the local database."}
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-6 border-b border-line pb-12">
                <div className="flex items-center justify-between flex-wrap gap-8">
                  <h3 className="font-mono text-heading font-semibold text-primary">
                    Raw JSON-RPC Envelope
                  </h3>
                  <div className="flex items-center gap-6 flex-wrap">
                    <button
                      type="button"
                      onClick={() =>
                        setCustomRpcJson(
                          JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }, null, 2),
                        )
                      }
                      className="rounded border border-line bg-subtle px-8 py-2 text-caption text-primary hover:bg-canvas"
                    >
                      ping
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setCustomRpcJson(
                          JSON.stringify(
                            {
                              jsonrpc: "2.0",
                              id: 2,
                              method: "tools/call",
                              params: { name: "whoami", arguments: {} },
                            },
                            null,
                            2,
                          ),
                        )
                      }
                      className="rounded border border-line bg-subtle px-8 py-2 text-caption text-primary hover:bg-canvas"
                    >
                      tools/call
                    </button>
                  </div>
                </div>
                <p className="text-body text-secondary">
                  Direct JSON-RPC 2.0 message testing for protocol level validation.
                </p>
              </div>
            )}

            {/* Arguments / Message Editor */}
            <div className="flex flex-col gap-6">
              <div className="flex items-center justify-between">
                <span className="text-label-strong text-primary">
                  {isCustomRpc ? "JSON-RPC Message" : "Tool Arguments (JSON)"}
                </span>
                <span className="text-caption text-secondary">
                  Shortcut: <InlineCode>⌘Enter</InlineCode> / <InlineCode>Ctrl+Enter</InlineCode>
                </span>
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
                onKeyDown={handleKeyDown}
                rows={isCustomRpc ? 8 : 4}
                className="w-full rounded-control border border-line bg-subtle p-10 font-mono text-caption text-primary focus:border-line-focus focus:bg-canvas focus:outline-none transition-colors"
                placeholder={
                  isCustomRpc ? '{\n  "jsonrpc": "2.0",\n  "id": 1,\n  "method": "ping"\n}' : "{}"
                }
              />
              {(argsError || customRpcError) && (
                <span className="text-caption text-[#B42318]">{argsError || customRpcError}</span>
              )}
            </div>

            {/* Run Button Bar */}
            <div className="flex items-center justify-between gap-12 flex-wrap">
              <button
                type="button"
                onClick={() => void handleRun()}
                disabled={isRunning}
                className="flex items-center gap-8 rounded-control bg-primary px-16 py-8 text-label-strong text-canvas transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                <IconPlay />
                {isRunning ? "Executing..." : `Run ${isCustomRpc ? "JSON-RPC" : selectedTool}`}
              </button>
              <div className="text-caption text-secondary">
                Direct endpoint: <InlineCode>POST /mcp</InlineCode>
              </div>
            </div>

            {/* Output Display Area */}
            <div className="flex flex-col gap-10 border-t border-line pt-14">
              <div className="flex items-center justify-between flex-wrap gap-8">
                <div className="flex items-center gap-8">
                  <span className="text-label-strong text-primary">Live Actual Output</span>
                  {runResult && (
                    <div className="flex items-center gap-6">
                      <span
                        className={`flex items-center gap-4 rounded px-6 py-2 font-mono text-eyebrow uppercase ${
                          runResult.isError
                            ? "bg-[#B42318]/10 text-[#B42318]"
                            : "bg-[#10b981]/10 text-[#10b981]"
                        }`}
                      >
                        <span
                          className={`h-6 w-6 rounded-full ${
                            runResult.isError ? "bg-[#B42318]" : "bg-[#10b981]"
                          }`}
                        />
                        {runResult.isError ? "Error Response" : "200 OK"}
                      </span>
                      <span className="rounded bg-subtle px-6 py-2 font-mono text-caption text-secondary">
                        ⚡ {formatDuration(runResult.durationMs)}
                      </span>
                    </div>
                  )}
                </div>

                {runResult && (
                  <div className="flex items-center gap-8">
                    {/* View mode toggle */}
                    <div className="flex rounded-control border border-line bg-subtle p-2">
                      <button
                        type="button"
                        onClick={() => setOutputTab("structured")}
                        className={`rounded px-8 py-3 text-caption font-medium transition-colors ${
                          outputTab === "structured"
                            ? "bg-canvas text-primary shadow-xs"
                            : "text-secondary hover:text-primary"
                        }`}
                      >
                        Structured
                      </button>
                      <button
                        type="button"
                        onClick={() => setOutputTab("raw")}
                        className={`rounded px-8 py-3 text-caption font-medium transition-colors ${
                          outputTab === "raw"
                            ? "bg-canvas text-primary shadow-xs"
                            : "text-secondary hover:text-primary"
                        }`}
                      >
                        Raw RPC
                      </button>
                      <button
                        type="button"
                        onClick={() => setOutputTab("blocks")}
                        className={`rounded px-8 py-3 text-caption font-medium transition-colors ${
                          outputTab === "blocks"
                            ? "bg-canvas text-primary shadow-xs"
                            : "text-secondary hover:text-primary"
                        }`}
                      >
                        Text Blocks
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleCopy(getFormattedOutput())}
                      className="flex items-center gap-6 rounded-control border border-line bg-canvas px-10 py-6 text-caption text-secondary hover:text-primary transition-colors"
                    >
                      {copied ? <IconCheck /> : <IconCopy />}
                      {copied ? "Copied" : "Copy Output"}
                    </button>
                  </div>
                )}
              </div>

              {runError && (
                <div className="rounded-control border border-[#B42318] bg-[#B42318]/5 p-12 text-body text-[#B42318]">
                  {runError}
                </div>
              )}

              {runResult ? (
                <div className="relative">
                  <pre className="max-h-[460px] overflow-auto rounded-control border border-line bg-subtle p-14 font-mono text-caption leading-relaxed text-primary">
                    {getFormattedOutput()}
                  </pre>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center rounded-control border border-dashed border-line bg-subtle/40 py-48 text-center">
                  <div className="flex size-36 items-center justify-center rounded-full border border-line bg-canvas text-secondary mb-10">
                    <IconTerminalSmall />
                  </div>
                  <p className="text-body font-medium text-primary">No execution output yet</p>
                  <p className="mt-4 max-w-360 text-caption text-secondary">
                    Select any MCP tool above and click "Run Tool" to invoke it live and inspect the
                    real return data.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function AdminMfaManagementCard() {
  const [mfaStatus, setMfaStatus] = useState<MfaStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [settingUp, setSettingUp] = useState(false);
  const [qrSvg, setQrSvg] = useState<string | null>(null);
  const [setupKey, setSetupKey] = useState<string | null>(null);
  const [verifyCode, setVerifyCode] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [mfaError, setMfaError] = useState<string | null>(null);
  const [mfaSuccess, setMfaSuccess] = useState<string | null>(null);

  const loadStatus = () => {
    setLoading(true);
    get<MfaStatusResponse>("/api/auth/mfa/status")
      .then(setMfaStatus)
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadStatus();
  }, []);

  const handleStartSetup = async () => {
    setMfaError(null);
    setMfaSuccess(null);
    setRecoveryCodes(null);
    try {
      const payload = mfaStatus?.configured ? { currentPassword } : undefined;
      const res = await post<MfaSetupResponse>("/api/auth/mfa/setup", payload);
      setQrSvg(res.qrSvg);
      setSetupKey(res.setupKey);
      setCurrentPassword("");
      setSettingUp(true);
    } catch (err) {
      const st = apiErrorState(err);
      setMfaError(st.formMessage ?? "Failed to initialize authenticator setup.");
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setVerifying(true);
    setMfaError(null);
    try {
      const res = await post<MfaVerifyResponse>("/api/auth/mfa/verify", {
        code: verifyCode.trim(),
      });
      setRecoveryCodes(res.recoveryCodes);
      setSettingUp(false);
      setVerifyCode("");
      setMfaSuccess(
        "Authenticator configured successfully! Please save your recovery codes below.",
      );
      loadStatus();
      invalidateAuthStatus();
    } catch (err) {
      const st = apiErrorState(err);
      setMfaError(
        st.formMessage ??
          "Invalid verification code. Please check your authenticator app and try again.",
      );
    } finally {
      setVerifying(false);
    }
  };

  const [confirmDisableMfa, setConfirmDisableMfa] = useState(false);

  const handleDisable = () => {
    if (!currentPassword) {
      setMfaError("Enter your current password to disable the authenticator.");
      return;
    }
    setConfirmDisableMfa(true);
  };

  const executeDisableMfa = async () => {
    setMfaError(null);
    try {
      await post<{ ok: boolean }>("/api/auth/mfa/disable", { currentPassword });
      setMfaSuccess("Authenticator removed.");
      setCurrentPassword("");
      setSettingUp(false);
      setQrSvg(null);
      setRecoveryCodes(null);
      loadStatus();
      invalidateAuthStatus();
    } catch (err) {
      const st = apiErrorState(err);
      setMfaError(st.formMessage ?? "Failed to disable authenticator.");
    }
  };

  return (
    <div className="rounded-control border border-line bg-canvas p-16 flex flex-col gap-14">
      <div className="flex items-start justify-between">
        <div>
          <h3 className="text-label-strong text-primary">Admin Account Authenticator (TOTP)</h3>
          <p className="text-caption text-secondary mt-2">
            Configure an authenticator app (Google Authenticator, 1Password, etc.) on your personal
            admin account.
          </p>
        </div>
        {mfaStatus && (
          <span
            className={`inline-flex items-center rounded-full px-8 py-2 text-[12px] font-medium ${
              mfaStatus.configured ? "bg-[#10b981]/15 text-[#10b981]" : "bg-line text-secondary"
            }`}
          >
            {mfaStatus.configured ? "Configured & Active" : "Not Configured"}
          </span>
        )}
      </div>

      {mfaError && <FormMessage>{mfaError}</FormMessage>}
      <ConfirmDialog
        open={confirmDisableMfa}
        onOpenChange={setConfirmDisableMfa}
        title="Disable authenticator?"
        description="Your admin account will no longer require a TOTP code until re-enabled."
        confirmLabel="Disable"
        destructive
        onConfirm={() => void executeDisableMfa()}
      />
      {mfaSuccess && (
        <div className="rounded-control border border-[#10b981]/30 bg-[#10b981]/10 p-12 text-body text-[#10b981]">
          {mfaSuccess}
        </div>
      )}

      {recoveryCodes && recoveryCodes.length > 0 && (
        <div className="rounded-control border border-[#10b981]/30 bg-subtle p-14 flex flex-col gap-10">
          <span className="text-body font-medium text-primary">
            Emergency Recovery Codes (Save these securely)
          </span>
          <div className="grid grid-cols-2 gap-6 font-mono text-[13px] bg-canvas p-10 rounded border border-line">
            {recoveryCodes.map((c, i) => (
              <span key={i} className="text-primary">
                {c}
              </span>
            ))}
          </div>
        </div>
      )}

      {!settingUp ? (
        <div className="flex flex-col gap-10">
          {mfaStatus?.configured && (
            <div className="flex flex-col gap-4 max-w-sm">
              <label htmlFor="mfa-current-password" className="text-caption text-secondary">
                Current password (required to reconfigure or disable)
              </label>
              <input
                id="mfa-current-password"
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Enter current password"
                className="rounded-control border border-line bg-subtle px-10 py-6 text-caption text-primary outline-none focus:border-primary"
              />
            </div>
          )}
          <div className="flex items-center gap-10">
            <button
              type="button"
              onClick={handleStartSetup}
              className="inline-flex items-center justify-center rounded-control bg-subtle border border-line px-14 py-6 text-caption font-medium text-primary hover:bg-canvas transition"
            >
              {mfaStatus?.configured ? "Reconfigure Authenticator" : "Setup Authenticator Now"}
            </button>
            {mfaStatus?.configured && (
              <button
                type="button"
                onClick={handleDisable}
                className="inline-flex items-center justify-center rounded-control px-12 py-6 text-caption text-secondary hover:text-red-500 transition"
              >
                Disable Authenticator
              </button>
            )}
          </div>
        </div>
      ) : (
        <form onSubmit={handleVerify} className="flex flex-col gap-14 border-t border-line pt-14">
          <div className="flex flex-col md:flex-row items-center gap-16">
            {qrSvg && (
              <div
                className="w-48 h-48 p-2 bg-white rounded border border-line flex items-center justify-center shrink-0 [&>svg]:w-full [&>svg]:h-full"
                dangerouslySetInnerHTML={{ __html: qrSvg }}
              />
            )}
            <div className="flex flex-col gap-6">
              <span className="text-body font-medium text-primary">
                1. Scan QR code or enter manual key
              </span>
              {setupKey && (
                <div className="font-mono text-caption bg-subtle px-8 py-4 rounded border border-line text-secondary select-all">
                  Key: {setupKey}
                </div>
              )}
              <span className="text-body font-medium text-primary mt-4">
                2. Enter 6-digit code from your authenticator app
              </span>
              <div className="flex items-center gap-10">
                <input
                  type="text"
                  maxLength={6}
                  placeholder="123456"
                  value={verifyCode}
                  onChange={(e) => setVerifyCode(e.target.value.replace(/\D/g, ""))}
                  className="w-36 rounded-control border border-line bg-subtle px-10 py-6 text-center font-mono text-[15px] tracking-widest text-primary outline-none focus:border-primary"
                  required
                />
                <button
                  type="submit"
                  disabled={verifying || verifyCode.length < 6}
                  className="rounded-control bg-primary px-14 py-6 text-caption font-medium text-white transition hover:opacity-90 disabled:opacity-50"
                >
                  {verifying ? "Verifying…" : "Verify & Activate"}
                </button>
                <button
                  type="button"
                  onClick={() => setSettingUp(false)}
                  className="text-caption text-secondary hover:text-primary"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}

function PlatformPoliciesTab() {
  const [settings, setSettings] = useState<PlatformSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Form states
  const [allowPersonalWorkbook, setAllowPersonalWorkbook] = useState(true);
  const [allowCreateTeam, setAllowCreateTeam] = useState(false);
  const [defaultLandingPage, setDefaultLandingPage] = useState<"account" | "workbook" | "teams">(
    "account",
  );
  const [allowApiProxyPrivate, setAllowApiProxyPrivate] = useState(false);
  const [allowCustomToolMcp, setAllowCustomToolMcp] = useState(true);
  const [maxUserDatabaseSizeMb, setMaxUserDatabaseSizeMb] = useState<number | string>("");
  const [totpMode, setTotpMode] = useState<"all" | "admin" | "off">("all");

  useEffect(() => {
    setLoading(true);
    get<PlatformSettingsResponse>("/api/admin/settings")
      .then((res) => {
        setSettings(res.settings);
        setAllowPersonalWorkbook(res.settings.allowPersonalWorkbook);
        setAllowCreateTeam(res.settings.allowCreateTeam);
        setDefaultLandingPage(res.settings.defaultLandingPage);
        setAllowApiProxyPrivate(res.settings.allowApiProxyPrivateNetworks);
        setAllowCustomToolMcp(res.settings.allowCustomToolMcp ?? true);
        setMaxUserDatabaseSizeMb(res.settings.maxUserDatabaseSizeMb ?? "");
        setTotpMode(res.settings.totpMode ?? "all");
      })
      .catch((err: unknown) => {
        const state = apiErrorState(err);
        setError(state.formMessage ?? "Failed to load platform policy settings.");
      })
      .finally(() => {
        setLoading(false);
      });
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSuccessMessage(null);
    try {
      const quotaVal =
        typeof maxUserDatabaseSizeMb === "number"
          ? maxUserDatabaseSizeMb
          : String(maxUserDatabaseSizeMb).trim()
            ? parseInt(String(maxUserDatabaseSizeMb).trim(), 10)
            : null;
      const payload: UpdatePlatformSettingsRequest = {
        allowPersonalWorkbook,
        allowCreateTeam,
        defaultLandingPage,
        allowApiProxyPrivateNetworks: allowApiProxyPrivate,
        allowCustomToolMcp,
        maxUserDatabaseSizeMb: quotaVal && !isNaN(quotaVal) && quotaVal > 0 ? quotaVal : null,
        totpMode,
      };
      const res = await put<PlatformSettingsResponse>("/api/admin/settings", payload);
      setSettings(res.settings);
      setAllowPersonalWorkbook(res.settings.allowPersonalWorkbook);
      setAllowCreateTeam(res.settings.allowCreateTeam);
      setDefaultLandingPage(res.settings.defaultLandingPage);
      setAllowApiProxyPrivate(res.settings.allowApiProxyPrivateNetworks);
      setAllowCustomToolMcp(res.settings.allowCustomToolMcp ?? true);
      setTotpMode(res.settings.totpMode ?? "all");
      setSuccessMessage("Platform policies updated successfully.");
      invalidateAuthStatus();
    } catch (err: unknown) {
      const state = apiErrorState(err);
      setError(state.formMessage ?? "Failed to update platform policy settings.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col gap-12" aria-busy="true" aria-label="Loading platform policies">
        <Skeleton className="h-56 w-full rounded-lg" />
        <Skeleton className="h-40 w-full rounded-lg" />
        <Skeleton className="h-40 w-full rounded-lg" />
      </div>
    );
  }

  return (
    <form onSubmit={handleSave} className="flex flex-col gap-16">
      <Notice title="Teamless Member Privileges & Access Policies">
        Configure features available to authenticated members who have not yet joined a team
        workspace. Changes take effect immediately across all sessions and are audit-logged.
      </Notice>

      {error && <FormMessage>{error}</FormMessage>}
      {successMessage && (
        <div className="rounded-control border border-[#10b981]/30 bg-[#10b981]/10 p-12 text-body text-[#10b981] flex items-center gap-8">
          <IconCheck />
          <span>{successMessage}</span>
        </div>
      )}

      {/* Feature Capabilities Card */}
      <div className="rounded-control border border-line bg-canvas p-16 flex flex-col gap-14">
        <div>
          <h3 className="text-label-strong text-primary">Member Self-Service Features</h3>
          <p className="text-caption text-secondary mt-2">
            Control which sandbox capabilities new or standalone members can use before team
            approval.
          </p>
        </div>

        <div className="flex flex-col divide-y divide-line">
          {/* Personal Workbook Toggle */}
          <div className="py-12 flex items-start justify-between gap-16">
            <div className="flex flex-col gap-4">
              <span className="text-body font-medium text-primary">Personal SQLite Workbook</span>
              <span className="text-caption text-secondary max-w-xl">
                Allows teamless users to create local SQLite databases and execute scratch queries.
                Files are strictly isolated to their personal directory (
                <InlineCode>~/.tester/workbooks/&lt;user_id&gt;/</InlineCode>) and cannot touch
                corporate bastions, shared tunnels, or team databases.
              </span>
            </div>
            <label className="relative inline-flex items-center cursor-pointer shrink-0 mt-2">
              <input
                type="checkbox"
                checked={allowPersonalWorkbook}
                onChange={(e) => setAllowPersonalWorkbook(e.target.checked)}
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-subtle peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-[color,background-color,border-color,opacity,transform] peer-checked:bg-primary border border-line"></div>
            </label>
          </div>

          {/* Self-Service Team Creation Toggle */}
          <div className="py-12 flex items-start justify-between gap-16">
            <div className="flex flex-col gap-4">
              <span className="text-body font-medium text-primary">Self-Service Team Creation</span>
              <span className="text-caption text-secondary max-w-xl">
                When enabled, any registered user can create a new team workspace and invite other
                members. When disabled, team creation is restricted to platform administrators only,
                requiring users to request access to existing teams.
              </span>
            </div>
            <label className="relative inline-flex items-center cursor-pointer shrink-0 mt-2">
              <input
                type="checkbox"
                checked={allowCreateTeam}
                onChange={(e) => setAllowCreateTeam(e.target.checked)}
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-subtle peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-[color,background-color,border-color,opacity,transform] peer-checked:bg-primary border border-line"></div>
            </label>
          </div>

          {/* Custom Tool MCP Export Toggle */}
          <div className="py-12 flex items-start justify-between gap-16">
            <div className="flex flex-col gap-4">
              <span className="text-body font-medium text-primary">Custom Tools over MCP</span>
              <span className="text-caption text-secondary max-w-xl">
                Lets AI agents call custom tool actions that their owners marked "Expose to MCP".
                Agents still need an access token with the <InlineCode>tools.execute</InlineCode>{" "}
                scope. Turning this off hides every custom tool from MCP immediately.
              </span>
            </div>
            <label className="relative inline-flex items-center cursor-pointer shrink-0 mt-2">
              <input
                type="checkbox"
                checked={allowCustomToolMcp}
                onChange={(e) => setAllowCustomToolMcp(e.target.checked)}
                data-testid="allow-custom-tool-mcp"
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-subtle peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-[color,background-color,border-color,opacity,transform] peer-checked:bg-primary border border-line"></div>
            </label>
          </div>

          {/* Storage Quota Per User */}
          <div className="py-12 flex items-start justify-between gap-16">
            <div className="flex flex-col gap-4">
              <span className="text-body font-medium text-primary">
                Storage Quota Per User (MB)
              </span>
              <span className="text-caption text-secondary max-w-xl">
                Maximum disk space across all SQLite databases created by any single user. Prevents
                disk exhaustion from heavy queries or multi-million row table creation. Leave empty
                or 0 for unlimited.
              </span>
            </div>
            <div className="flex items-center gap-6 shrink-0 mt-2">
              <input
                type="number"
                min="0"
                step="50"
                placeholder="Unlimited"
                value={maxUserDatabaseSizeMb}
                onChange={(e) => setMaxUserDatabaseSizeMb(e.target.value)}
                className="w-32 rounded-control border border-line bg-subtle px-10 py-5 text-[12px] text-primary outline-none focus:border-primary"
              />
              <span className="text-caption text-secondary font-medium">MB</span>
            </div>
          </div>

          <div className="py-12 flex items-start justify-between gap-16">
            <div className="flex flex-col gap-4">
              <span className="text-body font-medium text-primary">
                API Studio: private networks
              </span>
              <span className="text-caption text-secondary max-w-xl">
                Lets the API Studio proxy reach private addresses (10/8, 172.16/12, 192.168/16,
                100.64/10, fc00::/7) from this server. Leave off unless every signed-in user may
                reach those networks. Loopback, link-local, and cloud metadata addresses stay
                blocked.
              </span>
            </div>
            <label className="relative inline-flex items-center cursor-pointer shrink-0 mt-2">
              <input
                type="checkbox"
                aria-label="Allow API Studio to reach private networks"
                checked={allowApiProxyPrivate}
                onChange={(e) => setAllowApiProxyPrivate(e.target.checked)}
                className="sr-only peer"
              />
              <div className="w-11 h-6 bg-subtle peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-[color,background-color,border-color,opacity,transform] peer-checked:bg-primary border border-line"></div>
            </label>
          </div>
        </div>
      </div>

      {/* Admin Personal Authenticator Setup Card */}
      <AdminMfaManagementCard />

      {/* Multi-Factor Authentication (TOTP) Policy Card */}
      <div className="rounded-control border border-line bg-canvas p-16 flex flex-col gap-14">
        <div>
          <h3 className="text-label-strong text-primary">Multi-Factor Authentication (TOTP 2FA)</h3>
          <p className="text-caption text-secondary mt-2">
            Configure two-factor authentication requirements for users and administrators. Changes
            persist across server restarts.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-12">
          {/* Option: all */}
          <label
            className={`cursor-pointer rounded-control border p-14 flex flex-col gap-6 transition-colors ${
              totpMode === "all"
                ? "border-primary bg-subtle/70"
                : "border-line bg-canvas hover:bg-subtle/30"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-label-strong text-primary">Enforced for All</span>
              <input
                type="radio"
                name="totpMode"
                value="all"
                checked={totpMode === "all"}
                onChange={() => setTotpMode("all")}
                className="h-4 w-4 text-primary"
              />
            </div>
            <span className="text-caption text-secondary">
              Mandatory TOTP authenticator setup for every account (Admins and Members).
            </span>
          </label>

          {/* Option: admin */}
          <label
            className={`cursor-pointer rounded-control border p-14 flex flex-col gap-6 transition-colors ${
              totpMode === "admin"
                ? "border-primary bg-subtle/70"
                : "border-line bg-canvas hover:bg-subtle/30"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-label-strong text-primary">Administrators Only</span>
              <input
                type="radio"
                name="totpMode"
                value="admin"
                checked={totpMode === "admin"}
                onChange={() => setTotpMode("admin")}
                className="h-4 w-4 text-primary"
              />
            </div>
            <span className="text-caption text-secondary">
              MFA is strictly required for platform administrators; regular members sign in with
              password only.
            </span>
          </label>

          {/* Option: off */}
          <label
            className={`cursor-pointer rounded-control border p-14 flex flex-col gap-6 transition-colors ${
              totpMode === "off"
                ? "border-primary bg-subtle/70"
                : "border-line bg-canvas hover:bg-subtle/30"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-label-strong text-primary">Disabled</span>
              <input
                type="radio"
                name="totpMode"
                value="off"
                checked={totpMode === "off"}
                onChange={() => setTotpMode("off")}
                className="h-4 w-4 text-primary"
              />
            </div>
            <span className="text-caption text-secondary">
              Two-factor authentication is completely disabled. Stays off even if server launches
              without --totp off.
            </span>
          </label>
        </div>
      </div>

      {/* Default Landing Route Card */}
      <div className="rounded-control border border-line bg-canvas p-16 flex flex-col gap-14">
        <div>
          <h3 className="text-label-strong text-primary">Default Post-Login Destination</h3>
          <p className="text-caption text-secondary mt-2">
            Where users without an active team workspace are directed immediately upon signing in.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-12">
          {/* Option: Profile / Account */}
          <label
            className={`cursor-pointer rounded-control border p-14 flex flex-col gap-6 transition-colors ${
              defaultLandingPage === "account"
                ? "border-primary bg-subtle/70"
                : "border-line bg-canvas hover:bg-subtle/30"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-label-strong text-primary">Profile & Access</span>
              <input
                type="radio"
                name="defaultLandingPage"
                value="account"
                checked={defaultLandingPage === "account"}
                onChange={() => setDefaultLandingPage("account")}
                className="h-4 w-4 text-primary"
              />
            </div>
            <span className="text-caption text-secondary">
              Routes to <InlineCode>/account</InlineCode>. Displays account profile, team membership
              status, pending join requests, and MFA settings. (Recommended)
            </span>
          </label>

          {/* Option: Personal Workbook */}
          <label
            className={`cursor-pointer rounded-control border p-14 flex flex-col gap-6 transition-colors ${
              defaultLandingPage === "workbook"
                ? "border-primary bg-subtle/70"
                : "border-line bg-canvas hover:bg-subtle/30"
            } ${!allowPersonalWorkbook ? "opacity-50 cursor-not-allowed" : ""}`}
          >
            <div className="flex items-center justify-between">
              <span className="text-label-strong text-primary">Personal Workbook</span>
              <input
                type="radio"
                name="defaultLandingPage"
                value="workbook"
                disabled={!allowPersonalWorkbook}
                checked={defaultLandingPage === "workbook"}
                onChange={() => setDefaultLandingPage("workbook")}
                className="h-4 w-4 text-primary"
              />
            </div>
            <span className="text-caption text-secondary">
              Routes to <InlineCode>/databases/workbook</InlineCode>. Lands user directly into the
              private SQLite sandbox database explorer.
            </span>
          </label>

          {/* Option: Teams Directory */}
          <label
            className={`cursor-pointer rounded-control border p-14 flex flex-col gap-6 transition-colors ${
              defaultLandingPage === "teams"
                ? "border-primary bg-subtle/70"
                : "border-line bg-canvas hover:bg-subtle/30"
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-label-strong text-primary">Team Directory</span>
              <input
                type="radio"
                name="defaultLandingPage"
                value="teams"
                checked={defaultLandingPage === "teams"}
                onChange={() => setDefaultLandingPage("teams")}
                className="h-4 w-4 text-primary"
              />
            </div>
            <span className="text-caption text-secondary">
              Routes to <InlineCode>/teams</InlineCode>. Prompts user to select an existing team,
              submit a join request, or browse available workspaces.
            </span>
          </label>
        </div>
      </div>

      {/* Save Button */}
      <div className="flex justify-end pt-8">
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center justify-center rounded-control bg-primary px-16 py-8 text-body font-medium text-white transition hover:opacity-90 disabled:opacity-50"
        >
          {saving ? "Saving policies…" : "Save Policy Settings"}
        </button>
      </div>
    </form>
  );
}

export function AdminDashboardScreen() {
  const navigate = useNavigate();
  const { team: teamId, tab: searchTab } = useSearch({ strict: false }) as {
    team?: string;
    tab?: string;
  };
  const [dashboard, setDashboard] = useState<AdminDashboardResponse | null>(null);
  const [formMessage, setFormMessage] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>(
    searchTab === "mcp" ||
      searchTab === "teams" ||
      searchTab === "users" ||
      searchTab === "storage" ||
      searchTab === "backup" ||
      searchTab === "policies"
      ? searchTab
      : "overview",
  );
  const [teamSearch, setTeamSearch] = useState("");
  const [userSearch, setUserSearch] = useState("");

  useEffect(() => {
    if (
      searchTab &&
      ["overview", "teams", "users", "storage", "backup", "mcp", "policies", "modules"].includes(
        searchTab,
      )
    ) {
      setActiveTab(searchTab as TabKey);
    }
  }, [searchTab]);

  const handleTabChange = (val: string) => {
    const nextTab = val as TabKey;
    setActiveTab(nextTab);
    void navigate({
      to: "/admin",
      search: {
        ...(teamId ? { team: teamId } : {}),
        ...(nextTab !== "overview" ? { tab: nextTab } : {}),
      },
    });
  };

  useEffect(() => {
    void get<AdminDashboardResponse>("/api/admin/dashboard")
      .then(setDashboard)
      .catch((error: unknown) => {
        const state = apiErrorState(error);
        setFormMessage(state.formMessage);
      });
  }, []);

  const counts = dashboard?.userCounts;

  const filteredTeams = (dashboard?.teams ?? []).filter((team) => {
    if (!teamSearch.trim()) return true;
    const q = teamSearch.toLowerCase();
    return (
      team.name.toLowerCase().includes(q) ||
      (team.description && team.description.toLowerCase().includes(q))
    );
  });

  const filteredUsers = (dashboard?.users ?? []).filter((user) => {
    if (!userSearch.trim()) return true;
    const q = userSearch.toLowerCase();
    return (
      user.fullName.toLowerCase().includes(q) ||
      user.email.toLowerCase().includes(q) ||
      user.platformRole.toLowerCase().includes(q)
    );
  });

  return (
    <AppLayout activeTeamId={teamId}>
      <div className="flex flex-col gap-24">
        {/* Header Introduction */}
        <PageIntro
          eyebrow={["Platform Administration", "System Controller"]}
          title="Admin Dashboard"
          description="Manage registered teams, account privileges, and local storage configurations across this installation."
        />

        {formMessage && <FormMessage>{formMessage}</FormMessage>}

        {dashboard && (
          <>
            {/* KPI Metrics Cards */}
            <div className="grid grid-cols-1 gap-12 sm:grid-cols-2 lg:grid-cols-4">
              {/* Total Accounts */}
              <div className="flex flex-col gap-6 rounded-control border border-line bg-subtle p-14">
                <span className="text-eyebrow text-secondary uppercase">Total Accounts</span>
                <div className="flex items-baseline gap-8">
                  <span className="text-heading font-semibold text-primary">
                    {counts?.total ?? 0}
                  </span>
                  <span className="text-caption text-secondary">users</span>
                </div>
                <div className="text-caption text-secondary">
                  {counts?.active ?? 0} active · {counts?.disabled ?? 0} disabled
                </div>
              </div>

              {/* Registered Teams */}
              <div className="flex flex-col gap-6 rounded-control border border-line bg-subtle p-14">
                <span className="text-eyebrow text-secondary uppercase">Workspaces</span>
                <div className="flex items-baseline gap-8">
                  <span className="text-heading font-semibold text-primary">
                    {dashboard.teams?.length ?? 0}
                  </span>
                  <span className="text-caption text-secondary">teams</span>
                </div>
                <div className="text-caption text-secondary">Isolated workspaces</div>
              </div>

              {/* Administrators */}
              <div className="flex flex-col gap-6 rounded-control border border-line bg-subtle p-14">
                <span className="text-eyebrow text-secondary uppercase">Platform Admins</span>
                <div className="flex items-baseline gap-8">
                  <span className="text-heading font-semibold text-primary">
                    {counts?.administrators ?? 0}
                  </span>
                  <span className="text-caption text-secondary">admins</span>
                </div>
                <div className="text-caption text-secondary">Full system access</div>
              </div>

              {/* System Engine Health */}
              <div className="flex flex-col gap-6 rounded-control border border-line bg-subtle p-14">
                <span className="text-eyebrow text-secondary uppercase">Storage Engine</span>
                <div className="flex items-center gap-8">
                  <span className="h-8 w-8 rounded-full bg-[#10b981]" />
                  <span className="text-label-strong text-primary">Online & Encrypted</span>
                </div>
                <div className="truncate text-caption text-secondary">OS Keyring backed</div>
              </div>
            </div>

            {/* Segmented Line Tabs using shadcn component */}
            <Tabs value={activeTab} onValueChange={handleTabChange} className="w-full">
              <TabsList variant="line">
                <TabsTrigger value="overview">Overview</TabsTrigger>
                <TabsTrigger value="teams">Teams ({dashboard.teams?.length ?? 0})</TabsTrigger>
                <TabsTrigger value="users">
                  User Accounts ({dashboard.users?.length ?? 0})
                </TabsTrigger>
                <TabsTrigger value="storage">Storage & Security</TabsTrigger>
                <TabsTrigger value="backup">Backup &amp; Migration</TabsTrigger>
                <TabsTrigger value="policies">Policies & New Members</TabsTrigger>
                <TabsTrigger value="modules">Modules &amp; Access</TabsTrigger>
                <TabsTrigger value="mcp">MCP Tools</TabsTrigger>
              </TabsList>
            </Tabs>

            {/* TAB: Overview */}
            {activeTab === "overview" && (
              <div className="flex flex-col gap-16">
                <Notice title="Local-first Architecture">
                  User accounts, teams, credentials, and session tokens are encrypted and stored in
                  SQLite on this host. Master keys are protected via the OS keyring (or{" "}
                  <InlineCode>TESTER_DATA_KEY_FILE</InlineCode> when configured).
                </Notice>

                <div className="grid grid-cols-1 gap-16 md:grid-cols-2">
                  {/* Recent Teams */}
                  <div className="flex flex-col gap-10 rounded-control border border-line p-14">
                    <div className="flex items-center justify-between">
                      <span className="text-label-strong text-primary">Teams</span>
                      <button
                        type="button"
                        onClick={() => setActiveTab("teams")}
                        className="text-caption text-secondary hover:text-primary underline"
                      >
                        View all →
                      </button>
                    </div>
                    <ul className="flex flex-col gap-8">
                      {(dashboard.teams ?? []).slice(0, 4).map((team) => (
                        <li
                          key={team.id}
                          className="flex items-center justify-between border-b border-line pb-6 text-body"
                        >
                          <div>
                            <p className="font-medium text-primary">{team.name}</p>
                            <p className="text-caption text-secondary">
                              {team.memberCount} {team.memberCount === 1 ? "member" : "members"}
                            </p>
                          </div>
                          <span
                            className={`rounded px-6 py-2 text-eyebrow uppercase ${
                              team.status === "active" ? "bg-subtle text-primary" : "text-disabled"
                            }`}
                          >
                            {team.status}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {/* Recent Users */}
                  <div className="flex flex-col gap-10 rounded-control border border-line p-14">
                    <div className="flex items-center justify-between">
                      <span className="text-label-strong text-primary">Recent Accounts</span>
                      <button
                        type="button"
                        onClick={() => setActiveTab("users")}
                        className="text-caption text-secondary hover:text-primary underline"
                      >
                        View all →
                      </button>
                    </div>
                    <ul className="flex flex-col gap-8">
                      {(dashboard.users ?? []).slice(0, 4).map((user) => (
                        <li
                          key={user.id}
                          className="flex items-center justify-between border-b border-line pb-6 text-body"
                        >
                          <div>
                            <p className="font-medium text-primary">{user.fullName}</p>
                            <p className="text-caption text-secondary">{user.email}</p>
                          </div>
                          <span className="rounded bg-subtle px-6 py-2 text-eyebrow text-secondary uppercase">
                            {user.platformRole}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            )}

            {/* TAB: Teams */}
            {activeTab === "teams" && (
              <div className="flex flex-col gap-14">
                {/* Search Bar */}
                <div className="flex items-center justify-between gap-12">
                  <div className="relative flex-1 max-w-360">
                    <input
                      type="text"
                      value={teamSearch}
                      onChange={(e) => setTeamSearch(e.target.value)}
                      placeholder="Search teams by name..."
                      className="h-36 w-full rounded-control border border-line bg-canvas px-10 text-body text-primary placeholder:text-placeholder focus:border-line-focus focus:outline-none"
                    />
                  </div>
                  <span className="text-caption text-secondary">
                    Showing {filteredTeams.length} of {dashboard.teams?.length ?? 0} teams
                  </span>
                </div>

                {filteredTeams.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-12 rounded-control border border-line p-24 text-center text-secondary">
                    <p className="text-body text-secondary">
                      {dashboard.teams?.length === 0
                        ? "No teams created yet. You are currently operating in Solo mode."
                        : "No teams matched your query."}
                    </p>
                    {dashboard.teams?.length === 0 && (
                      <button
                        type="button"
                        onClick={() => void navigate({ to: "/teams/new" })}
                        className="inline-flex h-32 items-center rounded-control bg-subtle px-14 text-label-strong text-primary hover:bg-line transition-colors"
                      >
                        Create your first team →
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col divide-y divide-line rounded-control border border-line bg-canvas">
                    {filteredTeams.map((team: AdminTeamRow) => (
                      <div
                        key={team.id}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-10 p-14 transition-colors hover:bg-subtle/50"
                      >
                        <div className="flex flex-col gap-4">
                          <div className="flex items-center gap-8">
                            <span className="text-label-strong text-primary">{team.name}</span>
                            <span
                              className={`rounded px-6 py-1 text-eyebrow uppercase ${
                                team.status === "active"
                                  ? "bg-subtle text-primary border border-line"
                                  : "text-disabled"
                              }`}
                            >
                              {team.status}
                            </span>
                          </div>
                          <p className="text-caption text-secondary">
                            {team.description || "No description provided"}
                          </p>
                        </div>
                        <div className="flex items-center gap-12">
                          <span className="text-caption text-secondary">
                            {team.memberCount} {team.memberCount === 1 ? "member" : "members"}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              void navigate({
                                to: "/workspace",
                                search: { team: team.id },
                              });
                            }}
                            className="rounded-md border border-line bg-subtle px-10 py-4 text-caption font-medium text-primary hover:bg-line/60 transition-colors"
                          >
                            Open workspace →
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* TAB: Users */}
            {activeTab === "users" && (
              <div className="flex flex-col gap-14">
                {/* Search Bar */}
                <div className="flex items-center justify-between gap-12">
                  <div className="relative flex-1 max-w-360">
                    <input
                      type="text"
                      value={userSearch}
                      onChange={(e) => setUserSearch(e.target.value)}
                      placeholder="Search accounts by name or email..."
                      className="h-36 w-full rounded-control border border-line bg-canvas px-10 text-body text-primary placeholder:text-placeholder focus:border-line-focus focus:outline-none"
                    />
                  </div>
                  <span className="text-caption text-secondary">
                    Showing {filteredUsers.length} of {dashboard.users?.length ?? 0} accounts
                  </span>
                </div>

                {filteredUsers.length === 0 ? (
                  <div className="rounded-control border border-line p-24 text-center text-secondary">
                    No accounts matched your query.
                  </div>
                ) : (
                  <div className="flex flex-col divide-y divide-line rounded-control border border-line bg-canvas">
                    {filteredUsers.map((user: AdminUserRow) => {
                      const initials = getInitials(user.fullName, user.email);

                      return (
                        <div
                          key={user.id}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-10 p-14 transition-colors hover:bg-subtle/50"
                        >
                          <div className="flex items-center gap-12">
                            <div className="flex h-32 w-32 items-center justify-center rounded-full bg-subtle border border-line text-caption font-semibold text-primary">
                              {initials}
                            </div>
                            <div className="flex flex-col gap-2">
                              <span className="text-label-strong text-primary">
                                {user.fullName}
                              </span>
                              <span className="text-caption text-secondary">{user.email}</span>
                            </div>
                          </div>
                          <div className="flex items-center gap-10">
                            <span
                              className={`rounded px-8 py-2 text-eyebrow uppercase ${
                                user.platformRole === "admin"
                                  ? "bg-subtle text-primary border border-line font-medium"
                                  : "text-secondary"
                              }`}
                            >
                              {user.platformRole === "admin" ? "Platform Admin" : "Member"}
                            </span>
                            <span
                              className={`rounded px-6 py-2 text-caption ${
                                user.status === "active"
                                  ? "text-[#10b981]"
                                  : user.status === "disabled"
                                    ? "text-[#b42318]"
                                    : "text-secondary"
                              }`}
                            >
                              {user.status === "active"
                                ? "Active"
                                : user.status === "disabled"
                                  ? "Disabled"
                                  : "Setup in progress"}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* TAB: Storage & Security */}
            {activeTab === "storage" && (
              <div className="flex flex-col gap-16">
                <Notice title="Storage paths">
                  <div className="flex flex-col gap-4 text-body">
                    <div>
                      <span className="font-medium text-primary">Data Directory:</span>{" "}
                      <span className="text-secondary">{dashboard.dataDirectory}</span>
                    </div>
                    <div>
                      <span className="font-medium text-primary">SQLite Database:</span>{" "}
                      <span className="text-secondary">{dashboard.databasePath}</span>
                    </div>
                    <div>
                      <span className="font-medium text-primary">Setup Completed:</span>{" "}
                      <span className="text-secondary">
                        {formatInitializedAt(dashboard.initializedAt)}
                      </span>
                    </div>
                  </div>
                </Notice>

                <div className="rounded-control border border-line p-16">
                  <span className="text-label-strong text-primary">Security & Boundaries</span>
                  <div className="mt-8 flex flex-col gap-8 text-body text-secondary">
                    <div className="flex items-center gap-8">
                      <span className="h-6 w-6 rounded-full bg-[#10b981]" />
                      <span>
                        <strong className="text-primary">Origin Protection:</strong> Loopback &
                        localhost restricted with CSRF guard
                      </span>
                    </div>
                    <div className="flex items-center gap-8">
                      <span className="h-6 w-6 rounded-full bg-[#10b981]" />
                      <span>
                        <strong className="text-primary">Multi-Factor Authentication:</strong> TOTP
                        RFC 6238 and recovery code hashes encrypted
                      </span>
                    </div>
                    <div className="flex items-center gap-8">
                      <span className="h-6 w-6 rounded-full bg-[#10b981]" />
                      <span>
                        <strong className="text-primary">Team Isolation:</strong> Strict RBAC
                        multi-tenancy with join request policies
                      </span>
                    </div>
                  </div>
                </div>

                {import.meta.env.DEV && (
                  <div className="rounded-control border border-line p-16">
                    <span className="text-label-strong text-primary">
                      Development Administration
                    </span>
                    <p className="mt-4 text-body text-secondary">
                      Reset all local Tester database tables and re-issue a setup token. This action
                      is restricted to platform administrators in development mode.
                    </p>
                    <div className="mt-12">
                      <DevResetButton />
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB: Backup & Migration */}
            {activeTab === "backup" && <BackupMigrationTab />}

            {/* TAB: Policies & New Members */}
            {activeTab === "policies" && <PlatformPoliciesTab />}

            {/* TAB: Modules & Access (RBAC / Sidebar visibility) */}
            {activeTab === "modules" && <ModuleCapabilitiesTab />}

            {/* TAB: MCP Tools Testing */}
            {activeTab === "mcp" && <McpTestingSuite />}
          </>
        )}

        {/* Footer Navigation Actions */}
        <div className="flex items-center justify-between border-t border-line pt-14">
          <TextAction
            onPress={() => {
              void navigate({
                to: "/workspace",
                search: teamId ? { team: teamId } : {},
              });
            }}
          >
            ← Back to workspace
          </TextAction>
          <TextAction
            onPress={() => {
              void post("/api/auth/sign-out").finally(() => {
                invalidateAuthStatus();
                void navigate({ to: "/sign-in" });
              });
            }}
          >
            Sign out
          </TextAction>
        </div>
      </div>
    </AppLayout>
  );
}
