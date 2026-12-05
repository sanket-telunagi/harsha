import {
  Activity,
  Clock,
  Code,
  Columns,
  Database,
  FileCode2,
  Flag,
  Gauge,
  Globe,
  Layers,
  Layout,
  Lock,
  Send,
  Share2,
  Shield,
  Table,
  Users,
  Wrench,
  Zap,
} from "lucide-react";
import type React from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export const TOOL_ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  wrench: Wrench,
  clock: Clock,
  layout: Layout,
  database: Database,
  send: Send,
  activity: Activity,
  zap: Zap,
  columns: Columns,
  layers: Layers,
  "file-code": FileCode2,
  code: Code,
  table: Table,
  gauge: Gauge,
  shield: Shield,
  flag: Flag,
};

export function ToolVisibilityBadge({ visibility }: { visibility: string }) {
  switch (visibility) {
    case "private":
      return (
        <span className="inline-flex items-center gap-4 px-8 py-2 rounded-md text-[11px] font-medium bg-subtle text-muted-foreground border border-line">
          <Lock className="size-11" />
          Private
        </span>
      );
    case "team":
      return (
        <span className="inline-flex items-center gap-4 px-8 py-2 rounded-md text-[11px] font-medium bg-accent-soft text-accent-primary border border-accent-primary/20">
          <Users className="size-11" />
          Team
        </span>
      );
    case "shared":
      return (
        <span className="inline-flex items-center gap-4 px-8 py-2 rounded-md text-[11px] font-medium bg-pastel-cyan text-pastel-cyan-text border border-pastel-cyan-border">
          <Share2 className="size-11" />
          Shared
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-4 px-8 py-2 rounded-md text-[11px] font-medium bg-pastel-sage text-pastel-sage-text border border-pastel-sage-border">
          <Globe className="size-11" />
          Public
        </span>
      );
  }
}

export function formatToolUpdatedAt(raw: unknown): string {
  if (!raw) return "Recently";
  const ms =
    typeof raw === "number" && raw < 10000000000 ? raw * 1000 : (raw as string | number | Date);
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? "Recently" : d.toLocaleDateString();
}

export function DeleteToolAlertDialog({
  toolName,
  open,
  busy,
  onOpenChange,
  onConfirm,
}: {
  toolName: string;
  open: boolean;
  busy?: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete custom tool?</AlertDialogTitle>
          <AlertDialogDescription>
            This permanently removes <strong className="text-foreground">{toolName}</strong> and its
            layout configuration. This action cannot be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={onConfirm}
            disabled={busy}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            {busy ? "Deleting..." : "Delete Tool"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function StyledSelect({
  value,
  onValueChange,
  options,
  placeholder,
  testId,
  className,
}: {
  value: string;
  onValueChange: (val: string) => void;
  options: Array<{ label: string; value: string }>;
  placeholder?: string;
  testId?: string;
  className?: string;
}) {
  return (
    <Select value={value} onValueChange={onValueChange} items={options}>
      <SelectTrigger data-testid={testId} className={className}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((opt) => (
          <SelectItem key={opt.value} value={opt.value}>
            {opt.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
