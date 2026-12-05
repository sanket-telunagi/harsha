import { useForm } from "@tanstack/react-form";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  CircleAlert,
  CircleDashed,
  KeyRound,
  Layers,
  Link as LinkIcon,
  Plus,
  RefreshCw,
  Server,
  Shield,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { InlineCode } from "ui";
import * as z from "zod";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import {
  type AuthMethod,
  type ConnectionCheckResponse,
  DEFAULT_PORT,
  errorText,
  type HopCheck,
  type HopInput,
  PROTOCOL_LABEL,
  type TargetProtocol,
  type TeamOption,
  type Tunnel,
  tunnelsApi,
} from "./api";
import { DialogShell } from "./controls";
import { HopChainView } from "./hop-chain-view";
import { parseTargetEndpoint } from "./url-parser";

export const CONNECTION_OPTIONS = [
  { label: "1 Connection", value: "1" },
  { label: "2 Connections", value: "2" },
  { label: "3 Connections", value: "3" },
  { label: "4 Connections", value: "4" },
];

export const AUTH_OPTIONS: { value: AuthMethod; label: string }[] = [
  { value: "key", label: "Private key" },
  { value: "certificate", label: "Key + OpenSSH certificate" },
  { value: "password", label: "Password" },
];

const PROTOCOL_OPTIONS = (Object.keys(PROTOCOL_LABEL) as TargetProtocol[]).map((value) => ({
  value,
  label: PROTOCOL_LABEL[value],
}));

export function emptyHop(): HopInput {
  return { host: "", port: 22, username: "", authMethod: "key", hostKeyPolicy: "pinned" };
}

export function HopStatusIcon({ status }: { status: HopCheck["status"] }) {
  if (status === "ok")
    return <CheckCircle2 aria-hidden="true" className="size-16 text-emerald-600" />;
  if (status === "not_tested")
    return <CircleDashed aria-hidden="true" className="size-16 text-muted-foreground" />;
  if (status === "host_key_unverified")
    return <KeyRound aria-hidden="true" className="size-16 text-amber-600" />;
  return <CircleAlert aria-hidden="true" className="size-16 text-destructive" />;
}

const HOP_STATUS_TEXT: Record<HopCheck["status"], string> = {
  ok: "Connected and authenticated",
  host_key_unverified: "Confirm this host key",
  host_key_mismatch: "Host key does not match approved fingerprint",
  auth_failed: "The bastion rejected the credential",
  unreachable: "Unreachable",
  credential_invalid: "The credential is not valid",
  invalid_host_key: "The host key is not valid",
  not_tested: "Not tested yet",
  error: "Check failed",
};

export function HopCheckRow({
  check,
  onTrust,
}: {
  check: HopCheck;
  onTrust?: (hostKey: string) => void;
}) {
  const needsTrust =
    (check.status === "host_key_unverified" || check.status === "host_key_mismatch") &&
    check.hostKey;

  return (
    <li className="flex flex-col gap-10 rounded-lg border border-border bg-field p-16 transition-colors">
      <div className="flex items-center gap-10">
        <HopStatusIcon status={check.status} />
        <span className="text-label-strong font-medium text-primary">Hop {check.position}</span>
        <span className="text-caption text-secondary">{HOP_STATUS_TEXT[check.status]}</span>
      </div>
      {check.message && (
        <p className="text-caption text-secondary leading-normal">{check.message}</p>
      )}
      {check.fingerprint && (
        <p className="break-all font-mono text-caption text-secondary">
          Fingerprint <InlineCode>{check.fingerprint}</InlineCode>
        </p>
      )}
      {needsTrust && onTrust && (
        <div className="flex flex-col gap-8 rounded-md border border-border bg-subtle/50 p-12 mt-4">
          <p className="text-caption text-secondary leading-normal">
            {check.status === "host_key_mismatch"
              ? "The bastion presented a different key. Only accept it if its administrator confirms the key was rotated."
              : "Compare this fingerprint with the one the bastion's administrator gives you (ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub)."}
          </p>
          <div>
            <Button
              size="sm"
              variant="default"
              className="text-caption px-12"
              onClick={() => onTrust(check.hostKey ?? "")}
            >
              {check.status === "host_key_mismatch"
                ? "Accept the new key"
                : "I confirmed this fingerprint"}
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}

export function CredentialFields({
  hop,
  onChange,
}: {
  hop: HopInput;
  onChange: (patch: Partial<HopInput>) => void;
}) {
  return (
    <div className="flex flex-col gap-16">
      <Field>
        <FieldContent>
          <FieldLabel>Authentication Method</FieldLabel>
        </FieldContent>
        <Select
          items={AUTH_OPTIONS}
          value={hop.authMethod}
          onValueChange={(authMethod) => onChange({ authMethod: authMethod as AuthMethod })}
          className="w-full"
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="max-w-[360px]">
            <SelectGroup>
              <SelectLabel>Authentication Method</SelectLabel>
              {AUTH_OPTIONS.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </Field>

      {hop.authMethod === "password" ? (
        <Field>
          <FieldContent>
            <FieldLabel>Password</FieldLabel>
            <FieldDescription>
              Password hops cannot enforce authorized_keys restrictions. Key authentication is
              recommended.
            </FieldDescription>
          </FieldContent>
          <Input
            type="password"
            autoComplete="new-password"
            value={hop.password ?? ""}
            onChange={(e) => onChange({ password: e.target.value })}
            placeholder="SSH user password"
          />
        </Field>
      ) : (
        <div className="flex flex-col gap-16">
          <Field>
            <FieldContent>
              <FieldLabel>Private Key</FieldLabel>
              <FieldDescription>
                OpenSSH or PEM format. Stored encrypted; never shown in logs or plaintext.
              </FieldDescription>
            </FieldContent>
            <Textarea
              rows={3}
              value={hop.privateKey ?? ""}
              onChange={(e) => onChange({ privateKey: e.target.value })}
              placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
              className="font-mono text-caption"
            />
          </Field>
          <Field>
            <FieldContent>
              <FieldLabel>Key Passphrase</FieldLabel>
              <FieldDescription>Leave blank if the private key has no passphrase.</FieldDescription>
            </FieldContent>
            <Input
              type="password"
              autoComplete="off"
              value={hop.passphrase ?? ""}
              onChange={(e) => onChange({ passphrase: e.target.value })}
              placeholder="Passphrase"
            />
          </Field>
          {hop.authMethod === "certificate" && (
            <Field>
              <FieldContent>
                <FieldLabel>OpenSSH Certificate</FieldLabel>
                <FieldDescription>Signed OpenSSH public certificate payload.</FieldDescription>
              </FieldContent>
              <Textarea
                rows={2}
                value={hop.certificate ?? ""}
                onChange={(e) => onChange({ certificate: e.target.value })}
                placeholder="ssh-ed25519-cert-v01@openssh.com AAAA…"
                className="font-mono text-caption"
              />
            </Field>
          )}
        </div>
      )}
    </div>
  );
}

type Step = "basics" | "hops" | "target" | "check";

const STEPS: { key: Step; index: number; label: string; desc: string }[] = [
  { key: "basics", index: 1, label: "Details & Pool", desc: "Identity & connections" },
  { key: "hops", index: 2, label: "SSH Jump Hosts", desc: "Bastion jump chain" },
  { key: "target", index: 3, label: "Internal Target", desc: "Destination URL" },
  { key: "check", index: 4, label: "Verify & Launch", desc: "Health & launch" },
];

export function TunnelWizard({
  teams,
  ownedTeamIds,
  canCreatePlatform,
  onClose,
  onCreated,
}: {
  teams: TeamOption[];
  ownedTeamIds: string[];
  canCreatePlatform: boolean;
  onClose: () => void;
  onCreated: (tunnel: Tunnel) => void;
}) {
  const ownerOptions = [
    ...(canCreatePlatform ? [{ value: "", label: "Platform (no owning team)" }] : []),
    ...teams
      .filter((team) => canCreatePlatform || ownedTeamIds.includes(team.id))
      .map((team) => ({ value: team.id, label: `Team · ${team.name}` })),
  ];

  const [step, setStep] = useState<Step>("basics");
  const [busy, setBusy] = useState(false);
  const [check, setCheck] = useState<ConnectionCheckResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const form = useForm({
    defaultValues: {
      owner: ownerOptions[0]?.value ?? "",
      name: "",
      description: "",
      maxConnections: "1",
      keepWarm: false,
      hops: [emptyHop()],
      hasTarget: true,
      rawTargetUrl: "",
      targetName: "",
      targetProtocol: "http" as TargetProtocol,
      targetHost: "",
      targetPort: DEFAULT_PORT.http,
      targetDbName: "",
      targetEnvironment: "Internal",
      shareWithTeam: true,
      acknowledged: false,
    },
    onSubmit: async ({ value }) => {
      await handleCreate(value);
    },
  });

  const currentStepIndex = STEPS.findIndex((s) => s.key === step);

  const runCheck = async (nextHops = form.state.values.hops) => {
    setBusy(true);
    setError(null);
    try {
      const values = form.state.values;
      const result = await tunnelsApi.check({
        ownerTeamId: values.owner || null,
        hops: nextHops,
        ...(values.hasTarget && values.targetHost.trim() && values.targetPort
          ? { targetHost: values.targetHost.trim(), targetPort: Number(values.targetPort) }
          : {}),
      });
      setCheck(result);
      if (result.hops.every((h) => h.status === "ok")) {
        toast.success("Connection Check Passed", "All jump hosts connected and authenticated.");
      } else {
        toast.warning(
          "Verification Required",
          "Confirm host key fingerprints before creating tunnel.",
        );
      }
    } catch (err) {
      const msg = errorText(err, "The connection check failed.");
      setError(msg);
      toast.error("Check Failed", msg);
    } finally {
      setBusy(false);
    }
  };

  const trust = (position: number, hostKey: string) => {
    const nextHops = form.state.values.hops.map((hop, i) =>
      i + 1 === position ? { ...hop, hostKey } : hop,
    );
    form.setFieldValue("hops", nextHops);
    toast.info("Host Key Confirmed", `Fingerprint pinned for Hop ${position}.`);
    void runCheck(nextHops);
  };

  const handleCreate = async (values: typeof form.state.values) => {
    setBusy(true);
    setError(null);
    try {
      const response = await tunnelsApi.create({
        ownerTeamId: values.owner || null,
        name: values.name.trim(),
        description: values.description.trim(),
        keepWarm: values.keepWarm,
        maxConnections: Number(values.maxConnections),
        maxChannels: 64,
        hops: values.hops,
        acknowledgeSharedIdentity: values.acknowledged,
      });

      const tunnel = response.tunnel;

      if (values.hasTarget && values.targetHost.trim() && values.targetPort) {
        try {
          const targetRes = await tunnelsApi.createTarget(tunnel.id, {
            name: values.targetName.trim() || values.targetHost.trim(),
            description: `Accessible via ${tunnel.name}`,
            environment: values.targetEnvironment.trim(),
            protocol: values.targetProtocol,
            targetHost: values.targetHost.trim(),
            targetPort: Number(values.targetPort),
            databaseName: values.targetDbName.trim() || null,
            tlsMode: "prefer",
            tlsServerName: null,
            requestPolicy: values.owner ? "team" : "everyone",
            autoAccess:
              values.shareWithTeam && values.owner
                ? values.targetProtocol === "tcp"
                  ? "write"
                  : "read"
                : values.owner
                  ? "read"
                  : "none",
            allowBastionLoopback: false,
            maxConnections: 16,
            enabled: true,
          });
        } catch {
          toast.warning(
            "Target Notice",
            "Tunnel created, but target endpoint requires manual review.",
          );
        }
      }

      toast.success("Tunnel Created!", `SSH tunnel "${tunnel.name}" is established.`);
      onCreated(tunnel);
    } catch (err) {
      const msg = errorText(err, "Could not create the tunnel.");
      setError(msg);
      toast.error("Creation Failed", msg);
    } finally {
      setBusy(false);
    }
  };

  const validateStep1 = () => {
    const name = form.state.values.name.trim();
    if (name.length < 2) {
      toast.error("Validation Error", "Tunnel name must be at least 2 characters.");
      return false;
    }
    return true;
  };

  const validateStep2 = () => {
    const hops = form.state.values.hops;
    for (let i = 0; i < hops.length; i++) {
      const hop = hops[i];
      if (!hop) continue;
      if (!hop.host.trim()) {
        toast.error("Missing Host", `Please specify a host address for Hop ${i + 1}.`);
        return false;
      }
      if (!hop.username.trim()) {
        toast.error("Missing Username", `Please specify an SSH username for Hop ${i + 1}.`);
        return false;
      }
      if (!hop.port || hop.port < 1 || hop.port > 65535) {
        toast.error("Invalid Port", `Port for Hop ${i + 1} must be between 1 and 65535.`);
        return false;
      }
    }
    return true;
  };

  const validateStep3 = () => {
    const values = form.state.values;
    if (values.hasTarget) {
      if (!values.targetHost.trim()) {
        toast.error("Target Host Required", "Please specify internal destination host or IP.");
        return false;
      }
      if (!values.targetPort || values.targetPort < 1 || values.targetPort > 65535) {
        toast.error("Invalid Port", "Destination port must be between 1 and 65535.");
        return false;
      }
    }
    return true;
  };

  const handleRawUrlChange = (value: string) => {
    form.setFieldValue("rawTargetUrl", value);
    const parsed = parseTargetEndpoint(value);
    if (parsed) {
      form.setFieldValue("targetProtocol", parsed.protocol);
      form.setFieldValue("targetHost", parsed.host);
      form.setFieldValue("targetPort", parsed.port);
      if (parsed.databaseName) {
        form.setFieldValue("targetDbName", parsed.databaseName);
      }
      if (!form.state.values.targetName.trim()) {
        form.setFieldValue(
          "targetName",
          `${parsed.host.split(".")[0]} (${parsed.protocol.toUpperCase()})`,
        );
      }
      toast.info(
        "Target Parsed",
        `Detected ${parsed.protocol.toUpperCase()} on port ${parsed.port}.`,
      );
    }
  };

  const allTrusted = form.state.values.hops.every((h) => h.hostKey);

  return (
    <DialogShell
      isOpen
      onOpenChange={(open) => !open && onClose()}
      title="Create SSH Tunnel"
      width="max-w-720"
      description="Connect to private services and internal URLs by tunneling through an SSH jump host or multi-hop bastion chain."
    >
      {/* Refined Tab Stepper Header */}
      <nav aria-label="Tunnel Creation Steps" className="mb-24">
        <ol className="grid grid-cols-2 sm:grid-cols-4 gap-8 p-4 rounded-xl border border-border bg-subtle/60 shadow-xs">
          {STEPS.map((s, idx) => {
            const isCompleted = idx < currentStepIndex;
            const isCurrent = s.key === step;
            const isClickable = idx < currentStepIndex;
            return (
              <li key={s.key} className="min-w-0">
                <button
                  type="button"
                  disabled={!isClickable}
                  onClick={() => {
                    if (isClickable) setStep(s.key);
                  }}
                  className={cn(
                    "group/tab flex w-full items-center gap-10 rounded-lg px-12 py-10 text-left transition-all duration-150 outline-none select-none",
                    isCurrent &&
                      "bg-canvas text-primary font-medium border border-border shadow-xs",
                    isCompleted &&
                      "text-primary hover:bg-subtle/80 cursor-pointer border border-transparent",
                    !isCurrent &&
                      !isCompleted &&
                      "text-secondary/60 cursor-not-allowed border border-transparent opacity-60",
                  )}
                >
                  <span
                    className={cn(
                      "flex size-24 shrink-0 items-center justify-center rounded-full text-xs font-semibold transition-colors",
                      isCurrent && "bg-primary text-canvas",
                      isCompleted &&
                        "bg-emerald-500/20 text-emerald-500 border border-emerald-500/40",
                      !isCurrent && !isCompleted && "border border-border text-secondary",
                    )}
                  >
                    {isCompleted ? <Check className="size-14 stroke-[2.5]" /> : idx + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div
                      className={cn(
                        "truncate text-sm font-medium leading-tight",
                        isCurrent
                          ? "text-primary font-semibold"
                          : isCompleted
                            ? "text-primary"
                            : "text-secondary",
                      )}
                    >
                      {s.label}
                    </div>
                    <div
                      className={cn(
                        "truncate text-xs leading-tight mt-2 hidden sm:block",
                        isCurrent ? "text-secondary font-normal" : "text-secondary/70",
                      )}
                    >
                      {s.desc}
                    </div>
                  </div>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      <form
        id="tunnel-form"
        onSubmit={(e) => {
          e.preventDefault();
          e.stopPropagation();
          form.handleSubmit();
        }}
      >
        {/* Step 1: Basics & Connection Pool */}
        {step === "basics" && (
          <div className="flex flex-col gap-20">
            <FieldGroup>
              <form.Field
                name="owner"
                children={(field) => (
                  <Field>
                    <FieldContent>
                      <FieldLabel htmlFor="tunnel-owner">Owner</FieldLabel>
                      <FieldDescription>
                        {field.state.value
                          ? "Owners of this team manage the tunnel and review access requests."
                          : "Platform administrators manage it. Anyone can request access."}
                      </FieldDescription>
                    </FieldContent>
                    <Select
                      items={ownerOptions}
                      value={field.state.value}
                      onValueChange={field.handleChange}
                      className="w-full"
                    >
                      <SelectTrigger id="tunnel-owner" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="max-w-[360px]">
                        <SelectGroup>
                          <SelectLabel>Owner</SelectLabel>
                          {ownerOptions.map((item) => (
                            <SelectItem key={item.value} value={item.value}>
                              {item.label}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </Field>
                )}
              />

              <form.Field
                name="name"
                validators={{
                  onChange: ({ value }) => {
                    const res = z
                      .string()
                      .trim()
                      .min(2, "Tunnel name must be at least 2 characters")
                      .max(80, "Tunnel name must be at most 80 characters")
                      .safeParse(value);
                    return res.success ? undefined : res.error.issues[0]?.message;
                  },
                }}
                children={(field) => {
                  const isInvalid = field.state.meta.isTouched && !field.state.meta.isValid;
                  return (
                    <Field data-invalid={isInvalid}>
                      <FieldContent>
                        <FieldLabel htmlFor="tunnel-name" required>
                          Tunnel Name
                        </FieldLabel>
                        <FieldDescription>
                          Descriptive identifier for your team or organization.
                        </FieldDescription>
                        {isInvalid && <FieldError errors={field.state.meta.errors} />}
                      </FieldContent>
                      <Input
                        id="tunnel-name"
                        value={field.state.value}
                        onChange={(e) => field.handleChange(e.target.value)}
                        onBlur={field.handleBlur}
                        maxLength={80}
                        placeholder="e.g. AWS Production DMZ or Staging Bastion"
                        autoFocus
                      />
                    </Field>
                  );
                }}
              />

              <form.Field
                name="description"
                children={(field) => (
                  <Field>
                    <FieldContent>
                      <FieldLabel htmlFor="tunnel-description">Description</FieldLabel>
                      <FieldDescription>
                        Summary of private ingress, databases, or services.
                      </FieldDescription>
                    </FieldContent>
                    <Input
                      id="tunnel-description"
                      value={field.state.value}
                      onChange={(e) => field.handleChange(e.target.value)}
                      onBlur={field.handleBlur}
                      maxLength={200}
                      placeholder="e.g. Reach Kubernetes private ingress and database clusters"
                    />
                  </Field>
                )}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-16 items-start">
                <form.Field
                  name="maxConnections"
                  children={(field) => (
                    <Field>
                      <FieldContent>
                        <FieldLabel htmlFor="tunnel-connections">Pooled SSH Connections</FieldLabel>
                        <FieldDescription>
                          Parallel connections opened under load (1–4).
                        </FieldDescription>
                      </FieldContent>
                      <Select
                        items={CONNECTION_OPTIONS}
                        value={field.state.value}
                        onValueChange={field.handleChange}
                        className="w-full"
                      >
                        <SelectTrigger id="tunnel-connections" className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="max-w-[360px]">
                          <SelectGroup>
                            <SelectLabel>Connections</SelectLabel>
                            {CONNECTION_OPTIONS.map((item) => (
                              <SelectItem key={item.value} value={item.value}>
                                {item.label}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </Field>
                  )}
                />

                <form.Field
                  name="keepWarm"
                  children={(field) => (
                    <Field>
                      <div className="flex items-start justify-between gap-12 rounded-lg border border-border bg-subtle/30 p-12 transition-colors hover:bg-subtle/50">
                        <div className="flex flex-col gap-4">
                          <FieldLabel htmlFor="tunnel-keep-warm" className="cursor-pointer">
                            Keep Warm Pool
                          </FieldLabel>
                          <FieldDescription>
                            Maintain background session for instantaneous first query.
                          </FieldDescription>
                        </div>
                        <Switch
                          id="tunnel-keep-warm"
                          checked={field.state.value}
                          onCheckedChange={field.handleChange}
                          aria-label="Keep Warm Pool"
                        />
                      </div>
                    </Field>
                  )}
                />
              </div>
            </FieldGroup>

            <div className="flex items-center justify-end gap-12 pt-16 border-t border-line">
              <Button variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button
                variant="default"
                onClick={() => {
                  if (validateStep1()) setStep("hops");
                }}
              >
                Next: SSH Jump Hosts <ArrowRight className="size-16" />
              </Button>
            </div>
          </div>
        )}

        {/* Step 2: Jump Host(s) & Multi-hop Chain */}
        {step === "hops" && (
          <form.Field
            name="hops"
            children={(field) => {
              const hops = field.state.value;

              const updateHop = (index: number, patch: Partial<HopInput>) => {
                const next = hops.map((hop, i) => {
                  if (i !== index) return hop;
                  const updated = { ...hop, ...patch };
                  if ("host" in patch || "port" in patch) updated.hostKey = null;
                  return updated;
                });
                field.handleChange(next);
                setCheck(null);
              };

              return (
                <div className="flex flex-col gap-16">
                  {/* Route Preview */}
                  <div className="rounded-lg border border-border bg-subtle/30 p-14">
                    <div className="mb-8 flex items-center gap-8">
                      <Layers className="size-16 text-secondary" />
                      <span className="text-eyebrow font-semibold text-secondary uppercase tracking-wider">
                        Live Bastion Hop Chain:
                      </span>
                    </div>
                    <HopChainView
                      hops={hops.map((h, i) => ({
                        position: i + 1,
                        host: h.host || "jumphost",
                        port: h.port || 22,
                        username: h.username || "user",
                        authMethod: h.authMethod,
                      }))}
                    />
                  </div>

                  {hops.map((hop, index) => (
                    <div
                      key={index}
                      className="rounded-lg border border-border bg-field p-16 flex flex-col gap-16"
                    >
                      <div className="flex items-center justify-between pb-10 border-b border-line">
                        <div className="flex items-center gap-8">
                          <Server className="size-16 text-secondary" />
                          <span className="text-label-strong font-medium text-primary">
                            Hop {index + 1}
                          </span>
                          <Badge variant="secondary">
                            {index === 0 ? "Entry Bastion" : `Through Hop ${index}`}
                          </Badge>
                        </div>
                        {hops.length > 1 && (
                          <Button
                            variant="ghost"
                            size="xs"
                            className="text-secondary hover:text-[#b42318] px-8"
                            onClick={() => {
                              const next = hops.filter((_, i) => i !== index);
                              field.handleChange(next);
                              setCheck(null);
                            }}
                          >
                            <Trash2 className="size-14" /> Remove Hop
                          </Button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-[1fr_120px] gap-16">
                        <Field>
                          <FieldContent>
                            <FieldLabel required>Bastion Host / IP</FieldLabel>
                          </FieldContent>
                          <Input
                            value={hop.host}
                            onChange={(e) => updateHop(index, { host: e.target.value })}
                            placeholder="bastion.corp.internal or 198.51.100.1"
                          />
                        </Field>
                        <Field>
                          <FieldContent>
                            <FieldLabel>SSH Port</FieldLabel>
                          </FieldContent>
                          <Input
                            type="number"
                            min={1}
                            max={65535}
                            value={hop.port}
                            onChange={(e) => updateHop(index, { port: Number(e.target.value) })}
                          />
                        </Field>
                      </div>

                      <Field>
                        <FieldContent>
                          <FieldLabel required>SSH Username</FieldLabel>
                          <FieldDescription>
                            Forwarding user configured on the jump host.
                          </FieldDescription>
                        </FieldContent>
                        <Input
                          value={hop.username}
                          onChange={(e) => updateHop(index, { username: e.target.value })}
                          placeholder="e.g. ubuntu, ec2-user, or bastion"
                        />
                      </Field>

                      <CredentialFields hop={hop} onChange={(patch) => updateHop(index, patch)} />
                    </div>
                  ))}

                  {hops.length < 4 && (
                    <div>
                      <Button
                        variant="outline"
                        size="sm"
                        className="gap-8 px-12"
                        onClick={() => {
                          field.handleChange([...hops, emptyHop()]);
                          setCheck(null);
                        }}
                      >
                        <Plus className="size-14" /> Add Next Hop (Multi-hop)
                      </Button>
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-16 border-t border-line">
                    <Button variant="ghost" onClick={() => setStep("basics")}>
                      <ArrowLeft className="size-16" /> Back
                    </Button>
                    <Button
                      variant="default"
                      onClick={() => {
                        if (validateStep2()) setStep("target");
                      }}
                    >
                      Next: Internal Target URL <ArrowRight className="size-16" />
                    </Button>
                  </div>
                </div>
              );
            }}
          />
        )}

        {/* Step 3: Target Definition (Reachability) */}
        {step === "target" && (
          <div className="flex flex-col gap-20">
            <form.Field
              name="hasTarget"
              children={(field) => (
                <div className="flex items-center justify-between rounded-lg border border-border bg-subtle/30 hover:bg-subtle/50 p-14 transition-colors cursor-pointer">
                  <div className="flex flex-col gap-4">
                    <span className="text-sm font-medium text-primary">
                      Configure reachable internal service or URL now
                    </span>
                    <span className="text-xs text-secondary leading-normal">
                      (You can also add or modify internal targets anytime after creating the
                      tunnel)
                    </span>
                  </div>
                  <Switch
                    checked={field.state.value}
                    onCheckedChange={field.handleChange}
                    aria-label="Configure Target"
                  />
                </div>
              )}
            />

            {form.state.values.hasTarget && (
              <div className="rounded-lg border border-border bg-field p-16 flex flex-col gap-16">
                {/* Quick URL Parser Field */}
                <form.Field
                  name="rawTargetUrl"
                  children={(field) => (
                    <Field>
                      <FieldContent>
                        <FieldLabel htmlFor="raw-target-url">
                          Internal Service URL or Host:Port
                        </FieldLabel>
                        <FieldDescription>
                          Paste full URL (e.g. http://grafana.internal:3000 or
                          postgres://db.corp:5432/main) to auto-detect.
                        </FieldDescription>
                      </FieldContent>
                      <Input
                        id="raw-target-url"
                        value={field.state.value}
                        onChange={(e) => handleRawUrlChange(e.target.value)}
                        placeholder="http://10.0.1.20:8080 or postgres://db.internal:5432"
                      />
                    </Field>
                  )}
                />

                {/* Preset Pills */}
                <div className="flex flex-wrap items-center gap-6">
                  <span className="text-xs text-secondary font-medium">Quick Presets:</span>
                  {[
                    { label: "Couchbase N1QL (8093)", protocol: "http", port: 8093 },
                    { label: "Couchbase TLS (18093)", protocol: "https", port: 18093 },
                    { label: "PostgreSQL (5432)", protocol: "postgres", port: 5432 },
                    { label: "MySQL (3306)", protocol: "mysql", port: 3306 },
                    { label: "HTTP (80)", protocol: "http", port: 80 },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        form.setFieldValue("targetProtocol", preset.protocol as TargetProtocol);
                        form.setFieldValue("targetPort", preset.port);
                        if (!form.state.values.targetName) {
                          form.setFieldValue("targetName", preset.label.split(" (")[0] ?? "");
                        }
                        toast.info("Preset Applied", `${preset.label}`);
                      }}
                      className="rounded-md border border-border bg-canvas hover:bg-subtle hover:text-primary px-10 py-6 text-xs font-medium transition-colors cursor-pointer"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-16">
                  <form.Field
                    name="targetProtocol"
                    children={(field) => (
                      <Field>
                        <FieldContent>
                          <FieldLabel htmlFor="target-protocol">Protocol</FieldLabel>
                        </FieldContent>
                        <Select
                          items={PROTOCOL_OPTIONS}
                          value={field.state.value}
                          onValueChange={(p) => {
                            const proto = p as TargetProtocol;
                            field.handleChange(proto);
                            form.setFieldValue("targetPort", DEFAULT_PORT[proto]);
                          }}
                          className="w-full"
                        >
                          <SelectTrigger id="target-protocol" className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent className="max-w-[360px]">
                            <SelectGroup>
                              <SelectLabel>Protocol</SelectLabel>
                              {PROTOCOL_OPTIONS.map((item) => (
                                <SelectItem key={item.value} value={item.value}>
                                  {item.label}
                                </SelectItem>
                              ))}
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </Field>
                    )}
                  />

                  <form.Field
                    name="targetName"
                    children={(field) => (
                      <Field>
                        <FieldContent>
                          <FieldLabel htmlFor="target-name">Target Name</FieldLabel>
                        </FieldContent>
                        <Input
                          id="target-name"
                          value={field.state.value}
                          onChange={(e) => field.handleChange(e.target.value)}
                          placeholder="e.g. Internal Grafana or Staging DB"
                        />
                      </Field>
                    )}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-[1fr_120px] gap-16">
                  <form.Field
                    name="targetHost"
                    children={(field) => (
                      <Field>
                        <FieldContent>
                          <FieldLabel htmlFor="target-host" required>
                            Internal Host / IP (From Bastion Network)
                          </FieldLabel>
                        </FieldContent>
                        <Input
                          id="target-host"
                          value={field.state.value}
                          onChange={(e) => field.handleChange(e.target.value)}
                          placeholder="e.g. api.local or 10.0.2.15"
                        />
                      </Field>
                    )}
                  />

                  <form.Field
                    name="targetPort"
                    children={(field) => (
                      <Field>
                        <FieldContent>
                          <FieldLabel htmlFor="target-port" required>
                            Port
                          </FieldLabel>
                        </FieldContent>
                        <Input
                          id="target-port"
                          type="number"
                          min={1}
                          max={65535}
                          value={field.state.value}
                          onChange={(e) => field.handleChange(Number(e.target.value))}
                        />
                      </Field>
                    )}
                  />
                </div>

                {(form.state.values.targetProtocol === "postgres" ||
                  form.state.values.targetProtocol === "mysql") && (
                  <form.Field
                    name="targetDbName"
                    children={(field) => (
                      <Field>
                        <FieldContent>
                          <FieldLabel htmlFor="target-db-name">Database Name (Optional)</FieldLabel>
                        </FieldContent>
                        <Input
                          id="target-db-name"
                          value={field.state.value}
                          onChange={(e) => field.handleChange(e.target.value)}
                          placeholder="e.g. analytics or app_production"
                        />
                      </Field>
                    )}
                  />
                )}

                <form.Field
                  name="targetEnvironment"
                  children={(field) => (
                    <Field>
                      <FieldContent>
                        <FieldLabel htmlFor="target-environment">Environment</FieldLabel>
                      </FieldContent>
                      <Input
                        id="target-environment"
                        value={field.state.value}
                        onChange={(e) => field.handleChange(e.target.value)}
                        placeholder="Production, Staging, Internal, Lab"
                      />
                    </Field>
                  )}
                />

                {form.state.values.owner && (
                  <form.Field
                    name="shareWithTeam"
                    children={(field) => (
                      <div className="flex items-center gap-10 rounded-md border border-border bg-subtle/30 p-12">
                        <Checkbox
                          checked={field.state.value}
                          onCheckedChange={(checked) => field.handleChange(checked === true)}
                          id="share-with-team"
                        />
                        <label
                          htmlFor="share-with-team"
                          className="text-xs text-primary cursor-pointer select-none"
                        >
                          Grant automatic read access to team members
                        </label>
                      </div>
                    )}
                  />
                )}
              </div>
            )}

            <div className="flex items-center justify-between pt-16 border-t border-line">
              <Button variant="ghost" onClick={() => setStep("hops")}>
                <ArrowLeft className="size-16" /> Back
              </Button>
              <Button
                variant="default"
                disabled={busy}
                onClick={() => {
                  if (validateStep3()) {
                    setStep("check");
                    void runCheck();
                  }
                }}
              >
                Verify & Check Connection <ArrowRight className="size-16" />
              </Button>
            </div>
          </div>
        )}

        {/* Step 4: Verification, Host Key Pinning & Launch */}
        {step === "check" && (
          <div className="flex flex-col gap-20">
            <div className="flex flex-col gap-4">
              <span className="text-sm font-semibold text-primary">
                Pre-Flight Reachability & Host Key Verification
              </span>
              <p className="text-xs text-secondary leading-normal">
                Tester establishes an end-to-end SSH handshake through each jump host in sequence,
                verifying fingerprints and testing socket latency.
              </p>
            </div>

            {busy && (
              <div className="flex items-center gap-12 rounded-lg border border-border bg-subtle/50 p-16 text-secondary animate-pulse">
                <RefreshCw className="size-16 animate-spin text-primary" />
                <span className="text-xs font-medium text-primary">
                  Connecting to jump hosts and verifying target reachability…
                </span>
              </div>
            )}

            {check && (
              <ul className="flex flex-col gap-10">
                {check.hops.map((hopCheck) => (
                  <HopCheckRow
                    key={hopCheck.position}
                    check={hopCheck}
                    onTrust={(hostKey) => trust(hopCheck.position, hostKey)}
                  />
                ))}
              </ul>
            )}

            {check?.target && (
              <div className="rounded-lg border border-border bg-subtle/20 p-14 flex flex-col gap-8">
                <div className="flex items-center gap-8">
                  <LinkIcon className="size-16 text-secondary" />
                  <span className="text-sm font-medium text-primary">
                    Internal Target Accessibility:
                  </span>
                </div>
                <p
                  className={cn(
                    "text-xs font-medium",
                    check.target.status === "ok"
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-destructive",
                  )}
                >
                  {check.target.status === "ok"
                    ? `✓ Successfully reached ${form.state.values.targetHost}:${form.state.values.targetPort} in ${check.target.channelOpenMs ?? 0} ms from the bastion network.`
                    : (check.target.message ??
                      "The jump host could not reach the internal target.")}
                </p>
              </div>
            )}

            {allTrusted && check?.hops.every((h) => h.status === "ok") && (
              <form.Field
                name="acknowledged"
                children={(field) => (
                  <div
                    className="rounded-lg border border-border bg-subtle/40 p-14 cursor-pointer hover:bg-subtle/60 transition-colors"
                    onClick={() => field.handleChange(!field.state.value)}
                  >
                    <div className="flex items-start gap-10">
                      <Checkbox
                        id="acknowledge-shared-identity"
                        checked={field.state.value}
                        onCheckedChange={(checked) => field.handleChange(checked === true)}
                        onClick={(e) => e.stopPropagation()}
                      />
                      <label
                        htmlFor="acknowledge-shared-identity"
                        className="text-xs text-primary leading-normal cursor-pointer select-none"
                        onClick={(e) => {
                          e.preventDefault();
                          field.handleChange(!field.state.value);
                        }}
                      >
                        I understand that every authorized user of this tunnel connects through the
                        shared jump host account. Tester audit logs track the specific individual;
                        the bastion logs show the service account.
                      </label>
                    </div>
                  </div>
                )}
              />
            )}

            {error && (
              <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-12 text-xs font-medium text-destructive">
                {error}
              </div>
            )}

            <div className="flex items-center justify-between pt-16 border-t border-line">
              <Button variant="ghost" onClick={() => setStep("target")}>
                <ArrowLeft className="size-16" /> Back
              </Button>
              <div className="flex items-center gap-12">
                <Button variant="outline" onClick={() => void runCheck()} disabled={busy}>
                  <RefreshCw className={cn("size-16", busy && "animate-spin")} /> Check Again
                </Button>
                <Button
                  type="submit"
                  variant="default"
                  disabled={
                    busy ||
                    !form.state.values.acknowledged ||
                    !allTrusted ||
                    !check?.hops.every((h) => h.status === "ok")
                  }
                >
                  <Shield className="size-16" /> Create Tunnel & Route
                </Button>
              </div>
            </div>
          </div>
        )}
      </form>
    </DialogShell>
  );
}
