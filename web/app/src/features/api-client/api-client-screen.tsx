import { useNavigate } from "@tanstack/react-router";
import {
  ChevronLeft,
  ChevronRight,
  Code2,
  Columns2,
  Cookie,
  Globe,
  HelpCircle,
  Keyboard,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Rows2,
  Send,
  Settings2,
  ShieldCheck,
  Terminal,
  X,
} from "lucide-react";
import {
  startTransition,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { usePanelRef } from "react-resizable-panels";
import { useServerChanges } from "@/api/live-sync";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { toast } from "@/components/ui/toast";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  UiSdkSelect,
  UiSdkSelectContent,
  UiSdkSelectItem,
  UiSdkSelectTrigger,
  UiSdkSelectValue,
} from "@/components/ui-sdk/select";
import {
  UiSdkTooltip,
  UiSdkTooltipContent,
  UiSdkTooltipTrigger,
} from "@/components/ui-sdk/tooltip";
import { getSessionResetGeneration, registerSessionResetHandler } from "@/features/auth/status";
import { type TunnelsResponse, TunnelWizard, tunnelsApi } from "@/features/tunnels";
import { cn, randomUUID } from "@/lib/utils";
import { ApiError } from "../../api/client";
import { AppLayout } from "../../shell/app-layout";
import { runScript } from "../api-studio/scripts/run";
import type { ScriptOutput, ScriptTableWriteOp, VariableScope } from "../api-studio/scripts/types";
import { preallocateSequencesForCode } from "../tables/sequences-api";
import { tablesApi } from "../tables/tables-api";
import {
  apiClient,
  type CollectionDetail,
  type CollectionSummary,
  type EnvironmentDetail,
  type EnvironmentSummary,
  type EnvironmentVariable,
  type ExecuteInput,
  type ExecuteResponse,
  type FolderItem,
  type HistoryEntry,
  type KeyValue,
  type RequestSummary,
} from "./api";
import { publishApiClientSync, subscribeApiClientSync } from "./api-client-sync";
import { CollectionDocsDialog } from "./components/collection-docs-dialog";
import { CollectionRunnerDialog } from "./components/collection-runner-dialog";
import {
  CodeDialog,
  CollectionSettingsDialog,
  ConfirmDialog,
  type ConfirmState,
  CreateRequestDialog,
  EnvironmentsDialog,
  errorText,
  LoadScriptDialog,
  type LoadScriptDialogState,
  PromptDialog,
  type PromptState,
  SaveRequestDialog,
  TransferRequestDialog,
  type TransferRequestState,
} from "./components/dialogs";
import { ImportCollectionsDialog } from "./components/import-dialog";
import { RequestEditor, RequestSendBar, type TunnelOption } from "./components/request-editor";
import { ResponseViewer } from "./components/response-viewer";
import { Sidebar, type SidebarActions } from "./components/sidebar";
import {
  type ResolvedVariable,
  VariableProvider,
  type VariableResolver,
} from "./components/variables";
import { looksSecret } from "./environment-import";
import {
  type CollectionExportFormat,
  downloadTextFile,
  exportOpenApiCollection,
  exportOpenApiYaml,
  exportPostmanCollection,
  exportTesterCollection,
  safeExportFilename,
} from "./export-service";
import { generateLoadScript, type LoadScriptTarget } from "./load-generators";
import {
  applyCookieJarUpdates,
  applyPreScriptToExecuteInput,
  applyQueryChanges,
  applyVariableChanges,
  buildEndpointSuggestions,
  clearLegacyRecentUrlsCache,
  createSendRequestBridge,
  type DraftTab,
  DYNAMIC_VARIABLES,
  dataForSave,
  draftFromDetail,
  emptyData,
  extractResponseCookies,
  getMatchingCookies,
  METHOD_COLORS,
  mergeCookieJarIntoHeaders,
  newDraft,
  parseQuery,
  resolveEffectiveRoute,
  type StoredCookie,
  storeResponseCookies,
  type TabRuntime,
  type TimelineEntry,
  toSnippet,
  unresolvedVariables,
} from "./model";

const TABS_KEY = "tester_api_client_tabs_v1";
const ENV_KEY = "tester_api_client_env_v1";
const RESPONSE_LAYOUT_KEY = "tester_api_client_response_layout_v1";
const MAX_TABS = 24;
const MAX_PERSISTED_BODY = 256 * 1024;
const PREFETCH_CONCURRENCY = 2;
const EXPORT_QUEUE_TOAST_ID = "api-client-export-queue";

/** Gather enabled non-secret collection + active environment variables for load-script generation. */
function collectNonSecretLoadVars(
  collection: CollectionDetail | undefined,
  environment: EnvironmentDetail | null | undefined,
): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const v of collection?.content.variables ?? []) {
    if (v.enabled && v.key && !looksSecret(v.key)) {
      vars[v.key] = v.value;
    }
  }
  for (const v of environment?.variables ?? []) {
    if (v.enabled && v.key && !v.secret && !looksSecret(v.key)) {
      vars[v.key] = v.value;
    }
  }
  return vars;
}

export type ResponseLayout = "horizontal" | "vertical";

function loadResponseLayout(): ResponseLayout {
  try {
    const saved = localStorage.getItem(RESPONSE_LAYOUT_KEY);
    if (saved === "horizontal" || saved === "vertical") return saved;
  } catch {
    // fall through
  }
  return "horizontal";
}

function loadTabs(): { tabs: DraftTab[]; activeKey: string } {
  try {
    const raw = localStorage.getItem(TABS_KEY);
    if (raw) {
      const saved = JSON.parse(raw) as { tabs: DraftTab[]; activeKey: string };
      if (Array.isArray(saved.tabs) && saved.tabs.length) {
        const tabs = saved.tabs.map((t) => ({
          ...newDraft(),
          ...t,
          data: { ...emptyData(), ...t.data },
        }));
        const activeKey = tabs.some((t) => t.key === saved.activeKey)
          ? saved.activeKey
          : tabs[0]!.key;
        return { tabs, activeKey };
      }
    }
  } catch {
    // fall through to a fresh tab
  }
  const first = newDraft();
  return { tabs: [first], activeKey: first.key };
}

function isPristine(tab: DraftTab): boolean {
  return !tab.requestId && !tab.dirty && !tab.url;
}

export function ApiClientScreen() {
  const initial = useMemo(loadTabs, []);
  const resetGenRef = useRef(getSessionResetGeneration());
  const [tabs, setTabs] = useState<DraftTab[]>(initial.tabs);
  const navigate = useNavigate();
  const [activeKey, setActiveKey] = useState(initial.activeKey);
  const [runtime, setRuntime] = useState<Record<string, TabRuntime>>({});

  const [collections, setCollections] = useState<CollectionSummary[] | null>(null);
  const [details, setDetails] = useState<Record<string, CollectionDetail | undefined>>({});
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [history, setHistory] = useState<HistoryEntry[] | null>(null);
  const [environments, setEnvironments] = useState<EnvironmentSummary[]>([]);
  const [activeEnvId, setActiveEnvId] = useState<string | null>(() =>
    localStorage.getItem(ENV_KEY),
  );
  const activeEnvIdRef = useRef(activeEnvId);
  activeEnvIdRef.current = activeEnvId;
  const [activeEnvironment, setActiveEnvironment] = useState<EnvironmentDetail | null>(null);
  const [envVarNames, setEnvVarNames] = useState<Set<string>>(() => new Set());
  const [envVars, setEnvVars] = useState<Record<string, string>>({});
  const envVarsRef = useRef<Record<string, string>>({});
  envVarsRef.current = envVars;
  const activeEnvironmentRef = useRef(activeEnvironment);
  activeEnvironmentRef.current = activeEnvironment;

  const envDetailsCache = useRef(new Map<string, EnvironmentDetail>());
  const envDetailInflight = useRef(new Map<string, Promise<EnvironmentDetail>>());
  const cookieJarRef = useRef<StoredCookie[]>([]);
  const [cookieCount, setCookieCount] = useState(0);
  const updateCookieJar = useCallback((nextJar: StoredCookie[]) => {
    cookieJarRef.current = nextJar;
    setCookieCount(nextJar.length);
  }, []);

  const syncEnvironmentState = useCallback((updated: EnvironmentDetail | null) => {
    activeEnvironmentRef.current = updated;
    setActiveEnvironment(updated);
    const map: Record<string, string> = {};
    if (updated) {
      envDetailsCache.current.set(updated.summary.id, updated);
      for (const v of updated.variables) {
        if (v.enabled && v.key) map[v.key] = v.value;
      }
    }
    envVarsRef.current = map;
    setEnvVars(map);
    setEnvVarNames(new Set(Object.keys(map)));
  }, []);

  const loadEnvironmentDetail = useCallback(async (id: string, opts?: { force?: boolean }) => {
    if (!opts?.force) {
      const cached = envDetailsCache.current.get(id);
      if (cached) return cached;
    }
    let inflight = envDetailInflight.current.get(id);
    if (!inflight) {
      inflight = apiClient
        .getEnvironment(id)
        .then((env) => {
          envDetailsCache.current.set(id, env);
          envDetailInflight.current.delete(id);
          return env;
        })
        .catch((err) => {
          envDetailInflight.current.delete(id);
          throw err;
        });
      envDetailInflight.current.set(id, inflight);
    }
    return inflight;
  }, []);

  const prefetchEnvironmentDetails = useCallback(
    (summaries: EnvironmentSummary[], { priorityId }: { priorityId?: string | null } = {}) => {
      const ids = summaries.map((s) => s.id);
      if (priorityId && ids.includes(priorityId)) {
        void loadEnvironmentDetail(priorityId).catch(() => undefined);
      }
      const rest = ids.filter((id) => id !== priorityId && !envDetailsCache.current.has(id));
      if (rest.length === 0) return;
      let cursor = 0;
      const workers = Array.from({ length: Math.min(2, rest.length) }, async () => {
        while (cursor < rest.length) {
          const id = rest[cursor++]!;
          try {
            await loadEnvironmentDetail(id);
          } catch {
            // optional warm cache
          }
        }
      });
      void Promise.all(workers);
    },
    [loadEnvironmentDetail],
  );
  // Script-set values with nowhere writable to live; memory only, gone on reload.
  const [sessionVars, setSessionVars] = useState<Record<string, string>>({});
  const sessionVarsRef = useRef(sessionVars);
  sessionVarsRef.current = sessionVars;
  const persistQueue = useRef<Promise<void>>(Promise.resolve());
  const [tunnelOptions, setTunnelOptions] = useState<TunnelOption[]>([]);
  const [tunnelsData, setTunnelsData] = useState<TunnelsResponse | null>(null);
  const [tunnelWizardOpen, setTunnelWizardOpen] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const historyRef = useRef<HistoryEntry[] | null>(history);
  historyRef.current = history;

  useEffect(() => {
    clearLegacyRecentUrlsCache();
  }, []);

  const endpointSuggestions = useMemo(
    () => buildEndpointSuggestions(history, details),
    [history, details],
  );

  const deleteRecentByUrl = useCallback((url: string) => {
    const matching = (historyRef.current ?? []).filter((h) => h.url === url);
    if (matching.length === 0) return;
    const ids = new Set(matching.map((h) => h.id));
    setHistory((prev) => prev?.filter((h) => !ids.has(h.id)) ?? prev);
    for (const id of ids) {
      void apiClient.deleteHistory(id).catch(() => undefined);
    }
  }, []);

  const [prompt, setPrompt] = useState<PromptState | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [saveTab, setSaveTab] = useState<DraftTab | null>(null);
  const [newRequestState, setNewRequestState] = useState<{
    collectionId: string;
    folderId: string | null;
  } | null>(null);
  const [settingsDetail, setSettingsDetail] = useState<CollectionDetail | null>(null);
  const [docsDetail, setDocsDetail] = useState<CollectionDetail | null>(null);
  const [runnerCollection, setRunnerCollection] = useState<CollectionDetail | null>(null);
  const [envDialog, setEnvDialog] = useState(false);
  const [importDialog, setImportDialog] = useState(false);
  const [codeTab, setCodeTab] = useState<DraftTab | null>(null);
  const [transferState, setTransferState] = useState<TransferRequestState | null>(null);
  const [loadScriptState, setLoadScriptState] = useState<LoadScriptDialogState | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const sidebarRef = usePanelRef();

  const toggleSidebarPanel = useCallback(() => {
    const panel = sidebarRef.current;
    if (!panel) return;
    if (panel.isCollapsed()) {
      panel.expand();
      setSidebarOpen(true);
    } else {
      panel.collapse();
      setSidebarOpen(false);
    }
  }, [sidebarRef]);

  const [responseLayout, setResponseLayout] = useState<ResponseLayout>(() => loadResponseLayout());

  const handleSetResponseLayout = useCallback((layout: ResponseLayout) => {
    setResponseLayout(layout);
    try {
      localStorage.setItem(RESPONSE_LAYOUT_KEY, layout);
    } catch {
      // ignore
    }
  }, []);

  const toggleResponseLayout = useCallback(() => {
    setResponseLayout((prev) => {
      const next = prev === "horizontal" ? "vertical" : "horizontal";
      try {
        localStorage.setItem(RESPONSE_LAYOUT_KEY, next);
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const aborts = useRef(new Map<string, AbortController>());
  const loading = useRef(new Set<string>());

  const activeTab = tabs.find((t) => t.key === activeKey) ?? tabs[0]!;

  // --- data loading ---

  const loadDetail = useCallback(
    async (id: string, force = false): Promise<CollectionDetail | undefined> => {
      if (loading.current.has(id) && !force) return undefined;
      loading.current.add(id);
      try {
        const detail = await apiClient.getCollection(id);
        setDetails((prev) => ({ ...prev, [id]: detail }));
        setCollections((prev) => prev?.map((c) => (c.id === id ? detail.summary : c)) ?? prev);
        return detail;
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          setCollections((prev) => prev?.filter((c) => c.id !== id) ?? prev);
        }
        return undefined;
      } finally {
        loading.current.delete(id);
      }
    },
    [],
  );

  const requestDetail = useCallback((id: string) => void loadDetail(id), [loadDetail]);

  const refreshEnvironments = useCallback(async () => {
    try {
      const list = await apiClient.listEnvironments();
      setEnvironments(list);
      for (const summary of list) {
        const cached = envDetailsCache.current.get(summary.id);
        if (cached && cached.summary.updated_at !== summary.updated_at) {
          envDetailsCache.current.delete(summary.id);
        }
      }
      for (const id of envDetailsCache.current.keys()) {
        if (!list.some((e) => e.id === id)) envDetailsCache.current.delete(id);
      }
      prefetchEnvironmentDetails(list, { priorityId: activeEnvIdRef.current });
    } catch {
      // environments are optional for sending
    }
  }, [prefetchEnvironmentDetails]);

  const refreshCollections = useCallback(async () => {
    try {
      setCollections(await apiClient.listCollections());
    } catch (error) {
      console.error("Failed to refresh API collections", error);
    }
  }, []);

  const refreshTunnels = useCallback(async () => {
    try {
      const res = await tunnelsApi.list();
      setTunnelsData(res);
      const options: TunnelOption[] = [];
      for (const t of res.tunnels) {
        if (!t.enabled) continue;
        options.push({
          value: `tunnel:${t.id}`,
          label: `${t.name} (SSH Tunnel)`,
          group: "SSH Tunnels (Dynamic)",
        });
        for (const target of t.targets) {
          if (!target.enabled || (target.protocol !== "http" && target.protocol !== "https"))
            continue;
          options.push({
            value: `target:${target.id}`,
            label: `${target.name} (${target.protocol}://${target.targetHost}:${target.targetPort})`,
            group: `Targets · ${t.name}`,
          });
        }
      }
      setTunnelOptions(options);
    } catch {
      // tunnels are optional
    }
  }, []);

  useServerChanges(["api-client:collections"], () => {
    void refreshCollections();
    const activeColId = tabsRef.current.find((t) => t.key === activeKeyRef.current)?.collectionId;
    if (activeColId) void loadDetail(activeColId, true);
  });
  useServerChanges(["api-client:requests"], () => {
    const activeColId = tabsRef.current.find((t) => t.key === activeKeyRef.current)?.collectionId;
    if (activeColId) void loadDetail(activeColId, true);
    void refreshCollections();
  });
  useServerChanges(["api-client:environments"], () => void refreshEnvironments());
  useServerChanges(["api-client:history"], () => {
    void apiClient.listHistory().then(setHistory).catch(() => {});
  });
  useServerChanges(["tunnels"], () => void refreshTunnels());

  // Instant zero-network cross-tab sync (conflict-safe for duplicate /api-client tabs)
  useEffect(() => {
    return subscribeApiClientSync((event) => {
      if (event.type === "request-saved") {
        setDetails((prev) => {
          const col = prev[event.collectionId];
          if (!col) return prev;
          const exists = col.requests.some((r) => r.id === event.requestId);
          const nextRequests = exists
            ? col.requests.map((r) =>
                r.id === event.requestId
                  ? {
                      ...r,
                      name: event.name,
                      method: event.method,
                      url: event.url,
                      folder: event.folder,
                      sort_order: event.sortOrder,
                      updated_at: event.updatedAt,
                    }
                  : r,
              )
            : col.requests;
          return { ...prev, [event.collectionId]: { ...col, requests: nextRequests } };
        });
        setTabs((prev) =>
          prev.map((t) => {
            if (t.requestId !== event.requestId) return t;
            if ((t.baseUpdatedAt ?? 0) >= event.updatedAt) return t;
            if (!t.dirty) {
              return {
                ...t,
                name: event.name,
                method: event.method,
                url: event.url,
                folder: event.folder,
                sortOrder: event.sortOrder,
                data: { ...emptyData(), ...event.data },
                baseUpdatedAt: event.updatedAt,
                conflictUpdatedAt: undefined,
              };
            }
            return { ...t, conflictUpdatedAt: event.updatedAt };
          }),
        );
      } else if (event.type === "request-deleted") {
        setDetails((prev) => {
          const col = prev[event.collectionId];
          if (!col) return prev;
          return {
            ...prev,
            [event.collectionId]: {
              ...col,
              requests: col.requests.filter((r) => r.id !== event.requestId),
            },
          };
        });
        setTabs((prev) =>
          prev.map((t) =>
            t.requestId === event.requestId
              ? { ...t, requestId: null, collectionId: null, baseUpdatedAt: undefined, dirty: true }
              : t,
          ),
        );
      } else if (event.type === "collection-updated") {
        void loadDetail(event.collectionId, true);
        void refreshCollections();
      } else if (event.type === "environment-updated") {
        void refreshEnvironments();
      } else if (event.type === "history-updated") {
        void apiClient.listHistory().then(setHistory).catch(() => {});
      }
    });
  }, [loadDetail, refreshCollections, refreshEnvironments]);

  const handleOpenTunnelWizard = useCallback(async () => {
    if (!tunnelsData) {
      try {
        const res = await tunnelsApi.list();
        setTunnelsData(res);
      } catch (err) {
        toast.error(errorText(err));
        return;
      }
    }
    setTunnelWizardOpen(true);
  }, [tunnelsData]);

  useEffect(() => {
    let cancelled = false;
    let prefetchTimer: number | null = null;
    apiClient
      .listCollections()
      .then(async (list) => {
        if (cancelled) return;
        setCollections(list);
        const activeColId = tabsRef.current.find((t) => t.key === activeKeyRef.current)?.collectionId;
        const firstId = activeColId && list.some((c) => c.id === activeColId) ? activeColId : list[0]?.id;
        if (firstId) setExpanded(new Set([firstId]));
        const liveCollectionIds = new Set(list.map((c) => c.id));
        closeTabsMatchingRef.current(
          (t) =>
            t.requestId !== null &&
            (t.collectionId === null || !liveCollectionIds.has(t.collectionId)),
        );
        // Load active/first collection right away so first paint and active tab stay fast.
        if (firstId) await loadDetail(firstId);
        // Defer remaining collection prefetches so we don't starve HTTP/1.1 connections on mount.
        const queue = list.map((c) => c.id).filter((id) => id !== firstId);
        if (queue.length > 0 && !cancelled) {
          prefetchTimer = window.setTimeout(() => {
            const worker = async () => {
              while (!cancelled && queue.length) await loadDetail(queue.shift()!);
            };
            void Promise.all(Array.from({ length: PREFETCH_CONCURRENCY }, worker)).then(() => {
              if (!cancelled) {
                closeTabsMatchingRef.current((t) => {
                  if (t.requestId === null || t.collectionId === null) return false;
                  const col = detailsRef.current[t.collectionId];
                  return col !== undefined && !col.requests.some((r) => r.id === t.requestId);
                });
              }
            });
          }, 150);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setCollections([]);
          setLoadError(errorText(err));
        }
      });
    const metaTimer = window.setTimeout(() => {
      if (cancelled) return;
      apiClient
        .listHistory()
        .then((h) => !cancelled && setHistory(h))
        .catch(() => !cancelled && setHistory([]));
      void refreshEnvironments();
      void refreshTunnels();
    }, 80);
    return () => {
      cancelled = true;
      if (prefetchTimer !== null) window.clearTimeout(prefetchTimer);
      window.clearTimeout(metaTimer);
    };
  }, [loadDetail, refreshEnvironments, refreshTunnels]);

  useEffect(() => {
    return registerSessionResetHandler(() => {
      resetGenRef.current = getSessionResetGeneration();
      for (const c of aborts.current.values()) c.abort();
      aborts.current.clear();
      const fresh = newDraft();
      setTabs([fresh]);
      setActiveKey(fresh.key);
      setRuntime({});
      setCollections([]);
      setDetails({});
      setExpanded(new Set());
      setHistory([]);
      setEnvironments([]);
      setActiveEnvId(null);
      envDetailsCache.current.clear();
      envDetailInflight.current.clear();
      syncEnvironmentState(null);
      updateCookieJar([]);
    });
  }, [syncEnvironmentState, updateCookieJar]);

  useEffect(() => {
    if (getSessionResetGeneration() !== resetGenRef.current) return;
    if (activeEnvId) localStorage.setItem(ENV_KEY, activeEnvId);
    else localStorage.removeItem(ENV_KEY);
    if (!activeEnvId) {
      syncEnvironmentState(null);
      return;
    }
    const cached = envDetailsCache.current.get(activeEnvId);
    if (cached) syncEnvironmentState(cached);

    let cancelled = false;
    void loadEnvironmentDetail(activeEnvId)
      .then((env) => {
        if (cancelled || activeEnvIdRef.current !== activeEnvId) return;
        syncEnvironmentState(env);
      })
      .catch(() => {
        if (!cancelled && activeEnvIdRef.current === activeEnvId) {
          setActiveEnvId(null);
          syncEnvironmentState(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeEnvId, loadEnvironmentDetail, syncEnvironmentState]);

  const handleSelectEnvironment = useCallback(
    (id: string | null) => {
      if (!id) {
        syncEnvironmentState(null);
        startTransition(() => setActiveEnvId(null));
        return;
      }
      const cached = envDetailsCache.current.get(id);
      if (cached) {
        syncEnvironmentState(cached);
      } else {
        activeEnvironmentRef.current = null;
        setActiveEnvironment(null);
        envVarsRef.current = {};
        setEnvVars({});
        setEnvVarNames(new Set());
      }
      startTransition(() => setActiveEnvId(id));
    },
    [syncEnvironmentState],
  );

  const handleUpdateEnvironmentVariables = useCallback(
    async (variables: EnvironmentVariable[]) => {
      if (!activeEnvironment) return;
      try {
        let updated: EnvironmentDetail;
        if (activeEnvironment.summary.access === "read") {
          updated = await apiClient.saveEnvironmentSecrets(
            activeEnvironment.summary.id,
            variables.filter((r) => r.secret).map((r) => ({ key: r.key, value: r.value })),
          );
        } else {
          updated = await apiClient.updateEnvironment(activeEnvironment.summary.id, {
            name: activeEnvironment.summary.name,
            variables,
          });
        }
        syncEnvironmentState(updated);
        void refreshEnvironments();
        toast.success("Environment variables saved");
      } catch (err) {
        toast.error(errorText(err));
      }
    },
    [activeEnvironment, refreshEnvironments],
  );

  const handleUpdateCollectionVariables = useCallback(
    async (collectionId: string, variables: KeyValue[]) => {
      const col = details[collectionId];
      if (!col) return;
      try {
        const updated = await apiClient.updateCollection(collectionId, {
          name: col.summary.name,
          description: col.summary.description,
          content: {
            ...col.content,
            variables,
          },
          revision: col.summary.revision,
        });
        setDetails((prev) => ({ ...prev, [collectionId]: updated }));
        toast.success("Collection variables saved");
      } catch (err) {
        toast.error(errorText(err));
      }
    },
    [details],
  );

  useEffect(() => {
    const scheduledGen = resetGenRef.current;
    const id = window.setTimeout(() => {
      if (getSessionResetGeneration() !== scheduledGen) return;
      const persisted = tabs.map((t) => {
        const sanitizedAuth = t.data.auth
          ? {
              type: t.data.auth.type,
              add_to: t.data.auth.add_to,
            }
          : t.data.auth;
        const bodyContent =
          (t.data.body_content?.length ?? 0) > MAX_PERSISTED_BODY ? "" : t.data.body_content;
        return {
          ...t,
          data: {
            ...t.data,
            body_content: bodyContent,
            auth: sanitizedAuth,
          },
        };
      });
      try {
        localStorage.setItem(TABS_KEY, JSON.stringify({ tabs: persisted, activeKey }));
      } catch {
        // storage full; tabs still live in memory
      }
    }, 400);
    return () => window.clearTimeout(id);
  }, [tabs, activeKey]);

  useEffect(() => {
    const pending = aborts.current;
    return () => {
      for (const c of pending.values()) c.abort();
    };
  }, []);

  // --- tabs ---

  const activeKeyRef = useRef(activeKey);
  activeKeyRef.current = activeKey;

  const openTab = useCallback((tab: DraftTab) => {
    setTabs((prev) => {
      const current = prev.find((t) => t.key === activeKeyRef.current);
      const base =
        current && isPristine(current) ? prev.filter((t) => t.key !== current.key) : prev;
      const next = [...base, tab];
      return next.length > MAX_TABS ? next.slice(next.length - MAX_TABS) : next;
    });
    setActiveKey(tab.key);
  }, []);

  const closeTab = useCallback((key: string) => {
    aborts.current.get(key)?.abort();
    setTabs((prev) => {
      const index = prev.findIndex((t) => t.key === key);
      const next = prev.filter((t) => t.key !== key);
      if (next.length === 0) {
        const fresh = newDraft();
        setActiveKey(fresh.key);
        return [fresh];
      }
      if (key === activeKeyRef.current) setActiveKey(next[Math.max(0, index - 1)]!.key);
      return next;
    });
    setRuntime((prev) => {
      const { [key]: _gone, ...rest } = prev;
      return rest;
    });
  }, []);

  const patchTab = useCallback((key: string, patch: Partial<DraftTab>) => {
    setTabs((prev) => prev.map((t) => (t.key === key ? { ...t, ...patch, dirty: true } : t)));
  }, []);

  const replaceTab = useCallback((key: string, patch: Partial<DraftTab>) => {
    setTabs((prev) => prev.map((t) => (t.key === key ? { ...t, ...patch } : t)));
  }, []);

  const closeTabsMatching = useCallback((predicate: (t: DraftTab) => boolean) => {
    const removedKeys: string[] = [];
    for (const t of tabsRef.current) {
      if (predicate(t)) {
        removedKeys.push(t.key);
        aborts.current.get(t.key)?.abort();
      }
    }
    if (removedKeys.length === 0) return;
    const removedSet = new Set(removedKeys);
    setTabs((prev) => {
      const next = prev.filter((t) => !removedSet.has(t.key));
      if (next.length === 0) {
        const fresh = newDraft();
        setActiveKey(fresh.key);
        return [fresh];
      }
      if (removedSet.has(activeKeyRef.current)) {
        const firstRemaining = next[0]!;
        setActiveKey(firstRemaining.key);
      }
      return next;
    });
    setRuntime((prev) => {
      const next = { ...prev };
      for (const k of removedKeys) delete next[k];
      return next;
    });
  }, []);

  const closeTabsMatchingRef = useRef(closeTabsMatching);
  closeTabsMatchingRef.current = closeTabsMatching;

  const closeOtherTabs = useCallback(
    (keepKey: string) => closeTabsMatching((t) => t.key !== keepKey),
    [closeTabsMatching],
  );

  const closeAllSavedTabs = useCallback(
    () => closeTabsMatching((t) => t.requestId !== null),
    [closeTabsMatching],
  );

  const closeAllTabs = useCallback(() => closeTabsMatching(() => true), [closeTabsMatching]);

  const exportQueueRef = useRef<{
    active: Map<string, string>;
    completed: number;
    failed: number;
    lastError: string | null;
  }>({ active: new Map(), completed: 0, failed: 0, lastError: null });

  const detachRequests = useCallback((predicate: (t: DraftTab) => boolean) => {
    setTabs((prev) =>
      prev.map((t) =>
        predicate(t) ? { ...t, requestId: null, collectionId: null, folder: null, dirty: true } : t,
      ),
    );
  }, []);

  // --- send / save ---

  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const envRef = activeEnvIdRef;

  /**
   * Writes script variable changes where the script asked for them. Anything that can't be
   * stored (read-only target, no environment selected, `pm.variables`) stays in session memory.
   */
  const persistScriptVariables = useCallback(
    (
      changes: Record<string, string | null>,
      scopes: Record<string, VariableScope>,
      collectionId: string | null,
    ) => {
      const run = async () => {
        const byScope = { environment: {}, collection: {}, local: {} } as Record<
          VariableScope,
          Record<string, string | null>
        >;
        for (const [k, v] of Object.entries(changes)) byScope[scopes[k] ?? "local"][k] = v;
        const session: Record<string, string | null> = { ...byScope.local };
        const saved: string[] = [];

        const envChanges = byScope.environment;
        const env = activeEnvironmentRef.current;
        if (Object.keys(envChanges).length) {
          if (!env || env.summary.id !== envRef.current) {
            Object.assign(session, envChanges);
          } else {
            const changed = Object.entries(envChanges).filter(([k, v]) => {
              const current = env.variables.find((row) => row.key === k);
              return v === null ? current !== undefined : current?.value !== v || !current.enabled;
            });
            try {
              let updated: EnvironmentDetail | null = null;
              if (changed.length && env.summary.access !== "read") {
                // Optimistically update envVars immediately so autocomplete & UI reflect changes in realtime
                const optimisticVars = applyVariableChanges(
                  env.variables.map((row) => ({
                    ...row,
                    enabled: row.enabled || row.key in envChanges,
                  })),
                  Object.fromEntries(changed),
                  (key, value) => ({ key, value, enabled: true, secret: looksSecret(key) }),
                );
                syncEnvironmentState({ ...env, variables: optimisticVars });
                updated = await apiClient.updateEnvironment(env.summary.id, {
                  name: env.summary.name,
                  variables: applyVariableChanges(
                    env.variables.map((row) => ({
                      ...row,
                      enabled: row.enabled || row.key in envChanges,
                    })),
                    Object.fromEntries(changed),
                    (key, value) => ({ key, value, enabled: true, secret: looksSecret(key) }),
                  ),
                });
              } else if (changed.length) {
                // Read-only shared environment: only this user's secret values are writable.
                const secrets = changed.filter(
                  ([k, v]) =>
                    v !== null && env.variables.some((row) => row.key === k && row.secret),
                );
                if (secrets.length) {
                  updated = await apiClient.saveEnvironmentSecrets(
                    env.summary.id,
                    secrets.map(([key, value]) => ({ key, value: value! })),
                  );
                }
                for (const [k, v] of changed) if (!secrets.some(([s]) => s === k)) session[k] = v;
              }
              if (updated && envRef.current === updated.summary.id) {
                syncEnvironmentState(updated);
                saved.push(`environment "${updated.summary.name}"`);
              }
            } catch (err) {
              Object.assign(session, envChanges);
              toast.error("Couldn't save environment variables", errorText(err));
            }
          }
        }

        const colChanges = byScope.collection;
        const col = collectionId ? detailsRef.current[collectionId] : undefined;
        if (Object.keys(colChanges).length) {
          const changed = Object.entries(colChanges).filter(([k, v]) => {
            const current = col?.content.variables.find((row) => row.key === k);
            return v === null ? current !== undefined : current?.value !== v || !current.enabled;
          });
          if (!col || col.summary.access === "read") {
            Object.assign(session, colChanges);
          } else if (changed.length) {
            try {
              const nextColVars = applyVariableChanges(
                col.content.variables.map((row) => ({
                  ...row,
                  enabled: row.enabled || row.key in colChanges,
                })),
                Object.fromEntries(changed),
                (key, value) => ({ key, value, enabled: true, description: null }),
              );
              const optimisticCol: CollectionDetail = {
                ...col,
                content: { ...col.content, variables: nextColVars },
              };
              detailsRef.current = { ...detailsRef.current, [col.summary.id]: optimisticCol };
              setDetails((prev) => ({ ...prev, [col.summary.id]: optimisticCol }));
              const updated = await apiClient.updateCollection(col.summary.id, {
                name: col.summary.name,
                description: col.summary.description,
                content: optimisticCol.content,
                revision: col.summary.revision,
              });
              detailsRef.current = { ...detailsRef.current, [updated.summary.id]: updated };
              setDetails((prev) => ({ ...prev, [updated.summary.id]: updated }));
              saved.push(`collection "${updated.summary.name}"`);
            } catch (err) {
              Object.assign(session, colChanges);
              toast.error("Couldn't save collection variables", errorText(err));
            }
          }
        }

        const prevSession = sessionVarsRef.current;
        const next = { ...prevSession };
        for (const k of Object.keys(changes)) if (!(k in session)) delete next[k];
        for (const [k, v] of Object.entries(session)) {
          if (v === null) delete next[k];
          else next[k] = v;
        }
        const keys = new Set([...Object.keys(prevSession), ...Object.keys(next)]);
        if ([...keys].some((k) => prevSession[k] !== next[k])) {
          sessionVarsRef.current = next;
          setSessionVars(next);
          if (Object.entries(session).some(([k, v]) => v !== null && prevSession[k] !== v)) {
            saved.push("this session (memory only)");
          }
        }
        if (saved.length) toast.success("Script variables saved", `Stored in ${saved.join(", ")}.`);
      };
      persistQueue.current = persistQueue.current.then(run, run);
    },
    [syncEnvironmentState],
  );

  const send = useCallback(
    async (key: string) => {
      const tab = tabsRef.current.find((t) => t.key === key);
      if (!tab?.url.trim()) return;
      aborts.current.get(key)?.abort();
      const controller = new AbortController();
      aborts.current.set(key, controller);
      const startedAt = Date.now();
      const effectiveRoute = resolveEffectiveRoute(
        tab.data,
        detailsRef.current[tab.collectionId ?? ""]?.content,
      );
      const routeSuffix = effectiveRoute.inherited ? " (inherited from collection)" : "";
      const routeLabel = effectiveRoute.tunnel_target_id
        ? `Proxy target (${effectiveRoute.tunnel_target_id})${routeSuffix}`
        : effectiveRoute.tunnel_id
          ? `SSH Tunnel (${effectiveRoute.tunnel_id})${routeSuffix}`
          : "No proxy (Direct server egress)";

      setRuntime((prev) => ({
        ...prev,
        [key]: {
          response: prev[key]?.response ?? null,
          error: null,
          sending: true,
          preScriptResult: prev[key]?.preScriptResult ?? null,
          postScriptResult: prev[key]?.postScriptResult ?? null,
          timeline: prev[key]?.timeline ?? [],
        },
      }));

      const input: ExecuteInput = {
        method: tab.method,
        url: tab.url,
        headers: [...tab.data.headers],
        params: [],
        auth: tab.data.auth,
        body_type: tab.data.body_type,
        body_content: tab.data.body_content,
        timeout_seconds: tab.data.timeout_seconds,
        follow_redirects: tab.data.follow_redirects,
        tls_verify: tab.data.tls_verify,
        route_mode: tab.data.route_mode ?? "inherit",
        tunnel_target_id: effectiveRoute.tunnel_target_id,
        tunnel_id: effectiveRoute.tunnel_id,
        environment_id: envRef.current,
        collection_id: tab.collectionId,
        request_id: tab.requestId,
      };

      let preScriptResult: ScriptOutput | null = null;
      let postScriptResult: ScriptOutput | null = null;

      // Same precedence as the server: collection, then environment, then session/script values.
      const mergedVariables: Record<string, string> = Object.create(null);
      for (const v of detailsRef.current[tab.collectionId ?? ""]?.content.variables ?? []) {
        if (v.enabled && v.key) mergedVariables[v.key] = v.value;
      }
      Object.assign(mergedVariables, envVarsRef.current, sessionVarsRef.current);
      const overrides: Record<string, string> = { ...sessionVarsRef.current };
      const changes: Record<string, string | null> = {};
      const scopes: Record<string, VariableScope> = {};
      const collect = (result: ScriptOutput) => {
        for (const [k, v] of Object.entries(result.variables)) {
          if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
          changes[k] = v;
          scopes[k] = result.variableScopes?.[k] ?? "local";
          if (v === null) {
            delete mergedVariables[k];
            delete overrides[k];
          } else {
            mergedVariables[k] = v;
            overrides[k] = v;
          }
        }
      };

      const preallocateSequencesForScript = async (code: string) =>
        preallocateSequencesForCode(code, {
          onWarning: (seqName, warning) => {
            toast.warning(`Sequence "${seqName}" alert`, warning);
          },
        });

      const vaultVars: Record<string, string> = Object.create(null);
      for (const v of activeEnvironmentRef.current?.variables ?? []) {
        if (v.enabled && v.secret && v.key) vaultVars[v.key] = v.value;
      }
      const collectionName = detailsRef.current[tab.collectionId ?? ""]?.summary.name;
      const scriptLocation = [collectionName, tab.name].filter((seg): seg is string =>
        Boolean(seg && seg.trim()),
      );
      const jarCookies = getMatchingCookies(cookieJarRef.current, input.url, mergedVariables);
      input.headers = mergeCookieJarIntoHeaders(input.headers, jarCookies);

      const scriptBridge = createSendRequestBridge(
        (subInput, sig) => apiClient.send(subInput, sig),
        controller.signal,
        {
          environment_id: envRef.current,
          variables: overrides,
          tunnel_target_id: effectiveRoute.tunnel_target_id,
          tunnel_id: effectiveRoute.tunnel_id,
          collection_id: tab.collectionId,
          follow_redirects: tab.data.follow_redirects,
          tls_verify: tab.data.tls_verify,
          timeout_seconds: tab.data.timeout_seconds,
        },
        {
          getCookies: (subUrl) => getMatchingCookies(cookieJarRef.current, subUrl, mergedVariables),
          onResponseCookies: (subUrl, resHeaders) =>
            updateCookieJar(
              storeResponseCookies(cookieJarRef.current, resHeaders, subUrl, mergedVariables),
            ),
        },
      );

      // 1. Run Pre-request script if configured
      if (tab.data.pre_request_script?.trim()) {
        try {
          const preallocatedSeqs = await preallocateSequencesForScript(tab.data.pre_request_script);

          preScriptResult = await runScript(
            {
              phase: "pre-request",
              code: tab.data.pre_request_script,
              requestName: tab.name,
              requestId: tab.requestId ?? tab.key,
              environmentName: activeEnvironmentRef.current?.summary.name ?? "",
              variables: mergedVariables,
              vault: vaultVars,
              cookies: jarCookies,
              location: scriptLocation,
              sequences: preallocatedSeqs.sequences,
              ...(Object.keys(preallocatedSeqs.errors).length
                ? { sequenceErrors: preallocatedSeqs.errors }
                : {}),
              request: {
                method: tab.method,
                url: tab.url,
                headers: input.headers.filter((h) => h.enabled).map((h) => [h.name, h.value]),
                body: tab.data.body_content,
                bodyType: tab.data.body_type,
              },
              response: null,
            },
            undefined,
            { sendRequest: scriptBridge },
          );

          if (preScriptResult.error) {
            toast.error("Pre-request script error", preScriptResult.error);
          }
          collect(preScriptResult);
          setRuntime((prev) => ({
            ...prev,
            [key]: {
              response: prev[key]?.response ?? null,
              error: prev[key]?.error ?? null,
              sending: true,
              preScriptResult,
              postScriptResult: prev[key]?.postScriptResult ?? null,
              timeline: prev[key]?.timeline ?? [],
            },
          }));
          if (Object.keys(preScriptResult.variables).length) {
            const preScopes: Record<string, VariableScope> = {};
            for (const k of Object.keys(preScriptResult.variables)) {
              preScopes[k] = preScriptResult.variableScopes?.[k] ?? "local";
            }
            persistScriptVariables(preScriptResult.variables, preScopes, tab.collectionId);
          }
          if (preScriptResult.cookies) {
            updateCookieJar(
              applyCookieJarUpdates(
                cookieJarRef.current,
                preScriptResult.cookies,
                preScriptResult.url ?? input.url,
                mergedVariables,
              ),
            );
          }
          Object.assign(input, applyPreScriptToExecuteInput(input, preScriptResult));

          if (preScriptResult.skipRequest) {
            setRuntime((prev) => ({
              ...prev,
              [key]: {
                response: prev[key]?.response ?? null,
                error: null,
                sending: false,
                preScriptResult,
                postScriptResult: null,
                timeline: prev[key]?.timeline ?? [],
              },
            }));
            toast.info(
              "Request skipped",
              "Skipped by pm.execution.skipRequest() in pre-request script.",
            );
            return;
          }
        } catch (scriptErr) {
          const errMsg = errorText(scriptErr);
          console.error("Pre-request script error:", scriptErr);
          preScriptResult = {
            ok: false,
            error: errMsg,
            logs: [{ level: "error", message: `Pre-request script error: ${errMsg}` }],
            tests: [],
            variables: {},
            headers: {},
            query: {},
            durationMs: 0,
          };
          toast.error("Pre-request script error", errMsg);
        }
      }
      if (Object.keys(overrides).length) input.variables = overrides;

      try {
        const response = await apiClient.send(input, controller.signal);
        const nextCookieJar = storeResponseCookies(
          cookieJarRef.current,
          response.headers,
          response.url || input.url,
          mergedVariables,
        );
        updateCookieJar(nextCookieJar);

        // 2. Run Post-request script (tests) if configured
        if (tab.data.post_request_script?.trim()) {
          try {
            const postSeqs = await preallocateSequencesForScript(tab.data.post_request_script);
            const responseCookies = extractResponseCookies(response.headers);
            const mergedCookies = {
              ...getMatchingCookies(nextCookieJar, response.url || input.url, mergedVariables),
              ...responseCookies,
            };
            postScriptResult = await runScript(
              {
                phase: "post-response",
                code: tab.data.post_request_script,
                requestName: tab.name,
                requestId: tab.requestId ?? tab.key,
                environmentName: activeEnvironmentRef.current?.summary.name ?? "",
                variables: mergedVariables,
                vault: vaultVars,
                cookies: mergedCookies,
                location: scriptLocation,
                sequences: postSeqs.sequences,
                ...(Object.keys(postSeqs.errors).length ? { sequenceErrors: postSeqs.errors } : {}),
                request: {
                  method: input.method,
                  url: response.url || input.url,
                  headers: input.headers.filter((h) => h.enabled).map((h) => [h.name, h.value]),
                  body: input.body_content,
                  bodyType: input.body_type,
                },
                response: {
                  status: response.status,
                  statusText: response.status_text || "",
                  headers: response.headers.map((h) => [h.name, h.value]),
                  body: response.body,
                  bodyTruncated: false,
                  responseTimeMs: response.duration_ms,
                  sizeBytes: response.size_bytes,
                },
              },
              undefined,
              { sendRequest: scriptBridge },
            );
            if (postScriptResult.error) {
              toast.error("Post-request script error", postScriptResult.error);
            }
            collect(postScriptResult);
            if (Object.keys(postScriptResult.variables).length) {
              const postScopes: Record<string, VariableScope> = {};
              for (const k of Object.keys(postScriptResult.variables)) {
                postScopes[k] = postScriptResult.variableScopes?.[k] ?? "local";
              }
              persistScriptVariables(postScriptResult.variables, postScopes, tab.collectionId);
            }
          } catch (scriptErr) {
            const errMsg = errorText(scriptErr);
            console.error("Post-request script error:", scriptErr);
            postScriptResult = {
              ok: false,
              error: errMsg,
              logs: [{ level: "error", message: `Post-request script error: ${errMsg}` }],
              tests: [],
              variables: {},
              headers: {},
              query: {},
              durationMs: 0,
            };
            toast.error("Post-request script error", errMsg);
          }
        }

        const tableOps: ScriptTableWriteOp[] = [
          ...(preScriptResult?.tableWrites ?? []),
          ...(postScriptResult?.tableWrites ?? []),
        ];
        for (const op of tableOps) {
          try {
            const cap = await tablesApi.capture({
              table: op.table,
              records: [op.record],
              upsert_by: op.upsertBy ?? null,
              create_if_missing: op.createIfMissing ?? true,
              auto_add_columns: true,
              notes: op.notes ?? "",
              source: {
                source: "script",
                request_name: tab.name,
                method: tab.method,
                url: response.url,
                status: response.status,
                duration_ms: response.duration_ms,
              },
            });
            toast.success(
              cap.updated > 0
                ? `Updated record in table "${cap.table_name}"`
                : `Saved record to table "${cap.table_name}"`,
            );
          } catch (tblErr) {
            toast.error(
              `Failed to save to table "${op.table}"`,
              tblErr instanceof Error ? tblErr.message : String(tblErr),
            );
          }
        }

        const tlEntry: TimelineEntry = {
          id: response.history_id ?? `tl_${startedAt}_${Math.random().toString(36).slice(2, 8)}`,
          timestamp: Date.now(),
          method: tab.method,
          url: tab.url,
          resolvedUrl: response.url || input.url,
          requestName: tab.requestId ? tab.name : undefined,
          routeLabel,
          tlsVerify: input.tls_verify,
          followRedirects: input.follow_redirects,
          timeoutSeconds: input.timeout_seconds,
          requestHeaders: [...input.headers],
          requestBody: input.body_content,
          requestBodyType: input.body_type,
          status: response.status,
          statusText: response.status_text || "",
          durationMs: response.duration_ms,
          sizeBytes: response.size_bytes,
          redirected: response.redirected,
          responseHeaders: response.headers,
          responseBody: response.body,
          isBinary: response.is_binary,
          error: response.error_message ?? null,
          errorCode: response.error_code ?? null,
        };

        setRuntime((prev) => ({
          ...prev,
          [key]: {
            response,
            error: null,
            sending: false,
            preScriptResult,
            postScriptResult,
            timeline: [tlEntry, ...(prev[key]?.timeline ?? [])].slice(0, 50),
          },
        }));
        if (response.history_id) {
          const entry: HistoryEntry = {
            id: response.history_id,
            method: tab.method,
            url: response.url,
            status: response.status || null,
            duration_ms: response.duration_ms,
            size_bytes: response.size_bytes,
            error_code: response.error_code,
            created_at: Date.now(),
          };
          setHistory((prev) => [entry, ...(prev ?? [])].slice(0, 500));
        }
      } catch (err) {
        if (controller.signal.aborted) {
          setRuntime((prev) => ({
            ...prev,
            [key]: {
              response: prev[key]?.response ?? null,
              error: null,
              sending: false,
              preScriptResult,
              postScriptResult: null,
              timeline: prev[key]?.timeline ?? [],
            },
          }));
        } else {
          const msg = errorText(err);
          const apiErr = err instanceof ApiError ? err : null;
          const errBody = apiErr?.details?.body ?? "";
          const errHeaders = apiErr?.details?.headers ?? [];
          const hasResponsePayload = Boolean(apiErr && errBody.trim().length > 0);
          const syntheticResponse: ExecuteResponse | null =
            hasResponsePayload && apiErr
              ? {
                  status: apiErr.status,
                  status_text: apiErr.details?.statusText || "",
                  headers: errHeaders,
                  body: errBody,
                  body_base64: "",
                  is_binary: false,
                  url: input.url,
                  redirected: false,
                  duration_ms: Math.max(0, Date.now() - startedAt),
                  size_bytes: new TextEncoder().encode(errBody).length,
                  history_id: null,
                  error_code: null,
                  error_message: null,
                }
              : null;
          const tlErrEntry: TimelineEntry = {
            id: `tl_${startedAt}_${Math.random().toString(36).slice(2, 8)}`,
            timestamp: Date.now(),
            method: tab.method,
            url: tab.url,
            resolvedUrl: input.url,
            requestName: tab.requestId ? tab.name : undefined,
            routeLabel,
            tlsVerify: input.tls_verify,
            followRedirects: input.follow_redirects,
            timeoutSeconds: input.timeout_seconds,
            requestHeaders: [...input.headers],
            requestBody: input.body_content,
            requestBodyType: input.body_type,
            status: apiErr ? apiErr.status : 0,
            statusText: apiErr ? apiErr.details?.statusText || apiErr.code : "Failed",
            durationMs: Math.max(0, Date.now() - startedAt),
            sizeBytes: syntheticResponse ? syntheticResponse.size_bytes : 0,
            redirected: false,
            responseHeaders: errHeaders,
            responseBody: errBody,
            isBinary: false,
            error: syntheticResponse ? null : msg,
            errorCode: apiErr ? apiErr.code : null,
          };
          toast.error("Request failed", msg);
          setRuntime((prev) => ({
            ...prev,
            [key]: {
              response: syntheticResponse,
              error: syntheticResponse ? null : msg,
              sending: false,
              preScriptResult,
              postScriptResult: null,
              timeline: [tlErrEntry, ...(prev[key]?.timeline ?? [])].slice(0, 50),
            },
          }));
        }
      } finally {
        if (aborts.current.get(key) === controller) aborts.current.delete(key);
      }
    },
    [persistScriptVariables],
  );

  const cancel = useCallback((key: string) => aborts.current.get(key)?.abort(), []);

  const afterSave = useCallback(
    async (collectionId: string) => {
      await loadDetail(collectionId, true);
      setExpanded((prev) => new Set(prev).add(collectionId));
    },
    [loadDetail],
  );

  const save = useCallback(
    async (key: string, silent = false, forceOverwrite = false) => {
      const tab = tabsRef.current.find((t) => t.key === key);
      if (!tab) return;
      if (!tab.requestId) {
        if (!silent) setSaveTab(tab);
        return;
      }
      try {
        const saved = await apiClient.updateRequest(tab.requestId, {
          name: tab.name,
          method: tab.method,
          url: tab.url,
          folder: tab.folder,
          data: dataForSave(tab),
          sort_order: tab.sortOrder,
          expected_updated_at: forceOverwrite ? undefined : tab.baseUpdatedAt,
        });
        replaceTab(key, {
          dirty: false,
          name: saved.summary.name,
          baseUpdatedAt: saved.summary.updated_at,
          conflictUpdatedAt: undefined,
        });
        publishApiClientSync({
          type: "request-saved",
          requestId: saved.summary.id,
          collectionId: saved.summary.collection_id,
          name: saved.summary.name,
          method: saved.summary.method,
          url: saved.summary.url,
          folder: saved.summary.folder,
          sortOrder: saved.summary.sort_order,
          updatedAt: saved.summary.updated_at,
          data: saved.data,
        });
        // Patch local summary directly instead of re-fetching/decrypting the entire collection.
        setDetails((prev) => {
          const current = prev[saved.summary.collection_id];
          if (!current) return prev;
          const exists = current.requests.some((r) => r.id === saved.summary.id);
          const nextReqs = exists
            ? current.requests.map((r) => (r.id === saved.summary.id ? saved.summary : r))
            : [...current.requests, saved.summary];
          nextReqs.sort((a, b) => a.sort_order - b.sort_order);
          return {
            ...prev,
            [saved.summary.collection_id]: {
              ...current,
              summary: { ...current.summary, request_count: nextReqs.length },
              requests: nextReqs,
            },
          };
        });
        setExpanded((prev) => new Set(prev).add(saved.summary.collection_id));
        if (!silent) {
          toast.success(`Saved "${saved.summary.name}"`);
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          replaceTab(key, { requestId: null, collectionId: null, baseUpdatedAt: undefined });
          if (!silent) setSaveTab({ ...tab, requestId: null, collectionId: null });
        } else if (err instanceof ApiError && err.status === 409) {
          replaceTab(key, { conflictUpdatedAt: Date.now() });
          if (!silent) {
            toast.warning(
              "Conflict detected",
              "This request changed in another tab or session. Reload latest or overwrite.",
            );
          }
        } else {
          const msg = errorText(err);
          toast.error("Save failed", msg);
          setRuntime((prev) => ({
            ...prev,
            [key]: {
              response: prev[key]?.response ?? null,
              sending: false,
              error: `Save failed: ${msg}`,
            },
          }));
        }
      }
    },
    [afterSave, replaceTab],
  );

  const reloadTabFromServer = useCallback(
    async (key: string) => {
      const tab = tabsRef.current.find((t) => t.key === key);
      if (!tab?.requestId) return;
      try {
        const latest = await apiClient.getRequest(tab.requestId);
        const fresh = draftFromDetail(latest);
        replaceTab(key, {
          name: fresh.name,
          method: fresh.method,
          url: fresh.url,
          folder: fresh.folder,
          sortOrder: fresh.sortOrder,
          data: fresh.data,
          dirty: false,
          baseUpdatedAt: fresh.baseUpdatedAt,
          conflictUpdatedAt: undefined,
        });
        toast.success(`Reloaded latest "${latest.summary.name}"`);
      } catch (err) {
        toast.error("Could not reload request", errorText(err));
      }
    },
    [replaceTab],
  );

  const saveAs = useCallback(
    async ({
      name,
      collectionId,
      folder,
    }: {
      name: string;
      collectionId: string;
      folder: string | null;
    }) => {
      if (!saveTab) return;
      try {
        const tab = tabsRef.current.find((t) => t.key === saveTab.key) ?? saveTab;
        const created = await apiClient.createRequest(collectionId, {
          name,
          method: tab.method,
          url: tab.url,
          folder,
          data: dataForSave(tab),
          sort_order: details[collectionId]?.requests.length ?? 0,
        });
        replaceTab(tab.key, {
          requestId: created.summary.id,
          collectionId,
          folder,
          name: created.summary.name,
          sortOrder: created.summary.sort_order,
          dirty: false,
          baseUpdatedAt: created.summary.updated_at,
        });
        setDetails((prev) => {
          const current = prev[collectionId];
          if (!current) return prev;
          const nextReqs = [...current.requests, created.summary].sort(
            (a, b) => a.sort_order - b.sort_order,
          );
          return {
            ...prev,
            [collectionId]: {
              ...current,
              summary: { ...current.summary, request_count: nextReqs.length },
              requests: nextReqs,
            },
          };
        });
        setCollections(
          (prev) =>
            prev?.map((c) =>
              c.id === collectionId ? { ...c, request_count: c.request_count + 1 } : c,
            ) ?? prev,
        );
        setExpanded((prev) => new Set(prev).add(collectionId));
        toast.success(`Request "${name}" saved`);
      } catch (err) {
        toast.error("Failed to save request", errorText(err));
      }
    },
    [saveTab, details, replaceTab, afterSave],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.altKey && e.key.toLowerCase() === "l") {
        e.preventDefault();
        toggleResponseLayout();
        return;
      }
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.key === "Enter") {
        e.preventDefault();
        void send(activeKeyRef.current);
      } else if (e.key.toLowerCase() === "s") {
        e.preventDefault();
        void save(activeKeyRef.current);
      } else if (e.key === "\\") {
        e.preventDefault();
        toggleResponseLayout();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [send, save, toggleResponseLayout]);

  // --- collection mutations ---

  const detailsRef = useRef(details);
  detailsRef.current = details;

  const mutateFolders = useCallback(
    async (collectionId: string, change: (folders: FolderItem[]) => FolderItem[]) => {
      const detail = detailsRef.current[collectionId] ?? (await loadDetail(collectionId, true));
      if (!detail) throw new Error("Collection not found.");
      const updated = await apiClient.updateCollection(collectionId, {
        name: detail.summary.name,
        description: detail.summary.description,
        revision: detail.summary.revision,
        content: { ...detail.content, folders: change(detail.content.folders) },
      });
      setDetails((prev) => ({ ...prev, [collectionId]: updated }));
      setCollections(
        (prev) => prev?.map((c) => (c.id === collectionId ? updated.summary : c)) ?? prev,
      );
    },
    [loadDetail],
  );

  const actions = useMemo<SidebarActions>(
    () => ({
      toggleCollection: (id) => {
        setExpanded((prev) => {
          const next = new Set(prev);
          if (next.has(id)) next.delete(id);
          else next.add(id);
          return next;
        });
        if (!detailsRef.current[id]) void loadDetail(id);
      },
      openRequest: async (summary: RequestSummary) => {
        const existing = tabsRef.current.find((t) => t.requestId === summary.id);
        if (existing) {
          setActiveKey(existing.key);
          return;
        }
        try {
          openTab(draftFromDetail(await apiClient.getRequest(summary.id)));
        } catch (err) {
          setLoadError(errorText(err));
        }
      },
      newRequest: (collectionId, folderId) => {
        setNewRequestState({ collectionId, folderId });
      },
      newGraphqlRequest: (collectionId, folderId) => {
        setNewRequestState({ collectionId, folderId });
      },
      runCollection: async (summary) => {
        const detail = (await loadDetail(summary.id, true)) ?? detailsRef.current[summary.id];
        if (!detail || detail.requests.length === 0) {
          toast.info(`Collection "${summary.name}" has no requests to run.`);
          return;
        }
        setRunnerCollection(detail);
      },
      openDocumentation: async (summary) => {
        const detail = (await loadDetail(summary.id, true)) ?? detailsRef.current[summary.id];
        if (detail) setDocsDetail(detail);
      },
      configureMockServer: (summary) => {
        toast.info(`Mock server configuration for "${summary.name}" is coming soon.`);
      },
      renameCollection: (summary) =>
        setPrompt({
          title: "Rename collection",
          label: "Name",
          initial: summary.name,
          confirm: "Save",
          onSubmit: async (name) => {
            try {
              const latestSummary = await apiClient.patchCollection(summary.id, {
                name,
                revision: detailsRef.current[summary.id]?.summary.revision ?? summary.revision,
              });
              setDetails((prev) => {
                const cur = prev[summary.id];
                if (!cur) return prev;
                return { ...prev, [summary.id]: { ...cur, summary: latestSummary } };
              });
              setCollections(
                (prev) => prev?.map((c) => (c.id === summary.id ? latestSummary : c)) ?? prev,
              );
              toast.success(`Renamed collection to "${name}"`);
            } catch (err) {
              toast.error("Failed to rename collection", errorText(err));
            }
          },
        }),
      duplicateCollection: async (summary) => {
        try {
          const created = await apiClient.duplicateCollection(summary.id);
          setCollections((prev) => [created.summary, ...(prev ?? [])]);
          setDetails((prev) => ({ ...prev, [created.summary.id]: created }));
          setExpanded((prev) => new Set(prev).add(created.summary.id));
          toast.success(`Duplicated "${summary.name}"`);
        } catch (err) {
          toast.error("Failed to duplicate collection", errorText(err));
        }
      },
      exportCollection: async (summary, format: CollectionExportFormat) => {
        const jobId = `${summary.id}:${format}:${Date.now()}`;
        const label =
          format === "tester"
            ? "Tester JSON"
            : format === "postman"
              ? "Postman"
              : format === "openapi-yaml"
                ? "OpenAPI YAML"
                : "OpenAPI";
        const q = exportQueueRef.current;
        q.active.set(jobId, `${summary.name} (${label})`);

        const renderQueueToast = () => {
          const activeNames = Array.from(q.active.values());
          if (activeNames.length > 0) {
            const title =
              activeNames.length === 1
                ? `Exporting "${activeNames[0]}"...`
                : `Exporting ${activeNames.length} collections...`;
            const parts: string[] = [];
            if (activeNames.length > 1) parts.push(activeNames.join(", "));
            if (q.completed > 0) parts.push(`${q.completed} done`);
            if (q.failed > 0) parts.push(`${q.failed} failed`);
            toast.loading(title, parts.length > 0 ? parts.join(" · ") : "Preparing file...", {
              id: EXPORT_QUEUE_TOAST_ID,
            });
            return;
          }
          const done = q.completed;
          const failed = q.failed;
          const lastError = q.lastError;
          q.completed = 0;
          q.failed = 0;
          q.lastError = null;
          if (failed === 0) {
            toast.success(
              done === 1
                ? `Exported "${summary.name}" as ${label}`
                : `Exported ${done} collections`,
              undefined,
              { id: EXPORT_QUEUE_TOAST_ID, duration: 4000 },
            );
          } else if (done === 0) {
            toast.error(
              failed === 1
                ? "Failed to export collection"
                : `Failed to export ${failed} collections`,
              lastError ?? undefined,
              { id: EXPORT_QUEUE_TOAST_ID, duration: 6000 },
            );
          } else {
            toast.error(
              `Exported ${done}, failed ${failed}`,
              lastError ?? undefined,
              { id: EXPORT_QUEUE_TOAST_ID, duration: 6000 },
            );
          }
        };

        renderQueueToast();
        try {
          const detail = (await loadDetail(summary.id, true)) ?? detailsRef.current[summary.id];
          if (!detail) throw new Error("Collection details are unavailable.");
          const fetchedRequests = await Promise.all(
            (detail.requests ?? []).map((r) => apiClient.getRequest(r.id)),
          );
          const openTabsByReqId = new Map(
            tabsRef.current.filter((t) => t.requestId).map((t) => [t.requestId!, t]),
          );
          const requests = fetchedRequests.map((req) => {
            const tab = openTabsByReqId.get(req.summary.id);
            if (!tab) return req;
            return {
              summary: {
                ...req.summary,
                name: tab.name,
                method: tab.method,
                url: tab.url,
                folder: tab.folder,
              },
              data: dataForSave(tab),
            };
          });
          const content =
            format === "openapi-yaml"
              ? exportOpenApiYaml(detail, requests)
              : JSON.stringify(
                  format === "postman"
                    ? exportPostmanCollection(detail, requests)
                    : format === "openapi"
                      ? exportOpenApiCollection(detail, requests)
                      : exportTesterCollection(detail, requests),
                  null,
                  2,
                );
          const extension =
            format === "postman"
              ? ".postman_collection.json"
              : format === "openapi"
                ? ".openapi.json"
                : format === "openapi-yaml"
                  ? ".openapi.yaml"
                  : ".collection.json";
          downloadTextFile(
            `${safeExportFilename(summary.name)}${extension}`,
            content,
            format === "openapi-yaml" ? "application/yaml;charset=utf-8" : "application/json",
          );
          q.active.delete(jobId);
          q.completed += 1;
          renderQueueToast();
        } catch (err) {
          q.active.delete(jobId);
          q.failed += 1;
          q.lastError = errorText(err);
          renderQueueToast();
        }
      },
      newBlankRequest: () => openTab(newDraft()),
      newCollection: () =>
        setPrompt({
          title: "New collection",
          label: "Name",
          initial: "",
          confirm: "Create",
          onSubmit: async (name) => {
            try {
              const created = await apiClient.createCollection({ name });
              setCollections((prev) => [created.summary, ...(prev ?? [])]);
              setDetails((prev) => ({ ...prev, [created.summary.id]: created }));
              setExpanded((prev) => new Set(prev).add(created.summary.id));
              toast.success(`Collection "${name}" created`);
            } catch (err) {
              toast.error("Failed to create collection", errorText(err));
            }
          },
        }),
      openEnvironments: () => setEnvDialog(true),
      openImport: () => setImportDialog(true),
      collectionSettings: async (id) => {
        const detail = (await loadDetail(id, true)) ?? detailsRef.current[id];
        if (detail) setSettingsDetail(detail);
      },
      deleteCollection: (summary) =>
        setConfirm({
          title: `Delete “${summary.name}”?`,
          message: `This deletes the collection and its ${summary.request_count} saved requests for everyone it's shared with.`,
          confirm: "Delete collection",
          onConfirm: async () => {
            const prevDetail = detailsRef.current[summary.id];
            // Optimistically update UI & close open requests from this collection
            setCollections((prev) => prev?.filter((c) => c.id !== summary.id) ?? prev);
            setDetails((prev) => {
              const { [summary.id]: _removed, ...rest } = prev;
              return rest;
            });
            setExpanded((prev) => {
              if (!prev.has(summary.id)) return prev;
              const next = new Set(prev);
              next.delete(summary.id);
              return next;
            });
            closeTabsMatching((t) => t.collectionId === summary.id);
            try {
              await apiClient.deleteCollection(summary.id);
              toast.success(`Collection "${summary.name}" deleted`);
            } catch (err) {
              // Roll back collection entry on failure
              setCollections((prev) => (prev ? [summary, ...prev] : [summary]));
              if (prevDetail) {
                setDetails((prev) => ({ ...prev, [summary.id]: prevDetail }));
              }
              toast.error("Failed to delete collection", errorText(err));
            }
          },
        }),
      newFolder: (collectionId) =>
        setPrompt({
          title: "New folder",
          label: "Folder name",
          initial: "",
          confirm: "Create",
          onSubmit: (name) =>
            mutateFolders(collectionId, (folders) => [
              ...folders,
              { id: `fld_${randomUUID().slice(0, 12)}`, name, parent_id: null },
            ]),
        }),
      renameFolder: (collectionId, folder) =>
        setPrompt({
          title: "Rename folder",
          label: "Folder name",
          initial: folder.name,
          confirm: "Rename",
          onSubmit: (name) =>
            mutateFolders(collectionId, (folders) =>
              folders.map((f) => (f.id === folder.id ? { ...f, name } : f)),
            ),
        }),
      deleteFolder: (collectionId, folder) =>
        setConfirm({
          title: `Delete folder “${folder.name}”?`,
          message: "Requests inside it move to the top level of the collection.",
          confirm: "Delete folder",
          onConfirm: () =>
            mutateFolders(collectionId, (folders) => folders.filter((f) => f.id !== folder.id)),
        }),
      renameRequest: (summary) =>
        setPrompt({
          title: "Rename request",
          label: "Name",
          initial: summary.name,
          confirm: "Rename",
          onSubmit: async (name) => {
            const updatedSummary = (await apiClient.patchRequest(summary.id, {
              name,
              include_data: false,
            })) as RequestSummary;
            setTabs((prev) =>
              prev.map((t) =>
                t.requestId === summary.id
                  ? { ...t, name: updatedSummary.name, baseUpdatedAt: updatedSummary.updated_at }
                  : t,
              ),
            );
            setDetails((prev) => {
              const cur = prev[summary.collection_id];
              if (!cur) return prev;
              return {
                ...prev,
                [summary.collection_id]: {
                  ...cur,
                  requests: cur.requests.map((r) =>
                    r.id === summary.id ? updatedSummary : r,
                  ),
                },
              };
            });
          },
        }),
      duplicateRequest: async (summary) => {
        try {
          const copy = await apiClient.duplicateRequest(summary.id);
          setDetails((prev) => {
            const current = prev[summary.collection_id];
            if (!current) return prev;
            const nextReqs = [...current.requests, copy.summary].sort(
              (a, b) => a.sort_order - b.sort_order,
            );
            return {
              ...prev,
              [summary.collection_id]: {
                ...current,
                summary: { ...current.summary, request_count: nextReqs.length },
                requests: nextReqs,
              },
            };
          });
          setCollections(
            (prev) =>
              prev?.map((c) =>
                c.id === summary.collection_id ? { ...c, request_count: c.request_count + 1 } : c,
              ) ?? prev,
          );
          openTab(draftFromDetail(copy));
          toast.success(`Cloned "${summary.name}"`);
        } catch (err) {
          toast.error("Failed to clone request", errorText(err));
          setLoadError(errorText(err));
        }
      },
      duplicateRequestTo: (summary) => setTransferState({ mode: "duplicate", request: summary }),
      moveRequest: (summary) => setTransferState({ mode: "move", request: summary }),
      transferRequest: async ({
        requestId,
        sourceCollectionId,
        targetCollectionId,
        targetFolder,
        targetRequestId,
        side,
      }) => {
        const srcDetail = detailsRef.current[sourceCollectionId];
        const movingSummary = srcDetail?.requests.find((r) => r.id === requestId);
        if (!movingSummary) return;

        const targetDetail =
          detailsRef.current[targetCollectionId] ?? (await loadDetail(targetCollectionId));
        const existingTargetReqs = (targetDetail?.requests ?? []).filter((r) => r.id !== requestId);
        const folderScope = existingTargetReqs.filter(
          (r) => (r.folder ?? null) === (targetFolder ?? null),
        );
        let orderedFolderIds = [...folderScope.map((r) => r.id), requestId];
        if (targetRequestId) {
          const base = folderScope.map((r) => r.id);
          const idx = base.indexOf(targetRequestId);
          if (idx >= 0) {
            const insertAt = side === "after" ? idx + 1 : idx;
            base.splice(insertAt, 0, requestId);
            orderedFolderIds = base;
          }
        }
        const sortOrder = targetRequestId
          ? Math.max(0, orderedFolderIds.indexOf(requestId))
          : existingTargetReqs.length;

        const optimisticMoved: RequestSummary = {
          ...movingSummary,
          collection_id: targetCollectionId,
          folder: targetFolder,
          sort_order: sortOrder,
        };

        // Optimistic update across both collections and any open tabs
        setDetails((prev) => {
          const next = { ...prev };
          const src = next[sourceCollectionId];
          if (src) {
            const filtered = src.requests.filter((r) => r.id !== requestId);
            next[sourceCollectionId] = {
              ...src,
              summary: { ...src.summary, request_count: filtered.length },
              requests: filtered,
            };
          }
          const dst = next[targetCollectionId];
          if (dst) {
            const updatedTarget = [
              ...dst.requests.filter((r) => r.id !== requestId),
              optimisticMoved,
            ].sort((a, b) => a.sort_order - b.sort_order);
            next[targetCollectionId] = {
              ...dst,
              summary: { ...dst.summary, request_count: updatedTarget.length },
              requests: updatedTarget,
            };
          }
          return next;
        });
        setCollections(
          (prev) =>
            prev?.map((c) => {
              if (c.id === sourceCollectionId) {
                return { ...c, request_count: Math.max(0, c.request_count - 1) };
              }
              if (c.id === targetCollectionId) {
                return { ...c, request_count: c.request_count + 1 };
              }
              return c;
            }) ?? prev,
        );
        setTabs((prev) =>
          prev.map((t) =>
            t.requestId === requestId
              ? { ...t, collectionId: targetCollectionId, folder: targetFolder, sortOrder }
              : t,
          ),
        );
        setExpanded((prev) => new Set(prev).add(targetCollectionId));

        try {
          const moved = await apiClient.moveRequest(requestId, {
            target_collection_id: targetCollectionId,
            folder: targetFolder,
            sort_order: sortOrder,
          });
          if (targetRequestId && orderedFolderIds.length > 1) {
            const reordered = await apiClient.reorderRequests(
              targetCollectionId,
              orderedFolderIds,
              targetFolder,
              true,
            );
            setDetails((prev) => ({ ...prev, [targetCollectionId]: reordered }));
          } else {
            setDetails((prev) => {
              const dst = prev[targetCollectionId];
              if (!dst) return prev;
              return {
                ...prev,
                [targetCollectionId]: {
                  ...dst,
                  requests: dst.requests
                    .map((r) => (r.id === requestId ? moved.summary : r))
                    .sort((a, b) => a.sort_order - b.sort_order),
                },
              };
            });
          }
          toast.success(`Moved "${movingSummary.name}"`);
        } catch (err) {
          toast.error("Failed to move request", errorText(err));
          void loadDetail(sourceCollectionId, true);
          void loadDetail(targetCollectionId, true);
        }
      },
      copyRequest: async (summary, format) => {
        try {
          const value =
            format === "url"
              ? summary.url
              : toSnippet(draftFromDetail(await apiClient.getRequest(summary.id)), "curl");
          await navigator.clipboard.writeText(value);
          toast.success(format === "url" ? "Request URL copied" : "cURL command copied");
        } catch (err) {
          toast.error(
            format === "url" ? "Failed to copy request URL" : "Failed to copy cURL command",
            errorText(err),
          );
        }
      },
      generateRequestCode: async (summary) => {
        try {
          const detail = await apiClient.getRequest(summary.id);
          setCodeTab(draftFromDetail(detail));
        } catch (err) {
          toast.error("Failed to load request code", errorText(err));
        }
      },
      deleteRequest: (summary) =>
        setConfirm({
          title: `Delete “${summary.name}”?`,
          message:
            "The saved request is removed from the collection. Open tabs keep an unsaved copy.",
          confirm: "Delete request",
          onConfirm: async () => {
            try {
              await apiClient.deleteRequest(summary.id);
              detachRequests((t) => t.requestId === summary.id);
              await loadDetail(summary.collection_id, true);
              toast.success(`Request "${summary.name}" deleted`);
            } catch (err) {
              toast.error("Failed to delete request", errorText(err));
            }
          },
        }),
      openHistory: async (entry) => {
        try {
          const detail = await apiClient.getHistory(entry.id);
          const body = detail.request_body ?? "";
          let isJson = false;
          if (body) {
            try {
              JSON.parse(body);
              isJson = true;
            } catch {
              isJson = false;
            }
          }
          const tab = newDraft({
            name: `${entry.method} ${entry.url.replace(/^https?:\/\//, "").slice(0, 60)}`,
            method: entry.method,
            url: entry.url,
            data: {
              ...emptyData(),
              auth: { type: "none" },
              params: parseQuery(entry.url),
              headers: detail.request_headers.map((h) => ({
                name: h.name,
                value: h.value,
                enabled: true,
              })),
              body_type: body ? (isJson ? "json" : "raw") : "none",
              body_content: body || null,
            },
          });
          openTab(tab);
          setRuntime((prev) => ({
            ...prev,
            [tab.key]: {
              sending: false,
              error: null,
              response: {
                status: entry.status ?? 0,
                status_text: "",
                headers: detail.response_headers,
                body: detail.response_body ?? "",
                body_base64: "",
                is_binary: false,
                url: entry.url,
                redirected: false,
                duration_ms: entry.duration_ms,
                size_bytes: entry.size_bytes,
                history_id: entry.id,
                error_code: entry.error_code,
                error_message: detail.error_message,
              },
            },
          }));
        } catch (err) {
          setLoadError(errorText(err));
          setHistory((prev) => prev?.filter((h) => h.id !== entry.id) ?? prev);
        }
      },
      deleteHistory: (id) => {
        setHistory((prev) => prev?.filter((h) => h.id !== id) ?? prev);
        void apiClient.deleteHistory(id).catch(() => undefined);
      },
      clearHistory: () =>
        setConfirm({
          title: "Clear history?",
          message: "Every request in your history is removed. Saved requests are not affected.",
          confirm: "Clear history",
          onConfirm: async () => {
            await apiClient.clearHistory();
            setHistory([]);
            clearLegacyRecentUrlsCache();
          },
        }),
      convertCollectionToLoad: async (summary, target: LoadScriptTarget | "k6-open") => {
        try {
          const detail = (await loadDetail(summary.id, true)) ?? detailsRef.current[summary.id];
          if (!detail || detail.requests.length === 0) {
            toast.info(`Collection "${summary.name}" has no requests to convert.`);
            return;
          }
          const reqDetails = await Promise.all(
            detail.requests.map((r) => apiClient.getRequest(r.id)),
          );
          const variables = collectNonSecretLoadVars(detail, activeEnvironmentRef.current);
          if (target === "k6-open") {
            const { content } = generateLoadScript("k6", summary.name, reqDetails, variables);
            sessionStorage.setItem("loadtest_draft_script", content);
            sessionStorage.setItem("loadtest_draft_name", `${summary.name} Load Test`);
            void navigate({ to: "/load-testing" });
            return;
          }
          setLoadScriptState({
            title: summary.name,
            requests: reqDetails,
            initialTab: target,
            variables,
          });
        } catch (err) {
          toast.error("Failed to generate load script", errorText(err));
        }
      },
      convertRequestToLoad: async (summary, target: LoadScriptTarget | "k6-open") => {
        try {
          const [reqDetail, detail] = await Promise.all([
            apiClient.getRequest(summary.id),
            summary.collection_id
              ? loadDetail(summary.collection_id, true)
              : Promise.resolve(undefined),
          ]);
          const variables = collectNonSecretLoadVars(
            detail ??
              (summary.collection_id ? detailsRef.current[summary.collection_id] : undefined),
            activeEnvironmentRef.current,
          );
          if (target === "k6-open") {
            const { content } = generateLoadScript("k6", summary.name, [reqDetail], variables);
            sessionStorage.setItem("loadtest_draft_script", content);
            sessionStorage.setItem("loadtest_draft_name", `${summary.name} Load Test`);
            void navigate({ to: "/load-testing" });
            return;
          }
          setLoadScriptState({
            title: summary.name,
            requests: [reqDetail],
            initialTab: target,
            variables,
          });
        } catch (err) {
          toast.error("Failed to generate load script", errorText(err));
        }
      },
      reorderRequests: async (
        collectionId: string,
        requestIds: string[],
        folder?: string | null,
        updateFolder = false,
      ) => {
        setDetails((prev) => {
          const current = prev[collectionId];
          if (!current) return prev;
          const reqMap = new Map(current.requests.map((r) => [r.id, r]));
          const updatedSubset = requestIds
            .map((id, idx) => {
              const r = reqMap.get(id);
              if (!r) return null;
              return {
                ...r,
                sort_order: idx,
                folder: updateFolder ? (folder ?? null) : r.folder,
              };
            })
            .filter((r): r is RequestSummary => r !== null);

          const reorderedSet = new Set(requestIds);
          const remaining = current.requests.filter((r) => !reorderedSet.has(r.id));
          const merged = [...updatedSubset, ...remaining].sort(
            (a, b) => a.sort_order - b.sort_order,
          );

          return {
            ...prev,
            [collectionId]: {
              ...current,
              requests: merged,
            },
          };
        });

        try {
          const updated = await apiClient.reorderRequests(
            collectionId,
            requestIds,
            folder,
            updateFolder,
          );
          setDetails((prev) => ({ ...prev, [collectionId]: updated }));
        } catch (err) {
          toast.error("Failed to reorder requests", errorText(err));
          void loadDetail(collectionId, true);
        }
      },
    }),
    [loadDetail, openTab, detachRequests, closeTabsMatching, mutateFolders],
  );

  // --- derived ---

  const activeCollection = activeTab.collectionId ? details[activeTab.collectionId] : undefined;
  const canSave = activeCollection?.summary.access !== "read";

  const [autoSave, setAutoSave] = useState<boolean>(() => {
    try {
      return localStorage.getItem("tester.apiClient.autoSave") !== "false";
    } catch {
      return true;
    }
  });

  const toggleAutoSave = useCallback(() => {
    setAutoSave((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("tester.apiClient.autoSave", String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (!autoSave || !activeTab.dirty || !activeTab.requestId || !canSave) return;
    const timer = window.setTimeout(() => {
      void save(activeTab.key, true);
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [
    autoSave,
    activeTab.key,
    activeTab.dirty,
    activeTab.requestId,
    activeTab.method,
    activeTab.url,
    activeTab.name,
    activeTab.data,
    canSave,
    save,
  ]);

  const resolveVariable = useCallback<VariableResolver>((name) => {
    if (name.startsWith("$")) {
      const description = DYNAMIC_VARIABLES[name];
      return description
        ? {
            name,
            value: description,
            source: "dynamic",
            sourceLabel: "Dynamic · generated on every send",
            secret: false,
          }
        : { name, value: null, source: null, sourceLabel: "", secret: false };
    }
    const session = sessionVarsRef.current;
    if (Object.hasOwn(session, name)) {
      return {
        name,
        value: session[name]!,
        source: "session",
        sourceLabel: "Set by a script · this session only",
        secret: looksSecret(name),
      };
    }
    const activeEnvironment = activeEnvironmentRef.current;
    const envVar = activeEnvironment?.variables.find((v) => v.enabled && v.key === name);
    if (envVar) {
      return {
        name,
        value: envVar.value,
        source: "environment",
        sourceLabel: `Environment · ${activeEnvironment!.summary.name}`,
        secret: envVar.secret,
        updatedAt: activeEnvironment?.summary.updated_at,
      };
    }
    const tab = tabsRef.current.find((t) => t.key === activeKeyRef.current);
    const activeCollection = tab?.collectionId ? detailsRef.current[tab.collectionId] : undefined;
    const colVar = activeCollection?.content.variables.find((v) => v.enabled && v.key === name);
    if (colVar) {
      return {
        name,
        value: colVar.value,
        source: "collection",
        sourceLabel: `Collection · ${activeCollection!.summary.name}`,
        secret: false,
        updatedAt: activeCollection?.summary.updated_at,
      };
    }
    return { name, value: null, source: null, sourceLabel: "", secret: false };
  }, []);

  const deferredTab = useDeferredValue(activeTab);
  const missingVariables = useMemo(() => {
    const known = new Set([...envVarNames, ...Object.keys(sessionVars)]);
    for (const v of activeCollection?.content.variables ?? []) if (v.enabled) known.add(v.key);
    const { data } = deferredTab;
    return unresolvedVariables(
      [
        deferredTab.url,
        ...data.headers.filter((h) => h.enabled).flatMap((h) => [h.name, h.value]),
        data.auth.token ?? "",
        data.auth.username ?? "",
        data.auth.password ?? "",
        data.auth.value ?? "",
        data.body_type === "binary" ? "" : (data.body_content ?? ""),
      ],
      known,
    );
  }, [deferredTab, envVarNames, sessionVars, activeCollection]);

  const onSend = useCallback(() => void send(activeKeyRef.current), [send]);
  const onCancel = useCallback(() => cancel(activeKeyRef.current), [cancel]);
  const onSave = useCallback(() => void save(activeKeyRef.current), [save]);
  const onShowCode = useCallback(() => {
    const tab = tabsRef.current.find((t) => t.key === activeKeyRef.current);
    if (tab) setCodeTab(tab);
  }, []);

  const activeRuntime = runtime[activeTab.key];
  const breadcrumb = activeCollection
    ? `${activeCollection.summary.name} / ${activeTab.name}`
    : activeTab.name;

  const availableVariables = useMemo<ResolvedVariable[]>(() => {
    const seen = new Set<string>();
    const list: ResolvedVariable[] = [];
    const add = (name: string) => {
      if (!name || seen.has(name)) return;
      seen.add(name);
      list.push(resolveVariable(name));
    };
    Object.keys(sessionVars).forEach(add);
    Object.keys(envVars).forEach(add);
    activeEnvironment?.variables?.forEach((v) => add(v.key));
    activeCollection?.content?.variables?.forEach((v) => add(v.key));
    Object.keys(DYNAMIC_VARIABLES).forEach(add);
    return list;
  }, [sessionVars, envVars, activeEnvironment, activeCollection, resolveVariable]);

  return (
    <VariableProvider resolve={resolveVariable} variables={availableVariables}>
      <AppLayout
        flush
        wide
        topBarCenter={
          <div className="flex min-w-0 items-center gap-8">
            <div className="flex size-20 shrink-0 items-center justify-center rounded-control bg-primary text-on-action shadow-xs">
              <Send className="size-11" />
            </div>
            <span className="text-caption font-semibold tracking-tight text-primary">
              API Client
            </span>
            <span className="text-caption text-secondary/60">/</span>
            <span className="max-w-320 truncate text-caption font-medium text-secondary">
              {breadcrumb}
            </span>
          </div>
        }
      >
        <div className="api-client flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-canvas text-body">
          {loadError && (
            <div className="flex items-center gap-8 border-b border-line bg-[#B42318]/8 px-12 py-5 text-caption text-[#B42318]">
              <span className="flex-1">{loadError}</span>
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={() => setLoadError(null)}
                title="Dismiss"
              >
                <X />
              </Button>
            </div>
          )}
          <ResizablePanelGroup
            id="api-client-workspace"
            orientation="horizontal"
            className="min-h-0 flex-1"
          >
            <ResizablePanel id="api-client-main" defaultSize="78%" minSize="40%">
              <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
                <TabStrip
                  tabs={tabs}
                  activeKey={activeTab.key}
                  runtime={runtime}
                  environments={environments}
                  activeEnvId={activeEnvId}
                  onSelectEnvironment={handleSelectEnvironment}
                  onManageEnvironments={() => setEnvDialog(true)}
                  onSelect={setActiveKey}
                  onClose={closeTab}
                  onCloseOthers={closeOtherTabs}
                  onCloseAllSaved={closeAllSavedTabs}
                  onCloseAll={closeAllTabs}
                  onNew={() => openTab(newDraft())}
                />
                {activeTab.conflictUpdatedAt !== undefined && activeTab.requestId && (
                  <div className="flex shrink-0 items-center justify-between gap-10 border-b border-amber-500/30 bg-amber-500/10 px-12 py-6 text-[12px] text-amber-800 dark:text-amber-200">
                    <span>
                      This request was updated in another tab or session while you had unsaved
                      edits.
                    </span>
                    <div className="flex shrink-0 items-center gap-6">
                      <Button
                        variant="outline"
                        size="xs"
                        className="h-22 px-8 text-[11px]"
                        onClick={() => void reloadTabFromServer(activeTab.key)}
                      >
                        Load latest
                      </Button>
                      <Button
                        variant="default"
                        size="xs"
                        className="h-22 px-8 text-[11px]"
                        onClick={() => void save(activeTab.key, false, true)}
                      >
                        Overwrite mine
                      </Button>
                    </div>
                  </div>
                )}
                <RequestSendBar
                  tab={activeTab}
                  sending={activeRuntime?.sending ?? false}
                  canSave={canSave}
                  missingVariables={missingVariables}
                  tunnelOptions={tunnelOptions}
                  activeCollection={
                    activeTab.collectionId ? (details[activeTab.collectionId] ?? null) : null
                  }
                  endpointSuggestions={endpointSuggestions}
                  onDeleteRecentUrl={deleteRecentByUrl}
                  onClearHistory={actions.clearHistory}
                  onOpenTunnelWizard={handleOpenTunnelWizard}
                  onChange={patchTab}
                  onSend={onSend}
                  onCancel={onCancel}
                  onSave={onSave}
                  onShowCode={onShowCode}
                />
                <ResizablePanelGroup
                  key={responseLayout}
                  id={`api-client-editor-group-${responseLayout}`}
                  orientation={responseLayout === "vertical" ? "horizontal" : "vertical"}
                  className="min-h-0 flex-1"
                >
                  <ResizablePanel
                    id="api-client-request"
                    className="flex min-h-0 min-w-0 flex-col overflow-hidden"
                    defaultSize="50%"
                    minSize={responseLayout === "vertical" ? "25%" : "25%"}
                  >
                    <RequestEditor
                      key={activeTab.key}
                      hideSendBar
                      tab={activeTab}
                      sending={activeRuntime?.sending ?? false}
                      canSave={canSave}
                      missingVariables={missingVariables}
                      tunnelOptions={tunnelOptions}
                      endpointSuggestions={endpointSuggestions}
                      onDeleteRecentUrl={deleteRecentByUrl}
                      onClearHistory={actions.clearHistory}
                      environments={environments}
                      activeEnvId={activeEnvId}
                      activeEnvironment={activeEnvironment}
                      sessionVars={sessionVars}
                      activeCollection={
                        activeTab.collectionId ? (details[activeTab.collectionId] ?? null) : null
                      }
                      onSelectEnvironment={handleSelectEnvironment}
                      onUpdateEnvironmentVariables={handleUpdateEnvironmentVariables}
                      onUpdateCollectionVariables={handleUpdateCollectionVariables}
                      onOpenVariables={() => setEnvDialog(true)}
                      onOpenTunnelWizard={handleOpenTunnelWizard}
                      onChange={patchTab}
                      onSend={onSend}
                      onCancel={onCancel}
                      onSave={onSave}
                      onShowCode={onShowCode}
                    />
                  </ResizablePanel>
                  <ResizableHandle withHandle />
                  <ResizablePanel
                    id="api-client-response"
                    className="flex min-h-0 min-w-0 flex-col overflow-hidden"
                    defaultSize="50%"
                    minSize={responseLayout === "vertical" ? "20%" : "18%"}
                    maxSize={responseLayout === "vertical" ? "75%" : "78%"}
                  >
                    <ResponseViewer
                      runtime={activeRuntime}
                      requestName={activeTab.name}
                      requestMethod={activeTab.method}
                      onClearResponse={() => {
                        setRuntime((prev) => {
                          const current = prev[activeTab.key];
                          return {
                            ...prev,
                            [activeTab.key]: {
                              sending: current?.sending ?? false,
                              preScriptResult: current?.preScriptResult,
                              postScriptResult: current?.postScriptResult,
                              timeline: current?.timeline ?? [],
                              response: null,
                              error: null,
                            },
                          };
                        });
                      }}
                      onClearTimeline={() => {
                        setRuntime((prev) => {
                          const current = prev[activeTab.key];
                          return {
                            ...prev,
                            [activeTab.key]: {
                              sending: current?.sending ?? false,
                              response: current?.response ?? null,
                              error: current?.error ?? null,
                              preScriptResult: current?.preScriptResult,
                              postScriptResult: current?.postScriptResult,
                              timeline: [],
                            },
                          };
                        });
                      }}
                    />
                  </ResizablePanel>
                </ResizablePanelGroup>
              </div>
            </ResizablePanel>
            <ResizableHandle withHandle />
            <ResizablePanel
              id="api-client-sidebar"
              className="flex min-h-0 min-w-0 flex-col overflow-hidden"
              panelRef={sidebarRef}
              collapsible
              collapsedSize="40px"
              defaultSize="22%"
              minSize="14%"
              maxSize="35%"
              onResize={() => setSidebarOpen(!(sidebarRef.current?.isCollapsed() ?? false))}
            >
              <Sidebar
                panelExpanded={sidebarOpen}
                onExpand={() => {
                  sidebarRef.current?.expand();
                  setSidebarOpen(true);
                }}
                collections={collections}
                details={details}
                expanded={expanded}
                history={history}
                activeRequestId={activeTab.requestId}
                activeCollectionId={activeTab.collectionId}
                activeEnvironmentId={activeEnvId}
                sessionVariables={sessionVars}
                environmentVariables={envVars}
                onLoadCollectionDetail={async (id) => (await loadDetail(id)) ?? null}
                onCommitVariables={(vars) => setSessionVars((prev) => ({ ...prev, ...vars }))}
                onExpandRunner={(col) => setRunnerCollection(col)}
                actions={actions}
              />
            </ResizablePanel>
          </ResizablePanelGroup>

          {/* Bottom Status / Utility Bar */}
          <div className="flex h-28 shrink-0 items-center justify-between border-t border-line bg-canvas px-12 text-caption text-secondary select-none">
            {/* Left action icons */}
            <div className="flex items-center gap-6">
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      className="flex size-20 items-center justify-center rounded-control hover:bg-subtle hover:text-foreground transition-[color,background-color,border-color,opacity,transform] duration-150 ease-out"
                      onClick={toggleSidebarPanel}
                    >
                      {sidebarOpen ? (
                        <PanelLeftClose className="size-13 text-secondary hover:text-foreground" />
                      ) : (
                        <PanelLeftOpen className="size-13 text-primary" />
                      )}
                    </button>
                  }
                />
                <TooltipContent side="top" sideOffset={6}>
                  <p>{sidebarOpen ? "Collapse sidebar (Ctrl+B)" : "Expand sidebar (Ctrl+B)"}</p>
                </TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      className="flex size-20 items-center justify-center rounded-control hover:bg-subtle hover:text-foreground transition-[color,background-color,border-color,opacity,transform] duration-150 ease-out"
                      onClick={() => setEnvDialog(true)}
                    >
                      <ShieldCheck className="size-13 text-emerald-600 dark:text-emerald-400" />
                    </button>
                  }
                />
                <TooltipContent side="top" sideOffset={6}>
                  <p>Environment Security & Secrets</p>
                </TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      className="flex size-20 items-center justify-center rounded-control hover:bg-subtle hover:text-foreground transition-[color,background-color,border-color,opacity,transform] duration-150 ease-out"
                      onClick={() => {
                        const el = document.querySelector(
                          '[data-tab="console"]',
                        ) as HTMLElement | null;
                        if (el) {
                          el.click();
                        } else {
                          toast({
                            title: "Console",
                            description: "Execute a request to view execution console logs.",
                          });
                        }
                      }}
                    >
                      <Terminal className="size-13 text-secondary hover:text-foreground" />
                    </button>
                  }
                />
                <TooltipContent side="top" sideOffset={6}>
                  <p>Console Logs & Debugger</p>
                </TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      className={cn(
                        "flex h-20 items-center gap-4 rounded-control px-6 text-caption font-medium transition-[color,background-color,border-color,opacity,transform] duration-150 ease-out",
                        autoSave
                          ? "text-emerald-600 dark:text-emerald-400 hover:bg-subtle"
                          : "text-secondary hover:bg-subtle hover:text-foreground",
                      )}
                      onClick={toggleAutoSave}
                    >
                      <span
                        className={cn(
                          "size-6 rounded-full",
                          autoSave ? "bg-emerald-500" : "bg-secondary/40",
                        )}
                      />
                      <span>Auto-save</span>
                    </button>
                  }
                />
                <TooltipContent side="top" sideOffset={6}>
                  <p>
                    {autoSave
                      ? "Auto-save enabled (saves changes after 1.2s)"
                      : "Auto-save disabled (click to enable)"}
                  </p>
                </TooltipContent>
              </Tooltip>
              {cookieCount > 0 && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        className="flex h-20 items-center gap-4 rounded-control px-6 text-caption font-medium text-secondary hover:bg-subtle hover:text-foreground transition-[color,background-color,border-color,opacity,transform] duration-150 ease-out"
                        onClick={() => {
                          updateCookieJar([]);
                          toast.info("Session cookies cleared");
                        }}
                      >
                        <Cookie className="size-12 text-primary" />
                        <span>Cookies ({cookieCount})</span>
                      </button>
                    }
                  />
                  <TooltipContent side="top" sideOffset={6}>
                    <p>
                      {cookieCount} session {cookieCount === 1 ? "cookie" : "cookies"} stored —
                      click to clear
                    </p>
                  </TooltipContent>
                </Tooltip>
              )}
            </div>

            {/* Right action icons & Help */}
            <div className="flex items-center gap-6">
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      className="flex items-center gap-4 rounded-control px-4 py-2 hover:bg-subtle hover:text-foreground transition-[color,background-color,border-color,opacity,transform] duration-150 ease-out"
                      onClick={() => {
                        window.open("https://github.com", "_blank", "noopener,noreferrer");
                      }}
                    >
                      <HelpCircle className="size-13" />
                      <span className="text-caption font-medium">Help & feedback</span>
                    </button>
                  }
                />
                <TooltipContent side="top" sideOffset={6}>
                  <p>Help & Documentation</p>
                </TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      className="flex size-20 items-center justify-center rounded-control hover:bg-subtle hover:text-foreground transition-[color,background-color,border-color,opacity,transform] duration-150 ease-out"
                      onClick={() => {
                        window.dispatchEvent(
                          new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }),
                        );
                      }}
                    >
                      <Keyboard className="size-13" />
                    </button>
                  }
                />
                <TooltipContent side="top" sideOffset={6}>
                  <p>Keyboard Shortcuts & Commands (Ctrl+K)</p>
                </TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      className="flex size-20 items-center justify-center rounded-control hover:bg-subtle hover:text-foreground transition-[color,background-color,border-color,opacity,transform] duration-150 ease-out"
                      onClick={() => onShowCode()}
                    >
                      <Code2 className="size-13" />
                    </button>
                  }
                />
                <TooltipContent side="top" sideOffset={6}>
                  <p>Generate Code Snippets & cURL</p>
                </TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      className="flex size-20 items-center justify-center rounded-control text-secondary hover:bg-subtle hover:text-foreground transition-[color,background-color,border-color,opacity,transform] duration-150 ease-out active:scale-90"
                      onClick={() =>
                        handleSetResponseLayout(
                          responseLayout === "horizontal" ? "vertical" : "horizontal",
                        )
                      }
                    >
                      {responseLayout === "horizontal" ? (
                        <Columns2 className="size-13 text-primary" />
                      ) : (
                        <Rows2 className="size-13 text-primary" />
                      )}
                    </button>
                  }
                />
                <TooltipContent side="top" sideOffset={6}>
                  <p>
                    {responseLayout === "horizontal"
                      ? "Side-by-side layout (click for two-row layout)"
                      : "Two-row layout (click for side-by-side layout)"}
                  </p>
                </TooltipContent>
              </Tooltip>
            </div>
          </div>
        </div>

        <PromptDialog state={prompt} onClose={() => setPrompt(null)} />
        <CollectionRunnerDialog
          open={runnerCollection !== null}
          collection={runnerCollection}
          activeEnvironmentId={activeEnvId}
          variables={sessionVars}
          environmentVariables={envVars}
          onCommitVariables={(vars) => setSessionVars((prev) => ({ ...prev, ...vars }))}
          onClose={() => setRunnerCollection(null)}
        />
        <ConfirmDialog state={confirm} onClose={() => setConfirm(null)} />
        <CreateRequestDialog
          open={newRequestState !== null}
          collectionId={newRequestState?.collectionId ?? ""}
          folderId={newRequestState?.folderId ?? null}
          collections={collections ?? []}
          details={details}
          loadDetail={requestDetail}
          onClose={() => setNewRequestState(null)}
          onCreate={async ({ name, method, url, collectionId, folder, data }) => {
            try {
              const created = await apiClient.createRequest(collectionId, {
                name,
                method,
                url: url || "",
                folder,
                data: data ?? emptyData(),
                sort_order: details[collectionId]?.requests.length ?? 0,
              });
              setDetails((prev) => {
                const cur = prev[collectionId];
                if (!cur) return prev;
                const nextReqs = [...cur.requests, created.summary].sort(
                  (a, b) => a.sort_order - b.sort_order,
                );
                return {
                  ...prev,
                  [collectionId]: {
                    ...cur,
                    summary: { ...cur.summary, request_count: nextReqs.length },
                    requests: nextReqs,
                  },
                };
              });
              setCollections(
                (prev) =>
                  prev?.map((c) =>
                    c.id === collectionId ? { ...c, request_count: c.request_count + 1 } : c,
                  ) ?? prev,
              );
              openTab(draftFromDetail(created));
              setExpanded((prev) => new Set(prev).add(collectionId));
              toast.success(`Request "${name}" created`);
            } catch (err) {
              toast.error("Failed to create request", errorText(err));
            }
          }}
        />
        <SaveRequestDialog
          tab={saveTab}
          collections={collections ?? []}
          details={details}
          loadDetail={requestDetail}
          onClose={() => setSaveTab(null)}
          onSave={saveAs}
        />
        <CollectionDocsDialog detail={docsDetail} onClose={() => setDocsDetail(null)} />
        <CollectionSettingsDialog
          detail={settingsDetail}
          tunnelOptions={tunnelOptions}
          onOpenTunnelWizard={handleOpenTunnelWizard}
          onClose={() => setSettingsDetail(null)}
          onSaved={(detail) => {
            detailsRef.current = { ...detailsRef.current, [detail.summary.id]: detail };
            setDetails((prev) => ({ ...prev, [detail.summary.id]: detail }));
            setCollections(
              (prev) => prev?.map((c) => (c.id === detail.summary.id ? detail.summary : c)) ?? prev,
            );
            publishApiClientSync({
              type: "collection-updated",
              collectionId: detail.summary.id,
              revision: detail.summary.revision,
            });
          }}
        />
        <EnvironmentsDialog
          open={envDialog}
          environments={environments}
          initialId={activeEnvId}
          onClose={() => setEnvDialog(false)}
          onChanged={(created, deletedId) => {
            void refreshEnvironments();
            if (created) setActiveEnvId(created.id);
            else if (deletedId && deletedId === envRef.current) setActiveEnvId(null);
            else if (envRef.current) {
              const id = envRef.current;
              void loadEnvironmentDetail(id, { force: true })
                .then((env) => {
                  if (envRef.current !== id) return;
                  syncEnvironmentState(env);
                })
                .catch(() => undefined);
            }
          }}
        />
        <CodeDialog
          tab={codeTab}
          activeCollection={
            codeTab?.collectionId ? (details[codeTab.collectionId] ?? null) : null
          }
          activeEnvironment={activeEnvironment}
          sessionVars={sessionVars}
          tunnelOptions={tunnelOptions}
          onClose={() => setCodeTab(null)}
        />
        <TransferRequestDialog
          state={transferState}
          collections={collections ?? []}
          details={details}
          loadDetail={requestDetail}
          onClose={() => setTransferState(null)}
          onSubmit={async ({ mode, request, targetCollectionId, folder, name }) => {
            if (mode === "duplicate") {
              const created = await apiClient.duplicateRequest(request.id, {
                target_collection_id: targetCollectionId,
                folder,
                name,
              });
              setDetails((prev) => {
                const dst = prev[targetCollectionId];
                if (!dst) return prev;
                const nextReqs = [...dst.requests, created.summary].sort(
                  (a, b) => a.sort_order - b.sort_order,
                );
                return {
                  ...prev,
                  [targetCollectionId]: {
                    ...dst,
                    summary: { ...dst.summary, request_count: nextReqs.length },
                    requests: nextReqs,
                  },
                };
              });
              setCollections(
                (prev) =>
                  prev?.map((c) =>
                    c.id === targetCollectionId ? { ...c, request_count: c.request_count + 1 } : c,
                  ) ?? prev,
              );
              setExpanded((prev) => new Set(prev).add(targetCollectionId));
              openTab(draftFromDetail(created));
              toast.success(`Duplicated "${request.name}"`);
              return;
            }
            const sourceCollectionId = request.collection_id;
            const moved = await apiClient.moveRequest(request.id, {
              target_collection_id: targetCollectionId,
              folder,
            });
            setDetails((prev) => {
              const next = { ...prev };
              const src = next[sourceCollectionId];
              if (src) {
                const filtered = src.requests.filter((r) => r.id !== request.id);
                next[sourceCollectionId] = {
                  ...src,
                  summary: { ...src.summary, request_count: filtered.length },
                  requests: filtered,
                };
              }
              const dst = next[targetCollectionId];
              if (dst) {
                const updatedTarget = [
                  ...dst.requests.filter((r) => r.id !== request.id),
                  moved.summary,
                ].sort((a, b) => a.sort_order - b.sort_order);
                next[targetCollectionId] = {
                  ...dst,
                  summary: { ...dst.summary, request_count: updatedTarget.length },
                  requests: updatedTarget,
                };
              }
              return next;
            });
            setCollections(
              (prev) =>
                prev?.map((c) => {
                  if (sourceCollectionId === targetCollectionId) return c;
                  if (c.id === sourceCollectionId) {
                    return { ...c, request_count: Math.max(0, c.request_count - 1) };
                  }
                  if (c.id === targetCollectionId) {
                    return { ...c, request_count: c.request_count + 1 };
                  }
                  return c;
                }) ?? prev,
            );
            setTabs((prev) =>
              prev.map((t) =>
                t.requestId === request.id
                  ? {
                      ...t,
                      collectionId: targetCollectionId,
                      folder: moved.summary.folder,
                      sortOrder: moved.summary.sort_order,
                    }
                  : t,
              ),
            );
            setExpanded((prev) => new Set(prev).add(targetCollectionId));
            toast.success(`Moved "${request.name}"`);
          }}
        />
        <LoadScriptDialog
          state={loadScriptState}
          onClose={() => setLoadScriptState(null)}
          onSendToLoadTesting={(title, k6Script) => {
            sessionStorage.setItem("loadtest_draft_script", k6Script);
            sessionStorage.setItem("loadtest_draft_name", `${title} Load Test`);
            void navigate({ to: "/load-testing" });
          }}
        />
        {tunnelWizardOpen && tunnelsData && (
          <TunnelWizard
            teams={tunnelsData.teams}
            ownedTeamIds={tunnelsData.ownedTeamIds}
            canCreatePlatform={tunnelsData.canCreatePlatform}
            onClose={() => setTunnelWizardOpen(false)}
            onCreated={(tunnel) => {
              setTunnelWizardOpen(false);
              void refreshTunnels();
              if (activeTab) {
                patchTab(activeTab.key, {
                  data: {
                    ...activeTab.data,
                    route_mode: "tunnel",
                    tunnel_id: tunnel.id,
                    tunnel_target_id: null,
                  },
                });
              }
              toast.success(`Tunnel "${tunnel.name}" connected and selected`);
            }}
          />
        )}
        <ImportCollectionsDialog
          open={importDialog}
          onClose={() => setImportDialog(false)}
          existingCollections={collections ?? []}
          onImportComplete={async (created) => {
            void refreshEnvironments();
            const list = await apiClient.listCollections();
            setCollections(list);
            if (created.length > 0) {
              for (const c of created) {
                await loadDetail(c.id, true);
              }
              setExpanded((prev) => {
                const next = new Set(prev);
                created.forEach((c) => next.add(c.id));
                return next;
              });
              toast.success(
                `Imported ${created.length} collection${created.length === 1 ? "" : "s"}`,
              );
            }
          }}
        />
      </AppLayout>
    </VariableProvider>
  );
}

function TabStrip({
  tabs,
  activeKey,
  runtime,
  environments,
  activeEnvId,
  onSelectEnvironment,
  onManageEnvironments,
  onSelect,
  onClose,
  onCloseOthers,
  onCloseAllSaved,
  onCloseAll,
  onNew,
}: {
  tabs: DraftTab[];
  activeKey: string;
  runtime: Record<string, TabRuntime>;
  environments: EnvironmentSummary[];
  activeEnvId: string | null;
  onSelectEnvironment: (id: string | null) => void;
  onManageEnvironments: () => void;
  onSelect: (key: string) => void;
  onClose: (key: string) => void;
  onCloseOthers: (key: string) => void;
  onCloseAllSaved: () => void;
  onCloseAll: () => void;
  onNew: () => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const wheelTargetRef = useRef<number | null>(null);
  const wheelRafRef = useRef<number | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const [indicator, setIndicator] = useState<{ left: number; width: number }>({
    left: 0,
    width: 0,
  });

  const envItems = useMemo(
    () => [
      { value: "__none", label: "No environment" },
      ...environments.map((e) => ({ value: e.id, label: e.name })),
    ],
    [environments],
  );

  const checkScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  const updateIndicator = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const activeEl = el.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!activeEl) {
      setIndicator((prev) => (prev.width === 0 ? prev : { left: 0, width: 0 }));
      return;
    }
    const containerRect = el.getBoundingClientRect();
    const activeRect = activeEl.getBoundingClientRect();
    const next = {
      left: activeRect.left - containerRect.left + el.scrollLeft,
      width: activeRect.width,
    };
    setIndicator((prev) => (prev.left === next.left && prev.width === next.width ? prev : next));
  }, []);

  useLayoutEffect(() => {
    updateIndicator();
  }, [activeKey, tabs, updateIndicator]);

  useEffect(() => {
    checkScroll();
    updateIndicator();
    const el = scrollRef.current;
    const ro =
      el && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            checkScroll();
            updateIndicator();
          })
        : null;
    if (el && ro) ro.observe(el);
    window.addEventListener("resize", checkScroll);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", checkScroll);
    };
  }, [checkScroll, updateIndicator, tabs]);

  useEffect(() => {
    return () => {
      if (wheelRafRef.current !== null) cancelAnimationFrame(wheelRafRef.current);
    };
  }, []);

  // Scroll active tab into view smoothly when activeKey changes
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const activeEl = el.querySelector<HTMLElement>('[aria-selected="true"]');
    if (activeEl) {
      activeEl.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
    }
    const timer = window.setTimeout(checkScroll, 220);
    return () => window.clearTimeout(timer);
  }, [activeKey, checkScroll]);

  // Smooth interpolated horizontal wheel scrolling across tabs
  const handleWheel = (e: React.WheelEvent) => {
    const el = scrollRef.current;
    if (!el) return;
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (delta === 0) return;
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    if (maxScroll === 0) return;
    e.preventDefault();

    const base = wheelTargetRef.current ?? el.scrollLeft;
    wheelTargetRef.current = Math.max(0, Math.min(maxScroll, base + delta));

    if (wheelRafRef.current !== null) return;
    const step = () => {
      const node = scrollRef.current;
      const target = wheelTargetRef.current;
      if (!node || target === null) {
        wheelRafRef.current = null;
        return;
      }
      const diff = target - node.scrollLeft;
      if (Math.abs(diff) <= 0.75) {
        node.scrollLeft = target;
        wheelTargetRef.current = null;
        wheelRafRef.current = null;
        checkScroll();
        return;
      }
      node.scrollLeft += diff * 0.24;
      checkScroll();
      wheelRafRef.current = requestAnimationFrame(step);
    };
    wheelRafRef.current = requestAnimationFrame(step);
  };

  const scrollBy = (offset: number) => {
    const el = scrollRef.current;
    if (!el) return;
    wheelTargetRef.current = null;
    if (wheelRafRef.current !== null) {
      cancelAnimationFrame(wheelRafRef.current);
      wheelRafRef.current = null;
    }
    el.scrollBy({ left: offset, behavior: "smooth" });
    window.setTimeout(checkScroll, 240);
  };

  return (
    <div className="relative flex h-34 shrink-0 items-center border-b border-line bg-subtle/30 overflow-hidden select-none">
      <div className="relative flex h-full min-w-0 flex-1 items-stretch overflow-hidden">
        <button
          type="button"
          onClick={() => scrollBy(-180)}
          aria-hidden={!canScrollLeft}
          tabIndex={canScrollLeft ? 0 : -1}
          className={cn(
            "absolute left-0 top-0 bottom-0 z-10 flex w-26 cursor-pointer items-center justify-start pl-4 bg-gradient-to-r from-canvas via-canvas/95 to-transparent text-secondary transition-[color,background-color,border-color,opacity,transform] duration-200 ease-out hover:text-primary",
            canScrollLeft
              ? "translate-x-0 opacity-100"
              : "-translate-x-4 pointer-events-none opacity-0",
          )}
          title="Scroll tabs left"
        >
          <ChevronLeft className="size-13" />
        </button>

        <div
          ref={scrollRef}
          onScroll={() => {
            checkScroll();
            updateIndicator();
          }}
          onWheel={handleWheel}
          className="relative flex h-full min-w-0 flex-1 items-stretch overflow-x-auto no-scrollbar"
        >
          {tabs.map((t) => {
            const hasSaved = tabs.some((tab) => tab.requestId !== null);
            return (
              <ContextMenu key={t.key}>
                <ContextMenuTrigger className="contents">
                  <div
                    role="tab"
                    tabIndex={0}
                    aria-selected={t.key === activeKey}
                    onClick={() => onSelect(t.key)}
                    onKeyDown={(e) => e.key === "Enter" && onSelect(t.key)}
                    onAuxClick={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        onClose(t.key);
                      }
                    }}
                    className={cn(
                      "group relative flex max-w-220 min-w-100 shrink-0 cursor-pointer select-none items-center gap-6 border-r border-line px-10 text-caption transition-[background-color,color] duration-200 ease-out",
                      t.key === activeKey
                        ? "bg-canvas text-primary font-medium"
                        : "text-secondary hover:bg-canvas/50 hover:text-primary",
                    )}
                    title={t.url || t.name}
                  >
                    <span
                      className={cn(
                        "shrink-0 font-mono text-caption font-semibold transition-opacity duration-200",
                        METHOD_COLORS[t.method],
                        t.key === activeKey ? "opacity-100" : "opacity-80 group-hover:opacity-100",
                      )}
                    >
                      {t.method === "DELETE" ? "DEL" : t.method === "OPTIONS" ? "OPT" : t.method}
                    </span>
                    <span className="truncate flex-1 font-sans">{t.name}</span>
                    {runtime[t.key]?.sending && (
                      <span className="size-6 shrink-0 animate-pulse rounded-full bg-action" />
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onClose(t.key);
                      }}
                      className="relative flex size-18 shrink-0 items-center justify-center rounded-control hover:bg-subtle hover:text-primary text-secondary transition-[color,background-color,border-color,opacity,transform] duration-150 ease-out"
                      title="Close tab"
                    >
                      {t.dirty && (
                        <span className="absolute size-6 rounded-full bg-secondary transition-transform duration-150 group-hover:scale-0" />
                      )}
                      <X
                        className={cn(
                          "size-12 transition-[color,background-color,border-color,opacity,transform] duration-150 ease-out",
                          t.dirty
                            ? "scale-75 opacity-0 group-hover:scale-100 group-hover:opacity-100"
                            : "opacity-0 group-hover:opacity-100",
                          t.key === activeKey && !t.dirty && "opacity-100",
                        )}
                      />
                    </button>
                  </div>
                </ContextMenuTrigger>
                <ContextMenuContent>
                  <ContextMenuItem onSelect={() => onClose(t.key)}>
                    Close tab
                  </ContextMenuItem>
                  <ContextMenuItem
                    disabled={tabs.length <= 1}
                    onSelect={() => onCloseOthers(t.key)}
                  >
                    Close other tabs
                  </ContextMenuItem>
                  <ContextMenuSeparator />
                  <ContextMenuItem disabled={!hasSaved} onSelect={onCloseAllSaved}>
                    Close all saved requests
                  </ContextMenuItem>
                  <ContextMenuItem destructive onSelect={onCloseAll}>
                    Close all tabs
                  </ContextMenuItem>
                </ContextMenuContent>
              </ContextMenu>
            );
          })}

          {/* Sliding active tab indicator */}
          <span
            aria-hidden
            className="pointer-events-none absolute bottom-0 left-0 z-10 h-[2px] bg-primary transition-[transform,width,opacity] duration-220 ease-[cubic-bezier(0.22,1,0.36,1)]"
            style={{
              transform: `translateX(${indicator.left}px)`,
              width: indicator.width,
              opacity: indicator.width > 0 ? 1 : 0,
            }}
          />
        </div>

        <button
          type="button"
          onClick={() => scrollBy(180)}
          aria-hidden={!canScrollRight}
          tabIndex={canScrollRight ? 0 : -1}
          className={cn(
            "absolute right-0 top-0 bottom-0 z-10 flex w-26 cursor-pointer items-center justify-end pr-4 bg-gradient-to-l from-canvas via-canvas/95 to-transparent text-secondary transition-[color,background-color,border-color,opacity,transform] duration-200 ease-out hover:text-primary",
            canScrollRight
              ? "translate-x-0 opacity-100"
              : "translate-x-4 pointer-events-none opacity-0",
          )}
          title="Scroll tabs right"
        >
          <ChevronRight className="size-13" />
        </button>
      </div>

      <div className="flex h-full shrink-0 items-center bg-subtle/20">
        <UiSdkSelect
          value={activeEnvId ?? "__none"}
          items={envItems}
          onValueChange={(v) => onSelectEnvironment(v === "__none" ? null : v)}
        >
          <UiSdkSelectTrigger
            variant="flush"
            aria-label="Active environment"
            title="Select active environment"
            className="w-auto max-w-160 border-l border-line px-10 whitespace-nowrap hover:bg-canvas/70 data-[open]:bg-canvas"
          >
            <Globe
              className={cn("size-12 shrink-0", activeEnvId ? "text-[#047857]" : "text-secondary")}
            />
            <UiSdkSelectValue
              placeholder="No environment"
              className={cn(
                "whitespace-nowrap text-caption font-medium",
                activeEnvId ? "text-primary" : "text-secondary",
              )}
            />
          </UiSdkSelectTrigger>
          <UiSdkSelectContent align="end" side="bottom" sideOffset={6} className="w-220">
            <UiSdkSelectItem value="__none" label="No environment" className="text-caption">
              No environment
            </UiSdkSelectItem>
            {environments.map((e) => (
              <UiSdkSelectItem key={e.id} value={e.id} label={e.name} className="text-caption">
                {e.name}
              </UiSdkSelectItem>
            ))}
          </UiSdkSelectContent>
        </UiSdkSelect>

        <UiSdkTooltip>
          <UiSdkTooltipTrigger
            aria-label="Manage environments"
            onClick={onManageEnvironments}
            className="flex h-full w-32 shrink-0 cursor-pointer items-center justify-center border-l border-line/60 text-secondary transition-colors hover:bg-canvas/70 hover:text-primary"
          >
            <Settings2 className="size-13" />
          </UiSdkTooltipTrigger>
          <UiSdkTooltipContent side="bottom" sideOffset={6}>
            Manage environments
          </UiSdkTooltipContent>
        </UiSdkTooltip>

        <button
          type="button"
          onClick={onNew}
          className="flex h-full w-34 shrink-0 cursor-pointer items-center justify-center border-l border-line text-secondary transition-colors hover:bg-canvas hover:text-primary"
          title="New tab"
          aria-label="New tab"
        >
          <Plus className="size-13" />
        </button>
      </div>
    </div>
  );
}
