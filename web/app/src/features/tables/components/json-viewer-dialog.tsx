import {
  Check as IconCheck,
  Copy as IconCopy,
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

export interface JsonViewerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  data: Record<string, unknown> | unknown[] | null;
  readOnly?: boolean;
  onSave?: (updated: Record<string, unknown> | unknown[]) => void;
}

export function JsonViewerDialog({
  open,
  onOpenChange,
  title = "JSON Inspector",
  data,
  readOnly = false,
  onSave,
}: JsonViewerDialogProps) {
  const [copied, setCopied] = useState(false);
  const [rawText, setRawText] = useState(() => (data ? JSON.stringify(data, null, 2) : "{}"));
  const [parseError, setParseError] = useState<string | null>(null);

  const handleCopy = () => {
    void navigator.clipboard.writeText(rawText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleSave = () => {
    try {
      const parsed = JSON.parse(rawText) as Record<string, unknown> | unknown[];
      onSave?.(parsed);
      onOpenChange(false);
    } catch (err: unknown) {
      setParseError(err instanceof Error ? err.message : "Invalid JSON syntax");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-640">
        <DialogHeader>
          <div className="flex items-center justify-between pr-24">
            <DialogTitle>{title}</DialogTitle>
            <Button variant="outline" size="xs" onClick={handleCopy}>
              {copied ? (
                <IconCheck data-icon="inline-start" className="text-emerald-500" />
              ) : (
                <IconCopy data-icon="inline-start" />
              )}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
          <DialogDescription>
            Structured JSON value representation.{" "}
            {readOnly ? "View only." : "Edit and save changes."}
          </DialogDescription>
        </DialogHeader>

        <div className="mt-8 flex flex-col gap-6">
          <textarea
            value={rawText}
            readOnly={readOnly}
            onChange={(e) => {
              setRawText(e.target.value);
              setParseError(null);
            }}
            rows={14}
            className="w-full rounded-control border border-line bg-canvas p-10 font-mono text-caption text-primary outline-none focus:border-line-focus focus:ring-1 focus:ring-line-focus"
          />
          {parseError && <p className="text-eyebrow text-line-error">{parseError}</p>}
        </div>

        <DialogFooter className="mt-12 gap-6">
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          {!readOnly && (
            <Button size="sm" onClick={handleSave}>
              Save Changes
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
