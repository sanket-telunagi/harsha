import {
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Play,
  RefreshCw,
  Square,
  Waypoints,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { Tunnel, UserTarget } from "@/features/tunnels";
import { formatDuration } from "../../lib/format";
import type { Environment, OperationScripts, TunnelRoute } from "./api";
import {
  ErrorText,
  fieldClass,
  primaryButton,
  quietButton,
  StudioDialog,
  secondaryButton,
} from "./dialog";
import { type OpenApiObject, type OperationRef, resolveVariables } from "./documents";
import { TUNNEL_TARGET_HEADER } from "./proxy-fetch";
import { runScript } from "./scripts/run";
import type { ScriptLog, ScriptTest } from "./scripts/types";

export interface RunnerDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  document: OpenApiObject | null;
  operations: OperationRef[];
  scripts: Record<string, OperationScripts>;
  environment: Environment | null;
  sessionOverrides: Record<string, string>;
  customFetch: typeof fetch;
  onVariablesChanged?: (changes: Record<string, string | null>) => void;
  userTargets?: UserTarget[];
  tunnels?: Tunnel[];
  routes?: TunnelRoute[];
}

export interface RunnerResultItem {
  id: string;
  iteration: number;
  operationKey: string;
  name: string;
  method: string;
  url: string;
  status: number;
  statusText: string;
  durationMs: number;
  tests: ScriptTest[];
  logs: ScriptLog[];
  error?: string | null;
  responseSnippet?: string;
}

function methodBadgeVariant(
  method: string,
): "good" | "info" | "warn" | "bad" | "purple" | "secondary" {
  switch (method.toLowerCase()) {
    case "get":
      return "good";
    case "post":
      return "info";
    case "put":
      return "warn";
    case "delete":
      return "bad";
    case "patch":
      return "purple";
    default:
      return "secondary";
  }
}

function statusBadgeVariant(status: number): "good" | "warn" | "bad" | "secondary" {
  if (status >= 200 && status < 300) return "good";
  if (status >= 300 && status < 400) return "warn";
  if (status >= 400 || status === 0) return "bad";
  return "secondary";
}

function interpolate(template: string, vars: Record<string, string>): string {
  const lowerMap: Record<string, string> = {};
  for (const [k, v] of Object.entries(vars)) {
    lowerMap[k.toLowerCase()] = v;
  }
  return template.replace(/\{\{\s*([^{}\s]+)\s*\}\}/g, (match, k) => {
    const direct = vars[k];
    if (direct !== undefined) return direct;
    const lower = lowerMap[k.toLowerCase()];
    if (lower !== undefined) return lower;
    return match;
  });
}

export function RunnerDialog({
  isOpen,
  onOpenChange,
  document,
  operations,
  scripts,
  environment,
  sessionOverrides,
  customFetch,
  onVariablesChanged,
  userTargets,
  tunnels,
  routes,
}: RunnerDialogProps) {
  const [selectedRoute, setSelectedRoute] = useState<string>("default");
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [iterations, setIterations] = useState<number>(1);
  const [delayMs, setDelayMs] = useState<number>(100);
  const [stopOnError, setStopOnError] = useState<boolean>(false);

  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [currentProgress, setCurrentProgress] = useState<{
    iteration: number;
    index: number;
    total: number;
  }>({
    iteration: 1,
    index: 0,
    total: 0,
  });
  const [results, setResults] = useState<RunnerResultItem[]>([]);
  const [expandedRowId, setExpandedRowId] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<"all" | "passed" | "failed">("all");
  const abortRef = useRef<boolean>(false);

  useEffect(() => {
    if (isOpen) {
      setSelectedKeys(new Set(operations.map((op) => op.key)));
      setResults([]);
      setIsRunning(false);
      abortRef.current = false;
    }
  }, [isOpen, operations]);

  const toggleKey = (key: string) => {
    setSelectedKeys((curr) => {
      const next = new Set(curr);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const selectedOperations = useMemo(() => {
    return operations.filter((op) => selectedKeys.has(op.key));
  }, [operations, selectedKeys]);

  const handleStop = () => {
    abortRef.current = true;
    setIsRunning(false);
  };

  const handleRun = async () => {
    if (selectedOperations.length === 0 || iterations < 1) return;

    setIsRunning(true);
    abortRef.current = false;
    setResults([]);

    const totalSteps = selectedOperations.length * iterations;
    let completedSteps = 0;

    const currentVars: Record<string, string> = {
      ...resolveVariables(environment, sessionOverrides),
    };

    const aggregatedChanges: Record<string, string | null> = {};

    for (let iter = 1; iter <= iterations; iter++) {
      if (abortRef.current) break;

      for (let opIdx = 0; opIdx < selectedOperations.length; opIdx++) {
        if (abortRef.current) break;

        const op = selectedOperations[opIdx];
        if (!op) continue;

        setCurrentProgress({
          iteration: iter,
          index: completedSteps + 1,
          total: totalSteps,
        });

        const opScripts = scripts[op.key];

        let fallbackOrigin = "";
        if (selectedRoute && selectedRoute !== "default") {
          const r = routes?.find((route) => route.targetId === selectedRoute);
          const t = userTargets?.find((target) => target.id === selectedRoute);
          if (r?.origin) {
            fallbackOrigin = r.origin.replace(/\/+$/, "");
          } else if (t) {
            fallbackOrigin = `${t.protocol || "http"}://${t.name.toLowerCase().replace(/\s+/g, "-")}.internal`;
          }
        } else if (routes && routes.length > 0 && routes[0]?.origin) {
          fallbackOrigin = routes[0].origin.replace(/\/+$/, "");
        } else if (
          document?.servers &&
          Array.isArray(document.servers) &&
          document.servers[0]?.url
        ) {
          fallbackOrigin = (document.servers[0].url as string).replace(/\/+$/, "");
        }

        const urlStr = op.path.startsWith("http")
          ? op.path
          : fallbackOrigin
            ? `${fallbackOrigin}${op.path}`
            : currentVars["BASE_URL"] || currentVars["base_url"]
              ? `{{BASE_URL}}${op.path}`
              : op.path;

        let resolvedUrl = interpolate(urlStr, currentVars);
        if (/^\{\{base_?url\}\}/i.test(resolvedUrl)) {
          if (fallbackOrigin) {
            resolvedUrl = resolvedUrl.replace(/^\{\{base_?url\}\}/i, fallbackOrigin);
          }
        }
        if (resolvedUrl.startsWith("/") && fallbackOrigin) {
          resolvedUrl = `${fallbackOrigin}${resolvedUrl}`;
        }

        if (opScripts?.preRequest?.trim()) {
          try {
            const preOut = await runScript({
              phase: "pre-request",
              code: opScripts.preRequest,
              requestName: op.summary || `${op.method.toUpperCase()} ${op.path}`,
              variables: currentVars,
              request: {
                method: op.method.toUpperCase(),
                url: resolvedUrl,
                headers: [["Accept", "application/json"]],
                body: null,
              },
              response: null,
            });

            if (preOut.variables) {
              for (const [vk, vv] of Object.entries(preOut.variables)) {
                if (vv === null) delete currentVars[vk];
                else currentVars[vk] = vv;
                aggregatedChanges[vk] = vv;
              }
              resolvedUrl = interpolate(urlStr, currentVars);
            }
          } catch {
            // Ignore
          }
        }

        const startTime = performance.now();
        let status = 0;
        let statusText = "Network Error";
        let responseBody = "";
        let durationMs = 0;
        let errorMsg: string | null = null;
        const responseHeaders: [string, string][] = [];

        try {
          const runHeaders: Record<string, string> = { Accept: "application/json" };
          if (selectedRoute && selectedRoute !== "default") {
            runHeaders[TUNNEL_TARGET_HEADER] = selectedRoute;
          }
          const res = await customFetch(resolvedUrl, {
            method: op.method.toUpperCase(),
            headers: runHeaders,
          });
          durationMs = Math.round(performance.now() - startTime);
          status = res.status;
          statusText = res.statusText || (res.status === 200 ? "OK" : "");
          responseBody = await res.text();
          res.headers.forEach((v, k) => responseHeaders.push([k, v]));
        } catch (err: any) {
          durationMs = Math.round(performance.now() - startTime);
          errorMsg = err.message || "Failed to fetch response";
        }

        let postTests: ScriptTest[] = [];
        let postLogs: ScriptLog[] = [];
        if (opScripts?.postResponse?.trim() && status > 0) {
          try {
            const postOut = await runScript({
              phase: "post-response",
              code: opScripts.postResponse,
              requestName: op.summary || `${op.method.toUpperCase()} ${op.path}`,
              variables: currentVars,
              request: {
                method: op.method.toUpperCase(),
                url: resolvedUrl,
                headers: [["Accept", "application/json"]],
                body: null,
              },
              response: {
                status,
                statusText,
                headers: responseHeaders,
                body: responseBody,
                bodyTruncated: false,
                responseTimeMs: durationMs,
                sizeBytes: responseBody.length,
              },
            });

            postTests = postOut.tests || [];
            postLogs = postOut.logs || [];

            if (postOut.variables) {
              for (const [vk, vv] of Object.entries(postOut.variables)) {
                if (vv === null) delete currentVars[vk];
                else currentVars[vk] = vv;
                aggregatedChanges[vk] = vv;
              }
            }
          } catch (err: any) {
            postTests.push({
              name: "Post-response script execution",
              passed: false,
              skipped: false,
              error: err.message,
            });
          }
        }

        const itemResult: RunnerResultItem = {
          id: `res-${iter}-${op.key}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          iteration: iter,
          operationKey: op.key,
          name: op.summary || `${op.method.toUpperCase()} ${op.path}`,
          method: op.method.toUpperCase(),
          url: resolvedUrl,
          status,
          statusText,
          durationMs,
          tests: postTests,
          logs: postLogs,
          error: errorMsg,
          responseSnippet: responseBody.slice(0, 300),
        };

        setResults((prev) => [...prev, itemResult]);
        completedSteps++;

        if (stopOnError && (status === 0 || status >= 400 || postTests.some((t) => !t.passed))) {
          abortRef.current = true;
          break;
        }

        if (delayMs > 0 && completedSteps < totalSteps && !abortRef.current) {
          await new Promise((r) => setTimeout(r, delayMs));
        }
      }
    }

    if (Object.keys(aggregatedChanges).length > 0 && onVariablesChanged) {
      onVariablesChanged(aggregatedChanges);
    }

    setIsRunning(false);
  };

  const stats = useMemo(() => {
    const totalRuns = results.length;
    let passedTests = 0;
    let failedTests = 0;
    let totalMs = 0;

    for (const r of results) {
      totalMs += r.durationMs;
      for (const t of r.tests) {
        if (t.passed) passedTests++;
        else failedTests++;
      }
    }

    const avgMs = totalRuns > 0 ? Math.round(totalMs / totalRuns) : 0;
    return { totalRuns, passedTests, failedTests, avgMs, totalMs };
  }, [results]);

  const filteredResults = useMemo(() => {
    if (filterMode === "all") return results;
    if (filterMode === "passed") {
      return results.filter(
        (r) => r.status >= 200 && r.status < 400 && !r.tests.some((t) => !t.passed),
      );
    }
    return results.filter(
      (r) => r.status >= 400 || r.status === 0 || r.tests.some((t) => !t.passed),
    );
  }, [results, filterMode]);

  const handleExportJson = () => {
    const dataStr = JSON.stringify(
      {
        timestamp: new Date().toISOString(),
        document: (document as any)?.info?.title || "API Collection",
        stats,
        results,
      },
      null,
      2,
    );
    const blob = new Blob([dataStr], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = window.document.createElement("a");
    a.href = url;
    a.download = `collection-run-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <StudioDialog
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      title="Collection Runner"
      description="Run a sequence of requests for multiple iterations, execute pre/post test assertions, and verify endpoint stability."
      widthClass="max-w-4xl"
    >
      {(close) => (
        <div className="flex min-h-0 min-w-0 flex-col gap-12">
          {/* Top Config & Controls Card */}
          <div className="rounded-control border border-line bg-subtle/20 p-12">
            <div className="flex flex-wrap items-center justify-between gap-12">
              <div className="flex flex-wrap items-center gap-12">
                <label className="flex items-center gap-6 text-caption text-secondary">
                  <span className="font-medium text-primary">Iterations:</span>
                  <input
                    type="number"
                    min="1"
                    max="50"
                    disabled={isRunning}
                    value={iterations}
                    onChange={(e) => setIterations(Math.max(1, Number(e.target.value) || 1))}
                    className="h-28 w-56 rounded-md border border-line bg-field px-6 text-caption text-primary outline-none focus:border-line-focus"
                  />
                </label>

                <label className="flex items-center gap-6 text-caption text-secondary">
                  <span className="font-medium text-primary">Delay:</span>
                  <select
                    disabled={isRunning}
                    value={delayMs}
                    onChange={(e) => setDelayMs(Number(e.target.value))}
                    className="h-28 rounded-md border border-line bg-field px-6 text-caption text-primary outline-none focus:border-line-focus"
                  >
                    <option value={0}>0 ms</option>
                    <option value={50}>50 ms</option>
                    <option value={100}>100 ms</option>
                    <option value={250}>250 ms</option>
                    <option value={500}>500 ms</option>
                    <option value={1000}>1000 ms</option>
                  </select>
                </label>

                <label className="flex items-center gap-6 cursor-pointer text-caption text-secondary">
                  <input
                    type="checkbox"
                    disabled={isRunning}
                    checked={stopOnError}
                    onChange={(e) => setStopOnError(e.target.checked)}
                    className="size-14 rounded"
                  />
                  <span>Stop on error</span>
                </label>
              </div>

              <div className="flex items-center gap-8">
                <div className="flex items-center gap-4">
                  <Waypoints
                    className={`size-14 ${selectedRoute !== "default" ? "text-emerald-500" : "text-secondary"}`}
                  />
                  <select
                    disabled={isRunning}
                    value={selectedRoute}
                    onChange={(e) => setSelectedRoute(e.target.value)}
                    className="h-28 max-w-160 truncate rounded-md border border-line bg-field px-6 text-caption text-primary outline-none focus:border-line-focus"
                    title="Routing: Direct Egress or SSH Tunnel"
                  >
                    <option value="default">&#x1F310; Direct Egress</option>
                    {(() => {
                      const activeTunnels = (tunnels || []).filter((t) => t.enabled);
                      const httpTargets = (userTargets || []).filter(
                        (t) => t.protocol === "http" || t.protocol === "https",
                      );
                      const dbTargets = (userTargets || []).filter(
                        (t) => t.protocol !== "http" && t.protocol !== "https",
                      );
                      return (
                        <>
                          {activeTunnels.length > 0 && (
                            <optgroup label="SSH Bastion Tunnels (Dynamic Egress &mdash; Any URL)">
                              {activeTunnels.map((t) => (
                                <option key={`tunnel:${t.id}`} value={`tunnel:${t.id}`}>
                                  &#x1F512; {t.name} (Dynamic Bastion Egress)
                                </option>
                              ))}
                            </optgroup>
                          )}
                          {httpTargets.length > 0 && (
                            <optgroup label="SSH Pre-configured Targets (HTTP)">
                              {httpTargets.map((t) => (
                                <option key={t.id} value={t.id}>
                                  &#x1F3AF; {t.name} ({t.tunnelName}) &bull; {t.environment}
                                </option>
                              ))}
                            </optgroup>
                          )}
                          {dbTargets.length > 0 && (
                            <optgroup label="Database & TCP Targets (Non-HTTP)">
                              {dbTargets.map((t) => (
                                <option key={t.id} value={t.id} disabled>
                                  &#x26A0;&#xFE0F; {t.name} [{t.protocol.toUpperCase()}] &mdash;
                                  Database only
                                </option>
                              ))}
                            </optgroup>
                          )}
                        </>
                      );
                    })()}
                  </select>
                </div>

                {environment && (
                  <Badge variant="secondary" className="font-mono">
                    {environment.name}
                  </Badge>
                )}

                {isRunning ? (
                  <button
                    type="button"
                    onClick={handleStop}
                    className="flex h-32 items-center gap-6 rounded-control bg-error px-12 text-label font-medium text-white hover:opacity-90"
                  >
                    <Square className="size-12 fill-current" />
                    Stop Run
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={selectedOperations.length === 0}
                    onClick={() => void handleRun()}
                    className={primaryButton}
                  >
                    <Play className="size-12 fill-current" />
                    Run {selectedOperations.length} Requests
                  </button>
                )}
              </div>
            </div>

            {/* Live Progress Bar */}
            {isRunning && (
              <div className="mt-12 flex flex-col gap-4">
                <div className="flex items-center justify-between text-caption text-secondary">
                  <span>
                    Iteration {currentProgress.iteration} of {iterations} • Request{" "}
                    {currentProgress.index} of {currentProgress.total}
                  </span>
                  <span className="font-mono font-medium text-primary">
                    {currentProgress.total > 0
                      ? Math.round((currentProgress.index / currentProgress.total) * 100)
                      : 0}
                    %
                  </span>
                </div>
                <div className="h-6 w-full overflow-hidden rounded-full bg-subtle">
                  <div
                    className="h-full bg-action transition-[color,background-color,border-color,opacity,transform] duration-150"
                    style={{
                      width: `${currentProgress.total > 0 ? (currentProgress.index / currentProgress.total) * 100 : 0}%`,
                    }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Results Summary Bar */}
          {results.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-8">
              <div className="rounded-control border border-line bg-canvas p-8 text-center">
                <div className="text-caption text-secondary">Executed</div>
                <div className="text-label-strong font-mono text-primary mt-2">
                  {stats.totalRuns}
                </div>
              </div>
              <div className="rounded-control border border-line bg-canvas p-8 text-center">
                <div className="text-caption text-secondary">Passed Tests</div>
                <div className="text-label-strong font-mono text-emerald-600 dark:text-emerald-400 mt-2">
                  {stats.passedTests}
                </div>
              </div>
              <div className="rounded-control border border-line bg-canvas p-8 text-center">
                <div className="text-caption text-secondary">Failed Tests</div>
                <div className="text-label-strong font-mono text-error mt-2">
                  {stats.failedTests}
                </div>
              </div>
              <div className="rounded-control border border-line bg-canvas p-8 text-center">
                <div className="text-caption text-secondary">Avg Latency</div>
                <div className="text-label-strong font-mono text-primary mt-2">
                  {stats.avgMs} ms
                </div>
              </div>
              <div className="rounded-control border border-line bg-canvas p-8 text-center">
                <div className="text-caption text-secondary">Total Time</div>
                <div className="text-label-strong font-mono text-primary mt-2">
                  {(stats.totalMs / 1000).toFixed(2)} s
                </div>
              </div>
            </div>
          )}

          {/* Main Area: Split between Request Selection or Execution Results */}
          {results.length === 0 ? (
            <fieldset className="flex min-h-0 flex-col gap-6">
              <legend className="flex w-full items-center justify-between text-label font-medium text-primary mb-4">
                <span>
                  Select Requests ({selectedOperations.length}/{operations.length})
                </span>
                <span className="flex gap-8 text-caption">
                  <button
                    type="button"
                    onClick={() => setSelectedKeys(new Set(operations.map((op) => op.key)))}
                    className="text-secondary hover:text-primary transition-colors"
                  >
                    Select All
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedKeys(new Set())}
                    className="text-secondary hover:text-primary transition-colors"
                  >
                    Deselect All
                  </button>
                </span>
              </legend>

              <div className="max-h-[260px] overflow-y-auto rounded-control border border-line bg-field/30">
                {operations.map((op) => (
                  <label
                    key={op.key}
                    className="flex cursor-pointer items-center gap-10 border-b border-line px-10 py-8 last:border-b-0 hover:bg-subtle transition-colors"
                  >
                    <input
                      type="checkbox"
                      checked={selectedKeys.has(op.key)}
                      onChange={() => toggleKey(op.key)}
                      className="size-14 shrink-0 rounded"
                    />
                    <Badge
                      variant={methodBadgeVariant(op.method)}
                      className="w-52 shrink-0 font-mono text-[11px] justify-center uppercase"
                    >
                      {op.method}
                    </Badge>
                    <span className="min-w-0 flex-1 truncate font-mono text-caption text-primary">
                      {op.summary || op.path}
                    </span>
                    <span className="shrink-0 font-mono text-[11px] text-secondary">{op.path}</span>
                  </label>
                ))}
                {operations.length === 0 && (
                  <div className="p-16 text-center text-caption text-secondary">
                    No requests found in this collection.
                  </div>
                )}
              </div>
            </fieldset>
          ) : (
            <div className="flex min-h-0 flex-col gap-8">
              {/* Filter Tabs & Export */}
              <div className="flex items-center justify-between border-b border-line pb-6">
                <div className="flex items-center gap-6">
                  {(
                    [
                      ["all", `All (${results.length})`],
                      ["passed", `Passed`],
                      [
                        "failed",
                        `Failed (${results.filter((r) => r.status >= 400 || r.status === 0 || r.tests.some((t) => !t.passed)).length})`,
                      ],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setFilterMode(mode)}
                      className={`rounded px-8 py-3 text-caption font-medium transition-colors ${
                        filterMode === mode
                          ? "bg-subtle text-primary shadow-xs"
                          : "text-secondary hover:text-primary"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-6">
                  <button
                    type="button"
                    onClick={handleExportJson}
                    className={`${secondaryButton} h-28 text-caption`}
                    title="Export test run results as JSON"
                  >
                    <Download className="size-12" />
                    Export JSON
                  </button>
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() => void handleRun()}
                    className={`${secondaryButton} h-28 text-caption`}
                    title="Rerun this collection"
                  >
                    <RefreshCw className="size-12" />
                    Run Again
                  </button>
                </div>
              </div>

              {/* Results Table */}
              <div className="max-h-[260px] overflow-y-auto rounded-control border border-line bg-canvas">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-40 text-center font-mono">#</TableHead>
                      <TableHead className="w-64">Method</TableHead>
                      <TableHead>Request</TableHead>
                      <TableHead className="w-80">Status</TableHead>
                      <TableHead className="w-70 text-right">Time</TableHead>
                      <TableHead className="w-90 text-right">Tests</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredResults.map((r, idx) => {
                      const isExpanded = expandedRowId === r.id;
                      const allPassed =
                        r.status >= 200 && r.status < 400 && !r.tests.some((t) => !t.passed);
                      const failedCount = r.tests.filter((t) => !t.passed).length;

                      return (
                        <tr key={r.id} className="contents">
                          <TableRow
                            onClick={() => setExpandedRowId(isExpanded ? null : r.id)}
                            className="cursor-pointer hover:bg-subtle/50"
                          >
                            <TableCell className="text-center font-mono text-[11px] text-secondary">
                              <div className="flex items-center justify-center gap-2">
                                {isExpanded ? (
                                  <ChevronDown className="size-12" />
                                ) : (
                                  <ChevronRight className="size-12" />
                                )}
                                <span>
                                  {r.iteration}.{idx + 1}
                                </span>
                              </div>
                            </TableCell>
                            <TableCell>
                              <Badge
                                variant={methodBadgeVariant(r.method)}
                                className="w-48 font-mono text-[11px] justify-center uppercase"
                              >
                                {r.method}
                              </Badge>
                            </TableCell>
                            <TableCell className="min-w-0">
                              <div className="truncate font-medium text-caption text-primary">
                                {r.name}
                              </div>
                              <div className="truncate font-mono text-[11px] text-secondary">
                                {r.url}
                              </div>
                            </TableCell>
                            <TableCell>
                              <Badge
                                variant={statusBadgeVariant(r.status)}
                                className="font-mono text-[11px]"
                              >
                                {r.status || "ERR"} {r.statusText}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right font-mono text-[11px] text-secondary">
                              {formatDuration(r.durationMs)}
                            </TableCell>
                            <TableCell className="text-right">
                              {r.tests.length === 0 ? (
                                <span className="text-[11px] text-secondary font-mono">—</span>
                              ) : allPassed ? (
                                <Badge variant="good" className="text-[11px]">
                                  {r.tests.length}/{r.tests.length} pass
                                </Badge>
                              ) : (
                                <Badge variant="bad" className="text-[11px]">
                                  {failedCount} fail
                                </Badge>
                              )}
                            </TableCell>
                          </TableRow>

                          {isExpanded && (
                            <TableRow className="bg-subtle/20 border-b border-line">
                              <TableCell colSpan={6} className="p-10">
                                <div className="flex flex-col gap-8 rounded-control border border-line bg-canvas p-10 text-caption">
                                  <div className="flex items-center justify-between text-secondary">
                                    <span className="font-medium text-primary">
                                      Resolved Endpoint:
                                    </span>
                                    <span className="font-mono text-[11px] break-all">{r.url}</span>
                                  </div>

                                  {r.error && (
                                    <div className="rounded border border-red-500/30 bg-red-500/10 p-6 text-error font-mono text-[11px]">
                                      {r.error}
                                    </div>
                                  )}

                                  {r.tests.length > 0 && (
                                    <div className="flex flex-col gap-4">
                                      <div className="font-medium text-primary">Test Results:</div>
                                      <div className="flex flex-col gap-2">
                                        {r.tests.map((t, tidx) => (
                                          <div
                                            key={tidx}
                                            className={`flex items-start gap-6 rounded px-6 py-4 text-[11px] ${
                                              t.passed
                                                ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                                : "bg-red-500/10 text-error"
                                            }`}
                                          >
                                            {t.passed ? (
                                              <Check className="size-12 shrink-0 mt-2 text-emerald-600" />
                                            ) : (
                                              <X className="size-12 shrink-0 mt-2 text-error" />
                                            )}
                                            <div className="min-w-0 flex-1">
                                              <span className="font-medium">{t.name}</span>
                                              {t.error && (
                                                <p className="mt-2 font-mono text-[11px] text-error">
                                                  {t.error}
                                                </p>
                                              )}
                                            </div>
                                          </div>
                                        ))}
                                      </div>
                                    </div>
                                  )}

                                  {r.responseSnippet && (
                                    <div className="flex flex-col gap-2">
                                      <div className="font-medium text-secondary">
                                        Response Snippet:
                                      </div>
                                      <pre className="max-h-80 overflow-y-auto rounded border border-line bg-subtle/50 p-6 font-mono text-[11px] text-primary">
                                        {r.responseSnippet}
                                      </pre>
                                    </div>
                                  )}
                                </div>
                              </TableCell>
                            </TableRow>
                          )}
                        </tr>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}

          {/* Dialog Action Buttons */}
          <div className="flex shrink-0 justify-end gap-8 pt-4 border-t border-line">
            <button type="button" onClick={close} className={secondaryButton}>
              Close
            </button>
          </div>
        </div>
      )}
    </StudioDialog>
  );
}
