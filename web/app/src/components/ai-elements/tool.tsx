import {
  AlertTriangle,
  Check,
  ChevronRight,
  CircleSlash,
  Clock,
  Loader2,
  ShieldAlert,
  Wrench,
  X,
} from "lucide-react";
import { type ComponentPropsWithoutRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";

export type ToolStatus = "awaiting_approval" | "running" | "completed" | "error" | "rejected";

export interface ToolProps extends ComponentPropsWithoutRef<"div"> {
  status?: ToolStatus;
  destructive?: boolean;
}

export function Tool({
  status = "completed",
  destructive = false,
  children,
  className,
  ...props
}: ToolProps) {
  return (
    <Card
      className={cn(
        "my-12 overflow-hidden rounded-xl border bg-canvas shadow-2xs transition-colors",
        destructive && status === "awaiting_approval"
          ? "border-line-error/50 bg-line-error/5"
          : "border-line",
        className,
      )}
      {...props}
    >
      {children}
    </Card>
  );
}

export interface ToolHeaderProps extends ComponentPropsWithoutRef<"div"> {
  title: string;
  name: string;
  status: ToolStatus;
  destructive?: boolean;
}

export function ToolHeader({
  title,
  name,
  status,
  destructive = false,
  className,
  children,
  ...props
}: ToolHeaderProps) {
  const getBadge = () => {
    switch (status) {
      case "awaiting_approval":
        return (
          <Badge variant="warn" className="gap-4 text-[11px] font-medium">
            <Clock className="size-11" /> Needs approval
          </Badge>
        );
      case "running":
        return (
          <Badge variant="secondary" className="gap-4 text-[11px]">
            <Loader2 className="size-11 animate-spin" /> Running
          </Badge>
        );
      case "completed":
        return (
          <Badge variant="good" className="gap-4 text-[11px]">
            <Check className="size-11" /> Done
          </Badge>
        );
      case "error":
        return (
          <Badge variant="bad" className="gap-4 text-[11px]">
            <AlertTriangle className="size-11" /> Error
          </Badge>
        );
      case "rejected":
        return (
          <Badge variant="secondary" className="gap-4 text-[11px]">
            <CircleSlash className="size-11" /> Denied
          </Badge>
        );
    }
  };

  return (
    <div
      className={cn(
        "flex items-center justify-between gap-8 border-b border-line/60 bg-subtle/50 px-14 py-10 text-xs",
        className,
      )}
      {...props}
    >
      <div className="flex items-center gap-8 min-w-0">
        {destructive ? (
          <ShieldAlert className="size-14 text-line-error shrink-0" />
        ) : (
          <Wrench className="size-14 text-secondary shrink-0" />
        )}
        <div className="min-w-0 truncate">
          <span className="font-semibold text-primary text-xs">{title}</span>
          {name !== title && (
            <span className="ml-4 font-mono text-[11px] text-secondary">({name})</span>
          )}
        </div>
      </div>
      <div className="flex items-center gap-4 shrink-0">
        {getBadge()}
        {children}
      </div>
    </div>
  );
}

export interface ToolContentProps extends ComponentPropsWithoutRef<"div"> {}

export function ToolContent({ children, className, ...props }: ToolContentProps) {
  return (
    <div className={cn("p-14 space-y-10 text-xs text-primary", className)} {...props}>
      {children}
    </div>
  );
}

export interface ToolInputProps {
  args?: Record<string, unknown>;
  className?: string;
}

export function ToolInput({ args, className }: ToolInputProps) {
  const [open, setOpen] = useState(false);
  if (!args || Object.keys(args).length === 0) return null;

  return (
    <Collapsible open={open} onOpenChange={setOpen} className={cn("space-y-6", className)}>
      <CollapsibleTrigger className="group flex items-center gap-6 text-xs font-medium text-secondary hover:text-primary cursor-pointer">
        <ChevronRight className="size-12 transition-transform group-aria-expanded:rotate-90" />
        <span>Arguments ({Object.keys(args).length})</span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <pre className="max-h-[180px] overflow-auto rounded-lg bg-subtle/80 p-10 font-mono text-xs leading-relaxed text-primary border border-line/50">
          <code>{JSON.stringify(args, null, 2)}</code>
        </pre>
      </CollapsibleContent>
    </Collapsible>
  );
}

export interface ToolOutputProps {
  result?: unknown;
  error?: string;
  className?: string;
}

export function ToolOutput({ result, error, className }: ToolOutputProps) {
  const [open, setOpen] = useState(true);

  if (error) {
    return (
      <div
        className={cn(
          "rounded-lg border border-line-error/40 bg-line-error/10 p-10 text-xs text-line-error font-mono",
          className,
        )}
      >
        {error}
      </div>
    );
  }

  if (result === undefined || result === null) return null;

  return (
    <Collapsible open={open} onOpenChange={setOpen} className={cn("space-y-6", className)}>
      <CollapsibleTrigger className="group flex items-center gap-6 text-xs font-medium text-secondary hover:text-primary cursor-pointer">
        <ChevronRight className="size-12 transition-transform group-aria-expanded:rotate-90" />
        <span>Output Result</span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <pre className="max-h-[240px] overflow-auto rounded-lg bg-subtle/80 p-10 font-mono text-xs leading-relaxed text-primary border border-line/50">
          <code>{typeof result === "string" ? result : JSON.stringify(result, null, 2)}</code>
        </pre>
      </CollapsibleContent>
    </Collapsible>
  );
}

export interface ToolApprovalProps {
  onApprove: (remember: boolean) => Promise<void> | void;
  onDeny: () => Promise<void> | void;
}

export function ToolApproval({ onApprove, onDeny }: ToolApprovalProps) {
  const [busy, setBusy] = useState(false);

  return (
    <div className="flex flex-wrap items-center gap-8 pt-8 border-t border-line/50">
      <Button
        size="xs"
        variant="default"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await onApprove(false);
          } finally {
            setBusy(false);
          }
        }}
        className="gap-6"
      >
        <Check className="size-12" /> Approve Once
      </Button>
      <Button
        size="xs"
        variant="secondary"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await onApprove(true);
          } finally {
            setBusy(false);
          }
        }}
      >
        Always allow
      </Button>
      <Button
        size="xs"
        variant="ghost"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await onDeny();
          } finally {
            setBusy(false);
          }
        }}
        className="gap-6 text-line-error hover:text-line-error"
      >
        <X className="size-12" /> Deny
      </Button>
    </div>
  );
}
