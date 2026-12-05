import { useEffect, useState } from "react";
import {
  type AccessLevel,
  type AutoAccess,
  DEFAULT_PORT,
  errorText,
  formatDate,
  type ManagedTarget,
  PROTOCOL_LABEL,
  type RequestPolicy,
  type TargetAccessResponse,
  type TargetInput,
  type TargetProtocol,
  type TeamOption,
  type TlsMode,
  type Tunnel,
  tunnelsApi,
} from "./api";
import {
  ACCESS_OPTIONS,
  AccessBadge,
  Action,
  accessOptions,
  Badge,
  Checkbox,
  DialogShell,
  ErrorLine,
  Field,
  Select,
  TextInput,
} from "./controls";

const PROTOCOL_OPTIONS = (Object.keys(PROTOCOL_LABEL) as TargetProtocol[]).map((value) => ({
  value,
  label: PROTOCOL_LABEL[value],
}));

const TLS_OPTIONS: { value: TlsMode; label: string }[] = [
  { value: "disable", label: "Off" },
  { value: "prefer", label: "Prefer" },
  { value: "require", label: "Require" },
  { value: "verify_full", label: "Require and verify" },
];

function isDatabase(protocol: TargetProtocol) {
  return protocol === "postgres" || protocol === "mysql";
}

function blankTarget(
  teamTunnel: boolean,
  defaultProtocol?: TargetProtocol,
  defaultPort?: number,
): TargetInput {
  const protocol = defaultProtocol ?? "postgres";
  return {
    name: "",
    description: "",
    environment: "",
    protocol,
    targetHost: "",
    targetPort: defaultPort ?? DEFAULT_PORT[protocol] ?? 22,
    databaseName: null,
    tlsMode: "prefer",
    tlsServerName: null,
    requestPolicy: teamTunnel ? "team" : "everyone",
    autoAccess: protocol === "tcp" ? "write" : "none",
    allowBastionLoopback: false,
    maxConnections: 16,
    enabled: true,
  };
}

export function TargetEditor({
  tunnel,
  target,
  isAdmin,
  defaultProtocol,
  defaultPort,
  onClose,
  onSaved,
}: {
  tunnel: Tunnel;
  target: ManagedTarget | null;
  isAdmin: boolean;
  defaultProtocol?: TargetProtocol;
  defaultPort?: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const teamTunnel = tunnel.ownerTeamId !== null;
  const [form, setForm] = useState<TargetInput>(() =>
    target
      ? {
          name: target.name,
          description: target.description,
          environment: target.environment,
          protocol: target.protocol,
          targetHost: target.targetHost,
          targetPort: target.targetPort,
          databaseName: target.databaseName,
          tlsMode: target.tlsMode,
          tlsServerName: target.tlsServerName,
          requestPolicy: target.requestPolicy,
          autoAccess: target.autoAccess,
          allowBastionLoopback: target.allowBastionLoopback,
          maxConnections: target.maxConnections,
          enabled: target.enabled,
        }
      : blankTarget(teamTunnel, defaultProtocol, defaultPort),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<TargetInput>) => setForm((current) => ({ ...current, ...patch }));

  const requestOptions: { value: RequestPolicy; label: string }[] = [
    { value: "none", label: "Nobody — grants only" },
    ...(teamTunnel
      ? [{ value: "team" as const, label: `Members of ${tunnel.ownerTeamName}` }]
      : []),
    { value: "everyone", label: "Any signed-in user" },
  ];

  const save = async () => {
    setSaving(true);
    setError(null);
    const body = {
      ...form,
      databaseName: form.databaseName?.trim() || null,
      tlsServerName: form.tlsServerName?.trim() || null,
    };
    try {
      if (target) {
        const { protocol: _protocol, ...rest } = body;
        await tunnelsApi.updateTarget(target.id, rest);
      } else {
        await tunnelsApi.createTarget(tunnel.id, body);
      }
      onSaved();
    } catch (err) {
      setError(errorText(err, "Could not save the target."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <DialogShell
      isOpen
      onOpenChange={(open) => !open && onClose()}
      title={target ? `Edit ${target.name}` : "Add target"}
      width="max-w-600"
      description="The last hop opens a connection to this host and port. Only targets listed here can be reached."
    >
      <form
        className="flex flex-col gap-14"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="grid grid-cols-1 gap-12 sm:grid-cols-2">
          <Field label="Name">
            <TextInput
              value={form.name}
              onChange={(name) => set({ name })}
              maxLength={80}
              required
            />
          </Field>
          <Field label="Environment" hint="e.g. prod, staging">
            <TextInput
              value={form.environment}
              onChange={(environment) => set({ environment })}
              maxLength={40}
            />
          </Field>
        </div>
        <Field label="Description">
          <TextInput
            value={form.description}
            onChange={(description) => set({ description })}
            maxLength={200}
          />
        </Field>
        <div className="grid grid-cols-1 gap-12 sm:grid-cols-[160px_1fr_96px]">
          <Field label="Protocol">
            <Select
              value={form.protocol}
              disabled={target !== null}
              onChange={(protocol) => set({ protocol, targetPort: DEFAULT_PORT[protocol] })}
              options={PROTOCOL_OPTIONS}
            />
          </Field>
          <Field label="Host (as seen from the last hop)">
            <TextInput
              value={form.targetHost}
              onChange={(targetHost) => set({ targetHost })}
              placeholder="db.internal"
              required
            />
          </Field>
          <Field label="Port">
            <TextInput
              type="number"
              min={1}
              max={65535}
              value={form.targetPort}
              onChange={(port) => set({ targetPort: Number(port) })}
            />
          </Field>
        </div>
        {isDatabase(form.protocol) && (
          <Field label="Database">
            <TextInput
              value={form.databaseName ?? ""}
              onChange={(databaseName) => set({ databaseName })}
              maxLength={128}
            />
          </Field>
        )}
        {(isDatabase(form.protocol) || form.protocol === "https") && (
          <div className="grid grid-cols-1 gap-12 sm:grid-cols-2">
            <Field label="TLS">
              <Select
                value={form.tlsMode}
                onChange={(tlsMode) => set({ tlsMode })}
                options={TLS_OPTIONS}
              />
            </Field>
            <Field label="TLS server name" hint="When the certificate name differs from the host.">
              <TextInput
                value={form.tlsServerName ?? ""}
                onChange={(tlsServerName) => set({ tlsServerName })}
              />
            </Field>
          </div>
        )}
        <div className="grid grid-cols-1 gap-12 sm:grid-cols-2">
          <Field label="Who can request access">
            <Select
              value={form.requestPolicy}
              onChange={(requestPolicy) => set({ requestPolicy })}
              options={requestOptions}
            />
          </Field>
          {teamTunnel && (
            <Field label={`Automatic access for ${tunnel.ownerTeamName}`}>
              <Select<AutoAccess>
                value={form.autoAccess}
                onChange={(autoAccess) => set({ autoAccess })}
                options={[{ value: "none", label: "None — request first" }, ...ACCESS_OPTIONS]}
              />
            </Field>
          )}
        </div>
        <Field label="Max connections" hint="Concurrent connections across all users (1–256).">
          <TextInput
            type="number"
            min={1}
            max={256}
            value={form.maxConnections}
            onChange={(value) => set({ maxConnections: Number(value) })}
          />
        </Field>
        {isAdmin && (
          <Checkbox
            checked={form.allowBastionLoopback}
            onChange={(allowBastionLoopback) => set({ allowBastionLoopback })}
          >
            Allow a loopback address{" "}
            <span className="text-caption text-secondary">
              — for services listening on the last bastion itself (127.0.0.1).
            </span>
          </Checkbox>
        )}
        <Checkbox checked={form.enabled} onChange={(enabled) => set({ enabled })}>
          Enabled
        </Checkbox>
        <ErrorLine>{error}</ErrorLine>
        <div className="flex justify-end gap-8">
          <Action tone="ghost" onPress={onClose}>
            Cancel
          </Action>
          <Action tone="primary" type="submit" disabled={saving || !form.name.trim()}>
            {saving ? "Saving…" : target ? "Save" : "Add target"}
          </Action>
        </div>
      </form>
    </DialogShell>
  );
}

export function CredentialsDialog({
  target,
  onClose,
  onSaved,
}: {
  target: ManagedTarget;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [access, setAccess] = useState<AccessLevel>("read");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (task: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await task();
      setUsername("");
      setPassword("");
      onSaved();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <DialogShell
      isOpen
      onOpenChange={(open) => !open && onClose()}
      title={`Database accounts for ${target.name}`}
      description="Read access signs in with the read account, which should be read-only in the database itself. Write access uses the write account."
    >
      <div className="flex flex-col gap-14">
        <ul className="flex flex-col gap-8">
          {(["read", "write"] as AccessLevel[]).map((level) => {
            const credential = target.credentials.find((item) => item.access === level);
            return (
              <li
                key={level}
                className="flex items-center justify-between gap-10 rounded-control border border-line px-10 py-8"
              >
                <span className="flex items-center gap-8">
                  <AccessBadge access={level} />
                  <span className="text-body text-primary">
                    {credential ? credential.username : "Not configured"}
                  </span>
                  {credential && (
                    <span className="text-caption text-secondary">
                      rotated {formatDate(credential.rotatedAt)}
                    </span>
                  )}
                </span>
                {credential && (
                  <Action
                    small
                    tone="ghost"
                    disabled={busy}
                    onPress={() => void run(() => tunnelsApi.removeCredential(target.id, level))}
                  >
                    Remove
                  </Action>
                )}
              </li>
            );
          })}
        </ul>
        <form
          className="flex flex-col gap-12"
          onSubmit={(event) => {
            event.preventDefault();
            void run(() => tunnelsApi.setCredential(target.id, access, { username, password }));
          }}
        >
          <div className="grid grid-cols-1 gap-12 sm:grid-cols-[120px_1fr_1fr]">
            <Field label="Level">
              <Select value={access} onChange={setAccess} options={ACCESS_OPTIONS} />
            </Field>
            <Field label="Username">
              <TextInput value={username} onChange={setUsername} required autoComplete="off" />
            </Field>
            <Field label="Password">
              <TextInput
                type="password"
                value={password}
                onChange={setPassword}
                required
                autoComplete="new-password"
              />
            </Field>
          </div>
          <ErrorLine>{error}</ErrorLine>
          <div className="flex justify-end gap-8">
            <Action tone="ghost" onPress={onClose}>
              Done
            </Action>
            <Action tone="primary" type="submit" disabled={busy || !username || !password}>
              Save account
            </Action>
          </div>
        </form>
      </div>
    </DialogShell>
  );
}

export function AccessDialog({
  tunnel,
  target,
  teams,
  onClose,
  onChanged,
}: {
  tunnel: Tunnel;
  target: ManagedTarget;
  teams: TeamOption[];
  onClose: () => void;
  onChanged: () => void;
}) {
  const [data, setData] = useState<TargetAccessResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const levels = target.availableAccess;
  const shareTeams = teams.filter(
    (team) => team.id !== tunnel.ownerTeamId && !data?.shares.some((s) => s.teamId === team.id),
  );
  const [shareTeam, setShareTeam] = useState("");
  const [shareAccess, setShareAccess] = useState<AccessLevel>(
    levels.includes("read") ? "read" : (levels[0] ?? "read"),
  );
  const [shareDays, setShareDays] = useState("");
  const [email, setEmail] = useState("");
  const [grantAccess, setGrantAccess] = useState<AccessLevel>(
    levels.includes("read") ? "read" : (levels[0] ?? "read"),
  );
  const [grantDays, setGrantDays] = useState("30");

  useEffect(() => {
    tunnelsApi
      .targetAccess(target.id)
      .then(setData)
      .catch((err: unknown) => setError(errorText(err)));
  }, [target.id]);

  const run = async (task: () => Promise<TargetAccessResponse>) => {
    setBusy(true);
    setError(null);
    try {
      setData(await task());
      onChanged();
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const chosenTeam = shareTeam || shareTeams[0]?.id || "";

  return (
    <DialogShell
      isOpen
      onOpenChange={(open) => !open && onClose()}
      title={`Access to ${target.name}`}
      width="max-w-640"
      description="Team shares apply while someone works in that team. Personal grants follow the person in any team, or with no team."
    >
      <div className="flex flex-col gap-20">
        {levels.length === 0 && (
          <p className="text-caption text-error">
            Add a database account before granting access to this target.
          </p>
        )}

        <section className="flex flex-col gap-10">
          <h3 className="text-label-strong text-primary">People</h3>
          <ul className="flex flex-col gap-6">
            {(data?.grants ?? []).map((grant) => (
              <li
                key={grant.userId}
                className="flex items-center justify-between gap-10 rounded-control border border-line px-10 py-8"
              >
                <span className="min-w-0">
                  <span className="block truncate text-body text-primary">
                    {grant.userName}{" "}
                    <span className="text-caption text-secondary">{grant.userEmail}</span>
                  </span>
                  <span className="text-caption text-secondary">
                    {grant.source === "request" ? "Approved request" : "Granted directly"} by{" "}
                    {grant.grantedByName} · until {formatDate(grant.expiresAt)}
                  </span>
                </span>
                <span className="flex items-center gap-6">
                  <AccessBadge access={grant.access} />
                  <Action
                    small
                    tone="ghost"
                    disabled={busy}
                    onPress={() => void run(() => tunnelsApi.revoke(target.id, grant.userId))}
                  >
                    Revoke
                  </Action>
                </span>
              </li>
            ))}
            {data && data.grants.length === 0 && (
              <li className="text-caption text-secondary">No personal grants.</li>
            )}
          </ul>
          {levels.length > 0 && (
            <form
              className="grid grid-cols-1 gap-10 sm:grid-cols-[1fr_110px_90px_auto] sm:items-end"
              onSubmit={(event) => {
                event.preventDefault();
                void run(() =>
                  tunnelsApi.grant(target.id, {
                    email: email.trim(),
                    access: grantAccess,
                    ...(grantDays ? { durationDays: Number(grantDays) } : {}),
                  }),
                ).then((ok) => ok && setEmail(""));
              }}
            >
              <Field label="Email">
                <TextInput type="email" value={email} onChange={setEmail} required />
              </Field>
              <Field label="Access">
                <Select
                  value={grantAccess}
                  onChange={setGrantAccess}
                  options={accessOptions(levels)}
                />
              </Field>
              <Field label="Days">
                <TextInput
                  type="number"
                  min={1}
                  max={90}
                  value={grantDays}
                  onChange={setGrantDays}
                />
              </Field>
              <Action type="submit" tone="primary" disabled={busy || !email.trim()}>
                Grant
              </Action>
            </form>
          )}
        </section>

        <section className="flex flex-col gap-10">
          <h3 className="text-label-strong text-primary">Teams</h3>
          {tunnel.ownerTeamId && (
            <p className="text-caption text-secondary">
              {tunnel.ownerTeamName} gets {target.autoAccess === "none" ? "no" : target.autoAccess}{" "}
              automatic access (set on the target).
            </p>
          )}
          <ul className="flex flex-col gap-6">
            {(data?.shares ?? []).map((share) => (
              <li
                key={share.teamId}
                className="flex items-center justify-between gap-10 rounded-control border border-line px-10 py-8"
              >
                <span>
                  <span className="block text-body text-primary">{share.teamName}</span>
                  <span className="text-caption text-secondary">
                    Shared by {share.grantedByName} · {formatDate(share.expiresAt)}
                  </span>
                </span>
                <span className="flex items-center gap-6">
                  <AccessBadge access={share.access} />
                  <Action
                    small
                    tone="ghost"
                    disabled={busy}
                    onPress={() => void run(() => tunnelsApi.unshare(target.id, share.teamId))}
                  >
                    Remove
                  </Action>
                </span>
              </li>
            ))}
            {data && data.shares.length === 0 && (
              <li className="text-caption text-secondary">Not shared with other teams.</li>
            )}
          </ul>
          {levels.length > 0 && shareTeams.length > 0 && (
            <form
              className="grid grid-cols-1 gap-10 sm:grid-cols-[1fr_110px_90px_auto] sm:items-end"
              onSubmit={(event) => {
                event.preventDefault();
                void run(() =>
                  tunnelsApi.share(target.id, chosenTeam, {
                    access: shareAccess,
                    ...(shareDays ? { expiresInDays: Number(shareDays) } : {}),
                  }),
                );
              }}
            >
              <Field label="Team">
                <Select
                  value={chosenTeam}
                  onChange={setShareTeam}
                  options={shareTeams.map((team) => ({ value: team.id, label: team.name }))}
                />
              </Field>
              <Field label="Access">
                <Select
                  value={shareAccess}
                  onChange={setShareAccess}
                  options={accessOptions(levels)}
                />
              </Field>
              <Field label="Days">
                <TextInput
                  type="number"
                  min={1}
                  max={365}
                  value={shareDays}
                  onChange={setShareDays}
                  placeholder="∞"
                />
              </Field>
              <Action type="submit" tone="primary" disabled={busy || !chosenTeam}>
                Share
              </Action>
            </form>
          )}
        </section>
        <ErrorLine>{error}</ErrorLine>
        <div className="flex justify-end">
          <Action tone="ghost" onPress={onClose}>
            Done
          </Action>
        </div>
      </div>
    </DialogShell>
  );
}

export function TargetRowSummary({ target }: { target: ManagedTarget }) {
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-6">
        <span className="text-label-strong text-primary">{target.name}</span>
        {target.environment && <Badge>{target.environment}</Badge>}
        <Badge>{PROTOCOL_LABEL[target.protocol]}</Badge>
        {!target.enabled && <Badge tone="bad">disabled</Badge>}
        {target.pendingRequests > 0 && <Badge tone="warn">{target.pendingRequests} pending</Badge>}
      </div>
      <p className="mt-2 truncate font-mono text-caption text-secondary">
        {target.targetHost}:{target.targetPort}
        {target.databaseName ? ` / ${target.databaseName}` : ""}
      </p>
      <p className="mt-2 text-caption text-secondary">
        Access:{" "}
        {target.availableAccess.length ? target.availableAccess.join(", ") : "none configured"}
        {" · "}
        {target.grantCount} {target.grantCount === 1 ? "person" : "people"}, {target.shareCount}{" "}
        {target.shareCount === 1 ? "team" : "teams"}
      </p>
    </div>
  );
}
