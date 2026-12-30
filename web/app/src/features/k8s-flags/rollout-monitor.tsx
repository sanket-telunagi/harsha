import {
  Activity,
  CheckCircle2,
  Loader2,
  Pause,
  Plus,
  RefreshCw,
  RotateCw,
  Server,
  Square,
  Timer,
} from "lucide-react";
import { useState } from "react";
import type {
  K8sWorkloadKind,
  RolloutStatusResponse,
  WorkloadRef,
  WorkloadTargetInput,
} from "./api";

export interface RolloutMonitorProps {
  linkedWorkloads: WorkloadRef[];
  selectedWorkloads: WorkloadTargetInput[];
  onToggleWorkload: (target: WorkloadTargetInput) => void;
  onAddManualWorkload: (target: WorkloadTargetInput) => void;
  autoRestart: boolean;
  onAutoRestartChange: (val: boolean) => void;
  pollIntervalSec: number;
  onPollIntervalChange: (sec: number) => void;
  isMonitoring: boolean;
  isPausedHidden: boolean;
  rolloutStatus: RolloutStatusResponse | null;
  elapsedSeconds: number;
  monitorError: string | null;
  onRefreshNow: () => void;
  onStopMonitoring: () => void;
  onStartMonitoring: () => void;
}

function keyOf(w: WorkloadTargetInput): string {
  return `${w.kind}:${w.name}`;
}

export function RolloutMonitor({
  linkedWorkloads,
  selectedWorkloads,
  onToggleWorkload,
  onAddManualWorkload,
  autoRestart,
  onAutoRestartChange,
  pollIntervalSec,
  onPollIntervalChange,
  isMonitoring,
  isPausedHidden,
  rolloutStatus,
  elapsedSeconds,
  monitorError,
  onRefreshNow,
  onStopMonitoring,
  onStartMonitoring,
}: RolloutMonitorProps) {
  const [manualKind, setManualKind] = useState<K8sWorkloadKind>("Deployment");
  const [manualName, setManualName] = useState("");

  const selectedSet = new Set(selectedWorkloads.map(keyOf));
  const summary = rolloutStatus?.summary;
  const desired = summary?.desired ?? 0;
  const ready = summary?.ready ?? 0;
  const pct = desired > 0 ? Math.min(100, Math.round((ready / desired) * 100)) : 0;

  const handleAddManual = () => {
    const trimmed = manualName.trim();
    if (!trimmed) return;
    onAddManualWorkload({ kind: manualKind, name: trimmed });
    setManualName("");
  };

  return (
    <div
      data-testid="k8s-rollout-monitor"
      className="flex flex-col gap-10 border border-border rounded-lg bg-card p-12"
    >
      {/* Header + Auto-Restart Configuration */}
      <div className="flex flex-wrap items-center justify-between gap-8">
        <div className="flex items-center gap-6">
          <RotateCw className={`size-14 text-primary ${isMonitoring ? "animate-spin" : ""}`} />
          <span className="text-xs font-semibold text-foreground">
            Workload Restart &amp; Pod Readiness
          </span>
        </div>

        <div className="flex items-center gap-10">
          <label className="inline-flex items-center gap-6 text-[11px] text-foreground cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoRestart}
              onChange={(e) => onAutoRestartChange(e.target.checked)}
              data-testid="k8s-auto-restart-checkbox"
              className="size-13 accent-primary cursor-pointer"
            />
            <span>Auto-restart on save</span>
          </label>

          <div className="inline-flex items-center gap-4 text-[11px] text-muted-foreground">
            <Timer className="size-12" />
            <select
              value={pollIntervalSec}
              onChange={(e) => onPollIntervalChange(Number(e.target.value))}
              data-testid="k8s-poll-interval-select"
              className="h-24 px-4 rounded border border-input bg-background text-[11px] font-mono text-foreground"
              title="Pod rollout poll interval"
            >
              <option value={2}>2s</option>
              <option value={3}>3s</option>
              <option value={5}>5s</option>
              <option value={10}>10s</option>
            </select>
          </div>
        </div>
      </div>

      {/* Linked Workloads Picker */}
      <div className="flex flex-col gap-6">
        <div className="flex items-center justify-between text-[11px] text-muted-foreground">
          <span>
            Linked Workloads ({linkedWorkloads.length} discovered, {selectedWorkloads.length}{" "}
            selected)
          </span>
          {selectedWorkloads.length > 0 && !isMonitoring && (
            <button
              type="button"
              onClick={onStartMonitoring}
              className="inline-flex items-center gap-4 text-[11px] font-medium text-primary hover:underline cursor-pointer"
            >
              <Activity className="size-11" />
              Check Pods Now
            </button>
          )}
        </div>

        {linkedWorkloads.length > 0 ? (
          <div className="flex flex-wrap gap-6">
            {linkedWorkloads.map((w) => {
              const checked = selectedSet.has(keyOf({ kind: w.kind, name: w.name }));
              return (
                <button
                  key={keyOf({ kind: w.kind, name: w.name })}
                  type="button"
                  onClick={() => onToggleWorkload({ kind: w.kind, name: w.name })}
                  data-testid={`k8s-workload-chip-${w.name}`}
                  className={`inline-flex items-center gap-6 px-8 py-4 rounded-md border text-[11px] transition cursor-pointer ${
                    checked
                      ? "border-primary/50 bg-primary/10 text-foreground font-medium"
                      : "border-border bg-background text-muted-foreground hover:text-foreground"
                  }`}
                  title={`Sources: ${w.referenceSources.join(", ")}`}
                >
                  <Server className="size-11 shrink-0" />
                  <span className="font-mono">
                    {w.kind}/{w.name}
                  </span>
                  <span className="text-[11px] font-mono opacity-80">
                    {w.readyReplicas}/{w.replicas}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <p className="text-[11px] text-muted-foreground">
            No Deployments/StatefulSets matched this ConfigMap automatically. Add one manually if
            needed:
          </p>
        )}

        {/* Manual workload add (and show manually added chips not in linkedWorkloads) */}
        {selectedWorkloads.filter(
          (sw) => !linkedWorkloads.some((lw) => lw.kind === sw.kind && lw.name === sw.name),
        ).length > 0 && (
          <div className="flex flex-wrap gap-6">
            {selectedWorkloads
              .filter(
                (sw) => !linkedWorkloads.some((lw) => lw.kind === sw.kind && lw.name === sw.name),
              )
              .map((sw) => (
                <button
                  key={keyOf(sw)}
                  type="button"
                  onClick={() => onToggleWorkload(sw)}
                  className="inline-flex items-center gap-6 px-8 py-4 rounded-md border border-primary/50 bg-primary/10 text-foreground text-[11px] font-mono cursor-pointer"
                >
                  <Server className="size-11" />
                  {sw.kind}/{sw.name}
                  <span className="text-muted-foreground">×</span>
                </button>
              ))}
          </div>
        )}

        <div className="flex items-center gap-6">
          <select
            value={manualKind}
            onChange={(e) => setManualKind(e.target.value as K8sWorkloadKind)}
            className="h-28 px-6 rounded border border-input bg-background text-[11px] font-mono"
          >
            <option value="Deployment">Deployment</option>
            <option value="StatefulSet">StatefulSet</option>
            <option value="DaemonSet">DaemonSet</option>
          </select>
          <input
            type="text"
            value={manualName}
            onChange={(e) => setManualName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleAddManual();
              }
            }}
            placeholder="Optional workload name..."
            className="flex-1 h-28 px-8 rounded border border-input bg-background text-xs font-mono"
          />
          <button
            type="button"
            onClick={handleAddManual}
            disabled={!manualName.trim()}
            className="h-28 px-10 rounded border border-border bg-background hover:bg-muted disabled:opacity-50 text-[11px] font-medium inline-flex items-center gap-4 cursor-pointer"
          >
            <Plus className="size-11" />
            Add
          </button>
        </div>
      </div>

      {/* Live Rollout Status & Auto-Stop Banner */}
      {(isMonitoring || rolloutStatus || monitorError) && (
        <div className="border-t border-border/60 pt-10 flex flex-col gap-8">
          <div className="flex flex-wrap items-center justify-between gap-8">
            <div className="flex items-center gap-6 text-xs">
              {rolloutStatus?.allReady ? (
                <>
                  <CheckCircle2 className="size-14 text-emerald-500 shrink-0" />
                  <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                    All pods up &amp; ready ({ready}/{desired})
                  </span>
                  <span className="text-[11px] text-muted-foreground font-mono">
                    · {elapsedSeconds}s · monitor auto-stopped
                  </span>
                </>
              ) : isPausedHidden ? (
                <>
                  <Pause className="size-13 text-amber-500 shrink-0" />
                  <span className="text-muted-foreground">
                    Paused while tab is hidden (saving cluster load)
                  </span>
                </>
              ) : isMonitoring ? (
                <>
                  <Loader2 className="size-13 animate-spin text-primary shrink-0" />
                  <span className="font-medium text-foreground">
                    Rolling restart in progress ({ready}/{desired} ready)...
                  </span>
                  <span className="text-[11px] text-muted-foreground font-mono">
                    {elapsedSeconds}s
                  </span>
                </>
              ) : (
                <span className="text-muted-foreground">
                  Snapshot: {ready}/{desired} pods ready
                </span>
              )}
            </div>

            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={onRefreshNow}
                className="h-24 px-8 rounded border border-border bg-background hover:bg-muted text-[11px] inline-flex items-center gap-4 cursor-pointer"
              >
                <RefreshCw className="size-11" />
                Refresh
              </button>
              {isMonitoring && (
                <button
                  type="button"
                  onClick={onStopMonitoring}
                  className="h-24 px-8 rounded border border-destructive/30 bg-destructive/10 text-destructive hover:bg-destructive/15 text-[11px] inline-flex items-center gap-4 cursor-pointer"
                >
                  <Square className="size-10 fill-current" />
                  Stop
                </button>
              )}
            </div>
          </div>

          {/* Progress Bar */}
          {desired > 0 && (
            <div className="h-6 w-full rounded-full bg-muted overflow-hidden">
              <div
                className={`h-full transition-[color,background-color,border-color,opacity,transform] duration-300 ${
                  rolloutStatus?.allReady ? "bg-emerald-500" : "bg-primary"
                }`}
                style={{ width: `${pct}%` }}
              />
            </div>
          )}

          {monitorError && (
            <p className="text-[11px] font-mono text-destructive bg-destructive/10 border border-destructive/20 rounded px-8 py-6">
              {monitorError}
            </p>
          )}

          {/* Compact Projected Pods Table */}
          {rolloutStatus && rolloutStatus.pods.length > 0 && (
            <div className="max-h-180 overflow-auto border border-border/60 rounded-md">
              <table className="w-full text-[11px] font-mono" data-testid="k8s-pods-table">
                <thead className="bg-muted/40 sticky top-0 text-left">
                  <tr>
                    <th className="px-8 py-4 font-semibold">Pod</th>
                    <th className="px-8 py-4 font-semibold">Phase</th>
                    <th className="px-8 py-4 font-semibold">Ready</th>
                    <th className="px-8 py-4 font-semibold">Restarts</th>
                    <th className="px-8 py-4 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rolloutStatus.pods.map((pod) => (
                    <tr key={pod.name} className="border-t border-border/40">
                      <td className="px-8 py-4 truncate max-w-180" title={pod.name}>
                        {pod.name}
                      </td>
                      <td className="px-8 py-4">
                        <span
                          className={
                            pod.terminating
                              ? "text-amber-500"
                              : pod.ready
                                ? "text-emerald-600 dark:text-emerald-400"
                                : "text-muted-foreground"
                          }
                        >
                          {pod.terminating ? "Terminating" : pod.phase}
                        </span>
                      </td>
                      <td className="px-8 py-4">
                        {pod.readyContainers}/{pod.totalContainers}
                      </td>
                      <td className="px-8 py-4">{pod.restarts}</td>
                      <td className="px-8 py-4 text-muted-foreground truncate max-w-140">
                        {pod.reason || (pod.ready ? "Ready" : "Waiting")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
