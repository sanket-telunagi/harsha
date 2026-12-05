import { post } from "@/api/client";

export type K8sApiMode = "auto" | "dashboard" | "apiserver";
export type K8sResolvedMode = "dashboard" | "apiserver";
export type K8sTokenType = "auto" | "bearer" | "dashboard_token" | "jwe";
export type K8sWorkloadKind = "Deployment" | "StatefulSet" | "DaemonSet";

export interface K8sConnectionPayload {
  url: string;
  token: string;
  namespace: string;
  apiMode: K8sApiMode;
  tokenType?: K8sTokenType;
  tunnelTargetId: string | null;
  tunnelId: string | null;
  tlsVerify: boolean;
  timeoutSeconds?: number;
}

export interface K8sConnectResponse {
  ok: boolean;
  resolvedMode: K8sResolvedMode;
  baseUrl: string;
  detectedNamespace: string | null;
  namespaces: string[];
  latencyMs: number;
}

export interface ConfigMapListItem {
  name: string;
  namespace: string;
  resourceVersion: string;
  keysCount: number;
  dataKeys: string[];
  creationTimestamp: string | null;
}

export interface ListConfigMapsResponse {
  resolvedMode: K8sResolvedMode;
  namespace: string;
  items: ConfigMapListItem[];
  metadataOnly: boolean;
  latencyMs: number;
}

export interface WorkloadRef {
  kind: K8sWorkloadKind;
  name: string;
  namespace: string;
  replicas: number;
  readyReplicas: number;
  updatedReplicas: number;
  availableReplicas: number;
  labelSelector: string;
  restartedAt: string | null;
  referenceSources: string[];
}

export interface ConfigMapDetailResponse {
  resolvedMode: K8sResolvedMode;
  name: string;
  namespace: string;
  resourceVersion: string;
  notModified: boolean;
  data: Record<string, string>;
  binaryDataKeys: string[];
  linkedWorkloads: WorkloadRef[];
  latencyMs: number;
}

export interface WorkloadTargetInput {
  kind: K8sWorkloadKind;
  name: string;
}

export interface RestartedWorkloadResult {
  kind: K8sWorkloadKind;
  name: string;
  namespace: string;
  restartedAt: string;
  labelSelector: string;
  targetGeneration: number;
  desiredReplicas: number;
  error: string | null;
}

export interface UpdateAndRestartResponse {
  ok: boolean;
  resolvedMode: K8sResolvedMode;
  name: string;
  namespace: string;
  resourceVersion: string;
  restartedWorkloads: RestartedWorkloadResult[];
  latencyMs: number;
}

export interface PodSummary {
  name: string;
  phase: string;
  ready: boolean;
  readyContainers: number;
  totalContainers: number;
  restarts: number;
  terminating: boolean;
  reason: string | null;
  podIp: string | null;
  startTime: string | null;
  restartedAt: string | null;
  workloadName: string | null;
}

export interface WorkloadRolloutState {
  kind: K8sWorkloadKind;
  name: string;
  desired: number;
  updated: number;
  ready: number;
  available: number;
  generation: number;
  observedGeneration: number;
  rolloutComplete: boolean;
  restartedAt: string | null;
}

export interface RolloutStatusResponse {
  resolvedMode: K8sResolvedMode;
  namespace: string;
  allReady: boolean;
  workloads: WorkloadRolloutState[];
  pods: PodSummary[];
  summary: {
    desired: number;
    updated: number;
    ready: number;
    available: number;
    terminating: number;
    totalPods: number;
  };
  latencyMs: number;
}

const BASE = "/api/k8s-flags";

export const k8sFlagsApi = {
  connect: (payload: K8sConnectionPayload, signal?: AbortSignal) =>
    post<K8sConnectResponse>(`${BASE}/connect`, payload, { signal }),

  listConfigMaps: (
    payload: K8sConnectionPayload & { search?: string; limit?: number },
    signal?: AbortSignal,
  ) => post<ListConfigMapsResponse>(`${BASE}/configmaps`, payload, { signal }),

  getConfigMap: (
    payload: K8sConnectionPayload & {
      name: string;
      knownResourceVersion?: string | null;
      includeWorkloads?: boolean;
    },
    signal?: AbortSignal,
  ) => post<ConfigMapDetailResponse>(`${BASE}/configmap`, payload, { signal }),

  updateAndRestart: (
    payload: K8sConnectionPayload & {
      name: string;
      key: string;
      value: string;
      resourceVersion?: string | null;
      autoRestart: boolean;
      workloads: WorkloadTargetInput[];
    },
    signal?: AbortSignal,
  ) => post<UpdateAndRestartResponse>(`${BASE}/apply`, payload, { signal }),

  rolloutStatus: (
    payload: K8sConnectionPayload & { workloads: WorkloadTargetInput[] },
    signal?: AbortSignal,
  ) => post<RolloutStatusResponse>(`${BASE}/rollout-status`, payload, { signal }),

  disconnect: (payload: {
    url?: string | null;
    tunnelTargetId?: string | null;
    tunnelId?: string | null;
  }) => post<{ ok: boolean; closedPools: number }>(`${BASE}/disconnect`, payload),
};
