import { Brain, ChevronRight, Loader2 } from "lucide-react";
import { type ComponentPropsWithoutRef, useState } from "react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";

export interface ReasoningProps extends ComponentPropsWithoutRef<typeof Collapsible> {
  defaultOpen?: boolean;
}

export function Reasoning({ defaultOpen = false, children, className, ...props }: ReasoningProps) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className={cn("w-full space-y-8 my-10", className)}
      {...props}
    >
      {children}
    </Collapsible>
  );
}

export interface ReasoningTriggerProps extends ComponentPropsWithoutRef<typeof CollapsibleTrigger> {
  isStreaming?: boolean;
  label?: string;
}

export function ReasoningTrigger({
  isStreaming = false,
  label = "Thinking Process",
  className,
  ...props
}: ReasoningTriggerProps) {
  return (
    <CollapsibleTrigger
      className={cn(
        "group inline-flex items-center gap-8 rounded-full border border-line/60 bg-subtle/70 px-12 py-6 text-xs font-medium text-secondary transition-[color,background-color,border-color,opacity,transform] hover:bg-subtle hover:text-primary cursor-pointer",
        className,
      )}
      {...props}
    >
      <ChevronRight className="size-12 transition-transform duration-200 group-aria-expanded:rotate-90 text-secondary" />
      {isStreaming ? (
        <Loader2 className="size-12 animate-spin text-line-selected" />
      ) : (
        <Brain className="size-12 text-secondary" />
      )}
      <span className="flex items-center gap-6">
        {label}
        {isStreaming && (
          <span className="inline-block size-6 animate-pulse rounded-full bg-line-selected" />
        )}
      </span>
    </CollapsibleTrigger>
  );
}

export interface ReasoningContentProps
  extends ComponentPropsWithoutRef<typeof CollapsibleContent> {}

export function ReasoningContent({ children, className, ...props }: ReasoningContentProps) {
  return (
    <CollapsibleContent
      className={cn(
        "rounded-xl border border-line/60 bg-subtle/40 p-14 text-xs leading-relaxed text-secondary/90 overflow-hidden data-[state=closed]:animate-collapsible-up data-[state=open]:animate-collapsible-down font-mono mt-8",
        className,
      )}
      {...props}
    >
      <div className="whitespace-pre-wrap">{children}</div>
    </CollapsibleContent>
  );
}
