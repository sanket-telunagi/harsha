import { useNavigate } from "@tanstack/react-router";
import {
  ArrowUpRight,
  Clock,
  Edit3,
  ExternalLink,
  Flag,
  Layers,
  PanelRightOpen,
  Play,
  Plus,
  Share2,
  Trash2,
  Wrench,
} from "lucide-react";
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

export interface BentoToolsTabProps {
  tools: CustomToolSummary[];
  isLoading: boolean;
  onRefresh: () => void;
  onCreateOpen: () => void;
  onLaunchModal: (toolId: string) => void;
  onLaunchNewTab: (toolId: string) => void;
  onOpenSidePanel?: (toolId: string) => void;
  onQuickCreateTimeConverter?: () => void;
  onOpenK8sPopup?: () => void;
}

export function BentoToolsTab({
  tools,
  isLoading,
  onRefresh,
  onCreateOpen,
  onLaunchModal,
  onLaunchNewTab,
  onOpenSidePanel,
  onQuickCreateTimeConverter,
  onOpenK8sPopup,
}: BentoToolsTabProps) {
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

  if (isLoading && tools.length === 0) {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-16 auto-rows-[110px]">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="rounded-xl border border-border bg-card/60 animate-pulse p-16 flex flex-col justify-between col-span-1 sm:col-span-2 row-span-2"
          >
            <div className="flex items-center gap-12">
              <div className="size-32 rounded-lg bg-muted" />
              <div className="space-y-6">
                <div className="h-14 w-120 bg-muted rounded" />
                <div className="h-10 w-80 bg-muted/60 rounded" />
              </div>
            </div>
            <div className="h-24 bg-muted/50 rounded-md w-full" />
          </div>
        ))}
      </div>
    );
  }

  if (tools.length === 0) {
    return (
      <div
        data-testid="bento-empty-state"
        className="flex flex-col items-center justify-center py-64 px-24 border border-dashed border-border rounded-xl text-center bg-card/40"
      >
        <div className="size-44 rounded-xl bg-subtle border border-line text-foreground flex items-center justify-center mb-16">
          <Layers className="size-20" />
        </div>
        <h3 className="text-base font-semibold text-foreground">No custom tools on the board</h3>
        <p className="text-xs text-muted-foreground mt-4 mb-20 max-w-400 leading-relaxed">
          Build no-AI tools by combining visual widgets, Python backend actions, or Marimo
          notebooks.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-10">
          {onOpenK8sPopup && (
            <button
              type="button"
              onClick={onOpenK8sPopup}
              data-testid="bento-open-k8s-popup-btn"
              className="inline-flex items-center gap-8 h-34 px-14 rounded-md border border-sky-500/35 bg-sky-500/10 hover:bg-sky-500/20 text-sky-700 dark:text-sky-300 text-xs font-medium transition cursor-pointer"
            >
              <Flag className="size-14" />
              Open K8s Flag Manager
            </button>
          )}
          {onQuickCreateTimeConverter && (
            <button
              type="button"
              onClick={onQuickCreateTimeConverter}
              data-testid="bento-create-time-converter-btn"
              className="inline-flex items-center gap-8 h-34 px-14 rounded-md border border-border bg-card hover:bg-muted text-foreground text-xs font-medium transition cursor-pointer"
            >
              <Clock className="size-14" />
              Quick Start: Time Converter
            </button>
          )}
          <button
            type="button"
            onClick={onCreateOpen}
            data-testid="bento-create-empty-btn"
            className="inline-flex items-center gap-8 h-34 px-16 rounded-md bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 transition cursor-pointer"
          >
            <Plus className="size-14" />
            Create Custom Tool
          </button>
        </div>
      </div>
    );
  }

  const getColSpanClass = (span: number) => {
    switch (span) {
      case 1:
        return "col-span-1";
      case 3:
        return "col-span-1 sm:col-span-2 lg:col-span-3";
      case 4:
        return "col-span-1 sm:col-span-2 lg:col-span-4";
      case 2:
      default:
        return "col-span-1 sm:col-span-2";
    }
  };

  const getRowSpanClass = (span: number) => {
    switch (span) {
      case 1:
        return "row-span-1 min-h-[144px]";
      case 3:
        return "row-span-2 min-h-[212px]";
      case 2:
      default:
        return "row-span-2 min-h-[188px]";
    }
  };

  const handleTileClick = (tool: CustomToolSummary) => {
    const mode = tool.defaultLaunchMode ?? tool.default_launch_mode ?? "glance";
    if (mode === "modal") {
      onLaunchModal(tool.id);
    } else if (mode === "new_tab") {
      onLaunchNewTab(tool.id);
    } else {
      navigate({ to: "/tools/$toolId", params: { toolId: tool.id } });
    }
  };

  return (
    <>
      <div
        data-testid="bento-tools-grid"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-16 auto-rows-[104px] grid-flow-dense"
      >
        {tools.map((tool) => {
          const colSpan = Math.min(Math.max(tool.gridColSpan ?? tool.grid_col_span ?? 2, 1), 4);
          const rowSpan = Math.min(Math.max(tool.gridRowSpan ?? tool.grid_row_span ?? 2, 1), 3);
          const canEdit = Boolean(tool.canEdit ?? tool.can_edit);
          const isOwner = Boolean(tool.isOwner ?? tool.is_owner);
          const launchMode = tool.defaultLaunchMode ?? tool.default_launch_mode ?? "glance";
          const IconComponent = TOOL_ICON_MAP[tool.icon] || Wrench;

          return (
            <div
              key={tool.id}
              data-testid={`bento-card-${tool.id}`}
              onClick={() => handleTileClick(tool)}
              className={`group rounded-xl border border-border bg-card hover:border-line-selected/60 hover:shadow-sm transition-[color,background-color,border-color,opacity,transform] duration-150 flex flex-col justify-between overflow-hidden p-16 cursor-pointer ${getColSpanClass(
                colSpan,
              )} ${getRowSpanClass(rowSpan)}`}
            >
              {/* Tile Header */}
              <div className="flex items-start justify-between gap-10">
                <div className="flex items-start gap-10 min-w-0">
                  <div className="size-34 rounded-lg bg-subtle border border-line text-foreground flex items-center justify-center shrink-0">
                    <IconComponent className="size-16" />
                  </div>
                  <div className="min-w-0">
                    <h4 className="font-semibold text-sm text-foreground truncate group-hover:text-accent-primary transition-colors">
                      {tool.name}
                    </h4>
                    <div className="flex items-center gap-6 mt-4">
                      <ToolVisibilityBadge visibility={tool.visibility} />
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {`${colSpan}x${rowSpan}`}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Quick Actions */}
                <div
                  className="flex items-center gap-2 shrink-0 opacity-80 group-hover:opacity-100 transition-opacity"
                  onClick={(e) => e.stopPropagation()}
                >
                  {onOpenSidePanel && (
                    <button
                      type="button"
                      onClick={() => onOpenSidePanel(tool.id)}
                      data-testid={`bento-side-${tool.id}`}
                      className="size-28 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center transition"
                      title="Open Side-by-Side"
                    >
                      <PanelRightOpen className="size-14" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onLaunchModal(tool.id)}
                    data-testid={`bento-popup-${tool.id}`}
                    className="size-28 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center transition"
                    title="Open in Popup Modal"
                  >
                    <ArrowUpRight className="size-14" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onLaunchNewTab(tool.id)}
                    data-testid={`bento-newtab-${tool.id}`}
                    className="size-28 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center transition"
                    title="Open in New Tab"
                  >
                    <ExternalLink className="size-13" />
                  </button>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() =>
                        navigate({
                          to: "/tools/$toolId/edit",
                          params: { toolId: tool.id },
                        })
                      }
                      data-testid={`bento-edit-${tool.id}`}
                      className="size-28 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center transition"
                      title="Edit Canvas"
                    >
                      <Edit3 className="size-13" />
                    </button>
                  )}
                  {isOwner && (
                    <>
                      <button
                        type="button"
                        onClick={() => setSharingTool(tool)}
                        className="size-28 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center transition"
                        title="Share & Permissions"
                      >
                        <Share2 className="size-13" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeletingTool(tool)}
                        className="size-28 rounded-md hover:bg-destructive/10 text-muted-foreground hover:text-destructive flex items-center justify-center transition"
                        title="Delete Tool"
                      >
                        <Trash2 className="size-13" />
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Description */}
              <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed my-8">
                {tool.description || "Custom modular workspace tool."}
              </p>

              {/* Tile Footer */}
              <div className="flex items-center justify-between pt-10 border-t border-border/60 text-[11px] text-muted-foreground">
                <div className="flex items-center gap-8">
                  <span className="inline-flex items-center gap-4">
                    <Clock className="size-11" />
                    {formatToolUpdatedAt(tool.updatedAt ?? tool.updated_at)}
                  </span>
                  <span className="text-[11px] text-muted-foreground/80">
                    {launchMode === "modal"
                      ? "Modal"
                      : launchMode === "new_tab"
                        ? "New tab"
                        : "Fullscreen"}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleTileClick(tool);
                  }}
                  className="inline-flex items-center gap-4 px-8 h-26 rounded-md bg-subtle hover:bg-primary hover:text-primary-foreground text-foreground font-medium text-xs transition cursor-pointer"
                >
                  <Play className="size-11 fill-current" />
                  Open
                </button>
              </div>
            </div>
          );
        })}
      </div>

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
    </>
  );
}

export default BentoToolsTab;
