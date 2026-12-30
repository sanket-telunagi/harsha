import {
  Check,
  Copy,
  Database,
  Link2,
  Lock,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "@/components/ui/sonner";
import { Action, DialogShell, ErrorLine } from "@/features/tunnels/controls";
import { getInitials } from "@/lib/format";
import {
  type NotebookDetail,
  type NotebookShare,
  type NotebookSharePermission,
  type NotebookTeamAccess,
  type NotebookVisibility,
  notebooksApi,
  type ShareableUser,
} from "./api";

export interface ShareNotebookDialogProps {
  notebook: NotebookDetail | null;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onUpdated: (notebook: NotebookDetail) => void;
}

export function ShareNotebookDialog({
  notebook,
  isOpen,
  onOpenChange,
  onUpdated,
}: ShareNotebookDialogProps) {
  const [visibility, setVisibility] = useState<NotebookVisibility>("private");
  const [teamAccess, setTeamAccess] = useState<NotebookTeamAccess>("run");
  const [shares, setShares] = useState<NotebookShare[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [suggestions, setSuggestions] = useState<ShareableUser[]>([]);
  const [grantPerm, setGrantPerm] = useState<NotebookSharePermission>("run");
  const [busy, setBusy] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!notebook || !isOpen) return;
    setVisibility(notebook.visibility);
    setTeamAccess(notebook.teamAccess === "none" ? "run" : notebook.teamAccess);
    setShares(notebook.shares ?? []);
    setError(null);
    void notebooksApi
      .listShares(notebook.id)
      .then(setShares)
      .catch(() => {});
  }, [notebook, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    const timer = setTimeout(() => {
      void notebooksApi
        .searchShareUsers(searchQuery)
        .then((users) => {
          if (active) setSuggestions(users);
        })
        .catch(() => {});
    }, 120);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [searchQuery, isOpen]);

  if (!notebook) return null;

  const existingUserIds = new Set([notebook.ownerUserId, ...shares.map((s) => s.userId)]);
  const filteredSuggestions = suggestions.filter((u) => !existingUserIds.has(u.id));

  const handleGrant = async (identifier: string) => {
    const cleaned = identifier.trim();
    if (!cleaned) return;
    setBusy(true);
    setError(null);
    try {
      const updatedShares = await notebooksApi.grantShare(notebook.id, cleaned, grantPerm);
      setShares(updatedShares);
      setSearchQuery("");
      const refreshed = await notebooksApi.get(notebook.id);
      onUpdated(refreshed);
      toast.success("Access granted");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not grant access.");
    } finally {
      setBusy(false);
    }
  };

  const handleChangeSharePerm = async (
    share: NotebookShare,
    next: NotebookSharePermission | "remove",
  ) => {
    setBusy(true);
    setError(null);
    try {
      if (next === "remove") {
        const updatedShares = await notebooksApi.revokeShare(notebook.id, share.userId);
        setShares(updatedShares);
        toast.info(`Removed ${share.fullName || share.email}`);
      } else {
        const updatedShares = await notebooksApi.grantShare(notebook.id, share.userId, next);
        setShares(updatedShares);
        toast.success(
          `Updated ${share.fullName || share.email} to ${next === "edit" ? "Can edit" : "Can run"}`,
        );
      }
      const refreshed = await notebooksApi.get(notebook.id);
      onUpdated(refreshed);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to update permission.");
    } finally {
      setBusy(false);
    }
  };

  const handleGeneralAccessChange = async (
    nextVis: NotebookVisibility,
    nextTeamAccess: NotebookTeamAccess,
  ) => {
    setVisibility(nextVis);
    setTeamAccess(nextTeamAccess);
    setBusy(true);
    setError(null);
    try {
      const updated = await notebooksApi.updateSharing(
        notebook.id,
        nextVis,
        nextVis === "team" ? nextTeamAccess : "none",
      );
      onUpdated(updated);
      toast.success("Sharing settings saved");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to update team sharing.");
      setVisibility(notebook.visibility);
      setTeamAccess(notebook.teamAccess);
    } finally {
      setBusy(false);
    }
  };

  const handleCopyLink = async () => {
    const url = `${window.location.origin}/notebooks?notebook=${encodeURIComponent(notebook.id)}`;
    await navigator.clipboard.writeText(url);
    setCopiedLink(true);
    toast.success("Notebook link copied");
    setTimeout(() => setCopiedLink(false), 1800);
  };

  return (
    <DialogShell
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      title={`Share "${notebook.title}"`}
      description="Invite teammates or configure team-wide access permissions, Microsoft Share style."
      width="max-w-560"
    >
      <div className="flex flex-col gap-16 pt-12">
        <ErrorLine>{error}</ErrorLine>

        {/* Add People Bar */}
        <div className="flex flex-col gap-8">
          <label className="text-xs font-semibold text-primary">Share with people</label>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleGrant(searchQuery);
            }}
            className="flex items-center gap-8"
          >
            <div className="relative flex-1">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Add a name or email address..."
                className="w-full h-34 px-10 text-xs rounded-control border border-line bg-canvas text-primary placeholder:text-secondary/60 focus:outline-none focus:border-line-focus"
              />
            </div>

            <select
              value={grantPerm}
              onChange={(e) => setGrantPerm(e.target.value as NotebookSharePermission)}
              aria-label="Permission for invited user"
              className="h-34 px-8 rounded-control border border-line bg-canvas text-xs font-medium text-primary"
            >
              <option value="run">Can run</option>
              <option value="edit">Can edit</option>
            </select>

            <Action tone="primary" type="submit" disabled={busy || !searchQuery.trim()}>
              <UserPlus className="size-14" />
              Share
            </Action>
          </form>

          {searchQuery.trim().length > 0 && filteredSuggestions.length > 0 && (
            <div className="max-h-140 overflow-y-auto rounded-control border border-line bg-surface divide-y divide-line/60">
              {filteredSuggestions.slice(0, 5).map((u) => (
                <button
                  key={u.id}
                  type="button"
                  disabled={busy}
                  onClick={() => void handleGrant(u.email)}
                  className="w-full flex items-center justify-between px-10 py-8 text-left hover:bg-subtle/60 transition-colors"
                >
                  <div className="flex items-center gap-8 min-w-0">
                    <span className="size-24 rounded-full bg-sky-500/12 border border-sky-500/25 text-sky-700 dark:text-sky-300 text-[11px] font-semibold flex items-center justify-center shrink-0">
                      {getInitials(u.fullName, u.email)}
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-primary truncate">{u.fullName}</div>
                      <div className="text-[11px] text-secondary truncate">{u.email}</div>
                    </div>
                  </div>
                  <span className="text-[11px] px-6 py-2 rounded bg-subtle text-secondary shrink-0">
                    {u.inActiveTeam ? `Team ${u.teamRole ?? "member"}` : "Platform user"}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* People with access */}
        <div className="flex flex-col gap-8">
          <div className="text-xs font-semibold text-primary">
            People with access ({1 + shares.length})
          </div>
          <div className="max-h-180 overflow-y-auto rounded-control border border-line bg-canvas divide-y divide-line/60">
            {/* Owner row */}
            <div className="flex items-center justify-between px-12 py-8">
              <div className="flex items-center gap-10 min-w-0">
                <span className="size-28 rounded-full bg-indigo-500/12 border border-indigo-500/25 text-indigo-700 dark:text-indigo-300 text-[11px] font-semibold flex items-center justify-center shrink-0">
                  {getInitials(notebook.ownerName, notebook.ownerEmail)}
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-medium text-primary truncate">
                    {notebook.ownerName || notebook.ownerEmail}
                    {notebook.isOwner ? " (you)" : ""}
                  </div>
                  <div className="text-[11px] text-secondary truncate">{notebook.ownerEmail}</div>
                </div>
              </div>
              <span className="text-[11px] font-medium text-secondary px-8 py-2 rounded bg-subtle">
                Owner
              </span>
            </div>

            {/* Direct shares */}
            {shares.map((share) => (
              <div
                key={share.userId}
                className="flex items-center justify-between px-12 py-8 gap-8"
              >
                <div className="flex items-center gap-10 min-w-0">
                  <span className="size-28 rounded-full bg-sky-500/12 border border-sky-500/25 text-sky-700 dark:text-sky-300 text-[11px] font-semibold flex items-center justify-center shrink-0">
                    {getInitials(share.fullName, share.email)}
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-primary truncate">
                      {share.fullName || share.email}
                    </div>
                    <div className="text-[11px] text-secondary truncate">{share.email}</div>
                  </div>
                </div>

                <div className="flex items-center gap-6 shrink-0">
                  <select
                    value={share.permission}
                    disabled={busy}
                    onChange={(e) =>
                      void handleChangeSharePerm(
                        share,
                        e.target.value as NotebookSharePermission | "remove",
                      )
                    }
                    aria-label={`Permission for ${share.email}`}
                    className="h-28 px-8 rounded-control border border-line bg-surface text-[11px] font-medium text-primary"
                  >
                    <option value="run">Can run (App)</option>
                    <option value="edit">Can edit (Code)</option>
                    <option value="remove">Remove access</option>
                  </select>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleChangeSharePerm(share, "remove")}
                    title="Revoke access"
                    className="p-4 rounded text-secondary hover:text-red-500 hover:bg-subtle transition-colors"
                  >
                    <Trash2 className="size-14" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* General Access (MS Link / Team Access) */}
        <div className="flex flex-col gap-10 rounded-card border border-line bg-subtle/30 p-12">
          <div className="text-xs font-semibold text-primary">General access</div>

          <div className="flex items-center justify-between gap-10 flex-wrap">
            <div className="flex items-center gap-10 min-w-0">
              <span className="size-30 rounded-full bg-canvas border border-line flex items-center justify-center shrink-0">
                {visibility === "team" ? (
                  <Users className="size-15 text-blue-500" />
                ) : (
                  <Lock className="size-15 text-amber-500" />
                )}
              </span>
              <div className="min-w-0">
                <select
                  value={visibility}
                  disabled={busy}
                  onChange={(e) => {
                    const nextVis = e.target.value as NotebookVisibility;
                    void handleGeneralAccessChange(
                      nextVis,
                      nextVis === "team" ? (teamAccess === "none" ? "run" : teamAccess) : "none",
                    );
                  }}
                  aria-label="General notebook access"
                  className="h-30 px-8 rounded-control border border-line bg-canvas text-xs font-medium text-primary"
                >
                  <option value="private">Restricted (Only people with access)</option>
                  <option value="team">Team ({notebook.teamName || "Active team"})</option>
                </select>
                <div className="text-[11px] text-secondary mt-4">
                  {visibility === "team"
                    ? "Anyone in the active team can open this notebook with the role on the right."
                    : "Only you and people listed above can open this notebook."}
                </div>
              </div>
            </div>

            {visibility === "team" && (
              <select
                value={teamAccess === "none" ? "run" : teamAccess}
                disabled={busy}
                onChange={(e) =>
                  void handleGeneralAccessChange("team", e.target.value as NotebookTeamAccess)
                }
                aria-label="Team member permission"
                className="h-30 px-8 rounded-control border border-line bg-canvas text-xs font-medium text-primary shrink-0"
              >
                <option value="run">Team can run (App)</option>
                <option value="editors_edit">Editors edit · Members run</option>
                <option value="edit">Team can edit (Code)</option>
              </select>
            )}
          </div>

          <div className="flex items-start gap-8 text-[11px] text-secondary pt-4 border-t border-line/60">
            <ShieldCheck className="size-14 shrink-0 text-emerald-500 mt-1" />
            <span>
              <Database className="size-11 inline mr-4 -mt-1" />
              Shared connection safety: every user executes queries with their own Harsha token.
              Read-only shared connections stay read-only even for notebook editors.
            </span>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between pt-8 border-t border-line/60">
          <Action tone="ghost" onPress={() => void handleCopyLink()}>
            {copiedLink ? (
              <Check className="size-14 text-emerald-500" />
            ) : (
              <Link2 className="size-14" />
            )}
            {copiedLink ? "Link copied" : "Copy link"}
            <Copy className="size-12 opacity-60" />
          </Action>
          <Action tone="primary" onPress={() => onOpenChange(false)}>
            Done
          </Action>
        </div>
      </div>
    </DialogShell>
  );
}
