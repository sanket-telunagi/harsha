import {
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from "@ui-sdk/react/popover";
import type * as React from "react";
import { cn } from "@/lib/utils";

export interface UiSdkPopoverProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  children?: React.ReactNode;
}

/**
 * Floating Popover powered by Vercel Labs UI SDK (@ui-sdk/react/popover).
 */
export function UiSdkPopover({ open, defaultOpen, onOpenChange, children }: UiSdkPopoverProps) {
  return (
    <Popover open={open} defaultOpen={defaultOpen} onOpenChange={onOpenChange}>
      {children}
    </Popover>
  );
}

export function UiSdkPopoverTrigger({
  className,
  children,
  ...props
}: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "value" | "defaultValue" | "onChange">) {
  return (
    <PopoverTrigger className={cn("outline-none cursor-pointer", className)} {...props}>
      {children}
    </PopoverTrigger>
  );
}

export interface UiSdkPopoverContentProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "children"> {
  align?: "start" | "center" | "end";
  side?: "top" | "bottom" | "left" | "right";
  sideOffset?: number;
  container?: HTMLElement | null;
  children?: React.ReactNode;
}

export function UiSdkPopoverContent({
  className,
  align = "end",
  side = "bottom",
  sideOffset = 6,
  container,
  children,
  ...props
}: UiSdkPopoverContentProps) {
  return (
    <PopoverContent
      align={align}
      side={side}
      sideOffset={sideOffset}
      collisionPadding={8}
      container={container}
      className={cn(
        "m-0 z-[99999] w-max max-w-[min(calc(100vw-24px),360px)] rounded-xl border border-border bg-popover p-12 text-sm text-popover-foreground shadow-xl outline-none",
        className,
      )}
      {...props}
    >
      {children}
    </PopoverContent>
  );
}

export { PopoverClose as UiSdkPopoverClose, PopoverDescription as UiSdkPopoverDescription, PopoverTitle as UiSdkPopoverTitle };
