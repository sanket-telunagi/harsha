import { Plus, RefreshCw, Route } from "lucide-react";
import { useEffect, useState } from "react";
import { InlineCode, Notice } from "ui";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  type BastionHopConfig,
  type ConnectionCheckResponse,
  errorText,
  formatDate,
  type HopInput,
  type HopView,
  type ManagedTarget,
  type Tunnel,
  type TunnelsResponse,
  tunnelsApi,
} from "./api";
import {
  Action,
  Badge,
  Checkbox,
  DialogShell,
  EmptyState,
  ErrorLine,
  StateBadge,
} from "./controls";
import { AccessDialog, CredentialsDialog, TargetEditor, TargetRowSummary } from "./target-editor";
import { CredentialFields, HopCheckRow, TunnelWizard } from "./tunnel-wizard";

function ReplaceCredentialDialog({
  tunnel,
  hop,
  onClose,
  onSaved,
}: {
  tunnel: Tunnel;
  hop: HopView;
  onClose: () => void;
  onSaved: (tunnel: Tunnel) => void;
}) {
  const [value, setValue] = useState<HopInput>({
    host: hop.host,
    port: hop.port,
    username: hop.username,
    authMethod: hop.authMethod,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await tunnelsApi.replaceHopCredential(tunnel.id, hop.position, {
        authMethod: value.authMethod,
        privateKey: value.privateKey || null,
        passphrase: value.passphrase || null,
        certificate: value.certificate || null,
        password: value.password || null,
      });
      onSaved(response.tunnel);
    } catch (err) {
      setError(errorText(err, "Could not replace the credential."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <DialogShell
      isOpen
      onOpenChange={(open) => !open && onClose()}
      title={`Replace hop ${hop.position} credential`}
      description={`${hop.username}@${hop.host}:${hop.port}. Open connections close and reconnect with the new credential.`}
    >
      <form
        className="flex flex-col gap-12"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <CredentialFields hop={value} onChange={(patch) => setValue({ ...value, ...patch })} />
        <ErrorLine>{error}</ErrorLine>
        <div className="flex justify-end gap-8">
          <Action tone="ghost" onPress={onClose}>
            Cancel
          </Action>
          <Action tone="primary" type="submit" disabled={busy}>
            Replace
          </Action>
        </div>
      </form>
    </DialogShell>
  );
}

function BastionConfigDialog({ tunnel, onClose }: { tunnel: Tunnel; onClose: () => void }) {
  const [hops, setHops] = useState<BastionHopConfig[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    tunnelsApi
      .bastionConfig(tunnel.id)
      .then((response) => setHops(response.hops))
      .catch((err: unknown) => setError(errorText(err)));
  }, [tunnel.id]);

  return (
    <DialogShell
      isOpen
      onOpenChange={(open) => !open && onClose()}
      title="Bastion setup"
      width="max-w-720"
      description="Install these lines in each bastion account's authorized_keys. They allow port forwarding to the next hop or the listed targets only, with no shell."
    >
      <div className="flex flex-col gap-12">
        <ErrorLine>{error}</ErrorLine>
        {(hops ?? []).map((hop) => (
          <div
            key={hop.position}
            className="flex flex-col gap-6 rounded-control border border-line p-10"
          >
            <p className="text-label text-primary">
              Hop {hop.position} · {hop.host}
            </p>
            <p className="text-caption text-secondary">
              Allowed destinations:{" "}
              {hop.permitOpen.length
                ? hop.permitOpen.map((p) => <InlineCode key={p}>{p}</InlineCode>)
                : "none yet"}
            </p>
            {hop.authorizedKeysLine && (
              <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-control bg-subtle p-8 font-mono text-caption text-primary">
                {hop.authorizedKeysLine}
              </pre>
            )}
            {hop.note && <p className="text-caption text-secondary">{hop.note}</p>}
          </div>
        ))}
        <div className="flex justify-end">
          <Action tone="ghost" onPress={onClose}>
            Done
          </Action>
        </div>
      </div>
    </DialogShell>
  );
}

type TargetDialog =
  | { kind: "edit"; target: ManagedTarget | null }
  | { kind: "credentials"; target: ManagedTarget }
  | { kind: "access"; target: ManagedTarget };

function TunnelDetail({
  tunnel,
  data,
  onChanged,
  onDeleted,
}: {
  tunnel: Tunnel;
  data: TunnelsResponse;
  onChanged: () => void;
  onDeleted: () => void;
}) {
  const isAdmin = data.canCreatePlatform;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [check, setCheck] = useState<ConnectionCheckResponse | null>(null);
  const [replacing, setReplacing] = useState<HopView | null>(null);
  const [showConfig, setShowConfig] = useState(false);
  const [dialog, setDialog] = useState<TargetDialog | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [targetToDelete, setTargetToDelete] = useState<ManagedTarget | null>(null);

  const run = async (task: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await task();
      onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const recheck = () =>
    run(async () => {
      setCheck(await tunnelsApi.checkStored(tunnel.id));
    });

  const status = tunnel.status;

  return (
    <div className="flex flex-col gap-16">
      <div className="flex flex-wrap items-start justify-between gap-12">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-8">
            <h2 className="text-label-strong text-primary">{tunnel.name}</h2>
            <StateBadge state={status.state} />
            <Badge>{tunnel.ownerTeamName ? `Team · ${tunnel.ownerTeamName}` : "Platform"}</Badge>
          </div>
          {tunnel.description && (
            <p className="mt-2 text-caption text-secondary">{tunnel.description}</p>
          )}
          <p className="mt-4 text-caption text-secondary">
            {status.connections} SSH {status.connections === 1 ? "connection" : "connections"} ·{" "}
            {status.channels} open channels · {status.leases} active leases
            {status.connectedAt
              ? ` · connected ${new Date(status.connectedAt).toLocaleString()}`
              : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-8">
          {status.state === "failed" && (
            <Action
              small
              tone="primary"
              disabled={busy}
              onPress={() => void run(() => tunnelsApi.retry(tunnel.id))}
            >
              <RefreshCw aria-hidden="true" className="size-14" /> Retry
            </Action>
          )}
          <Action small disabled={busy} onPress={() => void recheck()}>
            Check hops
          </Action>
          <Action small onPress={() => setShowConfig(true)}>
            Bastion setup
          </Action>
        </div>
      </div>

      {status.lastErrorMessage && (
        <Notice title={status.state === "failed" ? "Needs attention" : "Last error"}>
          {status.lastErrorMessage}
          {status.state === "failed" &&
            " Tester stopped retrying because the bastion rejected the credential or host key. Fix it, then retry."}
        </Notice>
      )}

      <div className="flex flex-wrap gap-16">
        <Checkbox
          checked={tunnel.enabled}
          disabled={busy}
          onChange={(enabled) => void run(() => tunnelsApi.update(tunnel.id, { enabled }))}
        >
          Enabled
        </Checkbox>
        <Checkbox
          checked={tunnel.keepWarm}
          disabled={busy}
          onChange={(keepWarm) => void run(() => tunnelsApi.update(tunnel.id, { keepWarm }))}
        >
          Keep warm
        </Checkbox>
      </div>

      <section className="flex flex-col gap-8">
        <h3 className="text-label-strong text-primary">Hops</h3>
        <ol className="flex flex-col gap-6">
          {tunnel.hops.map((hop) => (
            <li
              key={hop.position}
              className="flex flex-wrap items-center justify-between gap-10 rounded-control border border-line px-10 py-8"
            >
              <span className="min-w-0">
                <span className="block font-mono text-caption text-primary">
                  {hop.position}. {hop.username}@{hop.host}:{hop.port}
                </span>
                <span className="block break-all text-caption text-secondary">
                  {hop.authMethod} · host key {hop.hostKeyFingerprint ?? "not set"} · credential
                  rotated {formatDate(hop.rotatedAt)}
                </span>
              </span>
              <Action small tone="ghost" onPress={() => setReplacing(hop)}>
                Replace credential
              </Action>
            </li>
          ))}
        </ol>
        {check && (
          <ul className="flex flex-col gap-6">
            {check.hops.map((hopCheck) => (
              <HopCheckRow
                key={hopCheck.position}
                check={hopCheck}
                onTrust={(hostKey) =>
                  void run(async () => {
                    await tunnelsApi.approveHostKey(tunnel.id, hopCheck.position, {
                      hostKey,
                      hostKeyPolicy: "pinned",
                    });
                    setCheck(await tunnelsApi.checkStored(tunnel.id));
                  })
                }
              />
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-8">
        <div className="flex items-center justify-between">
          <h3 className="text-label-strong text-primary">Targets</h3>
          <Action small tone="primary" onPress={() => setDialog({ kind: "edit", target: null })}>
            <Plus aria-hidden="true" className="size-14" /> Add target
          </Action>
        </div>
        {tunnel.targets.length === 0 && (
          <EmptyState title="No targets">
            Add the databases or services behind the last hop that people may reach.
          </EmptyState>
        )}
        <ul className="flex flex-col gap-6">
          {tunnel.targets.map((target) => (
            <li
              key={target.id}
              className="flex flex-wrap items-start justify-between gap-10 rounded-control border border-line px-10 py-10"
            >
              <TargetRowSummary target={target} />
              <span className="flex flex-wrap gap-6">
                <Action small tone="ghost" onPress={() => setDialog({ kind: "access", target })}>
                  Access
                </Action>
                {(target.protocol === "postgres" || target.protocol === "mysql") && (
                  <Action
                    small
                    tone="ghost"
                    onPress={() => setDialog({ kind: "credentials", target })}
                  >
                    Accounts
                  </Action>
                )}
                <Action small tone="ghost" onPress={() => setDialog({ kind: "edit", target })}>
                  Edit
                </Action>
                <Action
                  small
                  tone="ghost"
                  disabled={busy}
                  onPress={() => setTargetToDelete(target)}
                >
                  Delete
                </Action>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <ErrorLine>{error}</ErrorLine>

      <div className="flex justify-end border-t border-line pt-12">
        {confirmDelete ? (
          <span className="flex items-center gap-8">
            <span className="text-caption text-secondary">
              Delete the tunnel, its secrets, targets and grants?
            </span>
            <Action small tone="ghost" onPress={() => setConfirmDelete(false)}>
              Keep
            </Action>
            <Action
              small
              tone="danger"
              disabled={busy}
              onPress={() =>
                void run(async () => {
                  await tunnelsApi.remove(tunnel.id);
                  onDeleted();
                })
              }
            >
              Delete tunnel
            </Action>
          </span>
        ) : (
          <Action small tone="danger" onPress={() => setConfirmDelete(true)}>
            Delete tunnel…
          </Action>
        )}
      </div>

      <ConfirmDialog
        open={targetToDelete !== null}
        onOpenChange={(open) => {
          if (!open) setTargetToDelete(null);
        }}
        title={targetToDelete ? `Delete ${targetToDelete.name}?` : "Delete target?"}
        description="Its grants and shares will be removed."
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          if (targetToDelete) void run(() => tunnelsApi.removeTarget(targetToDelete.id));
        }}
      />

      {replacing && (
        <ReplaceCredentialDialog
          tunnel={tunnel}
          hop={replacing}
          onClose={() => setReplacing(null)}
          onSaved={() => {
            setReplacing(null);
            onChanged();
          }}
        />
      )}
      {showConfig && <BastionConfigDialog tunnel={tunnel} onClose={() => setShowConfig(false)} />}
      {dialog?.kind === "edit" && (
        <TargetEditor
          tunnel={tunnel}
          target={dialog.target}
          isAdmin={isAdmin}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            onChanged();
          }}
        />
      )}
      {dialog?.kind === "credentials" && (
        <CredentialsDialog
          target={tunnel.targets.find((t) => t.id === dialog.target.id) ?? dialog.target}
          onClose={() => setDialog(null)}
          onSaved={onChanged}
        />
      )}
      {dialog?.kind === "access" && (
        <AccessDialog
          tunnel={tunnel}
          target={tunnel.targets.find((t) => t.id === dialog.target.id) ?? dialog.target}
          teams={data.teams}
          onClose={() => setDialog(null)}
          onChanged={onChanged}
        />
      )}
    </div>
  );
}

export function ManagePanel({
  data,
  onChanged,
  selectedTunnelId,
}: {
  data: TunnelsResponse;
  onChanged: () => void;
  selectedTunnelId?: string | null;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(
    selectedTunnelId ?? data.tunnels[0]?.id ?? null,
  );

  useEffect(() => {
    if (selectedTunnelId) {
      setSelectedId(selectedTunnelId);
    }
  }, [selectedTunnelId]);

  const [creating, setCreating] = useState(false);
  const selected = data.tunnels.find((tunnel) => tunnel.id === selectedId) ?? data.tunnels[0];

  return (
    <div className="flex flex-col gap-16">
      <div className="flex flex-wrap items-center justify-between gap-10">
        <p className="text-caption text-secondary">
          {data.canCreatePlatform
            ? "You manage every tunnel as a platform administrator."
            : "You manage tunnels owned by teams you own."}
        </p>
        <Action tone="primary" onPress={() => setCreating(true)}>
          <Plus aria-hidden="true" className="size-14" /> New tunnel
        </Action>
      </div>

      {data.tunnels.length === 0 ? (
        <EmptyState title="No tunnels yet">
          Create a tunnel to reach databases and services in another network through SSH bastions.
        </EmptyState>
      ) : (
        <div className="grid grid-cols-1 gap-16 lg:grid-cols-[240px_1fr]">
          <ul className="flex flex-col gap-4">
            {data.tunnels.map((tunnel) => (
              <li key={tunnel.id}>
                <button
                  type="button"
                  onClick={() => setSelectedId(tunnel.id)}
                  className={`flex w-full items-center gap-8 rounded-control px-10 py-8 text-left outline-none transition-colors focus-visible:outline-2 focus-visible:outline-line-focus ${
                    selected?.id === tunnel.id ? "bg-subtle" : "hover:bg-subtle/60"
                  }`}
                >
                  <Route aria-hidden="true" className="size-16 shrink-0 text-secondary" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-label text-primary">{tunnel.name}</span>
                    <span className="block truncate text-caption text-secondary">
                      {tunnel.ownerTeamName ?? "Platform"} · {tunnel.hops.length}{" "}
                      {tunnel.hops.length === 1 ? "hop" : "hops"}
                    </span>
                  </span>
                  <StateBadge state={tunnel.status.state} />
                </button>
              </li>
            ))}
          </ul>
          {selected && (
            <div className="rounded-control border border-line p-14">
              <TunnelDetail
                key={selected.id}
                tunnel={selected}
                data={data}
                onChanged={onChanged}
                onDeleted={() => {
                  setSelectedId(null);
                  onChanged();
                }}
              />
            </div>
          )}
        </div>
      )}

      {creating && (
        <TunnelWizard
          teams={data.teams}
          ownedTeamIds={data.ownedTeamIds}
          canCreatePlatform={data.canCreatePlatform}
          onClose={() => setCreating(false)}
          onCreated={(tunnel) => {
            setCreating(false);
            setSelectedId(tunnel.id);
            onChanged();
          }}
        />
      )}
    </div>
  );
}
