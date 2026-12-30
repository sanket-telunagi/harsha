import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function TooltipProvider({
  delayDuration = 160,
  children,
}: {
  delayDuration?: number;
  children: React.ReactNode;
}) {
  return <BaseTooltip.Provider delay={delayDuration}>{children}</BaseTooltip.Provider>;
}

export interface TooltipProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  delayDuration?: number;
  className?: string;
  children: React.ReactNode;
}

export function Tooltip({ open, defaultOpen, onOpenChange, delayDuration, children }: TooltipProps) {
  const root = (
    <BaseTooltip.Root
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={(nextOpen) => onOpenChange?.(nextOpen)}
    >
      {children}
    </BaseTooltip.Root>
  );
  if (delayDuration !== undefined) {
    return <BaseTooltip.Provider delay={delayDuration}>{root}</BaseTooltip.Provider>;
  }
  return root;
}

export interface TooltipTriggerProps
  extends Omit<React.ButtonHTMLAttributes<HTMLElement>, "render"> {
  asChild?: boolean;
  render?: React.ReactElement | ((props: Record<string, unknown>) => React.ReactElement);
}

export const TooltipTrigger = React.forwardRef<HTMLElement, TooltipTriggerProps>(
  ({ className, asChild, render, children, ...props }, ref) => {
    const targetRender = render
      ? render
      : asChild && React.isValidElement(children)
        ? children
        : undefined;

    if (targetRender) {
      return (
        <BaseTooltip.Trigger
          ref={ref as React.Ref<HTMLButtonElement>}
          render={targetRender as React.ReactElement}
          className={className}
          {...(props as Record<string, unknown>)}
        />
      );
    }
    return (
      <BaseTooltip.Trigger
        ref={ref as React.Ref<HTMLButtonElement>}
        className={cn("inline-flex items-center justify-center", className)}
        {...(props as Record<string, unknown>)}
      >
        {children}
      </BaseTooltip.Trigger>
    );
  },
);
TooltipTrigger.displayName = "TooltipTrigger";

export interface TooltipContentProps extends React.HTMLAttributes<HTMLDivElement> {
  side?: "top" | "bottom" | "left" | "right";
  sideOffset?: number;
}

export const TooltipContent = React.forwardRef<HTMLDivElement, TooltipContentProps>(
  ({ className, side = "top", sideOffset = 6, children, ...props }, ref) => (
    <BaseTooltip.Portal>
      <BaseTooltip.Positioner
        side={side}
        sideOffset={sideOffset}
        collisionPadding={8}
        className="z-[9999] pointer-events-none outline-none"
      >
        <BaseTooltip.Popup
          ref={ref}
          className={cn(
            "max-w-[320px] break-words rounded-md border border-line bg-primary px-8 py-4 text-[11px] leading-[15px] font-medium text-canvas shadow-md select-none",
            "transition-[opacity,transform] duration-100 ease-[cubic-bezier(0.22,1,0.36,1)] data-[starting-style]:opacity-0 data-[starting-style]:scale-95 data-[ending-style]:opacity-0 data-[ending-style]:scale-95",
            className,
          )}
          {...props}
        >
          {children}
        </BaseTooltip.Popup>
      </BaseTooltip.Positioner>
    </BaseTooltip.Portal>
  ),
);
TooltipContent.displayName = "TooltipContent";

export function TooltipDemo() {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="outline">Hover</Button>} />
      <TooltipContent>
        <p>Add to library</p>
      </TooltipContent>
    </Tooltip>
  );
}
