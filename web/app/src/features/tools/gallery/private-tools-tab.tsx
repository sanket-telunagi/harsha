import { useNavigate } from "@tanstack/react-router";
import { Clock, Edit3, PanelRightOpen, Play, Plus, Share2, Trash2, Wrench } from "lucide-react";
import { useState } from "react";
import { toast } from "@/components/ui/sonner";
import { type CustomToolSummary, deleteCustomTool } from "../api";
import { ShareModal } from "../canvas/share-modal";
import {
  DeleteToolAlertDialog,
  formatToolUpdatedAt,
  TOOL_ICON_MAP,
  ToolVisibilityBadge,
} from "./tool-card-shared";

export interface PrivateToolsTabProps {
  tools: CustomToolSummary[];
  isLoading: boolean;
  onRefresh: () => void;
  onCreateOpen: () => void;
  onOpenSidePanel?: (toolId: string) => void;
}

export function PrivateToolsTab({
  tools,
  isLoading,
  onRefresh,
  onCreateOpen,
  onOpenSidePanel,
}: PrivateToolsTabProps) {
  const navigate = useNavigate();
  const [sharingTool, setSharingTool] = useState<CustomToolSummary | null>(null);
  const [deletingTool, setDeletingTool] = useState<CustomToolSummary | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  const confirmDelete = async () => {
    if (!deletingTool) return;
    setDeletingBusy(true);
    try {
      await deleteCustomTool(deletingTool.id);
      toast.success(`Deleted "${deletingTool.name}"`);
      setDeletingTool(null);
      onRefresh();
    } catch (err: any) {
      toast.error(err?.message || "Failed to delete tool");
    } finally {
      setDeletingBusy(false);
    }
  };

  if (isLoading) {
    return (
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-16 animate-pulse">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-160 rounded-xl border border-border bg-muted/20" />
        ))}
      </div>
    );
  }

  if (tools.length === 0) {
    return (
      <div
        data-testid="private-tools-empty-state"
        className="flex flex-col items-center justify-center p-48 text-center border border-dashed border-border rounded-xl bg-card/40"
      >
        <div className="size-44 rounded-xl bg-subtle border border-line flex items-center justify-center text-foreground mb-16">
          <Wrench className="size-20" />
        </div>
        <h3 className="text-base font-semibold text-foreground">No Custom Tools Yet</h3>
        <p className="text-xs text-muted-foreground max-w-360 mt-6 mb-20 leading-relaxed">
          Create completely private custom tools combining SQL queries, HTTP endpoints, system
          metrics, and Python/Marimo apps.
        </p>
        <button
          type="button"
          onClick={onCreateOpen}
          data-testid="create-first-tool-button"
          className="inline-flex items-center gap-8 h-34 px-16 rounded-md bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 transition cursor-pointer"
        >
          <Plus className="size-14" />
          Create Your First Tool
        </button>
      </div>
    );
  }

  return (
    <div
      data-testid="private-tools-grid"
      className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-16"
    >
      {tools.map((tool) => {
        const IconComponent = TOOL_ICON_MAP[tool.icon] || Wrench;
        const canEdit = Boolean(tool.canEdit ?? tool.can_edit);
        const isOwner = Boolean(tool.isOwner ?? tool.is_owner);

        return (
          <div
            key={tool.id}
            data-testid={`custom-tool-card-${tool.id}`}
            onClick={() => navigate({ to: "/tools/$toolId", params: { toolId: tool.id } })}
            className="group relative flex flex-col justify-between p-16 rounded-xl border border-border bg-card hover:border-line-selected/60 hover:shadow-sm transition cursor-pointer"
          >
            <div>
              <div className="flex items-start justify-between gap-12 mb-12">
                <div className="flex items-center gap-10 min-w-0">
                  <div className="size-34 rounded-lg bg-subtle border border-line text-foreground flex items-center justify-center shrink-0">
                    <IconComponent className="size-16" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-semibold text-sm leading-tight text-foreground truncate group-hover:text-accent-primary transition">
                      {tool.name}
                    </h3>
                    <div className="flex items-center gap-6 mt-4">
                      <ToolVisibilityBadge visibility={tool.visibility} />
                    </div>
                  </div>
                </div>
              </div>

              <p className="text-xs text-muted-foreground line-clamp-2 mb-16 leading-relaxed">
                {tool.description || "No description provided."}
              </p>
            </div>

            <div className="pt-12 border-t border-border/60 flex items-center justify-between gap-8">
              <div className="flex items-center gap-4 text-[11px] text-muted-foreground">
                <Clock className="size-12" />
                <span>{formatToolUpdatedAt(tool.updatedAt ?? tool.updated_at)}</span>
              </div>

              <div className="flex items-center gap-4" onClick={(e) => e.stopPropagation()}>
                {onOpenSidePanel && (
                  <button
                    type="button"
                    onClick={() => onOpenSidePanel(tool.id)}
                    data-testid={`side-tool-btn-${tool.id}`}
                    title="Open Side-by-Side"
                    className="size-28 rounded-md border border-border hover:bg-muted flex items-center justify-center transition text-muted-foreground hover:text-foreground"
                  >
                    <PanelRightOpen className="size-13" />
                  </button>
                )}

                {canEdit && (
                  <button
                    type="button"
                    onClick={() =>
                      navigate({ to: "/tools/$toolId/edit", params: { toolId: tool.id } })
                    }
                    title="Edit Visual Canvas"
                    className="size-28 rounded-md border border-border hover:bg-muted flex items-center justify-center transition text-muted-foreground hover:text-foreground"
                  >
                    <Edit3 className="size-13" />
                  </button>
                )}

                {isOwner && (
                  <>
                    <button
                      type="button"
                      onClick={() => setSharingTool(tool)}
                      title="Share Tool & Permissions"
                      className="size-28 rounded-md border border-border hover:bg-muted flex items-center justify-center transition text-muted-foreground hover:text-foreground"
                    >
                      <Share2 className="size-13" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setDeletingTool(tool)}
                      title="Delete Tool"
                      className="size-28 rounded-md border border-border hover:bg-destructive/10 hover:text-destructive hover:border-destructive/30 flex items-center justify-center transition text-muted-foreground"
                    >
                      <Trash2 className="size-13" />
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={() => navigate({ to: "/tools/$toolId", params: { toolId: tool.id } })}
                  title="Launch Tool"
                  className="inline-flex items-center gap-4 h-28 px-10 rounded-md border border-border bg-subtle hover:bg-primary hover:text-primary-foreground hover:border-primary text-xs font-medium transition text-foreground"
                >
                  <Play className="size-11 fill-current" />
                  Open
                </button>
              </div>
            </div>
          </div>
        );
      })}

      {sharingTool && (
        <ShareModal
          toolId={sharingTool.id}
          toolName={sharingTool.name}
          currentVisibility={sharingTool.visibility}
          isOpen={true}
          onClose={() => setSharingTool(null)}
          onVisibilityChange={() => onRefresh()}
        />
      )}

      <DeleteToolAlertDialog
        toolName={deletingTool?.name || ""}
        open={Boolean(deletingTool)}
        busy={deletingBusy}
        onOpenChange={(open) => {
          if (!open) setDeletingTool(null);
        }}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
}

export default PrivateToolsTab;
