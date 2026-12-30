import { Popover as BasePopover } from "@base-ui/react/popover";
import * as React from "react";
import { cn } from "@/lib/utils";

export interface PopoverProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: React.ReactNode;
}

export function Popover({ open, defaultOpen, onOpenChange, children }: PopoverProps) {
  return (
    <BasePopover.Root
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={(nextOpen) => onOpenChange?.(nextOpen)}
    >
      {children}
    </BasePopover.Root>
  );
}

export interface PopoverTriggerProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  asChild?: boolean;
  render?: React.ReactElement;
}

export const PopoverTrigger = React.forwardRef<HTMLButtonElement, PopoverTriggerProps>(
  ({ className, children, asChild, render, ...props }, ref) => {
    const targetRender = render ?? (asChild && React.isValidElement(children) ? children : undefined);
    if (targetRender) {
      return (
        <BasePopover.Trigger
          ref={ref}
          render={targetRender}
          className={cn("inline-flex items-center justify-center", className)}
          {...props}
        />
      );
    }
    return (
      <BasePopover.Trigger
        ref={ref}
        className={cn(
          "inline-flex items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus",
          className,
        )}
        {...props}
      >
        {children}
      </BasePopover.Trigger>
    );
  },
);
PopoverTrigger.displayName = "PopoverTrigger";

export interface PopoverContentProps extends React.HTMLAttributes<HTMLDivElement> {
  align?: "start" | "center" | "end";
  side?: "top" | "bottom" | "left" | "right";
  sideOffset?: number;
}

export const PopoverContent = React.forwardRef<HTMLDivElement, PopoverContentProps>(
  ({ className, align = "center", side = "bottom", sideOffset = 6, children, ...props }, ref) => (
    <BasePopover.Portal>
      <BasePopover.Positioner
        side={side}
        align={align}
        sideOffset={sideOffset}
        collisionPadding={8}
        className="z-[9999] outline-none"
      >
        <BasePopover.Popup
          ref={ref}
          className={cn(
            "w-[288px] max-w-[calc(100vw-16px)] rounded-lg border border-line bg-popover p-16 text-popover-foreground shadow-lg outline-none",
            "transition-[opacity,transform] duration-120 ease-[cubic-bezier(0.22,1,0.36,1)] data-[starting-style]:opacity-0 data-[starting-style]:scale-95 data-[ending-style]:opacity-0 data-[ending-style]:scale-95",
            className,
          )}
          {...props}
        >
          {children}
        </BasePopover.Popup>
      </BasePopover.Positioner>
    </BasePopover.Portal>
  ),
);
PopoverContent.displayName = "PopoverContent";
