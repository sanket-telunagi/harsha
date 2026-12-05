import { useCallback, useEffect, useState } from "react";
import {
  type AccessLevel,
  type AccessRequest,
  errorText,
  formatDate,
  type RequestStatus,
  tunnelsApi,
} from "./api";
import {
  ACCESS_OPTIONS,
  AccessBadge,
  Action,
  Badge,
  DialogShell,
  EmptyState,
  ErrorLine,
  Field,
  Select,
  TextArea,
  TextInput,
} from "./controls";

const STATUS_OPTIONS: { value: RequestStatus; label: string }[] = [
  { value: "pending", label: "Pending" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Declined" },
  { value: "expired", label: "Expired" },
  { value: "canceled", label: "Canceled" },
];

function ReviewDialog({
  request,
  action,
  onClose,
  onDone,
}: {
  request: AccessRequest;
  action: "approve" | "reject";
  onClose: () => void;
  onDone: () => void;
}) {
  const [access, setAccess] = useState<AccessLevel>(request.access);
  const [days, setDays] = useState(String(request.durationDays));
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const approving = action === "approve";

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      await tunnelsApi.review(request.id, {
        action,
        ...(approving ? { access, durationDays: Number(days) } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      onDone();
    } catch (err) {
      setError(errorText(err, "Could not save the review."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <DialogShell
      isOpen
      onOpenChange={(open) => !open && onClose()}
      title={approving ? "Approve access" : "Decline request"}
      description={`${request.userName} (${request.userEmail}) asked for ${request.access} access to ${request.targetName} for ${request.durationDays} ${request.durationDays === 1 ? "day" : "days"}.`}
    >
      <form
        className="flex flex-col gap-14"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {approving && (
          <div className="grid grid-cols-1 gap-12 sm:grid-cols-2">
            <Field label="Grant" hint="You can lower the level, not raise it.">
              <Select
                value={access}
                onChange={setAccess}
                options={ACCESS_OPTIONS.filter(
                  (option) => request.access === "write" || option.value === "read",
                )}
              />
            </Field>
            <Field label="Days" hint={`1 to ${request.durationDays}`}>
              <TextInput
                type="number"
                min={1}
                max={request.durationDays}
                value={days}
                onChange={setDays}
              />
            </Field>
          </div>
        )}
        <Field label="Note to the requester" hint="Optional. Included in the email they receive.">
          <TextArea value={note} onChange={setNote} rows={3} maxLength={280} />
        </Field>
        <ErrorLine>{error}</ErrorLine>
        <div className="flex justify-end gap-8">
          <Action tone="ghost" onPress={onClose}>
            Cancel
          </Action>
          <Action tone={approving ? "primary" : "danger"} type="submit" disabled={saving}>
            {saving ? "Saving…" : approving ? "Approve" : "Decline"}
          </Action>
        </div>
      </form>
    </DialogShell>
  );
}

export function RequestsPanel({ onChanged }: { onChanged: () => void }) {
  const [status, setStatus] = useState<RequestStatus>("pending");
  const [requests, setRequests] = useState<AccessRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [review, setReview] = useState<{
    request: AccessRequest;
    action: "approve" | "reject";
  } | null>(null);

  const load = useCallback(() => {
    setError(null);
    tunnelsApi
      .reviewQueue(status)
      .then((response) => setRequests(response.requests))
      .catch((err: unknown) => setError(errorText(err, "Could not load requests.")));
  }, [status]);

  useEffect(load, [load]);

  return (
    <div className="flex flex-col gap-14">
      <div className="flex flex-wrap items-center justify-between gap-10">
        <p className="text-caption text-secondary">
          Requests for platform tunnels go to administrators. Requests for team tunnels go to that
          team's owners. You never see your own requests here.
        </p>
        <div className="w-160">
          <Select value={status} onChange={setStatus} options={STATUS_OPTIONS} />
        </div>
      </div>
      <ErrorLine>{error}</ErrorLine>
      {requests && requests.length === 0 && (
        <EmptyState title={status === "pending" ? "Nothing to review" : "No requests"} />
      )}
      <ul className="flex flex-col gap-10">
        {(requests ?? []).map((request) => (
          <li
            key={request.id}
            className="flex flex-col gap-8 rounded-control border border-line p-14"
          >
            <div className="flex flex-wrap items-start justify-between gap-10">
              <div className="min-w-0">
                <p className="text-label-strong text-primary">
                  {request.userName}{" "}
                  <span className="font-normal text-secondary">{request.userEmail}</span>
                </p>
                <p className="mt-2 text-caption text-secondary">
                  {request.targetName}
                  {request.environment ? ` (${request.environment})` : ""} via {request.tunnelName}
                </p>
              </div>
              <div className="flex items-center gap-6">
                <AccessBadge access={request.access} />
                <Badge>
                  {request.durationDays} {request.durationDays === 1 ? "day" : "days"}
                </Badge>
              </div>
            </div>
            <p className="text-body text-primary">“{request.reason}”</p>
            <p className="text-caption text-secondary">
              Requested {formatDate(request.createdAt)}
              {request.currentAccess ? ` · currently has ${request.currentAccess} access` : ""}
              {request.status === "pending"
                ? ` · expires unanswered ${formatDate(request.pendingUntil)}`
                : ""}
              {request.reviewerName ? ` · reviewed by ${request.reviewerName}` : ""}
              {request.grantedAccess
                ? ` · granted ${request.grantedAccess} until ${formatDate(request.grantedExpiresAt)}`
                : ""}
            </p>
            {request.reviewNote && (
              <p className="text-caption text-secondary">Note: {request.reviewNote}</p>
            )}
            {request.status === "pending" && (
              <div className="flex gap-8">
                <Action
                  small
                  tone="primary"
                  onPress={() => setReview({ request, action: "approve" })}
                >
                  Approve…
                </Action>
                <Action
                  small
                  tone="danger"
                  onPress={() => setReview({ request, action: "reject" })}
                >
                  Decline…
                </Action>
              </div>
            )}
          </li>
        ))}
      </ul>
      {review && (
        <ReviewDialog
          request={review.request}
          action={review.action}
          onClose={() => setReview(null)}
          onDone={() => {
            setReview(null);
            load();
            onChanged();
          }}
        />
      )}
    </div>
  );
}
