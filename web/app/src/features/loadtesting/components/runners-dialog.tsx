import {
  AlertTriangle as IconAlertTriangle,
  ArrowLeft as IconArrowLeft,
  Check as IconCheck,
  Download as IconDownload,
  Folder as IconFolder,
  Info as IconInfoCircle,
  Key as IconKey,
  Loader2 as IconLoader2,
  Maximize2 as IconMaximize,
  Minimize2 as IconMinimize,
  Pencil as IconPencil,
  Plus as IconPlus,
  RefreshCw as IconRefresh,
  Route as IconRoute,
  Server as IconServer,
  ShieldCheck as IconShieldCheck,
  Terminal as IconTerminal,
  Trash2 as IconTrash,
  Upload as IconUpload,
  X as IconX,
} from "lucide-react";
import React, { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { UiSdkModal } from "@/components/ui-sdk/dialog";
import {
  UiSdkSelect,
  UiSdkSelectContent,
  UiSdkSelectItem,
  UiSdkSelectTrigger,
  UiSdkSelectValue,
} from "@/components/ui-sdk/select";
import { fetchAuthStatus, isUserInfo } from "@/features/auth";
import {
  type TunnelsResponse,
  TunnelWizard,
  tunnelsApi,
  type UserTarget,
} from "@/features/tunnels";
import { cn } from "@/lib/utils";
import {
  type Connection,
  type CreateRunnerRequest,
  checkRunnerHost,
  createRunner,
  deleteRunner,
  type PreflightResponse,
  preflightRunner,
  provisionRunner,
  type RunnerConfig,
  type RunnerView,
  type RunPolicy,
  updateRunner,
} from "../api";
import { ConfirmDialog } from "./dialogs";
import { errorMessage, formatWhen } from "./run-status";

interface Actor {
  admin: boolean;
  teamId: string | null;
  teamName: string | null;
  owner: boolean;
}

type HostCheck =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "error"; message: string }
  | { status: "found"; hostKey: string; fingerprint: string; matches: boolean; trusted: boolean };

// ─── Main Dialog ─────────────────────────────────────────────────────────────

export function RunnersDialog({
  open,
  onOpenChange,
  runners,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  runners: RunnerView[];
  onChanged: () => void;
}) {
  const [actor, setActor] = useState<Actor | null>(null);
  const [targets, setTargets] = useState<UserTarget[]>([]);
  const [managedTunnels, setManagedTunnels] = useState<TunnelsResponse | null>(null);
  const [editing, setEditing] = useState<RunnerView | null | "new">(null);
  const [preflights, setPreflights] = useState<
    Record<string, { loading: boolean; res?: PreflightResponse; error?: string }>
  >({});
  const [provisioning, setProvisioning] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<RunnerView | null>(null);
  const [isMaximized, setIsMaximized] = useState(false);

  // Tunnel management
  const [wizardOpen, setWizardOpen] = useState(false);
  const [createdTunnelId, setCreatedTunnelId] = useState<string | null>(null);
  const [createdTargetId, setCreatedTargetId] = useState<string | null>(null);

  const reloadTunnelsAndTargets = async () => {
    try {
      const [response, managedRes] = await Promise.all([
        tunnelsApi.userTargets(),
        tunnelsApi.list(),
      ]);
      const tcpTargets = response.targets.filter((t) => t.protocol === "tcp");
      setTargets(tcpTargets);
      setManagedTunnels(managedRes);
      return { targets: tcpTargets, managed: managedRes };
    } catch {
      return { targets: [], managed: null };
    }
  };

  useEffect(() => {
    if (!open) {
      setEditing(null);
      return;
    }
    let cancel = false;
    Promise.all([fetchAuthStatus(), tunnelsApi.userTargets(), tunnelsApi.list()])
      .then(([auth, response, managedRes]) => {
        if (cancel) return;
        const user = isUserInfo(auth.user) ? auth.user : null;
        setActor({
          admin: user?.platformRole === "admin",
          teamId: auth.team?.id ?? null,
          teamName: auth.team?.name ?? null,
          owner: auth.team?.role === "owner",
        });
        setTargets(response.targets.filter((t) => t.protocol === "tcp"));
        setManagedTunnels(managedRes);
      })
      .catch(() => {
        if (!cancel) setActor({ admin: false, teamId: null, teamName: null, owner: false });
      });
    return () => {
      cancel = true;
    };
  }, [open]);

  const canAdd = Boolean(actor && (actor.admin || actor.owner));

  const check = async (runner: RunnerView) => {
    setPreflights((prev) => ({ ...prev, [runner.id]: { loading: true } }));
    try {
      const res = await preflightRunner(runner.id);
      setPreflights((prev) => ({ ...prev, [runner.id]: { loading: false, res } }));
      if (res.ready) {
        toast.success(
          `Runner "${runner.name}" ready`,
          `k6 ${res.k6Version ?? "installed"} found at ${res.k6Path ?? runner.config.k6Path}`,
        );
      } else {
        toast.warning(
          `k6 not ready on "${runner.name}"`,
          res.problems[0] ||
            `k6 binary was not found at "${runner.config.k6Path}". Install via Download or Upload.`,
        );
      }
    } catch (err) {
      const msg = errorMessage(err, "Preflight failed.");
      setPreflights((prev) => ({
        ...prev,
        [runner.id]: { loading: false, error: msg },
      }));
      toast.error("Preflight check failed", msg);
    }
  };

  const install = async (runner: RunnerView, mode: "download" | "upload") => {
    setProvisioning(runner.id);
    toast.info("Installing k6", `Provisioning via ${mode} on "${runner.name}"...`);
    try {
      await provisionRunner(runner.id, mode);
      toast.success("k6 installed successfully", `Provisioned on runner "${runner.name}"`);
      await check(runner);
      onChanged();
    } catch (err) {
      const msg = errorMessage(err, "Couldn't install k6.");
      setPreflights((prev) => ({
        ...prev,
        [runner.id]: { loading: false, error: msg },
      }));
      toast.error("Installation failed", msg);
    } finally {
      setProvisioning(null);
    }
  };

  const headerTitle =
    editing === null
      ? "Load Test Runners"
      : editing === "new"
        ? "Add Runner"
        : `Edit: ${(editing as RunnerView).name}`;

  const headerSubtitle =
    editing === null
      ? "Where k6 runs. Local uses this machine. Remote runners are reached by SSH, directly or through a tunnel."
      : editing === "new"
        ? "Configure a new machine to execute load tests."
        : "Update the configuration for this runner.";

  return (
    <>
      <UiSdkModal
        open={open}
        onOpenChange={onOpenChange}
        title={headerTitle}
        description={headerSubtitle}
        isMaximized={isMaximized}
        modalTestId="runners-dialog-modal"
        className="!max-w-3xl !h-auto !max-h-[88vh]"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-10 border-b border-border/70 bg-card px-14 py-10 shrink-0">
          <div className="flex items-center gap-8 min-w-0">
            {editing !== null && (
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="flex size-26 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer transition"
                aria-label="Back to runners list"
              >
                <IconArrowLeft className="size-14" />
              </button>
            )}
            <div className="flex items-center gap-8 min-w-0">
              <div className="flex size-28 shrink-0 items-center justify-center rounded-lg border border-primary/20 bg-primary/10 text-primary">
                {editing === null ? (
                  <IconServer className="size-15" />
                ) : (
                  <IconPlus className="size-15" />
                )}
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-foreground truncate">{headerTitle}</h2>
                <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                  {headerSubtitle}
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setIsMaximized((p) => !p)}
              className="flex size-26 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer transition"
              title={isMaximized ? "Restore size" : "Maximize"}
            >
              {isMaximized ? (
                <IconMinimize className="size-14" />
              ) : (
                <IconMaximize className="size-14" />
              )}
            </button>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="flex size-26 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer transition"
              aria-label="Close"
            >
              <IconX className="size-14" />
            </button>
          </div>
        </div>

        {/* Body */}
        {editing === null ? (
          <RunnersList
            runners={runners}
            preflights={preflights}
            provisioning={provisioning}
            canAdd={canAdd}
            onAdd={() => setEditing("new")}
            onEdit={(r) => setEditing(r)}
            onDelete={(r) => setPendingDelete(r)}
            onCheck={check}
            onInstall={install}
            onOpenWizard={() => setWizardOpen(true)}
          />
        ) : (
          <RunnerForm
            key={editing === "new" ? "new" : (editing as RunnerView).id}
            runner={editing === "new" ? null : (editing as RunnerView)}
            actor={actor}
            targets={targets}
            managedTunnels={managedTunnels}
            createdTunnelId={createdTunnelId}
            createdTargetId={createdTargetId}
            onOpenWizard={() => setWizardOpen(true)}
            onReloadTargets={reloadTunnelsAndTargets}
            onCancel={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              onChanged();
            }}
          />
        )}
      </UiSdkModal>

      {/* Delete Confirmation */}
      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(next) => !next && setPendingDelete(null)}
        title={`Delete runner "${pendingDelete?.name ?? "runner"}"?`}
        description="Past runs stay in history. New runs can no longer use this runner."
        confirmLabel="Delete runner"
        onConfirm={async () => {
          if (!pendingDelete) return;
          await deleteRunner(pendingDelete.id);
          toast.success("Runner deleted", `Removed runner "${pendingDelete.name}".`);
          onChanged();
        }}
      />

      {/* Tunnel Wizard */}
      {wizardOpen && (
        <TunnelWizard
          teams={managedTunnels?.teams ?? []}
          ownedTeamIds={managedTunnels?.ownedTeamIds ?? []}
          canCreatePlatform={managedTunnels?.canCreatePlatform ?? Boolean(actor?.admin)}
          onClose={() => setWizardOpen(false)}
          onCreated={async (newTunnel) => {
            setWizardOpen(false);
            const prevIds = new Set(targets.map((t) => t.id));
            const { targets: updatedTargets } = await reloadTunnelsAndTargets();
            setCreatedTunnelId(newTunnel.id);
            const createdTcp = updatedTargets.find(
              (t) => !prevIds.has(t.id) || t.tunnelName === newTunnel.name,
            );
            if (createdTcp) {
              setCreatedTargetId(createdTcp.id);
            }
          }}
        />
      )}
    </>
  );
}

// ─── Runners List View ────────────────────────────────────────────────────────

function RunnersList({
  runners,
  preflights,
  provisioning,
  canAdd,
  onAdd,
  onEdit,
  onDelete,
  onCheck,
  onInstall,
  onOpenWizard,
}: {
  runners: RunnerView[];
  preflights: Record<string, { loading: boolean; res?: PreflightResponse; error?: string }>;
  provisioning: string | null;
  canAdd: boolean;
  onAdd: () => void;
  onEdit: (r: RunnerView) => void;
  onDelete: (r: RunnerView) => void;
  onCheck: (r: RunnerView) => void;
  onInstall: (r: RunnerView, mode: "download" | "upload") => void;
  onOpenWizard: () => void;
}) {
  return (
    <div className="flex flex-col flex-1 min-h-0">
      {/* Scrollable list */}
      <div className="flex flex-col flex-1 min-h-0 overflow-y-auto p-14 gap-10">
        {runners.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border p-32 text-center my-auto">
            <div className="mb-10 flex size-40 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <IconServer className="size-20" />
            </div>
            <h3 className="mb-2 text-sm font-semibold text-foreground">No runners yet</h3>
            <p className="mb-16 max-w-xs text-xs text-muted-foreground">
              Add this machine for local runs, or connect to a remote host via SSH or a secure
              tunnel.
            </p>
            <div className="flex items-center gap-8">
              <Button variant="outline" size="sm" onClick={onOpenWizard}>
                <IconRoute className="mr-4 size-13" /> Add tunnel first
              </Button>
              <Button size="sm" disabled={!canAdd} onClick={onAdd}>
                <IconPlus className="mr-4 size-13" /> Add runner
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-10">
            {runners.map((runner) => {
              const pf = preflights[runner.id];
              return (
                <RunnerCard
                  key={runner.id}
                  runner={runner}
                  pf={pf}
                  provisioning={provisioning}
                  onEdit={onEdit}
                  onDelete={onDelete}
                  onCheck={onCheck}
                  onInstall={onInstall}
                />
              );
            })}
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="flex items-center justify-between gap-8 border-t border-border/70 bg-card px-14 py-10 shrink-0">
        <p className="text-[11px] text-muted-foreground">
          {runners.length} {runners.length === 1 ? "runner" : "runners"} configured
        </p>
        <div className="flex items-center gap-8">
          <Button variant="outline" size="sm" onClick={onOpenWizard}>
            <IconRoute className="mr-4 size-13" /> Add tunnel
          </Button>
          <Button
            size="sm"
            disabled={!canAdd}
            title={canAdd ? undefined : "Only team owners and platform admins can add runners."}
            onClick={onAdd}
          >
            <IconPlus className="mr-4 size-13" /> Add runner
          </Button>
        </div>
      </div>
    </div>
  );
}

// ─── Individual Runner Card ───────────────────────────────────────────────────

function RunnerCard({
  runner,
  pf,
  provisioning,
  onEdit,
  onDelete,
  onCheck,
  onInstall,
}: {
  runner: RunnerView;
  pf?: { loading: boolean; res?: PreflightResponse; error?: string };
  provisioning: string | null;
  onEdit: (r: RunnerView) => void;
  onDelete: (r: RunnerView) => void;
  onCheck: (r: RunnerView) => void;
  onInstall: (r: RunnerView, mode: "download" | "upload") => void;
}) {
  const connectionLabel =
    runner.connection === "local"
      ? "LOCAL"
      : runner.connection === "tunnel"
        ? `TUNNEL · ${runner.targetName ?? "TCP"}`
        : "DIRECT SSH";

  const connectionDetail =
    runner.connection === "local"
      ? runner.config.k6Path
      : runner.connection === "tunnel"
        ? `${runner.username}@${runner.targetName ?? "tunnel"}`
        : `${runner.username}@${runner.host}:${runner.port}`;

  const ConnectionIcon =
    runner.connection === "local"
      ? IconServer
      : runner.connection === "tunnel"
        ? IconRoute
        : IconTerminal;

  return (
    <article className="flex flex-col gap-0 rounded-xl border border-border/80 bg-card shadow-xs overflow-hidden hover:border-border transition">
      {/* Top row */}
      <div className="flex items-center gap-10 px-14 py-10">
        <div className="flex size-30 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground/70">
          <ConnectionIcon className="size-15" />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-6">
            <span className="font-medium text-sm text-foreground">{runner.name}</span>
            <span className="rounded-md bg-secondary/80 px-5 py-0.5 font-mono text-[11px] uppercase font-semibold text-secondary-foreground">
              {connectionLabel}
            </span>
            {runner.busy && (
              <span className="loadtest-pulse rounded-md bg-emerald-500/15 px-5 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                Running
              </span>
            )}
          </div>
          <p className="mt-1 font-mono text-[11px] text-muted-foreground truncate">
            {connectionDetail}
            {runner.config.k6Path && runner.connection !== "local" && (
              <span className="opacity-70"> · k6: {runner.config.k6Path}</span>
            )}
          </p>
        </div>

        {runner.canManage && (
          <div className="flex shrink-0 items-center gap-1">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Edit ${runner.name}`}
              onClick={() => onEdit(runner)}
            >
              <IconPencil className="size-14 text-muted-foreground" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Delete ${runner.name}`}
              onClick={() => onDelete(runner)}
            >
              <IconTrash className="size-14 text-destructive/70 hover:text-destructive" />
            </Button>
          </div>
        )}
      </div>

      {/* Preflight states */}
      {pf?.loading && (
        <div className="mx-14 mb-10 flex items-center gap-8 rounded-lg bg-muted/40 px-10 py-8 text-xs text-muted-foreground border border-border/50">
          <IconLoader2 className="size-13 animate-spin text-primary" />
          Checking k6 installation…
        </div>
      )}

      {pf?.error && (
        <div className="mx-14 mb-10 rounded-lg bg-destructive/10 border border-destructive/20 p-8 text-xs text-destructive">
          {pf.error}
        </div>
      )}

      {pf?.res && (
        <div
          className={cn(
            "mx-14 mb-10 flex flex-col gap-6 rounded-lg border px-12 py-10 text-xs",
            pf.res.ready
              ? "border-emerald-500/30 bg-emerald-500/8 dark:bg-emerald-950/20"
              : "border-amber-500/30 bg-amber-500/8 dark:bg-amber-950/20",
          )}
        >
          <div className="flex items-center justify-between gap-8">
            <span className="flex items-center gap-6 font-medium text-foreground">
              {pf.res.ready ? (
                <IconCheck className="size-13 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <IconAlertTriangle className="size-13 text-amber-600 dark:text-amber-400" />
              )}
              {pf.res.ready
                ? `k6 ${pf.res.k6Version ?? "ready"} detected`
                : "k6 is not ready on this runner"}
            </span>
            {(pf.res.os || pf.res.arch) && (
              <span className="font-mono text-[11px] text-muted-foreground shrink-0">
                {pf.res.os}
                {pf.res.arch ? ` · ${pf.res.arch}` : ""}
              </span>
            )}
          </div>

          {pf.res.k6Path && (
            <p className="font-mono text-[11px] text-muted-foreground">Path: {pf.res.k6Path}</p>
          )}

          {pf.res.problems.map((problem) => (
            <p key={problem} className="text-foreground/80">
              {problem}
            </p>
          ))}

          {(pf.res.canDownload || pf.res.canUpload) && !pf.res.ready && (
            <div className="flex gap-8 pt-2">
              {pf.res.canDownload && (
                <Button
                  size="xs"
                  disabled={provisioning === runner.id}
                  onClick={() => onInstall(runner, "download")}
                >
                  <IconDownload className="mr-4 size-12" />
                  {provisioning === runner.id ? "Installing…" : "Download k6"}
                </Button>
              )}
              {pf.res.canUpload && (
                <Button
                  variant="outline"
                  size="xs"
                  disabled={provisioning === runner.id}
                  onClick={() => onInstall(runner, "upload")}
                >
                  <IconUpload className="mr-4 size-12" />
                  Upload from server
                </Button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Footer row */}
      <div className="flex items-center justify-between border-t border-border/40 bg-muted/20 px-14 py-6 text-xs">
        <Button
          variant="ghost"
          size="xs"
          disabled={pf?.loading}
          onClick={() => onCheck(runner)}
          className="h-22 px-6 text-muted-foreground hover:text-foreground"
        >
          <IconRefresh className={cn("mr-4 size-11", pf?.loading && "animate-spin")} />
          Check preflight
        </Button>
        <span className="text-[11px] text-muted-foreground">
          Added {formatWhen(runner.createdAt)}
        </span>
      </div>
    </article>
  );
}

// ─── Runner Form ──────────────────────────────────────────────────────────────

function RunnerForm({
  runner,
  actor,
  targets,
  managedTunnels,
  createdTunnelId,
  createdTargetId,
  onOpenWizard,
  onReloadTargets,
  onCancel,
  onSaved,
}: {
  runner: RunnerView | null;
  actor: Actor | null;
  targets: UserTarget[];
  managedTunnels: TunnelsResponse | null;
  createdTunnelId: string | null;
  createdTargetId: string | null;
  onOpenWizard: () => void;
  onReloadTargets: () => Promise<{ targets: UserTarget[]; managed: TunnelsResponse | null }>;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const writableTargets = useMemo(
    () => targets.filter((t) => t.effectiveAccess === "write"),
    [targets],
  );

  const [name, setName] = useState(runner?.name ?? "");
  const [connection, setConnection] = useState<Connection>(runner?.connection ?? "local");
  const [scope, setScope] = useState<"team" | "everyone">(
    runner?.teamId || actor?.teamId ? "team" : "everyone",
  );
  const [host, setHost] = useState(runner?.host ?? "");
  const [port, setPort] = useState(runner?.port ?? 22);

  // Tunnel selection
  const allTunnels = managedTunnels?.tunnels ?? [];
  const initialTunnelId = useMemo(() => {
    if (runner?.targetId) {
      const match = targets.find((t) => t.id === runner.targetId);
      if (match) {
        const found = allTunnels.find(
          (t) => t.name === match.tunnelName || t.targets.some((mt) => mt.id === match.id),
        );
        if (found) return found.id;
      }
    }
    return allTunnels[0]?.id ?? "";
  }, [runner, targets, allTunnels]);

  const [selectedTunnelId, setSelectedTunnelId] = useState<string>(initialTunnelId);
  const [targetId, setTargetId] = useState(runner?.targetId ?? writableTargets[0]?.id ?? "");
  const [creatingTarget, setCreatingTarget] = useState(false);

  // SSH & credentials
  const [username, setUsername] = useState(runner?.username ?? "");
  const [authMethod, setAuthMethod] = useState<"password" | "key">(
    runner?.authMethod ?? "password",
  );
  const [password, setPassword] = useState("");
  const [privateKey, setPrivateKey] = useState("");
  const [passphrase, setPassphrase] = useState("");

  // k6 config — the two key paths on the remote machine
  const [k6Path, setK6Path] = useState(runner?.config.k6Path ?? "k6");
  const [workDir, setWorkDir] = useState(runner?.config.workDir ?? "~/.tester-k6");

  // Policy & state
  const [runPolicy, setRunPolicy] = useState<RunPolicy>(runner?.runPolicy ?? "team");
  const [enabled, setEnabled] = useState(runner?.enabled ?? true);
  const [check, setCheck] = useState<HostCheck>({ status: "idle" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const currentTunnel = allTunnels.find((t) => t.id === selectedTunnelId);
  const currentTunnelTargets = useMemo(() => {
    if (!currentTunnel) return [];
    return targets.filter(
      (t) =>
        t.protocol === "tcp" &&
        (t.tunnelName === currentTunnel.name || currentTunnel.targets.some((mt) => mt.id === t.id)),
    );
  }, [currentTunnel, targets]);

  // Sync targetId when tunnel or created target changes
  useEffect(() => {
    if (connection !== "tunnel") return;
    if (createdTargetId) {
      setTargetId(createdTargetId);
      return;
    }
    if (currentTunnelTargets.length > 0 && !currentTunnelTargets.some((t) => t.id === targetId)) {
      setTargetId(currentTunnelTargets[0]?.id ?? "");
    }
  }, [connection, currentTunnelTargets, createdTargetId, targetId]);

  // Auto-select newly created tunnel from TunnelWizard
  useEffect(() => {
    if (createdTunnelId) setSelectedTunnelId(createdTunnelId);
  }, [createdTunnelId]);

  useEffect(() => {
    if (!createdTargetId) return;
    setTargetId(createdTargetId);
    const match = targets.find((t) => t.id === createdTargetId);
    if (match) {
      const found = allTunnels.find(
        (t) => t.name === match.tunnelName || t.targets.some((mt) => mt.id === match.id),
      );
      if (found) setSelectedTunnelId(found.id);
    }
    forgetKey();
  }, [createdTargetId, targets, allTunnels]);

  const global = runner ? runner.teamId === null : scope === "everyone";
  const policies: RunPolicy[] = global
    ? ["managers", "everyone"]
    : ["managers", "team", "everyone"];
  const policy = policies.includes(runPolicy) ? runPolicy : "managers";

  const runCheck = async () => {
    setCheck({ status: "checking" });
    setError(null);
    try {
      const result = await checkRunnerHost({
        connection,
        host: connection === "direct" ? host.trim() : null,
        port,
        targetId: connection === "tunnel" ? targetId : null,
      });
      const matches =
        runner?.hostKeyFingerprint != null && runner.hostKeyFingerprint === result.fingerprint;
      setCheck({
        status: "found",
        hostKey: result.hostKey,
        fingerprint: result.fingerprint,
        matches,
        trusted: matches,
      });
      toast.info(
        "Host check complete",
        `Fingerprint: ${result.fingerprint.slice(0, 24)}… Compare and trust before saving.`,
      );
    } catch (err) {
      const msg = errorMessage(err, "Couldn't read the host key.");
      setCheck({ status: "error", message: msg });
      toast.error("Host check failed", msg);
    }
  };

  useEffect(() => {
    if (runner && runner.connection !== "local") void runCheck();
  }, []);

  const forgetKey = () => setCheck({ status: "idle" });

  const handleCreateSshTarget = async () => {
    if (!selectedTunnelId || !currentTunnel) return;
    setCreatingTarget(true);
    try {
      const targetName = `${currentTunnel.name}-ssh`;
      await tunnelsApi.createTarget(selectedTunnelId, {
        name: targetName,
        description: "SSH target for load test runner",
        environment: "Production",
        protocol: "tcp",
        targetHost: "127.0.0.1",
        targetPort: 22,
        databaseName: null,
        tlsMode: "disable",
        tlsServerName: null,
        requestPolicy: "team",
        autoAccess: "write",
        allowBastionLoopback: false,
        maxConnections: 10,
        enabled: true,
      });
      toast.success(
        "SSH Target created",
        `Added TCP/22 target "${targetName}" on tunnel "${currentTunnel.name}".`,
      );
      const { targets: updated } = await onReloadTargets();
      const newTcp = updated.find(
        (t) =>
          t.protocol === "tcp" && (t.tunnelName === currentTunnel.name || t.name === targetName),
      );
      if (newTcp) setTargetId(newTcp.id);
    } catch (err) {
      toast.error("Failed to create SSH target", errorMessage(err, "Could not create target."));
    } finally {
      setCreatingTarget(false);
    }
  };

  const submit = async () => {
    if (connection !== "local" && (check.status !== "found" || !check.trusted)) {
      setError("Please verify and trust the host key fingerprint before saving.");
      toast.warning(
        "Host key required",
        "Click 'Verify host' and trust the fingerprint before saving.",
      );
      return;
    }
    setBusy(true);
    setError(null);
    const resolvedK6Path = k6Path.trim() || "k6";
    const resolvedWorkDir = workDir.trim() || "~/.tester-k6";

    const config: Partial<RunnerConfig> = runner
      ? { ...runner.config, k6Path: resolvedK6Path, workDir: resolvedWorkDir }
      : { k6Path: resolvedK6Path, workDir: resolvedWorkDir };

    const shared = {
      name: name.trim(),
      connection,
      host: connection === "direct" ? host.trim() : null,
      port: connection === "direct" ? port : null,
      targetId: connection === "tunnel" ? targetId : null,
      username: connection === "local" ? "" : username.trim(),
      authMethod,
      password: authMethod === "password" && password ? password : null,
      privateKey: authMethod === "key" && privateKey ? privateKey : null,
      passphrase: authMethod === "key" && privateKey && passphrase ? passphrase : null,
      hostKey: connection === "local" ? "" : check.status === "found" ? check.hostKey : "",
      config,
      runPolicy: policy,
      enabled,
    };

    try {
      if (runner) {
        await updateRunner(runner.id, shared);
        toast.success(
          `Runner "${name.trim()}" updated`,
          connection !== "local"
            ? `Remote k6 path: ${resolvedK6Path} · work dir: ${resolvedWorkDir}`
            : "Local runner updated.",
        );
      } else {
        const body: CreateRunnerRequest = {
          ...shared,
          teamId: scope === "team" ? (actor?.teamId ?? null) : null,
        };
        await createRunner(body);
        toast.success(
          `Runner "${name.trim()}" created`,
          connection !== "local"
            ? `Remote k6 at "${resolvedK6Path}" · work dir: "${resolvedWorkDir}"`
            : "Local runner is ready.",
        );
      }
      onSaved();
    } catch (err) {
      const msg = errorMessage(err, "Couldn't save the runner.");
      setError(msg);
      toast.error("Save failed", msg);
    } finally {
      setBusy(false);
    }
  };

  const canSave =
    name.trim().length > 0 &&
    (connection === "local" ||
      (connection === "tunnel" && targetId.length > 0) ||
      (connection === "direct" && host.trim().length > 0));

  return (
    <div className="flex flex-col flex-1 min-h-0">
      <div className="flex flex-col flex-1 min-h-0 overflow-y-auto p-14 gap-14">
        {/* ── Step 1: Connection type ── */}
        <FormSection title="Connection type" icon={<IconTerminal className="size-13" />}>
          <div className="grid grid-cols-3 gap-8">
            {(
              [
                {
                  id: "local",
                  title: "Local machine",
                  subtitle: "No SSH. Runs on this server.",
                  icon: IconServer,
                },
                {
                  id: "tunnel",
                  title: "Via tunnel",
                  subtitle: "Reach a private host securely.",
                  icon: IconRoute,
                },
                {
                  id: "direct",
                  title: "Direct SSH",
                  subtitle: "Host + port. Admin only.",
                  icon: IconTerminal,
                },
              ] as const
            ).map((opt) => {
              const locked = opt.id === "direct" && actor !== null && !actor.admin;
              const selected = connection === opt.id;
              const Icon = opt.icon;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={locked}
                  title={locked ? "Only platform admins can add a direct SSH runner." : undefined}
                  onClick={() => {
                    setConnection(opt.id);
                    forgetKey();
                  }}
                  className={cn(
                    "flex flex-col gap-3 rounded-lg border p-10 text-left transition cursor-pointer select-none disabled:opacity-40 disabled:cursor-not-allowed",
                    selected
                      ? "border-primary bg-primary/8 ring-1 ring-primary/40 shadow-xs"
                      : "border-border/80 bg-muted/30 hover:bg-muted/60",
                  )}
                >
                  <div className="flex items-center justify-between">
                    <Icon
                      className={cn("size-15", selected ? "text-primary" : "text-muted-foreground")}
                    />
                    {selected && <IconCheck className="size-13 text-primary" />}
                  </div>
                  <span
                    className={cn(
                      "font-semibold text-xs mt-1",
                      selected ? "text-primary" : "text-foreground",
                    )}
                  >
                    {opt.title}
                  </span>
                  <span className="text-[11px] text-muted-foreground leading-snug">
                    {opt.subtitle}
                  </span>
                </button>
              );
            })}
          </div>
        </FormSection>

        {/* ── Step 2: Runner name + scope ── */}
        <FormSection title="Runner details" icon={<IconServer className="size-13" />}>
          <div className="grid grid-cols-1 gap-10 sm:grid-cols-2">
            <div className="flex flex-col gap-5">
              <Label htmlFor="runner-name" className="text-xs font-medium">
                Name <span className="text-destructive">*</span>
              </Label>
              <Input
                id="runner-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Frankfurt Load Gen, Remote Worker 01"
                className="h-32 text-xs"
              />
            </div>

            {!runner && actor?.admin && actor.teamId && (
              <div className="flex flex-col gap-5">
                <Label htmlFor="runner-scope" className="text-xs font-medium">
                  Scope
                </Label>
                <UiSdkSelect
                  value={scope}
                  onValueChange={(val) => {
                    const next = val as "team" | "everyone";
                    setScope(next);
                    if (next === "everyone" && runPolicy === "team") setRunPolicy("everyone");
                  }}
                >
                  <UiSdkSelectTrigger id="runner-scope" className="h-32 text-xs">
                    <UiSdkSelectValue />
                  </UiSdkSelectTrigger>
                  <UiSdkSelectContent>
                    <UiSdkSelectItem value="team">{actor.teamName ?? "My team"}</UiSdkSelectItem>
                    <UiSdkSelectItem value="everyone">Everyone (platform-wide)</UiSdkSelectItem>
                  </UiSdkSelectContent>
                </UiSdkSelect>
              </div>
            )}
          </div>
        </FormSection>

        {/* ── Step 3a: Tunnel picker (tunnel connection) ── */}
        {connection === "tunnel" && (
          <FormSection title="Tunnel & target" icon={<IconRoute className="size-13" />}>
            {allTunnels.length === 0 ? (
              <div className="flex flex-col items-center gap-10 rounded-lg border border-dashed border-border p-16 text-center">
                <p className="text-xs text-muted-foreground max-w-xs">
                  No tunnels configured yet. A tunnel securely routes SSH traffic to private
                  machines without opening inbound firewall ports.
                </p>
                <Button size="sm" onClick={onOpenWizard}>
                  <IconPlus className="mr-4 size-13" /> Create your first tunnel
                </Button>
              </div>
            ) : (
              <div className="flex flex-col gap-10">
                {/* Tunnel picker row */}
                <div className="flex items-end gap-8">
                  <div className="flex flex-col gap-5 flex-1 min-w-0">
                    <Label htmlFor="tunnel-select" className="text-xs font-medium">
                      Select tunnel
                    </Label>
                    <UiSdkSelect
                      value={selectedTunnelId}
                      onValueChange={(val) => {
                        setSelectedTunnelId(val);
                        forgetKey();
                      }}
                    >
                      <UiSdkSelectTrigger id="tunnel-select" className="h-32 text-xs">
                        <UiSdkSelectValue placeholder="Choose a tunnel…" />
                      </UiSdkSelectTrigger>
                      <UiSdkSelectContent>
                        {allTunnels.map((tun) => (
                          <UiSdkSelectItem key={tun.id} value={tun.id}>
                            {tun.name}
                            {tun.ownerTeamName ? ` (${tun.ownerTeamName})` : " (Platform)"}
                          </UiSdkSelectItem>
                        ))}
                      </UiSdkSelectContent>
                    </UiSdkSelect>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={onOpenWizard}
                    className="shrink-0 h-32"
                  >
                    <IconPlus className="mr-4 size-12" /> New tunnel
                  </Button>
                </div>

                {/* Target picker within selected tunnel */}
                {currentTunnel && (
                  <div className="flex flex-col gap-5 pt-10 border-t border-border/50">
                    <Label htmlFor="runner-target" className="text-xs font-medium">
                      SSH target on <span className="font-mono">{currentTunnel.name}</span>
                    </Label>

                    {currentTunnelTargets.length === 0 ? (
                      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-10 rounded-lg border border-amber-500/30 bg-amber-500/8 dark:bg-amber-950/20 p-10">
                        <div className="flex items-start gap-8 min-w-0">
                          <IconAlertTriangle className="mt-0.5 size-14 shrink-0 text-amber-600 dark:text-amber-400" />
                          <div>
                            <p className="text-xs font-medium text-foreground">
                              No SSH target on "{currentTunnel.name}"
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              Runners connect via SSH through a TCP target (port 22).
                            </p>
                          </div>
                        </div>
                        <Button
                          type="button"
                          size="xs"
                          disabled={creatingTarget}
                          onClick={handleCreateSshTarget}
                          className="shrink-0"
                        >
                          {creatingTarget ? (
                            <IconLoader2 className="mr-4 size-12 animate-spin" />
                          ) : (
                            <IconPlus className="mr-4 size-12" />
                          )}
                          {creatingTarget ? "Creating…" : "Create SSH target (port 22)"}
                        </Button>
                      </div>
                    ) : (
                      <UiSdkSelect
                        value={targetId}
                        onValueChange={(val) => {
                          setTargetId(val);
                          forgetKey();
                        }}
                      >
                        <UiSdkSelectTrigger id="runner-target" className="h-32 text-xs font-mono">
                          <UiSdkSelectValue placeholder="Choose target…" />
                        </UiSdkSelectTrigger>
                        <UiSdkSelectContent>
                          {currentTunnelTargets.map((target) => (
                            <UiSdkSelectItem key={target.id} value={target.id}>
                              {target.name} · {target.tunnelName}
                            </UiSdkSelectItem>
                          ))}
                        </UiSdkSelectContent>
                      </UiSdkSelect>
                    )}
                  </div>
                )}
              </div>
            )}
          </FormSection>
        )}

        {/* ── Step 3b: Direct SSH host ── */}
        {connection === "direct" && (
          <FormSection title="SSH host" icon={<IconTerminal className="size-13" />}>
            <div className="grid grid-cols-[1fr_100px] gap-8">
              <div className="flex flex-col gap-5">
                <Label htmlFor="runner-host" className="text-xs">
                  Host / IP address
                </Label>
                <Input
                  id="runner-host"
                  value={host}
                  onChange={(e) => {
                    setHost(e.target.value);
                    forgetKey();
                  }}
                  placeholder="10.0.0.8 or runner.internal"
                  spellCheck={false}
                  className="h-32 font-mono text-xs"
                />
              </div>
              <div className="flex flex-col gap-5">
                <Label htmlFor="runner-port" className="text-xs">
                  Port
                </Label>
                <Input
                  id="runner-port"
                  type="number"
                  value={port}
                  onChange={(e) => {
                    setPort(Number(e.target.value));
                    forgetKey();
                  }}
                  className="h-32 font-mono text-xs"
                />
              </div>
            </div>
          </FormSection>
        )}

        {/* ── Step 4: SSH auth (remote only) ── */}
        {connection !== "local" && (
          <FormSection title="SSH authentication" icon={<IconKey className="size-13" />}>
            <div className="grid grid-cols-1 gap-10 sm:grid-cols-2">
              <div className="flex flex-col gap-5">
                <Label htmlFor="runner-user" className="text-xs">
                  SSH username <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="runner-user"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. k6, ubuntu, root"
                  spellCheck={false}
                  className="h-32 text-xs font-mono"
                />
              </div>

              <div className="flex flex-col gap-5">
                <Label htmlFor="runner-auth" className="text-xs">
                  Auth type
                </Label>
                <UiSdkSelect
                  value={authMethod}
                  onValueChange={(val) => setAuthMethod(val as "password" | "key")}
                >
                  <UiSdkSelectTrigger id="runner-auth" className="h-32 text-xs">
                    <UiSdkSelectValue />
                  </UiSdkSelectTrigger>
                  <UiSdkSelectContent>
                    <UiSdkSelectItem value="password">Password</UiSdkSelectItem>
                    <UiSdkSelectItem value="key">Private key</UiSdkSelectItem>
                  </UiSdkSelectContent>
                </UiSdkSelect>
              </div>
            </div>

            {authMethod === "password" ? (
              <div className="flex flex-col gap-5">
                <Label htmlFor="runner-password" className="text-xs">
                  Password
                </Label>
                <Input
                  id="runner-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={runner ? "Leave blank to keep stored password" : "Enter password"}
                  autoComplete="new-password"
                  className="h-32 text-xs"
                />
              </div>
            ) : (
              <div className="flex flex-col gap-10">
                <div className="flex flex-col gap-5">
                  <Label htmlFor="runner-key" className="text-xs">
                    OpenSSH private key
                  </Label>
                  <Textarea
                    id="runner-key"
                    rows={4}
                    value={privateKey}
                    onChange={(e) => setPrivateKey(e.target.value)}
                    placeholder={
                      runner
                        ? "Leave blank to keep stored key"
                        : "-----BEGIN OPENSSH PRIVATE KEY-----\n..."
                    }
                    className="font-mono text-xs"
                    spellCheck={false}
                  />
                </div>
                <div className="flex flex-col gap-5">
                  <Label htmlFor="runner-passphrase" className="text-xs">
                    Key passphrase <span className="text-muted-foreground">(optional)</span>
                  </Label>
                  <Input
                    id="runner-passphrase"
                    type="password"
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder={runner ? "Leave blank to keep stored passphrase" : ""}
                    autoComplete="new-password"
                    className="h-32 text-xs"
                  />
                </div>
              </div>
            )}

            <HostKeyCard
              check={check}
              onCheck={runCheck}
              onTrust={() =>
                setCheck((prev) => (prev.status === "found" ? { ...prev, trusted: true } : prev))
              }
            />
          </FormSection>
        )}

        {/* ── Step 5: k6 executable path (with clear user notification) ── */}
        <FormSection
          title={connection === "local" ? "k6 configuration" : "k6 on the remote machine"}
          icon={<IconFolder className="size-13" />}
        >
          {/* Info callout notifying user */}
          <div className="flex items-start gap-8 rounded-lg border border-blue-500/20 bg-blue-500/8 dark:bg-blue-950/20 p-10 text-xs text-blue-700 dark:text-blue-300">
            <IconInfoCircle className="mt-0.5 size-14 shrink-0" />
            <span>
              {connection === "local"
                ? 'Specify the k6 binary command or full path on this machine. The default "k6" assumes it is on your PATH.'
                : "Tester will SSH into the remote machine and look for k6 at the path you specify. It will also upload and execute test scripts in the working directory. Make sure k6 is installed on the remote machine, or use the preflight check to install it automatically."}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-10 sm:grid-cols-2">
            <div className="flex flex-col gap-5">
              <Label htmlFor="runner-k6" className="text-xs font-medium">
                {connection === "local" ? "k6 command / path" : "k6 executable path (remote)"}
              </Label>
              <Input
                id="runner-k6"
                value={k6Path}
                onChange={(e) => setK6Path(e.target.value)}
                placeholder={connection === "local" ? "k6" : "/usr/local/bin/k6"}
                className="h-32 font-mono text-xs"
                spellCheck={false}
              />
              <div className="flex flex-wrap items-center gap-4">
                <span className="text-[11px] text-muted-foreground">Quick pick:</span>
                {["k6", "/usr/local/bin/k6", "/usr/bin/k6", "~/.local/bin/k6"].map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => {
                      setK6Path(p);
                      toast.info("k6 path set", `"${p}" will be used on the remote machine.`);
                    }}
                    className={cn(
                      "cursor-pointer rounded border px-5 py-1.5 font-mono text-[11px] transition",
                      k6Path === p
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border/60 bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>

            {connection !== "local" && (
              <div className="flex flex-col gap-5">
                <Label htmlFor="runner-work" className="text-xs font-medium">
                  Working directory (remote)
                </Label>
                <Input
                  id="runner-work"
                  value={workDir}
                  onChange={(e) => setWorkDir(e.target.value)}
                  placeholder="~/.tester-k6"
                  className="h-32 font-mono text-xs"
                  spellCheck={false}
                />
                <div className="flex flex-wrap items-center gap-4">
                  <span className="text-[11px] text-muted-foreground">Quick pick:</span>
                  {["~/.tester-k6", "/tmp/tester-k6", "/var/tmp/k6"].map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => {
                        setWorkDir(w);
                        toast.info(
                          "Working directory set",
                          `Test scripts will be uploaded to "${w}" on the remote machine.`,
                        );
                      }}
                      className={cn(
                        "cursor-pointer rounded border px-5 py-1.5 font-mono text-[11px] transition",
                        workDir === w
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border/60 bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground",
                      )}
                    >
                      {w}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </FormSection>

        {/* ── Step 6: Policy & enabled ── */}
        <FormSection title="Access & availability" icon={<IconShieldCheck className="size-13" />}>
          <div className="grid grid-cols-1 gap-10 sm:grid-cols-2 items-start">
            <div className="flex flex-col gap-5">
              <Label htmlFor="runner-policy" className="text-xs font-medium">
                Who can run tests
              </Label>
              <UiSdkSelect value={policy} onValueChange={(val) => setRunPolicy(val as RunPolicy)}>
                <UiSdkSelectTrigger id="runner-policy" className="h-32 text-xs">
                  <UiSdkSelectValue />
                </UiSdkSelectTrigger>
                <UiSdkSelectContent>
                  {policies.map((p) => (
                    <UiSdkSelectItem key={p} value={p}>
                      {p === "managers"
                        ? "Owners and admins only"
                        : p === "team"
                          ? "All team members"
                          : "Anyone who can see it"}
                    </UiSdkSelectItem>
                  ))}
                </UiSdkSelectContent>
              </UiSdkSelect>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-border/70 bg-muted/30 px-12 py-10">
              <div className="flex flex-col gap-1">
                <span className="text-xs font-medium text-foreground">Enable runner</span>
                <span className="text-[11px] text-muted-foreground">
                  Available for scheduled and manual runs
                </span>
              </div>
              <Switch checked={enabled} onCheckedChange={setEnabled} aria-label="Runner enabled" />
            </div>
          </div>
        </FormSection>

        {error && (
          <div className="rounded-lg border border-destructive/20 bg-destructive/10 p-10 text-xs text-destructive">
            {error}
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="flex items-center justify-between gap-8 border-t border-border/70 bg-card px-14 py-10 shrink-0">
        <Button variant="outline" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          size="sm"
          disabled={busy || !canSave}
          onClick={submit}
          title={
            !canSave
              ? connection === "tunnel"
                ? "Select a tunnel target first."
                : "Enter a runner name."
              : undefined
          }
        >
          {busy ? (
            <IconLoader2 className="mr-4 size-13 animate-spin" />
          ) : (
            <IconCheck className="mr-4 size-13" />
          )}
          {busy ? "Saving…" : runner ? "Save changes" : "Create runner"}
        </Button>
      </div>
    </div>
  );
}

// ─── Form Section ─────────────────────────────────────────────────────────────

function FormSection({
  title,
  icon,
  children,
}: {
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-10">
      <div className="flex items-center gap-6">
        <span className="flex size-20 items-center justify-center rounded-md bg-primary/10 text-primary">
          {icon}
        </span>
        <span className="text-xs font-semibold text-foreground">{title}</span>
        <div className="h-px flex-1 bg-border/50" />
      </div>
      <div className="flex flex-col gap-10 pl-0">{children}</div>
    </div>
  );
}

// ─── Host Key Card ─────────────────────────────────────────────────────────────

function HostKeyCard({
  check,
  onCheck,
  onTrust,
}: {
  check: HostCheck;
  onCheck: () => void;
  onTrust: () => void;
}) {
  return (
    <div className="flex flex-col gap-8 rounded-lg border border-border/70 bg-muted/30 p-12">
      <div className="flex items-center justify-between gap-8">
        <div>
          <span className="flex items-center gap-6 text-xs font-semibold text-foreground">
            <IconShieldCheck className="size-13 text-primary" /> Host key fingerprint
          </span>
          <p className="mt-1 text-[11px] text-muted-foreground">
            Pin the host key to prevent man-in-the-middle attacks.
          </p>
        </div>
        <Button
          variant="outline"
          size="xs"
          disabled={check.status === "checking"}
          onClick={onCheck}
          className="shrink-0"
        >
          {check.status === "checking" && <IconLoader2 className="mr-4 size-12 animate-spin" />}
          {check.status === "found" ? "Verify again" : "Verify host"}
        </Button>
      </div>

      {check.status === "error" && (
        <p className="rounded-md border border-destructive/20 bg-destructive/10 p-8 text-xs text-destructive">
          {check.message}
        </p>
      )}

      {check.status === "found" && (
        <div className="flex flex-col gap-6">
          <code className="select-all break-all rounded-md border border-border/80 bg-background p-8 font-mono text-[11px] text-foreground">
            {check.fingerprint}
          </code>
          {check.matches && (
            <p className="flex items-center gap-6 text-xs font-medium text-emerald-600 dark:text-emerald-400">
              <IconCheck className="size-13" /> Matches the stored key for this runner.
            </p>
          )}
          {check.trusted && !check.matches && (
            <p className="flex items-center gap-6 text-xs font-medium text-emerald-600 dark:text-emerald-400">
              <IconCheck className="size-13" /> Trusted for this session.
            </p>
          )}
          {!check.trusted && (
            <Button size="xs" onClick={onTrust} className="self-start">
              <IconCheck className="mr-4 size-12" /> Trust this fingerprint
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
