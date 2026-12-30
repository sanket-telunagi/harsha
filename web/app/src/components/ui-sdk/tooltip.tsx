import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import type * as React from "react";
import { cn } from "@/lib/utils";

export interface UiSdkTooltipProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  delay?: number;
  children?: React.ReactNode;
}

export function UiSdkTooltip({
  open,
  defaultOpen,
  onOpenChange,
  delay = 140,
  children,
}: UiSdkTooltipProps) {
  return (
    <BaseTooltip.Provider delay={delay}>
      <BaseTooltip.Root
        open={open}
        defaultOpen={defaultOpen}
        onOpenChange={(nextOpen) => onOpenChange?.(nextOpen)}
      >
        {children}
      </BaseTooltip.Root>
    </BaseTooltip.Provider>
  );
}

export function UiSdkTooltipTrigger({
  className,
  render,
  ...props
}: React.HTMLAttributes<HTMLElement> & { render?: React.ReactElement }) {
  if (render) {
    return (
      <BaseTooltip.Trigger
        render={render}
        className={cn("outline-none", className)}
        {...(props as Record<string, unknown>)}
      />
    );
  }
  return (
    <BaseTooltip.Trigger
      className={cn("outline-none", className)}
      {...(props as Record<string, unknown>)}
    />
  );
}

export function UiSdkTooltipContent({
  className,
  side = "top",
  sideOffset = 6,
  collisionPadding = 8,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  side?: "top" | "bottom" | "left" | "right";
  sideOffset?: number;
  collisionPadding?: number;
}) {
  return (
    <BaseTooltip.Portal>
      <BaseTooltip.Positioner
        side={side}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className="z-[9999] pointer-events-none outline-none"
      >
        <BaseTooltip.Popup
          className={cn(
            "max-w-[min(calc(100vw-24px),360px)] break-words rounded-md border border-line bg-primary px-8 py-4 text-[11px] leading-[15px] font-medium text-canvas shadow-md outline-none select-none",
            "transition-[opacity,transform] duration-100 ease-[cubic-bezier(0.22,1,0.36,1)] data-[starting-style]:opacity-0 data-[starting-style]:scale-95 data-[ending-style]:opacity-0 data-[ending-style]:scale-95",
            className,
          )}
          {...props}
        >
          {children}
        </BaseTooltip.Popup>
      </BaseTooltip.Positioner>
    </BaseTooltip.Portal>
  );
}

export const UiSdkTooltipArrow = BaseTooltip.Arrow;
