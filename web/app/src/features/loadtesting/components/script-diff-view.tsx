import { Check, Copy, GitCompareArrows, RotateCcw } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { computeLineDiff, diffStats } from "../lib/line-diff";

export interface ScriptDiffViewProps {
  /** Historical snapshot script saved with the run. */
  snapshotScript: string;
  snapshotLabel: string;
  /** Current buffer script in the editor. */
  currentScript: string;
  currentLabel: string;
  onRestoreSnapshot?: () => void;
}

/**
 * Lightweight line-by-line unified diff comparing a past run's exact snapshot
 * against the active editor buffer. Zero heavy editor dependency.
 */
export function ScriptDiffView({
  snapshotScript,
  snapshotLabel,
  currentScript,
  currentLabel,
  onRestoreSnapshot,
}: ScriptDiffViewProps) {
  const [onlyChanges, setOnlyChanges] = useState(false);
  const [copied, setCopied] = useState(false);

  const lines = useMemo(
    () => computeLineDiff(snapshotScript, currentScript),
    [snapshotScript, currentScript],
  );
  const stats = useMemo(() => diffStats(lines), [lines]);
  const identical = stats.added === 0 && stats.removed === 0;

  const displayed = useMemo(() => {
    if (!onlyChanges) return lines;
    const keep = new Set<number>();
    lines.forEach((line, i) => {
      if (line.kind !== "same") {
        for (let k = Math.max(0, i - 2); k <= Math.min(lines.length - 1, i + 2); k++) {
          keep.add(k);
        }
      }
    });
    return lines.filter((_, i) => keep.has(i));
  }, [lines, onlyChanges]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-8 border-b border-line bg-subtle/30 px-12 py-6 text-caption">
        <div className="flex min-w-0 items-center gap-8">
          <GitCompareArrows className="size-13 shrink-0 text-secondary" />
          <span className="truncate font-mono text-secondary" title={snapshotLabel}>
            {snapshotLabel}
          </span>
          <span className="text-secondary/60">→</span>
          <span className="truncate font-mono font-medium text-primary" title={currentLabel}>
            {currentLabel}
          </span>
          {identical ? (
            <Badge variant="good" className="font-mono text-[10px]">
              Identical
            </Badge>
          ) : (
            <span className="inline-flex items-center gap-6 font-mono text-[10.5px] tabular-nums">
              <span className="rounded bg-emerald-500/12 px-5 py-1 font-semibold text-emerald-700 dark:text-emerald-300">
                +{stats.added}
              </span>
              <span className="rounded bg-rose-500/12 px-5 py-1 font-semibold text-rose-700 dark:text-rose-300">
                −{stats.removed}
              </span>
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-4">
          {!identical && (
            <button
              type="button"
              aria-pressed={onlyChanges}
              onClick={() => setOnlyChanges((v) => !v)}
              className={cn(
                "lt-toolbar-btn border border-transparent px-8 text-[11px] font-medium",
                onlyChanges && "border-line bg-canvas text-primary",
              )}
            >
              Changes only
            </button>
          )}
          <Button
            variant="outline"
            size="xs"
            className="h-22 border-line"
            onClick={async () => {
              await navigator.clipboard.writeText(snapshotScript);
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1200);
            }}
          >
            {copied ? <Check className="size-11 text-emerald-500" /> : <Copy className="size-11" />}
            Copy snapshot
          </Button>
          {onRestoreSnapshot && !identical && (
            <Button variant="secondary" size="xs" className="h-22" onClick={onRestoreSnapshot}>
              <RotateCcw className="size-11" /> Restore to editor
            </Button>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto font-mono text-[11.5px] leading-[1.6]">
        {displayed.map((line, i) => (
          <div
            key={i}
            className={cn(
              "flex min-w-max border-b border-transparent px-8",
              line.kind === "add" && "bg-emerald-500/10 text-emerald-900 dark:text-emerald-200",
              line.kind === "remove" && "bg-rose-500/10 text-rose-900 dark:text-rose-200",
              line.kind === "same" && "text-primary/85",
            )}
          >
            <span className="w-34 shrink-0 select-none pr-6 text-right tabular-nums text-secondary/60">
              {line.oldLine ?? ""}
            </span>
            <span className="w-34 shrink-0 select-none pr-6 text-right tabular-nums text-secondary/60">
              {line.newLine ?? ""}
            </span>
            <span
              className={cn(
                "w-16 shrink-0 select-none font-bold",
                line.kind === "add" && "text-emerald-600 dark:text-emerald-400",
                line.kind === "remove" && "text-rose-600 dark:text-rose-400",
              )}
            >
              {line.kind === "add" ? "+" : line.kind === "remove" ? "−" : " "}
            </span>
            <span className="whitespace-pre pr-16">{line.text || " "}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
