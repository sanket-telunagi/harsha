import Editor from "@monaco-editor/react";
import "@/features/databases/monaco-setup";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  FolderPlus,
  HardDrive,
  Layers,
  Pencil,
  PlayCircle,
  Plus,
  RefreshCw,
  Save,
  Search,
  Send,
  Sparkles,
  Terminal,
  Trash2,
  Waypoints,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { PromptDialog } from "@/components/ui/prompt-dialog";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { Tunnel, UserTarget } from "@/features/tunnels";
import { cn } from "@/lib/utils";
import { formatBytes, formatDuration } from "../../lib/format";
import type { Environment, OperationScripts, TunnelRoute } from "./api";
import { fieldClass, primaryButton, quietButton, secondaryButton } from "./dialog";
import {
  isRecord,
  type OpenApiObject,
  type OperationRef,
  operationKey,
  resolveVariables,
} from "./documents";
import { JsonTreeViewer } from "./json-tree-viewer";
import { OPERATION_HEADER, OPERATION_LABEL_HEADER, TUNNEL_TARGET_HEADER } from "./proxy-fetch";
import { RunnerDialog } from "./runner-dialog";
import { runScript } from "./scripts/run";
import type { ScriptLog, ScriptOutput, ScriptTest } from "./scripts/types";
import { useDarkMode } from "./use-dark-mode";

export interface WorkbenchParam {
  id: string;
  key: string;
  value: string;
  description: string;
  enabled: boolean;
}

export interface WorkbenchHeader {
  id: string;
  name: string;
  value: string;
  enabled: boolean;
}

export type AuthType = "none" | "bearer" | "basic" | "apikey";

export interface WorkbenchAuth {
  type: AuthType;
  bearerToken: string;
  basicUser: string;
  basicPass: string;
  apiKeyName: string;
  apiKeyValue: string;
  apiKeyIn: "header" | "query";
}

export type BodyType = "none" | "json" | "text" | "form";

export interface WorkbenchRequest {
  id: string;
  title: string;
  method: string;
  url: string;
  params: WorkbenchParam[];
  headers: WorkbenchHeader[];
  auth: WorkbenchAuth;
  bodyType: BodyType;
  bodyContent: string;
  formParams: WorkbenchParam[];
  preRequestScript: string;
  postResponseScript: string;
  isDirty?: boolean;
  operationKey?: string;
  selectedRoute?: string;
}

export interface WorkbenchResponse {
  status: number;
  statusText: string;
  headers: [string, string][];
  body: string;
  durationMs: number;
  sizeBytes: number;
  testResults: ScriptTest[];
  logs: ScriptLog[];
  error?: string | null;
}

export interface WorkbenchProps {
  document: OpenApiObject | null;
  operations: OperationRef[];
  scripts: Record<string, OperationScripts>;
  environment: Environment | null;
  sessionOverrides: Record<string, string>;
  customFetch: typeof fetch;
  onSaveOperation?: (key: string, request: WorkbenchRequest) => string | null | void;
  onRenameOperation?: (key: string, newTitle: string) => void;
  onDeleteOperation?: (key: string) => void;
  onVariablesChanged?: (changes: Record<string, string | null>) => void;
  canWrite: boolean;
  userTargets?: UserTarget[];
  tunnels?: Tunnel[];
  routes?: TunnelRoute[];
  collectionTitle?: string;
  onOpenCreateCollection?: () => void;
  onOpenRenameCollection?: () => void;
  externalRequest?: WorkbenchRequest | null;
  onClearExternalRequest?: () => void;
}

const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"] as const;

function methodColorClass(method: string): string {
  switch (method.toUpperCase()) {
    case "GET":
      return "text-[#10b981]";
    case "POST":
      return "text-[#3b82f6]";
    case "PUT":
      return "text-[#f59e0b]";
    case "DELETE":
      return "text-[#ef4444]";
    case "PATCH":
      return "text-[#8b5cf6]";
    default:
      return "text-secondary";
  }
}

function interpolateVariables(template: string, variables: Record<string, string>): string {
  const lowerMap: Record<string, string> = {};
  for (const [k, v] of Object.entries(variables)) {
    lowerMap[k.toLowerCase()] = v;
  }
  return template.replace(/\{\{\s*([^{}\s]+)\s*\}\}/g, (match, key) => {
    const direct = variables[key];
    if (direct !== undefined) return direct;
    const lower = lowerMap[key.toLowerCase()];
    if (lower !== undefined) return lower;
    return match;
  });
}

function parseQueryParamsFromUrl(urlStr: string): WorkbenchParam[] {
  try {
    const qIndex = urlStr.indexOf("?");
    if (qIndex === -1) return [];
    const query = urlStr.slice(qIndex + 1);
    const searchParams = new URLSearchParams(query);
    const params: WorkbenchParam[] = [];
    let idx = 1;
    searchParams.forEach((val, key) => {
      params.push({
        id: `p-${idx++}-${Date.now()}`,
        key,
        value: val,
        description: "",
        enabled: true,
      });
    });
    return params;
  } catch {
    return [];
  }
}

function buildUrlWithParams(baseUrl: string, params: WorkbenchParam[]): string {
  const qIndex = baseUrl.indexOf("?");
  const pathPart = qIndex === -1 ? baseUrl : baseUrl.slice(0, qIndex);
  const activeParams = params.filter((p) => p.enabled && p.key.trim());
  if (activeParams.length === 0) return pathPart;
  const searchParams = new URLSearchParams();
  for (const p of activeParams) {
    searchParams.append(p.key.trim(), p.value);
  }
  return `${pathPart}?${searchParams.toString()}`;
}

function createBlankRequest(id: string, name = "New Request"): WorkbenchRequest {
  return {
    id,
    title: name,
    method: "GET",
    url: "https://httpbin.org/get",
    params: [],
    headers: [
      { id: "h1", name: "Accept", value: "application/json", enabled: true },
      { id: "h2", name: "User-Agent", value: "Tester/1.0", enabled: true },
    ],
    auth: {
      type: "none",
      bearerToken: "",
      basicUser: "",
      basicPass: "",
      apiKeyName: "",
      apiKeyValue: "",
      apiKeyIn: "header",
    },
    bodyType: "none",
    bodyContent: '{\n  "message": "hello tester"\n}',
    formParams: [],
    preRequestScript:
      "// Runs before request is sent\n// Example: pm.environment.set('timestamp', Date.now());\n",
    postResponseScript: `// Post-response tests\npm.test("Status code is 200", () => {\n  pm.response.to.have.status(200);\n});\n`,
    isDirty: false,
  };
}
export function Workbench({
  document,
  operations,
  scripts,
  environment,
  sessionOverrides,
  customFetch,
  onSaveOperation,
  onRenameOperation,
  onDeleteOperation,
  onVariablesChanged,
  canWrite,
  userTargets,
  tunnels,
  routes,
  collectionTitle,
  onOpenCreateCollection,
  onOpenRenameCollection,
  externalRequest,
  onClearExternalRequest,
}: WorkbenchProps) {
  const dark = useDarkMode();
  const [tabs, setTabs] = useState<WorkbenchRequest[]>([
    createBlankRequest("tab-1", "Default Request"),
  ]);
  const [activeTabId, setActiveTabId] = useState<string>("tab-1");
  const [searchFilter, setSearchFilter] = useState("");
  const [requestSubTab, setRequestSubTab] = useState<
    "params" | "headers" | "auth" | "body" | "pre" | "tests"
  >("params");
  const [responseSubTab, setResponseSubTab] = useState<"body" | "headers" | "tests" | "logs">(
    "body",
  );
  const [responseViewMode, setResponseViewMode] = useState<"tree" | "table" | "pretty" | "raw">(
    "tree",
  );
  const [responses, setResponses] = useState<Record<string, WorkbenchResponse>>({});
  const [loadingMap, setLoadingMap] = useState<Record<string, boolean>>({});
  const [copiedResponse, setCopiedResponse] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [runnerOpen, setRunnerOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<{ key: string; current: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ key: string; label: string } | null>(null);

  useEffect(() => {
    if (externalRequest) {
      setTabs((prev) => {
        const existingIdx = prev.findIndex((t) => t.id === externalRequest.id);
        if (existingIdx !== -1) {
          return prev.map((t, i) => (i === existingIdx ? externalRequest : t));
        }
        return [...prev, externalRequest];
      });
      setActiveTabId(externalRequest.id);
      onClearExternalRequest?.();
    }
  }, [externalRequest, onClearExternalRequest]);

  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());

  const activeRequest = useMemo(() => {
    return tabs.find((t) => t.id === activeTabId) ?? tabs[0] ?? createBlankRequest("fallback");
  }, [tabs, activeTabId]);

  const activeResponse = useMemo(() => {
    return activeRequest ? responses[activeRequest.id] : undefined;
  }, [responses, activeRequest]);

  const isLoading = activeRequest ? Boolean(loadingMap[activeRequest.id]) : false;

  const currentVariables = useMemo(() => {
    return resolveVariables(environment, sessionOverrides);
  }, [environment, sessionOverrides]);

  const resolvedRuntimeUrl = useMemo(() => {
    if (!activeRequest) return "";
    let u = interpolateVariables(activeRequest.url.trim(), currentVariables);
    let fallbackOrigin = "";
    if (activeRequest.selectedRoute && activeRequest.selectedRoute !== "default") {
      const r = routes?.find((route) => route.targetId === activeRequest.selectedRoute);
      const t = userTargets?.find((target) => target.id === activeRequest.selectedRoute);
      if (r?.origin) fallbackOrigin = r.origin.replace(/\/+$/, "");
      else if (t)
        fallbackOrigin = `${t.protocol || "http"}://${t.name.toLowerCase().replace(/\s+/g, "-")}.internal`;
    } else if (routes && routes.length > 0 && routes[0]?.origin) {
      fallbackOrigin = routes[0].origin.replace(/\/+$/, "");
    } else if (document?.servers && Array.isArray(document.servers) && document.servers[0]?.url) {
      fallbackOrigin = (document.servers[0].url as string).replace(/\/+$/, "");
    }
    if (/^\{\{base_?url\}\}/i.test(u) && fallbackOrigin) {
      u = u.replace(/^\{\{base_?url\}\}/i, fallbackOrigin);
    }
    return u;
  }, [activeRequest, currentVariables, routes, userTargets, document]);

  const openOperationAsTab = useCallback(
    (op: OperationRef) => {
      const existing = tabs.find((t) => t.operationKey === op.key);
      if (existing) {
        setActiveTabId(existing.id);
        return;
      }

      const opScripts = scripts[op.key];
      const serverUrl =
        document?.servers && Array.isArray(document.servers) && document.servers[0]?.url
          ? (document.servers[0].url as string).replace(/\/+$/, "")
          : "";
      const initialUrl = op.path.startsWith("http")
        ? op.path
        : serverUrl
          ? `${serverUrl}${op.path}`
          : currentVariables["BASE_URL"] || currentVariables["base_url"]
            ? `{{BASE_URL}}${op.path}`
            : op.path;
      const newTab: WorkbenchRequest = {
        id: `tab-op-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: op.summary || `${op.method.toUpperCase()} ${op.path}`,
        method: op.method.toUpperCase(),
        url: initialUrl,
        params: [],
        headers: [{ id: "h1", name: "Accept", value: "application/json", enabled: true }],
        auth: {
          type: "none",
          bearerToken: "{{AUTH_TOKEN}}",
          basicUser: "",
          basicPass: "",
          apiKeyName: "x-api-key",
          apiKeyValue: "{{API_KEY}}",
          apiKeyIn: "header",
        },
        bodyType: op.method === "get" || op.method === "delete" ? "none" : "json",
        bodyContent: "{\n  \n}",
        formParams: [],
        preRequestScript: opScripts?.preRequest ?? "// Pre-request script\n",
        postResponseScript:
          opScripts?.postResponse ??
          `pm.test("Status code is 200", () => {\n  pm.response.to.have.status(200);\n});\n`,
        operationKey: op.key,
        isDirty: false,
      };

      setTabs((current) => [...current, newTab]);
      setActiveTabId(newTab.id);
    },
    [tabs, scripts],
  );

  const updateActiveRequest = useCallback(
    (updater: (prev: WorkbenchRequest) => WorkbenchRequest) => {
      setTabs((current) =>
        current.map((tab) => {
          if (tab.id !== activeTabId) return tab;
          const updated = updater(tab);
          return { ...updated, isDirty: true };
        }),
      );
    },
    [activeTabId],
  );

  const handleSaveActiveRequest = useCallback(() => {
    if (!onSaveOperation || !canWrite || !activeRequest) return;
    let pathOnly = activeRequest.url.trim().split("?")[0] || "/";
    try {
      if (/^https?:\/\//i.test(pathOnly)) {
        pathOnly = new URL(pathOnly).pathname || "/";
      }
    } catch {}
    pathOnly = pathOnly.replace(/^\{\{[^}]+\}\}/i, "");
    if (!pathOnly.startsWith("/")) pathOnly = "/" + pathOnly;
    const canonicalKey = operationKey(activeRequest.method, pathOnly);
    const opKey = activeRequest.operationKey || canonicalKey;
    const savedKey = onSaveOperation(opKey, activeRequest);
    if (typeof savedKey === "string" && savedKey) {
      updateActiveRequest((p) => ({ ...p, operationKey: savedKey, isDirty: false }));
    } else {
      updateActiveRequest((p) => ({ ...p, operationKey: canonicalKey, isDirty: false }));
    }
    setSaveSuccess(true);
    setTimeout(() => setSaveSuccess(false), 2000);
  }, [onSaveOperation, canWrite, activeRequest, updateActiveRequest]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        handleSaveActiveRequest();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleSaveActiveRequest]);

  const handleUrlChange = (nextUrl: string) => {
    updateActiveRequest((prev) => {
      const newParams = parseQueryParamsFromUrl(nextUrl);
      return {
        ...prev,
        url: nextUrl,
        params: newParams.length > 0 ? newParams : prev.params,
      };
    });
  };

  const handleParamsChange = (newParams: WorkbenchParam[]) => {
    updateActiveRequest((prev) => {
      const newUrl = buildUrlWithParams(prev.url, newParams);
      return {
        ...prev,
        params: newParams,
        url: newUrl,
      };
    });
  };

  const handleSend = async () => {
    if (!activeRequest || isLoading) return;
    const reqId = activeRequest.id;

    const controller = new AbortController();
    abortControllersRef.current.set(reqId, controller);
    setLoadingMap((prev) => ({ ...prev, [reqId]: true }));

    const startTime = performance.now();
    const currentVars = { ...currentVariables };

    try {
      if (activeRequest.preRequestScript.trim()) {
        const preResult = await runScript({
          phase: "pre-request",
          code: activeRequest.preRequestScript,
          requestName: activeRequest.title,
          variables: currentVars,
          request: {
            method: activeRequest.method,
            url: activeRequest.url,
            headers: activeRequest.headers.map((h) => [h.name, h.value]),
            body: activeRequest.bodyType !== "none" ? activeRequest.bodyContent : null,
          },
          response: null,
        });

        if (Object.keys(preResult.variables).length > 0) {
          for (const [k, v] of Object.entries(preResult.variables)) {
            if (v === null) delete currentVars[k];
            else currentVars[k] = v;
          }
          onVariablesChanged?.(preResult.variables);
        }
      }

      let resolvedUrl = interpolateVariables(activeRequest.url.trim(), currentVars);

      let fallbackOrigin = "";
      if (activeRequest.selectedRoute && activeRequest.selectedRoute !== "default") {
        const r = routes?.find((route) => route.targetId === activeRequest.selectedRoute);
        const t = userTargets?.find((target) => target.id === activeRequest.selectedRoute);
        if (r?.origin) {
          fallbackOrigin = r.origin.replace(/\/+$/, "");
        } else if (t) {
          fallbackOrigin = `${t.protocol || "http"}://${t.name.toLowerCase().replace(/\s+/g, "-")}.internal`;
        }
      } else if (routes && routes.length > 0 && routes[0]?.origin) {
        fallbackOrigin = routes[0].origin.replace(/\/+$/, "");
      } else if (document?.servers && Array.isArray(document.servers) && document.servers[0]?.url) {
        fallbackOrigin = (document.servers[0].url as string).replace(/\/+$/, "");
      }

      if (/^\{\{base_?url\}\}/i.test(resolvedUrl)) {
        if (fallbackOrigin) {
          resolvedUrl = resolvedUrl.replace(/^\{\{base_?url\}\}/i, fallbackOrigin);
        } else {
          setResponses((prev) => ({
            ...prev,
            [reqId]: {
              status: 0,
              statusText: "Invalid Host",
              headers: [],
              body:
                "Cannot send request: '{{base_url}}' is not defined in the active environment.\n\nFix this by either:\n1. Selecting an SSH Tunnel route from the Routing dropdown in the address bar.\n2. Defining 'base_url' in Environments (e.g. http://localhost:8080).\n3. Entering a full URL (e.g. http://localhost:8080" +
                (resolvedUrl.replace(/^\{\{base_?url\}\}/i, "") || "/") +
                ").",
              durationMs: 0,
              sizeBytes: 0,
              testResults: [],
              logs: [],
              error: "Unresolved host variable {{base_url}}",
            },
          }));
          setLoadingMap((prev) => ({ ...prev, [reqId]: false }));
          return;
        }
      }

      if (resolvedUrl.startsWith("/")) {
        if (fallbackOrigin) {
          resolvedUrl = `${fallbackOrigin}${resolvedUrl}`;
        } else {
          setResponses((prev) => ({
            ...prev,
            [reqId]: {
              status: 0,
              statusText: "Missing Host",
              headers: [],
              body:
                "Cannot send request: URL is relative ('" +
                resolvedUrl +
                "') and no host is configured.\n\nFix this by entering a full URL (e.g. http://localhost:8080" +
                resolvedUrl +
                ") or choosing an SSH Tunnel from the Routing dropdown in the address bar.",
              durationMs: 0,
              sizeBytes: 0,
              testResults: [],
              logs: [],
              error: "Missing base host",
            },
          }));
          setLoadingMap((prev) => ({ ...prev, [reqId]: false }));
          return;
        }
      }

      if (!/^https?:\/\//i.test(resolvedUrl)) {
        if (/^[a-zA-Z0-9.-]+(:[0-9]+)?(\/.*)?$/.test(resolvedUrl)) {
          resolvedUrl = `http://${resolvedUrl}`;
        }
      }

      const headersInit: Record<string, string> = {};
      let pathOnly = activeRequest.url.trim().split("?")[0] || "/";
      try {
        if (/^https?:\/\//i.test(pathOnly)) {
          pathOnly = new URL(pathOnly).pathname || "/";
        }
      } catch {}
      pathOnly = pathOnly.replace(/^\{\{[^}]+\}\}/i, "");
      if (!pathOnly.startsWith("/")) pathOnly = "/" + pathOnly;
      const canonicalOpKey =
        activeRequest.operationKey || operationKey(activeRequest.method, pathOnly);
      headersInit[OPERATION_HEADER] = canonicalOpKey;
      if (activeRequest.title) {
        headersInit[OPERATION_LABEL_HEADER] = activeRequest.title;
      }
      if (activeRequest.selectedRoute && activeRequest.selectedRoute !== "default") {
        headersInit[TUNNEL_TARGET_HEADER] = activeRequest.selectedRoute;
      }
      for (const h of activeRequest.headers) {
        if (h.enabled && h.name.trim()) {
          headersInit[h.name.trim()] = interpolateVariables(h.value, currentVars);
        }
      }

      if (activeRequest.auth.type === "bearer" && activeRequest.auth.bearerToken) {
        headersInit["Authorization"] =
          `Bearer ${interpolateVariables(activeRequest.auth.bearerToken, currentVars)}`;
      } else if (
        activeRequest.auth.type === "basic" &&
        (activeRequest.auth.basicUser || activeRequest.auth.basicPass)
      ) {
        const u = interpolateVariables(activeRequest.auth.basicUser, currentVars);
        const p = interpolateVariables(activeRequest.auth.basicPass, currentVars);
        headersInit["Authorization"] = `Basic ${btoa(`${u}:${p}`)}`;
      } else if (activeRequest.auth.type === "apikey" && activeRequest.auth.apiKeyName) {
        const kName = activeRequest.auth.apiKeyName.trim();
        const kVal = interpolateVariables(activeRequest.auth.apiKeyValue, currentVars);
        if (activeRequest.auth.apiKeyIn === "header") {
          headersInit[kName] = kVal;
        } else {
          try {
            const urlObj = new URL(resolvedUrl);
            urlObj.searchParams.set(kName, kVal);
            resolvedUrl = urlObj.toString();
          } catch {
            // Keep resolvedUrl as-is
          }
        }
      }

      let finalBody: string | undefined;
      if (activeRequest.method !== "GET" && activeRequest.method !== "HEAD") {
        if (activeRequest.bodyType === "json") {
          finalBody = interpolateVariables(activeRequest.bodyContent, currentVars);
          if (!headersInit["Content-Type"]) headersInit["Content-Type"] = "application/json";
        } else if (activeRequest.bodyType === "text") {
          finalBody = interpolateVariables(activeRequest.bodyContent, currentVars);
          if (!headersInit["Content-Type"]) headersInit["Content-Type"] = "text/plain";
        } else if (activeRequest.bodyType === "form") {
          const formParams = new URLSearchParams();
          for (const item of activeRequest.formParams) {
            if (item.enabled && item.key.trim()) {
              formParams.append(item.key.trim(), interpolateVariables(item.value, currentVars));
            }
          }
          finalBody = formParams.toString();
          headersInit["Content-Type"] = "application/x-www-form-urlencoded";
        }
      }

      const res = await customFetch(resolvedUrl, {
        method: activeRequest.method,
        headers: headersInit,
        body: finalBody,
        signal: controller.signal,
      });

      const durationMs = Math.round(performance.now() - startTime);
      const text = await res.text();
      const responseHeaders: [string, string][] = [];
      res.headers.forEach((v, k) => responseHeaders.push([k, v]));

      let postResult: ScriptOutput | null = null;
      if (activeRequest.postResponseScript.trim()) {
        postResult = await runScript({
          phase: "post-response",
          code: activeRequest.postResponseScript,
          requestName: activeRequest.title,
          variables: currentVars,
          request: {
            method: activeRequest.method,
            url: resolvedUrl,
            headers: Object.entries(headersInit),
            body: finalBody ?? null,
          },
          response: {
            status: res.status,
            statusText: res.statusText || String(res.status),
            headers: responseHeaders,
            body: text,
            bodyTruncated: false,
            responseTimeMs: durationMs,
            sizeBytes: text.length,
          },
        });

        if (Object.keys(postResult.variables).length > 0) {
          onVariablesChanged?.(postResult.variables);
        }
      }

      const responseObj: WorkbenchResponse = {
        status: res.status,
        statusText: res.statusText || (res.status === 200 ? "OK" : ""),
        headers: responseHeaders,
        body: text,
        durationMs,
        sizeBytes: text.length,
        testResults: postResult?.tests ?? [],
        logs: postResult?.logs ?? [],
      };

      setResponses((prev) => ({ ...prev, [reqId]: responseObj }));
    } catch (err: any) {
      if (err.name === "AbortError") return;
      const durationMs = Math.round(performance.now() - startTime);
      setResponses((prev) => ({
        ...prev,
        [reqId]: {
          status: 0,
          statusText: "Error",
          headers: [],
          body: err.message || "Failed to fetch response.",
          durationMs,
          sizeBytes: 0,
          testResults: [],
          logs: [],
          error: err.message,
        },
      }));
    } finally {
      setLoadingMap((prev) => ({ ...prev, [reqId]: false }));
      abortControllersRef.current.delete(reqId);
    }
  };

  const handleAbort = () => {
    if (!activeRequest) return;
    const controller = abortControllersRef.current.get(activeRequest.id);
    if (controller) {
      controller.abort();
      abortControllersRef.current.delete(activeRequest.id);
      setLoadingMap((prev) => ({ ...prev, [activeRequest.id]: false }));
    }
  };

  const handleCopyResponse = async () => {
    if (!activeResponse) return;
    await navigator.clipboard.writeText(activeResponse.body);
    setCopiedResponse(true);
    setTimeout(() => setCopiedResponse(false), 1500);
  };

  const filteredOperations = useMemo(() => {
    if (!searchFilter.trim()) return operations;
    const q = searchFilter.toLowerCase();
    return operations.filter(
      (op) =>
        op.method.toLowerCase().includes(q) ||
        op.path.toLowerCase().includes(q) ||
        op.summary.toLowerCase().includes(q),
    );
  }, [operations, searchFilter]);

  const parsedJson = useMemo(() => {
    if (!activeResponse?.body) return null;
    try {
      return JSON.parse(activeResponse.body);
    } catch {
      return null;
    }
  }, [activeResponse?.body]);
  return (
    <div className="flex h-full min-h-0 w-full flex-1 overflow-hidden bg-canvas">
      {/* 1. Left Explorer Sidebar */}
      <aside className="flex w-260 shrink-0 flex-col border-r border-line bg-subtle/30">
        <div className="flex shrink-0 items-center justify-between border-b border-line px-12 py-8">
          <div className="flex min-w-0 items-center gap-6">
            <Layers className="size-14 shrink-0 text-secondary" />
            <span
              className="truncate text-label-strong text-primary"
              title={collectionTitle || "Collection"}
            >
              {collectionTitle || "Collection"}
            </span>
            {canWrite && onOpenRenameCollection && (
              <button
                type="button"
                onClick={onOpenRenameCollection}
                className="rounded p-1 text-secondary hover:text-primary"
                title="Rename collection"
              >
                <Pencil className="size-11" />
              </button>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-4">
            {canWrite && onOpenCreateCollection && (
              <button
                type="button"
                onClick={onOpenCreateCollection}
                className={quietButton}
                title="Create new collection"
              >
                <FolderPlus className="size-14 text-emerald-500" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setRunnerOpen(true)}
              className={quietButton}
              title="Open Collection Runner"
            >
              <PlayCircle className="size-14 text-emerald-600 dark:text-emerald-400" />
              <span className="text-caption font-medium">Run</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const newTab = createBlankRequest(
                  `tab-${Date.now()}`,
                  `Request ${tabs.length + 1}`,
                );
                setTabs((curr) => [...curr, newTab]);
                setActiveTabId(newTab.id);
              }}
              className={quietButton}
              title="Create blank request"
            >
              <Plus className="size-14" />
            </button>
          </div>
        </div>

        <div className="border-b border-line p-8">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-8 size-12 text-secondary" />
            <input
              type="text"
              placeholder="Filter requests…"
              value={searchFilter}
              onChange={(e) => setSearchFilter(e.target.value)}
              className="h-28 w-full rounded-control border border-line bg-field pl-26 pr-8 text-caption text-primary placeholder:text-secondary focus:border-line-focus focus:outline-none"
            />
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {filteredOperations.length === 0 ? (
            <div className="p-16 text-center text-caption text-secondary">No endpoints found.</div>
          ) : (
            <div className="flex flex-col gap-1">
              {filteredOperations.map((op) => (
                <div
                  key={op.key}
                  className={`group flex w-full items-center gap-6 rounded-control px-8 py-5 text-left transition-colors hover:bg-subtle ${
                    activeRequest?.operationKey === op.key
                      ? "bg-subtle font-medium text-primary"
                      : "text-secondary"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => openOperationAsTab(op)}
                    className="flex min-w-0 flex-1 items-center gap-6 text-left"
                  >
                    <span
                      className={`w-38 shrink-0 font-mono text-[11px] font-bold ${methodColorClass(op.method)}`}
                    >
                      {op.method.toUpperCase()}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-mono text-caption text-primary">
                      {op.summary || op.path}
                    </span>
                    {scripts[op.key] &&
                      (scripts[op.key]?.preRequest?.trim() ||
                        scripts[op.key]?.postResponse?.trim()) && (
                        <span
                          className="rounded bg-line/60 px-3 py-0.5 font-mono text-[11px] font-semibold text-secondary"
                          title="Has pre/post scripts"
                        >
                          JS
                        </span>
                      )}
                  </button>
                  {canWrite && onRenameOperation && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setRenameTarget({ key: op.key, current: op.summary || op.path });
                      }}
                      className="rounded p-1 text-secondary opacity-0 transition-opacity group-hover:opacity-100 hover:bg-canvas hover:text-primary"
                      title="Rename endpoint"
                    >
                      <Pencil className="size-11" />
                    </button>
                  )}
                  {canWrite && onDeleteOperation && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeleteTarget({
                          key: op.key,
                          label: `${op.method.toUpperCase()} ${op.path}`,
                        });
                      }}
                      className="rounded p-1 text-secondary opacity-0 transition-opacity group-hover:opacity-100 hover:bg-error/10 hover:text-error"
                      title="Delete endpoint"
                    >
                      <Trash2 className="size-11" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </aside>

      {/* 2. Main Workbench Area */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Tab Strip */}
        <div className="flex h-36 shrink-0 items-center overflow-x-auto border-b border-line bg-subtle/20 px-8">
          {tabs.map((tab) => (
            <div
              key={tab.id}
              className={`group flex h-30 items-center gap-6 rounded-t-control border-t-2 border-r border-l border-line px-10 text-caption transition-colors ${
                tab.id === activeTabId
                  ? "border-t-primary bg-canvas font-medium text-primary shadow-xs"
                  : "border-t-transparent bg-transparent text-secondary hover:bg-subtle hover:text-primary"
              }`}
            >
              <button
                type="button"
                onClick={() => setActiveTabId(tab.id)}
                className="flex items-center gap-6"
              >
                <span className={`font-mono text-[11px] font-bold ${methodColorClass(tab.method)}`}>
                  {tab.method}
                </span>
                <span className="max-w-140 truncate">{tab.title}</span>
                {tab.isDirty && <span className="size-6 rounded-full bg-line-focus" />}
              </button>
              {tabs.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    const next = tabs.filter((t) => t.id !== tab.id);
                    setTabs(next);
                    if (activeTabId === tab.id && next[0]) {
                      setActiveTabId(next[0].id);
                    }
                  }}
                  className="rounded p-1 text-secondary opacity-0 transition-opacity group-hover:opacity-100 hover:bg-subtle hover:text-primary"
                >
                  <X className="size-12" />
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            onClick={() => {
              const newTab = createBlankRequest(`tab-${Date.now()}`, `Request ${tabs.length + 1}`);
              setTabs((curr) => [...curr, newTab]);
              setActiveTabId(newTab.id);
            }}
            className="ml-4 rounded-control p-4 text-secondary hover:bg-subtle hover:text-primary"
            title="New request tab"
          >
            <Plus className="size-14" />
          </button>
        </div>
        {/* Request Title & Quick Metadata */}
        <div className="flex shrink-0 items-center justify-between border-b border-line bg-subtle/10 px-12 py-5">
          <div className="flex min-w-0 flex-1 items-center gap-8">
            <span
              className={`rounded border border-line bg-subtle px-6 py-1 font-mono text-[11px] font-bold tracking-wider ${methodColorClass(
                activeRequest.method,
              )}`}
            >
              {activeRequest.method}
            </span>
            <input
              type="text"
              value={activeRequest.title}
              onChange={(e) => updateActiveRequest((prev) => ({ ...prev, title: e.target.value }))}
              placeholder="Request name (e.g. List Products)"
              className="h-28 flex-1 max-w-400 rounded border border-transparent px-6 font-medium text-caption text-primary hover:border-line focus:border-line-focus focus:bg-field focus:outline-none"
              title="Click to rename request"
            />
            {activeRequest.operationKey && (
              <span className="hidden font-mono text-[11px] text-secondary lg:inline">
                ID: {activeRequest.operationKey}
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-8">
            {activeRequest.isDirty && (
              <Badge variant="warn" className="text-[11px]">
                Unsaved
              </Badge>
            )}
            {canWrite && (
              <button
                type="button"
                onClick={handleSaveActiveRequest}
                className={`flex h-26 items-center gap-4 rounded px-8 text-caption font-medium transition-colors ${
                  saveSuccess
                    ? "border border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                    : secondaryButton
                }`}
                title="Save request & scripts (Ctrl+S / Cmd+S)"
              >
                {saveSuccess ? (
                  <>
                    <Check className="size-12 text-emerald-500" />
                    Saved
                  </>
                ) : (
                  <>
                    <Save className="size-12" />
                    Save
                  </>
                )}
              </button>
            )}
          </div>
        </div>
        {/* Omnibar Address Bar */}
        <div className="flex shrink-0 items-center gap-10 border-b border-line/70 bg-canvas p-12">
          {/* HTTP Method Dropdown (shadcn) */}
          <Select
            value={activeRequest.method}
            onValueChange={(val) => updateActiveRequest((prev) => ({ ...prev, method: val }))}
          >
            <SelectTrigger
              className={cn(
                "h-38 w-auto min-w-[110px] shrink-0 font-mono text-label font-bold rounded-xl border border-line/80 focus:border-line-focus",
                methodColorClass(activeRequest.method),
              )}
            >
              <SelectValue className="overflow-visible text-clip whitespace-nowrap" />
            </SelectTrigger>
            <SelectContent align="start" className="w-[110px]">
              {HTTP_METHODS.map((m) => (
                <SelectItem
                  key={m}
                  value={m}
                  className={cn("font-mono text-label font-bold", methodColorClass(m))}
                >
                  {m}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* Route Selector Dropdown (shadcn) */}
          <div className="flex shrink-0 items-center gap-6">
            <Select
              value={activeRequest.selectedRoute || "default"}
              onValueChange={(val) =>
                updateActiveRequest((prev) => ({ ...prev, selectedRoute: val }))
              }
            >
              <SelectTrigger
                className="relative h-38 max-w-180 sm:max-w-220 truncate rounded-xl border border-line/80 pl-28 pr-10 text-caption font-medium text-primary focus:border-line-focus"
                title="Select routing: Direct Egress Proxy or SSH Tunnel Target"
              >
                <Waypoints
                  className={`pointer-events-none absolute left-8 size-14 ${
                    activeRequest.selectedRoute && activeRequest.selectedRoute !== "default"
                      ? "text-emerald-500"
                      : "text-secondary"
                  }`}
                />
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="start" className="w-280 max-w-360">
                <SelectItem value="default">&#x1F310; Direct Egress</SelectItem>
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
                        <SelectGroup>
                          <SelectLabel>SSH Bastion Tunnels (Dynamic Egress)</SelectLabel>
                          {activeTunnels.map((t) => (
                            <SelectItem key={`tunnel:${t.id}`} value={`tunnel:${t.id}`}>
                              &#x1F512; {t.name} (Dynamic Bastion Egress)
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      )}
                      {httpTargets.length > 0 && (
                        <SelectGroup>
                          <SelectLabel>SSH Pre-configured Targets (HTTP)</SelectLabel>
                          {httpTargets.map((t) => (
                            <SelectItem key={t.id} value={t.id}>
                              &#x1F3AF; {t.name} ({t.tunnelName}) &bull; {t.environment}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      )}
                      {dbTargets.length > 0 && (
                        <SelectGroup>
                          <SelectLabel>Database & TCP Targets (Non-HTTP)</SelectLabel>
                          {dbTargets.map((t) => (
                            <SelectItem key={t.id} value={t.id} disabled>
                              &#x26A0;&#xFE0F; {t.name} [{t.protocol.toUpperCase()}] &mdash;
                              Database only
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      )}
                    </>
                  );
                })()}
              </SelectContent>
            </Select>
            {activeRequest.selectedRoute && activeRequest.selectedRoute !== "default" && (
              <Badge
                variant="good"
                className="hidden xl:inline-flex items-center gap-4 text-[11px]"
              >
                <span className="size-6 rounded-full bg-emerald-500 animate-pulse" />
                <span>
                  {activeRequest.selectedRoute.startsWith("tunnel:")
                    ? "SSH Dynamic Egress"
                    : "SSH Target Active"}
                </span>
              </Badge>
            )}
          </div>

          <input
            type="text"
            placeholder="Enter request URL (e.g. {{BASE_URL}}/users)"
            value={activeRequest.url}
            onChange={(e) => handleUrlChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                void handleSend();
              }
            }}
            className="h-38 min-w-0 flex-1 rounded-xl border border-line/80 bg-field/90 px-14 font-mono text-caption text-primary placeholder:text-secondary focus:border-line-focus focus:ring-2 focus:ring-line-focus/20 focus:outline-none"
          />

          {isLoading ? (
            <button
              type="button"
              onClick={handleAbort}
              className="flex h-38 items-center gap-6 rounded-xl bg-gradient-to-b from-red-500 to-red-700 px-14 text-label font-medium text-white shadow-xs hover:opacity-90"
            >
              <RefreshCw className="size-14 animate-spin" />
              Cancel
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleSend()}
              className="bg-action hover:bg-action-hover flex h-36 items-center gap-6 rounded-md px-16 text-label font-medium text-on-action transition-colors focus-visible:outline-2 focus-visible:outline-line-focus cursor-pointer"
            >
              <Send className="size-14" />
              Send
            </button>
          )}

          {canWrite && (
            <button
              type="button"
              onClick={handleSaveActiveRequest}
              className={`flex h-36 items-center gap-6 rounded-md px-12 text-label font-medium transition-colors ${
                saveSuccess
                  ? "border border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                  : secondaryButton
              }`}
              title="Save request changes (Ctrl+S / Cmd+S)"
            >
              {saveSuccess ? (
                <>
                  <Check className="size-14 text-emerald-500" />
                  Saved
                </>
              ) : (
                <>
                  <Save className="size-14" />
                  Save
                </>
              )}
            </button>
          )}
        </div>
        ﻿ {/* Runtime Path & Routing Preview */}
        <div className="flex shrink-0 items-center justify-between border-b border-line bg-subtle/10 px-12 py-3 font-mono text-[11px] text-secondary">
          <div className="flex min-w-0 items-center gap-6">
            <span className="font-semibold text-primary">Runtime Target:</span>
            <span className="truncate text-primary" title={resolvedRuntimeUrl || activeRequest.url}>
              {resolvedRuntimeUrl || activeRequest.url}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-8">
            <span className="text-[11px]">
              Route:{" "}
              <strong className="font-medium text-primary">
                {activeRequest.selectedRoute && activeRequest.selectedRoute !== "default"
                  ? activeRequest.selectedRoute.startsWith("tunnel:")
                    ? "SSH Bastion Dynamic"
                    : "SSH Target Active"
                  : "Direct Egress Proxy"}
              </strong>
            </span>
          </div>
        </div>
        {/* Resizable Request Builder & Response Area */}
        <ResizablePanelGroup
          orientation="vertical"
          id="api-workbench-panels"
          className="min-h-0 flex-1"
        >
          {/* Top Panel: Request Editor */}
          <ResizablePanel defaultSize={50} minSize={25}>
            <div className="flex h-full min-h-0 flex-col overflow-hidden">
              <div className="flex shrink-0 items-center gap-4 border-b border-line bg-subtle/10 px-10">
                {(
                  [
                    [
                      "params",
                      `Params ${activeRequest.params.filter((p) => p.enabled && p.key).length ? `(${activeRequest.params.filter((p) => p.enabled && p.key).length})` : ""}`,
                    ],
                    [
                      "headers",
                      `Headers (${activeRequest.headers.filter((h) => h.enabled && h.name).length})`,
                    ],
                    [
                      "auth",
                      `Auth ${activeRequest.auth.type !== "none" ? `(${activeRequest.auth.type})` : ""}`,
                    ],
                    [
                      "body",
                      `Body ${activeRequest.bodyType !== "none" ? `(${activeRequest.bodyType})` : ""}`,
                    ],
                    ["pre", "Pre-request"],
                    ["tests", "Tests"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setRequestSubTab(key)}
                    className={`border-b-2 px-10 py-6 text-caption transition-colors ${
                      requestSubTab === key
                        ? "border-primary font-medium text-primary"
                        : "border-transparent text-secondary hover:text-primary"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto p-12">
                {requestSubTab === "params" && (
                  <div className="flex flex-col gap-8">
                    <div className="grid grid-cols-[32px_1fr_1fr_1fr_32px] gap-8 text-[11px] font-semibold text-secondary">
                      <span />
                      <span>Key</span>
                      <span>Value</span>
                      <span>Description</span>
                      <span />
                    </div>
                    {activeRequest.params.map((p, idx) => (
                      <div
                        key={p.id}
                        className="grid grid-cols-[32px_1fr_1fr_1fr_32px] items-center gap-8"
                      >
                        <input
                          type="checkbox"
                          checked={p.enabled}
                          onChange={(e) => {
                            const next = [...activeRequest.params];
                            next[idx] = { ...p, enabled: e.target.checked };
                            handleParamsChange(next);
                          }}
                          className="size-14"
                        />
                        <input
                          type="text"
                          placeholder="Query param name"
                          value={p.key}
                          onChange={(e) => {
                            const next = [...activeRequest.params];
                            next[idx] = { ...p, key: e.target.value };
                            handleParamsChange(next);
                          }}
                          className={`${fieldClass} font-mono`}
                        />
                        <input
                          type="text"
                          placeholder="Value"
                          value={p.value}
                          onChange={(e) => {
                            const next = [...activeRequest.params];
                            next[idx] = { ...p, value: e.target.value };
                            handleParamsChange(next);
                          }}
                          className={`${fieldClass} font-mono`}
                        />
                        <input
                          type="text"
                          placeholder="Description (optional)"
                          value={p.description}
                          onChange={(e) => {
                            const next = [...activeRequest.params];
                            next[idx] = { ...p, description: e.target.value };
                            handleParamsChange(next);
                          }}
                          className={fieldClass}
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const next = activeRequest.params.filter((_, i) => i !== idx);
                            handleParamsChange(next);
                          }}
                          className={quietButton}
                        >
                          <Trash2 className="size-12" />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        const newP: WorkbenchParam = {
                          id: `p-${Date.now()}`,
                          key: "",
                          value: "",
                          description: "",
                          enabled: true,
                        };
                        handleParamsChange([...activeRequest.params, newP]);
                      }}
                      className={`${secondaryButton} w-max mt-4`}
                    >
                      <Plus className="size-12" /> Add Parameter
                    </button>
                  </div>
                )}

                {requestSubTab === "headers" && (
                  <div className="flex flex-col gap-8">
                    <div className="grid grid-cols-[32px_1fr_1fr_32px] gap-8 text-[11px] font-semibold text-secondary">
                      <span />
                      <span>Header Name</span>
                      <span>Value</span>
                      <span />
                    </div>
                    {activeRequest.headers.map((h, idx) => (
                      <div
                        key={h.id}
                        className="grid grid-cols-[32px_1fr_1fr_32px] items-center gap-8"
                      >
                        <input
                          type="checkbox"
                          checked={h.enabled}
                          onChange={(e) => {
                            const next = [...activeRequest.headers];
                            next[idx] = { ...h, enabled: e.target.checked };
                            updateActiveRequest((p) => ({ ...p, headers: next }));
                          }}
                          className="size-14"
                        />
                        <input
                          type="text"
                          placeholder="Header name"
                          value={h.name}
                          onChange={(e) => {
                            const next = [...activeRequest.headers];
                            next[idx] = { ...h, name: e.target.value };
                            updateActiveRequest((p) => ({ ...p, headers: next }));
                          }}
                          className={`${fieldClass} font-mono`}
                        />
                        <input
                          type="text"
                          placeholder="Value"
                          value={h.value}
                          onChange={(e) => {
                            const next = [...activeRequest.headers];
                            next[idx] = { ...h, value: e.target.value };
                            updateActiveRequest((p) => ({ ...p, headers: next }));
                          }}
                          className={`${fieldClass} font-mono`}
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const next = activeRequest.headers.filter((_, i) => i !== idx);
                            updateActiveRequest((p) => ({ ...p, headers: next }));
                          }}
                          className={quietButton}
                        >
                          <Trash2 className="size-12" />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        const newH: WorkbenchHeader = {
                          id: `h-${Date.now()}`,
                          name: "",
                          value: "",
                          enabled: true,
                        };
                        updateActiveRequest((p) => ({ ...p, headers: [...p.headers, newH] }));
                      }}
                      className={`${secondaryButton} w-max mt-4`}
                    >
                      <Plus className="size-12" /> Add Header
                    </button>
                  </div>
                )}

                {requestSubTab === "auth" && (
                  <div className="flex max-w-560 flex-col gap-12">
                    <label className="text-caption text-secondary">
                      Authorization Type
                      <select
                        value={activeRequest.auth.type}
                        onChange={(e) =>
                          updateActiveRequest((prev) => ({
                            ...prev,
                            auth: { ...prev.auth, type: e.target.value as AuthType },
                          }))
                        }
                        className={`${fieldClass} mt-4 font-medium text-primary`}
                      >
                        <option value="none">No Auth</option>
                        <option value="bearer">Bearer Token</option>
                        <option value="basic">Basic Auth</option>
                        <option value="apikey">API Key</option>
                      </select>
                    </label>

                    {activeRequest.auth.type === "bearer" && (
                      <label className="text-caption text-secondary">
                        Token
                        <input
                          type="text"
                          placeholder="e.g. {{AUTH_TOKEN}}"
                          value={activeRequest.auth.bearerToken}
                          onChange={(e) =>
                            updateActiveRequest((prev) => ({
                              ...prev,
                              auth: { ...prev.auth, bearerToken: e.target.value },
                            }))
                          }
                          className={`${fieldClass} mt-4 font-mono`}
                        />
                      </label>
                    )}

                    {activeRequest.auth.type === "basic" && (
                      <div className="grid grid-cols-2 gap-12">
                        <label className="text-caption text-secondary">
                          Username
                          <input
                            type="text"
                            placeholder="username"
                            value={activeRequest.auth.basicUser}
                            onChange={(e) =>
                              updateActiveRequest((prev) => ({
                                ...prev,
                                auth: { ...prev.auth, basicUser: e.target.value },
                              }))
                            }
                            className={`${fieldClass} mt-4 font-mono`}
                          />
                        </label>
                        <label className="text-caption text-secondary">
                          Password
                          <input
                            type="password"
                            placeholder="password"
                            value={activeRequest.auth.basicPass}
                            onChange={(e) =>
                              updateActiveRequest((prev) => ({
                                ...prev,
                                auth: { ...prev.auth, basicPass: e.target.value },
                              }))
                            }
                            className={`${fieldClass} mt-4 font-mono`}
                          />
                        </label>
                      </div>
                    )}

                    {activeRequest.auth.type === "apikey" && (
                      <div className="grid grid-cols-3 gap-12">
                        <label className="text-caption text-secondary">
                          Key Name
                          <input
                            type="text"
                            placeholder="x-api-key"
                            value={activeRequest.auth.apiKeyName}
                            onChange={(e) =>
                              updateActiveRequest((prev) => ({
                                ...prev,
                                auth: { ...prev.auth, apiKeyName: e.target.value },
                              }))
                            }
                            className={`${fieldClass} mt-4 font-mono`}
                          />
                        </label>
                        <label className="text-caption text-secondary">
                          Key Value
                          <input
                            type="text"
                            placeholder="{{API_KEY}}"
                            value={activeRequest.auth.apiKeyValue}
                            onChange={(e) =>
                              updateActiveRequest((prev) => ({
                                ...prev,
                                auth: { ...prev.auth, apiKeyValue: e.target.value },
                              }))
                            }
                            className={`${fieldClass} mt-4 font-mono`}
                          />
                        </label>
                        <label className="text-caption text-secondary">
                          Add to
                          <select
                            value={activeRequest.auth.apiKeyIn}
                            onChange={(e) =>
                              updateActiveRequest((prev) => ({
                                ...prev,
                                auth: {
                                  ...prev.auth,
                                  apiKeyIn: e.target.value as "header" | "query",
                                },
                              }))
                            }
                            className={`${fieldClass} mt-4`}
                          >
                            <option value="header">Header</option>
                            <option value="query">Query Params</option>
                          </select>
                        </label>
                      </div>
                    )}
                  </div>
                )}

                {requestSubTab === "body" && (
                  <div className="flex h-full min-h-0 flex-col gap-8">
                    <div className="flex items-center gap-12 text-caption">
                      {(["none", "json", "text", "form"] as const).map((bType) => (
                        <label
                          key={bType}
                          className="flex cursor-pointer items-center gap-4 text-secondary"
                        >
                          <input
                            type="radio"
                            name="bodyType"
                            value={bType}
                            checked={activeRequest.bodyType === bType}
                            onChange={() => updateActiveRequest((p) => ({ ...p, bodyType: bType }))}
                            className="size-12"
                          />
                          <span className="capitalize">
                            {bType === "json" ? "JSON" : bType === "form" ? "Form Data" : bType}
                          </span>
                        </label>
                      ))}

                      {activeRequest.bodyType === "json" && (
                        <button
                          type="button"
                          onClick={() => {
                            try {
                              const parsed = JSON.parse(activeRequest.bodyContent);
                              updateActiveRequest((p) => ({
                                ...p,
                                bodyContent: JSON.stringify(parsed, null, 2),
                              }));
                            } catch {
                              // keep as-is
                            }
                          }}
                          className={`${quietButton} ml-auto text-caption`}
                        >
                          <Sparkles className="size-12" /> Prettify JSON
                        </button>
                      )}
                    </div>

                    {activeRequest.bodyType === "none" && (
                      <p className="p-16 text-caption text-secondary">
                        This request does not have a body.
                      </p>
                    )}

                    {(activeRequest.bodyType === "json" || activeRequest.bodyType === "text") && (
                      <div className="min-h-160 flex-1 overflow-hidden rounded-control border border-line bg-canvas">
                        <Editor
                          height="100%"
                          language={activeRequest.bodyType === "json" ? "json" : "plaintext"}
                          theme={dark ? "tester-dark" : "tester-light"}
                          value={activeRequest.bodyContent}
                          onChange={(v) =>
                            updateActiveRequest((p) => ({ ...p, bodyContent: v ?? "" }))
                          }
                          options={{
                            minimap: { enabled: false },
                            fontSize: 12,
                            lineNumbers: "on",
                            automaticLayout: true,
                            tabSize: 2,
                          }}
                        />
                      </div>
                    )}

                    {activeRequest.bodyType === "form" && (
                      <div className="flex flex-col gap-8">
                        {activeRequest.formParams.map((item, idx) => (
                          <div
                            key={item.id}
                            className="grid grid-cols-[32px_1fr_1fr_32px] items-center gap-8"
                          >
                            <input
                              type="checkbox"
                              checked={item.enabled}
                              onChange={(e) => {
                                const next = [...activeRequest.formParams];
                                next[idx] = { ...item, enabled: e.target.checked };
                                updateActiveRequest((p) => ({ ...p, formParams: next }));
                              }}
                              className="size-14"
                            />
                            <input
                              type="text"
                              placeholder="Key"
                              value={item.key}
                              onChange={(e) => {
                                const next = [...activeRequest.formParams];
                                next[idx] = { ...item, key: e.target.value };
                                updateActiveRequest((p) => ({ ...p, formParams: next }));
                              }}
                              className={`${fieldClass} font-mono`}
                            />
                            <input
                              type="text"
                              placeholder="Value"
                              value={item.value}
                              onChange={(e) => {
                                const next = [...activeRequest.formParams];
                                next[idx] = { ...item, value: e.target.value };
                                updateActiveRequest((p) => ({ ...p, formParams: next }));
                              }}
                              className={`${fieldClass} font-mono`}
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const next = activeRequest.formParams.filter((_, i) => i !== idx);
                                updateActiveRequest((p) => ({ ...p, formParams: next }));
                              }}
                              className={quietButton}
                            >
                              <Trash2 className="size-12" />
                            </button>
                          </div>
                        ))}
                        <button
                          type="button"
                          onClick={() => {
                            const newP: WorkbenchParam = {
                              id: `form-${Date.now()}`,
                              key: "",
                              value: "",
                              description: "",
                              enabled: true,
                            };
                            updateActiveRequest((p) => ({
                              ...p,
                              formParams: [...p.formParams, newP],
                            }));
                          }}
                          className={`${secondaryButton} w-max`}
                        >
                          <Plus className="size-12" /> Add Form Field
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {requestSubTab === "pre" && (
                  <div className="flex h-full min-h-0 flex-col gap-8">
                    <p className="text-caption text-secondary">
                      JavaScript executed before this request runs. Supports{" "}
                      <code>pm.environment.set()</code> and <code>console.log()</code>.
                    </p>
                    <div className="min-h-160 flex-1 overflow-hidden rounded-control border border-line bg-canvas">
                      <Editor
                        height="100%"
                        language="javascript"
                        theme={dark ? "tester-dark" : "tester-light"}
                        value={activeRequest.preRequestScript}
                        onChange={(v) =>
                          updateActiveRequest((p) => ({ ...p, preRequestScript: v ?? "" }))
                        }
                        options={{
                          minimap: { enabled: false },
                          fontSize: 12,
                          lineNumbers: "on",
                          automaticLayout: true,
                          tabSize: 2,
                        }}
                      />
                    </div>
                  </div>
                )}

                {requestSubTab === "tests" && (
                  <div className="flex h-full min-h-0 flex-col gap-8">
                    <p className="text-caption text-secondary">
                      JavaScript executed after response is received. Write tests using{" "}
                      <code>pm.test()</code> and <code>pm.expect()</code>.
                    </p>
                    <div className="min-h-160 flex-1 overflow-hidden rounded-control border border-line bg-canvas">
                      <Editor
                        height="100%"
                        language="javascript"
                        theme={dark ? "tester-dark" : "tester-light"}
                        value={activeRequest.postResponseScript}
                        onChange={(v) =>
                          updateActiveRequest((p) => ({ ...p, postResponseScript: v ?? "" }))
                        }
                        options={{
                          minimap: { enabled: false },
                          fontSize: 12,
                          lineNumbers: "on",
                          automaticLayout: true,
                          tabSize: 2,
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          </ResizablePanel>
          ﻿ <ResizableHandle withHandle />
          {/* Bottom Panel: Response Viewer */}
          <ResizablePanel defaultSize={50} minSize={20}>
            <div className="flex h-full min-h-0 flex-col overflow-hidden bg-canvas">
              {/* Response Header Stats Bar */}
              <div className="flex shrink-0 items-center justify-between border-b border-line bg-subtle/20 px-12 py-6">
                <div className="flex items-center gap-12">
                  <span className="text-label-strong text-primary">Response</span>
                  {activeResponse && (
                    <div className="flex items-center gap-8">
                      <Badge
                        variant={
                          activeResponse.status >= 200 && activeResponse.status < 300
                            ? "good"
                            : activeResponse.status >= 400 && activeResponse.status < 500
                              ? "warn"
                              : "bad"
                        }
                      >
                        {activeResponse.status > 0
                          ? `${activeResponse.status} ${activeResponse.statusText}`
                          : "Error"}
                      </Badge>
                      <span className="flex items-center gap-4 text-caption text-secondary">
                        <Clock className="size-12" /> {formatDuration(activeResponse.durationMs)}
                      </span>
                      <span className="flex items-center gap-4 text-caption text-secondary">
                        <HardDrive className="size-12" /> {formatBytes(activeResponse.sizeBytes)}
                      </span>
                    </div>
                  )}
                </div>

                {activeResponse && (
                  <div className="flex items-center gap-8">
                    <button
                      type="button"
                      onClick={() => void handleCopyResponse()}
                      className={quietButton}
                      title="Copy response body"
                    >
                      {copiedResponse ? (
                        <Check className="size-12 text-[#10b981]" />
                      ) : (
                        <Copy className="size-12" />
                      )}
                      <span className="text-caption">{copiedResponse ? "Copied" : "Copy"}</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Response Body Sub-tabs */}
              {activeResponse && (
                <div className="flex shrink-0 items-center justify-between border-b border-line px-10">
                  <div className="flex items-center gap-4">
                    {(
                      [
                        ["body", "Body"],
                        ["headers", `Headers (${activeResponse.headers.length})`],
                        [
                          "tests",
                          `Test Results (${activeResponse.testResults.filter((t) => t.passed).length}/${activeResponse.testResults.length})`,
                        ],
                        ["logs", `Console (${activeResponse.logs.length})`],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setResponseSubTab(key)}
                        className={`border-b-2 px-10 py-6 text-caption transition-colors ${
                          responseSubTab === key
                            ? "border-primary font-medium text-primary"
                            : "border-transparent text-secondary hover:text-primary"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {responseSubTab === "body" && parsedJson !== null && (
                    <div className="flex items-center rounded-control border border-line bg-field p-2 text-caption">
                      <button
                        type="button"
                        onClick={() => setResponseViewMode("tree")}
                        className={`rounded px-6 py-1 ${responseViewMode === "tree" ? "bg-subtle font-medium text-primary" : "text-secondary hover:text-primary"}`}
                      >
                        Tree
                      </button>
                      <button
                        type="button"
                        onClick={() => setResponseViewMode("table")}
                        className={`rounded px-6 py-1 ${responseViewMode === "table" ? "bg-subtle font-medium text-primary" : "text-secondary hover:text-primary"}`}
                      >
                        Table
                      </button>
                      <button
                        type="button"
                        onClick={() => setResponseViewMode("pretty")}
                        className={`rounded px-6 py-1 ${responseViewMode === "pretty" ? "bg-subtle font-medium text-primary" : "text-secondary hover:text-primary"}`}
                      >
                        Pretty
                      </button>
                      <button
                        type="button"
                        onClick={() => setResponseViewMode("raw")}
                        className={`rounded px-6 py-1 ${responseViewMode === "raw" ? "bg-subtle font-medium text-primary" : "text-secondary hover:text-primary"}`}
                      >
                        Raw
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Response Content View */}
              <div className="min-h-0 flex-1 overflow-auto p-12">
                {!activeResponse && !isLoading && (
                  <div className="flex h-full flex-col items-center justify-center p-24 text-center text-caption text-secondary">
                    <Terminal className="size-28 text-line mb-8" />
                    <p className="text-label text-primary">No response yet</p>
                    <p className="mt-4 max-w-320">
                      Enter a URL and click <strong>Send</strong> (or press <code>Ctrl+Enter</code>)
                      to execute the request.
                    </p>
                  </div>
                )}

                {isLoading && (
                  <div className="flex h-full flex-col items-center justify-center p-24 text-center text-caption text-secondary">
                    <RefreshCw className="size-24 animate-spin text-line-focus mb-8" />
                    <p className="text-label text-primary">Sending request…</p>
                    <p className="mt-4">Routing through Tester proxy and SSH tunnel.</p>
                  </div>
                )}

                {activeResponse && responseSubTab === "body" && (
                  <div className="h-full">
                    {parsedJson !== null && responseViewMode !== "raw" ? (
                      <div className="h-full rounded-control border border-line bg-field p-8">
                        <JsonTreeViewer
                          data={parsedJson}
                          rawText={activeResponse.body}
                          viewMode={responseViewMode}
                          onViewModeChange={setResponseViewMode}
                        />
                      </div>
                    ) : (
                      <pre className="h-full overflow-auto whitespace-pre-wrap break-words rounded-control bg-subtle/40 p-8 font-mono text-caption text-primary">
                        {activeResponse.body}
                      </pre>
                    )}
                  </div>
                )}

                {activeResponse && responseSubTab === "headers" && (
                  <dl className="grid grid-cols-[minmax(0,240px)_minmax(0,1fr)] gap-x-12 gap-y-6 font-mono text-caption">
                    {activeResponse.headers.map(([k, v], i) => (
                      <div key={`${k}-${i}`} className="contents">
                        <dt className="truncate font-semibold text-secondary">{k}</dt>
                        <dd className="break-all text-primary">{v}</dd>
                      </div>
                    ))}
                  </dl>
                )}

                {activeResponse && responseSubTab === "tests" && (
                  <div className="flex flex-col gap-6">
                    {activeResponse.testResults.length === 0 ? (
                      <p className="text-caption text-secondary">
                        No assertions executed. Add test assertions in the <strong>Tests</strong>{" "}
                        tab using <code>pm.test(...)</code>.
                      </p>
                    ) : (
                      activeResponse.testResults.map((t, idx) => (
                        <div
                          key={`${t.name}-${idx}`}
                          className="flex items-start gap-8 rounded-control border border-line p-8"
                        >
                          {t.passed ? (
                            <CheckCircle2 className="size-16 shrink-0 text-[#10b981]" />
                          ) : (
                            <AlertCircle className="size-16 shrink-0 text-[#ef4444]" />
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="font-mono text-caption font-semibold text-primary">
                              {t.name}
                            </p>
                            {t.error && <p className="mt-2 text-caption text-error">{t.error}</p>}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {activeResponse && responseSubTab === "logs" && (
                  <div className="flex flex-col gap-4 font-mono text-caption">
                    {activeResponse.logs.length === 0 ? (
                      <p className="text-secondary">No console output.</p>
                    ) : (
                      activeResponse.logs.map((log, idx) => (
                        <div key={idx} className="border-b border-line/50 py-2">
                          <span className="mr-8 font-bold uppercase text-secondary">
                            [{log.level}]
                          </span>
                          <span className="text-primary">{log.message}</span>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            </div>
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>

      <PromptDialog
        open={renameTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRenameTarget(null);
        }}
        title="Rename endpoint"
        defaultValue={renameTarget?.current ?? ""}
        placeholder="Endpoint name"
        confirmLabel="Rename"
        onSubmit={(next) => {
          if (renameTarget && next.trim() && onRenameOperation) {
            onRenameOperation(renameTarget.key, next.trim());
          }
        }}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title={deleteTarget ? `Delete ${deleteTarget.label}?` : "Delete endpoint?"}
        description="This removes the endpoint from the collection."
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          if (deleteTarget && onDeleteOperation) {
            onDeleteOperation(deleteTarget.key);
          }
        }}
      />

      <RunnerDialog
        isOpen={runnerOpen}
        onOpenChange={setRunnerOpen}
        document={document}
        operations={operations}
        scripts={scripts}
        environment={environment}
        sessionOverrides={sessionOverrides}
        customFetch={customFetch}
        onVariablesChanged={onVariablesChanged}
        userTargets={userTargets}
        routes={routes}
      />
    </div>
  );
}
