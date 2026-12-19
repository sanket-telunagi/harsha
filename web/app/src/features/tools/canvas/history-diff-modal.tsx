import { DiffEditor } from "@monaco-editor/react";
import { History, Loader2, RotateCcw, X } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "@/components/ui/sonner";
import {
  fetchToolDiff,
  fetchToolRevisions,
  restoreToolRevision,
  type ToolDiffResponse,
  type ToolRevisionSummary,
} from "../api";

export interface HistoryDiffModalProps {
  toolId: string;
  open: boolean;
  onClose: () => void;
  onRestored: () => void;
}

export function HistoryDiffModal({ toolId, open, onClose, onRestored }: HistoryDiffModalProps) {
  const [revisions, setRevisions] = useState<ToolRevisionSummary[]>([]);
  const [fromVer, setFromVer] = useState<string>("");
  const [toVer, setToVer] = useState<string>("");
  const [mode, setMode] = useState<"script" | "layout">("script");
  const [diff, setDiff] = useState<ToolDiffResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [restoring, setRestoring] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    void fetchToolRevisions(toolId)
      .then((list) => {
        setRevisions(list);
        if (list.length >= 2 && list[0] && list[1]) {
          setToVer(String(list[0].version));
          setFromVer(String(list[1].version));
        } else if (list.length === 1 && list[0]) {
          setFromVer(String(list[0].version));
          setToVer(String(list[0].version));
        }
      })
      .catch(() => toast.error("Could not load revision history."))
      .finally(() => setLoading(false));
  }, [open, toolId]);

  useEffect(() => {
    if (!open || !fromVer || !toVer) return;
    void fetchToolDiff(toolId, fromVer, toVer)
      .then(setDiff)
      .catch(() => setDiff(null));
  }, [open, toolId, fromVer, toVer]);

  if (!open) return null;

  async function handleRestore() {
    if (!fromVer || restoring) return;
    setRestoring(true);
    try {
      await restoreToolRevision(toolId, fromVer);
      toast.success(`Restored tool to v${fromVer}.`);
      onRestored();
      onClose();
    } catch {
      toast.error("Failed to restore revision.");
    } finally {
      setRestoring(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Tool revision history and diff"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-[20px] font-[family-name:var(--font-geist)]"
    >
      <div className="flex h-[82vh] w-full max-w-[1040px] flex-col overflow-hidden rounded-[8px] border border-[#e5e5e5] bg-white shadow-xl dark:border-white/15 dark:bg-[#09090b]">
        <div className="flex items-center justify-between border-b border-[#e5e5e5] px-[16px] py-[12px] dark:border-white/15">
          <div className="flex items-center gap-[8px] text-[14px] font-semibold text-[#0a0a0a] dark:text-[#fafafa]">
            <History className="size-[16px]" />
            <span>Revision History &amp; Diff</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close history modal"
            className="rounded-[4px] p-[4px] text-[#737373] hover:bg-[#f5f5f5] hover:text-[#0a0a0a] dark:text-[#a3a3a3] dark:hover:bg-white/10 dark:hover:text-[#fafafa]"
          >
            <X className="size-[16px]" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-[10px] border-b border-[#e5e5e5] px-[16px] py-[10px] text-[13px] dark:border-white/15">
          <label className="flex items-center gap-[6px] text-[#737373] dark:text-[#a3a3a3]">
            <span>From</span>
            <select
              value={fromVer}
              onChange={(e) => setFromVer(e.target.value)}
              className="h-[30px] rounded-[6px] border border-[#e5e5e5] bg-transparent px-[8px] text-[#0a0a0a] dark:border-white/15 dark:bg-white/[0.045] dark:text-[#fafafa]"
            >
              {revisions.map((r) => (
                <option key={r.id} value={String(r.version)}>
                  v{r.version} — {r.commitMessage || "Saved"}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-[6px] text-[#737373] dark:text-[#a3a3a3]">
            <span>To</span>
            <select
              value={toVer}
              onChange={(e) => setToVer(e.target.value)}
              className="h-[30px] rounded-[6px] border border-[#e5e5e5] bg-transparent px-[8px] text-[#0a0a0a] dark:border-white/15 dark:bg-white/[0.045] dark:text-[#fafafa]"
            >
              {revisions.map((r) => (
                <option key={r.id} value={String(r.version)}>
                  v{r.version} — {r.commitMessage || "Saved"}
                </option>
              ))}
            </select>
          </label>

          <div className="ml-auto flex items-center gap-[6px]">
            <button
              type="button"
              onClick={() => setMode("script")}
              className={`h-[30px] rounded-[6px] px-[10px] text-[12px] font-medium ${
                mode === "script"
                  ? "bg-[#171717] text-[#fafafa] dark:bg-[#e5e5e5] dark:text-[#171717]"
                  : "border border-[#e5e5e5] text-[#0a0a0a] dark:border-white/15 dark:text-[#fafafa]"
              }`}
            >
              script.py
            </button>
            <button
              type="button"
              onClick={() => setMode("layout")}
              className={`h-[30px] rounded-[6px] px-[10px] text-[12px] font-medium ${
                mode === "layout"
                  ? "bg-[#171717] text-[#fafafa] dark:bg-[#e5e5e5] dark:text-[#171717]"
                  : "border border-[#e5e5e5] text-[#0a0a0a] dark:border-white/15 dark:text-[#fafafa]"
              }`}
            >
              layout.json
            </button>
            <button
              type="button"
              onClick={() => void handleRestore()}
              disabled={!fromVer || restoring}
              className="inline-flex h-[30px] cursor-pointer items-center gap-[6px] rounded-[6px] border border-[#e5e5e5] px-[10px] text-[12px] font-medium text-[#0a0a0a] hover:bg-[#f5f5f5] disabled:opacity-50 dark:border-white/15 dark:text-[#fafafa] dark:hover:bg-white/10"
            >
              {restoring ? (
                <Loader2 className="size-[13px] animate-spin" />
              ) : (
                <RotateCcw className="size-[13px]" />
              )}
              <span>Restore v{fromVer || "—"}</span>
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1">
          {loading ? (
            <div className="flex h-full items-center justify-center text-[13px] text-[#737373]">
              <Loader2 className="mr-[8px] size-[16px] animate-spin" />
              Loading revisions…
            </div>
          ) : diff ? (
            <DiffEditor
              height="100%"
              language={mode === "script" ? "python" : "json"}
              original={mode === "script" ? diff.fromBackendScript : diff.fromLayoutJson}
              modified={mode === "script" ? diff.toBackendScript : diff.toLayoutJson}
              theme="vs-dark"
              options={{ readOnly: true, renderSideBySide: true, minimap: { enabled: false } }}
            />
          ) : (
            <div className="flex h-full items-center justify-center text-[13px] text-[#737373]">
              No revisions yet. Save changes to create history snapshots.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
