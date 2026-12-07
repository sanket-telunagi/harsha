import {
  Tooltip,
  TooltipArrow,
  TooltipContent,
  type TooltipProps,
  TooltipTrigger,
} from "@ui-sdk/react/tooltip";
import type * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Accessible top-layer Tooltip powered by Vercel Labs UI SDK (@ui-sdk/react/tooltip).
 * Does not insert an inline-block wrapper element, so flex truncation works cleanly.
 */
export function UiSdkTooltip({ delay = 120, ...props }: TooltipProps) {
  return <Tooltip delay={delay} {...props} />;
}

export function UiSdkTooltipTrigger({
  className,
  ...props
}: Omit<React.ComponentProps<typeof TooltipTrigger>, "className"> & { className?: string }) {
  return <TooltipTrigger className={cn("outline-none", className)} {...props} />;
}

export function UiSdkTooltipContent({
  className,
  side = "top",
  sideOffset = 6,
  collisionPadding = 8,
  ...props
}: Omit<React.ComponentProps<typeof TooltipContent>, "className"> & { className?: string }) {
  return (
    <TooltipContent
      side={side}
      sideOffset={sideOffset}
      collisionPadding={collisionPadding}
      className={cn(
        "m-0 z-[99999] max-w-[min(calc(100vw-24px),480px)] break-all rounded-md border border-line bg-canvas px-8 py-5 text-[11px] font-medium text-primary shadow-md outline-none",
        className,
      )}
      {...props}
    />
  );
}

export { TooltipArrow as UiSdkTooltipArrow };
