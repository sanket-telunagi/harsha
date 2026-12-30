import { Popover as BasePopover } from "@base-ui/react/popover";
import type * as React from "react";
import { cn } from "@/lib/utils";

export interface UiSdkPopoverProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  children?: React.ReactNode;
}

export function UiSdkPopover({ open, defaultOpen, onOpenChange, children }: UiSdkPopoverProps) {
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

export function UiSdkPopoverTrigger({
  className,
  children,
  ...props
}: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "value" | "defaultValue" | "onChange">) {
  return (
    <BasePopover.Trigger
      className={cn(
        "outline-none cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus",
        className,
      )}
      {...props}
    >
      {children}
    </BasePopover.Trigger>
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
    <BasePopover.Portal container={container}>
      <BasePopover.Positioner
        side={side}
        align={align}
        sideOffset={sideOffset}
        collisionPadding={8}
        className="z-[9999] outline-none"
      >
        <BasePopover.Popup
          className={cn(
            "w-max max-w-[min(calc(100vw-24px),360px)] rounded-lg border border-line bg-popover p-12 text-body text-popover-foreground shadow-lg outline-none",
            "transition-[opacity,transform] duration-120 ease-[cubic-bezier(0.22,1,0.36,1)] data-[starting-style]:opacity-0 data-[starting-style]:scale-95 data-[ending-style]:opacity-0 data-[ending-style]:scale-95",
            className,
          )}
          {...props}
        >
          {children}
        </BasePopover.Popup>
      </BasePopover.Positioner>
    </BasePopover.Portal>
  );
}

export const UiSdkPopoverClose = BasePopover.Close;
export const UiSdkPopoverDescription = BasePopover.Description;
export const UiSdkPopoverTitle = BasePopover.Title;
