import { Flag, Maximize2, Minimize2, X } from "lucide-react";
import { useState } from "react";
import { UiSdkModal } from "@/components/ui-sdk/dialog";
import { k8sFlagsApi } from "./api";
import { K8sConfigMapFlagsWidget } from "./k8s-flags-workbench";

export interface K8sFlagsPopupModalProps {
  open: boolean;
  onClose: () => void;
}

/**
 * Dedicated maximizable popup tool modal for Kubernetes ConfigMap Flag Manager,
 * powered by Vercel Labs UI SDK (@ui-sdk/react/dialog).
 */
export function K8sFlagsPopupModal({ open, onClose }: K8sFlagsPopupModalProps) {
  const [isMaximized, setIsMaximized] = useState(false);

  if (!open) return null;

  const handleClose = () => {
    void k8sFlagsApi.disconnect({}).catch(() => {});
    onClose();
  };

  return (
    <UiSdkModal
      open={open}
      onOpenChange={(next) => {
        if (!next) handleClose();
      }}
      title="Kubernetes ConfigMap Flag Manager"
      description="Inspect and toggle Kubernetes ConfigMap flags across cluster namespaces"
      isMaximized={isMaximized}
      modalTestId="k8s-flags-popup-modal"
    >
      {/* Unified Modal Header */}
      <div className="h-48 border-b border-border/80 bg-card px-16 flex items-center justify-between shrink-0 select-none">
        <div className="flex items-center gap-10 min-w-0">
          <div className="size-28 rounded-md bg-emerald-500/12 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0 shadow-xs">
            <Flag className="size-14" />
          </div>
          <div className="flex items-center gap-8 min-w-0">
            <h2 className="text-sm font-semibold text-foreground truncate">
              Kubernetes ConfigMap Flag Manager
            </h2>
            <span className="px-6 py-1 rounded-full bg-emerald-500/10 text-[10px] font-mono text-emerald-600 dark:text-emerald-400 border border-emerald-500/25 shrink-0">
              UI SDK · Popup
            </span>
          </div>
        </div>

        <div className="flex items-center gap-4 shrink-0">
          <button
            type="button"
            onClick={() => setIsMaximized((prev) => !prev)}
            data-testid="k8s-popup-maximize-btn"
            className="size-28 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center transition cursor-pointer"
            title={isMaximized ? "Restore size" : "Maximize dialog"}
          >
            {isMaximized ? <Minimize2 className="size-14" /> : <Maximize2 className="size-14" />}
          </button>
          <button
            type="button"
            onClick={handleClose}
            data-testid="k8s-popup-close-btn"
            className="size-28 rounded-md hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center transition cursor-pointer"
            title="Close popup (releases tunnel & polling)"
          >
            <X className="size-15" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-16 bg-canvas/50">
        <K8sConfigMapFlagsWidget id="k8s_popup_workbench" density="expanded" />
      </div>
    </UiSdkModal>
  );
}
