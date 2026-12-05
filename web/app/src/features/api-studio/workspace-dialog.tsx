import { useEffect, useState } from "react";
import type { TeamAccess, WorkspaceSummary } from "./api";
import {
  dangerButton,
  ErrorText,
  fieldClass,
  primaryButton,
  StudioDialog,
  secondaryButton,
} from "./dialog";

const ACCESS_OPTIONS: { value: TeamAccess; label: string; detail: string }[] = [
  { value: "none", label: "Only me", detail: "Private to you." },
  {
    value: "read",
    label: "Team can view",
    detail: "Teammates can browse and send requests, but not change the workspace.",
  },
  {
    value: "write",
    label: "Team can edit",
    detail: "Teammates can change documents, scripts and environments.",
  },
];

export interface WorkspaceDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  /** `null` creates a new workspace. */
  workspace: WorkspaceSummary | null;
  name: string;
  onCreate: (name: string) => Promise<void>;
  onRename: (name: string) => void;
  onShare: (access: TeamAccess) => Promise<void>;
  onDelete: () => Promise<void>;
}

export function WorkspaceDialog({
  isOpen,
  onOpenChange,
  workspace,
  name: currentName,
  onCreate,
  onRename,
  onShare,
  onDelete,
}: WorkspaceDialogProps) {
  const [name, setName] = useState(currentName);
  const [access, setAccess] = useState<TeamAccess>(workspace?.teamAccess ?? "none");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setName(workspace ? currentName : "");
    setAccess(workspace?.teamAccess ?? "none");
    setConfirmDelete(false);
    setError(null);
  }, [isOpen, workspace, currentName]);

  const canRename = workspace === null || workspace.access !== "read";
  const canManage = workspace?.canManage ?? false;

  const submit = async (close: () => void) => {
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 80) {
      setError("Names must be 1–80 characters.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (!workspace) {
        await onCreate(trimmed);
      } else {
        if (canRename && trimmed !== currentName) onRename(trimmed);
        if (canManage && access !== workspace.teamAccess) await onShare(access);
      }
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the workspace.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (close: () => void) => {
    setBusy(true);
    setError(null);
    try {
      await onDelete();
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete the workspace.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <StudioDialog
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      title={workspace ? "Workspace settings" : "New workspace"}
      description={
        workspace
          ? `Owned by ${workspace.owner.fullName}.`
          : "A workspace holds API documents, scripts and environments. It starts private; you can share it with your team."
      }
    >
      {(close) => (
        <form
          className="flex flex-col gap-16"
          onSubmit={(event) => {
            event.preventDefault();
            void submit(close);
          }}
        >
          <div>
            <label htmlFor="api-workspace-name" className="mb-6 block text-label text-primary">
              Name
            </label>
            <input
              id="api-workspace-name"
              required
              maxLength={80}
              disabled={!canRename}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Payments API"
              className={fieldClass}
            />
          </div>

          {workspace && (
            <fieldset disabled={!canManage}>
              <legend className="mb-6 text-label text-primary">Sharing</legend>
              <div className="flex flex-col gap-6">
                {ACCESS_OPTIONS.map((option) => (
                  <label
                    key={option.value}
                    className={`flex cursor-pointer items-start gap-10 rounded-control border p-10 ${access === option.value ? "border-line-selected" : "border-line"} ${canManage ? "" : "cursor-not-allowed opacity-60"}`}
                  >
                    <input
                      type="radio"
                      name="api-workspace-access"
                      value={option.value}
                      checked={access === option.value}
                      onChange={() => setAccess(option.value)}
                      className="mt-2 size-14"
                    />
                    <span>
                      <span className="block text-label text-primary">{option.label}</span>
                      <span className="mt-2 block text-caption text-secondary">
                        {option.detail}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
              {!canManage && (
                <p className="mt-6 text-caption text-secondary">
                  Only the owner or a team owner can change sharing.
                </p>
              )}
            </fieldset>
          )}

          {error && <ErrorText>{error}</ErrorText>}

          <div className="flex items-center justify-between gap-8">
            <div>
              {workspace && canManage && !confirmDelete && (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className={dangerButton}
                >
                  Delete workspace
                </button>
              )}
              {confirmDelete && (
                <div className="flex items-center gap-8">
                  <span className="text-caption text-error">Delete for everyone?</span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void remove(close)}
                    className={dangerButton}
                  >
                    Delete
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className={secondaryButton}
                  >
                    Keep
                  </button>
                </div>
              )}
            </div>
            <div className="flex gap-8">
              <button type="button" onClick={close} className={secondaryButton}>
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy || (!canRename && !canManage)}
                className={primaryButton}
              >
                {workspace ? "Save" : busy ? "Creating…" : "Create"}
              </button>
            </div>
          </div>
        </form>
      )}
    </StudioDialog>
  );
}
