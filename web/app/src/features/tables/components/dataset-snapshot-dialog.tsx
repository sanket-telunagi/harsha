import {
  Copy as IconCopy,
  Sparkles as IconSparkles,
} from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { GeneratedDataset, GeneratedDatasetSummary } from "../types";

export interface DatasetSnapshotDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  dataset: GeneratedDataset | GeneratedDatasetSummary | null;
  onSnapshot: (tableName: string) => void;
}

export function DatasetSnapshotDialog({
  open,
  onOpenChange,
  dataset,
  onSnapshot,
}: DatasetSnapshotDialogProps) {
  if (!dataset) return null;
  const [tableName, setTableName] = useState(`Snapshot: ${dataset.name}`);
  const columnCount = "columns" in dataset ? dataset.columns.length : dataset.columnCount;

  const handleCreate = () => {
    if (!tableName.trim()) return;
    onSnapshot(tableName.trim());
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-480">
        <DialogHeader>
          <div className="flex items-center gap-8">
            <div className="flex size-28 items-center justify-center rounded-control bg-primary text-on-action">
              <IconSparkles className="size-14" />
            </div>
            <DialogTitle>Clone as Editable Table</DialogTitle>
          </div>
          <DialogDescription className="mt-6">
            Creates an independent, mutable user table from run artifact{" "}
            <code className="font-mono text-eyebrow text-primary">{dataset.sourceRunId}</code>. The
            original generated dataset will remain completely immutable.
          </DialogDescription>
        </DialogHeader>

        <div className="py-8">
          <label className="text-caption font-medium text-secondary">New Table Name</label>
          <input
            type="text"
            value={tableName}
            onChange={(e) => setTableName(e.target.value)}
            className="mt-4 w-full rounded-control border border-line bg-canvas px-10 py-6 text-label text-primary outline-none focus:border-line-focus"
            autoFocus
          />
          <p className="mt-4 text-eyebrow text-secondary">
            Contains all {dataset.rowCount} records and {columnCount} columns from{" "}
            {dataset.environment}.
          </p>
        </div>

        <DialogFooter className="gap-6">
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button size="sm" onClick={handleCreate} disabled={!tableName.trim()}>
            <IconCopy data-icon="inline-start" /> Create Editable Copy
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
