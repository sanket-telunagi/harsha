import { Cable, Clock } from "lucide-react";
import { useState } from "react";
import { Notice } from "ui";
import {
  type AccessLevel,
  errorText,
  formatDate,
  PROTOCOL_LABEL,
  type ProbeResponse,
  tunnelsApi,
  type UserTarget,
} from "./api";
import {
  AccessBadge,
  Action,
  accessOptions,
  Badge,
  DialogShell,
  EmptyState,
  ErrorLine,
  Field,
  Select,
  StateBadge,
  TextArea,
} from "./controls";

const DURATION_PRESETS = [1, 7, 30, 90];

function RequestAccessDialog({
  target,
  onClose,
  onSent,
}: {
  target: UserTarget;
  onClose: () => void;
  onSent: () => void;
}) {
  const levels = target.availableAccess.filter(
    (level) => target.effectiveAccess !== "write" && level !== target.effectiveAccess,
  );
  const [access, setAccess] = useState<AccessLevel>(levels[0] ?? "read");
  const [days, setDays] = useState(30);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      await tunnelsApi.requestAccess(target.id, { access, durationDays: days, reason });
      onSent();
    } catch (err) {
      setError(errorText(err, "Could not send the request."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <DialogShell
      isOpen
      onOpenChange={(open) => !open && onClose()}
      title={`Request access to ${target.name}`}
      description="An administrator, or an owner of the team that runs this tunnel, reviews the request. They may approve less access or a shorter duration."
    >
      <form
        className="flex flex-col gap-14"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Field
          label="Access"
          hint={
            access === "write"
              ? "Write uses the target's write credential."
              : "Read uses a read-only database account."
          }
        >
          <Select value={access} onChange={setAccess} options={accessOptions(levels)} />
        </Field>
        <Field label="Duration" hint="Access ends automatically. You can request again later.">
          <div className="flex flex-wrap gap-6">
            {DURATION_PRESETS.map((preset) => (
              <Action
                key={preset}
                small
                tone={preset === days ? "primary" : "secondary"}
                onPress={() => setDays(preset)}
              >
                {preset === 1 ? "1 day" : `${preset} days`}
              </Action>
            ))}
          </div>
        </Field>
        <Field label="Reason" hint="Shown to the approver and kept in the audit log.">
          <TextArea
            value={reason}
            onChange={setReason}
            rows={3}
            maxLength={280}
            required
            placeholder="e.g. Investigating incident INC-4211"
          />
        </Field>
        <ErrorLine>{error}</ErrorLine>
        <div className="flex justify-end gap-8">
          <Action tone="ghost" onPress={onClose}>
            Cancel
          </Action>
          <Action tone="primary" type="submit" disabled={saving || !reason.trim()}>
            {saving ? "Sending…" : "Send request"}
          </Action>
        </div>
      </form>
    </DialogShell>
  );
}

function TargetCard({ target, onChanged }: { target: UserTarget; onChanged: () => void }) {
  const [probing, setProbing] = useState(false);
  const [probe, setProbe] = useState<ProbeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);

  const runProbe = async () => {
    setProbing(true);
    setError(null);
    setProbe(null);
    try {
      setProbe(await tunnelsApi.probe(target.id));
    } catch (err) {
      setError(errorText(err, "The connection test failed."));
    } finally {
      setProbing(false);
    }
  };

  const cancel = async () => {
    if (!target.pendingRequest) return;
    setError(null);
    try {
      await tunnelsApi.cancelRequest(target.pendingRequest.id);
      onChanged();
    } catch (err) {
      setError(errorText(err));
    }
  };

  const decision = target.lastDecision;

  return (
    <li className="flex flex-col gap-10 rounded-control border border-line p-14">
      <div className="flex flex-wrap items-start justify-between gap-12">
        <div className="flex min-w-0 items-start gap-10">
          <span className="mt-2 inline-flex size-32 shrink-0 items-center justify-center rounded-control bg-subtle text-secondary">
            <Cable aria-hidden="true" className="size-16" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-6">
              <p className="text-label-strong text-primary">{target.name}</p>
              {target.environment && <Badge>{target.environment}</Badge>}
              <Badge>{PROTOCOL_LABEL[target.protocol]}</Badge>
            </div>
            <p className="mt-2 text-caption text-secondary">
              Through {target.tunnelName}
              {target.description ? ` · ${target.description}` : ""}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-6">
          {target.effectiveAccess && <AccessBadge access={target.effectiveAccess} />}
          <StateBadge state={target.state} />
        </div>
      </div>

      {target.effectiveAccess && (
        <p className="text-caption text-secondary">
          {target.accessExpiresAt
            ? `Your ${target.effectiveAccess} access ends ${formatDate(target.accessExpiresAt)}.`
            : `You have ${target.effectiveAccess} access.`}
        </p>
      )}

      {target.pendingRequest && (
        <div className="flex flex-wrap items-center justify-between gap-8 rounded-control bg-subtle px-10 py-8">
          <span className="flex items-center gap-6 text-caption text-secondary">
            <Clock aria-hidden="true" className="size-14" />
            {target.pendingRequest.access} access for {target.pendingRequest.durationDays}{" "}
            {target.pendingRequest.durationDays === 1 ? "day" : "days"} is waiting for review.
          </span>
          <Action small tone="ghost" onPress={() => void cancel()}>
            Cancel request
          </Action>
        </div>
      )}

      {decision && !target.pendingRequest && decision.status === "rejected" && (
        <p className="text-caption text-secondary">
          Your last request was declined
          {decision.reviewerName ? ` by ${decision.reviewerName}` : ""}
          {decision.reviewNote ? `: “${decision.reviewNote}”` : "."}
        </p>
      )}

      {probe && (
        <p className={`text-caption ${probe.ok ? "text-[#047857]" : "text-error"}`}>
          {probe.ok
            ? `Reached the target in ${probe.channelOpenMs ?? 0} ms.`
            : (probe.message ?? "The target could not be reached.")}
        </p>
      )}
      <ErrorLine>{error}</ErrorLine>

      <div className="flex flex-wrap gap-8">
        {target.effectiveAccess && (
          <Action small onPress={() => void runProbe()} disabled={probing}>
            {probing ? "Testing…" : "Test connection"}
          </Action>
        )}
        {target.canRequest && !target.pendingRequest && (
          <Action small tone="primary" onPress={() => setRequesting(true)}>
            {target.effectiveAccess ? "Request write access" : "Request access"}
          </Action>
        )}
      </div>

      {requesting && (
        <RequestAccessDialog
          target={target}
          onClose={() => setRequesting(false)}
          onSent={() => {
            setRequesting(false);
            onChanged();
          }}
        />
      )}
    </li>
  );
}

export function TargetsPanel({
  targets,
  onChanged,
}: {
  targets: UserTarget[];
  onChanged: () => void;
}) {
  const usable = targets.filter((target) => target.effectiveAccess);
  const others = targets.filter((target) => !target.effectiveAccess);

  if (targets.length === 0) {
    return (
      <EmptyState title="No targets yet">
        Targets appear here once an administrator or team owner adds a tunnel and makes it
        requestable.
      </EmptyState>
    );
  }

  return (
    <div className="flex flex-col gap-20">
      <Notice title="Shared tunnel connections">
        Each tunnel signs in to its bastions with one service account. Tester records who used a
        target in its own audit log; the bastion only sees the tunnel's account.
      </Notice>
      {usable.length > 0 && (
        <section className="flex flex-col gap-10">
          <h2 className="text-label-strong text-primary">Your targets</h2>
          <ul className="flex flex-col gap-10">
            {usable.map((target) => (
              <TargetCard key={target.id} target={target} onChanged={onChanged} />
            ))}
          </ul>
        </section>
      )}
      {others.length > 0 && (
        <section className="flex flex-col gap-10">
          <h2 className="text-label-strong text-primary">Available on request</h2>
          <ul className="flex flex-col gap-10">
            {others.map((target) => (
              <TargetCard key={target.id} target={target} onChanged={onChanged} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
