import {
  Code2,
  Database,
  ExternalLink,
  FileCode2,
  Loader2,
  Maximize2,
  PanelTopOpen,
  Play,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "@/components/ui/sonner";
import {
  fetchToolNotebook,
  setToolStorageMode,
  type ToolNotebookResponse,
  type ToolStorageMode,
} from "../api";

export interface MarimoNotebookPanelProps {
  toolId: string;
  open: boolean;
  onClose: () => void;
}

export function MarimoNotebookPanel({ toolId, open, onClose }: MarimoNotebookPanelProps) {
  const [data, setData] = useState<ToolNotebookResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [view, setView] = useState<"modal" | "popover">("modal");
  const [uiMode, setUiMode] = useState<"edit" | "run">("edit");

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    void fetchToolNotebook(toolId)
      .then(setData)
      .catch(() => toast.error("Could not load marimo notebook."))
      .finally(() => setLoading(false));
  }, [open, toolId]);

  if (!open) return null;

  async function handleToggle(mode: ToolStorageMode) {
    if (!data || data.storageMode === mode || switching) return;
    setSwitching(true);
    try {
      const updated = await setToolStorageMode(toolId, mode);
      setData(updated);
      toast.success(
        mode === "notebook"
          ? "Moved tool to .py notebook file (default)."
          : "Moved tool into private SQLite database.",
      );
    } catch {
      toast.error("Failed to switch storage mode.");
    } finally {
      setSwitching(false);
    }
  }

  const mountUrl = `/api/marimo/tools/${encodeURIComponent(toolId)}/${uiMode}/`;

  return (
    <div
      role="dialog"
      aria-modal={view === "modal"}
      aria-label="Marimo app runner"
      className={
        view === "modal"
          ? "fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-[20px] font-[family-name:var(--font-geist)]"
          : "fixed right-[20px] bottom-[20px] z-50 font-[family-name:var(--font-geist)]"
      }
    >
      <div
        className={
          view === "modal"
            ? "flex h-[84vh] w-full max-w-[1120px] flex-col overflow-hidden rounded-[8px] border border-[#e5e5e5] bg-white shadow-xl dark:border-white/15 dark:bg-[#09090b]"
            : "flex h-[460px] w-[620px] flex-col overflow-hidden rounded-[8px] border border-[#e5e5e5] bg-white shadow-2xl dark:border-white/15 dark:bg-[#09090b]"
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-[8px] border-b border-[#e5e5e5] px-[14px] py-[10px] dark:border-white/15">
          <div className="flex flex-wrap items-center gap-[10px]">
            <span className="text-[13px] font-semibold text-[#0a0a0a] dark:text-[#fafafa]">
              Marimo App (In-Process)
            </span>
            <div
              role="radiogroup"
              aria-label="Marimo UI mode"
              className="inline-flex items-center rounded-[6px] border border-[#e5e5e5] p-[2px] text-[12px] dark:border-white/15"
            >
              <button
                type="button"
                role="radio"
                aria-checked={uiMode === "edit"}
                onClick={() => setUiMode("edit")}
                className={`inline-flex h-[24px] cursor-pointer items-center gap-[5px] rounded-[4px] px-[8px] font-medium transition-colors ${
                  uiMode === "edit"
                    ? "bg-[#171717] text-[#fafafa] dark:bg-[#e5e5e5] dark:text-[#171717]"
                    : "text-[#737373] hover:text-[#0a0a0a] dark:text-[#a3a3a3] dark:hover:text-[#fafafa]"
                }`}
              >
                <Code2 className="size-[12px]" />
                <span>Edit</span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={uiMode === "run"}
                onClick={() => setUiMode("run")}
                className={`inline-flex h-[24px] cursor-pointer items-center gap-[5px] rounded-[4px] px-[8px] font-medium transition-colors ${
                  uiMode === "run"
                    ? "bg-[#171717] text-[#fafafa] dark:bg-[#e5e5e5] dark:text-[#171717]"
                    : "text-[#737373] hover:text-[#0a0a0a] dark:text-[#a3a3a3] dark:hover:text-[#fafafa]"
                }`}
              >
                <Play className="size-[12px]" />
                <span>Run App</span>
              </button>
            </div>
            <div
              role="radiogroup"
              aria-label="Notebook storage mode"
              className="inline-flex items-center rounded-[6px] border border-[#e5e5e5] p-[2px] text-[12px] dark:border-white/15"
            >
              <button
                type="button"
                role="radio"
                aria-checked={(data?.storageMode ?? "notebook") === "notebook"}
                disabled={switching || loading}
                onClick={() => void handleToggle("notebook")}
                className={`inline-flex h-[24px] cursor-pointer items-center gap-[5px] rounded-[4px] px-[8px] font-medium transition-colors ${
                  (data?.storageMode ?? "notebook") === "notebook"
                    ? "bg-[#171717] text-[#fafafa] dark:bg-[#e5e5e5] dark:text-[#171717]"
                    : "text-[#737373] hover:text-[#0a0a0a] dark:text-[#a3a3a3] dark:hover:text-[#fafafa]"
                }`}
              >
                <FileCode2 className="size-[12px]" />
                <span>Notebook</span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={data?.storageMode === "sqlite"}
                disabled={switching || loading}
                onClick={() => void handleToggle("sqlite")}
                className={`inline-flex h-[24px] cursor-pointer items-center gap-[5px] rounded-[4px] px-[8px] font-medium transition-colors ${
                  data?.storageMode === "sqlite"
                    ? "bg-[#171717] text-[#fafafa] dark:bg-[#e5e5e5] dark:text-[#171717]"
                    : "text-[#737373] hover:text-[#0a0a0a] dark:text-[#a3a3a3] dark:hover:text-[#fafafa]"
                }`}
              >
                <Database className="size-[12px]" />
                <span>SQLite</span>
              </button>
            </div>
          </div>

          <div className="flex items-center gap-[4px]">
            <button
              type="button"
              onClick={() => setView((v) => (v === "modal" ? "popover" : "modal"))}
              title={view === "modal" ? "Switch to popover" : "Expand to modal"}
              aria-label={view === "modal" ? "Switch to popover" : "Expand to modal"}
              className="rounded-[4px] p-[5px] text-[#737373] hover:bg-[#f5f5f5] hover:text-[#0a0a0a] dark:text-[#a3a3a3] dark:hover:bg-white/10 dark:hover:text-[#fafafa]"
            >
              {view === "modal" ? (
                <PanelTopOpen className="size-[15px]" />
              ) : (
                <Maximize2 className="size-[15px]" />
              )}
            </button>
            <button
              type="button"
              onClick={() => window.open(mountUrl, "_blank", "noopener,noreferrer")}
              title="Open in new browser tab"
              aria-label="Open marimo app in new tab"
              className="rounded-[4px] p-[5px] text-[#737373] hover:bg-[#f5f5f5] hover:text-[#0a0a0a] dark:text-[#a3a3a3] dark:hover:bg-white/10 dark:hover:text-[#fafafa]"
            >
              <ExternalLink className="size-[15px]" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close marimo runner"
              className="rounded-[4px] p-[5px] text-[#737373] hover:bg-[#f5f5f5] hover:text-[#0a0a0a] dark:text-[#a3a3a3] dark:hover:bg-white/10 dark:hover:text-[#fafafa]"
            >
              <X className="size-[15px]" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 bg-white dark:bg-[#09090b]">
          {loading ? (
            <div className="flex h-full items-center justify-center gap-[8px] text-[13px] text-[#737373]">
              <Loader2 className="size-[16px] animate-spin" />
              <span>Starting in-process marimo app…</span>
            </div>
          ) : (
            <iframe
              key={`${toolId}-${uiMode}-${data?.storageMode ?? "notebook"}`}
              title="Embedded Marimo App"
              src={mountUrl}
              sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-popups allow-modals allow-clipboard-read allow-clipboard-write"
              allow="clipboard-read; clipboard-write"
              className="h-full w-full border-0"
            />
          )}
        </div>
      </div>
    </div>
  );
}
