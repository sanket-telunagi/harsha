import {
  Bookmark,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  Flag,
  Globe,
  Maximize2,
  Pin,
  Plug,
  Power,
  RefreshCw,
  RotateCw,
  Save,
  Shield,
  ShieldAlert,
  Target,
  Trash2,
  Unplug,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { PromptDialog } from "@/components/ui/prompt-dialog";
import { toast } from "@/components/ui/sonner";
import { tunnelsApi } from "@/features/tunnels";
import type { WidgetInstanceNode } from "../tools/ast";
import { useEmitOutput, useWidgetBinding } from "../tools/engine/state";
import {
  WidgetDensityToggle,
  type WidgetViewDensity,
} from "../tools/widgets/widget-density-toggle";
import {
  type ConfigMapDetailResponse,
  type ConfigMapListItem,
  type K8sApiMode,
  type K8sConnectionPayload,
  type K8sResolvedMode,
  type K8sTokenType,
  k8sFlagsApi,
  type RolloutStatusResponse,
  type WorkloadTargetInput,
} from "./api";
import { ConfigMapCombobox } from "./configmap-combobox";
import { RolloutMonitor } from "./rollout-monitor";
import {
  coerceEditedValue,
  computeContextualDiff,
  findNodeBySegments,
  parseConfigMapValue,
  parsePathExpression,
  toBooleanState,
  updateValueAtPath,
  type YamlTreeNode,
} from "./yaml-engine";
import { YamlPathSelector } from "./yaml-path-selector";

const PROFILES_KEY = "harsha_k8s_flag_profiles_v1";

export interface TunnelRouteOption {
  value: string; // "direct" | "tunnel:<id>" | "target:<id>"
  label: string;
  group: string;
}

/** Non-secret workspace profile; tokens are never persisted in localStorage. */
interface K8sFlagProfile {
  id: string;
  label: string;
  url: string;
  namespace: string;
  tunnelRoute: string;
  apiMode: K8sApiMode;
  tokenType?: K8sTokenType;
  tlsVerify: boolean;
  configMap: string;
  dataKey: string;
  selectedPath: string;
  pinnedPaths: string[];
  autoRestart: boolean;
  pollIntervalSec: number;
}

function loadProfiles(): K8sFlagProfile[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(PROFILES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveProfiles(profiles: K8sFlagProfile[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles.slice(0, 20)));
  } catch {
    // ignore storage quota errors
  }
}

function routeToIds(route: string): { tunnelTargetId: string | null; tunnelId: string | null } {
  if (route.startsWith("target:")) return { tunnelTargetId: route.slice(7), tunnelId: null };
  if (route.startsWith("tunnel:")) return { tunnelTargetId: null, tunnelId: route.slice(7) };
  return { tunnelTargetId: null, tunnelId: null };
}

export interface K8sConfigMapFlagsWidgetProps {
  node?: WidgetInstanceNode;
  id?: string;
  density?: WidgetViewDensity;
  onDensityChange?: (d: WidgetViewDensity) => void;
  onOpenPopup?: () => void;
  config?: Record<string, any>;
}

export function K8sConfigMapFlagsWidget({
  node,
  id,
  density: externalDensity,
  onDensityChange,
  onOpenPopup,
  config: directConfig,
}: K8sConfigMapFlagsWidgetProps) {
  const widgetId = node?.id ?? id ?? "k8s-configmap-flags";
  const [internalDensity, setInternalDensity] = useState<WidgetViewDensity>(
    externalDensity ?? "large",
  );
  const activeDensity = externalDensity ?? internalDensity;

  let resolvedInputs: Record<string, any> = {};
  let emitOutput: ((name: string, val: any) => void) | null = null;
  try {
    if (node?.id) {
      resolvedInputs = useWidgetBinding(node.id, node.inputBindings, node.config);
      emitOutput = useEmitOutput(node.outputBindings);
    }
  } catch {
    // Standalone / popup fallback
  }

  const handleDensityChange = (d: WidgetViewDensity) => {
    setInternalDensity(d);
    onDensityChange?.(d);
  };

  // Connection & route configuration
  const [url, setUrl] = useState<string>(
    String(resolvedInputs.url ?? node?.config?.url ?? directConfig?.url ?? ""),
  );
  const [token, setToken] = useState<string>(
    String(resolvedInputs.token ?? node?.config?.token ?? directConfig?.token ?? ""),
  );
  const [showToken, setShowToken] = useState(false);
  const [namespace, setNamespace] = useState<string>(
    String(
      resolvedInputs.namespace ?? node?.config?.namespace ?? directConfig?.namespace ?? "default",
    ),
  );
  const [apiMode, setApiMode] = useState<K8sApiMode>(
    (resolvedInputs.apiMode ??
      node?.config?.apiMode ??
      directConfig?.apiMode ??
      "auto") as K8sApiMode,
  );
  const [tokenType, setTokenType] = useState<K8sTokenType>(
    (resolvedInputs.tokenType ??
      node?.config?.tokenType ??
      directConfig?.tokenType ??
      "auto") as K8sTokenType,
  );
  const [tlsVerify, setTlsVerify] = useState<boolean>(
    Boolean(resolvedInputs.tlsVerify ?? node?.config?.tlsVerify ?? directConfig?.tlsVerify ?? true),
  );
  const [tunnelRoute, setTunnelRoute] = useState<string>(
    String(
      resolvedInputs.tunnelRoute ??
        node?.config?.tunnelRoute ??
        directConfig?.tunnelRoute ??
        "direct",
    ),
  );
  const [tunnelOptions, setTunnelOptions] = useState<TunnelRouteOption[]>([]);

  // Connection runtime state
  const [isConnecting, setIsConnecting] = useState(false);
  const [connected, setConnected] = useState(false);
  const [resolvedMode, setResolvedMode] = useState<K8sResolvedMode | null>(null);
  const [connectLatencyMs, setConnectLatencyMs] = useState<number | null>(null);
  const [namespaces, setNamespaces] = useState<string[]>([]);
  const [connectionError, setConnectionError] = useState<string | null>(null);

  // ConfigMap list & detail
  const [configMaps, setConfigMaps] = useState<ConfigMapListItem[]>([]);
  const [metadataOnlyList, setMetadataOnlyList] = useState(true);
  const [isListingCms, setIsListingCms] = useState(false);
  const [selectedCmName, setSelectedCmName] = useState<string>("");
  const [cmDetail, setCmDetail] = useState<ConfigMapDetailResponse | null>(null);
  const [isLoadingCm, setIsLoadingCm] = useState(false);

  // Key, YAML path, and draft editing state
  const [activeKey, setActiveKey] = useState<string>("");
  const [selectedPath, setSelectedPath] = useState<string>("");
  const [pinnedPaths, setPinnedPaths] = useState<string[]>([]);
  const [draftDataByKey, setDraftDataByKey] = useState<Record<string, string>>({});
  const [editValueText, setEditValueText] = useState<string>("");
  const [copiedPath, setCopiedPath] = useState(false);

  // Restart & rollout monitor state
  const [autoRestart, setAutoRestart] = useState<boolean>(true);
  const [selectedWorkloads, setSelectedWorkloads] = useState<WorkloadTargetInput[]>([]);
  const [pollIntervalSec, setPollIntervalSec] = useState<number>(3);
  const [isApplying, setIsApplying] = useState(false);
  const [isMonitoring, setIsMonitoring] = useState(false);
  const [isPausedHidden, setIsPausedHidden] = useState(false);
  const [rolloutStatus, setRolloutStatus] = useState<RolloutStatusResponse | null>(null);
  const [monitorError, setMonitorError] = useState<string | null>(null);
  const [monitorStartedAt, setMonitorStartedAt] = useState<number | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);

  // Saved non-secret profiles
  const [profiles, setProfiles] = useState<K8sFlagProfile[]>(loadProfiles);
  const [activeProfileId, setActiveProfileId] = useState<string>("");

  const activeAbortRef = useRef<AbortController | null>(null);
  const pollAbortRef = useRef<AbortController | null>(null);
  const wasConnectedRef = useRef(false);
  wasConnectedRef.current = connected;

  // Load tunnel options (matching API Client)
  const refreshTunnels = useCallback(async () => {
    try {
      const res = await tunnelsApi.list();
      const opts: TunnelRouteOption[] = [];
      for (const t of res.tunnels) {
        if (!t.enabled) continue;
        opts.push({
          value: `tunnel:${t.id}`,
          label: `${t.name} (SSH Tunnel)`,
          group: "SSH Tunnels (Dynamic)",
        });
        for (const target of t.targets) {
          if (!target.enabled || (target.protocol !== "http" && target.protocol !== "https")) {
            continue;
          }
          opts.push({
            value: `target:${target.id}`,
            label: `${target.name} (${target.protocol}://${target.targetHost}:${target.targetPort})`,
            group: `Targets · ${t.name}`,
          });
        }
      }
      setTunnelOptions(opts);
    } catch {
      // Tunnels are optional
    }
  }, []);

  useEffect(() => {
    if (activeDensity === "small") return;
    void refreshTunnels();
  }, [activeDensity, refreshTunnels]);

  // Abort everything cleanly on unmount and release any warm tunnel pool
  useEffect(() => {
    return () => {
      activeAbortRef.current?.abort();
      pollAbortRef.current?.abort();
      if (wasConnectedRef.current) {
        void k8sFlagsApi.disconnect({}).catch(() => {});
      }
    };
  }, []);

  const buildPayload = useCallback(
    (nsOverride?: string): K8sConnectionPayload => {
      const { tunnelTargetId, tunnelId } = routeToIds(tunnelRoute);
      return {
        url: url.trim(),
        token: token.trim(),
        namespace: (nsOverride ?? namespace).trim() || "default",
        apiMode,
        tokenType,
        tunnelTargetId,
        tunnelId,
        tlsVerify,
        timeoutSeconds: 20,
      };
    },
    [url, token, namespace, apiMode, tokenType, tunnelRoute, tlsVerify],
  );

  const loadConfigMapsForNamespace = useCallback(
    async (ns: string) => {
      if (!url.trim()) return;
      activeAbortRef.current?.abort();
      const controller = new AbortController();
      activeAbortRef.current = controller;
      setIsListingCms(true);
      try {
        const res = await k8sFlagsApi.listConfigMaps(
          { ...buildPayload(ns), limit: 300 },
          controller.signal,
        );
        setConfigMaps(res.items);
        setMetadataOnlyList(res.metadataOnly);
        setResolvedMode(res.resolvedMode);
      } catch (err: any) {
        if (err?.message === "Request aborted") return;
        toast.error(err?.message || "Failed to list ConfigMaps");
      } finally {
        setIsListingCms(false);
      }
    },
    [buildPayload, url],
  );

  const handleConnect = async () => {
    if (!url.trim()) {
      toast.error("Enter a Kubernetes Dashboard or API URL first.");
      return;
    }
    activeAbortRef.current?.abort();
    const controller = new AbortController();
    activeAbortRef.current = controller;
    setIsConnecting(true);
    setConnectionError(null);
    try {
      const res = await k8sFlagsApi.connect(buildPayload(), controller.signal);
      setConnected(true);
      setResolvedMode(res.resolvedMode);
      setConnectLatencyMs(res.latencyMs);
      setNamespaces(res.namespaces);
      const targetNs = res.detectedNamespace || namespace || "default";
      if (res.detectedNamespace && res.detectedNamespace !== namespace) {
        setNamespace(res.detectedNamespace);
      }
      toast.success(
        `Connected (${res.resolvedMode === "dashboard" ? "K8s Dashboard" : "K8s API"} · ${res.latencyMs}ms)`,
      );
      await loadConfigMapsForNamespace(targetNs);
    } catch (err: any) {
      if (err?.message === "Request aborted") return;
      const msg = err?.message || "Connection failed";
      setConnected(false);
      setConnectionError(msg);
      toast.error(msg);
    } finally {
      setIsConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    setIsMonitoring(false);
    activeAbortRef.current?.abort();
    pollAbortRef.current?.abort();
    setConnected(false);
    setResolvedMode(null);
    setConfigMaps([]);
    setCmDetail(null);
    setSelectedCmName("");
    setRolloutStatus(null);
    try {
      const { tunnelTargetId, tunnelId } = routeToIds(tunnelRoute);
      await k8sFlagsApi.disconnect({ url: url.trim() || null, tunnelTargetId, tunnelId });
    } catch {
      // ignore disconnect errors
    }
  };

  const handleSelectConfigMap = useCallback(
    async (cmName: string, forceFull = false) => {
      if (!cmName) return;
      setSelectedCmName(cmName);
      activeAbortRef.current?.abort();
      const controller = new AbortController();
      activeAbortRef.current = controller;
      setIsLoadingCm(true);
      try {
        const knownRv =
          !forceFull && cmDetail?.name === cmName ? cmDetail.resourceVersion : undefined;
        const detail = await k8sFlagsApi.getConfigMap(
          {
            ...buildPayload(),
            name: cmName,
            knownResourceVersion: knownRv,
            includeWorkloads: true,
          },
          controller.signal,
        );
        if (detail.notModified && cmDetail) {
          toast.info(`${cmName} is unchanged (rv:${detail.resourceVersion})`);
          return;
        }
        setCmDetail(detail);
        setDraftDataByKey({});
        const keys = Object.keys(detail.data);
        const preferredKey =
          keys.find((k) => /\.(ya?ml|json)$/i.test(k)) ??
          (activeKey && keys.includes(activeKey) ? activeKey : (keys[0] ?? ""));
        setActiveKey(preferredKey);
        setSelectedWorkloads(detail.linkedWorkloads.map((w) => ({ kind: w.kind, name: w.name })));
        emitOutput?.("onConfigMapLoaded", detail);
      } catch (err: any) {
        if (err?.message === "Request aborted") return;
        toast.error(err?.message || `Failed to load ConfigMap ${cmName}`);
      } finally {
        setIsLoadingCm(false);
      }
    },
    [activeKey, buildPayload, cmDetail, emitOutput],
  );

  const originalKeyText = cmDetail?.data[activeKey] ?? "";
  const activeKeyText = draftDataByKey[activeKey] ?? originalKeyText;
  const hasUnsavedChanges =
    Boolean(activeKey) &&
    draftDataByKey[activeKey] !== undefined &&
    draftDataByKey[activeKey] !== originalKeyText;

  const parsedData = useMemo(
    () => (activeKey ? parseConfigMapValue(activeKey, activeKeyText) : parseConfigMapValue("", "")),
    [activeKey, activeKeyText],
  );

  const selectedSegments = useMemo(() => parsePathExpression(selectedPath), [selectedPath]);

  const selectedNode: YamlTreeNode | null = useMemo(() => {
    if (!activeKey) return null;
    if (parsedData.format === "scalar") {
      return parsedData.nodes[0] ?? null;
    }
    if (!selectedPath) return null;
    return findNodeBySegments(parsedData.nodes, selectedSegments);
  }, [activeKey, parsedData, selectedPath, selectedSegments]);

  useEffect(() => {
    if (!selectedNode) {
      setEditValueText("");
      return;
    }
    setEditValueText(
      selectedNode.value === null || selectedNode.value === undefined
        ? ""
        : String(selectedNode.value),
    );
  }, [selectedNode?.id, selectedNode?.value]);

  const diffLines = useMemo(
    () => (hasUnsavedChanges ? computeContextualDiff(originalKeyText, activeKeyText) : []),
    [hasUnsavedChanges, originalKeyText, activeKeyText],
  );

  const handleSelectTreeNode = (treeNode: YamlTreeNode) => {
    setSelectedPath(treeNode.path);
  };

  const handleTogglePin = (treeNode: YamlTreeNode) => {
    const p = treeNode.path || treeNode.key;
    setPinnedPaths((prev) => (prev.includes(p) ? prev.filter((item) => item !== p) : [...prev, p]));
  };

  const stageValueChange = (newVal: unknown, pathSegments = selectedSegments) => {
    if (!activeKey) return;
    try {
      const updated = updateValueAtPath(activeKeyText, pathSegments, newVal, parsedData.format);
      setDraftDataByKey((prev) => ({ ...prev, [activeKey]: updated }));
    } catch (err: any) {
      toast.error(err?.message || "Could not update YAML at selected path");
    }
  };

  const handleToggleSelectedBoolean = () => {
    if (!selectedNode) return;
    const currentBool = toBooleanState(selectedNode.value);
    if (currentBool === null) return;
    const nextVal =
      parsedData.format === "scalar" || selectedNode.kind === "string"
        ? String(!currentBool)
        : !currentBool;
    stageValueChange(nextVal);
  };

  const handleApplyInlineEdit = () => {
    if (!selectedNode) return;
    const coerced =
      parsedData.format === "scalar"
        ? editValueText
        : coerceEditedValue(editValueText, selectedNode.kind);
    stageValueChange(coerced);
  };

  const pollOnce = useCallback(
    async (targets: WorkloadTargetInput[]) => {
      if (targets.length === 0) return;
      pollAbortRef.current?.abort();
      const controller = new AbortController();
      pollAbortRef.current = controller;
      try {
        const res = await k8sFlagsApi.rolloutStatus(
          { ...buildPayload(), workloads: targets },
          controller.signal,
        );
        setRolloutStatus(res);
        setMonitorError(null);
        if (res.allReady) {
          setIsMonitoring(false);
          toast.success("All pods are up & ready. Rollout monitoring stopped.");
          emitOutput?.("onRolloutComplete", res);
        }
      } catch (err: any) {
        if (err?.message === "Request aborted") return;
        setMonitorError(err?.message || "Failed to poll rollout status");
      }
    },
    [buildPayload, emitOutput],
  );

  // Lightweight visibility-aware polling loop
  useEffect(() => {
    if (!isMonitoring || selectedWorkloads.length === 0) return;

    const onVisChange = () => {
      setIsPausedHidden(document.visibilityState === "hidden");
    };
    document.addEventListener("visibilitychange", onVisChange);
    setIsPausedHidden(document.visibilityState === "hidden");

    const tick = () => {
      if (document.visibilityState === "hidden") return;
      void pollOnce(selectedWorkloads);
    };

    const pollTimer = setInterval(tick, Math.max(2, pollIntervalSec) * 1000);
    const clockTimer = setInterval(() => {
      if (monitorStartedAt) {
        setElapsedSeconds(Math.max(0, Math.round((Date.now() - monitorStartedAt) / 1000)));
      }
    }, 1000);

    return () => {
      clearInterval(pollTimer);
      clearInterval(clockTimer);
      document.removeEventListener("visibilitychange", onVisChange);
      pollAbortRef.current?.abort();
    };
  }, [isMonitoring, selectedWorkloads, pollIntervalSec, monitorStartedAt, pollOnce]);

  const handleSaveAndRestart = async () => {
    if (!cmDetail || !activeKey || !hasUnsavedChanges) return;
    setIsApplying(true);
    setMonitorError(null);
    try {
      const res = await k8sFlagsApi.updateAndRestart({
        ...buildPayload(),
        name: cmDetail.name,
        key: activeKey,
        value: activeKeyText,
        resourceVersion: cmDetail.resourceVersion || null,
        autoRestart,
        workloads: autoRestart ? selectedWorkloads : [],
      });

      // Update local baseline
      setCmDetail((prev) =>
        prev
          ? {
              ...prev,
              resourceVersion: res.resourceVersion || prev.resourceVersion,
              data: { ...prev.data, [activeKey]: activeKeyText },
            }
          : prev,
      );
      setDraftDataByKey((prev) => {
        const next = { ...prev };
        delete next[activeKey];
        return next;
      });
      emitOutput?.("onFlagApplied", res);

      const failedRestarts = res.restartedWorkloads.filter((w) => w.error);
      if (failedRestarts.length > 0) {
        toast.warning(
          `ConfigMap saved, but ${failedRestarts.length} workload restart(s) failed: ${failedRestarts[0]?.error}`,
        );
      } else if (autoRestart && selectedWorkloads.length > 0) {
        toast.success(
          `ConfigMap updated & restarted ${res.restartedWorkloads.length} workload(s). Monitoring pods...`,
        );
        const now = Date.now();
        setMonitorStartedAt(now);
        setElapsedSeconds(0);
        setIsMonitoring(true);
        void pollOnce(selectedWorkloads);
      } else {
        toast.success(`ConfigMap ${cmDetail.name} updated.`);
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to update ConfigMap");
    } finally {
      setIsApplying(false);
    }
  };

  const [saveProfileOpen, setSaveProfileOpen] = useState(false);

  const handleSaveProfile = () => {
    setSaveProfileOpen(true);
  };

  const commitSaveProfile = (label: string) => {
    if (!label.trim()) return;
    const item: K8sFlagProfile = {
      id: `prof_${Date.now()}`,
      label: label.trim(),
      url: url.trim(),
      namespace: namespace.trim() || "default",
      tunnelRoute,
      apiMode,
      tokenType,
      tlsVerify,
      configMap: selectedCmName,
      dataKey: activeKey,
      selectedPath,
      pinnedPaths,
      autoRestart,
      pollIntervalSec,
    };
    const next = [item, ...profiles.filter((p) => p.label !== item.label)];
    setProfiles(next);
    setActiveProfileId(item.id);
    saveProfiles(next);
    toast.success(`Saved preset "${item.label}"`);
  };

  const handleLoadProfile = (idVal: string) => {
    setActiveProfileId(idVal);
    const prof = profiles.find((p) => p.id === idVal);
    if (!prof) return;
    setUrl(prof.url);
    setNamespace(prof.namespace);
    setTunnelRoute(prof.tunnelRoute);
    setApiMode(prof.apiMode);
    if (prof.tokenType) setTokenType(prof.tokenType);
    setTlsVerify(prof.tlsVerify);
    if (prof.configMap) setSelectedCmName(prof.configMap);
    if (prof.dataKey) setActiveKey(prof.dataKey);
    if (prof.selectedPath) setSelectedPath(prof.selectedPath);
    setPinnedPaths(prof.pinnedPaths ?? []);
    setAutoRestart(prof.autoRestart ?? true);
    setPollIntervalSec(prof.pollIntervalSec ?? 3);
  };

  const handleDeleteProfile = () => {
    if (!activeProfileId) return;
    const next = profiles.filter((p) => p.id !== activeProfileId);
    setProfiles(next);
    setActiveProfileId("");
    saveProfiles(next);
  };

  const handleCopyPath = () => {
    const text = selectedPath || activeKey;
    if (!text) return;
    void navigator.clipboard?.writeText(text);
    setCopiedPath(true);
    setTimeout(() => setCopiedPath(false), 1500);
  };

  const groupedTunnels = useMemo(() => {
    const map = new Map<string, TunnelRouteOption[]>();
    for (const o of tunnelOptions) {
      map.set(o.group, [...(map.get(o.group) ?? []), o]);
    }
    return Array.from(map.entries());
  }, [tunnelOptions]);

  // -------------------------------------------------------------------------
  // DENSITY: SMALL (Glance Tile)
  // -------------------------------------------------------------------------
  if (activeDensity === "small") {
    const boolState = selectedNode ? toBooleanState(selectedNode.value) : null;
    return (
      <div
        data-testid={`widget-${widgetId}-small`}
        className="flex flex-col justify-between p-14 rounded-xl border border-border/70 bg-card text-card-foreground shadow-xs min-h-[148px]"
      >
        <div className="flex items-center justify-between gap-8">
          <div className="flex items-center gap-8 min-w-0">
            <div className="size-24 rounded-lg bg-sky-500/10 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
              <Flag className="size-13" />
            </div>
            <div className="min-w-0">
              <h4 className="font-semibold text-xs text-foreground leading-none truncate">
                K8s ConfigMap Flags
              </h4>
              <p className="text-[11px] text-muted-foreground font-mono mt-2 truncate">
                {selectedCmName ? `${namespace}/${selectedCmName}` : "Tunnel-aware YAML flags"}
              </p>
            </div>
          </div>
          <WidgetDensityToggle density={activeDensity} onChange={handleDensityChange} />
        </div>

        <div className="flex items-center justify-between gap-8 p-8 rounded-lg bg-muted/30 border border-border/50 font-mono text-[11px] my-4">
          <span className="truncate text-muted-foreground">
            {selectedPath || activeKey || "No flag selected"}
          </span>
          {selectedNode && (
            <span
              className={`px-6 py-1 rounded-full text-[11px] font-semibold ${
                boolState === true
                  ? "bg-emerald-500/15 text-emerald-600"
                  : boolState === false
                    ? "bg-rose-500/15 text-rose-600"
                    : "bg-subtle text-foreground"
              }`}
            >
              {String(selectedNode.value)}
            </span>
          )}
        </div>

        <div className="flex items-center justify-between gap-8">
          <span className="text-[11px] font-mono text-muted-foreground">
            {connected ? `Connected (${resolvedMode})` : "Not connected"}
          </span>
          {onOpenPopup && (
            <button
              type="button"
              onClick={onOpenPopup}
              className="h-26 px-10 rounded-md bg-primary text-primary-foreground text-[11px] font-semibold inline-flex items-center gap-4 hover:opacity-90 transition cursor-pointer"
            >
              <Maximize2 className="size-11" />
              Open Popup
            </button>
          )}
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // DENSITY: LARGE / EXPANDED (Full Interactive Workbench)
  // -------------------------------------------------------------------------
  const selectedBool = selectedNode ? toBooleanState(selectedNode.value) : null;
  const cmKeys = cmDetail ? Object.keys(cmDetail.data) : [];

  return (
    <div
      data-testid={node?.id ? `widget-${node.id}` : `widget-${widgetId}-${activeDensity}`}
      className="flex flex-col border border-border/80 rounded-xl bg-card text-card-foreground shadow-sm overflow-hidden w-full"
    >
      {/* Top Workbench Header */}
      <div className="flex flex-wrap items-center justify-between gap-10 px-16 py-10 border-b border-border/60 bg-muted/25">
        <div className="flex items-center gap-10 min-w-0">
          <div className="size-30 rounded-lg bg-sky-500/12 border border-sky-500/25 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
            <Flag className="size-15" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-8">
              <h3 className="font-semibold text-sm text-foreground truncate">
                {node?.title || "Kubernetes ConfigMap Flag Manager"}
              </h3>
              {connected && resolvedMode && (
                <span className="px-6 py-1 rounded-full text-[11px] font-mono bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25 shrink-0">
                  {resolvedMode === "dashboard" ? "Dashboard API" : "K8s API"}
                  {connectLatencyMs !== null ? ` · ${connectLatencyMs}ms` : ""}
                </span>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground truncate">
              Inspect &amp; toggle YAML flags via tunnel, auto-restart linked workloads, and monitor
              pods until Ready
            </p>
          </div>
        </div>

        <div className="flex items-center gap-6 shrink-0">
          {/* Non-secret preset selector */}
          {profiles.length > 0 && (
            <div className="flex items-center gap-4">
              <select
                value={activeProfileId}
                onChange={(e) => handleLoadProfile(e.target.value)}
                data-testid="k8s-preset-select"
                className="h-28 px-8 rounded-md border border-input bg-background text-[11px] text-foreground max-w-160"
                title="Load saved cluster preset (non-secret)"
              >
                <option value="">Presets...</option>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
              {activeProfileId && (
                <button
                  type="button"
                  onClick={handleDeleteProfile}
                  title="Delete preset"
                  className="size-28 rounded-md border border-border hover:bg-destructive/10 hover:text-destructive flex items-center justify-center text-muted-foreground cursor-pointer"
                >
                  <Trash2 className="size-12" />
                </button>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={handleSaveProfile}
            title="Save connection preset (URL, tunnel, namespace & pinned paths — token is never saved)"
            data-testid="k8s-save-preset-btn"
            className="h-28 px-8 rounded-md border border-border bg-background hover:bg-muted text-[11px] font-medium inline-flex items-center gap-4 text-foreground transition cursor-pointer"
          >
            <Bookmark className="size-12" />
            Save Preset
          </button>

          {onOpenPopup && (
            <button
              type="button"
              onClick={onOpenPopup}
              data-testid="k8s-open-popup-btn"
              className="h-28 px-10 rounded-md bg-primary text-primary-foreground text-[11px] font-semibold inline-flex items-center gap-4 hover:opacity-90 transition cursor-pointer"
            >
              <Maximize2 className="size-12" />
              Popup
            </button>
          )}

          {!onOpenPopup && (
            <WidgetDensityToggle density={activeDensity} onChange={handleDensityChange} />
          )}
        </div>
      </div>

      {/* Connection & Tunnel Diversion Bar (API Client Style) */}
      <div className="p-12 border-b border-border/60 bg-canvas/60 flex flex-col gap-8">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-8 items-center">
          {/* Kubernetes Dashboard / API URL */}
          <div className="md:col-span-5 flex flex-col gap-2">
            <label className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">
              Kubernetes Dashboard / API URL
            </label>
            <input
              type="text"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://k8s-dashboard.internal/#/workloads?namespace=prod"
              data-testid="k8s-url-input"
              className="h-32 px-10 rounded-md border border-input bg-background font-mono text-xs focus:outline-none focus:ring-1 focus:ring-ring"
            />
          </div>

          {/* Bearer / Dashboard Token */}
          <div className="md:col-span-4 flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">
                Token
              </label>
              <select
                value={tokenType}
                onChange={(e) => setTokenType(e.target.value as K8sTokenType)}
                data-testid="k8s-token-type-quick-select"
                className="h-20 px-4 rounded border border-input bg-background text-[11px] font-medium text-muted-foreground hover:text-foreground cursor-pointer"
                title="Token authentication type"
              >
                <option value="auto">Auto</option>
                <option value="bearer">Bearer</option>
                <option value="dashboard_token">Dashboard Login</option>
                <option value="jwe">JWE Session</option>
              </select>
            </div>
            <div className="relative flex items-center">
              <input
                type={showToken ? "text" : "password"}
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder={
                  tokenType === "jwe"
                    ? "Paste jweToken session..."
                    : tokenType === "bearer"
                      ? "Bearer eyJhbGciOi..."
                      : tokenType === "dashboard_token"
                        ? "ServiceAccount token for /login..."
                        : "Bearer or ServiceAccount token..."
                }
                data-testid="k8s-token-input"
                autoComplete="off"
                className="w-full h-32 pl-10 pr-28 rounded-md border border-input bg-background font-mono text-xs focus:outline-none focus:ring-1 focus:ring-ring"
              />
              <button
                type="button"
                onClick={() => setShowToken((v) => !v)}
                className="absolute right-6 text-muted-foreground hover:text-foreground p-2 cursor-pointer"
                title={showToken ? "Hide token" : "Show token"}
              >
                {showToken ? <EyeOff className="size-13" /> : <Eye className="size-13" />}
              </button>
            </div>
          </div>

          {/* Network Route / Tunnel Diversion Selector (matching API Client) */}
          <div className="md:col-span-3 flex flex-col gap-2">
            <label className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">
              Tunnel Route (API Client Diversion)
            </label>
            <div className="relative flex items-center gap-4">
              <div className="relative flex-1 min-w-0">
                <span className="absolute left-8 top-1/2 -translate-y-1/2 pointer-events-none">
                  {tunnelRoute === "direct" ? (
                    <Globe className="size-13 text-muted-foreground" />
                  ) : tunnelRoute.startsWith("tunnel:") ? (
                    <Shield className="size-13 text-indigo-600 dark:text-indigo-400" />
                  ) : (
                    <Target className="size-13 text-emerald-600 dark:text-emerald-400" />
                  )}
                </span>
                <select
                  value={tunnelRoute}
                  onChange={(e) => setTunnelRoute(e.target.value)}
                  data-testid="k8s-tunnel-select"
                  className="w-full h-32 pl-26 pr-8 rounded-md border border-input bg-background text-xs font-medium focus:outline-none focus:ring-1 focus:ring-ring truncate"
                >
                  <option value="direct">Direct (Default)</option>
                  {groupedTunnels.map(([group, opts]) => (
                    <optgroup key={group} label={group}>
                      {opts.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={() => void refreshTunnels()}
                title="Refresh tunnels"
                className="size-32 rounded-md border border-border bg-background hover:bg-muted flex items-center justify-center text-muted-foreground hover:text-foreground shrink-0 cursor-pointer"
              >
                <RefreshCw className="size-12" />
              </button>
            </div>
          </div>
        </div>

        {/* Secondary Connection Row: Namespace, Mode, TLS, Connect */}
        <div className="flex flex-wrap items-center justify-between gap-8">
          <div className="flex flex-wrap items-center gap-8">
            <div className="flex items-center gap-6">
              <span className="text-[11px] font-medium text-muted-foreground">Namespace:</span>
              {namespaces.length > 0 ? (
                <select
                  value={namespace}
                  onChange={(e) => {
                    const ns = e.target.value;
                    setNamespace(ns);
                    if (connected) void loadConfigMapsForNamespace(ns);
                  }}
                  data-testid="k8s-namespace-select"
                  className="h-28 px-8 rounded border border-input bg-background font-mono text-xs"
                >
                  {!namespaces.includes(namespace) && (
                    <option value={namespace}>{namespace}</option>
                  )}
                  {namespaces.map((ns) => (
                    <option key={ns} value={ns}>
                      {ns}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={namespace}
                  onChange={(e) => setNamespace(e.target.value)}
                  placeholder="default"
                  data-testid="k8s-namespace-input"
                  className="w-140 h-28 px-8 rounded border border-input bg-background font-mono text-xs"
                />
              )}
            </div>

            <div className="flex items-center gap-6">
              <span className="text-[11px] font-medium text-muted-foreground">API Mode:</span>
              <select
                value={apiMode}
                onChange={(e) => setApiMode(e.target.value as K8sApiMode)}
                data-testid="k8s-apimode-select"
                className="h-28 px-8 rounded border border-input bg-background text-xs"
              >
                <option value="auto">Auto-Detect</option>
                <option value="dashboard">Kubernetes Dashboard</option>
                <option value="apiserver">K8s API Server</option>
              </select>
            </div>

            <div className="flex items-center gap-6">
              <span className="text-[11px] font-medium text-muted-foreground">Token Type:</span>
              <select
                value={tokenType}
                onChange={(e) => setTokenType(e.target.value as K8sTokenType)}
                data-testid="k8s-token-type-select"
                className="h-28 px-8 rounded border border-input bg-background text-xs"
              >
                <option value="auto">Auto-Detect</option>
                <option value="bearer">Bearer Token (Authorization: Bearer)</option>
                <option value="dashboard_token">Dashboard Token (Exchange via /login)</option>
                <option value="jwe">JWE Session (Cookie / jweToken Header)</option>
              </select>
            </div>

            <label className="inline-flex items-center gap-5 text-[11px] text-muted-foreground cursor-pointer select-none">
              <input
                type="checkbox"
                checked={tlsVerify}
                onChange={(e) => setTlsVerify(e.target.checked)}
                data-testid="k8s-tls-verify-checkbox"
                className="size-13 accent-primary cursor-pointer"
              />
              {tlsVerify ? (
                <span>Verify TLS</span>
              ) : (
                <span className="text-amber-600 dark:text-amber-400 inline-flex items-center gap-3">
                  <ShieldAlert className="size-12" />
                  TLS Unverified
                </span>
              )}
            </label>
          </div>

          <div className="flex items-center gap-6">
            {connected && (
              <button
                type="button"
                onClick={() => void handleDisconnect()}
                data-testid="k8s-disconnect-btn"
                className="h-30 px-10 rounded-md border border-border bg-background hover:bg-muted text-xs font-medium text-muted-foreground hover:text-foreground inline-flex items-center gap-5 transition cursor-pointer"
              >
                <Unplug className="size-12" />
                Disconnect
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleConnect()}
              disabled={isConnecting || !url.trim()}
              data-testid="k8s-connect-btn"
              className="h-30 px-14 rounded-md bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 disabled:opacity-50 inline-flex items-center gap-6 transition cursor-pointer"
            >
              {isConnecting ? (
                <RefreshCw className="size-12 animate-spin" />
              ) : (
                <Plug className="size-12" />
              )}
              {connected ? "Reconnect" : "Connect"}
            </button>
          </div>
        </div>

        {connectionError && (
          <div className="text-xs text-destructive font-mono bg-destructive/10 border border-destructive/20 rounded-md px-10 py-6">
            {connectionError}
          </div>
        )}
      </div>

      {/* Main Split Workspace: Left (ConfigMap + Visual YAML Path Selector) | Right (Flag Status + Watchlist + Rollout Monitor) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-border/60">
        {/* Left Pane: Searchable ConfigMap Dropdown + Data Keys + Visual YAML Path Selector */}
        <div className="lg:col-span-6 p-14 flex flex-col gap-10 min-h-360">
          <div className="flex flex-col gap-6">
            <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
              <span>ConfigMap Name</span>
              {cmDetail && (
                <span className="font-mono text-[11px]">
                  rv:{cmDetail.resourceVersion || "—"} · {cmDetail.latencyMs}ms
                </span>
              )}
            </div>
            <ConfigMapCombobox
              items={configMaps}
              value={selectedCmName}
              onSelect={(name) => void handleSelectConfigMap(name)}
              onRefresh={() => void loadConfigMapsForNamespace(namespace)}
              isLoading={isListingCms || isLoadingCm}
              disabled={!connected && configMaps.length === 0}
              metadataOnly={metadataOnlyList}
            />
          </div>

          {/* Data Key Tabs */}
          {cmKeys.length > 0 && (
            <div className="flex flex-col gap-4">
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span>ConfigMap Data Keys ({cmKeys.length})</span>
                <button
                  type="button"
                  onClick={() => void handleSelectConfigMap(selectedCmName, true)}
                  disabled={isLoadingCm}
                  className="text-[11px] text-primary hover:underline inline-flex items-center gap-3 cursor-pointer"
                >
                  <RefreshCw className={`size-10 ${isLoadingCm ? "animate-spin" : ""}`} />
                  Reload CM
                </button>
              </div>
              <div className="flex flex-wrap gap-4" data-testid="k8s-data-keys">
                {cmKeys.map((k) => {
                  const active = k === activeKey;
                  const dirty =
                    draftDataByKey[k] !== undefined && draftDataByKey[k] !== cmDetail?.data[k];
                  return (
                    <button
                      key={k}
                      type="button"
                      onClick={() => {
                        setActiveKey(k);
                        setSelectedPath("");
                      }}
                      data-testid={`k8s-datakey-${k}`}
                      className={`px-8 py-4 rounded-md border font-mono text-[11px] inline-flex items-center gap-4 transition cursor-pointer ${
                        active
                          ? "bg-primary text-primary-foreground border-primary"
                          : "bg-background border-border text-foreground hover:bg-muted"
                      }`}
                    >
                      <span>{k}</span>
                      {dirty && (
                        <span className="size-6 rounded-full bg-amber-400" title="Modified" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Visual YAML Path Selector */}
          <YamlPathSelector
            parsed={parsedData}
            selectedPath={selectedPath}
            pinnedPaths={pinnedPaths}
            onSelectNode={handleSelectTreeNode}
            onTogglePin={handleTogglePin}
          />
        </div>

        {/* Right Pane: Flag Status + Editor + Diff + Watchlist + Rollout Monitor */}
        <div className="lg:col-span-6 p-14 flex flex-col gap-12 bg-muted/5">
          {/* Selected Flag Status & Editor Card */}
          <div
            data-testid="k8s-flag-status-card"
            className="border border-border rounded-lg bg-card p-12 flex flex-col gap-10"
          >
            <div className="flex items-center justify-between gap-8">
              <div className="flex items-center gap-6 min-w-0">
                <Power className="size-14 text-primary shrink-0" />
                <span className="text-xs font-semibold text-foreground">
                  Flag Status &amp; Editor
                </span>
              </div>

              {selectedNode && (
                <div className="flex items-center gap-4 shrink-0">
                  <button
                    type="button"
                    onClick={handleCopyPath}
                    className="h-24 px-8 rounded border border-border bg-background hover:bg-muted text-[11px] inline-flex items-center gap-4 cursor-pointer"
                    title="Copy selected YAML path"
                  >
                    {copiedPath ? (
                      <Check className="size-11 text-emerald-500" />
                    ) : (
                      <Copy className="size-11" />
                    )}
                    {copiedPath ? "Copied" : "Copy Path"}
                  </button>
                  {selectedNode.kind !== "object" && selectedNode.kind !== "array" && (
                    <button
                      type="button"
                      onClick={() => handleTogglePin(selectedNode)}
                      className={`h-24 px-8 rounded border text-[11px] inline-flex items-center gap-4 cursor-pointer ${
                        pinnedPaths.includes(selectedNode.path || selectedNode.key)
                          ? "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                          : "border-border bg-background hover:bg-muted text-muted-foreground"
                      }`}
                    >
                      <Pin className="size-11" />
                      {pinnedPaths.includes(selectedNode.path || selectedNode.key)
                        ? "Pinned"
                        : "Pin"}
                    </button>
                  )}
                </div>
              )}
            </div>

            {!selectedNode ? (
              <div className="py-18 text-center text-xs text-muted-foreground border border-dashed border-border rounded-md">
                Pick a ConfigMap and select any YAML path from the tree to inspect or change its
                flag status.
              </div>
            ) : (
              <>
                {/* Path + Live Status Pill */}
                <div className="flex flex-wrap items-center justify-between gap-8 p-10 rounded-md bg-canvas border border-border/60">
                  <div className="flex flex-col gap-2 min-w-0">
                    <span className="text-[11px] text-muted-foreground font-mono">
                      {selectedCmName} › {activeKey}
                    </span>
                    <span
                      data-testid="k8s-selected-path"
                      className="font-mono text-xs font-semibold text-foreground break-all"
                    >
                      {selectedPath || activeKey}
                    </span>
                  </div>

                  {selectedBool !== null ? (
                    <div
                      data-testid="k8s-flag-status-badge"
                      className={`inline-flex items-center gap-6 px-10 py-4 rounded-full border text-xs font-mono font-bold shrink-0 ${
                        selectedBool
                          ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/35"
                          : "bg-rose-500/12 text-rose-600 dark:text-rose-400 border-rose-500/30"
                      }`}
                    >
                      <span
                        className={`size-8 rounded-full ${
                          selectedBool ? "bg-emerald-500" : "bg-rose-500"
                        }`}
                      />
                      {selectedBool ? "ENABLED" : "DISABLED"} ({String(selectedNode.value)})
                    </div>
                  ) : (
                    <span
                      data-testid="k8s-flag-status-badge"
                      className="px-8 py-4 rounded-md border border-border bg-subtle font-mono text-xs text-foreground"
                    >
                      {selectedNode.kind}: {String(selectedNode.value)}
                    </span>
                  )}
                </div>

                {/* Controls for Leaf Nodes */}
                {selectedNode.kind !== "object" && selectedNode.kind !== "array" && (
                  <div className="flex flex-wrap items-center gap-8">
                    {selectedBool !== null && (
                      <button
                        type="button"
                        onClick={handleToggleSelectedBoolean}
                        data-testid="k8s-toggle-flag-btn"
                        className={`h-32 px-12 rounded-md border text-xs font-semibold inline-flex items-center gap-6 transition cursor-pointer ${
                          selectedBool
                            ? "border-rose-500/35 bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20"
                            : "border-emerald-500/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20"
                        }`}
                      >
                        <Power className="size-13" />
                        Switch to {selectedBool ? "false (Disable)" : "true (Enable)"}
                      </button>
                    )}

                    <div className="flex items-center gap-6 flex-1 min-w-200">
                      <input
                        type="text"
                        value={editValueText}
                        onChange={(e) => setEditValueText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleApplyInlineEdit();
                          }
                        }}
                        data-testid="k8s-flag-value-input"
                        className="flex-1 h-32 px-10 rounded-md border border-input bg-background font-mono text-xs focus:outline-none focus:ring-1 focus:ring-ring"
                      />
                      <button
                        type="button"
                        onClick={handleApplyInlineEdit}
                        data-testid="k8s-stage-value-btn"
                        className="h-32 px-10 rounded-md border border-border bg-background hover:bg-muted text-xs font-medium text-foreground transition cursor-pointer"
                      >
                        Stage Value
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}

            {/* Contextual YAML Diff + Save & Auto-Restart Bar */}
            {hasUnsavedChanges && (
              <div
                data-testid="k8s-diff-preview"
                className="flex flex-col gap-8 border-t border-border/60 pt-10"
              >
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-amber-600 dark:text-amber-400">
                    Pending Change Preview ({activeKey})
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setDraftDataByKey((prev) => {
                        const next = { ...prev };
                        delete next[activeKey];
                        return next;
                      })
                    }
                    className="text-muted-foreground hover:text-foreground hover:underline cursor-pointer"
                  >
                    Revert Draft
                  </button>
                </div>

                {diffLines.length > 0 && (
                  <pre className="p-8 rounded-md border border-border/60 bg-canvas font-mono text-[11px] overflow-x-auto max-h-140">
                    {diffLines.map((line, i) => (
                      <div
                        key={i}
                        className={
                          line.type === "added"
                            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 px-4"
                            : line.type === "removed"
                              ? "bg-rose-500/15 text-rose-700 dark:text-rose-300 px-4"
                              : "text-muted-foreground px-4"
                        }
                      >
                        {line.type === "added" ? "+ " : line.type === "removed" ? "- " : "  "}
                        {line.text}
                      </div>
                    ))}
                  </pre>
                )}

                <div className="flex items-center justify-end gap-8">
                  <button
                    type="button"
                    onClick={() => void handleSaveAndRestart()}
                    disabled={isApplying}
                    data-testid="k8s-apply-restart-btn"
                    className="h-34 px-14 rounded-md bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 disabled:opacity-50 inline-flex items-center gap-6 transition cursor-pointer"
                  >
                    {isApplying ? (
                      <RefreshCw className="size-13 animate-spin" />
                    ) : autoRestart && selectedWorkloads.length > 0 ? (
                      <RotateCw className="size-13" />
                    ) : (
                      <Save className="size-13" />
                    )}
                    {autoRestart && selectedWorkloads.length > 0
                      ? `Apply & Restart (${selectedWorkloads.length})`
                      : "Apply ConfigMap Change"}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Pinned Watchlist */}
          {pinnedPaths.length > 0 && activeKey && (
            <div
              data-testid="k8s-pinned-watchlist"
              className="border border-border rounded-lg bg-card p-10 flex flex-col gap-6"
            >
              <div className="flex items-center justify-between text-[11px] font-semibold text-foreground">
                <span className="inline-flex items-center gap-5">
                  <Pin className="size-12 text-amber-500" />
                  Flag Watchlist ({pinnedPaths.length})
                </span>
              </div>
              <div className="flex flex-col gap-4">
                {pinnedPaths.map((p) => {
                  const segs = parsePathExpression(p);
                  const found =
                    parsedData.format === "scalar"
                      ? parsedData.nodes[0]
                      : findNodeBySegments(parsedData.nodes, segs);
                  const bVal = found ? toBooleanState(found.value) : null;
                  return (
                    <div
                      key={p}
                      onClick={() => setSelectedPath(p === activeKey ? "" : p)}
                      className="flex items-center justify-between gap-8 px-8 py-5 rounded border border-border/60 bg-canvas/60 hover:bg-muted/40 text-xs cursor-pointer"
                    >
                      <span className="font-mono truncate">{p}</span>
                      <div className="flex items-center gap-6 shrink-0">
                        {found ? (
                          bVal !== null ? (
                            <span
                              className={`px-6 py-1 rounded-full text-[11px] font-mono font-semibold ${
                                bVal
                                  ? "bg-emerald-500/15 text-emerald-600"
                                  : "bg-rose-500/15 text-rose-600"
                              }`}
                            >
                              {bVal ? "ENABLED" : "DISABLED"}
                            </span>
                          ) : (
                            <span className="font-mono text-[11px] text-muted-foreground">
                              {String(found.value)}
                            </span>
                          )
                        ) : (
                          <span className="text-[11px] text-muted-foreground italic">
                            Not in {activeKey}
                          </span>
                        )}
                        {found && bVal !== null && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              const nextVal =
                                parsedData.format === "scalar" || found.kind === "string"
                                  ? String(!bVal)
                                  : !bVal;
                              stageValueChange(nextVal, parsedData.format === "scalar" ? [] : segs);
                            }}
                            className="px-6 py-2 rounded border border-border bg-background hover:bg-muted text-[11px] font-medium cursor-pointer"
                          >
                            Toggle
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Automatic Workload Restart & Pod Readiness Monitor */}
          <RolloutMonitor
            linkedWorkloads={cmDetail?.linkedWorkloads ?? []}
            selectedWorkloads={selectedWorkloads}
            onToggleWorkload={(target) => {
              setSelectedWorkloads((prev) => {
                const exists = prev.some((w) => w.kind === target.kind && w.name === target.name);
                return exists
                  ? prev.filter((w) => !(w.kind === target.kind && w.name === target.name))
                  : [...prev, target];
              });
            }}
            onAddManualWorkload={(target) => {
              setSelectedWorkloads((prev) =>
                prev.some((w) => w.kind === target.kind && w.name === target.name)
                  ? prev
                  : [...prev, target],
              );
            }}
            autoRestart={autoRestart}
            onAutoRestartChange={setAutoRestart}
            pollIntervalSec={pollIntervalSec}
            onPollIntervalChange={setPollIntervalSec}
            isMonitoring={isMonitoring}
            isPausedHidden={isPausedHidden}
            rolloutStatus={rolloutStatus}
            elapsedSeconds={elapsedSeconds}
            monitorError={monitorError}
            onRefreshNow={() => void pollOnce(selectedWorkloads)}
            onStopMonitoring={() => {
              setIsMonitoring(false);
              pollAbortRef.current?.abort();
            }}
            onStartMonitoring={() => {
              setMonitorStartedAt(Date.now());
              setElapsedSeconds(0);
              setIsMonitoring(true);
              void pollOnce(selectedWorkloads);
            }}
          />
        </div>
      </div>
      <PromptDialog
        open={saveProfileOpen}
        onOpenChange={setSaveProfileOpen}
        title="Save cluster preset"
        description="Saves non-secret settings only. Tokens are never saved."
        defaultValue={
          selectedCmName ? `${namespace} / ${selectedCmName}` : namespace || "Cluster Preset"
        }
        placeholder="Preset name"
        confirmLabel="Save preset"
        onSubmit={commitSaveProfile}
      />
    </div>
  );
}

export default K8sConfigMapFlagsWidget;
