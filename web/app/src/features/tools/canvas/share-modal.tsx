import {
  AlertCircle,
  ChevronDown,
  Globe,
  Lock,
  Plus,
  Share2,
  Trash2,
  Users,
  X,
} from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/sonner";
import {
  fetchToolShares,
  grantToolShare,
  revokeToolShare,
  type SharePermission,
  type ShareSummary,
  type ToolVisibility,
  updateCustomTool,
} from "../api";

export interface ShareModalProps {
  toolId: string | null;
  toolName?: string;
  currentVisibility?: ToolVisibility;
  isOpen: boolean;
  onClose: () => void;
  onVisibilityChange?: (visibility: ToolVisibility) => void;
}

export function ShareModal({
  toolId,
  toolName = "Custom Tool",
  currentVisibility = "private",
  isOpen,
  onClose,
  onVisibilityChange,
}: ShareModalProps) {
  const [shares, setShares] = useState<ShareSummary[]>([]);
  const [visibility, setVisibility] = useState<ToolVisibility>(currentVisibility);
  const [isLoading, setIsLoading] = useState(false);
  const [targetUserId, setTargetUserId] = useState("");
  const [permission, setPermission] = useState<SharePermission>("read");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    setVisibility(currentVisibility);
  }, [currentVisibility]);

  useEffect(() => {
    if (!isOpen || !toolId) return;
    void loadShares();
  }, [isOpen, toolId]);

  const loadShares = async () => {
    if (!toolId) return;
    setIsLoading(true);
    setError(null);
    try {
      const data = await fetchToolShares(toolId);
      setShares(data);
    } catch (err: any) {
      setError(err?.message || "Failed to load tool shares");
    } finally {
      setIsLoading(false);
    }
  };

  const handleGrantShare = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!toolId || !targetUserId.trim()) return;
    setIsSubmitting(true);
    setError(null);
    try {
      const target = targetUserId.trim();
      await grantToolShare(toolId, {
        user_id: target,
        permission,
      });
      toast.success(`Access granted to ${target}`);
      setTargetUserId("");
      await loadShares();
    } catch (err: any) {
      const errMsg = err?.message || "Failed to grant share permission";
      setError(errMsg);
      toast.error(errMsg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRevokeShare = async (userId: string) => {
    if (!toolId) return;
    try {
      await revokeToolShare(toolId, userId);
      toast.info("Share permission revoked");
      await loadShares();
    } catch (err: any) {
      const errMsg = err?.message || "Failed to revoke share permission";
      setError(errMsg);
      toast.error(errMsg);
    }
  };

  const handleVisibilityChange = async (newVis: ToolVisibility) => {
    if (!toolId) return;
    setVisibility(newVis);
    try {
      await updateCustomTool(toolId, { visibility: newVis });
      toast.success(`Tool visibility updated to ${newVis}`);
      onVisibilityChange?.(newVis);
    } catch (err: any) {
      const errMsg = err?.message || "Failed to update visibility";
      setError(errMsg);
      toast.error(errMsg);
    }
  };

  if (!isOpen || !toolId) return null;

  return (
    <div
      data-testid="share-tool-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-16 animate-in fade-in duration-200"
    >
      <div className="relative w-full max-w-500 rounded-xl border border-border bg-card text-card-foreground shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-20 py-16 bg-muted/20">
          <div className="flex items-center gap-10">
            <div className="size-32 rounded-lg bg-primary/10 text-primary flex items-center justify-center">
              <Share2 className="size-16" />
            </div>
            <div>
              <h2 className="text-sm font-semibold leading-tight">Share "{toolName}"</h2>
              <p className="text-[11px] text-muted-foreground mt-2">
                Manage access permissions and team visibility.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-6 text-muted-foreground hover:bg-muted hover:text-foreground transition"
          >
            <X className="size-16" />
          </button>
        </div>

        <div className="p-20 overflow-y-auto flex flex-col gap-20">
          {error && (
            <div className="flex items-center gap-8 text-xs text-destructive p-8 rounded bg-destructive/10 border border-destructive/20 font-medium">
              <AlertCircle className="size-14 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Visibility Scope */}
          <div className="flex flex-col gap-8">
            <label className="text-xs font-semibold text-foreground">Visibility Scope</label>
            <div className="grid grid-cols-2 gap-8">
              <button
                type="button"
                onClick={() => handleVisibilityChange("private")}
                className={`p-10 rounded-lg border text-left flex flex-col gap-2 transition ${
                  visibility === "private"
                    ? "border-primary bg-primary/5 text-foreground"
                    : "border-border hover:bg-muted/40 text-muted-foreground"
                }`}
              >
                <div className="flex items-center gap-6 font-semibold text-xs">
                  <Lock className="size-12 text-amber-500" />
                  Private
                </div>
                <span className="text-[10px] text-muted-foreground">
                  Only you and explicit shares
                </span>
              </button>

              <button
                type="button"
                onClick={() => handleVisibilityChange("team")}
                className={`p-10 rounded-lg border text-left flex flex-col gap-2 transition ${
                  visibility === "team"
                    ? "border-primary bg-primary/5 text-foreground"
                    : "border-border hover:bg-muted/40 text-muted-foreground"
                }`}
              >
                <div className="flex items-center gap-6 font-semibold text-xs">
                  <Users className="size-12 text-blue-500" />
                  Team
                </div>
                <span className="text-[10px] text-muted-foreground">All active team members</span>
              </button>
            </div>
          </div>

          {/* Add User Share Form */}
          <form onSubmit={handleGrantShare} className="flex flex-col gap-8">
            <label className="text-xs font-semibold text-foreground">Share with User</label>
            <div className="flex items-center gap-8">
              <input
                type="text"
                value={targetUserId}
                onChange={(e) => setTargetUserId(e.target.value)}
                placeholder="User ID or Email..."
                required
                className="flex-1 h-34 px-10 text-xs rounded-md border border-input bg-background focus:outline-none focus:ring-1 focus:ring-ring"
              />

              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <button
                      type="button"
                      className="h-34 px-10 text-xs rounded-md border border-input bg-background font-medium flex items-center gap-6 hover:bg-muted/40 transition cursor-pointer"
                    >
                      <span>{permission === "edit" ? "Can Edit" : "Can View"}</span>
                      <ChevronDown className="size-12 text-muted-foreground" />
                    </button>
                  }
                />
                <DropdownMenuContent
                  align="end"
                  className="w-36 bg-card border border-border shadow-xl"
                >
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>Permission</DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    <DropdownMenuRadioGroup
                      value={permission}
                      onValueChange={(val) => setPermission(val as SharePermission)}
                    >
                      <DropdownMenuRadioItem value="read" closeOnClick>
                        Can View
                      </DropdownMenuRadioItem>
                      <DropdownMenuRadioItem value="edit" closeOnClick>
                        Can Edit
                      </DropdownMenuRadioItem>
                    </DropdownMenuRadioGroup>
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>

              <button
                type="submit"
                disabled={isSubmitting || !targetUserId.trim()}
                data-testid="grant-share-btn"
                className="inline-flex items-center gap-4 h-34 px-12 rounded-md bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 disabled:opacity-50 transition"
              >
                <Plus className="size-12" />
                Share
              </button>
            </div>
          </form>

          {/* Active Shares List */}
          <div className="flex flex-col gap-8">
            <span className="text-xs font-semibold text-foreground">
              Direct User Grants ({shares.length})
            </span>

            {isLoading ? (
              <div className="text-xs text-muted-foreground py-12 text-center animate-pulse">
                Loading active shares...
              </div>
            ) : shares.length === 0 ? (
              <div className="text-xs text-muted-foreground/70 py-12 text-center border border-dashed border-border rounded-lg">
                No direct shares granted yet.
              </div>
            ) : (
              <div className="flex flex-col gap-6">
                {shares.map((share) => (
                  <div
                    key={share.user_id}
                    className="flex items-center justify-between p-8 px-12 rounded-lg border border-border bg-card/60 text-xs"
                  >
                    <div className="flex flex-col">
                      <span className="font-semibold text-foreground">
                        {share.user_full_name || share.user_email || share.user_id}
                      </span>
                      {share.user_email && (
                        <span className="text-[10px] text-muted-foreground">
                          {share.user_email}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-8">
                      <span className="text-[10px] px-6 py-1 rounded bg-muted text-muted-foreground font-mono uppercase">
                        {share.permission}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRevokeShare(share.user_id)}
                        title="Revoke access"
                        className="p-4 text-muted-foreground hover:text-destructive transition"
                      >
                        <Trash2 className="size-12" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="border-t border-border px-20 py-12 bg-muted/20 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="h-32 px-16 rounded-md border border-border bg-background hover:bg-muted text-xs font-medium transition"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

export default ShareModal;
